// Follow Deno and Supabase Edge Function standards
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import nodemailer from "npm:nodemailer@6.9.16";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type ApplicantType = "store" | "rider" | "user";
type ApplicationStatus = "approved" | "rejected" | "suspended" | "restored" | "deleted";

interface EmailRequestPayload {
  applicantType?: ApplicantType;
  status?: ApplicationStatus;
  targetId?: string;
  recipientEmail?: string;
  recipientName?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildEmailContent(
  applicantType: ApplicantType,
  status: ApplicationStatus,
  recipientName: string,
  subjectName: string
): { subject: string; text: string; html: string } {
  const isStore = applicantType === "store";
  const isUser = applicantType === "user";
  const roleLabel = isStore ? "Store Partner" : isUser ? "Account" : "Delivery Courier";
  const safeRecipient = escapeHtml(recipientName);
  const safeSubjectName = escapeHtml(subjectName);

  const copyMap: Record<
    ApplicationStatus,
    { subject: string; heading: string; body: string }
  > = {
    approved: {
      subject: isStore
        ? `${subjectName} is approved on Mati FoodFinder`
        : "Your Mati FoodFinder courier application is approved",
      heading: isStore
        ? `${safeSubjectName} is approved`
        : "Your courier application is approved",
      body: isStore
        ? `Your store application for <strong>${safeSubjectName}</strong> has been <strong>approved</strong>. You can now sign in to your Merchant Dashboard to manage your menu, hours, and orders.`
        : `Your Mati FoodFinder courier application has been <strong>approved</strong>. You can now sign in to the Courier Portal to go online and accept deliveries.`,
    },
    rejected: {
      subject: isStore
        ? `Update on ${subjectName} on Mati FoodFinder`
        : "Update on your Mati FoodFinder courier application",
      heading: `Update on your ${roleLabel.toLowerCase()} application`,
      body: isStore
        ? `We were <strong>unable to approve</strong> your store application for <strong>${safeSubjectName}</strong> at this time. Please make sure your storefront details and permit photo are clear and accurate.`
        : `We were <strong>unable to approve</strong> your courier application at this time. Please make sure your driver's license (front and back) and vehicle OR/CR are clear and valid.`,
    },
    suspended: {
      subject: isStore
        ? `${subjectName} has been suspended on Mati FoodFinder`
        : isUser
          ? "Your Mati FoodFinder account has been suspended"
          : "Your Mati FoodFinder courier account has been suspended",
      heading: isStore
        ? `${safeSubjectName} has been suspended`
        : isUser
          ? "Your account has been suspended"
          : "Your courier account has been suspended",
      body: isStore
        ? `Your store <strong>${safeSubjectName}</strong> has been temporarily <strong>suspended</strong> and hidden from discovery. Reply to this email if you have questions.`
        : isUser
          ? `Your Mati FoodFinder account has been temporarily <strong>suspended</strong>. Reply to this email if you have questions.`
          : `Your Mati FoodFinder courier account has been temporarily <strong>suspended</strong> from active deliveries. Reply to this email if you have questions.`,
    },
    restored: {
      subject: isStore
        ? `${subjectName} is active again on Mati FoodFinder`
        : isUser
          ? "Your Mati FoodFinder account has been restored"
          : "Your Mati FoodFinder courier account has been restored",
      heading: isStore
        ? `${safeSubjectName} has been restored`
        : isUser
          ? "Your account has been restored"
          : "Your courier account has been restored",
      body: isStore
        ? `Your store <strong>${safeSubjectName}</strong> has been <strong>restored</strong> on Mati FoodFinder and can resume normal operations.`
        : isUser
          ? `Your Mati FoodFinder account has been <strong>restored</strong>. You can sign back in anytime.`
          : `Your Mati FoodFinder courier account has been <strong>restored</strong>. You can sign back in to the Courier Portal to resume accepting deliveries.`,
    },
    deleted: {
      subject: "Your Mati FoodFinder account has been deleted",
      heading: "Your account has been deleted",
      body: `Your Mati FoodFinder account has been <strong>deleted</strong>. Reply to this email if you have questions.`,
    },
  };

  const info = copyMap[status];
  const plainBody = info.body.replace(/<[^>]+>/g, "");

  const text = `${info.heading}\n\nHi ${recipientName},\n\n${plainBody}\n\nMati FoodFinder`;
  const html = `<h2>${info.heading}</h2>\n<p>Hi ${safeRecipient},</p>\n<p>${info.body}</p>\n<p>Mati FoodFinder</p>`;

  return { subject: info.subject, text, html };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const smtpUser = Deno.env.get("SMTP_USER")?.trim();
    const smtpPass = Deno.env.get("SMTP_PASS")?.replace(/\s+/g, "");
    if (!smtpUser || !smtpPass) {
      return new Response(
        JSON.stringify({ sent: false, error: "SMTP_USER or SMTP_PASS is not configured." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const fromEmail =
      Deno.env.get("SMTP_FROM")?.trim() || `Mati FoodFinder <${smtpUser}>`;

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return new Response(JSON.stringify({ error: "Missing Authorization header." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Verify caller identity using their explicit JWT
    const {
      data: { user: caller },
      error: authError,
    } = await adminClient.auth.getUser(token);

    if (authError || !caller) {
      return new Response(JSON.stringify({ error: "Unauthorized." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify caller holds the admin platform role via private.require_admin()-guarded RPC
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { error: roleError } = await userClient.rpc("admin_get_platform_metrics");

    if (roleError) {
      return new Response(JSON.stringify({ error: "Admin privileges required." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload: EmailRequestPayload = await req.json();
    const {
      applicantType,
      status,
      targetId,
      recipientEmail: providedEmail,
      recipientName: providedName,
    } = payload;

    if (
      (applicantType !== "store" && applicantType !== "rider" && applicantType !== "user") ||
      (status !== "approved" &&
        status !== "rejected" &&
        status !== "suspended" &&
        status !== "restored" &&
        status !== "deleted") ||
      !targetId
    ) {
      return new Response(JSON.stringify({ error: "Invalid email notification payload." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let recipientEmail: string | null = providedEmail?.trim() || null;
    let recipientName =
      providedName?.trim() ||
      (applicantType === "store"
        ? "Store Owner"
        : applicantType === "user"
          ? "Mati FoodFinder User"
          : "Courier Partner");
    let subjectName = recipientName;

    if (applicantType === "store") {
      const { data: storeRow } = await adminClient
        .from("stores")
        .select("id, name")
        .eq("id", targetId)
        .maybeSingle();

      if (storeRow?.name) {
        subjectName = storeRow.name;
      }

      if (!recipientEmail) {
        const { data: membership } = await adminClient
          .from("store_memberships")
          .select("user_id")
          .eq("store_id", targetId)
          .eq("role", "owner")
          .limit(1)
          .maybeSingle();

        if (membership?.user_id) {
          const { data: ownerProfile } = await adminClient
            .from("profiles")
            .select("display_name")
            .eq("id", membership.user_id)
            .maybeSingle();

          if (ownerProfile?.display_name) {
            recipientName = ownerProfile.display_name;
          }

          const { data: authUser } = await adminClient.auth.admin.getUserById(
            membership.user_id
          );
          recipientEmail = authUser?.user?.email || null;
        }
      }
    } else if (!recipientEmail) {
      const { data: profileRow } = await adminClient
        .from("profiles")
        .select("display_name")
        .eq("id", targetId)
        .maybeSingle();

      if (profileRow?.display_name) {
        recipientName = profileRow.display_name;
        subjectName = profileRow.display_name;
      }

      const { data: authUser } = await adminClient.auth.admin.getUserById(targetId);
      recipientEmail = authUser?.user?.email || null;
    }

    if (!recipientEmail) {
      return new Response(
        JSON.stringify({ sent: false, skipped: true, reason: "Recipient email not found." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const emailContent = buildEmailContent(applicantType, status, recipientName, subjectName);

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    const info = await transporter.sendMail({
      from: fromEmail,
      replyTo: smtpUser,
      to: recipientEmail,
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html,
    });

    return new Response(
      JSON.stringify({ sent: true, id: info?.messageId || null }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Internal server error.";
    console.error("[send-application-status-email] Exception:", message);
    return new Response(JSON.stringify({ sent: false, error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

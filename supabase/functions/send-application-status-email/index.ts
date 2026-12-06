// Follow Deno and Supabase Edge Function standards
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type ApplicantType = "store" | "rider";
type ApplicationStatus = "approved" | "rejected" | "suspended" | "restored";

interface EmailRequestPayload {
  applicantType?: ApplicantType;
  status?: ApplicationStatus;
  targetId?: string;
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
  const roleLabel = isStore ? "Store Partner" : "Delivery Courier";
  const safeRecipient = escapeHtml(recipientName);
  const safeSubjectName = escapeHtml(subjectName);

  const copyMap: Record<
    ApplicationStatus,
    { subject: string; badge: string; badgeBg: string; badgeColor: string; heading: string; body: string }
  > = {
    approved: {
      subject: isStore
        ? `Approved: ${subjectName} is now live on Mati FoodFinder`
        : "Approved: Your Mati FoodFinder Courier Application",
      badge: "APPROVED",
      badgeBg: "#ECFDF5",
      badgeColor: "#047857",
      heading: isStore
        ? `Welcome aboard, ${safeSubjectName}!`
        : "Your courier application is approved!",
      body: isStore
        ? `Great news, ${safeRecipient}! Your store application for <strong>${safeSubjectName}</strong> has been approved by System Administration. You can now sign in to your Merchant Dashboard to manage your menu, hours, and incoming orders.`
        : `Great news, ${safeRecipient}! Your Mati FoodFinder delivery courier application has been approved. You can now sign in to the Courier Portal to go online and accept deliveries in Mati City.`,
    },
    rejected: {
      subject: isStore
        ? `Application Update: ${subjectName} on Mati FoodFinder`
        : "Update on Your Mati FoodFinder Courier Application",
      badge: "REJECTED",
      badgeBg: "#FEF2F2",
      badgeColor: "#B91C1C",
      heading: `Update on your ${roleLabel.toLowerCase()} application`,
      body: isStore
        ? `Hi ${safeRecipient}, after reviewing your submission for <strong>${safeSubjectName}</strong>, our team was unable to approve the store application at this time. Please ensure your storefront details and verification permit are clear and accurate, or contact Mati FoodFinder support for assistance.`
        : `Hi ${safeRecipient}, after reviewing your courier registration, our team was unable to approve your application at this time. Please ensure your driver's license (front & back) and vehicle OR/CR are clear and valid, or contact Mati FoodFinder support for assistance.`,
    },
    suspended: {
      subject: isStore
        ? `Account Notice: ${subjectName} has been suspended`
        : "Account Notice: Your Mati FoodFinder Courier Account",
      badge: "SUSPENDED",
      badgeBg: "#FFFBEB",
      badgeColor: "#B45309",
      heading: isStore
        ? `${safeSubjectName} has been suspended`
        : "Your courier account has been suspended",
      body: isStore
        ? `Hi ${safeRecipient}, your store <strong>${safeSubjectName}</strong> has been temporarily suspended by System Administration and hidden from customer discovery. Please reach out to Mati FoodFinder support if you have questions.`
        : `Hi ${safeRecipient}, your Mati FoodFinder courier account has been temporarily suspended from active delivery dispatches. Please reach out to Mati FoodFinder support if you have questions.`,
    },
    restored: {
      subject: isStore
        ? `Restored: ${subjectName} is active again on Mati FoodFinder`
        : "Restored: Your Mati FoodFinder Courier Account",
      badge: "RESTORED",
      badgeBg: "#ECFDF5",
      badgeColor: "#047857",
      heading: isStore
        ? `${safeSubjectName} has been restored`
        : "Your courier account has been restored",
      body: isStore
        ? `Good news, ${safeRecipient}! Your store <strong>${safeSubjectName}</strong> has been restored by System Administration and can resume normal operations on Mati FoodFinder.`
        : `Good news, ${safeRecipient}! Your Mati FoodFinder courier account has been restored. You can sign back in to the Courier Portal to resume accepting deliveries.`,
    },
  };

  const info = copyMap[status];

  const text = `${info.heading.replace(/<[^>]+>/g, "")}\n\n${info.body.replace(/<[^>]+>/g, "")}\n\n— Mati FoodFinder`;
  const html = `
<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
    <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
      <tr>
        <td align="center">
          <table width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background-color:#FFFFFF;border:1px solid #E5E7EB;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:24px 28px;border-bottom:1px solid #F3F4F6;background-color:#FFFFFF;">
                <span style="font-size:16px;font-weight:800;color:#EA5410;letter-spacing:-0.2px;">Mati FoodFinder</span>
                <span style="display:inline-block;margin-left:10px;padding:3px 10px;border-radius:999px;font-size:10px;font-weight:700;background-color:${info.badgeBg};color:${info.badgeColor};vertical-align:middle;">${info.badge}</span>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                <h1 style="margin:0 0 12px;font-size:19px;font-weight:700;color:#111827;">${info.heading}</h1>
                <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4B5563;">${info.body}</p>
                <p style="margin:0;font-size:12px;color:#9CA3AF;">This is an automated status notice from Mati FoodFinder System Administration.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();

  return { subject: info.subject, text, html };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    if (!resendApiKey) {
      return new Response(
        JSON.stringify({ sent: false, error: "RESEND_API_KEY is not configured." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const fromEmail =
      Deno.env.get("RESEND_FROM_EMAIL") || "Mati FoodFinder <onboarding@resend.dev>";

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing Authorization header." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Verify caller identity using their JWT
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user: caller },
      error: authError,
    } = await userClient.auth.getUser();

    if (authError || !caller) {
      return new Response(JSON.stringify({ error: "Unauthorized." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const adminClient = createClient(supabaseUrl, supabaseServiceKey);

    // Ensure caller holds the admin platform role
    const { data: adminRole, error: roleError } = await adminClient
      .from("platform_roles")
      .select("role")
      .eq("user_id", caller.id)
      .eq("role", "admin")
      .maybeSingle();

    if (roleError || !adminRole) {
      return new Response(JSON.stringify({ error: "Admin privileges required." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const payload: EmailRequestPayload = await req.json();
    const { applicantType, status, targetId } = payload;

    if (
      (applicantType !== "store" && applicantType !== "rider") ||
      (status !== "approved" &&
        status !== "rejected" &&
        status !== "suspended" &&
        status !== "restored") ||
      !targetId
    ) {
      return new Response(JSON.stringify({ error: "Invalid email notification payload." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let recipientEmail: string | null = null;
    let recipientName = applicantType === "store" ? "Store Owner" : "Courier Partner";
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
          .select("display_name, email")
          .eq("id", membership.user_id)
          .maybeSingle();

        if (ownerProfile?.display_name) {
          recipientName = ownerProfile.display_name;
        }
        recipientEmail = ownerProfile?.email || null;

        if (!recipientEmail) {
          const { data: authUser } = await adminClient.auth.admin.getUserById(
            membership.user_id
          );
          recipientEmail = authUser?.user?.email || null;
        }
      }
    } else {
      const { data: riderProfile } = await adminClient
        .from("profiles")
        .select("display_name, email")
        .eq("id", targetId)
        .maybeSingle();

      if (riderProfile?.display_name) {
        recipientName = riderProfile.display_name;
        subjectName = riderProfile.display_name;
      }
      recipientEmail = riderProfile?.email || null;

      if (!recipientEmail) {
        const { data: authUser } = await adminClient.auth.admin.getUserById(targetId);
        recipientEmail = authUser?.user?.email || null;
      }
    }

    if (!recipientEmail) {
      return new Response(
        JSON.stringify({ sent: false, skipped: true, reason: "Recipient email not found." }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const emailContent = buildEmailContent(applicantType, status, recipientName, subjectName);

    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [recipientEmail],
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
      }),
    });

    const resendJson = await resendRes.json();
    if (!resendRes.ok) {
      console.error("[send-application-status-email] Resend error:", resendJson);
      return new Response(
        JSON.stringify({
          sent: false,
          error: resendJson?.message || "Resend API rejected the email request.",
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ sent: true, id: resendJson?.id || null }),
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

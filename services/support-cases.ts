import { getSupabaseClient } from "../lib/supabase/client";
import type { AuthPortalScope } from "../types/auth";
import type { Database } from "../types/database";
import type {
  ContactSupportIntakeType,
  CustomerNoShowDisputeReason,
  ReportedFinding,
  ReporterFinding,
  SupportCaseStatus,
  SupportCaseType,
} from "../lib/support-case-policy";

/**
 * Unified "Report to Support" cases (one shared `support_dispute_cases`
 * table). User-facing copy says "Support Team"; the internal console is
 * System Admin. Read paths degrade to [] when the schema is absent.
 */

type CaseRow = Database["public"]["Tables"]["support_dispute_cases"]["Row"];

export interface SupportCase {
  id: string;
  caseType: SupportCaseType;
  orderId: string | null;
  reservationId: string | null;
  compensationId: string | null;
  storeId: string | null;
  openedBy: string;
  againstUserId: string | null;
  reasonCategory: string;
  details: string;
  evidenceUrl: string | null;
  status: SupportCaseStatus;
  reportedFinding: ReportedFinding | null;
  reporterFinding: ReporterFinding | null;
  resolutionSummary: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function mapSupportCase(row: CaseRow): SupportCase {
  return {
    id: row.id,
    caseType: row.case_type as SupportCaseType,
    orderId: row.order_id,
    reservationId: row.reservation_id ?? null,
    compensationId: row.compensation_id,
    storeId: row.store_id,
    openedBy: row.opened_by,
    againstUserId: row.against_user_id,
    reasonCategory: row.reason_category,
    details: row.details,
    evidenceUrl: row.evidence_url,
    status: row.status as SupportCaseStatus,
    reportedFinding: row.reported_finding as ReportedFinding | null,
    reporterFinding: row.reporter_finding as ReporterFinding | null,
    resolutionSummary: row.resolution_summary,
    resolvedAt: row.resolved_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRpcCase(data: unknown): SupportCase | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Partial<CaseRow>;
  if (!row.id) return null;
  return mapSupportCase(row as CaseRow);
}

/** True when the support-cases schema is reachable in this environment. */
export async function isSupportCasesAvailable(
  scope: AuthPortalScope = "customer",
): Promise<boolean> {
  try {
    const client = getSupabaseClient(scope);
    const { error } = await client.from("support_dispute_cases").select("id").limit(1);
    return !error;
  } catch {
    return false;
  }
}

/**
 * Customer contests a no-show report ("Dispute this report"). Separate
 * from the COD reinstatement channel: this asks whether the no-show
 * itself was true, and can reverse the strike when proven fake.
 */
export async function createCustomerNoShowDispute(
  orderId: string,
  reason: CustomerNoShowDisputeReason,
  details: string,
): Promise<SupportCase | null> {
  const client = getSupabaseClient("customer");
  const { data, error } = await client.rpc("create_customer_no_show_dispute", {
    p_order_id: orderId,
    p_reason: reason,
    p_details: details,
  });
  if (error) throw new Error(error.message || "The system cannot open the Support case.");
  return mapRpcCase(data);
}

export interface CreateSupportCaseInput {
  caseType: "rider_conduct" | "store_conduct" | "delivery_issue" | "other";
  orderId: string;
  againstUserId?: string | null;
  storeId?: string | null;
  reasonCategory: string;
  details: string;
  evidenceUrl?: string | null;
}

/**
 * Generic "Report to Support" for driver/store-caused order problems.
 * The reporter must be a party to the order; the scoped client decides
 * which portal session (customer/rider/merchant) files the report.
 */
export async function createSupportCase(
  input: CreateSupportCaseInput,
  scope: AuthPortalScope = "customer",
): Promise<SupportCase | null> {
  const client = getSupabaseClient(scope);
  const { data, error } = await client.rpc("create_support_case", {
    p_case_type: input.caseType,
    p_order_id: input.orderId,
    p_against_user_id: input.againstUserId ?? undefined,
    p_store_id: input.storeId ?? undefined,
    p_reason_category: input.reasonCategory,
    p_details: input.details,
    p_evidence_url: input.evidenceUrl ?? undefined,
  });
  if (error) throw new Error(error.message || "The system cannot send the report to Support.");
  return mapRpcCase(data);
}

async function fetchCasesByColumn(
  scope: AuthPortalScope,
  column: "opened_by" | "against_user_id",
): Promise<SupportCase[]> {
  try {
    const client = getSupabaseClient(scope);
    const {
      data: { user },
      error: userError,
    } = await client.auth.getUser();
    if (userError || !user) return [];

    const { data, error } = await client
      .from("support_dispute_cases")
      .select("*")
      .eq(column, user.id)
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data)) return [];
    return data.map(mapSupportCase);
  } catch {
    return [];
  }
}

/** Cases this user opened (their Support case receipts/status). */
export async function fetchMySupportCases(
  scope: AuthPortalScope = "customer",
): Promise<SupportCase[]> {
  return fetchCasesByColumn(scope, "opened_by");
}

/** Cases filed against this user (own outcome visible after ruling). */
export async function fetchSupportCasesAgainstMe(
  scope: AuthPortalScope = "rider",
): Promise<SupportCase[]> {
  return fetchCasesByColumn(scope, "against_user_id");
}

export interface CreateContactSupportCaseInput {
  intakeType: ContactSupportIntakeType;
  /** Order-case sub-kind; ignored for bug and reservation intakes. */
  caseType?: "rider_conduct" | "store_conduct" | "delivery_issue" | "other";
  orderNumber?: string | null;
  reservationNumber?: string | null;
  storeId?: string | null;
  reasonCategory: string;
  details: string;
  evidenceUrl?: string | null;
}

/**
 * Profile Contact Support intake. The server resolves the order/reservation
 * number, rechecks that the reporter is a party, and opens the case in the
 * shared Support queue. User-facing copy says "Support Team".
 */
export async function createContactSupportCase(
  input: CreateContactSupportCaseInput,
  scope: AuthPortalScope = "customer",
): Promise<SupportCase | null> {
  const client = getSupabaseClient(scope);
  const { data, error } = await client.rpc("create_contact_support_case", {
    p_intake_type: input.intakeType,
    p_case_type: input.caseType ?? undefined,
    p_order_number: input.orderNumber ?? undefined,
    p_reservation_number: input.reservationNumber ?? undefined,
    p_store_id: input.storeId ?? undefined,
    p_reason_category: input.reasonCategory,
    p_details: input.details,
    p_evidence_url: input.evidenceUrl ?? undefined,
  });
  if (error) throw new Error(error.message || "The system cannot send your message to Support.");
  return mapRpcCase(data);
}

/**
 * Customer contests a reservation no-show report. Separate from the
 * generic reservation case intake: this asks whether the no-show itself
 * was true, and the admin ruling can fault the proven-false reporter.
 */
export async function createCustomerReservationNoShowDispute(
  reservationId: string,
  reason: CustomerNoShowDisputeReason,
  details: string,
  scope: AuthPortalScope = "customer",
): Promise<SupportCase | null> {
  const client = getSupabaseClient(scope);
  const { data, error } = await client.rpc("create_customer_reservation_no_show_dispute", {
    p_reservation_id: reservationId,
    p_reason: reason,
    p_details: details,
  });
  if (error) throw new Error(error.message || "The system cannot open the Support case.");
  return mapRpcCase(data);
}

/**
 * Uploads an optional Support screenshot to the support-evidence bucket
 * (same pattern as delivery-proofs). Falls back to the local URI when
 * storage is unavailable, so the report is never blocked by the upload.
 */
export async function uploadSupportEvidence(
  imageUri: string,
  scope: AuthPortalScope = "customer",
): Promise<string> {
  if (!imageUri || imageUri.startsWith("http://") || imageUri.startsWith("https://")) {
    return imageUri;
  }
  try {
    const client = getSupabaseClient(scope);
    const response = await fetch(imageUri);
    const blob = await response.blob();
    const fileName = `support_${Date.now()}_${Math.random().toString(36).slice(2, 10)}.jpg`;
    const { data, error } = await client.storage
      .from("support-evidence")
      .upload(fileName, blob, { contentType: "image/jpeg", upsert: false });
    if (error || !data) return imageUri;
    return client.storage.from("support-evidence").getPublicUrl(data.path).data.publicUrl;
  } catch {
    return imageUri;
  }
}

/**
 * Sends overdue warnings for cases filed against the caller that are still
 * open after 7 days (server inserts at most one reminder per case per week).
 * Best-effort: never blocks profile rendering.
 */
export async function refreshSupportCaseWarnings(
  scope: AuthPortalScope = "customer",
): Promise<number> {
  try {
    const client = getSupabaseClient(scope);
    const { data, error } = await client.rpc("warn_overdue_support_cases");
    if (error) return 0;
    return typeof data === "number" ? data : 0;
  } catch {
    return 0;
  }
}

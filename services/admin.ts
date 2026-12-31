import { getSupabaseClient } from "../lib/supabase/client";
import { evaluatePayables } from "./no-show-compensations";
import { mapDatabaseOrderToLiveOrder, type LiveOrder } from "./orders";
import type { Database } from "../types/database";

export interface PlatformMetrics {
  total_users: number;
  total_stores: number;
  pending_stores: number;
  active_riders: number;
  total_orders: number;
  gross_sales_centavos: number;
}

export interface AdminUserItem {
  id: string;
  display_name: string;
  phone_number: string;
  account_status: "active" | "suspended";
  created_at: string;
  email: string;
  role: string;
  cod_strikes?: number;
  cod_eligible?: boolean;
}

export interface StoreApplication {
  id: string;
  name: string;
  slug: string;
  categories?: string[];
  address_text: string;
  barangay: string;
  approval_status: "pending" | "approved" | "rejected";
  archived_at?: string | null;
  created_at: string;
  public_phone: string | null;
  description: string;
  operating_hours?: string;
  latitude?: number | null;
  longitude?: number | null;
  verification_document_url?: string | null;
  cover_image_url?: string | null;
  owner_name?: string | null;
  owner_email?: string | null;
  owner_phone?: string | null;
  last_resubmitted_at?: string | null;
  tax_classification?: "non_vat" | "vat_registered" | string | null;
  tax_tin?: string | null;
  bir_cor_url?: string | null;
  tax_verified?: boolean | null;
}

export interface StoreMetrics {
  orders_today: number;
  gross_sales_centavos: number;
  active_orders: number;
  reservations_today: number;
  pending_reservations: number;
}

/**
 * Fetch high-level platform telemetry for System Admin overview
 */
export async function fetchPlatformMetricsWithStatus(): Promise<{
  data: PlatformMetrics | null;
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_platform_metrics");
    if (error || !data) {
      console.warn("Could not fetch platform metrics:", error?.message);
      return { data: null, error: error?.message || "Platform metrics unavailable." };
    }
    return { data: data as unknown as PlatformMetrics };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not fetch platform metrics.";
    console.warn("fetchPlatformMetrics exception:", err);
    return { data: null, error: message };
  }
}

export async function fetchPlatformMetrics(): Promise<PlatformMetrics | null> {
  const { data } = await fetchPlatformMetricsWithStatus();
  return data;
}

/**
 * Fetch all registered accounts across Mati City for System Admin user management
 */
export async function fetchAdminUsersWithStatus(): Promise<{
  data: AdminUserItem[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_list_users");
    if (error || !data) {
      console.warn("Could not list admin users:", error?.message);
      return { data: [], error: error?.message || "Could not load users." };
    }
    return { data: data as AdminUserItem[] };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load users.";
    console.warn("fetchAdminUsers exception:", err);
    return { data: [], error: message };
  }
}

export async function fetchAdminUsers(): Promise<AdminUserItem[]> {
  const { data } = await fetchAdminUsersWithStatus();
  return data;
}

/**
 * Suspend or reactivate a user account
 */
export async function setAdminUserAccountStatus(
  userId: string,
  newStatus: "active" | "suspended"
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_set_account_status", {
      target_user: userId,
      new_status: newStatus,
    });
    if (error) return { success: false, error: error.message };
    void notifyApplicationStatusEmail({
      applicantType: "user",
      status: newStatus === "suspended" ? "suspended" : "restored",
      targetId: userId,
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Grant or revoke platform role (admin, rider)
 */
export async function setAdminUserPlatformRole(
  userId: string,
  role: "admin" | "rider",
  enabled: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_set_platform_role", {
      target_user: userId,
      target_role: role,
      enabled,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Resets a customer's COD strikes to 0 and restores COD ordering eligibility (for administrative dispute resolution).
 */
export async function adminResetCustomerCodStrikes(
  userId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_reset_customer_cod_strikes", {
      target_user: userId,
    });
    if (error) {
      // Fallback direct profile update
      const { error: directError } = await supabase
        .from("profiles")
        .update({ cod_strikes: 0, cod_eligible: true, cod_suspended_until: null })
        .eq("id", userId);
      if (directError) return { success: false, error: directError.message };
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export interface CodReinstatementRequest {
  id: string;
  customer_id: string;
  display_name: string | null;
  contact_phone: string | null;
  cod_strikes: number;
  cod_suspended_until: string | null;
  message: string;
  status: "pending" | "approved" | "rejected";
  admin_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

/**
 * Lists customer COD reinstatement requests for admin review.
 */
export async function fetchCodReinstatementRequests(): Promise<{
  data: CodReinstatementRequest[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_list_cod_reinstatement_requests");
    if (error) return { data: [], error: error.message };
    return { data: (data as CodReinstatementRequest[]) ?? [] };
  } catch (err: any) {
    return { data: [], error: err?.message || "Could not load COD review requests." };
  }
}

/**
 * Approves or rejects a customer COD reinstatement request.
 * Approval clears strikes and ends the pause immediately.
 */
export async function resolveCodReinstatementRequest(
  requestId: string,
  approve: boolean,
  note?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_resolve_cod_reinstatement_request", {
      p_request_id: requestId,
      p_approve: approve,
      p_note: note?.trim() || undefined,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Could not resolve the review request." };
  }
}

/**
 * Permanently deletes a user account and all associated database records via System Admin RPC.
 */
export async function deleteAdminUser(userId: string): Promise<{
  success: boolean;
  deletedStoresCount?: number;
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    let recipientEmail: string | undefined;
    let recipientName: string | undefined;
    const { data: adminUsers } = await supabase.rpc("admin_list_users");
    if (Array.isArray(adminUsers)) {
      const target = (adminUsers as Array<{ id?: string; email?: string; display_name?: string }>).find(
        (u) => u.id === userId
      );
      if (target?.email) recipientEmail = target.email;
      if (target?.display_name) recipientName = target.display_name;
    }

    const { data, error } = await supabase.rpc("admin_delete_user", {
      target_user: userId,
    });
    if (error) {
      return { success: false, error: error.message };
    }
    if (recipientEmail) {
      void notifyApplicationStatusEmail({
        applicantType: "user",
        status: "deleted",
        targetId: userId,
        recipientEmail,
        recipientName,
      });
    }
    return {
      success: true,
      deletedStoresCount: (data as { deleted_stores_count?: number } | null)?.deleted_stores_count ?? 0,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Failed to delete user account.",
    };
  }
}

/**
 * Fetch all store applications for System Admin approval reviews
 */
export async function fetchAdminStoreApplicationsWithStatus(): Promise<{
  data: StoreApplication[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_list_store_applications");

    if (!error && Array.isArray(data)) {
      return { data: data as StoreApplication[] };
    }

    // Fallback to direct admin-scoped stores query if RPC isn't deployed yet
    const fallback = await supabase
      .from("stores")
      .select(
        "id, name, slug, categories, address_text, barangay, approval_status, archived_at, created_at, public_phone, description, operating_hours, verification_document_url, cover_image_url, last_resubmitted_at, tax_classification, tax_tin, bir_cor_url, tax_verified"
      )
      .order("created_at", { ascending: false });

    if (fallback.error || !fallback.data) {
      const errMsg = error?.message || fallback.error?.message || "Could not load store applications.";
      console.warn("Could not fetch store applications:", errMsg);
      return { data: [], error: errMsg };
    }
    return { data: fallback.data as StoreApplication[] };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load store applications.";
    console.warn("fetchAdminStoreApplications exception:", err);
    return { data: [], error: message };
  }
}

export async function fetchAdminStoreApplications(): Promise<StoreApplication[]> {
  const { data } = await fetchAdminStoreApplicationsWithStatus();
  return data;
}

async function notifyApplicationStatusEmail(params: {
  applicantType: "store" | "rider" | "user";
  status: "approved" | "rejected" | "suspended" | "restored" | "deleted";
  targetId: string;
  recipientEmail?: string;
  recipientName?: string;
}): Promise<void> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.functions.invoke("send-application-status-email", {
      body: params,
    });
    if (error) {
      console.warn("[services/admin] application status email notice:", error.message);
    }
  } catch (err: unknown) {
    console.warn("[services/admin] application status email exception:", err);
  }
}

/**
 * Verify or unverify a store's BIR VAT-Registered status
 */
export async function setStoreTaxVerified(
  storeId: string,
  verified: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_set_store_tax_verified" as never, {
      p_store_id: storeId,
      p_verified: verified,
    } as never);
    if (error) {
      return {
        success: false,
        error: error.message || "Could not update VAT verification status.",
      };
    }
    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error:
        err instanceof Error
          ? err.message
          : "Could not update VAT verification status.",
    };
  }
}

/**
 * Approve or reject a store registration
 */
export async function setStoreApproval(
  storeId: string,
  newStatus: "approved" | "rejected" | "pending"
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_set_store_approval", {
      target_store: storeId,
      new_status: newStatus,
    });
    if (error) return { success: false, error: error.message };
    if (newStatus === "approved" || newStatus === "rejected") {
      void notifyApplicationStatusEmail({
        applicantType: "store",
        status: newStatus,
        targetId: storeId,
      });
    }
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Suspend or reinstate an approved store using `admin_set_store_archived`.
 */
export async function setStoreSuspended(
  storeId: string,
  suspended: boolean
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_set_store_archived", {
      target_store: storeId,
      archived: suspended,
    });
    if (error) return { success: false, error: error.message };
    void notifyApplicationStatusEmail({
      applicantType: "store",
      status: suspended ? "suspended" : "restored",
      targetId: storeId,
    });
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Could not update store suspension status." };
  }
}

export async function requestStoreRevision(
  storeId: string,
  note: string
): Promise<void> {
  const supabase = getSupabaseClient("admin");
  const { error } = await supabase.rpc(
    "admin_request_store_revision" as never,
    {
      target_store: storeId,
      p_note: note.trim(),
    } as never
  );
  if (error) {
    throw new Error(error.message || "Could not request store revision.");
  }
}

export async function fetchStoreRevisionMeta(storeId: string): Promise<{
  revision_note: string | null;
  revision_requested_at: string | null;
}> {
  const supabase = getSupabaseClient("admin");
  const { data, error } = await supabase
    .from("stores")
    .select("revision_note, revision_requested_at")
    .eq("id", storeId)
    .maybeSingle();

  if (error || !data) {
    return { revision_note: null, revision_requested_at: null };
  }

  const row = data as unknown as {
    revision_note?: string | null;
    revision_requested_at?: string | null;
  };
  return {
    revision_note: row.revision_note ?? null,
    revision_requested_at: row.revision_requested_at ?? null,
  };
}

export interface StoreApplicationSnapshot {
  name?: string;
  slug?: string;
  categories?: string[];
  description?: string;
  public_phone?: string | null;
  address_text?: string;
  barangay?: string;
  operating_hours?: string;
  delivery_enabled?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  verification_document_url?: string | null;
  cover_image_url?: string | null;
  approval_status?: string;
  archived_at?: string | null;
}

export interface StoreApplicationHistoryItem {
  id: string;
  store_id: string;
  version_number: number;
  event_type:
    | "submitted"
    | "revision_requested"
    | "resubmitted"
    | "approved"
    | "rejected"
    | "suspended"
    | "reinstated";
  actor_user_id: string | null;
  actor_role: "merchant" | "admin" | "system";
  note: string | null;
  snapshot: StoreApplicationSnapshot;
  created_at: string;
}

export async function fetchStoreApplicationHistory(
  storeId: string
): Promise<StoreApplicationHistoryItem[]> {
  const supabase = getSupabaseClient("admin");
  const { data, error } = await supabase
    .from("store_application_history" as never)
    .select(
      "id, store_id, version_number, event_type, actor_user_id, actor_role, note, snapshot, created_at"
    )
    .eq("store_id", storeId)
    .order("created_at", { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }
  return data as unknown as StoreApplicationHistoryItem[];
}

/**
 * Fetch every store application history event (all stores, newest first) so
 * the System Admin notification bell can list one unique notification per
 * application version instead of overwriting a single item per store.
 */
export async function fetchAdminStoreApplicationEvents(): Promise<StoreApplicationHistoryItem[]> {
  const supabase = getSupabaseClient("admin");
  const { data, error } = await supabase
    .from("store_application_history" as never)
    .select("id, store_id, version_number, event_type, actor_user_id, actor_role, note, created_at")
    .order("created_at", { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }
  return data as unknown as StoreApplicationHistoryItem[];
}

/**
 * Fetch metrics for a specific store (orders, gross sales, table bookings)
 */
export async function fetchMerchantStoreMetrics(
  storeId: string
): Promise<StoreMetrics | null> {
  try {
    const supabase = getSupabaseClient("merchant");
    const { data, error } = await supabase.rpc("merchant_get_store_metrics", {
      p_store_id: storeId,
    });
    if (error || !data) {
      console.warn("Could not fetch store metrics:", error?.message);
      return null;
    }
    return data as unknown as StoreMetrics;
  } catch (err) {
    console.warn("fetchMerchantStoreMetrics exception:", err);
    return null;
  }
}

export interface MonthlyGmvItem {
  month: string;
  month_key: string;
  gross_sales_centavos: number;
  order_count: number;
}

export interface DiscoveryChannelsData {
  qr_checkins_count: number;
  orders_count: number;
  community_posts_count: number;
  total_interactions: number;
  qr_percent: number;
  direct_percent: number;
  social_percent: number;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

function toManilaMonthKey(isoTimestamp: string): string | null {
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) return null;
  const manila = new Date(parsed + MANILA_OFFSET_MS);
  return `${manila.getUTCFullYear()}-${String(manila.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function buildEmptyLast9MonthsManila(now: Date = new Date()): MonthlyGmvItem[] {
  const manilaNow = new Date(now.getTime() + MANILA_OFFSET_MS);
  const year = manilaNow.getUTCFullYear();
  const month = manilaNow.getUTCMonth();
  const items: MonthlyGmvItem[] = [];

  for (let i = 8; i >= 0; i--) {
    const bucket = new Date(Date.UTC(year, month - i, 1));
    items.push({
      month: MONTH_NAMES[bucket.getUTCMonth()],
      month_key: `${bucket.getUTCFullYear()}-${String(bucket.getUTCMonth() + 1).padStart(2, "0")}`,
      gross_sales_centavos: 0,
      order_count: 0,
    });
  }

  return items;
}

function getNineMonthStartIsoManila(now: Date = new Date()): string {
  const manilaNow = new Date(now.getTime() + MANILA_OFFSET_MS);
  const startUtcMs =
    Date.UTC(manilaNow.getUTCFullYear(), manilaNow.getUTCMonth() - 8, 1) - MANILA_OFFSET_MS;
  return new Date(startUtcMs).toISOString();
}

export function formatCompactPeso(pesos: number): string {
  const rounded = Math.round(pesos);
  if (rounded <= 0) return "₱0";
  if (rounded >= 10000) return `₱${Math.round(rounded / 1000)}k`;
  return `₱${rounded.toLocaleString("en-US")}`;
}

/**
 * Pure calculation helper: scales monthly GMV sales into normalized bar heights and peso labels.
 */
export function calculateMonthlyGmvBarHeights(
  data: MonthlyGmvItem[]
): { month: string; height: string; val: string }[] {
  if (!data || data.length === 0) return [];

  const maxSales = Math.max(...data.map((d) => Math.max(0, d.gross_sales_centavos)), 1);

  return data.map((item) => {
    const centavos = Math.max(0, item.gross_sales_centavos);
    const ratio = centavos / maxSales;
    const heightPercent =
      centavos === 0 ? "0%" : `${Math.max(8, Math.round(ratio * 95))}%`;

    return {
      month: item.month,
      height: heightPercent,
      val: formatCompactPeso(centavos / 100),
    };
  });
}

function allocateExactPercentages(counts: number[], total: number): number[] {
  if (total <= 0) return counts.map(() => 0);

  const exact = counts.map((c) => (c / total) * 100);
  const floors = exact.map((val) => Math.floor(val));
  let remainder = 100 - floors.reduce((sum, val) => sum + val, 0);

  const orderByFraction = exact
    .map((val, idx) => ({ idx, frac: val - Math.floor(val), count: counts[idx] }))
    .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : b.count - a.count));

  for (let i = 0; i < remainder; i++) {
    floors[orderByFraction[i % orderByFraction.length].idx] += 1;
  }

  return floors;
}

/**
 * Pure calculation helper: computes exact activity percentages across orders, QR check-ins, and community posts.
 */
export function calculateDiscoveryChannelRatios(
  qrCount: number,
  orderCount: number,
  communityPostsCount: number = 0
): DiscoveryChannelsData {
  const safeQr = Math.max(0, Math.round(qrCount));
  const safeOrders = Math.max(0, Math.round(orderCount));
  const safePosts = Math.max(0, Math.round(communityPostsCount));
  const total = safeQr + safeOrders + safePosts;

  if (total <= 0) {
    return {
      qr_checkins_count: 0,
      orders_count: 0,
      community_posts_count: 0,
      total_interactions: 0,
      qr_percent: 0,
      direct_percent: 0,
      social_percent: 0,
    };
  }

  const [directPercent, qrPercent, socialPercent] = allocateExactPercentages(
    [safeOrders, safeQr, safePosts],
    total
  );

  return {
    qr_checkins_count: safeQr,
    orders_count: safeOrders,
    community_posts_count: safePosts,
    total_interactions: total,
    qr_percent: qrPercent,
    direct_percent: directPercent,
    social_percent: socialPercent,
  };
}

/**
 * Fetch aggregated monthly GMV time-series from Supabase RPC or direct admin RLS order aggregation.
 */
export async function fetchMonthlyGmvTelemetry(): Promise<{
  items: MonthlyGmvItem[];
  error?: string;
}> {
  const emptyMonths = buildEmptyLast9MonthsManila();

  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_monthly_gmv");

    if (!error && Array.isArray(data) && data.length > 0) {
      return { items: data as unknown as MonthlyGmvItem[] };
    }

    const { data: orderRows, error: ordersError } = await supabase
      .from("orders")
      .select("total_centavos, created_at, status")
      .neq("status", "cancelled")
      .gte("created_at", getNineMonthStartIsoManila());

    if (!ordersError && Array.isArray(orderRows)) {
      const buckets = new Map<string, MonthlyGmvItem>(
        emptyMonths.map((item) => [item.month_key, { ...item }])
      );

      for (const row of orderRows) {
        const key = toManilaMonthKey(row.created_at);
        const bucket = key ? buckets.get(key) : undefined;
        if (bucket) {
          bucket.gross_sales_centavos += Number(row.total_centavos) || 0;
          bucket.order_count += 1;
        }
      }

      return { items: Array.from(buckets.values()) };
    }

    return {
      items: emptyMonths,
      error: ordersError?.message || error?.message || "Could not load monthly order volume.",
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load monthly order volume.";
    console.warn("fetchMonthlyGmvTelemetry exception:", err);
    return { items: emptyMonths, error: message };
  }
}

export async function fetchMonthlyGmv(): Promise<MonthlyGmvItem[]> {
  const { items } = await fetchMonthlyGmvTelemetry();
  return items;
}

/**
 * Fetch the most recent platform orders for the System Admin dashboard
 * (admin RLS). Used by the Recent Orders list with its View Order tracker.
 */
export async function fetchAdminRecentOrders(
  limit: number = 10
): Promise<{ data: LiveOrder[]; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase
      .from("orders")
      .select(
        "*, order_items(*), stores(name, address_text, public_phone, barangay, location), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)"
      )
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) return { data: [], error: error.message };
    return { data: (data || []).map(mapDatabaseOrderToLiveOrder) };
  } catch (err: unknown) {
    return {
      data: [],
      error: err instanceof Error ? err.message : "Could not load recent orders.",
    };
  }
}

/**
 * Fetch real activity counts and percentages from Supabase RPC or direct admin RLS queries.
 */
export async function fetchDiscoveryChannelsTelemetry(): Promise<{
  data: DiscoveryChannelsData;
  error?: string;
}> {
  const zeroData = calculateDiscoveryChannelRatios(0, 0, 0);

  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_discovery_channels");
    const parsed = data as Partial<DiscoveryChannelsData> | null;

    if (
      !error &&
      parsed &&
      typeof parsed.orders_count === "number" &&
      typeof parsed.qr_checkins_count === "number" &&
      typeof parsed.community_posts_count === "number"
    ) {
      return {
        data: calculateDiscoveryChannelRatios(
          parsed.qr_checkins_count,
          parsed.orders_count,
          parsed.community_posts_count
        ),
      };
    }

    const [ordersRes, visitsRes, postsRes] = await Promise.all([
      supabase.from("orders").select("id", { count: "exact", head: true }).neq("status", "cancelled"),
      supabase
        .from("store_visits")
        .select("id", { count: "exact", head: true })
        .eq("verified_via", "qr_scan"),
      supabase.from("community_posts").select("id", { count: "exact", head: true }),
    ]);

    const firstError = ordersRes.error || visitsRes.error || postsRes.error;
    if (!firstError) {
      return {
        data: calculateDiscoveryChannelRatios(
          visitsRes.count ?? 0,
          ordersRes.count ?? 0,
          postsRes.count ?? 0
        ),
      };
    }

    return {
      data: zeroData,
      error: firstError.message || error?.message || "Could not load activity breakdown.",
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load activity breakdown.";
    console.warn("fetchDiscoveryChannelsTelemetry exception:", err);
    return { data: zeroData, error: message };
  }
}

export async function fetchDiscoveryChannels(): Promise<DiscoveryChannelsData> {
  const { data } = await fetchDiscoveryChannelsTelemetry();
  return data;
}

export interface RiderApplicationItem {
  id: string;
  display_name: string;
  email: string;
  phone_number: string;
  account_status: "active" | "suspended";
  created_at: string;
  is_approved_rider: boolean;
  vehicle_info?: string;
  barangay?: string;
  license_number?: string;
  license_expiry?: string;
  license_document_url?: string;
  license_back_document_url?: string;
  vehicle_document_url?: string;
  rider_application_status?: "pending" | "approved" | "suspended" | "rejected" | string | null;
  revision_note?: string | null;
  revision_requested_at?: string | null;
  last_resubmitted_at?: string | null;
  driver_instapay_qr_url?: string | null;
}

export type RiderApplicationStatus = "pending" | "approved" | "suspended" | "rejected";
export type RiderApplicationDecision = "approved" | "rejected" | "suspended";

/**
 * Canonical courier application status used by both the Applications page and
 * the dashboard telemetry so their pending counts cannot drift apart.
 * Prefers the explicit review status from the admin RPC; falls back to the
 * legacy role/account-status derivation for older rows.
 */
export function getRiderApplicationStatus(
  rider: Pick<
    RiderApplicationItem,
    "account_status" | "is_approved_rider" | "rider_application_status"
  >
): RiderApplicationStatus {
  const explicit = rider.rider_application_status;
  if (explicit === "approved" || explicit === "rejected" || explicit === "suspended" || explicit === "pending") {
    return explicit;
  }
  if (rider.account_status === "suspended") return "suspended";
  if ((rider.account_status as string) === "rejected") return "rejected";
  return rider.is_approved_rider ? "approved" : "pending";
}

/**
 * Fetches rider applications across Mati City for System Admin courier onboarding review.
 */
export async function fetchAdminRiderApplicationsWithStatus(): Promise<{
  data: RiderApplicationItem[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data: rows, error } = await supabase.rpc("admin_list_rider_applications");
    if (error || !rows) {
      return { data: [], error: error?.message || "Could not load rider applications." };
    }

    const riderItems: RiderApplicationItem[] = (rows as any[]).map((u) => ({
      id: u.id,
      display_name: u.display_name || "Mati Courier",
      email: u.email || "",
      phone_number: u.phone_number || "",
      account_status: u.account_status,
      created_at: u.created_at,
      is_approved_rider: Boolean(u.is_approved_rider),
      vehicle_info: u.vehicle_info || "Motorcycle",
      barangay: u.barangay || "Mati City",
      license_document_url: u.license_document_url || "",
      license_back_document_url: u.license_back_document_url || "",
      vehicle_document_url: u.vehicle_document_url || "",
      rider_application_status:
        (u.rider_application_status as RiderApplicationStatus | null | undefined) ?? null,
      license_number: u.license_number || "",
      license_expiry: u.license_expiry || "",
      revision_note: u.revision_note ?? null,
      revision_requested_at: u.revision_requested_at ?? null,
      last_resubmitted_at: u.last_resubmitted_at ?? null,
    }));

    return { data: riderItems };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Could not load rider applications.";
    return { data: [], error: message };
  }
}

export async function fetchAdminRiderApplications(): Promise<RiderApplicationItem[]> {
  const { data } = await fetchAdminRiderApplicationsWithStatus();
  return data;
}

/**
 * Review a courier application with an explicit decision.
 * Preferred over setRiderApproval because it distinguishes rejected applicants
 * from suspended (previously approved) riders.
 */
export async function reviewRiderApplication(
  userId: string,
  decision: RiderApplicationDecision,
  options?: { isRestore?: boolean }
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_review_rider_application", {
      target_user: userId,
      decision,
    });
    if (error) return { success: false, error: error.message };
    void notifyApplicationStatusEmail({
      applicantType: "rider",
      status: decision === "approved" && options?.isRestore ? "restored" : decision,
      targetId: userId,
    });
    return { success: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to update rider application.";
    return { success: false, error: message };
  }
}

/**
 * Approves or suspends a rider application (compat wrapper).
 */
export async function setRiderApproval(
  userId: string,
  approved: boolean
): Promise<{ success: boolean; error?: string }> {
  return reviewRiderApplication(userId, approved ? "approved" : "suspended");
}

/**
 * Ask a courier applicant to update part of their application before it can be
 * approved. Mirrors `requestStoreRevision`; the note is stored in the rider's
 * auth metadata and an immutable history entry is recorded server-side.
 */
export async function requestRiderRevision(
  riderId: string,
  note: string
): Promise<void> {
  const supabase = getSupabaseClient("admin");
  const { error } = await supabase.rpc(
    "admin_request_rider_revision" as never,
    {
      target_user: riderId,
      p_note: note.trim(),
    } as never
  );
  if (error) {
    throw new Error(error.message || "Could not request courier revision.");
  }
}

export interface RiderApplicationSnapshot {
  display_name?: string;
  email?: string;
  phone_number?: string;
  account_status?: string;
  default_barangay?: string | null;
  vehicle_info?: string;
  barangay?: string;
  license_number?: string;
  license_expiry?: string;
  license_document_url?: string;
  license_back_document_url?: string;
  vehicle_document_url?: string;
  rider_application_status?: string;
  revision_note?: string | null;
  revision_requested_at?: string | null;
}

export interface RiderApplicationHistoryItem {
  id: string;
  rider_id: string;
  version_number: number;
  event_type:
    | "submitted"
    | "revision_requested"
    | "resubmitted"
    | "approved"
    | "rejected"
    | "suspended"
    | "reinstated";
  actor_user_id: string | null;
  actor_role: "rider" | "admin" | "system";
  note: string | null;
  snapshot: RiderApplicationSnapshot;
  created_at: string;
}

export async function fetchRiderApplicationHistory(
  riderId: string
): Promise<RiderApplicationHistoryItem[]> {
  const supabase = getSupabaseClient("admin");
  const { data, error } = await supabase
    .from("rider_application_history" as never)
    .select(
      "id, rider_id, version_number, event_type, actor_user_id, actor_role, note, snapshot, created_at"
    )
    .eq("rider_id", riderId)
    .order("created_at", { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }
  return data as unknown as RiderApplicationHistoryItem[];
}

/**
 * Fetch every rider application history event (all couriers, newest first)
 * so the System Admin notification bell can list one unique notification
 * per application version instead of overwriting a single item per rider.
 */
export async function fetchAdminRiderApplicationEvents(): Promise<RiderApplicationHistoryItem[]> {
  const supabase = getSupabaseClient("admin");
  const { data, error } = await supabase
    .from("rider_application_history" as never)
    .select("id, rider_id, version_number, event_type, actor_user_id, actor_role, note, created_at")
    .order("created_at", { ascending: false });

  if (error || !Array.isArray(data)) {
    return [];
  }
  return data as unknown as RiderApplicationHistoryItem[];
}

/**
 * Subscribe to store application / status changes for System Admin
 */
export function subscribeToAdminStores(onChange: () => void): () => void {
  const supabase = getSupabaseClient("admin");
  const channel = supabase
    .channel(`admin_stores_changes_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "stores",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Subscribe to user and profile changes for System Admin
 */
export function subscribeToAdminUsers(onChange: () => void): () => void {
  const supabase = getSupabaseClient("admin");
  const channel = supabase
    .channel(`admin_users_changes_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "profiles",
      },
      () => {
        onChange();
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "rider_application_history",
      },
      () => {
        onChange();
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "store_application_history",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

/**
 * Subscribe to COD reinstatement request changes for System Admin.
 */
export function subscribeToAdminCodReviews(onChange: () => void): () => void {
  const supabase = getSupabaseClient("admin");
  const channel = supabase
    .channel(`admin_cod_reviews_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "cod_reinstatement_requests",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export interface RiderRemittanceReportItem {
  id: string;
  order_id: string;
  order_number: string;
  store_id: string;
  store_name: string;
  rider_id: string | null;
  rider_name: string;
  rider_email: string;
  amount_centavos: number;
  reason: string;
  details: string | null;
  status: "pending" | "resolved" | "dismissed";
  admin_action: string | null;
  admin_notes: string | null;
  created_at: string;
  resolved_at: string | null;
}

export async function fetchAdminRemittanceReportsWithStatus(): Promise<{
  data: RiderRemittanceReportItem[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_list_remittance_reports");
    if (error) {
      return { data: [], error: error.message || "Could not load rider cash reports." };
    }
    return { data: (data || []) as RiderRemittanceReportItem[] };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load rider cash reports.";
    return { data: [], error: message };
  }
}

export type RemittanceReportResolutionAction = "suspend_rider" | "mark_settled" | "dismiss";

export async function resolveAdminRemittanceReport(
  reportId: string,
  action: RemittanceReportResolutionAction,
  options?: { riderId?: string | null; notes?: string }
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_resolve_remittance_report", {
      p_report_id: reportId,
      p_action: action,
      p_notes: options?.notes || undefined,
    });
    if (error) return { success: false, error: error.message };

    if (action === "suspend_rider" && options?.riderId) {
      void notifyApplicationStatusEmail({
        applicantType: "rider",
        status: "suspended",
        targetId: options.riderId,
      });
    }
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to resolve rider cash report.";
    return { success: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// Support dispute system (Phase 1 schema, 20261213000100–00300).
// Internal console keeps System Admin naming; end users see "Support Team".
// ---------------------------------------------------------------------------

export interface SupportQueueItem {
  id: string;
  case_type: string;
  order_id: string | null;
  order_number: string | null;
  reservation_id: string | null;
  reservation_number: string | null;
  reservation_date: string | null;
  reservation_time: string | null;
  party_size: number | null;
  reservation_status: string | null;
  compensation_id: string | null;
  compensation_status: string | null;
  amount_centavos: number | null;
  store_id: string | null;
  store_name: string | null;
  opened_by: string;
  opened_by_name: string | null;
  against_user_id: string | null;
  against_user_name: string | null;
  reason_category: string;
  details: string;
  evidence_url: string | null;
  status: string;
  created_at: string;
}

export async function fetchAdminSupportQueue(
  limit: number = 100
): Promise<{ data: SupportQueueItem[]; error?: string }> {
  // Lazy lifecycle evaluation across all payables (best-effort) so the
  // queue never shows stale pending-confirmation/expired states.
  await evaluatePayables("admin");
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_support_queue", {
      p_limit: limit,
    });
    if (error) {
      return { data: [], error: error.message || "Could not load Support cases." };
    }
    return { data: (data as SupportQueueItem[] | null) || [] };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load Support cases.";
    return { data: [], error: message };
  }
}

export async function fetchAdminSupportHistory(
  limit: number = 100
): Promise<{ data: SupportQueueItem[]; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase
      .from("support_dispute_cases")
      .select(
        `
        id,
        case_type,
        order_id,
        reservation_id,
        compensation_id,
        store_id,
        opened_by,
        against_user_id,
        reason_category,
        details,
        evidence_url,
        status,
        created_at,
        resolved_at,
        orders:order_id (order_number),
        table_reservations:reservation_id (reservation_number, reservation_date, reservation_time, party_size, status),
        rider_no_show_compensations:compensation_id (status, amount_centavos),
        stores:store_id (name),
        opener:opened_by (display_name),
        against:against_user_id (display_name)
      `
      )
      .not("status", "in", "(open,under_review)")
      .order("resolved_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      return { data: [], error: error.message || "Could not load Support case history." };
    }

    const mapped: SupportQueueItem[] = (data || []).map((row: Record<string, unknown>) => {
      const orderRel = row.orders as { order_number?: string | null } | null;
      const resRel = row.table_reservations as {
        reservation_number?: string | null;
        reservation_date?: string | null;
        reservation_time?: string | null;
        party_size?: number | null;
        status?: string | null;
      } | null;
      const compRel = row.rider_no_show_compensations as {
        status?: string | null;
        amount_centavos?: number | null;
      } | null;
      const storeRel = row.stores as { name?: string | null } | null;
      const openerRel = row.opener as { display_name?: string | null } | null;
      const againstRel = row.against as { display_name?: string | null } | null;

      return {
        id: String(row.id),
        case_type: String(row.case_type || ""),
        order_id: row.order_id ? String(row.order_id) : null,
        order_number: orderRel?.order_number ?? null,
        reservation_id: row.reservation_id ? String(row.reservation_id) : null,
        reservation_number: resRel?.reservation_number ?? null,
        reservation_date: resRel?.reservation_date ?? null,
        reservation_time: resRel?.reservation_time ?? null,
        party_size: typeof resRel?.party_size === "number" ? resRel.party_size : null,
        reservation_status: resRel?.status ?? null,
        compensation_id: row.compensation_id ? String(row.compensation_id) : null,
        compensation_status: compRel?.status ?? null,
        amount_centavos: typeof compRel?.amount_centavos === "number" ? compRel.amount_centavos : null,
        store_id: row.store_id ? String(row.store_id) : null,
        store_name: storeRel?.name ?? null,
        opened_by: String(row.opened_by || ""),
        opened_by_name: openerRel?.display_name ?? null,
        against_user_id: row.against_user_id ? String(row.against_user_id) : null,
        against_user_name: againstRel?.display_name ?? null,
        reason_category: String(row.reason_category || ""),
        details: String(row.details || ""),
        evidence_url: row.evidence_url ? String(row.evidence_url) : null,
        status: String(row.status || "resolved"),
        created_at: String(row.created_at || ""),
      };
    });

    return { data: mapped };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load Support case history.";
    return { data: [], error: message };
  }
}

export async function fetchAdminNoShowReviewQueue(
  limit: number = 100
): Promise<{ data: SupportQueueItem[]; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_no_show_review_queue", {
      p_limit: limit,
    });
    if (error) {
      return { data: [], error: error.message || "Could not load no-show reviews." };
    }
    return { data: (data as SupportQueueItem[] | null) || [] };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load no-show reviews.";
    return { data: [], error: message };
  }
}

export interface SupportCaseResolutionInput {
  reportedFinding: "no_violation" | "minor" | "major";
  reporterFinding: "valid" | "unfounded_good_faith" | "proven_false";
  reportedFaultSeverity?: "minor" | "major" | null;
  reporterFaultSeverity?: "minor" | "major" | null;
  reverseStrike?: boolean;
  note: string;
}

/** Bilateral ruling on any Support case (atomic server-side). */
export async function resolveAdminSupportCase(
  caseId: string,
  input: SupportCaseResolutionInput
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_resolve_support_case", {
      p_case_id: caseId,
      p_reported_finding: input.reportedFinding,
      p_reporter_finding: input.reporterFinding,
      p_reported_fault_severity: input.reportedFaultSeverity ?? undefined,
      p_reporter_fault_severity: input.reporterFaultSeverity ?? undefined,
      p_reverse_strike: input.reverseStrike ?? false,
      p_note: input.note,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to resolve the Support case.";
    return { success: false, error: message };
  }
}

export interface NoShowDisputeResolutionInput {
  decision: "pay_rider" | "deny" | "inconclusive_pay";
  faultSeverity?: "minor" | "major" | null;
  reporterFinding?: "valid" | "unfounded_good_faith" | "proven_false";
  reporterFaultSeverity?: "minor" | "major" | null;
  note: string;
  /** Set only when the underlying no-show itself was proven fake. */
  reverseStrike?: boolean;
}

/** All-or-nothing ruling on a disputed no-show compensation. */
export async function resolveAdminNoShowDispute(
  compId: string,
  input: NoShowDisputeResolutionInput
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_resolve_no_show_dispute", {
      p_comp_id: compId,
      p_decision: input.decision,
      p_fault_severity: input.faultSeverity ?? undefined,
      p_reporter_finding: input.reporterFinding ?? "valid",
      p_reporter_fault_severity: input.reporterFaultSeverity ?? undefined,
      p_note: input.note,
      p_reverse_strike: input.reverseStrike ?? false,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to resolve the no-show dispute.";
    return { success: false, error: message };
  }
}

export interface SuspensionReviewQueueItem {
  id: string;
  user_id: string;
  display_name: string | null;
  contact_phone: string | null;
  account_status: string | null;
  domain: string;
  severity: string;
  linked_type: string | null;
  linked_id: string | null;
  ruling_summary: string;
  created_at: string;
}

export async function fetchAdminSuspensionReviewQueue(): Promise<{
  data: SuspensionReviewQueueItem[];
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_suspension_review_queue");
    if (error) {
      return { data: [], error: error.message || "Could not load suspension reviews." };
    }
    return { data: (data as SuspensionReviewQueueItem[] | null) || [] };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load suspension reviews.";
    return { data: [], error: message };
  }
}

export async function recordAdminFault(input: {
  userId: string;
  domain:
    | "no_show_compensation"
    | "remittance"
    | "community"
    | "cod_account"
    | "rider_ops"
    | "merchant_ops";
  severity: "minor" | "major";
  linkedType: string;
  linkedId: string;
  summary: string;
}): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_record_fault", {
      p_user_id: input.userId,
      p_domain: input.domain,
      p_severity: input.severity,
      p_linked_type: input.linkedType,
      p_linked_id: input.linkedId,
      p_summary: input.summary,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to record the fault.";
    return { success: false, error: message };
  }
}

export async function clearAdminFault(
  faultId: string,
  note: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_clear_fault", {
      p_fault_id: faultId,
      p_note: note,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to clear the fault.";
    return { success: false, error: message };
  }
}

export async function completeAdminSuspensionReview(
  faultId: string,
  action: "warned" | "restricted" | "suspended" | "no_action",
  note: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_complete_suspension_review", {
      p_fault_id: faultId,
      p_action: action,
      p_note: note,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to complete the suspension review.";
    return { success: false, error: message };
  }
}

/** Reverses ONE customer COD strike (proven-fake no-show ruling only). */
export async function decrementCustomerCodStrike(
  customerId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { error } = await supabase.rpc("admin_decrement_cod_strike", {
      p_customer_id: customerId,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to reverse the COD strike.";
    return { success: false, error: message };
  }
}

export interface Account360Fault {
  id: string;
  domain: string;
  severity: string;
  linked_type: string | null;
  linked_id: string | null;
  ruling_summary: string;
  review_status: string;
  review_action: string | null;
  cleared_at: string | null;
  created_at: string;
}

export interface Account360 {
  profile: {
    id: string;
    display_name: string | null;
    contact_phone: string | null;
    account_status: string | null;
    cod_strikes: number;
    cod_eligible: boolean;
    cod_suspended_until: string | null;
    created_at: string | null;
  } | null;
  platform_roles: string[];
  store_memberships: Array<{
    store_id: string;
    store_name: string | null;
    role: string;
    is_active: boolean;
  }>;
  faults: Account360Fault[];
  fault_counts: {
    minor_90d: number;
    major_total: number;
    pending_review: number;
  };
  open_cases: Array<Record<string, unknown>>;
  reporter_pattern: {
    unfounded_90d: number;
    proven_false_90d: number;
    resolved_total: number;
  };
  recent_orders: Array<Record<string, unknown>>;
  rider_stats: {
    no_show_compensations: number;
    disputed_compensations: number;
    delivered_orders: number;
  };
  merchant_stats: {
    store_no_show_compensations: number;
    pending_returns: number;
  };
}

/** One admin-only snapshot: identity, COD standing, faults, open cases. */
export async function fetchAdminAccount360(
  userId: string
): Promise<{ data: Account360 | null; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_account360", {
      p_user_id: userId,
    });
    if (error) {
      return { data: null, error: error.message || "Could not load Account 360." };
    }
    return { data: (data as Account360 | null) || null };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load Account 360.";
    return { data: null, error: message };
  }
}

/**
 * Subscribe to Support case + compensation changes for System Admin
 * (queue refresh + sidebar badges).
 */
export function subscribeToAdminSupportCases(onChange: () => void): () => void {
  const supabase = getSupabaseClient("admin");
  const channel = supabase
    .channel(`admin_support_cases_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "support_dispute_cases",
      },
      () => {
        onChange();
      }
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "rider_no_show_compensations",
      },
      () => {
        onChange();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export interface SupportCounts {
  support_open: number;
  no_show_open: number;
  suspension_review_pending: number;
}

export async function fetchAdminSupportCounts(): Promise<{
  data: SupportCounts | null;
  error?: string;
}> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_support_counts");
    if (error) {
      return { data: null, error: error.message || "Could not load Support counts." };
    }
    return { data: (data as SupportCounts | null) || null };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load Support counts.";
    return { data: null, error: message };
  }
}

export interface SupportCaseDetailParty {
  id: string;
  display_name: string | null;
  contact_phone: string | null;
  account_status: string | null;
  cod_strikes: number;
  cod_eligible: boolean;
  cod_suspended_until: string | null;
  created_at: string | null;
}

export interface SupportCaseDetailFault {
  id: string;
  domain: string;
  severity: string;
  ruling_summary: string;
  review_status: string;
  review_action: string | null;
  cleared_at: string | null;
  created_at: string;
}

export interface SupportCaseDetail {
  case: Record<string, unknown> & {
    id: string;
    case_type: string;
    order_id: string | null;
    reservation_id: string | null;
    compensation_id: string | null;
    store_id: string | null;
    opened_by: string;
    against_user_id: string | null;
    reason_category: string;
    details: string;
    evidence_url: string | null;
    status: string;
    created_at: string;
  };
  order: (Record<string, unknown> & {
    order_number?: string | null;
    status?: string | null;
    total_centavos?: number | null;
    delivery_fee_centavos?: number | null;
    subtotal_centavos?: number | null;
    notes?: string | null;
    customer_latitude?: number | null;
    customer_longitude?: number | null;
    courier_latitude?: number | null;
    courier_longitude?: number | null;
  }) | null;
  reservation?: (Record<string, unknown> & {
    id: string;
    reservation_number?: string | null;
    status?: string | null;
    reservation_date?: string | null;
    reservation_time?: string | null;
    party_size?: number | null;
    seating_preference?: string | null;
    special_notes?: string | null;
    store_notes?: string | null;
    customer_name?: string | null;
    customer_phone?: string | null;
  }) | null;
  compensation: (Record<string, unknown> & {
    id: string;
    status: string;
    amount_centavos: number;
    food_total_centavos: number;
    return_checkin_at: string | null;
    return_lat: number | null;
    return_lng: number | null;
    return_photo_url: string | null;
    return_photo_sha256: string | null;
    disposition_action: string | null;
    disposition_source: string | null;
    payout_checkin_at: string | null;
    rider_paid_at: string | null;
    expires_at: string | null;
    dispute_reason: string | null;
    dispute_details: string | null;
  }) | null;
  store: (Record<string, unknown> & {
    id: string;
    name: string | null;
    no_show_food_policy?: string | null;
  }) | null;
  reporter: SupportCaseDetailParty | null;
  against: SupportCaseDetailParty | null;
  reporter_faults: SupportCaseDetailFault[];
  against_faults: SupportCaseDetailFault[];
  reporter_pattern: {
    unfounded_90d: number;
    proven_false_90d: number;
    resolved_total: number;
  } | null;
  against_pattern: {
    pending_review: number;
    major_total: number;
    minor_90d: number;
  } | null;
}

export async function fetchAdminSupportCaseDetail(
  caseId: string
): Promise<{ data: SupportCaseDetail | null; error?: string }> {
  try {
    const supabase = getSupabaseClient("admin");
    const { data, error } = await supabase.rpc("admin_get_support_case_detail", {
      p_case_id: caseId,
    });
    if (error) {
      return { data: null, error: error.message || "Could not load the Support case." };
    }
    return { data: (data as SupportCaseDetail | null) || null };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Could not load the Support case.";
    return { data: null, error: message };
  }
}


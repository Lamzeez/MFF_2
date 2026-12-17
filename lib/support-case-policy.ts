/**
 * Unified Support report/dispute taxonomy.
 *
 * Keep in sync with supabase/migrations/20261213000100_support_case_tables.sql.
 * "Support"/"Support Team" is the USER-FACING name; the internal console
 * keeps its System Admin naming (Reports_And_Suspensions.txt P16).
 * One shared `support_dispute_cases` table holds every case type.
 */

export const SUPPORT_CASE_TYPES = [
  "no_show_report",
  "no_show_compensation",
  "rider_conduct",
  "store_conduct",
  "delivery_issue",
  "remittance",
  "community",
  "cod_reinstatement",
  "reservation_no_show",
  "reservation_issue",
  "other",
] as const;

export type SupportCaseType = (typeof SUPPORT_CASE_TYPES)[number];

/** Case types a user can open through the generic "Report to Support" RPC. */
export const USER_REPORTABLE_CASE_TYPES: readonly SupportCaseType[] = [
  "rider_conduct",
  "store_conduct",
  "delivery_issue",
  "other",
];

export type SupportCaseStatus = "open" | "under_review" | "resolved";

/** Finding recorded for the REPORTED party. */
export type ReportedFinding = "no_violation" | "minor" | "major";

/**
 * Finding recorded for the REPORTER. Only `proven_false` can carry a fault;
 * `unfounded_good_faith` is pattern-tracked only.
 */
export type ReporterFinding = "valid" | "unfounded_good_faith" | "proven_false";

export type FaultSeverity = "minor" | "major";

/** Minimum detail length for a reviewable case (mirrors the DB check). */
export const SUPPORT_CASE_MIN_DETAILS_LENGTH = 10;
export const SUPPORT_CASE_MAX_DETAILS_LENGTH = 1000;

/** Customer contest reasons for a no-show report. */
export const CUSTOMER_NO_SHOW_DISPUTE_REASONS = [
  "i_was_present",
  "wrong_address",
  "contacted_rider",
  "other",
] as const;

export type CustomerNoShowDisputeReason =
  (typeof CUSTOMER_NO_SHOW_DISPUTE_REASONS)[number];

/**
 * Level-1 (mandatory Support queue) triggers: contested or flagged cases.
 * Routine validated no-shows are Level 0 — drill-down only, never queued.
 */
export function isLevelOneSupportCase(caseType: SupportCaseType): boolean {
  return (
    caseType === "no_show_report" ||
    caseType === "no_show_compensation" ||
    caseType === "reservation_no_show"
  );
}

/** Profile Contact Support intake kinds (create_contact_support_case). */
export type ContactSupportIntakeType = "bug_report" | "order_case" | "reservation_case";

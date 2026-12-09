/**
 * Canonical customer COD-delivery restriction policy.
 *
 * Keep these values in sync with
 * supabase/migrations/20261210000100_cod_strike_recovery_policy.sql.
 */

/** No-shows allowed before COD delivery is paused. */
export const COD_STRIKE_LIMIT = 2;

/** Length of the automatic pause once the strike limit is reached. */
export const COD_PAUSE_DAYS = 30;

/**
 * Formats the end of a COD pause for display, for example "Jan 9, 2027".
 * Returns null when the value is missing or not a valid date.
 */
export function formatCodPauseDate(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

import "expo-sqlite/localStorage/install";
import "../crypto-polyfill";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthPortalScope } from "../../types/auth";
import type { Database } from "../../types/database";
import { createEphemeralSupabaseClient, createScopedSupabaseClients } from "./core";

// Expo SDK 57 supplies URL globally; no additional URL polyfill is needed.
// SQLite session storage persists tokens; it is NOT encrypted secret storage.
export const getScopedSupabaseClient = createScopedSupabaseClients(() => localStorage, true);

export const getSupabaseClient = (scope: AuthPortalScope = "customer") =>
  getScopedSupabaseClient(scope);

let authProbeClient: SupabaseClient<Database> | null = null;

/** Lazily-created throwaway client for role discovery during centralized sign-in. */
export const getAuthProbeClient = (): SupabaseClient<Database> => {
  if (!authProbeClient) authProbeClient = createEphemeralSupabaseClient();
  return authProbeClient;
};

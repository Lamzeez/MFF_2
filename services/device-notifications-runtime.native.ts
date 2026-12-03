import { Platform } from "react-native";
import * as Device from "expo-device";
import Constants, { ExecutionEnvironment } from "expo-constants";
import type { DeviceNotificationsRuntime } from "./device-notifications-runtime";

/**
 * Native (Android / iOS) runtime bridge using static imports and a Metro-statically-bundled
 * literal `require("expo-notifications")` guarded against Android Expo Go.
 *
 * Since Expo SDK 53+, top-level evaluation of `expo-notifications` on Android inside Expo Go
 * throws an uncaught RedBox error because Android remote push notifications were removed
 * from Expo Go. Skipping evaluation when running inside Android Expo Go keeps `npx expo start`
 * clean while preserving full native push notifications in standalone EAS APK builds.
 */
let cachedNotificationsModule: any | null | undefined;

function loadNativeNotificationsModule(): any | null {
  if (cachedNotificationsModule !== undefined) {
    return cachedNotificationsModule;
  }

  const isExpoGo =
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    Constants.appOwnership === "expo";

  if (Platform.OS === "android" && isExpoGo) {
    cachedNotificationsModule = null;
    return null;
  }

  try {
    // Literal string require() is statically resolved by Metro for EAS APK builds
    // without triggering expo-notifications' Android Expo Go side-effect error.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedNotificationsModule = require("expo-notifications");
  } catch {
    cachedNotificationsModule = null;
  }

  return cachedNotificationsModule;
}

export function getDeviceNotificationsRuntime(): DeviceNotificationsRuntime {
  const easProjectId =
    (Constants?.expoConfig as any)?.extra?.eas?.projectId ??
    (Constants as any)?.easConfig?.projectId ??
    null;

  return {
    platformOS: Platform.OS,
    notifications: loadNativeNotificationsModule(),
    device: Device,
    easProjectId: typeof easProjectId === "string" ? easProjectId : null,
  };
}

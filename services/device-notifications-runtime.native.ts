import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import type { DeviceNotificationsRuntime } from "./device-notifications-runtime";

/**
 * Native (Android / iOS) runtime bridge using static imports so Metro bundles
 * react-native, expo-notifications, and expo-device cleanly without dynamic require().
 */
export function getDeviceNotificationsRuntime(): DeviceNotificationsRuntime {
  const easProjectId =
    (Constants?.expoConfig as any)?.extra?.eas?.projectId ??
    (Constants as any)?.easConfig?.projectId ??
    null;

  return {
    platformOS: Platform.OS,
    notifications: Notifications,
    device: Device,
    easProjectId: typeof easProjectId === "string" ? easProjectId : null,
  };
}

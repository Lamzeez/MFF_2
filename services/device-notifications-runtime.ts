export interface DeviceNotificationsRuntime {
  platformOS: string;
  notifications: any | null;
  device: any | null;
  easProjectId: string | null;
}

/**
 * Default (Web & Node test) runtime bridge.
 * Metro automatically resolves `device-notifications-runtime.native.ts` on Android and iOS builds.
 */
export function getDeviceNotificationsRuntime(): DeviceNotificationsRuntime {
  return {
    platformOS: "web",
    notifications: null,
    device: null,
    easProjectId: null,
  };
}

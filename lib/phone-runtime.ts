export interface PhoneRuntime {
  platformOS: string;
  alert: ((title: string, message?: string) => void) | null;
  canOpenURL: ((url: string) => Promise<boolean>) | null;
  openURL: ((url: string) => Promise<unknown>) | null;
}

/**
 * Default (Web & Node test) phone runtime bridge.
 * Metro automatically resolves `phone-runtime.native.ts` on Android and iOS builds.
 */
export function getPhoneRuntime(): PhoneRuntime {
  return {
    platformOS: "web",
    alert: null,
    canOpenURL: null,
    openURL: null,
  };
}

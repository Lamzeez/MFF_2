/**
 * Default (Web & Node test) runtime platform detector.
 * Metro automatically resolves `platform-os.native.ts` on Android and iOS builds.
 */
export function detectRuntimePlatformOS(): string {
  if (typeof process !== "undefined" && process.env?.EXPO_OS) {
    return process.env.EXPO_OS;
  }
  return "web";
}

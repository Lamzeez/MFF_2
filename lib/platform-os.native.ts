import { Platform } from "react-native";

/**
 * Native (Android / iOS) runtime platform detector using a static react-native import
 * so Metro never emits an unresolvable dynamic require() in Hermes bundles.
 */
export function detectRuntimePlatformOS(): string {
  return Platform.OS;
}

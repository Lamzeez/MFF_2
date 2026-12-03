import { Alert, Linking, Platform } from "react-native";
import type { PhoneRuntime } from "./phone-runtime";

/**
 * Native (Android / iOS) phone runtime bridge using static react-native imports
 * so Metro never emits an unresolvable dynamic require() in Hermes bundles.
 */
export function getPhoneRuntime(): PhoneRuntime {
  return {
    platformOS: Platform.OS,
    alert: (title: string, message?: string) => Alert.alert(title, message),
    canOpenURL: (url: string) => Linking.canOpenURL(url),
    openURL: (url: string) => Linking.openURL(url),
  };
}

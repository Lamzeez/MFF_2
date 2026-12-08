import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  emitMerchantNavigateTab,
  subscribeMerchantNavigateTab,
  type MerchantTabKey,
} from "../../lib/merchant-subscription-sync";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf-8");

test("EAS & app.json Android APK configuration is complete for 3-role app", () => {
  const appJson = JSON.parse(read("app.json"));
  assert.equal(appJson.expo.scheme, "mff");
  assert.equal(appJson.expo.android.package, "com.matifoodfinder.app");
  assert.equal(typeof appJson.expo.android.versionCode, "number");
  assert.ok(appJson.expo.android.versionCode >= 1);

  const perms: string[] = appJson.expo.android.permissions ?? [];
  for (const requiredPerm of [
    "ACCESS_COARSE_LOCATION",
    "ACCESS_FINE_LOCATION",
    "CAMERA",
    "READ_MEDIA_IMAGES",
    "POST_NOTIFICATIONS",
  ]) {
    assert.equal(
      perms.includes(requiredPerm),
      true,
      `Missing required Android permission: ${requiredPerm}`
    );
  }

  const plugins: unknown[] = appJson.expo.plugins ?? [];
  const hasImagePickerPlugin = plugins.some(
    (entry) =>
      entry === "expo-image-picker" ||
      (Array.isArray(entry) && entry[0] === "expo-image-picker")
  );
  assert.equal(hasImagePickerPlugin, true, "expo-image-picker plugin must be configured in app.json");

  const easJson = JSON.parse(read("eas.json"));
  assert.equal(easJson.build.preview.android.buildType, "apk");
  assert.equal(easJson.build.preview.distribution, "internal");
  assert.equal(easJson.build.preview.env.EXPO_PUBLIC_STRICT_PLATFORM_GUARDS, "false");
  assert.equal(easJson.build.production.android.buildType, "apk");
  assert.equal(easJson.build.production.env.EXPO_PUBLIC_STRICT_PLATFORM_GUARDS, "false");
});

test("Native Welcome Page renders the exact OnRender LandingPage while auto-resuming 3-role sessions", () => {
  const indexSrc = read("app/index.tsx");
  assert.equal(indexSrc.includes("function NativeIndex()"), true);
  assert.equal(indexSrc.includes("function WebIndex()"), true);
  assert.equal(indexSrc.includes('Platform.OS !== "web"'), true);
  assert.equal(indexSrc.includes('useSession("customer")'), true);
  assert.equal(indexSrc.includes('useSession("rider")'), true);
  assert.equal(indexSrc.includes('useSession("merchant")'), true);
  assert.equal(indexSrc.includes("<LandingPage />"), true);
  assert.equal(indexSrc.includes("/(mobile)/(tabs)/discover"), true);
  assert.equal(indexSrc.includes("/(web)/dashboard"), true);
  assert.equal(indexSrc.includes("/(mobile)/rider"), true);

  const landingSrc = read("components/portal/LandingPage.tsx");
  assert.equal(landingSrc.includes('router.push("/login"'), true);
  assert.equal(landingSrc.includes("/(mobile)/auth/customer-register"), true);
  assert.equal(landingSrc.includes("/(web)/auth/store-register"), true);
  assert.equal(landingSrc.includes("/(mobile)/auth/rider-register"), true);
  assert.equal(landingSrc.includes("useSafeAreaInsets"), true);

  const profileSrc = read("app/(mobile)/(tabs)/profile.tsx");
  assert.equal(profileSrc.includes('Platform.OS !== "web"'), true);
  assert.equal(profileSrc.includes("Partner Portals"), true);
  assert.equal(profileSrc.includes('router.push("/login")'), true);
  assert.equal(profileSrc.includes("auth/rider-login"), false);
  assert.equal(profileSrc.includes("auth/store-login"), false);
});

test("All 3 login screens close ActionSuccessModal before router.replace and prevent auth-effect races on Android", () => {
  for (const rel of [
    "app/(mobile)/auth/customer-login.tsx",
    "app/(mobile)/auth/rider-login.tsx",
    "app/(web)/auth/store-login.tsx",
  ]) {
    const src = read(rel);
    assert.equal(
      src.includes("isSubmittingLoginRef"),
      true,
      `${rel} must guard auto-redirect against in-flight sign-in race`
    );
    assert.equal(
      src.includes("handleCloseSuccessModal"),
      true,
      `${rel} must close ActionSuccessModal cleanly before navigating`
    );
    assert.equal(
      src.includes("setShowSuccessModal(false)"),
      true,
      `${rel} must unmount native Android Modal before router.replace`
    );
    assert.equal(
      src.includes("onClose={() => router.replace("),
      false,
      `${rel} must not call router.replace directly without closing Modal first`
    );
  }

  const modalSrc = read("components/ui/ActionSuccessModal.tsx");
  assert.equal(modalSrc.includes("closedForOpenCycleRef"), true);
  assert.equal(modalSrc.includes("onCloseRef"), true);

  const rootLayoutSrc = read("app/_layout.tsx");
  assert.equal(rootLayoutSrc.includes("export function ErrorBoundary"), true);
});

test("emitMerchantNavigateTab / subscribeMerchantNavigateTab works in memory without window (Android native)", () => {
  const received: MerchantTabKey[] = [];
  const unsubscribe = subscribeMerchantNavigateTab((tab) => {
    received.push(tab);
  });

  emitMerchantNavigateTab("billing");
  emitMerchantNavigateTab("community");
  emitMerchantNavigateTab("revenue");
  // Invalid tab should be ignored safely
  emitMerchantNavigateTab("invalid-tab" as MerchantTabKey);

  assert.deepEqual(received, ["billing", "community", "revenue"]);

  unsubscribe();
  emitMerchantNavigateTab("overview");
  assert.deepEqual(received, ["billing", "community", "revenue"]);
});

test("Store Admin dashboard is native-safe for Android APK (tabs, layout height, Share fallbacks, PayMongo return)", () => {
  const layoutSrc = read("app/(web)/dashboard/_layout.tsx");
  assert.equal(layoutSrc.includes("subscribeMerchantNavigateTab"), true);
  assert.equal(
    layoutSrc.includes('window.addEventListener("mff:merchant-navigate-tab"'),
    false,
    "Merchant layout must subscribe via cross-platform subscribeMerchantNavigateTab"
  );
  assert.equal(
    layoutSrc.includes('Platform.OS === "web" ? "h-screen" : "h-full"'),
    true,
    "Merchant layout must avoid unconditional h-screen on native"
  );

  for (const rel of [
    "app/(web)/dashboard/index.tsx",
    "app/(web)/dashboard/billing.tsx",
    "app/(web)/dashboard/profile.tsx",
    "app/(web)/dashboard/community.tsx",
  ]) {
    const src = read(rel);
    assert.equal(
      src.includes("emitMerchantNavigateTab"),
      true,
      `${rel} must emit tab switches via emitMerchantNavigateTab`
    );
    assert.equal(
      src.includes('new CustomEvent("mff:merchant-navigate-tab"'),
      false,
      `${rel} should not dispatch web-only CustomEvent directly`
    );
  }

  const overviewSrc = read("app/(web)/dashboard/index.tsx");
  assert.equal(overviewSrc.includes("Share.share"), true);

  const qrModalSrc = read("components/merchant/PrintableTableQrModal.tsx");
  assert.equal(qrModalSrc.includes("Share.share"), true);

  const billingSrc = read("app/(web)/dashboard/billing.tsx");
  assert.equal(billingSrc.includes("AppState.addEventListener"), true);
  assert.equal(billingSrc.includes("pendingNativeSessionIdRef"), true);
  assert.equal(billingSrc.includes("handleVerifyPaymentRef"), true);
});

test("No indirect/dynamic require() of react-native or expo modules remains (prevents Hermes unknownModuleError crash)", () => {
  for (const rel of [
    "lib/platform-policy.ts",
    "lib/phone.ts",
    "services/device-notifications.ts",
  ]) {
    const src = read(rel);
    assert.equal(
      src.includes("typeof require"),
      false,
      `${rel} must not use indirect require() which crashes Metro/Hermes on Android`
    );
    assert.equal(
      src.includes('req("react-native")'),
      false,
      `${rel} must not dynamically require("react-native")`
    );
  }

  // Verify native platform-split adapters use static imports / Metro-resolvable literal require
  assert.equal(read("lib/platform-os.native.ts").includes('from "react-native"'), true);
  assert.equal(read("lib/phone-runtime.native.ts").includes('from "react-native"'), true);
  const notifNativeSrc = read("services/device-notifications-runtime.native.ts");
  assert.equal(
    notifNativeSrc.includes('require("expo-notifications")'),
    true,
    "device-notifications-runtime.native.ts must guard literal require('expo-notifications') so Android Expo Go does not throw on import"
  );
  assert.equal(
    notifNativeSrc.includes("ExecutionEnvironment.StoreClient"),
    true,
    "device-notifications-runtime.native.ts must skip evaluating expo-notifications inside Android Expo Go"
  );
  assert.equal(notifNativeSrc.includes('from "react-native"'), true);
});

test("Realtime channels use unique randomized names, PostDetailModal uses explicit native height, and native map uses WebView Leaflet", () => {
  const notifSrc = read("services/notifications.ts");
  assert.equal(
    notifSrc.includes('`notifications_${userId}`'),
    false,
    "subscribeToNotifications must not reuse static channel name across Home and Profile"
  );
  assert.equal(notifSrc.includes("Math.random()"), true);

  for (const rel of ["services/reservations.ts", "services/catalog.ts", "services/community.ts"]) {
    const src = read(rel);
    assert.equal(
      src.includes("Math.random()"),
      true,
      `${rel} Realtime channels must include a random suffix to prevent collisions`
    );
  }

  const postDetailSrc = read("components/community/PostDetailModal.tsx");
  assert.equal(
    postDetailSrc.includes('height: Math.round(height * 0.84)'),
    true,
    "PostDetailModal must set explicit native height so ScrollView does not collapse to 0px on Android Yoga"
  );
  assert.equal(postDetailSrc.includes('keyboardShouldPersistTaps="handled"'), true);

  const nativeMapSrc = read("components/map/MatiInteractiveMap.tsx");
  assert.equal(nativeMapSrc.includes('from "react-native-webview"'), true);
  assert.equal(nativeMapSrc.includes("buildUnifiedLeafletHtml"), true);
  assert.equal(nativeMapSrc.includes('baseUrl: "https://mati-foodfinder.onrender.com"'), true);
  assert.equal(nativeMapSrc.includes("nestedScrollEnabled"), true);

  const leafletHtmlSrc = read("components/map/leaflet-html.ts");
  assert.equal(leafletHtmlSrc.includes("ReactNativeWebView"), true);
  assert.equal(leafletHtmlSrc.includes("__mffHandleMessage"), true);
});

test("Full-screen Directions mode emphasizes route zoom and animation without obscuring the path", () => {
  const leafletHtmlSrc = read("components/map/leaflet-html.ts");
  assert.equal(leafletHtmlSrc.includes("emphasizedRoute: boolean = false"), true);
  assert.equal(leafletHtmlSrc.includes("mff-route-flow"), true);
  assert.equal(leafletHtmlSrc.includes("map.invalidateSize(false)"), true);
  assert.equal(leafletHtmlSrc.includes("paddingTopLeft: useEmphasized ? [44, 44] : [40, 80]"), true);

  const nativeMapSrc = read("components/map/MatiInteractiveMap.tsx");
  assert.equal(nativeMapSrc.includes("emphasizedRoute?: boolean"), true);
  assert.equal(nativeMapSrc.includes("borderless?: boolean"), true);

  const webMapSrc = read("components/map/MatiInteractiveMap.web.tsx");
  assert.equal(webMapSrc.includes("emphasizedRoute?: boolean"), true);
  assert.equal(webMapSrc.includes("borderless?: boolean"), true);

  const mapScreenSrc = read("app/(mobile)/(tabs)/map.tsx");
  assert.equal(mapScreenSrc.includes("isDirectionsFullscreen"), true);
  assert.equal(mapScreenSrc.includes("emphasizedRoute={true}"), true);
  assert.equal(mapScreenSrc.includes("borderless={true}"), true);
  assert.equal(mapScreenSrc.includes("directionsMarkers"), true);
  assert.equal(mapScreenSrc.includes("Open Full-Screen Directions"), true);
});

test("Commercial store posts and author profile modal resolve real store logo_url and cover_image_url", () => {
  const communityServiceSrc = read("services/community.ts");
  assert.equal(communityServiceSrc.includes("resolveStoreIdentityDirectory"), true);
  assert.equal(communityServiceSrc.includes("matchStoreIdentityByAuthorName"), true);
  assert.equal(communityServiceSrc.includes("logo_url, cover_image_url"), true);
  assert.equal(communityServiceSrc.includes("isStoreAccount: Boolean(matchedStore)"), true);

  const publicProfileModalSrc = read("components/community/CustomerPublicProfileModal.tsx");
  assert.equal(publicProfileModalSrc.includes("profile?.isStoreAccount"), true);
  assert.equal(publicProfileModalSrc.includes("Verified Store Partner"), true);
  assert.equal(publicProfileModalSrc.includes("View Store"), true);

  const communityTabSrc = read("app/(mobile)/(tabs)/community.tsx");
  assert.equal(communityTabSrc.includes("onOpenStore={(storeName)"), true);
});

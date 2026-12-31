import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  Image,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { type Href, useRouter } from "expo-router";
import {
  ENFORCE_STRICT_PLATFORM_GUARDS,
  isDesktopDevice,
  isMobileDevice,
} from "../../lib/platform-policy";

const APP_DOWNLOAD_ORIGIN = "https://mati-foodfinder.onrender.com";
const APP_DOWNLOAD_PATH = "/Mati_FoodFinder.apk";
const APP_DOWNLOAD_FILENAME = "Mati_FoodFinder.apk";
const appDownloadQrCode = require("../../assets/eas-apk-qr.png");

const colors = {
  primary: "#EA5410",
  primarySoft: "#FFF7ED",
  primaryBorder: "#FED7AA",
  ink: "#111827",
  charcoal: "#1F2937",
  muted: "#64748B",
  surface: "#F8FAFC",
  white: "#FFFFFF",
  border: "#E2E8F0",
  emerald: "#047857",
  emeraldBg: "#ECFDF5",
  emeraldBorder: "#A7F3D0",
};

const quickCategories = [
  { name: "Meals", filter: "Meals", icon: "silverware-fork-knife" as const },
  { name: "Seafood & Grill", filter: "Seafood", icon: "fish" as const },
  { name: "BBQ & Street Eats", filter: "BBQ & Grill", icon: "grill" as const },
  { name: "Merienda", filter: "Merienda", icon: "food-croissant" as const },
  { name: "Beverages", filter: "Beverages", icon: "cup-outline" as const },
  { name: "Halal", filter: "Halal", icon: "food-halal" as const },
  { name: "Non-Halal", filter: "Non-Halal", icon: "pig-variant-outline" as const },
  { name: "Salad", filter: "Salad", icon: "bowl-mix-outline" as const },
  { name: "Meat", filter: "Meat", icon: "food-steak" as const },
] as const;

const highlights = [
  {
    image: require("../../assets/food/welcome-feast.jpg"),
    badge: "Mati Local Favorite",
    eyebrow: "AUTHENTIC DAVAO ORIENTAL FLAVORS",
    title: "Good food. Happy mood.",
    detail: "Discover neighborhood kitchens, seafood grills & coastal favorites in Mati City.",
    color: "#111827",
    category: undefined,
  },
  {
    image: require("../../assets/food/grill.jpg"),
    badge: "Smoky & Fresh",
    eyebrow: "PUJADA BAY SEAFOOD & BBQ",
    title: "Big grill energy.",
    detail: "Tuna panga, chicken inasal, and sizzling seafood right off the grill.",
    color: "#7C2D12",
    category: "BBQ & Grill",
  },
  {
    image: require("../../assets/food/dining.jpg"),
    badge: "Dine-in Experience",
    eyebrow: "RESERVE YOUR TABLE",
    title: "Good company. Great bites.",
    detail: "Reserve your spot at Mati Baywalk and Dahican dining spots with ease.",
    color: "#1E1B4B",
    category: undefined,
  },
] as const;

function HighlightCarousel({
  onExplore,
  isDesktop,
}: {
  onExplore: (category?: string) => void;
  isDesktop: boolean;
}) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [containerWidth, setContainerWidth] = useState(0);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);
  const slideWidthRef = useRef(0);
  const viewportRef = useRef<View>(null);
  const lastSwipeAtRef = useRef(0);
  const lastWheelSwipeAtRef = useRef(0);
  const slideAnim = useRef(new Animated.Value(0)).current;
  const prevArrowScale = useRef(new Animated.Value(1)).current;
  const nextArrowScale = useRef(new Animated.Value(1)).current;

  const slideWidth = containerWidth;
  const photoHeight =
    windowWidth >= 900
      ? Math.max(460, Math.min(560, Math.round(windowHeight * 0.56)))
      : windowWidth >= 768
      ? 400
      : Math.max(300, Math.min(380, Math.round(windowHeight * 0.44)));
  const arrowTopOffset = Math.max(40, Math.round(photoHeight / 2) - 22);

  const pulseArrow = useCallback((scaleValue: Animated.Value) => {
    const useNativeDriver = Platform.OS !== "web";
    scaleValue.setValue(0.88);
    Animated.spring(scaleValue, {
      toValue: 1,
      friction: 5,
      tension: 220,
      useNativeDriver,
    }).start();
  }, []);

  const goToSlide = useCallback(
    (targetIndex: number, arrowScale?: Animated.Value) => {
      if (arrowScale) {
        pulseArrow(arrowScale);
      }
      const clamped = Math.max(0, Math.min(highlights.length - 1, targetIndex));
      activeRef.current = clamped;
      setActive(clamped);
      const width = slideWidthRef.current;
      if (width > 0) {
        slideAnim.stopAnimation();
        Animated.timing(slideAnim, {
          toValue: -clamped * width,
          duration: 380,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== "web",
        }).start();
      }
    },
    [pulseArrow, slideAnim]
  );

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = viewportRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== "function") return;

    node.style.touchAction = "pan-y";
    node.style.userSelect = "none";

    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) <= 28 || Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.4) {
        return;
      }
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelSwipeAtRef.current < 420) return;
      lastWheelSwipeAtRef.current = now;
      goToSlide(activeRef.current + (event.deltaX > 0 ? 1 : -1));
    };

    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      node.removeEventListener("wheel", handleWheel);
    };
  }, [containerWidth, goToSlide]);

  const isHorizontalSwipe = (_: unknown, gs: { dx: number; dy: number }) =>
    Math.abs(gs.dx) > 6 && Math.abs(gs.dx) > Math.abs(gs.dy) * 1.1;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: isHorizontalSwipe,
      onMoveShouldSetPanResponderCapture: isHorizontalSwipe,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        slideAnim.stopAnimation();
      },
      onPanResponderMove: (_, gs) => {
        const width = slideWidthRef.current;
        if (width <= 0) return;
        if (Math.abs(gs.dx) > 6) {
          lastSwipeAtRef.current = Date.now();
        }
        const current = activeRef.current;
        let delta = gs.dx;
        if ((current === 0 && delta > 0) || (current === highlights.length - 1 && delta < 0)) {
          delta *= 0.25;
        }
        slideAnim.setValue(-current * width + delta);
      },
      onPanResponderRelease: (_, gs) => {
        const width = slideWidthRef.current;
        const current = activeRef.current;
        const threshold = Math.max(36, width * 0.14);
        if (Math.abs(gs.dx) > 6) {
          lastSwipeAtRef.current = Date.now();
        }
        if (gs.dx < -threshold || gs.vx < -0.3) {
          goToSlide(current + 1);
        } else if (gs.dx > threshold || gs.vx > 0.3) {
          goToSlide(current - 1);
        } else {
          goToSlide(current);
        }
      },
      onPanResponderTerminate: () => {
        lastSwipeAtRef.current = Date.now();
        goToSlide(activeRef.current);
      },
    })
  ).current;

  return (
    <View
      style={s.carousel}
      onLayout={({ nativeEvent }) => {
        const nextWidth = Math.round(nativeEvent.layout.width);
        if (nextWidth > 0 && nextWidth !== containerWidth) {
          slideWidthRef.current = nextWidth;
          setContainerWidth(nextWidth);
          slideAnim.setValue(-activeRef.current * nextWidth);
        }
      }}
    >
      {containerWidth > 0 && (
        <View style={s.carouselFrame}>
          <View ref={viewportRef} style={s.carouselViewport} {...panResponder.panHandlers}>
            <Animated.View
              style={[
                s.carouselTrack,
                {
                  width: slideWidth * highlights.length,
                  transform: [{ translateX: slideAnim }],
                },
              ]}
            >
              {highlights.map((highlight, index) => (
                <TouchableOpacity
                  key={highlight.title}
                  accessibilityRole="button"
                  accessibilityLabel={`${index + 1} of ${highlights.length}. ${highlight.title}`}
                  onPress={() => {
                    if (Date.now() - lastSwipeAtRef.current < 320) return;
                    onExplore(highlight.category);
                  }}
                  activeOpacity={0.9}
                  style={[s.heroCard, { width: slideWidth, backgroundColor: highlight.color }]}
                >
                  <View style={[s.heroPhoto, { height: photoHeight }]} pointerEvents="none">
                    <Image source={highlight.image} style={s.foodImage} resizeMode="cover" />
                    <View style={s.photoBadge}>
                      <Text style={s.photoBadgeText}>{highlight.badge}</Text>
                    </View>
                  </View>
                  <View style={[s.heroCopy, { backgroundColor: highlight.color }]}>
                    <View style={s.heroText}>
                      <Text style={s.heroEyebrow}>{highlight.eyebrow}</Text>
                      <Text style={s.heroTitle}>{highlight.title}</Text>
                      <Text style={s.heroDetail} numberOfLines={2}>
                        {highlight.detail}
                      </Text>
                    </View>
                    <View style={s.heroArrow}>
                      <Ionicons name="arrow-forward" size={18} color={colors.primary} />
                    </View>
                  </View>
                </TouchableOpacity>
              ))}
            </Animated.View>
          </View>

          {isDesktop && active > 0 && (
            <Animated.View
              style={[
                s.carouselNavPos,
                s.carouselNavPrev,
                { top: arrowTopOffset, transform: [{ scale: prevArrowScale }] },
              ]}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Previous featured dish"
                onPress={() => goToSlide(active - 1, prevArrowScale)}
                activeOpacity={0.85}
                style={s.carouselNavBtn}
              >
                <Ionicons name="chevron-back" size={22} color={colors.ink} />
              </TouchableOpacity>
            </Animated.View>
          )}

          {isDesktop && active < highlights.length - 1 && (
            <Animated.View
              style={[
                s.carouselNavPos,
                s.carouselNavNext,
                { top: arrowTopOffset, transform: [{ scale: nextArrowScale }] },
              ]}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Next featured dish"
                onPress={() => goToSlide(active + 1, nextArrowScale)}
                activeOpacity={0.85}
                style={s.carouselNavBtn}
              >
                <Ionicons name="chevron-forward" size={22} color={colors.ink} />
              </TouchableOpacity>
            </Animated.View>
          )}
        </View>
      )}
      <View style={s.pagination}>
        {highlights.map((highlight, index) => (
          <TouchableOpacity
            key={highlight.title}
            accessibilityRole="button"
            accessibilityState={{ selected: active === index }}
            style={s.dotButton}
            onPress={() => goToSlide(index)}
          >
            <View style={[s.dot, active === index && s.activeDot]} />
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

export default function LandingPage() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isDesktop = isDesktopDevice(windowWidth);
  const isWideHero = windowWidth >= 900;
  const isMobile = isMobileDevice(windowWidth);
  const isCompactHeader = windowWidth < 640;
  const isTinyPhone = windowWidth < 380;

  const [appModalVisible, setAppModalVisible] = useState(false);
  const [appModalTopic, setAppModalTopic] = useState("Mati FoodFinder App");

  const openMobileAppModal = (topic: string) => {
    setAppModalTopic(topic);
    setAppModalVisible(true);
  };

  const handleDownloadApp = async () => {
    try {
      if (Platform.OS === "web" && typeof document !== "undefined") {
        // Same-origin file: served by render.yaml with
        // Content-Disposition: attachment; filename="Mati_FoodFinder.apk".
        const anchor = document.createElement("a");
        anchor.href = APP_DOWNLOAD_PATH;
        anchor.download = APP_DOWNLOAD_FILENAME;
        anchor.rel = "noopener noreferrer";
        anchor.style.display = "none";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        return;
      }

      await Linking.openURL(`${APP_DOWNLOAD_ORIGIN}${APP_DOWNLOAD_PATH}`);
    } catch {
      Alert.alert(
        "Could Not Open Download",
        "Please try again or scan the QR code to download the app."
      );
    }
  };

  const openInNewTabOrPush = (webPath: string, routeHref: Href) => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(webPath, "_blank", "noopener,noreferrer");
      return;
    }
    router.push(routeHref);
  };

  const explore = (category?: string) => {
    if (ENFORCE_STRICT_PLATFORM_GUARDS && isDesktop) {
      openMobileAppModal(category ? `${category} Discovery` : "Mati Food Discovery");
    } else {
      router.push({ pathname: "/(mobile)/(tabs)/discover", params: category ? { category } : {} });
    }
  };

  const goToLogin = () => router.push("/login" as Href);

  const scrollContentBottomPadding = isMobile ? 124 : 36;

  return (
    <SafeAreaView style={s.safe} edges={["top", "left", "right", "bottom"]}>
      <StatusBar style="dark" />

      {/* Sticky Top Bar */}
      <View style={s.headerWrap}>
        <View style={[s.header, isCompactHeader && s.headerCompact]}>
          <View style={[s.brand, isCompactHeader && s.brandCompact]}>
            <Image
              source={require("../../assets/logo.jpg")}
              style={s.logo}
              accessibilityLabel="Mati FoodFinder logo"
            />
            <View style={s.brandCopy}>
              <Text style={s.brandName} numberOfLines={1}>
                Mati FoodFinder
              </Text>
              <View style={s.location}>
                <Ionicons name="location" size={12} color={colors.primary} />
                <Text style={s.locationText} numberOfLines={1}>
                  Mati City, Davao Oriental
                </Text>
              </View>
            </View>
          </View>

          <View style={[s.navActions, isCompactHeader && s.navActionsCompact]}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Sign in to Mati FoodFinder"
              onPress={goToLogin}
              style={[s.headerExploreBtn, isCompactHeader && s.btnCompact]}
            >
              <Ionicons name="log-in-outline" size={16} color="white" />
              <Text style={s.headerExploreBtnText}>Sign In</Text>
            </TouchableOpacity>
            {Platform.OS === "web" && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Get the free mobile app"
                onPress={() => openMobileAppModal("Get the Mati FoodFinder App")}
                style={[s.headerAppBtn, isCompactHeader && s.btnCompact]}
              >
                <Ionicons name="download-outline" size={16} color={colors.ink} />
                {!isCompactHeader && <Text style={s.headerAppBtnText}>Get Mobile App</Text>}
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[s.scrollContent, { paddingBottom: scrollContentBottomPadding }]}
      >
        {/* Main Container */}
        <View style={s.container}>
          {/* Full-Width Showcase Hero (Option 1) */}
          <View style={[s.heroSection, isDesktop && s.heroSectionDesktop, isMobile && s.heroSectionMobile]}>
            <View
              style={[
                s.heroIntro,
                isDesktop && s.heroIntroDesktop,
                isMobile && { alignItems: "center" },
              ]}
            >
              <Text
                style={[
                  s.headline,
                  isDesktop && s.headlineDesktop,
                  isMobile && { textAlign: "center" },
                  isTinyPhone
                    ? { fontSize: 26, lineHeight: 32 }
                    : isMobile
                    ? { fontSize: 28, lineHeight: 34 }
                    : isWideHero
                    ? { fontSize: 46, lineHeight: 52 }
                    : { fontSize: 36, lineHeight: 42 },
                ]}
              >
                Local food in Mati, made simple.
              </Text>

              <Text
                style={[
                  s.subtitle,
                  isDesktop && s.subtitleDesktop,
                  isMobile && { fontSize: 13, lineHeight: 20, marginBottom: 14, textAlign: "center" },
                ]}
              >
                Browse neighborhood Karenderias, Pujada Bay seafood grills, and Dahican favorites. Order safely with Cash-on-Delivery PINs or reserve your dining table in seconds.
              </Text>

              {/* Quick Food Category Links — centered compact 2-row pyramid on mobile */}
              {isMobile ? (
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    justifyContent: "center",
                    gap: 8,
                    marginBottom: 4,
                  }}
                >
                  {quickCategories.map((cat) => (
                    <TouchableOpacity
                      key={cat.name}
                      accessibilityRole="button"
                      accessibilityLabel={`Browse ${cat.name}`}
                      onPress={() => explore(cat.filter)}
                      style={[s.categoryChip, { paddingVertical: 6, paddingHorizontal: 10 }]}
                    >
                      <View style={s.categoryIconBadge}>
                        <MaterialCommunityIcons name={cat.icon} size={14} color={colors.primary} />
                      </View>
                      <Text style={[s.categoryChipText, { fontSize: 11.5 }]}>{cat.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : (
                <View style={[s.categoryStrip, isDesktop && s.categoryStripDesktop]}>
                  {quickCategories.map((cat) => (
                    <TouchableOpacity
                      key={cat.name}
                      accessibilityRole="button"
                      accessibilityLabel={`Browse ${cat.name}`}
                      onPress={() => explore(cat.filter)}
                      style={s.categoryChip}
                    >
                      <View style={s.categoryIconBadge}>
                        <MaterialCommunityIcons name={cat.icon} size={16} color={colors.primary} />
                      </View>
                      <Text style={s.categoryChipText}>{cat.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}
            </View>

            <View style={s.heroShowcase}>
              <HighlightCarousel onExplore={explore} isDesktop={isDesktop} />
            </View>
          </View>

          {/* 3 Clear User Pathways — Customer, Store Owner, Rider */}
          <View style={[s.rolesSection, isMobile && s.rolesSectionMobile]}>
            <Text style={s.sectionTitle}>One platform for everyone in Mati</Text>

            <View style={[s.rolesGrid, isDesktop && s.rolesGridDesktop]}>
              {/* 1. Customers & Guest Users */}
              <View style={[s.roleCard, isDesktop && s.roleCardDesktop]}>
                <View style={[s.roleIconWrap, { backgroundColor: colors.primarySoft }]}>
                  <Ionicons name="bag-handle-outline" size={24} color={colors.primary} />
                </View>
                <Text style={s.roleTitle}>Customers</Text>
                <Text style={s.roleCopy}>
                  Discover daily menus, track COD orders with PIN safety, and reserve dine-in tables.
                </Text>
                <View style={s.roleActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Register as a customer"
                    onPress={() => openInNewTabOrPush("/auth/customer-register", "/(mobile)/auth/customer-register")}
                    style={s.rolePrimaryBtn}
                  >
                    <Text style={s.rolePrimaryText}>Register Now</Text>
                    <Ionicons name="arrow-forward" size={14} color="white" />
                  </TouchableOpacity>
                </View>
              </View>

              {/* 2. Store Owners / Merchants */}
              <View style={[s.roleCard, isDesktop && s.roleCardDesktop]}>
                <View style={[s.roleIconWrap, { backgroundColor: "#F1F5F9" }]}>
                  <Ionicons name="storefront-outline" size={24} color={colors.ink} />
                </View>
                <Text style={s.roleTitle}>Store Owners</Text>
                <Text style={s.roleCopy}>
                  List your menu, manage table reservations, and accept Mati orders from web or tablet.
                </Text>
                <View style={s.roleActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Add your restaurant"
                    onPress={() => openInNewTabOrPush("/auth/store-register", "/(web)/auth/store-register")}
                    style={s.roleDarkBtn}
                  >
                    <Text style={s.roleDarkBtnText}>Add Your Store</Text>
                    <Ionicons name="arrow-forward" size={14} color="white" />
                  </TouchableOpacity>
                </View>
              </View>

              {/* 3. Delivery Riders */}
              <View style={[s.roleCard, isDesktop && s.roleCardDesktop]}>
                <View style={[s.roleIconWrap, { backgroundColor: colors.emeraldBg }]}>
                  <Ionicons name="bicycle-outline" size={24} color={colors.emerald} />
                </View>
                <Text style={s.roleTitle}>Delivery Riders</Text>
                <Text style={s.roleCopy}>
                  Go online on your schedule, claim Mati delivery jobs, and complete COD handoffs.
                </Text>
                <View style={s.roleActions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Sign up to deliver"
                    onPress={() =>
                      ENFORCE_STRICT_PLATFORM_GUARDS && isDesktop
                        ? openMobileAppModal("Rider Registration")
                        : openInNewTabOrPush("/auth/rider-register", "/(mobile)/auth/rider-register")
                    }
                    style={[s.roleDarkBtn, { backgroundColor: colors.emerald }]}
                  >
                    <Text style={s.roleDarkBtnText}>Sign Up to Deliver</Text>
                    <Ionicons name="arrow-forward" size={14} color="white" />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>

          {!isMobile && (
            <View style={s.webGuestWrap}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Continue as guest"
                onPress={() => router.push("/(mobile)/(tabs)/discover")}
                style={s.webGuestBtn}
              >
                <Ionicons name="compass-outline" size={16} color={colors.charcoal} />
                <Text style={s.webGuestBtnText}>Continue as Guest</Text>
                <Ionicons name="arrow-forward" size={15} color={colors.charcoal} />
              </TouchableOpacity>
            </View>
          )}

          {/* Minimal Footer */}
          <View style={s.footer}>
            <Text style={s.footerText}>
              Made for Mati City • Local kitchens, coastal soul
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Mobile Sticky Bottom CTA Dock */}
      {isMobile && (
        <View
          style={[
            s.dockContainer,
            Platform.OS !== "web" && { paddingBottom: Math.max(14, insets.bottom + 8) },
          ]}
        >
          <View style={s.dockInner}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Explore Mati Restaurants"
              onPress={() => explore()}
              style={s.primary}
            >
              <Ionicons name="restaurant-outline" size={19} color="white" />
              <Text style={s.primaryText}>Explore Mati Restaurants</Text>
              <Ionicons name="arrow-forward" size={17} color="white" />
            </TouchableOpacity>
            <Text style={s.dockHint}>Browse freely as Guest • No account required</Text>
          </View>
        </View>
      )}

      {/* Free Mobile App & Testing Guide Modal */}
      <Modal
        animationType="fade"
        transparent
        visible={appModalVisible}
        onRequestClose={() => setAppModalVisible(false)}
      >
        <Pressable
          style={s.modalOverlay}
          onPress={() => setAppModalVisible(false)}
        >
          <Pressable
            style={[s.modalCard, { maxHeight: Math.round(windowHeight * 0.9) }]}
            onPress={(e) => e.stopPropagation()}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ alignItems: "center", width: "100%" }}
              style={{ width: "100%" }}
            >
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close dialog"
                onPress={() => setAppModalVisible(false)}
                style={s.modalCloseBtn}
              >
                <Ionicons name="close" size={20} color="#6B7280" />
              </TouchableOpacity>

              <View style={s.modalIconWrap}>
                <Image
                  source={require("../../assets/logo.jpg")}
                  style={{ width: 44, height: 44, borderRadius: 14 }}
                  resizeMode="cover"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>

              <Text style={s.modalTitle}>Get Mati FoodFinder on Android</Text>

              <View style={s.modalBadgeWrap}>
                <Text style={s.modalBadgeText}>{appModalTopic.toUpperCase()}</Text>
              </View>

              <Text style={s.modalDescription}>
                Download Mati FoodFinder for Android by scanning the QR code or pressing Download App.
              </Text>

              <View style={s.qrBox}>
                <View style={s.qrFrame}>
                  <Image
                    source={appDownloadQrCode}
                    style={s.qrImage}
                    resizeMode="contain"
                    accessibilityLabel="QR code for downloading Mati FoodFinder APK"
                  />
                </View>
                <Text style={s.qrLabel}>Scan QR Code or press Download App</Text>
                <Text style={s.qrSublabel}>
                  Scan with your Android camera or phone QR scanner, or tap Download App below.
                </Text>
              </View>

              <View
                style={{
                  width: "100%",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  borderRadius: 12,
                  backgroundColor: "#F8FAFC",
                  borderWidth: 1,
                  borderColor: "#E2E8F0",
                  marginBottom: 14,
                }}
              >
                <Ionicons name="logo-apple" size={16} color="#475569" />
                <Text
                  style={{
                    flex: 1,
                    fontSize: 12,
                    lineHeight: 17,
                    fontWeight: "600",
                    color: "#475569",
                  }}
                >
                  {ENFORCE_STRICT_PLATFORM_GUARDS
                    ? "iOS version coming soon. Only the Android APK is available right now."
                    : "iOS version coming soon. On iPhone or iPad, tap Browse Directly in Browser below."}
                </Text>
              </View>

              <View style={s.modalActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Download Mati FoodFinder Android app"
                  onPress={() => void handleDownloadApp()}
                  style={s.modalPrimaryBtn}
                >
                  <Ionicons name="download-outline" size={18} color="white" />
                  <Text style={s.modalPrimaryBtnText}>Download App</Text>
                </TouchableOpacity>

                {!ENFORCE_STRICT_PLATFORM_GUARDS && (
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => {
                      setAppModalVisible(false);
                      router.push("/(mobile)/(tabs)/discover");
                    }}
                    style={s.modalSecondaryBtn}
                  >
                    <Ionicons name="compass-outline" size={16} color={colors.ink} />
                    <Text style={s.modalSecondaryBtnText}>Browse Directly in Browser</Text>
                  </TouchableOpacity>
                )}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  scrollContent: { paddingBottom: 36 },
  container: { width: "100%", maxWidth: 1360, alignSelf: "center" },

  // Header
  headerWrap: {
    width: "100%",
    backgroundColor: colors.white,
    borderBottomWidth: 1,
    borderBottomColor: "#F1F5F9",
  },
  header: {
    width: "100%",
    maxWidth: 1360,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
    gap: 12,
  },
  headerCompact: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  brand: { flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 },
  brandCompact: { flex: 1, minWidth: 0 },
  brandCopy: { flex: 1, minWidth: 0 },
  logo: { width: 42, height: 42, borderRadius: 14 },
  brandName: { fontSize: 17, fontWeight: "900", color: colors.ink, letterSpacing: -0.5 },
  location: { flexDirection: "row", alignItems: "center", gap: 3, marginTop: 2 },
  locationText: { fontSize: 11, color: colors.muted, fontWeight: "500" },
  navActions: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  navActionsCompact: { flexShrink: 0, flexWrap: "nowrap", justifyContent: "flex-end" },
  headerExploreBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 20,
    paddingVertical: 9,
    borderRadius: 22,
    backgroundColor: colors.primary,
    shadowColor: colors.primary,
    shadowOpacity: 0.26,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  headerExploreBtnText: { fontSize: 13, fontWeight: "900", color: "white" },
  headerAppBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 42,
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 22,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: "#CBD5E1",
    shadowColor: "#0F172A",
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  headerAppBtnText: { fontSize: 13, fontWeight: "800", color: colors.ink },
  btnCompact: { minHeight: 38, paddingHorizontal: 14 },

  // Hero
  heroSection: { paddingHorizontal: 20, paddingTop: 22, gap: 22 },
  heroSectionDesktop: { paddingTop: 32, gap: 26 },
  heroSectionMobile: { paddingHorizontal: 16, paddingTop: 18, gap: 18 },
  heroIntro: { width: "100%" },
  heroIntroDesktop: { alignItems: "center" },
  heroShowcase: { width: "100%" },
  headline: { fontWeight: "900", letterSpacing: -1.2, color: colors.ink },
  headlineDesktop: { textAlign: "center" },
  subtitle: { fontSize: 15, lineHeight: 23, color: colors.muted, marginTop: 12, maxWidth: 680 },
  subtitleDesktop: { textAlign: "center" },
  categoryStrip: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 32 },
  categoryStripDesktop: { justifyContent: "center" },
  categoryChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.white,
    borderWidth: 1.5,
    borderColor: colors.primaryBorder,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 24,
    shadowColor: colors.primary,
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  categoryIconBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
  },
  categoryChipText: { fontSize: 13, fontWeight: "800", color: colors.ink },

  // Carousel
  carousel: { width: "100%" },
  carouselFrame: {
    position: "relative",
    borderRadius: 28,
    overflow: "hidden",
    backgroundColor: "#111827",
    shadowColor: "#0F172A",
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  carouselViewport: { width: "100%", overflow: "hidden" },
  carouselTrack: { flexDirection: "row" },
  carouselNavPos: { position: "absolute", zIndex: 10 },
  carouselNavBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255, 255, 255, 0.94)",
    justifyContent: "center",
    alignItems: "center",
    elevation: 5,
    shadowColor: "#0F172A",
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  carouselNavPrev: { left: 14 },
  carouselNavNext: { right: 14 },
  heroCard: { overflow: "hidden" },
  heroPhoto: { position: "relative" },
  foodImage: { width: "100%", height: "100%" },
  photoBadge: {
    position: "absolute",
    top: 14,
    left: 14,
    backgroundColor: colors.white,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
  },
  photoBadgeText: { fontSize: 11, fontWeight: "800", color: colors.ink },
  heroCopy: { flexDirection: "row", alignItems: "center", padding: 20, gap: 14, minHeight: 112 },
  heroText: { flex: 1 },
  heroEyebrow: { fontSize: 10, fontWeight: "900", letterSpacing: 1.1, color: "#FDBA74", marginBottom: 5 },
  heroTitle: { fontSize: 21, fontWeight: "900", color: "white", letterSpacing: -0.5 },
  heroDetail: { fontSize: 13, lineHeight: 19, color: "#E2E8F0", marginTop: 4 },
  heroArrow: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.white,
    justifyContent: "center",
    alignItems: "center",
  },
  pagination: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, marginTop: 10 },
  dotButton: { minWidth: 32, minHeight: 36, justifyContent: "center", alignItems: "center" },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#CBD5E1" },
  activeDot: { width: 22, backgroundColor: colors.primary },

  // Role Cards Section
  rolesSection: { paddingHorizontal: 20, marginTop: 34 },
  rolesSectionMobile: { paddingHorizontal: 16, marginTop: 24 },
  sectionTitle: { fontSize: 22, fontWeight: "900", color: colors.ink, letterSpacing: -0.5, marginBottom: 18 },
  rolesGrid: { gap: 16 },
  rolesGridDesktop: { flexDirection: "row", alignItems: "stretch" },
  roleCard: {
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    gap: 12,
  },
  roleCardDesktop: { flex: 1 },
  roleIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  roleTitle: { fontSize: 18, fontWeight: "900", color: colors.ink, letterSpacing: -0.3 },
  roleCopy: { fontSize: 13, lineHeight: 19, color: colors.muted },
  roleActions: { gap: 8, marginTop: "auto", paddingTop: 6 },
  rolePrimaryBtn: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
  },
  rolePrimaryText: { fontSize: 13, fontWeight: "800", color: "white" },
  roleDarkBtn: {
    minHeight: 44,
    borderRadius: 14,
    backgroundColor: colors.ink,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
  },
  roleDarkBtnText: { fontSize: 13, fontWeight: "800", color: "white" },
  roleSecondaryBtn: {
    minHeight: 42,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  roleSecondaryText: { fontSize: 12, fontWeight: "800", color: colors.charcoal },
  webGuestWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 12,
    paddingHorizontal: 20,
  },
  webGuestBtn: {
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 20,
  },
  webGuestBtnText: { fontSize: 13, fontWeight: "800", color: colors.charcoal },

  // Footer
  footer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 30,
    paddingHorizontal: 20,
  },
  footerText: { fontSize: 12, color: colors.muted, fontWeight: "600", textAlign: "center" },

  // Mobile Dock
  dockContainer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
  },
  dockInner: { width: "100%", maxWidth: 680, alignSelf: "center" },
  primary: {
    minHeight: 50,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  primaryText: { flex: 1, fontSize: 14, fontWeight: "900", color: "white", textAlign: "center" },
  dockHint: { fontSize: 11, color: colors.muted, textAlign: "center", marginTop: 6, fontWeight: "500" },

  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 460,
    backgroundColor: colors.white,
    borderRadius: 28,
    padding: 24,
    alignItems: "center",
    position: "relative",
  },
  modalCloseBtn: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
  },
  modalIconWrap: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: "#FFEDD5",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: colors.ink,
    textAlign: "center",
    letterSpacing: -0.4,
  },
  modalBadgeWrap: {
    marginTop: 8,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
  },
  modalBadgeText: { fontSize: 10, fontWeight: "800", color: colors.primary, letterSpacing: 0.6 },
  modalDescription: {
    fontSize: 13,
    lineHeight: 20,
    color: colors.muted,
    textAlign: "center",
    marginBottom: 16,
  },
  qrBox: {
    width: "100%",
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    alignItems: "center",
    marginBottom: 16,
  },
  qrFrame: {
    width: 130,
    height: 130,
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#CBD5E1",
    padding: 10,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 10,
  },
  qrImage: { width: "100%", height: "100%", borderRadius: 8 },
  qrLabel: { fontSize: 13, fontWeight: "800", color: colors.ink, textAlign: "center" },
  qrSublabel: { fontSize: 11, color: colors.muted, textAlign: "center", marginTop: 4 },
  modalActions: { width: "100%", gap: 10 },
  modalPrimaryBtn: {
    width: "100%",
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  modalPrimaryBtnText: { fontSize: 13, fontWeight: "800", color: "white" },
  modalSecondaryBtn: {
    width: "100%",
    minHeight: 42,
    borderRadius: 14,
    backgroundColor: "#F1F5F9",
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  modalSecondaryBtnText: { fontSize: 13, fontWeight: "700", color: colors.ink },
});

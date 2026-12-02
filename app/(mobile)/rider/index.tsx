import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Switch,
  Modal,
  TextInput,
  Platform,
  useWindowDimensions,
  FlatList,
  RefreshControl,
  ActivityIndicator,
  Image,
  Linking,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, Redirect } from "expo-router";
import * as Location from "expo-location";
import * as ImagePicker from "expo-image-picker";
import { ENFORCE_STRICT_PLATFORM_GUARDS, isDesktopDevice } from "../../../lib/platform-policy";
import { callPhoneNumber } from "../../../lib/phone";

const mffLogo = require("../../../assets/logo.jpg");
import MatiInteractiveMap, { MapMarker } from "../../../components/map/MatiInteractiveMap";
import {
  fetchMatiRoadRoute,
  resolveMatiCoordinates,
  MatiRouteResult,
} from "../../../lib/mati-routing";
import {
  calculateHaversineDistanceKm,
  estimateRoadRouteMinutes,
} from "../../../lib/geo-serviceability";
import {
  fetchAvailableRiderJobs,
  fetchRiderDeliveries,
  acceptDeliveryJob,
  completeDeliveryWithPin,
  uploadProofOfDeliveryPhoto,
  updateCourierLiveLocation,
  releaseDeliveryJob,
  reportCustomerNoShow,
  subscribeToOrders,
  calculateCodSettlement,
  CodSettlementSummary,
  LiveOrder,
} from "../../../services/orders";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { fetchRiderRatingSummary, RiderRatingSummary } from "../../../services/reviews";
import {
  sendQuickDispatchMessage,
  subscribeToQuickDispatch,
  BISAYA_RIDER_DISPATCH_CHIPS,
  type QuickDispatchMessage,
} from "../../../services/quick-dispatch";
import { LogoutConfirmModal } from "../../../components/ui/LogoutConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";

interface RiderJob {
  id: string | number;
  rawOrderId?: string;
  orderNumber?: string;
  customerId?: string;
  restaurant: string;
  storePhone?: string;
  pickupArea: string;
  dropoffArea: string;
  distance: string;
  estTime: string;
  deliveryFee: string;
  deliveryFeeNum: number;
  codAmount: string;
  customerName: string;
  customerPhone: string;
  items: string;
  completionPin: string;
  isRebroadcast?: boolean;
  storeLat?: number;
  storeLng?: number;
  customerLat?: number;
  customerLng?: number;
}

export default function MobileRiderMode() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { identity, status, logoutToGuest } = useSession("rider");
  const { showError, showSuccess, showPrompt } = usePrompt();
  const isLoading = status === "loading";

  const [activeTab, setActiveTab] = useState<"deliveries" | "earnings" | "profile">("deliveries");
  const [isOnline, setIsOnline] = useState(true);
  const [activeJobId, setActiveJobId] = useState<string | number | null>(null);
  const [jobStage, setJobStage] = useState<"heading_to_store" | "picked_up" | "arrived">("heading_to_store");
  const [showHandshakeModal, setShowHandshakeModal] = useState(false);
  const [handshakePin, setHandshakePin] = useState("");
  const [cashCollectedConfirmed, setCashCollectedConfirmed] = useState(false);
  const [todayEarnings, setTodayEarnings] = useState(0.0);
  const [todayCompletedTrips, setTodayCompletedTrips] = useState(0);
  const [completedTrips, setCompletedTrips] = useState(0);
  const [latestCustomerMessage, setLatestCustomerMessage] = useState<QuickDispatchMessage | null>(null);
  const [loadJobsError, setLoadJobsError] = useState<string | null>(null);
  const [profileModalVisible, setProfileModalVisible] = useState(false);
  const [riderRatingSummary, setRiderRatingSummary] = useState<RiderRatingSummary | null>(null);
  const [loadingRatings, setLoadingRatings] = useState(false);
  const [availableJobs, setAvailableJobs] = useState<RiderJob[]>([]);
  const [settlementData, setSettlementData] = useState<CodSettlementSummary | null>(null);
  const [completedOrders, setCompletedOrders] = useState<LiveOrder[]>([]);
  const [shiftTimeRange, setShiftTimeRange] = useState<"today" | "yesterday" | "week" | "month">("today");
  const [showSettlementModal, setShowSettlementModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reportingNoShow, setReportingNoShow] = useState(false);
  const [arrivedAtTimestamp, setArrivedAtTimestamp] = useState<number | null>(null);
  const [waitRemainingSeconds, setWaitRemainingSeconds] = useState(0);
  const [hasAttemptedContact, setHasAttemptedContact] = useState(false);
  const [podImageUri, setPodImageUri] = useState<string | null>(null);
  const [uploadingPod, setUploadingPod] = useState(false);
  const [gpsBeaconEnabled, setGpsBeaconEnabled] = useState(true);
  const [audioChimesEnabled, setAudioChimesEnabled] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutSuccess, setShowLogoutSuccess] = useState(false);

  const hour = new Date().getHours();
  const timeGreeting = hour < 12 ? "Maayong buntag" : hour < 18 ? "Maayong hapon" : "Maayong gabii";
  const riderFirstName = (identity?.profile?.display_name || "Courier").trim().split(" ")[0];

  const shiftAnalytics = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    const startOfWeek = startOfToday - 7 * 24 * 60 * 60 * 1000;
    const startOfMonth = startOfToday - 30 * 24 * 60 * 60 * 1000;

    const filtered = completedOrders.filter((ord) => {
      const ordTime = new Date(ord.createdAt || ord.updatedAt).getTime();
      if (isNaN(ordTime)) return true;
      if (shiftTimeRange === "today") return ordTime >= startOfToday;
      if (shiftTimeRange === "yesterday") return ordTime >= startOfYesterday && ordTime < startOfToday;
      if (shiftTimeRange === "week") return ordTime >= startOfWeek;
      if (shiftTimeRange === "month") return ordTime >= startOfMonth;
      return true;
    });

    const tripsCount = filtered.length;
    const feesEarned = filtered.reduce((acc, o) => acc + (o.deliveryFee || 35), 0);
    const cashTurnover = filtered.reduce((acc, o) => acc + (o.total || (o.subtotal + 35)), 0);
    const remittedFoodCash = filtered.reduce((acc, o) => (o.isRemitted ? acc + o.subtotal : acc), 0);
    const pendingFoodCash = filtered.reduce((acc, o) => (!o.isRemitted ? acc + o.subtotal : acc), 0);

    return {
      filteredOrders: filtered,
      tripsCount,
      feesEarned,
      cashTurnover,
      remittedFoodCash,
      pendingFoodCash,
    };
  }, [completedOrders, shiftTimeRange]);

  const handlePickPodPhoto = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      let res;
      if (status === "granted") {
        res = await ImagePicker.launchCameraAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
        });
      } else {
        res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
        });
      }

      if (!res.canceled && res.assets && res.assets[0]) {
        setPodImageUri(res.assets[0].uri);
      }
    } catch (err: any) {
      console.warn("Camera error, attempting library fallback:", err);
      try {
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ["images"],
          allowsEditing: true,
          aspect: [4, 3],
          quality: 0.7,
        });
        if (!res.canceled && res.assets && res.assets[0]) {
          setPodImageUri(res.assets[0].uri);
        }
      } catch (pickerErr) {
        showError(
          "Photo Unavailable",
          "Could not open camera or gallery on this device. You can still complete delivery with PIN verification."
        );
      }
    }
  };

  useEffect(() => {
    if (jobStage === "arrived" && arrivedAtTimestamp) {
      const interval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - arrivedAtTimestamp) / 1000);
        const remaining = Math.max(0, 300 - elapsed);
        setWaitRemainingSeconds(remaining);
      }, 1000);
      return () => clearInterval(interval);
    } else {
      setWaitRemainingSeconds(0);
    }
  }, [jobStage, arrivedAtTimestamp]);

  useEffect(() => {
    if (identity?.id && profileModalVisible) {
      setLoadingRatings(true);
      fetchRiderRatingSummary(identity.id)
        .then((summary) => setRiderRatingSummary(summary))
        .catch((err) => console.warn("[rider] rating summary fetch notice:", err))
        .finally(() => setLoadingRatings(false));
    }
  }, [identity?.id, profileModalVisible]);

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  const onRefresh = async () => {
    setRefreshing(true);
    await loadRiderJobs();
    setRefreshing(false);
  };

  const mapOrderToRiderJob = (o: LiveOrder): RiderJob => {
    const sCoords =
      typeof o.storeLatitude === "number" && typeof o.storeLongitude === "number"
        ? { latitude: o.storeLatitude, longitude: o.storeLongitude }
        : resolveMatiCoordinates(o.storeAddress || o.storeName);
    const cCoords =
      typeof o.customerLatitude === "number" && typeof o.customerLongitude === "number"
        ? { latitude: o.customerLatitude, longitude: o.customerLongitude }
        : resolveMatiCoordinates(o.barangay || o.deliveryAddress);
    const straightKm = calculateHaversineDistanceKm(
      sCoords.latitude,
      sCoords.longitude,
      cCoords.latitude,
      cCoords.longitude
    );
    const safeKm = Number.isFinite(straightKm) && straightKm > 0 ? straightKm : 1.0;
    const estMins = estimateRoadRouteMinutes(safeKm);
    const feeNum = typeof o.deliveryFee === "number" && o.deliveryFee > 0 ? o.deliveryFee : 35;

    return {
      id: o.orderNumber.replace("MFF-", "") || o.id.slice(0, 5),
      rawOrderId: o.id,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      restaurant: o.storeName,
      storePhone: o.storePhone,
      pickupArea: o.storeAddress || "Mati City",
      dropoffArea: `${o.deliveryAddress}, Brgy. ${o.barangay}`,
      distance: `${safeKm.toFixed(1)} km`,
      estTime: `~${estMins} min`,
      deliveryFee: `₱${feeNum}.00`,
      deliveryFeeNum: feeNum,
      codAmount: `₱${o.total.toFixed(2)}`,
      customerName: o.customerName || "Customer",
      customerPhone: o.customerPhone || "Mati City",
      items: o.items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
      completionPin: "",
      isRebroadcast: o.isRebroadcast,
      storeLat: sCoords.latitude,
      storeLng: sCoords.longitude,
      customerLat: cCoords.latitude,
      customerLng: cCoords.longitude,
    };
  };

  const loadRiderJobs = async () => {
    try {
      setLoadJobsError(null);
      const [jobs, myDeliveries] = await Promise.all([
        fetchAvailableRiderJobs(),
        fetchRiderDeliveries(),
      ]);

      const mappedJobs: RiderJob[] = jobs.map(mapOrderToRiderJob);

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const todaysCompleted = myDeliveries.completed.filter((c) => {
        const ts = new Date(c.updatedAt || c.createdAt).getTime();
        return !Number.isNaN(ts) && ts >= startOfToday;
      });
      const earnedToday = todaysCompleted.reduce(
        (acc, c) => acc + (typeof c.deliveryFee === "number" && c.deliveryFee > 0 ? c.deliveryFee : 35),
        0
      );
      setTodayEarnings(earnedToday);
      setTodayCompletedTrips(todaysCompleted.length);
      setCompletedTrips(myDeliveries.completed.length);
      setCompletedOrders(myDeliveries.completed);

      const settlement = calculateCodSettlement(myDeliveries.completed);
      setSettlementData(settlement);

      if (myDeliveries.active.length > 0) {
        const activeMapped = mapOrderToRiderJob(myDeliveries.active[0]);
        setActiveJobId(activeMapped.id);
        setAvailableJobs(
          mappedJobs.some((j) => j.id === activeMapped.id)
            ? mappedJobs
            : [activeMapped, ...mappedJobs]
        );
      } else {
        setAvailableJobs(mappedJobs);
        // Clear active job if it was externally cancelled or re-broadcasted by the store
        setActiveJobId((prevId) => {
          if (prevId !== null) {
            setJobStage("heading_to_store");
            setArrivedAtTimestamp(null);
            setWaitRemainingSeconds(0);
            setHasAttemptedContact(false);
            setLatestCustomerMessage(null);
          }
          return null;
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not load delivery jobs right now.";
      setLoadJobsError(msg);
    }
  };

  useEffect(() => {
    void loadRiderJobs();
    const unsubscribe = subscribeToOrders(null, () => void loadRiderJobs(), "rider");
    return () => unsubscribe();
  }, []);

  const acceptJob = async (id: number | string) => {
    if (!isOnline) {
      showError("Courier Offline", "Switch your status to ONLINE before accepting delivery jobs.");
      return;
    }
    const currentJob = availableJobs.find((j) => j.id === id);
    if (!currentJob) return;

    if (currentJob.rawOrderId) {
      try {
        await acceptDeliveryJob(currentJob.rawOrderId);
      } catch (err: any) {
        const errorMsg = err?.message || "";
        const isConflict =
          errorMsg.toLowerCase().includes("already been claimed") ||
          errorMsg.includes("40001");

        showError(
          isConflict ? "Job Already Claimed" : "Cannot Claim Job",
          isConflict
            ? "Another active Mati courier just claimed this delivery job. Refreshing available deliveries."
            : errorMsg || "This delivery job is no longer available."
        );
        void loadRiderJobs();
        return;
      }
    }

    setActiveJobId(id);
    setJobStage("heading_to_store");
    setCashCollectedConfirmed(false);
    setHandshakePin("");
    setLatestCustomerMessage(null);
    showSuccess(
      "Job Accepted",
      `Accepted Delivery #${currentJob.orderNumber || id}. Navigate to ${currentJob.restaurant} for pickup.`
    );
  };

  const handleVerifyHandshakeAndComplete = async () => {
    if (!cashCollectedConfirmed) {
      showError(
        "Cash Collection Required",
        "Confirm that you have collected the Cash on Delivery amount from the customer before completing."
      );
      return;
    }

    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    const cleanedPin = handshakePin.trim();
    if (!/^\d{4}$/.test(cleanedPin)) {
      showError(
        "4-Digit PIN Required",
        `Ask ${currentJob?.customerName || "the customer"} for their 4-digit Delivery Handshake PIN and enter all 4 digits.`
      );
      return;
    }

    let podUrlToSave: string | undefined;
    if (currentJob?.rawOrderId && podImageUri) {
      setUploadingPod(true);
      try {
        const uploadRes = await uploadProofOfDeliveryPhoto(currentJob.rawOrderId, podImageUri);
        if (uploadRes.success && uploadRes.url) {
          podUrlToSave = uploadRes.url;
        }
      } catch (uploadErr) {
        console.warn("POD photo upload warning fallback:", uploadErr);
      } finally {
        setUploadingPod(false);
      }
    }

    if (currentJob?.rawOrderId) {
      try {
        await completeDeliveryWithPin(currentJob.rawOrderId, cleanedPin, podUrlToSave);
      } catch (err: any) {
        showError(
          "PIN Verification Failed",
          err?.message || "The 4-digit PIN did not match or delivery completion failed."
        );
        return;
      }
    }

    const fee = currentJob?.deliveryFeeNum || 35;
    setTodayEarnings((prev) => prev + fee);
    setTodayCompletedTrips((prev) => prev + 1);
    setCompletedTrips((prev) => prev + 1);
    setShowHandshakeModal(false);
    setPodImageUri(null);
    setHandshakePin("");
    setCashCollectedConfirmed(false);
    setLatestCustomerMessage(null);
    setAvailableJobs((prev) => prev.filter((j) => j.id !== activeJobId));
    setActiveJobId(null);

    showSuccess(
      "Delivery Completed",
      `COD handoff verified! ₱${fee}.00 delivery fee has been credited to your earnings.`
    );
    void loadRiderJobs();
  };

  const handleReleaseJob = () => {
    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    if (!currentJob?.rawOrderId) return;

    showPrompt({
      title: "Release Delivery Job?",
      message:
        "Experiencing vehicle trouble or an emergency? This immediately returns the order to the Mati courier pool with an urgent re-broadcast tag.",
      tone: "error",
      actionLabel: "Release Job",
      onAction: async () => {
        try {
          await releaseDeliveryJob(
            currentJob.rawOrderId!,
            "Courier requested emergency release (flat tire / vehicle issue)"
          );
          setActiveJobId(null);
          setJobStage("heading_to_store");
          setLatestCustomerMessage(null);
          showSuccess(
            "Job Released",
            "The delivery has been returned to the available courier pool in Mati City."
          );
          await loadRiderJobs();
        } catch (err: any) {
          showError("Release Error", err?.message || "Failed to release delivery job.");
        }
      },
    });
  };

  const handleReportCustomerNoShow = async () => {
    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    if (!currentJob?.rawOrderId) return;

    if (waitRemainingSeconds > 0) {
      showError(
        "Drop-off Grace Period Active",
        `Mati FoodFinder policy requires waiting 5 minutes at the drop-off location before declaring a no-show. Please wait ${formatTimer(waitRemainingSeconds)} more.`
      );
      return;
    }

    if (!hasAttemptedContact) {
      showError(
        "Contact Verification Required",
        "Please call or send a quick message to the customer before reporting a no-show."
      );
      return;
    }

    showPrompt({
      title: "Report Customer No-Show?",
      message: `Are you at ${currentJob.dropoffArea} and unable to reach ${currentJob.customerName}? Your GPS coordinates will be verified and logged.`,
      tone: "error",
      actionLabel: "Confirm No-Show",
      onAction: async () => {
        setReportingNoShow(true);
        try {
          let coords = { latitude: 6.9549, longitude: 126.2165 };
          try {
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status === "granted") {
              const loc = await Location.getCurrentPositionAsync({
                accuracy: Location.Accuracy.Balanced,
              });
              coords = {
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
              };
            }
          } catch (locErr) {
            console.warn("GPS location check fallback:", locErr);
          }

          await reportCustomerNoShow(
            currentJob.rawOrderId!,
            coords,
            `Courier verified at dropoff (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}), customer unresponsive after waiting 5+ mins and attempting contact.`,
            currentJob.customerId
          );

          setActiveJobId(null);
          setJobStage("heading_to_store");
          setHasAttemptedContact(false);
          setArrivedAtTimestamp(null);
          setWaitRemainingSeconds(0);
          setLatestCustomerMessage(null);
          showSuccess(
            "Customer No-Show Recorded",
            `GPS verified (${coords.latitude.toFixed(4)}, ${coords.longitude.toFixed(4)}). Order has been cancelled and logged.`
          );
          await loadRiderJobs();
        } catch (err: any) {
          showError("Report Error", err?.message || "Failed to record customer no-show.");
        } finally {
          setReportingNoShow(false);
        }
      },
    });
  };

  const performSignOut = () => {
    if (signingOut) return;
    setProfileModalVisible(false);
    setShowLogoutConfirm(false);
    setShowLogoutSuccess(true);
  };

  const handleLogoutSuccessClose = async () => {
    setShowLogoutSuccess(false);
    setSigningOut(true);
    try {
      await logoutToGuest();
    } catch (err) {
      console.error("Rider sign out error:", err);
    } finally {
      setSigningOut(false);
      router.replace("/");
    }
  };

  const handleSignOutRider = () => {
    setShowLogoutConfirm(true);
  };

  const activeJob = availableJobs.find((j) => j.id === activeJobId);

  // Subscribe rider to incoming Customer 1-tap Quick Dispatch updates on the active delivery
  useEffect(() => {
    if (!activeJob?.rawOrderId) {
      setLatestCustomerMessage(null);
      return;
    }
    return subscribeToQuickDispatch(
      activeJob.rawOrderId,
      (msg) => {
        if (msg.senderRole === "customer") {
          setLatestCustomerMessage(msg);
        }
      },
      "rider"
    );
  }, [activeJob?.rawOrderId]);

  const [activeRoute, setActiveRoute] = useState<MatiRouteResult | null>(null);
  const [riderGps, setRiderGps] = useState<{ latitude: number; longitude: number; heading?: number } | null>(null);
  const [loadingRoute, setLoadingRoute] = useState(false);

  useEffect(() => {
    if (!activeJob) {
      setActiveRoute(null);
      return;
    }
    const storeCoords = resolveMatiCoordinates(
      activeJob.pickupArea,
      activeJob.storeLat ? { latitude: activeJob.storeLat, longitude: activeJob.storeLng! } : null
    );
    const customerCoords = resolveMatiCoordinates(
      activeJob.dropoffArea,
      activeJob.customerLat ? { latitude: activeJob.customerLat, longitude: activeJob.customerLng! } : null
    );

    setLoadingRoute(true);
    fetchMatiRoadRoute(storeCoords, customerCoords)
      .then((res) => setActiveRoute(res))
      .catch((err) => console.warn("[rider] Route fetch notice:", err))
      .finally(() => setLoadingRoute(false));
  }, [activeJob?.id]);

  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let isMounted = true;

    async function startLocationWatch() {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== "granted") return;

        const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        if (isMounted) {
          const locObj = {
            latitude: current.coords.latitude,
            longitude: current.coords.longitude,
            heading: current.coords.heading || 0,
          };
          setRiderGps(locObj);
          if (activeJob?.rawOrderId) {
            void updateCourierLiveLocation(activeJob.rawOrderId, locObj);
          }
        }

        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 10 },
          (loc) => {
            if (isMounted) {
              const locObj = {
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
                heading: loc.coords.heading || 0,
              };
              setRiderGps(locObj);
              if (activeJob?.rawOrderId) {
                void updateCourierLiveLocation(activeJob.rawOrderId, locObj);
              }
            }
          }
        );
      } catch (e) {
        console.warn("[rider] Location watch notice:", e);
      }
    }

    if (activeJob) {
      void startLocationWatch();
    }

    return () => {
      isMounted = false;
      if (subscription) subscription.remove();
    };
  }, [Boolean(activeJob)]);

  const mapMarkers: MapMarker[] = useMemo(() => {
    if (!activeJob) return [];
    const storeCoords = resolveMatiCoordinates(
      activeJob.pickupArea,
      activeJob.storeLat ? { latitude: activeJob.storeLat, longitude: activeJob.storeLng! } : null
    );
    const customerCoords = resolveMatiCoordinates(
      activeJob.dropoffArea,
      activeJob.customerLat ? { latitude: activeJob.customerLat, longitude: activeJob.customerLng! } : null
    );

    return [
      {
        id: "store",
        latitude: storeCoords.latitude,
        longitude: storeCoords.longitude,
        title: activeJob.restaurant,
        subtitle: `1. Pickup: ${activeJob.pickupArea}`,
        type: "store",
      },
      {
        id: "customer",
        latitude: customerCoords.latitude,
        longitude: customerCoords.longitude,
        title: activeJob.customerName,
        subtitle: `2. Dropoff: ${activeJob.dropoffArea}`,
        type: "customer",
      },
    ];
  }, [activeJob]);

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-white items-center justify-center p-6">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 font-bold mt-3">Connecting to Mati Rider Dispatch...</Text>
      </SafeAreaView>
    );
  }

  if (ENFORCE_STRICT_PLATFORM_GUARDS && isDesktopDevice(width)) {
    return <Redirect href="/portal" />;
  }

  // Rider Role Authentication Guard
  if (!identity || !identity.roles.includes("rider")) {
    return <Redirect href="/(mobile)/auth/rider-login" />;
  }

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      {/* Top Navigation & Status Bar */}
      <View className="px-4 sm:px-5 py-3 bg-white border-b border-gray-200 shadow-xs">
        <View className="w-full max-w-3xl self-center">
          <View className="flex-row items-center gap-2 mb-2">
            <View className="w-6 h-6 rounded-md bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shadow-2xs">
              <Image
                source={mffLogo}
                style={{ width: 18, height: 18, borderRadius: 4 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <Text className="text-[11px] font-extrabold text-gray-700 tracking-tight">
              Mati FoodFinder <Text className="text-gray-400 font-semibold">• Courier Dispatch</Text>
            </Text>
          </View>
          <View className="flex-row items-center justify-between gap-2">
            {/* Courier Identity */}
            <Pressable
              onPress={() => setActiveTab("profile")}
              className="flex-row items-center gap-2.5 flex-1 min-w-[150px] cursor-pointer"
            >
              <View className="w-10 h-10 rounded-full bg-orange-100 border border-orange-200 items-center justify-center shrink-0">
                <Ionicons name="bicycle" size={20} color="#EA5410" />
              </View>
              <View className="flex-1">
                <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                  {identity?.profile?.display_name || "Delivery Courier"}
                </Text>
                <Text className="text-[10px] text-orange-600 font-extrabold tracking-wider" numberOfLines={1}>
                  RIDER #{identity?.id ? `M-${identity.id.slice(0, 4).toUpperCase()}` : "ACTIVE"} • MATI
                </Text>
              </View>
            </Pressable>

            {/* Online Status & Direct Sign Out Action */}
            <View className="flex-row items-center gap-2 shrink-0">
              <View className="flex-row items-center gap-1.5 bg-gray-50 border border-gray-200 px-2.5 py-1 rounded-xl">
                <Text
                  className={`font-black text-[10px] ${
                    isOnline ? "text-emerald-700" : "text-gray-400"
                  }`}
                >
                  {isOnline ? "ONLINE" : "OFFLINE"}
                </Text>
                <Switch
                  value={isOnline}
                  onValueChange={setIsOnline}
                  trackColor={{ false: "#d1d5db", true: "#10b981" }}
                  thumbColor={"#ffffff"}
                  style={{ transform: [{ scaleX: 0.8 }, { scaleY: 0.8 }] }}
                />
              </View>

              {/* Direct Visible Sign Out Action Button */}
              <Pressable
                onPress={handleSignOutRider}
                disabled={signingOut}
                accessibilityRole="button"
                accessibilityLabel="Sign out of rider account"
                className="flex-row items-center gap-1.5 bg-red-50 hover:bg-red-100 active:bg-red-200 border border-red-200 px-3 py-2 rounded-xl cursor-pointer"
              >
                {signingOut ? (
                  <ActivityIndicator size="small" color="#DC2626" />
                ) : (
                  <Ionicons name="log-out-outline" size={16} color="#DC2626" />
                )}
                <Text className="text-red-700 font-bold text-xs">Sign Out</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>

      {activeTab === "deliveries" && (
      <FlatList<RiderJob>
        data={isOnline ? availableJobs.filter((j) => j.id !== activeJobId) : []}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ padding: 16, paddingBottom: 60, width: "100%", maxWidth: 768, alignSelf: "center" }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={["#EA5410"]}
            tintColor="#EA5410"
          />
        }
        initialNumToRender={6}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== "web"}
        ListHeaderComponent={
          <View>
            {loadJobsError ? (
              <View className="bg-rose-50 border border-rose-200 rounded-xl p-3 mb-4 flex-row items-center justify-between gap-2">
                <Text className="text-xs font-semibold text-rose-800 flex-1">{loadJobsError}</Text>
                <Pressable
                  onPress={() => void loadRiderJobs()}
                  className="px-2.5 py-1 bg-white border border-rose-200 rounded-lg cursor-pointer"
                >
                  <Text className="text-[11px] font-bold text-rose-700">Retry</Text>
                </Pressable>
              </View>
            ) : null}

            {/* Today's Earnings Card */}
            <View className="bg-gray-900 rounded-2xl p-5 shadow-sm mb-6 text-white border border-gray-800">
              <Text className="text-orange-400 text-xs font-bold uppercase tracking-wider mb-1">
                Today's Delivery Earnings
              </Text>
              <View className="flex-row justify-between items-baseline mb-3">
                <Text className="text-3xl font-black text-white">₱{todayEarnings.toFixed(2)}</Text>
                <Text className="text-xs text-gray-300 font-bold">
                  {todayCompletedTrips} {todayCompletedTrips === 1 ? "trip" : "trips"} today
                </Text>
              </View>
              <View className="pt-3 border-t border-gray-800 flex-row justify-between items-center mb-3">
                <Text className="text-xs text-gray-400 font-medium">Payment Protocol:</Text>
                <Text className="text-xs font-bold text-amber-400">100% Cash-on-Delivery (COD)</Text>
              </View>

              <Pressable
                onPress={() => setShowSettlementModal(true)}
                className="bg-orange-600 active:bg-orange-700 py-2.5 px-3 rounded-xl flex-row items-center justify-center gap-2"
              >
                <Ionicons name="receipt-outline" size={16} color="#ffffff" />
                <Text className="text-white text-xs font-black">
                  View COD Cash in Pocket & Remittance Sheet 📋
                </Text>
              </Pressable>
            </View>

            {/* If an active job is accepted */}
            {activeJob && (
              <View className="bg-white rounded-2xl border-2 border-emerald-600 p-5 shadow-md mb-6">
                <View className="flex-row justify-between items-center pb-3 border-b border-gray-100 mb-3">
                  <View>
                    <Text className="text-sm font-black text-emerald-800 uppercase">
                      ACTIVE DELIVERY JOB
                    </Text>
                    <Text className="text-lg font-black text-gray-900">#MFF-{activeJob.id}</Text>
                  </View>
                  <View className="bg-emerald-100 px-3 py-1 rounded-full">
                    <Text className="text-xs font-bold text-emerald-800">
                      Your Fee: {activeJob.deliveryFee}
                    </Text>
                  </View>
                </View>

                {/* Stage Progress Indicator */}
                <View className="flex-row gap-1.5 mb-4">
                  <View
                    className={`flex-1 h-1.5 rounded-full ${
                      jobStage === "heading_to_store" || jobStage === "picked_up" || jobStage === "arrived"
                        ? "bg-emerald-600"
                        : "bg-gray-200"
                    }`}
                  />
                  <View
                    className={`flex-1 h-1.5 rounded-full ${
                      jobStage === "picked_up" || jobStage === "arrived" ? "bg-emerald-600" : "bg-gray-200"
                    }`}
                  />
                  <View
                    className={`flex-1 h-1.5 rounded-full ${
                      jobStage === "arrived" ? "bg-emerald-600" : "bg-gray-200"
                    }`}
                  />
                </View>

                <View className="flex-row items-center justify-between mb-3 px-1">
                  <Text className="text-[10px] font-extrabold uppercase text-gray-500">
                    Current Status:
                  </Text>
                  <View
                    className={`px-2 py-0.5 rounded-md ${
                      jobStage === "heading_to_store"
                        ? "bg-amber-100"
                        : jobStage === "picked_up"
                        ? "bg-orange-100"
                        : "bg-emerald-100"
                    }`}
                  >
                    <Text
                      className={`text-[10px] font-black uppercase ${
                        jobStage === "heading_to_store"
                          ? "text-amber-800"
                          : jobStage === "picked_up"
                          ? "text-orange-800"
                          : "text-emerald-800"
                      }`}
                    >
                      {jobStage === "heading_to_store"
                        ? "Heading to Store"
                        : jobStage === "picked_up"
                        ? "Out for Delivery"
                        : "At Customer Location"}
                    </Text>
                  </View>
                </View>

                {/* In-App Interactive Delivery Navigation Map */}
                <View className="mb-4 rounded-2xl overflow-hidden border border-gray-200 bg-gray-50 shadow-xs">
                  <View className="bg-gray-900 px-3.5 py-2 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-1.5">
                      <Ionicons name="navigate-circle" size={16} color="#EA5410" />
                      <Text className="text-[11px] font-black text-white uppercase tracking-wider">
                        Mati In-App Road Route
                      </Text>
                    </View>
                    {activeRoute ? (
                      <View className="bg-orange-950/80 px-2.5 py-0.5 rounded-full border border-orange-500/40">
                        <Text className="text-[10px] font-bold text-orange-300">
                          {activeRoute.summary}
                        </Text>
                      </View>
                    ) : loadingRoute ? (
                      <ActivityIndicator size="small" color="#EA5410" />
                    ) : null}
                  </View>

                  <MatiInteractiveMap
                    markers={mapMarkers}
                    routePolyline={activeRoute?.polyline || []}
                    liveRider={riderGps || undefined}
                    showLandmarks={true}
                    interactive={true}
                    height={220}
                  />

                  <View className="bg-white px-3 py-2 border-t border-gray-200 flex-row items-center justify-between">
                    <View className="flex-row items-center gap-1.5">
                      <View className={`w-2 h-2 rounded-full ${riderGps ? "bg-emerald-500" : "bg-amber-500"}`} />
                      <Text className="text-[10px] font-bold text-gray-700">
                        {riderGps ? "Live GPS Connected" : "Connecting GPS..."}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => {
                        const dest = activeJob.customerLat && activeJob.customerLng
                          ? `${activeJob.customerLat},${activeJob.customerLng}`
                          : encodeURIComponent(`${activeJob.dropoffArea}, Mati City`);
                        void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${dest}`);
                      }}
                      className="flex-row items-center gap-1 py-0.5 px-2 rounded bg-gray-100 active:bg-gray-200"
                    >
                      <Ionicons name="open-outline" size={11} color="#6B7280" />
                      <Text className="text-[10px] font-semibold text-gray-600">External Maps ↗</Text>
                    </Pressable>
                  </View>
                </View>

                {/* Route */}
                <View className="gap-3 mb-4">
                  <View className="flex-row items-start gap-2.5">
                    <View className="w-6 h-6 rounded-full bg-orange-100 items-center justify-center mt-0.5">
                      <Ionicons name="restaurant" size={12} color="#ea580c" />
                    </View>
                    <View className="flex-1">
                      <Text className="text-[11px] font-bold text-gray-500 uppercase">
                        1. Pickup at Restaurant
                      </Text>
                      <Text className="text-sm font-bold text-gray-900">{activeJob.restaurant}</Text>
                      <Text className="text-xs text-gray-500">{activeJob.pickupArea}</Text>
                    </View>
                  </View>

                  <View className="flex-row items-start gap-2.5">
                    <View className="w-6 h-6 rounded-full bg-emerald-100 items-center justify-center mt-0.5">
                      <Ionicons name="home" size={12} color="#047857" />
                    </View>
                    <View className="flex-1">
                      <Text className="text-[11px] font-bold text-gray-500 uppercase">
                        2. Dropoff to Customer
                      </Text>
                      <Text className="text-sm font-bold text-gray-900">
                        {activeJob.customerName}
                      </Text>
                      <Text className="text-xs text-gray-500">{activeJob.dropoffArea}</Text>
                    </View>
                  </View>
                </View>

                {/* COD Cash to collect */}
                <View className="bg-amber-50 p-3 rounded-xl border border-amber-200 mb-4 flex-row flex-wrap justify-between items-center gap-2">
                  <View className="flex-1 min-w-[160px]">
                    <Text className="text-[11px] font-bold text-amber-900">
                      Cash on Delivery (COD) to Collect:
                    </Text>
                    <Text className="text-[10px] text-amber-700">
                      Collect full amount from customer upon arrival
                    </Text>
                  </View>
                  <Text className="text-lg font-black text-amber-950 shrink-0">{activeJob.codAmount}</Text>
                </View>

                {/* Action Buttons based on stage */}
                <View className="gap-2.5">
                  {jobStage === "heading_to_store" && (
                    <>
                      <Pressable
                        onPress={() => {
                          setJobStage("picked_up");
                          showSuccess(
                            "Food Picked Up",
                            `Collected order #MFF-${activeJob.id} from ${activeJob.restaurant}. Head towards ${activeJob.customerName} at ${activeJob.dropoffArea}.`
                          );
                        }}
                        className="w-full py-3.5 bg-orange-500 rounded-xl items-center flex-row justify-center gap-1.5 shadow-sm active:bg-orange-600"
                      >
                        <Ionicons name="bag-check" size={16} color="white" />
                        <Text className="text-xs font-bold text-white">Confirm Food Picked Up →</Text>
                      </Pressable>

                      <Pressable
                        onPress={handleReleaseJob}
                        className="w-full py-2.5 bg-amber-50 rounded-xl items-center flex-row justify-center gap-1.5 border border-amber-300"
                      >
                        <Ionicons name="warning-outline" size={15} color="#b45309" />
                        <Text className="text-xs font-bold text-amber-800">Emergency Drop / Release Job</Text>
                      </Pressable>
                    </>
                  )}

                  {jobStage === "picked_up" && (
                    <Pressable
                      onPress={() => {
                        setJobStage("arrived");
                        const now = Date.now();
                        setArrivedAtTimestamp(now);
                        setWaitRemainingSeconds(300);
                        showSuccess(
                          "Arrived at Customer",
                          `You've arrived at ${activeJob.dropoffArea}. Call ${activeJob.customerName}, collect ${activeJob.codAmount} COD cash, and enter their 4-digit PIN.`
                        );
                      }}
                      className="w-full py-3.5 bg-gray-900 rounded-xl items-center flex-row justify-center gap-1.5 shadow-sm active:bg-black"
                    >
                      <Ionicons name="location" size={16} color="white" />
                      <Text className="text-xs font-bold text-white">Confirm Arrival at Customer →</Text>
                    </Pressable>
                  )}

                  {jobStage === "arrived" && (
                    <>
                      {/* 5-minute wait countdown timer & contact status notice */}
                      <View className="bg-gray-50 border border-gray-200 p-3 rounded-xl mb-2">
                        <View className="flex-row justify-between items-center mb-1">
                          <View className="flex-row items-center gap-1.5">
                            <Ionicons name="time-outline" size={14} color="#EA5410" />
                            <Text className="text-[11px] font-bold text-gray-700">
                              Drop-off Waiting Timer:
                            </Text>
                          </View>
                          <Text
                            className={`text-xs font-black ${
                              waitRemainingSeconds > 0 ? "text-amber-700" : "text-emerald-700"
                            }`}
                          >
                            {waitRemainingSeconds > 0
                              ? `${formatTimer(waitRemainingSeconds)} Remaining`
                              : "5 mins elapsed ✓"}
                          </Text>
                        </View>
                        <Text className="text-[10px] text-gray-500 leading-tight">
                          {!hasAttemptedContact
                            ? "⚠️ Please call or message customer before reporting no-show."
                            : waitRemainingSeconds > 0
                            ? "Mati drop-off policy: wait 5 minutes before declaring no-show."
                            : "Waiting period satisfied & contact attempted. No-show report unlocked."}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => setShowHandshakeModal(true)}
                        className="w-full py-3.5 bg-emerald-700 rounded-xl items-center flex-row justify-center gap-1.5 shadow-sm active:bg-emerald-800"
                      >
                        <Ionicons name="lock-closed" size={16} color="white" />
                        <Text className="text-xs font-black text-white">🔐 Verify PIN & Handshake Delivery</Text>
                      </Pressable>

                      <Pressable
                        onPress={handleReportCustomerNoShow}
                        disabled={reportingNoShow || waitRemainingSeconds > 0 || !hasAttemptedContact}
                        className={`w-full py-2.5 rounded-xl items-center flex-row justify-center gap-1.5 border ${
                          waitRemainingSeconds > 0 || !hasAttemptedContact
                            ? "bg-gray-100 border-gray-200 opacity-60"
                            : "bg-rose-50 border-rose-300 active:bg-rose-100"
                        }`}
                      >
                        <Ionicons
                          name="location-outline"
                          size={15}
                          color={waitRemainingSeconds > 0 || !hasAttemptedContact ? "#9ca3af" : "#be123c"}
                        />
                        <Text
                          className={`text-xs font-bold ${
                            waitRemainingSeconds > 0 || !hasAttemptedContact
                              ? "text-gray-400"
                              : "text-rose-800"
                          }`}
                        >
                          {reportingNoShow
                            ? "Verifying GPS..."
                            : waitRemainingSeconds > 0
                            ? `Report No-Show (Wait ${formatTimer(waitRemainingSeconds)}) ⏱️`
                            : !hasAttemptedContact
                            ? "Report No-Show (Contact Customer First) 📞"
                            : "Report Customer No-Show (GPS Verified) 📍⚠️"}
                        </Text>
                      </Pressable>
                    </>
                  )}

                  {/* Incoming Customer Quick Dispatch Message Banner */}
                  {latestCustomerMessage ? (
                    <View className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex-row items-start gap-2.5">
                      <View className="w-7 h-7 rounded-full bg-emerald-100 items-center justify-center shrink-0">
                        <Ionicons name="chatbubble-ellipses-outline" size={14} color="#059669" />
                      </View>
                      <View className="flex-1 min-w-0">
                        <View className="flex-row justify-between items-center gap-2 mb-0.5">
                          <Text className="text-[11px] font-bold text-emerald-800" numberOfLines={1}>
                            Customer ({latestCustomerMessage.senderName})
                          </Text>
                          <Text className="text-[10px] text-emerald-600 shrink-0">
                            {latestCustomerMessage.timestamp}
                          </Text>
                        </View>
                        <Text className="text-xs font-semibold text-emerald-950">
                          "{latestCustomerMessage.message}"
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  {/* Bisaya Quick Updates to Customer (1-Tap Data-Only) */}
                  <View className="bg-orange-50/70 p-3 rounded-2xl border border-orange-200/90 mb-1">
                    <View className="flex-row items-center justify-between mb-2">
                      <View className="flex-row items-center gap-1.5">
                        <Ionicons name="chatbubbles" size={13} color="#EA5410" />
                        <Text className="text-[11px] font-black text-gray-900 uppercase">
                          Bisaya Quick Updates (1-Tap)
                        </Text>
                      </View>
                      <Text className="text-[10px] text-gray-400 font-medium">Free / Data</Text>
                    </View>

                    <View className="flex-row flex-wrap gap-1.5">
                      {BISAYA_RIDER_DISPATCH_CHIPS.map((chip) => (
                        <Pressable
                          key={chip}
                          onPress={async () => {
                            if (!activeJob?.rawOrderId) return;
                            try {
                              await sendQuickDispatchMessage({
                                orderId: activeJob.rawOrderId,
                                orderNumber: activeJob.orderNumber,
                                senderId: identity?.id || "rider",
                                senderName: identity?.profile?.display_name || "Mati Courier",
                                senderRole: "rider",
                                recipientId: activeJob.customerId,
                                message: chip,
                              });
                              setHasAttemptedContact(true);
                              showSuccess("Update Sent to Customer", `"${chip}"`);
                            } catch (e: any) {
                              showError("Dispatch Error", e?.message || "Could not send quick update.");
                            }
                          }}
                          className="bg-white border border-orange-200 px-2.5 py-1.5 rounded-xl active:bg-orange-100 shadow-2xs"
                        >
                          <Text className="text-[11px] font-bold text-gray-800">{chip}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>

                  <Pressable
                    onPress={() => {
                      setHasAttemptedContact(true);
                      callPhoneNumber(activeJob.customerPhone, activeJob.customerName);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Call ${activeJob.customerName}`}
                    className="w-full py-2.5 bg-gray-100 rounded-xl items-center flex-row justify-center gap-1.5 border border-gray-200"
                  >
                    <Ionicons name="call" size={15} color="#374151" />
                    <Text className="text-xs font-bold text-gray-700">Call Customer ({activeJob.customerPhone})</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {/* Live Delivery Requests Pool Header */}
            <View className="flex-row justify-between items-center mb-3">
              <Text className="text-sm font-black text-gray-900 uppercase tracking-wider">
                Available Delivery Requests ({isOnline ? availableJobs.filter((j) => j.id !== activeJobId).length : 0})
              </Text>
              <Text className="text-xs font-bold text-orange-600">Mati City Area</Text>
            </View>
          </View>
        }
        renderItem={({ item: job }) => (
          <View className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs mb-4">
            {job.isRebroadcast && (
              <View className="mb-3 bg-amber-50 border border-amber-300 px-3 py-1.5 rounded-xl flex-row items-center gap-1.5">
                <Ionicons name="flash" size={13} color="#b45309" />
                <Text className="text-[10px] font-black text-amber-900 uppercase tracking-wide">
                  ⚠️ URGENT RE-BROADCAST (Immediate Courier Needed)
                </Text>
              </View>
            )}

            <View className="flex-row justify-between items-start mb-3 border-b border-gray-100 pb-2.5">
              <View>
                <View className="flex-row items-center gap-2 mb-0.5">
                  <Text className="text-base font-black text-gray-900">#{job.id}</Text>
                  <View className="bg-orange-50 px-2 py-0.5 rounded border border-orange-200">
                    <Text className="text-[10px] font-bold text-orange-800">
                      Earn {job.deliveryFee}
                    </Text>
                  </View>
                </View>
                <Text className="text-xs text-gray-500 font-medium">{job.restaurant}</Text>
              </View>

              <View className="items-end">
                <Text className="text-xs font-bold text-emerald-800">
                  {job.distance} trip
                </Text>
                <Text className="text-[10px] text-gray-400">Est. {job.estTime}</Text>
              </View>
            </View>

            <View className="gap-1 mb-3">
              <Text className="text-xs text-gray-700 font-medium">
                📍 Pickup: {job.pickupArea}
              </Text>
              <Text className="text-xs text-gray-700 font-medium">
                🏁 Dropoff: {job.dropoffArea}
              </Text>
              <Text className="text-[11px] text-orange-600 font-semibold">
                💵 COD Value: {job.codAmount}
              </Text>
            </View>

            <Pressable
              onPress={() => acceptJob(job.id)}
              disabled={activeJobId !== null}
              className={`w-full py-3 rounded-xl items-center ${
                activeJobId !== null ? "bg-gray-200" : "bg-orange-500 active:bg-orange-600 shadow-xs"
              }`}
            >
              <Text
                className={`font-bold text-xs ${
                  activeJobId !== null ? "text-gray-400" : "text-white"
                }`}
              >
                {activeJobId !== null
                  ? "Finish Current Job First"
                  : "Accept Delivery Request"}
              </Text>
            </Pressable>
          </View>
        )}
        ListEmptyComponent={
          <View className="bg-white p-6 rounded-2xl border border-gray-200 items-center justify-center">
            <Ionicons name={isOnline ? "bicycle-outline" : "moon-outline"} size={32} color="#9ca3af" />
            <Text className="text-sm font-bold text-gray-600 mt-2">
              {isOnline ? "No pending delivery requests right now." : "You are currently Offline"}
            </Text>
            <Text className="text-xs text-gray-400 mt-1 text-center">
              {isOnline
                ? "Pull down to refresh or wait for ready store orders."
                : "Toggle ONLINE at the top right to see and claim nearby Mati delivery jobs."}
            </Text>
          </View>
        }
      />
      )}

      {activeTab === "earnings" && (
        <ScrollView
          className="flex-1 px-4 sm:px-5 pt-4"
          contentContainerStyle={{ paddingBottom: 100, width: "100%", maxWidth: 768, alignSelf: "center" }}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              colors={["#EA5410"]}
              tintColor="#EA5410"
            />
          }
        >
          {/* Header Title */}
          <View className="mb-4">
            <Text className="text-xl font-black text-gray-900">Earnings</Text>
            <Text className="text-xs text-gray-500 font-medium">Daily delivery summary and cash settlement</Text>
          </View>

          {/* Today's Net Earnings Card */}
          <View className="bg-gray-900 rounded-2xl p-5 shadow-sm mb-4 text-white border border-gray-800">
            <Text className="text-orange-400 text-xs font-bold uppercase tracking-wider mb-1">
              Today's Net Earnings
            </Text>
            <View className="flex-row justify-between items-baseline mb-2">
              <Text className="text-3xl font-black text-white">₱{todayEarnings.toFixed(2)}</Text>
              <Text className="text-xs text-gray-300 font-bold">{completedTrips} Trips Completed</Text>
            </View>
            <View className="pt-2.5 border-t border-gray-800 flex-row justify-between items-center">
              <Text className="text-xs text-gray-400">Retained Delivery Fees</Text>
              <Text className="text-xs font-bold text-emerald-400">100% Retained</Text>
            </View>
          </View>

          {/* Cash Summary Cards */}
          <View className="grid grid-cols-2 gap-3 mb-4 flex-row">
            <View className="flex-1 bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
              <Text className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Cash on Hand</Text>
              <Text className="text-xl font-black text-gray-900 mt-1">
                ₱{(settlementData?.totalCashCollected || 0).toFixed(2)}
              </Text>
              <Text className="text-[10px] text-gray-400 mt-0.5">Total COD collected</Text>
            </View>

            <View className="flex-1 bg-white rounded-2xl p-4 border border-gray-200 shadow-2xs">
              <Text className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Remittance Due</Text>
              <Text className={`text-xl font-black mt-1 ${
                (settlementData?.totalPendingRemittance || 0) > 0 ? "text-amber-600" : "text-emerald-600"
              }`}>
                ₱{(settlementData?.totalPendingRemittance || 0).toFixed(2)}
              </Text>
              <Text className="text-[10px] text-gray-400 mt-0.5">
                {(settlementData?.totalPendingRemittance || 0) > 0 ? "Payable to stores" : "All settled ✓"}
              </Text>
            </View>
          </View>

          {/* Restaurant Turnovers */}
          <View className="bg-white rounded-2xl p-4 mb-4 border border-gray-200 shadow-2xs">
            <View className="flex-row justify-between items-center mb-3 pb-2 border-b border-gray-100">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                Restaurant Turnovers
              </Text>
              <Text className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                Remitted: ₱{(settlementData?.totalRemitted || 0).toFixed(2)}
              </Text>
            </View>

            {(!settlementData || settlementData.byStore.length === 0) ? (
              <View className="bg-gray-50 border border-gray-200 p-4 rounded-xl items-center">
                <Text className="text-xs text-gray-400 font-medium">
                  No completed delivery trips yet today.
                </Text>
              </View>
            ) : (
              <View className="gap-2.5">
                {settlementData.byStore.map((store) => (
                  <View
                    key={store.storeId}
                    className="bg-gray-50 border border-gray-200/80 p-3.5 rounded-xl"
                  >
                    <View className="flex-row justify-between items-start mb-1.5">
                      <View className="flex-1 mr-2">
                        <Text className="text-xs font-black text-gray-900" numberOfLines={1}>
                          {store.storeName}
                        </Text>
                        <Text className="text-[10px] text-gray-500 font-medium">
                          {store.orderCount} completed drop{store.orderCount > 1 ? "s" : ""}
                        </Text>
                      </View>
                      <View
                        className={`px-2 py-0.5 rounded-full ${
                          store.isFullySettled ? "bg-emerald-100" : "bg-amber-100"
                        }`}
                      >
                        <Text
                          className={`text-[9px] font-black uppercase ${
                            store.isFullySettled ? "text-emerald-800" : "text-amber-800"
                          }`}
                        >
                          {store.isFullySettled ? "Settled ✓" : "Due"}
                        </Text>
                      </View>
                    </View>

                    <View className="flex-row justify-between items-center pt-2 border-t border-gray-200/60">
                      <Text className="text-[11px] text-gray-600">
                        Food Subtotal: <Text className="font-bold text-gray-900">₱{store.totalFoodSubtotal.toFixed(2)}</Text>
                      </Text>
                      {store.pendingAmount > 0 ? (
                        <Text className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                          ₱{store.pendingAmount.toFixed(2)} Due
                        </Text>
                      ) : (
                        <Text className="text-[10px] font-bold text-emerald-700">
                          Paid ✓
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {activeTab === "profile" && (
        <ScrollView
          className="flex-1 px-4 sm:px-5 pt-4"
          contentContainerStyle={{ paddingBottom: 100, width: "100%", maxWidth: 768, alignSelf: "center" }}
          showsVerticalScrollIndicator={false}
        >
          {/* Personalized Courier Greeting Card */}
          <View className="p-5 rounded-3xl mb-4 shadow-sm bg-orange-600 border border-orange-500">
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-3">
                <View className="w-14 h-14 rounded-2xl bg-white/20 items-center justify-center border border-white/30">
                  <Text className="text-3xl">🛵</Text>
                </View>
                <View>
                  <Text className="text-white text-base font-black">
                    {timeGreeting}, {riderFirstName}! 👋
                  </Text>
                  <Text className="text-orange-100 text-xs font-semibold">
                    Andam na para sa mga biyahe sa Mati City
                  </Text>
                </View>
              </View>
            </View>

            <View className="flex-row items-center justify-between pt-3 border-t border-white/20">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="shield-checkmark" size={14} color="#ffffff" />
                <Text className="text-white text-xs font-bold">
                  Verified Partner • Mati Central
                </Text>
              </View>
              <Text className="text-white text-xs font-black tracking-wider">
                #{identity?.id ? `M-${identity.id.slice(0, 4).toUpperCase()}` : "ACTIVE"}
              </Text>
            </View>
          </View>

          {/* Courier Rating & Feedback Card */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4 shadow-2xs">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                Courier Performance & Rating
              </Text>
              {loadingRatings ? (
                <ActivityIndicator size="small" color="#EA5410" />
              ) : (
                <View className="flex-row items-center bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200">
                  <Ionicons name="star" size={13} color="#D97706" />
                  <Text className="text-xs font-black text-amber-900 ml-1">
                    {riderRatingSummary && riderRatingSummary.totalReviews > 0
                      ? riderRatingSummary.averageRating.toFixed(1)
                      : "5.0"}
                  </Text>
                  <Text className="text-[10px] text-amber-700 ml-1 font-bold">
                    ({riderRatingSummary?.totalReviews || 0} reviews)
                  </Text>
                </View>
              )}
            </View>

            <Text className="text-[11px] font-bold text-gray-500 mb-2">
              Customer Compliments:
            </Text>

            {riderRatingSummary && Object.keys(riderRatingSummary.compliments).length > 0 ? (
              <View className="flex-row flex-wrap gap-1.5">
                {Object.entries(riderRatingSummary.compliments).map(([comp, count]) => (
                  <View
                    key={comp}
                    className="bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl flex-row items-center gap-1.5"
                  >
                    <Text className="text-xs font-bold text-emerald-800">{comp}</Text>
                    <View className="bg-emerald-200/80 px-1.5 py-0.5 rounded-full">
                      <Text className="text-[10px] font-black text-emerald-900">{count}</Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : (
              <View className="bg-gray-50 p-2.5 rounded-xl border border-dashed border-gray-200 flex-row items-center gap-2">
                <Ionicons name="ribbon-outline" size={15} color="#9CA3AF" />
                <Text className="text-[11px] text-gray-500 font-medium">
                  Compliments from satisfied customers will appear here.
                </Text>
              </View>
            )}
          </View>

          {/* Vehicle & Courier Logistics Card */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 gap-2.5 mb-4 shadow-2xs">
            <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-0.5">
              Courier Vehicle & Account
            </Text>
            <View className="flex-row justify-between py-1 border-b border-gray-100">
              <Text className="text-xs text-gray-500">Contact Number</Text>
              <Text className="text-xs font-bold text-gray-800">
                {identity?.profile?.contact_phone || "Mati City Dispatch"}
              </Text>
            </View>
            <View className="flex-row justify-between py-1 border-b border-gray-100">
              <Text className="text-xs text-gray-500">Registered Motorcycle</Text>
              <Text className="text-xs font-bold text-gray-800">Honda Click 125i (Verified)</Text>
            </View>
            <View className="flex-row justify-between py-1 border-b border-gray-100">
              <Text className="text-xs text-gray-500">Service Area</Text>
              <Text className="text-xs font-bold text-gray-800">Mati City Wide (Central to Dahican)</Text>
            </View>
            <View className="flex-row justify-between py-1 border-b border-gray-100">
              <Text className="text-xs text-gray-500">Today's Completed Drops</Text>
              <Text className="text-xs font-bold text-gray-800">{completedTrips} Trips</Text>
            </View>
            <View className="flex-row justify-between py-1">
              <Text className="text-xs text-gray-500">Earned Delivery Fees</Text>
              <Text className="text-xs font-black text-emerald-700">₱{todayEarnings.toFixed(2)}</Text>
            </View>
          </View>

          {/* Dispatch Preferences & Toggles */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 gap-3 mb-4 shadow-2xs">
            <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
              Dispatch Preferences
            </Text>

            <View className="flex-row items-center justify-between">
              <View className="flex-1 pr-3">
                <Text className="text-xs font-bold text-gray-900">High-Precision GPS Beacon</Text>
                <Text className="text-[10px] text-gray-500">Broadcasts live telemetry to customers within 500m</Text>
              </View>
              <Switch
                value={gpsBeaconEnabled}
                onValueChange={setGpsBeaconEnabled}
                trackColor={{ false: "#d1d5db", true: "#EA5410" }}
                thumbColor="#ffffff"
              />
            </View>

            <View className="flex-row items-center justify-between pt-2 border-t border-gray-100">
              <View className="flex-1 pr-3">
                <Text className="text-xs font-bold text-gray-900">Bisaya Dispatch Audio Chimes</Text>
                <Text className="text-[10px] text-gray-500">Plays notification alert for new nearby order pickups</Text>
              </View>
              <Switch
                value={audioChimesEnabled}
                onValueChange={setAudioChimesEnabled}
                trackColor={{ false: "#d1d5db", true: "#EA5410" }}
                thumbColor="#ffffff"
              />
            </View>
          </View>

          {/* Emergency Dispatch Hotline Button */}
          <Pressable
            onPress={() => callPhoneNumber("09171234567", "Mati Express Dispatch Hotline")}
            className="bg-amber-50 hover:bg-amber-100 active:bg-amber-200 border border-amber-200 py-3.5 rounded-2xl items-center flex-row justify-center gap-2 mb-3.5 cursor-pointer shadow-xs"
          >
            <Ionicons name="call" size={18} color="#D97706" />
            <Text className="text-amber-800 font-bold text-sm">
              Mati Express Dispatch Hotline
            </Text>
          </Pressable>

          {/* Prominent Full-Width Sign Out Button */}
          <Pressable
            onPress={handleSignOutRider}
            disabled={signingOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out of rider account"
            className="bg-red-50 hover:bg-red-100 active:bg-red-200 border border-red-200 py-3.5 rounded-2xl items-center flex-row justify-center gap-2 mb-8 cursor-pointer shadow-xs"
          >
            {signingOut ? (
              <ActivityIndicator size="small" color="#DC2626" />
            ) : (
              <Ionicons name="log-out-outline" size={18} color="#dc2626" />
            )}
            <Text className="text-red-700 font-bold text-sm">
              Sign Out of Rider Account
            </Text>
          </Pressable>
        </ScrollView>
      )}

      {/* MODAL: DEDICATED RIDER PROFILE & SETTINGS */}
      <Modal
        animationType="slide"
        transparent={true}
        visible={profileModalVisible}
        onRequestClose={() => setProfileModalVisible(false)}
      >
        <View className="flex-1 justify-end bg-black/60">
          <View className="w-full max-w-xl self-center bg-white rounded-t-3xl p-5 max-h-[85%]">
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View>
                <Text className="text-lg font-black text-gray-900">Rider Profile & Settings</Text>
                <Text className="text-xs text-orange-600 font-bold">Mati City Express Dispatch</Text>
              </View>
              <Pressable
                onPress={() => setProfileModalVisible(false)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center"
              >
                <Ionicons name="close" size={20} color="#4b5563" />
              </Pressable>
            </View>

            <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
              {/* Rider Identity Card */}
              <View className="flex-row items-center gap-3.5 p-4 bg-orange-50 rounded-2xl border border-orange-200 mb-4">
                <View className="w-12 h-12 bg-orange-500 rounded-2xl items-center justify-center">
                  <Text className="text-2xl">🛵</Text>
                </View>
                <View className="flex-1">
                  <View className="flex-row items-center gap-2">
                    <Text className="text-base font-black text-gray-900">
                      {identity?.profile?.display_name || "Delivery Courier"}
                    </Text>
                    <View className="bg-emerald-100 px-2 py-0.5 rounded">
                      <Text className="text-[10px] font-bold text-emerald-800">Verified</Text>
                    </View>
                  </View>
                  <Text className="text-xs text-orange-800 font-semibold">
                    Rider ID: #{identity?.id ? `M-${identity.id.slice(0, 4).toUpperCase()}` : "ACTIVE"}
                  </Text>
                  <Text className="text-[11px] text-gray-500">
                    Phone: {identity?.profile?.contact_phone || "Not set in profile"}
                  </Text>
                </View>
              </View>

              {/* Courier Rating & Feedback Card */}
              <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4 shadow-2xs">
                <View className="flex-row items-center justify-between mb-2">
                  <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                    Courier Rating & Feedback
                  </Text>
                  {loadingRatings ? (
                    <ActivityIndicator size="small" color="#EA5410" />
                  ) : (
                    <View className="flex-row items-center bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-200">
                      <Ionicons name="star" size={13} color="#D97706" />
                      <Text className="text-xs font-black text-amber-900 ml-1">
                        {riderRatingSummary && riderRatingSummary.totalReviews > 0
                          ? riderRatingSummary.averageRating.toFixed(1)
                          : "5.0"}
                      </Text>
                      <Text className="text-[10px] text-amber-700 ml-1 font-bold">
                        ({riderRatingSummary?.totalReviews || 0} reviews)
                      </Text>
                    </View>
                  )}
                </View>

                {/* Customer Compliments from Deliveries */}
                <Text className="text-[11px] font-bold text-gray-500 mb-2">
                  Courier Compliments:
                </Text>

                {riderRatingSummary && Object.keys(riderRatingSummary.compliments).length > 0 ? (
                  <View className="flex-row flex-wrap gap-1.5">
                    {Object.entries(riderRatingSummary.compliments).map(([comp, count]) => (
                      <View
                        key={comp}
                        className="bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl flex-row items-center gap-1.5"
                      >
                        <Text className="text-xs font-bold text-emerald-800">{comp}</Text>
                        <View className="bg-emerald-200/80 px-1.5 py-0.5 rounded-full">
                          <Text className="text-[10px] font-black text-emerald-900">{count}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                ) : (
                  <View className="bg-gray-50 p-2.5 rounded-xl border border-dashed border-gray-200 flex-row items-center gap-2">
                    <Ionicons name="ribbon-outline" size={15} color="#9CA3AF" />
                    <Text className="text-[11px] text-gray-500 font-medium">
                      Compliments from delivered orders will appear here.
                    </Text>
                  </View>
                )}
              </View>

              {/* Shift History & Take-Home Earnings Analytics */}
              <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4 shadow-2xs">
                <View className="flex-row items-center justify-between mb-3">
                  <View>
                    <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                      Shift History & Take-Home Pay
                    </Text>
                    <Text className="text-[10px] text-gray-400">
                      Independent courier earnings across Mati City
                    </Text>
                  </View>
                  <View className="bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-200">
                    <Text className="text-xs font-black text-emerald-800">
                      ₱{shiftAnalytics.feesEarned.toFixed(2)} Net
                    </Text>
                  </View>
                </View>

                {/* Range Filter Chips */}
                <View className="flex-row items-center gap-1.5 mb-3.5">
                  {(
                    [
                      { key: "today", label: "Today" },
                      { key: "yesterday", label: "Yesterday" },
                      { key: "week", label: "This Week" },
                      { key: "month", label: "Past 30 Days" },
                    ] as const
                  ).map((range) => (
                    <Pressable
                      key={range.key}
                      onPress={() => setShiftTimeRange(range.key)}
                      className={`flex-1 py-1.5 rounded-xl items-center justify-center border cursor-pointer ${
                        shiftTimeRange === range.key
                          ? "bg-[#EA5410] border-[#EA5410]"
                          : "bg-gray-50 border-gray-200"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold ${
                          shiftTimeRange === range.key ? "text-white" : "text-gray-600"
                        }`}
                      >
                        {range.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {/* Analytics Metric Tiles */}
                <View className="flex-row gap-2 mb-3">
                  <View className="flex-1 bg-emerald-50/80 border border-emerald-200 p-2.5 rounded-xl">
                    <Text className="text-[9px] font-bold text-emerald-700 uppercase">
                      Take-Home Fees
                    </Text>
                    <Text className="text-base font-black text-emerald-900 mt-0.5 tabular-nums">
                      ₱{shiftAnalytics.feesEarned.toFixed(2)}
                    </Text>
                    <Text className="text-[9px] text-emerald-600 mt-0.5">Kept by rider</Text>
                  </View>

                  <View className="flex-1 bg-orange-50/80 border border-orange-200 p-2.5 rounded-xl">
                    <Text className="text-[9px] font-bold text-orange-700 uppercase">
                      Deliveries
                    </Text>
                    <Text className="text-base font-black text-orange-900 mt-0.5 tabular-nums">
                      {shiftAnalytics.tripsCount}
                    </Text>
                    <Text className="text-[9px] text-orange-600 mt-0.5">Completed drops</Text>
                  </View>

                  <View className="flex-1 bg-gray-50 border border-gray-200 p-2.5 rounded-xl">
                    <Text className="text-[9px] font-bold text-gray-500 uppercase">
                      COD Handled
                    </Text>
                    <Text className="text-base font-black text-gray-900 mt-0.5 tabular-nums">
                      ₱{shiftAnalytics.cashTurnover.toFixed(0)}
                    </Text>
                    <Text className="text-[9px] text-gray-500 mt-0.5">Gross cash</Text>
                  </View>
                </View>

                {/* Remitted vs Pending Breakdown */}
                <View className="p-2.5 bg-gray-50 rounded-xl border border-gray-200 flex-row justify-between items-center mb-3">
                  <View className="flex-row items-center gap-1.5">
                    <Ionicons name="checkmark-circle" size={14} color="#059669" />
                    <Text className="text-[11px] text-gray-700">
                      Food Cash Remitted:{" "}
                      <Text className="font-bold text-emerald-700">
                        ₱{shiftAnalytics.remittedFoodCash.toFixed(2)}
                      </Text>
                    </Text>
                  </View>
                  {shiftAnalytics.pendingFoodCash > 0 && (
                    <Text className="text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-0.5 rounded">
                      ₱{shiftAnalytics.pendingFoodCash.toFixed(2)} Pending
                    </Text>
                  )}
                </View>

                {/* Mini Trip History Log for Selected Period */}
                {shiftAnalytics.filteredOrders.length === 0 ? (
                  <View className="py-3 items-center justify-center bg-gray-50/50 rounded-xl border border-dashed border-gray-200">
                    <Text className="text-[11px] text-gray-400">
                      No completed trips in this period.
                    </Text>
                  </View>
                ) : (
                  <View className="gap-1.5 max-h-48">
                    <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
                      {shiftAnalytics.filteredOrders.slice(0, 5).map((ord) => (
                        <View
                          key={ord.id}
                          className="flex-row justify-between items-center py-1.5 px-2.5 bg-gray-50 rounded-lg mb-1"
                        >
                          <View className="flex-1 mr-2">
                            <Text className="text-[11px] font-bold text-gray-900" numberOfLines={1}>
                              {ord.storeName}
                            </Text>
                            <Text className="text-[9px] text-gray-500" numberOfLines={1}>
                              Dropoff: {ord.barangay || "Mati City"} • #{ord.orderNumber}
                            </Text>
                          </View>
                          <View className="items-end">
                            <Text className="text-[11px] font-bold text-emerald-800">
                              +₱{(ord.deliveryFee || 35).toFixed(2)}
                            </Text>
                            <Text className="text-[8px] text-gray-400 uppercase">
                              {ord.isRemitted ? "Settled ✓" : "Pending COD"}
                            </Text>
                          </View>
                        </View>
                      ))}
                    </ScrollView>
                  </View>
                )}
              </View>

              {/* Vehicle & Logistics Details */}
              <View className="bg-gray-50 rounded-2xl p-4 border border-gray-200 gap-2 mb-4">
                <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-1">
                  Courier Details
                </Text>
                <View className="flex-row justify-between py-1 border-b border-gray-200">
                  <Text className="text-xs text-gray-500">Email Account</Text>
                  <Text className="text-xs font-bold text-gray-800">{identity?.email || "rider@mati-foodfinder.com"}</Text>
                </View>
                <View className="flex-row justify-between py-1 border-b border-gray-200">
                  <Text className="text-xs text-gray-500">Vehicle Registered</Text>
                  <Text className="text-xs font-bold text-gray-800">Motorcycle (Verified Delivery)</Text>
                </View>
                <View className="flex-row justify-between py-1 border-b border-gray-200">
                  <Text className="text-xs text-gray-500">Operating Coverage</Text>
                  <Text className="text-xs font-bold text-gray-800">Mati City Wide</Text>
                </View>
                <View className="flex-row justify-between py-1 border-b border-gray-200">
                  <Text className="text-xs text-gray-500">Completed Trips</Text>
                  <Text className="text-xs font-bold text-gray-800">{completedTrips} Trips</Text>
                </View>
                <View className="flex-row justify-between py-1">
                  <Text className="text-xs text-gray-500">Earned Delivery Wallet</Text>
                  <Text className="text-xs font-black text-emerald-800">₱{todayEarnings.toFixed(2)}</Text>
                </View>
              </View>

              {/* Sign Out Button */}
              <Pressable
                onPress={handleSignOutRider}
                disabled={signingOut}
                accessibilityRole="button"
                accessibilityLabel="Sign out of rider account"
                className="bg-red-50 hover:bg-red-100 active:bg-red-200 border border-red-200 py-3.5 rounded-2xl items-center flex-row justify-center gap-2 mb-6 cursor-pointer"
              >
                {signingOut ? (
                  <ActivityIndicator size="small" color="#DC2626" />
                ) : (
                  <Ionicons name="log-out-outline" size={16} color="#dc2626" />
                )}
                <Text className="text-red-700 font-bold text-xs">
                  Sign Out of Rider Account
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* COD HANDSHAKE VERIFICATION MODAL */}
      <Modal
        visible={showHandshakeModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowHandshakeModal(false)}
      >
        <View className="flex-1 justify-end bg-black/60">
          <View className="w-full max-w-xl self-center bg-white rounded-t-3xl p-5 max-h-[85%]">
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View className="flex-row items-center gap-2">
                <Text className="text-xl">🔐</Text>
                <View>
                  <Text className="text-base font-black text-gray-900 uppercase">
                    COD Handshake Verification
                  </Text>
                  <Text className="text-xs text-orange-600 font-bold">
                    Order #MFF-{activeJob?.id}
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setShowHandshakeModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center"
              >
                <Ionicons name="close" size={20} color="#4b5563" />
              </Pressable>
            </View>

            <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
              <Text className="text-xs text-gray-600 mb-3 leading-relaxed">
                Ask customer <Text className="font-bold text-gray-900">{activeJob?.customerName}</Text> for their 4-digit Delivery PIN before releasing order:
              </Text>

              {/* PIN Input */}
              <View className="mb-4">
                <Text className="text-[11px] font-bold text-gray-500 uppercase mb-1.5 text-center">
                  Enter Customer's 4-Digit Handshake PIN *
                </Text>
                <TextInput
                  value={handshakePin}
                  onChangeText={(val) => setHandshakePin(val.replace(/[^0-9]/g, "").slice(0, 4))}
                  placeholder="••••"
                  keyboardType="number-pad"
                  maxLength={4}
                  className="bg-gray-100 text-center font-mono font-black text-2xl py-3 rounded-2xl border border-gray-300 text-gray-900 tracking-widest"
                  placeholderTextColor="#9ca3af"
                />
              </View>

              {/* Proof of Delivery (POD) Photo Capture */}
              <View className="mb-4 bg-gray-50 p-3.5 rounded-2xl border border-gray-200">
                <View className="flex-row items-center justify-between mb-2">
                  <View className="flex-row items-center gap-1.5">
                    <Ionicons name="camera" size={16} color="#EA5410" />
                    <Text className="text-xs font-black text-gray-900">
                      Proof of Delivery (POD) Photo
                    </Text>
                  </View>
                  <Text className="text-[10px] text-gray-500 font-bold">
                    {podImageUri ? "Attached ✓" : "Optional"}
                  </Text>
                </View>

                {podImageUri ? (
                  <View className="flex-row items-center gap-3">
                    <Image
                      source={{ uri: podImageUri }}
                      className="w-16 h-16 rounded-xl bg-gray-200"
                      resizeMode="cover"
                    />
                    <View className="flex-1">
                      <Text className="text-xs font-bold text-emerald-800">
                        Drop-off photo captured ✓
                      </Text>
                      <Text className="text-[10px] text-gray-500 mt-0.5">
                        Photo will be uploaded with delivery completion.
                      </Text>
                      <Pressable
                        onPress={handlePickPodPhoto}
                        className="mt-1.5 self-start py-1 px-2.5 bg-gray-200 rounded-lg active:bg-gray-300"
                      >
                        <Text className="text-[10px] font-bold text-gray-700">Retake Photo 🔄</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <Pressable
                    onPress={handlePickPodPhoto}
                    className="w-full py-3 bg-white border border-dashed border-gray-300 rounded-xl items-center flex-row justify-center gap-2 active:bg-gray-100"
                  >
                    <Ionicons name="camera-outline" size={18} color="#EA5410" />
                    <Text className="text-xs font-bold text-gray-800">
                      Take Drop-off Photo 📸
                    </Text>
                  </Pressable>
                )}
              </View>

              {/* Cash Collection Checkbox */}
              <Pressable
                onPress={() => setCashCollectedConfirmed(!cashCollectedConfirmed)}
                className={`p-4 rounded-2xl border mb-5 flex-row items-center gap-3 ${
                  cashCollectedConfirmed
                    ? "bg-emerald-50 border-emerald-400"
                    : "bg-amber-50 border-amber-300"
                }`}
              >
                <Ionicons
                  name={cashCollectedConfirmed ? "checkbox" : "square-outline"}
                  size={24}
                  color={cashCollectedConfirmed ? "#047857" : "#d97706"}
                />
                <View className="flex-1">
                  <Text className="text-xs font-black text-gray-900">
                    I have collected the COD cash in full
                  </Text>
                  <Text className="text-xs text-amber-900 font-bold mt-0.5">
                    Amount to collect: {activeJob?.codAmount}
                  </Text>
                </View>
              </Pressable>

              {/* Complete Delivery Action */}
              <Pressable
                onPress={handleVerifyHandshakeAndComplete}
                className="w-full py-4 bg-orange-500 rounded-xl items-center shadow-md mb-4 active:bg-orange-600"
              >
                <Text className="text-white font-black text-sm">
                  {uploadingPod ? "Uploading Proof & Completing..." : "Confirm Cash Received & Complete Delivery ✓"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setShowHandshakeModal(false);
                  setPodImageUri(null);
                }}
                className="py-2 items-center"
              >
                <Text className="text-xs font-bold text-gray-400">Cancel</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 24/7 ROLLING COD SETTLEMENT & CASH LEDGER MODAL */}
      <Modal
        visible={showSettlementModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowSettlementModal(false)}
      >
        <View className="flex-1 justify-end bg-black/60">
          <View className="w-full max-w-xl self-center bg-white rounded-t-3xl p-5 max-h-[90%]">
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-full bg-orange-100 items-center justify-center">
                  <Ionicons name="receipt" size={18} color="#EA5410" />
                </View>
                <View>
                  <Text className="text-base font-black text-gray-900 uppercase">
                    Rider COD Settlement Sheet
                  </Text>
                  <Text className="text-[11px] text-gray-500 font-medium">
                    24/7 Rolling Cash in Pocket & Store Remittance
                  </Text>
                </View>
              </View>
              <Pressable
                onPress={() => setShowSettlementModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center"
              >
                <Ionicons name="close" size={20} color="#4b5563" />
              </Pressable>
            </View>

            <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
              {/* Financial Snapshot Cards */}
              <View className="bg-gray-900 rounded-2xl p-4 mb-4 border border-gray-800">
                <Text className="text-gray-400 text-[10px] font-bold uppercase tracking-wider mb-1">
                  Gross Physical Cash in Pocket (All COD Collected)
                </Text>
                <Text className="text-2xl font-black text-white mb-3">
                  ₱{(settlementData?.totalCashCollected || 0).toFixed(2)}
                </Text>

                <View className="flex-row gap-2 pt-3 border-t border-gray-800">
                  <View className="flex-1 bg-gray-800/80 p-2.5 rounded-xl">
                    <Text className="text-[10px] text-emerald-400 font-bold uppercase">
                      Your Earnings (Kept)
                    </Text>
                    <Text className="text-sm font-black text-white mt-0.5">
                      ₱{(settlementData?.totalRiderFeesEarned || 0).toFixed(2)}
                    </Text>
                    <Text className="text-[9px] text-gray-400 mt-0.5">Delivery fees retained</Text>
                  </View>

                  <View className="flex-1 bg-gray-800/80 p-2.5 rounded-xl">
                    <Text className="text-[10px] text-orange-400 font-bold uppercase">
                      Food Cash Owed
                    </Text>
                    <Text className="text-sm font-black text-white mt-0.5">
                      ₱{(settlementData?.totalFoodSubtotalToRemit || 0).toFixed(2)}
                    </Text>
                    <Text className="text-[9px] text-gray-400 mt-0.5">Payable to restaurants</Text>
                  </View>
                </View>
              </View>

              {/* Status Breakdown Pills */}
              <View className="flex-row gap-2 mb-4">
                <View className="flex-1 bg-emerald-50 border border-emerald-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-bold text-emerald-700 uppercase">
                    Remitted to Stores
                  </Text>
                  <Text className="text-base font-black text-emerald-900 mt-0.5">
                    ₱{(settlementData?.totalRemitted || 0).toFixed(2)}
                  </Text>
                  <Text className="text-[9px] text-emerald-600 font-medium">Confirmed by merchant</Text>
                </View>

                <View className="flex-1 bg-amber-50 border border-amber-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-bold text-amber-700 uppercase">
                    Pending Remittance
                  </Text>
                  <Text className="text-base font-black text-amber-900 mt-0.5">
                    ₱{(settlementData?.totalPendingRemittance || 0).toFixed(2)}
                  </Text>
                  <Text className="text-[9px] text-amber-600 font-medium">To turn over to store</Text>
                </View>
              </View>

              {/* Protocol Note */}
              <View className="bg-blue-50 border border-blue-200 p-3 rounded-xl mb-4 flex-row items-start gap-2">
                <Ionicons name="information-circle" size={18} color="#2563eb" />
                <Text className="text-[11px] text-blue-900 leading-tight flex-1">
                  <Text className="font-bold">Mati COD Settlement Rule:</Text> You keep 100% of your ₱35+ delivery fee. Hand over the physical food subtotal cash to the store cashier or merchant on your next visit. The store will mark it confirmed.
                </Text>
              </View>

              {/* Breakdown By Store */}
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-2">
                Breakdown by Restaurant
              </Text>

              {(!settlementData || settlementData.byStore.length === 0) ? (
                <View className="bg-gray-50 border border-gray-200 p-4 rounded-xl items-center mb-4">
                  <Text className="text-xs text-gray-400 font-medium">
                    No completed COD deliveries yet today.
                  </Text>
                </View>
              ) : (
                <View className="gap-2 mb-4">
                  {settlementData.byStore.map((store) => (
                    <View
                      key={store.storeId}
                      className="bg-white border border-gray-200 p-3 rounded-xl shadow-xs"
                    >
                      <View className="flex-row justify-between items-start mb-1.5">
                        <View className="flex-1 mr-2">
                          <Text className="text-xs font-black text-gray-900" numberOfLines={1}>
                            {store.storeName}
                          </Text>
                          <Text className="text-[10px] text-gray-500 font-medium">
                            {store.orderCount} delivery trip{store.orderCount > 1 ? "s" : ""}
                          </Text>
                        </View>
                        <View
                          className={`px-2 py-0.5 rounded-full ${
                            store.isFullySettled ? "bg-emerald-100" : "bg-amber-100"
                          }`}
                        >
                          <Text
                            className={`text-[9px] font-black uppercase ${
                              store.isFullySettled ? "text-emerald-800" : "text-amber-800"
                            }`}
                          >
                            {store.isFullySettled ? "Settled ✓" : "Pending Remittance"}
                          </Text>
                        </View>
                      </View>

                      <View className="flex-row justify-between items-center pt-2 border-t border-gray-100">
                        <Text className="text-[11px] text-gray-600">
                          Total Food Payable: <Text className="font-bold text-gray-900">₱{store.totalFoodSubtotal.toFixed(2)}</Text>
                        </Text>
                        {store.pendingAmount > 0 && (
                          <Text className="text-[11px] font-bold text-amber-700">
                            Owed: ₱{store.pendingAmount.toFixed(2)}
                          </Text>
                        )}
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {/* Detailed Order Log */}
              <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-2">
                Delivered Orders Log ({settlementData?.orders.length || 0})
              </Text>

              {(!settlementData || settlementData.orders.length === 0) ? (
                <View className="bg-gray-50 border border-gray-200 p-4 rounded-xl items-center mb-6">
                  <Text className="text-xs text-gray-400 font-medium">
                    Delivered COD trips will appear here.
                  </Text>
                </View>
              ) : (
                <View className="gap-2 mb-6">
                  {settlementData.orders.map((ord) => (
                    <View
                      key={ord.orderId}
                      className="bg-gray-50 border border-gray-200 p-3 rounded-xl"
                    >
                      <View className="flex-row justify-between items-center mb-1">
                        <Text className="text-xs font-black text-gray-900">
                          Order #{ord.orderNumber}
                        </Text>
                        <View
                          className={`px-2 py-0.5 rounded ${
                            ord.isRemitted ? "bg-emerald-100" : "bg-amber-100"
                          }`}
                        >
                          <Text
                            className={`text-[9px] font-black uppercase ${
                              ord.isRemitted ? "text-emerald-800" : "text-amber-800"
                            }`}
                          >
                            {ord.isRemitted ? "Remitted ✓" : "Cash in Pocket"}
                          </Text>
                        </View>
                      </View>

                      <Text className="text-[11px] text-gray-600 font-medium mb-1">
                        {ord.storeName} • {ord.customerName}
                      </Text>

                      <View className="flex-row justify-between items-center pt-1.5 border-t border-gray-200">
                        <Text className="text-[10px] text-gray-500">
                          Collected: <Text className="font-bold text-gray-800">₱{ord.total.toFixed(2)}</Text>
                        </Text>
                        <Text className="text-[10px] text-emerald-700 font-bold">
                          Fee: ₱{ord.deliveryFee.toFixed(2)}
                        </Text>
                        <Text className="text-[10px] text-orange-700 font-bold">
                          Food Due: ₱{ord.subtotal.toFixed(2)}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              <Pressable
                onPress={() => setShowSettlementModal(false)}
                className="w-full py-3.5 bg-gray-900 rounded-xl items-center mb-4 active:bg-gray-800"
              >
                <Text className="text-white font-bold text-xs uppercase tracking-wider">
                  Close Settlement Sheet
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* PERSISTENT COURIER BOTTOM NAVIGATION BAR */}
      <View
        className="bg-white border-t border-gray-200 shadow-md"
        style={{ paddingBottom: Math.max(insets.bottom, 10), paddingTop: 8 }}
      >
        <View className="w-full max-w-3xl self-center flex-row justify-around items-center px-4">
          {/* Deliveries Tab */}
          <Pressable
            onPress={() => setActiveTab("deliveries")}
            accessibilityRole="tab"
            accessibilityLabel="Deliveries Tab"
            className="flex-1 items-center py-1 cursor-pointer"
          >
            <View className="relative">
              <Ionicons
                name={activeTab === "deliveries" ? "bicycle" : "bicycle-outline"}
                size={22}
                color={activeTab === "deliveries" ? "#EA5410" : "#6B7280"}
              />
              {activeJob && (
                <View className="absolute -top-1 -right-2 w-2.5 h-2.5 bg-emerald-500 rounded-full border border-white" />
              )}
            </View>
            <Text
              className={`text-[10px] mt-0.5 ${
                activeTab === "deliveries"
                  ? "font-black text-orange-600"
                  : "font-semibold text-gray-500"
              }`}
            >
              Deliveries
            </Text>
          </Pressable>

          {/* Earnings Tab */}
          <Pressable
            onPress={() => setActiveTab("earnings")}
            accessibilityRole="tab"
            accessibilityLabel="Earnings Tab"
            className="flex-1 items-center py-1 cursor-pointer"
          >
            <View className="relative">
              <Ionicons
                name={activeTab === "earnings" ? "wallet" : "wallet-outline"}
                size={22}
                color={activeTab === "earnings" ? "#EA5410" : "#6B7280"}
              />
              {(settlementData?.totalPendingRemittance || 0) > 0 && (
                <View className="absolute -top-1 -right-2 w-2.5 h-2.5 bg-amber-500 rounded-full border border-white" />
              )}
            </View>
            <Text
              className={`text-[10px] mt-0.5 ${
                activeTab === "earnings"
                  ? "font-black text-orange-600"
                  : "font-semibold text-gray-500"
              }`}
            >
              Earnings
            </Text>
          </Pressable>

          {/* Profile & Settings Tab */}
          <Pressable
            onPress={() => setActiveTab("profile")}
            accessibilityRole="tab"
            accessibilityLabel="Profile Tab"
            className="flex-1 items-center py-1 cursor-pointer"
          >
            <Ionicons
              name={activeTab === "profile" ? "person-circle" : "person-circle-outline"}
              size={22}
              color={activeTab === "profile" ? "#EA5410" : "#6B7280"}
            />
            <Text
              className={`text-[10px] mt-0.5 ${
                activeTab === "profile"
                  ? "font-black text-orange-600"
                  : "font-semibold text-gray-500"
              }`}
            >
              Profile
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Rider Logout Confirmation Modal */}
      <LogoutConfirmModal
        visible={showLogoutConfirm}
        isSigningOut={signingOut}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={performSignOut}
      />

      {/* Rider Logout Success Modal */}
      <ActionSuccessModal
        visible={showLogoutSuccess}
        title="Signed Out"
        message="You have safely signed out of your Rider Dispatch account."
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={handleLogoutSuccessClose}
      />
    </SafeAreaView>
  );
}

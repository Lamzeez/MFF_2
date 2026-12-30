import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { Redirect, useRouter } from "expo-router";
import * as Location from "expo-location";
import * as ImagePicker from "expo-image-picker";
import { ENFORCE_STRICT_PLATFORM_GUARDS, isDesktopDevice } from "../../../lib/platform-policy";
import { callPhoneNumber, filterPhoneInput, sanitizePhoneNumber } from "../../../lib/phone";
import {
  ImageUploadDropzone,
  type SelectedMerchantImageAsset,
} from "../../../components/merchant/ImageUploadDropzone";
import {
  uploadCustomerProfilePhoto,
  uploadDriverInstapayQr,
  uploadOrderPaymentProof,
  uploadStoreRemitProof,
} from "../../../services/storage";
import {
  ReceiptScreenshotPicker,
  type ReceiptAssetState,
} from "../../../components/ui/ReceiptScreenshotPicker";
import {
  evaluateRiderPlatformFeeRemitEligibility,
  formatRemittanceDeadline,
  RIDER_PLATFORM_FEE_CAP_CENTAVOS,
} from "../../../lib/tax-policy";
import { RiderPlatformFeeModal } from "../../../components/ui/RiderPlatformFeeModal";
import { resolveUserAvatarUrl } from "../../../services/community";
import { getCustomerProfile, saveCustomerProfile } from "../../../lib/customer-profile";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { DeliveryTrackerModal } from "../../../components/orders/DeliveryTrackerModal";
import {
  GuidedOnboardingTour,
  type GuidedTourHighlight,
  type GuidedTourStep,
  type TourTargetRect,
} from "../../../components/ui/GuidedOnboardingTour";
import {
  isPortalTourCompleted,
  markPortalTourCompleted,
} from "../../../lib/onboarding-tour";
import { resolveMatiCoordinates } from "../../../lib/mati-routing";
import {
  calculateHaversineDistanceKm,
  estimateRoadRouteMinutes,
} from "../../../lib/geo-serviceability";
import {
  CodSettlementSummary,
  type CodStoreSettlementGroup,
  LiveOrder,
  acceptDeliveryJob,
  calculateCodSettlement,
  calculateOrderNetStoreRemittance,
  completeDeliveryWithPin,
  fetchAvailableRiderJobs,
  fetchRiderDeliveries,
  markOrderArrived,
  releaseDeliveryJob,
  reportCustomerNoShow,
  riderConfirmPickup,
  submitRiderStoreRemittance,
  subscribeToOrders,
  updateCourierLiveLocation,
  uploadProofOfDeliveryPhoto,
} from "../../../services/orders";
import { sendRiderHeartbeat } from "../../../services/rider-availability";
import {
  fetchMyNoShowCompensations,
  recordNoShowReturn,
  recordPayoutCheckin,
  riderReportNonpayment,
  uploadNoShowReturnPhoto,
  computePhotoSha256,
  type NoShowCompensation,
} from "../../../services/no-show-compensations";
import {
  createSupportCase,
  refreshSupportCaseWarnings,
} from "../../../services/support-cases";
import { ContactSupportSheet } from "../../../components/support/ContactSupportSheet";
import { NO_SHOW_COMPENSATION_STATUS_LABELS } from "../../../lib/no-show-compensation-policy";
import type { OrderStatus } from "../../../types/order";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { RiderRatingSummary, fetchRiderRatingSummary } from "../../../services/reviews";
import {
  BISAYA_RIDER_DISPATCH_CHIPS,
  type QuickDispatchMessage,
  sendQuickDispatchMessage,
  subscribeToQuickDispatch,
} from "../../../services/quick-dispatch";
import { LogoutConfirmModal } from "../../../components/ui/LogoutConfirmModal";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { LiveCameraCaptureModal } from "../../../components/ui/LiveCameraCaptureModal";
import {
  MerchantFilterDropdown,
  type MerchantFilterOption,
} from "../../../components/merchant/MerchantFilterDropdown";
import { DriverPageIntro } from "../../../components/ui/DriverPageIntro";

const mffLogo = require("../../../assets/logo.jpg");

type OrderQueueFilter = "all" | "nearest" | "highest_fee" | "urgent";
type ShiftPeriodFilter = "today" | "yesterday" | "week" | "month";
type StoreTurnoverFilter = "all" | "due" | "settled";

const NO_SHOW_CONTACT_MIN_MS = 300_000;
const NO_SHOW_REASONS = [
  { key: "no_response", label: "Customer did not respond" },
  { key: "no_one_at_drop_off", label: "No one at drop-off" },
  { key: "wrong_drop_off", label: "Wrong drop-off / address" },
  { key: "customer_refused", label: "Customer refused delivery" },
] as const;
type NoShowReasonKey = (typeof NO_SHOW_REASONS)[number]["key"];

const STORE_SUPPORT_REASONS = [
  "Order not ready",
  "Store refused handoff",
  "Wrong order at pickup",
  "Store closed",
  "Other store issue",
] as const;

function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const earthRadiusMeters = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface RiderJob {
  id: string | number;
  rawOrderId?: string;
  rawOrder?: LiveOrder;
  orderNumber?: string;
  customerId?: string;
  restaurant: string;
  storePhone?: string;
  pickupArea: string;
  dropoffArea: string;
  distanceKm: number;
  distance: string;
  estTime: string;
  ageLabel: string;
  deliveryFee: string;
  deliveryFeeNum: number;
  codAmount: string;
  customerName: string;
  customerPhone: string;
  items: string;
  orderStatus: OrderStatus;
  isRebroadcast?: boolean;
  storeLat?: number;
  storeLng?: number;
  customerLat?: number;
  customerLng?: number;
}

const SHIFT_PERIOD_OPTIONS: readonly MerchantFilterOption<ShiftPeriodFilter>[] = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This Week" },
  { value: "month", label: "Past 30 Days" },
];

const RIDER_TOUR_HIGHLIGHTS: readonly GuidedTourHighlight[] = [
  {
    icon: "radio-outline",
    title: "Online Availability",
    desc: "Go Online to receive live delivery requests around Mati City.",
  },
  {
    icon: "bicycle-outline",
    title: "Check Route & Dispatch",
    desc: "Check the delivery route, accept jobs, confirm pickup, and mark Order Arrived at drop-off.",
  },
  {
    icon: "shield-checkmark-outline",
    title: "PIN, Live Photo & QR Pay",
    desc: "Take a live camera Delivery Photo (no gallery uploads), verify the 4-digit PIN, and confirm Cash or InstaPay QR payment.",
  },
  {
    icon: "wallet-outline",
    title: "Earnings & Remittance Deadlines",
    desc: "Track Total Collected, remit to stores (Cash or InstaPay QR + Receipt Screenshot), remit Service Fees, and watch due dates before Overdue.",
  },
];

const RIDER_TOUR_STEPS: readonly GuidedTourStep[] = [
  {
    key: "onlineToggle",
    title: "Online / Offline Toggle",
    description:
      "Switch to Online when you are ready to accept delivery jobs, or Offline to pause new requests.",
    placement: "bottom",
  },
  {
    key: "deliveriesTab",
    title: "Deliveries & Live Handoff",
    description:
      "Check the route before accepting a job, mark Order Arrived at drop-off, take a live camera Delivery Photo, verify the 4-digit PIN, and confirm Cash or InstaPay QR payment.",
    placement: "top",
  },
  {
    key: "ordersTab",
    title: "Order History",
    description:
      "Review your active, completed, cancelled, and released deliveries anytime.",
    placement: "top",
  },
  {
    key: "earningsTab",
    title: "Earnings & Remittance",
    description:
      "Track daily earnings, Total Collected, Store Remittance (Cash or InstaPay QR with Receipt Screenshot), Service Fee Remittance, due dates/Overdue alerts, and any store resubmission requests.",
    placement: "top",
  },
  {
    key: "profileTab",
    title: "Courier Profile & QR",
    description:
      "Update your courier photo, contact details, and your personal InstaPay QR code for QR-on-Delivery payments.",
    placement: "top",
  },
];

export default function MobileRiderMode() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { identity, status, error: sessionError, logoutToGuest, updateProfile } = useSession("rider");
  const { showError, showSuccess, showPrompt } = usePrompt();
  const isLoading = status === "loading";
  const [sessionNoticeShown, setSessionNoticeShown] = useState(false);

  const [showContactSupport, setShowContactSupport] = useState(false);
  const [editingRiderProfile, setEditingRiderProfile] = useState(false);
  const [editRiderName, setEditRiderName] = useState("");
  const [editRiderPhone, setEditRiderPhone] = useState("");
  const [editDriverQrAsset, setEditDriverQrAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [editDriverQrRemoved, setEditDriverQrRemoved] = useState(false);
  const [savingRiderProfile, setSavingRiderProfile] = useState(false);
  const [uploadingRiderAvatar, setUploadingRiderAvatar] = useState(false);
  const [riderAvatarUrl, setRiderAvatarUrl] = useState<string | null>(null);
  const [riderTourVisible, setRiderTourVisible] = useState(false);
  const [riderTourStep, setRiderTourStep] = useState(-1);
  const [riderTourRect, setRiderTourRect] = useState<TourTargetRect | null>(null);
  const onlineToggleRef = useRef<View>(null);
  const deliveriesTabRef = useRef<View>(null);
  const ordersTabRef = useRef<View>(null);
  const earningsTabRef = useRef<View>(null);
  const profileTabRef = useRef<View>(null);

  useEffect(() => {
    if (!riderTourVisible || riderTourStep < 0) {
      setRiderTourRect(null);
      return;
    }
    const stepKey = RIDER_TOUR_STEPS[riderTourStep]?.key;
    const refMap: Record<string, React.RefObject<View | null>> = {
      onlineToggle: onlineToggleRef,
      deliveriesTab: deliveriesTabRef,
      ordersTab: ordersTabRef,
      earningsTab: earningsTabRef,
      profileTab: profileTabRef,
    };
    const activeRef = stepKey ? refMap[stepKey] : undefined;
    const timer = setTimeout(() => {
      const node = activeRef?.current as any;
      if (node && typeof node.measureInWindow === "function") {
        node.measureInWindow((x: number, y: number, width: number, height: number) => {
          if (width > 0 && height > 0) {
            setRiderTourRect({ x, y, width, height });
          } else {
            setRiderTourRect(null);
          }
        });
      } else {
        setRiderTourRect(null);
      }
    }, 90);
    return () => clearTimeout(timer);
  }, [riderTourVisible, riderTourStep]);

  const handleFinishRiderTour = () => {
    setRiderTourVisible(false);
    setRiderTourStep(-1);
    setRiderTourRect(null);
    void markPortalTourCompleted("rider", identity?.id, identity?.id);
  };

  useEffect(() => {
    if (!identity?.id) {
      setRiderAvatarUrl(null);
      return;
    }
    let active = true;
    void getCustomerProfile(identity.id, "rider")
      .then(async (prof) => {
        if (!active) return;
        if (prof.avatarUrl) {
          setRiderAvatarUrl(prof.avatarUrl);
          return;
        }
        const storageAvatar = await resolveUserAvatarUrl(identity.id, "rider");
        if (!active) return;
        if (storageAvatar) {
          setRiderAvatarUrl(storageAvatar);
          void saveCustomerProfile(identity.id, { avatarUrl: storageAvatar }, "rider");
        } else {
          setRiderAvatarUrl(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [identity?.id]);

  const handleOpenRiderEdit = () => {
    setEditRiderName(identity?.profile?.display_name || "");
    setEditRiderPhone(identity?.profile?.contact_phone || "");
    setEditDriverQrAsset(null);
    setEditDriverQrRemoved(false);
    setEditingRiderProfile(true);
  };

  const handlePickRiderAvatar = async () => {
    if (!identity?.id || uploadingRiderAvatar) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showError("Permission Required", "Allow photo library access to update your profile image.");
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (res.canceled || !res.assets?.[0]?.uri) return;

      setUploadingRiderAvatar(true);
      const uploaded = await uploadCustomerProfilePhoto(
        res.assets[0].uri,
        "avatar",
        identity.id,
        "rider"
      );
      if (uploaded.error || !uploaded.publicUrl) {
        showError("Upload Failed", uploaded.error || "Could not upload profile photo.");
        return;
      }
      await saveCustomerProfile(identity.id, { avatarUrl: uploaded.publicUrl }, "rider");
      setRiderAvatarUrl(uploaded.publicUrl);
      showSuccess("Photo Updated", "Your rider profile photo has been updated.");
    } catch (err: any) {
      showError("Upload Failed", err?.message || "Could not update profile photo.");
    } finally {
      setUploadingRiderAvatar(false);
    }
  };

  const handleSaveRiderProfile = async () => {
    const cleanName = editRiderName.replace(/\s+/g, " ").trim();
    const cleanPhone = sanitizePhoneNumber(editRiderPhone);
    if (cleanName.length < 2) {
      showError("Invalid Name", "Enter your full name (at least 2 characters).");
      return;
    }
    if (cleanPhone && cleanPhone.length < 10) {
      showError("Invalid Phone", "Enter a valid mobile number (e.g. 0917 123 4567).");
      return;
    }
    setSavingRiderProfile(true);
    try {
      let nextQrUrl = driverQrUrl;
      if (editDriverQrAsset && identity?.id) {
        const uploadRes = await uploadDriverInstapayQr(
          editDriverQrAsset.blobOrUri,
          identity.id,
          { mimeType: editDriverQrAsset.mimeType }
        );
        if (uploadRes.error || !uploadRes.publicUrl) {
          showError(
            "Upload Failed",
            uploadRes.error || "Could not upload your InstaPay QR code. Please try another image."
          );
          return;
        }
        const riderClient = getSupabaseClient("rider");
        const { error: qrSaveError } = await riderClient
          .from("profiles")
          .update({ driver_instapay_qr_url: uploadRes.publicUrl })
          .eq("id", identity.id);
        if (qrSaveError) {
          showError(
            "Save Failed",
            qrSaveError.message || "Could not save your InstaPay QR code."
          );
          return;
        }
        nextQrUrl = uploadRes.publicUrl;
      } else if (editDriverQrRemoved && identity?.id) {
        const riderClient = getSupabaseClient("rider");
        const { error: qrClearError } = await riderClient
          .from("profiles")
          .update({ driver_instapay_qr_url: null })
          .eq("id", identity.id);
        if (qrClearError) {
          showError(
            "Save Failed",
            qrClearError.message || "Could not remove your InstaPay QR code."
          );
          return;
        }
        nextQrUrl = null;
      }

      await updateProfile({
        display_name: cleanName,
        contact_phone: cleanPhone || undefined,
      });
      setDriverQrUrl(nextQrUrl);
      setEditDriverQrAsset(null);
      setEditDriverQrRemoved(false);
      setEditingRiderProfile(false);
      showSuccess("Profile Updated", "Your rider profile and InstaPay QR settings have been saved.");
    } catch (err: any) {
      showError("Save Failed", err?.message || "Could not update your profile.");
    } finally {
      setSavingRiderProfile(false);
    }
  };

  const [activeTab, setActiveTab] = useState<"deliveries" | "orders" | "earnings" | "profile">(
    "deliveries"
  );
  const [isOnline, setIsOnline] = useState(true);
  const [activeJobId, setActiveJobId] = useState<string | number | null>(null);
  const [jobStage, setJobStage] = useState<"heading_to_store" | "picked_up" | "arrived">(
    "heading_to_store"
  );
  const [showHandshakeModal, setShowHandshakeModal] = useState(false);
  const [showFullTracker, setShowFullTracker] = useState(false);
  const [handshakePin, setHandshakePin] = useState("");
  const [cashCollectedConfirmed, setCashCollectedConfirmed] = useState(false);
  const [handoffPaymentMethod, setHandoffPaymentMethod] = useState<"cod" | "instapay_qr">("cod");
  const [qrReferenceNumber, setQrReferenceNumber] = useState("");
  const [qrReceiptUri, setQrReceiptUri] = useState<string | null>(null);
  const [driverQrUrl, setDriverQrUrl] = useState<string | null>(
    (identity?.profile as { driver_instapay_qr_url?: string | null } | undefined)?.driver_instapay_qr_url ?? null
  );
  const [uploadingDriverQr, setUploadingDriverQr] = useState(false);
  const [expandedQrModal, setExpandedQrModal] = useState<{
    uri: string;
    amountLabel?: string;
    orderLabel?: string;
  } | null>(null);
  const [remitStoreTarget, setRemitStoreTarget] = useState<CodStoreSettlementGroup | null>(null);
  const [remitStoreMethod, setRemitStoreMethod] = useState<"cash" | "instapay_qr">("cash");
  const [remitStoreReference, setRemitStoreReference] = useState("");
  const [remitStoreReceipt, setRemitStoreReceipt] = useState<ReceiptAssetState | null>(null);
  const [submittingStoreRemit, setSubmittingStoreRemit] = useState(false);
  const [enlargeStoreRemitQr, setEnlargeStoreRemitQr] = useState(false);
  const [showWebPodCamera, setShowWebPodCamera] = useState(false);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const saved = (identity?.profile as { driver_instapay_qr_url?: string | null } | undefined)
      ?.driver_instapay_qr_url;
    if (saved) setDriverQrUrl(saved);
  }, [(identity?.profile as { driver_instapay_qr_url?: string | null } | undefined)?.driver_instapay_qr_url]);

  // Live Supabase metrics & data
  const [todayEarnings, setTodayEarnings] = useState(0);
  const [todayCompletedTrips, setTodayCompletedTrips] = useState(0);
  const [completedTrips, setCompletedTrips] = useState(0);
  const [availableJobs, setAvailableJobs] = useState<RiderJob[]>([]);
  const [settlementData, setSettlementData] = useState<CodSettlementSummary | null>(null);
  const [completedOrders, setCompletedOrders] = useState<LiveOrder[]>([]);
  const [riderOrderHistory, setRiderOrderHistory] = useState<
    Array<{ order: LiveOrder; kind: "active" | "completed" | "cancelled" | "released" }>
  >([]);
  const [historyTrackingOrder, setHistoryTrackingOrder] = useState<LiveOrder | null>(null);
  const [riderOrderFilter, setRiderOrderFilter] = useState<
    "all" | "active" | "completed" | "cancelled" | "released"
  >("all");
  const [riderRatingSummary, setRiderRatingSummary] = useState<RiderRatingSummary | null>(null);
  const [loadingRatings, setLoadingRatings] = useState(false);
  const [vehicleInfo, setVehicleInfo] = useState<string | null>(null);
  const [latestCustomerMessage, setLatestCustomerMessage] = useState<QuickDispatchMessage | null>(
    null
  );
  const [loadJobsError, setLoadJobsError] = useState<string | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);

  useEffect(() => {
    if (!loadingInitial && identity?.id && identity.roles.includes("rider")) {
      if (!isPortalTourCompleted("rider", identity.id, identity.profile?.onboarding_completed_tours)) {
        setRiderTourStep(-1);
        setRiderTourVisible(true);
      }
    }
  }, [loadingInitial, identity?.id, identity?.roles, identity?.profile?.onboarding_completed_tours]);
  const [routePreviewOrder, setRoutePreviewOrder] = useState<LiveOrder | null>(null);

  // Upgraded anchored dropdown filter states
  const [orderQueueFilter, setOrderQueueFilter] = useState<OrderQueueFilter>("all");
  const [shiftTimeRange, setShiftTimeRange] = useState<ShiftPeriodFilter>("today");
  const [turnoverFilter, setTurnoverFilter] = useState<StoreTurnoverFilter>("all");

  // Modal & action states
  const [showSettlementModal, setShowSettlementModal] = useState(false);
  const [showPlatformFeeModal, setShowPlatformFeeModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reportingNoShow, setReportingNoShow] = useState(false);
  const [arrivedAtTimestamp, setArrivedAtTimestamp] = useState<number | null>(null);
  const [waitRemainingSeconds, setWaitRemainingSeconds] = useState(0);
  const [contactAttemptedAt, setContactAttemptedAt] = useState<number | null>(null);
  const [noShowReason, setNoShowReason] = useState<NoShowReasonKey>("no_response");
  const [podImageUri, setPodImageUri] = useState<string | null>(null);
  const [uploadingPod, setUploadingPod] = useState(false);
  // No-show returns & trip fees (Earnings tab)
  const [noShowComps, setNoShowComps] = useState<NoShowCompensation[]>([]);
  const [loadingNoShowComps, setLoadingNoShowComps] = useState(false);
  const [actingCompId, setActingCompId] = useState<string | null>(null);
  const [returnPhotoUriByComp, setReturnPhotoUriByComp] = useState<Record<string, string>>({});
  // Support report modal (store issue / fee non-payment)
  const [supportModal, setSupportModal] = useState<
    | { kind: "store"; job: RiderJob }
    | { kind: "nonpayment"; comp: NoShowCompensation }
    | null
  >(null);
  const [supportReason, setSupportReason] = useState<string>("");
  const [supportDetails, setSupportDetails] = useState<string>("");
  const [submittingSupport, setSubmittingSupport] = useState(false);
  const supportScrollRef = useRef<ScrollView>(null);
  const [gpsBeaconEnabled, setGpsBeaconEnabled] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutSuccess, setShowLogoutSuccess] = useState(false);

  const [riderGps, setRiderGps] = useState<{
    latitude: number;
    longitude: number;
    heading?: number;
  } | null>(null);

  // Load real vehicle info from Supabase Auth user metadata (saved during rider registration)
  useEffect(() => {
    let active = true;
    if (!identity?.id) {
      setVehicleInfo(null);
      return;
    }
    getSupabaseClient("rider")
      .auth.getUser()
      .then(({ data }) => {
        if (!active) return;
        const meta = data?.user?.user_metadata;
        const raw =
          (typeof meta?.motorcycle_info === "string" && meta.motorcycle_info.trim()) ||
          (typeof meta?.vehicle_info === "string" && meta.vehicle_info.trim()) ||
          null;
        setVehicleInfo(raw);
      })
      .catch(() => {
        if (active) setVehicleInfo(null);
      });
    return () => {
      active = false;
    };
  }, [identity?.id]);

  // Load live rider ratings & compliments directly (no dead modal dependency)
  const loadRiderRatings = useCallback(async () => {
    if (!identity?.id) return;
    setLoadingRatings(true);
    try {
      const summary = await fetchRiderRatingSummary(identity.id);
      setRiderRatingSummary(summary);
    } catch (err) {
      console.warn("[rider] rating summary fetch notice:", err);
    } finally {
      setLoadingRatings(false);
    }
  }, [identity?.id]);

  useEffect(() => {
    void loadRiderRatings();
  }, [loadRiderRatings]);

  useEffect(() => {
    if (activeTab === "profile") {
      void loadRiderRatings();
      void refreshSupportCaseWarnings("rider");
    } else {
      setEditingRiderProfile(false);
      setEditRiderName(identity?.profile?.display_name || "");
      setEditRiderPhone(identity?.profile?.contact_phone || "");
    }
  }, [activeTab, loadRiderRatings, identity?.profile?.display_name, identity?.profile?.contact_phone]);

  const formatOrderAge = (isoDate?: string | null): string => {
    if (!isoDate) return "Just now";
    const diffMin = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 60000));
    if (diffMin < 1) return "Just now";
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHrs = Math.floor(diffMin / 60);
    return `${diffHrs}h ago`;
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
    const safeKm = Number.isFinite(straightKm) && straightKm > 0 ? straightKm : 0;
    const estMins = estimateRoadRouteMinutes(safeKm > 0 ? safeKm : 1);
    const feeNum = typeof o.deliveryFee === "number" && Number.isFinite(o.deliveryFee)
      ? o.deliveryFee
      : 0;

    return {
      id: o.orderNumber.replace("MFF-", "") || o.id.slice(0, 5),
      rawOrderId: o.id,
      rawOrder: o,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      restaurant: o.storeName,
      storePhone: o.storePhone,
      pickupArea: o.storeAddress || "Mati City",
      dropoffArea: o.barangay ? `${o.deliveryAddress}, Brgy. ${o.barangay}` : o.deliveryAddress,
      distanceKm: safeKm,
      distance: safeKm < 0.2 ? "< 0.5 km" : `${safeKm.toFixed(1)} km`,
      estTime: `~${estMins} min`,
      ageLabel: formatOrderAge(o.updatedAt || o.createdAt),
      deliveryFee: `₱${feeNum.toFixed(2)}`,
      deliveryFeeNum: feeNum,
      codAmount: `₱${o.total.toFixed(2)}`,
      customerName: o.customerName || "Customer",
      customerPhone: o.customerPhone || "",
      items: o.items.map((i) => `${i.quantity}x ${i.name}`).join(", "),
      orderStatus: o.status,
      isRebroadcast: o.isRebroadcast,
      storeLat: sCoords.latitude,
      storeLng: sCoords.longitude,
      customerLat: cCoords.latitude,
      customerLng: cCoords.longitude,
    };
  };

  const loadRiderJobs = useCallback(async () => {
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
        (acc, c) => acc + (typeof c.deliveryFee === "number" ? c.deliveryFee : 0),
        0
      );
      setTodayEarnings(earnedToday);
      setTodayCompletedTrips(todaysCompleted.length);
      setCompletedTrips(myDeliveries.completed.length);
      setCompletedOrders(myDeliveries.completed);
      setRiderOrderHistory([
        ...myDeliveries.active.map((order) => ({ order, kind: "active" as const })),
        ...myDeliveries.completed.map((order) => ({ order, kind: "completed" as const })),
        ...myDeliveries.cancelled.map((order) => ({ order, kind: "cancelled" as const })),
        ...myDeliveries.released.map((order) => ({ order, kind: "released" as const })),
      ]);

      const settlement = calculateCodSettlement(myDeliveries.completed);
      setSettlementData(settlement);

      if (myDeliveries.active.length > 0) {
        const activeMapped = mapOrderToRiderJob(myDeliveries.active[0]);
        setActiveJobId(activeMapped.id);
        if (activeMapped.orderStatus === "out_for_delivery") {
          setJobStage((prev) => (prev === "heading_to_store" ? "picked_up" : prev));
        }
        setAvailableJobs(
          mappedJobs.some((j) => j.id === activeMapped.id)
            ? mappedJobs
            : [activeMapped, ...mappedJobs]
        );
      } else {
        setAvailableJobs(mappedJobs);
        setActiveJobId((prevId) => {
          if (prevId !== null) {
            setJobStage("heading_to_store");
            setArrivedAtTimestamp(null);
            setWaitRemainingSeconds(0);
            setContactAttemptedAt(null);
            setNoShowReason("no_response");
            setLatestCustomerMessage(null);
          }
          return null;
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not load orders.";
      setLoadJobsError(msg);
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void loadRiderJobs();
    const unsubscribe = subscribeToOrders(null, () => void loadRiderJobs(), "rider");
    return () => unsubscribe();
  }, [loadRiderJobs]);

  // Layer 5: Online Rider Heartbeat (on mount, toggle, and every 2 minutes while Online)
  useEffect(() => {
    if (!identity?.id || !identity.roles.includes("rider")) return;
    void sendRiderHeartbeat(isOnline, riderGps);
    if (!isOnline) return;
    const interval = setInterval(() => {
      void sendRiderHeartbeat(true, riderGps);
    }, 2 * 60 * 1000);
    return () => clearInterval(interval);
  }, [identity?.id, isOnline, riderGps?.latitude, riderGps?.longitude]);

  const loadNoShowComps = useCallback(async () => {
    setLoadingNoShowComps(true);
    try {
      setNoShowComps(await fetchMyNoShowCompensations());
    } finally {
      setLoadingNoShowComps(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "earnings") {
      void loadNoShowComps();
    }
  }, [activeTab, loadNoShowComps]);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadRiderJobs(), loadRiderRatings(), loadNoShowComps()]);
    setRefreshing(false);
  };

  // Shift analytics computed strictly from live completed orders (zero fake fallbacks)
  const shiftAnalytics = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    const startOfWeek = startOfToday - 7 * 24 * 60 * 60 * 1000;
    const startOfMonth = startOfToday - 30 * 24 * 60 * 60 * 1000;

    const filtered = completedOrders.filter((ord) => {
      const ordTime = new Date(ord.updatedAt || ord.createdAt).getTime();
      if (Number.isNaN(ordTime)) return false;
      if (shiftTimeRange === "today") return ordTime >= startOfToday;
      if (shiftTimeRange === "yesterday") {
        return ordTime >= startOfYesterday && ordTime < startOfToday;
      }
      if (shiftTimeRange === "week") return ordTime >= startOfWeek;
      if (shiftTimeRange === "month") return ordTime >= startOfMonth;
      return true;
    });

    const tripsCount = filtered.length;
    const feesEarned = filtered.reduce(
      (acc, o) => acc + (typeof o.deliveryFee === "number" ? o.deliveryFee : 0),
      0
    );
    const cashTurnover = filtered.reduce(
      (acc, o) => acc + (typeof o.total === "number" ? o.total : o.subtotal),
      0
    );
    const remittedFoodCash = filtered.reduce(
      (acc, o) => (o.isRemitted ? acc + calculateOrderNetStoreRemittance(o) : acc),
      0
    );
    const pendingFoodCash = filtered.reduce(
      (acc, o) => (!o.isRemitted ? acc + calculateOrderNetStoreRemittance(o) : acc),
      0
    );

    return {
      filteredOrders: filtered,
      tripsCount,
      feesEarned,
      cashTurnover,
      remittedFoodCash,
      pendingFoodCash,
    };
  }, [completedOrders, shiftTimeRange]);

  // Filtered available orders for the fixed-height Deliveries container
  const openQueueJobs = useMemo(
    () => (isOnline ? availableJobs.filter((j) => j.id !== activeJobId) : []),
    [isOnline, availableJobs, activeJobId]
  );

  const urgentQueueCount = useMemo(
    () => openQueueJobs.filter((j) => Boolean(j.isRebroadcast)).length,
    [openQueueJobs]
  );

  const orderQueueOptions = useMemo<readonly MerchantFilterOption<OrderQueueFilter>[]>(
    () => [
      { value: "all", label: `All Orders (${openQueueJobs.length})` },
      { value: "nearest", label: "Nearest First" },
      { value: "highest_fee", label: "Highest Fee" },
      { value: "urgent", label: `Urgent Only (${urgentQueueCount})` },
    ],
    [openQueueJobs.length, urgentQueueCount]
  );

  const displayedQueueJobs = useMemo(() => {
    const base =
      orderQueueFilter === "urgent"
        ? openQueueJobs.filter((j) => Boolean(j.isRebroadcast))
        : [...openQueueJobs];

    if (orderQueueFilter === "nearest") {
      base.sort((a, b) => a.distanceKm - b.distanceKm);
    } else if (orderQueueFilter === "highest_fee") {
      base.sort((a, b) => b.deliveryFeeNum - a.deliveryFeeNum);
    }
    return base;
  }, [openQueueJobs, orderQueueFilter]);

  // Filtered restaurant turnovers for the fixed-height Earnings container
  const allStoreTurnovers = settlementData?.byStore || [];
  const dueStoresCount = useMemo(
    () => allStoreTurnovers.filter((s) => !s.isFullySettled).length,
    [allStoreTurnovers]
  );
  const settledStoresCount = useMemo(
    () => allStoreTurnovers.filter((s) => s.isFullySettled).length,
    [allStoreTurnovers]
  );

  const turnoverFilterOptions = useMemo<readonly MerchantFilterOption<StoreTurnoverFilter>[]>(
    () => [
      { value: "all", label: `All Stores (${allStoreTurnovers.length})` },
      { value: "due", label: `Due (${dueStoresCount})` },
      { value: "settled", label: `Settled (${settledStoresCount})` },
    ],
    [allStoreTurnovers.length, dueStoresCount, settledStoresCount]
  );

  const filteredStoreTurnovers = useMemo(() => {
    if (turnoverFilter === "due") return allStoreTurnovers.filter((s) => !s.isFullySettled);
    if (turnoverFilter === "settled") return allStoreTurnovers.filter((s) => s.isFullySettled);
    return allStoreTurnovers;
  }, [allStoreTurnovers, turnoverFilter]);

  const activeJob = availableJobs.find((j) => j.id === activeJobId);
  const hasAttemptedContact = contactAttemptedAt !== null;
  const hasContactAttemptedAfterWait =
    contactAttemptedAt !== null &&
    arrivedAtTimestamp !== null &&
    contactAttemptedAt - arrivedAtTimestamp >= NO_SHOW_CONTACT_MIN_MS;
  const canReportNoShow =
    jobStage === "arrived" &&
    waitRemainingSeconds === 0 &&
    hasContactAttemptedAfterWait &&
    !reportingNoShow;

  const markContactAttempted = () => setContactAttemptedAt(Date.now());

  useEffect(() => {
    setArrivedAtTimestamp(null);
    setWaitRemainingSeconds(0);
    setContactAttemptedAt(null);
    setNoShowReason("no_response");
  }, [activeJobId]);

  // Drop-off 5-minute countdown timer
  useEffect(() => {
    if (jobStage === "arrived" && arrivedAtTimestamp) {
      const interval = setInterval(() => {
        const elapsed = Math.floor((Date.now() - arrivedAtTimestamp) / 1000);
        setWaitRemainingSeconds(Math.max(0, 300 - elapsed));
      }, 1000);
      return () => clearInterval(interval);
    }
    setWaitRemainingSeconds(0);
  }, [jobStage, arrivedAtTimestamp]);

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  // Subscribe rider to incoming Customer 1-tap Quick Dispatch updates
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

  // Live GPS telemetry wired directly to gpsBeaconEnabled toggle
  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let isMounted = true;

    if (!activeJob || !gpsBeaconEnabled) {
      if (!gpsBeaconEnabled) {
        setRiderGps(null);
      }
      return;
    }

    async function startLocationWatch() {
      try {
        const { status: permStatus } = await Location.requestForegroundPermissionsAsync();
        if (permStatus !== "granted") return;

        const current = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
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

    void startLocationWatch();

    return () => {
      isMounted = false;
      if (subscription) subscription.remove();
    };
  }, [Boolean(activeJob), activeJob?.rawOrderId, gpsBeaconEnabled]);

  // Live camera only for Delivery Photo (no gallery uploads on native or web).
  const handlePickPodPhoto = async () => {
    if (Platform.OS === "web") {
      setShowWebPodCamera(true);
      return;
    }

    try {
      const { status: camStatus } = await ImagePicker.requestCameraPermissionsAsync();
      if (camStatus !== "granted") {
        showError(
          "Camera Required",
          "Allow camera access to take a live delivery photo. Gallery uploads are not allowed."
        );
        return;
      }

      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.7,
      });

      if (!res.canceled && res.assets && res.assets[0]) {
        setPodImageUri(res.assets[0].uri);
      }
    } catch {
      showError(
        "Camera Unavailable",
        "Could not open the camera right now. Try again at drop-off."
      );
    }
  };

  const getCurrentGpsOrError = async (): Promise<{
    latitude: number;
    longitude: number;
  } | null> => {
    try {
      const { status: locPerm } = await Location.requestForegroundPermissionsAsync();
      if (locPerm !== "granted") {
        showError("Location Required", "Turn on location. The system must verify your location at the store.");
        return null;
      }
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      return { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
    } catch {
      showError("Location Required", "The system cannot verify your location. Try again.");
      return null;
    }
  };

  // In-app camera only for return evidence (no gallery picks — anti-fraud).
  const handleCaptureReturnPhoto = async (compId: string) => {
    try {
      const { status: camStatus } = await ImagePicker.requestCameraPermissionsAsync();
      if (camStatus !== "granted") {
        showError(
          "Camera Required",
          "Use the in-app camera. The system does not accept gallery photos.",
        );
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.7,
      });
      if (!res.canceled && res.assets && res.assets[0]) {
        setReturnPhotoUriByComp((prev) => ({ ...prev, [compId]: res.assets[0].uri }));
      }
    } catch {
      showError("Photo Unavailable", "The camera is not available now. Try again at the store.");
    }
  };

  const handleRecordReturn = async (comp: NoShowCompensation) => {
    const photoUri = returnPhotoUriByComp[comp.id];
    if (!photoUri) {
      showError("Sealed-Bag Photo Required", "Take the sealed-bag photo first. Then record the return at the store.");
      return;
    }
    if (actingCompId) return;
    setActingCompId(comp.id);
    try {
      const coords = await getCurrentGpsOrError();
      if (!coords) return;
      const photoUrl = await uploadNoShowReturnPhoto(comp.id, photoUri);
      const photoSha256 = (await computePhotoSha256(photoUri)) ?? undefined;
      await recordNoShowReturn(comp.id, coords, photoUrl, photoSha256);
      showSuccess("Return Recorded", "The store now confirms the trip fee. Wait for the store confirmation.");
      await loadNoShowComps();
    } catch (err: unknown) {
      showError("Return Failed", err instanceof Error ? err.message : "The system cannot record the return.");
    } finally {
      setActingCompId(null);
    }
  };

  const handlePayoutCheckin = async (comp: NoShowCompensation) => {
    if (actingCompId) return;
    setActingCompId(comp.id);
    try {
      const coords = await getCurrentGpsOrError();
      if (!coords) return;
      await recordPayoutCheckin(comp.id, coords);
      showSuccess("Checked In", "The system verifies your location at the store. Ask the store for the cash. The store then taps Paid.");
      await loadNoShowComps();
    } catch (err: unknown) {
      showError("Check-In Failed", err instanceof Error ? err.message : "The system cannot record the check-in.");
    } finally {
      setActingCompId(null);
    }
  };

  const closeSupportModal = () => {
    setSupportModal(null);
    setSupportReason("");
    setSupportDetails("");
  };

  const handleSubmitSupportModal = async () => {
    if (!supportModal || submittingSupport) return;
    const details = supportDetails.trim();
    if (details.length < 10) {
      showError("Details Required", "Write a description. Use a minimum of 10 characters.");
      return;
    }
    setSubmittingSupport(true);
    try {
      if (supportModal.kind === "store") {
        const job = supportModal.job;
        if (!job.rawOrderId) {
          showError("Order Required", "Open this report from the active order.");
          return;
        }
        if (!supportReason) {
          showError("Category Required", "Select a store problem category.");
          return;
        }
        await createSupportCase(
          {
            caseType: "store_conduct",
            orderId: job.rawOrderId,
            storeId: job.rawOrder?.storeId ?? null,
            againstUserId: null,
            reasonCategory: supportReason,
            details,
          },
          "rider",
        );
        showSuccess("Report Sent", "The Support Team reviews this report and the order information.");
      } else {
        await riderReportNonpayment(supportModal.comp.id, details);
        showSuccess("Report Sent", "The Support Team reviews the non-payment report and the two accounts.");
        await loadNoShowComps();
      }
      closeSupportModal();
    } catch (err: unknown) {
      showError(
        "Report Failed",
        err instanceof Error ? err.message : "The system cannot send the report to Support.",
      );
    } finally {
      setSubmittingSupport(false);
    }
  };

  const requestAcceptJob = (id: number | string, openTrackerOnSuccess: boolean = true) => {
    if (!isOnline) {
      showError("Courier Offline", "Turn on Online status before you accept an order.");
      return;
    }
    if (activeJobId !== null) {
      showError("Active Order in Progress", "Complete your active delivery before you accept another order.");
      return;
    }
    const currentJob = availableJobs.find((j) => j.id === id);
    if (!currentJob) return;

    showPrompt({
      title: "Accept Delivery Job?",
      message: `Do you want to accept order ${currentJob.rawOrder?.orderNumber || `#${currentJob.id}`} from ${currentJob.restaurant}?`,
      tone: "success",
      actionLabel: "Accept Delivery",
      cancelLabel: "Not Now",
      onAction: () => {
        setRoutePreviewOrder(null);
        void acceptJob(id, openTrackerOnSuccess);
      },
    });
  };

  const acceptJob = async (id: number | string, openTrackerOnSuccess: boolean = true) => {
    if (!isOnline) {
      showError("Courier Offline", "Turn on Online status before you accept an order.");
      return;
    }
    const unpaidPlatformFeeCentavos = Math.round(
      (settlementData?.totalPlatformFeesPending || 0) * 100
    );
    if (unpaidPlatformFeeCentavos >= RIDER_PLATFORM_FEE_CAP_CENTAVOS) {
      showError(
        "Service Fee Remittance Required",
        `Your unpaid Service Fees reached ₱${(unpaidPlatformFeeCentavos / 100).toFixed(2)}. Remit via InstaPay QR in Earnings before accepting new jobs.`
      );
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
          isConflict ? "Order Taken" : "Cannot Accept Order",
          isConflict
            ? "Another rider claimed this order. The list will refresh."
            : errorMsg || "This order is no longer available."
        );
        void loadRiderJobs();
        return;
      }
    }

    setActiveJobId(id);
    setJobStage("heading_to_store");
    setCashCollectedConfirmed(false);
    setHandshakePin("");
    setArrivedAtTimestamp(null);
    setWaitRemainingSeconds(0);
    setContactAttemptedAt(null);
    setNoShowReason("no_response");
    setLatestCustomerMessage(null);
    if (openTrackerOnSuccess) {
      setShowFullTracker(true);
    }
    showSuccess("Order Accepted", `Go to ${currentJob.restaurant} for pickup.`);
  };

  const handlePickDriverQr = async () => {
    if (!identity?.id) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      quality: 0.85,
    });
    if (picked.canceled || !picked.assets?.[0]?.uri) return;
    setUploadingDriverQr(true);
    try {
      const uploadRes = await uploadDriverInstapayQr(picked.assets[0].uri, identity.id);
      if (uploadRes.error || !uploadRes.publicUrl) {
        showError("Upload Failed", uploadRes.error || "Could not upload your InstaPay QR.");
        return;
      }
      const riderClient = getSupabaseClient("rider");
      const { error } = await riderClient
        .from("profiles")
        .update({ driver_instapay_qr_url: uploadRes.publicUrl })
        .eq("id", identity.id);
      if (error) {
        showError("Save Failed", error.message || "Could not save your InstaPay QR.");
        return;
      }
      setDriverQrUrl(uploadRes.publicUrl);
      showSuccess("InstaPay QR Saved", "Customers can now scan your InstaPay QR on delivery.");
    } finally {
      setUploadingDriverQr(false);
    }
  };

  const handlePickQrReceipt = async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.85,
    });
    if (!picked.canceled && picked.assets?.[0]?.uri) {
      setQrReceiptUri(picked.assets[0].uri);
    }
  };

  const handleVerifyHandshakeAndComplete = async () => {
    if (handoffPaymentMethod === "cod" && !cashCollectedConfirmed) {
      showError("Confirm Cash", "Confirm that you collected the COD cash first.");
      return;
    }

    const cleanedQrRef = qrReferenceNumber.trim();
    if (handoffPaymentMethod === "instapay_qr" && cleanedQrRef.length < 6) {
      showError("Reference Number Required", "Enter a valid Reference Number (at least 6 characters).");
      return;
    }

    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    const cleanedPin = handshakePin.trim();
    if (!/^\d{4}$/.test(cleanedPin)) {
      showError("PIN Required", "Enter the customer's 4-digit delivery PIN.");
      return;
    }

    if (!podImageUri) {
      showError("Delivery Photo Required", "Take a live delivery photo before completing the order.");
      return;
    }

    let podUrlToSave: string | undefined;
    if (currentJob?.rawOrderId) {
      setUploadingPod(true);
      try {
        const uploadRes = await uploadProofOfDeliveryPhoto(currentJob.rawOrderId, podImageUri);
        if (!uploadRes.success || !uploadRes.url) {
          showError(
            "Photo Upload Failed",
            uploadRes.error || "Could not upload the delivery photo. Please try again."
          );
          return;
        }
        podUrlToSave = uploadRes.url;
      } catch (uploadErr: any) {
        showError(
          "Photo Upload Failed",
          uploadErr?.message || "Could not upload the delivery photo. Please try again."
        );
        return;
      } finally {
        setUploadingPod(false);
      }
    }

    if (currentJob?.rawOrderId) {
      try {
        await completeDeliveryWithPin(
          currentJob.rawOrderId,
          cleanedPin,
          podUrlToSave,
          handoffPaymentMethod === "instapay_qr"
            ? {
                paymentMethod: "instapay_qr",
                paymentReferenceNumber: cleanedQrRef,
              }
            : { paymentMethod: "cod" }
        );
      } catch (err: any) {
        showError("PIN Failed", err?.message || "The 4-digit PIN does not match.");
        return;
      }
    }

    const fee = currentJob?.deliveryFeeNum ?? 0;
    setTodayEarnings((prev) => prev + fee);
    setTodayCompletedTrips((prev) => prev + 1);
    setCompletedTrips((prev) => prev + 1);
    setShowHandshakeModal(false);
    setPodImageUri(null);
    setHandshakePin("");
    setCashCollectedConfirmed(false);
    setHandoffPaymentMethod("cod");
    setQrReferenceNumber("");
    setQrReceiptUri(null);
    setLatestCustomerMessage(null);
    setAvailableJobs((prev) => prev.filter((j) => j.id !== activeJobId));
    setActiveJobId(null);

    const completedOrder = currentJob?.rawOrder;
    const amountToRemit = completedOrder ? calculateOrderNetStoreRemittance(completedOrder) : 0;
    const storeName = currentJob?.restaurant || completedOrder?.storeName || "Store";
    const earnedMessage = `Earned ₱${fee.toFixed(2)}.`;
    const remittanceMessage =
      completedOrder?.paymentMethod === "gcash"
        ? "No COD remittance is due for this order."
        : `Remember to remit ₱${amountToRemit.toFixed(2)} to ${storeName}.`;

    showSuccess("Delivery Complete", `${earnedMessage} ${remittanceMessage}`);
    void loadRiderJobs();
  };

  const handleReleaseJob = () => {
    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    if (!currentJob?.rawOrderId) return;

    showPrompt({
      title: "Release Order?",
      message: "This returns the order to other riders as an urgent request.",
      tone: "error",
      actionLabel: "Release",
      cancelLabel: "Cancel",
      onAction: async () => {
        try {
          await releaseDeliveryJob(currentJob.rawOrderId!, "Rider requested emergency release");
          setActiveJobId(null);
          setJobStage("heading_to_store");
          setArrivedAtTimestamp(null);
          setWaitRemainingSeconds(0);
          setContactAttemptedAt(null);
          setNoShowReason("no_response");
          setLatestCustomerMessage(null);
          showSuccess("Order Released", "Order returned to available riders.");
          await loadRiderJobs();
        } catch (err: any) {
          showError("Release Failed", err?.message || "Could not release this order.");
        }
      },
    });
  };

  const handleReportCustomerNoShow = async () => {
    const currentJob = availableJobs.find((j) => j.id === activeJobId);
    if (!currentJob?.rawOrderId) return;

    const order = currentJob.rawOrder;

    if (jobStage !== "arrived") {
      showError("Mark Arrived First", "Verify drop-off and mark arrived before reporting a no-show.");
      return;
    }

    if (waitRemainingSeconds > 0) {
      showError(
        "Wait Timer Active",
        `Wait ${formatTimer(waitRemainingSeconds)} before reporting a no-show.`
      );
      return;
    }

    if (contactAttemptedAt === null) {
      showError("Call Customer First", "Call the customer before reporting a no-show.");
      return;
    }

    if (!hasContactAttemptedAfterWait) {
      showError(
        "Call Attempt Required",
        "Call the customer at or after 5 minutes before reporting a no-show."
      );
      return;
    }

    if (currentJob.orderStatus !== "out_for_delivery" || order?.status !== "out_for_delivery") {
      showError("Order Not Ready", "This order is no longer out for delivery.");
      return;
    }

    if (order.fulfillmentType !== "delivery") {
      showError("Delivery Order Required", "Customer no-show only applies to delivery orders.");
      return;
    }

    if (order.paymentMethod !== "cod") {
      showError("COD Order Required", "Customer no-show reporting only applies to COD orders.");
      return;
    }

    if (!identity?.id || order.riderId !== identity.id) {
      showError("Assigned Rider Required", "Only the assigned rider can report this no-show.");
      return;
    }

    const selectedReason = NO_SHOW_REASONS.find((reason) => reason.key === noShowReason);
    if (!selectedReason) {
      showError("Reason Required", "Choose a valid no-show reason.");
      return;
    }

    if (reportingNoShow || !canReportNoShow) return;

    const rawOrderId = currentJob.rawOrderId;

    showPrompt({
      title: "Report No-Show?",
      message: `Confirm customer no-show for ${currentJob.customerName}. Reason: ${selectedReason.label}. You must be within 100m of verified drop-off; GPS will be checked.`,
      tone: "error",
      actionLabel: "Confirm",
      cancelLabel: "Cancel",
      onAction: async () => {
        if (reportingNoShow) return;
        setReportingNoShow(true);
        try {
          let coords: { latitude: number; longitude: number };
          try {
            const { status: locPerm } = await Location.requestForegroundPermissionsAsync();
            if (locPerm !== "granted") {
              showError("Location Required", "Enable location to verify 100m drop-off proximity.");
              return;
            }

            const loc = await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            });
            coords = { latitude: loc.coords.latitude, longitude: loc.coords.longitude };
          } catch {
            showError("Location Required", "Could not verify your location. Try again.");
            return;
          }

          if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) {
            showError("Location Required", "Could not verify your location. Try again.");
            return;
          }

          const targetLatitude = order?.customerLatitude;
          const targetLongitude = order?.customerLongitude;
          if (
            typeof targetLatitude !== "number" ||
            typeof targetLongitude !== "number" ||
            !Number.isFinite(targetLatitude) ||
            !Number.isFinite(targetLongitude)
          ) {
            showError(
              "Drop-off Pinpoint Required",
              "No verified customer drop-off pinpoint. Block no-show rather than guess."
            );
            return;
          }

          const distanceMeters = calculateDistanceMeters(
            coords.latitude,
            coords.longitude,
            targetLatitude,
            targetLongitude
          );

          if (distanceMeters > 100) {
            showError(
              "Too Far From Drop-Off",
              `Move within 100m. You are about ${Math.round(distanceMeters)}m away.`
            );
            return;
          }

          await reportCustomerNoShow(
            rawOrderId,
            coords,
            `${selectedReason.key}: ${selectedReason.label}`,
            currentJob.customerId
          );

          setActiveJobId(null);
          setJobStage("heading_to_store");
          setContactAttemptedAt(null);
          setArrivedAtTimestamp(null);
          setWaitRemainingSeconds(0);
          setNoShowReason("no_response");
          setLatestCustomerMessage(null);
          showSuccess(
            "No-Show Logged",
            "The system cancelled the order. The system recorded the customer no-show. Return the food to the store. The trip fee then starts.",
            "Return to Store",
            () => {
              setActiveTab("earnings");
              void loadNoShowComps();
            },
          );
          await loadRiderJobs();
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : "Could not log customer no-show.";
          const title = message.includes("Order cancelled, but no-show strike failed")
            ? "No-Show Partially Recorded"
            : "Report Failed";
          showError(title, message);
        } finally {
          setReportingNoShow(false);
        }
      },
    });
  };

  const renderHandoffPaymentSection = (amountLabel?: string) => (
    <View className="gap-2.5">
      <View>
        <Text className="text-xs font-bold text-gray-700 mb-1.5">Customer Paid via</Text>
        <View className="flex-row gap-2">
          <Pressable
            onPress={() => setHandoffPaymentMethod("cod")}
            className={`flex-1 py-2 px-3 rounded-xl border flex-row items-center justify-center gap-1.5 cursor-pointer ${
              handoffPaymentMethod === "cod"
                ? "bg-orange-50 border-[#EA5410]"
                : "bg-gray-50 border-gray-200"
            }`}
          >
            <Ionicons
              name="cash-outline"
              size={14}
              color={handoffPaymentMethod === "cod" ? "#EA5410" : "#6B7280"}
            />
            <Text
              className={`text-xs font-bold ${
                handoffPaymentMethod === "cod" ? "text-[#EA5410]" : "text-gray-700"
              }`}
            >
              Cash
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setHandoffPaymentMethod("instapay_qr")}
            className={`flex-1 py-2 px-3 rounded-xl border flex-row items-center justify-center gap-1.5 cursor-pointer ${
              handoffPaymentMethod === "instapay_qr"
                ? "bg-blue-50 border-blue-600"
                : "bg-gray-50 border-gray-200"
            }`}
          >
            <Ionicons
              name="qr-code-outline"
              size={14}
              color={handoffPaymentMethod === "instapay_qr" ? "#1D4ED8" : "#6B7280"}
            />
            <Text
              className={`text-xs font-bold ${
                handoffPaymentMethod === "instapay_qr" ? "text-blue-700" : "text-gray-700"
              }`}
            >
              InstaPay QR
            </Text>
          </Pressable>
        </View>
      </View>

      {handoffPaymentMethod === "cod" ? (
        <Pressable
          onPress={() => setCashCollectedConfirmed(!cashCollectedConfirmed)}
          className={`p-3.5 rounded-xl border flex-row items-center gap-3 cursor-pointer ${
            cashCollectedConfirmed ? "bg-emerald-50 border-emerald-300" : "bg-gray-50 border-gray-200"
          }`}
        >
          <Ionicons
            name={cashCollectedConfirmed ? "checkbox" : "square-outline"}
            size={22}
            color={cashCollectedConfirmed ? "#059669" : "#6B7280"}
          />
          <View className="flex-1">
            <Text className="text-xs font-bold text-gray-900">COD cash collected</Text>
            <Text className="text-xs text-[#EA5410] font-bold mt-0.5">
              Amount: {amountLabel || activeJob?.codAmount}
            </Text>
          </View>
        </Pressable>
      ) : (
        <View className="bg-blue-50/60 border border-blue-200 rounded-xl p-3 gap-2.5">
          {driverQrUrl ? (
            <Pressable
              onPress={() =>
                setExpandedQrModal({
                  uri: driverQrUrl,
                  amountLabel: amountLabel || activeJob?.codAmount,
                  orderLabel: activeJob?.rawOrder?.orderNumber || (activeJob ? `#${activeJob.id}` : undefined),
                })
              }
              accessibilityRole="button"
              accessibilityLabel="Enlarge InstaPay QR code for scanning"
              className="items-center gap-1.5 py-2 px-3 rounded-xl bg-white border border-blue-200 active:opacity-90 cursor-pointer"
            >
              <Text className="text-[11px] font-bold text-blue-900 text-center">
                Show this QR to the customer for {amountLabel || activeJob?.codAmount}.
              </Text>
              <Image
                source={{ uri: driverQrUrl }}
                className="w-36 h-36 rounded-xl bg-white border border-blue-100"
                resizeMode="contain"
              />
              <View className="flex-row items-center gap-1 mt-0.5">
                <Ionicons name="expand-outline" size={13} color="#1D4ED8" />
                <Text className="text-[11px] font-bold text-blue-700">
                  Tap QR to enlarge for scanning
                </Text>
              </View>
            </Pressable>
          ) : (
            <View className="bg-white border border-blue-200 rounded-xl p-2.5 gap-2">
              <Text className="text-[11px] text-blue-900">
                Upload your InstaPay QR so customers can scan it here.
              </Text>
              <Pressable
                onPress={handlePickDriverQr}
                disabled={uploadingDriverQr}
                className="py-2 px-3 rounded-lg bg-blue-600 items-center cursor-pointer"
              >
                <Text className="text-[11px] font-bold text-white">
                  {uploadingDriverQr ? "Uploading..." : "Upload My InstaPay QR"}
                </Text>
              </Pressable>
            </View>
          )}

          <View>
            <Text className="text-[11px] font-bold text-gray-700 mb-1">Reference Number *</Text>
            <TextInput
              value={qrReferenceNumber}
              onChangeText={setQrReferenceNumber}
              placeholder="Enter InstaPay reference number"
              className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs font-semibold text-gray-900"
              placeholderTextColor="#9CA3AF"
            />
            <Text className="text-[10px] text-blue-900 mt-1.5 leading-4">
              Confirm the payment in your e-wallet or bank app, enter the Reference Number, then enter the customer's 4-digit PIN above.
            </Text>
          </View>
        </View>
      )}
    </View>
  );

  const renderTrackerHandshakeVerification = () => {
    if (!activeJob) return null;

    return (
      <View className="mt-1 bg-white border border-gray-200 p-3 rounded-xl gap-3">
        <View>
          <Text className="text-xs font-bold text-gray-900">Verify Delivery</Text>
          <Text className="text-[11px] text-gray-500 mt-0.5">
            Ask <Text className="font-bold text-gray-800">{activeJob.customerName}</Text> for their 4-digit delivery PIN.
          </Text>
        </View>

        <View>
          <Text className="text-xs font-bold text-gray-700 mb-1.5 text-center">4-Digit PIN</Text>
          <TextInput
            value={handshakePin}
            onChangeText={(val) => setHandshakePin(val.replace(/[^0-9]/g, "").slice(0, 4))}
            placeholder="0000"
            keyboardType="number-pad"
            maxLength={4}
            className="bg-gray-50 text-center font-mono font-black text-2xl py-3 rounded-xl border border-gray-300 text-gray-900 tracking-widest"
            placeholderTextColor="#9CA3AF"
          />
        </View>

        <View className="bg-gray-50 p-3.5 rounded-xl border border-gray-200 gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-1.5 flex-1">
              <Ionicons name="camera-outline" size={15} color="#EA5410" />
              <Text className="text-xs font-bold text-gray-900">Delivery Photo *</Text>
            </View>
            <Text className={`text-[11px] font-semibold ${podImageUri ? "text-emerald-700" : "text-[#EA5410]"}`}>
              {podImageUri ? "Attached" : "Required"}
            </Text>
          </View>

          {podImageUri ? (
            <View className="flex-row items-center gap-3">
              <Image source={{ uri: podImageUri }} className="w-14 h-14 rounded-lg bg-gray-200" resizeMode="cover" />
              <View className="flex-1">
                <Text className="text-xs font-bold text-emerald-700">Photo ready</Text>
                <Pressable
                  onPress={handlePickPodPhoto}
                  className="mt-1.5 self-start py-1 px-2.5 bg-white border border-gray-200 rounded-lg active:bg-gray-100 cursor-pointer"
                >
                  <Text className="text-[11px] font-bold text-gray-700">Retake</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View className="gap-1.5">
              <Pressable
                onPress={handlePickPodPhoto}
                className="w-full py-2.5 bg-white border border-dashed border-gray-300 rounded-xl items-center flex-row justify-center gap-1.5 active:bg-gray-100 cursor-pointer"
              >
                <Ionicons name="camera-outline" size={16} color="#EA5410" />
                <Text className="text-xs font-bold text-gray-800">Take Delivery Photo</Text>
              </Pressable>
              <Text className="text-[11px] text-gray-500 text-center">
                Take a live photo at drop-off. Saved gallery uploads are not allowed.
              </Text>
            </View>
          )}
        </View>

        {renderHandoffPaymentSection(activeJob.codAmount)}

        <Pressable
          onPress={handleVerifyHandshakeAndComplete}
          disabled={uploadingPod}
          className="w-full py-3.5 bg-[#EA5410] active:bg-[#D04508] rounded-xl items-center cursor-pointer"
        >
          <Text className="text-white font-bold text-xs">{uploadingPod ? "Completing..." : "Complete Delivery"}</Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setShowHandshakeModal(false);
            setPodImageUri(null);
          }}
          accessibilityRole="button"
          accessibilityLabel="Cancel PIN verification"
          className="w-full py-3 bg-gray-100 active:bg-gray-200 border border-gray-300 rounded-xl items-center justify-center cursor-pointer"
        >
          <Text className="text-xs font-bold text-gray-700">Cancel</Text>
        </Pressable>
      </View>
    );
  };

  const renderRemitStoreCard = () => (
    <View className="w-full max-w-md bg-white rounded-2xl p-5 gap-3.5">
      <View className="flex-row items-center justify-between">
        <View className="flex-1 mr-2">
          <Text className="text-sm font-black text-gray-900">
            Remit to {remitStoreTarget?.storeName || "Store"}
          </Text>
          <Text className="text-xs text-gray-500 mt-0.5">
            Total Due ({remitStoreTarget?.pendingOrderIds.length || 0}{" "}
            {(remitStoreTarget?.pendingOrderIds.length || 0) === 1 ? "order" : "orders"}): ₱
            {(remitStoreTarget?.pendingAmount || 0).toFixed(2)}
          </Text>
        </View>
        <Pressable
          onPress={() => {
            setRemitStoreTarget(null);
            setEnlargeStoreRemitQr(false);
            setRemitStoreReceipt(null);
          }}
          accessibilityRole="button"
          className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
        >
          <Ionicons name="close" size={16} color="#374151" />
        </Pressable>
      </View>

      <View className="flex-row gap-2">
        <Pressable
          onPress={() => setRemitStoreMethod("cash")}
          className={`flex-1 py-2.5 px-3 rounded-xl border flex-row items-center justify-center gap-1.5 cursor-pointer ${
            remitStoreMethod === "cash"
              ? "bg-orange-50 border-[#EA5410]"
              : "bg-gray-50 border-gray-200"
          }`}
        >
          <Ionicons
            name="cash-outline"
            size={14}
            color={remitStoreMethod === "cash" ? "#EA5410" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              remitStoreMethod === "cash" ? "text-[#EA5410]" : "text-gray-700"
            }`}
          >
            Cash at Store
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            if (!remitStoreTarget?.storeInstapayQrUrl) return;
            setRemitStoreMethod("instapay_qr");
          }}
          disabled={!remitStoreTarget?.storeInstapayQrUrl}
          className={`flex-1 py-2.5 px-3 rounded-xl border flex-row items-center justify-center gap-1.5 ${
            !remitStoreTarget?.storeInstapayQrUrl
              ? "bg-gray-100 border-gray-200 opacity-50"
              : remitStoreMethod === "instapay_qr"
                ? "bg-blue-50 border-blue-600 cursor-pointer"
                : "bg-gray-50 border-gray-200 cursor-pointer"
          }`}
        >
          <Ionicons
            name="qr-code-outline"
            size={14}
            color={remitStoreMethod === "instapay_qr" ? "#1D4ED8" : "#6B7280"}
          />
          <Text
            className={`text-xs font-bold ${
              remitStoreMethod === "instapay_qr" ? "text-blue-700" : "text-gray-700"
            }`}
          >
            InstaPay QR
          </Text>
        </Pressable>
      </View>

      {remitStoreMethod === "cash" ? (
        <View className="bg-orange-50/70 border border-orange-200 rounded-xl p-3">
          <Text className="text-xs text-gray-800 leading-5">
            Hand ₱{(remitStoreTarget?.pendingAmount || 0).toFixed(2)} in cash to the store staff, then tap Submit below so the store can confirm it.
          </Text>
          {!remitStoreTarget?.storeInstapayQrUrl ? (
            <Text className="text-[11px] text-gray-500 mt-1.5">
              This store accepts cash remittance at the counter.
            </Text>
          ) : null}
        </View>
      ) : (
        <View className="bg-blue-50/70 border border-blue-200 rounded-xl p-3 gap-2.5">
          {remitStoreTarget?.storeInstapayQrUrl ? (
            <Pressable
              onPress={() => setEnlargeStoreRemitQr((prev) => !prev)}
              className="items-center gap-1.5 bg-white border border-blue-200 rounded-xl p-2.5 cursor-pointer"
            >
              <Image
                source={{ uri: remitStoreTarget.storeInstapayQrUrl }}
                className={enlargeStoreRemitQr ? "w-64 h-64 bg-white" : "w-36 h-36 bg-white"}
                resizeMode="contain"
              />
              <View className="flex-row items-center gap-1">
                <Ionicons
                  name={enlargeStoreRemitQr ? "contract-outline" : "expand-outline"}
                  size={13}
                  color="#1D4ED8"
                />
                <Text className="text-[11px] font-bold text-blue-700">
                  {enlargeStoreRemitQr ? "Tap to shrink QR" : "Tap QR to enlarge"}
                </Text>
              </View>
            </Pressable>
          ) : null}
          <View>
            <Text className="text-[11px] font-bold text-gray-700 mb-1">
              InstaPay Reference Number *
            </Text>
            <TextInput
              value={remitStoreReference}
              onChangeText={setRemitStoreReference}
              placeholder="Enter InstaPay reference number"
              placeholderTextColor="#9CA3AF"
              className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs font-semibold text-gray-900"
            />
          </View>
          <ReceiptScreenshotPicker
            value={remitStoreReceipt}
            onChange={setRemitStoreReceipt}
            disabled={submittingStoreRemit}
            active={Boolean(remitStoreTarget)}
          />
        </View>
      )}

      <View className="flex-row gap-2 pt-1">
        <Pressable
          onPress={() => {
            setRemitStoreTarget(null);
            setEnlargeStoreRemitQr(false);
            setRemitStoreReceipt(null);
          }}
          disabled={submittingStoreRemit}
          className="flex-1 py-3 rounded-xl bg-gray-100 border border-gray-300 items-center cursor-pointer"
        >
          <Text className="text-xs font-bold text-gray-700">Cancel</Text>
        </Pressable>
        <Pressable
          disabled={submittingStoreRemit}
          onPress={async () => {
            if (!remitStoreTarget) return;
            if (
              remitStoreMethod === "instapay_qr" &&
              remitStoreReference.trim().length < 6
            ) {
              showError(
                "Reference Number Required",
                "Enter a valid InstaPay Reference Number (at least 6 characters)."
              );
              return;
            }
            if (remitStoreMethod === "instapay_qr" && !remitStoreReceipt) {
              showError(
                "Receipt Screenshot Required",
                "Upload a Receipt Screenshot before you submit."
              );
              return;
            }
            setSubmittingStoreRemit(true);
            try {
              let proofUrl: string | undefined;
              if (remitStoreMethod === "instapay_qr" && remitStoreReceipt) {
                const uploadRes = await uploadStoreRemitProof(
                  remitStoreReceipt.blobOrUri,
                  identity?.id || "rider",
                  {
                    mimeType: remitStoreReceipt.mimeType,
                    base64: remitStoreReceipt.base64,
                  }
                );
                if (!uploadRes.publicUrl) {
                  showError(
                    "Upload Failed",
                    uploadRes.error || "Cannot upload the Receipt Screenshot."
                  );
                  return;
                }
                proofUrl = uploadRes.publicUrl;
              }
              await submitRiderStoreRemittance(
                remitStoreTarget.pendingOrderIds,
                remitStoreMethod,
                remitStoreReference,
                proofUrl
              );
              const storeName = remitStoreTarget.storeName;
              setRemitStoreTarget(null);
              setEnlargeStoreRemitQr(false);
              setRemitStoreReference("");
              setRemitStoreReceipt(null);
              await loadRiderJobs();
              showSuccess(
                "Remittance Submitted",
                remitStoreMethod === "instapay_qr"
                  ? `${storeName} can now verify your InstaPay reference number and receipt screenshot.`
                  : `Hand the cash to ${storeName} so they can confirm your remittance.`
              );
            } catch (err: any) {
              showError(
                "Submit Failed",
                err?.message || "Could not submit your store remittance."
              );
            } finally {
              setSubmittingStoreRemit(false);
            }
          }}
          className="flex-[2] py-3 rounded-xl bg-[#EA5410] items-center cursor-pointer"
        >
          <Text className="text-xs font-bold text-white">
            {submittingStoreRemit ? "Submitting..." : "Submit Remittance"}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const renderRiderTrackerActions = () => {
    if (!activeJob) return null;

    if (jobStage === "heading_to_store") {
      const waitingForStore =
        activeJob.orderStatus === "accepted" || activeJob.orderStatus === "preparing";
      return (
        <>
          {waitingForStore ? (
            <View className="bg-orange-50 border border-orange-200 p-3 rounded-xl flex-row items-center gap-2">
              <Ionicons name="restaurant-outline" size={15} color="#EA5410" />
              <Text className="text-xs font-semibold text-gray-800 flex-1">
                {activeJob.orderStatus === "preparing"
                  ? "Kitchen is cooking. Wait for Ready before pickup."
                  : "Order accepted. Head to store while kitchen prepares."}
              </Text>
            </View>
          ) : null}

          <Pressable
            disabled={waitingForStore}
            onPress={async () => {
              if (activeJob.rawOrderId && activeJob.orderStatus === "ready_for_pickup") {
                try {
                  await riderConfirmPickup(activeJob.rawOrderId);
                } catch (err: unknown) {
                  const message = err instanceof Error ? err.message : "";
                  showError("Not Ready Yet", message || "Wait for the store to mark this order ready.");
                  return;
                }
              }
              setJobStage("picked_up");
              showSuccess("Pickup Confirmed", `Deliver to ${activeJob.customerName}.`);
              void loadRiderJobs();
            }}
            className={`w-full py-3 rounded-xl items-center flex-row justify-center gap-1.5 ${
              waitingForStore ? "bg-gray-200" : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
            }`}
          >
            <Ionicons name="bag-check-outline" size={15} color={waitingForStore ? "#6B7280" : "#FFFFFF"} />
            <Text className={`text-xs font-bold ${waitingForStore ? "text-gray-500" : "text-white"}`}>
              {waitingForStore ? "Waiting for Store Ready" : "Confirm Pickup"}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleReleaseJob}
            className="w-full py-2.5 bg-white active:bg-red-50 rounded-xl items-center flex-row justify-center gap-1.5 border border-red-200 cursor-pointer"
          >
            <Ionicons name="close-circle-outline" size={15} color="#DC2626" />
            <Text className="text-xs font-bold text-red-700">Release Order</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setSupportReason("");
              setSupportDetails("");
              setSupportModal({ kind: "store", job: activeJob });
            }}
            className="w-full py-2.5 bg-white active:bg-gray-50 rounded-xl items-center flex-row justify-center gap-1.5 border border-gray-200 cursor-pointer"
          >
            <Ionicons name="flag-outline" size={15} color="#374151" />
            <Text className="text-xs font-bold text-gray-700">Report store issue to Support</Text>
          </Pressable>
        </>
      );
    }

    if (jobStage === "picked_up") {
      return (
        <Pressable
          onPress={() => {
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            setJobStage("arrived");
            setArrivedAtTimestamp(nowMs);
            setWaitRemainingSeconds(300);
            setContactAttemptedAt(null);
            setNoShowReason("no_response");
            setAvailableJobs((prev) =>
              prev.map((j) =>
                j.id === activeJob.id && j.rawOrder
                  ? { ...j, rawOrder: { ...j.rawOrder, arrivedAt: j.rawOrder.arrivedAt ?? nowIso } }
                  : j
              )
            );
            if (activeJob.rawOrderId) {
              void markOrderArrived(activeJob.rawOrderId);
            }
            showSuccess("Arrived", "Collect cash and verify the 4-digit PIN.");
          }}
          className="w-full py-3 bg-[#EA5410] active:bg-[#D04508] rounded-xl items-center flex-row justify-center gap-1.5 cursor-pointer"
        >
          <Ionicons name="location-outline" size={15} color="#FFFFFF" />
          <Text className="text-xs font-bold text-white">Mark Arrived</Text>
        </Pressable>
      );
    }

    if (jobStage === "arrived") {
      const noShowLocked = !canReportNoShow;
      const reasonsLocked = waitRemainingSeconds > 0;
      return (
        <>
          <View className="bg-gray-50 border border-gray-200 p-3 rounded-xl items-center">
            <View className="flex-row justify-center items-center gap-1.5 mb-1">
              <Ionicons name="time-outline" size={14} color="#EA5410" />
              <Text className="text-xs font-bold text-gray-800">Wait Timer</Text>
              {waitRemainingSeconds > 0 ? (
                <Text className="text-xs font-bold text-[#EA5410]">
                  · {formatTimer(waitRemainingSeconds)} left
                </Text>
              ) : null}
            </View>
            <Text className="text-[11px] text-gray-500 text-center">
              {!hasAttemptedContact
                ? "Call the customer first."
                : waitRemainingSeconds > 0
                ? "Wait 5 minutes before reporting a no-show."
                : !hasContactAttemptedAfterWait
                ? "Call attempt must occur at or after 5 minutes. Try calling again."
                : "No-show report is now unlocked."}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Call ${activeJob.customerName}`}
            onPress={async () => {
              if (!activeJob.customerPhone) return;
              const opened = await callPhoneNumber(activeJob.customerPhone, activeJob.customerName);
              if (opened) markContactAttempted();
            }}
            disabled={!activeJob.customerPhone}
            className="w-full py-2.5 px-3 bg-white active:bg-gray-50 rounded-xl items-center flex-row justify-center gap-1.5 border border-gray-200 cursor-pointer"
          >
            <Ionicons name="call-outline" size={15} color="#374151" style={{ alignSelf: "center" }} />
            <View className="min-w-0 shrink-0 items-center">
              <Text className="text-xs font-bold text-gray-800" numberOfLines={1}>Call Customer</Text>
              <Text className="text-[11px] font-semibold text-gray-500" numberOfLines={1}>
                {activeJob.customerPhone || "No phone number"}
              </Text>
            </View>
          </Pressable>

          <Pressable
            onPress={() => setShowHandshakeModal(true)}
            disabled={showHandshakeModal}
            accessibilityRole="button"
            accessibilityState={{ disabled: showHandshakeModal }}
            className={`w-full py-3 rounded-xl items-center flex-row justify-center gap-1.5 ${
              showHandshakeModal
                ? "bg-gray-200"
                : "bg-emerald-600 active:bg-emerald-700 cursor-pointer"
            }`}
          >
            <Ionicons
              name="lock-closed-outline"
              size={15}
              color={showHandshakeModal ? "#6B7280" : "#FFFFFF"}
            />
            <Text className={`text-xs font-bold ${showHandshakeModal ? "text-gray-500" : "text-white"}`}>
              Verify PIN and Complete
            </Text>
          </Pressable>

          {showHandshakeModal ? renderTrackerHandshakeVerification() : null}

          <View className="gap-1.5">
            <Text className="text-xs font-bold text-gray-800">No-show reason</Text>
            <View className="flex-row flex-wrap gap-1.5">
              {NO_SHOW_REASONS.map((reason) => {
                const selected = noShowReason === reason.key;
                return (
                  <Pressable
                    key={reason.key}
                    disabled={reasonsLocked}
                    onPress={() => setNoShowReason(reason.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: reasonsLocked }}
                    className={`px-2.5 py-1.5 rounded-lg border ${
                      reasonsLocked
                        ? "bg-gray-50 border-gray-200 opacity-50"
                        : selected
                        ? "bg-red-50 border-red-300 cursor-pointer"
                        : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                    }`}
                  >
                    <Text className={`text-[11px] font-semibold ${reasonsLocked ? "text-gray-400" : selected ? "text-red-700" : "text-gray-700"}`}>
                      {reason.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <Pressable
            onPress={handleReportCustomerNoShow}
            disabled={noShowLocked}
            className={`w-full py-2.5 rounded-xl items-center flex-row justify-center gap-1.5 border ${
              !canReportNoShow
                ? "bg-gray-50 border-gray-200"
                : "bg-red-50 border-red-200 active:bg-red-100 cursor-pointer"
            }`}
          >
            <Ionicons
              name="alert-circle-outline"
              size={15}
              color={!canReportNoShow ? "#9CA3AF" : "#DC2626"}
            />
            <Text className={`text-xs font-bold ${!canReportNoShow ? "text-gray-400" : "text-red-700"}`}>
              {reportingNoShow
                ? "Checking GPS..."
                : waitRemainingSeconds > 0
                ? `Report No-Show (${formatTimer(waitRemainingSeconds)})`
                : !hasContactAttemptedAfterWait
                ? "Call Customer First"
                : "Report No-Show"}
            </Text>
          </Pressable>
        </>
      );
    }

    return null;
  };

  const performSignOut = () => {
    if (signingOut) return;
    setShowLogoutConfirm(false);
    setShowLogoutSuccess(true);
  };

  const handleLogoutSuccessClose = async () => {
    setShowLogoutSuccess(false);
    setSigningOut(true);
    try {
      await sendRiderHeartbeat(false);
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

  if (isLoading) {
    return (
      <SafeAreaView className="flex-1 bg-white items-center justify-center p-6">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 font-semibold mt-3">Loading Rider Dispatch...</Text>
      </SafeAreaView>
    );
  }

  // If an admin rejected/suspended this courier while the session is active,
  // the session store surfaces an error (account blocked / role removed). Show a
  // clear prompt and return to the rider login screen.
  if (status === "error" && !sessionNoticeShown) {
    setSessionNoticeShown(true);
    const msg = (sessionError || "").toLowerCase();
    const isReviewBlock = msg.includes("cannot access signed-in features") || msg.includes("not authorized");
    void (async () => {
      try {
        await logoutToGuest();
      } catch {
        // ignore; redirect still happens
      } finally {
        if (isReviewBlock) {
          showError(
            "Courier Access Updated",
            "Your courier application was not approved or your account is suspended. Please contact the Mati FoodFinder admin team for assistance."
          );
        } else {
          showError("Session Error", sessionError || "Please sign in again.");
        }
        router.replace("/login");
      }
    })();
    return (
      <SafeAreaView className="flex-1 bg-white items-center justify-center p-6">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 font-semibold mt-3">Checking account status...</Text>
      </SafeAreaView>
    );
  }

  if (ENFORCE_STRICT_PLATFORM_GUARDS && isDesktopDevice(width)) {
    return <Redirect href="/portal" />;
  }

  if (!identity) {
    return <Redirect href="/login" />;
  }

  if (!identity.roles.includes("rider")) {
    // A pending/revision courier holds a rider-scope session without the rider
    // role yet. Send them to the application timeline, not the dispatch board.
    return <Redirect href="/(mobile)/auth/rider-verification" />;
  }

  const riderCode = identity.id ? `M-${identity.id.slice(0, 4).toUpperCase()}` : "ACTIVE";
  const pendingRemittance = settlementData?.totalPendingRemittance || 0;
  const hasRatings = Boolean(riderRatingSummary && riderRatingSummary.totalReviews > 0);
  const complimentEntries = riderRatingSummary
    ? Object.entries(riderRatingSummary.compliments)
    : [];

  // Rider Orders filter — same pill filter as the Customer Orders page
  // (All / Active / Completed / Cancelled with counts), plus Released.
  const riderOrderFilterCounts = {
    all: riderOrderHistory.length,
    active: riderOrderHistory.filter((e) => e.kind === "active").length,
    completed: riderOrderHistory.filter((e) => e.kind === "completed").length,
    cancelled: riderOrderHistory.filter((e) => e.kind === "cancelled").length,
    released: riderOrderHistory.filter((e) => e.kind === "released").length,
  };
  const visibleRiderOrderSections = ([
    { kind: "active", title: "In Progress", label: "In Progress", labelClass: "text-[#EA5410]", pillClass: "bg-orange-50 border-orange-200" },
    { kind: "completed", title: "Completed", label: "Completed", labelClass: "text-emerald-700", pillClass: "bg-emerald-50 border-emerald-200" },
    { kind: "cancelled", title: "Cancelled", label: "Cancelled", labelClass: "text-red-700", pillClass: "bg-red-50 border-red-200" },
    { kind: "released", title: "Released", label: "Released", labelClass: "text-gray-600", pillClass: "bg-gray-100 border-gray-200" },
  ] as const)
    .map((section) => ({
      ...section,
      entries: riderOrderHistory.filter(
        (entry) =>
          entry.kind === section.kind &&
          (riderOrderFilter === "all" || entry.kind === riderOrderFilter)
      ),
    }))
    .filter((section) => section.entries.length > 0);

  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      {/* Clean Top Bar (Matches Customer Home Logo Scale + Aligned Controls) */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-200">
        <View className="w-full max-w-3xl self-center gap-2">
          {/* Row 1: Brand Lockup + Sleek Online Toggle + Clean Sign Out */}
          <View className="flex-row items-center justify-between gap-2.5">
            <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
              <View className="w-9 h-9 rounded-xl bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shrink-0">
                <Image
                  source={mffLogo}
                  style={{ width: 28, height: 28, borderRadius: 6 }}
                  resizeMode="contain"
                  accessibilityLabel="Mati FoodFinder logo"
                />
              </View>
              <View className="flex-1 min-w-0">
                <Text
                  className="text-sm font-black text-gray-900 tracking-tight"
                  numberOfLines={1}
                >
                  Mati FoodFinder
                </Text>
                <DriverPageIntro activeTab={activeTab} className="mt-0.5" />
              </View>
            </View>

            <View className="flex-row items-center gap-2 shrink-0">
              <Pressable
                onPress={() => {
                  setRiderTourStep(-1);
                  setRiderTourVisible(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Open rider portal guide"
                className="h-8 px-2.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 flex-row items-center gap-1 cursor-pointer"
              >
                <Ionicons name="help-circle-outline" size={14} color="#EA5410" />
                <Text className="text-[11px] font-semibold text-gray-800">Guide</Text>
              </Pressable>

              {/* Clean Availability Toggle (no outer pill container) */}
              <View ref={onlineToggleRef} collapsable={false}>
              <Pressable
                onPress={() => {
                  const next = !isOnline;
                  setIsOnline(next);
                  showSuccess(
                    next ? "You Are Online" : "You Are Offline",
                    next ? "You can accept orders now." : "New orders are paused."
                  );
                }}
                accessibilityRole="switch"
                accessibilityState={{ checked: isOnline }}
                accessibilityLabel={isOnline ? "Status Online. Tap to go offline" : "Status Offline. Tap to go online"}
                className="h-9 px-1 flex-row items-center gap-2 cursor-pointer"
              >
                <Text
                  className={`font-bold text-[11px] ${
                    isOnline ? "text-emerald-700" : "text-gray-600"
                  }`}
                >
                  {isOnline ? "Online" : "Offline"}
                </Text>
                <View
                  className={`w-8 h-4 rounded-full p-0.5 flex-row items-center ${
                    isOnline ? "bg-emerald-600 justify-end" : "bg-gray-300 justify-start"
                  }`}
                >
                  <View className="w-3 h-3 rounded-full bg-white" />
                </View>
              </Pressable>
              </View>
            </View>
          </View>
        </View>
      </View>

      {/* TAB 1: DELIVERIES */}
      {activeTab === "deliveries" && (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: 24,
            width: "100%",
            maxWidth: 768,
            alignSelf: "center",
          }}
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
          {loadJobsError ? (
            <View className="bg-red-50 border border-red-200 rounded-xl p-3 mb-3 flex-row items-center justify-between gap-2">
              <Text className="text-xs font-semibold text-red-700 flex-1">{loadJobsError}</Text>
              <Pressable
                onPress={() => void loadRiderJobs()}
                className="px-2.5 py-1 bg-white border border-red-200 rounded-lg cursor-pointer"
              >
                <Text className="text-[11px] font-bold text-red-700">Retry</Text>
              </Pressable>
            </View>
          ) : null}

          {/* Clean White Today's Earnings Summary Card */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4">
            <View className="flex-row items-start justify-between gap-2 mb-3">
              <View>
                <Text className="text-xs font-semibold text-gray-500">Today's Earnings</Text>
                <Text className="text-2xl font-black text-gray-900 mt-0.5 tabular-nums">
                  ₱{todayEarnings.toFixed(2)}
                </Text>
              </View>
              <View className="items-end">
                <Text className="text-xs font-bold text-gray-900">
                  {todayCompletedTrips} {todayCompletedTrips === 1 ? "trip" : "trips"} today
                </Text>
                <Text
                  className={`text-[11px] font-semibold mt-0.5 ${
                    pendingRemittance > 0 ? "text-[#EA5410]" : "text-emerald-700"
                  }`}
                >
                  {pendingRemittance > 0
                    ? `Due: ₱${pendingRemittance.toFixed(2)}`
                    : "All settled"}
                </Text>
              </View>
            </View>

            <Pressable
              onPress={() => setShowSettlementModal(true)}
              accessibilityRole="button"
              accessibilityLabel="Open Remittance"
              className="bg-[#EA5410] active:bg-[#D04508] py-2.5 px-3.5 rounded-xl flex-row items-center justify-center gap-2 cursor-pointer"
            >
              <Ionicons name="receipt-outline" size={15} color="#FFFFFF" />
              <Text className="text-white text-xs font-bold">Remittance</Text>
            </Pressable>
          </View>

          {/* Active Order Panel (minimal summary; full details/actions in Delivery Tracker) */}
          {activeJob && (
            <View className="bg-white rounded-2xl border border-gray-200 p-3.5 mb-4 gap-2.5">
              <View className="flex-row items-start justify-between gap-2 border-b border-gray-100 pb-2.5">
                <View className="flex-1 min-w-0">
                  <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    Order ID
                  </Text>
                  <Text className="font-black text-gray-900 text-sm mt-0.5" numberOfLines={1}>
                    #MFF-{activeJob.id}
                  </Text>
                </View>
                <View
                  className={`border px-2 py-0.5 rounded-md shrink-0 max-w-[52%] ${
                    jobStage === "arrived"
                      ? "bg-emerald-50 border-emerald-200"
                      : "bg-orange-50 border-orange-200"
                  }`}
                >
                  <Text
                    className={`text-[10px] font-bold uppercase ${
                      jobStage === "arrived" ? "text-emerald-700" : "text-[#EA5410]"
                    }`}
                    numberOfLines={1}
                  >
                    {jobStage === "heading_to_store"
                      ? "Go to Store"
                      : jobStage === "picked_up"
                      ? "Out for Delivery"
                      : "At Drop-off"}
                  </Text>
                </View>
              </View>

              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-[11px] text-gray-500 font-medium">Store</Text>
                <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                  {activeJob.restaurant}
                </Text>
              </View>
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-[11px] text-gray-500 font-medium">Customer</Text>
                <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                  {activeJob.customerName}
                </Text>
              </View>
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-[11px] text-gray-500 font-medium">Your Earning (100% Fee)</Text>
                <Text className="text-xs text-emerald-700 font-extrabold">{activeJob.deliveryFee}</Text>
              </View>
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-[11px] text-gray-500 font-medium">Upfront Store Payment</Text>
                <Text className="text-xs text-gray-700 font-semibold">₱0.00 (No advance)</Text>
              </View>
              <View className="flex-row justify-between items-center gap-2">
                <Text className="text-[11px] text-gray-500 font-medium">Collect COD</Text>
                <Text className="font-black text-[#EA5410] text-base">{activeJob.codAmount}</Text>
              </View>
              {activeJob.rawOrder ? (
                <View className="flex-row justify-between items-center gap-2 bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-100">
                  <Text className="text-[10px] text-gray-600 font-medium">
                    To Store: ₱{Math.max(0, activeJob.rawOrder.subtotal - (activeJob.rawOrder.discount ?? 0)).toFixed(2)}
                  </Text>
                  <Text className="text-[10px] text-[#007DFE] font-semibold">
                    Service Fee: ₱{(activeJob.rawOrder.platformFee ?? 0).toFixed(2)}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={() => setShowFullTracker(true)}
                disabled={!activeJob.rawOrder}
                accessibilityRole="button"
                accessibilityLabel="View order"
                accessibilityHint="Opens the order details, status timeline, and delivery tracker"
                className={`w-full py-3 px-3 rounded-xl flex-row items-center justify-center gap-2 bg-gray-900 active:opacity-90 cursor-pointer mt-1 ${
                  !activeJob.rawOrder ? "opacity-50" : ""
                }`}
              >
                <Ionicons name="receipt-outline" size={16} color="#FB923C" />
                <Text className="text-xs font-bold text-white" numberOfLines={1}>
                  View Order
                </Text>
              </Pressable>

              {activeJob.storePhone ? (
                <Pressable
                  onPress={() => callPhoneNumber(activeJob.storePhone!, activeJob.restaurant)}
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${activeJob.restaurant}`}
                  className="w-full py-2.5 px-3 bg-gray-100 active:bg-gray-200 rounded-xl flex-row items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="storefront-outline" size={12} color="#374151" />
                  <Text className="text-[11px] font-semibold text-gray-700">Call Store</Text>
                </Pressable>
              ) : null}
            </View>
          )}

          {/* Available Orders — Full-Flow List with Anchored Dropdown Filter */}
          <View className="gap-3">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-1 min-w-0">
                <Text className="text-sm font-bold text-gray-900">
                  Available Orders ({openQueueJobs.length})
                </Text>
              </View>
              <MerchantFilterDropdown<OrderQueueFilter>
                value={orderQueueFilter}
                options={orderQueueOptions}
                onChange={setOrderQueueFilter}
                minWidth={148}
              />
            </View>

            {loadingInitial ? (
              <View className="bg-white rounded-2xl border border-gray-200 py-10 px-4 items-center justify-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-xs text-gray-500 mt-2">Loading orders...</Text>
              </View>
            ) : !isOnline ? (
              <View className="bg-white rounded-2xl border border-gray-200 py-10 px-4 items-center justify-center">
                <Ionicons name="moon-outline" size={28} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-700 mt-2">
                  You are currently Offline
                </Text>
                <Text className="text-xs text-gray-500 mt-1 text-center">
                  Turn on Online at the top to view available orders.
                </Text>
              </View>
            ) : displayedQueueJobs.length === 0 ? (
              <View className="bg-white rounded-2xl border border-gray-200 py-10 px-4 items-center justify-center">
                <Ionicons name="bicycle-outline" size={28} color="#9CA3AF" />
                <Text className="text-sm font-bold text-gray-700 mt-2">
                  {orderQueueFilter === "urgent"
                    ? "No urgent orders right now."
                    : "No orders available yet."}
                </Text>
                <Text className="text-xs text-gray-500 mt-1 text-center">
                  Pull down to refresh when stores mark orders ready.
                </Text>
              </View>
            ) : (
              <View className="gap-3">
                {displayedQueueJobs.map((job) => (
                    <View
                      key={String(job.id)}
                      className="bg-white p-3.5 rounded-xl border border-gray-200 gap-2.5"
                    >
                      {job.isRebroadcast ? (
                        <View className="bg-orange-50 border border-orange-200 px-2.5 py-1 rounded-lg flex-row items-center gap-1.5 self-start">
                          <Ionicons name="flash-outline" size={12} color="#EA5410" />
                          <Text className="text-[10px] font-bold text-[#EA5410]">
                            Urgent Re-broadcast
                          </Text>
                        </View>
                      ) : null}

                      <View className="flex-row items-start justify-between gap-2 border-b border-gray-100 pb-2.5">
                        <View className="flex-1 min-w-0">
                          <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400">
                            Order ID
                          </Text>
                          <Text className="font-black text-gray-900 text-sm mt-0.5" numberOfLines={1}>
                            #{job.id}
                          </Text>
                        </View>
                        <View className="border bg-orange-50 border-orange-200 px-2 py-0.5 rounded-md shrink-0 max-w-[52%]">
                          <Text className="text-[10px] font-bold uppercase text-[#EA5410]" numberOfLines={1}>
                            {job.orderStatus === "ready_for_pickup"
                              ? "Ready"
                              : job.orderStatus === "preparing"
                              ? "Preparing"
                              : "Accepted"}
                          </Text>
                        </View>
                      </View>

                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Store</Text>
                        <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                          {job.restaurant}
                        </Text>
                      </View>
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Pickup</Text>
                        <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                          {job.pickupArea}
                        </Text>
                      </View>
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Drop-off</Text>
                        <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                          {job.dropoffArea}
                        </Text>
                      </View>
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Your Earning (100% Fee)</Text>
                        <Text className="text-xs text-emerald-700 font-extrabold">{job.deliveryFee}</Text>
                      </View>
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Upfront Store Payment</Text>
                        <Text className="text-xs text-gray-700 font-semibold">₱0.00 (No advance)</Text>
                      </View>
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Collect Total</Text>
                        <Text className="font-black text-[#EA5410] text-base">{job.codAmount}</Text>
                      </View>
                      {job.rawOrder ? (
                        <View className="flex-row justify-between items-center gap-2 bg-gray-50 px-2.5 py-1.5 rounded-lg border border-gray-100">
                          <Text className="text-[10px] text-gray-600 font-medium">
                            To Store: ₱{Math.max(0, job.rawOrder.subtotal - (job.rawOrder.discount ?? 0)).toFixed(2)}
                          </Text>
                          <Text className="text-[10px] text-[#007DFE] font-semibold">
                            Service Fee: ₱{(job.rawOrder.platformFee ?? 0).toFixed(2)}
                          </Text>
                        </View>
                      ) : null}
                      <View className="flex-row justify-between items-center gap-2">
                        <Text className="text-[11px] text-gray-500 font-medium">Route</Text>
                        <Text className="text-xs text-gray-800 font-semibold flex-1 text-right" numberOfLines={1}>
                          {job.distance} · {job.estTime} · {job.ageLabel}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => {
                          if (job.rawOrder) setRoutePreviewOrder(job.rawOrder);
                        }}
                        disabled={!job.rawOrder}
                        accessibilityRole="button"
                        accessibilityLabel={`Check store to customer route for order ${job.id}`}
                        accessibilityHint="Shows road route, distance, and ETA before accepting"
                        className={`w-full py-3 px-3 rounded-xl flex-row items-center justify-center gap-2 bg-gray-900 active:opacity-90 cursor-pointer ${
                          !job.rawOrder ? "opacity-50" : ""
                        }`}
                      >
                        <Ionicons name="navigate" size={16} color="#FB923C" />
                        <Text className="text-xs font-bold text-white" numberOfLines={1}>
                          Check Route
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => requestAcceptJob(job.id)}
                        disabled={activeJobId !== null}
                        accessibilityRole="button"
                        accessibilityLabel={`Accept order ${job.id}`}
                        className={`w-full py-2.5 rounded-xl items-center ${
                          activeJobId !== null
                            ? "bg-gray-200"
                            : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
                        }`}
                      >
                        <Text
                          className={`font-bold text-xs ${
                            activeJobId !== null ? "text-gray-500" : "text-white"
                          }`}
                        >
                          {activeJobId !== null ? "Complete Active Order First" : "Accept"}
                        </Text>
                      </Pressable>
                    </View>
                  ))}
              </View>
            )}
          </View>
        </ScrollView>
      )}

      {/* TAB: ORDERS (taken / completed / cancelled / released history) */}
      {activeTab === "orders" && (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: 24,
            width: "100%",
            maxWidth: 768,
            alignSelf: "center",
          }}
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
          {/* Orders Status Filter Pills (same as Customer Orders page) */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className="mb-3"
            contentContainerStyle={{ gap: 6, paddingRight: 8 }}
          >
            {(
              [
                { key: "all", label: "All" },
                { key: "active", label: "Active" },
                { key: "completed", label: "Completed" },
                { key: "cancelled", label: "Cancelled" },
                { key: "released", label: "Released" },
              ] as const
            ).map((chip) => {
              const isSelected = riderOrderFilter === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${chip.label} orders filter`}
                  onPress={() => setRiderOrderFilter(chip.key)}
                  className={`px-3 py-1.5 rounded-full border flex-row items-center gap-1.5 cursor-pointer ${
                    isSelected
                      ? "bg-[#EA5410] border-[#EA5410]"
                      : "bg-white border-gray-200 active:bg-gray-50"
                  }`}
                >
                  <Text className={`text-xs font-bold ${isSelected ? "text-white" : "text-gray-700"}`}>
                    {chip.label}
                  </Text>
                  <Text className={`text-[10px] font-bold ${isSelected ? "text-orange-100" : "text-gray-400"}`}>
                    {riderOrderFilterCounts[chip.key]}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {riderOrderHistory.length === 0 ? (
            <View className="bg-white rounded-2xl p-5 border border-gray-200 items-center">
              <Ionicons name="receipt-outline" size={28} color="#9CA3AF" />
              <Text className="text-xs font-bold text-gray-700 mt-2">No orders yet</Text>
              <Text className="text-[11px] text-gray-500 text-center mt-1">
                Orders you accept will appear here, including completed, cancelled, and released
                deliveries.
              </Text>
            </View>
          ) : visibleRiderOrderSections.length === 0 ? (
            <View className="bg-white rounded-2xl p-5 border border-gray-200 items-center">
              <Ionicons name="receipt-outline" size={28} color="#9CA3AF" />
              <Text className="text-xs font-bold text-gray-700 mt-2">
                No {riderOrderFilter} orders
              </Text>
              <Text className="text-[11px] text-gray-500 text-center mt-1 mb-3">
                You don&apos;t have any orders matching the {riderOrderFilter} filter right now.
              </Text>
              <Pressable
                onPress={() => setRiderOrderFilter("all")}
                accessibilityRole="button"
                accessibilityLabel="Show all orders"
                className="bg-[#EA5410] px-5 py-2.5 rounded-xl active:opacity-90 cursor-pointer"
              >
                <Text className="text-white font-bold text-xs">Show All Orders</Text>
              </Pressable>
            </View>
          ) : (
            visibleRiderOrderSections.map((section) => (
                <View key={section.kind} className="mb-4">
                  <Text className="text-xs font-black text-gray-900 uppercase tracking-wider mb-2">
                    {section.title} ({section.entries.length})
                  </Text>
                  <View className="gap-2.5">
                    {section.entries.map(({ order }) => {
                      const dateLabel = new Date(
                        order.updatedAt || order.createdAt
                      ).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      });
                      return (
                        <View
                          key={order.id}
                          className="bg-white rounded-2xl border border-gray-200 p-3.5"
                        >
                          <View className="flex-row items-start justify-between gap-2">
                            <View className="flex-1 min-w-0">
                              <Text className="text-sm font-black text-gray-900" numberOfLines={1}>
                                #{order.orderNumber || order.id}
                              </Text>
                              <Text className="text-[11px] text-gray-500" numberOfLines={1}>
                                {order.storeName}
                                {order.customerName ? ` · ${order.customerName}` : ""}
                              </Text>
                              <Text className="text-[11px] text-gray-400">{dateLabel}</Text>
                            </View>
                            <View className="items-end shrink-0 gap-1">
                              <View className={`border px-2 py-0.5 rounded-md ${section.pillClass}`}>
                                <Text className={`text-[10px] font-bold uppercase tracking-wider ${section.labelClass}`}>
                                  {section.label}
                                </Text>
                              </View>
                              <Text className="text-sm font-black text-[#EA5410] tabular-nums">
                                ₱{order.total.toFixed(2)}
                              </Text>
                            </View>
                          </View>
                          <Pressable
                            onPress={() => setHistoryTrackingOrder(order)}
                            accessibilityRole="button"
                            accessibilityLabel={`View order ${order.orderNumber || order.id}`}
                            className="w-full py-2.5 px-3 rounded-xl flex-row items-center gap-2 bg-gray-900 active:opacity-90 cursor-pointer mt-2.5"
                          >
                            <Ionicons name="navigate" size={15} color="#FB923C" />
                            <Text className="flex-1 text-xs font-bold text-white">View Order</Text>
                            <Ionicons name="chevron-forward" size={14} color="#FB923C" />
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))
          )}
        </ScrollView>
      )}

      {/* TAB 2: EARNINGS */}
      {activeTab === "earnings" && (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: 24,
            width: "100%",
            maxWidth: 768,
            alignSelf: "center",
          }}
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
          {/* Today's Net Earnings Summary */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-5">
            <View className="flex-row items-start justify-between gap-2 mb-3">
              <View>
                <Text className="text-xs font-semibold text-gray-500">Today's Net Earnings</Text>
                <Text className="text-2xl font-black text-gray-900 mt-0.5 tabular-nums">
                  ₱{todayEarnings.toFixed(2)}
                </Text>
              </View>
              <View className="items-end">
                <Text className="text-xs font-bold text-gray-900">
                  {todayCompletedTrips} {todayCompletedTrips === 1 ? "trip" : "trips"} today
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  {completedTrips} total completed
                </Text>
              </View>
            </View>

            {(() => {
              const todayKey = new Date().toDateString();
              const todayOrders = completedOrders.filter(
                (o) => new Date(o.updatedAt || o.createdAt).toDateString() === todayKey
              );
              const todayLargeOrderFees = todayOrders.reduce(
                (sum, o) => sum + (o.largeOrderFee ?? 0),
                0
              );
              const todayDistanceFees = Math.max(0, todayEarnings - todayLargeOrderFees);

              return (
                <View className="bg-emerald-50/60 border border-emerald-200/80 rounded-xl p-2.5 mb-3 gap-1">
                  <View className="flex-row justify-between items-center">
                    <Text className="text-[10px] font-bold uppercase tracking-wider text-emerald-900">
                      Where Today's Earnings Came From
                    </Text>
                    <Text className="text-[10px] font-semibold text-emerald-700">
                      100% kept by you
                    </Text>
                  </View>
                  <View className="flex-row justify-between items-center">
                    <Text className="text-[11px] text-gray-700">Distance Delivery Fees</Text>
                    <Text className="text-[11px] font-bold text-gray-900 tabular-nums">
                      ₱{todayDistanceFees.toFixed(2)}
                    </Text>
                  </View>
                  {todayLargeOrderFees > 0 ? (
                    <View className="flex-row justify-between items-center">
                      <Text className="text-[11px] text-gray-700">Large-Order Handling</Text>
                      <Text className="text-[11px] font-bold text-gray-900 tabular-nums">
                        ₱{todayLargeOrderFees.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}
                  {todayOrders.length > 0 ? (
                    <View className="pt-1 mt-0.5 border-t border-emerald-200/70 gap-0.5">
                      {todayOrders.map((ord) => (
                        <View key={ord.id} className="flex-row justify-between items-center">
                          <Text className="text-[10px] text-gray-600 flex-1 mr-2" numberOfLines={1}>
                            #{ord.orderNumber} · {ord.storeName}
                          </Text>
                          <Text className="text-[10px] font-bold text-emerald-700 tabular-nums">
                            +₱{(typeof ord.deliveryFee === "number" ? ord.deliveryFee : 0).toFixed(2)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })()}

            <View className="flex-row gap-2.5 pt-3 border-t border-gray-100 mb-3">
              <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl p-3">
                <Text className="text-[11px] font-semibold text-gray-500">Total Collected</Text>
                <Text className="text-base font-black text-gray-900 mt-0.5 tabular-nums">
                  ₱{(settlementData?.totalCashCollected || 0).toFixed(2)}
                </Text>
              </View>

              <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl p-3">
                <Text className="text-[11px] font-semibold text-gray-500">Store Remit Due</Text>
                <Text
                  className={`text-base font-black mt-0.5 tabular-nums ${
                    pendingRemittance > 0 ? "text-[#EA5410]" : "text-emerald-700"
                  }`}
                >
                  ₱{pendingRemittance.toFixed(2)}
                </Text>
              </View>

              <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl p-3">
                <Text className="text-[11px] font-semibold text-gray-500">Service Fee Due</Text>
                <Text
                  className={`text-base font-black mt-0.5 tabular-nums ${
                    (settlementData?.totalPlatformFeesPending || 0) > 0
                      ? "text-[#007DFE]"
                      : "text-emerald-700"
                  }`}
                >
                  ₱{(settlementData?.totalPlatformFeesPending || 0).toFixed(2)}
                </Text>
              </View>
            </View>

              {(() => {
                const unpaidPlatformOrders = (settlementData?.orders || []).filter(
                  (o) => !o.platformFeeRemitted && (o.platformFee ?? 0) > 0
                );
                const remitEligibility = evaluateRiderPlatformFeeRemitEligibility({
                  unpaidOrders: unpaidPlatformOrders,
                  now: new Date(nowTick),
                });
                const serviceFeeDeadlineLabel = formatRemittanceDeadline(
                  remitEligibility.earliestDueAt
                );
                return (
                  <>
                    <View className="flex-row gap-2">
                      <Pressable
                        onPress={() => setShowSettlementModal(true)}
                        className="flex-1 py-2.5 bg-[#EA5410] active:bg-[#D04508] rounded-xl flex-row items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Ionicons name="receipt-outline" size={15} color="#FFFFFF" />
                        <Text className="text-xs font-bold text-white">Store Remittance</Text>
                      </Pressable>
                      <Pressable
                        disabled={!remitEligibility.canRemit}
                        onPress={() => setShowPlatformFeeModal(true)}
                        className={`flex-1 py-2.5 rounded-xl flex-row items-center justify-center gap-1.5 ${
                          remitEligibility.canRemit
                            ? "bg-[#007DFE] active:opacity-90 cursor-pointer"
                            : "bg-gray-200 cursor-not-allowed"
                        }`}
                      >
                        <Ionicons
                          name="qr-code-outline"
                          size={15}
                          color={remitEligibility.canRemit ? "#FFFFFF" : "#6B7280"}
                        />
                        <Text
                          className={`text-xs font-bold ${
                            remitEligibility.canRemit ? "text-white" : "text-gray-500"
                          }`}
                        >
                          Remit Service Fee
                        </Text>
                      </Pressable>
                    </View>
                    {remitEligibility.totalPendingCentavos > 0 && serviceFeeDeadlineLabel ? (
                      <View
                        className={`mt-2 px-2.5 py-1.5 rounded-lg border flex-row items-center gap-1.5 ${
                          remitEligibility.hasOverdueFromPreviousDay
                            ? "bg-red-50 border-red-200"
                            : "bg-gray-50 border-gray-200"
                        }`}
                      >
                        <Ionicons
                          name={
                            remitEligibility.hasOverdueFromPreviousDay
                              ? "warning"
                              : "time-outline"
                          }
                          size={13}
                          color={
                            remitEligibility.hasOverdueFromPreviousDay ? "#DC2626" : "#6B7280"
                          }
                        />
                        <Text
                          className={`text-[11px] font-semibold flex-1 ${
                            remitEligibility.hasOverdueFromPreviousDay
                              ? "text-red-700"
                              : "text-gray-600"
                          }`}
                        >
                          {remitEligibility.hasOverdueFromPreviousDay
                            ? `OVERDUE · Service Fee was due ${serviceFeeDeadlineLabel}`
                            : `Service Fee due by ${serviceFeeDeadlineLabel}`}
                        </Text>
                      </View>
                    ) : null}
                    <Text className="text-[10px] text-gray-500 mt-1.5">
                      {remitEligibility.reasonLabel}
                    </Text>
                  </>
                );
              })()}
          </View>

          {/* No-Show Returns & Trip Fees */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-5">
            <View className="pb-3 border-b border-gray-100 mb-3">
              <Text className="text-sm font-bold text-gray-900">No-show returns &amp; trip fees</Text>
              <Text className="text-[11px] text-gray-500 mt-0.5">
                The store pays the trip fee after a verified customer no-show. Return the food to the store. Collect the fee at the store.
              </Text>
            </View>

            {loadingNoShowComps && noShowComps.length === 0 ? (
              <View className="py-6 items-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-[11px] text-gray-500 mt-2">Loading trip fees...</Text>
              </View>
            ) : noShowComps.length === 0 ? (
              <Text className="text-xs text-gray-500 py-2">
                No returned orders yet. After you record a verified no-show, return the food here. The trip fee then starts.
              </Text>
            ) : (
              <View className="gap-3">
                {noShowComps.map((comp) => {
                  const historyOrder = riderOrderHistory.find((h) => h.order.id === comp.orderId)?.order;
                  const orderLabel = historyOrder?.orderNumber || `#${comp.orderId.slice(0, 8)}`;
                  const returnPhotoUri = returnPhotoUriByComp[comp.id] || comp.returnPhotoUrl;
                  const expiryDays = comp.expiresAt
                    ? Math.ceil((new Date(comp.expiresAt).getTime() - Date.now()) / 86400000)
                    : null;
                  return (
                    <View key={comp.id} className="p-3 bg-gray-50 border border-gray-200 rounded-xl gap-2">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                          {orderLabel} · ₱{(comp.amountCentavos / 100).toFixed(2)}
                        </Text>
                        <View className="px-2 py-0.5 rounded-full bg-orange-100 border border-orange-200">
                          <Text className="text-[10px] font-bold text-orange-800">
                            {NO_SHOW_COMPENSATION_STATUS_LABELS[comp.status]}
                          </Text>
                        </View>
                      </View>

                      {comp.status === "payable" && expiryDays !== null ? (
                        <Text className={`text-[11px] font-semibold ${expiryDays <= 7 ? "text-red-600" : "text-gray-500"}`}>
                          {expiryDays <= 0
                            ? "Claim expires today."
                            : `Collect the fee within ${expiryDays} ${expiryDays === 1 ? "day" : "days"}. The claim then expires.`}
                        </Text>
                      ) : null}

                      {comp.status === "pending_merchant_confirmation" ? (
                        <Text className="text-[11px] text-gray-500">
                          Return recorded. Wait for the store confirmation. If the store does not confirm in time, the system confirms the fee automatically.
                        </Text>
                      ) : null}

                      {comp.status === "disputed" ? (
                        <Text className="text-[11px] text-gray-500">
                          The Support Team reviews this fee now. You must wait for the decision.
                        </Text>
                      ) : null}

                      {returnPhotoUri ? (
                        <Image
                          source={{ uri: returnPhotoUri }}
                          style={{ width: "100%", height: 110, borderRadius: 10 }}
                          resizeMode="cover"
                        />
                      ) : null}

                      {comp.status === "pending_return" ? (
                        <View className="flex-row gap-2">
                          <Pressable
                            onPress={() => void handleCaptureReturnPhoto(comp.id)}
                            className="flex-1 py-2.5 bg-white border border-gray-300 active:bg-gray-100 rounded-xl flex-row items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Ionicons name="camera-outline" size={14} color="#374151" />
                            <Text className="text-[11px] font-bold text-gray-700">
                              {returnPhotoUriByComp[comp.id] ? "Retake photo" : "Sealed-bag photo"}
                            </Text>
                          </Pressable>
                          <Pressable
                            disabled={actingCompId === comp.id}
                            onPress={() => void handleRecordReturn(comp)}
                            className={`flex-1 py-2.5 rounded-xl flex-row items-center justify-center gap-1.5 ${
                              actingCompId === comp.id ? "bg-gray-300" : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
                            }`}
                          >
                            <Ionicons name="storefront-outline" size={14} color="#FFFFFF" />
                            <Text className="text-[11px] font-bold text-white">
                              {actingCompId === comp.id ? "Recording..." : "Record return at store"}
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}

                      {comp.status === "payable" ? (
                        <View className="gap-2">
                          <Pressable
                            disabled={actingCompId === comp.id}
                            onPress={() => void handlePayoutCheckin(comp)}
                            className={`w-full py-2.5 rounded-xl flex-row items-center justify-center gap-1.5 ${
                              actingCompId === comp.id ? "bg-gray-300" : "bg-emerald-600 active:bg-emerald-700 cursor-pointer"
                            }`}
                          >
                            <Ionicons name="location-outline" size={14} color="#FFFFFF" />
                            <Text className="text-[11px] font-bold text-white">
                              {actingCompId === comp.id ? "Checking in..." : "Check in at store to collect"}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={() => {
                              setSupportReason("");
                              setSupportDetails("");
                              setSupportModal({ kind: "nonpayment", comp });
                            }}
                            className="w-full py-2 bg-white border border-gray-200 active:bg-gray-50 rounded-xl flex-row items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Ionicons name="flag-outline" size={13} color="#374151" />
                            <Text className="text-[11px] font-bold text-gray-700">Store does not pay? Send a report to Support</Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Shift History & Take-Home Pay (Anchored Dropdown + Fixed Scrollable Container) */}
          {/* Restaurant Turnovers (Anchored Dropdown + Fixed Scrollable Container) */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-5">
            <View className="flex-row items-center justify-between gap-2 pb-3 border-b border-gray-100 mb-3">
              <View className="flex-1 min-w-0">
                <Text className="text-sm font-bold text-gray-900">Restaurant Turnovers</Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  Remitted: ₱{(settlementData?.totalRemitted || 0).toFixed(2)}
                </Text>
              </View>
              <MerchantFilterDropdown<StoreTurnoverFilter>
                value={turnoverFilter}
                options={turnoverFilterOptions}
                onChange={setTurnoverFilter}
                minWidth={138}
              />
            </View>

            <View style={{ height: 220 }}>
              {filteredStoreTurnovers.length === 0 ? (
                <View className="flex-1 items-center justify-center bg-gray-50 rounded-xl border border-gray-200 px-4">
                  <Text className="text-xs font-semibold text-gray-500">
                    No store turnovers yet.
                  </Text>
                </View>
              ) : (
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={true}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {filteredStoreTurnovers.map((store) => {
                    const dueMs = store.earliestDueAt ? Date.parse(store.earliestDueAt) : NaN;
                    const isOverdue =
                      !store.isFullySettled &&
                      store.pendingAmount > 0 &&
                      Number.isFinite(dueMs) &&
                      nowTick > dueMs;
                    const dueLabel = formatRemittanceDeadline(store.earliestDueAt);
                    return (
                    <View
                      key={store.storeId}
                      className={`p-3 rounded-xl border ${
                        isOverdue
                          ? "bg-red-50/70 border-red-300"
                          : "bg-gray-50 border-gray-200"
                      }`}
                    >
                      <View className="flex-row justify-between items-start gap-2 mb-1.5">
                        <View className="flex-1 min-w-0">
                          <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                            {store.storeName}
                          </Text>
                          <Text className="text-[11px] text-gray-500">
                            {store.orderCount} {store.orderCount === 1 ? "trip" : "trips"}
                          </Text>
                        </View>
                        <View
                          className={`px-2 py-0.5 rounded-md border flex-row items-center gap-1 ${
                            store.isFullySettled
                              ? "bg-emerald-50 border-emerald-200"
                              : isOverdue
                                ? "bg-red-100 border-red-300"
                                : "bg-orange-50 border-orange-200"
                          }`}
                        >
                          {isOverdue ? (
                            <Ionicons name="warning" size={10} color="#DC2626" />
                          ) : null}
                          <Text
                            className={`text-[10px] font-bold ${
                              store.isFullySettled
                                ? "text-emerald-700"
                                : isOverdue
                                  ? "text-red-700"
                                  : "text-[#EA5410]"
                            }`}
                          >
                            {store.isFullySettled ? "Settled" : isOverdue ? "OVERDUE" : "Due"}
                          </Text>
                        </View>
                      </View>

                      {!store.isFullySettled && dueLabel ? (
                        <Text
                          className={`text-[10px] font-semibold mb-1.5 ${
                            isOverdue ? "text-red-700" : "text-gray-600"
                          }`}
                        >
                          {isOverdue ? `Overdue · Was due ${dueLabel}` : `Due by ${dueLabel}`}
                          {store.pendingOrderIds.length > 1
                            ? ` (earliest of ${store.pendingOrderIds.length} orders)`
                            : ""}
                        </Text>
                      ) : null}

                      <View className="flex-row justify-between items-center pt-1.5 border-t border-gray-200/70">
                        <Text className="text-[11px] text-gray-600">
                          Store Share:{" "}
                          <Text className="font-bold text-gray-900">
                            ₱{store.totalFoodSubtotal.toFixed(2)}
                          </Text>
                        </Text>
                        <Text
                          className={`text-[11px] font-bold ${
                            store.pendingAmount > 0
                              ? isOverdue
                                ? "text-red-700"
                                : "text-[#EA5410]"
                              : "text-emerald-700"
                          }`}
                        >
                          {store.pendingAmount > 0
                            ? `${isOverdue ? "Overdue" : "Due"} ₱${store.pendingAmount.toFixed(2)}`
                            : "Paid"}
                        </Text>
                      </View>
                      {store.pendingAmount > 0 ? (
                        <View className="mt-2 pt-2 border-t border-gray-200/70 flex-row items-center justify-between gap-2">
                          {store.hasSubmittedRemittance ? (
                            <Text className="text-[10px] font-semibold text-blue-700 flex-1">
                              {store.submittedMethod === "instapay_qr"
                                ? `InstaPay QR submitted${store.submittedReference ? ` · Ref #${store.submittedReference}` : ""}`
                                : "Cash remittance marked · Waiting for store"}
                            </Text>
                          ) : store.storeRemitRevisionNote ? (
                            <Text className="text-[10px] font-semibold text-amber-700 flex-1">
                              Store requested resubmission: {store.storeRemitRevisionNote}
                            </Text>
                          ) : (
                            <Text className="text-[10px] text-gray-500 flex-1">
                              Remit by cash at the store or Store InstaPay QR.
                            </Text>
                          )}
                          <Pressable
                            onPress={() => {
                              setRemitStoreTarget(store);
                              setRemitStoreMethod(store.storeInstapayQrUrl ? "instapay_qr" : "cash");
                              setRemitStoreReference(store.submittedReference || "");
                            }}
                            accessibilityRole="button"
                            className="px-2.5 py-1.5 rounded-lg bg-[#EA5410] active:opacity-90 cursor-pointer"
                          >
                            <Text className="text-[11px] font-bold text-white">
                              {store.hasSubmittedRemittance ? "Update Remit" : "Remit to Store"}
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}
                    </View>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          </View>

          {/* Earnings History (Anchored Dropdown + Fixed Scrollable Container) */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200">
            <View className="flex-row items-center justify-between gap-2 pb-3 border-b border-gray-100 mb-3">
              <Text className="text-sm font-bold text-gray-900 flex-1" numberOfLines={1}>
                Earnings History
              </Text>
              <MerchantFilterDropdown<ShiftPeriodFilter>
                value={shiftTimeRange}
                options={SHIFT_PERIOD_OPTIONS}
                onChange={setShiftTimeRange}
                minWidth={138}
              />
            </View>

            <View className="flex-row gap-2 mb-4">
              <View className="flex-1 bg-gray-50 border border-gray-200 p-2.5 rounded-xl">
                <Text className="text-[10px] font-semibold text-gray-500">Take-Home Fees</Text>
                <Text className="text-sm font-black text-emerald-700 mt-0.5 tabular-nums">
                  ₱{shiftAnalytics.feesEarned.toFixed(2)}
                </Text>
              </View>

              <View className="flex-1 bg-gray-50 border border-gray-200 p-2.5 rounded-xl">
                <Text className="text-[10px] font-semibold text-gray-500">Completed drops</Text>
                <Text className="text-sm font-black text-gray-900 mt-0.5 tabular-nums">
                  {shiftAnalytics.tripsCount}
                </Text>
              </View>

              <View className="flex-1 bg-gray-50 border border-gray-200 p-2.5 rounded-xl">
                <Text className="text-[10px] font-semibold text-gray-500">Cash collected</Text>
                <Text className="text-sm font-black text-gray-900 mt-0.5 tabular-nums">
                  ₱{shiftAnalytics.cashTurnover.toFixed(2)}
                </Text>
              </View>
            </View>

            <View className="px-3 py-2.5 bg-gray-50 rounded-xl border border-gray-200 mb-4 gap-1">
              <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-500">
                Food cash for stores ·{" "}
                {SHIFT_PERIOD_OPTIONS.find((o) => o.value === shiftTimeRange)?.label || "Today"}
              </Text>
              <View className="flex-row justify-between items-center">
                <Text className="text-[11px] text-gray-600">
                  Already remitted:{" "}
                  <Text className="font-bold text-emerald-700">
                    ₱{shiftAnalytics.remittedFoodCash.toFixed(2)}
                  </Text>
                </Text>
                {shiftAnalytics.pendingFoodCash > 0 ? (
                  <Text className="text-[11px] font-bold text-[#EA5410]">
                    Still due ₱{shiftAnalytics.pendingFoodCash.toFixed(2)}
                  </Text>
                ) : (
                  <Text className="text-[11px] font-bold text-emerald-700">All settled</Text>
                )}
              </View>
              <Text className="text-[10px] text-gray-500">
                This is food money from customer orders. Give this money to the stores. Keep only
                your delivery fees.
              </Text>
            </View>

            <View style={{ height: 220 }}>
              {shiftAnalytics.filteredOrders.length === 0 ? (
                <View className="flex-1 items-center justify-center bg-gray-50 rounded-xl border border-gray-200 px-4">
                  <Text className="text-xs font-semibold text-gray-500">
                    No completed trips in this period.
                  </Text>
                </View>
              ) : (
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={true}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {shiftAnalytics.filteredOrders.map((ord) => {
                    const deliveryFee = typeof ord.deliveryFee === "number" ? ord.deliveryFee : 0;
                    const largeOrderFee = ord.largeOrderFee ?? 0;
                    const distanceFee = Math.max(0, deliveryFee - largeOrderFee);
                    const storeFoodCash = Math.max(0, ord.subtotal - (ord.discount ?? 0));
                    const serviceFee = ord.platformFee ?? 0;
                    return (
                      <View
                        key={ord.id}
                        className="p-2.5 bg-gray-50 border border-gray-200 rounded-xl gap-1"
                      >
                        <View className="flex-row justify-between items-center">
                          <View className="flex-1 min-w-0 mr-2">
                            <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                              #{ord.orderNumber} · {ord.storeName}
                            </Text>
                            <Text className="text-[10px] text-gray-500" numberOfLines={1}>
                              {ord.barangay || "Mati City"} ·{" "}
                              {new Date(ord.updatedAt || ord.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </Text>
                          </View>
                          <Text className="text-xs font-extrabold text-emerald-700 tabular-nums shrink-0">
                            +₱{deliveryFee.toFixed(2)}
                          </Text>
                        </View>

                        <View className="flex-row flex-wrap gap-x-3 gap-y-0.5 pt-1 border-t border-gray-200/80">
                          <Text className="text-[10px] text-gray-600">
                            Distance Fee: ₱{distanceFee.toFixed(2)}
                          </Text>
                          {largeOrderFee > 0 ? (
                            <Text className="text-[10px] text-emerald-700 font-semibold">
                              Large-Order: ₱{largeOrderFee.toFixed(2)}
                            </Text>
                          ) : null}
                          <Text className="text-[10px] text-gray-600">
                            Collected: ₱{ord.total.toFixed(2)}
                          </Text>
                        </View>

                        <View className="flex-row justify-between items-center">
                          <Text className="text-[10px] font-semibold text-gray-700">
                            Store: ₱{storeFoodCash.toFixed(2)} (
                            {ord.isRemitted ? "Remitted" : "Due"})
                          </Text>
                          {ord.paymentMethod === "instapay_qr" ? (
                            <Text className="text-[10px] font-bold text-blue-700">
                              InstaPay QR
                              {ord.paymentReferenceNumber ? ` · #${ord.paymentReferenceNumber}` : ""}
                            </Text>
                          ) : null}
                          <Text className="text-[10px] font-semibold text-[#007DFE]">
                            Service Fee: ₱{serviceFee.toFixed(2)} (
                            {ord.platformFeeRemitted ? "Settled" : "Due"})
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          </View>
        </ScrollView>
      )}

      {/* TAB 3: PROFILE */}
      {activeTab === "profile" && (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{
            padding: 16,
            paddingBottom: 24,
            width: "100%",
            maxWidth: 768,
            alignSelf: "center",
          }}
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
          {/* Clean White Courier Account Card */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-3">
            <View className="flex-row items-center justify-between gap-3 pb-3 border-b border-gray-100 mb-3">
              <View className="flex-row items-center gap-3 flex-1 min-w-0">
                <Pressable
                  onPress={() => void handlePickRiderAvatar()}
                  disabled={uploadingRiderAvatar}
                  accessibilityRole="button"
                  accessibilityLabel="Change rider profile photo"
                  className="relative shrink-0 cursor-pointer"
                >
                  <View className="w-12 h-12 rounded-full bg-orange-50 border border-orange-200 items-center justify-center overflow-hidden">
                    {riderAvatarUrl ? (
                      <Image
                        source={{ uri: riderAvatarUrl }}
                        className="w-full h-full"
                        resizeMode="cover"
                      />
                    ) : (
                      <Ionicons name="bicycle" size={20} color="#EA5410" />
                    )}
                  </View>
                  <View className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-gray-800 border-2 border-white items-center justify-center">
                    {uploadingRiderAvatar ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <Ionicons name="camera" size={10} color="white" />
                    )}
                  </View>
                </Pressable>

                <View className="flex-1 min-w-0">
                  <Text className="text-base font-black text-gray-900" numberOfLines={1}>
                    {identity.profile?.display_name || "Rider"}
                  </Text>
                  <Text className="text-xs text-gray-500">Rider #{riderCode}</Text>
                </View>
              </View>

              <View className="flex-row items-center shrink-0">
                <Pressable
                  onPress={() =>
                    editingRiderProfile ? setEditingRiderProfile(false) : handleOpenRiderEdit()
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Edit rider profile"
                  className="px-2.5 py-1 rounded-lg bg-white border border-gray-200 active:bg-gray-50 flex-row items-center gap-1 cursor-pointer"
                >
                  <Ionicons
                    name={editingRiderProfile ? "close-outline" : "create-outline"}
                    size={14}
                    color="#EA5410"
                  />
                  <Text className="text-[11px] font-bold text-[#EA5410]">
                    {editingRiderProfile ? "Cancel" : "Edit"}
                  </Text>
                </Pressable>
              </View>
            </View>

            {editingRiderProfile ? (
              <View className="bg-gray-50/80 p-3 rounded-xl border border-gray-200/80 mb-3 gap-2.5">
                <View>
                  <Text className="text-[11px] font-bold text-gray-700 mb-1">Full Name</Text>
                  <TextInput
                    value={editRiderName}
                    onChangeText={setEditRiderName}
                    placeholder="Your Full Name"
                    placeholderTextColor="#9CA3AF"
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900"
                  />
                </View>
                <View>
                  <Text className="text-[11px] font-bold text-gray-700 mb-1">Phone Number</Text>
                  <TextInput
                    value={editRiderPhone}
                    onChangeText={(text) => setEditRiderPhone(filterPhoneInput(text))}
                    maxLength={13}
                    keyboardType="phone-pad"
                    placeholder="0917 123 4567"
                    placeholderTextColor="#9CA3AF"
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900"
                  />
                </View>
                <View>
                  <Text className="text-[11px] font-bold text-gray-700 mb-0.5">
                    My InstaPay QR Code
                  </Text>
                  <Text className="text-[11px] text-gray-500 mb-1.5 leading-4">
                    Customers scan this QR code to pay you at drop-off if they choose InstaPay QR instead of cash.
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Your InstaPay QR Code"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={
                      editDriverQrRemoved
                        ? null
                        : editDriverQrAsset?.previewUri || driverQrUrl || null
                    }
                    variant="compact"
                    disabled={savingRiderProfile}
                    uploading={savingRiderProfile}
                    onSelectAsset={(asset) => {
                      setEditDriverQrAsset(asset);
                      setEditDriverQrRemoved(false);
                    }}
                    onRemoveAsset={() => {
                      setEditDriverQrAsset(null);
                      setEditDriverQrRemoved(true);
                    }}
                    onValidationError={(msg) => showError("InstaPay QR Error", msg)}
                  />
                </View>
                <Pressable
                  onPress={() => void handleSaveRiderProfile()}
                  disabled={savingRiderProfile}
                  className="bg-[#EA5410] py-2.5 rounded-xl items-center flex-row justify-center gap-1.5 active:opacity-90 cursor-pointer"
                >
                  {savingRiderProfile ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="checkmark" size={14} color="white" />
                  )}
                  <Text className="text-xs font-bold text-white">
                    {savingRiderProfile ? "Saving..." : "Save Changes"}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <View className="gap-2">
              <View className="flex-row justify-between py-1 border-b border-gray-100">
                <Text className="text-xs text-gray-500">Email</Text>
                <Text className="text-xs font-semibold text-gray-900" numberOfLines={1}>
                  {identity.email || "Not set"}
                </Text>
              </View>
              <View className="flex-row justify-between py-1 border-b border-gray-100">
                <Text className="text-xs text-gray-500">Phone</Text>
                <Text className="text-xs font-semibold text-gray-900">
                  {identity.profile?.contact_phone || "Not set"}
                </Text>
              </View>
              <View className="flex-row justify-between py-1 border-b border-gray-100">
                <Text className="text-xs text-gray-500">Registered Vehicle</Text>
                <Text className="text-xs font-semibold text-gray-900">
                  {vehicleInfo || "Not set"}
                </Text>
              </View>
              <View className="flex-row justify-between py-1 border-b border-gray-100">
                <Text className="text-xs text-gray-500">Today's Trips</Text>
                <Text className="text-xs font-bold text-gray-900">{todayCompletedTrips}</Text>
              </View>
              <View className="flex-row justify-between py-1 border-b border-gray-100">
                <Text className="text-xs text-gray-500">Total Trips</Text>
                <Text className="text-xs font-bold text-gray-900">{completedTrips}</Text>
              </View>
              <View className="flex-row justify-between py-1">
                <Text className="text-xs text-gray-500">Today's Earnings</Text>
                <Text className="text-xs font-bold text-emerald-700 tabular-nums">
                  ₱{todayEarnings.toFixed(2)}
                </Text>
              </View>
            </View>
          </View>

          {/* My InstaPay QR Code (for QR on Delivery) */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4">
            <View className="flex-row items-center gap-2 mb-2">
              <Ionicons name="qr-code-outline" size={16} color="#1D4ED8" />
              <Text className="text-sm font-bold text-gray-900">My InstaPay QR Code</Text>
            </View>
            <Text className="text-[11px] text-gray-500 mb-3">
              Customers scan this QR code to pay you at drop-off if they choose InstaPay QR instead of cash. Tap Edit above to upload or change it.
            </Text>
            {driverQrUrl ? (
              <Pressable
                onPress={() => setExpandedQrModal({ uri: driverQrUrl })}
                accessibilityRole="button"
                accessibilityLabel="Enlarge my InstaPay QR code"
                className="items-center py-2.5 bg-gray-50 rounded-xl border border-gray-200 gap-1.5 active:opacity-90 cursor-pointer"
              >
                <Image
                  source={{ uri: driverQrUrl }}
                  className="w-40 h-40 rounded-lg bg-white"
                  resizeMode="contain"
                />
                <View className="flex-row items-center gap-1">
                  <Ionicons name="expand-outline" size={13} color="#1D4ED8" />
                  <Text className="text-[11px] font-bold text-blue-700">Tap QR to enlarge</Text>
                </View>
              </Pressable>
            ) : (
              <View className="py-4 px-3 items-center bg-gray-50 border border-dashed border-gray-200 rounded-xl">
                <Text className="text-xs font-semibold text-gray-600">No InstaPay QR uploaded yet</Text>
              </View>
            )}
          </View>

          {/* Real Rating & Compliments Card (Zero Fake 5.0 Fallback) */}
          <View className="bg-white rounded-2xl p-4 border border-gray-200 mb-4">
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-sm font-bold text-gray-900">Rating</Text>
              {loadingRatings ? (
                <ActivityIndicator size="small" color="#EA5410" />
              ) : (
                <View className="flex-row items-center gap-1">
                  <Ionicons
                    name={hasRatings ? "star" : "star-outline"}
                    size={13}
                    color={hasRatings ? "#EA5410" : "#9CA3AF"}
                  />
                  <Text className="text-xs font-bold text-gray-900">
                    {hasRatings
                      ? `${riderRatingSummary!.averageRating.toFixed(1)} (${riderRatingSummary!.totalReviews})`
                      : "No ratings yet"}
                  </Text>
                </View>
              )}
            </View>

            {complimentEntries.length > 0 ? (
              <View className="flex-row flex-wrap gap-3">
                {complimentEntries.map(([comp, count]) => (
                  <View key={comp} className="flex-row items-center gap-1">
                    <Text className="text-xs font-semibold text-gray-800">{comp}</Text>
                    <Text className="text-[11px] font-bold text-[#EA5410]">{count}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text className="text-xs text-gray-500">No compliments yet.</Text>
            )}
          </View>

          {/* Contact Support (profile entry; notifications carry case outcomes) */}
          <Pressable
            onPress={() => setShowContactSupport(true)}
            accessibilityRole="button"
            accessibilityLabel="Contact Support"
            className="bg-white active:bg-orange-50 border border-gray-200 py-3 rounded-xl items-center flex-row justify-center gap-2 cursor-pointer mb-2.5"
          >
            <FontAwesome6 name="headset" size={15} color="#EA5410" />
            <Text className="text-gray-800 font-bold text-xs">Contact Support</Text>
          </Pressable>

          {/* Sign Out Button */}
          <Pressable
            onPress={handleSignOutRider}
            disabled={signingOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out of rider account"
            className="bg-red-50 active:bg-red-100 border border-red-200 py-3 rounded-xl items-center flex-row justify-center gap-2 cursor-pointer"
          >
            {signingOut ? (
              <ActivityIndicator size="small" color="#DC2626" />
            ) : (
              <Ionicons name="log-out-outline" size={16} color="#DC2626" />
            )}
            <Text className="text-red-700 font-bold text-xs">Sign Out of Rider Account</Text>
          </Pressable>
        </ScrollView>
      )}

      <ContactSupportSheet
        visible={showContactSupport}
        onClose={() => setShowContactSupport(false)}
        scope="rider"
      />

      {/* COD HANDSHAKE VERIFICATION MODAL */}
      <Modal
        visible={showHandshakeModal && !showFullTracker}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowHandshakeModal(false)}
      >
        <View className="flex-1 justify-end bg-black/55">
          <View className="w-full max-w-xl self-center bg-white rounded-t-3xl p-5 max-h-[85%]">
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-full bg-orange-50 border border-orange-200 items-center justify-center">
                  <Ionicons name="lock-closed-outline" size={16} color="#EA5410" />
                </View>
                <View>
                  <Text className="text-sm font-black text-gray-900">Verify Delivery</Text>
                  <Text className="text-xs text-gray-500">Order #MFF-{activeJob?.id}</Text>
                </View>
              </View>
              <Pressable
                onPress={() => setShowHandshakeModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
              <Text className="text-xs text-gray-600 mb-3">
                Ask <Text className="font-bold text-gray-900">{activeJob?.customerName}</Text> for
                their 4-digit delivery PIN.
              </Text>

              <View className="mb-4">
                <Text className="text-xs font-bold text-gray-700 mb-1.5 text-center">
                  4-Digit PIN
                </Text>
                <TextInput
                  value={handshakePin}
                  onChangeText={(val) => setHandshakePin(val.replace(/[^0-9]/g, "").slice(0, 4))}
                  placeholder="0000"
                  keyboardType="number-pad"
                  maxLength={4}
                  className="bg-gray-50 text-center font-mono font-black text-2xl py-3 rounded-xl border border-gray-300 text-gray-900 tracking-widest"
                  placeholderTextColor="#9CA3AF"
                />
              </View>

              {/* Proof of Delivery Photo */}
              <View className="mb-4 bg-gray-50 p-3.5 rounded-xl border border-gray-200">
                <View className="flex-row items-center justify-between mb-2">
                  <View className="flex-row items-center gap-1.5">
                    <Ionicons name="camera-outline" size={15} color="#EA5410" />
                    <Text className="text-xs font-bold text-gray-900">Delivery Photo *</Text>
                  </View>
                  <Text className={`text-[11px] font-semibold ${podImageUri ? "text-emerald-700" : "text-[#EA5410]"}`}>
                    {podImageUri ? "Attached" : "Required"}
                  </Text>
                </View>

                {podImageUri ? (
                  <View className="flex-row items-center gap-3">
                    <Image
                      source={{ uri: podImageUri }}
                      className="w-14 h-14 rounded-lg bg-gray-200"
                      resizeMode="cover"
                    />
                    <View className="flex-1">
                      <Text className="text-xs font-bold text-emerald-700">Photo ready</Text>
                      <Pressable
                        onPress={handlePickPodPhoto}
                        className="mt-1.5 self-start py-1 px-2.5 bg-white border border-gray-200 rounded-lg active:bg-gray-100 cursor-pointer"
                      >
                        <Text className="text-[11px] font-bold text-gray-700">Retake</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <View className="gap-1.5">
                    <Pressable
                      onPress={handlePickPodPhoto}
                      className="w-full py-2.5 bg-white border border-dashed border-gray-300 rounded-xl items-center flex-row justify-center gap-1.5 active:bg-gray-100 cursor-pointer"
                    >
                      <Ionicons name="camera-outline" size={16} color="#EA5410" />
                      <Text className="text-xs font-bold text-gray-800">Take Delivery Photo</Text>
                    </Pressable>
                    <Text className="text-[11px] text-gray-500 text-center">
                      Take a live photo at drop-off. Saved gallery uploads are not allowed.
                    </Text>
                  </View>
                )}
              </View>

              {/* Payment Method (Cash vs InstaPay QR) */}
              <View className="mb-4">{renderHandoffPaymentSection(activeJob?.codAmount)}</View>

              <Pressable
                onPress={handleVerifyHandshakeAndComplete}
                disabled={uploadingPod}
                className="w-full py-3.5 bg-[#EA5410] active:bg-[#D04508] rounded-xl items-center mb-3 cursor-pointer"
              >
                <Text className="text-white font-bold text-xs">
                  {uploadingPod ? "Completing..." : "Complete Delivery"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setShowHandshakeModal(false);
                  setPodImageUri(null);
                }}
                className="py-2 items-center cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-500">Cancel</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* COD REMITTANCE MODAL (Clean White/Gray + Fixed Scrollable Sections) */}
      <Modal
        visible={showSettlementModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowSettlementModal(false)}
      >
        <View className="flex-1 justify-end bg-black/55">
          <View
            className="w-full max-w-xl self-center bg-white rounded-t-3xl px-5 pt-5 max-h-[88%]"
            style={{ paddingBottom: insets.bottom > 0 ? insets.bottom + 8 : 16 }}
          >
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-full bg-orange-50 border border-orange-200 items-center justify-center">
                  <Ionicons name="receipt-outline" size={16} color="#EA5410" />
                </View>
                <View>
                  <Text className="text-sm font-black text-gray-900">Store Remittance</Text>
                  <Text className="text-[11px] text-gray-500">Total collected and store balances</Text>
                </View>
              </View>
              <Pressable
                onPress={() => setShowSettlementModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView className="mt-4" showsVerticalScrollIndicator={false}>
              {/* 2x2 Clean Financial Summary */}
              <View className="flex-row gap-2 mb-2">
                <View className="flex-1 bg-gray-50 border border-gray-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-semibold text-gray-500">Total Amount Collected</Text>
                  <Text className="text-base font-black text-gray-900 mt-0.5 tabular-nums">
                    ₱{(settlementData?.totalCashCollected || 0).toFixed(2)}
                  </Text>
                </View>
                <View className="flex-1 bg-gray-50 border border-gray-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-semibold text-gray-500">Rider Fees</Text>
                  <Text className="text-base font-black text-emerald-700 mt-0.5 tabular-nums">
                    ₱{(settlementData?.totalRiderFeesEarned || 0).toFixed(2)}
                  </Text>
                </View>
              </View>

              <View className="flex-row gap-2 mb-3">
                <View className="flex-1 bg-gray-50 border border-gray-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-semibold text-gray-500">Remitted</Text>
                  <Text className="text-base font-black text-blue-700 mt-0.5 tabular-nums">
                    ₱{(settlementData?.totalRemitted || 0).toFixed(2)}
                  </Text>
                </View>
                <View className="flex-1 bg-gray-50 border border-gray-200 p-3 rounded-xl">
                  <Text className="text-[10px] font-semibold text-gray-500">Remittance Due</Text>
                  <Text
                    className={`text-base font-black mt-0.5 tabular-nums ${
                      pendingRemittance > 0 ? "text-[#EA5410]" : "text-emerald-700"
                    }`}
                  >
                    ₱{pendingRemittance.toFixed(2)}
                  </Text>
                </View>
              </View>

              <View className="bg-gray-50 border border-gray-200 p-3 rounded-xl mb-4 flex-row items-start gap-2">
                <Ionicons name="information-circle-outline" size={16} color="#6B7280" />
                <Text className="text-[11px] text-gray-600 flex-1 leading-4">
                  Keep 100% of delivery fees. Remit each store's share via Cash at Store or Store
                  InstaPay QR for confirmation.
                </Text>
              </View>

              {/* Fixed-Height Store Breakdown */}
              <Text className="text-xs font-bold text-gray-900 mb-2">By Store</Text>
              <View style={{ height: 170 }} className="mb-4">
                {!settlementData || settlementData.byStore.length === 0 ? (
                  <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center">
                    <Text className="text-xs text-gray-500">No deliveries yet.</Text>
                  </View>
                ) : (
                  <ScrollView
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={true}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {settlementData.byStore.map((store) => {
                      const dueMs = store.earliestDueAt ? Date.parse(store.earliestDueAt) : NaN;
                      const isOverdue =
                        !store.isFullySettled &&
                        store.pendingAmount > 0 &&
                        Number.isFinite(dueMs) &&
                        nowTick > dueMs;
                      const dueLabel = formatRemittanceDeadline(store.earliestDueAt);
                      return (
                      <View
                        key={store.storeId}
                        className={`p-3 rounded-xl border ${
                          isOverdue
                            ? "bg-red-50/70 border-red-300"
                            : "bg-gray-50 border-gray-200"
                        }`}
                      >
                        <View className="flex-row justify-between items-center mb-1 gap-2">
                          <Text className="text-xs font-bold text-gray-900 flex-1" numberOfLines={1}>
                            {store.storeName}
                          </Text>
                          <View className="flex-row items-center gap-1">
                            {isOverdue ? (
                              <Ionicons name="warning" size={11} color="#DC2626" />
                            ) : null}
                            <Text
                              className={`text-[10px] font-bold ${
                                store.isFullySettled
                                  ? "text-emerald-700"
                                  : isOverdue
                                    ? "text-red-700"
                                    : "text-[#EA5410]"
                              }`}
                            >
                              {store.isFullySettled
                                ? "Settled"
                                : `${isOverdue ? "OVERDUE · " : "Due "}₱${store.pendingAmount.toFixed(2)}`}
                            </Text>
                          </View>
                        </View>
                        <View className="flex-row items-center justify-between gap-2">
                          <View className="flex-1 min-w-0">
                            <Text className="text-[11px] text-gray-500">
                              {store.orderCount} {store.orderCount === 1 ? "trip" : "trips"} · Store Share ₱
                              {store.totalFoodSubtotal.toFixed(2)}
                            </Text>
                            {!store.isFullySettled && dueLabel ? (
                              <Text
                                className={`text-[10px] font-semibold mt-0.5 ${
                                  isOverdue ? "text-red-700" : "text-gray-600"
                                }`}
                              >
                                {isOverdue ? `Overdue · Was due ${dueLabel}` : `Due by ${dueLabel}`}
                                {store.pendingOrderIds.length > 1
                                  ? ` (earliest of ${store.pendingOrderIds.length} orders)`
                                  : ""}
                              </Text>
                            ) : null}
                            {store.pendingAmount > 0 && store.hasSubmittedRemittance ? (
                              <Text className="text-[10px] font-semibold text-blue-700 mt-0.5" numberOfLines={1}>
                                {store.submittedMethod === "instapay_qr"
                                  ? `InstaPay QR submitted${store.submittedReference ? ` · Ref #${store.submittedReference}` : ""}`
                                  : "Cash remittance marked · Waiting for store"}
                              </Text>
                            ) : store.pendingAmount > 0 && store.storeRemitRevisionNote ? (
                              <Text className="text-[10px] font-semibold text-amber-700 mt-0.5">
                                Store requested resubmission: {store.storeRemitRevisionNote}
                              </Text>
                            ) : null}
                          </View>
                          {store.pendingAmount > 0 ? (
                            <Pressable
                              onPress={() => {
                                setRemitStoreTarget(store);
                                setRemitStoreMethod(store.storeInstapayQrUrl ? "instapay_qr" : "cash");
                                setRemitStoreReference(store.submittedReference || "");
                              }}
                              accessibilityRole="button"
                              className={`px-2.5 py-1.5 rounded-lg active:opacity-90 cursor-pointer shrink-0 ${
                                isOverdue ? "bg-red-600" : "bg-[#EA5410]"
                              }`}
                            >
                              <Text className="text-[11px] font-bold text-white">
                                {store.hasSubmittedRemittance ? "Update Remit" : "Remit"}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                      );
                    })}
                  </ScrollView>
                )}
              </View>

              {/* Fixed-Height Delivered Orders Log */}
              <Text className="text-xs font-bold text-gray-900 mb-2">
                Delivered Orders ({settlementData?.orders.length || 0})
              </Text>
              <View style={{ height: 180 }} className="mb-4">
                {!settlementData || settlementData.orders.length === 0 ? (
                  <View className="flex-1 bg-gray-50 border border-gray-200 rounded-xl items-center justify-center">
                    <Text className="text-xs text-gray-500">No delivered orders yet.</Text>
                  </View>
                ) : (
                  <ScrollView
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={true}
                    contentContainerStyle={{ gap: 8 }}
                  >
                    {settlementData.orders.map((ord) => (
                      <View
                        key={ord.orderId}
                        className="bg-gray-50 border border-gray-200 p-3 rounded-xl"
                      >
                        <View className="flex-row justify-between items-center mb-1">
                          <Text className="text-xs font-bold text-gray-900">#{ord.orderNumber}</Text>
                          <Text
                            className={`text-[10px] font-bold ${
                              ord.isRemitted ? "text-emerald-700" : "text-[#EA5410]"
                            }`}
                          >
                            {ord.isRemitted ? "Remitted" : "Due"}
                          </Text>
                        </View>
                        <Text className="text-[11px] text-gray-600 mb-1" numberOfLines={1}>
                          {ord.storeName} · {ord.customerName}
                        </Text>
                        <View className="flex-row justify-between pt-1 border-t border-gray-200 flex-wrap gap-1">
                          <Text className="text-[10px] text-gray-500">
                            Cash: ₱{ord.total.toFixed(2)}
                          </Text>
                          <Text className="text-[10px] font-bold text-emerald-700">
                            Kept: +₱{ord.deliveryFee.toFixed(2)}
                          </Text>
                          <Text className="text-[10px] font-bold text-gray-800">
                            Store: ₱{ord.subtotal.toFixed(2)}
                          </Text>
                          <Text className="text-[10px] font-bold text-[#007DFE]">
                            Service Fee: ₱{(ord.platformFee ?? 0).toFixed(2)}
                          </Text>
                        </View>
                      </View>
                    ))}
                  </ScrollView>
                )}
              </View>
            </ScrollView>

            <View className="pt-3 border-t border-gray-100">
              <Pressable
                onPress={() => setShowSettlementModal(false)}
                className="w-full py-3 bg-gray-100 active:bg-gray-200 rounded-xl items-center cursor-pointer"
              >
                <Text className="text-gray-800 font-bold text-xs">Close</Text>
              </Pressable>
            </View>
          </View>
          {remitStoreTarget ? (
            <View
              style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 100 }}
              className="bg-black/60 items-center justify-center p-4"
            >
              {renderRemitStoreCard()}
            </View>
          ) : null}
        </View>
      </Modal>

      {/* SUPPORT REPORT MODAL (store issue / fee non-payment) */}
      <Modal
        visible={supportModal !== null}
        transparent={true}
        animationType="slide"
        onRequestClose={closeSupportModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
        >
        <View className="flex-1 justify-end bg-black/55">
          <View
            className="w-full max-w-xl self-center bg-white rounded-t-3xl px-5 pt-5 max-h-[88%]"
            style={{
              paddingBottom:
                (insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 24 : 12) + 16,
            }}
          >
            <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
              <View>
                <Text className="text-sm font-black text-gray-900">
                  {supportModal?.kind === "store" ? "Report store issue to Support" : "Report non-payment to Support"}
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  The Support Team reviews the two accounts. The Support Team then makes a decision.
                </Text>
              </View>
              <Pressable
                onPress={closeSupportModal}
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={18} color="#4B5563" />
              </Pressable>
            </View>

            <ScrollView
              ref={supportScrollRef}
              className="mt-4"
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {supportModal?.kind === "store" ? (
                <View className="mb-4">
                  <Text className="text-xs font-bold text-gray-800 mb-1.5">What happened at the store?</Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {STORE_SUPPORT_REASONS.map((reason) => {
                      const selected = supportReason === reason;
                      return (
                        <Pressable
                          key={reason}
                          onPress={() => setSupportReason(reason)}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          className={`px-2.5 py-1.5 rounded-lg border ${
                            selected
                              ? "bg-orange-50 border-orange-300 cursor-pointer"
                              : "bg-white border-gray-200 active:bg-gray-50 cursor-pointer"
                          }`}
                        >
                          <Text className={`text-[11px] font-semibold ${selected ? "text-[#EA5410]" : "text-gray-700"}`}>
                            {reason}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <Text className="text-xs font-bold text-gray-800 mb-1.5">Details for the Support Team</Text>
              <TextInput
                value={supportDetails}
                onChangeText={setSupportDetails}
                onFocus={() =>
                  setTimeout(() => supportScrollRef.current?.scrollToEnd({ animated: true }), 80)
                }
                placeholder="Describe the event. Use a minimum of 10 characters."
                placeholderTextColor="#9CA3AF"
                multiline
                numberOfLines={4}
                className="w-full bg-gray-50 border border-gray-200 rounded-xl p-3 text-xs text-gray-800 min-h-[96px]"
                textAlignVertical="top"
              />
              <Text className="text-[10px] text-gray-400 mt-1">
                {supportDetails.trim().length}/1000 characters · Your report is private. The other side sees only the decision for that side.
              </Text>
            </ScrollView>

            <View className="pt-3 border-t border-gray-100 flex-row gap-2">
              <Pressable
                onPress={closeSupportModal}
                className="flex-1 py-3 bg-gray-100 active:bg-gray-200 rounded-xl items-center cursor-pointer"
              >
                <Text className="text-gray-800 font-bold text-xs">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={submittingSupport}
                onPress={() => void handleSubmitSupportModal()}
                className={`flex-1 py-3 rounded-xl items-center flex-row justify-center gap-1.5 ${
                  submittingSupport ? "bg-gray-300" : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
                }`}
              >
                <Ionicons name="send-outline" size={14} color="#FFFFFF" />
                <Text className="text-xs font-bold text-white">
                  {submittingSupport ? "Sending..." : "Send to Support"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* PERSISTENT COURIER BOTTOM NAVIGATION BAR */}
      <View
        className="bg-white border-t border-gray-200"
        style={{
          paddingTop: 6,
          paddingBottom: insets.bottom > 0 ? insets.bottom + 4 : 8,
        }}
      >
        <View className="w-full max-w-3xl self-center flex-row justify-around items-center px-4">
          <Pressable
            onPress={() => setActiveTab("deliveries")}
            accessibilityRole="tab"
            accessibilityLabel="Deliveries Tab"
            className="flex-1 items-center py-0.5 cursor-pointer"
          >
            <View
              ref={deliveriesTabRef}
              collapsable={false}
              style={{
                position: "relative",
                alignItems: "center",
                justifyContent: "center",
                width: 54,
                height: 30,
                borderRadius: 999,
                overflow: "hidden",
                backgroundColor: activeTab === "deliveries" ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={activeTab === "deliveries" ? "bicycle" : "bicycle-outline"}
                size={20}
                color={activeTab === "deliveries" ? "#EA5410" : "#98A2B3"}
              />
              {(activeJob || openQueueJobs.length > 0) && (
                <View className="absolute top-0.5 right-1.5 w-2 h-2 bg-[#EA5410] rounded-full" />
              )}
            </View>
            <Text
              className={`text-[11px] mt-0.5 ${
                activeTab === "deliveries"
                  ? "font-bold text-[#EA5410]"
                  : "font-semibold text-[#98A2B3]"
              }`}
            >
              Deliveries
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setActiveTab("orders")}
            accessibilityRole="tab"
            accessibilityLabel="Orders Tab"
            className="flex-1 items-center py-0.5 cursor-pointer"
          >
            <View
              ref={ordersTabRef}
              collapsable={false}
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 54,
                height: 30,
                borderRadius: 999,
                overflow: "hidden",
                backgroundColor: activeTab === "orders" ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={activeTab === "orders" ? "receipt" : "receipt-outline"}
                size={20}
                color={activeTab === "orders" ? "#EA5410" : "#98A2B3"}
              />
            </View>
            <Text
              className={`text-[11px] mt-0.5 ${
                activeTab === "orders"
                  ? "font-bold text-[#EA5410]"
                  : "font-semibold text-[#98A2B3]"
              }`}
            >
              Orders
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setActiveTab("earnings")}
            accessibilityRole="tab"
            accessibilityLabel="Earnings Tab"
            className="flex-1 items-center py-0.5 cursor-pointer"
          >
            <View
              ref={earningsTabRef}
              collapsable={false}
              style={{
                position: "relative",
                alignItems: "center",
                justifyContent: "center",
                width: 54,
                height: 30,
                borderRadius: 999,
                overflow: "hidden",
                backgroundColor: activeTab === "earnings" ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={activeTab === "earnings" ? "wallet" : "wallet-outline"}
                size={20}
                color={activeTab === "earnings" ? "#EA5410" : "#98A2B3"}
              />
              {pendingRemittance > 0 && (
                <View className="absolute top-0.5 right-1.5 w-2 h-2 bg-[#EA5410] rounded-full" />
              )}
            </View>
            <Text
              className={`text-[11px] mt-0.5 ${
                activeTab === "earnings"
                  ? "font-bold text-[#EA5410]"
                  : "font-semibold text-[#98A2B3]"
              }`}
            >
              Earnings
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setActiveTab("profile")}
            accessibilityRole="tab"
            accessibilityLabel="Profile Tab"
            className="flex-1 items-center py-0.5 cursor-pointer"
          >
            <View
              ref={profileTabRef}
              collapsable={false}
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 54,
                height: 30,
                borderRadius: 999,
                overflow: "hidden",
                backgroundColor: activeTab === "profile" ? "#FEF1E8" : "transparent",
              }}
            >
              <Ionicons
                name={activeTab === "profile" ? "person-circle" : "person-circle-outline"}
                size={20}
                color={activeTab === "profile" ? "#EA5410" : "#98A2B3"}
              />
            </View>
            <Text
              className={`text-[11px] mt-0.5 ${
                activeTab === "profile"
                  ? "font-bold text-[#EA5410]"
                  : "font-semibold text-[#98A2B3]"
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

      {/* Rider Logout Success Floating Prompt (Centered, No Extra Button) */}
      <ActionSuccessModal
        visible={showLogoutSuccess}
        title="Signed Out"
        message="You signed out of your rider account."
        buttonLabel={null}
        autoCloseMs={1400}
        onClose={handleLogoutSuccessClose}
        centered
      />

      <DeliveryTrackerModal
        visible={showFullTracker && Boolean(activeJob?.rawOrder)}
        order={activeJob?.rawOrder || null}
        role="rider"
        liveRiderOverride={gpsBeaconEnabled ? riderGps : undefined}
        onClose={() => setShowFullTracker(false)}
        riderActions={renderRiderTrackerActions()}
        onContactAttempt={markContactAttempted}
        currentUserId={identity?.id || ""}
        currentUserName={identity?.profile?.display_name || "Rider"}
        recipientId={activeJob?.rawOrder?.customerId || activeJob?.customerId || null}
        initialChatMessages={latestCustomerMessage ? [latestCustomerMessage] : []}
        expandedQr={showFullTracker ? expandedQrModal : null}
        onCloseExpandedQr={() => setExpandedQrModal(null)}
      />

      <DeliveryTrackerModal
        visible={Boolean(routePreviewOrder)}
        order={routePreviewOrder}
        role="customer"
        forceStoreToCustomer
        onClose={() => setRoutePreviewOrder(null)}
        riderActions={
          routePreviewOrder ? (
            <Pressable
              onPress={() => {
                const matched = availableJobs.find(
                  (j) => j.rawOrderId === routePreviewOrder.id || String(j.id) === String(routePreviewOrder.id)
                );
                if (matched) {
                  requestAcceptJob(matched.id, true);
                }
              }}
              disabled={activeJobId !== null}
              accessibilityRole="button"
              accessibilityLabel={`Accept delivery for order ${routePreviewOrder.orderNumber || routePreviewOrder.id}`}
              className={`w-full py-3 rounded-xl flex-row items-center justify-center gap-2 ${
                activeJobId !== null
                  ? "bg-gray-200"
                  : "bg-[#EA5410] active:bg-[#D04508] cursor-pointer"
              }`}
            >
              <Ionicons
                name="checkmark-circle"
                size={16}
                color={activeJobId !== null ? "#6B7280" : "#FFFFFF"}
              />
              <Text
                className={`text-xs font-bold ${
                  activeJobId !== null ? "text-gray-500" : "text-white"
                }`}
              >
                {activeJobId !== null ? "Complete Active Order First" : "Accept Delivery"}
              </Text>
            </Pressable>
          ) : null
        }
      />

      <DeliveryTrackerModal
        visible={Boolean(historyTrackingOrder)}
        order={historyTrackingOrder}
        role="rider"
        onClose={() => setHistoryTrackingOrder(null)}
        currentUserId={identity?.id || ""}
        currentUserName={identity?.profile?.display_name || "Rider"}
        recipientId={historyTrackingOrder?.customerId || null}
      />

      <GuidedOnboardingTour
        visible={riderTourVisible}
        welcomeTitle={`Welcome to Mati FoodFinder${identity?.profile?.display_name ? `, ${identity.profile.display_name}` : ""}!`}
        welcomeSubtitle="Your courier application has been approved and your rider portal is ready. Here is what you can do:"
        highlights={RIDER_TOUR_HIGHLIGHTS}
        steps={RIDER_TOUR_STEPS}
        stepIndex={riderTourStep}
        targetRect={riderTourRect}
        onStartTour={() => setRiderTourStep(0)}
        onNext={() => setRiderTourStep((prev) => Math.min(RIDER_TOUR_STEPS.length - 1, prev + 1))}
        onPrev={() => setRiderTourStep((prev) => Math.max(0, prev - 1))}
        onFinish={handleFinishRiderTour}
      />

      <Modal
        visible={Boolean(remitStoreTarget) && !showSettlementModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setRemitStoreTarget(null);
          setEnlargeStoreRemitQr(false);
        }}
      >
        <View className="flex-1 bg-black/60 items-center justify-center p-4">
          {renderRemitStoreCard()}
        </View>
      </Modal>

      <RiderPlatformFeeModal
        visible={showPlatformFeeModal}
        riderId={identity.id}
        amountPesos={settlementData?.totalPlatformFeesPending || 0}
        unpaidOrderIds={(settlementData?.orders || [])
          .filter((o) => !o.platformFeeRemitted && (o.platformFee ?? 0) > 0)
          .map((o) => o.orderId)}
        onClose={() => setShowPlatformFeeModal(false)}
        onSubmitted={() => {
          setShowPlatformFeeModal(false);
          showSuccess(
            "Remittance Submitted",
            "System Admin will verify your InstaPay QR receipt."
          );
        }}
      />
      <Modal
        visible={Boolean(expandedQrModal) && !showFullTracker}
        transparent
        animationType="fade"
        onRequestClose={() => setExpandedQrModal(null)}
      >
        <View className="flex-1 bg-black/75 items-center justify-center p-5">
          <View className="w-full max-w-sm bg-white rounded-2xl p-5 items-center gap-3">
            <View className="w-full flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                <Ionicons name="qr-code-outline" size={18} color="#1D4ED8" />
                <Text className="text-sm font-black text-gray-900">
                  {expandedQrModal?.orderLabel
                    ? `InstaPay QR · ${expandedQrModal.orderLabel}`
                    : "My InstaPay QR Code"}
                </Text>
              </View>
              <Pressable
                onPress={() => setExpandedQrModal(null)}
                accessibilityRole="button"
                accessibilityLabel="Close enlarged QR"
                className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#374151" />
              </Pressable>
            </View>

            {expandedQrModal?.amountLabel ? (
              <View className="w-full bg-blue-50 border border-blue-200 rounded-xl py-2 px-3 items-center">
                <Text className="text-[11px] font-semibold text-blue-800">Amount to Pay</Text>
                <Text className="text-lg font-black text-blue-950 tabular-nums">
                  {expandedQrModal.amountLabel}
                </Text>
              </View>
            ) : null}

            {expandedQrModal?.uri ? (
              <View className="w-full items-center py-2 bg-white rounded-xl border border-gray-200">
                <Image
                  source={{ uri: expandedQrModal.uri }}
                  className="w-72 h-72 bg-white"
                  resizeMode="contain"
                />
              </View>
            ) : null}

            <Text className="text-[11px] text-gray-500 text-center">
              Ask the customer to scan this code, then confirm the payment in your e-wallet or bank app.
            </Text>

            <Pressable
              onPress={() => setExpandedQrModal(null)}
              accessibilityRole="button"
              className="w-full py-3 rounded-xl bg-gray-900 items-center cursor-pointer"
            >
              <Text className="text-xs font-bold text-white">Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <LiveCameraCaptureModal
        visible={showWebPodCamera}
        onCapture={(dataUri) => {
          setPodImageUri(dataUri);
          setShowWebPodCamera(false);
        }}
        onClose={() => setShowWebPodCamera(false)}
      />
    </SafeAreaView>
  );
}

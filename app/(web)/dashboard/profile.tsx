import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { toQR } from "toqr";
import { Link, useNavigation } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { saveQrPngToGallery } from "../../../lib/qr-gallery-save";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { subscribeMerchantTabRefresh } from "../../../lib/merchant-tab-refresh";
import {
  STORE_CHECKIN_QR_COOLDOWN_DAYS,
  fetchStoreById,
  fetchUserStoreId,
  generateStoreCheckInQr,
  getStoreQrCooldownInfo,
  updateStoreProfile,
} from "../../../services/catalog";
import {
  uploadStoreCoverPhoto,
  uploadStoreGalleryPhoto,
  uploadStoreInstapayQr,
  uploadStoreProfilePhoto,
} from "../../../services/storage";
import {
  ImageUploadDropzone,
  type SelectedMerchantImageAsset,
} from "../../../components/merchant/ImageUploadDropzone";
import { filterPhoneInput, sanitizePhoneNumber } from "../../../lib/phone";
import { BarangayAutofillInput } from "../../../components/ui/BarangayAutofillInput";
import StoreMapPicker from "../../../components/auth/StoreMapPicker";
import { isStoreCurrentlyOpen, MATI_CITY_HALL_COORDS } from "../../../lib/geo-serviceability";
import {
  MAX_TABLE_CAPACITY,
  MIN_TABLE_CAPACITY,
  filterTableCapacityInput,
  validateTableCapacityInput,
} from "../../../lib/merchant-ops";
import {
  computeStoreDetailedRatingSummary,
  fetchStoreDetailedRatingSummary,
  fetchStoreReviews,
  type StoreDetailedRatingSummary,
  type StoreReviewItem,
} from "../../../services/reviews";
import { StoreReviewsSection } from "../../../components/merchant/StoreReviewsSection";
import { refreshSupportCaseWarnings } from "../../../services/support-cases";
import { ContactSupportSheet } from "../../../components/support/ContactSupportSheet";
import {
  getSubscriptionTierDefinition,
  normalizeSubscriptionTier,
} from "../../../lib/subscription-tiers";
import {
  emitMerchantNavigateTab,
  subscribeToStoreSubscriptionChanges,
} from "../../../lib/merchant-subscription-sync";
import {
  DEFAULT_CLOSE_TIME,
  DEFAULT_OPEN_TIME,
  STORE_BARANGAY_OPTIONS,
  STORE_OPERATING_TIME_OPTIONS,
  buildOperatingHoursString,
  filterDescriptionInput,
  findClosestMatiBarangay,
  filterStoreNameInput,
  getBarangayDefaultCoordinates,
} from "../../../services/merchant-registration";
import {
  MAX_STORE_MEDIA_IMAGE_BYTES,
  type StoreProfileFieldErrors,
  resolveMerchantImageMimeType,
  validateMerchantImageFile,
  validateStoreProfileForm,
} from "../../../lib/merchant-validation";
import type { StoreSubscriptionTier } from "../../../types/restaurant";

const defaultStoreCover = require("../../../assets/restaurant_default_cover_2.png");

function normalizeStoredTimeSlot(raw: string): string {
  const trimmed = raw.trim().toUpperCase().replace(/\s+/g, " ");
  const parts = trimmed.match(/^(0?[1-9]|1[0-2]):([0-5]\d)\s*(AM|PM)$/);
  if (!parts) return raw.trim();
  const padded = `${parts[1].padStart(2, "0")}:${parts[2]} ${parts[3]}`;
  return STORE_OPERATING_TIME_OPTIONS.includes(padded) ? padded : raw.trim();
}

type StoreProfileSnapshot = {
  storeName: string;
  description: string;
  barangay: string;
  addressText: string;
  latitude: number;
  longitude: number;
  isOpen24Hours: boolean;
  openTime: string;
  closeTime: string;
  phone: string;
  deliveryEnabled: boolean;
  tableCapacity: number;
  reservationsEnabled: boolean;
  vouchersEnabled: boolean;
  noShowFoodPolicy: "dispose_after_photo" | "driver_keeps_small_orders";
  logoUrl: string | null;
  coverImageUrl: string | null;
  storeInstapayQrUrl: string | null;
  galleryUrls: string[];
};

export default function StoreProfile() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess, showPrompt } = usePrompt();
  const navigation = useNavigation();
  const [storeId, setStoreId] = useState<string | null>(null);
  const [showContactSupport, setShowContactSupport] = useState(false);

  // Overdue-case warnings are notification-only: refresh them lazily here.
  useEffect(() => {
    if (storeId) {
      void refreshSupportCaseWarnings("merchant");
    }
  }, [storeId]);
  const [profileRefreshNonce, setProfileRefreshNonce] = useState(0);
  const [isEditing, setIsEditing] = useState(false);
  const [savedSnapshot, setSavedSnapshot] = useState<StoreProfileSnapshot | null>(null);

  const [storeName, setStoreName] = useState("");
  const [description, setDescription] = useState("");
  const [barangay, setBarangay] = useState<string>(() =>
    findClosestMatiBarangay(
      MATI_CITY_HALL_COORDS.latitude,
      MATI_CITY_HALL_COORDS.longitude
    )
  );
  const [addressText, setAddressText] = useState("");
  const [latitude, setLatitude] = useState<number>(MATI_CITY_HALL_COORDS.latitude);
  const [longitude, setLongitude] = useState<number>(MATI_CITY_HALL_COORDS.longitude);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [checkinQrToken, setCheckinQrToken] = useState<string | null>(null);
  const [checkinQrGeneratedAt, setCheckinQrGeneratedAt] = useState<string | null>(null);
  const [generatingQr, setGeneratingQr] = useState(false);
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [tableCapacity, setTableCapacity] = useState<number>(8);
  const [tableCapacityInput, setTableCapacityInput] = useState<string>("8");
  const [tableCapacityError, setTableCapacityError] = useState<string | null>(null);
  const [savingCapacity, setSavingCapacity] = useState(false);
  const [reservationsEnabled, setReservationsEnabled] = useState<boolean>(true);
  const [vouchersEnabled, setVouchersEnabled] = useState<boolean>(false);
  const [noShowFoodPolicy, setNoShowFoodPolicy] =
    useState<"dispose_after_photo" | "driver_keeps_small_orders">("dispose_after_photo");
  const [subscriptionTier, setSubscriptionTier] = useState<StoreSubscriptionTier>("basic");
  const [galleryUrls, setGalleryUrls] = useState<string[]>([]);
  const [selectedGalleryIndices, setSelectedGalleryIndices] = useState<number[]>([]);
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [galleryPreviewIndex, setGalleryPreviewIndex] = useState<number | null>(null);
  const [isStoreOpen, setIsStoreOpen] = useState(true);
  const [isTemporarilyOffline, setIsTemporarilyOffline] = useState(false);
  const [isGracePeriod, setIsGracePeriod] = useState(false);
  const [barangayPickerVisible, setBarangayPickerVisible] = useState(false);
  const [isOpen24Hours, setIsOpen24Hours] = useState(false);
  const [openTime, setOpenTime] = useState(DEFAULT_OPEN_TIME);
  const [closeTime, setCloseTime] = useState(DEFAULT_CLOSE_TIME);
  const [timePickerTarget, setTimePickerTarget] = useState<"open" | "close" | null>(null);
  const [phone, setPhone] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [coverImageUrl, setCoverImageUrl] = useState<string | null>(null);
  const [storeInstapayQrUrl, setStoreInstapayQrUrl] = useState<string | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [uploadingStoreQr, setUploadingStoreQr] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<StoreProfileFieldErrors & { addressText?: string }>({});
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reviews, setReviews] = useState<StoreReviewItem[]>([]);
  const [detailedRating, setDetailedRating] = useState<StoreDetailedRatingSummary>(() =>
    computeStoreDetailedRatingSummary([])
  );
  const capacitySaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isCurrentlyOpen = useMemo(() => {
    if (isTemporarilyOffline || !isStoreOpen) return false;
    const hoursStr = buildOperatingHoursString({ isOpen24Hours, openTime, closeTime });
    return isStoreCurrentlyOpen(hoursStr).isOpen;
  }, [isTemporarilyOffline, isStoreOpen, isOpen24Hours, openTime, closeTime]);

  useEffect(() => {
    let active = true;
    if (!identity?.id) {
      setLoading(false);
      return;
    }

    fetchUserStoreId(identity.id)
      .then((id) => {
        if (!active) return;
        if (id) {
          setStoreId(id);
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [identity?.id]);

  useEffect(() => {
    if (!storeId) return;
    let active = true;
    setLoading(true);

    Promise.all([
      fetchStoreById(storeId),
      fetchStoreReviews(storeId).catch(() => []),
      fetchStoreDetailedRatingSummary(storeId).catch(() =>
        computeStoreDetailedRatingSummary([])
      ),
    ])
      .then(([store, reviewsData, ratingSummary]) => {
        if (!active) return;
        setReviews(reviewsData);
        setDetailedRating(ratingSummary);
        if (store) {
          const nextName = filterStoreNameInput(store.name);
          const nextDescription = filterDescriptionInput(store.description);
          const nextPhone = store.phone ? filterPhoneInput(store.phone) : "";
          const nextLogoUrl = store.logo_url || store.logoUrl || null;
          const nextCoverUrl = store.cover_image_url || store.imageUrl || null;
          const nextStoreQrUrl = store.store_instapay_qr_url ?? null;
          const nextBarangay =
            store.barangay && STORE_BARANGAY_OPTIONS.includes(store.barangay as any)
              ? store.barangay
              : STORE_BARANGAY_OPTIONS[0];
          const nextAddressText = store.address || "";
          const fallbackCoords = getBarangayDefaultCoordinates(nextBarangay);
          const nextLat =
            typeof store.latitude === "number" &&
            typeof store.longitude === "number" &&
            Number.isFinite(store.latitude) &&
            Number.isFinite(store.longitude)
              ? store.latitude
              : fallbackCoords.latitude;
          const nextLng =
            typeof store.latitude === "number" &&
            typeof store.longitude === "number" &&
            Number.isFinite(store.latitude) &&
            Number.isFinite(store.longitude)
              ? store.longitude
              : fallbackCoords.longitude;
          const nextDeliveryEnabled = Boolean(store.deliveryEnabled);
          const nextTableCapacity =
            typeof (store as any).table_capacity === "number"
              ? (store as any).table_capacity
              : typeof store.tableCapacity === "number"
                ? store.tableCapacity
                : 8;
          const nextReservationsEnabled =
            typeof (store as any).reservations_enabled === "boolean"
              ? (store as any).reservations_enabled
              : typeof store.reservationsEnabled === "boolean"
                ? store.reservationsEnabled
                : true;
          const nextVouchersEnabled = Boolean(
            (store as any).vouchers_enabled ?? store.vouchersEnabled ?? false
          );
          const nextNoShowFoodPolicy: "dispose_after_photo" | "driver_keeps_small_orders" =
            ((store as any).no_show_food_policy ?? store.no_show_food_policy) ===
            "driver_keeps_small_orders"
              ? "driver_keeps_small_orders"
              : "dispose_after_photo";

          let nextIsOpen24Hours = false;
          let nextOpenTime = DEFAULT_OPEN_TIME;
          let nextCloseTime = DEFAULT_CLOSE_TIME;
          const hoursStr = (store.operating_hours || store.hours || "").trim();
          if (/open\s*24\s*hours/i.test(hoursStr)) {
            nextIsOpen24Hours = true;
          } else if (hoursStr) {
            const match = hoursStr.match(
              /^([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))\s*[-–]\s*([0-9]{1,2}:[0-9]{2}\s*(?:AM|PM))/i
            );
            if (match) {
              nextOpenTime = normalizeStoredTimeSlot(match[1]);
              nextCloseTime = normalizeStoredTimeSlot(match[2]);
            }
          }

          setStoreName(nextName);
          setDescription(nextDescription);
          if (nextPhone) setPhone(nextPhone);
          setLogoUrl(nextLogoUrl);
          setCoverImageUrl(nextCoverUrl);
          setStoreInstapayQrUrl(nextStoreQrUrl);
          const nextGalleryUrls = Array.isArray(store.gallery_urls) ? store.gallery_urls : [];
          setGalleryUrls(nextGalleryUrls);
          setBarangay(nextBarangay);
          setAddressText(nextAddressText);
          setLatitude(nextLat);
          setLongitude(nextLng);
          setDeliveryEnabled(nextDeliveryEnabled);
          setTableCapacity(nextTableCapacity);
          setTableCapacityInput(String(nextTableCapacity));
          setReservationsEnabled(nextReservationsEnabled);
          setVouchersEnabled(nextVouchersEnabled);
          setNoShowFoodPolicy(nextNoShowFoodPolicy);
          if (store.subscription_tier) {
            setSubscriptionTier((store.subscription_tier || "basic") as StoreSubscriptionTier);
          }
          setIsStoreOpen(Boolean(store.isOpen));
          setIsTemporarilyOffline(Boolean(store.isTemporarilyOffline));
          setIsGracePeriod(Boolean(store.isGracePeriod));
          setCheckinQrToken(store.checkin_qr_token ?? null);
          setCheckinQrGeneratedAt(store.checkin_qr_generated_at ?? null);
          setIsOpen24Hours(nextIsOpen24Hours);
          setOpenTime(nextOpenTime);
          setCloseTime(nextCloseTime);

          setSavedSnapshot({
            storeName: nextName,
            description: nextDescription,
            barangay: nextBarangay,
            addressText: nextAddressText,
            latitude: nextLat,
            longitude: nextLng,
            isOpen24Hours: nextIsOpen24Hours,
            openTime: nextOpenTime,
            closeTime: nextCloseTime,
            phone: nextPhone,
            deliveryEnabled: nextDeliveryEnabled,
            tableCapacity: nextTableCapacity,
            reservationsEnabled: nextReservationsEnabled,
            vouchersEnabled: nextVouchersEnabled,
            noShowFoodPolicy: nextNoShowFoodPolicy,
            logoUrl: nextLogoUrl,
            coverImageUrl: nextCoverUrl,
            storeInstapayQrUrl: nextStoreQrUrl,
            galleryUrls: nextGalleryUrls,
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [storeId, profileRefreshNonce]);

  useEffect(() => {
    return subscribeMerchantTabRefresh("profile", () => {
      setProfileRefreshNonce((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    if (!storeId) return;
    return subscribeToStoreSubscriptionChanges(storeId, (update) => {
      setSubscriptionTier(normalizeSubscriptionTier(update.subscriptionTier));
      if (update.subscriptionStatus === "active" || update.subscriptionStatus === "trialing") {
        setIsTemporarilyOffline(false);
        setIsGracePeriod(false);
      }
      void fetchStoreById(storeId)
        .then((fresh) => {
          if (fresh) {
            setSubscriptionTier(normalizeSubscriptionTier(fresh.subscription_tier));
            setIsTemporarilyOffline(Boolean(fresh.isTemporarilyOffline));
            setIsGracePeriod(Boolean(fresh.isGracePeriod));
          }
        })
        .catch(() => {});
    });
  }, [storeId]);

  const handleUploadAsset = async (
    target: "logo" | "cover",
    asset: SelectedMerchantImageAsset
  ) => {
    if (!storeId) return;
    const isLogo = target === "logo";
    setFieldErrors((prev) => ({
      ...prev,
      [target]: undefined,
    }));

    if (isLogo) setUploadingLogo(true);
    else setUploadingCover(true);

    try {
      const uploader = isLogo ? uploadStoreProfilePhoto : uploadStoreCoverPhoto;
      const res = await uploader(asset.blobOrUri, storeId, {
        mimeType: asset.mimeType || "image/jpeg",
        base64: asset.base64,
      });
      if (res.publicUrl) {
        if (isLogo) setLogoUrl(res.publicUrl);
        else setCoverImageUrl(res.publicUrl);
        showSuccess(
          isLogo ? "Logo Uploaded" : "Cover Uploaded",
          "Click Save Store Changes to publish your updated photo."
        );
      } else {
        const msg = `Failed to upload ${isLogo ? "profile" : "cover"} photo: ${res.error || "Unknown error"}`;
        setFieldErrors((prev) => ({ ...prev, [target]: msg }));
        showError("Upload Failed", msg);
      }
    } catch (err: any) {
      const msg = `Failed to upload ${isLogo ? "profile" : "cover"} photo: ${err?.message || "Unknown error"}`;
      setFieldErrors((prev) => ({ ...prev, [target]: msg }));
      showError("Upload Failed", msg);
    } finally {
      if (isLogo) setUploadingLogo(false);
      else setUploadingCover(false);
      if (
        asset.isObjectUrl &&
        asset.previewUri &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(asset.previewUri);
      }
    }
  };

  const coverDropRef = useRef<View | null>(null);
  const logoDropRef = useRef<View | null>(null);
  const [isDraggingCover, setIsDraggingCover] = useState(false);
  const [isDraggingLogo, setIsDraggingLogo] = useState(false);

  const pickImageForTarget = async (target: "logo" | "cover") => {
    if (loading || !storeId) return;
    if (target === "logo" && uploadingLogo) return;
    if (target === "cover" && uploadingCover) return;

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp";
      input.onchange = (e: Event) => {
        const file = (e.target as HTMLInputElement | null)?.files?.[0];
        if (!file) return;
        const mimeType = resolveMerchantImageMimeType({
          mimeType: file.type,
          fileName: file.name,
        });
        const validationError = validateMerchantImageFile(
          { mimeType, fileName: file.name, sizeBytes: file.size },
          MAX_STORE_MEDIA_IMAGE_BYTES
        );
        if (validationError) {
          setFieldErrors((prev) => ({ ...prev, [target]: validationError }));
          showError("Invalid Image", validationError);
          return;
        }
        const previewUri = typeof URL !== "undefined" ? URL.createObjectURL(file) : "";
        void handleUploadAsset(target, {
          blobOrUri: file,
          previewUri,
          fileName: file.name,
          mimeType: mimeType || "image/jpeg",
          sizeBytes: file.size,
          isObjectUrl: Boolean(previewUri),
        });
      };
      input.click();
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showError("Permission Required", "Allow photo library access to select an image.");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      const mimeType = resolveMerchantImageMimeType({
        mimeType: picked.mimeType,
        fileName: picked.fileName,
      });
      const validationError = validateMerchantImageFile(
        {
          mimeType: mimeType || "image/jpeg",
          fileName: picked.fileName,
          sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
        },
        MAX_STORE_MEDIA_IMAGE_BYTES
      );
      if (validationError) {
        setFieldErrors((prev) => ({ ...prev, [target]: validationError }));
        showError("Invalid Image", validationError);
        return;
      }
      void handleUploadAsset(target, {
        blobOrUri: picked.uri,
        previewUri: picked.uri,
        fileName: picked.fileName || `${target}.jpg`,
        mimeType: mimeType || "image/jpeg",
        sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
      });
    } catch (err: any) {
      showError("Image Error", err?.message || "Failed to pick image.");
    }
  };

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const coverNode = coverDropRef.current as unknown as HTMLElement | null;
    const logoNode = logoDropRef.current as unknown as HTMLElement | null;

    const setupDrop = (
      node: HTMLElement | null,
      target: "cover" | "logo",
      setDragging: (v: boolean) => void
    ) => {
      if (!node || typeof node.addEventListener !== "function") return () => {};

      const handleDragOver = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        setDragging(true);
      };

      const handleDragLeave = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
      };

      const handleDrop = (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragging(false);
        const file = e.dataTransfer?.files?.[0];
        if (!file) return;
        const mimeType = resolveMerchantImageMimeType({
          mimeType: file.type,
          fileName: file.name,
        });
        const err = validateMerchantImageFile(
          { mimeType, fileName: file.name, sizeBytes: file.size },
          MAX_STORE_MEDIA_IMAGE_BYTES
        );
        if (err) {
          setFieldErrors((prev) => ({ ...prev, [target]: err }));
          showError("Invalid Image", err);
          return;
        }
        const previewUri = typeof URL !== "undefined" ? URL.createObjectURL(file) : "";
        void handleUploadAsset(target, {
          blobOrUri: file,
          previewUri,
          fileName: file.name,
          mimeType: mimeType || "image/jpeg",
          sizeBytes: file.size,
          isObjectUrl: Boolean(previewUri),
        });
      };

      node.addEventListener("dragover", handleDragOver);
      node.addEventListener("dragleave", handleDragLeave);
      node.addEventListener("drop", handleDrop);

      return () => {
        node.removeEventListener("dragover", handleDragOver);
        node.removeEventListener("dragleave", handleDragLeave);
        node.removeEventListener("drop", handleDrop);
      };
    };

    const cleanupCover = setupDrop(coverNode, "cover", setIsDraggingCover);
    const cleanupLogo = setupDrop(logoNode, "logo", setIsDraggingLogo);

    return () => {
      cleanupCover();
      cleanupLogo();
    };
  }, [storeId, uploadingCover, uploadingLogo]);

  const persistTableCapacityLive = (nextValue: number) => {
    if (!storeId) return;
    if (capacitySaveTimerRef.current) {
      clearTimeout(capacitySaveTimerRef.current);
    }
    capacitySaveTimerRef.current = setTimeout(async () => {
      setSavingCapacity(true);
      try {
        await updateStoreProfile(storeId, { table_capacity: nextValue });
      } finally {
        setSavingCapacity(false);
      }
    }, 450);
  };

  const handleTableCapacityTextChange = (raw: string) => {
    const cleaned = filterTableCapacityInput(raw).replace(/^0+/, "");
    if (!cleaned) {
      setTableCapacityInput("");
      setTableCapacityError(`Enter between ${MIN_TABLE_CAPACITY} and ${MAX_TABLE_CAPACITY} tables.`);
      return;
    }

    const numeric = Number.parseInt(cleaned, 10);
    if (Number.isFinite(numeric) && numeric > MAX_TABLE_CAPACITY) {
      setTableCapacityInput(String(MAX_TABLE_CAPACITY));
      setTableCapacity(MAX_TABLE_CAPACITY);
      setTableCapacityError(`Maximum capacity is ${MAX_TABLE_CAPACITY} tables.`);
      persistTableCapacityLive(MAX_TABLE_CAPACITY);
      return;
    }

    setTableCapacityInput(cleaned);
    const validation = validateTableCapacityInput(cleaned);
    if (validation.value === null) {
      setTableCapacityError(validation.error);
      return;
    }
    setTableCapacityError(null);
    setTableCapacity(validation.value);
  };

  const handleTableCapacityBlur = () => {
    const validation = validateTableCapacityInput(tableCapacityInput);
    if (validation.value === null) {
      setTableCapacityInput(String(tableCapacity));
    }
    setTableCapacityError(null);
  };

  const handleStepTableCapacity = (delta: number) => {
    const next = Math.min(MAX_TABLE_CAPACITY, Math.max(MIN_TABLE_CAPACITY, tableCapacity + delta));
    setTableCapacity(next);
    setTableCapacityInput(String(next));
    setTableCapacityError(null);
  };

  const hasUnsavedChanges = useMemo(() => {
    if (!savedSnapshot) return false;
    return (
      storeName !== savedSnapshot.storeName ||
      description !== savedSnapshot.description ||
      barangay !== savedSnapshot.barangay ||
      addressText !== savedSnapshot.addressText ||
      Math.abs(latitude - savedSnapshot.latitude) >= 0.000001 ||
      Math.abs(longitude - savedSnapshot.longitude) >= 0.000001 ||
      isOpen24Hours !== savedSnapshot.isOpen24Hours ||
      openTime !== savedSnapshot.openTime ||
      closeTime !== savedSnapshot.closeTime ||
      phone !== savedSnapshot.phone ||
      deliveryEnabled !== savedSnapshot.deliveryEnabled ||
      tableCapacity !== savedSnapshot.tableCapacity ||
      reservationsEnabled !== savedSnapshot.reservationsEnabled ||
      vouchersEnabled !== savedSnapshot.vouchersEnabled ||
      logoUrl !== savedSnapshot.logoUrl ||
      coverImageUrl !== savedSnapshot.coverImageUrl ||
      storeInstapayQrUrl !== savedSnapshot.storeInstapayQrUrl ||
      galleryUrls.length !== savedSnapshot.galleryUrls.length ||
      galleryUrls.some((url, idx) => url !== savedSnapshot.galleryUrls[idx])
    );
  }, [
    savedSnapshot,
    storeName,
    description,
    barangay,
    addressText,
    latitude,
    longitude,
    isOpen24Hours,
    openTime,
    closeTime,
    phone,
    deliveryEnabled,
    tableCapacity,
    reservationsEnabled,
    vouchersEnabled,
    logoUrl,
    coverImageUrl,
    storeInstapayQrUrl,
    galleryUrls,
  ]);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    if (!isEditing || !hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [isEditing, hasUnsavedChanges]);

  useEffect(() => {
    const unsubscribe = (navigation as any)?.addListener?.("beforeRemove", (e: any) => {
      if (!isEditing || !hasUnsavedChanges) return;
      e.preventDefault();
      showPrompt({
        title: "Unsaved Changes",
        message: "You have unsaved store profile or gallery changes. Leave without saving?",
        actionLabel: "Leave Page",
        onAction: () => {
          (navigation as any)?.dispatch?.(e.data.action);
        },
      });
    });
    return () => {
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [navigation, isEditing, hasUnsavedChanges, showPrompt]);

  const handleCancelEdit = () => {
    if (savedSnapshot) {
      setStoreName(savedSnapshot.storeName);
      setDescription(savedSnapshot.description);
      setBarangay(savedSnapshot.barangay);
      setAddressText(savedSnapshot.addressText);
      setLatitude(savedSnapshot.latitude);
      setLongitude(savedSnapshot.longitude);
      setIsOpen24Hours(savedSnapshot.isOpen24Hours);
      setOpenTime(savedSnapshot.openTime);
      setCloseTime(savedSnapshot.closeTime);
      setPhone(savedSnapshot.phone);
      setDeliveryEnabled(savedSnapshot.deliveryEnabled);
      setTableCapacity(savedSnapshot.tableCapacity);
      setTableCapacityInput(String(savedSnapshot.tableCapacity));
      setReservationsEnabled(savedSnapshot.reservationsEnabled);
      setVouchersEnabled(savedSnapshot.vouchersEnabled);
      setNoShowFoodPolicy(savedSnapshot.noShowFoodPolicy);
      setLogoUrl(savedSnapshot.logoUrl);
      setCoverImageUrl(savedSnapshot.coverImageUrl);
      setStoreInstapayQrUrl(savedSnapshot.storeInstapayQrUrl);
      setGalleryUrls(savedSnapshot.galleryUrls);
    }
    setFieldErrors({});
    setTableCapacityError(null);
    setMapError(null);
    setMapNotice(null);
    setSelectedGalleryIndices([]);
    setIsEditing(false);
  };

  const effectiveGalleryTier = isTemporarilyOffline
    ? "basic"
    : normalizeSubscriptionTier(subscriptionTier);
  const galleryLimit =
    getSubscriptionTierDefinition(effectiveGalleryTier).maxGalleryPhotos ?? 3;

  const handleSelectGalleryAsset = async (asset: SelectedMerchantImageAsset) => {
    if (!storeId || !isEditing) return;
    if (galleryUrls.length >= galleryLimit) {
      showError(
        "Gallery Limit Reached",
        `Your current plan allows up to ${galleryLimit} gallery photos. Upgrade your plan in Billing & Plans to add more.`
      );
      return;
    }

    setUploadingGallery(true);
    try {
      const uploadRes = await uploadStoreGalleryPhoto(asset.blobOrUri, storeId, {
        mimeType: asset.mimeType || "image/jpeg",
        base64: asset.base64,
      });
      if (!uploadRes.publicUrl) {
        showError("Upload Failed", uploadRes.error || "Could not upload gallery photo.");
        return;
      }
      setGalleryUrls((prev) => {
        if (prev.length >= galleryLimit) return prev;
        return [...prev, uploadRes.publicUrl!];
      });
    } catch (err: unknown) {
      showError(
        "Upload Error",
        err instanceof Error ? err.message : "Could not upload gallery photo."
      );
    } finally {
      setUploadingGallery(false);
    }
  };

  const handlePickGalleryPhoto = async () => {
    if (!storeId || uploadingGallery || !isEditing) return;
    const remainingSlots = galleryLimit - galleryUrls.length;
    if (remainingSlots <= 0) {
      showError(
        "Gallery Limit Reached",
        `Your current plan allows up to ${galleryLimit} gallery photos. Upgrade your plan in Billing & Plans to add more.`
      );
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showError("Permission Needed", "Allow photo library access to upload gallery photos.");
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: remainingSlots,
        quality: 0.85,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const assetsToUpload = result.assets.slice(0, remainingSlots);
      setUploadingGallery(true);

      const uploadedUrls: string[] = [];
      for (const asset of assetsToUpload) {
        const uploadRes = await uploadStoreGalleryPhoto(asset.uri, storeId, {
          mimeType: asset.mimeType || "image/jpeg",
          base64: asset.base64 ?? undefined,
        });
        if (uploadRes.publicUrl) {
          uploadedUrls.push(uploadRes.publicUrl);
        }
      }

      if (uploadedUrls.length === 0) {
        showError("Upload Failed", "Could not upload selected gallery photos.");
        return;
      }

      const nextUrls = [...galleryUrls, ...uploadedUrls].slice(0, galleryLimit);
      setGalleryUrls(nextUrls);
      showSuccess(
        "Photos Ready to Save",
        `Staged ${uploadedUrls.length} photo${uploadedUrls.length === 1 ? "" : "s"}. Click Save Changes below to publish.`
      );
    } catch (err: unknown) {
      showError(
        "Upload Error",
        err instanceof Error ? err.message : "Could not upload gallery photos."
      );
    } finally {
      setUploadingGallery(false);
    }
  };

  const handleToggleSelectGalleryPhoto = (idx: number) => {
    setSelectedGalleryIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const handleRemoveSelectedGalleryPhotos = () => {
    if (!storeId || uploadingGallery || !isEditing || selectedGalleryIndices.length === 0) return;
    const selectedSet = new Set(selectedGalleryIndices);
    const nextUrls = galleryUrls.filter((_, idx) => !selectedSet.has(idx));
    setGalleryUrls(nextUrls);
    setSelectedGalleryIndices([]);
    setGalleryPreviewIndex(null);
  };

  const handleRemoveGalleryPhoto = (indexToRemove: number) => {
    if (!storeId || uploadingGallery || !isEditing) return;
    const nextUrls = galleryUrls.filter((_, idx) => idx !== indexToRemove);
    setGalleryUrls(nextUrls);
    setSelectedGalleryIndices((prev) =>
      prev.filter((i) => i !== indexToRemove).map((i) => (i > indexToRemove ? i - 1 : i))
    );
    if (galleryPreviewIndex === indexToRemove) {
      setGalleryPreviewIndex(null);
    }
  };

  const handleSave = async () => {
    if (!storeId) return;

    const capacityValidation = validateTableCapacityInput(tableCapacityInput);
    if (capacityValidation.value === null) {
      setTableCapacityError(capacityValidation.error);
      showError("Invalid Table Capacity", capacityValidation.error || "Enter a valid number of tables.");
      return;
    }

    const errors = validateStoreProfileForm({
      storeName,
      description,
      isOpen24Hours,
      openTime,
      closeTime,
      phone,
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      showError("Review Form", "Please fix the highlighted store profile fields before saving.");
      return;
    }

    setFieldErrors({});
    setTableCapacityError(null);
    setSaving(true);
    const cleanPhone = sanitizePhoneNumber(phone);
    const operating_hours = buildOperatingHoursString({
      isOpen24Hours,
      openTime,
      closeTime,
    });

    const res = await updateStoreProfile(storeId, {
      name: filterStoreNameInput(storeName).trim(),
      description: filterDescriptionInput(description).trim(),
      public_phone: cleanPhone,
      address_text: addressText.trim() || undefined,
      barangay,
      delivery_enabled: deliveryEnabled,
      operating_hours,
      logo_url: logoUrl ?? null,
      cover_image_url: coverImageUrl ?? null,
      store_instapay_qr_url: storeInstapayQrUrl ?? null,
      gallery_urls: galleryUrls,
      table_capacity: capacityValidation.value,
      reservations_enabled: reservationsEnabled,
      vouchers_enabled: vouchersEnabled,
      no_show_food_policy: noShowFoodPolicy,
      latitude,
      longitude,
    });
    setSaving(false);

    if (res.success) {
      const nextSnapshot: StoreProfileSnapshot = {
        storeName: filterStoreNameInput(storeName).trim(),
        description: filterDescriptionInput(description).trim(),
        barangay,
        addressText: addressText.trim(),
        latitude,
        longitude,
        isOpen24Hours,
        openTime,
        closeTime,
        phone: cleanPhone,
        deliveryEnabled,
        tableCapacity: capacityValidation.value,
        reservationsEnabled,
        vouchersEnabled,
        noShowFoodPolicy,
        logoUrl,
        coverImageUrl,
        storeInstapayQrUrl,
        galleryUrls: [...galleryUrls],
      };
      setStoreName(nextSnapshot.storeName);
      setDescription(nextSnapshot.description);
      setAddressText(nextSnapshot.addressText);
      setPhone(nextSnapshot.phone);
      setTableCapacity(nextSnapshot.tableCapacity);
      setTableCapacityInput(String(nextSnapshot.tableCapacity));
      setSavedSnapshot(nextSnapshot);
      setIsEditing(false);
      setMapNotice(null);
      showSuccess("Profile Saved", "Your store details and operating hours are updated.");
    } else {
      showError("Save Failed", res.error || "Could not save store changes.");
    }
  };

  return (
    <View className="flex-1 p-4 lg:p-6 w-full max-w-4xl self-center">
      {/* Header + Actions */}
      <View className="mb-4 flex-row items-center justify-between gap-3">
        <View className="flex-1 min-w-0">
          <Text className="text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            Store Profile
          </Text>
          <Text className="text-xs text-gray-500 mt-0.5">
            Update your storefront details, operating hours, location, and gallery.
          </Text>
        </View>
        {!loading && storeId ? (
          <View className="flex-row items-center gap-3 shrink-0">
            {isEditing ? (
              <View className="flex-row items-center gap-2 shrink-0">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel editing store profile"
                  onPress={handleCancelEdit}
                  disabled={saving}
                  className="px-3.5 py-2 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 flex-row items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Ionicons name="close-outline" size={15} color="#374151" />
                  <Text className="text-xs font-bold text-gray-700">Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Save store profile changes"
                  disabled={
                    !hasUnsavedChanges || saving || loading || uploadingLogo || uploadingCover || !storeId
                  }
                  onPress={handleSave}
                  className={`px-4 py-2 rounded-xl transition-colors flex-row items-center justify-center gap-1.5 shrink-0 ${
                    !hasUnsavedChanges || saving || loading || uploadingLogo || uploadingCover || !storeId
                      ? "bg-gray-200 cursor-not-allowed"
                      : "bg-[#EA5410] hover:bg-[#D04508] shadow-2xs cursor-pointer"
                  }`}
                >
                  {saving && <ActivityIndicator size="small" color="white" />}
                  <Text
                    className={`font-bold text-xs ${
                      !hasUnsavedChanges || saving || loading || uploadingLogo || uploadingCover || !storeId
                        ? "text-gray-400"
                        : "text-white"
                    }`}
                  >
                    {saving ? "Saving..." : "Save Changes"}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View className="items-end gap-1 shrink-0">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Edit store profile"
                  onPress={() => setIsEditing(true)}
                  className="px-3.5 py-2 rounded-xl bg-[#EA5410] hover:bg-[#D04508] flex-row items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                >
                  <Ionicons name="create-outline" size={15} color="white" />
                  <Text className="text-xs font-bold text-white">Edit Profile</Text>
                </Pressable>
                <Text className="text-[11px] text-gray-500">
                  Click to add gallery or edit store information
                </Text>
              </View>
            )}
          </View>
        ) : null}
      </View>

      <View className="bg-white rounded-2xl border border-gray-200 overflow-hidden mb-6">
        <View className="p-5">
          {/* Live Storefront Preview Card (Fixed cover clipping + solid white info area) */}
          <View className="mb-6 rounded-2xl overflow-hidden border border-gray-200 bg-white">
            {/* Cover Photo Banner */}
            <View
              ref={coverDropRef}
              style={{ height: 176, overflow: "hidden" }}
              className={`relative w-full bg-gray-100 ${
                isDraggingCover ? "border-2 border-dashed border-[#EA5410]" : ""
              }`}
            >
              {coverImageUrl ? (
                <>
                  <Image
                    source={{ uri: coverImageUrl }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="cover"
                  />
                  <View className="absolute inset-0 bg-black/25" />
                </>
              ) : (
                <Image
                  source={defaultStoreCover}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                />
              )}

              {/* Status badge at top-right (Matches customer store view pill format) */}
              <View className="absolute top-3 right-3">
                <View className="bg-white/95 backdrop-blur-md px-3 py-1 rounded-full shadow-md border border-white/60">
                  <Text
                    className={`text-[10px] font-black uppercase tracking-wider ${
                      isTemporarilyOffline
                        ? "text-rose-700"
                        : isGracePeriod
                          ? "text-amber-700"
                          : isCurrentlyOpen
                            ? "text-emerald-700"
                            : "text-rose-700"
                    }`}
                  >
                    {isTemporarilyOffline
                      ? "Offline"
                      : isGracePeriod
                        ? "Grace Period"
                        : isCurrentlyOpen
                          ? "Open Now"
                          : "Closed now"}
                  </Text>
                </View>
              </View>

              {isDraggingCover && (
                <View className="absolute inset-0 bg-black/60 items-center justify-center">
                  <Ionicons name="cloud-upload" size={24} color="#EA5410" />
                  <Text className="text-white text-xs font-bold mt-1">Drop cover photo</Text>
                </View>
              )}

              {/* Cover Photo Action Buttons (Edit Mode Only) */}
              {isEditing ? (
                <View className="absolute bottom-3 right-3 flex-row items-center gap-2">
                  <Pressable
                    onPress={() => pickImageForTarget("cover")}
                    disabled={uploadingCover || loading || !storeId}
                    className="bg-black/70 hover:bg-black/85 px-3 py-1.5 rounded-lg border border-white/25 flex-row items-center gap-1.5 cursor-pointer"
                    accessibilityLabel="Store Cover Photo (Banner)"
                  >
                    {uploadingCover ? (
                      <ActivityIndicator size="small" color="#EA5410" />
                    ) : (
                      <Ionicons name="camera" size={13} color="white" />
                    )}
                    <Text className="text-xs font-semibold text-white">
                      {uploadingCover ? "Uploading..." : coverImageUrl ? "Change Cover" : "Upload Cover"}
                    </Text>
                  </Pressable>

                  {coverImageUrl && !uploadingCover ? (
                    <Pressable
                      onPress={() => setCoverImageUrl(null)}
                      disabled={loading || !storeId}
                      className="bg-black/70 hover:bg-rose-600 px-2.5 py-1.5 rounded-lg border border-white/25 flex-row items-center gap-1 cursor-pointer"
                    >
                      <Ionicons name="trash-outline" size={13} color="#fca5a5" />
                      <Text className="text-xs font-semibold text-rose-200">Remove</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* Solid White Profile Info Header */}
            <View className="bg-white px-5 py-4 border-t border-gray-100">
              <View className="flex-row items-center gap-4">
                {/* Profile Photo (Logo) */}
                <View className="shrink-0 items-center">
                  <View
                    ref={logoDropRef}
                    style={{ width: 72, height: 72, overflow: "hidden" }}
                    className="relative rounded-2xl bg-gray-100 border border-gray-200 items-center justify-center"
                  >
                    {logoUrl ? (
                      <Image
                        source={{ uri: logoUrl }}
                        style={{ width: "100%", height: "100%" }}
                        resizeMode="cover"
                      />
                    ) : (
                      <Ionicons name="storefront-outline" size={28} color="#9CA3AF" />
                    )}

                    {uploadingLogo ? (
                      <View className="absolute inset-0 bg-black/60 items-center justify-center">
                        <ActivityIndicator size="small" color="#EA5410" />
                      </View>
                    ) : isEditing ? (
                      <Pressable
                        onPress={() => pickImageForTarget("logo")}
                        disabled={uploadingLogo || loading || !storeId}
                        className="absolute bottom-1 right-1 bg-[#EA5410] hover:bg-[#c9450a] w-6 h-6 rounded-full border-2 border-white items-center justify-center cursor-pointer"
                        accessibilityLabel="Store Profile Photo (Logo)"
                      >
                        <Ionicons name="camera" size={11} color="white" />
                      </Pressable>
                    ) : null}
                  </View>

                  {isEditing ? (
                    <View className="flex-row items-center gap-1.5 mt-2">
                      <Pressable
                        onPress={() => pickImageForTarget("logo")}
                        disabled={uploadingLogo || loading || !storeId}
                        className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200 border border-gray-200 flex-row items-center gap-1 cursor-pointer"
                      >
                        <Ionicons name="camera-outline" size={10} color="#374151" />
                        <Text className="text-[10px] font-semibold text-gray-700">
                          {logoUrl ? "Edit" : "Upload"}
                        </Text>
                      </Pressable>
                      {logoUrl && !uploadingLogo ? (
                        <Pressable
                          onPress={() => setLogoUrl(null)}
                          disabled={loading || !storeId}
                          className="px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 border border-rose-200 flex-row items-center gap-1 cursor-pointer"
                        >
                          <Ionicons name="trash-outline" size={10} color="#e11d48" />
                          <Text className="text-[10px] font-semibold text-rose-600">Remove</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                {/* Store Name & Location on Clean White Surface */}
                <View className="flex-1 min-w-0">
                  <Text
                    className="text-lg font-bold text-gray-900 tracking-tight"
                    numberOfLines={1}
                  >
                    {storeName || "Your Store Name"}
                  </Text>
                  <View className="flex-row items-center flex-wrap gap-1.5 mt-1">
                    <View className="flex-row items-center gap-1">
                      <Ionicons name="location-sharp" size={13} color="#EA5410" />
                      <Text className="text-gray-700 text-xs font-semibold">
                        {barangay}, Mati City
                      </Text>
                    </View>
                    {addressText ? (
                      <View className="flex-row items-center gap-1.5">
                        <Text className="text-gray-300">·</Text>
                        <Text className="text-gray-500 text-xs" numberOfLines={1}>
                          {addressText}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            </View>
          </View>

          {/* Store Gallery Card */}
          <View className="mb-6 rounded-2xl border border-gray-200 bg-white p-4">
            <View className="flex-row flex-wrap items-center justify-between gap-2 mb-3">
              <View>
                <Text className="text-xs font-bold text-gray-900">
                  Store Gallery
                </Text>
                <Text className="text-[11px] text-gray-500 mt-0.5">
                  {galleryUrls.length} / {galleryLimit} photos used (
                  {isTemporarilyOffline
                    ? "Plan Expired · Basic Limit"
                    : `${effectiveGalleryTier.toUpperCase()} Plan`}
                  )
                </Text>
              </View>

              {isEditing && galleryUrls.length >= galleryLimit ? (
                <Link href="/(web)/dashboard/billing" asChild>
                  <Pressable className="px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 hover:bg-orange-100 cursor-pointer">
                    <Text className="text-[11px] font-bold text-[#EA5410]">
                      Upgrade for More
                    </Text>
                  </Pressable>
                </Link>
              ) : null}
            </View>

            {galleryUrls.length > galleryLimit ? (
              <View className="mb-3 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 flex-row items-center justify-between gap-2">
                <Text className="text-[11px] text-amber-900 flex-1 leading-4">
                  You have {galleryUrls.length} saved photos, but only the first {galleryLimit} are visible to customers on your current plan. Renew or upgrade to restore all photos, or remove extras.
                </Text>
                <Link href="/(web)/dashboard/billing" asChild>
                  <Pressable className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 shrink-0 cursor-pointer">
                    <Text className="text-[10px] font-bold text-white">Renew / Upgrade</Text>
                  </Pressable>
                </Link>
              </View>
            ) : null}

            {galleryUrls.length > 0 ? (
              <View className={`flex-row flex-wrap gap-2.5 ${isEditing && galleryUrls.length < galleryLimit ? "mb-3" : ""}`}>
                {galleryUrls.map((url, idx) => {
                  const isHiddenByPlan = idx >= galleryLimit;
                  return (
                    <View
                      key={`${url}-${idx}`}
                      style={{ width: 96, height: 96 }}
                      className={`relative rounded-xl overflow-hidden border bg-gray-100 ${
                        isHiddenByPlan
                          ? "border-amber-300 opacity-75"
                          : "border-gray-200"
                      }`}
                    >
                      <Pressable
                        onPress={() => setGalleryPreviewIndex(idx)}
                        className="w-full h-full cursor-pointer"
                      >
                        <Image
                          source={{ uri: url }}
                          style={{ width: "100%", height: "100%" }}
                          resizeMode="cover"
                        />
                      </Pressable>
                      {isHiddenByPlan ? (
                        <View className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-amber-600">
                          <Text className="text-[9px] font-bold text-white">Hidden</Text>
                        </View>
                      ) : null}
                      {isEditing ? (
                        <Pressable
                          onPress={() => handleRemoveGalleryPhoto(idx)}
                          disabled={uploadingGallery}
                          accessibilityLabel="Remove gallery photo"
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 items-center justify-center cursor-pointer"
                        >
                          <Ionicons name="close" size={12} color="white" />
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            ) : !isEditing ? (
              <View className="py-7 rounded-xl border border-dashed border-gray-200 bg-gray-50 items-center justify-center px-4">
                <Ionicons name="images-outline" size={24} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-1.5">
                  No gallery photos yet
                </Text>
                <Text className="text-[11px] text-gray-400 text-center mt-0.5">
                  Showcase your dishes, dining space, or storefront to customers visiting your profile.
                </Text>
              </View>
            ) : null}

            {isEditing && galleryUrls.length < galleryLimit ? (
              <ImageUploadDropzone
                title={galleryUrls.length > 0 ? "Add Gallery Photos" : "Upload Gallery Photos"}
                subtitle="Select one or multiple photos — customers can view all photos on your profile"
                previewUrl={null}
                variant="compact"
                multiple
                maxSizeBytes={MAX_STORE_MEDIA_IMAGE_BYTES}
                disabled={uploadingGallery || loading || !storeId}
                uploading={uploadingGallery}
                onSelectAsset={(asset) => void handleSelectGalleryAsset(asset)}
                onValidationError={(msg) => showError("Invalid Photo", msg)}
              />
            ) : null}
          </View>

          {loading ? (
            <View className="py-10 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-[11px] text-gray-400 mt-2">Loading store profile...</Text>
            </View>
          ) : !isEditing ? (
            <View className="gap-4">
              {/* Locked Store Details Summary */}
              <View className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 gap-3.5">
                <View className="flex-row items-center justify-between border-b border-gray-200/70 pb-2.5">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="storefront-outline" size={14} color="#EA5410" />
                    <Text className="text-xs font-bold text-gray-900">
                      Store Information
                    </Text>
                  </View>
                  <View className="px-2 py-0.5 rounded-md bg-white border border-gray-200 flex-row items-center gap-1">
                    <Ionicons name="lock-closed-outline" size={10} color="#6B7280" />
                    <Text className="text-[10px] font-semibold text-gray-500">Locked</Text>
                  </View>
                </View>

                <View>
                  <Text className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Store Name
                  </Text>
                  <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                    {storeName || "Not set"}
                  </Text>
                </View>

                <View>
                  <Text className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Description
                  </Text>
                  <Text className="text-xs text-gray-700 leading-relaxed mt-0.5">
                    {description || "No description provided yet."}
                  </Text>
                </View>

                <View className="flex-col md:flex-row gap-3 pt-1 border-t border-gray-200/60">
                  <View className="flex-1">
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                      Barangay & Address
                    </Text>
                    <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                      {barangay}, Mati City
                    </Text>
                    {addressText ? (
                      <Text className="text-[11px] text-gray-600 mt-0.5">
                        {addressText}
                      </Text>
                    ) : null}
                  </View>

                  <View className="flex-1">
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                      Operating Hours
                    </Text>
                    <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                      {isOpen24Hours ? "Open 24 Hours Daily" : `${openTime} - ${closeTime}`}
                    </Text>
                  </View>
                </View>

                <View className="pt-1 border-t border-gray-200/60">
                  <Text className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                    Official Contact Phone
                  </Text>
                  <Text className="text-xs font-semibold text-gray-900 mt-0.5">
                    {phone || "Not set"}
                  </Text>
                </View>
              </View>

              {/* View-Only Pinned Store Location Map (Zoom & Pan Only, Pin Locked) */}
              <View>
                <StoreMapPicker
                  latitude={latitude}
                  longitude={longitude}
                  onChange={() => {}}
                  height={280}
                  editable={false}
                />
              </View>

              {/* Locked Service Settings Summary */}
              <View className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 gap-3">
                <Text className="text-xs font-bold text-gray-900">
                  Fulfillment & Dining Services
                </Text>

                <View className="flex-row items-center justify-between py-1.5 border-t border-gray-200/60">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="bicycle-outline" size={14} color="#4B5563" />
                    <Text className="text-xs font-semibold text-gray-800">
                      Customer Delivery Orders
                    </Text>
                  </View>
                  <Text
                    className={`text-[11px] font-bold ${
                      deliveryEnabled ? "text-emerald-700" : "text-gray-600"
                    }`}
                  >
                    {deliveryEnabled ? "Active" : "Paused"}
                  </Text>
                </View>

                <View className="flex-row items-center justify-between py-1.5 border-t border-gray-200/60">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="calendar-outline" size={14} color="#4B5563" />
                    <View>
                      <Text className="text-xs font-semibold text-gray-800">
                        Table Bookings
                      </Text>
                      <Text className="text-[10px] text-gray-500">
                        {reservationsEnabled ? "Accepting booking requests" : "Paused"}
                      </Text>
                    </View>
                  </View>
                  <Text
                    className={`text-[11px] font-bold ${
                      reservationsEnabled ? "text-[#EA5410]" : "text-gray-600"
                    }`}
                  >
                    {reservationsEnabled ? "Accepting" : "Paused"}
                  </Text>
                </View>

                <View className="flex-row items-center justify-between py-1.5 border-t border-gray-200/60">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="pricetag-outline" size={14} color="#4B5563" />
                    <View>
                      <Text className="text-xs font-semibold text-gray-800">
                        Promo Vouchers (Opt-In)
                      </Text>
                      <Text className="text-[10px] text-gray-500">
                        {vouchersEnabled ? "Opted in to customer promo codes" : "Not participating"}
                      </Text>
                    </View>
                  </View>
                  <Text
                    className={`text-[11px] font-bold ${
                      vouchersEnabled ? "text-[#EA5410]" : "text-gray-600"
                    }`}
                  >
                    {vouchersEnabled ? "Opted In" : "Off"}
                  </Text>
                </View>
              </View>
            </View>
          ) : (
            <View className="gap-4">
              <View>
                <Text className="font-semibold text-[11px] text-gray-700 mb-1">Store Name *</Text>
                <TextInput
                  value={storeName}
                  onChangeText={(text) => {
                    setStoreName(filterStoreNameInput(text));
                    setFieldErrors((prev) => ({ ...prev, storeName: undefined }));
                  }}
                  maxLength={120}
                  placeholder="e.g. Baywalk Grilled Seafood"
                  placeholderTextColor="#9CA3AF"
                  className={`w-full border rounded-lg px-3 py-2 text-xs text-gray-900 outline-none ${
                    fieldErrors.storeName
                      ? "bg-rose-50/40 border-rose-400"
                      : "bg-gray-50 border-gray-200 focus:border-[#EA5410] focus:bg-white"
                  }`}
                />
                {fieldErrors.storeName ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.storeName}
                  </Text>
                ) : null}
              </View>

              <View>
                <View className="flex-row items-center justify-between mb-1">
                  <Text className="font-semibold text-[11px] text-gray-700">
                    Store Description *
                  </Text>
                  <Text className="text-[10px] text-gray-400 tabular-nums">
                    {description.length}/1000
                  </Text>
                </View>
                <TextInput
                  value={description}
                  onChangeText={(text) => {
                    setDescription(filterDescriptionInput(text));
                    setFieldErrors((prev) => ({ ...prev, description: undefined }));
                  }}
                  maxLength={1000}
                  multiline
                  numberOfLines={4}
                  placeholder="Tell customers what dishes or specialties your store is known for..."
                  placeholderTextColor="#9CA3AF"
                  className={`w-full border rounded-lg px-3 py-2.5 text-xs text-gray-900 outline-none ${
                    fieldErrors.description
                      ? "bg-rose-50/40 border-rose-400"
                      : "bg-gray-50 border-gray-200 focus:border-[#EA5410] focus:bg-white"
                  }`}
                  style={{
                    minHeight: 58,
                    height: 110,
                    textAlignVertical: "top",
                    ...(Platform.OS === "web"
                      ? ({ resize: "vertical", overflow: "auto" } as any)
                      : {}),
                  }}
                />
                {fieldErrors.description ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.description}
                  </Text>
                ) : null}
              </View>

              {/* Barangay Selector */}
              <View style={{ zIndex: 100 }}>
                <BarangayAutofillInput
                  value={barangay}
                  onSelectBarangay={(b) => {
                    setBarangay(b);
                    const coords = getBarangayDefaultCoordinates(b);
                    setLatitude(coords.latitude);
                    setLongitude(coords.longitude);
                    setMapError(null);
                    setMapNotice(`Pinned to center of Barangay ${b}. Click or drag pin to adjust.`);
                    setFieldErrors((prev) => ({ ...prev, barangay: undefined }));
                  }}
                  label="Mati City Barangay *"
                  placeholder="Type to search official Mati barangay..."
                  containerClassName="mb-1"
                />
              </View>

              {/* Street Address / Landmark */}
              <View>
                <Text className="font-semibold text-[11px] text-gray-700 mb-1">
                  Street Address / Landmark
                </Text>
                <TextInput
                  value={addressText}
                  onChangeText={(text) => setAddressText(text.slice(0, 200))}
                  maxLength={200}
                  placeholder="e.g. Rizal Extension, near Subangan Museum Grounds"
                  placeholderTextColor="#9CA3AF"
                  className="w-full border bg-gray-50 border-gray-200 focus:border-[#EA5410] focus:bg-white rounded-lg px-3 py-2 text-xs text-gray-900 outline-none"
                />
              </View>

              {/* Store Pinned Location (Interactive Live Map) */}
              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <View className="flex-1 pr-2">
                    <Text className="font-semibold text-[11px] text-gray-700">
                      Store Pinned Location *
                    </Text>
                    <Text className="text-[10px] text-gray-500 mt-0.5">
                      Click or drag the pin, or use current location to pinpoint your store.
                    </Text>
                  </View>
                </View>

                <StoreMapPicker
                  latitude={latitude}
                  longitude={longitude}
                  onChange={(lat, lng) => {
                    setLatitude(lat);
                    setLongitude(lng);
                    setBarangay(findClosestMatiBarangay(lat, lng));
                    setMapError(null);
                    setMapNotice(null);
                  }}
                  onError={(msg) => setMapError(msg)}
                  onClearError={() => setMapError(null)}
                  height={300}
                  editable={isEditing}
                />

                {mapNotice ? (
                  <View className="mt-2 px-3 py-2 rounded-lg bg-orange-50 border border-orange-200 flex-row items-center gap-1.5">
                    <Ionicons name="information-circle-outline" size={14} color="#EA5410" />
                    <Text className="text-[11px] text-[#B43C06] font-medium flex-1">
                      {mapNotice}
                    </Text>
                  </View>
                ) : null}

                {mapError ? (
                  <View className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 flex-row items-center gap-1.5">
                    <Ionicons name="alert-circle-outline" size={14} color="#e11d48" />
                    <Text className="text-[11px] text-rose-700 font-medium flex-1">
                      {mapError}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* Operating Hours (Curated Time Slots + Open 24 Hours) */}
              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <Text className="font-semibold text-[11px] text-gray-700">
                    Operating Hours *
                  </Text>
                  <Pressable
                    onPress={() => {
                      setIsOpen24Hours((prev) => !prev);
                      setFieldErrors((prev) => ({ ...prev, operatingHours: undefined }));
                    }}
                    className={`px-2.5 py-1 rounded-full border flex-row items-center gap-1.5 cursor-pointer ${
                      isOpen24Hours
                        ? "bg-emerald-50 border-emerald-200"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <Ionicons
                      name={isOpen24Hours ? "checkbox" : "square-outline"}
                      size={13}
                      color={isOpen24Hours ? "#059669" : "#6B7280"}
                    />
                    <Text
                      className={`text-[11px] font-semibold ${
                        isOpen24Hours ? "text-emerald-700" : "text-gray-600"
                      }`}
                    >
                      Open 24 Hours
                    </Text>
                  </Pressable>
                </View>

                {isOpen24Hours ? (
                  <View className="bg-emerald-50/60 border border-emerald-200 rounded-lg px-3 py-2 flex-row items-center gap-2">
                    <Ionicons name="time-outline" size={14} color="#059669" />
                    <Text className="text-xs font-semibold text-emerald-800">
                      Open 24 Hours Daily
                    </Text>
                  </View>
                ) : (
                  <View className="flex-col md:flex-row gap-3">
                    <View className="flex-1">
                      <Text className="text-[10px] font-semibold text-gray-500 uppercase mb-1">
                        Opening Time
                      </Text>
                      <Pressable
                        onPress={() => setTimePickerTarget("open")}
                        className={`w-full border rounded-lg px-3 py-2 flex-row items-center justify-between cursor-pointer ${
                          fieldErrors.operatingHours
                            ? "bg-rose-50/40 border-rose-400"
                            : "bg-gray-50 border-gray-200 hover:border-[#EA5410]"
                        }`}
                      >
                        <Text className="text-xs font-semibold text-gray-900">{openTime}</Text>
                        <Ionicons name="chevron-down" size={14} color="#6B7280" />
                      </Pressable>
                    </View>
                    <View className="flex-1">
                      <Text className="text-[10px] font-semibold text-gray-500 uppercase mb-1">
                        Closing Time
                      </Text>
                      <Pressable
                        onPress={() => setTimePickerTarget("close")}
                        className={`w-full border rounded-lg px-3 py-2 flex-row items-center justify-between cursor-pointer ${
                          fieldErrors.operatingHours
                            ? "bg-rose-50/40 border-rose-400"
                            : "bg-gray-50 border-gray-200 hover:border-[#EA5410]"
                        }`}
                      >
                        <Text className="text-xs font-semibold text-gray-900">{closeTime}</Text>
                        <Ionicons name="chevron-down" size={14} color="#6B7280" />
                      </Pressable>
                    </View>
                  </View>
                )}

                {fieldErrors.operatingHours ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.operatingHours}
                  </Text>
                ) : null}
              </View>

              <View>
                <Text className="font-semibold text-[11px] text-gray-700 mb-1">
                  Official Contact Phone *
                </Text>
                <TextInput
                  value={phone}
                  onChangeText={(text) => {
                    setPhone(filterPhoneInput(text));
                    setFieldErrors((prev) => ({ ...prev, phone: undefined }));
                  }}
                  maxLength={13}
                  keyboardType="phone-pad"
                  placeholder="0912 345 6789"
                  placeholderTextColor="#9CA3AF"
                  className={`w-full border rounded-lg px-3 py-2 text-xs text-gray-900 outline-none ${
                    fieldErrors.phone
                      ? "bg-rose-50/40 border-rose-400"
                      : "bg-gray-50 border-gray-200 focus:border-[#EA5410] focus:bg-white"
                  }`}
                />
                {fieldErrors.phone ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.phone}
                  </Text>
                ) : null}
              </View>

              {/* Delivery Configuration Card */}
              <View className="p-3.5 rounded-xl border border-gray-200 bg-gray-50 flex-col gap-2">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <View className="w-6 h-6 rounded-md bg-emerald-100 border border-emerald-300 items-center justify-center">
                      <Ionicons name="bicycle" size={13} color="#059669" />
                    </View>
                    <Text className="text-xs font-bold text-gray-900">
                      Customer Delivery Orders
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setDeliveryEnabled((prev) => !prev)}
                    accessibilityRole="switch"
                    accessibilityState={{ checked: deliveryEnabled }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                      deliveryEnabled ? "bg-emerald-500" : "bg-gray-300"
                    }`}
                  >
                    <View
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        deliveryEnabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </Pressable>
                </View>
                <Text className="text-[11px] text-gray-600 leading-relaxed">
                  {deliveryEnabled
                    ? "Delivery is ACTIVE. Diners across Mati City can place food delivery orders dispatched to independent riders."
                    : "Delivery is PAUSED. Diners can only place dine-in table reservations."}
                </Text>
              </View>

              {/* Table Bookings & Numerical Seating Capacity Card */}
              <View className="p-3.5 rounded-xl border border-gray-200 bg-gray-50 flex-col gap-3">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 items-center justify-center">
                      <Ionicons name="calendar-outline" size={14} color="#374151" />
                    </View>
                    <View>
                      <Text className="text-xs font-bold text-gray-900">
                        Table Bookings
                      </Text>
                      <Text className="text-[10px] text-gray-500">
                        {reservationsEnabled ? "Accepting customer table bookings" : "Paused (walk-ins only)"}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => setReservationsEnabled((prev) => !prev)}
                    accessibilityRole="switch"
                    accessibilityLabel="Toggle table bookings"
                    accessibilityState={{ checked: reservationsEnabled }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                      reservationsEnabled ? "bg-[#EA5410]" : "bg-gray-300"
                    }`}
                  >
                    <View
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        reservationsEnabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </Pressable>
                </View>
              </View>

              {/* Promo Vouchers Opt-In Card */}
              <View className="p-3.5 rounded-xl border border-gray-200 bg-gray-50 flex-col gap-2">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 items-center justify-center">
                      <Ionicons name="pricetag-outline" size={14} color="#374151" />
                    </View>
                    <View>
                      <Text className="text-xs font-bold text-gray-900">
                        Promo Vouchers (Opt-In)
                      </Text>
                      <Text className="text-[10px] text-gray-500">
                        {vouchersEnabled ? "Opted in to customer promo codes" : "Not participating"}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => setVouchersEnabled((prev) => !prev)}
                    accessibilityRole="switch"
                    accessibilityLabel="Toggle promo vouchers opt-in"
                    accessibilityState={{ checked: vouchersEnabled }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                      vouchersEnabled ? "bg-[#EA5410]" : "bg-gray-300"
                    }`}
                  >
                    <View
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        vouchersEnabled ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </Pressable>
                </View>
                <Text className="text-[11px] text-gray-600 leading-relaxed">
                  {vouchersEnabled
                    ? "Customers can apply promo codes (such as MATIFIRST or MATI50) at checkout. Voucher discounts are deducted from your store's food subtotal, while riders always keep 100% of the delivery fee (e.g., ₱130 food + ₱35 delivery − ₱50 MATI50 = ₱115 collected → ₱35 rider fee, ₱80 remitted to your store)."
                    : "When enabled, customers can apply promo codes at checkout. Voucher discounts are deducted from your food subtotal while riders keep 100% of the delivery fee."}
                </Text>
              </View>

              {/* No-Show Food Handling Card */}
              <View className="p-3.5 rounded-xl border border-gray-200 bg-gray-50 flex-col gap-2">
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2">
                    <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 items-center justify-center">
                      <Ionicons name="restaurant-outline" size={14} color="#374151" />
                    </View>
                    <View>
                      <Text className="text-xs font-bold text-gray-900">
                        No-show food handling
                      </Text>
                      <Text className="text-[10px] text-gray-500">
                        {noShowFoodPolicy === "driver_keeps_small_orders"
                          ? "The rider may keep a small returned order"
                          : "The rider disposes of the food after the sealed-bag photo"}
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() =>
                      setNoShowFoodPolicy((prev) =>
                        prev === "driver_keeps_small_orders"
                          ? "dispose_after_photo"
                          : "driver_keeps_small_orders"
                      )
                    }
                    accessibilityRole="switch"
                    accessibilityLabel="Toggle driver-keeps-small-orders no-show food policy"
                    accessibilityState={{ checked: noShowFoodPolicy === "driver_keeps_small_orders" }}
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer ${
                      noShowFoodPolicy === "driver_keeps_small_orders" ? "bg-[#EA5410]" : "bg-gray-300"
                    }`}
                  >
                    <View
                      className={`w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        noShowFoodPolicy === "driver_keeps_small_orders" ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </Pressable>
                </View>
                <Text className="text-[11px] text-gray-600 leading-relaxed">
                  {noShowFoodPolicy === "driver_keeps_small_orders"
                    ? "If a customer does not show up and the store is closed, the rider may keep the food instead of the cash trip fee. This is permitted only if the food total is not more than the delivery fee. For larger orders, the rider disposes of the food after the sealed-bag photo."
                    : "If a customer does not show up and the store is closed, the rider disposes of the food after the sealed-bag photo. The rider records the disposal in the app. You confirm the trip fee at the next opening."}
                </Text>
              </View>
            </View>
          )}

      {/* Store InstaPay QR Code (for Rider -> Store food remittance) */}
      {!loading && storeId ? (
        <View className="mt-6 pt-5 border-t border-gray-100">
          <View className="flex-row items-center gap-2 mb-1">
            <Ionicons name="qr-code-outline" size={16} color="#1D4ED8" />
            <Text className="text-xs font-bold text-gray-900">
              Store InstaPay QR Code (Optional)
            </Text>
          </View>
          <Text className="text-[11px] text-gray-500 mb-3 leading-4">
            Riders can scan this QR code to remit your food sales instead of paying cash at the counter.
          </Text>
          {isEditing ? (
            <ImageUploadDropzone
              title="Upload Store InstaPay QR Code"
              subtitle="PNG, JPG, or WebP up to 5MB"
              previewUrl={storeInstapayQrUrl}
              variant="compact"
              disabled={uploadingStoreQr}
              uploading={uploadingStoreQr}
              onSelectAsset={async (asset) => {
                if (!storeId) return;
                setUploadingStoreQr(true);
                try {
                  const res = await uploadStoreInstapayQr(asset.blobOrUri, storeId, {
                    mimeType: asset.mimeType || "image/jpeg",
                    base64: asset.base64,
                  });
                  if (res.publicUrl) {
                    setStoreInstapayQrUrl(res.publicUrl);
                    showSuccess(
                      "Store QR Uploaded",
                      "Click Save Changes to publish your Store InstaPay QR."
                    );
                  } else {
                    showError("Upload Failed", res.error || "Could not upload Store InstaPay QR.");
                  }
                } finally {
                  setUploadingStoreQr(false);
                }
              }}
              onRemoveAsset={() => setStoreInstapayQrUrl(null)}
              onValidationError={(msg) => showError("Store QR Error", msg)}
            />
          ) : storeInstapayQrUrl ? (
            <View className="bg-gray-50 border border-gray-200 rounded-xl p-4 items-center gap-2">
              <Image
                source={{ uri: storeInstapayQrUrl }}
                className="w-40 h-40 rounded-xl bg-white border border-gray-200"
                resizeMode="contain"
              />
              <Text className="text-[11px] text-gray-500">
                Click Edit at the top to change or remove your Store InstaPay QR.
              </Text>
            </View>
          ) : (
            <View className="bg-gray-50 border border-dashed border-gray-200 rounded-xl py-4 px-3 items-center">
              <Text className="text-xs font-semibold text-gray-600">
                No Store InstaPay QR uploaded yet
              </Text>
              <Text className="text-[11px] text-gray-400 mt-1">
                Click Edit at the top to upload one.
              </Text>
            </View>
          )}
        </View>
      ) : null}

      {/* Store Check-In QR Code (Once-per-month regeneration, linked to pinned map location) */}
      {!loading && storeId ? (
        (() => {
          const qrCooldown = getStoreQrCooldownInfo(checkinQrGeneratedAt);
          const qrPayload = checkinQrToken
            ? `mff://check-in?storeId=${encodeURIComponent(
                storeId
              )}&storeName=${encodeURIComponent(storeName || "Partner Store")}&token=${encodeURIComponent(
                checkinQrToken
              )}&lat=${latitude.toFixed(6)}&lng=${longitude.toFixed(6)}`
            : null;
          const qrModules = qrPayload ? toQR(qrPayload) : null;
          const qrDim = qrModules ? Math.round(Math.sqrt(qrModules.length)) : 0;
          const cellPx = qrDim > 0 ? Math.max(3, Math.floor(176 / qrDim)) : 4;

          const handleGenerateQr = async () => {
            if (!storeId || !qrCooldown.canGenerate || generatingQr) return;
            setGeneratingQr(true);
            const res = await generateStoreCheckInQr(storeId);
            setGeneratingQr(false);
            if (res.success && res.token && res.generatedAt) {
              setCheckinQrToken(res.token);
              setCheckinQrGeneratedAt(res.generatedAt);
              showSuccess(
                "Store QR Generated",
                `Your check-in QR is ready to print or save. Next regeneration unlocks in ${STORE_CHECKIN_QR_COOLDOWN_DAYS} days.`
              );
            } else {
              showError("QR Generation Locked", res.error || "Unable to generate Store QR.");
            }
          };

          const handleDownloadQr = async () => {
            if (!qrPayload || !qrModules || qrDim <= 0) return;
            const slugName = (storeName || "store")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/^-|-$/g, "");
            if (Platform.OS === "web" && typeof document !== "undefined") {
              try {
                const canvasSize = 520;
                const qrArea = 380;
                const margin = (canvasSize - qrArea) / 2;
                const cell = qrArea / qrDim;
                const canvas = document.createElement("canvas");
                canvas.width = canvasSize;
                canvas.height = canvasSize + 72;
                const ctx = canvas.getContext("2d");
                if (ctx) {
                  ctx.fillStyle = "#FFFFFF";
                  ctx.fillRect(0, 0, canvas.width, canvas.height);
                  ctx.fillStyle = "#111827";
                  ctx.font = "bold 20px sans-serif";
                  ctx.textAlign = "center";
                  ctx.fillText(storeName || "Mati FoodFinder Store", canvasSize / 2, 36);
                  ctx.fillStyle = "#EA5410";
                  ctx.font = "bold 12px sans-serif";
                  ctx.fillText("SCAN TO CHECK IN (100M GPS VERIFIED)", canvasSize / 2, 58);

                  for (let r = 0; r < qrDim; r++) {
                    for (let c = 0; c < qrDim; c++) {
                      if (qrModules[r * qrDim + c] === 1) {
                        ctx.fillStyle = "#111827";
                        ctx.fillRect(
                          margin + c * cell,
                          72 + r * cell,
                          Math.ceil(cell),
                          Math.ceil(cell)
                        );
                      }
                    }
                  }

                  ctx.fillStyle = "#6B7280";
                  ctx.font = "12px monospace";
                  ctx.fillText(checkinQrToken || "", canvasSize / 2, canvasSize + 44);

                  const link = document.createElement("a");
                  link.download = `${slugName || "store"}-checkin-qr.png`;
                  link.href = canvas.toDataURL("image/png");
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                  showSuccess("QR Downloaded", "Your Store Check-In QR image has been downloaded.");
                  return;
                }
              } catch {
                showError("Download Failed", "Could not generate the Store Check-In QR image on this browser.");
                return;
              }
            }
            const saveResult = await saveQrPngToGallery(qrModules, qrDim, `${slugName || "store"}-checkin-qr`);
            if (saveResult === "saved") {
              showSuccess(
                "QR Downloaded",
                "Your Store Check-In QR image has been saved to your device gallery."
              );
            } else if (saveResult === "permission_denied") {
              showError(
                "Permission Required",
                "Allow photo library access to save the Store Check-In QR image to your device."
              );
            } else if (saveResult === "unavailable") {
              showError(
                "Update Required",
                "QR downloads are not supported in this app version. Please install the latest Mati FoodFinder app build."
              );
            } else {
              showError(
                "Download Failed",
                "Could not save the Store Check-In QR image to your device."
              );
            }
          };

          return (
            <View className="mt-6 pt-5 border-t border-gray-100">
              <View className="flex-row items-start justify-between gap-3 mb-3">
                <View className="flex-1 min-w-0">
                  <View className="flex-row items-center gap-2">
                    <Ionicons name="qr-code-outline" size={16} color="#EA5410" />
                    <Text className="text-sm font-bold text-gray-900">
                      Store Check-In QR Code
                    </Text>
                  </View>
                  <Text className="text-[11px] text-gray-500 mt-1 leading-4">
                    Stick this QR at your store counter. Customers scanning within 100m of your pinned location ({latitude.toFixed(4)}, {longitude.toFixed(4)}) receive a verified check-in.
                  </Text>
                </View>

                <View
                  className={`px-2.5 py-1 rounded-full border shrink-0 ${
                    qrCooldown.canGenerate
                      ? "bg-emerald-50 border-emerald-200"
                      : "bg-gray-100 border-gray-200"
                  }`}
                >
                  <Text
                    className={`text-[10px] font-bold ${
                      qrCooldown.canGenerate ? "text-emerald-700" : "text-gray-600"
                    }`}
                  >
                    {qrCooldown.canGenerate
                      ? "Ready"
                      : `Locked · ${qrCooldown.daysRemaining}d left`}
                  </Text>
                </View>
              </View>

              <View className="bg-gray-50 border border-gray-200 rounded-2xl p-4 items-center">
                {qrModules && qrDim > 0 ? (
                  <View className="bg-white p-3.5 rounded-2xl border-2 border-gray-900 shadow-2xs items-center">
                    <View
                      style={{
                        width: qrDim * cellPx,
                        height: qrDim * cellPx,
                        backgroundColor: "#FFFFFF",
                      }}
                    >
                      {Array.from({ length: qrDim }).map((_, r) => (
                        <View key={r} style={{ flexDirection: "row" }}>
                          {Array.from({ length: qrDim }).map((__, c) => (
                            <View
                              key={c}
                              style={{
                                width: cellPx,
                                height: cellPx,
                                backgroundColor:
                                  qrModules[r * qrDim + c] === 1 ? "#111827" : "#FFFFFF",
                              }}
                            />
                          ))}
                        </View>
                      ))}
                    </View>
                    <Text className="text-[10px] font-mono text-gray-500 mt-2">
                      {checkinQrToken}
                    </Text>
                  </View>
                ) : (
                  <View className="py-6 items-center">
                    <View className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-200 items-center justify-center mb-2">
                      <Ionicons name="qr-code" size={22} color="#EA5410" />
                    </View>
                    <Text className="text-xs font-bold text-gray-800">
                      No Store QR Generated Yet
                    </Text>
                    <Text className="text-[11px] text-gray-500 text-center mt-0.5 max-w-xs">
                      Generate your store's verified check-in QR code (once every {STORE_CHECKIN_QR_COOLDOWN_DAYS} days).
                    </Text>
                  </View>
                )}

                <View className="flex-row items-center justify-center gap-2.5 mt-4 w-full">
                  <Pressable
                    onPress={handleGenerateQr}
                    disabled={!qrCooldown.canGenerate || generatingQr}
                    accessibilityRole="button"
                    className={`flex-1 h-9 px-3 rounded-xl flex-row items-center justify-center gap-1.5 ${
                      !qrCooldown.canGenerate || generatingQr
                        ? "bg-gray-200 cursor-not-allowed"
                        : "bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
                    }`}
                  >
                    {generatingQr ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <Ionicons
                        name={qrCooldown.canGenerate ? "refresh-outline" : "lock-closed-outline"}
                        size={14}
                        color={!qrCooldown.canGenerate ? "#6B7280" : "white"}
                      />
                    )}
                    <Text
                      className={`text-xs font-bold ${
                        !qrCooldown.canGenerate || generatingQr ? "text-gray-500" : "text-white"
                      }`}
                    >
                      {checkinQrToken ? "Regenerate QR" : "Generate Store QR"}
                    </Text>
                  </Pressable>

                  {qrModules ? (
                    <Pressable
                      onPress={handleDownloadQr}
                      accessibilityRole="button"
                      accessibilityLabel="Download Store Check-In QR"
                      className="h-9 px-4 rounded-xl bg-white border border-gray-200 hover:bg-gray-100 flex-row items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ionicons name="download-outline" size={14} color="#374151" />
                      <Text className="text-xs font-bold text-gray-800">Download</Text>
                    </Pressable>
                  ) : null}
                </View>

                {!qrCooldown.canGenerate && qrCooldown.nextAvailableDate ? (
                  <Text className="text-[10px] text-gray-500 mt-2 text-center">
                    QR regeneration is limited to once per month. Next available: {qrCooldown.nextAvailableDate}.
                  </Text>
                ) : null}
              </View>
            </View>
          );
        })()
      ) : null}
        </View>
      </View>

      {/* Customer Reviews & Reputation */}
      <StoreReviewsSection
        subscriptionTier={subscriptionTier}
        reviews={reviews}
        detailedRating={detailedRating}
        onUpgradePress={() => {
          emitMerchantNavigateTab("billing");
        }}
      />

      {/* Contact Support (profile entry for merchants) */}
      <View className="bg-white border border-gray-200/90 rounded-2xl p-4 shadow-2xs mb-4">
        <View className="flex-row items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
            <View className="w-9 h-9 rounded-xl bg-orange-100 items-center justify-center shrink-0">
              <FontAwesome6 name="headset" size={16} color="#EA5410" />
            </View>
            <View className="flex-1 min-w-0">
              <Text className="text-sm font-bold text-gray-900">Contact Support</Text>
              <Text className="text-[11px] text-gray-500">
                Report a bug or a case. The Support Team reviews your message.
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => setShowContactSupport(true)}
            accessibilityRole="button"
            accessibilityLabel="Contact Support"
            className="px-3.5 py-2 rounded-lg bg-[#EA5410] items-center justify-center cursor-pointer shrink-0"
          >
            <Text className="text-[11px] font-bold text-white">Contact Support</Text>
          </Pressable>
        </View>
      </View>

      <ContactSupportSheet
        visible={showContactSupport}
        onClose={() => setShowContactSupport(false)}
        scope="merchant"
        preset={{ storeId }}
      />

      {/* Mati City Barangay Picker Modal */}
      <Modal
        visible={barangayPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setBarangayPickerVisible(false)}
      >
        <Pressable
          onPress={() => setBarangayPickerVisible(false)}
          className="flex-1 bg-black/50 justify-center items-center p-4 cursor-pointer"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl w-full max-w-sm border border-gray-200 shadow-2xl overflow-hidden max-h-[80%] cursor-default"
          >
            <View className="px-4 py-3 border-b border-gray-100 flex-row items-center justify-between">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="location-sharp" size={14} color="#EA5410" />
                <Text className="text-xs font-bold text-gray-900">
                  Select Mati City Barangay
                </Text>
              </View>
              <Pressable
                onPress={() => setBarangayPickerVisible(false)}
                className="w-6 h-6 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={14} color="#6B7280" />
              </Pressable>
            </View>
            <ScrollView className="p-2">
              {STORE_BARANGAY_OPTIONS.map((bgName) => {
                const selected = bgName === barangay;
                return (
                  <Pressable
                    key={bgName}
                    onPress={() => {
                      setBarangay(bgName);
                      setBarangayPickerVisible(false);
                    }}
                    className={`px-3 py-2.5 rounded-lg mb-1 flex-row items-center justify-between cursor-pointer ${
                      selected ? "bg-orange-50 border border-orange-200" : "hover:bg-gray-50"
                    }`}
                  >
                    <Text
                      className={`text-xs ${
                        selected ? "font-bold text-[#EA5410]" : "font-medium text-gray-700"
                      }`}
                    >
                      {bgName}
                    </Text>
                    {selected ? (
                      <Ionicons name="checkmark" size={14} color="#EA5410" />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Operating Time Slot Picker Modal */}
      <Modal
        visible={timePickerTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setTimePickerTarget(null)}
      >
        <Pressable
          onPress={() => setTimePickerTarget(null)}
          className="flex-1 bg-black/50 justify-center items-center p-4 cursor-pointer"
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl w-full max-w-xs border border-gray-200 shadow-2xl overflow-hidden max-h-[75%] cursor-default"
          >
            <View className="px-4 py-3 border-b border-gray-100 flex-row items-center justify-between">
              <Text className="text-xs font-bold text-gray-900">
                Select {timePickerTarget === "open" ? "Opening Time" : "Closing Time"}
              </Text>
              <Pressable
                onPress={() => setTimePickerTarget(null)}
                className="w-6 h-6 rounded-lg bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={14} color="#6B7280" />
              </Pressable>
            </View>
            <ScrollView className="p-2">
              {STORE_OPERATING_TIME_OPTIONS.map((slot) => {
                const selected =
                  timePickerTarget === "open" ? slot === openTime : slot === closeTime;
                return (
                  <Pressable
                    key={slot}
                    onPress={() => {
                      if (timePickerTarget === "open") setOpenTime(slot);
                      else if (timePickerTarget === "close") setCloseTime(slot);
                      setFieldErrors((prev) => ({ ...prev, operatingHours: undefined }));
                      setTimePickerTarget(null);
                    }}
                    className={`px-3 py-2 rounded-lg mb-1 flex-row items-center justify-between cursor-pointer ${
                      selected ? "bg-orange-50 border border-orange-200" : "hover:bg-gray-50"
                    }`}
                  >
                    <Text
                      className={`text-xs ${
                        selected ? "font-bold text-[#EA5410]" : "font-medium text-gray-700"
                      }`}
                    >
                      {slot}
                    </Text>
                    {selected ? (
                      <Ionicons name="checkmark" size={14} color="#EA5410" />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Store Gallery Lightbox Modal */}
      <Modal
        visible={galleryPreviewIndex !== null && Boolean(galleryUrls[galleryPreviewIndex ?? 0])}
        transparent
        animationType="fade"
        onRequestClose={() => setGalleryPreviewIndex(null)}
      >
        <Pressable
          onPress={() => setGalleryPreviewIndex(null)}
          className="flex-1 bg-black/85 items-center justify-center p-4"
        >
          <Pressable
            onPress={() => setGalleryPreviewIndex(null)}
            className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 items-center justify-center cursor-pointer z-20"
          >
            <Ionicons name="close" size={22} color="white" />
          </Pressable>

          {galleryPreviewIndex !== null && galleryUrls[galleryPreviewIndex] ? (
            <Pressable
              onPress={(e) => e.stopPropagation?.()}
              className="w-full max-w-3xl items-center"
            >
              <Image
                source={{ uri: galleryUrls[galleryPreviewIndex] }}
                style={{ width: "100%", height: 420 }}
                resizeMode="contain"
              />
              <View className="flex-row items-center justify-center gap-4 mt-4">
                <Pressable
                  disabled={galleryPreviewIndex <= 0}
                  onPress={() => setGalleryPreviewIndex((prev) => (prev !== null ? Math.max(0, prev - 1) : 0))}
                  className={`px-3 py-1.5 rounded-lg bg-white/15 ${galleryPreviewIndex <= 0 ? "opacity-40" : "cursor-pointer"}`}
                >
                  <Text className="text-xs font-semibold text-white">Previous</Text>
                </Pressable>
                <Text className="text-xs font-semibold text-white/80">
                  {galleryPreviewIndex + 1} / {galleryUrls.length}
                </Text>
                <Pressable
                  disabled={galleryPreviewIndex >= galleryUrls.length - 1}
                  onPress={() =>
                    setGalleryPreviewIndex((prev) =>
                      prev !== null ? Math.min(galleryUrls.length - 1, prev + 1) : 0
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg bg-white/15 ${
                    galleryPreviewIndex >= galleryUrls.length - 1
                      ? "opacity-40"
                      : "cursor-pointer"
                  }`}
                >
                  <Text className="text-xs font-semibold text-white">Next</Text>
                </Pressable>
              </View>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}

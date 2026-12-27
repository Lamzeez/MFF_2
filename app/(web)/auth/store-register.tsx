import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useSession } from "../../../context/SessionContext";
import { authMessage } from "../../../services/auth";
import { getSupabaseClient } from "../../../lib/supabase/client";
import {
  uploadStoreCoverPhoto,
  uploadStoreVerificationDocument,
} from "../../../services/storage";
import { filterPhoneInput, sanitizePhoneNumber } from "../../../lib/phone";
import { BarangayAutofillInput } from "../../../components/ui/BarangayAutofillInput";
import {
  DEFAULT_CLOSE_TIME,
  DEFAULT_OPEN_TIME,
  MAX_DOCUMENT_SIZE_BYTES,
  STORE_BARANGAY_OPTIONS,
  STORE_CUISINE_OPTIONS,
  STORE_OPERATING_TIME_OPTIONS,
  type StoreRegistrationFieldKey,
  buildOperatingHoursString,
  buildStoreDescription,
  capitalizeCategoryFirstLetter,
  clearMerchantRegistrationDraft,
  evaluateMerchantPassword,
  filterAddressInput,
  filterDescriptionInput,
  filterEmailInput,
  filterOtpInput,
  filterOwnerNameInput,
  filterStoreNameInput,
  fetchOwnStoreApplication,
  findClosestMatiBarangay,
  getBarangayDefaultCoordinates,
  isWithinMatiBounds,
  loadDraftDocumentFile,
  loadMerchantRegistrationDraft,
  parseOperatingTimeMinutes,
  resubmitMerchantStoreApplication,
  saveDraftDocumentFile,
  saveMerchantRegistrationDraft,
  stripCategoryPrefixFromDescription,
  submitMerchantStoreApplication,
  validateStoreRegistrationFieldErrors,
  validateVerificationDocumentFile,
} from "../../../services/merchant-registration";
import StoreMapPicker from "../../../components/auth/StoreMapPicker";
import { MATI_CITY_HALL_COORDS } from "../../../lib/geo-serviceability";
import { NotificationBanner, type BannerMessage } from "../../../components/ui/NotificationBanner";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { TermsModal } from "../../../components/ui/TermsModal";
import { EmailAlreadyRegisteredModal } from "../../../components/ui/EmailAlreadyRegisteredModal";

const mffLogo = require("../../../assets/logo.jpg");
const INITIAL_BARANGAY = findClosestMatiBarangay(
  MATI_CITY_HALL_COORDS.latitude,
  MATI_CITY_HALL_COORDS.longitude
);

interface PickedDocument {
  blobOrUri: Blob | string;
  previewUri: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: number;
  isObjectUrl?: boolean;
}

function FieldErrorText({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <View className="flex-row items-center gap-1 mt-1 ml-0.5">
      <Ionicons name="alert-circle-outline" size={12} color="#DC2626" />
      <Text className="text-[11px] font-medium text-red-600 flex-1">{message}</Text>
    </View>
  );
}

function AnimatedRulePhrase({
  met,
  text,
  pendingColor,
}: {
  met: boolean;
  text: string;
  pendingColor: string;
}) {
  const progress = useRef(new Animated.Value(met ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: met ? 1 : 0,
      duration: 240,
      useNativeDriver: false,
    }).start();
  }, [met, progress]);

  const color = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [pendingColor, "#059669"],
  });

  return (
    <Animated.Text style={{ color, fontWeight: met ? "600" : "500" }}>
      {text}
    </Animated.Text>
  );
}

function LivePasswordSentence({
  password,
  evaluation,
  showErrorState,
}: {
  password: string;
  evaluation: ReturnType<typeof evaluateMerchantPassword>;
  showErrorState: boolean;
}) {
  const pulseScale = useRef(new Animated.Value(1)).current;
  const prevMetCount = useRef(evaluation.metCount);

  useEffect(() => {
    const useNativeDriver = Platform.OS !== "web";
    if (evaluation.metCount > prevMetCount.current) {
      pulseScale.setValue(1);
      Animated.sequence([
        Animated.timing(pulseScale, {
          toValue: 1.025,
          duration: 120,
          useNativeDriver,
        }),
        Animated.spring(pulseScale, {
          toValue: 1,
          friction: 5,
          tension: 180,
          useNativeDriver,
        }),
      ]).start();
    }
    prevMetCount.current = evaluation.metCount;
  }, [evaluation.metCount, pulseScale]);

  if (password.length > 0 && !evaluation.noEdgeWhitespace) {
    return (
      <View className="w-full flex-row items-start gap-1 mt-1.5 ml-0.5">
        <Ionicons
          name="alert-circle-outline"
          size={12}
          color="#DC2626"
          style={{ marginTop: 2 }}
        />
        <Text className="text-[11px] leading-4 font-medium text-red-600 flex-1 min-w-0">
          Password cannot start or end with spaces.
        </Text>
      </View>
    );
  }

  const pendingColor = showErrorState
    ? "#DC2626"
    : password.length > 0
      ? "#EA5410"
      : "#6B7280";

  return (
    <Animated.View
      style={{
        transform: [{ scale: pulseScale }],
        flexDirection: "row",
        alignItems: "flex-start",
      }}
      className="w-full flex-row items-start gap-1 mt-1.5 ml-0.5"
    >
      {evaluation.isValid ? (
        <Ionicons
          name="checkmark-circle"
          size={13}
          color="#059669"
          style={{ marginTop: 1 }}
        />
      ) : showErrorState ? (
        <Ionicons
          name="alert-circle-outline"
          size={12}
          color="#DC2626"
          style={{ marginTop: 2 }}
        />
      ) : null}
      <Text className="text-[11px] leading-4 flex-1 min-w-0">
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text="Password must be "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.minLength}
          text="12+ characters"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=" with "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasUppercase}
          text="uppercase"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=", "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasLowercase}
          text="lowercase"
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.isValid}
          text=", and "
          pendingColor={pendingColor}
        />
        <AnimatedRulePhrase
          met={evaluation.hasNumber}
          text="a number."
          pendingColor={pendingColor}
        />
      </Text>
    </Animated.View>
  );
}

export default function StoreRegister() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; storeId?: string }>();
  const { status: sessionStatus, identity, signUp, verifyCode, resendConfirmation, retrySession } =
    useSession("merchant");
  const isResubmitMode =
    params.mode === "resubmit" &&
    sessionStatus === "authenticated" &&
    Boolean(identity?.id);

  // Store details
  const [storeName, setStoreName] = useState("");
  const [categories, setCategories] = useState<string[]>([STORE_CUISINE_OPTIONS[0]]);
  const [otherCategoryEnabled, setOtherCategoryEnabled] = useState(false);
  const [otherCategoryInput, setOtherCategoryInput] = useState("");
  const [description, setDescription] = useState("");
  const [storePhone, setStorePhone] = useState("");
  const [openTime, setOpenTime] = useState(DEFAULT_OPEN_TIME);
  const [closeTime, setCloseTime] = useState(DEFAULT_CLOSE_TIME);
  const [isOpen24Hours, setIsOpen24Hours] = useState(false);
  const [timePickerTarget, setTimePickerTarget] = useState<"open" | "close" | null>(null);
  const [validationPrompt, setValidationPrompt] = useState<{
    title: string;
    message: string;
  } | null>(null);

  // Location & map pinpoint
  const [barangay, setBarangay] = useState<string>(INITIAL_BARANGAY);
  const [addressText, setAddressText] = useState("");
  const [latitude, setLatitude] = useState<number>(MATI_CITY_HALL_COORDS.latitude);
  const [longitude, setLongitude] = useState<number>(MATI_CITY_HALL_COORDS.longitude);

  // Owner credentials
  const [ownerName, setOwnerName] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Verification document & optional storefront cover photo
  const [documentAsset, setDocumentAsset] = useState<PickedDocument | null>(null);
  const [storefrontPhotoAsset, setStorefrontPhotoAsset] = useState<PickedDocument | null>(null);
  const [taxClassification, setTaxClassification] = useState<"non_vat" | "vat_registered">("non_vat");
  const [taxTin, setTaxTin] = useState("");
  const [birCorAsset, setBirCorAsset] = useState<PickedDocument | null>(null);
  const [existingPermitUrl, setExistingPermitUrl] = useState<string | null>(null);
  const [existingCoverUrl, setExistingCoverUrl] = useState<string | null>(null);
  const [resubmitStoreId, setResubmitStoreId] = useState<string | null>(null);
  const [resubmitRevisionNote, setResubmitRevisionNote] = useState<string | null>(null);
  const [resubmitHydrated, setResubmitHydrated] = useState(false);

  // Validation state
  const [touched, setTouched] = useState<Partial<Record<StoreRegistrationFieldKey, boolean>>>({});
  const [submittedAttempt, setSubmittedAttempt] = useState(false);

  // Flow & feedback
  const scrollViewRef = useRef<ScrollView>(null);
  const { height: windowHeight } = useWindowDimensions();
  const scrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const keyboardTopYRef = useRef(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const alignFocusedInputAboveKeyboard = useCallback(
    (kbHeight: number, kbTopY?: number) => {
      if (Platform.OS === "web" || kbHeight <= 0) return;
      const focused = (TextInput.State as any)?.currentlyFocusedInput?.();
      if (!focused || typeof focused.measureInWindow !== "function") return;
      focused.measureInWindow((_x: number, y: number, _w: number, h: number) => {
        const inputBottom = y + h;
        const topY = kbTopY && kbTopY > 0 ? kbTopY : windowHeight - kbHeight;
        const visibleBottom = topY - 16;
        if (inputBottom > visibleBottom) {
          const nextY = Math.max(0, scrollOffsetRef.current + (inputBottom - visibleBottom));
          scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
        }
      });
    },
    [windowHeight]
  );

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbHeight = e.endCoordinates?.height || 0;
      const kbTopY = e.endCoordinates?.screenY || 0;
      keyboardHeightRef.current = kbHeight;
      keyboardTopYRef.current = kbTopY;
      setKeyboardHeight(kbHeight);
      setTimeout(() => alignFocusedInputAboveKeyboard(kbHeight, kbTopY), 80);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      keyboardHeightRef.current = 0;
      keyboardTopYRef.current = 0;
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, [alignFocusedInputAboveKeyboard]);
  const dropZoneRef = useRef<View>(null);
  const dragDepthRef = useRef(0);
  const [isDraggingDoc, setIsDraggingDoc] = useState(false);
  const storefrontDropZoneRef = useRef<View>(null);
  const storefrontDragDepthRef = useRef(0);
  const [isDraggingStorefront, setIsDraggingStorefront] = useState(false);
  const [step, setStep] = useState<"form" | "otp">("form");
  const [otpCode, setOtpCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [otpCooldownUntil, setOtpCooldownUntil] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showExistingAccountModal, setShowExistingAccountModal] = useState(false);

  const scrollToTop = useCallback(() => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  }, []);

  const hasDraftContent = Boolean(
    storeName ||
      description ||
      storePhone ||
      addressText ||
      ownerName ||
      ownerPhone ||
      email ||
      documentAsset ||
      categories.length !== 1 ||
      categories[0] !== STORE_CUISINE_OPTIONS[0] ||
      barangay !== INITIAL_BARANGAY ||
      openTime !== DEFAULT_OPEN_TIME ||
      closeTime !== DEFAULT_CLOSE_TIME ||
      isOpen24Hours
  );

  useEffect(() => {
    if (!isResubmitMode || resubmitHydrated) return;
    let active = true;
    const hydrateExistingStore = async () => {
      try {
        const targetId = Array.isArray(params.storeId) ? params.storeId[0] : params.storeId;
        const app = await fetchOwnStoreApplication(targetId);
        if (!app || !active) return;

        setResubmitStoreId(app.id);
        setResubmitRevisionNote(app.revision_note || null);
        setStoreName(app.name || "");
        const nextCats = app.categories && app.categories.length > 0 ? app.categories : [STORE_CUISINE_OPTIONS[0]];
        setCategories(nextCats);
        const customCats = nextCats.filter(
          (cat) => !(STORE_CUISINE_OPTIONS as readonly string[]).includes(cat)
        );
        if (customCats.length > 0) {
          setOtherCategoryEnabled(true);
          setOtherCategoryInput(customCats.join(", "));
        }
        setDescription(stripCategoryPrefixFromDescription(app.description || ""));
        setStorePhone(app.public_phone || "");

        const rawHours = (app.operating_hours || "").trim();
        if (rawHours === "Open 24 Hours") {
          setIsOpen24Hours(true);
        } else {
          setIsOpen24Hours(false);
          const cleanHours = rawHours.replace(/\s*Daily$/i, "");
          const parts = cleanHours.split(" - ");
          if (parts.length === 2) {
            setOpenTime(parts[0].trim());
            setCloseTime(parts[1].trim());
          }
        }

        if (app.barangay) setBarangay(app.barangay);
        setAddressText(app.address_text || "");
        if (typeof app.latitude === "number" && typeof app.longitude === "number") {
          setLatitude(app.latitude);
          setLongitude(app.longitude);
        }
        setExistingPermitUrl(app.verification_document_url || null);
        setExistingCoverUrl(app.cover_image_url || null);
        setTermsAgreed(true);
        setResubmitHydrated(true);
      } catch (err: unknown) {
        if (active) {
          setBanner({
            type: "error",
            message:
              err instanceof Error
                ? err.message
                : "Could not load your existing store details.",
          });
        }
      }
    };
    void hydrateExistingStore();
    return () => {
      active = false;
    };
  }, [isResubmitMode, resubmitHydrated, params.storeId]);

  useEffect(() => {
    if (isResubmitMode) return;
    let active = true;
    const hydrateDraft = async () => {
      const saved = loadMerchantRegistrationDraft();
      if (saved && active) {
        const hasMeaningfulDraft = Boolean(
          saved.storeName ||
            saved.description ||
            saved.storePhone ||
            saved.addressText ||
            saved.ownerName ||
            saved.ownerPhone ||
            saved.email ||
            saved.step === "otp"
        );
        setStoreName(saved.storeName);
        setCategories(saved.categories);
        const restoredOthers = saved.categories.filter(
          (cat) => !(STORE_CUISINE_OPTIONS as readonly string[]).includes(cat)
        );
        if (restoredOthers.length > 0) {
          setOtherCategoryEnabled(true);
          setOtherCategoryInput(restoredOthers.join(", "));
        }
        setDescription(saved.description);
        setStorePhone(saved.storePhone);
        setOpenTime(saved.openTime);
        setCloseTime(saved.closeTime);
        setIsOpen24Hours(saved.isOpen24Hours);
        setBarangay(saved.barangay);
        setAddressText(saved.addressText);
        setLatitude(saved.latitude);
        setLongitude(saved.longitude);
        setOwnerName(saved.ownerName);
        setOwnerPhone(saved.ownerPhone);
        setEmail(saved.email);
        setStep(saved.step);
        setOtpCooldownUntil(saved.otpCooldownUntil);
        if (saved.otpCooldownUntil > Date.now()) {
          setResendCooldown(Math.ceil((saved.otpCooldownUntil - Date.now()) / 1000));
        }
        if (hasMeaningfulDraft) {
          setHasRestoredDraft(true);
        }
      }

      const savedDoc = await loadDraftDocumentFile();
      if (savedDoc && active) {
        const previewUri =
          Platform.OS === "web" && typeof URL !== "undefined"
            ? URL.createObjectURL(savedDoc.blob)
            : "";
        setDocumentAsset({
          blobOrUri: savedDoc.blob,
          previewUri,
          fileName: savedDoc.fileName,
          mimeType: savedDoc.mimeType,
          sizeBytes: savedDoc.sizeBytes,
          isObjectUrl: Boolean(previewUri),
        });
        setHasRestoredDraft(true);
      }

      if (active) {
        setDraftHydrated(true);
      }
    };

    void hydrateDraft();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!draftHydrated || isResubmitMode) return;
    if (!hasDraftContent && step === "form") {
      clearMerchantRegistrationDraft();
      return;
    }
    saveMerchantRegistrationDraft({
      storeName,
      categories,
      description,
      storePhone,
      openTime,
      closeTime,
      isOpen24Hours,
      barangay,
      addressText,
      latitude,
      longitude,
      ownerName,
      ownerPhone: storePhone,
      email,
      step,
      otpCooldownUntil,
    });
  }, [
    draftHydrated,
    hasDraftContent,
    storeName,
    categories,
    description,
    storePhone,
    openTime,
    closeTime,
    isOpen24Hours,
    barangay,
    addressText,
    latitude,
    longitude,
    ownerName,
    ownerPhone,
    email,
    step,
    otpCooldownUntil,
  ]);

  useEffect(() => {
    if (otpCooldownUntil <= Date.now()) {
      setResendCooldown(0);
      return;
    }
    const updateRemaining = () => {
      const remaining = Math.max(0, Math.ceil((otpCooldownUntil - Date.now()) / 1000));
      setResendCooldown(remaining);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [otpCooldownUntil]);

  useEffect(() => {
    return () => {
      if (
        Platform.OS === "web" &&
        documentAsset?.isObjectUrl &&
        typeof URL !== "undefined"
      ) {
        URL.revokeObjectURL(documentAsset.previewUri);
      }
    };
  }, [documentAsset]);

  useEffect(() => {
    return () => {
      if (
        Platform.OS === "web" &&
        storefrontPhotoAsset?.isObjectUrl &&
        typeof URL !== "undefined"
      ) {
        URL.revokeObjectURL(storefrontPhotoAsset.previewUri);
      }
    };
  }, [storefrontPhotoAsset]);

  const operatingHours = useMemo(
    () => buildOperatingHoursString({ isOpen24Hours, openTime, closeTime }),
    [isOpen24Hours, openTime, closeTime]
  );

  const passwordEval = useMemo(() => evaluateMerchantPassword(password), [password]);
  const mapInMatiBounds = useMemo(
    () => isWithinMatiBounds(latitude, longitude),
    [latitude, longitude]
  );

  const fieldErrors = useMemo(() => {
    const rawErrors = validateStoreRegistrationFieldErrors({
      storeName,
      categories,
      description,
      storePhone,
      openTime,
      closeTime,
      isOpen24Hours,
      operatingHours,
      barangay,
      addressText,
      latitude,
      longitude,
      ownerName: isResubmitMode ? identity?.profile?.display_name || "Store Owner" : ownerName,
      ownerPhone: storePhone,
      email: isResubmitMode ? identity?.email || "owner@example.com" : email,
      password: isResubmitMode ? "ResubmitValidPass1" : password,
      confirmPassword: isResubmitMode ? "ResubmitValidPass1" : confirmPassword,
      hasDocument: Boolean(documentAsset || existingPermitUrl),
    });
    if (isResubmitMode) {
      delete rawErrors.ownerName;
      delete rawErrors.ownerPhone;
      delete rawErrors.email;
      delete rawErrors.password;
      delete rawErrors.confirmPassword;
    }
    return rawErrors;
  }, [
    isResubmitMode,
    identity?.profile?.display_name,
    identity?.email,
    storeName,
    categories,
    description,
    storePhone,
    openTime,
    closeTime,
    isOpen24Hours,
    operatingHours,
    barangay,
    addressText,
    latitude,
    longitude,
    ownerName,
    email,
    password,
    confirmPassword,
    documentAsset,
    existingPermitUrl,
  ]);

  const isFormValid = useMemo(() => {
    return Object.keys(fieldErrors).length === 0;
  }, [fieldErrors]);

  const canSubmit = !loading && termsAgreed && isFormValid;

  const markTouched = (field: StoreRegistrationFieldKey) => {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  };

  const getVisibleError = (field: StoreRegistrationFieldKey): string | undefined => {
    if (!submittedAttempt && !touched[field]) return undefined;
    return fieldErrors[field];
  };

  const allPresetCategoriesSelected = useMemo(
    () => STORE_CUISINE_OPTIONS.every((item) => categories.includes(item)),
    [categories]
  );

  const handleToggleCategory = (item: string) => {
    setBanner(null);
    markTouched("categories");
    setCategories((prev) =>
      prev.includes(item) ? prev.filter((c) => c !== item) : [...prev, item]
    );
  };

  const handleToggleSelectAllCategories = () => {
    setBanner(null);
    markTouched("categories");
    setCategories((prev) => {
      const customOnly = prev.filter(
        (cat) => !(STORE_CUISINE_OPTIONS as readonly string[]).includes(cat)
      );
      return allPresetCategoriesSelected
        ? customOnly
        : [...STORE_CUISINE_OPTIONS, ...customOnly];
    });
  };

  const handleToggleOtherCategory = () => {
    setBanner(null);
    markTouched("categories");
    if (otherCategoryEnabled) {
      setOtherCategoryEnabled(false);
      setOtherCategoryInput("");
      setCategories((prev) =>
        prev.filter((cat) =>
          (STORE_CUISINE_OPTIONS as readonly string[]).includes(cat)
        )
      );
    } else {
      setOtherCategoryEnabled(true);
    }
  };

  const handleChangeOtherCategoryInput = (rawText: string) => {
    setBanner(null);
    markTouched("categories");
    const formattedText = rawText
      .split(",")
      .map((part) => {
        const leading = part.match(/^\s*/)?.[0] || "";
        const rest = part.slice(leading.length);
        return rest ? leading + capitalizeCategoryFirstLetter(rest) : part;
      })
      .join(",");
    setOtherCategoryInput(formattedText);

    const parsedCustom: string[] = [];
    const seenLower = new Set<string>(
      STORE_CUISINE_OPTIONS.map((item) => item.toLowerCase())
    );
    for (const part of formattedText.split(",")) {
      const clean = capitalizeCategoryFirstLetter(part).trim();
      const key = clean.toLowerCase();
      if (clean.length >= 2 && clean.length <= 40 && !seenLower.has(key)) {
        seenLower.add(key);
        parsedCustom.push(clean);
      }
    }

    setCategories((prev) => {
      const presetOnly = prev.filter((cat) =>
        (STORE_CUISINE_OPTIONS as readonly string[]).includes(cat)
      );
      return [...presetOnly, ...parsedCustom];
    });
  };

  const handleSelectBarangay = (nextBarangay: string) => {
    setBanner(null);
    markTouched("barangay");
    markTouched("location");
    setBarangay(nextBarangay);
    const preset = getBarangayDefaultCoordinates(nextBarangay);
    setLatitude(preset.latitude);
    setLongitude(preset.longitude);
  };

  const handleMapPinChange = useCallback((nextLat: number, nextLng: number) => {
    setBanner(null);
    setTouched((prev) => ({ ...prev, location: true, barangay: true }));
    setLatitude(nextLat);
    setLongitude(nextLng);
    setBarangay(findClosestMatiBarangay(nextLat, nextLng));
  }, []);

  const handleMapError = useCallback((message: string) => {
    setBanner({ type: "error", message });
  }, []);

  const handleClearMapError = useCallback(() => {
    setBanner(null);
  }, []);

  const processSelectedWebFile = useCallback((file: File) => {
    setBanner(null);
    setTouched((prev) => (prev.document ? prev : { ...prev, document: true }));

    const fileErr = validateVerificationDocumentFile({
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (fileErr) {
      setBanner({ type: "error", message: fileErr });
      return;
    }

    const previewUri =
      typeof URL !== "undefined" ? URL.createObjectURL(file) : "";
    setDocumentAsset({
      blobOrUri: file,
      previewUri,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      isObjectUrl: Boolean(previewUri),
    });
    void saveDraftDocumentFile({
      blob: file,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
  }, []);

  const processSelectedStorefrontWebFile = useCallback((file: File) => {
    setBanner(null);

    const fileErr = validateVerificationDocumentFile({
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (fileErr) {
      setBanner({ type: "error", message: fileErr });
      return;
    }

    const previewUri =
      typeof URL !== "undefined" ? URL.createObjectURL(file) : "";
    setStorefrontPhotoAsset({
      blobOrUri: file,
      previewUri,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      isObjectUrl: Boolean(previewUri),
    });
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web" || step !== "form") return;
    const node = dropZoneRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== "function") return;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDraggingDoc(true);
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      setIsDraggingDoc(true);
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingDoc(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDraggingDoc(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        processSelectedWebFile(file);
      }
    };

    node.addEventListener("dragenter", handleDragEnter);
    node.addEventListener("dragover", handleDragOver);
    node.addEventListener("dragleave", handleDragLeave);
    node.addEventListener("drop", handleDrop);

    return () => {
      node.removeEventListener("dragenter", handleDragEnter);
      node.removeEventListener("dragover", handleDragOver);
      node.removeEventListener("dragleave", handleDragLeave);
      node.removeEventListener("drop", handleDrop);
      dragDepthRef.current = 0;
      setIsDraggingDoc(false);
    };
  }, [step, processSelectedWebFile]);

  useEffect(() => {
    if (Platform.OS !== "web" || step !== "form") return;
    const node = storefrontDropZoneRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== "function") return;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      storefrontDragDepthRef.current += 1;
      setIsDraggingStorefront(true);
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      setIsDraggingStorefront(true);
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      storefrontDragDepthRef.current = Math.max(0, storefrontDragDepthRef.current - 1);
      if (storefrontDragDepthRef.current === 0) {
        setIsDraggingStorefront(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      storefrontDragDepthRef.current = 0;
      setIsDraggingStorefront(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        processSelectedStorefrontWebFile(file);
      }
    };

    node.addEventListener("dragenter", handleDragEnter);
    node.addEventListener("dragover", handleDragOver);
    node.addEventListener("dragleave", handleDragLeave);
    node.addEventListener("drop", handleDrop);

    return () => {
      node.removeEventListener("dragenter", handleDragEnter);
      node.removeEventListener("dragover", handleDragOver);
      node.removeEventListener("dragleave", handleDragLeave);
      node.removeEventListener("drop", handleDrop);
      storefrontDragDepthRef.current = 0;
      setIsDraggingStorefront(false);
    };
  }, [step, processSelectedStorefrontWebFile]);

  const handlePickDocument = async () => {
    setBanner(null);
    markTouched("document");

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp";
      input.onchange = (e: Event) => {
        const target = e.target as HTMLInputElement | null;
        const file = target?.files?.[0];
        if (file) {
          processSelectedWebFile(file);
        }
      };
      input.click();
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setBanner({
          type: "error",
          message: "Allow photo library access to upload your storefront or permit photo.",
        });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      const nativeMime = picked.mimeType || "image/jpeg";
      const fileErr = validateVerificationDocumentFile({
        mimeType: nativeMime,
        sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
      });
      if (fileErr) {
        setBanner({ type: "error", message: fileErr });
        return;
      }

      if (typeof picked.fileSize === "number" && picked.fileSize > MAX_DOCUMENT_SIZE_BYTES) {
        setBanner({
          type: "error",
          message: "Upload an image up to 5MB in size (JPEG, PNG, or WebP).",
        });
        return;
      }

      setDocumentAsset({
        blobOrUri: picked.uri,
        previewUri: picked.uri,
        fileName: picked.fileName || "store-verification.jpg",
        mimeType: nativeMime,
        sizeBytes: picked.fileSize,
      });
    } catch {
      setBanner({
        type: "error",
        message: "Could not open your photo library. Please try again.",
      });
    }
  };

  const handlePickBirCor = async () => {
    setBanner(null);

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp";
      input.onchange = (e: Event) => {
        const target = e.target as HTMLInputElement | null;
        const file = target?.files?.[0];
        if (!file) return;
        const fileErr = validateVerificationDocumentFile({
          mimeType: file.type,
          sizeBytes: file.size,
        });
        if (fileErr) {
          setBanner({ type: "error", message: fileErr });
          return;
        }
        const previewUri =
          typeof URL !== "undefined" && typeof URL.createObjectURL === "function"
            ? URL.createObjectURL(file)
            : "";
        setBirCorAsset({
          blobOrUri: file,
          previewUri,
          fileName: file.name || "bir-form-2303.jpg",
          mimeType: file.type || "image/jpeg",
          sizeBytes: file.size,
        });
      };
      input.click();
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setBanner({
          type: "error",
          message: "Allow photo library access to upload your BIR Form 2303.",
        });
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      const nativeMime = picked.mimeType || "image/jpeg";
      const fileErr = validateVerificationDocumentFile({
        mimeType: nativeMime,
        sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
      });
      if (fileErr) {
        setBanner({ type: "error", message: fileErr });
        return;
      }
      setBirCorAsset({
        blobOrUri: picked.uri,
        previewUri: picked.uri,
        fileName: picked.fileName || "bir-form-2303.jpg",
        mimeType: nativeMime,
        sizeBytes: picked.fileSize,
      });
    } catch {
      setBanner({
        type: "error",
        message: "Could not open your photo library. Try again.",
      });
    }
  };

  const handlePickStorefrontPhoto = async () => {
    setBanner(null);

    if (Platform.OS === "web" && typeof document !== "undefined") {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/jpeg,image/png,image/webp";
      input.onchange = (e: Event) => {
        const target = e.target as HTMLInputElement | null;
        const file = target?.files?.[0];
        if (file) {
          processSelectedStorefrontWebFile(file);
        }
      };
      input.click();
      return;
    }

    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        setBanner({
          type: "error",
          message: "Allow photo library access to upload your storefront photo.",
        });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.85,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      const nativeMime = picked.mimeType || "image/jpeg";
      const fileErr = validateVerificationDocumentFile({
        mimeType: nativeMime,
        sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
      });
      if (fileErr) {
        setBanner({ type: "error", message: fileErr });
        return;
      }

      if (typeof picked.fileSize === "number" && picked.fileSize > MAX_DOCUMENT_SIZE_BYTES) {
        setBanner({
          type: "error",
          message: "Upload an image up to 5MB in size (JPEG, PNG, or WebP).",
        });
        return;
      }

      setStorefrontPhotoAsset({
        blobOrUri: picked.uri,
        previewUri: picked.uri,
        fileName: picked.fileName || "storefront-photo.jpg",
        mimeType: nativeMime,
        sizeBytes: picked.fileSize,
      });
    } catch {
      setBanner({
        type: "error",
        message: "Could not open your photo library. Please try again.",
      });
    }
  };

  const handleClearDraft = () => {
    clearMerchantRegistrationDraft();
    setStoreName("");
    setCategories([STORE_CUISINE_OPTIONS[0]]);
    setOtherCategoryEnabled(false);
    setOtherCategoryInput("");
    setDescription("");
    setStorePhone("");
    setOpenTime(DEFAULT_OPEN_TIME);
    setCloseTime(DEFAULT_CLOSE_TIME);
    setIsOpen24Hours(false);
    setBarangay(INITIAL_BARANGAY);
    setLatitude(MATI_CITY_HALL_COORDS.latitude);
    setLongitude(MATI_CITY_HALL_COORDS.longitude);
    setOwnerName("");
    setOwnerPhone("");
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setDocumentAsset(null);
    setStorefrontPhotoAsset(null);
    setTouched({});
    setSubmittedAttempt(false);
    setStep("form");
    setOtpCode("");
    setOtpCooldownUntil(0);
    setResendCooldown(0);
    setHasRestoredDraft(false);
    setBanner({
      type: "success",
      message: "Cleared saved registration draft.",
    });
    scrollToTop();
  };

  const finalizeStoreSubmission = async (userId: string) => {
    if (!documentAsset) {
      throw new Error("Upload your Business Permit photo to continue.");
    }
    if (taxClassification === "vat_registered" && !birCorAsset) {
      throw new Error("Upload your BIR Form 2303 (COR) to register as VAT-Registered.");
    }

    const uploadRes = await uploadStoreVerificationDocument(
      documentAsset.blobOrUri,
      userId,
      { mimeType: documentAsset.mimeType }
    );

    if (!uploadRes.publicUrl) {
      throw new Error(
        uploadRes.error || "Could not upload Business Permit photo. Please retry."
      );
    }

    let uploadedBirCorUrl: string | null = null;
    if (birCorAsset) {
      const corRes = await uploadStoreVerificationDocument(
        birCorAsset.blobOrUri,
        userId,
        { mimeType: birCorAsset.mimeType }
      );
      if (!corRes.publicUrl) {
        throw new Error(corRes.error || "Could not upload BIR Form 2303. Retry.");
      }
      uploadedBirCorUrl = corRes.publicUrl;
    }

    let uploadedCoverUrl: string | null = null;
    if (storefrontPhotoAsset) {
      const coverUploadRes = await uploadStoreCoverPhoto(
        storefrontPhotoAsset.blobOrUri,
        userId,
        { mimeType: storefrontPhotoAsset.mimeType }
      );
      if (!coverUploadRes.publicUrl) {
        throw new Error(
          coverUploadRes.error || "Could not upload storefront photo. Please retry."
        );
      }
      uploadedCoverUrl = coverUploadRes.publicUrl;
    }

    const combinedDescription = buildStoreDescription(categories, description);

    await submitMerchantStoreApplication({
      name: storeName,
      categories,
      addressText,
      barangay,
      publicPhone: storePhone,
      description: combinedDescription,
      operatingHours,
      deliveryEnabled: false,
      latitude,
      longitude,
      verificationDocumentUrl: uploadRes.publicUrl,
      coverImageUrl: uploadedCoverUrl,
      taxClassification,
      taxTin: taxTin.trim() || null,
      birCorUrl: uploadedBirCorUrl,
    });

    clearMerchantRegistrationDraft();
    setHasRestoredDraft(false);
    await retrySession();
    router.replace("/(web)/auth/verification");
  };

  const handleSubmitForm = async () => {
    setBanner(null);
    setSubmittedAttempt(true);

    const orderedErrorKeys: StoreRegistrationFieldKey[] = [
      "storeName",
      "storePhone",
      "categories",
      "description",
      "operatingHours",
      "barangay",
      "addressText",
      "location",
      "ownerName",
      "email",
      "password",
      "confirmPassword",
      "document",
    ];
    const firstKey = orderedErrorKeys.find((k) => Boolean(fieldErrors[k]));
    if (firstKey && fieldErrors[firstKey]) {
      setValidationPrompt({
        title: "Required Field Needed",
        message: fieldErrors[firstKey]!,
      });
      return;
    }

    if (!termsAgreed) {
      setValidationPrompt({
        title: "Terms & Conditions Required",
        message:
          "Please review and agree to the Store Merchant Terms & Conditions before submitting.",
      });
      return;
    }

    if (isResubmitMode && identity?.id && resubmitStoreId) {
      setLoading(true);
      try {
        let permitUrl = existingPermitUrl;
        if (documentAsset) {
          const uploadRes = await uploadStoreVerificationDocument(
            documentAsset.blobOrUri,
            identity.id,
            { mimeType: documentAsset.mimeType }
          );
          if (!uploadRes.publicUrl) {
            throw new Error(
              uploadRes.error || "Could not upload Business Permit photo. Please retry."
            );
          }
          permitUrl = uploadRes.publicUrl;
        }

        let coverUrl = existingCoverUrl;
        if (storefrontPhotoAsset) {
          const coverUploadRes = await uploadStoreCoverPhoto(
            storefrontPhotoAsset.blobOrUri,
            identity.id,
            { mimeType: storefrontPhotoAsset.mimeType }
          );
          if (!coverUploadRes.publicUrl) {
            throw new Error(
              coverUploadRes.error || "Could not upload storefront photo. Please retry."
            );
          }
          coverUrl = coverUploadRes.publicUrl;
        }

        const combinedDescription = buildStoreDescription(categories, description);
        await resubmitMerchantStoreApplication({
          storeId: resubmitStoreId,
          name: storeName,
          categories,
          addressText,
          barangay,
          publicPhone: storePhone,
          description: combinedDescription,
          operatingHours,
          deliveryEnabled: false,
          latitude,
          longitude,
          verificationDocumentUrl: permitUrl,
          coverImageUrl: coverUrl,
        });

        await retrySession();
        router.replace("/(web)/auth/verification");
        return;
      } catch (err: unknown) {
        setBanner({
          type: "error",
          message:
            err instanceof Error
              ? err.message
              : "Could not resubmit your store application. Please try again.",
        });
        scrollToTop();
        return;
      } finally {
        setLoading(false);
      }
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedOwnerPhone = sanitizePhoneNumber(storePhone);

    setLoading(true);
    try {
      const client = getSupabaseClient("merchant");
      const {
        data: { user: existingUser },
      } = await client.auth.getUser();

      if (
        existingUser?.email?.toLowerCase() === normalizedEmail &&
        existingUser.email_confirmed_at
      ) {
        await finalizeStoreSubmission(existingUser.id);
        return;
      }

      const signUpResult = await signUp(
        ownerName.trim(),
        normalizedEmail,
        password,
        normalizedOwnerPhone
      );

      if (signUpResult?.isExistingUser) {
        setShowExistingAccountModal(true);
        return;
      }

      const {
        data: { user: nextUser },
      } = await client.auth.getUser();

      if (nextUser && nextUser.email_confirmed_at) {
        await finalizeStoreSubmission(nextUser.id);
        return;
      }

      setOtpCode("");
      setOtpCooldownUntil(Date.now() + 60_000);
      setStep("otp");
      setBanner({
        type: "success",
        message: `We sent a 6-digit confirmation code to ${normalizedEmail}. Enter it below to finish submitting your store.`,
      });
      scrollToTop();
    } catch (err: unknown) {
      const rawMsg =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message.toLowerCase()
          : "";
      if (rawMsg.includes("already registered") || rawMsg.includes("already been registered")) {
        setShowExistingAccountModal(true);
        return;
      }
      const msg = authMessage(err);
      const errMessage =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message
          : "";
      const hasCode = typeof err === "object" && err !== null && "code" in err;
      setBanner({
        type: "error",
        message: errMessage && !hasCode ? errMessage : msg,
      });
      scrollToTop();
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtpAndSubmit = async () => {
    if (otpCode.length !== 6) {
      setBanner({ type: "error", message: "Enter the 6-digit numeric confirmation code." });
      scrollToTop();
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    setBanner(null);
    setLoading(true);
    try {
      const client = getSupabaseClient("merchant");
      const {
        data: { user: existingUser },
      } = await client.auth.getUser();

      let userId =
        existingUser?.email?.toLowerCase() === normalizedEmail &&
        existingUser.email_confirmed_at
          ? existingUser.id
          : undefined;

      if (!userId) {
        await verifyCode(normalizedEmail, otpCode, "signup");
        const {
          data: { user: verifiedUser },
        } = await client.auth.getUser();
        if (!verifiedUser) {
          throw new Error("Verification succeeded, please try submitting again.");
        }
        userId = verifiedUser.id;
      }

      await finalizeStoreSubmission(userId);
    } catch (err: unknown) {
      const rawMsg =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message.toLowerCase()
          : "";
      if (rawMsg.includes("already registered") || rawMsg.includes("already been registered")) {
        setShowExistingAccountModal(true);
        return;
      }
      const msg = authMessage(err);
      const errMessage =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message: unknown }).message === "string"
          ? (err as { message: string }).message
          : "";
      const hasCode = typeof err === "object" && err !== null && "code" in err;
      setBanner({
        type: "error",
        message: errMessage && !hasCode ? errMessage : msg,
      });
      scrollToTop();
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending) return;
    setBanner(null);
    setResending(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      await resendConfirmation(normalizedEmail);
      setOtpCooldownUntil(Date.now() + 60_000);
      setBanner({
        type: "success",
        message: `Sent a fresh 6-digit code to ${normalizedEmail}.`,
      });
    } catch (err: unknown) {
      setBanner({ type: "error", message: authMessage(err) });
      scrollToTop();
    } finally {
      setResending(false);
    }
  };

  const handleSelectTimeSlot = (slot: string) => {
    markTouched("operatingHours");
    if (timePickerTarget === "open") {
      setOpenTime(slot);
      const nextOpenMins = parseOperatingTimeMinutes(slot);
      const currCloseMins = parseOperatingTimeMinutes(closeTime);
      if (nextOpenMins !== null && (currCloseMins === null || currCloseMins <= nextOpenMins)) {
        const nextValidClose = STORE_OPERATING_TIME_OPTIONS.find((candidate) => {
          const mins = parseOperatingTimeMinutes(candidate);
          return mins !== null && mins > nextOpenMins;
        });
        if (nextValidClose) setCloseTime(nextValidClose);
      }
    } else if (timePickerTarget === "close") {
      setCloseTime(slot);
    }
    setTimePickerTarget(null);
  };

  const openMinutes = parseOperatingTimeMinutes(openTime);

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Top Navigation Strip: Back to Home Top-Left & Branding Top-Right */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-[1000px] self-center px-4 sm:px-6 lg:px-8 py-3 flex-row items-center justify-between gap-3">
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.replace("/welcome")}
            className="flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-gray-200 active:bg-gray-100 shadow-2xs cursor-pointer"
          >
            <Ionicons name="arrow-back" size={12} color="#374151" />
            <Text className="text-[11px] font-semibold text-gray-700">Back to Welcome Page</Text>
          </Pressable>

          <View className="flex-row items-center gap-2">
            <View className="w-7 h-7 rounded-lg bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shadow-2xs">
              <Image
                source={mffLogo}
                style={{ width: 22, height: 22, borderRadius: 4 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <Text className="text-gray-900 text-sm font-bold tracking-tight">
              Mati FoodFinder
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        ref={scrollViewRef}
        onScroll={(e) => {
          scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: keyboardHeight > 0 ? keyboardHeight + 48 : 16,
        }}
      >
        <View className="w-full max-w-[1000px] self-center px-4 sm:px-6 lg:px-8 py-5">

          {/* Header */}
          <View className="mb-5">
            <Text className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">
              {step === "otp"
                ? "Verify Owner Email"
                : isResubmitMode
                  ? "Update & Resubmit Store Application"
                  : "Register Your Store"}
            </Text>
            <Text className="text-gray-500 text-xs mt-1 leading-relaxed">
              {step === "otp"
                ? "Confirm your email to complete your merchant application."
                : isResubmitMode
                  ? "Your existing store details are preserved below. Update only what was requested and resubmit."
                  : "Provide accurate store details, pinpoint your location in Mati City, and upload verification."}
            </Text>
          </View>

          {isResubmitMode && resubmitRevisionNote && step === "form" && (
            <View className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
              <View className="flex-row items-center gap-1.5 mb-1">
                <Ionicons name="create-outline" size={14} color="#B45309" />
                <Text className="text-[11px] font-bold text-amber-900 uppercase tracking-wider">
                  Requested Changes
                </Text>
              </View>
              <Text className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
                {resubmitRevisionNote}
              </Text>
            </View>
          )}

          {hasRestoredDraft && step === "form" && (
            <View className="flex-row flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 mb-4">
              <View className="flex-row items-center gap-2 flex-1 min-w-[200px]">
                <Ionicons name="document-text-outline" size={15} color="#B45309" />
                <Text className="text-[11px] font-medium text-amber-900 flex-1">
                  Saved registration draft restored. Re-enter your password for security before submitting.
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <Pressable
                  onPress={handleClearDraft}
                  className="flex-row items-center gap-1 px-2.5 py-1 rounded-md bg-red-50/80 border border-red-200 hover:bg-red-100 active:bg-red-200 transition-colors cursor-pointer shadow-2xs"
                  accessibilityRole="button"
                  accessibilityLabel="Clear Draft Form"
                >
                  <Ionicons name="trash-outline" size={12} color="#DC2626" />
                  <Text className="text-[11px] font-bold text-red-700">
                    Clear Draft
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setHasRestoredDraft(false)}
                  className="p-1 rounded hover:bg-amber-100 cursor-pointer"
                  accessibilityLabel="Dismiss draft notification"
                >
                  <Ionicons name="close" size={14} color="#92400E" />
                </Pressable>
              </View>
            </View>
          )}

          <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />

          {step === "otp" ? (
            <View className="bg-white border border-gray-200/90 rounded-2xl p-6 max-w-[460px] self-center w-full mt-2 shadow-sm">
              <View className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-100 items-center justify-center self-center mb-3">
                <Ionicons name="mail-open-outline" size={24} color="#EA5410" />
              </View>

              <Text className="text-base font-bold text-gray-900 text-center">
                Enter 6-Digit Confirmation Code
              </Text>
              <Text className="text-xs text-gray-500 text-center mt-1 mb-5 leading-relaxed">
                Sent to{" "}
                <Text className="text-gray-900 font-semibold">
                  {email.trim().toLowerCase()}
                </Text>
              </Text>

              <View className="relative mb-5">
                <View className="flex-row justify-center gap-2">
                  {[0, 1, 2, 3, 4, 5].map((index) => {
                    const digit = otpCode[index] || "";
                    const isCurrent = otpCode.length === index;
                    return (
                      <View
                        key={index}
                        className={`flex-1 max-w-[48px] h-14 rounded-2xl border-2 items-center justify-center ${
                          isCurrent
                            ? "border-[#EA5410] bg-white shadow-2xs"
                            : digit
                              ? "border-gray-400 bg-white"
                              : "border-gray-200 bg-gray-50"
                        }`}
                      >
                        <Text className="text-2xl font-black text-gray-900">{digit}</Text>
                      </View>
                    );
                  })}
                </View>
                <TextInput
                  accessibilityLabel="6-Digit Confirmation Code"
                  value={otpCode}
                  onChangeText={(text) => setOtpCode(filterOtpInput(text))}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus={true}
                  editable={!loading}
                  onSubmitEditing={handleVerifyOtpAndSubmit}
                  className="absolute inset-0 opacity-0 text-transparent"
                />
              </View>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Verify and Submit Store Application"
                onPress={handleVerifyOtpAndSubmit}
                disabled={loading || otpCode.length !== 6}
                className={`w-full py-3 rounded-xl items-center transition-colors ${
                  loading || otpCode.length !== 6
                    ? "bg-orange-300"
                    : "bg-[#EA5410] hover:bg-[#D04508]"
                }`}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <Text className="text-white font-bold text-xs tracking-wide">
                    Verify & Submit Store Application
                  </Text>
                )}
              </Pressable>

              <View className="flex-row items-center justify-between mt-4 pt-3 border-t border-gray-100">
                {resendCooldown > 0 ? (
                  <Text className="text-[11px] font-medium text-gray-400">
                    Resend code in <Text className="font-bold text-gray-600">{resendCooldown}s</Text>
                  </Text>
                ) : (
                  <Pressable onPress={handleResendOtp} disabled={resending || loading}>
                    <Text className="text-[11px] font-semibold text-[#EA5410] hover:underline">
                      {resending ? "Sending code..." : "Didn't get the code? Resend"}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  onPress={() => {
                    setBanner(null);
                    setStep("form");
                    scrollToTop();
                  }}
                  disabled={loading}
                >
                  <Text className="text-[11px] font-semibold text-gray-500 hover:text-gray-800">
                    Edit details
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View className="gap-5 pb-6">
              {/* Section 1: Store Information */}
              <View
                className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs"
                style={{ zIndex: 30, overflow: "visible" }}
              >
                <View className="flex-row items-center justify-between mb-4 pb-3 border-b border-gray-100">
                  <View className="flex-row items-center gap-2">
                    <View className="w-6 h-6 rounded-md bg-orange-100 items-center justify-center">
                      <Ionicons name="storefront-outline" size={13} color="#EA5410" />
                    </View>
                    <Text className="text-sm font-bold text-gray-900">1. Store Information</Text>
                  </View>
                  {hasDraftContent && !hasRestoredDraft && (
                    <Pressable
                      onPress={handleClearDraft}
                      className="flex-row items-center gap-1.5 px-2.5 py-1 rounded-lg bg-red-50/80 border border-red-200 hover:bg-red-100 active:bg-red-200 transition-colors cursor-pointer"
                      accessibilityRole="button"
                      accessibilityLabel="Clear Draft Form"
                    >
                      <Ionicons name="trash-outline" size={12} color="#DC2626" />
                      <Text className="text-[11px] font-bold text-red-700">Clear Draft</Text>
                    </Pressable>
                  )}
                </View>

                <View className="gap-3.5">
                  <View className="flex-col md:flex-row gap-3.5">
                    <View className="flex-1">
                      <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                        Store Name *
                      </Text>
                      <TextInput
                        value={storeName}
                        onChangeText={(text) => setStoreName(filterStoreNameInput(text))}
                        onBlur={() => markTouched("storeName")}
                        maxLength={120}
                        placeholder="e.g. Baywalk Native Kitchen"
                        className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                          getVisibleError("storeName") ? "border-red-400" : "border-gray-200"
                        }`}
                        placeholderTextColor="#9CA3AF"
                      />
                      <FieldErrorText message={getVisibleError("storeName")} />
                    </View>

                    <View className="flex-1">
                      <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                        Store Contact Phone *
                      </Text>
                      <TextInput
                        value={storePhone}
                        onChangeText={(text) => setStorePhone(filterPhoneInput(text))}
                        onBlur={() => markTouched("storePhone")}
                        maxLength={13}
                        placeholder="0912 345 6789"
                        keyboardType="phone-pad"
                        inputMode="tel"
                        className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                          getVisibleError("storePhone") ? "border-red-400" : "border-gray-200"
                        }`}
                        placeholderTextColor="#9CA3AF"
                      />
                      <FieldErrorText message={getVisibleError("storePhone")} />
                    </View>
                  </View>

                  <View>
                    <View className="flex-row items-center justify-between mb-1.5 ml-0.5">
                      <Text className="text-[11px] font-semibold text-gray-700">
                        Choose Store Categories *
                      </Text>
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: allPresetCategoriesSelected }}
                        onPress={handleToggleSelectAllCategories}
                        className="flex-row items-center gap-1.5 py-0.5 px-1.5 rounded-md hover:bg-orange-50"
                      >
                        <Ionicons
                          name={allPresetCategoriesSelected ? "checkbox" : "square-outline"}
                          size={14}
                          color={allPresetCategoriesSelected ? "#EA5410" : "#6B7280"}
                        />
                        <Text
                          className={`text-[11px] font-semibold ${
                            allPresetCategoriesSelected ? "text-[#EA5410]" : "text-gray-600"
                          }`}
                        >
                          Select all
                        </Text>
                      </Pressable>
                    </View>
                    <View className="flex-row flex-wrap gap-2">
                      {STORE_CUISINE_OPTIONS.map((item) => {
                        const selected = categories.includes(item);
                        return (
                          <Pressable
                            key={item}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected }}
                            onPress={() => handleToggleCategory(item)}
                            className={`px-3 py-1.5 rounded-lg border flex-row items-center gap-1.5 transition-colors ${
                              selected
                                ? "bg-orange-50 border-[#EA5410]"
                                : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                            }`}
                          >
                            <Ionicons
                              name={selected ? "checkmark-circle" : "add-circle-outline"}
                              size={13}
                              color={selected ? "#EA5410" : "#6B7280"}
                            />
                            <Text
                              className={`text-[11px] font-semibold ${
                                selected ? "text-[#EA5410]" : "text-gray-700"
                              }`}
                            >
                              {item}
                            </Text>
                          </Pressable>
                        );
                      })}
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: otherCategoryEnabled }}
                        onPress={handleToggleOtherCategory}
                        className={`px-3 py-1.5 rounded-lg border flex-row items-center gap-1.5 transition-colors ${
                          otherCategoryEnabled
                            ? "bg-orange-50 border-[#EA5410]"
                            : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                        }`}
                      >
                        <Ionicons
                          name={otherCategoryEnabled ? "checkmark-circle" : "add-circle-outline"}
                          size={13}
                          color={otherCategoryEnabled ? "#EA5410" : "#6B7280"}
                        />
                        <Text
                          className={`text-[11px] font-semibold ${
                            otherCategoryEnabled ? "text-[#EA5410]" : "text-gray-700"
                          }`}
                        >
                          Others, please specify:
                        </Text>
                      </Pressable>
                    </View>
                    {otherCategoryEnabled && (
                      <View className="mt-2">
                        <TextInput
                          value={otherCategoryInput}
                          onChangeText={handleChangeOtherCategoryInput}
                          onBlur={() => markTouched("categories")}
                          maxLength={120}
                          placeholder="e.g. Vegan, Desserts, Korean"
                          className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white"
                          placeholderTextColor="#9CA3AF"
                        />
                        <Text className="text-[10px] text-gray-500 mt-1 ml-0.5">
                          Separate multiple categories with a comma (e.g. Vegan, Desserts).
                        </Text>
                      </View>
                    )}
                    <FieldErrorText message={getVisibleError("categories")} />
                  </View>

                  <View>
                    <View className="flex-row items-center justify-between mb-1 ml-0.5">
                      <Text className="text-[11px] font-semibold text-gray-700">
                        Store Description & Specialty
                      </Text>
                      <Text className="text-[10px] text-gray-400">
                        {description.length}/1000 chars
                      </Text>
                    </View>
                    <TextInput
                      value={description}
                      onChangeText={(text) => setDescription(filterDescriptionInput(text))}
                      onBlur={() => markTouched("description")}
                      maxLength={1000}
                      placeholder="Signature dishes, dining setup, or service notes"
                      multiline
                      numberOfLines={4}
                      className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                        getVisibleError("description") ? "border-red-400" : "border-gray-200"
                      }`}
                      placeholderTextColor="#9CA3AF"
                      style={{
                        minHeight: 58,
                        height: 110,
                        textAlignVertical: "top",
                        ...(Platform.OS === "web"
                          ? ({ resize: "vertical", overflow: "auto" } as any)
                          : {}),
                      }}
                    />
                    <FieldErrorText message={getVisibleError("description")} />
                  </View>

                  {/* Structured Operating Hours Selector */}
                  <View
                    className="bg-gray-50/70 border border-gray-200/90 rounded-xl p-3.5 gap-3"
                    style={{ zIndex: 30, overflow: "visible" }}
                  >
                    {timePickerTarget !== null && (
                      <Pressable
                        onPress={() => setTimePickerTarget(null)}
                        accessibilityRole="button"
                        accessibilityLabel="Close time selector"
                        style={
                          Platform.OS === "web"
                            ? ({ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 40 } as any)
                            : { position: "absolute", top: -1000, left: -1000, right: -1000, bottom: -1000, zIndex: 40 }
                        }
                      />
                    )}
                    <View className="flex-row items-center justify-between gap-3">
                      <View className="flex-1">
                        <Text className="text-[11px] font-semibold text-gray-800">
                          Operating Hours *
                        </Text>
                      </View>
                      <View className="flex-row items-center gap-2">
                        <Text className="text-[11px] font-semibold text-gray-700">Open 24 Hours</Text>
                        <Switch
                          value={isOpen24Hours}
                          onValueChange={(next) => {
                            markTouched("operatingHours");
                            setIsOpen24Hours(next);
                          }}
                          trackColor={{ false: "#D1D5DB", true: "#FB923C" }}
                          thumbColor={isOpen24Hours ? "#EA5410" : "#F9FAFB"}
                        />
                      </View>
                    </View>

                    {!isOpen24Hours ? (
                      <View className="flex-col md:flex-row gap-3" style={{ zIndex: 50, overflow: "visible" }}>
                        <View
                          className="flex-1"
                          style={{ position: "relative", zIndex: timePickerTarget === "open" ? 50 : 10 }}
                        >
                          <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                            Opening Time *
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Select opening time"
                            onPress={() =>
                              setTimePickerTarget((prev) => (prev === "open" ? null : "open"))
                            }
                            className={`w-full bg-white border rounded-lg px-3 py-2.5 flex-row items-center justify-between cursor-pointer ${
                              getVisibleError("operatingHours")
                                ? "border-red-400"
                                : timePickerTarget === "open"
                                  ? "border-[#EA5410]"
                                  : "border-gray-200"
                            }`}
                          >
                            <View className="flex-row items-center gap-2">
                              <Ionicons name="time-outline" size={14} color="#EA5410" />
                              <Text className="text-xs font-semibold text-gray-900">{openTime}</Text>
                            </View>
                            <Ionicons
                              name={timePickerTarget === "open" ? "chevron-up" : "chevron-down"}
                              size={14}
                              color="#6B7280"
                            />
                          </Pressable>

                          {timePickerTarget === "open" && (
                            <View
                              className="bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden"
                              style={{
                                position: "absolute",
                                top: "100%",
                                left: 0,
                                right: 0,
                                marginTop: 4,
                                zIndex: 50,
                              }}
                            >
                              <ScrollView className="max-h-56 p-1.5" nestedScrollEnabled>
                                {STORE_OPERATING_TIME_OPTIONS.map((slot) => {
                                  const isSelected = slot === openTime;
                                  return (
                                    <Pressable
                                      key={slot}
                                      onPress={() => handleSelectTimeSlot(slot)}
                                      className={`px-3 py-2 rounded-lg flex-row items-center justify-between mb-0.5 cursor-pointer ${
                                        isSelected
                                          ? "bg-orange-50 border border-[#EA5410]"
                                          : "hover:bg-gray-50"
                                      }`}
                                    >
                                      <Text
                                        className={`text-xs font-semibold ${
                                          isSelected ? "text-[#EA5410]" : "text-gray-800"
                                        }`}
                                      >
                                        {slot}
                                      </Text>
                                      {isSelected && (
                                        <Ionicons name="checkmark" size={14} color="#EA5410" />
                                      )}
                                    </Pressable>
                                  );
                                })}
                              </ScrollView>
                            </View>
                          )}
                        </View>

                        <View
                          className="flex-1"
                          style={{ position: "relative", zIndex: timePickerTarget === "close" ? 50 : 10 }}
                        >
                          <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                            Closing Time *
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Select closing time"
                            onPress={() =>
                              setTimePickerTarget((prev) => (prev === "close" ? null : "close"))
                            }
                            className={`w-full bg-white border rounded-lg px-3 py-2.5 flex-row items-center justify-between cursor-pointer ${
                              getVisibleError("operatingHours")
                                ? "border-red-400"
                                : timePickerTarget === "close"
                                  ? "border-[#EA5410]"
                                  : "border-gray-200"
                            }`}
                          >
                            <View className="flex-row items-center gap-2">
                              <Ionicons name="time-outline" size={14} color="#EA5410" />
                              <Text className="text-xs font-semibold text-gray-900">{closeTime}</Text>
                            </View>
                            <Ionicons
                              name={timePickerTarget === "close" ? "chevron-up" : "chevron-down"}
                              size={14}
                              color="#6B7280"
                            />
                          </Pressable>

                          {timePickerTarget === "close" && (
                            <View
                              className="bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden"
                              style={{
                                position: "absolute",
                                top: "100%",
                                left: 0,
                                right: 0,
                                marginTop: 4,
                                zIndex: 50,
                              }}
                            >
                              <ScrollView className="max-h-56 p-1.5" nestedScrollEnabled>
                                {STORE_OPERATING_TIME_OPTIONS.map((slot) => {
                                  const isSelected = slot === closeTime;
                                  const slotMins = parseOperatingTimeMinutes(slot);
                                  const isEarlierOrEqual =
                                    openMinutes !== null &&
                                    slotMins !== null &&
                                    slotMins <= openMinutes;

                                  return (
                                    <Pressable
                                      key={slot}
                                      disabled={isEarlierOrEqual}
                                      onPress={() => handleSelectTimeSlot(slot)}
                                      className={`px-3 py-2 rounded-lg flex-row items-center justify-between mb-0.5 ${
                                        isSelected
                                          ? "bg-orange-50 border border-[#EA5410] cursor-pointer"
                                          : isEarlierOrEqual
                                            ? "opacity-40 cursor-not-allowed"
                                            : "hover:bg-gray-50 cursor-pointer"
                                      }`}
                                    >
                                      <Text
                                        className={`text-xs font-semibold ${
                                          isSelected ? "text-[#EA5410]" : "text-gray-800"
                                        }`}
                                      >
                                        {slot}
                                      </Text>
                                      {isSelected && (
                                        <Ionicons name="checkmark" size={14} color="#EA5410" />
                                      )}
                                    </Pressable>
                                  );
                                })}
                              </ScrollView>
                            </View>
                          )}
                        </View>
                      </View>
                    ) : (
                      <View className="flex-row items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg">
                        <Ionicons name="time" size={14} color="#059669" />
                        <Text className="text-[11px] font-semibold text-emerald-800">
                          Your store schedule will display as Open 24 Hours.
                        </Text>
                      </View>
                    )}

                    <FieldErrorText message={getVisibleError("operatingHours")} />
                  </View>
                </View>
              </View>

              {/* Section 2: Address */}
              <View className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
                <View className="flex-row items-center gap-2 mb-4 pb-3 border-b border-gray-100">
                  <View className="w-6 h-6 rounded-md bg-orange-100 items-center justify-center">
                    <Ionicons name="map-outline" size={13} color="#EA5410" />
                  </View>
                  <Text className="text-sm font-bold text-gray-900">
                    2. Store Address
                  </Text>
                </View>

                <View className="gap-3.5">
                  <BarangayAutofillInput
                    value={barangay}
                    onSelectBarangay={handleSelectBarangay}
                    label="Barangay (Mati City) *"
                    placeholder="Type to search official Mati barangay..."
                    error={getVisibleError("barangay")}
                    containerClassName="mb-1"
                  />

                  <View>
                    <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                      Complete Street Address & Landmark *
                    </Text>
                    <TextInput
                      value={addressText}
                      onChangeText={(text) => setAddressText(filterAddressInput(text))}
                      onBlur={() => markTouched("addressText")}
                      maxLength={250}
                      placeholder="e.g. Magsaysay St, across Public Market, Mati City"
                      className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                        getVisibleError("addressText") ? "border-red-400" : "border-gray-200"
                      }`}
                      placeholderTextColor="#9CA3AF"
                    />
                    <FieldErrorText message={getVisibleError("addressText")} />
                  </View>

                  <View>
                    <View className="flex-row flex-wrap items-center justify-between gap-2 mb-1.5 ml-0.5">
                      <Text className="text-[11px] font-semibold text-gray-700">
                        Pin Exact Store Location on Map (Mati City) *
                      </Text>
                      {!mapInMatiBounds && (
                        <View className="px-2 py-0.5 rounded-full bg-red-50">
                          <Text className="text-[10px] font-semibold text-red-700">
                            Outside Mati City bounds
                          </Text>
                        </View>
                      )}
                    </View>
                    <StoreMapPicker
                      latitude={latitude}
                      longitude={longitude}
                      onChange={handleMapPinChange}
                      onError={handleMapError}
                      onClearError={handleClearMapError}
                    />
                    <FieldErrorText message={getVisibleError("location")} />
                  </View>
                </View>
              </View>

              {/* Section 3: Personal Information / Verification Documents */}
              <View className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
                <View className="flex-row items-center gap-2 mb-4 pb-3 border-b border-gray-100">
                  <View className="w-6 h-6 rounded-md bg-orange-100 items-center justify-center">
                    <Ionicons
                      name={isResubmitMode ? "document-text-outline" : "person-outline"}
                      size={13}
                      color="#EA5410"
                    />
                  </View>
                  <Text className="text-sm font-bold text-gray-900">
                    {isResubmitMode ? "3. Verification & Photos" : "3. Personal Information"}
                  </Text>
                </View>

                <View className="gap-3.5">
                  {!isResubmitMode ? (
                    <>
                  <View>
                    <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                      Full Name *
                    </Text>
                    <TextInput
                      value={ownerName}
                      onChangeText={(text) => setOwnerName(filterOwnerNameInput(text))}
                      onBlur={() => markTouched("ownerName")}
                      maxLength={100}
                      placeholder="Full name"
                      className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                        getVisibleError("ownerName") ? "border-red-400" : "border-gray-200"
                      }`}
                      placeholderTextColor="#9CA3AF"
                    />
                    <FieldErrorText message={getVisibleError("ownerName")} />
                  </View>

                  <View>
                    <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                      Email Address *
                    </Text>
                    <TextInput
                      value={email}
                      onChangeText={(text) => setEmail(filterEmailInput(text))}
                      onBlur={() => markTouched("email")}
                      maxLength={254}
                      placeholder="owner@example.com"
                      keyboardType="email-address"
                      inputMode="email"
                      autoCapitalize="none"
                      autoComplete="email"
                      className={`w-full bg-gray-50 border rounded-lg px-3 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                        getVisibleError("email") ? "border-red-400" : "border-gray-200"
                      }`}
                      placeholderTextColor="#9CA3AF"
                    />
                    <FieldErrorText message={getVisibleError("email")} />
                  </View>

                  <View className="flex-col md:flex-row gap-3.5">
                    <View className="flex-1 min-w-0">
                      <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                        Password *
                      </Text>
                      <View className="relative flex-row items-center">
                        <TextInput
                          value={password}
                          onChangeText={(text) => setPassword(text.slice(0, 128))}
                          onBlur={() => markTouched("password")}
                          maxLength={128}
                          placeholder="Create a secure password"
                          secureTextEntry={!showPassword}
                          className={`w-full bg-gray-50 border rounded-lg pl-3 pr-10 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                            getVisibleError("password") ? "border-red-400" : "border-gray-200"
                          }`}
                          placeholderTextColor="#9CA3AF"
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                          onPress={() => setShowPassword(!showPassword)}
                          className="absolute right-3 z-10"
                        >
                          <Ionicons
                            name={showPassword ? "eye-off-outline" : "eye-outline"}
                            size={15}
                            color="#6B7280"
                          />
                        </Pressable>
                      </View>
                      <LivePasswordSentence
                        password={password}
                        evaluation={passwordEval}
                        showErrorState={Boolean(getVisibleError("password"))}
                      />
                    </View>

                    <View className="flex-1 min-w-0">
                      <Text className="text-[11px] font-semibold text-gray-700 mb-1 ml-0.5">
                        Confirm Password *
                      </Text>
                      <View className="relative flex-row items-center">
                        <TextInput
                          value={confirmPassword}
                          onChangeText={(text) => setConfirmPassword(text.slice(0, 128))}
                          onBlur={() => markTouched("confirmPassword")}
                          maxLength={128}
                          placeholder="Re-enter your password"
                          secureTextEntry={!showConfirmPassword}
                          className={`w-full bg-gray-50 border rounded-lg pl-3 pr-10 py-2.5 text-xs text-gray-900 focus:border-[#EA5410] focus:bg-white ${
                            getVisibleError("confirmPassword") ||
                            (confirmPassword.length > 0 && confirmPassword !== password)
                              ? "border-red-400"
                              : "border-gray-200"
                          }`}
                          placeholderTextColor="#9CA3AF"
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                          }
                          onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                          className="absolute right-3 z-10"
                        >
                          <Ionicons
                            name={showConfirmPassword ? "eye-off-outline" : "eye-outline"}
                            size={15}
                            color="#6B7280"
                          />
                        </Pressable>
                      </View>
                      {confirmPassword.length > 0 && confirmPassword === password ? (
                        <View className="flex-row items-center gap-1 mt-1.5 ml-0.5">
                          <Ionicons name="checkmark-circle" size={13} color="#059669" />
                          <Text className="text-[11px] font-semibold text-emerald-700 flex-1">
                            Passwords match.
                          </Text>
                        </View>
                      ) : confirmPassword.length > 0 && confirmPassword !== password ? (
                        <View className="flex-row items-center gap-1 mt-1.5 ml-0.5">
                          <Ionicons
                            name="alert-circle-outline"
                            size={12}
                            color={submittedAttempt || touched.confirmPassword ? "#DC2626" : "#EA5410"}
                          />
                          <Text
                            className={`text-[11px] font-medium flex-1 ${
                              submittedAttempt || touched.confirmPassword
                                ? "text-red-600"
                                : "text-[#EA5410]"
                            }`}
                          >
                            Passwords do not match.
                          </Text>
                        </View>
                      ) : (
                        <FieldErrorText message={getVisibleError("confirmPassword")} />
                      )}
                    </View>
                  </View>
                    </>
                  ) : null}

                  <View>
                    <Text className="text-[11px] font-semibold text-gray-700 mb-1.5 ml-0.5">
                      Business Permit *
                    </Text>
                    <Pressable
                      ref={dropZoneRef}
                      accessibilityRole="button"
                      accessibilityLabel="Upload business permit"
                      onPress={handlePickDocument}
                      className={`w-full rounded-xl border-2 border-dashed p-5 items-center justify-center transition-colors ${
                        isDraggingDoc
                          ? "bg-orange-50/70 border-[#EA5410]"
                          : documentAsset || existingPermitUrl
                            ? "bg-emerald-50 border-emerald-300"
                            : getVisibleError("document")
                              ? "bg-red-50/40 border-red-400"
                              : "bg-gray-50 border-gray-300 hover:bg-gray-100"
                      }`}
                    >
                      {documentAsset ? (
                        <View className="w-full flex-row items-center gap-3">
                          {documentAsset.previewUri ? (
                            <Image
                              source={{ uri: documentAsset.previewUri }}
                              className="w-12 h-12 rounded-lg border border-gray-200"
                              resizeMode="cover"
                            />
                          ) : null}
                          <View className="flex-1 min-w-0">
                            <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                              {documentAsset.fileName}
                            </Text>
                            <Text className="text-[11px] text-gray-500 mt-0.5">
                              {isDraggingDoc
                                ? "Drop photo to replace Business Permit"
                                : "Click or drag & drop a file to replace photo"}
                            </Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={18} color="#059669" />
                        </View>
                      ) : existingPermitUrl ? (
                        <View className="w-full flex-row items-center gap-3">
                          <Image
                            source={{ uri: existingPermitUrl }}
                            className="w-12 h-12 rounded-lg border border-gray-200"
                            resizeMode="cover"
                          />
                          <View className="flex-1 min-w-0">
                            <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                              Current Business Permit on file
                            </Text>
                            <Text className="text-[11px] text-gray-500 mt-0.5">
                              Click or drag & drop to upload a clearer Business Permit
                            </Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={18} color="#059669" />
                        </View>
                      ) : (
                        <>
                          <Ionicons
                            name="cloud-upload-outline"
                            size={24}
                            color="#EA5410"
                          />
                          <Text className="text-gray-700 font-semibold text-xs mt-1.5 text-center">
                            {isDraggingDoc
                              ? "Drop your Business Permit Photo here"
                              : "Click to upload or drag & drop your Business Permit Photo"}
                          </Text>
                          <Text className="text-gray-400 text-[10px] mt-0.5">
                            JPEG, PNG, or WebP up to 5MB
                          </Text>
                        </>
                      )}
                    </Pressable>
                    <FieldErrorText message={getVisibleError("document")} />
                  </View>

                  <View className="bg-gray-50 border border-gray-200 rounded-xl p-3.5 gap-3">
                    <View>
                      <Text className="text-[11px] font-semibold text-gray-700">
                        BIR Tax Classification
                      </Text>
                      <Text className="text-[10px] text-gray-500 mt-0.5">
                        Small karenderias below PHP 3M annual sales keep Non-VAT. VAT-Registered stores upload BIR Form 2303.
                      </Text>
                      <View className="flex-row gap-2 mt-2">
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setTaxClassification("non_vat")}
                          className={`flex-1 py-2 px-3 rounded-lg border ${
                            taxClassification === "non_vat"
                              ? "bg-orange-50 border-[#EA5410]"
                              : "bg-white border-gray-200"
                          }`}
                        >
                          <Text
                            className={`text-[11px] font-bold text-center ${
                              taxClassification === "non_vat" ? "text-[#EA5410]" : "text-gray-700"
                            }`}
                          >
                            Non-VAT (Default)
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setTaxClassification("vat_registered")}
                          className={`flex-1 py-2 px-3 rounded-lg border ${
                            taxClassification === "vat_registered"
                              ? "bg-orange-50 border-[#EA5410]"
                              : "bg-white border-gray-200"
                          }`}
                        >
                          <Text
                            className={`text-[11px] font-bold text-center ${
                              taxClassification === "vat_registered"
                                ? "text-[#EA5410]"
                                : "text-gray-700"
                            }`}
                          >
                            VAT-Registered (12%)
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <View>
                      <Text className="text-[11px] font-semibold text-gray-700 mb-1">
                        BIR TIN (Optional for Non-VAT)
                      </Text>
                      <TextInput
                        value={taxTin}
                        onChangeText={setTaxTin}
                        placeholder="000-000-000-000"
                        placeholderTextColor="#9CA3AF"
                        className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-900"
                      />
                    </View>

                    {taxClassification === "vat_registered" ? (
                      <View>
                        <Text className="text-[11px] font-semibold text-gray-700 mb-1.5">
                          BIR Form 2303 (Certificate of Registration) *
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={handlePickBirCor}
                          className={`w-full rounded-xl border-2 border-dashed p-3.5 items-center justify-center ${
                            birCorAsset
                              ? "bg-emerald-50 border-emerald-300"
                              : "bg-white border-gray-300 hover:bg-gray-100"
                          }`}
                        >
                          <Text className="text-xs font-semibold text-gray-700">
                            {birCorAsset
                              ? `Selected: ${birCorAsset.fileName}`
                              : "Upload BIR Form 2303 photo (JPEG, PNG, WebP)"}
                          </Text>
                        </Pressable>
                      </View>
                    ) : null}
                  </View>

                  <View>
                    <View className="flex-row items-center justify-between mb-1.5 ml-0.5">
                      <Text className="text-[11px] font-semibold text-gray-700">
                        Storefront Photo (Optional)
                      </Text>
                      {(storefrontPhotoAsset || existingCoverUrl) && (
                        <Pressable
                          onPress={() => {
                            setStorefrontPhotoAsset(null);
                            setExistingCoverUrl(null);
                          }}
                          className="px-2 py-0.5 rounded bg-gray-100 hover:bg-gray-200"
                        >
                          <Text className="text-[10px] font-semibold text-gray-600">Remove</Text>
                        </Pressable>
                      )}
                    </View>
                    <Pressable
                      ref={storefrontDropZoneRef}
                      accessibilityRole="button"
                      accessibilityLabel="Upload storefront photo"
                      onPress={handlePickStorefrontPhoto}
                      className={`w-full rounded-xl border-2 border-dashed p-5 items-center justify-center transition-colors ${
                        isDraggingStorefront
                          ? "bg-orange-50/70 border-[#EA5410]"
                          : storefrontPhotoAsset || existingCoverUrl
                            ? "bg-emerald-50 border-emerald-300"
                            : "bg-gray-50 border-gray-300 hover:bg-gray-100"
                      }`}
                    >
                      {storefrontPhotoAsset ? (
                        <View className="w-full flex-row items-center gap-3">
                          {storefrontPhotoAsset.previewUri ? (
                            <Image
                              source={{ uri: storefrontPhotoAsset.previewUri }}
                              className="w-12 h-12 rounded-lg border border-gray-200"
                              resizeMode="cover"
                            />
                          ) : null}
                          <View className="flex-1 min-w-0">
                            <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                              {storefrontPhotoAsset.fileName}
                            </Text>
                            <Text className="text-[11px] text-gray-500 mt-0.5">
                              {isDraggingStorefront
                                ? "Drop photo to replace Storefront Photo"
                                : "Click or drag & drop to replace Storefront Photo"}
                            </Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={18} color="#059669" />
                        </View>
                      ) : existingCoverUrl ? (
                        <View className="w-full flex-row items-center gap-3">
                          <Image
                            source={{ uri: existingCoverUrl }}
                            className="w-12 h-12 rounded-lg border border-gray-200"
                            resizeMode="cover"
                          />
                          <View className="flex-1 min-w-0">
                            <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                              Current Storefront Photo on file
                            </Text>
                            <Text className="text-[11px] text-gray-500 mt-0.5">
                              Click or drag & drop to replace Storefront Photo
                            </Text>
                          </View>
                          <Ionicons name="checkmark-circle" size={18} color="#059669" />
                        </View>
                      ) : (
                        <>
                          <Ionicons
                            name="storefront-outline"
                            size={24}
                            color="#EA5410"
                          />
                          <Text className="text-gray-700 font-semibold text-xs mt-1.5 text-center">
                            {isDraggingStorefront
                              ? "Drop your Storefront Photo here"
                              : "Click to upload or drag & drop your Storefront Photo"}
                          </Text>
                          <Text className="text-gray-400 text-[10px] mt-0.5 text-center">
                            Automatically used as your Store Profile cover photo once approved (JPEG, PNG, WebP up to 5MB)
                          </Text>
                        </>
                      )}
                    </Pressable>
                  </View>
                </View>
              </View>

              {/* Checkbox Agreement */}
              <View className="bg-white border border-gray-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs">
                <View className="flex-row items-center justify-center gap-2.5">
                  <Pressable
                    onPress={() => setTermsAgreed(!termsAgreed)}
                    className="cursor-pointer"
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: termsAgreed }}
                  >
                    <Ionicons
                      name={termsAgreed ? "checkbox" : "square-outline"}
                      size={20}
                      color={termsAgreed ? "#EA5410" : "#6B7280"}
                    />
                  </Pressable>
                  <Text className="flex-1 text-xs sm:text-[13px] text-gray-700 leading-5">
                    <Text
                      onPress={() => setTermsAgreed(!termsAgreed)}
                      className="cursor-pointer"
                    >
                      I have read and agree to the{" "}
                    </Text>
                    <Text
                      onPress={() => setShowTermsModal(true)}
                      className="font-bold text-blue-600 cursor-pointer"
                    >
                      Privacy Policy
                    </Text>
                    <Text
                      onPress={() => setTermsAgreed(!termsAgreed)}
                      className="cursor-pointer"
                    >
                      {" "}and{" "}
                    </Text>
                    <Text
                      onPress={() => setShowTermsModal(true)}
                      className="font-bold text-blue-600 cursor-pointer"
                    >
                      Terms & Conditions
                    </Text>
                    <Text
                      onPress={() => setTermsAgreed(!termsAgreed)}
                      className="cursor-pointer"
                    >
                      .
                    </Text>
                  </Text>
                </View>
              </View>

              {/* Submit Action */}
              <View className="gap-3">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Submit Store Application"
                  onPress={handleSubmitForm}
                  disabled={loading}
                  className={`w-full py-3 rounded-xl items-center shadow-sm transition-colors cursor-pointer ${
                    !canSubmit
                      ? "bg-gray-300 opacity-60"
                      : "bg-[#EA5410] hover:bg-[#D04508] active:opacity-90"
                  }`}
                  style={{ opacity: !canSubmit ? 0.6 : 1 }}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Text className="text-white font-bold text-xs tracking-wide">
                      {isResubmitMode ? "Resubmit Store Application" : "Submit Store Application"}
                    </Text>
                  )}
                </Pressable>

                <View className="flex-row flex-wrap justify-center items-center gap-1 pb-2">
                  <Text className="text-xs text-gray-500">Already have a merchant account?</Text>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => router.push("/login")}
                    className="cursor-pointer py-0.5"
                  >
                    <Text className="text-xs text-[#EA5410] font-semibold">
                      Sign In
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}
        </View>
      </ScrollView>

      <ActionSuccessModal
        visible={Boolean(validationPrompt)}
        title={validationPrompt?.title || "Required Field Needed"}
        message={validationPrompt?.message}
        buttonLabel={null}
        autoCloseMs={3000}
        centered
        icon="alert-circle"
        iconColor="#D97706"
        iconBgColor="#FEF3C7"
        onClose={() => setValidationPrompt(null)}
      />

      {/* Store Merchant Terms & Conditions Modal */}
      <TermsModal
        visible={showTermsModal}
        role="merchant"
        showAcceptButton={false}
        closeButtonLabel="I Understand"
        onClose={() => setShowTermsModal(false)}
      />

      {/* Email Already Registered Pop-Up Modal */}
      <EmailAlreadyRegisteredModal
        visible={showExistingAccountModal}
        title="Email Already Exists"
        message="Email already exists."
        signInLabel="OK"
        singleAction
        onSignIn={() => setShowExistingAccountModal(false)}
        onCancel={() => setShowExistingAccountModal(false)}
      />
    </SafeAreaView>
  );
}

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  Image,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { BarangayAutofillInput } from "../../../components/ui/BarangayAutofillInput";
import { useSession } from "../../../context/SessionContext";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { authMessage } from "../../../services/auth";
import { ENFORCE_STRICT_PLATFORM_GUARDS, isDesktopDevice } from "../../../lib/platform-policy";
import {
  filterPhoneInput,
  sanitizePhoneNumber,
} from "../../../lib/phone";
import {
  ImageUploadDropzone,
  SelectedMerchantImageAsset,
} from "../../../components/merchant/ImageUploadDropzone";
import { uploadCourierDocument } from "../../../services/storage";
import {
  fetchOwnRiderApplication,
  resubmitRiderApplication,
  splitRiderVehicleInfo,
} from "../../../services/rider-registration";
import { evaluateMerchantPassword } from "../../../services/merchant-registration";
import { TermsModal } from "../../../components/ui/TermsModal";
import { EmailAlreadyRegisteredModal } from "../../../components/ui/EmailAlreadyRegisteredModal";
import { FloatingErrorModal } from "../../../components/ui/FloatingErrorModal";
import { LivePasswordSentence } from "../../../components/auth/LivePasswordSentence";
import { FieldValidationRow } from "../../../components/auth/FieldValidationRow";
import { DriverPageIntro } from "../../../components/ui/DriverPageIntro";
import {
  filterCustomerEmailInput,
  filterCustomerNameInput,
} from "../../../lib/customer-registration";
import {
  type RiderRegistrationFieldKey,
  validateRiderLicenseExpiry,
  validateRiderRegistrationFields,
} from "../../../lib/rider-registration";

const mffLogo = require("../../../assets/logo.jpg");

interface PromptModalState {
  title: string;
  message: string;
  tone?: "error" | "success";
  actionLabel?: string;
  onAction?: () => void;
}

export default function RiderRegisterScreen() {
  const { width, height: windowHeight } = useWindowDimensions();
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string }>();
  const { signUp, verifyCode, resendConfirmation, identity, status } = useSession("rider");
  const isResubmitRequest = params.mode === "resubmit";
  const isResubmitMode =
    isResubmitRequest && status === "authenticated" && Boolean(identity?.id);
  const [step, setStep] = useState<"form" | "otp">("form");
  const [otpCode, setOtpCode] = useState("");
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [resendingOtp, setResendingOtp] = useState(false);

  const [riderName, setRiderName] = useState("");
  const [riderEmail, setRiderEmail] = useState("");
  const [riderPassword, setRiderPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [riderPhone, setRiderPhone] = useState("");
  const [riderMotorcycle, setRiderMotorcycle] = useState("");
  const [riderPlate, setRiderPlate] = useState("");
  const [riderLicense, setRiderLicense] = useState("");
  const [riderLicenseExpiry, setRiderLicenseExpiry] = useState("");
  const [riderBarangay, setRiderBarangay] = useState("Central (City Proper/Poblacion)");
  const [riderCodAgreed, setRiderCodAgreed] = useState(false);
  const [licenseAsset, setLicenseAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [licenseBackAsset, setLicenseBackAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [vehicleAsset, setVehicleAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [instapayQrAsset, setInstapayQrAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [existingInstapayQrUrl, setExistingInstapayQrUrl] = useState<string | null>(null);
  const [uploadedInstapayQrUrl, setUploadedInstapayQrUrl] = useState<string | null>(null);
  const [uploadingDocs, setUploadingDocs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [touchedLicenseBack, setTouchedLicenseBack] = useState(false);
  const [touchedFields, setTouchedFields] = useState<
    Partial<Record<RiderRegistrationFieldKey, boolean>>
  >({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [promptModal, setPromptModal] = useState<PromptModalState | null>(null);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showExistingAccountModal, setShowExistingAccountModal] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const scrollOffsetRef = useRef(0);
  const keyboardHeightRef = useRef(0);
  const keyboardTopYRef = useRef(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // Courier resubmission ("Edit & Resubmit" from the status timeline)
  const [resubmitHydrated, setResubmitHydrated] = useState(false);
  const [hydratingResubmit, setHydratingResubmit] = useState(isResubmitRequest);
  const [resubmitRevisionNote, setResubmitRevisionNote] = useState<string | null>(null);
  const [resubmitEmail, setResubmitEmail] = useState("");
  const [existingLicenseFrontUrl, setExistingLicenseFrontUrl] = useState<string | null>(null);
  const [existingLicenseBackUrl, setExistingLicenseBackUrl] = useState<string | null>(null);
  const [existingVehicleUrl, setExistingVehicleUrl] = useState<string | null>(null);

  const alignFocusedInputAboveKeyboard = (kbHeight: number, target?: any, kbTopY?: number) => {
    if (Platform.OS === "web" || kbHeight <= 0) return;
    const focused = target ?? (TextInput.State as any)?.currentlyFocusedInput?.();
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
  };

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (e) => {
      const kbHeight = e.endCoordinates?.height || 0;
      const kbTopY = e.endCoordinates?.screenY || 0;
      keyboardHeightRef.current = kbHeight;
      keyboardTopYRef.current = kbTopY;
      setKeyboardHeight(kbHeight);
      setTimeout(() => alignFocusedInputAboveKeyboard(kbHeight, undefined, kbTopY), 80);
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
  }, [windowHeight]);

  const handleInputFocus = (e: any) => {
    if (keyboardHeightRef.current > 0) {
      const target = e?.target;
      setTimeout(
        () =>
          alignFocusedInputAboveKeyboard(
            keyboardHeightRef.current,
            target,
            keyboardTopYRef.current
          ),
        80
      );
    }
  };

  const showErrorPrompt = (title: string, message: string) => {
    setPromptModal({ title, message, tone: "error" });
  };

  useEffect(() => {
    if (!isResubmitRequest || resubmitHydrated) return;
    if (status !== "authenticated") {
      if (status !== "loading") {
        router.replace("/(mobile)/auth/rider-verification");
      }
      return;
    }
    let active = true;
    void (async () => {
      try {
        const app = await fetchOwnRiderApplication();
        if (!app || !active) {
          if (active) setHydratingResubmit(false);
          return;
        }
        setRiderName(app.display_name || "");
        setRiderEmail(app.email || "");
        setResubmitEmail(app.email || "");
        setRiderPhone(app.phone_number || "");
        setRiderBarangay(app.barangay || "Central (City Proper/Poblacion)");
        const vehicle = splitRiderVehicleInfo(app.vehicle_info || "");
        setRiderMotorcycle(vehicle.motorcycle || "");
        setRiderPlate(vehicle.plate || "");
        setRiderLicense(app.license_number || "");
        setRiderLicenseExpiry(app.license_expiry || "");
        setExistingLicenseFrontUrl(app.license_document_url || null);
        setExistingLicenseBackUrl(app.license_back_document_url || null);
        setExistingVehicleUrl(app.vehicle_document_url || null);
        setResubmitRevisionNote(app.revision_note || null);
        setRiderCodAgreed(true);
        setResubmitHydrated(true);
      } catch (err: unknown) {
        if (active) {
          setPromptModal({
            title: "Could Not Load Application",
            message:
              err instanceof Error
                ? err.message
                : "Could not load your existing courier details.",
            tone: "error",
          });
        }
      } finally {
        if (active) setHydratingResubmit(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isResubmitRequest, resubmitHydrated, status, router]);

  const markTouched = (field: RiderRegistrationFieldKey) => {
    setTouchedFields((prev) => ({ ...prev, [field]: true }));
  };

  const passwordEval = useMemo(() => evaluateMerchantPassword(riderPassword), [riderPassword]);
  const fieldErrors = useMemo(() => {
    // In resubmit mode the email/password were already verified at sign-up;
    // only the application fields are re-validated (same approach as the store
    // resubmission form).
    const resubmitPlaceholderPassword = "ResubmitValidPass1";
    const errors = validateRiderRegistrationFields({
      name: riderName,
      phone: riderPhone,
      email: isResubmitMode ? resubmitEmail || riderEmail : riderEmail,
      barangay: riderBarangay,
      motorcycle: riderMotorcycle,
      plate: riderPlate,
      license: riderLicense,
      licenseExpiry: riderLicenseExpiry,
      hasLicenseDocument: Boolean(
        (licenseAsset || existingLicenseFrontUrl) &&
          (licenseBackAsset || existingLicenseBackUrl)
      ),
      hasVehicleDocument: Boolean(vehicleAsset || existingVehicleUrl),
      hasInstapayQrDocument: isResubmitMode
        ? true
        : Boolean(instapayQrAsset || existingInstapayQrUrl),
      password: isResubmitMode ? resubmitPlaceholderPassword : riderPassword,
      confirmPassword: isResubmitMode ? resubmitPlaceholderPassword : confirmPassword,
    });
    if (isResubmitMode) {
      delete errors.email;
      delete errors.password;
      delete errors.confirmPassword;
    }
    return errors;
  }, [
    riderName,
    riderPhone,
    riderEmail,
    riderBarangay,
    riderMotorcycle,
    riderPlate,
    riderLicense,
    riderLicenseExpiry,
    licenseAsset,
    licenseBackAsset,
    vehicleAsset,
    riderPassword,
    confirmPassword,
    isResubmitMode,
    resubmitEmail,
    existingLicenseFrontUrl,
    existingLicenseBackUrl,
    existingVehicleUrl,
    instapayQrAsset,
    existingInstapayQrUrl,
  ]);
  const isFormValid = Object.keys(fieldErrors).length === 0;
  const canSubmit = isFormValid && riderCodAgreed;

  useEffect(() => {
    if (ENFORCE_STRICT_PLATFORM_GUARDS && isDesktopDevice(width)) {
      router.replace("/portal");
    }
  }, [width, router]);

  const handleRegister = async () => {
    setSubmitAttempted(true);
    setTouchedPassword(true);
    setTouchedLicenseBack(true);
    setTouchedFields({
      name: true,
      phone: true,
      email: true,
      barangay: true,
      motorcycle: true,
      plate: true,
      license: true,
      licenseExpiry: true,
      licenseDocument: true,
      vehicleDocument: true,
      password: true,
      confirmPassword: true,
    });

    if (fieldErrors.name) {
      showErrorPrompt("Invalid Name", fieldErrors.name);
      return;
    }
    if (fieldErrors.phone) {
      showErrorPrompt("Invalid Mobile Number", fieldErrors.phone);
      return;
    }
    if (fieldErrors.email) {
      showErrorPrompt("Invalid Email", fieldErrors.email);
      return;
    }
    if (fieldErrors.barangay) {
      showErrorPrompt("Invalid Barangay", fieldErrors.barangay);
      return;
    }
    if (fieldErrors.motorcycle) {
      showErrorPrompt("Invalid Motorcycle", fieldErrors.motorcycle);
      return;
    }
    if (fieldErrors.plate) {
      showErrorPrompt("Invalid Plate Number", fieldErrors.plate);
      return;
    }
    if (fieldErrors.license) {
      showErrorPrompt("Invalid Driver's License", fieldErrors.license);
      return;
    }
    if (fieldErrors.licenseExpiry) {
      const expiryCheck = validateRiderLicenseExpiry(riderLicenseExpiry);
      showErrorPrompt(
        expiryCheck.isExpired ? "Expired Driver's License" : "Invalid Expiry Date",
        fieldErrors.licenseExpiry
      );
      return;
    }

    if (isResubmitMode) {
      if (!licenseAsset && !existingLicenseFrontUrl) {
        showErrorPrompt(
          "Front License Required",
          "Please upload the front photo of your Driver's License before resubmitting."
        );
        return;
      }
      if (!licenseBackAsset && !existingLicenseBackUrl) {
        showErrorPrompt(
          "Back License Required",
          "Please upload the back photo of your Driver's License before resubmitting."
        );
        return;
      }
      if (!vehicleAsset && !existingVehicleUrl) {
        showErrorPrompt(
          "Vehicle Document Required",
          "Please upload your Vehicle Registration (OR/CR) before resubmitting."
        );
        return;
      }

      setLoading(true);
      setUploadingDocs(true);
      try {
        const applicantId =
          identity?.id ?? `resubmit_${Date.now()}_${riderPlate.replace(/[^A-Z0-9]/g, "")}`;

        let frontUrl = existingLicenseFrontUrl || "";
        if (licenseAsset) {
          const res = await uploadCourierDocument(
            licenseAsset.blobOrUri,
            "license",
            `${applicantId}_front`,
            { mimeType: licenseAsset.mimeType }
          );
          if (res.error || !res.publicUrl) {
            throw new Error(res.error || "Could not upload the front license photo. Please retry.");
          }
          frontUrl = res.publicUrl;
        }

        let backUrl = existingLicenseBackUrl || "";
        if (licenseBackAsset) {
          const res = await uploadCourierDocument(
            licenseBackAsset.blobOrUri,
            "license",
            `${applicantId}_back`,
            { mimeType: licenseBackAsset.mimeType }
          );
          if (res.error || !res.publicUrl) {
            throw new Error(res.error || "Could not upload the back license photo. Please retry.");
          }
          backUrl = res.publicUrl;
        }

        let vehicleUrl = existingVehicleUrl || "";
        if (vehicleAsset) {
          const res = await uploadCourierDocument(
            vehicleAsset.blobOrUri,
            "vehicle_or_cr",
            applicantId,
            { mimeType: vehicleAsset.mimeType }
          );
          if (res.error || !res.publicUrl) {
            throw new Error(res.error || "Could not upload the vehicle registration. Please retry.");
          }
          vehicleUrl = res.publicUrl;
        }

        await resubmitRiderApplication({
          displayName: riderName,
          phone: riderPhone,
          barangay: riderBarangay,
          motorcycleInfo: `${riderMotorcycle.trim()} (${riderPlate.trim().toUpperCase()})`,
          licenseNumber: riderLicense,
          licenseExpiry: riderLicenseExpiry,
          licenseDocumentUrl: frontUrl,
          licenseBackDocumentUrl: backUrl,
          vehicleDocumentUrl: vehicleUrl,
        });

        setPromptModal({
          title: "Application Resubmitted",
          message:
            "Your updated courier application has been sent back to the Mati FoodFinder admin team for review.",
          tone: "success",
          actionLabel: "View Application Status",
          onAction: () => {
            setPromptModal(null);
            router.replace("/(mobile)/auth/rider-verification");
          },
        });
      } catch (err: unknown) {
        showErrorPrompt(
          "Resubmission Failed",
          err instanceof Error
            ? err.message
            : "Could not resubmit your courier application. Please try again."
        );
      } finally {
        setLoading(false);
        setUploadingDocs(false);
      }
      return;
    }

    if (!licenseAsset) {
      showErrorPrompt(
        "Front License Required",
        "Please upload the front photo of your Driver's License before submitting."
      );
      return;
    }
    if (!licenseBackAsset) {
      showErrorPrompt(
        "Back License Required",
        "Please upload the back photo of your Driver's License before submitting."
      );
      return;
    }
    if (!vehicleAsset) {
      showErrorPrompt(
        "Vehicle Document Required",
        "Please upload your Vehicle Registration (OR/CR) before submitting."
      );
      return;
    }
    if (!instapayQrAsset) {
      showErrorPrompt(
        "InstaPay QR Required",
        "Upload your InstaPay QR code. Customers use it if they pay by QR on delivery."
      );
      return;
    }
    if (fieldErrors.password) {
      showErrorPrompt("Invalid Password", fieldErrors.password);
      return;
    }
    if (fieldErrors.confirmPassword) {
      showErrorPrompt("Password Mismatch", fieldErrors.confirmPassword);
      return;
    }
    if (!riderCodAgreed) {
      showErrorPrompt(
        "Agreement Required",
        "Please read and agree to the Privacy Policy and Terms & Conditions."
      );
      return;
    }

    const cleanName = riderName.replace(/\s+/g, " ").trim();
    const cleanEmail = riderEmail.trim().toLowerCase();
    const cleanPlate = riderPlate.trim().toUpperCase();
    const cleanLicense = riderLicense.trim().toUpperCase();

    setLoading(true);
    setUploadingDocs(true);
    try {
      const applicantId = `app_${Date.now()}_${cleanPlate.replace(/[^A-Z0-9]/g, "")}`;
      const [licenseRes, licenseBackRes, vehicleRes, instapayQrRes] = await Promise.all([
        uploadCourierDocument(licenseAsset.blobOrUri, "license", `${applicantId}_front`, {
          mimeType: licenseAsset.mimeType,
        }),
        uploadCourierDocument(licenseBackAsset.blobOrUri, "license", `${applicantId}_back`, {
          mimeType: licenseBackAsset.mimeType,
        }),
        uploadCourierDocument(vehicleAsset.blobOrUri, "vehicle_or_cr", applicantId, {
          mimeType: vehicleAsset.mimeType,
        }),
        uploadCourierDocument(instapayQrAsset.blobOrUri, "instapay_qr", applicantId, {
          mimeType: instapayQrAsset.mimeType,
        }),
      ]);

      if (licenseRes.error || licenseBackRes.error || vehicleRes.error || instapayQrRes.error) {
        showErrorPrompt(
          "Document Upload Error",
          licenseRes.error ||
            licenseBackRes.error ||
            vehicleRes.error ||
            instapayQrRes.error ||
            "Could not upload your documents. Check the file format and try again."
        );
        return;
      }

      setUploadedInstapayQrUrl(instapayQrRes.publicUrl);

      const signUpResult = await signUp(
        cleanName,
        cleanEmail,
        riderPassword,
        sanitizePhoneNumber(riderPhone),
        {
          license_document_url: licenseRes.publicUrl,
          license_back_document_url: licenseBackRes.publicUrl,
          vehicle_document_url: vehicleRes.publicUrl,
          driver_instapay_qr_url: instapayQrRes.publicUrl,
          motorcycle_info: `${riderMotorcycle.trim()} (${cleanPlate})`,
          barangay: riderBarangay,
          license_number: cleanLicense,
          license_expiry: riderLicenseExpiry.trim(),
        }
      );
      if (signUpResult?.isExistingUser) {
        setShowExistingAccountModal(true);
        return;
      }
      setOtpCode("");
      setStep("otp");
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    } catch (err: unknown) {
      const rawMsg =
        typeof err === "object" &&
        err !== null &&
        "message" in err &&
        typeof (err as { message?: unknown }).message === "string"
          ? (err as { message: string }).message.toLowerCase()
          : "";
      if (rawMsg.includes("already registered") || rawMsg.includes("already been registered")) {
        setShowExistingAccountModal(true);
        return;
      }
      const msg = authMessage(err);
      showErrorPrompt("Registration Failed", msg);
    } finally {
      setLoading(false);
      setUploadingDocs(false);
    }
  };

  const handleVerifyRiderOtp = async () => {
    const cleanEmail = riderEmail.trim().toLowerCase();
    if (!cleanEmail || otpCode.trim().length < 6) {
      showErrorPrompt("Invalid Code", "Enter the 6-digit confirmation code sent to your email.");
      return;
    }
    setVerifyingOtp(true);
    try {
      await verifyCode(cleanEmail, otpCode.trim(), "signup");
      if (uploadedInstapayQrUrl) {
        try {
          const riderClient = getSupabaseClient("rider");
          const { data: userData } = await riderClient.auth.getUser();
          if (userData.user?.id) {
            await riderClient
              .from("profiles")
              .update({ driver_instapay_qr_url: uploadedInstapayQrUrl })
              .eq("id", userData.user.id);
          }
        } catch {
          // Non-fatal: user_metadata also holds driver_instapay_qr_url and rider can edit it in Profile.
        }
      }
      setPromptModal({
        title: "Email Verified",
        message: `Thank you ${riderName.trim() || "Rider"}! Your email is verified and your courier application has been submitted for review.`,
        tone: "success",
        actionLabel: "View Application Status",
        onAction: () => {
          setPromptModal(null);
          router.replace("/(mobile)/auth/rider-verification");
        },
      });
    } catch (err: unknown) {
      showErrorPrompt("Verification Failed", authMessage(err));
    } finally {
      setVerifyingOtp(false);
    }
  };

  const handleResendRiderOtp = async () => {
    const cleanEmail = riderEmail.trim().toLowerCase();
    if (!cleanEmail) return;
    setResendingOtp(true);
    try {
      await resendConfirmation(cleanEmail);
      setPromptModal({
        title: "Code Resent",
        message: `A new 6-digit verification code has been sent to ${cleanEmail}.`,
        tone: "success",
      });
    } catch (err: unknown) {
      showErrorPrompt("Resend Failed", authMessage(err));
    } finally {
      setResendingOtp(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-[#F8FAFC]" edges={["top", "bottom"]}>
      {/* Sticky Top Navigation Strip: Back to Home on Left, Logo & Branding on Right */}
      <View className="w-full bg-[#F8FAFC] border-b border-gray-200/70 z-20">
        <View className="w-full max-w-[920px] self-center px-5 sm:px-6 lg:px-8 py-3 flex-row items-center justify-between gap-3">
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
            <Text className="text-gray-900 text-xs font-bold tracking-tight">
              Mati FoodFinder
            </Text>
          </View>
        </View>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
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
          {/* Main Responsive Canvas matching Store Admin Layout */}
          <View className="w-full max-w-[920px] self-center px-4 sm:px-6 lg:px-8 py-5">

            {/* Header Block */}
            <View className="mb-5">
              <DriverPageIntro className="mb-2" />
              <Text className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">
                {step === "otp"
                  ? "Verify Your Email"
                  : isResubmitMode
                    ? "Update & Resubmit Application"
                    : "Courier Application"}
              </Text>
              <Text className="text-gray-500 text-xs mt-1 leading-relaxed">
                {step === "otp"
                  ? `Enter the 6-digit verification code sent to ${riderEmail.trim().toLowerCase()}.`
                  : isResubmitMode
                    ? "Your existing courier details are saved below. Update only what was requested and resubmit."
                    : "Provide accurate courier details, vehicle credentials, and verification documents to deliver in Mati City."}
              </Text>
            </View>

            {isResubmitMode && resubmitRevisionNote ? (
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
            ) : null}

            {hydratingResubmit ? (
              <View className="bg-white p-6 rounded-2xl border border-gray-200 shadow-xs mb-4 items-center">
                <ActivityIndicator size="small" color="#EA5410" />
                <Text className="text-xs text-gray-500 mt-2 font-medium">
                  Loading your existing application...
                </Text>
              </View>
            ) : null}

            {step === "otp" ? (
              <View className="bg-white p-5 rounded-2xl border border-gray-200 shadow-xs mb-4 gap-4">
                <View>
                  <Text className="text-xs font-bold text-gray-700 mb-1.5">
                    6-Digit Verification Code *
                  </Text>
                  <TextInput
                    value={otpCode}
                    onChangeText={(text) => setOtpCode(text.replace(/\D/g, "").slice(0, 6))}
                    placeholder="000000"
                    keyboardType="number-pad"
                    maxLength={6}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-center text-base font-bold tracking-[8px] text-gray-900 focus:border-[#EA5410] focus:bg-white"
                    placeholderTextColor="#9ca3af"
                  />
                </View>

                <Pressable
                  accessibilityRole="button"
                  disabled={verifyingOtp || otpCode.trim().length < 6}
                  onPress={() => void handleVerifyRiderOtp()}
                  className={`w-full py-3 rounded-xl items-center flex-row justify-center gap-2 ${
                    verifyingOtp || otpCode.trim().length < 6
                      ? "bg-gray-300"
                      : "bg-[#EA5410] active:opacity-90"
                  }`}
                >
                  {verifyingOtp ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : null}
                  <Text className="text-white font-bold text-xs">
                    {verifyingOtp ? "Verifying..." : "Verify Email & Finish"}
                  </Text>
                </Pressable>

                <View className="flex-row items-center justify-between pt-2 border-t border-gray-100">
                  <Pressable
                    accessibilityRole="button"
                    disabled={resendingOtp}
                    onPress={() => void handleResendRiderOtp()}
                    className="py-1"
                  >
                    <Text className="text-xs font-semibold text-[#EA5410]">
                      {resendingOtp ? "Sending..." : "Resend 6-digit code"}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.replace("/login")}
                    className="py-1"
                  >
                    <Text className="text-xs font-semibold text-gray-500">Go to Sign In</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
            <>

            {/* CARD 1: PERSONAL INFORMATION */}
            <View
              style={{ zIndex: 40 }}
              className="relative bg-white border border-gray-200/90 rounded-2xl p-5 sm:p-6 mb-5 shadow-2xs"
            >
              <View className="flex-row items-center gap-2 mb-4 pb-2.5 border-b border-gray-100">
                <View className="w-7 h-7 rounded-lg bg-orange-50 items-center justify-center">
                  <Ionicons name="person-outline" size={15} color="#EA5410" />
                </View>
                <Text className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                  Personal Information
                </Text>
              </View>

              <View className="gap-3.5">
                <View>
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">Full Name *</Text>
                  <TextInput
                    placeholder="e.g. Juan D. Dela Cruz"
                    value={riderName}
                    onChangeText={(text) => setRiderName(filterCustomerNameInput(text))}
                    onBlur={() => markTouched("name")}
                    maxLength={100}
                    className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                      (touchedFields.name || riderName.length > 0) && fieldErrors.name
                        ? "border-red-300"
                        : riderName.trim().length > 0 && !fieldErrors.name
                        ? "border-emerald-300"
                        : "border-gray-200 focus:border-[#EA5410]"
                    }`}
                    placeholderTextColor="#9ca3af"
                  />
                  <FieldValidationRow
                    error={fieldErrors.name}
                    validMessage="Valid full name."
                    showError={Boolean((touchedFields.name || riderName.length > 0) && fieldErrors.name)}
                    showValid={Boolean(riderName.trim().length > 0 && !fieldErrors.name)}
                  />
                </View>

                <View className="flex-col sm:flex-row gap-3.5">
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Mobile Number *
                    </Text>
                    <TextInput
                      placeholder="09XX XXX XXXX"
                      value={riderPhone}
                      onChangeText={(text) => setRiderPhone(filterPhoneInput(text))}
                      onBlur={() => markTouched("phone")}
                      maxLength={13}
                      keyboardType="phone-pad"
                      inputMode="numeric"
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.phone || riderPhone.length > 0) && fieldErrors.phone
                          ? "border-red-300"
                          : riderPhone.length > 0 && !fieldErrors.phone
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.phone}
                      validMessage="Valid Philippine mobile number."
                      showError={Boolean((touchedFields.phone || riderPhone.length > 0) && fieldErrors.phone)}
                      showValid={Boolean(riderPhone.length > 0 && !fieldErrors.phone)}
                    />
                  </View>

                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Email Address *
                    </Text>
                    <TextInput
                      placeholder="name@gmail.com"
                      value={riderEmail}
                      onChangeText={(text) => setRiderEmail(filterCustomerEmailInput(text))}
                      onBlur={() => markTouched("email")}
                      editable={!isResubmitMode}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        isResubmitMode
                          ? "border-gray-200 text-gray-500"
                          : (touchedFields.email || riderEmail.length > 0) && fieldErrors.email
                            ? "border-red-300"
                            : riderEmail.length > 0 && !fieldErrors.email
                              ? "border-emerald-300"
                              : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    {isResubmitMode ? (
                      <Text className="text-[10px] text-gray-400 mt-1 ml-0.5">
                        Email is tied to your account and cannot be changed here.
                      </Text>
                    ) : (
                      <FieldValidationRow
                        error={fieldErrors.email}
                        validMessage="Valid email address."
                        showError={Boolean((touchedFields.email || riderEmail.length > 0) && fieldErrors.email)}
                        showValid={Boolean(riderEmail.length > 0 && !fieldErrors.email)}
                      />
                    )}
                  </View>
                </View>

                <BarangayAutofillInput
                  value={riderBarangay}
                  onSelectBarangay={(next) => {
                    setRiderBarangay(next);
                    markTouched("barangay");
                  }}
                  label="Barangay *"
                  placeholder="Search Mati City barangay..."
                  error={
                    (touchedFields.barangay || submitAttempted) && fieldErrors.barangay
                      ? fieldErrors.barangay
                      : undefined
                  }
                  containerClassName="mb-1"
                />
              </View>
            </View>

            {/* CARD 2: MOTORCYCLE & VEHICLE CREDENTIALS */}
            <View className="bg-white border border-gray-200/90 rounded-2xl p-5 sm:p-6 mb-5 shadow-2xs">
              <View className="flex-row items-center gap-2 mb-4 pb-2.5 border-b border-gray-100">
                <View className="w-7 h-7 rounded-lg bg-orange-50 items-center justify-center">
                  <Ionicons name="bicycle-outline" size={15} color="#EA5410" />
                </View>
                <Text className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                  Vehicle & Driver Credentials
                </Text>
              </View>

              <View className="gap-3.5">
                <View className="flex-col sm:flex-row gap-3.5">
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Motorcycle Make & Model *
                    </Text>
                    <TextInput
                      placeholder="e.g. Honda Click 125i"
                      value={riderMotorcycle}
                      onChangeText={(text) => setRiderMotorcycle(text.replace(/[^a-zA-Z0-9\s/.-]/g, ""))}
                      onBlur={() => markTouched("motorcycle")}
                      maxLength={80}
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.motorcycle || riderMotorcycle.length > 0) && fieldErrors.motorcycle
                          ? "border-red-300"
                          : riderMotorcycle.trim().length > 0 && !fieldErrors.motorcycle
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.motorcycle}
                      validMessage="Valid motorcycle model."
                      showError={Boolean(
                        (touchedFields.motorcycle || riderMotorcycle.length > 0) && fieldErrors.motorcycle
                      )}
                      showValid={Boolean(riderMotorcycle.trim().length > 0 && !fieldErrors.motorcycle)}
                    />
                  </View>

                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Plate Number *
                    </Text>
                    <TextInput
                      placeholder="e.g. 123-ABC"
                      value={riderPlate}
                      onChangeText={(text) => setRiderPlate(text.toUpperCase().replace(/[^A-Z0-9-\s]/g, ""))}
                      onBlur={() => markTouched("plate")}
                      maxLength={12}
                      autoCapitalize="characters"
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.plate || riderPlate.length > 0) && fieldErrors.plate
                          ? "border-red-300"
                          : riderPlate.trim().length > 0 && !fieldErrors.plate
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.plate}
                      validMessage="Valid plate number."
                      showError={Boolean((touchedFields.plate || riderPlate.length > 0) && fieldErrors.plate)}
                      showValid={Boolean(riderPlate.trim().length > 0 && !fieldErrors.plate)}
                    />
                  </View>
                </View>

                <View className="flex-col sm:flex-row gap-3.5">
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Driver's License Number *
                    </Text>
                    <TextInput
                      placeholder="L02-19-123456"
                      value={riderLicense}
                      onChangeText={(text) => setRiderLicense(text.toUpperCase().replace(/[^A-Z0-9-]/g, ""))}
                      onBlur={() => markTouched("license")}
                      maxLength={13}
                      autoCapitalize="characters"
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.license || riderLicense.length > 0) && fieldErrors.license
                          ? "border-red-300"
                          : riderLicense.trim().length > 0 && !fieldErrors.license
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.license}
                      validMessage="Valid LTO license number."
                      showError={Boolean((touchedFields.license || riderLicense.length > 0) && fieldErrors.license)}
                      showValid={Boolean(riderLicense.trim().length > 0 && !fieldErrors.license)}
                    />
                  </View>

                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                      Driver's License Expiry Date *
                    </Text>
                    <TextInput
                      placeholder="YYYY-MM-DD"
                      value={riderLicenseExpiry}
                      onChangeText={(text) => setRiderLicenseExpiry(text.replace(/[^0-9-]/g, ""))}
                      onBlur={() => markTouched("licenseExpiry")}
                      maxLength={10}
                      keyboardType="numbers-and-punctuation"
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.licenseExpiry || riderLicenseExpiry.length > 0) &&
                        fieldErrors.licenseExpiry
                          ? "border-red-300"
                          : riderLicenseExpiry.trim().length > 0 && !fieldErrors.licenseExpiry
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.licenseExpiry}
                      validMessage="Valid expiry date."
                      showError={Boolean(
                        (touchedFields.licenseExpiry || riderLicenseExpiry.length > 0) &&
                          fieldErrors.licenseExpiry
                      )}
                      showValid={Boolean(riderLicenseExpiry.trim().length > 0 && !fieldErrors.licenseExpiry)}
                    />
                  </View>
                </View>
              </View>
            </View>

            {/* CARD 3: VERIFICATION DOCUMENTS */}
            <View className="bg-white border border-gray-200/90 rounded-2xl p-5 sm:p-6 mb-5 shadow-2xs">
              <View className="flex-row items-center gap-2 mb-4 pb-2.5 border-b border-gray-100">
                <View className="w-7 h-7 rounded-lg bg-orange-50 items-center justify-center">
                  <Ionicons name="document-text-outline" size={15} color="#EA5410" />
                </View>
                <Text className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                  Verification Documents
                </Text>
              </View>

              <View className="gap-3.5">
                <View>
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Driver's License Photo (Front) *
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Driver's License (Front)"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={licenseAsset?.previewUri || existingLicenseFrontUrl || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedFields.licenseDocument || submitAttempted) &&
                      !licenseAsset &&
                      !existingLicenseFrontUrl
                        ? "Upload the front photo of your Driver's License."
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setLicenseAsset(asset);
                      markTouched("licenseDocument");
                    }}
                    onRemoveAsset={() => {
                      setLicenseAsset(null);
                      setExistingLicenseFrontUrl(null);
                      markTouched("licenseDocument");
                    }}
                    onValidationError={(msg) => showErrorPrompt("License Photo Error", msg)}
                  />
                </View>

                <View>
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Driver's License Photo (Back) *
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Driver's License (Back)"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={licenseBackAsset?.previewUri || existingLicenseBackUrl || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedLicenseBack || submitAttempted) &&
                      !licenseBackAsset &&
                      !existingLicenseBackUrl
                        ? "Upload the back photo of your Driver's License."
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setLicenseBackAsset(asset);
                      setTouchedLicenseBack(true);
                    }}
                    onRemoveAsset={() => {
                      setLicenseBackAsset(null);
                      setExistingLicenseBackUrl(null);
                      setTouchedLicenseBack(true);
                    }}
                    onValidationError={(msg) => showErrorPrompt("License Photo Error", msg)}
                  />
                </View>

                <View className="mt-2 pt-3 border-t border-gray-100">
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Vehicle Registration (OR / CR) *
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Vehicle Registration (OR/CR)"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={vehicleAsset?.previewUri || existingVehicleUrl || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedFields.vehicleDocument || submitAttempted) &&
                      !vehicleAsset &&
                      !existingVehicleUrl &&
                      fieldErrors.vehicleDocument
                        ? fieldErrors.vehicleDocument
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setVehicleAsset(asset);
                      markTouched("vehicleDocument");
                    }}
                    onRemoveAsset={() => {
                      setVehicleAsset(null);
                      setExistingVehicleUrl(null);
                      markTouched("vehicleDocument");
                    }}
                    onValidationError={(msg) => showErrorPrompt("Vehicle Document Error", msg)}
                  />
                </View>

                <View className="mt-2 pt-3 border-t border-gray-100">
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    My InstaPay QR Code *
                  </Text>
                  <Text className="text-[11px] text-gray-500 mb-2 ml-0.5 leading-4">
                    Used when customers choose to pay by InstaPay QR at drop-off. You can change this later in your profile.
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Your InstaPay QR Code"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={instapayQrAsset?.previewUri || existingInstapayQrUrl || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedFields.instapayQr || submitAttempted) &&
                      !instapayQrAsset &&
                      !existingInstapayQrUrl &&
                      fieldErrors.instapayQr
                        ? fieldErrors.instapayQr
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setInstapayQrAsset(asset);
                      markTouched("instapayQr");
                    }}
                    onRemoveAsset={() => {
                      setInstapayQrAsset(null);
                      setExistingInstapayQrUrl(null);
                      markTouched("instapayQr");
                    }}
                    onValidationError={(msg) => showErrorPrompt("InstaPay QR Error", msg)}
                  />
                </View>
              </View>
            </View>

            {!isResubmitMode ? (
              <>
            {/* CARD 4: ACCOUNT SECURITY */}
            <View className="bg-white border border-gray-200/90 rounded-2xl p-5 sm:p-6 mb-5 shadow-2xs">
              <View className="flex-row items-center gap-2 mb-4 pb-2.5 border-b border-gray-100">
                <View className="w-7 h-7 rounded-lg bg-orange-50 items-center justify-center">
                  <Ionicons name="lock-closed-outline" size={15} color="#EA5410" />
                </View>
                <Text className="text-xs font-bold text-gray-900 uppercase tracking-wider">
                  Account Security
                </Text>
              </View>

              <View className="flex-col sm:flex-row gap-3.5">
                <View className="flex-1">
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Password *
                  </Text>
                  <View className="relative flex-row items-center">
                    <TextInput
                      placeholder="At least 12 characters"
                      value={riderPassword}
                      onChangeText={setRiderPassword}
                      onFocus={handleInputFocus}
                      onBlur={() => setTouchedPassword(true)}
                      secureTextEntry={!showPassword}
                      className={`w-full bg-gray-50 border rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        touchedPassword && !passwordEval.isValid
                          ? "border-red-300"
                          : passwordEval.isValid
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showPassword ? "Hide password" : "Show password"}
                      onPress={() => setShowPassword(!showPassword)}
                      hitSlop={10}
                      className="absolute right-3 z-10 cursor-pointer"
                    >
                      <Ionicons
                        name={showPassword ? "eye-off-outline" : "eye-outline"}
                        size={17}
                        color="#6b7280"
                      />
                    </Pressable>
                  </View>
                  <LivePasswordSentence
                    password={riderPassword}
                    evaluation={passwordEval}
                    showErrorState={touchedPassword && !passwordEval.isValid}
                  />
                </View>

                <View className="flex-1">
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Confirm Password *
                  </Text>
                  <View className="relative flex-row items-center">
                    <TextInput
                      placeholder="Re-enter your password"
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      onFocus={handleInputFocus}
                      onBlur={() => markTouched("confirmPassword")}
                      secureTextEntry={!showConfirmPassword}
                      className={`w-full bg-gray-50 border rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.confirmPassword || confirmPassword.length > 0) &&
                        fieldErrors.confirmPassword
                          ? "border-red-300"
                          : confirmPassword.length > 0 &&
                            !fieldErrors.confirmPassword &&
                            passwordEval.isValid
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={showConfirmPassword ? "Hide password" : "Show password"}
                      onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                      hitSlop={10}
                      className="absolute right-3 z-10 cursor-pointer"
                    >
                      <Ionicons
                        name={showConfirmPassword ? "eye-off-outline" : "eye-outline"}
                        size={17}
                        color="#6b7280"
                      />
                    </Pressable>
                  </View>
                  <FieldValidationRow
                    error={
                      confirmPassword.length > 0 && confirmPassword !== riderPassword
                        ? "Passwords do not match."
                        : fieldErrors.confirmPassword
                    }
                    validMessage="Passwords match."
                    showError={Boolean(
                      (touchedFields.confirmPassword || confirmPassword.length > 0) &&
                        fieldErrors.confirmPassword
                    )}
                    showValid={Boolean(
                      confirmPassword.length > 0 &&
                        !fieldErrors.confirmPassword &&
                        passwordEval.isValid
                    )}
                  />
                </View>
              </View>
            </View>

            {/* Driver Earnings & Remittance Disclosure (DOLE Labor Advisory No. 14, s. 2021) */}
            <View className="bg-emerald-50/70 border border-emerald-200 rounded-2xl px-4 py-3.5 mb-4">
              <View className="flex-row items-center gap-2 mb-1.5">
                <Ionicons name="wallet-outline" size={16} color="#047857" />
                <Text className="text-xs font-extrabold text-emerald-900">
                  Driver Earnings &amp; Remittance Rules
                </Text>
              </View>
              <View className="gap-1">
                <Text className="text-[11px] text-emerald-950 leading-4">
                  • Keep 100% of the Delivery Fee. MFF takes ₱0.00 commission from your delivery fee.
                </Text>
                <Text className="text-[11px] text-emerald-950 leading-4">
                  • Pay ₱0.00 upfront at the store. Stores release food against the confirmed order.
                </Text>
                <Text className="text-[11px] text-emerald-950 leading-4">
                  • Collect Cash or InstaPay QR on Delivery. Remit Food Subtotal to the Store, and remit 3% Service Fees to MFF via InstaPay QR (8:00 PM – 11:59 PM daily or at ₱200.00).
                </Text>
              </View>
            </View>

            {/* Checkbox Agreement */}
            <View className="bg-white border border-gray-200/90 rounded-2xl px-4 py-3.5 mb-5 shadow-2xs">
              <View className="flex-row items-start gap-3">
                <Pressable
                  onPress={() => setRiderCodAgreed(!riderCodAgreed)}
                  className="mt-0.5 shrink-0 cursor-pointer"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: riderCodAgreed }}
                >
                  <Ionicons
                    name={riderCodAgreed ? "checkbox" : "square-outline"}
                    size={20}
                    color={riderCodAgreed ? "#EA5410" : "#6B7280"}
                  />
                </Pressable>
                <Text className="flex-1 text-xs sm:text-[13px] text-gray-800 text-left leading-5">
                  <Text
                    onPress={() => setRiderCodAgreed(!riderCodAgreed)}
                    className="cursor-pointer"
                  >
                    I have read and agree to the{" "}
                  </Text>
                  <Text
                    onPress={() => setShowTermsModal(true)}
                    className="font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                  >
                    Privacy Policy
                  </Text>
                  <Text
                    onPress={() => setRiderCodAgreed(!riderCodAgreed)}
                    className="cursor-pointer"
                  >
                    {" "}and{" "}
                  </Text>
                  <Text
                    onPress={() => setShowTermsModal(true)}
                    className="font-bold text-blue-600 hover:text-blue-700 hover:underline cursor-pointer"
                  >
                    Terms & Conditions
                  </Text>
                  <Text
                    onPress={() => setRiderCodAgreed(!riderCodAgreed)}
                    className="cursor-pointer"
                  >
                    .
                  </Text>
                </Text>
              </View>
            </View>
              </>
            ) : null}

            {/* SUBMIT BUTTON */}
            <Pressable
              onPress={handleRegister}
              disabled={loading || hydratingResubmit}
              className={`w-full py-3.5 rounded-xl items-center shadow-md mb-4 transition-colors ${
                loading || hydratingResubmit || !canSubmit
                  ? "bg-gray-300 opacity-70 cursor-pointer"
                  : "bg-[#EA5410] hover:bg-[#D04508] active:bg-[#B83B06] cursor-pointer"
              }`}
              style={{ opacity: loading || hydratingResubmit || !canSubmit ? 0.7 : 1 }}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text className="text-white font-bold text-sm tracking-wide">
                  {isResubmitMode
                    ? "Resubmit Courier Application"
                    : "Submit Courier Application"}
                </Text>
              )}
            </Pressable>

            {isResubmitMode ? (
              <View className="flex-row items-center justify-center gap-1.5 pb-2">
                <Text className="text-xs text-gray-500">Changed your mind?</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => router.replace("/(mobile)/auth/rider-verification")}
                  className="cursor-pointer py-0.5"
                >
                  <Text className="text-xs font-bold text-[#EA5410]">
                    Back to Status
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View className="flex-row items-center justify-center gap-1.5 pb-2">
                <Text className="text-xs text-gray-500">Already an approved courier?</Text>
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => router.push("/login")}
                  className="cursor-pointer py-0.5"
                >
                  <Text className="text-xs font-bold text-[#EA5410]">
                    Sign In
                  </Text>
                </Pressable>
              </View>
            )}
            </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      {/* Courier Partner Terms & Conditions Modal */}
      <TermsModal
        visible={showTermsModal}
        role="rider"
        showAcceptButton={false}
        closeButtonLabel="I Understand"
        onClose={() => setShowTermsModal(false)}
      />

      {/* Centered Floating Error / Status Prompt */}
      <FloatingErrorModal
        visible={Boolean(promptModal)}
        title={promptModal?.title || ""}
        message={promptModal?.message || ""}
        tone={promptModal?.tone || "error"}
        actionLabel={promptModal?.actionLabel}
        onAction={promptModal?.onAction}
        onClose={() => setPromptModal(null)}
        centered
        showOkButton
      />

      {/* Email Already Registered Pop-Up Modal */}
      <EmailAlreadyRegisteredModal
        visible={showExistingAccountModal}
        email={riderEmail.trim()}
        title="Rider Account Already Exists"
        message={`An account with ${riderEmail.trim()} is already registered in Mati FoodFinder. If you are already a registered courier, please sign in.`}
        signInLabel="Sign In as Courier"
        onSignIn={() => {
          setShowExistingAccountModal(false);
          router.replace("/login");
        }}
        onCancel={() => setShowExistingAccountModal(false)}
      />
    </SafeAreaView>
  );
}

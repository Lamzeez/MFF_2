import React, { useState, useEffect, useMemo } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  Image,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Link, useRouter } from "expo-router";
import { BarangayAutofillInput } from "../../../components/ui/BarangayAutofillInput";
import { useSession } from "../../../context/SessionContext";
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
import { evaluateMerchantPassword } from "../../../services/merchant-registration";
import { TermsModal } from "../../../components/ui/TermsModal";
import { EmailAlreadyRegisteredModal } from "../../../components/ui/EmailAlreadyRegisteredModal";
import { FloatingErrorModal } from "../../../components/ui/FloatingErrorModal";
import { LivePasswordSentence } from "../../../components/auth/LivePasswordSentence";
import { FieldValidationRow } from "../../../components/auth/FieldValidationRow";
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
  const { width } = useWindowDimensions();
  const router = useRouter();
  const { signUp } = useSession("rider");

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
  const [vehicleAsset, setVehicleAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [uploadingDocs, setUploadingDocs] = useState(false);
  const [loading, setLoading] = useState(false);
  const [touchedPassword, setTouchedPassword] = useState(false);
  const [touchedFields, setTouchedFields] = useState<
    Partial<Record<RiderRegistrationFieldKey, boolean>>
  >({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [promptModal, setPromptModal] = useState<PromptModalState | null>(null);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showExistingAccountModal, setShowExistingAccountModal] = useState(false);

  const showErrorPrompt = (title: string, message: string) => {
    setPromptModal({ title, message, tone: "error" });
  };

  const markTouched = (field: RiderRegistrationFieldKey) => {
    setTouchedFields((prev) => ({ ...prev, [field]: true }));
  };

  const passwordEval = useMemo(() => evaluateMerchantPassword(riderPassword), [riderPassword]);
  const fieldErrors = useMemo(
    () =>
      validateRiderRegistrationFields({
        name: riderName,
        phone: riderPhone,
        email: riderEmail,
        barangay: riderBarangay,
        motorcycle: riderMotorcycle,
        plate: riderPlate,
        license: riderLicense,
        licenseExpiry: riderLicenseExpiry,
        hasLicenseDocument: Boolean(licenseAsset),
        hasVehicleDocument: Boolean(vehicleAsset),
        password: riderPassword,
        confirmPassword,
      }),
    [
      riderName,
      riderPhone,
      riderEmail,
      riderBarangay,
      riderMotorcycle,
      riderPlate,
      riderLicense,
      riderLicenseExpiry,
      licenseAsset,
      vehicleAsset,
      riderPassword,
      confirmPassword,
    ]
  );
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
    if (!licenseAsset || !vehicleAsset) {
      showErrorPrompt(
        "Documents Required",
        "Please upload photos of both your Driver's License and Vehicle Registration (OR/CR) before submitting."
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
      const [licenseRes, vehicleRes] = await Promise.all([
        uploadCourierDocument(licenseAsset.blobOrUri, "license", applicantId, {
          mimeType: licenseAsset.mimeType,
        }),
        uploadCourierDocument(vehicleAsset.blobOrUri, "vehicle_or_cr", applicantId, {
          mimeType: vehicleAsset.mimeType,
        }),
      ]);

      if (licenseRes.error || vehicleRes.error) {
        showErrorPrompt(
          "Document Upload Error",
          licenseRes.error ||
            vehicleRes.error ||
            "Could not upload courier verification documents. Please check the file format and try again."
        );
        return;
      }

      const signUpResult = await signUp(
        cleanName,
        cleanEmail,
        riderPassword,
        sanitizePhoneNumber(riderPhone),
        {
          license_document_url: licenseRes.publicUrl,
          vehicle_document_url: vehicleRes.publicUrl,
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
      setPromptModal({
        title: "Application Submitted",
        message: `Thank you ${cleanName}! We sent a verification email to ${cleanEmail}. Once approved by the Mati FoodFinder admin team, your rider account will be active.`,
        tone: "success",
        actionLabel: "Go to Rider Login",
        onAction: () => {
          setPromptModal(null);
          router.replace("/(mobile)/auth/rider-login");
        },
      });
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
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 16 }}
        >
          {/* Main Responsive Canvas matching Store Admin Layout */}
          <View className="w-full max-w-[920px] self-center px-4 sm:px-6 lg:px-8 py-5">

            {/* Header Block */}
            <View className="mb-5">
              <Text className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">
                Courier Application
              </Text>
              <Text className="text-gray-500 text-xs mt-1 leading-relaxed">
                Provide accurate courier details, vehicle credentials, and verification documents to deliver in Mati City.
              </Text>
            </View>

            {/* CARD 1: PERSONAL INFORMATION */}
            <View className="bg-white border border-gray-200/90 rounded-2xl p-5 sm:p-6 mb-5 shadow-2xs">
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
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      className={`w-full bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 focus:bg-white ${
                        (touchedFields.email || riderEmail.length > 0) && fieldErrors.email
                          ? "border-red-300"
                          : riderEmail.length > 0 && !fieldErrors.email
                          ? "border-emerald-300"
                          : "border-gray-200 focus:border-[#EA5410]"
                      }`}
                      placeholderTextColor="#9ca3af"
                    />
                    <FieldValidationRow
                      error={fieldErrors.email}
                      validMessage="Valid email address."
                      showError={Boolean((touchedFields.email || riderEmail.length > 0) && fieldErrors.email)}
                      showValid={Boolean(riderEmail.length > 0 && !fieldErrors.email)}
                    />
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
                    Driver's License Photo *
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Driver's License"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={licenseAsset?.previewUri || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedFields.licenseDocument || submitAttempted) && fieldErrors.licenseDocument
                        ? fieldErrors.licenseDocument
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setLicenseAsset(asset);
                      markTouched("licenseDocument");
                    }}
                    onRemoveAsset={() => {
                      setLicenseAsset(null);
                      markTouched("licenseDocument");
                    }}
                    onValidationError={(msg) => showErrorPrompt("License Photo Error", msg)}
                  />
                </View>

                <View>
                  <Text className="text-xs font-bold text-gray-700 mb-1 ml-0.5">
                    Vehicle Registration (OR / CR) *
                  </Text>
                  <ImageUploadDropzone
                    title="Upload Vehicle Registration (OR/CR)"
                    subtitle="PNG, JPG, or WebP up to 5MB"
                    previewUrl={vehicleAsset?.previewUri || null}
                    variant="compact"
                    disabled={loading || uploadingDocs}
                    uploading={uploadingDocs}
                    error={
                      (touchedFields.vehicleDocument || submitAttempted) && fieldErrors.vehicleDocument
                        ? fieldErrors.vehicleDocument
                        : null
                    }
                    onSelectAsset={(asset) => {
                      setVehicleAsset(asset);
                      markTouched("vehicleDocument");
                    }}
                    onRemoveAsset={() => {
                      setVehicleAsset(null);
                      markTouched("vehicleDocument");
                    }}
                    onValidationError={(msg) => showErrorPrompt("Vehicle Document Error", msg)}
                  />
                </View>
              </View>
            </View>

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

            {/* SUBMIT BUTTON */}
            <Pressable
              onPress={handleRegister}
              disabled={loading}
              className={`w-full py-3.5 rounded-xl items-center shadow-md mb-4 transition-colors ${
                loading || !canSubmit
                  ? "bg-gray-300 opacity-70 cursor-pointer"
                  : "bg-[#EA5410] hover:bg-[#D04508] active:bg-[#B83B06] cursor-pointer"
              }`}
              style={{ opacity: loading || !canSubmit ? 0.7 : 1 }}
            >
              {loading ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text className="text-white font-bold text-sm tracking-wide">
                  Submit Courier Application
                </Text>
              )}
            </Pressable>

            {/* LINK TO SIGN IN */}
            <View className="flex-row items-center justify-center gap-1.5 pb-2">
              <Text className="text-xs text-gray-500">Already an approved courier?</Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => router.push("/(mobile)/auth/rider-login")}
                className="cursor-pointer py-0.5"
              >
                <Text className="text-xs font-bold text-[#EA5410]">
                  Sign In
                </Text>
              </Pressable>
            </View>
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
          router.replace("/(mobile)/auth/rider-login");
        }}
        onCancel={() => setShowExistingAccountModal(false)}
      />
    </SafeAreaView>
  );
}

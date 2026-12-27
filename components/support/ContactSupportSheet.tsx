import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { usePrompt } from "../../context/PromptContext";
import type { AuthPortalScope } from "../../types/auth";
import type { ContactSupportIntakeType } from "../../lib/support-case-policy";
import {
  createContactSupportCase,
  createCustomerReservationNoShowDispute,
  uploadSupportEvidence,
  type SupportCase,
} from "../../services/support-cases";

export interface ContactSupportPreset {
  intakeType?: ContactSupportIntakeType;
  orderNumber?: string;
  reservationNumber?: string;
  storeId?: string | null;
}

export interface ContactSupportSheetProps {
  visible: boolean;
  onClose: () => void;
  scope: AuthPortalScope;
  preset?: ContactSupportPreset;
  /** When set, the sheet disputes this reservation no-show instead of intake. */
  disputeReservationId?: string | null;
  disputeReservationNumber?: string | null;
  onSubmitted?: (supportCase: SupportCase | null) => void;
}

const BUG_REASONS = [
  "App freezes or crashes",
  "Wrong information shown",
  "Payment concern",
  "Account problem",
  "Other problem",
];

const RIDER_BUG_REASONS = [
  "App freezes or crashes",
  "GPS or route map issue",
  "Earnings or Service Fee mismatch",
  "Account problem",
  "Other problem",
];

const ORDER_REASONS = [
  "Late delivery",
  "Wrong or missing items",
  "Food quality problem",
  "Rude staff or rider",
  "Other problem",
];

const RIDER_ORDER_REASONS = [
  "Store did not confirm COD remittance",
  "Store delayed or refused order release",
  "Customer no-show or unreachable",
  "Delivery fee or Service Fee mismatch",
  "Other problem",
];

const INTAKE_OPTIONS: { value: ContactSupportIntakeType; label: string; icon: string }[] = [
  { value: "bug_report", label: "Bug Report", icon: "bug-outline" },
  { value: "order_case", label: "Order Case", icon: "receipt-outline" },
  { value: "reservation_case", label: "Reservation Case", icon: "calendar-outline" },
];

const ORDER_WHO_OPTIONS: { value: "store_conduct" | "rider_conduct" | "delivery_issue" | "other"; label: string }[] = [
  { value: "store_conduct", label: "Store" },
  { value: "rider_conduct", label: "Rider" },
  { value: "delivery_issue", label: "Delivery" },
  { value: "other", label: "Other" },
];

const RIDER_ORDER_WHO_OPTIONS: { value: "store_conduct" | "delivery_issue" | "other"; label: string }[] = [
  { value: "store_conduct", label: "Store" },
  { value: "delivery_issue", label: "Customer / Drop-off" },
  { value: "other", label: "Other" },
];

const DISPUTE_REASON_LABELS: Record<string, string> = {
  i_was_present: "I was present",
  wrong_address: "Wrong address was used",
  contacted_rider: "I contacted the store",
  other: "Other",
};

function shortCaseId(id?: string | null): string {
  return id ? `#${id.slice(0, 8).toUpperCase()}` : "";
}

function friendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const lower = raw.toLowerCase();
  if (lower.includes("unique") || lower.includes("duplicate") || lower.includes("already have an open")) {
    return "You already have an open case for this item. The Support Team reviews one case at a time.";
  }
  if (lower.includes("fetch failed") || lower.includes("failed to fetch") || lower.includes("network")) {
    return "You have no connection. Please try again when the signal returns.";
  }
  return raw || "The system cannot send your message to Support. Try again.";
}

/**
 * Shared profile Contact Support sheet for customer, rider, and merchant.
 * Inquiry types: Bug Report, Order Case (order number required), and
 * Reservation Case (reservation number required). A screenshot is optional.
 * With disputeReservationId set, the sheet files a reservation no-show
 * dispute instead. User copy uses ASD STE100 style.
 */
export function ContactSupportSheet({
  visible,
  onClose,
  scope,
  preset,
  disputeReservationId,
  disputeReservationNumber,
  onSubmitted,
}: ContactSupportSheetProps) {
  const { showError, showSuccess } = usePrompt();
  const insets = useSafeAreaInsets();
  // Same bottom-inset handling as DishDetailsSheet ("Add to Basket" sheet):
  // floor for devices reporting 0 despite a visible system nav bar, so the
  // in-system navigation buttons never overlap the submit button.
  const bottomInset = insets.bottom > 0 ? insets.bottom : Platform.OS === "android" ? 24 : 12;
  const isDispute = Boolean(disputeReservationId);

  const [intakeType, setIntakeType] = useState<ContactSupportIntakeType>("bug_report");
  const [orderWho, setOrderWho] = useState<"store_conduct" | "rider_conduct" | "delivery_issue" | "other">("other");
  const [orderNumber, setOrderNumber] = useState("");
  const [reservationNumber, setReservationNumber] = useState("");
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!visible) return;
    const requestedType = preset?.intakeType ?? "bug_report";
    setIntakeType(
      scope === "rider" && requestedType === "reservation_case" ? "order_case" : requestedType
    );
    setOrderWho("other");
    setOrderNumber(preset?.orderNumber ?? "");
    setReservationNumber(preset?.reservationNumber ?? disputeReservationNumber ?? "");
    setReason("");
    setDetails("");
    setImageUri(null);
    setSubmitting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const availableIntakeOptions =
    scope === "rider"
      ? INTAKE_OPTIONS.filter((opt) => opt.value !== "reservation_case")
      : INTAKE_OPTIONS;

  const activeOrderWhoOptions = scope === "rider" ? RIDER_ORDER_WHO_OPTIONS : ORDER_WHO_OPTIONS;

  const reservationReasons =
    scope === "merchant"
      ? ["Customer did not arrive", "Customer was rude", "Other problem"]
      : ["Store cancelled or declined", "Wrong date or time", "Other problem"];

  const bugReasons = scope === "rider" ? RIDER_BUG_REASONS : BUG_REASONS;
  const orderReasons = scope === "rider" ? RIDER_ORDER_REASONS : ORDER_REASONS;

  const activeReasons = isDispute
    ? Object.entries(DISPUTE_REASON_LABELS).map(([value, label]) => ({ value, label }))
    : (intakeType === "bug_report"
        ? bugReasons
        : intakeType === "order_case"
          ? orderReasons
          : reservationReasons
      ).map((label) => ({ value: label, label }));

  const handlePickImage = async () => {
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showError(
          "Permission Required",
          "Please allow photo access if you want to attach a screenshot. You can send the report without a photo.",
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.7,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        setImageUri(result.assets[0].uri);
      }
    } catch {
      showError("Photo Error", "The system cannot open your photo library. You can send the report without a photo.");
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    if (!reason) {
      showError("Category Required", "Choose a category.");
      return;
    }
    const cleanDetails = details.trim();
    if (cleanDetails.length < 10) {
      showError("Details Required", "Describe the issue. Use a minimum of 10 characters.");
      return;
    }
    if (!isDispute && intakeType === "order_case" && !orderNumber.trim()) {
      showError("Order Number Required", "Enter the order number. You can copy it from your order card.");
      return;
    }
    if (!isDispute && intakeType === "reservation_case" && !reservationNumber.trim()) {
      showError("Reservation Number Required", "Enter the reservation number. You can copy it from your booking card.");
      return;
    }

    setSubmitting(true);
    try {
      let created: SupportCase | null = null;
      if (isDispute && disputeReservationId) {
        created = await createCustomerReservationNoShowDispute(
          disputeReservationId,
          reason as "i_was_present" | "wrong_address" | "contacted_rider" | "other",
          cleanDetails,
          scope,
        );
      } else {
        const evidenceUrl = imageUri ? await uploadSupportEvidence(imageUri, scope) : null;
        created = await createContactSupportCase(
          {
            intakeType,
            caseType: intakeType === "order_case" ? orderWho : undefined,
            orderNumber: intakeType === "order_case" ? orderNumber.trim() : null,
            reservationNumber: intakeType === "reservation_case" ? reservationNumber.trim() : null,
            storeId: preset?.storeId ?? null,
            reasonCategory: reason,
            details: cleanDetails,
            evidenceUrl,
          },
          scope,
        );
      }
      showSuccess(
        "Support Case Opened",
        `Support Case ${shortCaseId(created?.id)} is open. The Support Team reviews your message. You will get a notification of the outcome.`,
      );
      onSubmitted?.(created);
      onClose();
    } catch (err: unknown) {
      showError("Support Report Failed", friendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={{ flex: 1 }}
      >
      <View className="flex-1 bg-black/55 justify-end">
        <Pressable
          style={{ position: "absolute", inset: 0 }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close contact support"
        />
        <View
          className="w-full max-w-xl self-center bg-white rounded-t-3xl px-5 pt-5 max-h-[92%]"
          style={{ paddingBottom: bottomInset + 20 }}
        >
          <View className="flex-row items-start justify-between mb-1">
            <View className="flex-row items-center gap-2 flex-1 min-w-0">
              <View className="w-9 h-9 rounded-xl bg-orange-100 items-center justify-center shrink-0">
                <FontAwesome6 name="headset" size={17} color="#EA5410" />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="text-base font-black text-gray-900">
                  {isDispute ? "Dispute this No-Show" : "Contact Support"}
                </Text>
                <Text className="text-[11px] text-gray-500">
                  The Support Team reviews your message.
                </Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close contact support"
              className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center shrink-0"
            >
              <Ionicons name="close" size={18} color="#4B5563" />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollViewRef}
            showsVerticalScrollIndicator={false}
            className="mt-3"
            keyboardShouldPersistTaps="handled"
          >
            {!isDispute ? (
              <>
                <Text className="text-[11px] font-bold text-gray-700 mb-1.5">Type of inquiry</Text>
                <View className="flex-row flex-wrap gap-1.5 mb-3">
                  {availableIntakeOptions.map((option) => {
                    const selected = intakeType === option.value;
                    return (
                      <Pressable
                        key={option.value}
                        onPress={() => {
                          setIntakeType(option.value);
                          setReason("");
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Select inquiry type ${option.label}`}
                        className={`flex-row items-center gap-1.5 px-3 py-2 rounded-full border ${
                          selected ? "bg-[#EA5410] border-[#EA5410]" : "bg-white border-gray-200"
                        }`}
                      >
                        <Ionicons name={option.icon as never} size={13} color={selected ? "#FFFFFF" : "#4B5563"} />
                        <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {intakeType === "order_case" ? (
                  <>
                    <Text className="text-[11px] font-bold text-gray-700 mb-1">Order number *</Text>
                    <TextInput
                      value={orderNumber}
                      onChangeText={setOrderNumber}
                      placeholder="e.g. MFF-12345"
                      autoCapitalize="characters"
                      className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-xs text-gray-900 mb-3"
                      placeholderTextColor="#9CA3AF"
                    />
                    <Text className="text-[11px] font-bold text-gray-700 mb-1.5">Who caused the issue?</Text>
                    <View className="flex-row flex-wrap gap-1.5 mb-3">
                      {activeOrderWhoOptions.map((option) => {
                        const selected = orderWho === option.value;
                        return (
                          <Pressable
                            key={option.value}
                            onPress={() => setOrderWho(option.value)}
                            accessibilityRole="button"
                            accessibilityLabel={`Report about ${option.label}`}
                            className={`px-3 py-1.5 rounded-full border ${
                              selected ? "bg-gray-900 border-gray-900" : "bg-white border-gray-200"
                            }`}
                          >
                            <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                              {option.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </>
                ) : null}

                {intakeType === "reservation_case" ? (
                  <>
                    <Text className="text-[11px] font-bold text-gray-700 mb-1">Reservation number *</Text>
                    <TextInput
                      value={reservationNumber}
                      onChangeText={setReservationNumber}
                      placeholder="e.g. RES-12345"
                      autoCapitalize="characters"
                      className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-xs text-gray-900 mb-3"
                      placeholderTextColor="#9CA3AF"
                    />
                  </>
                ) : null}
              </>
            ) : disputeReservationNumber ? (
              <Text className="text-[11px] text-gray-500 mb-3">
                Reservation {disputeReservationNumber}. Tell the Support Team why the no-show report is wrong.
              </Text>
            ) : null}

            <Text className="text-[11px] font-bold text-gray-700 mb-1.5">
              {isDispute ? "Select the reason for the dispute:" : "Category"}
            </Text>
            <View className="flex-row flex-wrap gap-1.5 mb-3">
              {activeReasons.map((option) => {
                const selected = reason === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setReason(option.value)}
                    accessibilityRole="button"
                    accessibilityLabel={`Select category ${option.label}`}
                    className={`px-3 py-1.5 rounded-full border ${
                      selected ? "bg-[#EA5410] border-[#EA5410]" : "bg-white border-gray-200"
                    }`}
                  >
                    <Text className={`text-[11px] font-bold ${selected ? "text-white" : "text-gray-700"}`}>
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-[11px] font-bold text-gray-700 mb-1">Details for the Support Team</Text>
            <TextInput
              value={details}
              onChangeText={setDetails}
              onFocus={() =>
                setTimeout(() => scrollViewRef.current?.scrollToEnd({ animated: true }), 80)
              }
              placeholder="Describe the issue. Use a minimum of 10 characters."
              multiline
              numberOfLines={4}
              className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-xs text-gray-900 mb-3"
              placeholderTextColor="#9CA3AF"
              style={{ minHeight: 88, textAlignVertical: "top" }}
            />

            {!isDispute ? (
              <View className="mb-4">
                <Text className="text-[11px] font-bold text-gray-700 mb-1.5">
                  Screenshot or photo <Text className="text-gray-400 font-semibold">(optional)</Text>
                </Text>
                {imageUri ? (
                  <View className="flex-row items-center gap-2.5 bg-gray-50 border border-gray-200 rounded-xl p-2.5">
                    <Image source={{ uri: imageUri }} style={{ width: 52, height: 52, borderRadius: 10 }} />
                    <Pressable
                      onPress={() => setImageUri(null)}
                      accessibilityRole="button"
                      accessibilityLabel="Remove attached screenshot"
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-gray-200"
                    >
                      <Text className="text-[11px] font-bold text-red-700">Remove</Text>
                    </Pressable>
                  </View>
                ) : (
                  <Pressable
                    onPress={() => void handlePickImage()}
                    accessibilityRole="button"
                    accessibilityLabel="Attach a screenshot"
                    className="flex-row items-center gap-2 px-3 py-2.5 rounded-lg border border-gray-200 bg-white"
                  >
                    <Ionicons name="image-outline" size={16} color="#EA5410" />
                    <Text className="text-[11px] font-bold text-gray-700">Attach a screenshot</Text>
                  </Pressable>
                )}
              </View>
            ) : null}
          </ScrollView>

          <Pressable
            onPress={() => void handleSubmit()}
            disabled={submitting}
            accessibilityRole="button"
            accessibilityLabel={isDispute ? "Send dispute to Support" : "Send report to Support"}
            className={`h-12 rounded-xl bg-[#EA5410] items-center justify-center flex-row gap-2 ${submitting ? "opacity-70" : ""}`}
          >
            {submitting ? <ActivityIndicator size="small" color="#FFFFFF" /> : null}
            <Text className="text-sm font-black text-white">
              {submitting ? "Sending..." : isDispute ? "Send dispute to Support" : "Send to Support"}
            </Text>
          </Pressable>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

import React, { useEffect, useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import { usePrompt } from "../../context/PromptContext";
import { PLATFORM_INSTAPAY_ACCOUNT } from "../../services/paymongo";
import { submitRiderPlatformFeeRemittance } from "../../services/rider-remittance";
import { uploadRiderPlatformFeeProof } from "../../services/storage";
import { ReceiptScreenshotPicker, type ReceiptAssetState } from "./ReceiptScreenshotPicker";

interface RiderPlatformFeeModalProps {
  visible: boolean;
  riderId: string;
  amountPesos: number;
  unpaidOrderIds: string[];
  onClose: () => void;
  onSubmitted: () => void;
}

export function RiderPlatformFeeModal({
  visible,
  riderId,
  amountPesos,
  unpaidOrderIds,
  onClose,
  onSubmitted,
}: RiderPlatformFeeModalProps) {
  const { showError } = usePrompt();
  const [referenceNumber, setReferenceNumber] = useState("");
  const [receiptAsset, setReceiptAsset] = useState<ReceiptAssetState | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) {
      setReferenceNumber("");
      setReceiptAsset(null);
      setCopiedPhone(false);
      setSubmitting(false);
    }
  }, [visible]);

  const handleCopyNumber = async () => {
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(PLATFORM_INSTAPAY_ACCOUNT.phoneNumber);
      }
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSubmit = async () => {
    const pendingCentavos = Math.round(amountPesos * 100);
    if (pendingCentavos <= 0 || unpaidOrderIds.length === 0) {
      showError("No Balance Due", "All Service Fees are already settled.");
      return;
    }
    const cleanRef = referenceNumber.replace(/\s+/g, "").trim();
    if (cleanRef.length < 6) {
      showError(
        "Invalid Reference Number",
        "Enter a valid Reference Number with at least 6 characters."
      );
      return;
    }
    if (!receiptAsset) {
      showError("Receipt Screenshot Required", "Upload a Receipt Screenshot before you submit.");
      return;
    }

    setSubmitting(true);
    try {
      const uploadRes = await uploadRiderPlatformFeeProof(receiptAsset.blobOrUri, riderId, {
        mimeType: receiptAsset.mimeType,
        base64: receiptAsset.base64,
      });
      if (!uploadRes.publicUrl) {
        showError("Upload Failed", uploadRes.error || "Cannot upload the Receipt Screenshot.");
        return;
      }

      const submitRes = await submitRiderPlatformFeeRemittance({
        riderId,
        amountCentavos: pendingCentavos,
        orderIds: unpaidOrderIds,
        referenceNumber: cleanRef,
        proofUrl: uploadRes.publicUrl,
      });
      if (!submitRes.success) {
        showError("Submission Failed", submitRes.error || "Cannot submit your remittance.");
        return;
      }

      onSubmitted();
    } catch (err: unknown) {
      showError(
        "Submission Error",
        err instanceof Error ? err.message : "An unexpected error occurred. Try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <Pressable
        onPress={() => {
          if (!submitting) onClose();
        }}
        className="flex-1 bg-black/60 items-center justify-center p-4"
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className="w-full max-w-lg bg-white rounded-3xl overflow-hidden border border-blue-200 max-h-[92%]"
        >
          {/* Header */}
          <View className="bg-[#007DFE] px-5 py-4 flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-xs font-bold uppercase tracking-wider text-white/85">
                InstaPay QR · Rider Remittance
              </Text>
              <Text className="text-lg font-extrabold text-white mt-0.5">
                Service Fee · ₱{amountPesos.toFixed(2)}
              </Text>
            </View>
            <Pressable
              disabled={submitting}
              onPress={onClose}
              className="w-8 h-8 rounded-full bg-white/20 items-center justify-center"
            >
              <Ionicons name="close" size={18} color="#FFFFFF" />
            </Pressable>
          </View>

          <ScrollView className="p-5" contentContainerStyle={{ gap: 14, paddingBottom: 20 }}>
            {/* QR + Recipient */}
            <View className="items-center">
              <Text className="text-xs font-bold text-[#007DFE] text-center">
                Scan the InstaPay QR (GCash, Maya, MariBank, etc.) or send GCash amount of ₱
                {amountPesos.toFixed(2)} to:
              </Text>
              <View className="mt-3 bg-white rounded-2xl p-2.5 border border-blue-200">
                <Image
                  source={require("../../assets/QR_99.jpg")}
                  style={{ width: 200, height: 200, borderRadius: 8 }}
                  resizeMode="contain"
                />
              </View>
              <View className="mt-3 w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2.5 flex-row items-center justify-between">
                <View>
                  <Text className="text-[11px] font-semibold text-gray-500">GCash Account</Text>
                  <Text className="text-sm font-extrabold text-gray-900">
                    {PLATFORM_INSTAPAY_ACCOUNT.accountName}
                  </Text>
                  <Text className="text-xs font-bold text-[#007DFE] mt-0.5">
                    {PLATFORM_INSTAPAY_ACCOUNT.phoneNumber}
                  </Text>
                </View>
                <Pressable
                  onPress={() => void handleCopyNumber()}
                  className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 flex-row items-center gap-1.5"
                >
                  <Ionicons
                    name={copiedPhone ? "checkmark" : "copy-outline"}
                    size={14}
                    color="#007DFE"
                  />
                  <Text className="text-xs font-bold text-[#007DFE]">
                    {copiedPhone ? "Copied" : "Copy"}
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Instruction before inputs */}
            <View>
              <Text className="text-xs font-bold text-slate-900">
                Pay first, then enter your payment details below.
              </Text>
              <Text className="text-[11px] text-slate-600 mt-0.5 leading-4">
                Send ₱{amountPesos.toFixed(2)} with the QR code or account details above. Next,
                enter the Reference Number and upload your Receipt Screenshot.
              </Text>
            </View>

            {/* Input 1: Reference Number */}
            <View>
              <Text className="text-xs font-bold text-gray-800 mb-1.5">
                Reference Number <Text className="text-red-500">*</Text>
              </Text>
              <TextInput
                value={referenceNumber}
                onChangeText={setReferenceNumber}
                placeholder="e.g. 9012345678901"
                placeholderTextColor="#94A3B8"
                autoCapitalize="characters"
                editable={!submitting}
                className="bg-gray-50 border border-gray-300 rounded-xl px-3.5 py-2.5 text-sm font-semibold text-gray-900"
              />
            </View>

            {/* Input 2: Receipt Screenshot */}
            <ReceiptScreenshotPicker
              value={receiptAsset}
              onChange={setReceiptAsset}
              disabled={submitting}
              active={visible}
            />
          </ScrollView>

          {/* Footer */}
          <View className="px-5 py-3.5 border-t border-gray-100 bg-gray-50 flex-row items-center justify-end gap-2.5">
            <Pressable
              disabled={submitting}
              onPress={onClose}
              className="px-4 py-2.5 rounded-xl border border-gray-300 bg-white"
            >
              <Text className="text-xs font-bold text-gray-700">Cancel</Text>
            </Pressable>
            <Pressable
              disabled={submitting}
              onPress={() => void handleSubmit()}
              className="px-5 py-2.5 rounded-xl bg-[#007DFE] flex-row items-center gap-2"
            >
              {submitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="checkmark-circle-outline" size={16} color="#FFFFFF" />
              )}
              <Text className="text-xs font-bold text-white">
                {submitting ? "Submitting..." : "Submit for Verification"}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

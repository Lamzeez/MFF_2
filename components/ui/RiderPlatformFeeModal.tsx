import React, { useCallback, useEffect, useRef, useState } from "react";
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
import * as ImagePicker from "expo-image-picker";
import { usePrompt } from "../../context/PromptContext";
import { PLATFORM_INSTAPAY_ACCOUNT } from "../../services/paymongo";
import { submitRiderPlatformFeeRemittance } from "../../services/rider-remittance";
import {
  MAX_DOCUMENT_SIZE_BYTES,
  validateVerificationDocumentFile,
} from "../../services/merchant-registration";
import { uploadSubscriptionPaymentProof } from "../../services/storage";

interface ReceiptAssetState {
  blobOrUri: Blob | string;
  previewUri: string;
  fileName: string;
  mimeType?: string;
  base64?: string;
}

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
  const [isDraggingReceipt, setIsDraggingReceipt] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const dropZoneRef = useRef<View | null>(null);
  const dragDepthRef = useRef(0);
  const previewObjectUrlRef = useRef<string | null>(null);

  const revokePreviewObjectUrl = useCallback(() => {
    if (
      Platform.OS === "web" &&
      previewObjectUrlRef.current &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      setReferenceNumber("");
      setReceiptAsset(null);
      setIsDraggingReceipt(false);
      setCopiedPhone(false);
      setSubmitting(false);
      dragDepthRef.current = 0;
      revokePreviewObjectUrl();
    }
  }, [visible, revokePreviewObjectUrl]);

  useEffect(() => {
    return () => {
      revokePreviewObjectUrl();
    };
  }, [revokePreviewObjectUrl]);

  const processSelectedWebFile = useCallback(
    (file: File) => {
      const fileErr = validateVerificationDocumentFile({
        mimeType: file.type,
        sizeBytes: file.size,
      });
      if (fileErr) {
        showError("Invalid File", fileErr);
        return;
      }

      if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
        showError(
          "File Too Large",
          "Upload an image up to 5MB in size (JPEG, PNG, or WebP)."
        );
        return;
      }

      revokePreviewObjectUrl();
      let previewUri = "";
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        previewUri = URL.createObjectURL(file);
        previewObjectUrlRef.current = previewUri;
      }

      setReceiptAsset({
        blobOrUri: file,
        previewUri,
        fileName: file.name || "receipt-screenshot.jpg",
        mimeType: file.type || "image/jpeg",
      });
    },
    [revokePreviewObjectUrl, showError]
  );

  useEffect(() => {
    if (Platform.OS !== "web" || !visible) return;
    const node = dropZoneRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== "function") return;

    const handleDragEnter = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current += 1;
      setIsDraggingReceipt(true);
    };

    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = "copy";
      }
      setIsDraggingReceipt(true);
    };

    const handleDragLeave = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setIsDraggingReceipt(false);
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragDepthRef.current = 0;
      setIsDraggingReceipt(false);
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
      setIsDraggingReceipt(false);
    };
  }, [visible, processSelectedWebFile]);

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

  const handlePickReceipt = async () => {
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
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showError(
          "Permission Required",
          "Allow photo library access to upload your Receipt Screenshot."
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 0.85,
        base64: true,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      const nativeMime = picked.mimeType || "image/jpeg";
      const fileErr = validateVerificationDocumentFile({
        mimeType: nativeMime,
        sizeBytes: typeof picked.fileSize === "number" ? picked.fileSize : undefined,
      });
      if (fileErr) {
        showError("Invalid File", fileErr);
        return;
      }

      if (typeof picked.fileSize === "number" && picked.fileSize > MAX_DOCUMENT_SIZE_BYTES) {
        showError(
          "File Too Large",
          "Upload an image up to 5MB in size (JPEG, PNG, or WebP)."
        );
        return;
      }

      setReceiptAsset({
        blobOrUri: picked.uri,
        previewUri: picked.uri,
        fileName: picked.fileName || "receipt-screenshot.jpg",
        mimeType: nativeMime,
        base64: picked.base64 ?? undefined,
      });
    } catch {
      showError("Image Picker Error", "Cannot open your photo library. Try again.");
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
      const uploadRes = await uploadSubscriptionPaymentProof(receiptAsset.blobOrUri, riderId, {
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
            <View>
              <Text className="text-xs font-bold text-gray-800 mb-1.5">
                Receipt Screenshot <Text className="text-red-500">*</Text>
              </Text>
              <Pressable
                ref={dropZoneRef}
                disabled={submitting}
                accessibilityRole="button"
                accessibilityLabel="Upload receipt screenshot"
                onPress={() => void handlePickReceipt()}
                className={`w-full rounded-xl border-2 border-dashed p-5 items-center justify-center transition-colors ${
                  isDraggingReceipt
                    ? "bg-blue-50 border-[#007DFE]"
                    : receiptAsset
                      ? "bg-emerald-50 border-emerald-300"
                      : "bg-gray-50 border-gray-300 hover:bg-gray-100"
                }`}
              >
                {receiptAsset ? (
                  <View className="w-full flex-row items-center gap-3">
                    {receiptAsset.previewUri ? (
                      <Image
                        source={{ uri: receiptAsset.previewUri }}
                        className="w-12 h-12 rounded-lg border border-gray-200"
                        resizeMode="cover"
                      />
                    ) : null}
                    <View className="flex-1 min-w-0">
                      <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                        {receiptAsset.fileName}
                      </Text>
                      <Text className="text-[11px] text-gray-500 mt-0.5">
                        {isDraggingReceipt
                          ? "Drop image to replace Receipt Screenshot"
                          : Platform.OS === "web"
                            ? "Click or drag & drop a file to replace screenshot"
                            : "Tap to replace Receipt Screenshot"}
                      </Text>
                    </View>
                    <Ionicons name="checkmark-circle" size={18} color="#059669" />
                  </View>
                ) : (
                  <View className="items-center gap-1">
                    <Ionicons name="cloud-upload-outline" size={24} color="#007DFE" />
                    <Text className="text-gray-700 font-semibold text-xs mt-1 text-center">
                      {isDraggingReceipt
                        ? "Drop your Receipt Screenshot here"
                        : Platform.OS === "web"
                          ? "Click or drag & drop Receipt Screenshot"
                          : "Tap to upload Receipt Screenshot"}
                    </Text>
                    <Text className="text-[11px] text-gray-500 text-center">
                      Upload a JPG, PNG, or WebP image (up to 5MB) showing the Reference Number and
                      amount.
                    </Text>
                  </View>
                )}
              </Pressable>
            </View>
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

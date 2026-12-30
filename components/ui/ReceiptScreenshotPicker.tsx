import React, { useCallback, useEffect, useRef, useState } from "react";
import { Image, Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { usePrompt } from "../../context/PromptContext";
import {
  MAX_DOCUMENT_SIZE_BYTES,
  validateVerificationDocumentFile,
} from "../../services/merchant-registration";

export interface ReceiptAssetState {
  blobOrUri: Blob | string;
  previewUri: string;
  fileName: string;
  mimeType?: string;
  base64?: string;
}

interface ReceiptScreenshotPickerProps {
  value: ReceiptAssetState | null;
  onChange: (asset: ReceiptAssetState | null) => void;
  disabled?: boolean;
  active?: boolean;
  label?: string;
  required?: boolean;
  helperText?: string;
}

/**
 * Cross-platform receipt screenshot uploader supporting web drag-and-drop/file picker
 * and native photo library selection, with 5MB / image-format validation.
 */
export function ReceiptScreenshotPicker({
  value,
  onChange,
  disabled = false,
  active = true,
  label = "Receipt Screenshot",
  required = true,
  helperText = "Upload a JPG, PNG, or WebP image (up to 5MB) showing the Reference Number and amount.",
}: ReceiptScreenshotPickerProps) {
  const { showError } = usePrompt();
  const [isDraggingReceipt, setIsDraggingReceipt] = useState(false);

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
    if (!active || !value) {
      setIsDraggingReceipt(false);
      dragDepthRef.current = 0;
      if (!value) {
        revokePreviewObjectUrl();
      }
    }
  }, [active, value, revokePreviewObjectUrl]);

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

      onChange({
        blobOrUri: file,
        previewUri,
        fileName: file.name || "receipt-screenshot.jpg",
        mimeType: file.type || "image/jpeg",
      });
    },
    [onChange, revokePreviewObjectUrl, showError]
  );

  useEffect(() => {
    if (Platform.OS !== "web" || !active) return;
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
  }, [active, processSelectedWebFile]);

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

      onChange({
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

  return (
    <View>
      <Text className="text-xs font-bold text-gray-800 mb-1.5">
        {label} {required ? <Text className="text-red-500">*</Text> : null}
      </Text>
      <Pressable
        ref={dropZoneRef}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={`Upload ${label.toLowerCase()}`}
        onPress={() => void handlePickReceipt()}
        className={`w-full rounded-xl border-2 border-dashed p-4 items-center justify-center transition-colors cursor-pointer ${
          isDraggingReceipt
            ? "bg-blue-50 border-[#007DFE]"
            : value
              ? "bg-emerald-50 border-emerald-300"
              : "bg-white border-gray-300 hover:bg-gray-50"
        }`}
      >
        {value ? (
          <View className="w-full flex-row items-center gap-3">
            {value.previewUri ? (
              <Image
                source={{ uri: value.previewUri }}
                className="w-12 h-12 rounded-lg border border-gray-200"
                resizeMode="cover"
              />
            ) : null}
            <View className="flex-1 min-w-0">
              <Text className="text-xs font-semibold text-emerald-800" numberOfLines={1}>
                {value.fileName}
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
            <Text className="text-[11px] text-gray-500 text-center">{helperText}</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

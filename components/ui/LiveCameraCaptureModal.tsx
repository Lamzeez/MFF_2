import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

interface LiveCameraCaptureModalProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  onCapture: (dataUri: string) => void;
  onClose: () => void;
}

/**
 * Web-only live camera capture modal using getUserMedia so drivers must take
 * a real-time photo instead of picking a saved file from disk.
 */
export function LiveCameraCaptureModal({
  visible,
  title = "Take Delivery Photo",
  subtitle = "Point your camera at the order handoff and take a clear photo.",
  onCapture,
  onClose,
}: LiveCameraCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [starting, setStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    if (Platform.OS !== "web") return;
    stopStream();
    setCapturedDataUrl(null);
    setCameraError(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setCameraError(
        "Your browser cannot open the camera here. Use a supported browser over HTTPS or the mobile app."
      );
      return;
    }

    setStarting(true);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err: unknown) {
      const errName = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
      if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
        setCameraError(
          "Allow camera access in your browser to take a live delivery photo. Gallery uploads are not allowed."
        );
      } else if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
        setCameraError(
          "No camera was found on this device. Connect a camera or use the mobile app to take the delivery photo."
        );
      } else {
        setCameraError("Cannot start the camera right now. Check your browser permissions and try again.");
      }
    } finally {
      setStarting(false);
    }
  }, [stopStream]);

  useEffect(() => {
    if (visible && Platform.OS === "web") {
      void startCamera();
    } else {
      stopStream();
      setCapturedDataUrl(null);
      setCameraError(null);
    }
    return () => {
      stopStream();
    };
  }, [visible, startCamera, stopStream]);

  const handleSnap = () => {
    if (Platform.OS !== "web" || !videoRef.current) return;
    const video = videoRef.current;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setCameraError("Cannot capture the photo frame. Try again.");
      return;
    }
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    setCapturedDataUrl(dataUrl);
    stopStream();
  };

  const handleRetake = () => {
    void startCamera();
  };

  const handleConfirm = () => {
    if (!capturedDataUrl) return;
    const finalUri = capturedDataUrl;
    stopStream();
    setCapturedDataUrl(null);
    onCapture(finalUri);
  };

  if (!visible || Platform.OS !== "web") return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        className="flex-1 bg-black/75 items-center justify-center p-4"
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          className="w-full max-w-md bg-white rounded-2xl overflow-hidden border border-gray-200 shadow-2xl"
        >
          <View className="px-4 py-3.5 border-b border-gray-100 flex-row items-center justify-between">
            <View className="flex-1 pr-2">
              <Text className="text-sm font-black text-gray-900">{title}</Text>
              <Text className="text-[11px] text-gray-500 mt-0.5">{subtitle}</Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close camera"
              className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center cursor-pointer"
            >
              <Ionicons name="close" size={16} color="#374151" />
            </Pressable>
          </View>

          <View className="p-4 gap-3">
            <View className="w-full aspect-[4/3] bg-gray-900 rounded-xl overflow-hidden items-center justify-center relative">
              {cameraError ? (
                <View className="p-5 items-center gap-2">
                  <Ionicons name="videocam-off-outline" size={32} color="#F87171" />
                  <Text className="text-xs font-bold text-white text-center">
                    Camera Unavailable
                  </Text>
                  <Text className="text-[11px] text-gray-300 text-center leading-4">
                    {cameraError}
                  </Text>
                </View>
              ) : capturedDataUrl ? (
                <Image
                  source={{ uri: capturedDataUrl }}
                  className="w-full h-full"
                  resizeMode="cover"
                />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      display: "block",
                    }}
                  />
                  {starting ? (
                    <View className="absolute inset-0 bg-black/50 items-center justify-center gap-2">
                      <ActivityIndicator size="large" color="#FFFFFF" />
                      <Text className="text-xs font-semibold text-white">
                        Starting camera...
                      </Text>
                    </View>
                  ) : null}
                </>
              )}
            </View>

            {cameraError ? (
              <View className="flex-row gap-2">
                <Pressable
                  onPress={onClose}
                  className="flex-1 py-2.5 rounded-xl bg-gray-100 border border-gray-200 items-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-gray-700">Close</Text>
                </Pressable>
                <Pressable
                  onPress={() => void startCamera()}
                  className="flex-1 py-2.5 rounded-xl bg-[#EA5410] items-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">Try Again</Text>
                </Pressable>
              </View>
            ) : capturedDataUrl ? (
              <View className="flex-row gap-2">
                <Pressable
                  onPress={handleRetake}
                  className="flex-1 py-2.5 rounded-xl bg-gray-100 border border-gray-200 items-center flex-row justify-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="refresh-outline" size={15} color="#374151" />
                  <Text className="text-xs font-bold text-gray-800">Retake</Text>
                </Pressable>
                <Pressable
                  onPress={handleConfirm}
                  className="flex-[1.5] py-2.5 rounded-xl bg-emerald-600 items-center flex-row justify-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="checkmark-circle-outline" size={15} color="#FFFFFF" />
                  <Text className="text-xs font-bold text-white">Use Photo</Text>
                </Pressable>
              </View>
            ) : (
              <View className="flex-row gap-2">
                <Pressable
                  onPress={onClose}
                  className="flex-1 py-2.5 rounded-xl bg-gray-100 border border-gray-200 items-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-gray-700">Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={starting}
                  onPress={handleSnap}
                  className="flex-[1.5] py-2.5 rounded-xl bg-[#EA5410] items-center flex-row justify-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="camera" size={16} color="#FFFFFF" />
                  <Text className="text-xs font-bold text-white">Take Photo</Text>
                </Pressable>
              </View>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

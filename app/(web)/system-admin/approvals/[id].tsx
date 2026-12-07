import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminStoreApplicationsWithStatus,
  setStoreApproval,
  setStoreSuspended,
  subscribeToAdminStores,
  type StoreApplication,
} from "../../../../services/admin";
import { getStoreApprovalTheme } from "../../../../lib/status-tokens";
import {
  NotificationBanner,
  type BannerMessage,
} from "../../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../../components/ui/ActionSuccessModal";

type StoreReviewConfirmKind = "approved" | "rejected" | "suspend" | "reinstate";

export default function StoreApplicationReviewPage() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const storeId = Array.isArray(id) ? id[0] : id;

  const [store, setStore] = useState<StoreApplication | null>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [confirmKind, setConfirmKind] = useState<StoreReviewConfirmKind | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [successPrompt, setSuccessPrompt] = useState<{
    title: string;
    message: string;
  } | null>(null);

  const loadStore = useCallback(async () => {
    if (!storeId) {
      setLoading(false);
      return;
    }
    try {
      const result = await fetchAdminStoreApplicationsWithStatus();
      if (result.error) {
        setBanner({ type: "error", message: result.error });
      }
      const match = result.data.find((item) => item.id === storeId) || null;
      setStore(match);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not load store application details.",
      });
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadStore();
  }, [loadStore]);

  useEffect(() => {
    const unsub = subscribeToAdminStores(() => {
      void loadStore();
    });
    return () => {
      unsub();
    };
  }, [loadStore]);

  const openExternalUrl = (url: string) => {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    void Linking.openURL(url);
  };

  const handleConfirmDecision = async () => {
    if (!store || !confirmKind) return;
    setProcessing(true);
    try {
      if (confirmKind === "approved" || confirmKind === "rejected") {
        await setStoreApproval(store.id, confirmKind);
        setConfirmKind(null);
        await loadStore();
        setSuccessPrompt({
          title:
            confirmKind === "approved"
              ? "Application Approved"
              : "Application Rejected",
          message:
            confirmKind === "approved"
              ? `${store.name} is now approved and active on Mati FoodFinder.`
              : `${store.name} has been rejected.`,
        });
      } else {
        const nextSuspended = confirmKind === "suspend";
        await setStoreSuspended(store.id, nextSuspended);
        setConfirmKind(null);
        await loadStore();
        setSuccessPrompt({
          title: nextSuspended ? "Store Suspended" : "Store Reinstated",
          message: nextSuspended
            ? `${store.name} has been temporarily suspended.`
            : `${store.name} has been reinstated to active status.`,
        });
      }
    } catch (err: unknown) {
      setConfirmKind(null);
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not update store application status.",
      });
    } finally {
      setProcessing(false);
    }
  };

  if (loading) {
    return (
      <View className="flex-1 bg-[#F8FAFC] items-center justify-center p-8">
        <ActivityIndicator size="large" color="#EA5410" />
        <Text className="text-xs text-gray-500 mt-3 font-medium">
          Loading store application...
        </Text>
      </View>
    );
  }

  if (!store) {
    return (
      <View className="flex-1 bg-[#F8FAFC] items-center justify-center p-8">
        <View className="bg-white border border-gray-200 rounded-2xl p-8 max-w-md w-full items-center shadow-2xs">
          <Ionicons name="alert-circle-outline" size={32} color="#6B7280" />
          <Text className="text-base font-bold text-gray-900 mt-3">
            Application Not Found
          </Text>
          <Text className="text-xs text-gray-500 text-center mt-1 mb-5">
            This store application may have been removed or is no longer available.
          </Text>
          <Pressable
            onPress={() => router.replace("/(web)/system-admin/approvals")}
            className="px-4 py-2.5 rounded-lg bg-[#EA5410] hover:bg-[#D04508] cursor-pointer"
          >
            <Text className="text-xs font-bold text-white">
              Back to Applications
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const effectiveStatus = store.archived_at ? "suspended" : store.approval_status;
  const statusTheme = getStoreApprovalTheme(effectiveStatus);
  const categories =
    store.categories && store.categories.length > 0
      ? store.categories
      : ["Not specified"];

  const confirmModalCopy =
    confirmKind === "approved"
      ? {
          title: "Approve Store Application",
          message: `Approve "${store.name}" so it becomes visible and active on Mati FoodFinder?`,
          confirmLabel: "Approve Application",
          tone: "success" as const,
        }
      : confirmKind === "rejected"
        ? {
            title: "Reject Store Application",
            message: `Reject "${store.name}"? The merchant will see that their application was declined.`,
            confirmLabel: "Reject Application",
            tone: "danger" as const,
          }
        : confirmKind === "suspend"
          ? {
              title: "Suspend Store",
              message: `Temporarily suspend "${store.name}"? It will be hidden from customers until reinstated.`,
              confirmLabel: "Suspend Store",
              tone: "danger" as const,
            }
          : {
              title: "Reinstate Store",
              message: `Reinstate "${store.name}" so customers can browse and order from it again?`,
              confirmLabel: "Reinstate Store",
              tone: "success" as const,
            };

  return (
    <ScrollView
      className="flex-1 bg-[#F8FAFC]"
      contentContainerStyle={{ paddingBottom: 48 }}
    >
      <View className="w-full max-w-[1160px] self-center px-5 lg:px-8 pt-6">
        {banner && (
          <View className="mb-4">
            <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />
          </View>
        )}

        {/* Top Navigation & Action Bar */}
        <View className="bg-white border border-gray-200/90 rounded-2xl p-5 mb-5 shadow-2xs">
          <View className="flex-row flex-wrap items-center justify-between gap-4">
            <View className="flex-1 min-w-[240px]">
              <Pressable
                onPress={() => router.push("/(web)/system-admin/approvals")}
                className="self-start flex-row items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 mb-3 cursor-pointer"
              >
                <Ionicons name="arrow-back" size={14} color="#374151" />
                <Text className="text-[11px] font-semibold text-gray-700">
                  Back to Applications
                </Text>
              </Pressable>

              <View className="flex-row flex-wrap items-center gap-2.5">
                <Text className="text-xl font-bold text-gray-900">
                  {store.name}
                </Text>
                <View className={`px-2.5 py-0.5 rounded-full ${statusTheme.badgeBg}`}>
                  <Text
                    className={`text-[10px] font-bold uppercase tracking-wider ${statusTheme.badgeText}`}
                  >
                    {statusTheme.label}
                  </Text>
                </View>
              </View>

              <Text className="text-xs text-gray-500 mt-1">
                {store.slug} • Submitted{" "}
                {new Date(store.created_at).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
            </View>

            <View className="flex-row flex-wrap items-center gap-2">
              {effectiveStatus === "pending" && (
                <>
                  <Pressable
                    disabled={processing}
                    onPress={() => setConfirmKind("approved")}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 flex-row items-center gap-1.5 shadow-2xs cursor-pointer"
                  >
                    <Ionicons
                      name="checkmark-circle-outline"
                      size={15}
                      color="white"
                    />
                    <Text className="text-xs font-bold text-white">
                      Approve Application
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={processing}
                    onPress={() => setConfirmKind("rejected")}
                    className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 flex-row items-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons
                      name="close-circle-outline"
                      size={15}
                      color="#B91C1C"
                    />
                    <Text className="text-xs font-bold text-red-700">
                      Reject Application
                    </Text>
                  </Pressable>
                </>
              )}

              {effectiveStatus === "approved" && (
                <Pressable
                  disabled={processing}
                  onPress={() => setConfirmKind("suspend")}
                  className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 flex-row items-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="ban-outline" size={15} color="#B45309" />
                  <Text className="text-xs font-bold text-amber-800">
                    Suspend Store
                  </Text>
                </Pressable>
              )}

              {effectiveStatus === "suspended" && (
                <Pressable
                  disabled={processing}
                  onPress={() => setConfirmKind("reinstate")}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 flex-row items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Ionicons name="refresh-outline" size={15} color="white" />
                  <Text className="text-xs font-bold text-white">
                    Reinstate Store
                  </Text>
                </Pressable>
              )}

              {effectiveStatus === "rejected" && (
                <Pressable
                  disabled={processing}
                  onPress={() => setConfirmKind("approved")}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 flex-row items-center gap-1.5 shadow-2xs cursor-pointer"
                >
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={15}
                    color="white"
                  />
                  <Text className="text-xs font-bold text-white">
                    Approve Instead
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>

        {/* Side-by-Side Document & Storefront Photos */}
        <View className="flex-col lg:flex-row gap-5 mb-5">
          {/* Business Permit (Required) */}
          <View className="flex-1 bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-2">
                <Ionicons name="document-text-outline" size={16} color="#EA5410" />
                <Text className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                  Business Permit (Required)
                </Text>
              </View>
              {store.verification_document_url ? (
                <Pressable
                  onPress={() => openExternalUrl(store.verification_document_url!)}
                  className="flex-row items-center gap-1 cursor-pointer"
                >
                  <Ionicons name="open-outline" size={13} color="#EA5410" />
                  <Text className="text-xs font-semibold text-[#EA5410] hover:underline">
                    Open Full Image
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {store.verification_document_url ? (
              <View className="w-full h-72 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden items-center justify-center">
                <Image
                  source={{ uri: store.verification_document_url }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="contain"
                  accessibilityLabel={`${store.name} Business Permit`}
                />
              </View>
            ) : (
              <View className="w-full h-72 rounded-xl border border-dashed border-gray-200 bg-gray-50 items-center justify-center px-4">
                <Ionicons name="document-outline" size={28} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-2">
                  No Business Permit attached
                </Text>
              </View>
            )}
          </View>

          {/* Storefront Photo (Optional / Cover Photo Preview) */}
          <View className="flex-1 bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-2">
                <Ionicons name="storefront-outline" size={16} color="#059669" />
                <Text className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                  Storefront Photo (Optional)
                </Text>
              </View>
              {store.cover_image_url ? (
                <Pressable
                  onPress={() => openExternalUrl(store.cover_image_url!)}
                  className="flex-row items-center gap-1 cursor-pointer"
                >
                  <Ionicons name="open-outline" size={13} color="#EA5410" />
                  <Text className="text-xs font-semibold text-[#EA5410] hover:underline">
                    Open Full Image
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {store.cover_image_url ? (
              <View className="w-full h-72 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden items-center justify-center">
                <Image
                  source={{ uri: store.cover_image_url }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                  accessibilityLabel={`${store.name} Storefront Photo`}
                />
              </View>
            ) : (
              <View className="w-full h-72 rounded-xl border border-dashed border-gray-200 bg-gray-50 items-center justify-center px-4">
                <Ionicons name="image-outline" size={28} color="#9CA3AF" />
                <Text className="text-xs font-semibold text-gray-600 mt-2">
                  No storefront photo uploaded
                </Text>
                <Text className="text-[11px] text-gray-400 text-center mt-0.5">
                  This field is optional during registration.
                </Text>
              </View>
            )}
          </View>
        </View>

        {/* Balanced 2-Column Metadata Grid */}
        <View className="flex-col lg:flex-row gap-5 mb-5">
          {/* Store Information */}
          <View className="flex-1 bg-white border border-gray-200/90 rounded-2xl p-5 gap-4 shadow-2xs">
            <Text className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Store Information
            </Text>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Categories
              </Text>
              <View className="flex-row flex-wrap gap-1.5 mt-1.5">
                {categories.map((cat) => (
                  <View
                    key={cat}
                    className="px-2.5 py-1 rounded-md bg-orange-50/70 border border-orange-200/80"
                  >
                    <Text className="text-xs font-semibold text-[#EA5410]">
                      {cat}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Store Contact Phone
              </Text>
              <Text className="text-sm font-semibold text-gray-800 mt-0.5">
                {store.public_phone || "Not provided"}
              </Text>
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Operating Hours
              </Text>
              <Text className="text-sm font-semibold text-gray-800 mt-0.5">
                {store.operating_hours || "Not specified"}
              </Text>
            </View>
          </View>

          {/* Owner & Location Verification */}
          <View className="flex-1 bg-white border border-gray-200/90 rounded-2xl p-5 gap-4 shadow-2xs">
            <Text className="text-xs font-bold text-gray-500 uppercase tracking-wider">
              Owner & Location Verification
            </Text>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Owner Account
              </Text>
              <Text className="text-sm font-bold text-gray-900 mt-0.5">
                {store.owner_name || "Owner details unavailable"}
              </Text>
              {store.owner_email ? (
                <Text className="text-xs text-gray-600 font-mono mt-0.5">
                  {store.owner_email}
                </Text>
              ) : null}
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Barangay & Street Address
              </Text>
              <Text className="text-sm font-semibold text-gray-900 mt-0.5">
                {store.barangay || "Mati City"}
              </Text>
              <Text className="text-xs text-gray-700 mt-0.5 leading-relaxed">
                {store.address_text}
              </Text>
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Map Pin Coordinates
              </Text>
              {typeof store.latitude === "number" &&
              typeof store.longitude === "number" ? (
                <View className="mt-1 gap-2">
                  <Text className="text-xs font-mono text-gray-700">
                    {store.latitude.toFixed(6)}, {store.longitude.toFixed(6)}
                  </Text>
                  <Pressable
                    onPress={() =>
                      openExternalUrl(
                        `https://www.openstreetmap.org/?mlat=${store.latitude}&mlon=${store.longitude}#map=17/${store.latitude}/${store.longitude}`
                      )
                    }
                    className="self-start px-3 py-1.5 rounded-lg bg-gray-50 border border-gray-200 hover:bg-gray-100 flex-row items-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons name="location-outline" size={14} color="#EA5410" />
                    <Text className="text-xs font-semibold text-[#EA5410]">
                      View Pin on OpenStreetMap
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <Text className="text-xs text-gray-400 italic mt-0.5">
                  Coordinates not recorded
                </Text>
              )}
            </View>
          </View>
        </View>

        {/* Full-Width Store Description & Specialty Card */}
        <View className="bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
          <Text className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">
            Store Description & Specialty
          </Text>
          <Text className="text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
            {store.description || "No description provided."}
          </Text>
        </View>
      </View>

      <AdminConfirmModal
        visible={Boolean(confirmKind)}
        title={confirmModalCopy.title}
        message={confirmModalCopy.message}
        confirmLabel={confirmModalCopy.confirmLabel}
        tone={confirmModalCopy.tone}
        loading={processing}
        onConfirm={handleConfirmDecision}
        onCancel={() => {
          if (!processing) setConfirmKind(null);
        }}
      />

      <ActionSuccessModal
        visible={Boolean(successPrompt)}
        title={successPrompt?.title || "Updated"}
        message={successPrompt?.message || ""}
        onClose={() => setSuccessPrompt(null)}
      />
    </ScrollView>
  );
}

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminStoreApplicationsWithStatus,
  fetchStoreApplicationHistory,
  fetchStoreRevisionMeta,
  requestStoreRevision,
  setStoreApproval,
  setStoreSuspended,
  subscribeToAdminStores,
  type StoreApplication,
  type StoreApplicationHistoryItem,
} from "../../../../services/admin";
import { getStoreApprovalTheme } from "../../../../lib/status-tokens";
import {
  NotificationBanner,
  type BannerMessage,
} from "../../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../../components/ui/ActionSuccessModal";

type StoreReviewConfirmKind = "approved" | "rejected" | "suspend" | "reinstate";

const REVISION_QUICK_PHRASES = [
  {
    label: "Blurry Business Permit",
    text: "Business Permit photo is blurry or unreadable — please upload a clearer copy.",
  },
  {
    label: "Permit Details Mismatch",
    text: "Business Permit does not match the registered store name or owner.",
  },
  {
    label: "Update Store Description",
    text: "Store Description & Specialty needs clearer or more appropriate details.",
  },
  {
    label: "Fix Address / Map Pin",
    text: "Street address or map pin does not match the selected barangay.",
  },
  {
    label: "Unclear Storefront Photo",
    text: "Storefront Photo is unclear or inappropriate — please upload a new photo.",
  },
] as const;

export default function StoreApplicationReviewPage() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const storeId = Array.isArray(id) ? id[0] : id;

  const [store, setStore] = useState<StoreApplication | null>(null);
  const [revisionMeta, setRevisionMeta] = useState<{
    revision_note: string | null;
    revision_requested_at: string | null;
  }>({ revision_note: null, revision_requested_at: null });
  const [history, setHistory] = useState<StoreApplicationHistoryItem[]>([]);
  const [selectedSnapshotEntry, setSelectedSnapshotEntry] =
    useState<StoreApplicationHistoryItem | null>(null);
  const [compareVersionId, setCompareVersionId] = useState<string | null>(null);
  const [showComparePanel, setShowComparePanel] = useState(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [confirmKind, setConfirmKind] = useState<StoreReviewConfirmKind | null>(null);
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [revisionInput, setRevisionInput] = useState("");
  const [revisionError, setRevisionError] = useState<string | null>(null);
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
      const [result, revMeta, historyRows] = await Promise.all([
        fetchAdminStoreApplicationsWithStatus(),
        fetchStoreRevisionMeta(storeId),
        fetchStoreApplicationHistory(storeId),
      ]);
      if (result.error) {
        setBanner({ type: "error", message: result.error });
      }
      const match = result.data.find((item) => item.id === storeId) || null;
      setStore(match);
      setRevisionMeta(revMeta);
      setHistory(historyRows);
      const submissions = historyRows.filter(
        (h) => h.event_type === "submitted" || h.event_type === "resubmitted"
      );
      if (submissions.length >= 2) {
        setCompareVersionId((prev) => prev || submissions[1].id);
      }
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
  const snap = selectedSnapshotEntry?.snapshot;
  const displayName = snap?.name ?? store.name;
  const displayPermitUrl = snap
    ? snap.verification_document_url ?? null
    : store.verification_document_url ?? null;
  const displayCoverUrl = snap
    ? snap.cover_image_url ?? null
    : store.cover_image_url ?? null;
  const displayCategories =
    snap?.categories && snap.categories.length > 0
      ? snap.categories
      : store.categories && store.categories.length > 0
        ? store.categories
        : ["Not specified"];
  const displayPhone = snap ? snap.public_phone : store.public_phone;
  const displayHours = snap ? snap.operating_hours : store.operating_hours;
  const displayBarangay = snap ? snap.barangay : store.barangay;
  const displayAddress = snap ? snap.address_text : store.address_text;
  const displayLat =
    snap && typeof snap.latitude === "number" ? snap.latitude : store.latitude;
  const displayLng =
    snap && typeof snap.longitude === "number" ? snap.longitude : store.longitude;
  const displayDescription = snap ? snap.description : store.description;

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
      ref={scrollViewRef}
      className="flex-1 bg-[#F8FAFC]"
      contentContainerStyle={{ paddingBottom: 48 }}
    >
      <View className="w-full max-w-[1160px] self-center px-5 lg:px-8 pt-6">
        {banner && (
          <View className="mb-4">
            <NotificationBanner banner={banner} onDismiss={() => setBanner(null)} />
          </View>
        )}

        {selectedSnapshotEntry && (
          <View className="mb-4 bg-indigo-50 border border-indigo-200 rounded-2xl px-4 py-3 flex-row flex-wrap items-center justify-between gap-3">
            <View className="flex-row items-center gap-2 flex-1 min-w-[220px]">
              <Ionicons name="time-outline" size={16} color="#4338CA" />
              <Text className="text-xs font-semibold text-indigo-900 flex-1">
                Viewing Historical Snapshot v{selectedSnapshotEntry.version_number} ({selectedSnapshotEntry.event_type.replace("_", " ")}) •{" "}
                {new Date(selectedSnapshotEntry.created_at).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </Text>
            </View>
            <Pressable
              onPress={() => setSelectedSnapshotEntry(null)}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 cursor-pointer"
            >
              <Text className="text-[11px] font-bold text-white">
                Back to Current Application
              </Text>
            </Pressable>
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
                  {displayName}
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
              {!selectedSnapshotEntry && effectiveStatus === "pending" && (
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
                    onPress={() => {
                      setRevisionError(null);
                      setRevisionInput(revisionMeta.revision_note || "");
                      setShowRevisionModal(true);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 flex-row items-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons
                      name="create-outline"
                      size={15}
                      color="#B45309"
                    />
                    <Text className="text-xs font-bold text-amber-800">
                      Request Revision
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

              {!selectedSnapshotEntry && effectiveStatus === "approved" && (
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

              {!selectedSnapshotEntry && effectiveStatus === "suspended" && (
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

              {!selectedSnapshotEntry && effectiveStatus === "rejected" && (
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
              {displayPermitUrl ? (
                <Pressable
                  onPress={() => openExternalUrl(displayPermitUrl)}
                  className="flex-row items-center gap-1 cursor-pointer"
                >
                  <Ionicons name="open-outline" size={13} color="#EA5410" />
                  <Text className="text-xs font-semibold text-[#EA5410] hover:underline">
                    Open Full Image
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {displayPermitUrl ? (
              <View className="w-full h-72 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden items-center justify-center">
                <Image
                  source={{ uri: displayPermitUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="contain"
                  accessibilityLabel={`${displayName} Business Permit`}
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
              {displayCoverUrl ? (
                <Pressable
                  onPress={() => openExternalUrl(displayCoverUrl)}
                  className="flex-row items-center gap-1 cursor-pointer"
                >
                  <Ionicons name="open-outline" size={13} color="#EA5410" />
                  <Text className="text-xs font-semibold text-[#EA5410] hover:underline">
                    Open Full Image
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {displayCoverUrl ? (
              <View className="w-full h-72 rounded-xl border border-gray-200 bg-gray-50 overflow-hidden items-center justify-center">
                <Image
                  source={{ uri: displayCoverUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                  accessibilityLabel={`${displayName} Storefront Photo`}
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
                {displayCategories.map((cat) => (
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
                {displayPhone || "Not provided"}
              </Text>
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Operating Hours
              </Text>
              <Text className="text-sm font-semibold text-gray-800 mt-0.5">
                {displayHours || "Not specified"}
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
                {displayBarangay || "Mati City"}
              </Text>
              <Text className="text-xs text-gray-700 mt-0.5 leading-relaxed">
                {displayAddress}
              </Text>
            </View>

            <View>
              <Text className="text-[10px] font-semibold text-gray-400 uppercase">
                Map Pin Coordinates
              </Text>
              {typeof displayLat === "number" &&
              typeof displayLng === "number" ? (
                <View className="mt-1 gap-2">
                  <Text className="text-xs font-mono text-gray-700">
                    {displayLat.toFixed(6)}, {displayLng.toFixed(6)}
                  </Text>
                  <Pressable
                    onPress={() =>
                      openExternalUrl(
                        `https://www.openstreetmap.org/?mlat=${displayLat}&mlon=${displayLng}#map=17/${displayLat}/${displayLng}`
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
            {displayDescription || "No description provided."}
          </Text>
        </View>

        {effectiveStatus === "pending" && revisionMeta.revision_note ? (
          <View className="mt-5 bg-amber-50 border border-amber-200 rounded-2xl p-4">
            <View className="flex-row items-center gap-2 mb-1">
              <Ionicons name="create-outline" size={15} color="#B45309" />
              <Text className="text-xs font-bold text-amber-900 uppercase tracking-wider">
                Revision Requested
              </Text>
            </View>
            <Text className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
              {revisionMeta.revision_note}
            </Text>
          </View>
        ) : null}

        {/* Application History, Revision Count & Version Comparison */}
        {(() => {
          const revisionCount = history.filter(
            (h) => h.event_type === "revision_requested"
          ).length;
          const submissionSnapshots = history.filter(
            (h) => h.event_type === "submitted" || h.event_type === "resubmitted"
          );
          const latestSubmission = submissionSnapshots[0] || null;
          const previousSubmission =
            submissionSnapshots.find((s) => s.id === compareVersionId) ||
            submissionSnapshots[1] ||
            null;

          const eventBadgeMeta = (eventType: StoreApplicationHistoryItem["event_type"]) => {
            switch (eventType) {
              case "submitted":
                return { label: "Submitted", bg: "bg-blue-50 border-blue-200", text: "text-blue-700" };
              case "revision_requested":
                return { label: "Revision Requested", bg: "bg-amber-50 border-amber-200", text: "text-amber-800" };
              case "resubmitted":
                return { label: "Resubmitted", bg: "bg-indigo-50 border-indigo-200", text: "text-indigo-700" };
              case "approved":
                return { label: "Approved", bg: "bg-emerald-50 border-emerald-200", text: "text-emerald-700" };
              case "rejected":
                return { label: "Rejected", bg: "bg-red-50 border-red-200", text: "text-red-700" };
              case "suspended":
                return { label: "Suspended", bg: "bg-red-50 border-red-200", text: "text-red-700" };
              case "reinstated":
                return { label: "Reinstated", bg: "bg-emerald-50 border-emerald-200", text: "text-emerald-700" };
            }
          };

          return (
            <View className="mt-5 bg-white border border-gray-200/90 rounded-2xl p-5 shadow-2xs">
              <View className="flex-row flex-wrap items-center justify-between gap-3 mb-4">
                <View className="flex-row items-center gap-2.5">
                  <Ionicons name="time-outline" size={16} color="#EA5410" />
                  <Text className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                    Application History & Audit Log
                  </Text>
                  <View className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200">
                    <Text className="text-[10px] font-bold text-amber-800">
                      Revisions Sent: {revisionCount}
                    </Text>
                  </View>
                </View>

                {submissionSnapshots.length >= 2 && (
                  <Pressable
                    onPress={() => setShowComparePanel((prev) => !prev)}
                    className="px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 flex-row items-center gap-1.5 cursor-pointer"
                  >
                    <Ionicons name="git-compare-outline" size={14} color="#374151" />
                    <Text className="text-[11px] font-semibold text-gray-700">
                      {showComparePanel ? "Hide Comparison" : "Compare Versions"}
                    </Text>
                  </Pressable>
                )}
              </View>

              {showComparePanel && latestSubmission && previousSubmission ? (
                <View className="mb-5 bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <View className="flex-row flex-wrap items-center justify-between gap-2 mb-3">
                    <Text className="text-xs font-bold text-slate-800">
                      Comparing v{previousSubmission.version_number} vs v{latestSubmission.version_number} (Latest)
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {submissionSnapshots.slice(1).map((snap) => (
                        <Pressable
                          key={snap.id}
                          onPress={() => setCompareVersionId(snap.id)}
                          className={`px-2 py-1 rounded border cursor-pointer ${
                            previousSubmission.id === snap.id
                              ? "bg-orange-50 border-[#EA5410]"
                              : "bg-white border-gray-200"
                          }`}
                        >
                          <Text
                            className={`text-[10px] font-semibold ${
                              previousSubmission.id === snap.id ? "text-[#EA5410]" : "text-gray-600"
                            }`}
                          >
                            Compare with v{snap.version_number}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>

                  <View className="gap-3">
                    {[
                      {
                        label: "Store Name",
                        oldVal: previousSubmission.snapshot.name || "—",
                        newVal: latestSubmission.snapshot.name || "—",
                      },
                      {
                        label: "Categories",
                        oldVal: (previousSubmission.snapshot.categories || []).join(", ") || "—",
                        newVal: (latestSubmission.snapshot.categories || []).join(", ") || "—",
                      },
                      {
                        label: "Phone & Hours",
                        oldVal: `${previousSubmission.snapshot.public_phone || "—"} • ${previousSubmission.snapshot.operating_hours || "—"}`,
                        newVal: `${latestSubmission.snapshot.public_phone || "—"} • ${latestSubmission.snapshot.operating_hours || "—"}`,
                      },
                      {
                        label: "Barangay & Address",
                        oldVal: `${previousSubmission.snapshot.barangay || "—"} — ${previousSubmission.snapshot.address_text || "—"}`,
                        newVal: `${latestSubmission.snapshot.barangay || "—"} — ${latestSubmission.snapshot.address_text || "—"}`,
                      },
                      {
                        label: "Store Description",
                        oldVal: previousSubmission.snapshot.description || "—",
                        newVal: latestSubmission.snapshot.description || "—",
                      },
                    ].map((row) => {
                      const changed = row.oldVal !== row.newVal;
                      return (
                        <View
                          key={row.label}
                          className={`rounded-lg border p-3 ${
                            changed ? "bg-amber-50/50 border-amber-200" : "bg-white border-gray-200"
                          }`}
                        >
                          <View className="flex-row items-center gap-2 mb-1.5">
                            <Text className="text-[10px] font-bold text-gray-500 uppercase">
                              {row.label}
                            </Text>
                            {changed ? (
                              <Text className="text-[10px] font-bold text-amber-700">
                                • Changed
                              </Text>
                            ) : null}
                          </View>
                          <View className="flex-col lg:flex-row gap-3">
                            <View className="flex-1">
                              <Text className="text-[10px] font-semibold text-gray-400 mb-0.5">
                                v{previousSubmission.version_number}
                              </Text>
                              <Text className="text-xs text-gray-600 whitespace-pre-wrap">
                                {row.oldVal}
                              </Text>
                            </View>
                            <View className="flex-1">
                              <Text className="text-[10px] font-semibold text-emerald-700 mb-0.5">
                                v{latestSubmission.version_number} (Latest)
                              </Text>
                              <Text className="text-xs text-gray-900 whitespace-pre-wrap">
                                {row.newVal}
                              </Text>
                            </View>
                          </View>
                        </View>
                      );
                    })}

                    <View className="flex-col lg:flex-row gap-3">
                      <View className="flex-1 bg-white border border-gray-200 rounded-lg p-3">
                        <Text className="text-[10px] font-bold text-gray-500 uppercase mb-1.5">
                          Business Permit (v{previousSubmission.version_number} vs v{latestSubmission.version_number})
                        </Text>
                        <View className="flex-row gap-2">
                          {previousSubmission.snapshot.verification_document_url ? (
                            <Pressable
                              onPress={() => openExternalUrl(previousSubmission.snapshot.verification_document_url!)}
                              className="flex-1 h-28 rounded border border-gray-200 overflow-hidden bg-gray-50"
                            >
                              <Image
                                source={{ uri: previousSubmission.snapshot.verification_document_url }}
                                style={{ width: "100%", height: "100%" }}
                                resizeMode="contain"
                              />
                            </Pressable>
                          ) : null}
                          {latestSubmission.snapshot.verification_document_url ? (
                            <Pressable
                              onPress={() => openExternalUrl(latestSubmission.snapshot.verification_document_url!)}
                              className="flex-1 h-28 rounded border border-emerald-300 overflow-hidden bg-gray-50"
                            >
                              <Image
                                source={{ uri: latestSubmission.snapshot.verification_document_url }}
                                style={{ width: "100%", height: "100%" }}
                                resizeMode="contain"
                              />
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  </View>
                </View>
              ) : null}

              {history.length === 0 ? (
                <Text className="text-xs text-gray-400 italic">
                  No audit events recorded yet for this application.
                </Text>
              ) : (
                <View className="gap-2.5">
                  {history.map((entry) => {
                    const badge = eventBadgeMeta(entry.event_type);
                    const isViewingThis = selectedSnapshotEntry?.id === entry.id;
                    return (
                      <Pressable
                        key={entry.id}
                        accessibilityRole="button"
                        onPress={() => {
                          setSelectedSnapshotEntry(isViewingThis ? null : entry);
                          scrollViewRef.current?.scrollTo({ y: 0, animated: true });
                        }}
                        className={`flex-row flex-wrap items-start justify-between gap-2 p-3 rounded-xl border transition-colors cursor-pointer ${
                          isViewingThis
                            ? "bg-indigo-50 border-indigo-300"
                            : "bg-gray-50 border-gray-200/70 hover:bg-gray-100"
                        }`}
                      >
                        <View className="flex-1 min-w-[220px]">
                          <View className="flex-row flex-wrap items-center gap-2">
                            <View className={`px-2 py-0.5 rounded-full border ${badge.bg}`}>
                              <Text className={`text-[10px] font-bold ${badge.text}`}>
                                {badge.label}
                              </Text>
                            </View>
                            <View className="px-1.5 py-0.5 rounded bg-white border border-gray-200">
                              <Text className="text-[10px] font-mono font-semibold text-gray-600">
                                v{entry.version_number}
                              </Text>
                            </View>
                            <Text className="text-[11px] text-gray-500 capitalize">
                              by {entry.actor_role}
                            </Text>
                          </View>
                          {entry.note ? (
                            <Text className="text-xs text-gray-700 mt-1.5 leading-relaxed whitespace-pre-wrap">
                              {entry.note}
                            </Text>
                          ) : null}
                        </View>
                        <View className="items-end gap-1">
                          <Text className="text-[11px] text-gray-500 tabular-nums">
                            {new Date(entry.created_at).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </Text>
                          <Text
                            className={`text-[10px] font-semibold ${
                              isViewingThis ? "text-indigo-700" : "text-[#EA5410]"
                            }`}
                          >
                            {isViewingThis ? "Viewing Snapshot" : "View Snapshot →"}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })()}
      </View>

      <Modal
        visible={showRevisionModal}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!processing) setShowRevisionModal(false);
        }}
      >
        <View className="flex-1 bg-black/50 items-center justify-center p-4">
          <View className="bg-white rounded-2xl w-full max-w-lg p-6 border border-gray-200 shadow-xl">
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 items-center justify-center">
                  <Ionicons name="create-outline" size={16} color="#B45309" />
                </View>
                <Text className="text-base font-bold text-gray-900">
                  Request Application Revision
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  if (!processing) setShowRevisionModal(false);
                }}
                className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#4B5563" />
              </Pressable>
            </View>

            <Text className="text-xs text-gray-600 mb-3">
              Select a quick reason or write custom instructions for {store.name}. The applicant will keep their existing details and can edit only what is needed.
            </Text>

            <Text className="text-[11px] font-semibold text-gray-700 mb-1.5">
              Quick Reasons
            </Text>
            <View className="flex-row flex-wrap gap-1.5 mb-3">
              {REVISION_QUICK_PHRASES.map((item) => {
                const active = revisionInput.includes(item.text);
                return (
                  <Pressable
                    key={item.label}
                    onPress={() => {
                      setRevisionError(null);
                      setRevisionInput((prev) => {
                        const trimmed = prev.trim();
                        if (!trimmed) return item.text;
                        if (trimmed.includes(item.text)) return trimmed;
                        return `${trimmed}\n• ${item.text}`;
                      });
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                      active
                        ? "bg-amber-50 border-amber-400"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <Text
                      className={`text-[11px] font-semibold ${
                        active ? "text-amber-900" : "text-gray-700"
                      }`}
                    >
                      + {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text className="text-[11px] font-semibold text-gray-700 mb-1">
              Instructions for Store Admin *
            </Text>
            <TextInput
              value={revisionInput}
              onChangeText={(text) => {
                setRevisionError(null);
                setRevisionInput(text.slice(0, 1000));
              }}
              maxLength={1000}
              multiline
              numberOfLines={4}
              placeholder="Specify what needs to be updated or reuploaded..."
              className="w-full bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-xs text-gray-900 focus:border-amber-500 focus:bg-white"
              placeholderTextColor="#9CA3AF"
              style={{ minHeight: 96, textAlignVertical: "top" }}
            />
            {revisionError ? (
              <Text className="text-[11px] font-medium text-red-600 mt-1">
                {revisionError}
              </Text>
            ) : null}

            <View className="flex-row items-center justify-end gap-2 mt-4">
              <Pressable
                disabled={processing}
                onPress={() => setShowRevisionModal(false)}
                className="px-4 py-2 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={processing}
                onPress={async () => {
                  const clean = revisionInput.trim();
                  if (clean.length < 5) {
                    setRevisionError("Please enter at least 5 characters explaining what to revise.");
                    return;
                  }
                  setProcessing(true);
                  try {
                    await requestStoreRevision(store.id, clean);
                    setShowRevisionModal(false);
                    await loadStore();
                    setSuccessPrompt({
                      title: "Revision Requested",
                      message: `${store.name} has been notified to update and resubmit their application.`,
                    });
                  } catch (err: unknown) {
                    setRevisionError(
                      err instanceof Error ? err.message : "Could not send revision request."
                    );
                  } finally {
                    setProcessing(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 flex-row items-center gap-1.5 cursor-pointer"
              >
                {processing ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <Text className="text-xs font-bold text-white">
                    Send Revision Request
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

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

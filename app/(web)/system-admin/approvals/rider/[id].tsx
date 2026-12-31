import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  fetchAdminRiderApplicationsWithStatus,
  fetchRiderApplicationHistory,
  getRiderApplicationStatus,
  requestRiderRevision,
  reviewRiderApplication,
  subscribeToAdminUsers,
  type RiderApplicationHistoryItem,
  type RiderApplicationItem,
} from "../../../../../services/admin";
import { getRiderApprovalTheme } from "../../../../../lib/status-tokens";
import type { BannerMessage } from "../../../../../components/ui/NotificationBanner";
import { AdminConfirmModal } from "../../../../../components/admin/AdminConfirmModal";
import { ActionSuccessModal } from "../../../../../components/ui/ActionSuccessModal";
import {
  ReviewDocumentPanel,
  ReviewMetaColumn,
  ReviewMetaContainer,
  ReviewMetaField,
  ReviewPage,
} from "../../../../../components/admin/ApplicationReviewShell";

type CourierReviewConfirmKind = "approved" | "rejected" | "suspend" | "restore";

const REVISION_QUICK_PHRASES = [
  {
    label: "Blurry License (Front)",
    text: "The front photo of the Driver's License is blurry or unreadable — please upload a clearer copy.",
  },
  {
    label: "Blurry License (Back)",
    text: "The back photo of the Driver's License is blurry or unreadable — please upload a clearer copy.",
  },
  {
    label: "Expired / Invalid License",
    text: "The Driver's License number or expiry date looks expired or does not match the uploaded license.",
  },
  {
    label: "Unclear OR/CR",
    text: "The Vehicle Registration (OR/CR) is unclear or does not match the registered motorcycle.",
  },
  {
    label: "Fix Vehicle / Plate Details",
    text: "Motorcycle make, model, or plate number does not match the uploaded vehicle documents.",
  },
  {
    label: "Update Contact Details",
    text: "Contact number or barangay coverage needs to be corrected before approval.",
  },
] as const;

/**
 * Courier application review — the same container and behaviour as the store
 * application review. Decisions live only here, never in the list preview.
 */
export default function CourierApplicationReviewPage() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const riderId = Array.isArray(id) ? id[0] : id;

  const [rider, setRider] = useState<RiderApplicationItem | null>(null);
  const [history, setHistory] = useState<RiderApplicationHistoryItem[]>([]);
  const [selectedSnapshotEntry, setSelectedSnapshotEntry] =
    useState<RiderApplicationHistoryItem | null>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);
  const [confirmKind, setConfirmKind] =
    useState<CourierReviewConfirmKind | null>(null);
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [revisionInput, setRevisionInput] = useState("");
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const [successPrompt, setSuccessPrompt] = useState<{
    title: string;
    message: string;
  } | null>(null);

  const loadRider = useCallback(async () => {
    if (!riderId) {
      setLoading(false);
      return;
    }
    try {
      const [result, historyRows] = await Promise.all([
        fetchAdminRiderApplicationsWithStatus(),
        fetchRiderApplicationHistory(riderId),
      ]);
      if (result.error) {
        setBanner({ type: "error", message: result.error });
      }
      setRider(result.data.find((item) => item.id === riderId) || null);
      setHistory(historyRows);
    } catch (err: unknown) {
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not load courier application details.",
      });
    } finally {
      setLoading(false);
    }
  }, [riderId]);

  useEffect(() => {
    void loadRider();
  }, [loadRider]);

  useEffect(() => {
    const unsub = subscribeToAdminUsers(() => {
      void loadRider();
    });
    return () => {
      unsub();
    };
  }, [loadRider]);

  const handleConfirmDecision = async () => {
    if (!rider || !confirmKind) return;
    setProcessing(true);
    try {
      if (confirmKind === "approved") {
        await reviewRiderApplication(rider.id, "approved");
      } else if (confirmKind === "rejected") {
        await reviewRiderApplication(rider.id, "rejected");
      } else if (confirmKind === "suspend") {
        await reviewRiderApplication(rider.id, "suspended");
      } else {
        await reviewRiderApplication(rider.id, "approved", { isRestore: true });
      }
      setConfirmKind(null);
      await loadRider();
      setSuccessPrompt({
        title:
          confirmKind === "approved"
            ? "Courier Approved"
            : confirmKind === "rejected"
              ? "Courier Rejected"
              : confirmKind === "suspend"
                ? "Courier Suspended"
                : "Courier Restored",
        message:
          confirmKind === "approved"
            ? `${rider.display_name} is now approved for independent delivery dispatch.`
            : confirmKind === "rejected"
              ? `${rider.display_name} has been rejected. The applicant will be notified.`
              : confirmKind === "suspend"
                ? `${rider.display_name} has been suspended from active dispatches.`
                : `${rider.display_name} has been restored and can accept deliveries again.`,
      });
    } catch (err: unknown) {
      setConfirmKind(null);
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not update courier application status.",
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
          Loading courier application...
        </Text>
      </View>
    );
  }

  if (!rider) {
    return (
      <View className="flex-1 bg-[#F8FAFC] items-center justify-center p-8">
        <View className="bg-white border border-gray-200 rounded-2xl p-8 max-w-md w-full items-center shadow-2xs">
          <Ionicons name="alert-circle-outline" size={32} color="#6B7280" />
          <Text className="text-base font-bold text-gray-900 mt-3">
            Application Not Found
          </Text>
          <Text className="text-xs text-gray-500 text-center mt-1 mb-5">
            This courier application may have been removed or is no longer
            available.
          </Text>
          <Pressable
            onPress={() =>
              router.replace("/(web)/system-admin/approvals?scope=riders")
            }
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

  const effectiveStatus = getRiderApplicationStatus(rider);
  const statusTheme = getRiderApprovalTheme(effectiveStatus);
  const latestSubmissionEntry =
    history.find(
      (h) => h.event_type === "submitted" || h.event_type === "resubmitted"
    ) || null;
  const isViewingPastSubmission = Boolean(
    selectedSnapshotEntry && selectedSnapshotEntry.id !== latestSubmissionEntry?.id
  );
  const snap = isViewingPastSubmission ? selectedSnapshotEntry?.snapshot : undefined;
  const displayName = snap?.display_name ?? rider.display_name;
  const displayEmail = snap ? snap.email ?? "" : rider.email;
  const displayPhone = snap ? snap.phone_number ?? "" : rider.phone_number;
  const displayAccountStatus = snap
    ? snap.account_status ?? rider.account_status
    : rider.account_status;
  const displayVehicle = snap ? snap.vehicle_info ?? "" : rider.vehicle_info;
  const displayBarangay = snap ? snap.barangay ?? "" : rider.barangay;
  const displayLicenseNumber = snap
    ? snap.license_number ?? ""
    : rider.license_number;
  const displayLicenseExpiry = snap
    ? snap.license_expiry ?? ""
    : rider.license_expiry;
  const displayLicenseFront = snap
    ? snap.license_document_url ?? null
    : rider.license_document_url;
  const displayLicenseBack = snap
    ? snap.license_back_document_url ?? null
    : rider.license_back_document_url;
  const displayVehicleDoc = snap
    ? snap.vehicle_document_url ?? null
    : rider.vehicle_document_url;

  const confirmModalCopy =
    confirmKind === "approved"
      ? {
          title: "Approve Courier Application",
          message: `Approve "${rider.display_name}" so they can claim independent delivery jobs across Mati City?`,
          confirmLabel: "Approve Courier",
          tone: "success" as const,
        }
      : confirmKind === "rejected"
        ? {
            title: "Reject Courier Application",
            message: `Reject "${rider.display_name}"? The applicant will see that their courier application was declined.`,
            confirmLabel: "Reject Application",
            tone: "danger" as const,
          }
        : confirmKind === "suspend"
          ? {
              title: "Suspend Courier",
              message: `Suspend "${rider.display_name}" from active delivery dispatches until restored?`,
              confirmLabel: "Suspend Courier",
              tone: "danger" as const,
            }
          : {
              title: "Restore Courier",
              message: `Restore "${rider.display_name}" and grant delivery dispatch access again?`,
              confirmLabel: "Restore Courier",
              tone: "success" as const,
            };

  return (
    <ReviewPage
      onBack={() =>
        router.push("/(web)/system-admin/approvals?scope=riders")
      }
      scrollRef={scrollViewRef}
      banner={banner}
      onDismissBanner={() => setBanner(null)}
      header={{
        title: displayName,
        subtitle: `${displayEmail || displayPhone || "No contact"} • Submitted ${new Date(
          rider.created_at
        ).toLocaleString([], {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}`,
        status: statusTheme,
        actions: (
          <>
            {!isViewingPastSubmission && effectiveStatus === "pending" && (
              <>
                <Pressable
                  disabled={processing}
                  onPress={() => setConfirmKind("approved")}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 items-center justify-center shadow-2xs cursor-pointer"
                >
                  <Text className="text-xs font-bold text-white">
                    Approve Courier
                  </Text>
                </Pressable>
                <Pressable
                  disabled={processing}
                  onPress={() => {
                    setRevisionError(null);
                    setRevisionInput(rider.revision_note || "");
                    setShowRevisionModal(true);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-amber-800">
                    Request Revision
                  </Text>
                </Pressable>
                <Pressable
                  disabled={processing}
                  onPress={() => setConfirmKind("rejected")}
                  className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 hover:bg-red-100 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-bold text-red-700">
                    Reject Application
                  </Text>
                </Pressable>
              </>
            )}

            {!isViewingPastSubmission && effectiveStatus === "approved" && (
              <Pressable
                disabled={processing}
                onPress={() => setConfirmKind("suspend")}
                className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 hover:bg-amber-100 items-center justify-center cursor-pointer"
              >
                <Text className="text-xs font-bold text-amber-800">
                  Suspend Courier
                </Text>
              </Pressable>
            )}

            {!isViewingPastSubmission && effectiveStatus === "suspended" && (
              <Pressable
                disabled={processing}
                onPress={() => setConfirmKind("restore")}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 items-center justify-center shadow-2xs cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">
                  Restore Courier
                </Text>
              </Pressable>
            )}

            {!isViewingPastSubmission && effectiveStatus === "rejected" && (
              <Pressable
                disabled={processing}
                onPress={() => setConfirmKind("approved")}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 items-center justify-center shadow-2xs cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">
                  Approve Instead
                </Text>
              </Pressable>
            )}
          </>
        ),
      }}
      headerNote={
        isViewingPastSubmission && selectedSnapshotEntry ? (
          <View className="mb-4 px-1 flex-row flex-wrap items-center justify-between gap-2">
            <View className="flex-row items-center gap-1.5 flex-1 min-w-[220px]">
              <Ionicons name="information-circle-outline" size={14} color="#4338CA" />
              <Text className="text-xs font-semibold text-indigo-700 flex-1">
                Note: You are viewing{" "}
                {selectedSnapshotEntry.event_type === "resubmitted"
                  ? `Resubmission v${selectedSnapshotEntry.version_number}`
                  : `Initial Submission v${selectedSnapshotEntry.version_number}`}{" "}
                ({new Date(selectedSnapshotEntry.created_at).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                ).
              </Text>
            </View>
            <Pressable
              onPress={() => setSelectedSnapshotEntry(null)}
              className="px-2.5 py-1 rounded-lg border border-indigo-400 bg-indigo-50 hover:bg-indigo-100 cursor-pointer"
            >
              <Text className="text-[11px] font-semibold text-indigo-700">
                Return to Latest
              </Text>
            </Pressable>
          </View>
        ) : null
      }
    >
      {!isViewingPastSubmission &&
      effectiveStatus === "pending" &&
      rider.revision_note ? (
        <View className="mb-5 bg-amber-50 border border-amber-200 rounded-2xl p-4">
          <View className="flex-row items-center gap-2 mb-1">
            <Ionicons name="create-outline" size={15} color="#B45309" />
            <Text className="text-xs font-bold text-amber-900 uppercase tracking-wider">
              Revision Requested
            </Text>
          </View>
          <Text className="text-xs text-amber-900 leading-relaxed whitespace-pre-wrap">
            {rider.revision_note}
          </Text>
        </View>
      ) : null}

      {/* Verification Documents */}
      <View className="flex-col lg:flex-row gap-5 mb-5">
        <ReviewDocumentPanel
          label="License (Front)"
          icon="document-text-outline"
          iconColor="#EA5410"
          url={displayLicenseFront}
          emptyTitle="No license (front) attached"
          resizeMode="contain"
          accessibilityLabel={`${displayName} license front`}
        />
        <ReviewDocumentPanel
          label="License (Back)"
          icon="document-text-outline"
          iconColor="#0284C7"
          url={displayLicenseBack}
          emptyTitle="No license (back) attached"
          resizeMode="contain"
          accessibilityLabel={`${displayName} license back`}
        />
        <ReviewDocumentPanel
          label="OR/CR (Vehicle)"
          icon="card-outline"
          iconColor="#4F46E5"
          url={displayVehicleDoc}
          emptyTitle="No OR/CR attached"
          resizeMode="contain"
          accessibilityLabel={`${displayName} vehicle OR/CR`}
        />
        <ReviewDocumentPanel
          label="InstaPay QR Code"
          icon="qr-code-outline"
          iconColor="#059669"
          url={rider.driver_instapay_qr_url ?? null}
          emptyTitle="No InstaPay QR uploaded"
          emptyHint="Used by customers to pay InstaPay QR delivery orders."
          resizeMode="contain"
          accessibilityLabel={`${displayName} InstaPay QR Code`}
        />
      </View>

      {/* Balanced 2-Column Metadata Grid */}
      <ReviewMetaContainer>
        <ReviewMetaColumn title="Courier & Contact">
          <ReviewMetaField label="Full Name">
            <Text className="text-sm font-bold text-gray-900 mt-0.5">
              {displayName}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="Email Address">
            <Text className="text-xs text-gray-600 font-mono mt-0.5">
              {displayEmail || "Not provided"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="Contact Phone">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5">
              {displayPhone || "Not provided"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="Account Status">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5 capitalize">
              {displayAccountStatus}
            </Text>
          </ReviewMetaField>
        </ReviewMetaColumn>

        <ReviewMetaColumn title="Vehicle, Coverage & License" divided>
          <ReviewMetaField label="Vehicle">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5">
              {displayVehicle || "Motorcycle"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="Barangay Coverage">
            <Text className="text-sm font-semibold text-gray-900 mt-0.5">
              {displayBarangay || "Mati City"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="License Number">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5">
              {displayLicenseNumber || "Not provided"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="License Expiry">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5">
              {displayLicenseExpiry || "Not provided"}
            </Text>
          </ReviewMetaField>

          <ReviewMetaField label="Registered">
            <Text className="text-sm font-semibold text-gray-800 mt-0.5">
              {new Date(rider.created_at).toLocaleDateString([], {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </Text>
          </ReviewMetaField>
        </ReviewMetaColumn>
      </ReviewMetaContainer>

      {/* Application History & Audit Log */}
      {(() => {
        const revisionCount = history.filter(
          (h) => h.event_type === "revision_requested"
        ).length;

        const eventBadgeMeta = (
          eventType: RiderApplicationHistoryItem["event_type"]
        ) => {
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
                  Application History
                </Text>
                <View className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200">
                  <Text className="text-[10px] font-bold text-amber-800">
                    Revisions Sent: {revisionCount}
                  </Text>
                </View>
              </View>
            </View>

            {history.length === 0 ? (
              <View className="h-72 items-center justify-center">
                <Text className="text-xs text-gray-400 italic">
                  No audit events recorded yet for this application.
                </Text>
              </View>
            ) : (
              <ScrollView
                className="h-72"
                nestedScrollEnabled
                showsVerticalScrollIndicator
                contentContainerStyle={{ gap: 10, paddingRight: 4 }}
              >
                {history.map((entry) => {
                  const badge = eventBadgeMeta(entry.event_type);
                  const isSubmission =
                    entry.event_type === "submitted" ||
                    entry.event_type === "resubmitted";
                  const activeSubmissionId =
                    (isViewingPastSubmission
                      ? selectedSnapshotEntry?.id
                      : latestSubmissionEntry?.id) || null;
                  const isViewingThis =
                    isSubmission && activeSubmissionId === entry.id;

                  const content = (
                    <>
                      <View className="flex-1 min-w-[220px]">
                        <View className="flex-row flex-wrap items-center gap-2">
                          <Text className={`text-[11px] font-bold ${badge.text}`}>
                            {badge.label}
                          </Text>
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
                        {isSubmission ? (
                          <Text
                            className={`text-[10px] font-semibold ${
                              isViewingThis ? "text-indigo-700" : "text-[#EA5410]"
                            }`}
                          >
                            {isViewingThis ? "Selected" : "View Submission"}
                          </Text>
                        ) : null}
                      </View>
                    </>
                  );

                  if (!isSubmission) {
                    return (
                      <View
                        key={entry.id}
                        className="flex-row flex-wrap items-start justify-between gap-2 p-3 rounded-xl bg-gray-50 border border-gray-200/70"
                      >
                        {content}
                      </View>
                    );
                  }

                  return (
                    <Pressable
                      key={entry.id}
                      accessibilityRole="button"
                      onPress={() => {
                        if (entry.id === latestSubmissionEntry?.id) {
                          setSelectedSnapshotEntry(null);
                        } else {
                          setSelectedSnapshotEntry(entry);
                        }
                        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
                      }}
                      className={`flex-row flex-wrap items-start justify-between gap-2 p-3 rounded-xl border transition-colors cursor-pointer ${
                        isViewingThis
                          ? "bg-indigo-50 border-indigo-400"
                          : "bg-gray-50 border-gray-200/70 hover:bg-gray-100"
                      }`}
                    >
                      {content}
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        );
      })()}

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
              Select a quick reason or write custom instructions for {rider.display_name}. The applicant will keep their existing details and can edit only what is needed.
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
              Instructions for Courier *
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
                    await requestRiderRevision(rider.id, clean);
                    setShowRevisionModal(false);
                    await loadRider();
                    setSuccessPrompt({
                      title: "Revision Requested",
                      message: `${rider.display_name} has been notified to update and resubmit their courier application.`,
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
    </ReviewPage>
  );
}

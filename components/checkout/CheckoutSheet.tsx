import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Location from "expo-location";
import { FoodItem } from "../../types/restaurant";
import { BottomSheetModal } from "../ui/BottomSheetModal";
import { BarangayAutofillInput } from "../ui/BarangayAutofillInput";
import { MATI_BARANGAYS } from "../../mock/barangays";
import { useSession } from "../../context/SessionContext";
import { usePrompt } from "../../context/PromptContext";
import { useCart, CartItem } from "../../context/CartContext";
import {
  validateVoucherCode,
  calculateVoucherDiscount,
  Voucher,
} from "../../services/vouchers";
import {
  checkCustomerCodEligibility,
  requestCodReinstatement,
  type CodEligibilityStatus,
} from "../../services/orders";
import { formatCodPauseDate } from "../../lib/cod-policy";
import { hasActiveStoreQrCheckIn } from "../../services/visits";
import { fetchOnlineRidersSummary, type OnlineRidersSummary } from "../../services/rider-availability";
import { getSavedAddresses, persistAddresses, SavedAddress } from "../../lib/saved-addresses";
import { fetchUserAddresses } from "../../services/addresses";
import { resolveStoreSubscriptionSummary } from "../../lib/subscription-tiers";
import {
  calculateLargeOrderHandlingCentavos,
  calculateOrderTaxBreakdown,
  calculatePlatformFeeBreakdown,
  type StoreTaxClassification,
} from "../../lib/tax-policy";
import { getSupabaseClient } from "../../lib/supabase/client";
import {
  MATI_BARANGAY_CENTROIDS,
  MATI_CITY_HALL_COORDS,
  calculateDistanceDeliveryFee,
  evaluateStoreDeliveryServiceability,
  isStoreCurrentlyOpen,
  parsePostGisPoint,
  type GeoCoordinates,
} from "../../lib/geo-serviceability";

export interface CheckoutConfirmedPayload {
  dish?: FoodItem;
  items: {
    menuItemId?: string;
    name: string;
    price: number;
    quantity: number;
  }[];
  qty: number;
  barangay: string;
  address: string;
  notes: string;
  fulfillment: "delivery" | "pickup" | "dine_in";
  total: number;
  voucherCode?: string;
  voucherId?: string;
  discount?: number;
  storeName?: string;
  storeId?: string;
  customerCoordinates?: { latitude: number; longitude: number };
}

interface CheckoutSheetProps {
  visible: boolean;
  onClose: () => void;
  dish?: FoodItem | null;
  barangays: readonly string[];
  defaultFulfillment?: "delivery" | "pickup" | "dine_in";
  onConfirmOrder: (orderPayload: CheckoutConfirmedPayload) => Promise<boolean | void> | boolean | void;
}

export function CheckoutSheet({
  visible,
  onClose,
  dish,
  barangays,
  defaultFulfillment,
  onConfirmOrder,
}: CheckoutSheetProps) {
  const router = useRouter();
  const { identity } = useSession();
  const { showError, showPrompt, showSuccess } = usePrompt();
  // Dine-In ordering is a Personalization feature: only customers who
  // opted in may use it (their dish ratings feed their own profile).
  const personalizationEnabled =
    (identity?.profile as { personalization_consent?: boolean } | undefined)
      ?.personalization_consent !== false;
  const {
    items: cartItems,
    storeName: cartStoreName,
    storeId: cartStoreId,
    totalCount: cartTotalCount,
    foodSubtotal: cartFoodSubtotal,
    updateQuantity,
    removeItem,
    clearCart,
  } = useCart();

  const [step, setStep] = useState<1 | 2>(1);
  const [singleDishQty, setSingleDishQty] = useState(1);
  const [fulfillment, setFulfillment] = useState<"delivery" | "pickup" | "dine_in">("delivery");
  const [hasActiveQrCheckIn, setHasActiveQrCheckIn] = useState(false);
  const [checkingQrCheckIn, setCheckingQrCheckIn] = useState(false);
  const userPickedFulfillmentRef = useRef(false);

  useEffect(() => {
    const targetStoreId = cartStoreId || dish?.storeId;
    if (!visible) {
      userPickedFulfillmentRef.current = false;
      setHasActiveQrCheckIn(false);
      setCheckingQrCheckIn(false);
      return;
    }
    if (!targetStoreId) {
      setHasActiveQrCheckIn(false);
      setCheckingQrCheckIn(false);
      return;
    }
    let cancelled = false;
    setCheckingQrCheckIn(true);
    hasActiveStoreQrCheckIn(targetStoreId)
      .then((checkedIn) => {
        if (!cancelled) {
          setHasActiveQrCheckIn(checkedIn);
          if (checkedIn && personalizationEnabled && !userPickedFulfillmentRef.current) {
            setFulfillment("dine_in");
          } else if (!checkedIn) {
            setFulfillment((prev) => (prev === "dine_in" ? "delivery" : prev));
          }
        }
      })
      .catch(() => {
        if (!cancelled) setHasActiveQrCheckIn(false);
      })
      .finally(() => {
        if (!cancelled) setCheckingQrCheckIn(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, cartStoreId, dish?.storeId, personalizationEnabled]);

  useEffect(() => {
    if (!visible || userPickedFulfillmentRef.current) return;
    if (hasActiveQrCheckIn && personalizationEnabled) {
      setFulfillment("dine_in");
      return;
    }
    if (!defaultFulfillment) return;
    if (defaultFulfillment === "dine_in" && (!personalizationEnabled || !hasActiveQrCheckIn)) return;
    setFulfillment(defaultFulfillment);
  }, [visible, defaultFulfillment, personalizationEnabled, hasActiveQrCheckIn]);
  const [selectedBarangay, setSelectedBarangay] = useState("Central (City Proper/Poblacion)");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [dropoffCoords, setDropoffCoords] = useState<{ latitude: number; longitude: number } | null>(
    null
  );
  const [isLocatingDropoff, setIsLocatingDropoff] = useState(false);

  const captureDropoffGps = async (notifyOnDenied: boolean = true) => {
    setIsLocatingDropoff(true);
    try {
      if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.geolocation) {
        await new Promise<void>((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              setDropoffCoords({
                latitude: Number(pos.coords.latitude.toFixed(6)),
                longitude: Number(pos.coords.longitude.toFixed(6)),
              });
              resolve();
            },
            () => {
              if (notifyOnDenied) {
                showError(
                  "GPS Unavailable",
                  "Allow location access in your browser to pin your exact drop-off doorstep."
                );
              }
              resolve();
            },
            { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
          );
        });
        return;
      }

      const perm = notifyOnDenied
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.getForegroundPermissionsAsync();
      if (perm.status !== "granted") {
        if (notifyOnDenied) {
          showError(
            "Location Access Needed",
            "Enable location permissions to pin your exact delivery doorstep."
          );
        }
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setDropoffCoords({
        latitude: Number(pos.coords.latitude.toFixed(6)),
        longitude: Number(pos.coords.longitude.toFixed(6)),
      });
    } catch {
      if (notifyOnDenied) {
        showError("GPS Error", "Could not read your current GPS location right now.");
      }
    } finally {
      setIsLocatingDropoff(false);
    }
  };

  useEffect(() => {
    if (visible && step === 2 && fulfillment === "delivery" && !dropoffCoords) {
      void captureDropoffGps(false);
    }
  }, [visible, step, fulfillment]);

  // Pillar 2: 1-Tap Saved Addresses
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [activeAddressId, setActiveAddressId] = useState<string | null>(null);
  const [storeClosedNotice, setStoreClosedNotice] = useState<string | null>(null);
  const [storeDeliveryEnabled, setStoreDeliveryEnabled] = useState<boolean>(true);
  const [storeVouchersEnabled, setStoreVouchersEnabled] = useState<boolean>(false);
  const [storeGeoInfo, setStoreGeoInfo] = useState<{
    name: string;
    barangay?: string;
    coords: GeoCoordinates;
  } | null>(null);
  const [storeTaxInfo, setStoreTaxInfo] = useState<{
    classification: StoreTaxClassification;
    verified: boolean;
  }>({ classification: "non_vat", verified: false });
  const [onlineRidersSummary, setOnlineRidersSummary] = useState<OnlineRidersSummary | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const profileDeliveryAddress = String((identity?.profile as any)?.delivery_address || "").trim();
  const hasSavedDeliveryAddress = savedAddresses.length > 0 || profileDeliveryAddress.length > 0;

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void (async () => {
      let addrs: SavedAddress[] | null = null;
      if (identity?.id) {
        const res = await fetchUserAddresses(identity.id);
        if (!active) return;
        if (!res.error && res.data.length > 0) {
          addrs = res.data;
          persistAddresses(addrs);
        }
      }
      if (!addrs) {
        addrs = getSavedAddresses();
      }
      if (!active) return;
      setSavedAddresses(addrs);
      const defaultAddr = addrs.find((a) => a.isDefault) || addrs[0];
      if (defaultAddr && !address) {
        setSelectedBarangay(defaultAddr.barangay);
        setAddress(defaultAddr.landmarkDescription);
        setActiveAddressId(defaultAddr.id);
      }
    })();
    return () => {
      active = false;
    };
    // `address` is intentionally read once when the sheet opens (existing behavior).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, identity?.id]);

  useEffect(() => {
    const targetStoreId = cartStoreId || dish?.storeId;
    if (!visible || !targetStoreId) {
      setStoreClosedNotice(null);
      setStoreDeliveryEnabled(true);
      setStoreVouchersEnabled(false);
      setStoreGeoInfo(null);
      setOnlineRidersSummary(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const client = getSupabaseClient("customer");
        const [{ data }, riderSummary] = await Promise.all([
          client
            .from("stores")
            .select(
              "name, is_open, operating_hours, subscription_tier, subscription_status, trial_started_at, trial_ends_at, subscribed_at, delivery_enabled, vouchers_enabled, barangay, location, tax_classification, tax_verified"
            )
            .eq("id", targetStoreId)
            .maybeSingle(),
          fetchOnlineRidersSummary(15, "customer"),
        ]);
        if (cancelled) return;
        setOnlineRidersSummary(riderSummary);
        if (!data) return;

        const vouchersAllowed = Boolean((data as any).vouchers_enabled);
        setStoreVouchersEnabled(vouchersAllowed);
        if (!vouchersAllowed) {
          setAppliedVoucher(null);
          setPromoCodeInput("");
          setVoucherSuccess(null);
          setVoucherError(null);
        }

        const parsedCoords = parsePostGisPoint(data.location) || MATI_CITY_HALL_COORDS;
        setStoreGeoInfo({
          name: data.name || "Mati Store",
          barangay: data.barangay || undefined,
          coords: parsedCoords,
        });
        setStoreTaxInfo({
          classification:
            (data as any).tax_classification === "vat_registered"
              ? "vat_registered"
              : "non_vat",
          verified: Boolean((data as any).tax_verified),
        });

        const deliveryAllowed = data.delivery_enabled !== false;
        setStoreDeliveryEnabled(deliveryAllowed);
        if (!deliveryAllowed || (riderSummary.verified && riderSummary.onlineCount === 0)) {
          setFulfillment((prev) => (prev === "delivery" ? "pickup" : prev));
        }
        const subSummary = resolveStoreSubscriptionSummary({
          subscriptionTier: data.subscription_tier,
          subscriptionStatus: data.subscription_status,
          trialStartedAt: data.trial_started_at,
          trialEndsAt: data.trial_ends_at,
          subscribedAt: data.subscribed_at,
        });
        if (subSummary.isTemporarilyOffline) {
          setStoreClosedNotice("Temporarily unavailable (subscription expired).");
          return;
        }
        if (data.is_open === false) {
          setStoreClosedNotice("Store is currently closed.");
          return;
        }
        if (data.operating_hours) {
          const hoursEval = isStoreCurrentlyOpen(data.operating_hours);
          if (!hoursEval.isOpen) {
            setStoreClosedNotice(
              hoursEval.opensAt && hoursEval.closesAt
                ? `Closed · Opening Hours: ${hoursEval.opensAt} – ${hoursEval.closesAt}`
                : "Store is currently closed."
            );
            return;
          }
        }
        setStoreClosedNotice(null);
      } catch {
        if (!cancelled) setStoreClosedNotice(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, cartStoreId, dish?.storeId]);

  const handleSelectSavedAddressChip = (addr: SavedAddress) => {
    setActiveAddressId(addr.id);
    setSelectedBarangay(addr.barangay);
    setAddress(addr.landmarkDescription);
  };

  // COD Eligibility state
  const [codEligibility, setCodEligibility] = useState<CodEligibilityStatus>({
    eligible: true,
    strikes: 0,
    suspendedUntil: null,
    reinstated: false,
    latestRequestStatus: null,
    latestRequestAt: null,
  });
  const [codReviewOpen, setCodReviewOpen] = useState(false);
  const [codReviewMessage, setCodReviewMessage] = useState("");
  const [codReviewSubmitting, setCodReviewSubmitting] = useState(false);

  useEffect(() => {
    if (visible && identity?.id) {
      setCodReviewOpen(false);
      setCodReviewMessage("");
      checkCustomerCodEligibility(identity.id).then((res) => {
        setCodEligibility(res);
        if (!res.eligible) {
          setFulfillment((prev) => (prev === "delivery" ? "pickup" : prev));
        }
      });
      // Prepopulate saved default address & barangay from customer profile if available
      const prof = identity.profile as any;
      if (prof?.default_barangay) {
        setSelectedBarangay(prof.default_barangay);
      }
      if (prof?.delivery_address && !address) {
        setAddress(prof.delivery_address);
      }
    }
  }, [visible, identity?.id]);

  // Promo Code / Voucher state
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [appliedVoucher, setAppliedVoucher] = useState<Voucher | null>(null);
  const [isValidatingVoucher, setIsValidatingVoucher] = useState(false);
  const [voucherError, setVoucherError] = useState<string | null>(null);
  const [voucherSuccess, setVoucherSuccess] = useState<string | null>(null);

  // Effective items in checkout (multi-item cart or single dish fallback)
  const effectiveItems = useMemo((): CartItem[] => {
    if (cartItems.length > 0) {
      return cartItems;
    }
    if (dish) {
      return [
        {
          id: `${dish.store || "Mati Restaurant"}-${dish.id}`,
          dishId: dish.id,
          menuItemId: dish.menuItemId,
          name: dish.name,
          price: dish.price,
          quantity: singleDishQty,
          imageUrl: dish.imageUrl,
          category: dish.category,
          storeName: dish.store || "Mati Restaurant",
          storeId: dish.storeId,
        },
      ];
    }
    return [];
  }, [cartItems, dish, singleDishQty]);

  const effectiveStoreName = cartStoreName || dish?.store || "Mati Restaurant";
  const effectiveTotalCount = cartItems.length > 0 ? cartTotalCount : (dish ? singleDishQty : 0);
  const foodSubtotal = cartItems.length > 0 ? cartFoodSubtotal : (dish ? dish.price * singleDishQty : 0);

  // Layer 1 & 2: Live delivery radius check + distance-based fee calculation
  const deliveryServiceability = useMemo(() => {
    if (!storeGeoInfo) return null;
    const customerCoords =
      dropoffCoords ||
      MATI_BARANGAY_CENTROIDS[selectedBarangay] ||
      MATI_BARANGAY_CENTROIDS["Central (Poblacion)"];
    return evaluateStoreDeliveryServiceability(customerCoords, {
      latitude: storeGeoInfo.coords.latitude,
      longitude: storeGeoInfo.coords.longitude,
      deliveryEnabled: storeDeliveryEnabled,
      barangay: storeGeoInfo.barangay,
      name: storeGeoInfo.name,
    });
  }, [storeGeoInfo, dropoffCoords, selectedBarangay, storeDeliveryEnabled]);

  const deliveryFeeBreakdown = useMemo(
    () => calculateDistanceDeliveryFee(deliveryServiceability?.roadDistanceKm ?? 1.0),
    [deliveryServiceability?.roadDistanceKm]
  );

  const noRidersOnline = Boolean(
    onlineRidersSummary?.verified && onlineRidersSummary.onlineCount === 0
  );
  const outsideDeliveryRadius = Boolean(
    deliveryServiceability && !deliveryServiceability.isServiceable
  );
  const canUseDelivery =
    storeDeliveryEnabled && codEligibility.eligible && !noRidersOnline;

  // COD recovery notice: always visible while paused, not only on the delivery tile.
  const codPauseDateLabel = formatCodPauseDate(codEligibility.suspendedUntil);
  const codReviewPending = codEligibility.latestRequestStatus === "pending";
  const codSuspensionNotice = !codEligibility.eligible ? (
    <View className="bg-rose-50 border border-rose-300 rounded-xl p-3 mt-2 mb-3">
      <View className="flex-row items-center gap-2">
        <View className="w-8 h-8 rounded-lg bg-rose-100 items-center justify-center">
          <Ionicons name="alert-circle" size={18} color="#E11D48" />
        </View>
        <View className="flex-1">
          <Text className="text-xs font-black text-rose-900">COD Delivery Paused</Text>
          <Text className="text-[10px] text-rose-800 leading-snug mt-0.5">
            {codEligibility.strikes} delivery no-shows are recorded.{" "}
            {codPauseDateLabel
              ? `COD delivery returns automatically on ${codPauseDateLabel} with 1 strike remaining.`
              : "COD delivery stays paused until an admin restores it."}
          </Text>
        </View>
      </View>

      <View className="mt-2 rounded-lg bg-white/70 border border-rose-200 px-2.5 py-2">
        <Text className="text-[10px] text-rose-900 leading-snug">
          Self-Pickup works right now. To bring COD delivery back sooner, send a review
          request. An admin decision restores it on approval.
        </Text>
      </View>

      {codReviewPending ? (
        <View className="mt-2 flex-row items-center gap-1.5">
          <Ionicons name="time-outline" size={13} color="#BE123C" />
          <Text className="text-[10px] font-bold text-rose-900">
            {`Review requested${
              codEligibility.latestRequestAt
                ? ` on ${formatCodPauseDate(codEligibility.latestRequestAt)}`
                : ""
            }. Waiting for an admin decision.`}
          </Text>
        </View>
      ) : codReviewOpen ? (
        <View className="mt-2">
          <TextInput
            value={codReviewMessage}
            onChangeText={setCodReviewMessage}
            placeholder="Tell us what happened (for example: the rider could not reach me, but I was home)."
            placeholderTextColor="#9CA3AF"
            multiline
            maxLength={500}
            className="bg-white border border-rose-200 rounded-lg px-2.5 py-2 text-[11px] text-gray-900"
            style={{ minHeight: 64, textAlignVertical: "top" }}
          />
          <View className="flex-row gap-2 mt-2">
            <Pressable
              onPress={() => {
                setCodReviewOpen(false);
                setCodReviewMessage("");
              }}
              className="px-3 py-2 rounded-lg bg-white border border-rose-200 active:bg-rose-100"
            >
              <Text className="text-[10px] font-bold text-rose-800">Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSubmitCodReview()}
              disabled={codReviewSubmitting}
              className={`flex-1 py-2 rounded-lg items-center justify-center flex-row gap-1.5 ${
                codReviewSubmitting ? "bg-rose-300" : "bg-rose-600 active:opacity-90"
              }`}
            >
              {codReviewSubmitting ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <Ionicons name="send" size={12} color="white" />
              )}
              <Text className="text-white font-black text-[10px]">
                {codReviewSubmitting ? "Sending..." : "Send Review Request"}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View className="mt-2">
          {codEligibility.latestRequestStatus === "rejected" ? (
            <Text className="text-[10px] text-rose-800 leading-snug mb-1.5">
              A new review request can be sent 7 days after the last decision.
            </Text>
          ) : null}
          <Pressable
            onPress={() => setCodReviewOpen(true)}
            className="py-2 rounded-lg bg-rose-600 items-center justify-center flex-row gap-1.5 active:opacity-90"
          >
            <Ionicons name="chatbubble-ellipses-outline" size={13} color="white" />
            <Text className="text-white font-black text-[10px]">Request a Review</Text>
          </Pressable>
        </View>
      )}
    </View>
  ) : null;

  useEffect(() => {
    if (
      fulfillment === "delivery" &&
      (!codEligibility.eligible || noRidersOnline)
    ) {
      setFulfillment("pickup");
    }
  }, [fulfillment, codEligibility.eligible, noRidersOnline]);

  const subtotalCentavos = Math.round(foodSubtotal * 100);
  const largeOrderHandlingPesos = Number(
    (calculateLargeOrderHandlingCentavos(subtotalCentavos, fulfillment) / 100).toFixed(2)
  );
  const baseDeliveryFee = fulfillment === "delivery" ? deliveryFeeBreakdown.totalFee : 0;
  const deliveryFee = baseDeliveryFee + largeOrderHandlingPesos;
  const discount =
    fulfillment === "delivery" && appliedVoucher
      ? calculateVoucherDiscount(appliedVoucher, foodSubtotal, deliveryFee)
      : 0;
  const platformFeeBreakdown = calculatePlatformFeeBreakdown(subtotalCentavos);
  const platformFeePesos = Number((platformFeeBreakdown.platformFeeCentavos / 100).toFixed(2));
  const taxBreakdown = calculateOrderTaxBreakdown({
    subtotalCentavos,
    discountCentavos: Math.round(discount * 100),
    taxClassification: storeTaxInfo.classification,
    taxVerified: storeTaxInfo.verified,
  });
  const vatIncludedPesos = Number((taxBreakdown.vatCentavos / 100).toFixed(2));
  // Multi-item checkout formula: (Food Subtotal + Delivery Fee + Platform Fee - Discount = Total)
  const total = Number(
    Math.max(0, foodSubtotal + deliveryFee + platformFeePesos - discount).toFixed(2)
  );

  // Auto-remove voucher if basket subtotal drops below required min_spend
  useEffect(() => {
    if (appliedVoucher && foodSubtotal < appliedVoucher.minSpend) {
      setVoucherError(
        `Minimum spend of ₱${appliedVoucher.minSpend} required. Code ${appliedVoucher.code} removed.`
      );
      setAppliedVoucher(null);
      setVoucherSuccess(null);
    }
  }, [foodSubtotal, appliedVoucher]);

  // If user opens sheet and there are no items and no dish, reset
  if (!visible) return null;

  const handleApplyPromoCode = async (codeToUse?: string) => {
    const targetCode = (codeToUse || promoCodeInput).trim().toUpperCase();
    if (!targetCode) {
      setVoucherError("Palihug pagsulod ug promo code.");
      return;
    }

    setIsValidatingVoucher(true);
    setVoucherError(null);
    setVoucherSuccess(null);

    try {
      const res = await validateVoucherCode(
        targetCode,
        foodSubtotal,
        deliveryFee,
        identity?.id
      );

      if (res.isValid && res.voucher) {
        setAppliedVoucher(res.voucher);
        setPromoCodeInput(res.voucher.code);
        if (res.voucher.discountType === "free_delivery") {
          setVoucherSuccess(`✓ ${res.voucher.code} applied! Libreng ₱35 delivery fee.`);
        } else if (res.voucher.discountType === "fixed") {
          setVoucherSuccess(`✓ ${res.voucher.code} applied! ₱${res.voucher.value} off.`);
        } else {
          setVoucherSuccess(`✓ ${res.voucher.code} applied! ${res.voucher.value}% off.`);
        }
      } else {
        setAppliedVoucher(null);
        setVoucherError(res.errorMessage || "Invalid promo code.");
      }
    } catch (err: any) {
      setAppliedVoucher(null);
      setVoucherError(err.message || "Could not validate voucher.");
    } finally {
      setIsValidatingVoucher(false);
    }
  };

  const handleRemovePromoCode = () => {
    setAppliedVoucher(null);
    setPromoCodeInput("");
    setVoucherSuccess(null);
    setVoucherError(null);
  };

  const promptRequireProfileAddress = () => {
    showPrompt({
      title: "Delivery Address Required",
      message:
        "Please add and save at least one delivery address in your Profile before placing a delivery order. Your cart will remain saved.",
      tone: "error",
      actionLabel: "Go to Profile",
      onAction: () => {
        onClose();
        router.push("/(mobile)/(tabs)/profile");
      },
    });
  };

  const handleClearBasket = () => {
    if (cartItems.length === 0) return;
    showPrompt({
      title: "Clear Basket?",
      message: "This removes all items from your basket. This cannot be undone.",
      actionLabel: "Clear",
      cancelLabel: "Cancel",
      onAction: () => {
        clearCart();
        setSingleDishQty(1);
        handleClose();
      },
    });
  };

  const handleSubmitCodReview = async () => {
    if (codReviewSubmitting) return;
    const message = codReviewMessage.trim();
    if (message.length < 10) {
      showError("Add More Detail", "Please describe what happened in at least 10 characters.");
      return;
    }
    setCodReviewSubmitting(true);
    const result = await requestCodReinstatement(message);
    setCodReviewSubmitting(false);
    if (!result.success) {
      showError("Request Not Sent", result.error || "Could not send your review request.");
      return;
    }
    setCodEligibility((prev) => ({
      ...prev,
      latestRequestStatus: "pending",
      latestRequestAt: new Date().toISOString(),
    }));
    setCodReviewOpen(false);
    setCodReviewMessage("");
    showSuccess(
      "Review Request Sent",
      "An admin will review your no-show record. You can keep ordering Self-Pickup while you wait.",
      "Got it"
    );
  };

  const handleNextStep = () => {
    if (effectiveItems.length === 0) {
      showError("Empty Basket", "Please add at least one item to proceed.");
      return;
    }
    if (storeClosedNotice) {
      showError("Store Closed", storeClosedNotice);
      return;
    }
    if (fulfillment === "dine_in" && !personalizationEnabled) {
      showError(
        "Personalization Required",
        "Dine-In ordering is part of Personalization so your dish ratings can improve your recommendations. Enable Personalization in your Profile, then choose Dine-In again."
      );
      return;
    }
    if (fulfillment === "dine_in" && !hasActiveQrCheckIn) {
      showError(
        "Scan Store QR Required",
        "Scan the store's Check-In QR code at the restaurant to unlock Dine-In ordering."
      );
      return;
    }
    if (fulfillment === "delivery" && !hasSavedDeliveryAddress) {
      onClose();
      router.push("/(mobile)/(tabs)/profile");
      return;
    }
    setStep(2);
  };

  const handlePrevStep = () => {
    setStep(1);
  };

  const handleSubmit = async (handleDismiss: () => void) => {
    if (isSubmitting) return;
    if (storeClosedNotice) {
      showError("Store Closed", storeClosedNotice);
      return;
    }
    if (fulfillment === "dine_in" && !personalizationEnabled) {
      showError(
        "Personalization Required",
        "Dine-In ordering is part of Personalization so your dish ratings can improve your recommendations. Enable Personalization in your Profile, then choose Dine-In again."
      );
      return;
    }
    if (fulfillment === "dine_in" && !hasActiveQrCheckIn) {
      showError(
        "Scan Store QR Required",
        "Scan the store's Check-In QR code at the restaurant to unlock Dine-In ordering."
      );
      return;
    }
    if (fulfillment === "delivery" && !codEligibility.eligible) {
      const pauseLabel = formatCodPauseDate(codEligibility.suspendedUntil);
      showError(
        "COD Delivery Paused",
        `${codEligibility.strikes} delivery no-shows are recorded.${
          pauseLabel ? ` COD delivery returns automatically on ${pauseLabel}.` : ""
        } Switch to Self-Pickup, or send a review request.`
      );
      return;
    }
    if (fulfillment === "delivery" && !storeDeliveryEnabled) {
      showError(
        "Pickup Only",
        "This store offers counter pickup only. Please switch fulfillment to Self-Pickup."
      );
      return;
    }
    if (fulfillment === "delivery" && outsideDeliveryRadius) {
      showError(
        "Outside Delivery Radius",
        deliveryServiceability?.notice ||
          "This address is outside the store's delivery zone. Choose Self-Pickup."
      );
      return;
    }
    if (fulfillment === "delivery" && noRidersOnline) {
      showError(
        "No Riders Online",
        "No delivery riders are online right now. Choose Self-Pickup or try again later."
      );
      return;
    }
    if (fulfillment === "delivery" && !hasSavedDeliveryAddress) {
      onClose();
      router.push("/(mobile)/(tabs)/profile");
      return;
    }
    if (fulfillment === "delivery" && !address.trim()) {
      showError("Address Required", "Please provide a street, landmark, or house description.");
      return;
    }

    if (effectiveItems.length === 0) {
      showError("Empty Basket", "Please add at least one item to proceed.");
      return;
    }

    const payload: CheckoutConfirmedPayload = {
      dish: dish || undefined,
      items: effectiveItems.map((item) => ({
        menuItemId: item.menuItemId,
        name: item.modifierSummary ? `${item.name} (${item.modifierSummary})` : item.name,
        price: item.price,
        quantity: item.quantity,
      })),
      qty: effectiveTotalCount,
      barangay: selectedBarangay,
      address: address.trim(),
      notes: notes.trim(),
      fulfillment,
      total,
      voucherCode: fulfillment === "delivery" ? appliedVoucher?.code : undefined,
      voucherId: fulfillment === "delivery" ? appliedVoucher?.id : undefined,
      discount,
      storeName: effectiveStoreName,
      storeId: cartStoreId || dish?.storeId,
      customerCoordinates: fulfillment === "delivery" && dropoffCoords ? dropoffCoords : undefined,
    };

    setIsSubmitting(true);
    try {
      const outcome = await onConfirmOrder(payload);
      if (outcome === false) {
        return;
      }

      if (cartItems.length > 0) {
        clearCart();
      }

      setStep(1);
      setAppliedVoucher(null);
      setPromoCodeInput("");
      setVoucherSuccess(null);
      setVoucherError(null);
      handleDismiss();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setStep(1);
    setAppliedVoucher(null);
    setPromoCodeInput("");
    setVoucherSuccess(null);
    setVoucherError(null);
    onClose();
  };

  const isStoreClosed = Boolean(storeClosedNotice);

  return (
    <BottomSheetModal visible={visible} onClose={handleClose} heightPercent={0.85}>
      {({ handleDismiss }) => (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          className="flex-1 bg-white p-4 flex-col"
        >
          {/* Visual Drag Handle Pill */}
          <View className="w-12 h-1.5 rounded-full bg-gray-300 self-center mb-3" />

          {/* Header with Step Indicator & Close Button */}
          <View className="flex-row justify-between items-center pb-2.5 border-b border-gray-100">
            <View className="flex-1 mr-2">
              <View className="flex-row items-center gap-1.5 mb-0.5">
                <Text className="text-[10px] font-black text-[#EA5410] uppercase tracking-wider">
                  Step {step} of 2
                </Text>
                <Text className="text-[10px] text-gray-300">·</Text>
                <Text className="text-[11px] text-gray-500 font-bold" numberOfLines={1}>
                  {effectiveStoreName}
                </Text>
              </View>
              <Text className="text-base font-black text-gray-900 tracking-tight">
                {step === 1
                  ? `Review Basket (${effectiveTotalCount} ${effectiveTotalCount === 1 ? "item" : "items"})`
                  : fulfillment === "pickup"
                  ? "Pickup Summary & Payment"
                  : fulfillment === "dine_in"
                  ? "Dine-In Summary & Payment"
                  : "Delivery Address & COD"}
              </Text>
            </View>

            <Pressable
              onPress={handleDismiss}
              accessibilityRole="button"
              accessibilityLabel="Close checkout sheet"
              className="w-8 h-8 rounded-full bg-gray-100 items-center justify-center active:bg-gray-200"
            >
              <Ionicons name="close" size={17} color="#374151" />
            </Pressable>
          </View>

          {step === 1 && cartItems.length > 0 ? (
            <View className="flex-row items-center justify-end mt-2">
              <Pressable
                onPress={handleClearBasket}
                accessibilityRole="button"
                accessibilityLabel="Clear all items from basket"
                className="flex-row items-center gap-1 px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 active:bg-red-100"
              >
                <Ionicons name="trash-outline" size={12} color="#DC2626" />
                <Text className="text-[10px] font-black text-red-700">Clear</Text>
              </Pressable>
            </View>
          ) : null}

          <ScrollView className="flex-1 mt-2.5" showsVerticalScrollIndicator={false}>
            {step === 1 ? (
              /* STEP 1: BASKET ITEMS LIST, QUANTITIES & FULFILLMENT MODE */
              <View>
                {effectiveItems.length === 0 ? (
                  <View className="py-10 items-center justify-center">
                    <Ionicons name="cart-outline" size={40} color="#D1D5DB" />
                    <Text className="text-xs font-bold text-gray-500 mt-2">
                      Your basket is currently empty.
                    </Text>
                    <Text className="text-[11px] text-gray-400 mt-0.5">
                      Add delicious dishes from {effectiveStoreName} to proceed!
                    </Text>
                  </View>
                ) : (
                  <View className="mb-3 gap-2">
                    {effectiveItems.map((item) => (
                      <View
                        key={item.id}
                        className="bg-gray-50 border border-gray-200 p-2.5 rounded-xl flex-row items-center gap-2.5"
                      >
                        <Image
                          source={{
                            uri:
                              item.imageUrl ||
                              "https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80",
                          }}
                          className="w-13 h-13 rounded-lg bg-gray-200"
                          style={{ width: 52, height: 52 }}
                          resizeMode="cover"
                        />
                        <View className="flex-1 pr-1">
                          <Text
                            className="text-xs font-black text-gray-900 leading-tight"
                            numberOfLines={1}
                          >
                            {item.name}
                          </Text>
                          <View className="flex-row items-center gap-1.5 mt-0.5">
                            {item.category ? (
                              <>
                                <Text className="text-[10px] font-bold text-[#EA5410]">
                                  {item.category}
                                </Text>
                                <Text className="text-[10px] text-gray-300">·</Text>
                              </>
                            ) : null}
                            <Text className="text-[10px] font-bold text-gray-500">
                              ₱{item.price.toFixed(2)} each
                            </Text>
                          </View>
                          {item.modifierSummary ? (
                            <Text className="text-[10px] font-bold text-amber-800 mt-0.5">
                              {item.modifierSummary}
                            </Text>
                          ) : null}
                          <Text className="text-xs font-black text-[#EA5410] mt-0.5">
                            ₱{(item.price * item.quantity).toFixed(2)}
                          </Text>
                        </View>

                        {/* Quantity Stepper & Removal */}
                        <View className="flex-row items-center gap-2">
                          <View className="flex-row items-center bg-white border border-gray-200 rounded-lg p-0.5 gap-1.5">
                            <Pressable
                              onPress={() => {
                                if (cartItems.length > 0) {
                                  updateQuantity(item.id, item.quantity - 1);
                                } else {
                                  setSingleDishQty(Math.max(1, singleDishQty - 1));
                                }
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={`Decrease quantity of ${item.name}`}
                              className="w-5 h-5 rounded bg-gray-100 items-center justify-center active:bg-gray-200"
                            >
                              <Ionicons name="remove" size={11} color="#374151" />
                            </Pressable>
                            <Text className="text-xs font-black text-gray-900 min-w-[12px] text-center">
                              {item.quantity}
                            </Text>
                            <Pressable
                              onPress={() => {
                                if (cartItems.length > 0) {
                                  updateQuantity(item.id, item.quantity + 1);
                                } else {
                                  setSingleDishQty(singleDishQty + 1);
                                }
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={`Increase quantity of ${item.name}`}
                              className="w-5 h-5 rounded bg-[#EA5410] items-center justify-center active:opacity-90"
                            >
                              <Ionicons name="add" size={11} color="white" />
                            </Pressable>
                          </View>

                          {cartItems.length > 0 && (
                            <Pressable
                              onPress={() => removeItem(item.id)}
                              className="p-1 active:opacity-60"
                              accessibilityLabel={`Remove ${item.name}`}
                            >
                              <Ionicons name="trash-outline" size={13} color="#DC2626" />
                            </Pressable>
                          )}
                        </View>
                      </View>
                    ))}
                  </View>
                )}

                {codSuspensionNotice}

                {/* Fulfillment Method Selection */}
                <Text className="text-xs font-bold text-gray-700 mt-1.5 mb-2">
                  Fulfillment Method *
                </Text>
                <View className="flex-row gap-2 mb-4">
                  <Pressable
                    disabled={isStoreClosed}
                    onPress={() => {
                      if (isStoreClosed) return;
                      // While paused, the tile is not a dead end: open the review form
                      // instead of showing a second "COD paused" error on top of the
                      // notice that is already on screen.
                      if (!codEligibility.eligible) {
                        if (!codReviewPending) setCodReviewOpen(true);
                        return;
                      }
                      if (!storeDeliveryEnabled) {
                        showError(
                          "Counter Pickup Only",
                          "This store currently offers counter self-pickup only."
                        );
                        return;
                      }
                      if (noRidersOnline) {
                        showError(
                          "No Riders Online",
                          "No delivery riders are online right now. Choose Self-Pickup or try again later."
                        );
                        return;
                      }
                      userPickedFulfillmentRef.current = true;
                      setFulfillment("delivery");
                    }}
                    className={`flex-1 p-2 rounded-xl border flex-row items-center gap-2 ${
                      isStoreClosed || !canUseDelivery
                        ? "bg-gray-100 border-gray-200 opacity-50"
                        : fulfillment === "delivery"
                        ? "bg-orange-50/80 border-[#EA5410]"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <View
                      className={`w-7 h-7 rounded-lg items-center justify-center ${
                        !isStoreClosed && fulfillment === "delivery" && canUseDelivery
                          ? "bg-orange-100"
                          : "bg-gray-100"
                      }`}
                    >
                      <Ionicons
                        name="bicycle"
                        size={15}
                        color={!isStoreClosed && fulfillment === "delivery" && canUseDelivery ? "#EA5410" : "#6B7280"}
                      />
                    </View>
                    <View className="flex-1">
                      <Text
                        className={`text-xs font-black ${
                          !isStoreClosed && fulfillment === "delivery" && canUseDelivery
                            ? "text-gray-900"
                            : "text-gray-700"
                        }`}
                      >
                        COD Delivery
                      </Text>
                      <Text className="text-[9px] text-gray-500" numberOfLines={1}>
                        {isStoreClosed
                          ? "Unavailable"
                          : !codEligibility.eligible
                          ? "COD paused"
                          : !storeDeliveryEnabled
                          ? "Pickup only"
                          : noRidersOnline
                          ? "No riders online"
                          : `Rider (₱${deliveryFeeBreakdown.totalFee})`}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    disabled={isStoreClosed}
                    onPress={() => {
                      if (!isStoreClosed) {
                        userPickedFulfillmentRef.current = true;
                        setFulfillment("pickup");
                      }
                    }}
                    className={`flex-1 px-2 py-2 rounded-xl border flex-row items-center gap-1.5 ${
                      isStoreClosed
                        ? "bg-gray-100 border-gray-200 opacity-50"
                        : fulfillment === "pickup"
                        ? "bg-orange-50/80 border-[#EA5410]"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <View
                      className={`w-7 h-7 rounded-lg items-center justify-center shrink-0 ${
                        !isStoreClosed && fulfillment === "pickup" ? "bg-orange-100" : "bg-gray-100"
                      }`}
                    >
                      <Ionicons
                        name="bag-handle"
                        size={15}
                        color={!isStoreClosed && fulfillment === "pickup" ? "#EA5410" : "#6B7280"}
                      />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.85}
                        className={`text-xs font-black ${
                          !isStoreClosed && fulfillment === "pickup" ? "text-gray-900" : "text-gray-700"
                        }`}
                      >
                        Self-Pickup
                      </Text>
                      <Text className="text-[9px] text-gray-500" numberOfLines={1}>
                        {isStoreClosed ? "Unavailable" : "Free"}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    disabled={isStoreClosed || !personalizationEnabled || !hasActiveQrCheckIn}
                    onPress={() => {
                      if (!isStoreClosed && personalizationEnabled && hasActiveQrCheckIn) {
                        userPickedFulfillmentRef.current = true;
                        setFulfillment("dine_in");
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={
                      !personalizationEnabled
                        ? "Dine-In requires Personalization"
                        : !hasActiveQrCheckIn
                          ? "Dine-In requires scanning store Check-In QR"
                          : "Dine-In"
                    }
                    className={`flex-1 p-2 rounded-xl border flex-row items-center gap-2 ${
                      isStoreClosed || !personalizationEnabled || !hasActiveQrCheckIn
                        ? "bg-gray-100 border-gray-200 opacity-50"
                        : fulfillment === "dine_in"
                        ? "bg-orange-50/80 border-[#EA5410]"
                        : "bg-gray-50 border-gray-200"
                    }`}
                  >
                    <View
                      className={`w-7 h-7 rounded-lg items-center justify-center ${
                        !isStoreClosed && personalizationEnabled && hasActiveQrCheckIn && fulfillment === "dine_in"
                          ? "bg-orange-100"
                          : "bg-gray-100"
                      }`}
                    >
                      <Ionicons
                        name="restaurant"
                        size={15}
                        color={
                          !isStoreClosed && personalizationEnabled && hasActiveQrCheckIn && fulfillment === "dine_in"
                            ? "#EA5410"
                            : "#6B7280"
                        }
                      />
                    </View>
                    <View className="flex-1">
                      <Text
                        className={`text-xs font-black ${
                          !isStoreClosed && personalizationEnabled && hasActiveQrCheckIn && fulfillment === "dine_in"
                            ? "text-gray-900"
                            : "text-gray-700"
                        }`}
                      >
                        Dine-In
                      </Text>
                      <Text className="text-[9px] text-gray-500" numberOfLines={1}>
                        {isStoreClosed
                          ? "Unavailable"
                          : !personalizationEnabled
                            ? "Enable Personalization"
                            : checkingQrCheckIn
                              ? "Checking check-in..."
                              : !hasActiveQrCheckIn
                                ? "Scan store QR first"
                                : "Eat at store"}
                      </Text>
                    </View>
                  </Pressable>
                </View>

                {/* Live Rider Availability / Distance Fee Info Banner */}
                {isStoreClosed ? null : noRidersOnline ? (
                  <View className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 mb-2.5 flex-row items-center gap-2">
                    <Ionicons name="alert-circle-outline" size={14} color="#B45309" />
                    <Text className="text-[11px] font-semibold text-amber-900 flex-1">
                      No riders online — Pickup & Dine-In available.
                    </Text>
                  </View>
                ) : fulfillment === "delivery" && storeDeliveryEnabled ? (
                  <View className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 mb-3 flex-row items-center justify-between gap-2">
                    <View className="flex-row items-center gap-1.5 flex-1 min-w-0">
                      <Ionicons name="bicycle-outline" size={14} color="#059669" />
                      <Text className="text-[11px] font-semibold text-gray-700" numberOfLines={1}>
                        {onlineRidersSummary?.verified
                          ? `${onlineRidersSummary.onlineCount} ${
                              onlineRidersSummary.onlineCount === 1 ? "rider" : "riders"
                            } online`
                          : "Delivery available"}
                      </Text>
                    </View>
                    <Text className="text-[10px] font-semibold text-gray-500 shrink-0">
                      {deliveryFeeBreakdown.breakdownLabel}
                    </Text>
                  </View>
                ) : null}

                {storeClosedNotice && (
                  <View className="bg-red-50 border border-red-200 px-3 py-2.5 rounded-xl mb-3.5 flex-row items-center gap-2">
                    <Ionicons name="time-outline" size={16} color="#DC2626" />
                    <Text className="text-[11px] font-semibold text-red-800 flex-1">
                      {storeClosedNotice}
                    </Text>
                  </View>
                )}

                {fulfillment === "delivery" && !hasSavedDeliveryAddress && (
                  <View className="bg-amber-50 border border-amber-200 p-3 rounded-xl mb-3">
                    <View className="flex-row items-center gap-2 mb-1">
                      <Ionicons name="location-outline" size={16} color="#B45309" />
                      <Text className="text-xs font-bold text-amber-900">
                        Saved Delivery Address Required
                      </Text>
                    </View>
                    <Text className="text-[11px] text-amber-800 leading-4 mb-2">
                      Add at least one delivery address in your Profile before checking out. Your cart stays saved.
                    </Text>
                    <Pressable
                      onPress={() => {
                        onClose();
                        router.push("/(mobile)/(tabs)/profile");
                      }}
                      className="self-start bg-[#EA5410] px-3 py-1.5 rounded-lg active:opacity-90"
                    >
                      <Text className="text-[11px] font-bold text-white">Go to Profile</Text>
                    </Pressable>
                  </View>
                )}

              </View>
            ) : (
              /* STEP 2: ADDRESS/SUMMARY & PAYMENT CONFIRMATION */
              <View>
                {fulfillment === "delivery" ? (
                  <>
                    {/* Pillar 2: 1-Tap Saved Mati Delivery Addresses Chips */}
                    {savedAddresses.length > 0 && (
                      <View className="mb-3">
                        <View className="flex-row items-center justify-between gap-2 mb-1.5">
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="location" size={13} color="#EA5410" />
                            <Text className="text-xs font-bold text-gray-700">1-Tap Saved Mati Address</Text>
                          </View>
                          <Pressable
                            onPress={() => {
                              handleDismiss();
                              router.push({
                                pathname: "/(mobile)/(tabs)/profile",
                                params: { openNewAddress: "1", ts: String(Date.now()) },
                              });
                            }}
                            className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 flex-row items-center gap-1 active:opacity-80 cursor-pointer"
                          >
                            <Ionicons name="add" size={13} color="#EA5410" />
                            <Text className="text-[11px] font-bold text-[#EA5410]">
                              Add New Delivery Address
                            </Text>
                          </Pressable>
                        </View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-row">
                          <View className="flex-row items-center gap-1.5">
                            {savedAddresses.map((addr) => {
                              const isSelected = activeAddressId === addr.id || address === addr.landmarkDescription;
                              return (
                                <Pressable
                                  key={addr.id}
                                  onPress={() => handleSelectSavedAddressChip(addr)}
                                  className={`px-3 py-1.5 rounded-xl border flex-row items-center gap-1.5 ${
                                    isSelected
                                      ? "bg-orange-50 border-[#EA5410]"
                                      : "bg-gray-50 border-gray-200"
                                  }`}
                                >
                                  <Ionicons
                                    name={
                                      addr.icon === "home"
                                        ? "home"
                                        : addr.icon === "briefcase"
                                        ? "briefcase"
                                        : addr.icon === "water"
                                        ? "water"
                                        : "location"
                                    }
                                    size={12}
                                    color={isSelected ? "#EA5410" : "#6B7280"}
                                  />
                                  <Text
                                    className={`text-[11px] font-black ${
                                      isSelected ? "text-[#EA5410]" : "text-gray-800"
                                    }`}
                                  >
                                    {addr.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </ScrollView>
                      </View>
                    )}

                    {savedAddresses.length > 0 ? (
                      <>
                        {/* Read-only text display for saved delivery address */}
                        <Text className="text-xs font-bold text-gray-700 mb-1">
                          Delivery Barangay
                        </Text>
                        <View className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 mb-2.5 flex-row items-center gap-2">
                          <Ionicons name="location-outline" size={15} color="#6B7280" />
                          <Text className="text-xs font-semibold text-gray-900 flex-1">
                            {selectedBarangay || "Select a saved address above"}
                          </Text>
                        </View>

                        <Text className="text-xs font-bold text-gray-700 mb-1">
                          Street / Landmark Description
                        </Text>
                        <View className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 mb-2.5">
                          <Text className="text-xs font-medium text-gray-900">
                            {address || "No street or landmark set"}
                          </Text>
                        </View>
                      </>
                    ) : (
                      <>
                        {/* Delivery Barangay Autofill Input */}
                        <BarangayAutofillInput
                          value={selectedBarangay}
                          onSelectBarangay={setSelectedBarangay}
                          label="Delivery Barangay *"
                          placeholder="Type to search official Mati barangay..."
                          containerClassName="mb-2.5"
                        />

                        {/* Delivery Landmark / Street */}
                        <Text className="text-xs font-bold text-gray-700 mb-1">
                          Street / Landmark Description *
                        </Text>
                        <TextInput
                          placeholder="e.g. Near Baywalk Pavilion, blue gate, Purok 3"
                          value={address}
                          onChangeText={setAddress}
                          className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs mb-2.5 font-medium text-gray-900"
                          placeholderTextColor="#9CA3AF"
                        />
                      </>
                    )}

                    {outsideDeliveryRadius ? (
                      <View className="bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 mb-2.5 flex-row items-center gap-2">
                        <Ionicons name="location-outline" size={15} color="#BE123C" />
                        <Text className="text-[11px] font-semibold text-rose-900 flex-1">
                          {deliveryServiceability?.notice}
                        </Text>
                      </View>
                    ) : null}

                  </>
                ) : (
                  <View className="bg-gray-50 border border-gray-200 rounded-xl p-3 mb-3 flex-row items-center gap-2.5">
                    <View className="w-8 h-8 rounded-lg bg-orange-100 items-center justify-center shrink-0">
                      <Ionicons
                        name={fulfillment === "pickup" ? "bag-handle" : "restaurant"}
                        size={16}
                        color="#EA5410"
                      />
                    </View>
                    <View className="flex-1 min-w-0">
                      <Text className="text-xs font-black text-gray-900">
                        {fulfillment === "pickup" ? "Self-Pickup at Store Counter" : "Dine-In at Store"}
                      </Text>
                      <Text className="text-[11px] text-gray-600 mt-0.5" numberOfLines={2}>
                        {effectiveStoreName}
                        {storeGeoInfo?.barangay ? ` · Brgy. ${storeGeoInfo.barangay}, Mati City` : " · Mati City"}
                      </Text>
                    </View>
                  </View>
                )}

                {/* Special Instructions */}
                <Text className="text-xs font-bold text-gray-700 mb-1">
                  {fulfillment === "delivery"
                    ? "Kitchen / Rider Instructions (Optional)"
                    : fulfillment === "pickup"
                    ? "Kitchen Instructions (Optional)"
                    : "Kitchen / Table Instructions (Optional)"}
                </Text>
                <TextInput
                  placeholder={
                    fulfillment === "delivery"
                      ? "e.g. Extra spicy sauce, please call upon arrival"
                      : "e.g. Extra spicy sauce, less ice"
                  }
                  value={notes}
                  onChangeText={setNotes}
                  className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-3 font-medium"
                  placeholderTextColor="#9CA3AF"
                />

                {/* Promo Code Input & Instant Validation (Delivery Only + Store Opt-In) */}
                {fulfillment !== "delivery" ? null : !storeVouchersEnabled ? (
                  <View className="mb-3 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 flex-row items-center gap-2">
                    <Ionicons name="pricetag-outline" size={14} color="#9CA3AF" />
                    <Text className="text-[11px] font-medium text-gray-500 flex-1">
                      This store does not participate in promo vouchers.
                    </Text>
                  </View>
                ) : (
                  <View className="mb-3">
                    <View className="flex-row items-center justify-between mb-2">
                      <View className="flex-row items-center gap-1">
                        <Ionicons name="pricetag" size={12} color="#EA5410" />
                        <Text className="text-[11px] font-bold text-gray-700">Promo Code</Text>
                      </View>
                      {appliedVoucher && (
                        <Text className="text-[9px] font-black text-emerald-700 bg-emerald-50 px-1.5 py-0.2 rounded-full border border-emerald-200">
                          APPLIED
                        </Text>
                      )}
                    </View>

                    {/* One-Tap Suggestion Chips */}
                    {!appliedVoucher && (
                      <View className="flex-row flex-wrap gap-2 mb-2.5">
                        <Pressable
                          onPress={() => handleApplyPromoCode("MATIFIRST")}
                          className="bg-red-50/40 border border-red-400 px-2.5 py-1 rounded-md flex-row items-center gap-1 active:bg-red-50"
                        >
                          <Text className="text-[10px] font-black text-[#EA5410]">🏷️ MATIFIRST</Text>
                          <Text className="text-[9px] font-bold text-gray-600">(Free Delivery)</Text>
                        </Pressable>
                        <Pressable
                          onPress={() => handleApplyPromoCode("MATI50")}
                          className="bg-red-50/40 border border-red-400 px-2.5 py-1 rounded-md flex-row items-center gap-1 active:bg-red-50"
                        >
                          <Text className="text-[10px] font-black text-gray-800">🏷️ MATI50</Text>
                          <Text className="text-[9px] font-bold text-gray-600">(₱50 Off)</Text>
                        </Pressable>
                      </View>
                    )}

                    {/* Input and Action Button */}
                    <View className="flex-row items-center gap-2">
                      <TextInput
                        placeholder="Enter promo code (e.g. MATIFIRST)"
                        value={promoCodeInput}
                        onChangeText={(text) => {
                          setPromoCodeInput(text.toUpperCase());
                          if (voucherError) setVoucherError(null);
                        }}
                        autoCapitalize="characters"
                        editable={!appliedVoucher && !isValidatingVoucher}
                        className={`flex-1 bg-gray-50 border rounded-xl px-3 py-2 text-xs font-black tracking-wider ${
                          appliedVoucher
                            ? "border-emerald-300 bg-emerald-50/50 text-emerald-900"
                            : voucherError
                            ? "border-red-300 text-gray-900"
                            : "border-gray-200 text-gray-900"
                        }`}
                        placeholderTextColor="#9CA3AF"
                      />

                      {appliedVoucher ? (
                        <Pressable
                          onPress={handleRemovePromoCode}
                          className="px-3 py-2 bg-red-50 border border-red-200 rounded-xl flex-row items-center gap-1 active:bg-red-100"
                        >
                          <Ionicons name="close-circle" size={14} color="#DC2626" />
                          <Text className="text-xs font-bold text-red-600">Remove</Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          onPress={() => handleApplyPromoCode()}
                          disabled={isValidatingVoucher || !promoCodeInput.trim()}
                          className={`px-3 py-2 rounded-xl flex-row items-center justify-center min-w-[60px] ${
                            !promoCodeInput.trim() || isValidatingVoucher
                              ? "bg-gray-200"
                              : "bg-[#EA5410] active:opacity-90"
                          }`}
                        >
                          {isValidatingVoucher ? (
                            <ActivityIndicator size="small" color="#EA5410" />
                          ) : (
                            <Text
                              className={`text-xs font-black ${
                                !promoCodeInput.trim() ? "text-gray-400" : "text-white"
                              }`}
                            >
                              Apply
                            </Text>
                          )}
                        </Pressable>
                      )}
                    </View>

                    {/* Instant Feedback Notice */}
                    {voucherSuccess && (
                      <View className="flex-row items-center gap-1 mt-1.5 bg-emerald-50 border border-emerald-200 p-2 rounded-lg">
                        <Ionicons name="checkmark-circle" size={13} color="#059669" />
                        <Text className="text-[11px] font-bold text-emerald-800 flex-1">{voucherSuccess}</Text>
                      </View>
                    )}
                    {voucherError && (
                      <View className="flex-row items-center gap-1 mt-1.5 bg-red-50 border border-red-200 p-2 rounded-lg">
                        <Ionicons name="alert-circle" size={13} color="#DC2626" />
                        <Text className="text-[11px] font-bold text-red-700 flex-1">{voucherError}</Text>
                      </View>
                    )}
                  </View>
                )}

                {/* Checkout Summary */}
                <View className="bg-gray-50 border border-gray-200 p-3.5 rounded-xl mb-3">
                  <View className="flex-row justify-between mb-1.5">
                    <Text className="text-xs text-gray-600 font-medium">
                      Subtotal ({effectiveTotalCount} {effectiveTotalCount > 1 ? "items" : "item"})
                    </Text>
                    <Text className="text-xs font-bold text-gray-900 tabular-nums">₱{foodSubtotal.toFixed(2)}</Text>
                  </View>
                  <View className="flex-row justify-between mb-1.5">
                    <Text className="text-xs text-gray-600 font-medium">
                      {taxBreakdown.effectiveClassification === "vat_registered"
                        ? "Tax (12% VAT Included)"
                        : "Tax (Non-VAT Store)"}
                    </Text>
                    <Text className="text-xs font-bold text-gray-900 tabular-nums">
                      {taxBreakdown.effectiveClassification === "vat_registered"
                        ? `₱${vatIncludedPesos.toFixed(2)}`
                        : "₱0.00"}
                    </Text>
                  </View>
                  <View className="flex-row justify-between mb-1.5">
                    <Text className="text-xs text-gray-600 font-medium">
                      Service Fee
                    </Text>
                    <Text className="text-xs font-bold text-gray-900 tabular-nums">
                      ₱{platformFeePesos.toFixed(2)}
                    </Text>
                  </View>
                  {fulfillment === "delivery" ? (
                    <View className="mb-1.5">
                      <View className="flex-row justify-between">
                        <Text className="text-xs text-gray-600 font-medium">Delivery Fee</Text>
                        <Text className="text-xs font-bold text-gray-900 tabular-nums">
                          {deliveryFee === 0 ? "FREE" : `₱${deliveryFee.toFixed(2)}`}
                        </Text>
                      </View>
                      {largeOrderHandlingPesos > 0 ? (
                        <Text className="text-[10px] text-gray-500 mt-0.5">
                          Includes ₱{largeOrderHandlingPesos.toFixed(2)} large-order rider handling (100% to rider)
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                  {discount > 0 && (
                    <View className="flex-row justify-between mb-1.5 bg-emerald-50/80 px-2 py-1 rounded-lg border border-emerald-200 items-center">
                      <View className="flex-row items-center gap-1">
                        <Ionicons name="gift-outline" size={12} color="#059669" />
                        <Text className="text-[11px] font-black text-emerald-800">
                          Discount ({appliedVoucher?.code})
                        </Text>
                      </View>
                      <Text className="text-xs font-black text-emerald-700">-₱{discount}.00</Text>
                    </View>
                  )}
                  <View className="flex-row justify-between pt-2.5 border-t border-gray-200 items-center">
                    <Text className="text-xs font-black text-gray-900 uppercase tracking-wider">
                      Total
                    </Text>
                    <Text className="text-base font-black text-[#EA5410]">₱{total.toFixed(2)}</Text>
                  </View>
                </View>

                {/* Payment Reminder Box or Suspended Notice */}
                {!codEligibility.eligible ? (
                  codSuspensionNotice
                ) : (
                  <View className="bg-amber-50 border border-amber-200 p-3 rounded-xl mb-4 flex-row items-center gap-2.5">
                    <View className="w-8 h-8 rounded-lg bg-amber-100 items-center justify-center">
                      <Ionicons name="cash-outline" size={18} color="#B45309" />
                    </View>
                    <View className="flex-1">
                      <Text className="text-xs font-black text-amber-900">
                        {fulfillment === "delivery"
                          ? "Cash on Delivery (COD)"
                          : fulfillment === "pickup"
                          ? "Pay at Store Counter"
                          : "Pay at Store"}
                      </Text>
                      <Text className="text-[10px] text-amber-800 leading-snug mt-0.5">
                        {fulfillment === "delivery"
                          ? `Prepare ₱${total}.00 in cash. You can also ask the rider to pay via InstaPay QR when your order arrives.`
                          : fulfillment === "pickup"
                          ? `Please prepare ₱${total}.00 when picking up your order at the store counter.`
                          : `Please prepare ₱${total}.00 when dining in at the store.`}
                        {fulfillment === "delivery" && appliedVoucher && discount > 0
                          ? ` (${appliedVoucher.code} applied: saved ₱${discount}.00!)`
                          : ""}
                      </Text>
                    </View>
                  </View>
                )}

              </View>
            )}
          </ScrollView>

          {/* Sticky Footer Actions (outside the ScrollView so they stay
              pinned at the bottom while the basket/content scrolls) */}
          <View className="pt-3 mt-2.5 border-t border-gray-100 bg-white">
            {step === 1 ? (
              <Pressable
                onPress={handleNextStep}
                disabled={effectiveItems.length === 0 || Boolean(storeClosedNotice)}
                accessibilityRole="button"
                accessibilityLabel="Continue checkout"
                className={`py-3 rounded-xl flex-row items-center justify-center gap-2 shadow-xs ${
                  effectiveItems.length === 0 || storeClosedNotice
                    ? "bg-gray-300"
                    : "bg-[#EA5410] active:opacity-95"
                }`}
              >
                <Text className="text-white font-black text-xs">
                  {storeClosedNotice
                    ? "Store Currently Closed"
                    : fulfillment === "delivery"
                    ? "Continue to Delivery Address"
                    : fulfillment === "pickup"
                    ? "Continue to Pickup Summary"
                    : "Continue to Dine-In Summary"}
                </Text>
                {!storeClosedNotice && <Ionicons name="arrow-forward" size={14} color="white" />}
              </Pressable>
            ) : (
              <View className="flex-row gap-2">
                <Pressable
                  onPress={handlePrevStep}
                  accessibilityRole="button"
                  accessibilityLabel="Back to basket"
                  className="flex-1 py-3 bg-gray-100 rounded-xl items-center justify-center active:bg-gray-200"
                >
                  <Text className="text-xs font-bold text-gray-700">Back</Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    const orderTypeLabel =
                      fulfillment === "dine_in"
                        ? "dine-in"
                        : fulfillment === "pickup"
                          ? "pickup"
                          : "delivery";
                    showPrompt({
                      title: "Confirm Your Order?",
                      message: `Place your ${orderTypeLabel} order with ${effectiveStoreName} for ₱${total}? You can cancel only before the store accepts it.`,
                      tone: "success",
                      actionLabel: "Place Order",
                      cancelLabel: "Go Back",
                      onAction: () => {
                        void handleSubmit(handleDismiss);
                      },
                    });
                  }}
                  disabled={
                    isSubmitting ||
                    (fulfillment === "delivery" && (!codEligibility.eligible || outsideDeliveryRadius))
                  }
                  accessibilityRole="button"
                  accessibilityLabel="Place order"
                  className={`flex-[2] py-3 rounded-xl flex-row items-center justify-center gap-1.5 shadow-xs ${
                    isSubmitting ||
                    (fulfillment === "delivery" && (!codEligibility.eligible || outsideDeliveryRadius))
                      ? "bg-gray-300 opacity-60"
                      : "bg-[#EA5410] active:opacity-95"
                  }`}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="checkmark-circle" size={15} color="white" />
                  )}
                  <Text className="text-white font-black text-xs">
                    {isSubmitting
                      ? "Placing Order..."
                      : fulfillment === "dine_in"
                        ? `Place Dine-In Order (₱${total})`
                        : fulfillment === "pickup"
                          ? `Place Pickup Order (₱${total})`
                          : `Place COD Order (₱${total})`}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      )}
    </BottomSheetModal>
  );
}

import { getSupabaseClient } from "../lib/supabase/client";
import type { Database } from "../types/database";
import type { AuthPortalScope } from "../types/auth";
import type { OrderStatus } from "../types/order";
import { recordVoucherRedemption } from "./vouchers";
import { notifyCustomerOrderLifecycle } from "./device-notifications";
import { createNotification } from "./notifications";
import { fetchOnlineRidersSummary } from "./rider-availability";
import { hasActiveStoreQrCheckIn } from "./visits";
import {
  isStoreCurrentlyOpen,
  evaluateStoreDeliveryServiceability,
  calculateDistanceDeliveryFee,
  MATI_BARANGAY_CENTROIDS,
  parsePostGisPoint,
  GeoCoordinates,
} from "../lib/geo-serviceability";
import {
  EXPIRED_ABANDONED_ORDER_NOTE,
  appendCustomerDropoffCoordsTag,
  isOrderAbandonedPlaced,
  parseCustomerDropoffCoords,
  stripCustomerDropoffCoordsTag,
} from "../lib/orders-lifecycle";
import { resolveStoreSubscriptionSummary } from "../lib/subscription-tiers";
import { COD_STRIKE_LIMIT, formatCodPauseDate } from "../lib/cod-policy";
import {
  calculateLargeOrderHandlingCentavos,
  calculateOrderTaxBreakdown,
  calculatePlatformFeeBreakdown,
  type StoreTaxClassification,
} from "../lib/tax-policy";

export interface CreateOrderPayload {
  storeId: string;
  items: {
    menuItemId?: string;
    name: string;
    price: number; // in pesos
    quantity: number;
  }[];
  fulfillmentType: "delivery" | "pickup" | "dine_in";
  paymentMethod: "cod" | "instapay_qr" | "gcash";
  deliveryAddress: string;
  barangay: string;
  customerPhone?: string;
  notes?: string;
  voucherCode?: string;
  voucherId?: string;
  discount?: number; // in pesos
  customerCoordinates?: GeoCoordinates;
  storeHours?: string;
  bypassHoursCheck?: boolean;
}

export interface LiveOrderItem {
  id: string;
  menuItemId?: string | null;
  name: string;
  price: number; // in pesos
  quantity: number;
  subtotal: number; // in pesos
}

export interface LiveOrder {
  id: string;
  orderNumber: string;
  customerId: string;
  storeId: string;
  storeName: string;
  storeAddress?: string;
  storePhone?: string;
  storeInstapayQrUrl?: string | null;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  customerName?: string;
  customerPhone?: string;
  customerLatitude?: number | null;
  customerLongitude?: number | null;
  riderId?: string | null;
  riderName?: string;
  riderPhone?: string;
  driverInstapayQrUrl?: string | null;
  status: OrderStatus;
  fulfillmentType: "delivery" | "pickup" | "dine_in";
  paymentMethod: "cod" | "instapay_qr" | "gcash";
  paymentReferenceNumber?: string | null;
  paymentProofUrl?: string | null;
  subtotal: number;
  deliveryFee: number;
  largeOrderFee?: number;
  platformFee?: number;
  platformFeeVat?: number;
  platformFeeRemitted?: boolean;
  taxClassification?: StoreTaxClassification;
  vatAmount?: number;
  netOfVat?: number;
  percentageTaxMemo?: number;
  discount?: number;
  voucherCode?: string;
  voucherId?: string;
  total: number;
  deliveryAddress: string;
  barangay: string;
  notes: string;
  handshakePin: string;
  items: LiveOrderItem[];
  isRebroadcast?: boolean;
  isStoreSelfDelivery?: boolean;
  isRemitted?: boolean;
  podImageUrl?: string;
  podTimestamp?: string;
  courierLatitude?: number | null;
  courierLongitude?: number | null;
  courierHeading?: number | null;
  courierUpdatedAt?: string | null;
  codRemitted?: boolean;
  codRemittedAt?: string | null;
  codRemittedBy?: string | null;
  storeRemitMethod?: "cash" | "instapay_qr" | null;
  storeRemitReference?: string | null;
  storeRemitProofUrl?: string | null;
  storeRemitSubmittedAt?: string | null;
  storeRemitRevisionNote?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Per-status transition timestamps (null until the status-timestamp migration applies / status not yet reached). */
  acceptedAt?: string | null;
  preparingAt?: string | null;
  readyForPickupAt?: string | null;
  outForDeliveryAt?: string | null;
  arrivedAt?: string | null;
  deliveredAt?: string | null;
  cancelledAt?: string | null;
}

/** Generates a 4-digit PIN for delivery handoff */
function generateHandshakePin(): string {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

function centavosToPesos(value: number | null | undefined): number {
  return Number(((Number(value) || 0) / 100).toFixed(2));
}

/** Map database row to LiveOrder presentation model */
export function mapDatabaseOrderToLiveOrder(row: any): LiveOrder {
  const items: LiveOrderItem[] = (row.order_items || []).map((item: any) => ({
    id: item.id,
    menuItemId: item.menu_item_id,
    name: item.item_name,
    price: centavosToPesos(item.price_centavos),
    quantity: item.quantity,
    subtotal: centavosToPesos(item.subtotal_centavos),
  }));

  const notesText = row.notes || "";
  const isRebroadcast = Boolean(
    notesText.includes("Auto-Reassigned") ||
      notesText.includes("Courier Released") ||
      notesText.includes("Merchant Re-broadcast")
  );
  const isStoreSelfDelivery = notesText.includes("Store Staff Self-Delivery");
  const isRemitted = Boolean(
    row.cod_remitted ||
      notesText.includes("COD Remitted") ||
      notesText.includes("Cash Remitted") ||
      notesText.includes("Settled")
  );

  // Extract discount and voucher from columns or fallback notes
  let discountPesos = row.discount_centavos ? centavosToPesos(row.discount_centavos) : 0;
  let voucherCode = row.voucher_code || undefined;
  if (!discountPesos && notesText.includes("[Promo:")) {
    const match = notesText.match(/\[Promo:\s*([A-Za-z0-9_-]+)\s*-₱([0-9.]+)\]/);
    if (match) {
      voucherCode = match[1];
      discountPesos = parseFloat(match[2]) || 0;
    }
  }

  const parsedStoreCoords = parsePostGisPoint(row.stores?.location);
  const snapshotStoreLat =
    typeof row.store_latitude_snapshot === "number" && Number.isFinite(row.store_latitude_snapshot)
      ? row.store_latitude_snapshot
      : null;
  const snapshotStoreLng =
    typeof row.store_longitude_snapshot === "number" && Number.isFinite(row.store_longitude_snapshot)
      ? row.store_longitude_snapshot
      : null;
  const parsedCustomerCoords = parseCustomerDropoffCoords(
    row.customer_latitude,
    row.customer_longitude,
    notesText
  );
  const visibleNotes = stripCustomerDropoffCoordsTag(notesText);
  const subtotalPesos = centavosToPesos(row.subtotal_centavos);
  const deliveryFeePesos = centavosToPesos(row.delivery_fee_centavos);
  const totalPesos = centavosToPesos(row.total_centavos ?? row.total_amount_centavos);
  const explicitPlatformFeePesos = centavosToPesos(row.platform_fee_centavos);
  const platformFeePesos =
    explicitPlatformFeePesos > 0
      ? explicitPlatformFeePesos
      : Math.max(0, Number((totalPesos - (subtotalPesos + deliveryFeePesos - discountPesos)).toFixed(2)));

  return {
    id: row.id,
    orderNumber: row.order_number,
    customerId: row.customer_id,
    storeId: row.store_id,
    storeName: row.store_name_snapshot || row.stores?.name || "Mati Restaurant",
    storeAddress: row.store_address_snapshot ?? row.stores?.address_text,
    storePhone: row.store_phone_snapshot ?? row.stores?.public_phone,
    storeInstapayQrUrl: row.stores?.store_instapay_qr_url ?? null,
    storeLatitude: snapshotStoreLat ?? parsedStoreCoords?.latitude ?? null,
    storeLongitude: snapshotStoreLng ?? parsedStoreCoords?.longitude ?? null,
    customerName:
      row.customer_name_snapshot ||
      row.customer?.display_name ||
      row.profiles?.display_name ||
      "Mati Foodie",
    customerPhone: row.customer_phone || row.customer?.contact_phone || row.profiles?.contact_phone || "",
    customerLatitude: parsedCustomerCoords?.latitude ?? null,
    customerLongitude: parsedCustomerCoords?.longitude ?? null,
    riderId: row.rider_id,
    riderName:
      row.rider_name_snapshot || row.rider?.display_name || row.rider_profiles?.display_name,
    riderPhone:
      row.rider_phone_snapshot || row.rider?.contact_phone || row.rider_profiles?.contact_phone,
    driverInstapayQrUrl: row.rider?.driver_instapay_qr_url || row.rider_profiles?.driver_instapay_qr_url || null,
    status: row.status as OrderStatus,
    fulfillmentType: row.fulfillment_type as "delivery" | "pickup" | "dine_in",
    paymentMethod: row.payment_method as "cod" | "instapay_qr" | "gcash",
    paymentReferenceNumber: row.payment_reference_number || null,
    paymentProofUrl: row.payment_proof_url || null,
    subtotal: subtotalPesos,
    deliveryFee: deliveryFeePesos,
    largeOrderFee: centavosToPesos(row.large_order_fee_centavos),
    platformFee: platformFeePesos,
    platformFeeVat: centavosToPesos(row.platform_fee_vat_centavos),
    platformFeeRemitted: Boolean(row.platform_fee_remitted),
    taxClassification:
      row.tax_classification_snapshot === "vat_registered" ? "vat_registered" : "non_vat",
    vatAmount: centavosToPesos(row.vat_centavos),
    netOfVat: centavosToPesos(row.net_of_vat_centavos ?? row.subtotal_centavos),
    percentageTaxMemo: centavosToPesos(row.percentage_tax_memo_centavos),
    discount: discountPesos,
    voucherCode: voucherCode,
    voucherId: row.voucher_id || undefined,
    total: totalPesos,
    deliveryAddress: row.delivery_address,
    barangay: row.barangay,
    notes: visibleNotes,
    handshakePin: row.handshake_pin,
    items,
    isRebroadcast,
    isStoreSelfDelivery,
    isRemitted,
    podImageUrl: row.pod_image_url || undefined,
    podTimestamp: row.pod_timestamp || undefined,
    courierLatitude: row.courier_latitude ?? null,
    courierLongitude: row.courier_longitude ?? null,
    courierHeading: row.courier_heading ?? null,
    courierUpdatedAt: row.courier_updated_at ?? null,
    codRemitted: Boolean(row.cod_remitted),
    codRemittedAt: row.cod_remitted_at ?? null,
    codRemittedBy: row.cod_remitted_by ?? null,
    storeRemitMethod:
      row.store_remit_method === "instapay_qr" || row.store_remit_method === "cash"
        ? row.store_remit_method
        : null,
    storeRemitReference: row.store_remit_reference ?? null,
    storeRemitProofUrl: row.store_remit_proof_url ?? null,
    storeRemitSubmittedAt: row.store_remit_submitted_at ?? null,
    storeRemitRevisionNote: row.store_remit_revision_note ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    acceptedAt: row.accepted_at ?? null,
    preparingAt: row.preparing_at ?? null,
    readyForPickupAt: row.ready_for_pickup_at ?? null,
    outForDeliveryAt: row.out_for_delivery_at ?? null,
    arrivedAt: row.arrived_at ?? null,
    deliveredAt: row.delivered_at ?? null,
    cancelledAt: row.cancelled_at ?? null,
  };
}

/**
 * Creates an order in Supabase with its line items and records voucher redemption.
 */
export async function createOrder(payload: CreateOrderPayload): Promise<LiveOrder> {
  const client = getSupabaseClient();
  const user = (await client.auth.getUser()).data.user;
  if (!user) {
    throw new Error("You must be signed in to place an order.");
  }

  // COD recovery policy: a paused customer cannot place a COD delivery order.
  // Self-Pickup and Dine-In stay available.
  if (payload.fulfillmentType === "delivery") {
    const codStatus = await checkCustomerCodEligibility(user.id);
    if (!codStatus.eligible) {
      const pauseLabel = formatCodPauseDate(codStatus.suspendedUntil);
      throw new Error(
        `COD delivery is paused${pauseLabel ? ` until ${pauseLabel}` : ""} after ${
          codStatus.strikes || COD_STRIKE_LIMIT
        } delivery no-shows. Choose Self-Pickup, or send a review request from checkout.`
      );
    }
  }

  const subtotalPesos = payload.items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  let deliveryFeePesos = payload.fulfillmentType === "delivery" ? 35 : 0;
  const discountPesos = payload.discount || 0;
  const handshakePin = generateHandshakePin();

  let initialNotes = payload.notes || "";

  let storeTaxClassification: string | null = null;
  let storeTaxVerified = false;

  // 0. Live Store Open Status, Operating Hours, Delivery Serviceability, Distance Fee & Online Rider Guard
  if (payload.storeId) {
    try {
      const { data: storeInfo } = await client
        .from("stores")
        .select(
          "is_open, operating_hours, subscription_tier, subscription_status, trial_started_at, trial_ends_at, subscribed_at, delivery_enabled, location, barangay, name, tax_classification, tax_verified"
        )
        .eq("id", payload.storeId)
        .maybeSingle();

      if (storeInfo) {
        storeTaxClassification = storeInfo.tax_classification ?? null;
        storeTaxVerified = Boolean(storeInfo.tax_verified);
        const subSummary = resolveStoreSubscriptionSummary({
          subscriptionTier: storeInfo.subscription_tier,
          subscriptionStatus: storeInfo.subscription_status,
          trialStartedAt: storeInfo.trial_started_at,
          trialEndsAt: storeInfo.trial_ends_at,
          subscribedAt: storeInfo.subscribed_at,
        });
        if (subSummary.isTemporarilyOffline) {
          throw new Error(
            `[Store Closed] ${storeInfo.name || "This store"} is temporarily unavailable for online orders (subscription expired).`
          );
        }

        if (storeInfo.is_open === false) {
          throw new Error(
            `[Store Closed] ${storeInfo.name || "This store"} is currently closed and not accepting orders right now.`
          );
        }

        const effectiveHours = storeInfo.operating_hours || payload.storeHours;
        if (!payload.bypassHoursCheck && effectiveHours) {
          const hoursEval = isStoreCurrentlyOpen(effectiveHours);
          if (!hoursEval.isOpen) {
            throw new Error(
              `[Store Closed] ${storeInfo.name || "This store"} is currently closed (${hoursEval.message || "outside operating hours"}). Orders can only be placed while the store is open.`
            );
          }
        }

        if (payload.fulfillmentType === "delivery") {
          if (storeInfo.delivery_enabled === false) {
            throw new Error("This store offers counter pickup only. Delivery is currently disabled by the store.");
          }

          const parsedCoords = parsePostGisPoint(storeInfo.location);
          const storeCoords = parsedCoords || { latitude: 6.9550, longitude: 126.2165 };
          const customerCoords =
            payload.customerCoordinates ||
            MATI_BARANGAY_CENTROIDS[payload.barangay] ||
            MATI_BARANGAY_CENTROIDS["Central (Poblacion)"];

          const evalResult = evaluateStoreDeliveryServiceability(customerCoords, {
            latitude: storeCoords.latitude,
            longitude: storeCoords.longitude,
            deliveryEnabled: storeInfo.delivery_enabled,
            barangay: storeInfo.barangay,
            name: storeInfo.name,
          });

          if (!evalResult.isServiceable) {
            throw new Error(`[Serviceability Error] ${evalResult.notice}`);
          }

          // Layer 1: Distance-based delivery fee (+ late-night rider incentive)
          const feeBreakdown = calculateDistanceDeliveryFee(evalResult.roadDistanceKm);
          deliveryFeePesos = feeBreakdown.totalFee;

          // Layer 5: Verify at least 1 independent rider is online when heartbeat RPC is reachable
          const onlineSummary = await fetchOnlineRidersSummary(15, "customer");
          if (onlineSummary.verified && onlineSummary.onlineCount === 0) {
            throw new Error(
              "[No Riders Online] No delivery riders are online right now. Please choose Self-Pickup or try again later."
            );
          }
        }
      }
    } catch (checkErr: any) {
      if (
        checkErr.message?.startsWith("[Store Closed]") ||
        checkErr.message?.startsWith("[Serviceability Error]") ||
        checkErr.message?.startsWith("[No Riders Online]") ||
        checkErr.message?.includes("counter pickup only")
      ) {
        throw new Error(
          checkErr.message
            .replace(/^\[Store Closed\]\s*/, "")
            .replace(/^\[No Riders Online\]\s*/, "")
        );
      }
      console.warn("[orders] Non-blocking store availability check notice:", checkErr);
    }
  }

  const subtotalCentavos = Math.round(subtotalPesos * 100);
  const largeOrderFeeCentavos = calculateLargeOrderHandlingCentavos(
    subtotalCentavos,
    payload.fulfillmentType
  );
  const deliveryFeeCentavos = Math.round(deliveryFeePesos * 100) + largeOrderFeeCentavos;
  const discountCentavos = Math.round(discountPesos * 100);
  const platformFeeBreakdown = calculatePlatformFeeBreakdown(subtotalCentavos);
  const taxBreakdown = calculateOrderTaxBreakdown({
    subtotalCentavos,
    discountCentavos,
    taxClassification: storeTaxClassification,
    taxVerified: storeTaxVerified,
  });
  const totalCentavos = Math.max(
    0,
    subtotalCentavos +
      deliveryFeeCentavos +
      platformFeeBreakdown.platformFeeCentavos -
      discountCentavos
  );

  const dropoffCoords =
    payload.fulfillmentType === "delivery" && payload.customerCoordinates
      ? payload.customerCoordinates
      : null;

  const safeDeliveryAddress =
    (payload.deliveryAddress || "").trim() ||
    (payload.fulfillmentType === "dine_in"
      ? "Dine-In (In-Store)"
      : payload.fulfillmentType === "pickup"
        ? "Store Counter Pickup"
        : "Mati City");
  const safeBarangay = (payload.barangay || "").trim() || "Central (Poblacion)";

  if (payload.fulfillmentType === "dine_in") {
    const checkedIn = await hasActiveStoreQrCheckIn(payload.storeId);
    if (!checkedIn) {
      throw new Error(
        "Scan the store's Check-In QR code at the restaurant to place a Dine-In order."
      );
    }
  }

  // 1. Insert Order (persists exact customer_latitude / customer_longitude when available)
  const orderInsertPayload: any = {
    customer_id: user.id,
    store_id: payload.storeId,
    status: "placed",
    fulfillment_type: payload.fulfillmentType,
    payment_method: payload.paymentMethod,
    subtotal_centavos: subtotalCentavos,
    delivery_fee_centavos: deliveryFeeCentavos,
    discount_centavos: discountCentavos,
    total_centavos: totalCentavos,
    tax_classification_snapshot: taxBreakdown.effectiveClassification,
    vat_centavos: taxBreakdown.vatCentavos,
    net_of_vat_centavos: taxBreakdown.netOfVatCentavos,
    percentage_tax_memo_centavos: taxBreakdown.percentageTaxMemoCentavos,
    platform_fee_centavos: platformFeeBreakdown.platformFeeCentavos,
    platform_fee_vat_centavos: platformFeeBreakdown.platformFeeVatCentavos,
    large_order_fee_centavos: largeOrderFeeCentavos,
    delivery_address: safeDeliveryAddress,
    barangay: safeBarangay,
    customer_phone: payload.customerPhone || null,
    notes: initialNotes,
    handshake_pin: handshakePin,
    voucher_code: payload.voucherCode || null,
    voucher_id: payload.voucherId || null,
    ...(dropoffCoords
      ? {
          customer_latitude: dropoffCoords.latitude,
          customer_longitude: dropoffCoords.longitude,
        }
      : {}),
  };

  let { data: orderData, error: orderError } = await client
    .from("orders")
    .insert(orderInsertPayload)
    .select("*, stores(name, address_text, public_phone, location), profiles:customer_id(display_name, contact_phone)")
    .single();

  if (orderError) {
    // If remote schema has not yet applied newer columns, retry cleanly with compact note fallbacks
    if (
      orderError.message?.includes("discount_centavos") ||
      orderError.message?.includes("voucher_code") ||
      orderError.message?.includes("voucher_id") ||
      orderError.message?.includes("customer_latitude") ||
      orderError.message?.includes("customer_longitude") ||
      orderError.message?.includes("tax_classification_snapshot") ||
      orderError.message?.includes("platform_fee_centavos") ||
      orderError.message?.includes("large_order_fee_centavos")
    ) {
      const missingVoucherCols =
        orderError.message?.includes("discount_centavos") ||
        orderError.message?.includes("voucher_code") ||
        orderError.message?.includes("voucher_id");

      let fallbackNotes = initialNotes;
      if (missingVoucherCols && payload.voucherCode) {
        fallbackNotes = `${fallbackNotes}${fallbackNotes ? " " : ""}[Promo: ${payload.voucherCode} -₱${discountPesos}]`;
      }
      if (dropoffCoords) {
        fallbackNotes = appendCustomerDropoffCoordsTag(fallbackNotes, dropoffCoords);
      }

      const fallbackPayload: any = {
        customer_id: user.id,
        store_id: payload.storeId,
        status: "placed",
        fulfillment_type: payload.fulfillmentType,
        payment_method: payload.paymentMethod,
        subtotal_centavos: subtotalCentavos,
        delivery_fee_centavos: deliveryFeeCentavos,
        total_centavos: totalCentavos,
        delivery_address: safeDeliveryAddress,
        barangay: safeBarangay,
        customer_phone: payload.customerPhone || null,
        notes: fallbackNotes,
        handshake_pin: handshakePin,
        ...(!missingVoucherCols
          ? {
              discount_centavos: discountCentavos,
              voucher_code: payload.voucherCode || null,
              voucher_id: payload.voucherId || null,
            }
          : {}),
      };

      const retryRes = await client
        .from("orders")
        .insert(fallbackPayload)
        .select("*, stores(name, address_text, public_phone, location), profiles:customer_id(display_name, contact_phone)")
        .single();

      orderData = retryRes.data;
      orderError = retryRes.error;
    }
  }

  if (orderError || !orderData) {
    throw new Error(`Failed to place order: ${orderError?.message || "Unknown error"}`);
  }

  // Record voucher redemption if voucher was used
  if (payload.voucherId && user.id) {
    try {
      await recordVoucherRedemption(payload.voucherId, user.id, orderData.id, discountPesos);
    } catch (redErr) {
      console.warn("[services/orders] Voucher redemption logging notice:", redErr);
    }
  }

  // 2. Insert Order Items (safeguard UUID validity for foreign key)
  const isUuid = (val?: string | null) =>
    typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

  const itemsToInsert = payload.items.map((item) => ({
    order_id: orderData.id,
    menu_item_id: isUuid(item.menuItemId) ? item.menuItemId : null,
    item_name: item.name,
    price_centavos: Math.round(item.price * 100),
    quantity: item.quantity,
    subtotal_centavos: Math.round(item.price * item.quantity * 100),
  }));

  const { data: itemsData, error: itemsError } = await client
    .from("order_items")
    .insert(itemsToInsert)
    .select("*");

  if (itemsError) {
    // Cancel the orphaned header order so the kitchen never receives a 0-item ticket
    try {
      await client
        .from("orders")
        .update({
          status: "cancelled",
          notes: "[System: Cancelled because order line items failed to save]",
        })
        .eq("id", orderData.id)
        .eq("status", "placed");
    } catch {
      // Best-effort cleanup
    }
    throw new Error(`Failed to save order items: ${itemsError.message}`);
  }

  const liveOrder = mapDatabaseOrderToLiveOrder({
    ...orderData,
    order_items: itemsData || [],
  });

  notifyCustomerOrderLifecycle({
    status: "placed",
    storeName: liveOrder.storeName,
    handshakePin: liveOrder.handshakePin,
    orderNumber: liveOrder.orderNumber,
    orderId: liveOrder.id,
    customerId: liveOrder.customerId,
    scope: "customer",
  }).catch((err) => console.warn("[orders] createOrder notification note:", err));

  return liveOrder;
}

/**
 * Automatically closes abandoned `placed` orders that remained unaccepted for >= 12 hours.
 * Works cleanly on both Customer and Merchant dashboards using the caller's own RLS scope.
 */
export async function reconcileAbandonedPlacedOrders(
  orders: LiveOrder[],
  scope: AuthPortalScope
): Promise<LiveOrder[]> {
  const abandoned = orders.filter((o) => isOrderAbandonedPlaced(o.status, o.createdAt));
  if (abandoned.length === 0) return orders;

  const client = getSupabaseClient(scope);
  const reconciled = new Map<string, Partial<LiveOrder>>();

  await Promise.all(
    abandoned.map(async (order) => {
      try {
        const nextNotes = order.notes
          ? `${order.notes} ${EXPIRED_ABANDONED_ORDER_NOTE}`
          : EXPIRED_ABANDONED_ORDER_NOTE;
        const { error } = await client
          .from("orders")
          .update({
            status: "cancelled",
            notes: nextNotes,
          })
          .eq("id", order.id)
          .eq("status", "placed");

        if (!error) {
          reconciled.set(order.id, {
            status: "cancelled",
            notes: nextNotes,
          });
        }
      } catch {
        // Non-fatal: continue gracefully if offline
      }
    })
  );

  if (reconciled.size === 0) return orders;
  return orders.map((order) =>
    reconciled.has(order.id) ? { ...order, ...reconciled.get(order.id)! } : order
  );
}

const isTransientDbError = (message?: string): boolean => {
  const msg = (message || "").toLowerCase();
  return (
    msg.includes("statement timeout") ||
    msg.includes("current transaction is aborted")
  );
};

/**
 * Fetches all orders placed by the current authenticated customer and reconciles
 * any abandoned unaccepted orders (>12h).
 */
export async function fetchCustomerOrders(): Promise<LiveOrder[]> {
  const client = getSupabaseClient();
  const user = (await client.auth.getUser()).data.user;
  if (!user) return [];

  const runQuery = () =>
    client
      .from("orders")
      .select("*, order_items(*), stores(name, address_text, public_phone, location), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone, driver_instapay_qr_url)")
      .eq("customer_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100);

  let { data, error } = await runQuery();
  if (error && isTransientDbError(error.message)) {
    await new Promise((r) => setTimeout(r, 350));
    ({ data, error } = await runQuery());
  }

  if (error) {
    throw new Error(`Could not load your orders: ${error.message}`);
  }
  const mapped = (data || []).map(mapDatabaseOrderToLiveOrder);
  return reconcileAbandonedPlacedOrders(mapped, "customer");
}

/**
 * Fetches orders for a specific store (for merchant kitchen KDS display) and
 * automatically closes any abandoned unaccepted orders (>12h).
 */
export async function fetchStoreOrders(storeId: string): Promise<LiveOrder[]> {
  const client = getSupabaseClient("merchant");
  const runQuery = () =>
    client
      .from("orders")
      .select("*, order_items(*), stores(name, address_text, public_phone, location), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone, driver_instapay_qr_url)")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false })
      .limit(100);

  let { data, error } = await runQuery();
  if (error && isTransientDbError(error.message)) {
    await new Promise((r) => setTimeout(r, 350));
    ({ data, error } = await runQuery());
  }

  if (error) {
    throw new Error(`Could not load store orders: ${error.message}`);
  }
  const mapped = (data || []).map(mapDatabaseOrderToLiveOrder);
  return reconcileAbandonedPlacedOrders(mapped, "merchant");
}

/**
 * Checks if an active delivery has exceeded the allowable courier inactivity window.
 */
export const READY_FOR_PICKUP_EXPIRY_HOURS = 3;
export const UNCLAIMED_DELIVERY_ESCALATION_MINUTES = 15;

/**
 * Checks whether an unassigned delivery order in `accepted`, `preparing`, or
 * `ready_for_pickup` has waited past the escalation window (default 15 minutes)
 * without any independent rider accepting it.
 */
export function isDeliveryUnclaimedEscalated(
  status: OrderStatus,
  updatedAt?: string | null,
  riderId?: string | null,
  fulfillmentType: "delivery" | "pickup" | "dine_in" = "delivery",
  maxMinutes: number = UNCLAIMED_DELIVERY_ESCALATION_MINUTES,
  nowMs: number = Date.now()
): boolean {
  if (fulfillmentType !== "delivery") return false;
  if (riderId) return false;
  if (!["accepted", "preparing", "ready_for_pickup"].includes(status)) return false;
  if (!updatedAt) return false;
  const updatedMs = new Date(updatedAt).getTime();
  if (Number.isNaN(updatedMs)) return false;
  return nowMs - updatedMs >= maxMinutes * 60 * 1000;
}

/**
 * Checks whether an unclaimed `ready_for_pickup` delivery order has exceeded the
 * fresh-food dispatch window (default 3 hours) and should be treated as expired.
 */
export function isReadyPickupOrderExpired(
  updatedAt?: string | null,
  createdAt?: string | null,
  maxHours: number = READY_FOR_PICKUP_EXPIRY_HOURS,
  nowMs: number = Date.now()
): boolean {
  const refStr = updatedAt || createdAt;
  if (!refStr) return false;
  const refMs = new Date(refStr).getTime();
  if (Number.isNaN(refMs)) return false;
  return nowMs - refMs >= maxHours * 60 * 60 * 1000;
}

/**
 * Checks if a delivery job is stale (no status update for > 15 minutes).
 */
export function isDeliveryStale(updatedAt: string, maxMinutes: number = 15): boolean {
  if (!updatedAt) return false;
  const updatedMs = new Date(updatedAt).getTime();
  if (isNaN(updatedMs)) return false;
  const diffMinutes = (Date.now() - updatedMs) / (1000 * 60);
  return diffMinutes >= maxMinutes;
}

/**
 * Automatically reassigns a delivery job that has been inactive for > 15 minutes.
 * Returns the order back to the available courier pool with an urgent audit note.
 */
export async function reassignStaleDeliveryJob(orderId: string): Promise<boolean> {
  try {
    const client = getSupabaseClient("rider");
    const timestamp = new Date().toLocaleTimeString();
    const { error } = await client
      .from("orders")
      .update({
        rider_id: null,
        status: "ready_for_pickup",
        notes: `[Auto-Reassigned: Courier inactive for >15 mins at ${timestamp}]`,
      })
      .eq("id", orderId)
      .eq("status", "out_for_delivery");

    if (error) {
      console.warn("reassignStaleDeliveryJob error:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn("reassignStaleDeliveryJob exception:", err);
    return false;
  }
}

/**
 * Fetches fresh, unassigned delivery jobs ready for pickup across Mati City.
 * Filters out expired unclaimed orders (>3 hours old) so riders never see dead orders.
 */
export async function fetchAvailableRiderJobs(): Promise<LiveOrder[]> {
  const client = getSupabaseClient("rider");
  const nowMs = Date.now();

  // Layer 3: Early dispatch — include unassigned accepted, preparing, and ready_for_pickup delivery orders
  const { data, error } = await client
    .from("orders")
    .select("*, order_items(*), stores(name, address_text, public_phone, barangay, location), customer:customer_id(display_name, contact_phone)")
    .in("status", ["accepted", "preparing", "ready_for_pickup"])
    .is("rider_id", null)
    .eq("fulfillment_type", "delivery")
    .order("created_at", { ascending: false });

  if (error) {
    throw new Error(`Could not load available delivery jobs: ${error.message}`);
  }

  const mapped = (data || []).map(mapDatabaseOrderToLiveOrder);
  const freshJobs: LiveOrder[] = [];
  const expiredJobs: LiveOrder[] = [];

  for (const order of mapped) {
    if (isReadyPickupOrderExpired(order.updatedAt, order.createdAt, READY_FOR_PICKUP_EXPIRY_HOURS, nowMs)) {
      expiredJobs.push(order);
    } else {
      freshJobs.push(order);
    }
  }

  // Best-effort auto-cancel expired unclaimed orders if RLS permits; always excluded from active pool
  if (expiredJobs.length > 0) {
    await Promise.all(
      expiredJobs.map(async (ord) => {
        try {
          await client
            .from("orders")
            .update({
              status: "cancelled",
              notes: ord.notes
                ? `${ord.notes} [System: Expired — unclaimed by rider after ${READY_FOR_PICKUP_EXPIRY_HOURS}h]`
                : `[System: Expired — unclaimed by rider after ${READY_FOR_PICKUP_EXPIRY_HOURS}h]`,
            })
            .eq("id", ord.id)
            .eq("status", "ready_for_pickup")
            .is("rider_id", null);
        } catch {
          // Non-fatal if rider RLS only allows claiming; order remains hidden from live queue
        }
      })
    );
  }

  return freshJobs;
}

/**
 * Fetches active or completed deliveries assigned to the current rider.
 */
export async function fetchRiderDeliveries(): Promise<{
  active: LiveOrder[];
  completed: LiveOrder[];
  cancelled: LiveOrder[];
  released: LiveOrder[];
  history: LiveOrder[];
}> {
  const client = getSupabaseClient("rider");
  const user = (await client.auth.getUser()).data.user;
  if (!user) return { active: [], completed: [], cancelled: [], released: [], history: [] };

  const selectOrders =
    "*, order_items(*), stores(name, address_text, public_phone, barangay, location, store_instapay_qr_url), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone, driver_instapay_qr_url)";

  const { data, error } = await client
    .from("orders")
    .select(selectOrders)
    .eq("rider_id", user.id)
    .order("updated_at", { ascending: false });

  if (error) {
    throw new Error(`Could not load your deliveries: ${error.message}`);
  }

  // Released jobs clear rider_id, so recover this rider's releases from the
  // audit note written by releaseDeliveryJob (`Courier Released by rider:<id>`).
  const { data: releasedData } = await client
    .from("orders")
    .select(selectOrders)
    .ilike("notes", `%Courier Released by rider:${user.id}%`)
    .order("updated_at", { ascending: false });

  const orders = (data || []).map(mapDatabaseOrderToLiveOrder);
  const assignedIds = new Set(orders.map((o) => o.id));
  const released = ((releasedData || []) as any[])
    .map(mapDatabaseOrderToLiveOrder)
    .filter((o) => !assignedIds.has(o.id) && o.riderId !== user.id);

  const history = [...orders, ...released].sort((a, b) => {
    const at = new Date(a.updatedAt || a.createdAt).getTime();
    const bt = new Date(b.updatedAt || b.createdAt).getTime();
    return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
  });

  return {
    active: orders.filter((o) =>
      ["accepted", "preparing", "ready_for_pickup", "out_for_delivery"].includes(o.status)
    ),
    completed: orders.filter((o) => o.status === "delivered"),
    cancelled: orders.filter((o) => o.status === "cancelled"),
    released,
    history,
  };
}

/**
 * Updates status of an order (e.g. accepted, preparing, ready_for_pickup, cancelled).
 */
export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  scope: AuthPortalScope = "merchant",
  notes?: string
): Promise<void> {
  const client = getSupabaseClient(scope);
  if (scope === "merchant" && status === "delivered") {
    const { data: currentOrder, error: lookupError } = await client
      .from("orders")
      .select("fulfillment_type")
      .eq("id", orderId)
      .single();
    if (lookupError) {
      throw new Error(`Failed to verify order fulfillment type: ${lookupError.message}`);
    }
    if (currentOrder?.fulfillment_type === "delivery") {
      throw new Error("Only the assigned driver can mark a delivery order as completed.");
    }
  }
  if ((scope === "merchant" || scope === "customer") && status === "cancelled") {
    const { data: currentOrder, error: lookupError } = await client
      .from("orders")
      .select("status")
      .eq("id", orderId)
      .single();
    if (lookupError) {
      throw new Error(`Failed to verify order status: ${lookupError.message}`);
    }
    if (currentOrder?.status !== "placed") {
      throw new Error(
        scope === "merchant"
          ? "Orders cannot be declined or cancelled once accepted."
          : "Orders cannot be cancelled once the store has accepted them."
      );
    }
  }
  const updatePayload: {
    status?: Database["public"]["Enums"]["order_status"];
    notes?: string;
  } = { status };
  if (typeof notes === "string" && notes.trim().length > 0) {
    updatePayload.notes = notes.trim();
  }
  const { data: updatedData, error } = await client
    .from("orders")
    .update(updatePayload)
    .eq("id", orderId)
    .select("*, stores(name)")
    .single();

  if (error) {
    throw new Error(`Failed to update order status: ${error.message}`);
  }

  if (updatedData) {
    notifyCustomerOrderLifecycle({
      status,
      storeName: (updatedData.stores as any)?.name || "Restaurant",
      handshakePin: updatedData.handshake_pin,
      orderNumber: updatedData.order_number || updatedData.id?.slice(0, 8),
      orderId: updatedData.id,
      customerId: updatedData.customer_id,
      scope,
      fulfillmentType: updatedData.fulfillment_type as "delivery" | "pickup" | "dine_in",
    }).catch((err) => console.warn("[orders] updateOrderStatus notification note:", err));
  }
}

/**
 * Rider claims an order atomically with PostgreSQL row-level locks (FOR UPDATE).
 * Sets status to 'out_for_delivery'. Prevents courier claim race conditions.
 */
export async function acceptDeliveryJob(orderId: string): Promise<LiveOrder> {
  const client = getSupabaseClient("rider");
  let rpcRes = await client.rpc("accept_delivery_job", {
    p_order_id: orderId,
  });

  if (rpcRes.error) {
    // Graceful backward-compatible fallback to legacy claim RPC if migration pending
    const fallbackRes = await client.rpc("claim_delivery_job", {
      p_order_id: orderId,
    });
    if (fallbackRes.error) {
      throw new Error(fallbackRes.error.message || rpcRes.error.message || "Failed to claim delivery job.");
    }
    rpcRes = fallbackRes;
  }

  // Refetch full order with details
  const { data: fullOrder } = await client
    .from("orders")
    .select("*, order_items(*), stores(name, address_text, public_phone), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)")
    .eq("id", orderId)
    .single();

  const liveOrder = mapDatabaseOrderToLiveOrder(fullOrder || rpcRes.data);

  if (liveOrder.status === "out_for_delivery") {
    notifyCustomerOrderLifecycle({
      status: "out_for_delivery",
      storeName: liveOrder.storeName,
      handshakePin: liveOrder.handshakePin,
      orderNumber: liveOrder.orderNumber,
      orderId: liveOrder.id,
      customerId: liveOrder.customerId,
      scope: "rider",
    }).catch((err) => console.warn("[orders] acceptDeliveryJob notification note:", err));
  } else if (liveOrder.customerId) {
    createNotification(
      {
        userId: liveOrder.customerId,
        title: `Rider Assigned (#${liveOrder.orderNumber})`,
        message: `${liveOrder.riderName || "A rider"} accepted your delivery from ${liveOrder.storeName} and will pick it up once ready.`,
        type: "order",
      },
      "rider"
    ).catch((err) => console.warn("[orders] acceptDeliveryJob pre-assign notice:", err));
  }

  return liveOrder;
}

export const claimRiderJob = acceptDeliveryJob;

/**
 * Assigned rider confirms physical counter pickup once the store marks `ready_for_pickup`,
 * advancing the order to `out_for_delivery` and notifying the customer.
 */
export async function riderConfirmPickup(orderId: string): Promise<LiveOrder> {
  const client = getSupabaseClient("rider");
  const { data, error } = await (client as any).rpc("rider_confirm_pickup", {
    p_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message || "Could not confirm pickup yet.");
  }

  const { data: fullOrder } = await client
    .from("orders")
    .select("*, order_items(*), stores(name, address_text, public_phone), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)")
    .eq("id", orderId)
    .single();

  const liveOrder = mapDatabaseOrderToLiveOrder(fullOrder || data);

  notifyCustomerOrderLifecycle({
    status: "out_for_delivery",
    storeName: liveOrder.storeName,
    handshakePin: liveOrder.handshakePin,
    orderNumber: liveOrder.orderNumber,
    orderId: liveOrder.id,
    customerId: liveOrder.customerId,
    scope: "rider",
  }).catch((err) => console.warn("[orders] riderConfirmPickup notification note:", err));

  return liveOrder;
}

/**
 * Layer 4 Fallback (Customer): Converts an unassigned delivery order to Self-Pickup,
 * waiving the delivery fee cleanly.
 */
export async function switchOrderToPickup(orderId: string): Promise<LiveOrder> {
  const client = getSupabaseClient("customer");
  const { data, error } = await (client as any).rpc("switch_order_to_pickup", {
    p_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message || "Could not switch this order to Self-Pickup.");
  }

  const { data: fullOrder } = await client
    .from("orders")
    .select("*, order_items(*), stores(name, address_text, public_phone, location), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)")
    .eq("id", orderId)
    .single();

  return mapDatabaseOrderToLiveOrder(fullOrder || data);
}

/**
 * Layer 4 Fallback (Store Admin / 24-Hour Stores): Allows the store's own staff to
 * deliver an unassigned order when independent riders are unavailable.
 */
export async function startStoreSelfDelivery(orderId: string): Promise<LiveOrder> {
  const client = getSupabaseClient("merchant");
  const { data, error } = await (client as any).rpc("start_store_self_delivery", {
    p_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message || "Could not start store self-delivery.");
  }

  const { data: fullOrder } = await client
    .from("orders")
    .select("*, order_items(*), stores(name, address_text, public_phone, location), customer:customer_id(display_name, contact_phone), rider:rider_id(display_name, contact_phone)")
    .eq("id", orderId)
    .single();

  const liveOrder = mapDatabaseOrderToLiveOrder(fullOrder || data);

  notifyCustomerOrderLifecycle({
    status: "out_for_delivery",
    storeName: liveOrder.storeName,
    handshakePin: liveOrder.handshakePin,
    orderNumber: liveOrder.orderNumber,
    orderId: liveOrder.id,
    customerId: liveOrder.customerId,
    scope: "merchant",
  }).catch((err) => console.warn("[orders] startStoreSelfDelivery notification note:", err));

  return liveOrder;
}

/**
 * Broadcasts the courier's real-time GPS location and heading to the active order.
 */
export async function updateCourierLiveLocation(
  orderId: string,
  location: { latitude: number; longitude: number; heading?: number }
): Promise<void> {
  try {
    const client = getSupabaseClient("rider");
    const now = new Date().toISOString();
    const payload = {
      courier_latitude: Number(location.latitude.toFixed(6)),
      courier_longitude: Number(location.longitude.toFixed(6)),
      courier_heading: location.heading != null ? Number(location.heading.toFixed(1)) : null,
      courier_updated_at: now,
    };
    const { error } = await client.from("orders").update(payload).eq("id", orderId);
    if (error) {
      console.warn("[services/orders] updateCourierLiveLocation notice:", error.message);
    }
  } catch (err) {
    console.warn("[services/orders] updateCourierLiveLocation exception:", err);
  }
}

/**
 * Records the rider's arrival timestamp at the customer drop-off point.
 */
export async function markOrderArrived(orderId: string): Promise<string | null> {
  try {
    const client = getSupabaseClient("rider");
    const { data, error } = await (client as any).rpc("rider_mark_arrived", {
      p_order_id: orderId,
    });
    if (error) {
      console.warn("[services/orders] markOrderArrived notice:", error.message);
      return null;
    }
    return typeof data === "string" ? data : new Date().toISOString();
  } catch (err) {
    console.warn("[services/orders] markOrderArrived exception:", err);
    return null;
  }
}

/**
 * Completes delivery by validating the customer's 4-digit handshake PIN.
 * Optionally records Proof of Delivery (POD) photo URL.
 */
export async function completeDeliveryWithPin(
  orderId: string,
  pin: string,
  podImageUrl?: string,
  paymentDetails?: {
    paymentMethod?: "cod" | "instapay_qr";
    paymentReferenceNumber?: string;
    paymentProofUrl?: string;
  }
): Promise<void> {
  const client = getSupabaseClient("rider");
  const { error } = await client.rpc("complete_delivery_with_pin", {
    p_order_id: orderId,
    p_pin: pin.trim(),
    p_payment_method: paymentDetails?.paymentMethod ?? null,
    p_payment_reference_number: paymentDetails?.paymentReferenceNumber?.trim() || null,
    p_payment_proof_url: paymentDetails?.paymentProofUrl || null,
  });

  if (error) {
    throw new Error(error.message || "Failed to complete delivery.");
  }

  // Persist POD photo if captured
  if (podImageUrl) {
    try {
      await client
        .from("orders")
        .update({
          pod_image_url: podImageUrl,
          pod_timestamp: new Date().toISOString(),
        })
        .eq("id", orderId);
    } catch (err) {
      console.warn("[orders] POD metadata update note:", err);
    }
  }

  const { data: orderData } = await client
    .from("orders")
    .select("*, stores(name)")
    .eq("id", orderId)
    .single();

  if (orderData) {
    notifyCustomerOrderLifecycle({
      status: "delivered",
      storeName: (orderData.stores as any)?.name || "Restaurant",
      handshakePin: orderData.handshake_pin,
      orderNumber: orderData.order_number || orderData.id?.slice(0, 8),
      orderId: orderData.id,
      customerId: orderData.customer_id,
      scope: "rider",
    }).catch((err) => console.warn("[orders] completeDelivery notification note:", err));
  }
}

/**
 * Uploads Proof of Delivery (POD) photo taken by courier to Supabase Storage delivery-proofs bucket.
 */
export async function uploadProofOfDeliveryPhoto(
  orderId: string,
  imageUri: string
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const client = getSupabaseClient("rider");
    const fileName = `pod_${orderId}_${Date.now()}.jpg`;

    // If imageUri is already remote, return directly
    if (imageUri.startsWith("http://") || imageUri.startsWith("https://")) {
      return { success: true, url: imageUri };
    }

    try {
      const response = await fetch(imageUri);
      const blob = await response.blob();

      const { data, error } = await client.storage
        .from("delivery-proofs")
        .upload(fileName, blob, {
          contentType: "image/jpeg",
          upsert: true,
        });

      if (error) {
        console.warn("[orders] POD storage upload failed, using URI fallback:", error.message);
        return { success: true, url: imageUri };
      }

      const { data: publicData } = client.storage
        .from("delivery-proofs")
        .getPublicUrl(data.path);

      return { success: true, url: publicData.publicUrl };
    } catch {
      // In web or restricted native offline environments, fallback gracefully to URI
      return { success: true, url: imageUri };
    }
  } catch (err: any) {
    console.warn("[orders] uploadProofOfDeliveryPhoto exception:", err);
    return { success: true, url: imageUri };
  }
}

/**
 * Rider voluntarily releases an accepted delivery job back to the Mati pool
 * (e.g., due to vehicle breakdown, emergency, or flat tire).
 */
export async function releaseDeliveryJob(
  orderId: string,
  reason: string = "Emergency / Vehicle breakdown"
): Promise<void> {
  const client = getSupabaseClient("rider");
  const timestamp = new Date().toLocaleTimeString();
  const riderUser = (await client.auth.getUser()).data.user;
  const { error } = await client
    .from("orders")
    .update({
      rider_id: null,
      status: "ready_for_pickup",
      notes: `[Courier Released by rider:${riderUser?.id ?? "unknown"}: ${reason} at ${timestamp}]`,
    })
    .eq("id", orderId);

  if (error) {
    throw new Error(`Failed to release delivery job: ${error.message}`);
  }
}

/**
 * Courier reports a Customer No-Show at the drop-off location with verified GPS coordinates.
 * Cancels the delivery order, logs courier GPS location, and records a strike against the customer's account.
 */
export async function reportCustomerNoShow(
  orderId: string,
  gps: { latitude: number; longitude: number },
  reason: string = "Customer unreachable after waiting at drop-off location",
  customerId?: string
): Promise<void> {
  if (!Number.isFinite(gps.latitude) || !Number.isFinite(gps.longitude)) {
    throw new Error("Failed to report customer no-show: valid GPS coordinates are required.");
  }

  const client = getSupabaseClient("rider");
  const timestamp = new Date().toLocaleTimeString();
  const gpsFormatted = `(${gps.latitude.toFixed(4)}° N, ${gps.longitude.toFixed(4)}° E)`;
  const noShowReason = reason.trim() || "Customer did not respond";
  const auditNote = `[Cancelled: Customer No-Show verified by courier GPS ${gpsFormatted} - ${noShowReason} at ${timestamp}]`;

  const { data: orderData, error: orderReadError } = await client
    .from("orders")
    .select("customer_id, notes")
    .eq("id", orderId)
    .eq("status", "out_for_delivery")
    .maybeSingle();

  if (orderReadError) {
    throw new Error(`Failed to report customer no-show: ${orderReadError.message}`);
  }
  if (!orderData) {
    throw new Error("Failed to report customer no-show: order is no longer out for delivery.");
  }

  if (customerId && customerId !== orderData.customer_id) {
    throw new Error("Failed to report customer no-show: customer id does not match order.");
  }

  const targetCustomerId = orderData.customer_id;
  if (!targetCustomerId) {
    throw new Error("Failed to report customer no-show: customer id is missing.");
  }

  const existingNotes = typeof orderData.notes === "string" ? orderData.notes : "";
  const nextNotes = existingNotes ? `${existingNotes} ${auditNote}` : auditNote;
  if (nextNotes.length > 1000) {
    throw new Error("Failed to report customer no-show: notes would exceed the 1000-character limit.");
  }

  const { data: cancelledOrder, error } = await client
    .from("orders")
    .update({
      status: "cancelled",
      notes: nextNotes,
    })
    .eq("id", orderId)
    .eq("status", "out_for_delivery")
    .select("id")
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to report customer no-show: ${error.message}`);
  }
  if (!cancelledOrder) {
    throw new Error("Failed to report customer no-show: order was already changed.");
  }

  // Record no-show strike on customer profile (COD delivery pauses for 30 days
  // when the 2nd strike is recorded; Self-Pickup stays available).
  // Cancellation above has committed; inspect RPC-returned error and report partial failure honestly.
  let strikeFailure: string | null = null;
  try {
    const { error: strikeError } = await client.rpc("record_customer_no_show_strike", {
      p_customer_id: targetCustomerId,
    });
    strikeFailure = strikeError?.message || null;
  } catch (strikeErr) {
    strikeFailure = strikeErr instanceof Error ? strikeErr.message : String(strikeErr);
  }
  if (strikeFailure) {
    throw new Error(`Order cancelled, but no-show strike failed: ${strikeFailure}`);
  }

  // Store-funded trip compensation (idempotent server-side, one per order).
  // Cancellation + strike above have committed; report setup failure
  // honestly so the rider screen can retry creation later.
  const { error: compError } = await client.rpc("create_no_show_compensation", {
    p_order_id: orderId,
  });
  if (compError) {
    throw new Error(
      "The system recorded the no-show and the strike. The system cannot create the trip fee record. Retry from the returns list in Earnings.",
    );
  }
}

/**
 * Merchant manually re-broadcasts an order if the assigned courier has delayed pickup (>10 mins).
 * Returns the order to ready_for_pickup without an assigned rider and triggers fresh dispatch.
 */
export async function merchantRebroadcastOrder(
  orderId: string,
  reason: string = "Courier pickup delayed at store"
): Promise<void> {
  const client = getSupabaseClient("merchant");
  const timestamp = new Date().toLocaleTimeString();

  const { error } = await client
    .from("orders")
    .update({
      rider_id: null,
      status: "ready_for_pickup",
      notes: `[Merchant Re-broadcast: ${reason} at ${timestamp}]`,
    })
    .eq("id", orderId);

  if (error) {
    throw new Error(`Failed to re-broadcast order: ${error.message}`);
  }
}

/**
 * Checks if a customer is eligible for Cash On Delivery (COD) based on their no-show strike record.
 *
 * The authoritative path is `get_my_cod_status()`. It is self-scoped and it also
 * lifts an expired pause, so a blocked customer can recover without an admin.
 */
export interface CodEligibilityStatus {
  eligible: boolean;
  strikes: number;
  suspendedUntil: string | null;
  reinstated: boolean;
  latestRequestStatus: "pending" | "approved" | "rejected" | null;
  latestRequestAt: string | null;
}

const DEFAULT_COD_STATUS: CodEligibilityStatus = {
  eligible: true,
  strikes: 0,
  suspendedUntil: null,
  reinstated: false,
  latestRequestStatus: null,
  latestRequestAt: null,
};

export async function checkCustomerCodEligibility(
  customerId: string
): Promise<CodEligibilityStatus> {
  const client = getSupabaseClient();

  try {
    const { data, error } = await client.rpc("get_my_cod_status");
    if (!error && data) {
      const row = data as {
        cod_eligible?: boolean;
        cod_strikes?: number;
        cod_suspended_until?: string | null;
        reinstated?: boolean;
        latest_request_status?: string | null;
        latest_request_created_at?: string | null;
      };
      if (typeof row.cod_eligible === "boolean") {
        return {
          eligible: row.cod_eligible,
          strikes: row.cod_strikes ?? 0,
          suspendedUntil: row.cod_suspended_until ?? null,
          reinstated: row.reinstated ?? false,
          latestRequestStatus:
            (row.latest_request_status as CodEligibilityStatus["latestRequestStatus"]) ?? null,
          latestRequestAt: row.latest_request_created_at ?? null,
        };
      }
    }
  } catch {
    // Fall back to the profile read below.
  }

  try {
    const { data, error } = await client
      .from("profiles")
      .select("cod_eligible, cod_strikes")
      .eq("id", customerId)
      .maybeSingle();

    if (error || !data) {
      return { ...DEFAULT_COD_STATUS };
    }
    return {
      ...DEFAULT_COD_STATUS,
      eligible: data.cod_eligible ?? true,
      strikes: data.cod_strikes ?? 0,
    };
  } catch {
    return { ...DEFAULT_COD_STATUS };
  }
}

/**
 * Sends a customer review request for an early COD delivery reinstatement.
 * One open request is allowed at a time.
 */
export async function requestCodReinstatement(
  message: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const client = getSupabaseClient();
    const { error } = await client.rpc("request_cod_reinstatement", {
      p_message: message.trim(),
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Could not send your review request." };
  }
}

/**
 * Realtime subscription helper for orders.
 */
export function subscribeToOrders(
  filter: { storeId?: string; customerId?: string; riderId?: string } | null,
  onUpdate: () => void,
  scope?: AuthPortalScope,
): () => void {
  const resolvedScope: AuthPortalScope =
    scope ?? (filter?.storeId ? "merchant" : filter?.riderId ? "rider" : "customer");
  const client = getSupabaseClient(resolvedScope);
  const channelName = `orders-realtime-${resolvedScope}-${Date.now()}-${Math.random()}`;

  const serverFilter = filter?.storeId
    ? `store_id=eq.${filter.storeId}`
    : filter?.customerId
      ? `customer_id=eq.${filter.customerId}`
      : filter?.riderId
        ? `rider_id=eq.${filter.riderId}`
        : undefined;

  const channel = client
    .channel(channelName)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "orders",
        ...(serverFilter ? { filter: serverFilter } : {}),
      },
      () => {
        onUpdate();
      }
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

export interface CodSettlementOrder {
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  customerName: string;
  riderName?: string;
  subtotal: number; // Food amount to remit to store
  deliveryFee: number; // Courier fee earned
  platformFee?: number; // MFF platform fee collected in COD
  platformFeeRemitted?: boolean;
  total: number; // Gross cash collected from customer
  isRemitted: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CodStoreSettlementGroup {
  storeId: string;
  storeName: string;
  storeInstapayQrUrl?: string | null;
  orderCount: number;
  totalFoodSubtotal: number;
  remittedAmount: number;
  pendingAmount: number;
  pendingOrderIds: string[];
  hasSubmittedRemittance?: boolean;
  submittedMethod?: "cash" | "instapay_qr" | null;
  submittedReference?: string | null;
  submittedProofUrl?: string | null;
  storeRemitRevisionNote?: string | null;
  earliestDueAt?: string | null;
  isFullySettled: boolean;
}

export interface CodSettlementSummary {
  totalDeliveredOrders: number;
  totalCashCollected: number; // Gross physical cash (Subtotals + Delivery Fees + Platform Fees)
  totalRiderFeesEarned: number; // Delivery fees kept by rider
  totalFoodSubtotalToRemit: number; // Total food cost owed to stores
  totalRemitted: number; // Food cost already confirmed/remitted
  totalPendingRemittance: number; // Food cost still pending remittance
  totalPlatformFeesDue: number; // Total COD Platform Fees collected for MFF
  totalPlatformFeesRemitted: number; // Platform Fees verified by System Admin
  totalPlatformFeesPending: number; // Unremitted COD Platform Fees owed to MFF
  byStore: CodStoreSettlementGroup[];
  orders: CodSettlementOrder[];
}

/**
 * Calculates rolling 24/7 COD cash settlement breakdown for completed deliveries.
 * Separates physical cash collected, rider delivery fees, merchant food payable, and MFF platform fees.
 */
export function calculateOrderNetStoreRemittance(order: {
  subtotal?: number;
  deliveryFee?: number;
  platformFee?: number;
  total?: number;
}): number {
  const fee = typeof order.deliveryFee === "number" ? order.deliveryFee : 35;
  const platformFee = typeof order.platformFee === "number" ? order.platformFee : 0;
  const subtotal = order.subtotal || Math.max(0, (order.total ?? 0) - fee - platformFee);
  const total = typeof order.total === "number" ? order.total : subtotal + fee + platformFee;
  return Math.max(0, total - fee - platformFee);
}

export function calculateCodSettlement(orders: LiveOrder[]): CodSettlementSummary {
  const codDelivered = orders.filter(
    (o) =>
      o.status === "delivered" &&
      o.fulfillmentType !== "pickup" &&
      (o.paymentMethod === "cod" || o.paymentMethod === "instapay_qr" || !o.paymentMethod)
  );

  let totalCashCollected = 0;
  let totalRiderFeesEarned = 0;
  let totalFoodSubtotalToRemit = 0;
  let totalRemitted = 0;
  let totalPendingRemittance = 0;
  let totalPlatformFeesDue = 0;
  let totalPlatformFeesRemitted = 0;
  let totalPlatformFeesPending = 0;

  const storeMap: Record<
    string,
    {
      storeId: string;
      storeName: string;
      storeInstapayQrUrl?: string | null;
      orderCount: number;
      totalFoodSubtotal: number;
      remittedAmount: number;
      pendingAmount: number;
      pendingOrderIds: string[];
      hasSubmittedRemittance: boolean;
      submittedMethod: "cash" | "instapay_qr" | null;
      submittedReference: string | null;
      submittedProofUrl: string | null;
      storeRemitRevisionNote: string | null;
      earliestDueAt: string | null;
    }
  > = {};

  const settlementOrders: CodSettlementOrder[] = codDelivered.map((o) => {
    const fee = typeof o.deliveryFee === "number" ? o.deliveryFee : 35;
    const platformFee = typeof o.platformFee === "number" ? o.platformFee : 0;
    const grossSubtotal = o.subtotal || Math.max(0, o.total - fee - platformFee);
    const total = typeof o.total === "number" ? o.total : grossSubtotal + fee + platformFee;
    const netToRemit = calculateOrderNetStoreRemittance({
      subtotal: grossSubtotal,
      deliveryFee: fee,
      platformFee,
      total,
    });
    const isRemitted = Boolean(o.isRemitted);
    const isPlatformFeeRemitted = Boolean(o.platformFeeRemitted);

    totalCashCollected += total;
    totalRiderFeesEarned += fee;
    totalFoodSubtotalToRemit += netToRemit;
    totalPlatformFeesDue += platformFee;

    if (isRemitted) {
      totalRemitted += netToRemit;
    } else {
      totalPendingRemittance += netToRemit;
    }

    if (isPlatformFeeRemitted) {
      totalPlatformFeesRemitted += platformFee;
    } else {
      totalPlatformFeesPending += platformFee;
    }

    const sId = o.storeId || "mati-store";
    if (!storeMap[sId]) {
      storeMap[sId] = {
        storeId: sId,
        storeName: o.storeName || "Mati Store",
        storeInstapayQrUrl: o.storeInstapayQrUrl ?? null,
        orderCount: 0,
        totalFoodSubtotal: 0,
        remittedAmount: 0,
        pendingAmount: 0,
        pendingOrderIds: [],
        hasSubmittedRemittance: false,
        submittedMethod: null,
        submittedReference: null,
        submittedProofUrl: null,
        storeRemitRevisionNote: null,
        earliestDueAt: null,
      };
    }

    if (!storeMap[sId].storeInstapayQrUrl && o.storeInstapayQrUrl) {
      storeMap[sId].storeInstapayQrUrl = o.storeInstapayQrUrl;
    }
    storeMap[sId].orderCount += 1;
    storeMap[sId].totalFoodSubtotal += netToRemit;
    if (isRemitted) {
      storeMap[sId].remittedAmount += netToRemit;
    } else {
      storeMap[sId].pendingAmount += netToRemit;
      storeMap[sId].pendingOrderIds.push(o.id);
      const deliveredRef = o.deliveredAt || o.updatedAt || o.createdAt;
      const deliveredMs = deliveredRef ? Date.parse(deliveredRef) : NaN;
      if (Number.isFinite(deliveredMs)) {
        const orderDueMs = deliveredMs + 24 * 60 * 60 * 1000;
        const currentEarliestMs = storeMap[sId].earliestDueAt
          ? Date.parse(storeMap[sId].earliestDueAt!)
          : NaN;
        if (!Number.isFinite(currentEarliestMs) || orderDueMs < currentEarliestMs) {
          storeMap[sId].earliestDueAt = new Date(orderDueMs).toISOString();
        }
      }
      if (o.storeRemitSubmittedAt || o.storeRemitMethod) {
        storeMap[sId].hasSubmittedRemittance = true;
        storeMap[sId].submittedMethod = o.storeRemitMethod ?? storeMap[sId].submittedMethod;
        storeMap[sId].submittedReference = o.storeRemitReference ?? storeMap[sId].submittedReference;
        storeMap[sId].submittedProofUrl = o.storeRemitProofUrl ?? storeMap[sId].submittedProofUrl;
      }
      if (o.storeRemitRevisionNote && !storeMap[sId].hasSubmittedRemittance) {
        storeMap[sId].storeRemitRevisionNote = o.storeRemitRevisionNote;
      }
    }

    return {
      orderId: o.id,
      orderNumber: o.orderNumber,
      storeId: sId,
      storeName: o.storeName,
      customerName: o.customerName || "Customer",
      riderName: o.riderName,
      subtotal: netToRemit,
      deliveryFee: fee,
      platformFee,
      platformFeeRemitted: isPlatformFeeRemitted,
      total,
      isRemitted,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
    };
  });

  const byStore: CodStoreSettlementGroup[] = Object.values(storeMap).map((s) => ({
    ...s,
    isFullySettled: s.pendingAmount === 0 && s.orderCount > 0,
  }));

  return {
    totalDeliveredOrders: codDelivered.length,
    totalCashCollected: Number(totalCashCollected.toFixed(2)),
    totalRiderFeesEarned: Number(totalRiderFeesEarned.toFixed(2)),
    totalFoodSubtotalToRemit: Number(totalFoodSubtotalToRemit.toFixed(2)),
    totalRemitted: Number(totalRemitted.toFixed(2)),
    totalPendingRemittance: Number(totalPendingRemittance.toFixed(2)),
    totalPlatformFeesDue: Number(totalPlatformFeesDue.toFixed(2)),
    totalPlatformFeesRemitted: Number(totalPlatformFeesRemitted.toFixed(2)),
    totalPlatformFeesPending: Number(totalPlatformFeesPending.toFixed(2)),
    byStore,
    orders: settlementOrders,
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Confirms remittance of physical COD food cash between courier and merchant.
 * Updates cod_remitted flag, stores the authenticated merchant's UUID in cod_remitted_by,
 * and appends an audit verification note to the order in Supabase.
 */
export async function submitRiderStoreRemittance(
  orderIds: string[],
  method: "cash" | "instapay_qr",
  reference?: string,
  proofUrl?: string
): Promise<number> {
  if (orderIds.length === 0) return 0;
  const client = getSupabaseClient("rider");
  const { data, error } = await (client as any).rpc("rider_submit_store_remittance", {
    p_order_ids: orderIds,
    p_method: method,
    p_reference: reference?.trim() || null,
    p_proof_url: proofUrl?.trim() || null,
  });
  if (error) {
    throw new Error(error.message || "Could not submit store remittance.");
  }
  return Number(data || 0);
}

export async function requestStoreRemitResubmission(
  orderIds: string[],
  reason: string
): Promise<number> {
  if (orderIds.length === 0) return 0;
  const client = getSupabaseClient("merchant");
  const { data, error } = await (client as any).rpc("merchant_request_store_remit_resubmission", {
    p_order_ids: orderIds,
    p_reason: reason.trim(),
  });
  if (error) {
    throw new Error(error.message || "Could not request remittance resubmission.");
  }
  return Number(data || 0);
}

export async function confirmCodRemittance(
  orderId: string,
  confirmedByLabel: string = "Merchant",
  confirmedByUserId?: string | null
): Promise<void> {
  const client = getSupabaseClient("merchant");
  const timestamp = new Date().toLocaleTimeString();
  const now = new Date().toISOString();
  const noteTag = `[COD Remitted: Food cash confirmed by ${confirmedByLabel} at ${timestamp}]`;

  let resolvedUserId: string | null =
    confirmedByUserId && UUID_PATTERN.test(confirmedByUserId) ? confirmedByUserId : null;
  if (!resolvedUserId) {
    try {
      const { data: userData } = await client.auth.getUser();
      if (userData?.user?.id && UUID_PATTERN.test(userData.user.id)) {
        resolvedUserId = userData.user.id;
      }
    } catch {
      // Fallback to null if session user cannot be resolved
    }
  }

  const { data: existing } = await client
    .from("orders")
    .select("notes")
    .eq("id", orderId)
    .single();

  const currentNotes = existing?.notes || "";
  const updatedNotes = currentNotes ? `${currentNotes} ${noteTag}` : noteTag;

  const { error } = await client
    .from("orders")
    .update({
      notes: updatedNotes,
      cod_remitted: true,
      cod_remitted_at: now,
      cod_remitted_by: resolvedUserId,
    } as any)
    .eq("id", orderId);

  if (error) {
    throw new Error(`Failed to confirm COD remittance: ${error.message}`);
  }
}

export const confirmStoreCodRemittance = confirmCodRemittance;

/**
 * Confirms a rider's stacked store remittance across multiple delivered orders at once.
 */
export async function confirmBatchCodRemittance(
  orderIds: string[],
  confirmedByLabel: string = "Merchant",
  confirmedByUserId?: string | null
): Promise<void> {
  for (const orderId of orderIds) {
    await confirmCodRemittance(orderId, confirmedByLabel, confirmedByUserId);
  }
}

export interface StoreRemittanceReport {
  id: string;
  orderId: string;
  status: "pending" | "resolved" | "dismissed";
  reason: string;
  createdAt: string;
}

/**
 * Fetches existing rider cash remittance reports for a store.
 */
export async function fetchStoreRemittanceReports(
  storeId: string
): Promise<StoreRemittanceReport[]> {
  try {
    const client = getSupabaseClient("merchant");
    const { data, error } = await (client.from("rider_remittance_reports") as any)
      .select("id, order_id, status, reason, created_at")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false });

    if (error || !Array.isArray(data)) return [];
    return data.map((row: any) => ({
      id: row.id,
      orderId: row.order_id,
      status: row.status,
      reason: row.reason,
      createdAt: row.created_at,
    }));
  } catch {
    return [];
  }
}

/**
 * Store Admin reports a rider for failing to remit COD food cash >= 24 hours after delivery.
 */
export async function submitRiderRemittanceReport(
  orderId: string,
  reason: string,
  details?: string
): Promise<void> {
  const client = getSupabaseClient("merchant");
  const { error } = await client.rpc("submit_rider_remittance_report", {
    p_order_id: orderId,
    p_reason: reason,
    p_details: details || undefined,
  });

  if (error) {
    throw new Error(error.message || "Failed to submit rider cash report.");
  }
}


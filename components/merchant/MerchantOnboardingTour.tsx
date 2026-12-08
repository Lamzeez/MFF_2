import React from "react";
import {
  Modal,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";

export interface TourTargetRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MerchantTourStep {
  key: string;
  title: string;
  description: string;
  placement?: "bottom" | "top" | "right";
}

export const MERCHANT_TOUR_STEPS: readonly MerchantTourStep[] = [
  {
    key: "planBadge",
    title: "Basic Plan (2-Month Free Trial)",
    description:
      "Your store starts on the Basic Plan with a 2-month free trial. It includes your public store listing, Menu Manager, Live Kitchen Queue, Table Bookings, and Revenue tracking.",
    placement: "bottom",
  },
  {
    key: "openToggle",
    title: "Open / Closed Store Toggle",
    description:
      "Switch your store to Open when you're ready to accept customer orders, or Closed when your kitchen is offline.",
    placement: "bottom",
  },
  {
    key: "manageMenu",
    title: "Manage Menu",
    description:
      "Add your dishes, upload food photos, set prices, and toggle item availability anytime from Menu Manager.",
    placement: "bottom",
  },
  {
    key: "notifications",
    title: "Store Notifications",
    description:
      "Stay updated with real-time alerts for new incoming orders, table reservation requests, and store updates.",
    placement: "bottom",
  },
  {
    key: "kpiCards",
    title: "Daily Store Summary",
    description:
      "Track Today's Sales, Active Orders, Table Bookings, Store Rating, and Menu Availability at a glance.",
    placement: "bottom",
  },
  {
    key: "kitchenQueue",
    title: "Live Kitchen Queue",
    description:
      "Incoming customer orders appear here in real time. Accept orders, update preparation status, and track handoff.",
    placement: "top",
  },
  {
    key: "tableBookings",
    title: "Table Bookings",
    description:
      "Review incoming dine-in reservation requests and confirm or decline slots for your customers.",
    placement: "top",
  },
] as const;

interface MerchantOnboardingTourProps {
  visible: boolean;
  storeName: string;
  planLabel?: string;
  isBasicTrial?: boolean;
  stepIndex: number; // -1 = Welcome modal, 0..N-1 = spotlight steps
  targetRect: TourTargetRect | null;
  onStartTour: () => void;
  onNext: () => void;
  onPrev: () => void;
  onFinish: () => void;
}

export function MerchantOnboardingTour({
  visible,
  storeName,
  planLabel = "Basic Plan (2-Month Free Trial)",
  isBasicTrial = true,
  stepIndex,
  targetRect,
  onStartTour,
  onNext,
  onPrev,
  onFinish,
}: MerchantOnboardingTourProps) {
  const { width: winWidth, height: winHeight } = useWindowDimensions();

  if (!visible) return null;

  // Welcome Modal (Step -1)
  if (stepIndex < 0) {
    return (
      <Modal
        visible={visible}
        transparent
        animationType="fade"
        onRequestClose={onFinish}
        statusBarTranslucent
      >
        <View
          style={{ backgroundColor: "rgba(15, 23, 42, 0.62)" }}
          className="flex-1 items-center justify-center p-5"
        >
          <View className="bg-white rounded-2xl w-full max-w-md p-6 border border-gray-200 shadow-2xl">
            <View className="w-12 h-12 rounded-2xl bg-orange-50 border border-orange-200 items-center justify-center mb-4">
              <Ionicons name="sparkles-outline" size={24} color="#EA5410" />
            </View>

            <Text className="text-xl font-bold text-gray-900">
              Welcome to Mati FoodFinder{storeName ? `, ${storeName}` : ""}!
            </Text>
            <Text className="text-xs text-gray-600 mt-1.5 leading-relaxed">
              Your store application has been approved and your merchant portal is ready. Here is what you get with your{" "}
              <Text className="font-bold text-gray-900">{planLabel}</Text>:
            </Text>

            <View className="mt-4 bg-gray-50 border border-gray-200/80 rounded-xl p-3.5 gap-2.5">
              {[
                {
                  icon: "restaurant-outline" as const,
                  title: "Menu Manager",
                  desc: "Add dishes, prices, photos, and toggle availability.",
                },
                {
                  icon: "receipt-outline" as const,
                  title: "Live Kitchen Queue & Bookings",
                  desc: "Accept and track customer orders & table reservations.",
                },
                {
                  icon: "cash-outline" as const,
                  title: "Revenue & Store Profile",
                  desc: "Monitor sales, update hours, and opt in/out of promo vouchers.",
                },
                {
                  icon: "card-outline" as const,
                  title: "Billing & Plans",
                  desc: isBasicTrial
                    ? "Track your Free Trial and upgrade anytime for Foodie Community access."
                    : "Manage your active subscription plan, invoices, and renewals.",
                },
              ].map((item) => (
                <View key={item.title} className="flex-row items-start gap-2.5">
                  <View className="w-6 h-6 rounded-md bg-orange-100/80 items-center justify-center mt-0.5 shrink-0">
                    <Ionicons name={item.icon} size={13} color="#EA5410" />
                  </View>
                  <View className="flex-1">
                    <Text className="text-xs font-bold text-gray-900">{item.title}</Text>
                    <Text className="text-[11px] text-gray-500 leading-4">{item.desc}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View className="flex-row items-center justify-end gap-2.5 mt-5">
              <Pressable
                onPress={onFinish}
                className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white hover:bg-gray-100 cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-700">Skip Tour</Text>
              </Pressable>
              <Pressable
                onPress={onStartTour}
                className="px-4 py-2.5 rounded-xl bg-[#EA5410] hover:bg-[#D04508] flex-row items-center gap-1.5 cursor-pointer"
              >
                <Text className="text-xs font-bold text-white">Start Guided Tour</Text>
                <Ionicons name="arrow-forward" size={14} color="white" />
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  const step = MERCHANT_TOUR_STEPS[stepIndex] || MERCHANT_TOUR_STEPS[0];
  const isLastStep = stepIndex === MERCHANT_TOUR_STEPS.length - 1;
  const pad = 6;
  const rect = targetRect
    ? {
        x: Math.max(0, targetRect.x - pad),
        y: Math.max(0, targetRect.y - pad),
        width: targetRect.width + pad * 2,
        height: targetRect.height + pad * 2,
      }
    : null;

  const cardWidth = Math.min(340, winWidth - 24);
  const placeAbove =
    rect &&
    (step.placement === "top" || rect.y + rect.height + 210 > winHeight) &&
    rect.y > 190;

  const cardLeft = rect
    ? Math.max(12, Math.min(winWidth - cardWidth - 12, rect.x + rect.width / 2 - cardWidth / 2))
    : Math.max(12, (winWidth - cardWidth) / 2);

  const cardTop = rect
    ? placeAbove
      ? Math.max(12, rect.y - 185)
      : Math.min(winHeight - 190, rect.y + rect.height + 14)
    : Math.max(24, (winHeight - 180) / 2);

  const arrowLeft = rect
    ? Math.max(18, Math.min(cardWidth - 30, rect.x + rect.width / 2 - cardLeft - 7))
    : cardWidth / 2 - 7;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onFinish}
      statusBarTranslucent
    >
      <View className="flex-1" style={{ position: "relative" }}>
        {rect ? (
          <>
            {/* Top dim */}
            <View
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: rect.y,
                backgroundColor: "rgba(15, 23, 42, 0.58)",
              }}
            />
            {/* Bottom dim */}
            <View
              style={{
                position: "absolute",
                top: rect.y + rect.height,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: "rgba(15, 23, 42, 0.58)",
              }}
            />
            {/* Left dim */}
            <View
              style={{
                position: "absolute",
                top: rect.y,
                left: 0,
                width: rect.x,
                height: rect.height,
                backgroundColor: "rgba(15, 23, 42, 0.58)",
              }}
            />
            {/* Right dim */}
            <View
              style={{
                position: "absolute",
                top: rect.y,
                left: rect.x + rect.width,
                right: 0,
                height: rect.height,
                backgroundColor: "rgba(15, 23, 42, 0.58)",
              }}
            />
            {/* Highlighted ring — clicking advances to next step */}
            <Pressable
              onPress={isLastStep ? onFinish : onNext}
              style={{
                position: "absolute",
                top: rect.y,
                left: rect.x,
                width: rect.width,
                height: rect.height,
                borderRadius: 12,
                borderWidth: 2,
                borderColor: "#EA5410",
                ...(Platform.OS === "web"
                  ? ({ boxShadow: "0 0 0 4px rgba(234, 84, 16, 0.22)" } as any)
                  : {}),
              }}
            />
          </>
        ) : (
          <View
            style={{
              ...({ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }),
              backgroundColor: "rgba(15, 23, 42, 0.58)",
            }}
          />
        )}

        {/* Floating Tooltip Card with Arrow */}
        <View
          style={{
            position: "absolute",
            top: cardTop,
            left: cardLeft,
            width: cardWidth,
          }}
          className="bg-white rounded-2xl p-4 border border-gray-200 shadow-2xl"
        >
          {rect && !placeAbove && (
            <View
              style={{
                position: "absolute",
                top: -8,
                left: arrowLeft,
                width: 0,
                height: 0,
                borderLeftWidth: 8,
                borderRightWidth: 8,
                borderBottomWidth: 8,
                borderLeftColor: "transparent",
                borderRightColor: "transparent",
                borderBottomColor: "#FFFFFF",
              }}
            />
          )}

          {rect && placeAbove && (
            <View
              style={{
                position: "absolute",
                bottom: -8,
                left: arrowLeft,
                width: 0,
                height: 0,
                borderLeftWidth: 8,
                borderRightWidth: 8,
                borderTopWidth: 8,
                borderLeftColor: "transparent",
                borderRightColor: "transparent",
                borderTopColor: "#FFFFFF",
              }}
            />
          )}

          <View className="flex-row items-center justify-between mb-1.5">
            <Text className="text-[10px] font-bold uppercase tracking-wider text-[#EA5410]">
              Step {stepIndex + 1} of {MERCHANT_TOUR_STEPS.length}
            </Text>
            <Pressable onPress={onFinish} className="cursor-pointer">
              <Text className="text-[11px] font-semibold text-gray-400 hover:text-gray-600">
                Skip
              </Text>
            </Pressable>
          </View>

          <Text className="text-sm font-bold text-gray-900 mb-1">
            {step.key === "planBadge" ? planLabel : step.title}
          </Text>
          <Text className="text-xs text-gray-600 leading-relaxed mb-3.5">
            {step.key === "planBadge" && !isBasicTrial
              ? `Your store is active on the ${planLabel}. It includes your public store listing, Menu Manager, Live Kitchen Queue, Table Bookings, and Revenue tracking.`
              : step.description}
          </Text>

          <View className="flex-row items-center justify-between">
            <Pressable
              onPress={onPrev}
              disabled={stepIndex === 0}
              className={`px-3 py-1.5 rounded-lg border border-gray-200 ${
                stepIndex === 0 ? "opacity-40" : "hover:bg-gray-100 cursor-pointer"
              }`}
            >
              <Text className="text-[11px] font-semibold text-gray-700">Back</Text>
            </Pressable>

            <Pressable
              onPress={isLastStep ? onFinish : onNext}
              className="px-3.5 py-1.5 rounded-lg bg-[#EA5410] hover:bg-[#D04508] flex-row items-center gap-1 cursor-pointer"
            >
              <Text className="text-[11px] font-bold text-white">
                {isLastStep ? "Finish Tour" : "Next"}
              </Text>
              {!isLastStep && <Ionicons name="arrow-forward" size={12} color="white" />}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

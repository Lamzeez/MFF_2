import React from "react";
import { Text } from "react-native";
import {
  GuidedOnboardingTour,
  type GuidedTourHighlight,
  type GuidedTourStep,
  type TourTargetRect,
} from "../ui/GuidedOnboardingTour";

export type { TourTargetRect };
export type MerchantTourStep = GuidedTourStep;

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
      "Track Today's Sales, Pending Store Remittance, Active Orders, Table Bookings, Store Rating, and Menu Availability at a glance.",
    placement: "bottom",
  },
  {
    key: "kitchenQueue",
    title: "Live Kitchen Queue",
    description:
      "Incoming orders appear here with itemized Service Fees on receipts. Once accepted, the order is locked for kitchen prep—neither store nor customer can cancel it.",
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
  const highlights: readonly GuidedTourHighlight[] = [
    {
      icon: "restaurant-outline",
      title: "Menu Manager",
      desc: "Add dishes, prices, photos, and toggle availability.",
    },
    {
      icon: "receipt-outline",
      title: "Live Kitchen Queue & Bookings",
      desc: "Accept orders (locked once accepted), track handoff, and manage table bookings.",
    },
    {
      icon: "cash-outline",
      title: "Revenue, Settlement & Store QR",
      desc: "Upload your Store InstaPay QR, review driver remittances & receipt screenshots, Confirm & Clear, or Request Resubmission.",
    },
    {
      icon: "card-outline",
      title: "Billing & Plans",
      desc: isBasicTrial
        ? "Track your Free Trial and upgrade anytime for Foodie Community access."
        : "Manage your active subscription plan, invoices, and renewals.",
    },
  ];

  const steps = MERCHANT_TOUR_STEPS.map((step) =>
    step.key === "planBadge"
      ? {
          ...step,
          title: planLabel,
          description: !isBasicTrial
            ? `Your store is active on the ${planLabel}. It includes your public store listing, Menu Manager, Live Kitchen Queue, Table Bookings, and Revenue tracking.`
            : step.description,
        }
      : step
  );

  return (
    <GuidedOnboardingTour
      visible={visible}
      welcomeTitle={`Welcome to Mati FoodFinder${storeName ? `, ${storeName}` : ""}!`}
      welcomeSubtitle={
        <>
          Your store application has been approved and your merchant portal is ready. Here is what you get with your{" "}
          <Text className="font-bold text-gray-900">{planLabel}</Text>:
        </>
      }
      highlights={highlights}
      steps={steps}
      stepIndex={stepIndex}
      targetRect={targetRect}
      onStartTour={onStartTour}
      onNext={onNext}
      onPrev={onPrev}
      onFinish={onFinish}
    />
  );
}

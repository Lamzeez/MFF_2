import React from "react";
import { Text } from "react-native";

export type DriverTabKey = "deliveries" | "orders" | "earnings" | "profile";

export const DRIVER_PAGE_INTRO = "Deliver local meals across Mati.";

const DRIVER_TAB_INTROS: Record<DriverTabKey, string> = {
  deliveries: DRIVER_PAGE_INTRO,
  orders: "View active and past deliveries.",
  earnings: "Track earnings and due remittances.",
  profile: "Manage your profile and InstaPay QR.",
};

export function DriverPageIntro({
  activeTab = "deliveries",
  className = "",
}: {
  activeTab?: DriverTabKey;
  className?: string;
}) {
  return (
    <Text className={`text-xs font-semibold text-[#EA5410] ${className}`}>
      {DRIVER_TAB_INTROS[activeTab] || DRIVER_PAGE_INTRO}
    </Text>
  );
}

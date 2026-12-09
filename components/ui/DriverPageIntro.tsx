import React from "react";
import { Text } from "react-native";

export const DRIVER_PAGE_INTRO = "Deliver local meals across Mati.";

export function DriverPageIntro({ className = "" }: { className?: string }) {
  return (
    <Text className={`text-xs font-semibold text-[#EA5410] ${className}`}>
      {DRIVER_PAGE_INTRO}
    </Text>
  );
}

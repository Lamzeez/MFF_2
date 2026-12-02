import React, { useState, useMemo, useEffect } from "react";
import {
  ActivityIndicator,
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { RestaurantProfile } from "../../types/restaurant";
import { BottomSheetModal } from "../ui/BottomSheetModal";
import { FieldValidationRow } from "../auth/FieldValidationRow";
import { usePrompt } from "../../context/PromptContext";
import {
  type CommunityStoreSearchOption,
  searchCommunityStores,
} from "../../lib/community-validation";
import {
  generateUpcomingReservationDates,
  generateAvailableTimeSlots,
  parseOperatingWindow,
} from "../../lib/reservation-dates";

interface ReservationSheetProps {
  visible: boolean;
  onClose: () => void;
  initialRestaurant: string;
  restaurants: Record<string, RestaurantProfile>;
  onConfirmReservation: (reservationData: {
    restaurantName: string;
    partySize: number;
    date: string;
    time: string;
    seatingPreference: string;
    specialNotes: string;
  }) => Promise<boolean | void> | boolean | void;
}

export function ReservationSheet({
  visible,
  onClose,
  initialRestaurant,
  restaurants,
  onConfirmReservation,
}: ReservationSheetProps) {
  const { showError } = usePrompt();
  const [selectedResto, setSelectedResto] = useState(initialRestaurant);
  const [storeQuery, setStoreQuery] = useState(initialRestaurant);
  const [showStoreDropdown, setShowStoreDropdown] = useState(false);
  const [partySize, setPartySize] = useState(2);
  // 14-day (2 weeks) advance reservation horizon
  const dateOptions = useMemo(() => generateUpcomingReservationDates(14), []);
  const [selectedDateIso, setSelectedDateIso] = useState<string>(() => dateOptions[0]?.iso || "");
  const [time, setTime] = useState("");
  const [notes, setNotes] = useState("");

  // Dropdown expansion states
  const [showDateDropdown, setShowDateDropdown] = useState(false);
  const [showTimeDropdown, setShowTimeDropdown] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (visible) {
      const resolved = initialRestaurant || Object.keys(restaurants)[0] || "";
      setSelectedResto(resolved);
      setStoreQuery(resolved);
      setShowStoreDropdown(false);
      setShowDateDropdown(false);
      setShowTimeDropdown(false);
    }
  }, [visible, initialRestaurant, restaurants]);

  const storeSearchOptions = useMemo<CommunityStoreSearchOption[]>(
    () =>
      Object.values(restaurants).map((r) => ({
        id: r.id || r.name,
        name: r.name,
        category: r.category,
        barangay: r.address,
      })),
    [restaurants]
  );

  const { results: filteredStores, totalMatches } = useMemo(
    () => searchCommunityStores(storeSearchOptions, storeQuery, 20),
    [storeSearchOptions, storeQuery]
  );

  const activeResto =
    restaurants[selectedResto] ||
    Object.values(restaurants).find(
      (r) => r.name.toLowerCase().trim() === selectedResto.toLowerCase().trim()
    );
  const selectedDateOption = dateOptions.find((d) => d.iso === selectedDateIso) || dateOptions[0];
  const multipleRestos = Object.keys(restaurants).length > 1;

  // Compute Today's ISO date string
  const todayIso = useMemo(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }, []);

  const isToday = selectedDateIso === todayIso;

  // Operating window and dynamic time slots based on store hours and selected date
  const operatingWindow = useMemo(() => {
    return parseOperatingWindow(activeResto?.hours);
  }, [activeResto?.hours]);

  const availableTimeSlots = useMemo(() => {
    return generateAvailableTimeSlots(activeResto?.hours, isToday, new Date(), 15);
  }, [activeResto?.hours, isToday]);

  // Synchronize time selection when date or operating hours change
  useEffect(() => {
    if (availableTimeSlots.length > 0) {
      if (!time || !availableTimeSlots.includes(time)) {
        setTime(availableTimeSlots[0]);
      }
    } else {
      setTime("");
    }
  }, [availableTimeSlots, time]);

  const displayDate = useMemo(() => {
    if (!selectedDateOption) return "";
    if (selectedDateOption.label === "Today" || selectedDateOption.label === "Tomorrow") {
      return `${selectedDateOption.label} (${selectedDateOption.dayNum})`;
    }
    return selectedDateOption.label;
  }, [selectedDateOption]);

  const hasAvailableTimes = availableTimeSlots.length > 0;
  const reservationsDisabled = activeResto?.reservationsEnabled === false;
  const noTablesAvailable =
    typeof activeResto?.availableTables === "number" && activeResto.availableTables <= 0;
  const storeError = !activeResto
    ? "Please select a registered restaurant."
    : reservationsDisabled
      ? "This restaurant is not currently accepting table reservations."
      : noTablesAvailable
        ? "All tables are currently booked at this restaurant."
        : undefined;
  const timeError = !hasAvailableTimes || !time ? "Please pick an available dining time." : undefined;
  const isFormValid = Boolean(
    activeResto &&
      !reservationsDisabled &&
      !noTablesAvailable &&
      partySize >= 1 &&
      partySize <= 25 &&
      selectedDateOption &&
      hasAvailableTimes &&
      time
  );

  const handleSubmit = async (handleDismiss: () => void) => {
    if (isSubmitting) return;
    if (!activeResto) {
      showError("Restaurant Required", "Please select a registered restaurant to reserve a table.");
      return;
    }
    if (reservationsDisabled) {
      showError(
        "Reservations Unavailable",
        `${activeResto.name} is not currently accepting online table bookings.`
      );
      return;
    }
    if (noTablesAvailable) {
      showError(
        "No Tables Available",
        `All dining tables at ${activeResto.name} are currently booked.`
      );
      return;
    }
    if (!hasAvailableTimes || !time) {
      showError("Time Slot Required", "Please select an available date and dining time.");
      return;
    }

    setIsSubmitting(true);
    try {
      const outcome = await onConfirmReservation({
        restaurantName: activeResto.name,
        partySize,
        date: selectedDateOption.iso,
        time,
        seatingPreference: "Standard Dining",
        specialNotes: notes.trim(),
      });
      if (outcome !== false) {
        handleDismiss();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <BottomSheetModal visible={visible} onClose={onClose} heightPercent={0.86}>
      {({ handleDismiss }) => (
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          className="flex-1 bg-white p-4 flex-col"
        >
          {/* Visual Drag Handle */}
          <View className="w-10 h-1 rounded-full bg-gray-200 self-center mb-2.5" />

          {/* Header */}
          <View className="flex-row justify-between items-center pb-3 border-b border-gray-100">
            <View className="flex-1 mr-2 min-w-0">
              <Text className="text-[11px] font-bold text-[#EA5410]">
                Table Reservation
              </Text>
              <Text className="text-base font-black text-gray-900 mt-0.5" numberOfLines={1}>
                {activeResto?.name || "Select a Restaurant"}
              </Text>
              <Text className="text-[11px] text-gray-500 font-medium mt-0.5">
                Hours: {operatingWindow.formattedHours}
                {typeof activeResto?.availableTables === "number"
                  ? ` · ${activeResto.availableTables} ${
                      activeResto.availableTables === 1 ? "available table" : "available tables"
                    }`
                  : ""}
              </Text>
            </View>

            <Pressable
              onPress={handleDismiss}
              accessibilityRole="button"
              accessibilityLabel="Close reservation sheet"
              className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 items-center justify-center cursor-pointer"
            >
              <Ionicons name="close" size={17} color="#374151" />
            </Pressable>
          </View>

          <ScrollView
            className="flex-1 mt-3"
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 16 }}
          >
            {/* 1. Scalable Restaurant Autofill Selector (when browsing multiple stores) */}
            {multipleRestos && (
              <View className="mb-3.5" style={{ zIndex: showStoreDropdown ? 40 : 1 }}>
                <Text className="text-xs font-bold text-gray-700 mb-1.5">
                  Restaurant *
                </Text>
                <View
                  className={`flex-row items-center bg-gray-50 border rounded-xl px-3 py-2.5 ${
                    showStoreDropdown
                      ? "border-[#EA5410] bg-white"
                      : storeError
                      ? "border-red-300"
                      : "border-gray-200"
                  }`}
                >
                  <Ionicons
                    name="storefront-outline"
                    size={15}
                    color={showStoreDropdown ? "#EA5410" : "#6B7280"}
                  />
                  <TextInput
                    accessibilityLabel="Search restaurant for reservation"
                    value={storeQuery}
                    onChangeText={(text) => {
                      setStoreQuery(text);
                      setShowStoreDropdown(true);
                      const exact = Object.values(restaurants).find(
                        (r) => r.name.toLowerCase().trim() === text.trim().toLowerCase()
                      );
                      setSelectedResto(exact ? exact.name : "");
                    }}
                    onFocus={() => {
                      setShowStoreDropdown(true);
                      setShowDateDropdown(false);
                      setShowTimeDropdown(false);
                    }}
                    placeholder="Search Mati restaurant..."
                    placeholderTextColor="#9CA3AF"
                    className="flex-1 ml-2 text-xs font-medium text-gray-900"
                  />
                  {storeQuery.length > 0 && (
                    <Pressable
                      onPress={() => {
                        setStoreQuery("");
                        setSelectedResto("");
                        setShowStoreDropdown(true);
                      }}
                      hitSlop={8}
                      className="p-0.5 cursor-pointer"
                    >
                      <Ionicons name="close-circle" size={15} color="#9CA3AF" />
                    </Pressable>
                  )}
                  <Pressable
                    onPress={() => setShowStoreDropdown((prev) => !prev)}
                    hitSlop={8}
                    className="p-0.5 ml-0.5 cursor-pointer"
                  >
                    <Ionicons
                      name={showStoreDropdown ? "chevron-up" : "chevron-down"}
                      size={15}
                      color="#6B7280"
                    />
                  </Pressable>
                </View>

                {showStoreDropdown && (
                  <View className="mt-1.5 bg-white border border-gray-200 rounded-xl overflow-hidden">
                    <View className="px-3 py-1.5 bg-gray-50 border-b border-gray-100 flex-row items-center justify-between">
                      <Text className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                        {totalMatches > filteredStores.length
                          ? `Showing ${filteredStores.length} of ${totalMatches} stores`
                          : `Restaurants (${totalMatches})`}
                      </Text>
                      <Text className="text-[10px] font-semibold text-[#EA5410]">
                        Select store
                      </Text>
                    </View>
                    <ScrollView
                      nestedScrollEnabled
                      keyboardShouldPersistTaps="always"
                      style={{ maxHeight: 160 }}
                    >
                      {filteredStores.length > 0 ? (
                        filteredStores.map((store) => {
                          const isSelected = activeResto?.name === store.name;
                          return (
                            <Pressable
                              key={store.id}
                              onPress={() => {
                                setSelectedResto(store.name);
                                setStoreQuery(store.name);
                                setShowStoreDropdown(false);
                              }}
                              className={`flex-row items-center justify-between px-3 py-2.5 border-b border-gray-50 cursor-pointer ${
                                isSelected ? "bg-orange-50/70" : "hover:bg-gray-50"
                              }`}
                            >
                              <View className="flex-1 min-w-0 pr-2">
                                <Text
                                  className={`text-xs ${
                                    isSelected
                                      ? "font-bold text-[#EA5410]"
                                      : "font-semibold text-gray-900"
                                  }`}
                                  numberOfLines={1}
                                >
                                  {store.name}
                                </Text>
                                {store.category ? (
                                  <Text className="text-[10px] text-gray-500" numberOfLines={1}>
                                    {store.category}
                                  </Text>
                                ) : null}
                              </View>
                              {isSelected && (
                                <Ionicons name="checkmark" size={15} color="#EA5410" />
                              )}
                            </Pressable>
                          );
                        })
                      ) : (
                        <View className="p-3.5 items-center">
                          <Text className="text-xs text-gray-500">No matching restaurant found</Text>
                        </View>
                      )}
                    </ScrollView>
                  </View>
                )}

                <FieldValidationRow
                  error={storeError}
                  showError={Boolean(storeError)}
                  showValid={false}
                />
              </View>
            )}

            {/* 2. Party Size (Guests) Stepper */}
            <View className="flex-row items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded-xl mb-3.5">
              <View>
                <Text className="text-xs font-bold text-gray-800">Party Size (Guests) *</Text>
                <Text className="text-[11px] text-gray-500">
                  {partySize} {partySize === 1 ? "person" : "people"}
                </Text>
              </View>

              <View className="flex-row items-center bg-white border border-gray-200 rounded-lg p-0.5">
                <Pressable
                  onPress={() => setPartySize(Math.max(1, partySize - 1))}
                  disabled={partySize <= 1}
                  accessibilityRole="button"
                  accessibilityLabel="Decrease guest count"
                  className={`w-7 h-7 rounded items-center justify-center cursor-pointer ${
                    partySize <= 1 ? "opacity-30" : "active:bg-gray-100"
                  }`}
                >
                  <Ionicons name="remove" size={16} color="#374151" />
                </Pressable>

                <TextInput
                  value={String(partySize)}
                  onChangeText={(val) => {
                    const num = parseInt(val.replace(/[^0-9]/g, ""), 10);
                    if (!isNaN(num)) setPartySize(Math.min(25, Math.max(1, num)));
                    else if (val === "") setPartySize(1);
                  }}
                  keyboardType="number-pad"
                  className="w-10 text-center text-sm font-bold text-gray-900"
                  maxLength={2}
                />

                <Pressable
                  onPress={() => setPartySize(Math.min(25, partySize + 1))}
                  disabled={partySize >= 25}
                  accessibilityRole="button"
                  accessibilityLabel="Increase guest count"
                  className={`w-7 h-7 rounded items-center justify-center bg-[#EA5410] cursor-pointer ${
                    partySize >= 25 ? "opacity-30" : "active:opacity-90"
                  }`}
                >
                  <Ionicons name="add" size={16} color="white" />
                </Pressable>
              </View>
            </View>

            {/* 3. Reservation Date Dropdown (14-day horizon) */}
            <View className="mb-3.5">
              <Text className="text-xs font-bold text-gray-700 mb-1.5">Reservation Date *</Text>
              <Pressable
                onPress={() => {
                  setShowDateDropdown(!showDateDropdown);
                  setShowStoreDropdown(false);
                  if (showTimeDropdown) setShowTimeDropdown(false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Select reservation date"
                className={`flex-row items-center justify-between p-3 bg-gray-50 border rounded-xl cursor-pointer ${
                  showDateDropdown ? "border-[#EA5410] bg-white" : "border-gray-200"
                }`}
              >
                <View className="flex-row items-center gap-2">
                  <Ionicons name="calendar-outline" size={15} color="#EA5410" />
                  <Text className="text-xs font-bold text-gray-900">{displayDate}</Text>
                </View>
                <Ionicons
                  name={showDateDropdown ? "chevron-up" : "chevron-down"}
                  size={15}
                  color="#6B7280"
                />
              </Pressable>

              {showDateDropdown && (
                <View className="mt-1.5 border border-gray-200 rounded-xl bg-white overflow-hidden">
                  <ScrollView
                    nestedScrollEnabled
                    style={{ maxHeight: 180 }}
                    showsVerticalScrollIndicator={true}
                  >
                    {dateOptions.map((opt) => {
                      const isSelected = selectedDateIso === opt.iso;
                      const optLabel =
                        opt.label === "Today" || opt.label === "Tomorrow"
                          ? `${opt.label} (${opt.dayNum})`
                          : opt.label;

                      return (
                        <Pressable
                          key={opt.iso}
                          onPress={() => {
                            setSelectedDateIso(opt.iso);
                            setShowDateDropdown(false);
                          }}
                          className={`flex-row items-center justify-between px-3 py-2.5 border-b border-gray-50 cursor-pointer ${
                            isSelected ? "bg-orange-50/70" : "hover:bg-gray-50"
                          }`}
                        >
                          <Text
                            className={`text-xs ${
                              isSelected ? "font-bold text-[#EA5410]" : "text-gray-800 font-medium"
                            }`}
                          >
                            {optLabel}
                          </Text>
                          {isSelected && <Ionicons name="checkmark" size={15} color="#EA5410" />}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}
            </View>

            {/* 4. Dining Time Dropdown */}
            <View className="mb-3.5">
              <Text className="text-xs font-bold text-gray-700 mb-1.5">
                Dining Time * {isToday ? "(Remaining Today)" : "(Store Hours)"}
              </Text>
              <Pressable
                onPress={() => {
                  if (!hasAvailableTimes) return;
                  setShowTimeDropdown(!showTimeDropdown);
                  setShowStoreDropdown(false);
                  if (showDateDropdown) setShowDateDropdown(false);
                }}
                disabled={!hasAvailableTimes}
                accessibilityRole="button"
                accessibilityLabel="Select dining time"
                className={`flex-row items-center justify-between p-3 border rounded-xl ${
                  !hasAvailableTimes
                    ? "bg-gray-100 border-gray-200 opacity-70"
                    : showTimeDropdown
                    ? "border-[#EA5410] bg-white cursor-pointer"
                    : "bg-gray-50 border-gray-200 cursor-pointer"
                }`}
              >
                <View className="flex-row items-center gap-2">
                  <Ionicons
                    name="time-outline"
                    size={15}
                    color={hasAvailableTimes ? "#EA5410" : "#9CA3AF"}
                  />
                  <Text
                    className={`text-xs font-bold ${
                      hasAvailableTimes ? "text-gray-900" : "text-gray-500"
                    }`}
                  >
                    {hasAvailableTimes ? time : "No booking slots available today"}
                  </Text>
                </View>
                {hasAvailableTimes && (
                  <Ionicons
                    name={showTimeDropdown ? "chevron-up" : "chevron-down"}
                    size={15}
                    color="#6B7280"
                  />
                )}
              </Pressable>

              {!hasAvailableTimes && isToday && (
                <FieldValidationRow
                  error="Same-day slots are closed for today. Select tomorrow or another date."
                  showError={true}
                  showValid={false}
                />
              )}

              {showTimeDropdown && hasAvailableTimes && (
                <View className="mt-1.5 border border-gray-200 rounded-xl bg-white overflow-hidden">
                  <ScrollView
                    nestedScrollEnabled
                    style={{ maxHeight: 180 }}
                    showsVerticalScrollIndicator={true}
                  >
                    {availableTimeSlots.map((t) => {
                      const isSelected = time === t;
                      return (
                        <Pressable
                          key={t}
                          onPress={() => {
                            setTime(t);
                            setShowTimeDropdown(false);
                          }}
                          className={`flex-row items-center justify-between px-3 py-2.5 border-b border-gray-50 cursor-pointer ${
                            isSelected ? "bg-orange-50/70" : "hover:bg-gray-50"
                          }`}
                        >
                          <Text
                            className={`text-xs ${
                              isSelected ? "font-bold text-[#EA5410]" : "text-gray-800 font-medium"
                            }`}
                          >
                            {t}
                          </Text>
                          {isSelected && <Ionicons name="checkmark" size={15} color="#EA5410" />}
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>
              )}
            </View>

            {/* 5. Special Requests (Optional) */}
            <View className="mb-3.5">
              <View className="flex-row items-center justify-between mb-1.5">
                <Text className="text-xs font-bold text-gray-700">
                  Special Requests (Optional)
                </Text>
                <Text className="text-[11px] text-gray-400">{notes.trim().length}/120</Text>
              </View>
              <TextInput
                placeholder="e.g. High chair needed, celebrating birthday..."
                value={notes}
                onChangeText={setNotes}
                maxLength={120}
                className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5 text-xs text-gray-900 font-medium"
                placeholderTextColor="#9CA3AF"
              />
            </View>

            {/* 6. Clean Table Holding & No-Show Policy Notice */}
            <View className="bg-gray-50 border border-gray-200 rounded-xl p-3 mb-4 flex-row items-start gap-2.5">
              <Ionicons
                name="shield-checkmark-outline"
                size={16}
                color="#4B5563"
                style={{ marginTop: 1 }}
              />
              <View className="flex-1">
                <Text className="text-xs font-bold text-gray-900">
                  Table Holding & No-Show Policy
                </Text>
                <Text className="text-[11px] text-gray-600 leading-4 mt-0.5">
                  Requests are pending until confirmed by the restaurant. Confirmed tables are held for 15 minutes past your booking time; 2 no-shows restrict booking privileges.
                </Text>
              </View>
            </View>

            {/* 7. Submit Reservation Request CTA (grayed out unless valid) */}
            <Pressable
              onPress={() => void handleSubmit(handleDismiss)}
              disabled={isSubmitting}
              accessibilityRole="button"
              accessibilityState={{ disabled: !isFormValid || isSubmitting }}
              className={`py-3 rounded-xl flex-row items-center justify-center gap-2 mb-2 ${
                isFormValid && !isSubmitting
                  ? "bg-[#EA5410] hover:bg-[#D04508] active:opacity-95 cursor-pointer"
                  : "bg-gray-300 cursor-pointer"
              }`}
              style={{ opacity: isFormValid && !isSubmitting ? 1 : 0.7 }}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="white" />
              ) : (
                <Ionicons name="calendar-outline" size={16} color="white" />
              )}
              <View className="items-center">
                <Text className="text-white font-bold text-xs">
                  {isSubmitting
                    ? "Submitting Request..."
                    : isFormValid
                      ? "Request Table Reservation"
                      : storeError
                        ? "Booking Unavailable"
                        : timeError
                          ? "Select Another Date"
                          : "Complete Required Details"}
                </Text>
                {isFormValid && !isSubmitting && (
                  <Text className="text-white/85 text-[10px] font-medium">
                    {partySize} {partySize === 1 ? "Guest" : "Guests"} · {displayDate} at {time}
                  </Text>
                )}
              </View>
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </BottomSheetModal>
  );
}

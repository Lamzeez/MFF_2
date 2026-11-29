import React, { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  type CommunityDishSearchOption,
  type CommunityStoreSearchOption,
  searchCommunityStores,
  searchStoreDishes,
} from "../../lib/community-validation";
import { FieldValidationRow } from "../auth/FieldValidationRow";

interface StoreTagAutofillInputProps {
  stores: readonly CommunityStoreSearchOption[];
  dishes: readonly CommunityDishSearchOption[];
  selectedStoreName: string;
  selectedStoreId?: string;
  selectedDishName: string;
  onSelectStore: (store: CommunityStoreSearchOption | null) => void;
  onChangeDish: (dishName: string) => void;
  storeError?: string;
  showStoreError: boolean;
  disabled?: boolean;
}

/**
 * Scalable store & dish autofill searchbar modeled on BarangayAutofillInput.
 * Supports hundreds or thousands of registered Mati stores with ranked prefix-first
 * matching and capped dropdown results, plus live dish suggestions for the tagged store.
 */
export function StoreTagAutofillInput({
  stores,
  dishes,
  selectedStoreName,
  selectedStoreId,
  selectedDishName,
  onSelectStore,
  onChangeDish,
  storeError,
  showStoreError,
  disabled = false,
}: StoreTagAutofillInputProps) {
  const [storeQuery, setStoreQuery] = useState(selectedStoreName || "");
  const [isStoreOpen, setIsStoreOpen] = useState(false);
  const [isDishOpen, setIsDishOpen] = useState(false);

  useEffect(() => {
    setStoreQuery(selectedStoreName || "");
  }, [selectedStoreName]);

  const { results: filteredStores, totalMatches } = useMemo(
    () => searchCommunityStores(stores, storeQuery, 25),
    [stores, storeQuery]
  );

  const filteredDishes = useMemo(() => {
    if (!selectedStoreName) return [];
    return searchStoreDishes(dishes, selectedStoreName, selectedStoreId, selectedDishName, 15);
  }, [dishes, selectedStoreName, selectedStoreId, selectedDishName]);

  const handleSelectStoreItem = (store: CommunityStoreSearchOption) => {
    setStoreQuery(store.name);
    onSelectStore(store);
    onChangeDish("");
    setIsStoreOpen(false);
  };

  const handleStoreQueryChange = (text: string) => {
    setStoreQuery(text);
    if (!isStoreOpen) setIsStoreOpen(true);

    const trimmed = text.trim().toLowerCase();
    const exactMatch = stores.find((s) => s.name.toLowerCase() === trimmed);
    if (exactMatch) {
      onSelectStore(exactMatch);
    } else if (selectedStoreName) {
      onSelectStore(null);
      onChangeDish("");
    }
  };

  const isStoreValid = Boolean(selectedStoreName && !storeError);

  return (
    <View className="gap-3">
      {/* 1. Store / Restaurant Autofill Searchbar */}
      <View className="relative" style={{ zIndex: isStoreOpen ? 50 : 2 }}>
        <Text className="text-xs font-bold text-gray-700 mb-1.5">
          Tag a Restaurant *
        </Text>

        <View
          className={`flex-row items-center bg-gray-50 border rounded-xl px-3 py-2.5 ${
            isStoreOpen
              ? "border-[#EA5410] bg-white"
              : showStoreError && storeError
              ? "border-red-300"
              : isStoreValid
              ? "border-emerald-300"
              : "border-gray-200"
          } ${disabled ? "opacity-60" : ""}`}
        >
          <Ionicons
            name="storefront-outline"
            size={16}
            color={isStoreOpen ? "#EA5410" : "#6B7280"}
          />
          <TextInput
            accessibilityLabel="Search and tag a Mati restaurant"
            value={storeQuery}
            onChangeText={handleStoreQueryChange}
            onFocus={() => {
              if (!disabled) {
                setIsStoreOpen(true);
                setIsDishOpen(false);
              }
            }}
            placeholder="Search Mati restaurant by name, category, or barangay..."
            placeholderTextColor="#9CA3AF"
            editable={!disabled}
            className="flex-1 ml-2 text-xs text-gray-900 font-medium"
          />
          {storeQuery.length > 0 && !disabled && (
            <Pressable
              onPress={() => {
                setStoreQuery("");
                onSelectStore(null);
                onChangeDish("");
                setIsStoreOpen(true);
              }}
              hitSlop={8}
              className="p-1 cursor-pointer"
              accessibilityRole="button"
              accessibilityLabel="Clear restaurant search"
            >
              <Ionicons name="close-circle" size={15} color="#9CA3AF" />
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              if (!disabled) setIsStoreOpen(!isStoreOpen);
            }}
            hitSlop={8}
            className="p-1 ml-0.5 cursor-pointer"
            accessibilityRole="button"
            accessibilityLabel="Toggle restaurant dropdown"
          >
            <Ionicons
              name={isStoreOpen ? "chevron-up" : "chevron-down"}
              size={15}
              color="#6B7280"
            />
          </Pressable>
        </View>

        {isStoreOpen && (
          <View
            className="mt-1.5 bg-white border border-gray-200 rounded-xl overflow-hidden"
            style={{
              maxHeight: 210,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 6 },
              shadowOpacity: 0.1,
              shadowRadius: 12,
              elevation: 8,
            }}
          >
            <View className="px-3 py-2 border-b border-gray-100 bg-gray-50 flex-row items-center justify-between">
              <Text className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                {totalMatches > filteredStores.length
                  ? `Showing ${filteredStores.length} of ${totalMatches} stores`
                  : `Mati Stores (${totalMatches})`}
              </Text>
              <Text className="text-[10px] font-semibold text-[#EA5410]">
                {totalMatches > filteredStores.length ? "Type to narrow" : "Select store"}
              </Text>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="always"
              nestedScrollEnabled
              showsVerticalScrollIndicator
              style={{ maxHeight: 168 }}
            >
              {filteredStores.length > 0 ? (
                filteredStores.map((store) => {
                  const isSelected = selectedStoreName === store.name;
                  return (
                    <Pressable
                      key={store.id || store.name}
                      onPress={() => handleSelectStoreItem(store)}
                      className={`flex-row items-center justify-between px-3 py-2.5 border-b border-gray-50 cursor-pointer ${
                        isSelected ? "bg-orange-50/70" : "hover:bg-gray-50"
                      }`}
                    >
                      <View className="flex-1 min-w-0 pr-2">
                        <Text
                          className={`text-xs ${
                            isSelected ? "font-bold text-[#EA5410]" : "font-semibold text-gray-900"
                          }`}
                          numberOfLines={1}
                        >
                          {store.name}
                        </Text>
                        <Text className="text-[10px] text-gray-500 mt-0.5" numberOfLines={1}>
                          {[store.category, store.barangay].filter(Boolean).join(" · ") || "Mati City"}
                        </Text>
                      </View>
                      {isSelected && <Ionicons name="checkmark" size={15} color="#EA5410" />}
                    </Pressable>
                  );
                })
              ) : (
                <View className="p-4 items-center">
                  <Text className="text-xs font-medium text-gray-500">
                    No matching Mati restaurant found
                  </Text>
                  <Text className="text-[10px] text-gray-400 mt-0.5 text-center">
                    Only registered Mati FoodFinder restaurants can be tagged.
                  </Text>
                </View>
              )}
            </ScrollView>
          </View>
        )}

        <FieldValidationRow
          error={storeError}
          validMessage={selectedStoreName ? `Tagged: ${selectedStoreName}` : undefined}
          showError={Boolean(showStoreError && storeError)}
          showValid={isStoreValid}
        />
      </View>

      {/* 2. Optional Dish Autofill from Selected Store's Menu */}
      {Boolean(selectedStoreName) && (
        <View className="relative" style={{ zIndex: isDishOpen ? 40 : 1 }}>
          <Text className="text-xs font-bold text-gray-700 mb-1.5">
            Tag a Dish from {selectedStoreName} (Optional)
          </Text>
          <View
            className={`flex-row items-center bg-gray-50 border rounded-xl px-3 py-2.5 ${
              isDishOpen ? "border-[#EA5410] bg-white" : "border-gray-200"
            }`}
          >
            <Ionicons
              name="restaurant-outline"
              size={15}
              color={isDishOpen ? "#EA5410" : "#6B7280"}
            />
            <TextInput
              accessibilityLabel="Search or enter dish name"
              value={selectedDishName}
              onChangeText={(text) => {
                onChangeDish(text.slice(0, 80));
                if (!isDishOpen && filteredDishes.length > 0) setIsDishOpen(true);
              }}
              onFocus={() => {
                setIsStoreOpen(false);
                if (filteredDishes.length > 0) setIsDishOpen(true);
              }}
              onBlur={() => setTimeout(() => setIsDishOpen(false), 180)}
              placeholder="Search dish from menu or type dish name..."
              placeholderTextColor="#9CA3AF"
              editable={!disabled}
              className="flex-1 ml-2 text-xs text-gray-900 font-medium"
            />
            {selectedDishName.length > 0 && !disabled && (
              <Pressable
                onPress={() => onChangeDish("")}
                hitSlop={8}
                className="p-1 cursor-pointer"
              >
                <Ionicons name="close-circle" size={15} color="#9CA3AF" />
              </Pressable>
            )}
          </View>

          {isDishOpen && filteredDishes.length > 0 && (
            <View
              className="mt-1.5 bg-white border border-gray-200 rounded-xl overflow-hidden"
              style={{ maxHeight: 160 }}
            >
              <ScrollView
                keyboardShouldPersistTaps="always"
                nestedScrollEnabled
                showsVerticalScrollIndicator
                style={{ maxHeight: 155 }}
              >
                {filteredDishes.map((dish) => {
                  const isSelected =
                    selectedDishName.trim().toLowerCase() === dish.name.toLowerCase();
                  return (
                    <Pressable
                      key={dish.id}
                      onPress={() => {
                        onChangeDish(dish.name);
                        setIsDishOpen(false);
                      }}
                      className={`flex-row items-center justify-between px-3 py-2 border-b border-gray-50 cursor-pointer ${
                        isSelected ? "bg-orange-50/70" : "hover:bg-gray-50"
                      }`}
                    >
                      <Text className="text-xs font-medium text-gray-800 flex-1" numberOfLines={1}>
                        {dish.name}
                      </Text>
                      {typeof dish.price === "number" && (
                        <Text className="text-[11px] font-semibold text-gray-500 ml-2">
                          ₱{dish.price.toFixed(0)}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

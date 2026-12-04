import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  MENU_ITEM_CATEGORIES,
  archiveStoreMenuItem,
  createStoreMenuItem,
  fetchStoreById,
  fetchStoreMenuItems,
  fetchUserStoreId,
  subscribeToStoreMenuItems,
  updateMenuItemAvailability,
  updateStoreMenuItem,
} from "../../../services/catalog";
import { uploadMenuItemPhoto } from "../../../services/storage";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { SUBSCRIPTION_TIERS, normalizeSubscriptionTier } from "../../../lib/subscription-tiers";
import { subscribeToStoreSubscriptionChanges } from "../../../lib/merchant-subscription-sync";
import {
  ImageUploadDropzone,
  type SelectedMerchantImageAsset,
} from "../../../components/merchant/ImageUploadDropzone";
import { MerchantFilterDropdown } from "../../../components/merchant/MerchantFilterDropdown";
import {
  MAX_MENU_ITEM_IMAGE_BYTES,
  type MenuItemFieldErrors,
  filterMenuItemDescriptionInput,
  filterMenuItemNameInput,
  filterMenuItemPriceInput,
  filterMenuSearchInput,
  parseAndValidateMenuItemPrice,
  validateMenuItemForm,
} from "../../../lib/merchant-validation";
import type { FoodItem, StoreSubscriptionTier } from "../../../types/restaurant";

const ITEM_CATEGORY_OPTIONS = [...MENU_ITEM_CATEGORIES];

export function formatMenuPriceDouble(raw: string | number): string {
  const numeric = typeof raw === "number" ? raw : Number.parseFloat(String(raw).trim());
  if (!Number.isFinite(numeric) || numeric < 0) return "";
  return numeric.toFixed(2);
}

export default function MenuManager() {
  const { identity } = useSession("merchant");
  const { showError, showSuccess } = usePrompt();
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactScreen = viewportWidth < 1024;
  const [storeId, setStoreId] = useState<string | null>(null);
  const [subscriptionTier, setSubscriptionTier] = useState<StoreSubscriptionTier>("basic");
  const [isTemporarilyOffline, setIsTemporarilyOffline] = useState(false);
  const [menuItems, setMenuItems] = useState<FoodItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedFilter, setSelectedFilter] = useState("All");
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState("All");

  // Add / Edit Item Modal State
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<FoodItem | null>(null);
  const [itemName, setItemName] = useState("");
  const [itemDescription, setItemDescription] = useState("");
  const [itemCategory, setItemCategory] = useState<string>(ITEM_CATEGORY_OPTIONS[0]);
  const [itemPrice, setItemPrice] = useState("");
  const [existingImageUrl, setExistingImageUrl] = useState<string | null>(null);
  const [itemImageAsset, setItemImageAsset] = useState<SelectedMerchantImageAsset | null>(null);
  const [fieldErrors, setFieldErrors] = useState<MenuItemFieldErrors>({});
  const [savingItem, setSavingItem] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // View & Delete Modals
  const [viewingItem, setViewingItem] = useState<FoodItem | null>(null);
  const [deletingItem, setDeletingItem] = useState<FoodItem | null>(null);
  const [deletingInProgress, setDeletingInProgress] = useState(false);

  const activeObjectUrlRef = useRef<string | null>(null);

  const revokeObjectUrl = useCallback(() => {
    if (
      activeObjectUrlRef.current &&
      typeof URL !== "undefined" &&
      typeof URL.revokeObjectURL === "function"
    ) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeObjectUrl();
    };
  }, [revokeObjectUrl]);

  useEffect(() => {
    let active = true;
    if (!identity?.id) {
      setLoading(false);
      return;
    }

    fetchUserStoreId(identity.id)
      .then((id) => {
        if (!active) return;
        if (id) {
          setStoreId(id);
        } else {
          setMenuItems([]);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [identity?.id]);

  const loadMenu = useCallback(async (targetStoreId: string) => {
    setLoading(true);
    try {
      const [items, storeProfile] = await Promise.all([
        fetchStoreMenuItems(targetStoreId, "merchant"),
        fetchStoreById(targetStoreId),
      ]);
      setMenuItems(items);
      if (storeProfile) {
        if (storeProfile.subscription_tier) {
          setSubscriptionTier((storeProfile.subscription_tier || "basic") as StoreSubscriptionTier);
        }
        setIsTemporarilyOffline(Boolean(storeProfile.isTemporarilyOffline));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!storeId) return;
    void loadMenu(storeId);
    const unsubMenu = subscribeToStoreMenuItems(storeId, () => {
      void loadMenu(storeId);
    });
    const unsubPlan = subscribeToStoreSubscriptionChanges(storeId, (update) => {
      setSubscriptionTier(normalizeSubscriptionTier(update.subscriptionTier));
      if (update.subscriptionStatus === "active" || update.subscriptionStatus === "trialing") {
        setIsTemporarilyOffline(false);
      }
      void fetchStoreById(storeId)
        .then((fresh) => {
          if (fresh) {
            setSubscriptionTier(normalizeSubscriptionTier(fresh.subscription_tier));
            setIsTemporarilyOffline(Boolean(fresh.isTemporarilyOffline));
          }
        })
        .catch(() => {});
    });
    return () => {
      unsubMenu();
      unsubPlan();
    };
  }, [storeId, loadMenu]);

  const availableCategories = useMemo(() => {
    return [...MENU_ITEM_CATEGORIES];
  }, []);

  const resetItemModal = useCallback(() => {
    revokeObjectUrl();
    setEditingItem(null);
    setItemName("");
    setItemDescription("");
    setItemCategory(ITEM_CATEGORY_OPTIONS[0]);
    setItemPrice("");
    setExistingImageUrl(null);
    setItemImageAsset(null);
    setFieldErrors({});
    setModalError(null);
  }, [revokeObjectUrl]);

  const tierDef = useMemo(
    () => SUBSCRIPTION_TIERS.find((t) => t.id === subscriptionTier) ?? SUBSCRIPTION_TIERS[0],
    [subscriptionTier]
  );
  const maxMenuItems = tierDef.maxMenuItems ?? 100;

  const openAddModal = () => {
    if (isTemporarilyOffline) {
      showError(
        "Subscription Expired",
        "Your store is temporarily offline. Choose a plan in Billing & Plans to reactivate."
      );
      return;
    }
    if (menuItems.length >= maxMenuItems) {
      const nextHint =
        subscriptionTier === "basic"
          ? "Upgrade to Standard (₱299/mo) for up to 40 items."
          : subscriptionTier === "standard"
            ? "Upgrade to Commercial (₱699/mo) for up to 100 items."
            : "You have reached the 100-item Commercial plan limit.";
      showError(
        "Menu Limit Reached",
        `Limit reached (${menuItems.length}/${maxMenuItems} on ${tierDef.name} Plan). ${nextHint}`
      );
      return;
    }
    resetItemModal();
    setShowItemModal(true);
  };

  const openEditModal = (item: FoodItem) => {
    revokeObjectUrl();
    setEditingItem(item);
    setItemName(filterMenuItemNameInput(item.name));
    setItemDescription(filterMenuItemDescriptionInput(item.description || ""));
    setItemCategory(
      (ITEM_CATEGORY_OPTIONS as string[]).includes(item.category)
        ? item.category
        : ITEM_CATEGORY_OPTIONS[0]
    );
    setItemPrice(formatMenuPriceDouble(item.price));
    setExistingImageUrl(item.imageUrl || null);
    setItemImageAsset(null);
    setFieldErrors({});
    setModalError(null);
    setShowItemModal(true);
  };

  const handleCloseModal = () => {
    if (savingItem) return;
    setShowItemModal(false);
    resetItemModal();
  };

  const handleItemPriceBlur = () => {
    if (!itemPrice.trim()) return;
    const parsed = parseAndValidateMenuItemPrice(itemPrice);
    if (parsed.value !== null) {
      setItemPrice(formatMenuPriceDouble(parsed.value));
      setFieldErrors((prev) => ({ ...prev, price: undefined }));
    }
  };

  const handleSelectItemImage = useCallback(
    (asset: SelectedMerchantImageAsset) => {
      revokeObjectUrl();
      if (asset.isObjectUrl && asset.previewUri) {
        activeObjectUrlRef.current = asset.previewUri;
      }
      setItemImageAsset(asset);
      setFieldErrors((prev) => ({ ...prev, image: undefined }));
      setModalError(null);
    },
    [revokeObjectUrl]
  );

  const handleRemoveItemImage = useCallback(() => {
    revokeObjectUrl();
    setItemImageAsset(null);
    setExistingImageUrl(null);
    setFieldErrors((prev) => ({ ...prev, image: undefined }));
  }, [revokeObjectUrl]);

  const toggleAvailability = async (id: number) => {
    const target = menuItems.find((m) => m.id === id);
    if (!target) return;

    if (subscriptionTier === "basic") {
      showError(
        "Upgrade Required",
        "Item-level sold-out toggle is available on Standard (₱299/mo) and Commercial plans."
      );
      return;
    }

    const newStatus = !target.available;

    setMenuItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, available: newStatus } : item))
    );
    setViewingItem((prev) => (prev && prev.id === id ? { ...prev, available: newStatus } : prev));

    if (target.menuItemId) {
      const res = await updateMenuItemAvailability(target.menuItemId, newStatus);
      if (!res.success) {
        console.warn("Failed to persist availability:", res.error);
        setMenuItems((prev) =>
          prev.map((item) => (item.id === id ? { ...item, available: !newStatus } : item))
        );
        setViewingItem((prev) =>
          prev && prev.id === id ? { ...prev, available: !newStatus } : prev
        );
        showError("Update Failed", `Could not update "${target.name}" availability.`);
      }
    }
  };

  const handleSaveItem = async () => {
    setModalError(null);
    if (!storeId) {
      setModalError("Store profile not loaded yet. Please wait and try again.");
      return;
    }

    const finalCategory = itemCategory;

    const errors = validateMenuItemForm({
      name: itemName,
      description: itemDescription,
      category: finalCategory,
      price: itemPrice,
      allowedCategories: ITEM_CATEGORY_OPTIONS as string[],
    });

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setModalError("Please review the highlighted item fields below.");
      return;
    }

    const priceResult = parseAndValidateMenuItemPrice(itemPrice);
    if (priceResult.value === null) {
      setFieldErrors({ ...errors, price: priceResult.error || "Invalid item price." });
      setModalError(priceResult.error || "Invalid item price.");
      return;
    }

    const normalizedPrice = Number(priceResult.value.toFixed(2));
    setItemPrice(normalizedPrice.toFixed(2));

    setSavingItem(true);
    try {
      let resolvedImageUrl: string | null | undefined = existingImageUrl;
      if (itemImageAsset) {
        const uploadRes = await uploadMenuItemPhoto(itemImageAsset.blobOrUri, storeId, {
          mimeType: itemImageAsset.mimeType,
          base64: itemImageAsset.base64,
        });
        if (!uploadRes.publicUrl) {
          const uploadErr = uploadRes.error || "Could not upload item overview image.";
          setFieldErrors((prev) => ({ ...prev, image: uploadErr }));
          setModalError(uploadErr);
          setSavingItem(false);
          return;
        }
        resolvedImageUrl = uploadRes.publicUrl;
      }

      const cleanName = filterMenuItemNameInput(itemName).trim();
      const cleanDescription = filterMenuItemDescriptionInput(itemDescription).trim();

      if (editingItem?.menuItemId) {
        const res = await updateStoreMenuItem(editingItem.menuItemId, {
          name: cleanName,
          price: normalizedPrice,
          category: finalCategory,
          description: cleanDescription || `${finalCategory} special in Mati City`,
          imageUrl: resolvedImageUrl ?? null,
        });

        if (res.success && res.data) {
          setMenuItems((prev) =>
            prev.map((m) => (m.id === editingItem.id ? res.data! : m))
          );
          setShowItemModal(false);
          resetItemModal();
          showSuccess(
            "Item Updated",
            res.addedStoreCategory
              ? `Updated "${res.data.name}". "${res.addedStoreCategory}" has also been added to your store profile's categories.`
              : `"${res.data.name}" has been updated.`
          );
        } else {
          setModalError("Failed to update item: " + (res.error || "Unknown error"));
        }
      } else {
        const res = await createStoreMenuItem(storeId, {
          name: cleanName,
          price: normalizedPrice,
          category: finalCategory,
          description: cleanDescription || `${finalCategory} special in Mati City`,
          imageUrl: resolvedImageUrl || undefined,
          isAvailable: true,
        });

        if (res.success && res.data) {
          setMenuItems((prev) => [res.data!, ...prev]);
          setShowItemModal(false);
          resetItemModal();
          showSuccess(
            "Item Added",
            res.addedStoreCategory
              ? `Added "${res.data.name}" to your menu. "${res.addedStoreCategory}" has also been added to your store profile's categories.`
              : `"${res.data.name}" is now live on your menu.`
          );
        } else {
          setModalError("Failed to add item: " + (res.error || "Unknown error"));
        }
      }
    } catch (err: any) {
      setModalError("Error saving item: " + (err?.message || "Unknown error"));
    } finally {
      setSavingItem(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingItem?.menuItemId) return;
    setDeletingInProgress(true);
    try {
      const res = await archiveStoreMenuItem(deletingItem.menuItemId);
      if (res.success) {
        const removedName = deletingItem.name;
        setMenuItems((prev) => prev.filter((m) => m.id !== deletingItem.id));
        if (viewingItem?.id === deletingItem.id) setViewingItem(null);
        setDeletingItem(null);
        showSuccess("Item Removed", `"${removedName}" was removed from your menu.`);
      } else {
        showError("Delete Failed", res.error || "Could not delete item.");
      }
    } catch (err: any) {
      showError("Delete Failed", err?.message || "Could not delete menu item.");
    } finally {
      setDeletingInProgress(false);
    }
  };

  const filteredItems = menuItems.filter((item) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      item.name.toLowerCase().includes(q) ||
      (item.description || "").toLowerCase().includes(q) ||
      (item.category || "").toLowerCase().includes(q);
    if (!matchesSearch) return false;

    if (selectedCategoryFilter !== "All" && item.category !== selectedCategoryFilter) {
      return false;
    }

    if (selectedFilter === "Available") return item.available;
    if (selectedFilter === "Sold Out") return !item.available;
    return true;
  });

  const activeModalPreviewUrl = itemImageAsset?.previewUri || existingImageUrl;

  return (
    <View className="flex-1 p-3.5 sm:p-5 lg:p-6 w-full max-w-6xl self-center">
      {/* Unified Header Row: Quota Pill (Left) + Add New Item (Right) */}
      <View className="mb-3.5 flex-row items-center justify-between gap-2.5">
        <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
          <Text className="hidden md:flex text-xl lg:text-2xl font-bold text-gray-900 tracking-tight">
            Menu Manager
          </Text>
          <View className="px-2.5 py-1.5 rounded-xl border bg-white border-gray-200/90 flex-row items-center gap-1.5">
            <Ionicons name="restaurant-outline" size={13} color="#EA5410" />
            <Text className="text-[11px] font-semibold text-gray-700 tabular-nums" numberOfLines={1}>
              {menuItems.length}/{maxMenuItems} Items · {tierDef.name}
            </Text>
          </View>
        </View>

        <Pressable
          disabled={!storeId}
          onPress={openAddModal}
          className="h-9 bg-[#EA5410] px-3.5 rounded-xl hover:bg-[#D04508] active:bg-[#C73F06] transition-colors flex-row items-center gap-1.5 cursor-pointer shrink-0"
        >
          <Ionicons name="add" size={15} color="white" />
          <Text className="text-white font-bold text-xs">Add New Item</Text>
        </Pressable>
      </View>

      {/* Unified Menu Manager Container: Search + Filters + Menu Items List */}
      <View className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden mb-6">
        {/* Search & Aligned Filters Header */}
        <View className="p-3.5 sm:px-5 sm:py-3.5 border-b border-gray-100">
          <View className="flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
            {/* Search Input */}
            <View className="flex-row items-center gap-2 flex-1">
              <View className="flex-1 lg:max-w-xs h-9 bg-gray-50 border border-gray-200 rounded-xl px-3 flex-row items-center gap-2">
                <Ionicons name="search-outline" size={14} color="#9CA3AF" />
                <TextInput
                  placeholder="Search menu items..."
                  value={search}
                  onChangeText={(text) => setSearch(filterMenuSearchInput(text))}
                  maxLength={100}
                  style={{ paddingVertical: 0, textAlignVertical: "center" }}
                  className="flex-1 text-xs text-gray-900 outline-none"
                  placeholderTextColor="#9CA3AF"
                />
                {search ? (
                  <Pressable onPress={() => setSearch("")} className="cursor-pointer">
                    <Ionicons name="close-circle" size={14} color="#9CA3AF" />
                  </Pressable>
                ) : null}
              </View>
              {!loading && (
                <Text className="text-[11px] font-medium text-gray-400 hidden sm:flex tabular-nums">
                  {filteredItems.length} of {menuItems.length}
                </Text>
              )}
            </View>

            {/* Evenly Aligned Dropdown Filters */}
            <View className="flex-row items-center gap-2">
              <View className={isCompactScreen ? "flex-1" : undefined}>
                <MerchantFilterDropdown
                  label="Status"
                  value={selectedFilter}
                  options={[
                    { value: "All", label: "All" },
                    { value: "Available", label: "Available" },
                    { value: "Sold Out", label: "Sold Out" },
                  ]}
                  onChange={setSelectedFilter}
                  minWidth={145}
                  fullWidth={isCompactScreen}
                />
              </View>

              <View className={isCompactScreen ? "flex-1" : undefined}>
                <MerchantFilterDropdown
                  label="Category"
                  value={selectedCategoryFilter}
                  options={[
                    { value: "All", label: "All" },
                    ...availableCategories.map((cat) => ({ value: cat, label: cat })),
                  ]}
                  onChange={setSelectedCategoryFilter}
                  minWidth={160}
                  fullWidth={isCompactScreen}
                />
              </View>
            </View>
          </View>
        </View>

        <View className="hidden lg:flex flex-row bg-gray-50 px-5 py-3 border-b border-gray-200 gap-4">
          <Text className="flex-1 min-w-[200px] font-semibold text-[11px] text-gray-400 uppercase tracking-wider">
            Item
          </Text>
          <Text className="w-[100px] shrink-0 font-semibold text-[11px] text-gray-400 uppercase tracking-wider">
            Price (PHP)
          </Text>
          <Text className="w-[155px] shrink-0 font-semibold text-[11px] text-gray-400 uppercase tracking-wider">
            Sold Out Toggle
          </Text>
          <Text className="w-[110px] shrink-0 font-semibold text-[11px] text-gray-400 uppercase tracking-wider text-right">
            Actions
          </Text>
        </View>

        <View
          className={isCompactScreen ? "bg-gray-50/50" : "bg-white"}
          style={
            loading || filteredItems.length === 0
              ? { height: 150 }
              : filteredItems.length >= 4
                ? { height: 460 }
                : { maxHeight: 460 }
          }
        >
          {loading ? (
            <View className="flex-1 items-center justify-center">
              <ActivityIndicator size="small" color="#EA5410" />
              <Text className="text-gray-400 mt-2 text-xs">Loading menu...</Text>
            </View>
          ) : filteredItems.length === 0 ? (
            <View className="flex-1 items-center justify-center px-4">
              <View className="w-10 h-10 rounded-full bg-gray-100 items-center justify-center mb-2">
                <Ionicons name="restaurant-outline" size={18} color="#9CA3AF" />
              </View>
              <Text className="text-gray-600 font-semibold text-xs">
                {menuItems.length === 0 ? "No menu items yet" : "No matching menu items"}
              </Text>
            </View>
          ) : (
            <ScrollView
              className={filteredItems.length >= 4 ? "flex-1" : undefined}
              nestedScrollEnabled
              contentContainerStyle={
                isCompactScreen ? { padding: 12, gap: 10 } : { paddingVertical: 4 }
              }
              showsVerticalScrollIndicator
            >
              {filteredItems.map((item, idx) => {
                const isLast = idx === filteredItems.length - 1;

                if (isCompactScreen) {
                  return (
                    <View
                      key={item.id}
                      className="bg-white rounded-xl border border-gray-200/90 p-3.5"
                      style={{
                        shadowColor: "#0F172A",
                        shadowOffset: { width: 0, height: 1 },
                        shadowOpacity: 0.04,
                        shadowRadius: 4,
                        elevation: 1,
                      }}
                    >
                      {/* Top Dish Info Row (Tap to Preview) */}
                      <Pressable
                        onPress={() => setViewingItem(item)}
                        accessibilityRole="button"
                        accessibilityLabel={`View details for ${item.name}`}
                        className="flex-row items-start gap-3 cursor-pointer"
                      >
                        <Image
                          source={
                            item.imageUrl
                              ? { uri: item.imageUrl }
                              : require("../../../assets/food/welcome-feast.jpg")
                          }
                          className="w-14 h-14 rounded-xl bg-gray-100 shrink-0 border border-gray-200/80"
                          resizeMode="cover"
                        />

                        <View className="flex-1 min-w-0">
                          <View className="flex-row items-start justify-between gap-2">
                            <Text
                              className="font-bold text-gray-900 text-sm flex-1 leading-tight"
                              numberOfLines={1}
                            >
                              {item.name}
                            </Text>
                            <Text className="font-bold text-[#EA5410] text-sm tabular-nums shrink-0">
                              ₱{item.price.toFixed(2)}
                            </Text>
                          </View>

                          {item.category ? (
                            <View className="self-start mt-1 px-2 py-0.5 rounded-md bg-gray-100 border border-gray-200/70">
                              <Text className="text-[10px] font-semibold text-gray-600">
                                {item.category}
                              </Text>
                            </View>
                          ) : null}

                          {item.description ? (
                            <Text className="text-[11px] text-gray-500 mt-1.5 leading-4" numberOfLines={2}>
                              {item.description}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>

                      {/* Bottom Controls Row: Availability Switch (Left) + Edit & Delete (Right) */}
                      <View className="mt-3 pt-2.5 border-t border-gray-100 flex-row items-center justify-between gap-2">
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityLabel={`Toggle ${item.name} availability`}
                          accessibilityState={{ checked: item.available }}
                          onPress={() => toggleAvailability(item.id)}
                          className={`h-8 pl-2 pr-2.5 rounded-full border flex-row items-center gap-1.5 cursor-pointer ${
                            item.available
                              ? "bg-emerald-50/70 border-emerald-200 active:bg-emerald-100"
                              : "bg-gray-100 border-gray-200 active:bg-gray-200"
                          }`}
                        >
                          <View
                            className={`w-7 h-4 rounded-full p-0.5 flex-row items-center ${
                              item.available
                                ? "bg-emerald-600 justify-end"
                                : "bg-gray-400 justify-start"
                            }`}
                          >
                            <View className="w-3 h-3 rounded-full bg-white" />
                          </View>
                          <Text
                            className={`font-bold text-[10px] uppercase tracking-wide ${
                              item.available ? "text-emerald-700" : "text-gray-600"
                            }`}
                          >
                            {item.available ? "Available" : "Sold Out"}
                          </Text>
                        </Pressable>

                        <View className="flex-row items-center gap-1.5 shrink-0">
                          <Pressable
                            onPress={() => openEditModal(item)}
                            accessibilityLabel={`Edit ${item.name}`}
                            className="h-8 px-3 rounded-lg bg-white border border-gray-200 active:bg-orange-50 flex-row items-center gap-1 cursor-pointer"
                          >
                            <Ionicons name="create-outline" size={13} color="#EA5410" />
                            <Text className="text-[11px] font-semibold text-gray-700">Edit</Text>
                          </Pressable>
                          <Pressable
                            onPress={() => setDeletingItem(item)}
                            accessibilityLabel={`Delete ${item.name}`}
                            className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 active:bg-rose-100 items-center justify-center cursor-pointer"
                          >
                            <Ionicons name="trash-outline" size={14} color="#E11D48" />
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  );
                }

                // Desktop table row
                return (
                  <View
                    key={item.id}
                    className={`flex-row px-5 py-3.5 items-center gap-4 hover:bg-orange-50/30 transition-colors ${
                      isLast ? "" : "border-b border-gray-100"
                    }`}
                  >
                    <Pressable
                      onPress={() => setViewingItem(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`View details for ${item.name}`}
                      className="flex-1 min-w-0 flex-row items-center gap-4 cursor-pointer"
                    >
                      <View className="flex-1 min-w-[200px] flex-row items-center gap-3">
                        <Image
                          source={
                            item.imageUrl
                              ? { uri: item.imageUrl }
                              : require("../../../assets/food/welcome-feast.jpg")
                          }
                          className="w-11 h-11 rounded-xl bg-gray-100 shrink-0 border border-gray-200/70"
                          resizeMode="cover"
                        />
                        <View className="flex-1 min-w-0">
                          <View className="flex-row items-center gap-1.5 flex-wrap">
                            <Text className="font-bold text-gray-900 text-sm" numberOfLines={1}>
                              {item.name}
                            </Text>
                            {item.category ? (
                              <View className="px-1.5 py-0.5 rounded bg-gray-100 border border-gray-200/80">
                                <Text className="text-[10px] font-semibold text-gray-600">
                                  {item.category}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          {item.description ? (
                            <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                              {item.description}
                            </Text>
                          ) : null}
                        </View>
                      </View>

                      <View className="w-[100px] shrink-0">
                        <Text className="font-bold text-[#EA5410] text-sm tabular-nums">
                          ₱{item.price.toFixed(2)}
                        </Text>
                      </View>
                    </Pressable>

                    <View className="w-[155px] shrink-0">
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityLabel={`Toggle ${item.name} availability`}
                        accessibilityState={{ checked: item.available }}
                        onPress={() => toggleAvailability(item.id)}
                        className={`self-start h-8 pl-2 pr-3 rounded-full border flex-row items-center gap-2 transition-colors cursor-pointer ${
                          item.available
                            ? "bg-emerald-50/80 border-emerald-200 hover:bg-emerald-100/80"
                            : "bg-gray-100 border-gray-300 hover:bg-gray-200/80"
                        }`}
                      >
                        <View
                          className={`w-7 h-4 rounded-full p-0.5 flex-row items-center ${
                            item.available
                              ? "bg-emerald-600 justify-end"
                              : "bg-gray-400 justify-start"
                          }`}
                        >
                          <View className="w-3 h-3 rounded-full bg-white" />
                        </View>
                        <Text
                          className={`font-bold text-[10px] uppercase ${
                            item.available ? "text-emerald-800" : "text-gray-600"
                          }`}
                        >
                          {item.available ? "Available" : "Sold Out"}
                        </Text>
                      </Pressable>
                    </View>

                    <View className="w-[110px] shrink-0 flex-row items-center justify-end gap-1.5">
                      <Pressable
                        onPress={() => openEditModal(item)}
                        accessibilityLabel={`Edit ${item.name}`}
                        className="h-8 px-2.5 rounded-lg bg-white border border-gray-200 hover:bg-orange-50 hover:border-orange-200 flex-row items-center gap-1 cursor-pointer"
                      >
                        <Ionicons name="create-outline" size={12} color="#EA5410" />
                        <Text className="text-[11px] font-semibold text-gray-700">Edit</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setDeletingItem(item)}
                        accessibilityLabel={`Delete ${item.name}`}
                        className="w-8 h-8 rounded-lg bg-rose-50 border border-rose-200 hover:bg-rose-100 items-center justify-center cursor-pointer"
                      >
                        <Ionicons name="trash-outline" size={13} color="#E11D48" />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>

      {/* Add / Edit Menu Item Modal (Clean POS-Style Form — No Modifiers, 2-Decimal PHP Price) */}
      <Modal
        visible={showItemModal}
        transparent
        animationType="fade"
        onRequestClose={handleCloseModal}
      >
        <View className="flex-1 bg-slate-900/50 justify-center items-center p-4">
          <Pressable
            onPress={handleCloseModal}
            accessibilityRole="button"
            accessibilityLabel="Close item form"
            className="absolute inset-0"
          />

          <View
            className="bg-white rounded-2xl w-full max-w-md border border-gray-200 overflow-hidden"
            style={{
              maxHeight: "90%",
              shadowColor: "#0F172A",
              shadowOffset: { width: 0, height: 14 },
              shadowOpacity: 0.18,
              shadowRadius: 24,
              elevation: 20,
            }}
          >
            {/* Modal Header */}
            <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between gap-2.5 bg-white">
              <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                <View className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-100 items-center justify-center shrink-0">
                  <Ionicons
                    name={editingItem ? "create-outline" : "add-circle-outline"}
                    size={18}
                    color="#EA5410"
                  />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-[15px] font-bold text-gray-900" numberOfLines={1}>
                    {editingItem ? "Edit Menu Item" : "Add New Item"}
                  </Text>
                  <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                    {editingItem
                      ? "Update photo, category, and pricing"
                      : "Publish a dish or drink to your store menu"}
                  </Text>
                </View>
              </View>

              <Pressable
                disabled={savingItem}
                onPress={handleCloseModal}
                accessibilityRole="button"
                accessibilityLabel="Close"
                className="w-8 h-8 rounded-xl bg-gray-100 active:bg-gray-200 items-center justify-center cursor-pointer shrink-0"
              >
                <Ionicons name="close" size={16} color="#374151" />
              </Pressable>
            </View>

            {/* Scrollable Form Fields */}
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ padding: 20, gap: 16 }}
            >
              {modalError ? (
                <View className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex-row items-center gap-2">
                  <Ionicons name="alert-circle" size={16} color="#E11D48" />
                  <Text className="text-xs font-semibold text-rose-800 flex-1">{modalError}</Text>
                </View>
              ) : null}

              {/* 1. Overview Image */}
              <View>
                <Text className="text-xs font-semibold text-gray-700 mb-1.5">Overview Image</Text>
                <ImageUploadDropzone
                  title="Upload Item Photo"
                  subtitle="Shown in menu cards & customer search"
                  previewUrl={activeModalPreviewUrl}
                  variant="compact"
                  maxSizeBytes={MAX_MENU_ITEM_IMAGE_BYTES}
                  disabled={savingItem}
                  error={fieldErrors.image || null}
                  onSelectAsset={handleSelectItemImage}
                  onRemoveAsset={handleRemoveItemImage}
                  onValidationError={(msg) =>
                    setFieldErrors((prev) => ({ ...prev, image: msg }))
                  }
                />
              </View>

              {/* 2. Item Name */}
              <View>
                <Text className="text-xs font-semibold text-gray-700 mb-1.5">Item Name *</Text>
                <TextInput
                  value={itemName}
                  onChangeText={(text) => {
                    setItemName(filterMenuItemNameInput(text));
                    setFieldErrors((prev) => ({ ...prev, name: undefined }));
                  }}
                  maxLength={120}
                  placeholder="e.g. Special Pork Humba, Iced Calamansi"
                  placeholderTextColor="#9CA3AF"
                  style={{ paddingVertical: 0, textAlignVertical: "center" }}
                  className={`h-10 bg-gray-50 border rounded-xl px-3.5 text-xs font-medium text-gray-900 outline-none ${
                    fieldErrors.name ? "border-rose-400 bg-rose-50/40" : "border-gray-200"
                  }`}
                />
                {fieldErrors.name ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.name}
                  </Text>
                ) : null}
              </View>

              {/* 3. Description (immediately after Item Name) */}
              <View>
                <View className="flex-row items-center justify-between mb-1.5">
                  <Text className="text-xs font-semibold text-gray-700">Description</Text>
                  <Text className="text-[10px] text-gray-400 tabular-nums">
                    {itemDescription.length}/300
                  </Text>
                </View>
                <TextInput
                  value={itemDescription}
                  onChangeText={(text) => {
                    setItemDescription(filterMenuItemDescriptionInput(text));
                    setFieldErrors((prev) => ({ ...prev, description: undefined }));
                  }}
                  maxLength={300}
                  placeholder="Describe ingredients, taste, or serving size..."
                  placeholderTextColor="#9CA3AF"
                  multiline
                  numberOfLines={3}
                  textAlignVertical="top"
                  className={`min-h-[76px] bg-gray-50 border rounded-xl px-3.5 py-2.5 text-xs text-gray-900 outline-none ${
                    fieldErrors.description ? "border-rose-400 bg-rose-50/40" : "border-gray-200"
                  }`}
                />
                {fieldErrors.description ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.description}
                  </Text>
                ) : null}
              </View>

              {/* 4. Item Category */}
              <View>
                <Text className="text-xs font-semibold text-gray-700 mb-1.5">Category</Text>
                <View className="flex-row flex-wrap gap-2">
                  {ITEM_CATEGORY_OPTIONS.map((cat: string) => {
                    const selected = itemCategory === cat;
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => {
                          setItemCategory(cat);
                          setFieldErrors((prev) => ({ ...prev, category: undefined }));
                        }}
                        className={`px-3 py-2 rounded-xl border cursor-pointer ${
                          selected
                            ? "bg-orange-50 border-[#EA5410]"
                            : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                        }`}
                      >
                        <Text
                          className={`text-xs font-semibold ${
                            selected ? "text-[#EA5410]" : "text-gray-600"
                          }`}
                        >
                          {cat}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {fieldErrors.category ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.category}
                  </Text>
                ) : null}
              </View>

              {/* 5. Price (Double Format with 2 Decimal Points) */}
              <View>
                <Text className="text-xs font-semibold text-gray-700 mb-1.5">Price (₱ PHP) *</Text>
                <View
                  className={`h-10 bg-gray-50 border rounded-xl px-3.5 flex-row items-center gap-2 ${
                    fieldErrors.price ? "border-rose-400 bg-rose-50/40" : "border-gray-200"
                  }`}
                >
                  <Text className="text-sm font-bold text-gray-500">₱</Text>
                  <TextInput
                    value={itemPrice}
                    onChangeText={(text) => {
                      setItemPrice(filterMenuItemPriceInput(text));
                      setFieldErrors((prev) => ({ ...prev, price: undefined }));
                    }}
                    onBlur={handleItemPriceBlur}
                    placeholder="0.00"
                    placeholderTextColor="#9CA3AF"
                    keyboardType="decimal-pad"
                    maxLength={9}
                    style={{ paddingVertical: 0, textAlignVertical: "center" }}
                    className="flex-1 text-sm font-bold text-gray-900 outline-none tabular-nums"
                  />
                  <Text className="text-[11px] font-semibold text-gray-400">PHP</Text>
                </View>
                {fieldErrors.price ? (
                  <Text className="text-[11px] font-semibold text-rose-600 mt-1">
                    {fieldErrors.price}
                  </Text>
                ) : null}
              </View>
            </ScrollView>

            {/* Modal Footer */}
            <View className="px-5 py-3.5 bg-gray-50/80 border-t border-gray-100 flex-row items-center gap-2.5">
              <Pressable
                disabled={savingItem}
                onPress={handleCloseModal}
                className="h-10 px-4 rounded-xl bg-white border border-gray-200 active:bg-gray-100 items-center justify-center cursor-pointer"
              >
                <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
              </Pressable>
              <Pressable
                disabled={savingItem}
                onPress={handleSaveItem}
                className="flex-1 h-10 px-4 rounded-xl bg-[#EA5410] hover:bg-[#D04508] active:bg-[#C73F06] flex-row items-center justify-center gap-1.5 cursor-pointer"
              >
                {savingItem ? (
                  <ActivityIndicator size="small" color="white" />
                ) : (
                  <Ionicons name="checkmark-circle" size={15} color="white" />
                )}
                <Text className="text-xs font-bold text-white">
                  {savingItem
                    ? "Saving..."
                    : editingItem
                      ? "Save Changes"
                      : "Save to Menu"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* View Item Detail Modal (Rich Editorial Card Layout) */}
      <Modal
        visible={viewingItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setViewingItem(null)}
      >
        <View className="flex-1 bg-slate-900/50 justify-center items-center p-4">
          <Pressable
            onPress={() => setViewingItem(null)}
            accessibilityRole="button"
            accessibilityLabel="Close item preview"
            className="absolute inset-0"
          />

          {viewingItem ? (
            <View
              className="bg-white rounded-2xl w-full max-w-sm border border-gray-200 overflow-hidden"
              style={{
                shadowColor: "#0F172A",
                shadowOffset: { width: 0, height: 14 },
                shadowOpacity: 0.2,
                shadowRadius: 24,
                elevation: 20,
              }}
            >
              {/* Hero Photo with Floating Status & Close Controls */}
              <View className="relative">
                <Image
                  source={
                    viewingItem.imageUrl
                      ? { uri: viewingItem.imageUrl }
                      : require("../../../assets/food/welcome-feast.jpg")
                  }
                  className="w-full h-48 bg-gray-100"
                  resizeMode="cover"
                />

                <View
                  className={`absolute top-3 left-3 px-2.5 py-1 rounded-full border ${
                    viewingItem.available
                      ? "bg-emerald-600/95 border-emerald-500"
                      : "bg-slate-800/90 border-slate-700"
                  }`}
                >
                  <Text className="text-[10px] font-bold uppercase tracking-wider text-white">
                    {viewingItem.available ? "Available" : "Sold Out"}
                  </Text>
                </View>

                <Pressable
                  onPress={() => setViewingItem(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  className="absolute top-3 right-3 w-8 h-8 rounded-full bg-slate-900/65 items-center justify-center active:bg-slate-900/80 cursor-pointer"
                >
                  <Ionicons name="close" size={16} color="white" />
                </Pressable>
              </View>

              {/* Structured Dish Details */}
              <View className="p-4 gap-3">
                <View className="flex-row items-start justify-between gap-2.5">
                  <View className="flex-1 min-w-0">
                    <Text className="text-lg font-bold text-gray-900 leading-tight">
                      {viewingItem.name}
                    </Text>
                    <View className="self-start mt-1.5 px-2 py-0.5 rounded-md bg-orange-50 border border-orange-200/80">
                      <Text className="text-[10px] font-semibold text-[#EA5410]">
                        {viewingItem.category || "Meals"}
                      </Text>
                    </View>
                  </View>

                  <View className="px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200/80 shrink-0">
                    <Text className="text-base font-extrabold text-[#EA5410] tabular-nums">
                      ₱{viewingItem.price.toFixed(2)}
                    </Text>
                  </View>
                </View>

                <View className="bg-gray-50 border border-gray-200/80 rounded-xl p-3">
                  <Text className="text-[10px] font-bold uppercase tracking-wider text-gray-400 mb-1">
                    Description
                  </Text>
                  <Text className="text-xs text-gray-700 leading-5">
                    {viewingItem.description || "No description provided."}
                  </Text>
                </View>

                {/* Quick Availability Toggle Strip */}
                <View className="bg-gray-50 border border-gray-200/80 rounded-xl px-3 py-2.5 flex-row items-center justify-between gap-2">
                  <View className="flex-1 min-w-0">
                    <Text className="text-xs font-semibold text-gray-800">Menu Availability</Text>
                    <Text className="text-[10px] text-gray-500">
                      {viewingItem.available
                        ? "Visible and orderable by customers"
                        : "Hidden from new orders as Sold Out"}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityLabel={`Toggle ${viewingItem.name} availability`}
                    accessibilityState={{ checked: viewingItem.available }}
                    onPress={() => toggleAvailability(viewingItem.id)}
                    className={`h-8 pl-2 pr-2.5 rounded-full border flex-row items-center gap-1.5 cursor-pointer shrink-0 ${
                      viewingItem.available
                        ? "bg-emerald-50 border-emerald-200"
                        : "bg-white border-gray-300"
                    }`}
                  >
                    <View
                      className={`w-7 h-4 rounded-full p-0.5 flex-row items-center ${
                        viewingItem.available
                          ? "bg-emerald-600 justify-end"
                          : "bg-gray-400 justify-start"
                      }`}
                    >
                      <View className="w-3 h-3 rounded-full bg-white" />
                    </View>
                    <Text
                      className={`text-[10px] font-bold uppercase ${
                        viewingItem.available ? "text-emerald-700" : "text-gray-600"
                      }`}
                    >
                      {viewingItem.available ? "Live" : "Off"}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {/* Balanced Action Footer */}
              <View className="px-4 py-3 bg-gray-50/80 border-t border-gray-100 flex-row items-center gap-2">
                <Pressable
                  onPress={() => {
                    const target = viewingItem;
                    setViewingItem(null);
                    setDeletingItem(target);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${viewingItem.name}`}
                  className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 active:bg-rose-100 items-center justify-center cursor-pointer shrink-0"
                >
                  <Ionicons name="trash-outline" size={15} color="#E11D48" />
                </Pressable>
                <Pressable
                  onPress={() => setViewingItem(null)}
                  className="h-9 px-3.5 rounded-xl bg-white border border-gray-200 active:bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-semibold text-gray-700">Close</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    const target = viewingItem;
                    setViewingItem(null);
                    openEditModal(target);
                  }}
                  className="flex-1 h-9 px-3.5 rounded-xl bg-[#EA5410] hover:bg-[#D04508] active:bg-[#C73F06] flex-row items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Ionicons name="create-outline" size={14} color="white" />
                  <Text className="text-xs font-bold text-white">Edit Item</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Delete Item Confirmation Modal */}
      <Modal
        visible={deletingItem !== null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!deletingInProgress) setDeletingItem(null);
        }}
      >
        <View className="flex-1 bg-slate-900/50 justify-center items-center p-4">
          <Pressable
            onPress={() => {
              if (!deletingInProgress) setDeletingItem(null);
            }}
            accessibilityRole="button"
            accessibilityLabel="Cancel delete"
            className="absolute inset-0"
          />

          {deletingItem ? (
            <View
              className="bg-white rounded-2xl w-full max-w-sm border border-gray-200 overflow-hidden"
              style={{
                shadowColor: "#0F172A",
                shadowOffset: { width: 0, height: 14 },
                shadowOpacity: 0.2,
                shadowRadius: 24,
                elevation: 20,
              }}
            >
              {/* Header */}
              <View className="px-5 py-4 border-b border-gray-100 flex-row items-center justify-between gap-2.5">
                <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
                  <View className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200/80 items-center justify-center shrink-0">
                    <Ionicons name="trash-outline" size={17} color="#E11D48" />
                  </View>
                  <View className="flex-1 min-w-0">
                    <Text className="text-[15px] font-bold text-gray-900" numberOfLines={1}>
                      Delete Menu Item
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      Confirm removal from live menu
                    </Text>
                  </View>
                </View>

                <Pressable
                  disabled={deletingInProgress}
                  onPress={() => setDeletingItem(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  className="w-8 h-8 rounded-xl bg-gray-100 active:bg-gray-200 items-center justify-center cursor-pointer shrink-0"
                >
                  <Ionicons name="close" size={16} color="#374151" />
                </Pressable>
              </View>

              {/* Dish Summary + Clear Warning */}
              <View className="p-5 gap-3.5">
                <View className="flex-row items-center gap-3 p-2.5 rounded-xl bg-gray-50 border border-gray-200/80">
                  <Image
                    source={
                      deletingItem.imageUrl
                        ? { uri: deletingItem.imageUrl }
                        : require("../../../assets/food/welcome-feast.jpg")
                    }
                    className="w-11 h-11 rounded-lg bg-gray-100 border border-gray-200/70 shrink-0"
                    resizeMode="cover"
                  />
                  <View className="flex-1 min-w-0">
                    <Text className="text-xs font-bold text-gray-900" numberOfLines={1}>
                      {deletingItem.name}
                    </Text>
                    <Text className="text-[11px] text-gray-500 mt-0.5" numberOfLines={1}>
                      {deletingItem.category || "Meals"} · ₱{deletingItem.price.toFixed(2)}
                    </Text>
                  </View>
                </View>

                <Text className="text-xs text-gray-600 leading-5">
                  This removes{" "}
                  <Text className="font-semibold text-gray-900">{deletingItem.name}</Text> from your
                  menu and hides it from customers. Past order records remain intact.
                </Text>
              </View>

              {/* Balanced 50/50 Action Footer */}
              <View className="px-5 py-3.5 bg-gray-50/80 border-t border-gray-100 flex-row items-center gap-2.5">
                <Pressable
                  disabled={deletingInProgress}
                  onPress={() => setDeletingItem(null)}
                  className="flex-1 h-10 rounded-xl bg-white border border-gray-200 active:bg-gray-100 items-center justify-center cursor-pointer"
                >
                  <Text className="text-xs font-semibold text-gray-700">Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={deletingInProgress}
                  onPress={() => void handleConfirmDelete()}
                  className="flex-1 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 flex-row items-center justify-center gap-1.5 cursor-pointer"
                >
                  {deletingInProgress ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="trash-outline" size={14} color="white" />
                  )}
                  <Text className="text-xs font-bold text-white">
                    {deletingInProgress ? "Deleting..." : "Delete Item"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FontAwesome6, Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useScrollToTopOnFocus } from "../../../hooks/useScrollToTopOnFocus";
import { useAuth } from "../../../context/AuthContext";
import { useCart } from "../../../context/CartContext";
import { useSession } from "../../../context/SessionContext";
import { usePrompt } from "../../../context/PromptContext";
import { AccountForm } from "../../../components/auth/AccountForm";
import { authMessage } from "../../../services/auth";
import { fetchUserVisits, StoreVisitWithStore } from "../../../services/visits";
import { fetchCustomerOrders, LiveOrder, subscribeToOrders } from "../../../services/orders";
import {
  CustomerReservation,
  fetchCustomerReservations,
  subscribeToCustomerReservations,
} from "../../../services/reservations";
import { fetchLiveStores, LiveStoreProfile } from "../../../services/catalog";
import {
  CustomerProfileData,
  DEFAULT_AVATAR,
  DEFAULT_COVER_PHOTO,
  getCustomerProfile,
  saveCustomerProfile,
} from "../../../lib/customer-profile";
import { uploadCustomerProfilePhoto } from "../../../services/storage";
import { NotificationsSheet } from "../../../components/notifications/NotificationsSheet";
import { FloatingCartBar } from "../../../components/cart/FloatingCartBar";
import {
  AppNotification,
  fetchNotifications,
  formatNotificationTimestamp,
  markAllNotificationsRead,
  markNotificationRead,
  NotificationRow,
  subscribeToNotifications,
} from "../../../services/notifications";
import {
  filterPhoneInput,
  isValidPhilippineMobile,
  PH_MOBILE_ERROR_MESSAGE,
  sanitizePhoneNumber,
} from "../../../lib/phone";
import {
  getSavedAddresses,
  persistAddresses,
  removeSavedAddress,
  saveAddress,
  SavedAddress,
  setDefaultAddress,
} from "../../../lib/saved-addresses";
import {
  createUserAddress,
  deleteUserAddress,
  fetchUserAddresses,
  setDefaultUserAddress,
  updateUserAddress,
} from "../../../services/addresses";
import {
  evaluateReservationLifecycle,
  isOrderActiveStatus,
} from "../../../lib/orders-lifecycle";
import {
  buildPersonalizationInsights,
  buildPersonalizationSignals,
} from "../../../lib/personalization";
import { fetchCustomerMenuItemRatings } from "../../../services/reviews";
import { BarangayAutofillInput } from "../../../components/ui/BarangayAutofillInput";
import StoreMapPicker from "../../../components/auth/StoreMapPicker";
import {
  findClosestMatiBarangay,
  getBarangayDefaultCoordinates,
} from "../../../services/merchant-registration";
import { refreshSupportCaseWarnings } from "../../../services/support-cases";
import { ContactSupportSheet } from "../../../components/support/ContactSupportSheet";
import { ActionSuccessModal } from "../../../components/ui/ActionSuccessModal";
import { LogoutConfirmModal } from "../../../components/ui/LogoutConfirmModal";
import { TermsModal } from "../../../components/ui/TermsModal";

const mffLogo = require("../../../assets/logo.jpg");

interface RegisteredPerk {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bgColor: string;
  title: string;
  description: string;
}

const REGISTERED_MEMBER_PERKS: RegisteredPerk[] = [
  {
    icon: "bicycle",
    color: "#EA5410",
    bgColor: "#FFF7ED",
    title: "Live Order Tracking",
    description: "Track deliveries in real time with 4-digit PIN handoff.",
  },
  {
    icon: "calendar",
    color: "#EA5410",
    bgColor: "#FFF7ED",
    title: "Table Reservations",
    description: "Book tables ahead and get live confirmation updates.",
  },
  {
    icon: "chatbubbles",
    color: "#EA5410",
    bgColor: "#FFF7ED",
    title: "Community Reviews",
    description: "Post food photos, tag eateries, and join Mati foodies.",
  },
  {
    icon: "sparkles",
    color: "#EA5410",
    bgColor: "#FFF7ED",
    title: "Smart Personalization",
    description: "Get tailored picks from your QR check-ins and orders.",
  },
  {
    icon: "location",
    color: "#EA5410",
    bgColor: "#FFF7ED",
    title: "Saved Addresses",
    description: "Save Mati delivery landmarks for faster checkout.",
  },
];

export default function MobileCustomerProfileScreen() {
  const { isLoggedIn, user, recovering, logoutToGuest } = useAuth();
  const { setIsCartOpen } = useCart();
  const { updateProfile, identity } = useSession();
  const { showError, showSuccess, showPrompt } = usePrompt();
  const router = useRouter();
  const { openNewAddress, ts } = useLocalSearchParams<{ openNewAddress?: string; ts?: string }>();

  const [personalizationEnabled, setPersonalizationEnabled] = useState(
    identity?.profile?.personalization_consent ?? true
  );
  const [isTogglingPersonalization, setIsTogglingPersonalization] = useState(false);

  useEffect(() => {
    if (typeof identity?.profile?.personalization_consent === "boolean") {
      setPersonalizationEnabled(identity.profile.personalization_consent);
    }
  }, [identity?.profile?.personalization_consent]);

  // Customer Profile State (Avatar, Cover, Bio & Favorite Dish)
  const [customerProfile, setCustomerProfile] = useState<CustomerProfileData>({
    avatarUrl: null,
    coverPhotoUrl: DEFAULT_COVER_PHOTO,
    bio: "Exploring local eats and restaurants in Mati City.",
    favoriteDish: "",
    badgeTitle: "Mati Food Explorer",
  });
  const [editBio, setEditBio] = useState("");
  const [editFavoriteDish, setEditFavoriteDish] = useState("");
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);

  // Notifications, Terms, & Live Activity State
  const [showNotificationsSheet, setShowNotificationsSheet] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [profileNotifications, setProfileNotifications] = useState<NotificationRow[]>([]);
  const [liveOrders, setLiveOrders] = useState<LiveOrder[]>([]);
  const [liveReservations, setLiveReservations] = useState<CustomerReservation[]>([]);
  const [liveVisits, setLiveVisits] = useState<StoreVisitWithStore[]>([]);
  const [liveDishRatings, setLiveDishRatings] = useState<
    Array<{
      menuItemId: string;
      storeId: string;
      rating: number;
      category?: string | null;
      dishName?: string | null;
      ratedAt?: string | null;
    }>
  >([]);
  const [liveStores, setLiveStores] = useState<LiveStoreProfile[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    getCustomerProfile(user?.id).then((p) => {
      setCustomerProfile(p);
      setEditBio(p.bio);
      setEditFavoriteDish(p.favoriteDish);
    });
  }, [user?.id]);

  const loadProfileNotifications = useCallback(async () => {
    if (!isLoggedIn) {
      setProfileNotifications([]);
      return;
    }
    try {
      const notifs = await fetchNotifications();
      setProfileNotifications(notifs);
    } catch (err) {
      console.warn("Could not load profile notifications:", err);
    }
  }, [isLoggedIn]);

  const loadLiveActivity = useCallback(async () => {
    if (!isLoggedIn) {
      setLiveOrders([]);
      setLiveReservations([]);
      setLiveVisits([]);
      setLiveDishRatings([]);
      return;
    }
    try {
      const [orders, reservations, visits, stores, dishRatings] = await Promise.all([
        fetchCustomerOrders(),
        fetchCustomerReservations(),
        fetchUserVisits(),
        fetchLiveStores(),
        fetchCustomerMenuItemRatings(),
      ]);
      setLiveOrders(orders);
      setLiveReservations(reservations);
      setLiveVisits(visits);
      setLiveStores(stores);
      setLiveDishRatings(dishRatings);
    } catch (e) {
      console.warn("Could not load live profile activity:", e);
    }
  }, [isLoggedIn]);

  // Refresh live counts, notifications, and personalization data whenever the tab gains focus
  useFocusEffect(
    useCallback(() => {
      void loadProfileNotifications();
      void loadLiveActivity();
    }, [loadProfileNotifications, loadLiveActivity])
  );
  const mainScrollRef = useScrollToTopOnFocus<ScrollView>();

  // Real-time subscriptions for notifications, orders, and reservations
  useEffect(() => {
    if (!isLoggedIn || !user?.id) return;

    const unsubNotifs = subscribeToNotifications(user.id, () => {
      void loadProfileNotifications();
    });
    const unsubOrders = subscribeToOrders(
      { customerId: user.id },
      () => {
        void loadLiveActivity();
      },
      "customer"
    );
    const unsubReservations = subscribeToCustomerReservations(user.id, () => {
      void loadLiveActivity();
    });

    return () => {
      unsubNotifs();
      unsubOrders();
      unsubReservations();
    };
  }, [isLoggedIn, user?.id, loadProfileNotifications, loadLiveActivity]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await Promise.all([loadProfileNotifications(), loadLiveActivity()]);
    setIsRefreshing(false);
  };

  // Accurate real-time active counts using the same lifecycle evaluators as /orders
  const activeOrdersCount = useMemo(
    () => liveOrders.filter((o) => isOrderActiveStatus(o.status)).length,
    [liveOrders]
  );

  const activeReservationsCount = useMemo(() => {
    const nowDate = new Date();
    return liveReservations.filter((r) => evaluateReservationLifecycle(r, nowDate).isActiveBooking)
      .length;
  }, [liveReservations]);

  // Real Personalization Insights computed from live QR visits + orders + favorite dish
  const personalizationInsights = useMemo(() => {
    const storesById: Record<
      string,
      { categories?: string[] | null; cuisine?: string | null; name?: string | null }
    > = {};
    const storeNameById: Record<string, string> = {};

    for (const s of liveStores) {
      storesById[s.id] = { categories: s.categories, cuisine: s.category, name: s.name };
      storeNameById[s.id] = s.name;
    }
    for (const v of liveVisits) {
      if (v.store_id && v.storeName && !storeNameById[v.store_id]) {
        storeNameById[v.store_id] = v.storeName;
      }
    }
    for (const o of liveOrders) {
      if (o.storeId && o.storeName && !storeNameById[o.storeId]) {
        storeNameById[o.storeId] = o.storeName;
      }
    }

    const signals = buildPersonalizationSignals({
      enabled: personalizationEnabled,
      visits: liveVisits,
      orders: liveOrders,
      storesById,
      favoriteDish: customerProfile.favoriteDish,
      dishRatings: liveDishRatings,
    });

    return buildPersonalizationInsights(signals, storeNameById);
  }, [
    personalizationEnabled,
    liveVisits,
    liveOrders,
    liveStores,
    customerProfile.favoriteDish,
    liveDishRatings,
  ]);

  const profileUnreadCount = profileNotifications.filter((n) => !n.is_read).length;

  const displayNotifications: AppNotification[] = profileNotifications.map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    timestamp: formatNotificationTimestamp(n.created_at),
    isRead: n.is_read,
    type: (n.type as AppNotification["type"]) || "system",
  }));

  const handleMarkSingleNotificationRead = async (notifId: string) => {
    setProfileNotifications((prev) =>
      prev.map((n) => (n.id === notifId ? { ...n, is_read: true } : n))
    );
    try {
      await markNotificationRead(notifId);
    } catch (err) {
      console.warn("Failed to mark notification read:", err);
      void loadProfileNotifications();
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (profileUnreadCount === 0) return;
    setProfileNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    try {
      await markAllNotificationsRead();
    } catch (err) {
      console.warn("Failed to mark all read:", err);
      void loadProfileNotifications();
      showError("Notifications Error", "Could not update notification read status right now.");
    }
  };

  const handleSelectNotification = (notif: AppNotification) => {
    if (!notif.isRead) {
      void handleMarkSingleNotificationRead(notif.id);
    }
    setShowNotificationsSheet(false);
    if (notif.type === "reservation") {
      router.push({
        pathname: "/(mobile)/(tabs)/orders",
        params: { tab: "reservations", from: "profile", ts: String(Date.now()) },
      });
    } else if (notif.type === "order") {
      router.push({
        pathname: "/(mobile)/(tabs)/orders",
        params: { tab: "deliveries", from: "profile", ts: String(Date.now()) },
      });
    } else if (notif.type === "community") {
      router.push("/(mobile)/(tabs)/community");
    }
  };

  const handlePickAvatar = async () => {
    if (!isLoggedIn) {
      showError(
        "Sign In Required",
        "Please sign in or create an account to customize your profile picture."
      );
      return;
    }
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showError(
          "Permission Required",
          "Please grant access to your photo library to choose a profile picture."
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const uri = result.assets[0].uri;
        setIsUploadingPhoto(true);
        const uploadResult = await uploadCustomerProfilePhoto(uri, "avatar", user?.id);
        if (uploadResult.error || !uploadResult.publicUrl) {
          setIsUploadingPhoto(false);
          showError("Upload Failed", uploadResult.error || "Could not upload profile picture.");
          return;
        }
        const updated = await saveCustomerProfile(user?.id, { avatarUrl: uploadResult.publicUrl });
        setCustomerProfile(updated);
        setIsUploadingPhoto(false);
        showSuccess(
          "Profile Picture Updated",
          "Your profile picture is now active across Mati FoodFinder."
        );
      }
    } catch (err: unknown) {
      setIsUploadingPhoto(false);
      showError("Photo Error", err instanceof Error ? err.message : "Could not select photo.");
    }
  };

  const handlePickCover = async () => {
    if (!isLoggedIn) {
      showError(
        "Sign In Required",
        "Please sign in or create an account to customize your cover photo."
      );
      return;
    }
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showError(
          "Permission Required",
          "Please grant access to your photo library to choose a cover photo."
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.85,
      });
      if (!result.canceled && result.assets && result.assets.length > 0) {
        const uri = result.assets[0].uri;
        setIsUploadingPhoto(true);
        const uploadResult = await uploadCustomerProfilePhoto(uri, "cover", user?.id);
        if (uploadResult.error || !uploadResult.publicUrl) {
          setIsUploadingPhoto(false);
          showError("Upload Failed", uploadResult.error || "Could not upload cover photo.");
          return;
        }
        const updated = await saveCustomerProfile(user?.id, {
          coverPhotoUrl: uploadResult.publicUrl,
        });
        setCustomerProfile(updated);
        setIsUploadingPhoto(false);
        showSuccess("Cover Photo Updated", "Your profile cover photo has been saved.");
      }
    } catch (err: unknown) {
      setIsUploadingPhoto(false);
      showError(
        "Cover Photo Error",
        err instanceof Error ? err.message : "Could not select cover photo."
      );
    }
  };

  // Profile Edit State
  const [editingProfile, setEditingProfile] = useState(false);
  const [editName, setEditName] = useState(user?.name || "");
  const [editPhone, setEditPhone] = useState(user?.phone || "");
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    if (user) {
      setEditName(user.name);
      setEditPhone(filterPhoneInput(user.phone || ""));
    }
  }, [user?.id, user?.name, user?.phone]);

  const handleSaveProfile = async () => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      showError("Name Required", "Please enter your display name.");
      return;
    }
    const cleanPhone = sanitizePhoneNumber(editPhone);
    if (cleanPhone && !isValidPhilippineMobile(cleanPhone)) {
      showError("Invalid Mobile Number", PH_MOBILE_ERROR_MESSAGE);
      return;
    }
    setSavingProfile(true);
    try {
      await Promise.all([
        updateProfile({ display_name: trimmedName, contact_phone: cleanPhone }),
        saveCustomerProfile(user?.id, {
          bio: editBio.trim() || customerProfile.bio,
          favoriteDish: editFavoriteDish.trim(),
        }),
      ]);
      setCustomerProfile((prev) => ({
        ...prev,
        bio: editBio.trim() || prev.bio,
        favoriteDish: editFavoriteDish.trim(),
      }));
      setEditingProfile(false);
      showSuccess("Profile Updated", "Your profile changes have been saved.");
    } catch (e) {
      showError("Update Failed", authMessage(e));
    } finally {
      setSavingProfile(false);
    }
  };

  // Saved Delivery Addresses
  const [addressList, setAddressList] = useState<SavedAddress[]>([]);
  const [showAddCustomAddress, setShowAddCustomAddress] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [newAddressLabel, setNewAddressLabel] = useState("");
  const [newAddressBarangay, setNewAddressBarangay] = useState("Central (City Proper/Poblacion)");
  const [newAddressLatitude, setNewAddressLatitude] = useState<number>(() =>
    getBarangayDefaultCoordinates("Central (City Proper/Poblacion)").latitude
  );
  const [newAddressLongitude, setNewAddressLongitude] = useState<number>(() =>
    getBarangayDefaultCoordinates("Central (City Proper/Poblacion)").longitude
  );
  const [newAddressMapError, setNewAddressMapError] = useState<string | null>(null);
  const [newAddressMapNotice, setNewAddressMapNotice] = useState<string | null>(null);
  const [showFullscreenMap, setShowFullscreenMap] = useState(false);
  const [fullscreenMapHeight, setFullscreenMapHeight] = useState(320);
  const [newAddressLandmark, setNewAddressLandmark] = useState("");

  // Mirrors Store Admin (dashboard/profile.tsx): opening the address form
  // pins the map to the selected barangay's centroid, choosing a barangay
  // re-pins + notices, and moving the pin/GPS re-derives the barangay.
  const handleOpenAddAddress = () => {
    setEditingAddressId(null);
    const coords = getBarangayDefaultCoordinates(newAddressBarangay);
    setNewAddressLatitude(coords.latitude);
    setNewAddressLongitude(coords.longitude);
    setNewAddressMapError(null);
    setNewAddressMapNotice(null);
    setShowFullscreenMap(false);
    setShowAddCustomAddress(true);
  };

  useEffect(() => {
    if (isLoggedIn && openNewAddress === "1") {
      handleOpenAddAddress();
    }
  }, [isLoggedIn, openNewAddress, ts]);

  const handleOpenEditAddress = (addr: SavedAddress) => {
    setEditingAddressId(addr.id);
    setNewAddressLabel(addr.label);
    setNewAddressBarangay(addr.barangay);
    setNewAddressLandmark(addr.landmarkDescription);
    const coords =
      typeof addr.latitude === "number" &&
      Number.isFinite(addr.latitude) &&
      typeof addr.longitude === "number" &&
      Number.isFinite(addr.longitude)
        ? { latitude: addr.latitude, longitude: addr.longitude }
        : getBarangayDefaultCoordinates(addr.barangay);
    setNewAddressLatitude(coords.latitude);
    setNewAddressLongitude(coords.longitude);
    setNewAddressMapError(null);
    setNewAddressMapNotice(null);
    setShowFullscreenMap(false);
    setShowAddCustomAddress(true);
  };

  const handleCloseAddAddress = () => {
    Keyboard.dismiss();
    setNewAddressMapError(null);
    setNewAddressMapNotice(null);
    setEditingAddressId(null);
    setShowFullscreenMap(false);
    setShowAddCustomAddress(false);
  };

  // Shared by the inline picker and the fullscreen picker: moving the pin
  // (tap, drag, or GPS) re-derives the barangay, exactly like Store Admin.
  const handleNewAddressPinChange = (lat: number, lng: number) => {
    setNewAddressLatitude(lat);
    setNewAddressLongitude(lng);
    setNewAddressBarangay(findClosestMatiBarangay(lat, lng));
    setNewAddressMapError(null);
    setNewAddressMapNotice(null);
  };

  const isServerAddressId = (id: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (identity?.id) {
        const res = await fetchUserAddresses(identity.id);
        if (!active) return;
        if (!res.error && res.data.length > 0) {
          setAddressList(res.data);
          persistAddresses(res.data);
          return;
        }
        if (!res.error) {
          // One-time migration: upload legacy device-local addresses to the
          // server so they survive logout and new devices.
          const legacy = getSavedAddresses();
          if (legacy.length > 0) {
            for (const legacyAddr of legacy) {
              if (!isServerAddressId(legacyAddr.id)) {
                await createUserAddress(identity.id, {
                  label: legacyAddr.label,
                  barangay: legacyAddr.barangay,
                  landmarkDescription: legacyAddr.landmarkDescription,
                  latitude: legacyAddr.latitude,
                  longitude: legacyAddr.longitude,
                  icon: legacyAddr.icon,
                  isDefault: legacyAddr.isDefault,
                });
              }
            }
            const migrated = await fetchUserAddresses(identity.id);
            if (!active) return;
            if (!migrated.error && migrated.data.length > 0) {
              setAddressList(migrated.data);
              persistAddresses(migrated.data);
              return;
            }
          }
          if (active) setAddressList([]);
          return;
        }
      }
      if (active) setAddressList(getSavedAddresses());
    })();
    return () => {
      active = false;
    };
  }, [identity?.id]);

  const handleSelectDefaultSavedAddress = async (addr: SavedAddress) => {
    let updated: SavedAddress[] | null = null;
    if (identity?.id && isServerAddressId(addr.id)) {
      const res = await setDefaultUserAddress(identity.id, addr.id);
      if (res.success) {
        const refreshed = await fetchUserAddresses(identity.id);
        if (!refreshed.error) updated = refreshed.data;
      }
    }
    if (!updated) {
      updated = setDefaultAddress(addr.id);
    }
    setAddressList(updated);
    persistAddresses(updated);
    try {
      await updateProfile({
        default_barangay: addr.barangay,
        delivery_address: addr.landmarkDescription,
      });
      showSuccess(
        "Default Address Updated",
        `"${addr.label}" (${addr.barangay}) is now your default delivery address.`
      );
    } catch (e) {
      showError("Address Sync Error", authMessage(e));
    }
  };

  const handleAddCustomAddress = async () => {
    if (!newAddressLabel.trim()) {
      showError("Missing Location", "Please enter a location name (e.g. Home, Office).");
      return;
    }
    if (!newAddressLandmark.trim()) {
      showError("Missing Landmark", "Please describe the street or nearby landmark.");
      return;
    }

    if (!Number.isFinite(newAddressLatitude) || !Number.isFinite(newAddressLongitude)) {
      setNewAddressMapError("Please pin the address on the map before saving.");
      showError("Pin Required", "Please pin the address on the map before saving.");
      return;
    }

    const isEditingAddress = editingAddressId !== null;
    const existingAddr = isEditingAddress
      ? addressList.find((a) => a.id === editingAddressId)
      : undefined;

    const newAddr: SavedAddress = {
      id: editingAddressId ?? `addr-${Date.now()}`,
      label: newAddressLabel.trim(),
      icon: existingAddr?.icon ?? "location",
      barangay: newAddressBarangay,
      landmarkDescription: newAddressLandmark.trim(),
      latitude: newAddressLatitude,
      longitude: newAddressLongitude,
      isDefault: isEditingAddress
        ? (existingAddr?.isDefault ?? false)
        : addressList.length === 0,
    };

    let updated: SavedAddress[] | null = null;
    if (identity?.id) {
      const res =
        isEditingAddress && isServerAddressId(newAddr.id)
          ? await updateUserAddress(identity.id, newAddr.id, {
              label: newAddr.label,
              barangay: newAddr.barangay,
              landmarkDescription: newAddr.landmarkDescription,
              latitude: newAddr.latitude,
              longitude: newAddr.longitude,
              icon: newAddr.icon,
            })
          : await createUserAddress(identity.id, {
              label: newAddr.label,
              barangay: newAddr.barangay,
              landmarkDescription: newAddr.landmarkDescription,
              latitude: newAddr.latitude,
              longitude: newAddr.longitude,
              icon: newAddr.icon,
              isDefault: newAddr.isDefault,
            });
      if (res.success) {
        const refreshed = await fetchUserAddresses(identity.id);
        if (!refreshed.error && refreshed.data.length > 0) updated = refreshed.data;
      }
    }
    if (!updated) {
      updated = saveAddress(newAddr);
    }
    setAddressList(updated);
    persistAddresses(updated);
    setNewAddressLabel("");
    setNewAddressLandmark("");
    setNewAddressMapError(null);
    setNewAddressMapNotice(null);
    setEditingAddressId(null);
    setShowAddCustomAddress(false);

    if (newAddr.isDefault) {
      void updateProfile({
        default_barangay: newAddr.barangay,
        delivery_address: newAddr.landmarkDescription,
      }).catch(() => {});
    }

    setTimeout(() => {
      showSuccess(
        isEditingAddress ? "Address Updated" : "Address Saved",
        isEditingAddress
          ? `"${newAddr.label}" has been updated in your saved delivery addresses.`
          : `"${newAddr.label}" has been added to your saved delivery addresses.`
      );
    }, 150);
  };

  const handleRemoveAddress = (addr: SavedAddress) => {
    showPrompt({
      title: "Remove Address?",
      message: `Remove "${addr.label}" from your saved delivery addresses?`,
      tone: "error",
      actionLabel: "Remove",
      cancelLabel: "Cancel",
      onAction: async () => {
        let updated: SavedAddress[] | null = null;
        if (identity?.id && isServerAddressId(addr.id)) {
          const res = await deleteUserAddress(identity.id, addr.id);
          if (res.success) {
            const refreshed = await fetchUserAddresses(identity.id);
            if (!refreshed.error) updated = refreshed.data;
          }
        }
        if (!updated) {
          updated = removeSavedAddress(addr.id);
        }
        setAddressList(updated);
        persistAddresses(updated);
        showSuccess("Address Removed", `"${addr.label}" has been removed from your saved addresses.`);
      },
    });
  };

  const [showContactSupport, setShowContactSupport] = useState(false);

  // Overdue-case warnings are notification-only: refresh them lazily here.
  useEffect(() => {
    if (isLoggedIn) {
      void refreshSupportCaseWarnings("customer");
    }
  }, [isLoggedIn]);

  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutSuccess, setShowLogoutSuccess] = useState(false);
  const [showLoginSuccess, setShowLoginSuccess] = useState(false);

  const handleConfirmSignOut = () => {
    setShowLogoutConfirm(false);
    setShowLogoutSuccess(true);
  };

  const handleLogoutSuccessClose = async () => {
    setShowLogoutSuccess(false);
    setSigningOut(true);
    setSignOutError(null);
    try {
      await logoutToGuest();
    } catch (error) {
      const msg = authMessage(error);
      setSignOutError(msg);
      showError("Sign Out Error", msg);
    } finally {
      setSigningOut(false);
      if (Platform.OS === "web") {
        router.replace("/");
      }
    }
  };

  const handleTogglePersonalizationAttempt = async (forcedVal?: boolean) => {
    if (!isLoggedIn) {
      showPrompt({
        title: "Registered Users Only",
        message:
          "Guest mode is anonymous, so personal check-ins and tailored recommendations cannot be saved. Sign in to enable Personalization.",
        tone: "error",
        actionLabel: "Sign In",
        onAction: () => router.push("/login"),
      });
      return;
    }
    if (isTogglingPersonalization) return;

    const nextVal = typeof forcedVal === "boolean" ? forcedVal : !personalizationEnabled;
    setPersonalizationEnabled(nextVal);
    setIsTogglingPersonalization(true);
    try {
      await updateProfile({ personalization_consent: nextVal });
      showSuccess(
        nextVal ? "Personalization Enabled" : "Personalization Paused",
        nextVal
          ? "Your Home restaurants, featured dishes, Community Feed, and Explore favorites are now tailored to your real visits and orders."
          : "Personalization is paused. Home, Feed, and Explore now use standard non-personalized ordering."
      );
    } catch (err) {
      setPersonalizationEnabled(!nextVal);
      showError("Personalization Error", authMessage(err));
    } finally {
      setIsTogglingPersonalization(false);
    }
  };

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-[#F8FAFC]">
      {/* Unified Clean Top Header matching Home, Feed, Explore & Orders (no '?' button) */}
      <View className="px-4 py-2.5 bg-white border-b border-gray-100">
        <View className="w-full max-w-2xl self-center flex-row justify-between items-center gap-3">
          <View className="flex-row items-center gap-2.5 flex-1 min-w-0">
            <View className="w-9 h-9 rounded-xl bg-white border border-gray-200 p-0.5 items-center justify-center overflow-hidden shrink-0">
              <Image
                source={mffLogo}
                style={{ width: 28, height: 28, borderRadius: 6 }}
                resizeMode="contain"
                accessibilityLabel="Mati FoodFinder logo"
              />
            </View>
            <View className="flex-1 min-w-0">
              <Text
                className="text-sm font-black text-gray-900 tracking-tight"
                numberOfLines={1}
              >
                Mati FoodFinder
              </Text>
              <Text className="text-[11px] font-semibold text-[#EA5410] mt-0.5" numberOfLines={1}>Manage your account and settings.</Text>
            </View>
          </View>

          <View className="flex-row items-center gap-2 shrink-0">
            {isLoggedIn ? (
              <Pressable
                onPress={() => {
                  void loadProfileNotifications();
                  setShowNotificationsSheet(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Notifications"
                className="relative w-9 h-9 rounded-full bg-gray-50 border border-gray-200/80 items-center justify-center active:bg-gray-100 shrink-0 cursor-pointer"
              >
                <Ionicons name="notifications-outline" size={18} color="#374151" />
                {profileUnreadCount > 0 && (
                  <View className="absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-[#EA5410] items-center justify-center border-2 border-white">
                    <Text className="text-[9px] font-black text-white">
                      {profileUnreadCount > 9 ? "9+" : profileUnreadCount}
                    </Text>
                  </View>
                )}
              </Pressable>
            ) : (
              <Pressable
                onPress={() => router.push("/login")}
                accessibilityRole="button"
                className="bg-[#EA5410] px-3.5 py-2 rounded-full flex-row items-center gap-1.5 shrink-0 active:opacity-90 cursor-pointer"
              >
                <Ionicons name="log-in-outline" size={14} color="white" />
                <Text className="text-xs font-bold text-white">Sign In</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>

      <ScrollView
        ref={mainScrollRef}
        className="flex-1 px-3.5 sm:px-4 pt-3.5"
        contentContainerStyle={{ paddingBottom: 20 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={["#EA5410"]}
            tintColor="#EA5410"
          />
        }
      >
        <View className="w-full max-w-2xl self-center">
          {/* GUEST MEMBER PRIVILEGES SHOWCASE */}
          {!isLoggedIn && (
            <View className="bg-white rounded-2xl border border-gray-200/90 p-3.5 mb-4">
              <View className="flex-row items-center justify-between mb-2">
                <Text className="text-[10px] font-bold text-[#EA5410] uppercase tracking-wider">
                  MEMBER PRIVILEGES
                </Text>
                <Text className="text-[10px] font-semibold text-gray-400">Free Account</Text>
              </View>

              <Text className="text-base font-black text-gray-900 tracking-tight mb-1 leading-snug">
                Unlock the Full Mati Foodie Experience
              </Text>
              <Text className="text-[11px] text-gray-500 leading-snug mb-3">
                Browsing is free. Create an account to unlock:
              </Text>

              <View className="gap-2 mb-3.5">
                {REGISTERED_MEMBER_PERKS.map((perk) => (
                  <View
                    key={perk.title}
                    className="flex-row items-start gap-2.5 p-2.5 rounded-xl bg-gray-50/90 border border-gray-100"
                  >
                    <View
                      style={{ backgroundColor: perk.bgColor }}
                      className="w-8 h-8 rounded-lg items-center justify-center shrink-0 mt-0.5"
                    >
                      <Ionicons name={perk.icon} size={16} color={perk.color} />
                    </View>
                    <View className="flex-1">
                      <Text className="text-[11px] font-bold text-gray-900 mb-0.5">
                        {perk.title}
                      </Text>
                      <Text className="text-[10px] text-gray-500 leading-snug">
                        {perk.description}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>

              <Pressable
                onPress={() => router.push("/(mobile)/auth/customer-register")}
                className="w-full py-2.5 bg-[#EA5410] rounded-xl items-center flex-row justify-center gap-1.5 active:opacity-90 mb-2 cursor-pointer"
              >
                <Ionicons name="person-add-outline" size={14} color="white" />
                <Text className="text-white font-extrabold text-xs">
                  Create Free Account
                </Text>
              </Pressable>

              <View className="flex-row items-center justify-center gap-1">
                <Text className="text-[10px] text-gray-500">Already have an account?</Text>
                <Pressable onPress={() => router.push("/login")}>
                  <Text className="text-[10px] font-black text-[#EA5410]">
                    Sign In to Your Account
                  </Text>
                </Pressable>
              </View>

              {Platform.OS !== "web" && (
                <View className="mt-3 pt-3 border-t border-gray-100">
                  <Text className="text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-2 text-center">
                    Partner Portals
                  </Text>
                  <View className="flex-row gap-2">
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push("/login")}
                      className="flex-1 py-2 bg-gray-100 rounded-xl flex-row items-center justify-center gap-1.5 active:bg-gray-200"
                    >
                      <Ionicons name="bicycle-outline" size={13} color="#111827" />
                      <Text className="text-[11px] font-bold text-gray-800">Driver Sign In</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => router.push("/login")}
                      className="flex-1 py-2 bg-gray-100 rounded-xl flex-row items-center justify-center gap-1.5 active:bg-gray-200"
                    >
                      <Ionicons name="storefront-outline" size={13} color="#111827" />
                      <Text className="text-[11px] font-bold text-gray-800">Store Admin</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          )}

          {/* 1. CUSTOMER IDENTITY CARD */}
          {isLoggedIn && (
          <View className="bg-white rounded-2xl border border-gray-200/80 overflow-hidden mb-3.5">
            {/* Cover Photo Banner */}
            <View className="h-32 w-full bg-gray-100 relative overflow-hidden">
              <Image
                source={{ uri: customerProfile.coverPhotoUrl || DEFAULT_COVER_PHOTO }}
                className="w-full h-full"
                resizeMode="cover"
              />
              <View className="absolute inset-0 bg-black/15" />

              {isLoggedIn && (
                <Pressable
                  onPress={handlePickCover}
                  disabled={isUploadingPhoto}
                  className="absolute top-2.5 right-2.5 bg-black/55 px-2.5 py-1 rounded-full flex-row items-center gap-1.5 border border-white/20 active:bg-black/75 cursor-pointer"
                >
                  {isUploadingPhoto ? (
                    <ActivityIndicator size="small" color="white" />
                  ) : (
                    <Ionicons name="camera" size={12} color="white" />
                  )}
                  <Text className="text-[10px] font-bold text-white">
                    {isUploadingPhoto ? "Uploading..." : "Edit Cover"}
                  </Text>
                </Pressable>
              )}
            </View>

            {/* Overlapping Avatar & Header Row */}
            <View className="px-3.5 pb-3.5 pt-0">
              <View className="flex-row items-end justify-between -mt-10 mb-2">
                <View className="relative">
                  <View
                    style={{ width: 80, height: 80, borderRadius: 40 }}
                    className="border-4 border-white bg-gray-100 overflow-hidden items-center justify-center"
                  >
                    <Image
                      source={{ uri: customerProfile.avatarUrl || DEFAULT_AVATAR }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                    />
                  </View>
                  {isLoggedIn && (
                    <Pressable
                      onPress={handlePickAvatar}
                      disabled={isUploadingPhoto}
                      accessibilityRole="button"
                      accessibilityLabel="Change profile picture"
                      className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-gray-800 border-2 border-white items-center justify-center active:bg-black cursor-pointer"
                    >
                      <Ionicons name="camera" size={12} color="white" />
                    </Pressable>
                  )}
                </View>

                <View className="flex-row items-center gap-1.5 mb-1">
                  {isLoggedIn && !editingProfile ? (
                    <Pressable
                      onPress={() => setEditingProfile(true)}
                      className="bg-gray-50 border border-gray-200 px-3 py-1.5 rounded-full flex-row items-center gap-1 active:bg-gray-100 cursor-pointer"
                    >
                      <Ionicons name="create-outline" size={13} color="#4B5563" />
                      <Text className="text-[11px] font-semibold text-gray-700">Edit Profile</Text>
                    </Pressable>
                  ) : isLoggedIn && editingProfile ? (
                    <>
                      <Pressable
                        onPress={() => setEditingProfile(false)}
                        disabled={savingProfile}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel editing profile"
                        className="bg-gray-50 border border-gray-200 px-3 py-1.5 rounded-full flex-row items-center gap-1 active:bg-gray-100 cursor-pointer"
                      >
                        <Text className="text-[11px] font-semibold text-gray-700">Cancel</Text>
                      </Pressable>
                      <Pressable
                        onPress={handleSaveProfile}
                        disabled={savingProfile}
                        accessibilityRole="button"
                        accessibilityLabel="Save profile changes"
                        className="bg-[#EA5410] px-3 py-1.5 rounded-full flex-row items-center gap-1 active:opacity-90 cursor-pointer"
                      >
                        {savingProfile ? (
                          <ActivityIndicator size="small" color="white" />
                        ) : (
                          <Ionicons name="checkmark-outline" size={13} color="white" />
                        )}
                        <Text className="text-[11px] font-semibold text-white">
                          {savingProfile ? "Saving..." : "Save Profile"}
                        </Text>
                      </Pressable>
                    </>
                  ) : null}
                </View>
              </View>

              {/* Name & Account Details */}
              <View className="mb-2">
                <View className="flex-row items-center gap-2 flex-wrap">
                  <Text className="text-base font-extrabold text-gray-900">
                    {isLoggedIn ? user?.name : "Guest Customer"}
                  </Text>
                  {!isLoggedIn && (
                    <View className="px-2 py-0.5 rounded-full bg-gray-100 border border-gray-200/80 flex-row items-center gap-1">
                      <View className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                      <Text className="text-[9px] font-semibold text-gray-600 uppercase tracking-wide">
                        Guest Mode
                      </Text>
                    </View>
                  )}
                </View>
                <Text className="text-xs text-gray-500 font-normal mt-0.5">
                  {isLoggedIn
                    ? user?.email
                    : "Sign in to customize your profile, leave reviews, and track orders."}
                </Text>
              </View>

              {/* Bio */}
              {isLoggedIn && (
                <View className="bg-gray-50/70 rounded-xl p-2.5 border border-gray-100 mb-2">
                  <Text className="text-xs text-gray-700 leading-snug font-normal">
                    "{customerProfile.bio}"
                  </Text>
                </View>
              )}

              {/* Edit Profile Form */}
              {isLoggedIn && !recovering && editingProfile && (
                <View className="bg-gray-50/80 p-3 rounded-xl border border-gray-200/80 mb-2.5">
                  <Text className="text-xs font-bold text-gray-800 mb-1">Display Name</Text>
                  <TextInput
                    value={editName}
                    onChangeText={setEditName}
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-2.5"
                    placeholder="Your Full Name"
                  />

                  <Text className="text-xs font-bold text-gray-800 mb-1">Contact Phone</Text>
                  <TextInput
                    value={editPhone}
                    onChangeText={(text) => setEditPhone(filterPhoneInput(text))}
                    maxLength={13}
                    keyboardType="phone-pad"
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-2.5"
                    placeholder="0912 345 6789"
                  />

                  <Text className="text-xs font-bold text-gray-800 mb-1">
                    Bio (Shown in Community Food Feed)
                  </Text>
                  <TextInput
                    value={editBio}
                    onChangeText={setEditBio}
                    multiline
                    numberOfLines={2}
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-2.5"
                    placeholder="Tell fellow foodies about your cravings in Mati..."
                  />

                  <Text className="text-xs font-bold text-gray-800 mb-1">
                    Favorite Dish (Used for Personalization)
                  </Text>
                  <TextInput
                    value={editFavoriteDish}
                    onChangeText={setEditFavoriteDish}
                    className="bg-white border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-3"
                    placeholder="e.g. Pork Humba, Kinilaw, Chicken Inasal"
                  />
                </View>
              )}

            </View>
          </View>
          )}

          {!!signOutError && (
            <Text accessibilityRole="alert" className="text-red-700 mb-3 px-1">
              {signOutError}
            </Text>
          )}

          {/* 2. HIGH-IMPACT PERSONALIZATION MODE SETTINGS */}
          {isLoggedIn && (
            <View className="bg-white rounded-2xl border border-gray-200/80 p-4 mb-3.5">
              <View className="flex-row items-center gap-3">
                <View className="w-9 h-9 rounded-xl bg-orange-50 border border-orange-100 items-center justify-center shrink-0">
                  <Ionicons name="sparkles-outline" size={17} color="#EA5410" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-sm font-extrabold text-gray-900" numberOfLines={1}>
                    Personalization Mode
                  </Text>
                  <Text
                    className={`text-[10px] font-bold mt-0.5 ${
                      personalizationEnabled ? "text-emerald-600" : "text-gray-400"
                    }`}
                  >
                    {personalizationEnabled ? "Active — shaping your feed & rankings" : "Paused"}
                  </Text>
                </View>

                <Pressable
                  onPress={() => handleTogglePersonalizationAttempt()}
                  disabled={isTogglingPersonalization}
                  hitSlop={8}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: personalizationEnabled, disabled: isTogglingPersonalization }}
                  accessibilityLabel="Personalization Mode"
                >
                  <Switch
                    trackColor={{ false: "#E5E7EB", true: "#EA5410" }}
                    thumbColor={personalizationEnabled ? "#FFFFFF" : "#F9FAFB"}
                    ios_backgroundColor="#E5E7EB"
                    onValueChange={(val) => handleTogglePersonalizationAttempt(val)}
                    value={personalizationEnabled}
                    disabled={isTogglingPersonalization}
                  />
                </Pressable>
              </View>

              <View className="mt-3 pt-3 border-t border-gray-100">
                {personalizationEnabled ? (
                  <View className="gap-3.5">
                    <Text className="text-[11px] text-gray-500 leading-relaxed">
                      Actively personalizes your Home restaurant & dish rankings, For You Community
                      Feed order, and Explore Map favorites using your real check-ins, orders, and
                      preferred dish.
                    </Text>

                    {/* Live Activity Metrics Grid — fixed 2×2 equal cells */}
                    <View className="gap-2">
                      <View className="flex-row gap-2">
                        <View className="flex-1 min-w-0 bg-gray-50/80 rounded-xl px-3 py-2.5 border border-gray-100">
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="qr-code-outline" size={11} color="#9CA3AF" />
                            <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide" numberOfLines={1}>
                              QR Check-Ins
                            </Text>
                          </View>
                          <Text className="text-base font-extrabold text-gray-900 mt-1">
                            {personalizationInsights.totalCheckIns}
                          </Text>
                        </View>
                        <View className="flex-1 min-w-0 bg-gray-50/80 rounded-xl px-3 py-2.5 border border-gray-100">
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="receipt-outline" size={11} color="#9CA3AF" />
                            <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide" numberOfLines={1}>
                              Successful Orders
                            </Text>
                          </View>
                          <Text className="text-base font-extrabold text-gray-900 mt-1">
                            {personalizationInsights.totalOrdersTracked}
                          </Text>
                        </View>
                      </View>
                      <View className="flex-row gap-2 items-stretch">
                        <Pressable
                          onPress={() => {
                            const topId = personalizationInsights.topStoreId;
                            if (topId) {
                              router.push({
                                pathname: "/(mobile)/store/[id]",
                                params: {
                                  id: topId,
                                  name: personalizationInsights.topStoreName || undefined,
                                },
                              });
                            }
                          }}
                          disabled={!personalizationInsights.topStoreId}
                          accessibilityRole="button"
                          accessibilityLabel={
                            personalizationInsights.topStoreName
                              ? `Open ${personalizationInsights.topStoreName}`
                              : "No favorite spot yet — check in with QR at a store"
                          }
                          className={`flex-1 min-w-0 bg-orange-50/60 rounded-xl px-3 py-2.5 border border-orange-100 active:opacity-80 cursor-pointer ${
                            personalizationInsights.topStoreId ? "" : "opacity-60"
                          }`}
                        >
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="storefront-outline" size={11} color="#EA5410" />
                            <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide flex-1" numberOfLines={1}>
                              #1 Favorite Spot
                            </Text>
                            {!!personalizationInsights.topStoreId && (
                              <Ionicons name="chevron-forward" size={12} color="#EA5410" />
                            )}
                          </View>
                          <Text
                            className="text-xs font-bold text-[#EA5410] mt-1"
                            numberOfLines={1}
                          >
                            {personalizationInsights.topStoreName || "None yet"}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            const fav = personalizationInsights.favoriteDishDetail;
                            if (fav?.storeId) {
                              router.push({
                                pathname: "/(mobile)/store/[id]",
                                params: {
                                  id: fav.storeId,
                                  name: fav.storeName || undefined,
                                  // Opens the food's own view on the store page.
                                  ...(fav.menuItemId ? { dishId: fav.menuItemId } : {}),
                                },
                              });
                            }
                          }}
                          disabled={!personalizationInsights.favoriteDishDetail?.storeId}
                          accessibilityRole="button"
                          accessibilityLabel="Open your favorite food"
                          className={`flex-1 min-w-0 bg-orange-50/60 rounded-xl px-3 py-2.5 border border-orange-100 active:opacity-80 cursor-pointer ${
                            personalizationInsights.favoriteDishDetail?.storeId ? "" : "opacity-60"
                          }`}
                        >
                          <View className="flex-row items-center gap-1">
                            <Ionicons name="restaurant-outline" size={11} color="#EA5410" />
                            <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide flex-1" numberOfLines={1}>
                              Favorite Food
                            </Text>
                            {!!personalizationInsights.favoriteDishDetail?.storeId && (
                              <Ionicons name="chevron-forward" size={12} color="#EA5410" />
                            )}
                          </View>
                          {personalizationInsights.favoriteDishDetail ? (
                            <>
                              <Text
                                className="text-xs font-bold text-gray-900 mt-1"
                                numberOfLines={1}
                              >
                                {personalizationInsights.favoriteDishDetail.dishName} · ★
                                {personalizationInsights.favoriteDishDetail.rating}
                              </Text>
                              <Text
                                className="text-[10px] font-semibold text-[#EA5410]"
                                numberOfLines={1}
                              >
                                {personalizationInsights.favoriteDishDetail.storeName ||
                                  "Tap to view food"}
                              </Text>
                            </>
                          ) : (
                            <Text className="text-xs font-bold text-gray-900 mt-1">
                              None yet
                            </Text>
                          )}
                        </Pressable>
                      </View>
                    </View>

                    {/* Top Taste Categories Derived from Real Activity */}
                    {personalizationInsights.topCategories.length > 0 && (
                      <View>
                        <View className="flex-row items-center gap-1 mb-1.5">
                          <Ionicons name="flame-outline" size={12} color="#EA5410" />
                          <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide">
                            Top Tastes
                          </Text>
                        </View>
                        <View className="flex-row items-center gap-1.5 flex-wrap">
                          {personalizationInsights.topCategories.map((cat) => (
                            <View
                              key={cat}
                              className="bg-orange-50 border border-orange-200/80 px-2.5 py-1 rounded-full"
                            >
                              <Text className="text-[11px] font-bold text-[#EA5410]">{cat}</Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}

                    {/* System Impact Indicators */}
                    <View>
                      <Text className="text-[9px] uppercase font-bold text-gray-400 tracking-wide mb-1.5">
                        Applied To
                      </Text>
                      <View className="flex-row flex-wrap gap-1.5">
                        {["Home Rankings", "For You Feed", "Explore Favorites"].map((surface) => (
                          <View
                            key={surface}
                            className="flex-row items-center gap-1 bg-emerald-50/70 border border-emerald-100 px-2.5 py-1.5 rounded-full"
                          >
                            <Ionicons name="checkmark-circle" size={12} color="#059669" />
                            <Text className="text-[10px] font-semibold text-gray-700">{surface}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  </View>
                ) : (
                  <View className="flex-row items-center justify-between gap-3 bg-gray-50/80 border border-gray-100 rounded-xl px-3 py-3">
                    <Text className="text-[11px] text-gray-500 leading-relaxed flex-1">
                      Personalization is paused. Home, Community Feed, and Explore are using
                      standard non-personalized ordering.
                    </Text>
                    <Pressable
                      onPress={() => handleTogglePersonalizationAttempt(true)}
                      disabled={isTogglingPersonalization}
                      accessibilityRole="button"
                      accessibilityLabel="Enable Personalization Mode"
                      className="px-3.5 py-2 bg-[#EA5410] rounded-full items-center active:opacity-80 shrink-0 cursor-pointer"
                    >
                      <Text className="text-white font-bold text-[11px]">Enable</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          )}

          {/* 3. SAVED DELIVERY ADDRESSES */}
          {isLoggedIn && (
            <View className="bg-white rounded-2xl border border-gray-200/80 p-3.5 mb-3.5">
              <View className="flex-row items-center justify-between mb-1.5">
                <View className="flex-row items-center gap-2">
                  <View className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center">
                    <Ionicons name="location-outline" size={15} color="#4B5563" />
                  </View>
                  <Text className="text-xs font-bold text-gray-900">Saved Delivery Addresses</Text>
                </View>

                <Pressable
                  onPress={handleOpenAddAddress}
                  className="px-2.5 py-1 bg-gray-50 border border-gray-200 rounded-lg flex-row items-center gap-1 active:bg-gray-100 cursor-pointer"
                >
                  <Ionicons name="add" size={13} color="#4B5563" />
                  <Text className="text-[10px] font-semibold text-gray-700">New Address</Text>
                </Pressable>
              </View>

              <Text className="text-[11px] text-gray-500 mb-3 leading-snug">
                Save your frequent Mati delivery spots to skip entering streets & landmarks during
                checkout.
              </Text>

              {addressList.length === 0 ? (
                <View className="py-4 px-3 items-center justify-center bg-gray-50 border border-dashed border-gray-200 rounded-xl mb-3">
                  <Ionicons name="location-outline" size={20} color="#9CA3AF" />
                  <Text className="text-xs font-semibold text-gray-700 mt-1">
                    No saved addresses yet
                  </Text>
                  <Text className="text-[10px] text-gray-400 text-center mt-0.5">
                    Tap + New Address above to save your home or office delivery location.
                  </Text>
                </View>
              ) : (
                <View className="gap-2 mb-3">
                  {addressList.map((addr) => (
                    <View
                      key={addr.id}
                      className={`p-2.5 rounded-xl border flex-row items-center justify-between gap-2 ${
                        addr.isDefault
                          ? "bg-orange-50/30 border-orange-200/80"
                          : "bg-gray-50/70 border-gray-100"
                      }`}
                    >
                      <View className="flex-row items-center gap-2 flex-1 min-w-0">
                        <View
                          className={`w-7 h-7 rounded-lg items-center justify-center shrink-0 ${
                            addr.isDefault ? "bg-orange-100" : "bg-gray-200/80"
                          }`}
                        >
                          <Ionicons
                            name={
                              addr.icon === "home"
                                ? "home-outline"
                                : addr.icon === "briefcase"
                                ? "briefcase-outline"
                                : addr.icon === "water"
                                ? "water-outline"
                                : "location-outline"
                            }
                            size={13}
                            color={addr.isDefault ? "#EA5410" : "#4B5563"}
                          />
                        </View>
                        <View className="flex-1 min-w-0">
                          <View className="flex-row items-center gap-1.5 flex-wrap">
                            <Text className="text-xs font-bold text-gray-900">{addr.label}</Text>
                            {addr.isDefault && (
                              <View className="bg-orange-100 px-1.5 py-0.5 rounded">
                                <Text className="text-[8px] font-bold text-[#EA5410] uppercase">
                                  DEFAULT
                                </Text>
                              </View>
                            )}
                          </View>
                          <Text className="text-[10px] text-gray-500 font-medium" numberOfLines={1}>
                            Brgy. {addr.barangay}
                          </Text>
                          <Text className="text-[10px] text-gray-600" numberOfLines={1}>
                            {addr.landmarkDescription}
                          </Text>
                          {typeof addr.latitude === "number" &&
                          typeof addr.longitude === "number" ? (
                            <Text className="text-[9px] text-gray-400 font-mono" numberOfLines={1}>
                              {addr.latitude.toFixed(5)}, {addr.longitude.toFixed(5)}
                            </Text>
                          ) : null}
                        </View>
                      </View>

                      <View className="flex-row items-center gap-1.5 shrink-0">
                        {!addr.isDefault && (
                          <Pressable
                            onPress={() => handleSelectDefaultSavedAddress(addr)}
                            className="px-2 py-1 bg-white border border-gray-200 rounded-lg active:bg-gray-100 cursor-pointer"
                          >
                            <Text className="text-[9px] font-semibold text-gray-700">
                              Set Default
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => handleOpenEditAddress(addr)}
                          accessibilityRole="button"
                          accessibilityLabel={`Edit ${addr.label}`}
                          className="w-6 h-6 rounded-md items-center justify-center bg-gray-100 active:bg-gray-200 cursor-pointer"
                        >
                          <Ionicons name="create-outline" size={12} color="#9CA3AF" />
                        </Pressable>
                        <Pressable
                          onPress={() => handleRemoveAddress(addr)}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${addr.label}`}
                          className="w-6 h-6 rounded-md items-center justify-center bg-gray-100 active:bg-gray-200 cursor-pointer"
                        >
                          <Ionicons name="trash-outline" size={12} color="#9CA3AF" />
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              <View className="flex-row items-center gap-1.5 bg-gray-50 p-2 rounded-lg border border-gray-100">
                <Ionicons name="cash-outline" size={13} color="#6B7280" />
                <Text className="text-[10px] text-gray-500">
                  Payment: <Text className="font-semibold text-gray-700">Cash on Delivery (COD)</Text>
                </Text>
              </View>
            </View>
          )}

          {/* 4. ORDERS & BOOKINGS SHORTCUTS (Strictly real active counts + exact tab navigation) */}
          {isLoggedIn && (
            <View className="bg-white rounded-2xl border border-gray-200/80 p-3.5 mb-3.5">
              <View className="flex-row items-center justify-between mb-2">
                <Text className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                  Quick Shortcuts
                </Text>
                {activeOrdersCount + activeReservationsCount > 0 && (
                  <View className="bg-gray-100 px-2 py-0.5 rounded-full flex-row items-center gap-1">
                    <View className="w-1.5 h-1.5 rounded-full bg-[#EA5410]" />
                    <Text className="text-[10px] font-semibold text-gray-700">
                      {activeOrdersCount + activeReservationsCount} Active
                    </Text>
                  </View>
                )}
              </View>

              <View className="gap-2">
                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/(mobile)/(tabs)/orders",
                      params: { tab: "deliveries", from: "profile", ts: String(Date.now()) },
                    })
                  }
                  className="flex-row justify-between items-center p-2.5 bg-gray-50/70 rounded-xl border border-gray-100 active:bg-gray-100/70 cursor-pointer"
                >
                  <View className="flex-row items-center gap-2.5">
                    <View className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center">
                      <Ionicons name="bicycle-outline" size={15} color="#4B5563" />
                    </View>
                    <Text className="text-xs font-semibold text-gray-800">Active Deliveries</Text>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View
                      className={`px-2 py-0.5 rounded-full ${
                        activeOrdersCount > 0 ? "bg-orange-100" : "bg-gray-100"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold ${
                          activeOrdersCount > 0 ? "text-[#EA5410]" : "text-gray-500"
                        }`}
                      >
                        {activeOrdersCount} Active
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={14} color="#9ca3af" />
                  </View>
                </Pressable>

                <Pressable
                  onPress={() =>
                    router.push({
                      pathname: "/(mobile)/(tabs)/orders",
                      params: { tab: "reservations", from: "profile", ts: String(Date.now()) },
                    })
                  }
                  className="flex-row justify-between items-center p-2.5 bg-gray-50/70 rounded-xl border border-gray-100 active:bg-gray-100/70 cursor-pointer"
                >
                  <View className="flex-row items-center gap-2.5">
                    <View className="w-7 h-7 rounded-lg bg-gray-100 items-center justify-center">
                      <Ionicons name="calendar-outline" size={15} color="#4B5563" />
                    </View>
                    <Text className="text-xs font-semibold text-gray-800">Table Bookings</Text>
                  </View>
                  <View className="flex-row items-center gap-1.5">
                    <View
                      className={`px-2 py-0.5 rounded-full ${
                        activeReservationsCount > 0 ? "bg-orange-100" : "bg-gray-100"
                      }`}
                    >
                      <Text
                        className={`text-[10px] font-bold ${
                          activeReservationsCount > 0 ? "text-[#EA5410]" : "text-gray-500"
                        }`}
                      >
                        {activeReservationsCount} Active
                      </Text>
                    </View>
                    <Ionicons name="chevron-forward" size={14} color="#9ca3af" />
                  </View>
                </Pressable>
              </View>
            </View>
          )}

          {/* 5. ABOUT MFF */}
          <View className="bg-white rounded-2xl border border-gray-200/80 p-3.5 mb-3.5">
            <Text className="text-[11px] font-bold text-gray-500 uppercase tracking-wider mb-2">
              About Mati FoodFinder
            </Text>
            <View className="gap-1.5">
              <View className="flex-row justify-between items-center py-1 border-b border-gray-100">
                <Text className="text-[11px] text-gray-600">Coverage</Text>
                <Text className="text-[11px] font-semibold text-gray-800">Mati City Exclusive</Text>
              </View>
              <View className="flex-row justify-between items-center py-1 border-b border-gray-100">
                <Text className="text-[11px] text-gray-600">Payment Protocol</Text>
                <Text className="text-[11px] font-semibold text-gray-800">
                  Cash on Delivery (COD)
                </Text>
              </View>
              <Pressable
                onPress={() => setShowTermsModal(true)}
                accessibilityRole="button"
                accessibilityLabel="View Terms and Conditions"
                className="flex-row justify-between items-center py-1 border-b border-gray-100 active:opacity-70 cursor-pointer"
              >
                <Text className="text-[11px] text-gray-600">Terms & Conditions</Text>
                <Ionicons name="help-circle-outline" size={18} color="#EA5410" />
              </Pressable>
              {isLoggedIn ? (
                <Pressable
                  onPress={() => setShowContactSupport(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Contact Support"
                  className="flex-row justify-between items-center py-1 border-b border-gray-100 active:opacity-70 cursor-pointer"
                >
                  <Text className="text-[11px] text-gray-600">Contact Support</Text>
                  <FontAwesome6 name="headset" size={17} color="#EA5410" />
                </Pressable>
              ) : null}
              <View className="flex-row justify-between items-center py-1">
                <Text className="text-[11px] text-gray-600">App Version</Text>
                <Text className="text-[11px] font-mono text-gray-400">v1.0.0 (Expo SDK 57)</Text>
              </View>
            </View>
          </View>

          {/* 6. BOTTOM SIGN OUT BUTTON */}
          {isLoggedIn && (
            <View className="mb-6">
              <Pressable
                onPress={() => setShowLogoutConfirm(true)}
                disabled={signingOut}
                className="w-full py-3 bg-white border border-red-200/80 rounded-2xl flex-row items-center justify-center gap-2 active:bg-red-50/50 cursor-pointer"
              >
                <Ionicons name="log-out-outline" size={16} color="#DC2626" />
                <Text className="text-xs font-bold text-red-600">
                  {signingOut ? "Signing Out..." : "Sign Out"}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>

      <ContactSupportSheet
        visible={showContactSupport}
        onClose={() => setShowContactSupport(false)}
        scope="customer"
      />

      {/* Floating New Delivery Address Modal (tap outside to close; tap card background to dismiss keyboard) */}
      <Modal
        visible={showAddCustomAddress}
        transparent
        animationType="fade"
        onRequestClose={handleCloseAddAddress}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          className="flex-1"
        >
          {showFullscreenMap ? (
            <SafeAreaView edges={["top", "bottom"]} className="flex-1 bg-white">
              <View className="flex-row items-center gap-2 px-4 py-3 border-b border-gray-100">
                <Pressable
                  onPress={() => setShowFullscreenMap(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Back to address form"
                  className="w-9 h-9 items-center justify-center rounded-full bg-gray-100 active:bg-gray-200 cursor-pointer"
                >
                  <Ionicons name="arrow-back" size={17} color="#374151" />
                </Pressable>
                <View className="flex-1 min-w-0">
                  <Text className="text-sm font-black text-gray-900">Pin Your Address</Text>
                  <Text className="text-[11px] text-gray-500" numberOfLines={1}>
                    Brgy. {newAddressBarangay} · {newAddressLatitude.toFixed(5)},{" "}
                    {newAddressLongitude.toFixed(5)}
                  </Text>
                </View>
                <Ionicons name="location" size={18} color="#EA5410" />
              </View>

              <View className="px-4 pt-3">
                <Text className="text-[11px] text-gray-500 leading-snug">
                  Tap the map or drag the pin to pinpoint your exact dropoff spot, or use your
                  current location. Zoom in for street-level precision.
                </Text>
              </View>

              {/* Map takes the measured leftover space so the footer button
                  below always stays on-screen (fixed-height math overflowed
                  short viewports and pushed it past the bottom edge). */}
              <View
                className="px-4 pt-3 flex-1"
                style={{ minHeight: 0, overflow: "hidden" }}
                onLayout={(e) => {
                  // Subtract the wrapper's pt-3 (12px) padding: layout.height
                  // includes it, and the picker must end at the container's
                  // content-box bottom — never spilling under the footer
                  // button, where stray taps would hit the map instead.
                  const measured = Math.floor(e.nativeEvent.layout.height) - 12;
                  if (measured > 0 && Math.abs(measured - fullscreenMapHeight) > 4) {
                    setFullscreenMapHeight(measured);
                  }
                }}
              >
                <StoreMapPicker
                  latitude={newAddressLatitude}
                  longitude={newAddressLongitude}
                  onChange={handleNewAddressPinChange}
                  onError={(msg) => setNewAddressMapError(msg)}
                  onClearError={() => setNewAddressMapError(null)}
                  height={fullscreenMapHeight}
                  editable
                />
              </View>

              <View className="px-4">
                {newAddressMapNotice ? (
                  <View className="mt-2 px-3 py-2 rounded-lg bg-orange-50 border border-orange-200 flex-row items-center gap-1.5">
                    <Ionicons name="information-circle-outline" size={14} color="#EA5410" />
                    <Text className="text-[11px] text-[#B43C06] font-medium flex-1">
                      {newAddressMapNotice}
                    </Text>
                  </View>
                ) : null}

                {newAddressMapError ? (
                  <View className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 flex-row items-center gap-1.5">
                    <Ionicons name="alert-circle-outline" size={14} color="#e11d48" />
                    <Text className="text-[11px] text-rose-700 font-medium flex-1">
                      {newAddressMapError}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View className="px-4 py-3.5 border-t border-gray-100 mt-auto bg-white">
                <Pressable
                  onPress={() => setShowFullscreenMap(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Use this pin"
                  className="w-full py-3 bg-[#EA5410] rounded-xl flex-row items-center justify-center gap-1.5 active:opacity-90 cursor-pointer"
                >
                  <Ionicons name="location-sharp" size={15} color="white" />
                  <Text className="text-white text-xs font-black">
                    Use This Pin · Brgy. {newAddressBarangay}
                  </Text>
                </Pressable>
              </View>
            </SafeAreaView>
          ) : (
          <View className="flex-1 bg-black/50 justify-center items-center p-4">
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleCloseAddAddress}
              accessibilityRole="button"
              accessibilityLabel="Close add address modal"
            />
            <View className="bg-white rounded-2xl p-3.5 w-full max-w-sm border border-gray-100" style={{ maxHeight: "90%" }}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View className="flex-row items-center justify-between mb-3">
              <View className="flex-row items-center gap-1.5">
                <Ionicons name="location" size={16} color="#EA5410" />
                <Text className="text-sm font-black text-gray-900">
                  {editingAddressId ? "Edit Delivery Address" : "New Delivery Address"}
                </Text>
              </View>
              <Pressable
                onPress={handleCloseAddAddress}
                className="w-7 h-7 items-center justify-center rounded-full bg-gray-100 active:bg-gray-200 cursor-pointer"
              >
                <Ionicons name="close" size={16} color="#4B5563" />
              </Pressable>
            </View>

            <Text className="text-[11px] font-bold text-gray-700 uppercase tracking-wider mb-1">
              Location
            </Text>
            <TextInput
              value={newAddressLabel}
              onChangeText={setNewAddressLabel}
              autoFocus={true}
              placeholder="e.g. Home, Office, Beach"
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-2.5 font-medium"
              placeholderTextColor="#9ca3af"
            />

            <View style={{ zIndex: 100 }}>
              <BarangayAutofillInput
                value={newAddressBarangay}
                onSelectBarangay={(b) => {
                  setNewAddressBarangay(b);
                  const coords = getBarangayDefaultCoordinates(b);
                  setNewAddressLatitude(coords.latitude);
                  setNewAddressLongitude(coords.longitude);
                  setNewAddressMapError(null);
                  setNewAddressMapNotice(
                    `Pinned to center of Barangay ${b}. Click or drag pin to adjust.`
                  );
                }}
                label="BARANGAY"
                placeholder="Type to search official Mati barangay..."
                containerClassName="mb-2.5"
              />
            </View>

            <Text className="text-[11px] font-bold text-gray-700 uppercase tracking-wider mb-1">
              Street / Landmark
            </Text>
            <TextInput
              value={newAddressLandmark}
              onChangeText={setNewAddressLandmark}
              placeholder="e.g. Purok 4, near Menzi Beach Park"
              className="bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-xs text-gray-900 mb-4 font-medium"
              placeholderTextColor="#9ca3af"
            />

            {/* Pinned Location (same StoreMapPicker behavior as Store Admin profile) */}
            <View className="mb-3">
              <View className="flex-row items-center justify-between mb-1.5">
                <View className="flex-1 pr-2">
                  <Text className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Pinned Location *
                  </Text>
                  <Text className="text-[10px] text-gray-500 mt-0.5">
                    Click or drag the pin, or use current location to pinpoint your address.
                  </Text>
                </View>
                <Pressable
                  onPress={() => setShowFullscreenMap(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Expand map to pinpoint address"
                  className="px-2.5 py-1.5 rounded-lg bg-orange-50 border border-orange-200 active:bg-orange-100 flex-row items-center gap-1 cursor-pointer shrink-0"
                >
                  <Ionicons name="expand-outline" size={13} color="#EA5410" />
                  <Text className="text-[10px] font-bold text-[#EA5410]">Expand</Text>
                </Pressable>
              </View>

              <StoreMapPicker
                latitude={newAddressLatitude}
                longitude={newAddressLongitude}
                onChange={handleNewAddressPinChange}
                onError={(msg) => setNewAddressMapError(msg)}
                onClearError={() => setNewAddressMapError(null)}
                height={205}
                editable
              />

              {newAddressMapNotice ? (
                <View className="mt-2 px-3 py-2 rounded-lg bg-orange-50 border border-orange-200 flex-row items-center gap-1.5">
                  <Ionicons name="information-circle-outline" size={14} color="#EA5410" />
                  <Text className="text-[11px] text-[#B43C06] font-medium flex-1">
                    {newAddressMapNotice}
                  </Text>
                </View>
              ) : null}

              {newAddressMapError ? (
                <View className="mt-2 px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 flex-row items-center gap-1.5">
                  <Ionicons name="alert-circle-outline" size={14} color="#e11d48" />
                  <Text className="text-[11px] text-rose-700 font-medium flex-1">
                    {newAddressMapError}
                  </Text>
                </View>
              ) : null}
            </View>

            <View className="flex-row items-center gap-2">
              <Pressable
                onPress={handleCloseAddAddress}
                className="flex-1 py-2.5 bg-gray-100 border border-gray-200 rounded-xl items-center active:bg-gray-200 cursor-pointer"
              >
                <Text className="text-gray-700 text-xs font-bold">Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleAddCustomAddress}
                className="flex-1 py-2.5 bg-[#EA5410] rounded-xl items-center active:opacity-90 cursor-pointer"
              >
                <Text className="text-white text-xs font-black">
                  {editingAddressId ? "Save Changes" : "Save Address"}
                </Text>
              </Pressable>
            </View>
            </ScrollView>
            </View>
          </View>
          )}
        </KeyboardAvoidingView>
      </Modal>

      {/* Notifications Bottom Sheet (clicking or viewing marks notifications as read in Supabase) */}
      <NotificationsSheet
        visible={showNotificationsSheet}
        onClose={() => setShowNotificationsSheet(false)}
        notifications={displayNotifications}
        onSelectNotification={handleSelectNotification}
        onMarkAllRead={handleMarkAllNotificationsRead}
      />

      {/* Logout Confirmation Modal */}
      <LogoutConfirmModal
        visible={showLogoutConfirm}
        iconName="help-circle"
        isSigningOut={signingOut}
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={handleConfirmSignOut}
      />

      {/* Logout Success Modal */}
      <ActionSuccessModal
        visible={showLogoutSuccess}
        title="Signed Out"
        message="You have safely signed out of your account."
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={handleLogoutSuccessClose}
      />

      {/* Login Success Modal */}
      <ActionSuccessModal
        visible={showLoginSuccess}
        title="Signed In Successfully"
        message="Welcome back to Mati FoodFinder!"
        buttonLabel="Continue"
        autoCloseMs={1500}
        onClose={() => setShowLoginSuccess(false)}
      />

      {/* Unified Privacy Policy & Terms & Conditions Floating Modal (Close CTA on Profile) */}
      <TermsModal
        visible={showTermsModal}
        role="customer"
        closeButtonLabel="Close"
        onClose={() => setShowTermsModal(false)}
      />

      <FloatingCartBar onPress={() => setIsCartOpen(true)} />
    </SafeAreaView>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Location from "expo-location";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

export interface StoreMapPickerProps {
  latitude: number;
  longitude: number;
  onChange: (lat: number, lng: number) => void;
  onError?: (message: string) => void;
  onClearError?: () => void;
  height?: number;
  editable?: boolean;
}

function buildNativeLeafletPickerHtml(
  initialLat: number,
  initialLng: number,
  initialEditable: boolean
): string {
  const safeLat = Number(initialLat.toFixed(6));
  const safeLng = Number(initialLng.toFixed(6));
  const safeEditable = initialEditable ? "true" : "false";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link
    rel="stylesheet"
    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
    crossorigin=""
  />
  <style>
    html, body, #map {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      touch-action: none;
    }
    .mff-pin {
      width: 30px;
      height: 30px;
      border-radius: 50% 50% 50% 0;
      background: #ea5410;
      border: 3px solid #ffffff;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
      transform: rotate(-45deg);
    }
    #fallback {
      display: none;
      position: absolute;
      inset: 0;
      align-items: center;
      justify-content: center;
      color: #475569;
      font-size: 12px;
      padding: 16px;
      text-align: center;
      background: #f8fafc;
    }
    #toast {
      display: none;
      position: absolute;
      top: 10px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(220, 38, 38, 0.95);
      color: #ffffff;
      padding: 6px 14px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 600;
      z-index: 1000;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
      pointer-events: none;
      white-space: nowrap;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div id="toast"></div>
  <div id="fallback">Unable to load street tiles right now. Use Barangay presets or GPS to set coordinates.</div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
  <script>
    (function () {
      if (typeof L === "undefined") {
        document.getElementById("fallback").style.display = "flex";
        return;
      }

      var MATI_MIN_LAT = 6.74;
      var MATI_MAX_LAT = 7.08;
      var MATI_MIN_LNG = 126.08;
      var MATI_MAX_LNG = 126.38;

      var matiBounds = L.latLngBounds(
        [MATI_MIN_LAT, MATI_MIN_LNG],
        [MATI_MAX_LAT, MATI_MAX_LNG]
      );

      var map = L.map("map", {
        center: [${safeLat}, ${safeLng}],
        zoom: 15,
        minZoom: 11,
        maxZoom: 18,
        maxBounds: matiBounds,
        maxBoundsViscosity: 1.0,
        zoomControl: true
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(map);

      L.rectangle(matiBounds, {
        color: "#ea5410",
        weight: 1.5,
        fillColor: "#ea5410",
        fillOpacity: 0.02,
        dashArray: "4, 6"
      }).addTo(map);

      var toastTimer = null;
      function showNotice(msg) {
        var toast = document.getElementById("toast");
        if (!toast) return;
        toast.textContent = msg;
        toast.style.display = "block";
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
          toast.style.display = "none";
        }, 3200);
      }

      function isInsideMati(lat, lng) {
        return lat >= MATI_MIN_LAT && lat <= MATI_MAX_LAT &&
               lng >= MATI_MIN_LNG && lng <= MATI_MAX_LNG;
      }

      var pinIcon = L.divIcon({
        className: "",
        html: '<div class="mff-pin"></div>',
        iconSize: [30, 30],
        iconAnchor: [15, 30]
      });

      var isEditable = ${safeEditable};

      var marker = L.marker([${safeLat}, ${safeLng}], {
        draggable: isEditable,
        icon: pinIcon
      }).addTo(map);

      function notifyNative(lat, lng) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: "MFF_STORE_PIN_CHANGED",
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6))
          }));
        }
      }

      map.on("click", function (e) {
        if (!isEditable) return;
        if (!isInsideMati(e.latlng.lat, e.latlng.lng)) {
          showNotice("Please pin your store within Mati City boundaries.");
          return;
        }
        marker.setLatLng(e.latlng);
        notifyNative(e.latlng.lat, e.latlng.lng);
      });

      marker.on("dragend", function () {
        if (!isEditable) return;
        var pos = marker.getLatLng();
        if (!isInsideMati(pos.lat, pos.lng)) {
          var clampedLat = Math.min(Math.max(pos.lat, MATI_MIN_LAT + 0.005), MATI_MAX_LAT - 0.005);
          var clampedLng = Math.min(Math.max(pos.lng, MATI_MIN_LNG + 0.005), MATI_MAX_LNG - 0.005);
          marker.setLatLng([clampedLat, clampedLng]);
          notifyNative(clampedLat, clampedLng);
          showNotice("Pin was kept inside Mati City boundaries.");
          return;
        }
        notifyNative(pos.lat, pos.lng);
      });

      window.__MFF_SET_PIN = function (nextLat, nextLng) {
        var latNum = Number(nextLat);
        var lngNum = Number(nextLng);
        if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) return;
        var nextLatLng = L.latLng(latNum, lngNum);
        marker.setLatLng(nextLatLng);
        map.setView(nextLatLng, Math.max(map.getZoom(), 15), { animate: true });
      };

      window.__MFF_SET_EDITABLE = function (nextEditable) {
        isEditable = Boolean(nextEditable);
        if (marker && marker.dragging) {
          if (isEditable) {
            marker.dragging.enable();
          } else {
            marker.dragging.disable();
          }
        }
      };

      setTimeout(function () {
        map.invalidateSize();
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: "MFF_MAP_READY" }));
        }
      }, 250);
    })();
  </script>
</body>
</html>`;
}

export default function StoreMapPicker({
  latitude,
  longitude,
  onChange,
  onError,
  onClearError,
  height = 280,
  editable = true,
}: StoreMapPickerProps) {
  const webViewRef = useRef<WebView | null>(null);
  const initialCoords = useRef({ lat: latitude, lng: longitude, editable });
  const lastBroadcastedRef = useRef({ lat: latitude, lng: longitude });
  const [mapReady, setMapReady] = useState(false);
  const [locating, setLocating] = useState(false);

  const html = useMemo(
    () =>
      buildNativeLeafletPickerHtml(
        initialCoords.current.lat,
        initialCoords.current.lng,
        initialCoords.current.editable
      ),
    []
  );

  const syncPinToMap = useCallback((lat: number, lng: number) => {
    if (!webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `window.__MFF_SET_PIN && window.__MFF_SET_PIN(${lat.toFixed(6)}, ${lng.toFixed(6)}); true;`
    );
  }, []);

  const syncEditableToMap = useCallback((nextEditable: boolean) => {
    if (!webViewRef.current) return;
    webViewRef.current.injectJavaScript(
      `window.__MFF_SET_EDITABLE && window.__MFF_SET_EDITABLE(${nextEditable ? "true" : "false"}); true;`
    );
  }, []);

  useEffect(() => {
    if (!mapReady) return;
    syncEditableToMap(editable);
  }, [editable, mapReady, syncEditableToMap]);

  useEffect(() => {
    if (!mapReady) return;
    const unchanged =
      Math.abs(latitude - lastBroadcastedRef.current.lat) < 0.000001 &&
      Math.abs(longitude - lastBroadcastedRef.current.lng) < 0.000001;
    if (unchanged) return;
    lastBroadcastedRef.current = { lat: latitude, lng: longitude };
    syncPinToMap(latitude, longitude);
  }, [latitude, longitude, mapReady, syncPinToMap]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      try {
        const payload = JSON.parse(event.nativeEvent.data);
        if (!payload) return;
        if (payload.type === "MFF_MAP_READY") {
          setMapReady(true);
          syncPinToMap(latitude, longitude);
          syncEditableToMap(editable);
          return;
        }
        if (!editable) return;
        if (payload.type !== "MFF_STORE_PIN_CHANGED") return;
        const lat = Number(payload.lat);
        const lng = Number(payload.lng);
        if (
          !Number.isFinite(lat) ||
          !Number.isFinite(lng) ||
          lat < -90 ||
          lat > 90 ||
          lng < -180 ||
          lng > 180
        ) {
          return;
        }
        lastBroadcastedRef.current = { lat, lng };
        onClearError?.();
        onChange(lat, lng);
      } catch {
        // Ignore malformed WebView bridge payloads
      }
    },
    [editable, latitude, longitude, onChange, onClearError, syncEditableToMap, syncPinToMap]
  );

  const handleUseCurrentLocation = async () => {
    onClearError?.();
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setLocating(false);
        onError?.("Location permission denied. Tap the map or drag the pin to place your store.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const lat = Number(position.coords.latitude.toFixed(6));
      const lng = Number(position.coords.longitude.toFixed(6));
      lastBroadcastedRef.current = { lat, lng };
      syncPinToMap(lat, lng);
      onChange(lat, lng);
      setLocating(false);
    } catch {
      setLocating(false);
      onError?.("Unable to fetch current GPS location. Tap the map or drag the pin.");
    }
  };

  return (
    <View className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <View className="px-3.5 py-2.5 border-b border-gray-200 flex-row flex-wrap items-center justify-between gap-2 bg-gray-50">
        <View className="flex-row items-center gap-2">
          <View className="w-6 h-6 rounded-md bg-orange-100 items-center justify-center">
            <Ionicons name="location" size={13} color="#EA5410" />
          </View>
          <View>
            <Text className="text-[11px] font-semibold text-gray-900">
              {editable ? "Tap map or drag pin on Mati City Map" : "Pinned Store Location (View Only)"}
            </Text>
            <Text className="text-[10px] text-gray-500 font-mono">
              {latitude.toFixed(5)}, {longitude.toFixed(5)}
            </Text>
          </View>
        </View>

        {editable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Use my current location"
            onPress={handleUseCurrentLocation}
            disabled={locating}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-gray-200 active:bg-gray-100 flex-row items-center gap-1.5"
          >
            {locating ? (
              <ActivityIndicator size="small" color="#EA5410" />
            ) : (
              <Ionicons name="locate-outline" size={13} color="#EA5410" />
            )}
            <Text className="text-[11px] font-semibold text-gray-700">Use Current Location</Text>
          </Pressable>
        ) : (
          <View className="px-2.5 py-1 rounded-md bg-gray-100 border border-gray-200 flex-row items-center gap-1">
            <Ionicons name="lock-closed-outline" size={11} color="#6B7280" />
            <Text className="text-[10px] font-semibold text-gray-600">Locked</Text>
          </View>
        )}
      </View>

      <View style={[styles.mapWrap, { height }]}>
        <WebView
          ref={webViewRef}
          originWhitelist={["*"]}
          source={{ html }}
          onMessage={handleMessage}
          javaScriptEnabled
          domStorageEnabled
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          style={styles.webview}
        />
        {!mapReady && (
          <View style={styles.loadingOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color="#EA5410" />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  mapWrap: {
    width: "100%",
    backgroundColor: "#F1F5F9",
    position: "relative",
  },
  webview: {
    flex: 1,
    backgroundColor: "#F1F5F9",
  },
  loadingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(248, 250, 252, 0.75)",
  },
});

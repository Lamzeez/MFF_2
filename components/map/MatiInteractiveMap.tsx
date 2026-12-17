/**
 * components/map/MatiInteractiveMap.tsx
 *
 * Native (Android / iOS) interactive Leaflet + OpenStreetMap map powered by
 * `react-native-webview`. Shares the exact same HTML, zoom/pan controls,
 * pulsing pins, OSRM royal-blue road directions with arrows, and live rider
 * tracking as `MatiInteractiveMap.web.tsx`.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View, type DimensionValue } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { GeoCoordinates, MATI_CITY_HALL_COORDS } from "../../lib/geo-serviceability";
import { RouteCoordinate } from "../../lib/mati-routing";
import { buildUnifiedLeafletHtml, type MapMarker } from "./leaflet-html";

export type { MapMarker } from "./leaflet-html";

export interface MatiInteractiveMapProps {
  initialCenter?: GeoCoordinates;
  zoom?: number;
  markers?: MapMarker[];
  selectedMarkerId?: string;
  focusCoords?: { latitude: number; longitude: number; zoom?: number; key?: number | string };
  fitRouteKey?: number | string;
  fitRouteBounds?: { key: number | string; points: RouteCoordinate[] };
  routePolyline?: RouteCoordinate[];
  riderTrail?: RouteCoordinate[];
  liveRider?: {
    latitude: number;
    longitude: number;
    heading?: number;
  };
  showLandmarks?: boolean;
  interactive?: boolean;
  emphasizedRoute?: boolean;
  borderless?: boolean;
  height?: DimensionValue;
  onMapClick?: (coords: GeoCoordinates) => void;
  onMarkerPress?: (id: string) => void;
}

export default function MatiInteractiveMap({
  initialCenter = MATI_CITY_HALL_COORDS,
  zoom = 14,
  markers = [],
  selectedMarkerId,
  focusCoords,
  fitRouteKey,
  fitRouteBounds,
  routePolyline = [],
  riderTrail = [],
  liveRider,
  showLandmarks = true,
  interactive = true,
  emphasizedRoute = false,
  borderless = false,
  height = 280,
  onMapClick,
  onMarkerPress,
}: MatiInteractiveMapProps) {
  const webViewRef = useRef<WebView | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const html = useMemo(
    () =>
      buildUnifiedLeafletHtml(
        initialCenter,
        zoom,
        interactive,
        showLandmarks,
        markers,
        routePolyline,
        liveRider,
        emphasizedRoute,
        riderTrail
      ),
    []
  );

  const postMessageToMap = useCallback((payload: Record<string, unknown>) => {
    if (!webViewRef.current) return;
    const serialized = JSON.stringify(payload).replace(/<\/script/gi, "<\\/script");
    webViewRef.current.injectJavaScript(
      `window.__mffHandleMessage && window.__mffHandleMessage(${serialized}); true;`
    );
  }, []);

  const handleWebViewMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const raw = event?.nativeEvent?.data;
      if (!raw) return;
      try {
        const data = JSON.parse(raw);
        if (data.type === "MFF_MAP_READY") {
          setMapReady(true);
        } else if (data.type === "MFF_MAP_CLICK" && onMapClick) {
          onMapClick({ latitude: data.latitude, longitude: data.longitude });
        } else if (data.type === "MFF_MARKER_CLICK" && onMarkerPress) {
          onMarkerPress(data.id);
        }
      } catch {
        // Ignore malformed non-JSON messages
      }
    },
    [onMapClick, onMarkerPress]
  );

  // Sync live rider position
  useEffect(() => {
    if (!mapReady || !liveRider) return;
    postMessageToMap({ type: "UPDATE_RIDER", rider: liveRider });
  }, [mapReady, liveRider?.latitude, liveRider?.longitude, liveRider?.heading, postMessageToMap]);

  // Sync markers
  useEffect(() => {
    if (!mapReady) return;
    postMessageToMap({ type: "UPDATE_MARKERS", markers });
  }, [mapReady, markers, postMessageToMap]);

  // Sync selected marker pulse + popup
  useEffect(() => {
    if (!mapReady || !selectedMarkerId) return;
    postMessageToMap({ type: "SELECT_MARKER", id: selectedMarkerId });
  }, [mapReady, selectedMarkerId, postMessageToMap]);

  // Smooth fly-to focus coordinates
  useEffect(() => {
    if (!mapReady || !focusCoords) return;
    postMessageToMap({
      type: "CENTER_ON",
      latitude: focusCoords.latitude,
      longitude: focusCoords.longitude,
      zoom: focusCoords.zoom || 16,
    });
  }, [
    mapReady,
    focusCoords?.latitude,
    focusCoords?.longitude,
    focusCoords?.zoom,
    focusCoords?.key,
    postMessageToMap,
  ]);

  // Sync road route polyline + directional arrow
  useEffect(() => {
    if (!mapReady) return;
    postMessageToMap({
      type: "UPDATE_POLYLINE",
      polyline: routePolyline,
      emphasized: emphasizedRoute,
    });
  }, [mapReady, routePolyline, emphasizedRoute, postMessageToMap]);

  // Sync traveled rider breadcrumb trail without altering camera zoom/bounds
  useEffect(() => {
    if (!mapReady) return;
    postMessageToMap({
      type: "UPDATE_TRAIL",
      trail: riderTrail,
    });
  }, [mapReady, riderTrail, postMessageToMap]);

  // Re-fit route bounds only when explicitly requested via fitRouteKey / fitRouteBounds.key
  useEffect(() => {
    if (!mapReady || (!fitRouteKey && !fitRouteBounds)) return;
    postMessageToMap({
      type: "FIT_ROUTE_BOUNDS",
      points: fitRouteBounds?.points || routePolyline,
      emphasized: emphasizedRoute,
    });
  }, [mapReady, fitRouteKey, fitRouteBounds?.key, postMessageToMap]);

  return (
    <View style={[styles.container, borderless && styles.containerBorderless, { height }]}>
      <WebView
        ref={webViewRef}
        originWhitelist={["*"]}
        source={{ html, baseUrl: "https://mati-foodfinder.onrender.com" }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        nestedScrollEnabled
        scrollEnabled={interactive}
        mixedContentMode="compatibility"
        onMessage={handleWebViewMessage}
        onLoadEnd={() => setMapReady(true)}
      />
      {!mapReady && (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color="#EA5410" />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#E2E8F0",
    backgroundColor: "#F8FAFC",
    position: "relative",
  },
  containerBorderless: {
    borderRadius: 0,
    borderWidth: 0,
  },
  webview: {
    flex: 1,
    backgroundColor: "#F8FAFC",
  },
  loadingOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(248, 250, 252, 0.72)",
  },
});

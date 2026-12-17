/**
 * components/map/MatiInteractiveMap.web.tsx
 *
 * Unified Leaflet / OpenStreetMap interactive mapping component for Web.
 * Renders consistent cartography, custom Mati markers, route polylines,
 * and live courier tracking beacons with zero external Google Maps dependency.
 */

import React, { useEffect, useMemo, useRef } from "react";
import { View, StyleSheet, DimensionValue } from "react-native";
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
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const srcDoc = useMemo(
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

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const data = event.data;
      if (!data) return;

      if (data.type === "MFF_MAP_CLICK" && onMapClick) {
        onMapClick({ latitude: data.latitude, longitude: data.longitude });
      } else if (data.type === "MFF_MARKER_CLICK" && onMarkerPress) {
        onMarkerPress(data.id);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onMapClick, onMarkerPress]);

  // Update live rider position smoothly when rider moves
  useEffect(() => {
    if (!iframeRef.current?.contentWindow || !liveRider) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "UPDATE_RIDER", rider: liveRider },
      "*"
    );
  }, [liveRider?.latitude, liveRider?.longitude, liveRider?.heading]);

  // Update markers if changed
  useEffect(() => {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "UPDATE_MARKERS", markers },
      "*"
    );
  }, [markers]);

  // Select marker and pulse ring animation
  useEffect(() => {
    if (!iframeRef.current?.contentWindow || !selectedMarkerId) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "SELECT_MARKER", id: selectedMarkerId },
      "*"
    );
  }, [selectedMarkerId]);

  // Smooth camera fly-to on center / focus coords
  useEffect(() => {
    if (!iframeRef.current?.contentWindow || !focusCoords) return;
    iframeRef.current.contentWindow.postMessage(
      {
        type: "CENTER_ON",
        latitude: focusCoords.latitude,
        longitude: focusCoords.longitude,
        zoom: focusCoords.zoom || 16,
      },
      "*"
    );
  }, [focusCoords?.latitude, focusCoords?.longitude, focusCoords?.zoom, focusCoords?.key]);

  // Update route polyline if changed
  useEffect(() => {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "UPDATE_POLYLINE", polyline: routePolyline, emphasized: emphasizedRoute },
      "*"
    );
  }, [routePolyline, emphasizedRoute]);

  // Update traveled rider breadcrumb trail without altering camera zoom/bounds
  useEffect(() => {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.postMessage(
      { type: "UPDATE_TRAIL", trail: riderTrail },
      "*"
    );
  }, [riderTrail]);

  // Re-fit route bounds only when explicitly requested via fitRouteKey / fitRouteBounds.key
  useEffect(() => {
    if (!iframeRef.current?.contentWindow || (!fitRouteKey && !fitRouteBounds)) return;
    iframeRef.current.contentWindow.postMessage(
      {
        type: "FIT_ROUTE_BOUNDS",
        points: fitRouteBounds?.points || routePolyline,
        emphasized: emphasizedRoute,
      },
      "*"
    );
  }, [fitRouteKey, fitRouteBounds?.key]);

  return (
    <View style={[styles.container, borderless && styles.containerBorderless, { height }]}>
      <iframe
        ref={iframeRef}
        srcDoc={srcDoc}
        style={{ width: "100%", height: "100%", border: 0 } as any}
        title="Mati FoodFinder In-App Map"
        loading="lazy"
      />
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
  },
  containerBorderless: {
    borderRadius: 0,
    borderWidth: 0,
  },
});

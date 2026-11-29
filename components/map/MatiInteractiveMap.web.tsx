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

export interface MapMarker {
  id: string;
  latitude: number;
  longitude: number;
  title: string;
  subtitle?: string;
  type: "store" | "customer" | "rider" | "pin";
  color?: string;
}

export interface MatiInteractiveMapProps {
  initialCenter?: GeoCoordinates;
  zoom?: number;
  markers?: MapMarker[];
  selectedMarkerId?: string;
  focusCoords?: { latitude: number; longitude: number; zoom?: number; key?: number | string };
  fitRouteKey?: number | string;
  fitRouteBounds?: { key: number | string; points: RouteCoordinate[] };
  routePolyline?: RouteCoordinate[];
  liveRider?: {
    latitude: number;
    longitude: number;
    heading?: number;
  };
  showLandmarks?: boolean;
  interactive?: boolean;
  height?: DimensionValue;
  onMapClick?: (coords: GeoCoordinates) => void;
  onMarkerPress?: (id: string) => void;
}

function buildUnifiedLeafletHtml(
  center: GeoCoordinates,
  zoom: number,
  interactive: boolean,
  showLandmarks: boolean,
  initialMarkers: MapMarker[],
  initialPolyline: RouteCoordinate[],
  initialRider?: { latitude: number; longitude: number; heading?: number }
): string {
  const safeCenterLat = Number(center.latitude.toFixed(6));
  const safeCenterLng = Number(center.longitude.toFixed(6));
  const markersJson = JSON.stringify(initialMarkers);
  const polylineJson = JSON.stringify(initialPolyline);
  const riderJson = JSON.stringify(initialRider || null);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
  <style>
    html, body, #map {
      margin: 0; padding: 0; width: 100%; height: 100%;
      background: #F1F5F9; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .leaflet-container { background: #F8FAFC; }
    
    /* MFF Pin Styles */
    .mff-pin-badge {
      display: flex; align-items: center; justify-content: center;
      width: 30px; height: 30px; border-radius: 50%;
      border: 2px solid #FFFFFF; box-shadow: 0 3px 8px rgba(15,23,42,0.28);
      cursor: pointer; transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
    }
    .mff-pin-badge:hover { transform: scale(1.14); }
    .mff-pin-store { background: #EA5410; color: #FFFFFF; }
    .mff-pin-customer { background: #059669; color: #FFFFFF; }
    /* Compact pulsing GPS dot for user's own location so it never obscures nearby stores */
    .mff-pin-user {
      width: 16px; height: 16px; border-radius: 50%;
      background: #2563EB;
      border: 3px solid #FFFFFF;
      box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.24), 0 2px 6px rgba(15, 23, 42, 0.28);
      cursor: pointer;
    }
    .mff-pin-rider {
      background: #1D4ED8; color: #FFFFFF;
      width: 32px; height: 32px;
      box-shadow: 0 4px 12px rgba(29,78,216,0.4);
      border: 2.5px solid #FFFFFF;
    }
    .mff-pin-default { background: #475569; color: #FFFFFF; }
    .mff-route-arrow {
      display: flex; align-items: center; justify-content: center;
      width: 18px; height: 18px;
      pointer-events: none;
      filter: drop-shadow(0 1px 2px rgba(15, 23, 42, 0.35));
    }

    /* Interactive Pin Pulse & Highlight Animation */
    @keyframes mff-pin-pulse {
      0% {
        box-shadow: 0 0 0 0 rgba(234, 84, 16, 0.75);
        transform: scale(1.15);
      }
      50% {
        box-shadow: 0 0 0 14px rgba(234, 84, 16, 0);
        transform: scale(1.28);
      }
      100% {
        box-shadow: 0 0 0 0 rgba(234, 84, 16, 0);
        transform: scale(1.15);
      }
    }
    .mff-pin-selected {
      animation: mff-pin-pulse 1.8s infinite ease-in-out !important;
      border: 3px solid #FFFFFF !important;
      z-index: 9999 !important;
      box-shadow: 0 6px 18px rgba(234, 84, 16, 0.6) !important;
    }

    /* Landmark Pills */
    .mff-landmark-pill {
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(4px);
      padding: 3px 8px; border-radius: 12px;
      border: 1px solid rgba(203, 213, 225, 0.9);
      font-size: 10px; font-weight: 800; color: #1E293B;
      box-shadow: 0 2px 6px rgba(0,0,0,0.08);
      white-space: nowrap; pointer-events: none;
    }

    /* Popups */
    .leaflet-popup-content-wrapper {
      border-radius: 12px; padding: 2px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.18);
    }
    .leaflet-popup-content { margin: 8px 12px; font-size: 12px; line-height: 1.3; }
    .mff-popup-title { font-weight: 800; color: #0F172A; }
    .mff-popup-sub { color: #64748B; font-size: 10px; margin-top: 2px; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
  <script>
    (function() {
      var map = L.map("map", {
        center: [${safeCenterLat}, ${safeCenterLng}],
        zoom: ${zoom},
        zoomControl: ${interactive ? "true" : "false"},
        dragging: ${interactive ? "true" : "false"},
        touchZoom: ${interactive ? "true" : "false"},
        scrollWheelZoom: ${interactive ? "true" : "false"},
        doubleClickZoom: ${interactive ? "true" : "false"}
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap"
      }).addTo(map);

      var markersLayer = L.layerGroup().addTo(map);
      var polylineLayer = L.layerGroup().addTo(map);
      var riderMarker = null;
      var currentMarkers = ${markersJson};
      var currentSelectedId = null;
      var markerInstances = {};

      function createIcon(type, isSelected, markerId) {
        var isUser = markerId === "user-current-location" || type === "user";
        if (isUser) {
          return L.divIcon({
            className: "",
            html: '<div class="mff-pin-user" title="Your Location"></div>',
            iconSize: [16, 16],
            iconAnchor: [8, 8]
          });
        }

        var cls = "mff-pin-badge " + (
          type === "store" ? "mff-pin-store" :
          type === "customer" ? "mff-pin-customer" :
          type === "rider" ? "mff-pin-rider" : "mff-pin-default"
        );
        if (isSelected) {
          cls += " mff-pin-selected";
        }

        var svgIcon =
          type === "store"
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>'
            : type === "customer"
            ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>'
            : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="10" r="3"/><path d="M12 2a8 8 0 0 0-8 8c0 5.4 7 11.5 7.3 11.8a1 1 0 0 0 1.4 0C13 21.5 20 15.4 20 10a8 8 0 0 0-8-8z"/></svg>';

        return L.divIcon({
          className: "",
          html: '<div class="' + cls + '">' + svgIcon + '</div>',
          iconSize: isSelected ? [36, 36] : [30, 30],
          iconAnchor: isSelected ? [18, 18] : [15, 15]
        });
      }

      function renderMarkers(items, selectedId) {
        markersLayer.clearLayers();
        markerInstances = {};
        var bounds = [];
        items.forEach(function(m) {
          var isUser = m.id === "user-current-location" || m.type === "user";
          var isSelected = String(m.id) === String(selectedId);
          var icon = createIcon(m.type, isSelected, m.id);
          var marker = L.marker([m.latitude, m.longitude], {
            icon: icon,
            zIndexOffset: isSelected ? 900 : isUser ? 600 : 100
          });
          if (m.title) {
            marker.bindPopup(
              '<div class="mff-popup-title">' + m.title + '</div>' +
              (m.subtitle ? '<div class="mff-popup-sub">' + m.subtitle + '</div>' : '')
            );
          }
          marker.on("click", function() {
            window.parent.postMessage({ type: "MFF_MARKER_CLICK", id: m.id }, "*");
          });
          markersLayer.addLayer(marker);
          markerInstances[m.id] = marker;
          bounds.push([m.latitude, m.longitude]);
        });
        return bounds;
      }

      function computeBearingDeg(fromLatLng, toLatLng) {
        var dLat = toLatLng[0] - fromLatLng[0];
        var dLng = (toLatLng[1] - fromLatLng[1]) * Math.cos((toLatLng[0] * Math.PI) / 180);
        return (Math.atan2(dLng, dLat) * 180) / Math.PI;
      }

      function renderPolyline(points) {
        polylineLayer.clearLayers();
        if (!points || points.length < 2) return [];
        var latLngs = points.map(function(p) { return [p.latitude, p.longitude]; });

        // High-contrast Royal Blue route line (clearly distinct from orange store pins)
        L.polyline(latLngs, {
          color: "#1D4ED8",
          weight: 7,
          opacity: 0.22,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(polylineLayer);

        L.polyline(latLngs, {
          color: "#2563EB",
          weight: 4,
          opacity: 0.95,
          lineCap: "round",
          lineJoin: "round"
        }).addTo(polylineLayer);

        // Origin start marker dot so the starting point is immediately clear
        var startPt = latLngs[0];
        L.circleMarker(startPt, {
          radius: 4.5,
          color: "#2563EB",
          weight: 2.5,
          fillColor: "#FFFFFF",
          fillOpacity: 1,
          interactive: false
        }).addTo(polylineLayer);

        // Small directional arrowhead at the destination end indicating travel direction
        var endPt = latLngs[latLngs.length - 1];
        var prevPt = latLngs[0];
        for (var i = latLngs.length - 2; i >= 0; i--) {
          if (
            Math.abs(endPt[0] - latLngs[i][0]) + Math.abs(endPt[1] - latLngs[i][1]) > 1e-7
          ) {
            prevPt = latLngs[i];
            break;
          }
        }
        var arrowAngle = computeBearingDeg(prevPt, endPt);
        // Place the compact arrow slightly before the destination pin center (85% along final visible leg)
        var arrowLat = prevPt[0] + (endPt[0] - prevPt[0]) * 0.88;
        var arrowLng = prevPt[1] + (endPt[1] - prevPt[1]) * 0.88;
        var arrowIcon = L.divIcon({
          className: "",
          html:
            '<div class="mff-route-arrow" style="transform: rotate(' + arrowAngle.toFixed(1) + 'deg);">' +
            '<svg width="16" height="16" viewBox="0 0 16 16" fill="none">' +
            '<path d="M8 1.5L13.5 13.5L8 10.6L2.5 13.5L8 1.5Z" fill="#2563EB" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>' +
            '</svg>' +
            '</div>',
          iconSize: [18, 18],
          iconAnchor: [9, 9]
        });
        L.marker([arrowLat, arrowLng], {
          icon: arrowIcon,
          interactive: false,
          zIndexOffset: 950
        }).addTo(polylineLayer);

        // Auto-fit bounds between user and destination to maximize view space
        if (latLngs.length > 0) {
          map.fitBounds(latLngs, {
            paddingTopLeft: [40, 80],
            paddingBottomRight: [40, 40],
            maxZoom: 17,
            animate: true
          });
        }

        return latLngs;
      }

      function updateRider(r) {
        if (!r || !r.latitude || !r.longitude) {
          if (riderMarker) { map.removeLayer(riderMarker); riderMarker = null; }
          return;
        }
        var icon = L.divIcon({
          className: "",
          html: '<div class="mff-pin-badge mff-pin-rider" style="transform: rotate(' + (r.heading || 0) + 'deg);">🛵</div>',
          iconSize: [36, 36],
          iconAnchor: [18, 18]
        });
        if (riderMarker) {
          riderMarker.setLatLng([r.latitude, r.longitude]);
          riderMarker.setIcon(icon);
        } else {
          riderMarker = L.marker([r.latitude, r.longitude], { icon: icon, zIndexOffset: 1000 }).addTo(map);
        }
      }

      ${showLandmarks ? `
      // Landmark Badges for Mati Landmarks
      var landmarks = [
        { name: "Mati City Hall", lat: 6.9550, lng: 126.2165 },
        { name: "Pujada Bay", lat: 6.9450, lng: 126.2300 },
        { name: "Dahican Beach", lat: 6.9180, lng: 126.2750 }
      ];
      landmarks.forEach(function(lm) {
        var pillIcon = L.divIcon({
          className: "",
          html: '<div class="mff-landmark-pill">' + lm.name + '</div>',
          iconSize: [100, 20],
          iconAnchor: [50, 10]
        });
        L.marker([lm.lat, lm.lng], { icon: pillIcon, interactive: false }).addTo(map);
      });
      ` : ""}

      // Initial Load
      var initialMarkers = ${markersJson};
      var initialPoly = ${polylineJson};
      var initialRider = ${riderJson};

      var mBounds = renderMarkers(initialMarkers);
      var pBounds = renderPolyline(initialPoly);
      updateRider(initialRider);

      var allBounds = mBounds.concat(pBounds);
      if (allBounds.length > 1) {
        map.fitBounds(allBounds, { padding: [35, 35], maxZoom: 16 });
      }

      // Map Click Handler
      map.on("click", function(e) {
        window.parent.postMessage({
          type: "MFF_MAP_CLICK",
          latitude: Number(e.latlng.lat.toFixed(6)),
          longitude: Number(e.latlng.lng.toFixed(6))
        }, "*");
      });

      // Handle Parent Component Dynamic Messages
      window.addEventListener("message", function(event) {
        var msg = event.data;
        if (!msg) return;

        if (msg.type === "UPDATE_RIDER") {
          updateRider(msg.rider);
        } else if (msg.type === "UPDATE_MARKERS") {
          currentMarkers = msg.markers || [];
          renderMarkers(currentMarkers, currentSelectedId);
        } else if (msg.type === "UPDATE_POLYLINE") {
          renderPolyline(msg.polyline || []);
        } else if (msg.type === "FIT_ROUTE_BOUNDS") {
          var pts = (msg.points && msg.points.length > 0) ? msg.points : [];
          var latLngs = [];
          if (pts.length > 0) {
            latLngs = pts.map(function(p) {
              return Array.isArray(p) ? p : [p.latitude || p.lat, p.longitude || p.lng];
            });
          } else {
            polylineLayer.eachLayer(function(l) {
              if (l.getLatLngs) {
                var lPts = l.getLatLngs();
                latLngs = latLngs.concat(Array.isArray(lPts[0]) ? lPts[0] : lPts);
              }
            });
          }
          if (latLngs.length > 0) {
            map.fitBounds(latLngs, {
              paddingTopLeft: [40, 80],
              paddingBottomRight: [40, 40],
              maxZoom: 17,
              animate: true
            });
          }
        } else if (msg.type === "CENTER_ON") {
          map.flyTo([msg.latitude, msg.longitude], msg.zoom || 16, { duration: 0.8, easeLinearity: 0.25 });
        } else if (msg.type === "SELECT_MARKER") {
          currentSelectedId = msg.id;
          renderMarkers(currentMarkers, currentSelectedId);
          if (msg.id && markerInstances[msg.id]) {
            markerInstances[msg.id].openPopup();
          }
        }
      });
    })();
  </script>
</body>
</html>`;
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
  liveRider,
  showLandmarks = true,
  interactive = true,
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
        liveRider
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
      { type: "UPDATE_POLYLINE", polyline: routePolyline },
      "*"
    );
  }, [routePolyline]);

  // Re-fit route bounds on trigger or points update
  useEffect(() => {
    if (!iframeRef.current?.contentWindow || (!fitRouteKey && !fitRouteBounds)) return;
    iframeRef.current.contentWindow.postMessage(
      {
        type: "FIT_ROUTE_BOUNDS",
        points: fitRouteBounds?.points || routePolyline,
      },
      "*"
    );
  }, [fitRouteKey, fitRouteBounds?.key, routePolyline]);

  return (
    <View style={[styles.container, { height }]}>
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
});

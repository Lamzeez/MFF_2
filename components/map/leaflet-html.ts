import type { GeoCoordinates } from "../../lib/geo-serviceability";
import type { RouteCoordinate } from "../../lib/mati-routing";

export interface MapMarker {
  id: string;
  latitude: number;
  longitude: number;
  title: string;
  subtitle?: string;
  type: "store" | "customer" | "rider" | "pin";
  color?: string;
}

/**
 * Builds the unified Leaflet + OpenStreetMap interactive HTML used by BOTH
 * Web (`iframe`) and Native Android/iOS (`react-native-webview`).
 */
export function buildUnifiedLeafletHtml(
  center: GeoCoordinates,
  zoom: number,
  interactive: boolean,
  showLandmarks: boolean,
  initialMarkers: MapMarker[],
  initialPolyline: RouteCoordinate[],
  initialRider?: { latitude: number; longitude: number; heading?: number },
  emphasizedRoute: boolean = false,
  initialTrail: RouteCoordinate[] = []
): string {
  const safeCenterLat = Number(center.latitude.toFixed(6));
  const safeCenterLng = Number(center.longitude.toFixed(6));
  const markersJson = JSON.stringify(initialMarkers).replace(/<\/script/gi, "<\\/script");
  const polylineJson = JSON.stringify(initialPolyline).replace(/<\/script/gi, "<\\/script");
  const trailJson = JSON.stringify(initialTrail).replace(/<\/script/gi, "<\\/script");
  const riderJson = JSON.stringify(initialRider || null).replace(/<\/script/gi, "<\\/script");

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
      overscroll-behavior: contain;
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
    .mff-route-arrow-lg {
      display: flex; align-items: center; justify-content: center;
      width: 24px; height: 24px;
      pointer-events: none;
      filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.45));
    }
    @keyframes mff-route-dash {
      from { stroke-dashoffset: 56; }
      to { stroke-dashoffset: 0; }
    }
    .mff-route-flow {
      animation: mff-route-dash 1.3s linear infinite;
    }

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

    .mff-landmark-pill {
      background: rgba(255, 255, 255, 0.92);
      backdrop-filter: blur(4px);
      padding: 3px 8px; border-radius: 12px;
      border: 1px solid rgba(203, 213, 225, 0.9);
      font-size: 10px; font-weight: 800; color: #1E293B;
      box-shadow: 0 2px 6px rgba(0,0,0,0.08);
      white-space: nowrap; pointer-events: none;
    }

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
      function postToHost(payload) {
        if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        } else if (window.parent && window.parent !== window) {
          window.parent.postMessage(payload, "*");
        }
      }

      if (typeof L === "undefined") {
        document.getElementById("map").innerHTML =
          '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:#64748B;font-size:12px;font-weight:600;padding:16px;text-align:center;">Map tiles unavailable offline. Reconnect to view live Mati street map.</div>';
        return;
      }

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
      var trailLayer = L.layerGroup().addTo(map);
      var polylineLayer = L.layerGroup().addTo(map);
      var riderMarker = null;
      var currentMarkers = ${markersJson};
      var currentSelectedId = null;
      var markerInstances = {};
      var isEmphasizedRoute = ${emphasizedRoute ? "true" : "false"};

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
            postToHost({ type: "MFF_MARKER_CLICK", id: m.id });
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

      function fitRouteLatLngs(latLngs, emphasized) {
        if (!latLngs || latLngs.length === 0) return;
        map.invalidateSize(false);
        var useEmphasized = typeof emphasized === "boolean" ? emphasized : isEmphasizedRoute;
        map.fitBounds(latLngs, {
          paddingTopLeft: useEmphasized ? [44, 44] : [40, 80],
          paddingBottomRight: useEmphasized ? [44, 44] : [40, 40],
          maxZoom: useEmphasized ? 18 : 17,
          animate: true
        });
      }

      function renderPolyline(points, emphasized) {
        if (typeof emphasized === "boolean") {
          isEmphasizedRoute = emphasized;
        }
        polylineLayer.clearLayers();
        if (!points || points.length < 2) return [];
        var latLngs = points.map(function(p) { return [p.latitude, p.longitude]; });

        if (isEmphasizedRoute) {
          // Outer soft glow + crisp white casing + bold royal-blue path + animated directional flow
          L.polyline(latLngs, {
            color: "#1D4ED8",
            weight: 13,
            opacity: 0.22,
            lineCap: "round",
            lineJoin: "round"
          }).addTo(polylineLayer);

          L.polyline(latLngs, {
            color: "#FFFFFF",
            weight: 8.5,
            opacity: 0.94,
            lineCap: "round",
            lineJoin: "round"
          }).addTo(polylineLayer);

          L.polyline(latLngs, {
            color: "#2563EB",
            weight: 5.5,
            opacity: 1,
            lineCap: "round",
            lineJoin: "round"
          }).addTo(polylineLayer);

          L.polyline(latLngs, {
            color: "#DBEAFE",
            weight: 2.5,
            opacity: 0.95,
            dashArray: "10 18",
            lineCap: "round",
            lineJoin: "round",
            className: "mff-route-flow"
          }).addTo(polylineLayer);
        } else {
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
        }

        var startPt = latLngs[0];
        L.circleMarker(startPt, {
          radius: isEmphasizedRoute ? 6.5 : 4.5,
          color: "#2563EB",
          weight: isEmphasizedRoute ? 3 : 2.5,
          fillColor: "#FFFFFF",
          fillOpacity: 1,
          interactive: false
        }).addTo(polylineLayer);

        // Mid-route heading chevron in full-screen Directions mode
        if (isEmphasizedRoute && latLngs.length >= 6) {
          var midIdx = Math.floor(latLngs.length / 2);
          var midPrev = latLngs[Math.max(0, midIdx - 1)];
          var midNext = latLngs[Math.min(latLngs.length - 1, midIdx + 1)];
          var midAngle = computeBearingDeg(midPrev, midNext);
          var midIcon = L.divIcon({
            className: "",
            html:
              '<div class="mff-route-arrow" style="transform: rotate(' + midAngle.toFixed(1) + 'deg);">' +
              '<svg width="16" height="16" viewBox="0 0 16 16" fill="none">' +
              '<path d="M8 2L13 13L8 10.4L3 13L8 2Z" fill="#1D4ED8" stroke="#FFFFFF" stroke-width="1.6" stroke-linejoin="round"/>' +
              '</svg>' +
              '</div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          });
          L.marker(latLngs[midIdx], {
            icon: midIcon,
            interactive: false,
            zIndexOffset: 940
          }).addTo(polylineLayer);
        }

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
        var arrowLat = prevPt[0] + (endPt[0] - prevPt[0]) * 0.88;
        var arrowLng = prevPt[1] + (endPt[1] - prevPt[1]) * 0.88;
        var arrowSize = isEmphasizedRoute ? 24 : 18;
        var svgSize = isEmphasizedRoute ? 22 : 16;
        var arrowIcon = L.divIcon({
          className: "",
          html:
            '<div class="' + (isEmphasizedRoute ? "mff-route-arrow-lg" : "mff-route-arrow") + '" style="transform: rotate(' + arrowAngle.toFixed(1) + 'deg);">' +
            '<svg width="' + svgSize + '" height="' + svgSize + '" viewBox="0 0 16 16" fill="none">' +
            '<path d="M8 1.5L13.5 13.5L8 10.6L2.5 13.5L8 1.5Z" fill="#2563EB" stroke="#FFFFFF" stroke-width="1.5" stroke-linejoin="round"/>' +
            '</svg>' +
            '</div>',
          iconSize: [arrowSize, arrowSize],
          iconAnchor: [arrowSize / 2, arrowSize / 2]
        });
        L.marker([arrowLat, arrowLng], {
          icon: arrowIcon,
          interactive: false,
          zIndexOffset: 950
        }).addTo(polylineLayer);

        return latLngs;
      }

      function renderTrail(points) {
        trailLayer.clearLayers();
        if (!points || points.length < 2) return;
        var latLngs = points.map(function(p) { return [p.latitude, p.longitude]; });
        L.polyline(latLngs, {
          color: "#FFFFFF",
          weight: 7,
          opacity: 0.9,
          lineCap: "round",
          lineJoin: "round",
          interactive: false
        }).addTo(trailLayer);
        L.polyline(latLngs, {
          color: "#0D9488",
          weight: 4,
          opacity: 0.95,
          dashArray: "6 8",
          lineCap: "round",
          lineJoin: "round",
          interactive: false
        }).addTo(trailLayer);
        L.circleMarker(latLngs[0], {
          radius: 4,
          color: "#0D9488",
          weight: 2,
          fillColor: "#FFFFFF",
          fillOpacity: 1,
          interactive: false
        }).addTo(trailLayer);
      }

      function updateRider(r) {
        if (!r || !r.latitude || !r.longitude) {
          if (riderMarker) { map.removeLayer(riderMarker); riderMarker = null; }
          return;
        }
        var icon = L.divIcon({
          className: "",
          html: '<div class="mff-pin-badge mff-pin-rider" style="transform: rotate(' + (r.heading || 0) + 'deg);"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 19 21 12 17 5 21 12 2"/></svg></div>',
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

      var initialMarkers = ${markersJson};
      var initialPoly = ${polylineJson};
      var initialTrail = ${trailJson};
      var initialRider = ${riderJson};

      var mBounds = renderMarkers(initialMarkers);
      renderTrail(initialTrail);
      var pBounds = renderPolyline(initialPoly, isEmphasizedRoute);
      updateRider(initialRider);

      if (isEmphasizedRoute && pBounds.length > 1) {
        fitRouteLatLngs(pBounds, true);
        setTimeout(function() {
          fitRouteLatLngs(pBounds, true);
        }, 240);
      } else {
        var allBounds = mBounds.concat(pBounds);
        if (allBounds.length > 1) {
          map.fitBounds(allBounds, { padding: [35, 35], maxZoom: 16 });
        }
      }

      map.on("click", function(e) {
        postToHost({
          type: "MFF_MAP_CLICK",
          latitude: Number(e.latlng.lat.toFixed(6)),
          longitude: Number(e.latlng.lng.toFixed(6))
        });
      });

      window.__mffHandleMessage = function(msg) {
        if (!msg) return;
        if (typeof msg === "string") {
          try { msg = JSON.parse(msg); } catch (e) { return; }
        }

        if (msg.type === "UPDATE_RIDER") {
          updateRider(msg.rider);
        } else if (msg.type === "UPDATE_MARKERS") {
          currentMarkers = msg.markers || [];
          renderMarkers(currentMarkers, currentSelectedId);
        } else if (msg.type === "UPDATE_POLYLINE") {
          renderPolyline(msg.polyline || [], msg.emphasized);
        } else if (msg.type === "UPDATE_TRAIL") {
          renderTrail(msg.trail || []);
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
            fitRouteLatLngs(latLngs, msg.emphasized);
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
      };

      window.addEventListener("message", function(event) {
        window.__mffHandleMessage(event.data);
      });

      postToHost({ type: "MFF_MAP_READY" });
    })();
  </script>
</body>
</html>`;
}

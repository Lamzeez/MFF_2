import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf-8");

test("Leaflet map does not auto-fit bounds on polyline updates and renders driver trail", () => {
  const leafletHtmlSrc = read("components/map/leaflet-html.ts");

  const renderPolylineStart = leafletHtmlSrc.indexOf("function renderPolyline(points, emphasized)");
  const renderTrailStart = leafletHtmlSrc.indexOf("function renderTrail(points)");
  assert.ok(renderPolylineStart !== -1, "renderPolyline should exist");
  assert.ok(renderTrailStart > renderPolylineStart, "renderTrail should follow renderPolyline");

  const renderPolylineBody = leafletHtmlSrc.slice(renderPolylineStart, renderTrailStart);
  assert.equal(
    renderPolylineBody.includes("fitRouteLatLngs("),
    false,
    "renderPolyline must not auto-fit bounds on every UPDATE_POLYLINE"
  );

  assert.equal(leafletHtmlSrc.includes("var trailLayer = L.layerGroup().addTo(map);"), true);
  assert.equal(leafletHtmlSrc.includes('msg.type === "UPDATE_TRAIL"'), true);
});

test("Native and Web MatiInteractiveMap sync riderTrail and only fit bounds on explicit trigger", () => {
  for (const file of [
    "components/map/MatiInteractiveMap.tsx",
    "components/map/MatiInteractiveMap.web.tsx",
  ]) {
    const src = read(file);
    assert.equal(src.includes("riderTrail?: RouteCoordinate[];"), true, `${file} should accept riderTrail`);
    assert.equal(src.includes('type: "UPDATE_TRAIL"'), true, `${file} should dispatch UPDATE_TRAIL`);

    const fitBlockStart = src.indexOf('type: "FIT_ROUTE_BOUNDS"');
    assert.ok(fitBlockStart !== -1, `${file} should dispatch FIT_ROUTE_BOUNDS`);
    const depStart = src.indexOf("}, [", fitBlockStart);
    const depEnd = src.indexOf("]);", depStart);
    assert.ok(depStart !== -1 && depEnd > depStart, `${file} FIT_ROUTE_BOUNDS should have a dependency array`);
    const depArraySlice = src.slice(depStart, depEnd + 3);
    assert.equal(
      depArraySlice.includes("routePolyline"),
      false,
      `${file} FIT_ROUTE_BOUNDS effect must not re-fire on routePolyline updates`
    );
  }
});

test("DeliveryTrackerModal frames once on out_for_delivery without store and traces rider trail", () => {
  const trackerSrc = read("components/orders/DeliveryTrackerModal.tsx");

  assert.equal(trackerSrc.includes("hasFramedOutForDeliveryRef"), true);
  assert.equal(
    trackerSrc.includes("isOutForDelivery && !forceStoreToCustomer ? [custCoords] : [storeCoords, custCoords]"),
    true,
    "fitRoutePoints should exclude storeCoords during out_for_delivery"
  );
  assert.equal(
    trackerSrc.includes("const [riderTrail, setRiderTrail] = useState<TrackerPoint[]>([]);"),
    true
  );
  assert.equal(
    trackerSrc.includes("riderTrail={forceStoreToCustomer ? [] : riderTrail}"),
    true
  );
});

test("DeliveryTrackerModal freezes order snapshots, removes GPS Live pill, and renders Messenger-style chat + avatars", () => {
  const migrationSrc = read(
    "supabase/migrations/20261218000100_order_participant_and_store_snapshots.sql"
  );
  assert.equal(migrationSrc.includes("store_latitude_snapshot"), true);
  assert.equal(migrationSrc.includes("trg_snapshot_order_store_and_participants"), true);

  const ordersSrc = read("services/orders.ts");
  assert.equal(ordersSrc.includes("row.store_name_snapshot"), true);
  assert.equal(ordersSrc.includes("snapshotStoreLat ?? parsedStoreCoords?.latitude"), true);

  const trackerSrc = read("components/orders/DeliveryTrackerModal.tsx");
  assert.equal(trackerSrc.includes("GPS Live"), false);
  assert.equal(trackerSrc.includes("Awaiting GPS"), false);
  assert.equal(trackerSrc.includes("self-end"), true);
  assert.equal(trackerSrc.includes("self-start"), true);
  assert.equal(trackerSrc.includes("TrackerAvatar"), true);
  assert.equal(trackerSrc.includes("resolveUserAvatarUrl"), true);
});

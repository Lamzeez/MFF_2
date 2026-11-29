import { getMatiLocalMinutesOfDay } from "./geo-serviceability";
import { parseOperatingWindow } from "./reservation-dates";

export type MapQuickFilter = "all" | "closest" | "open" | "serviceable";

/** Maximum road distance (in km) for the "Near Me" proximity filter. */
export const NEAR_ME_MAX_ROAD_KM = 3.0;

export interface MapFilterableSpot {
  categories: string[];
  isOpenNow: boolean;
  evaluation: {
    isServiceable: boolean;
    straightLineKm: number;
    roadDistanceKm: number;
  };
}

/**
 * Evaluates whether a store is genuinely open right now based on both
 * its manual `is_open` status (and subscription active state) AND its
 * configured `operating_hours` window against Mati City local time (Asia/Manila, UTC+8).
 */
export function isStoreCurrentlyOpen(
  manualIsOpen: boolean,
  operatingHours?: string | null,
  refDate?: Date
): boolean {
  if (!manualIsOpen) return false;

  const { openMinutes, closeMinutes } = parseOperatingWindow(operatingHours);
  if (openMinutes === 0 && closeMinutes >= 24 * 60) {
    return true;
  }

  const currentMinutes = refDate
    ? refDate.getHours() * 60 + refDate.getMinutes()
    : getMatiLocalMinutesOfDay();

  if (closeMinutes > openMinutes) {
    return currentMinutes >= openMinutes && currentMinutes < closeMinutes;
  }
  if (closeMinutes < openMinutes) {
    // Overnight operating window (e.g. 5:00 PM - 2:00 AM)
    return currentMinutes >= openMinutes || currentMinutes < closeMinutes;
  }
  return true;
}

/**
 * Exact normalized store category matching (matches Home's strict category filter).
 */
export function matchesMapStoreCategory(
  storeCategories: readonly string[],
  selectedCategory: string
): boolean {
  const target = selectedCategory.trim().toLowerCase();
  if (!target || target === "all") return true;
  return storeCategories.some((cat) => cat.trim().toLowerCase() === target);
}

/**
 * Computes live counts for each map filter chip within the active category.
 */
export function getMapFilterCounts<T extends MapFilterableSpot>(
  spots: readonly T[],
  selectedCategory: string = "All",
  nearMeMaxKm: number = NEAR_ME_MAX_ROAD_KM
): Record<MapQuickFilter, number> {
  const inCategory = spots.filter((s) =>
    matchesMapStoreCategory(s.categories, selectedCategory)
  );

  return {
    all: inCategory.length,
    closest: inCategory.filter((s) => s.evaluation.roadDistanceKm <= nearMeMaxKm).length,
    open: inCategory.filter((s) => s.isOpenNow).length,
    serviceable: inCategory.filter((s) => s.evaluation.isServiceable).length,
  };
}

/**
 * Filters and sorts live Explore map spots by Category + Quick Filter.
 * - "all": all stores in category, sorted by distance
 * - "closest" (Near Me): strictly within `nearMeMaxKm` road distance, sorted closest first
 * - "open" (Open Now): strictly open right now per operating hours + is_open, sorted closest first
 * - "serviceable" (Deliverable): strictly within delivery zone with delivery enabled, sorted by road distance
 */
export function filterAndSortMapSpots<T extends MapFilterableSpot>(
  spots: readonly T[],
  options: {
    activeFilter: MapQuickFilter;
    selectedCategory: string;
    nearMeMaxKm?: number;
  }
): T[] {
  const { activeFilter, selectedCategory, nearMeMaxKm = NEAR_ME_MAX_ROAD_KM } = options;

  const filtered = spots.filter((spot) => {
    if (!matchesMapStoreCategory(spot.categories, selectedCategory)) {
      return false;
    }
    if (activeFilter === "closest") {
      return spot.evaluation.roadDistanceKm <= nearMeMaxKm;
    }
    if (activeFilter === "open") {
      return spot.isOpenNow;
    }
    if (activeFilter === "serviceable") {
      return spot.evaluation.isServiceable;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (activeFilter === "serviceable" || activeFilter === "closest") {
      return a.evaluation.roadDistanceKm - b.evaluation.roadDistanceKm;
    }
    return a.evaluation.straightLineKm - b.evaluation.straightLineKm;
  });
}

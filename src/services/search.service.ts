import { z } from "zod";
import { Dish, Restaurant } from "../models.js";
import { ERROR_CODES, MAX_SEARCH_RESULTS } from "./constants.js";
import { AppError } from "./errors.js";
import { calcEtaMinutes, haversineKm, resolveOrigin, type Coords } from "./eta.js";
import { checkDishAllowed, type UserSafetyProfile } from "./guardrails.js";

const optionalBoolean = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((v) => v === true || v === "true")
  .optional();

export const searchQuerySchema = z.object({
  cuisine: z.string().trim().min(1).max(80).optional(),
  veg: optionalBoolean,
  maxPrice: z.coerce.number().finite().positive().max(100000).optional(),
  minRating: z.coerce.number().finite().min(0).max(5).optional(),
  maxEta: z.coerce.number().finite().positive().max(300).optional(),
  spiceLevel: z.coerce.number().finite().int().min(0).max(5).optional(),
  text: z.string().trim().min(1).max(120).optional(),
});

export type SearchFilters = z.infer<typeof searchQuerySchema>;

export interface RawRestaurant {
  _id: string;
  name?: string | null;
  city?: string | null;
  cuisine?: string | null;
  lat?: number | null;
  lng?: number | null;
  rating?: number | null;
  open_hours?: string | null;
  is_open?: boolean | null;
  price_band?: number | null;
}

export interface RawDish {
  _id: string;
  restaurant_id?: string | null;
  name?: string | null;
  veg_type?: string | null;
  jain_friendly?: boolean | null;
  spice_level?: number | null;
  allergens?: string[] | null;
  price?: number | null;
  prep_minutes?: number | null;
  rating?: number | null;
}

export interface PublicRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface SearchResultRestaurant extends PublicRestaurant {
  eta_minutes: number;
  distance_km: number;
  safe_dish_count: number;
  min_price: number;
}

export interface PublicDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export const RESTAURANT_PUBLIC_PROJECTION =
  "_id name city cuisine lat lng rating open_hours is_open price_band";

export function toPublicRestaurant(r: RawRestaurant): PublicRestaurant {
  return {
    id: String(r._id),
    name: r.name ?? "",
    city: r.city ?? "",
    cuisine: r.cuisine ?? "",
    lat: r.lat ?? 0,
    lng: r.lng ?? 0,
    rating: r.rating ?? 0,
    open_hours: r.open_hours ?? "",
    is_open: Boolean(r.is_open),
    price_band: r.price_band ?? 1,
  };
}

export function toPublicDish(d: RawDish): PublicDish {
  return {
    id: String(d._id),
    restaurant_id: String(d.restaurant_id ?? ""),
    name: d.name ?? "",
    veg_type: d.veg_type ?? "nonveg",
    jain_friendly: Boolean(d.jain_friendly),
    spice_level: d.spice_level ?? 0,
    allergens: d.allergens ?? [],
    price: d.price ?? 0,
    prep_minutes: d.prep_minutes ?? 0,
    rating: d.rating ?? 0,
  };
}

export function filterAndRankRestaurants(
  restaurants: RawRestaurant[],
  dishes: RawDish[],
  user: UserSafetyProfile & { address?: Partial<Coords> | null },
  filters: SearchFilters,
): { restaurants: SearchResultRestaurant[]; total: number } {
  const cityCoords: Coords[] = restaurants
    .filter((r) => typeof r.lat === "number" && typeof r.lng === "number")
    .map((r) => ({ lat: r.lat!, lng: r.lng! }));
  const origin = resolveOrigin(user.address, cityCoords);

  const dishesByRestaurant = new Map<string, RawDish[]>();
  for (const dish of dishes) {
    const rid = String(dish.restaurant_id ?? "");
    const list = dishesByRestaurant.get(rid) ?? [];
    list.push(dish);
    dishesByRestaurant.set(rid, list);
  }

  const cuisineNeedle = filters.cuisine?.toLowerCase();
  const textNeedle = filters.text?.toLowerCase();

  const matches: SearchResultRestaurant[] = [];

  for (const r of restaurants) {
    const pub = toPublicRestaurant(r);
    if (cuisineNeedle && !pub.cuisine.toLowerCase().includes(cuisineNeedle)) continue;
    if (filters.minRating !== undefined && pub.rating < filters.minRating) continue;

    const restMatchesText =
      !textNeedle ||
      pub.name.toLowerCase().includes(textNeedle) ||
      pub.cuisine.toLowerCase().includes(textNeedle);

    const safeDishes = (dishesByRestaurant.get(pub.id) ?? []).filter((d) => {
      if (checkDishAllowed(d, user) !== null) return false;
      if (filters.veg && d.veg_type !== "veg") return false;
      if (filters.maxPrice !== undefined && (d.price ?? Infinity) > filters.maxPrice) return false;
      if (filters.spiceLevel !== undefined && (d.spice_level ?? 0) < filters.spiceLevel) {
        return false;
      }
      if (textNeedle && !restMatchesText) {
        return (d.name ?? "").toLowerCase().includes(textNeedle);
      }
      return true;
    });

    if (safeDishes.length === 0) continue;

    const minPrep = Math.min(...safeDishes.map((d) => d.prep_minutes ?? 15));
    const minPrice = Math.min(...safeDishes.map((d) => d.price ?? 0));
    const distanceKm = origin ? haversineKm(origin, { lat: pub.lat, lng: pub.lng }) : 0;
    const etaMinutes = calcEtaMinutes(minPrep, distanceKm);

    if (filters.maxEta !== undefined && etaMinutes > filters.maxEta) continue;

    matches.push({
      ...pub,
      eta_minutes: etaMinutes,
      distance_km: Math.round(distanceKm * 100) / 100,
      safe_dish_count: safeDishes.length,
      min_price: minPrice,
    });
  }

  matches.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);

  return {
    restaurants: matches.slice(0, MAX_SEARCH_RESULTS),
    total: matches.length,
  };
}

export function filterMenuDishes(
  dishes: RawDish[],
  user: UserSafetyProfile,
): { dishes: PublicDish[]; hiddenCount: number } {
  const allowed: PublicDish[] = [];
  let hiddenCount = 0;

  for (const dish of dishes) {
    if (checkDishAllowed(dish, user) === null) {
      allowed.push(toPublicDish(dish));
    } else {
      hiddenCount += 1;
    }
  }

  return { dishes: allowed, hiddenCount };
}

export async function searchRestaurants(
  user: UserSafetyProfile & { city: string; address?: Partial<Coords> | null },
  filters: SearchFilters,
) {
  const restaurants = (await Restaurant.find({ city: user.city })
    .select(RESTAURANT_PUBLIC_PROJECTION)
    .lean()) as unknown as RawRestaurant[];

  if (restaurants.length === 0) {
    return { restaurants: [], total: 0 };
  }

  const restaurantIds = restaurants.map((r) => r._id);
  const dishes = (await Dish.find({ restaurant_id: { $in: restaurantIds } }).lean()) as unknown as RawDish[];

  return filterAndRankRestaurants(restaurants, dishes, user, filters);
}

export async function getRestaurantMenu(restaurantId: string, user: UserSafetyProfile) {
  const restaurant = (await Restaurant.findById(restaurantId)
    .select(RESTAURANT_PUBLIC_PROJECTION)
    .lean()) as unknown as RawRestaurant | null;

  if (!restaurant) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "Restaurant not found.");
  }

  const dishes = (await Dish.find({ restaurant_id: restaurantId }).lean()) as unknown as RawDish[];
  const { dishes: allowedDishes, hiddenCount } = filterMenuDishes(dishes, user);

  return {
    restaurant: toPublicRestaurant(restaurant),
    dishes: allowedDishes,
    hidden_count: hiddenCount,
  };
}

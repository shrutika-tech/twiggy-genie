import { z } from "zod";
import { Cart, Dish, Restaurant } from "../models.js";
import type { AuthUser } from "./auth.service.js";
import { ERROR_CODES } from "./constants.js";
import { AppError } from "./errors.js";
import { calcEtaMinutes, haversineKm, resolveOrigin, type Coords } from "./eta.js";
import { assertDishAllowedForCart } from "./guardrails.js";
import { RESTAURANT_PUBLIC_PROJECTION, type RawDish, type RawRestaurant } from "./search.service.js";

export const cartItemInputSchema = z.object({
  dishId: z.string().trim().min(1).max(64),
  quantity: z.number().int().min(0).max(50),
});

export interface CartItemView {
  dishId: string;
  name: string;
  price: number;
  qty: number;
}

export interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  is_open: boolean | null;
  items: CartItemView[];
  total: number;
  eta_minutes: number | null;
}

const EMPTY_CART: CartView = {
  restaurant_id: null,
  restaurant_name: null,
  is_open: null,
  items: [],
  total: 0,
  eta_minutes: null,
};

interface CartDoc {
  userId: unknown;
  restaurantId?: string | null;
  items: { dishId?: string | null; name?: string | null; price?: number | null; qty?: number | null }[];
}

async function buildCartView(cart: CartDoc | null, user: AuthUser): Promise<CartView> {
  if (!cart || !cart.restaurantId || cart.items.length === 0) {
    return { ...EMPTY_CART, items: [] };
  }

  const restaurant = (await Restaurant.findById(cart.restaurantId)
    .select(RESTAURANT_PUBLIC_PROJECTION)
    .lean()) as unknown as RawRestaurant | null;

  const dishIds = cart.items.map((i) => i.dishId).filter((id): id is string => Boolean(id));
  const dishes = (await Dish.find({ _id: { $in: dishIds } })
    .select("_id prep_minutes")
    .lean()) as unknown as { _id: string; prep_minutes?: number | null }[];

  const longestPrep =
    dishes.length > 0 ? Math.max(...dishes.map((d) => d.prep_minutes ?? 15)) : 15;

  let etaMinutes: number | null = null;
  if (restaurant && typeof restaurant.lat === "number" && typeof restaurant.lng === "number") {
    let origin = resolveOrigin(user.address, []);
    if (!origin) {
      const cityRestaurants = (await Restaurant.find({ city: restaurant.city ?? user.city })
        .select("lat lng")
        .lean()) as unknown as Coords[];
      origin = resolveOrigin(user.address, cityRestaurants);
    }
    const distanceKm = origin
      ? haversineKm(origin, { lat: restaurant.lat, lng: restaurant.lng })
      : 0;
    etaMinutes = calcEtaMinutes(longestPrep, distanceKm);
  }

  const items: CartItemView[] = cart.items.map((item) => ({
    dishId: String(item.dishId ?? ""),
    name: item.name ?? "",
    price: item.price ?? 0,
    qty: item.qty ?? 1,
  }));

  const total = items.reduce((sum, item) => sum + item.price * item.qty, 0);

  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: restaurant?.name ?? null,
    is_open: restaurant ? Boolean(restaurant.is_open) : null,
    items,
    total,
    eta_minutes: etaMinutes,
  };
}

export async function getCart(user: AuthUser): Promise<CartView> {
  const cart = (await Cart.findOne({ userId: user.id }).lean()) as unknown as CartDoc | null;
  return buildCartView(cart, user);
}

export async function setCartItem(
  user: AuthUser,
  dishId: string,
  quantity: number,
): Promise<CartView> {
  // Quantity 0 removes the item from the user's cart without blocking on closed/safety checks.
  if (quantity === 0) {
    const existing = await Cart.findOne({ userId: user.id });
    if (!existing) return { ...EMPTY_CART, items: [] };

    const remaining = existing.items.filter((i) => i.dishId !== dishId);
    if (remaining.length === 0) {
      await Cart.deleteOne({ userId: user.id });
      return { ...EMPTY_CART, items: [] };
    }

    existing.items.splice(0, existing.items.length, ...remaining);
    await existing.save();
    return buildCartView(existing.toObject() as unknown as CartDoc, user);
  }

  const dish = (await Dish.findById(dishId).lean()) as unknown as RawDish | null;
  if (!dish) {
    throw new AppError(404, ERROR_CODES.DISH_NOT_FOUND, "Dish not found.");
  }

  const restaurant = (await Restaurant.findById(dish.restaurant_id)
    .select(RESTAURANT_PUBLIC_PROJECTION)
    .lean()) as unknown as RawRestaurant | null;
  if (!restaurant) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "Restaurant not found.");
  }

  // Enforce closed restaurant, allergen, and diet guardrails.
  assertDishAllowedForCart(dish, restaurant, user);

  const existing = await Cart.findOne({ userId: user.id });
  if (existing && existing.items.length > 0 && existing.restaurantId !== restaurant._id) {
    throw new AppError(
      409,
      ERROR_CODES.DIFFERENT_RESTAURANT,
      "Your cart has items from another restaurant. Clear your cart first.",
    );
  }

  const dbPrice = dish.price ?? 0;
  const dbName = dish.name ?? "";

  if (!existing) {
    const created = await Cart.create({
      userId: user.id,
      restaurantId: restaurant._id,
      items: [{ dishId: dish._id, name: dbName, price: dbPrice, qty: quantity }],
    });
    return buildCartView(created.toObject() as unknown as CartDoc, user);
  }

  existing.restaurantId = restaurant._id;
  const idx = existing.items.findIndex((i) => i.dishId === dish._id);
  if (idx >= 0) {
    existing.items[idx].name = dbName;
    existing.items[idx].price = dbPrice;
    existing.items[idx].qty = quantity;
  } else {
    existing.items.push({ dishId: dish._id, name: dbName, price: dbPrice, qty: quantity });
  }
  await existing.save();
  return buildCartView(existing.toObject() as unknown as CartDoc, user);
}

export async function clearCart(user: AuthUser): Promise<CartView> {
  await Cart.deleteOne({ userId: user.id });
  return { ...EMPTY_CART, items: [] };
}

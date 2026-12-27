import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { Cart, Confirmation, Dish, Order, Restaurant } from "../models.js";
import type { AuthUser } from "./auth.service.js";
import {
  CONFIRMATION_TTL_MS,
  ERROR_CODES,
  HIGH_VALUE_THRESHOLD,
} from "./constants.js";
import { AppError } from "./errors.js";
import { calcEtaMinutes, haversineKm, resolveOrigin, type Coords } from "./eta.js";
import { assertDishAllowedForCart } from "./guardrails.js";
import {
  RESTAURANT_PUBLIC_PROJECTION,
  type RawDish,
  type RawRestaurant,
} from "./search.service.js";
import {
  canCancelStatus,
  deriveOrderStatus,
  deriveStatusHistory,
  type StatusHistoryEntry,
} from "./simulator.js";

export const previewOrderSchema = z.object({
  max_total: z.number().finite().positive().max(1000000).optional(),
  approve_high_value: z.boolean().optional(),
});

export const placeOrderSchema = z.object({
  confirmation_id: z.string().trim().min(1).max(128),
});

export interface OrderItem {
  dishId: string;
  name: string;
  price: number;
  qty: number;
}

export interface OrderSummary {
  restaurant_id: string;
  restaurant_name: string;
  items: OrderItem[];
  total: number;
  eta_minutes: number;
}

export interface OrderView {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: OrderItem[];
  total: number;
  eta_minutes: number;
  status: string;
  history: StatusHistoryEntry[];
  created_at: string;
}

interface RawOrderDoc {
  _id: unknown;
  userId: unknown;
  restaurantId?: string | null;
  restaurantName?: string | null;
  items: { dishId?: string | null; name?: string | null; price?: number | null; qty?: number | null }[];
  total?: number | null;
  etaMinutes?: number | null;
  status?: string | null;
  cancelledAt?: Date | string | null;
  createdAt?: Date | string | null;
}

export function computeCartHash(
  restaurantId: string,
  items: OrderItem[],
  total: number,
): string {
  const canonical = {
    restaurantId,
    total,
    items: [...items]
      .map((i) => ({ dishId: i.dishId, price: i.price, qty: i.qty }))
      .sort((a, b) => a.dishId.localeCompare(b.dishId)),
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

function toOrderView(doc: RawOrderDoc, now: Date = new Date()): OrderView {
  const createdAt = doc.createdAt ? new Date(doc.createdAt) : now;
  const cancelledAt = doc.cancelledAt ? new Date(doc.cancelledAt) : null;
  const storedStatus = doc.status ?? "PLACED";
  const status = deriveOrderStatus(createdAt, storedStatus, now);
  const history = deriveStatusHistory(createdAt, storedStatus, cancelledAt, now);

  return {
    order_id: String(doc._id),
    restaurant_id: String(doc.restaurantId ?? ""),
    restaurant_name: doc.restaurantName ?? "",
    items: (doc.items ?? []).map((i) => ({
      dishId: String(i.dishId ?? ""),
      name: i.name ?? "",
      price: i.price ?? 0,
      qty: i.qty ?? 1,
    })),
    total: doc.total ?? 0,
    eta_minutes: doc.etaMinutes ?? 0,
    status,
    history,
    created_at: createdAt.toISOString(),
  };
}

async function loadValidatedCart(user: AuthUser) {
  const cart = (await Cart.findOne({ userId: user.id }).lean()) as unknown as {
    restaurantId?: string | null;
    items: { dishId?: string | null; qty?: number | null }[];
  } | null;

  if (!cart || !cart.restaurantId || cart.items.length === 0) {
    throw new AppError(400, ERROR_CODES.EMPTY_CART, "Your cart is empty. Add items before ordering.");
  }

  const restaurant = (await Restaurant.findById(cart.restaurantId)
    .select(RESTAURANT_PUBLIC_PROJECTION)
    .lean()) as unknown as RawRestaurant | null;
  if (!restaurant) {
    throw new AppError(404, ERROR_CODES.NOT_FOUND, "Restaurant not found.");
  }

  const dishIds = cart.items.map((i) => String(i.dishId ?? "")).filter(Boolean);
  const dishDocs = (await Dish.find({ _id: { $in: dishIds } }).lean()) as unknown as RawDish[];
  const dishMap = new Map(dishDocs.map((d) => [String(d._id), d]));

  const items: OrderItem[] = [];
  let longestPrep = 0;

  for (const cartItem of cart.items) {
    const dish = dishMap.get(String(cartItem.dishId ?? ""));
    if (!dish) {
      throw new AppError(404, ERROR_CODES.DISH_NOT_FOUND, "A dish in your cart is no longer available.");
    }
    assertDishAllowedForCart(dish, restaurant, user);
    const qty = cartItem.qty ?? 1;
    items.push({
      dishId: String(dish._id),
      name: dish.name ?? "",
      price: dish.price ?? 0,
      qty,
    });
    longestPrep = Math.max(longestPrep, dish.prep_minutes ?? 15);
  }

  const total = items.reduce((sum, i) => sum + i.price * i.qty, 0);

  let origin = resolveOrigin(user.address, []);
  if (!origin) {
    const cityRestaurants = (await Restaurant.find({ city: restaurant.city ?? user.city })
      .select("lat lng")
      .lean()) as unknown as Coords[];
    origin = resolveOrigin(user.address, cityRestaurants);
  }
  const distanceKm =
    origin && typeof restaurant.lat === "number" && typeof restaurant.lng === "number"
      ? haversineKm(origin, { lat: restaurant.lat, lng: restaurant.lng })
      : 0;
  const etaMinutes = calcEtaMinutes(longestPrep, distanceKm);

  return {
    restaurant,
    items,
    total,
    etaMinutes,
    origin,
    cartHash: computeCartHash(String(restaurant._id), items, total),
    summary: {
      restaurant_id: String(restaurant._id),
      restaurant_name: restaurant.name ?? "",
      items,
      total,
      eta_minutes: etaMinutes,
    } satisfies OrderSummary,
  };
}

export async function previewOrder(
  user: AuthUser,
  options: z.infer<typeof previewOrderSchema> = {},
) {
  const { items, total, summary, cartHash } = await loadValidatedCart(user);

  if (options.max_total !== undefined && total > options.max_total) {
    throw new AppError(
      400,
      ERROR_CODES.BUDGET_EXCEEDED,
      `Order total ₹${total} exceeds your max limit of ₹${options.max_total}.`,
    );
  }

  const warnings: string[] = [];
  if (user.budget !== null && total > user.budget) {
    warnings.push(`Order total ₹${total} is above your profile budget of ₹${user.budget}.`);
  }

  if (total > HIGH_VALUE_THRESHOLD && !options.approve_high_value) {
    return {
      needs_high_value_approval: true,
      confirmation_id: null,
      expires_at: null,
      summary,
      warnings,
    };
  }

  const confirmationId = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  await Confirmation.create({
    _id: confirmationId,
    userId: user.id,
    cartHash,
    total,
    used: false,
    expiresAt,
  });

  // Reference items length so linter stays happy if refactored later.
  void items.length;

  return {
    needs_high_value_approval: false,
    confirmation_id: confirmationId,
    expires_at: expiresAt.toISOString(),
    summary,
    warnings,
  };
}

export async function placeOrder(user: AuthUser, confirmationId: string): Promise<OrderView> {
  const { restaurant, items, total, etaMinutes, origin, cartHash } =
    await loadValidatedCart(user);

  const now = new Date();
  const confirmation = await Confirmation.findOneAndUpdate(
    {
      _id: confirmationId,
      userId: user.id,
      used: false,
      cartHash,
      total,
      expiresAt: { $gt: now },
    },
    { $set: { used: true } },
    { new: true },
  );

  if (!confirmation) {
    throw new AppError(
      400,
      ERROR_CODES.CONFIRMATION_INVALID,
      "Confirmation is invalid, expired, already used, or your cart has changed. Preview your order again.",
    );
  }

  const created = await Order.create({
    userId: user.id,
    restaurantId: String(restaurant._id),
    restaurantName: restaurant.name ?? "",
    items,
    total,
    etaMinutes,
    addressSnapshot: user.address
      ? user.address
      : origin
        ? { line: `${user.city} center (default)`, lat: origin.lat, lng: origin.lng }
        : undefined,
    status: "PLACED",
    statusHistory: [{ status: "PLACED", at: now }],
  });

  await Cart.deleteOne({ userId: user.id });

  return toOrderView(created.toObject() as unknown as RawOrderDoc, now);
}

export async function listOrders(user: AuthUser): Promise<OrderView[]> {
  const docs = (await Order.find({ userId: user.id })
    .sort({ createdAt: -1 })
    .lean()) as unknown as RawOrderDoc[];
  const now = new Date();
  return docs.map((d) => toOrderView(d, now));
}

export async function trackOrder(user: AuthUser, orderId: string): Promise<OrderView> {
  const doc = (await Order.findOne({ _id: orderId, userId: user.id }).lean()) as unknown as RawOrderDoc | null;
  if (!doc) {
    throw new AppError(404, ERROR_CODES.ORDER_NOT_FOUND, "Order not found.");
  }
  const now = new Date();
  return toOrderView(doc, now);
}

export async function cancelOrder(user: AuthUser, orderId: string): Promise<OrderView> {
  const doc = (await Order.findOne({ _id: orderId, userId: user.id }).lean()) as unknown as RawOrderDoc | null;
  if (!doc) {
    throw new AppError(404, ERROR_CODES.ORDER_NOT_FOUND, "Order not found.");
  }

  const now = new Date();
  const createdAt = doc.createdAt ? new Date(doc.createdAt) : now;
  const currentStatus = deriveOrderStatus(createdAt, doc.status ?? "PLACED", now);

  if (!canCancelStatus(currentStatus)) {
    throw new AppError(
      400,
      ERROR_CODES.CANNOT_CANCEL,
      `Order cannot be cancelled while ${currentStatus}.`,
    );
  }

  const updated = (await Order.findOneAndUpdate(
    { _id: orderId, userId: user.id, status: { $ne: "CANCELLED" } },
    {
      $set: { status: "CANCELLED", cancelledAt: now },
      $push: { statusHistory: { status: "CANCELLED", at: now } },
    },
    { new: true },
  ).lean()) as unknown as RawOrderDoc | null;

  if (!updated) {
    throw new AppError(400, ERROR_CODES.CANNOT_CANCEL, "Order is already cancelled.");
  }

  return toOrderView(updated, now);
}

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ZodError } from "zod";
import type { AuthUser } from "../services/auth.service.js";
import { clearCart, getCart, setCartItem } from "../services/cart.service.js";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "../services/orders.service.js";
import { getRestaurantMenu, searchRestaurants } from "../services/search.service.js";

const FIX_HINTS: Record<string, string> = {
  [ERROR_CODES.ALLERGEN_BLOCKED]: "Choose a dish without your listed allergens.",
  [ERROR_CODES.DIET_BLOCKED]: "Choose a dish that matches your diet preference.",
  [ERROR_CODES.RESTAURANT_CLOSED]: "Pick an open restaurant instead (is_open: true).",
  [ERROR_CODES.DIFFERENT_RESTAURANT]: "Call clear_cart before adding dishes from another restaurant.",
  [ERROR_CODES.EMPTY_CART]: "Add at least one safe dish before previewing or ordering.",
  [ERROR_CODES.BUDGET_EXCEEDED]: "Remove an item, lower quantity, or raise max_total.",
  [ERROR_CODES.CONFIRMATION_INVALID]: "Call preview_order again to get a fresh confirmation_id.",
  [ERROR_CODES.ORDER_NOT_FOUND]: "Check the order_id and try again.",
  [ERROR_CODES.CANNOT_CANCEL]: "Orders can only be cancelled while PLACED or ACCEPTED.",
  [ERROR_CODES.DISH_NOT_FOUND]: "Pick a dish_id returned by get_menu.",
  [ERROR_CODES.NOT_FOUND]: "Pick a valid id returned by search_restaurants.",
  [ERROR_CODES.VALIDATION_ERROR]: "Check the tool arguments and try again.",
};

function toolOk<T extends object>(data: T) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    structuredContent: data as Record<string, unknown>,
  };
}

function toolError(err: unknown) {
  if (err instanceof AppError) {
    const payload = {
      code: err.code,
      message: err.message,
      fix: FIX_HINTS[err.code] ?? "Check your input and retry.",
    };
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    };
  }
  if (err instanceof ZodError) {
    const payload = {
      code: ERROR_CODES.VALIDATION_ERROR,
      message: err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "),
      fix: FIX_HINTS[ERROR_CODES.VALIDATION_ERROR],
    };
    return {
      isError: true,
      content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    };
  }
  console.error("MCP tool error:", err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          code: "INTERNAL_ERROR",
          message: "Unexpected server error.",
          fix: "Retry the request in a moment.",
        }),
      },
    ],
  };
}

async function runTool<T extends object>(fn: () => Promise<T>) {
  try {
    return toolOk(await fn());
  } catch (err) {
    return toolError(err);
  }
}

const cartItemSchema = z.object({
  dishId: z.string(),
  name: z.string(),
  price: z.number(),
  qty: z.number(),
});

const cartOutputShape = {
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  is_open: z.boolean().nullable(),
  items: z.array(cartItemSchema),
  total: z.number(),
  eta_minutes: z.number().nullable(),
};

const historyEntrySchema = z.object({
  status: z.string(),
  at: z.string(),
});

const orderOutputShape = {
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(cartItemSchema),
  total: z.number(),
  eta_minutes: z.number(),
  status: z.string(),
  history: z.array(historyEntrySchema),
  created_at: z.string(),
};

const restaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
});

export function registerTwiggyTools(server: McpServer, user: AuthUser): void {
  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search restaurants in the user's city filtered by their diet and allergens. Returns up to 10 restaurants sorted by rating then ETA.",
      inputSchema: {
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Biryani."),
        veg: z.boolean().optional().describe("If true, require at least one veg dish."),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR."),
        min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating."),
        max_eta: z.number().positive().optional().describe("Maximum ETA in minutes."),
        spice_level: z.number().int().min(0).max(5).optional().describe("Minimum spice level (0-5)."),
        text: z.string().optional().describe("Text match on restaurant name, cuisine, or safe dish name."),
      },
      outputSchema: {
        restaurants: z.array(
          restaurantOutputSchema.extend({
            eta_minutes: z.number(),
            distance_km: z.number(),
            safe_dish_count: z.number(),
            min_price: z.number(),
          }),
        ),
        total: z.number(),
      },
    },
    (args) =>
      runTool(() =>
        searchRestaurants(user, {
          cuisine: args.cuisine,
          veg: args.veg,
          maxPrice: args.max_price,
          minRating: args.min_rating,
          maxEta: args.max_eta,
          spiceLevel: args.spice_level,
          text: args.text,
        }),
      ),
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Get a restaurant's menu filtered for the user's diet and allergens, plus how many dishes were hidden.",
      inputSchema: {
        restaurant_id: z.string().min(1).describe("Restaurant ID from search_restaurants (e.g. R001)."),
      },
      outputSchema: {
        restaurant: restaurantOutputSchema,
        dishes: z.array(
          z.object({
            id: z.string(),
            restaurant_id: z.string(),
            name: z.string(),
            veg_type: z.string(),
            jain_friendly: z.boolean(),
            spice_level: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prep_minutes: z.number(),
            rating: z.number(),
          }),
        ),
        hidden_count: z.number(),
      },
    },
    ({ restaurant_id }) => runTool(() => getRestaurantMenu(restaurant_id, user)),
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Set the quantity of a dish in the user's cart. Use quantity 0 to remove an item. Blocks closed restaurants, allergens, diet conflicts, and mixing restaurants.",
      inputSchema: {
        dish_id: z.string().min(1).describe("Dish ID from get_menu (e.g. D0001)."),
        quantity: z.number().int().min(0).max(50).describe("Desired quantity (0 removes the item)."),
      },
      outputSchema: cartOutputShape,
    },
    ({ dish_id, quantity }) => runTool(() => setCartItem(user, dish_id, quantity)),
  );

  server.registerTool(
    "view_cart",
    {
      description: "View the authenticated user's current cart with items, total in INR, and ETA.",
      outputSchema: cartOutputShape,
    },
    () => runTool(() => getCart(user)),
  );

  server.registerTool(
    "clear_cart",
    {
      description: "Remove all items from the user's cart.",
      outputSchema: cartOutputShape,
    },
    () => runTool(() => clearCart(user)),
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Validate the cart and create a 5-minute confirmation_id. Orders over ₹2,000 require a second call with approve_high_value: true after explicit user approval.",
      inputSchema: {
        max_total: z.number().positive().optional().describe("Reject if total exceeds this INR amount."),
        approve_high_value: z
          .boolean()
          .optional()
          .describe("Set true ONLY after explicit user yes for orders over ₹2,000."),
      },
      outputSchema: {
        needs_high_value_approval: z.boolean(),
        confirmation_id: z.string().nullable(),
        expires_at: z.string().nullable(),
        summary: z.object({
          restaurant_id: z.string(),
          restaurant_name: z.string(),
          items: z.array(cartItemSchema),
          total: z.number(),
          eta_minutes: z.number(),
        }),
        warnings: z.array(z.string()),
      },
    },
    (args) => runTool(() => previewOrder(user, args)),
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using a valid confirmation_id from preview_order. Re-checks restaurant status, allergens, diet, and cart hash atomically.",
      inputSchema: {
        confirmation_id: z.string().min(1).describe("Fresh confirmation_id returned by preview_order."),
      },
      outputSchema: orderOutputShape,
    },
    ({ confirmation_id }) => runTool(() => placeOrder(user, confirmation_id)),
  );

  server.registerTool(
    "track_order",
    {
      description: "Track an order belonging to the authenticated user, returning status, history, and ETA.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID returned by place_order."),
      },
      outputSchema: orderOutputShape,
    },
    ({ order_id }) => runTool(() => trackOrder(user, order_id)),
  );

  server.registerTool(
    "cancel_order",
    {
      description: "Cancel an order owned by the user while it is still PLACED or ACCEPTED.",
      inputSchema: {
        order_id: z.string().min(1).describe("Order ID to cancel."),
      },
      outputSchema: orderOutputShape,
    },
    ({ order_id }) => runTool(() => cancelOrder(user, order_id)),
  );
}

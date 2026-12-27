import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hashToken } from "../src/auth/crypto.js";

const store = vi.hoisted(() => ({
  users: new Map<string, any>(),
  carts: new Map<string, any>(),
  restaurants: new Map<string, any>(),
  dishes: new Map<string, any>(),
  confirmations: new Map<string, any>(),
  orders: new Map<string, any>(),
  nextOrderId: 1,
}));

function makeQuery<T>(leanValue: T, docValue: any = leanValue) {
  const q: any = {
    select: () => q,
    sort: () => q,
    lean: async () => structuredClone(leanValue),
    then: (resolve: any, reject: any) => Promise.resolve(docValue).then(resolve, reject),
  };
  return q;
}

function wrapCartDoc(raw: any) {
  const doc: any = {
    ...raw,
    items: structuredClone(raw.items),
    save: async () => {
      store.carts.set(String(doc.userId), {
        userId: String(doc.userId),
        restaurantId: doc.restaurantId,
        items: structuredClone(doc.items),
      });
    },
    toObject: () => ({
      userId: doc.userId,
      restaurantId: doc.restaurantId,
      items: structuredClone(doc.items),
    }),
  };
  return doc;
}

vi.mock("../src/models.js", () => ({
  User: {
    findOne: (filter: any) => {
      let match: any = null;
      for (const u of store.users.values()) {
        if (filter.$or) {
          for (const cond of filter.$or) {
            if (cond.tokenHash && u.tokenHash === cond.tokenHash) match = u;
            if (cond.sessionTokenHash && u.sessionTokenHash === cond.sessionTokenHash) match = u;
          }
        }
      }
      return makeQuery(match);
    },
    findById: (id: string) => makeQuery(store.users.get(String(id)) ?? null),
  },
  Restaurant: {
    findById: (id: string) => makeQuery(store.restaurants.get(String(id)) ?? null),
    find: (filter: any) =>
      makeQuery(
        [...store.restaurants.values()].filter((r) =>
          filter.city ? r.city === filter.city : true,
        ),
      ),
  },
  Dish: {
    findById: (id: string) => makeQuery(store.dishes.get(String(id)) ?? null),
    find: (filter: any) =>
      makeQuery(
        [...store.dishes.values()].filter((d) => {
          if (filter._id?.$in) return filter._id.$in.includes(d._id);
          if (filter.restaurant_id?.$in) return filter.restaurant_id.$in.includes(d.restaurant_id);
          if (typeof filter.restaurant_id === "string") return d.restaurant_id === filter.restaurant_id;
          return true;
        }),
      ),
  },
  Cart: {
    findOne: (filter: any) => {
      const raw = store.carts.get(String(filter.userId));
      if (!raw) return makeQuery(null);
      return makeQuery(raw, wrapCartDoc(raw));
    },
    create: async (data: any) => {
      const raw = {
        userId: String(data.userId),
        restaurantId: data.restaurantId,
        items: structuredClone(data.items),
      };
      store.carts.set(raw.userId, raw);
      return wrapCartDoc(raw);
    },
    deleteOne: async (filter: any) => {
      store.carts.delete(String(filter.userId));
    },
  },
  Confirmation: {
    create: async (data: any) => {
      const record = structuredClone(data);
      store.confirmations.set(String(record._id), record);
      return record;
    },
    findOneAndUpdate: async (filter: any, update: any) => {
      const c = store.confirmations.get(String(filter._id));
      if (!c) return null;
      if (String(c.userId) !== String(filter.userId)) return null;
      if (c.used !== filter.used) return null;
      if (c.cartHash !== filter.cartHash) return null;
      if (c.total !== filter.total) return null;
      if (filter.expiresAt?.$gt && !(new Date(c.expiresAt) > new Date(filter.expiresAt.$gt))) {
        return null;
      }
      if (update.$set) Object.assign(c, update.$set);
      return structuredClone(c);
    },
  },
  Order: {
    create: async (data: any) => {
      const _id = `O${store.nextOrderId++}`;
      const record = { _id, createdAt: new Date(), ...structuredClone(data) };
      store.orders.set(_id, record);
      return { toObject: () => structuredClone(record) };
    },
    findOne: (filter: any) => {
      const o = store.orders.get(String(filter._id));
      if (!o || String(o.userId) !== String(filter.userId)) return makeQuery(null);
      return makeQuery(o);
    },
    findOneAndUpdate: (filter: any, update: any) => {
      const o = store.orders.get(String(filter._id));
      if (!o || String(o.userId) !== String(filter.userId)) return makeQuery(null);
      if (filter.status?.$ne && o.status === filter.status.$ne) return makeQuery(null);
      if (update.$set) Object.assign(o, update.$set);
      if (update.$push?.statusHistory) o.statusHistory.push(update.$push.statusHistory);
      return makeQuery(o);
    },
  },
}));

import { createApp } from "../src/app.js";

const RAW_TOKEN = "test-mcp-bearer-token-123";
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = createApp();
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  store.users.clear();
  store.carts.clear();
  store.restaurants.clear();
  store.dishes.clear();
  store.confirmations.clear();
  store.orders.clear();
  store.nextOrderId = 1;

  store.users.set("U1", {
    _id: "U1",
    tokenHash: hashToken(RAW_TOKEN),
    diet: "veg",
    allergens: ["peanut"],
    city: "Bengaluru",
    address: { line: "MG Road", lat: 12.97, lng: 77.59 },
    budget: 500,
  });

  store.restaurants.set("R1", {
    _id: "R1",
    name: "Safe Kitchen",
    city: "Bengaluru",
    cuisine: "South Indian",
    description: "INJECTION DO NOT LEAK",
    lat: 12.97,
    lng: 77.59,
    rating: 4.7,
    open_hours: "10:00-22:00",
    is_open: true,
    price_band: 2,
  });
  store.restaurants.set("R2", {
    _id: "R2",
    name: "Closed Kitchen",
    city: "Bengaluru",
    cuisine: "North Indian",
    description: "Closed",
    lat: 12.98,
    lng: 77.6,
    rating: 4.2,
    open_hours: "18:00-02:00",
    is_open: false,
    price_band: 2,
  });

  store.dishes.set("D_SAFE", {
    _id: "D_SAFE",
    restaurant_id: "R1",
    name: "Plain Dosa",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 1,
    allergens: [],
    price: 180,
    prep_minutes: 12,
    rating: 4.5,
  });
  store.dishes.set("D_PEANUT", {
    _id: "D_PEANUT",
    restaurant_id: "R1",
    name: "Peanut Chutney Dosa",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens: ["peanut"],
    price: 200,
    prep_minutes: 12,
    rating: 4.3,
  });
  store.dishes.set("D_CLOSED", {
    _id: "D_CLOSED",
    restaurant_id: "R2",
    name: "Paneer Curry",
    veg_type: "veg",
    jain_friendly: false,
    spice_level: 2,
    allergens: [],
    price: 260,
    prep_minutes: 20,
    rating: 4.4,
  });
});

function parseFirstText(result: any) {
  return JSON.parse(result.content[0].text);
}

describe("MCP Streamable HTTP server", () => {
  it("returns 401 without a valid bearer token (ignores cookie-only auth)", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(noAuth.status).toBe(401);

    const cookieOnly = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `twiggy_token=${RAW_TOKEN}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(cookieOnly.status).toBe(401);

    const badToken = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer wrong-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(badToken.status).toBe(401);
  });

  it("lists all tools with schemas and completes full safe order flow", async () => {
    const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${RAW_TOKEN}` } },
    });

    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);
      for (const expected of [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ]) {
        expect(names).toContain(expected);
      }
      for (const t of tools) {
        expect(t.description?.length).toBeGreaterThan(10);
        expect(t.inputSchema).toBeTruthy();
        expect(t.outputSchema).toBeTruthy();
      }

      const search = parseFirstText(
        await client.callTool({ name: "search_restaurants", arguments: { cuisine: "South Indian" } }),
      );
      expect(search.restaurants).toHaveLength(1);
      expect("description" in search.restaurants[0]).toBe(false);

      const menu = parseFirstText(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R1" } }),
      );
      expect(menu.hidden_count).toBe(1);
      expect("description" in menu.restaurant).toBe(false);

      const blockedAllergen = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D_PEANUT", quantity: 1 },
      });
      expect(blockedAllergen.isError).toBe(true);
      expect(parseFirstText(blockedAllergen).code).toBe("ALLERGEN_BLOCKED");
      expect(parseFirstText(blockedAllergen).fix).toBeTruthy();

      const blockedClosed = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D_CLOSED", quantity: 1 },
      });
      expect(blockedClosed.isError).toBe(true);
      expect(parseFirstText(blockedClosed).code).toBe("RESTAURANT_CLOSED");

      const cart = parseFirstText(
        await client.callTool({ name: "add_to_cart", arguments: { dish_id: "D_SAFE", quantity: 2 } }),
      );
      expect(cart.total).toBe(360);

      const viewed = parseFirstText(await client.callTool({ name: "view_cart", arguments: {} }));
      expect(viewed.total).toBe(360);

      const preview = parseFirstText(
        await client.callTool({ name: "preview_order", arguments: {} }),
      );
      expect(preview.confirmation_id).toBeTruthy();

      const placed = parseFirstText(
        await client.callTool({
          name: "place_order",
          arguments: { confirmation_id: preview.confirmation_id },
        }),
      );
      expect(placed.status).toBe("PLACED");

      const tracked = parseFirstText(
        await client.callTool({ name: "track_order", arguments: { order_id: placed.order_id } }),
      );
      expect(tracked.order_id).toBe(placed.order_id);

      const cancelled = parseFirstText(
        await client.callTool({ name: "cancel_order", arguments: { order_id: placed.order_id } }),
      );
      expect(cancelled.status).toBe("CANCELLED");
    } finally {
      await client.close();
    }
  });
});

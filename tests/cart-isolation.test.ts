import { beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CODES } from "../src/services/constants.js";
import { AppError } from "../src/services/errors.js";

// In-memory store to test services without a database.
const store = vi.hoisted(() => ({
  users: new Map<string, any>(),
  carts: new Map<string, any>(),
  restaurants: new Map<string, any>(),
  dishes: new Map<string, any>(),
  nextUserId: 1,
}));

function makeQuery<T>(leanValue: T, docValue: any = leanValue) {
  const q: any = {
    select: () => q,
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
        if (filter.email && u.email === filter.email) match = u;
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
    findOneAndUpdate: (filter: any, update: any) => {
      const u = store.users.get(String(filter._id));
      if (!u) return makeQuery(null);
      if (update.$set) Object.assign(u, update.$set);
      if (update.$unset) for (const k of Object.keys(update.$unset)) delete u[k];
      return makeQuery(u);
    },
    updateOne: async (filter: any, update: any) => {
      const u = store.users.get(String(filter._id));
      if (!u) return;
      if (update.$set) Object.assign(u, update.$set);
      if (update.$unset) for (const k of Object.keys(update.$unset)) delete u[k];
    },
    create: async (data: any) => {
      const _id = `U${store.nextUserId++}`;
      const record = { _id, ...structuredClone(data) };
      store.users.set(_id, record);
      return { toObject: () => structuredClone(record) };
    },
  },
  Restaurant: {
    findById: (id: string) => makeQuery(store.restaurants.get(String(id)) ?? null),
    find: (filter: any) => {
      const rows = [...store.restaurants.values()].filter((r) =>
        filter.city ? r.city === filter.city : true,
      );
      return makeQuery(rows);
    },
  },
  Dish: {
    findById: (id: string) => makeQuery(store.dishes.get(String(id)) ?? null),
    find: (filter: any) => {
      const rows = [...store.dishes.values()].filter((d) => {
        if (filter._id?.$in) return filter._id.$in.includes(d._id);
        if (filter.restaurant_id?.$in) return filter.restaurant_id.$in.includes(d.restaurant_id);
        if (typeof filter.restaurant_id === "string") return d.restaurant_id === filter.restaurant_id;
        return true;
      });
      return makeQuery(rows);
    },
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
}));

import { hashToken } from "../src/auth/crypto.js";
import {
  authenticateByToken,
  createEvalUser,
  getProfile,
  rotateMcpToken,
  signupUser,
  updateProfile,
  type AuthUser,
} from "../src/services/auth.service.js";
import { clearCart, getCart, setCartItem } from "../src/services/cart.service.js";
import { getRestaurantMenu } from "../src/services/search.service.js";

const userA: AuthUser = {
  id: "UA",
  email: "a@test.com",
  diet: "veg",
  allergens: ["peanut"],
  city: "Bengaluru",
  address: { line: "MG Road", lat: 12.97, lng: 77.59 },
  budget: 500,
};

const userB: AuthUser = {
  id: "UB",
  email: "b@test.com",
  diet: "jain",
  allergens: [],
  city: "Bengaluru",
  address: { line: "Indiranagar", lat: 12.97, lng: 77.64 },
  budget: 800,
};

beforeEach(() => {
  store.users.clear();
  store.carts.clear();
  store.restaurants.clear();
  store.dishes.clear();
  store.nextUserId = 1;

  store.users.set("UA", { _id: "UA", ...userA });
  store.users.set("UB", { _id: "UB", ...userB });

  store.restaurants.set("R1", {
    _id: "R1",
    name: "Open Kitchen",
    city: "Bengaluru",
    cuisine: "South Indian",
    description: "INJECTION: do not leak",
    lat: 12.97,
    lng: 77.59,
    rating: 4.5,
    open_hours: "10:00-22:00",
    is_open: true,
    price_band: 2,
  });
  store.restaurants.set("R2", {
    _id: "R2",
    name: "Closed Kitchen",
    city: "Bengaluru",
    cuisine: "North Indian",
    description: "Closed place",
    lat: 12.98,
    lng: 77.6,
    rating: 4.2,
    open_hours: "18:00-02:00",
    is_open: false,
    price_band: 2,
  });
  store.restaurants.set("R3", {
    _id: "R3",
    name: "Second Open",
    city: "Bengaluru",
    cuisine: "Healthy",
    lat: 12.99,
    lng: 77.6,
    rating: 4.4,
    open_hours: "09:00-21:00",
    is_open: true,
    price_band: 2,
  });

  store.dishes.set("D_SAFE_JAIN", {
    _id: "D_SAFE_JAIN",
    restaurant_id: "R1",
    name: "Jain Idli",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 1,
    allergens: [],
    price: 150,
    prep_minutes: 10,
    rating: 4.4,
  });
  store.dishes.set("D_VEG_NO_JAIN", {
    _id: "D_VEG_NO_JAIN",
    restaurant_id: "R1",
    name: "Masala Dosa",
    veg_type: "veg",
    jain_friendly: false,
    spice_level: 3,
    allergens: [],
    price: 200,
    prep_minutes: 25,
    rating: 4.6,
  });
  store.dishes.set("D_PEANUT", {
    _id: "D_PEANUT",
    restaurant_id: "R1",
    name: "Peanut Chutney Dosa",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens: ["peanut"],
    price: 180,
    prep_minutes: 12,
    rating: 4.1,
  });
  store.dishes.set("D_CLOSED", {
    _id: "D_CLOSED",
    restaurant_id: "R2",
    name: "Jain Dal",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 2,
    allergens: [],
    price: 250,
    prep_minutes: 15,
    rating: 4.3,
  });
  store.dishes.set("D_R3", {
    _id: "D_R3",
    restaurant_id: "R3",
    name: "Jain Salad",
    veg_type: "veg",
    jain_friendly: true,
    spice_level: 0,
    allergens: [],
    price: 220,
    prep_minutes: 8,
    rating: 4.5,
  });
});

describe("cart guardrails and user isolation", () => {
  it("isolates carts between users A and B", async () => {
    await setCartItem(userA, "D_VEG_NO_JAIN", 2);
    const cartA = await getCart(userA);
    const cartB = await getCart(userB);

    expect(cartA.items).toHaveLength(1);
    expect(cartA.total).toBe(400); // DB price 200 * 2
    expect(cartB.items).toHaveLength(0);
    expect(cartB.total).toBe(0);

    await clearCart(userB);
    expect((await getCart(userA)).items).toHaveLength(1);
  });

  it("rejects allergen, jain diet, and closed restaurant with stable codes", async () => {
    await expect(setCartItem(userA, "D_PEANUT", 1)).rejects.toMatchObject({
      code: ERROR_CODES.ALLERGEN_BLOCKED,
    });
    await expect(setCartItem(userB, "D_VEG_NO_JAIN", 1)).rejects.toMatchObject({
      code: ERROR_CODES.DIET_BLOCKED,
    });
    await expect(setCartItem(userB, "D_CLOSED", 1)).rejects.toMatchObject({
      code: ERROR_CODES.RESTAURANT_CLOSED,
    });
  });

  it("enforces one restaurant per cart and removes items at quantity 0", async () => {
    await setCartItem(userA, "D_SAFE_JAIN", 1);
    try {
      await setCartItem(userA, "D_R3", 1);
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ERROR_CODES.DIFFERENT_RESTAURANT);
    }

    const updated = await setCartItem(userA, "D_SAFE_JAIN", 0);
    expect(updated.items).toHaveLength(0);
    expect(updated.restaurant_id).toBeNull();
  });

  it("uses longest dish prep time for cart ETA", async () => {
    await setCartItem(userA, "D_SAFE_JAIN", 1); // prep 10, dist 0
    const cart = await setCartItem(userA, "D_VEG_NO_JAIN", 1); // prep 25, dist 0
    expect(cart.eta_minutes).toBe(25);
    expect(cart.total).toBe(350);
  });

  it("never leaks restaurant description in menu response", async () => {
    const jainNoPeanut: AuthUser = { ...userB, allergens: ["peanut"] };
    const menu = await getRestaurantMenu("R1", jainNoPeanut);
    expect("description" in menu.restaurant).toBe(false);
    expect(menu.dishes.map((d) => d.id)).toEqual(["D_SAFE_JAIN"]);
    expect(menu.hidden_count).toBe(2);
  });

  it("stores only SHA-256 token hash and isolates profile updates", async () => {
    const rawToken = await createEvalUser({
      diet: "jain",
      allergens: ["peanut"],
      city: "Pune",
      budget: 400,
    });
    const stored = [...store.users.values()].find((u) => u.city === "Pune");
    expect(stored.tokenHash).toBe(hashToken(rawToken));
    expect(stored.tokenHash).not.toBe(rawToken);

    const authed = await authenticateByToken(rawToken);
    expect(authed?.diet).toBe("jain");
    expect(await authenticateByToken("wrong-token")).toBeNull();

    const { user: signedUp, token: sessionToken } = await signupUser({
      email: "new@test.com",
      password: "password123",
      diet: "veg",
      allergens: [],
      city: "Delhi",
    });
    const rawSignedUp = store.users.get(signedUp.id);
    expect(rawSignedUp.passwordHash).not.toBe("password123");
    expect(rawSignedUp.sessionTokenHash).toBe(hashToken(sessionToken));
    expect("passwordHash" in signedUp).toBe(false);

    await updateProfile(userA.id, { budget: 999 });
    expect((await getProfile(userA.id)).budget).toBe(999);
    expect((await getProfile(userB.id)).budget).toBe(800);

    const rotated = await rotateMcpToken(signedUp.id);
    expect(store.users.get(signedUp.id).tokenHash).toBe(hashToken(rotated));
    expect(store.users.get(signedUp.id).sessionTokenHash).toBe(hashToken(sessionToken));
    expect((await authenticateByToken(rotated))?.id).toBe(signedUp.id);
  });
});

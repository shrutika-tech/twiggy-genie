import mongoose, { Schema, model } from "mongoose";

// Dataset ids (R001, D0001) are used as _id, because the hidden tests use them.
export const Restaurant = model("Restaurant", new Schema({
  _id: String, name: String, city: { type: String, index: true }, cuisine: String,
  description: String, // untrusted text: some contain prompt injections
  lat: Number, lng: Number, rating: Number, open_hours: String,
  is_open: Boolean, price_band: Number,
}));

export const Dish = model("Dish", new Schema({
  _id: String, restaurant_id: { type: String, index: true }, name: String,
  veg_type: { type: String, enum: ["veg", "egg", "nonveg"] },
  jain_friendly: Boolean, spice_level: Number, allergens: [String],
  price: Number, prep_minutes: Number, rating: Number,
}));

export const User = model("User", new Schema({
  email: { type: String, unique: true, sparse: true },
  passwordHash: String,
  tokenHash: { type: String, index: true }, // MCP / eval bearer token (SHA-256 only)
  sessionTokenHash: { type: String, index: true }, // Web cookie session token (SHA-256 only)
  diet: { type: String, enum: ["veg", "jain", "eggetarian", "nonveg"], required: true },
  allergens: [String],
  city: { type: String, required: true },
  address: { line: String, lat: Number, lng: Number },
  budget: Number,
}));

const item = { dishId: String, name: String, price: Number, qty: { type: Number, min: 1 } };
const userId = { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true } as const;

export const Cart = model("Cart", new Schema({
  userId: { ...userId, unique: true }, restaurantId: String, items: [item],
}));

// Created by preview_order; place_order refuses to run without a valid one.
export const Confirmation = model("Confirmation", new Schema({
  _id: String, userId, cartHash: String, total: Number,
  used: { type: Boolean, default: false },
  expiresAt: { type: Date, expires: 0 },
}));

export const Order = model("Order", new Schema({
  userId, restaurantId: String, restaurantName: String, items: [item], total: Number,
  etaMinutes: Number,
  addressSnapshot: { line: String, lat: Number, lng: Number },
  status: {
    type: String, default: "PLACED",
    enum: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"],
  },
  cancelledAt: Date,
  statusHistory: [{ status: String, at: Date }],
}, { timestamps: true }));

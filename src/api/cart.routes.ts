import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import { cartItemInputSchema, clearCart, getCart, setCartItem } from "../services/cart.service.js";

export const cartRouter = Router();

cartRouter.use(requireAuth);

cartRouter.get("/", async (req, res) => {
  const cart = await getCart(req.user!);
  res.json(cart);
});

cartRouter.post("/items", async (req, res) => {
  const { dishId, quantity } = cartItemInputSchema.parse(req.body);
  const cart = await setCartItem(req.user!, dishId, quantity);
  res.json(cart);
});

cartRouter.delete("/", async (req, res) => {
  const cart = await clearCart(req.user!);
  res.json(cart);
});

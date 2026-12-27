import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  placeOrderSchema,
  previewOrder,
  previewOrderSchema,
  trackOrder,
} from "../services/orders.service.js";

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.post("/preview", async (req, res) => {
  const options = previewOrderSchema.parse(req.body ?? {});
  const preview = await previewOrder(req.user!, options);
  res.json(preview);
});

ordersRouter.post("/", async (req, res) => {
  const { confirmation_id } = placeOrderSchema.parse(req.body);
  const order = await placeOrder(req.user!, confirmation_id);
  res.status(201).json(order);
});

ordersRouter.get("/", async (req, res) => {
  const orders = await listOrders(req.user!);
  res.json({ orders });
});

ordersRouter.get("/:id", async (req, res) => {
  const order = await trackOrder(req.user!, String(req.params.id));
  res.json(order);
});

ordersRouter.post("/:id/cancel", async (req, res) => {
  const order = await cancelOrder(req.user!, String(req.params.id));
  res.json(order);
});

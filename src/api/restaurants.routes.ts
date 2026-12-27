import { Router } from "express";
import { requireAuth } from "../auth/middleware.js";
import {
  getRestaurantMenu,
  searchQuerySchema,
  searchRestaurants,
} from "../services/search.service.js";

export const restaurantsRouter = Router();

restaurantsRouter.use(requireAuth);

restaurantsRouter.get("/search", async (req, res) => {
  const filters = searchQuerySchema.parse(req.query);
  const result = await searchRestaurants(req.user!, filters);
  res.json(result);
});

restaurantsRouter.get("/:id/menu", async (req, res) => {
  const restaurantId = String(req.params.id);
  const result = await getRestaurantMenu(restaurantId, req.user!);
  res.json(result);
});

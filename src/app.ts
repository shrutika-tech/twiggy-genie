import { existsSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import mongoose from "mongoose";
import { ZodError } from "zod";
import { authRouter } from "./auth/routes.js";
import { restaurantsRouter } from "./api/restaurants.routes.js";
import { cartRouter } from "./api/cart.routes.js";
import { ordersRouter } from "./api/orders.routes.js";
import { mcpRouter } from "./mcp/server.js";
import { chatRouter } from "./agent/routes.js";
import { ERROR_CODES } from "./services/constants.js";
import { AppError } from "./services/errors.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);

  app.use(express.json());
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    res.json({ ok: true, db: mongoose.connection.readyState === 1 });
  });

  app.use("/api", authRouter);
  app.use("/api/restaurants", restaurantsRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api/orders", ordersRouter);
  app.use("/mcp", mcpRouter);
  app.use("/api/chat", chatRouter);

  const webDist = path.resolve(process.cwd(), "web", "dist");
  const webIndex = path.join(webDist, "index.html");
  if (existsSync(webIndex)) {
    app.use(express.static(webDist));
    app.get("/{*splat}", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/mcp") || req.path === "/health") {
        next();
        return;
      }
      res.sendFile(webIndex);
    });
  }

  app.use((_req, _res, next) => {
    next(new AppError(404, ERROR_CODES.NOT_FOUND, "Route not found."));
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof ZodError) {
      const details = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
      res.status(400).json({ error: { code: ERROR_CODES.VALIDATION_ERROR, message: details } });
      return;
    }
    console.error("Unhandled error:", err);
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Internal server error." } });
  });

  return app;
}

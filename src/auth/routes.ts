import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import {
  createEvalUser,
  evalTokenSchema,
  getProfile,
  loginSchema,
  loginUser,
  logoutUser,
  rotateMcpToken,
  signupSchema,
  signupUser,
  updateProfile,
  updateProfileSchema,
} from "../services/auth.service.js";
import { clearAuthCookie, requireAuth, setAuthCookie } from "./middleware.js";

export const authRouter = Router();

const evalTokenLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
});

authRouter.post("/auth/signup", async (req, res) => {
  const input = signupSchema.parse(req.body);
  const { user, token } = await signupUser(input);
  setAuthCookie(res, token);
  res.status(201).json({ user });
});

authRouter.post("/auth/login", async (req, res) => {
  const input = loginSchema.parse(req.body);
  const { user, token } = await loginUser(input);
  setAuthCookie(res, token);
  res.json({ user });
});

authRouter.post("/auth/logout", requireAuth, async (req, res) => {
  await logoutUser(req.user!.id);
  clearAuthCookie(res);
  res.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (req, res) => {
  const user = await getProfile(req.user!.id);
  res.json({ user });
});

authRouter.put("/me", requireAuth, async (req, res) => {
  const input = updateProfileSchema.parse(req.body);
  const user = await updateProfile(req.user!.id, input);
  res.json({ user });
});

authRouter.post("/me/token", requireAuth, async (req, res) => {
  const token = await rotateMcpToken(req.user!.id);
  res.status(201).json({ token });
});

authRouter.post("/eval/token", evalTokenLimiter, async (req, res) => {
  const input = evalTokenSchema.parse(req.body);
  const token = await createEvalUser(input);
  res.status(201).json({ token });
});

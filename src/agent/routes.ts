import { Router } from "express";
import type { ModelMessage } from "ai";
import { z } from "zod";
import { extractToken, requireAuth } from "../auth/middleware.js";
import { getCart } from "../services/cart.service.js";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";
import { placeOrder } from "../services/orders.service.js";
import { runGenieChat, type PendingPreview } from "./genie.js";

interface ChatMessageView {
  role: "user" | "assistant";
  content: string;
  tool_trace?: unknown[];
}

interface ConversationState {
  history: ModelMessage[];
  messages: ChatMessageView[];
  pendingPreview: PendingPreview | null;
}

const conversations = new Map<string, ConversationState>();
const MAX_HISTORY_MESSAGES = 20;

const chatBodySchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

const confirmBodySchema = z.object({
  confirmation_id: z.string().trim().min(1).max(128).optional(),
});

function getState(userId: string): ConversationState {
  let state = conversations.get(userId);
  if (!state) {
    state = { history: [], messages: [], pendingPreview: null };
    conversations.set(userId, state);
  }
  return state;
}

export const chatRouter = Router();

chatRouter.use(requireAuth);

chatRouter.get("/", async (req, res) => {
  const user = req.user!;
  const state = getState(user.id);
  const cart = await getCart(user);
  res.json({
    messages: state.messages,
    pending_preview: state.pendingPreview,
    cart,
  });
});

chatRouter.delete("/", async (req, res) => {
  conversations.delete(req.user!.id);
  res.json({ ok: true, messages: [], pending_preview: null });
});

chatRouter.post("/", async (req, res) => {
  const user = req.user!;
  const token = extractToken(req);
  if (!token) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, "Authentication required.");
  }

  const { message } = chatBodySchema.parse(req.body);
  const state = getState(user.id);

  const output = await runGenieChat({
    user,
    token,
    history: state.history,
    userMessage: message,
    pendingPreview: state.pendingPreview,
  });

  state.history.push(
    { role: "user", content: message },
    { role: "assistant", content: output.reply },
  );
  if (state.history.length > MAX_HISTORY_MESSAGES) {
    state.history = state.history.slice(-MAX_HISTORY_MESSAGES);
  }
  state.messages.push(
    { role: "user", content: message },
    { role: "assistant", content: output.reply, tool_trace: output.tool_trace },
  );
  state.pendingPreview = output.pending_preview;

  const cart = output.cart ?? (await getCart(user));
  res.json({ ...output, cart });
});

// Explicit "Place order" button action from the UI (bypasses LLM phrasing, enforces confirmation_id).
chatRouter.post("/confirm", async (req, res) => {
  const user = req.user!;
  const { confirmation_id } = confirmBodySchema.parse(req.body ?? {});
  const state = getState(user.id);
  const targetId = confirmation_id ?? state.pendingPreview?.confirmation_id;

  if (!targetId) {
    throw new AppError(
      400,
      ERROR_CODES.CONFIRMATION_INVALID,
      "No pending preview to confirm. Preview your order first.",
    );
  }

  const order = await placeOrder(user, targetId);
  state.pendingPreview = null;
  const note = `Order placed (${order.order_id}) — ₹${order.total}, status: ${order.status}.`;
  state.history.push({ role: "assistant", content: note });
  state.messages.push({ role: "assistant", content: note });

  const cart = await getCart(user);
  res.status(201).json({ order, cart });
});

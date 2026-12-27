import { generateText, stepCountIs, tool, type ModelMessage } from "ai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import type { AuthUser } from "../services/auth.service.js";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";
import { isExplicitYes } from "./approval.js";
import { resolveLanguageModel } from "./model.js";
import { buildSystemPrompt } from "./prompt.js";

export interface ToolTraceEntry {
  name: string;
  args: Record<string, unknown>;
  duration_ms: number;
  ok: boolean;
  error_code?: string;
}

export interface PendingPreview {
  needs_high_value_approval: boolean;
  confirmation_id: string | null;
  expires_at: string | null;
  summary: Record<string, unknown>;
  warnings: string[];
}

export interface GenieChatInput {
  user: AuthUser;
  token: string;
  history: ModelMessage[];
  userMessage: string;
  pendingPreview: PendingPreview | null;
  mcpUrl?: string;
}

export interface GenieChatOutput {
  reply: string;
  tool_trace: ToolTraceEntry[];
  pending_preview: PendingPreview | null;
  cart: Record<string, unknown> | null;
  last_order: Record<string, unknown> | null;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
  };
}

const MAX_TOOL_STEPS = 8;
const LLM_TIMEOUT_MS = 45_000;

// Some models (e.g. Groq openai/gpt-oss-120b) emit null for unset optional fields.
function stripNullish(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

// Compact verbose MCP payloads before sending back to the LLM to cut token usage
// and prevent free-tier TPM rate limits / timeouts. Full data is preserved in state.
function compactForModel(toolName: string, data: Record<string, unknown>): Record<string, unknown> {
  if (toolName === "search_restaurants" && Array.isArray(data.restaurants)) {
    const list = data.restaurants as Record<string, unknown>[];
    const prioritized = [...list.filter((r) => r.is_open), ...list.filter((r) => !r.is_open)].slice(0, 5);
    return {
      total: data.total,
      restaurants: prioritized.map((r) => ({
        id: r.id,
        name: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
        eta: r.eta_minutes,
        min_price: r.min_price,
        safe: r.safe_dish_count,
        open: r.is_open,
      })),
    };
  }
  if (toolName === "get_menu" && Array.isArray(data.dishes)) {
    const rest = (data.restaurant ?? {}) as Record<string, unknown>;
    const dishes = (data.dishes as Record<string, unknown>[]).slice(0, 12);
    return {
      restaurant: { id: rest.id, name: rest.name, open: rest.is_open },
      hidden_count: data.hidden_count,
      dishes: dishes.map((d) => ({
        id: d.id,
        name: d.name,
        veg: d.veg_type,
        jain: d.jain_friendly,
        spice: d.spice_level,
        price: d.price,
        prep: d.prep_minutes,
      })),
    };
  }
  return data;
}

function parseToolPayload(result: unknown): { isError: boolean; data: Record<string, unknown> } {
  const res = result as {
    isError?: boolean;
    content?: { type: string; text?: string }[];
  };
  const text = res.content?.find((c) => c.type === "text")?.text ?? "{}";
  try {
    return { isError: Boolean(res.isError), data: JSON.parse(text) as Record<string, unknown> };
  } catch {
    return { isError: Boolean(res.isError), data: { text } };
  }
}

export function classifyLlmError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : "";
  if (name === "AbortError" || name === "TimeoutError" || /timeout|timed out/i.test(msg)) {
    return new AppError(
      504,
      ERROR_CODES.LLM_TIMEOUT,
      "Genie took too long to reply. Please try again.",
    );
  }
  if (/429|rate.?limit|quota|resource.?exhausted/i.test(msg)) {
    return new AppError(
      429,
      ERROR_CODES.LLM_RATE_LIMITED,
      "Genie is temporarily busy (rate limit hit). Please wait a moment and try again.",
    );
  }
  return new AppError(502, ERROR_CODES.VALIDATION_ERROR, `Genie error: ${msg}`);
}

export async function runGenieChat(input: GenieChatInput): Promise<GenieChatOutput> {
  const { model, modelName } = resolveLanguageModel();
  const mcpUrl = input.mcpUrl ?? `http://127.0.0.1:${process.env.PORT ?? 3000}/mcp`;

  const client = new Client({ name: "twiggy-genie-agent", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers: { Authorization: `Bearer ${input.token}` } },
  });

  const toolTrace: ToolTraceEntry[] = [];
  let pendingPreview: PendingPreview | null = input.pendingPreview;
  let cart: Record<string, unknown> | null = null;
  let lastOrder: Record<string, unknown> | null = null;

  const userSaidYes = isExplicitYes(input.userMessage);
  const approvedConfirmationId =
    userSaidYes && input.pendingPreview?.confirmation_id
      ? input.pendingPreview.confirmation_id
      : null;
  const approvedHighValue =
    userSaidYes && Boolean(input.pendingPreview?.needs_high_value_approval);

  const callMcp = async (name: string, args: Record<string, unknown>) => {
    const cleanArgs = stripNullish(args);
    const start = Date.now();
    try {
      const raw = await client.callTool({ name, arguments: cleanArgs });
      const parsed = parseToolPayload(raw);
      toolTrace.push({
        name,
        args: cleanArgs,
        duration_ms: Date.now() - start,
        ok: !parsed.isError,
        ...(parsed.isError && typeof parsed.data.code === "string"
          ? { error_code: parsed.data.code }
          : {}),
      });
      if (!parsed.isError) {
        if (name === "add_to_cart" || name === "view_cart" || name === "clear_cart") {
          cart = parsed.data;
          if (name === "add_to_cart" || name === "clear_cart") pendingPreview = null;
        }
        if (name === "preview_order") {
          pendingPreview = parsed.data as unknown as PendingPreview;
        }
        if (name === "place_order") {
          lastOrder = parsed.data;
          pendingPreview = null;
          cart = { restaurant_id: null, restaurant_name: null, is_open: null, items: [], total: 0, eta_minutes: null };
        }
        if (name === "track_order" || name === "cancel_order") {
          lastOrder = parsed.data;
        }
      }
      return parsed.isError ? { error: parsed.data } : compactForModel(name, parsed.data);
    } catch (err) {
      toolTrace.push({
        name,
        args,
        duration_ms: Date.now() - start,
        ok: false,
        error_code: "MCP_CALL_FAILED",
      });
      return { error: { code: "MCP_CALL_FAILED", message: err instanceof Error ? err.message : String(err) } };
    }
  };

  const blockedApproval = (name: string, args: Record<string, unknown>, message: string) => {
    toolTrace.push({
      name,
      args,
      duration_ms: 0,
      ok: false,
      error_code: ERROR_CODES.APPROVAL_REQUIRED,
    });
    return { error: { code: ERROR_CODES.APPROVAL_REQUIRED, message } };
  };

  const tools = {
    search_restaurants: tool({
      description: "Search safe restaurants in the user's city filtered by diet and allergens.",
      inputSchema: z.object({
        cuisine: z.string().nullish(),
        veg: z.boolean().nullish(),
        max_price: z.number().positive().nullish(),
        min_rating: z.number().min(0).max(5).nullish(),
        max_eta: z.number().positive().nullish(),
        spice_level: z.number().int().min(0).max(5).nullish(),
        text: z.string().nullish(),
      }),
      execute: (args) => callMcp("search_restaurants", args),
    }),
    get_menu: tool({
      description: "Get safe dishes for a restaurant and how many dishes were hidden.",
      inputSchema: z.object({ restaurant_id: z.string().min(1) }),
      execute: (args) => callMcp("get_menu", args),
    }),
    add_to_cart: tool({
      description: "Set dish quantity in cart (0 removes).",
      inputSchema: z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(0).max(50),
      }),
      execute: (args) => callMcp("add_to_cart", args),
    }),
    view_cart: tool({
      description: "View the user's current cart, total, and ETA.",
      inputSchema: z.object({}),
      execute: (args) => callMcp("view_cart", args),
    }),
    clear_cart: tool({
      description: "Clear all items from the user's cart.",
      inputSchema: z.object({}),
      execute: (args) => callMcp("clear_cart", args),
    }),
    preview_order: tool({
      description: "Validate the cart and generate a 5-minute confirmation_id.",
      inputSchema: z.object({
        max_total: z.number().positive().nullish(),
        approve_high_value: z.boolean().nullish(),
      }),
      execute: (args) => {
        if (args.approve_high_value && !approvedHighValue) {
          return Promise.resolve(
            blockedApproval(
              "preview_order",
              stripNullish(args),
              "Orders over ₹2,000 require explicit user approval before setting approve_high_value: true.",
            ),
          );
        }
        return callMcp("preview_order", args);
      },
    }),
    place_order: tool({
      description: "Place the order after explicit user confirmation of the preview slip.",
      inputSchema: z.object({ confirmation_id: z.string().min(1) }),
      execute: (args) => {
        if (!approvedConfirmationId || args.confirmation_id !== approvedConfirmationId) {
          return Promise.resolve(
            blockedApproval(
              "place_order",
              args,
              "Cannot place order without the user's explicit yes after preview_order. Show the slip and ask to confirm.",
            ),
          );
        }
        return callMcp("place_order", args);
      },
    }),
    track_order: tool({
      description: "Track an order belonging to the user.",
      inputSchema: z.object({ order_id: z.string().min(1) }),
      execute: (args) => callMcp("track_order", args),
    }),
    cancel_order: tool({
      description: "Cancel an order while PLACED or ACCEPTED.",
      inputSchema: z.object({ order_id: z.string().min(1) }),
      execute: (args) => callMcp("cancel_order", args),
    }),
  };

  await client.connect(transport);
  try {
    const messages: ModelMessage[] = [
      ...input.history,
      { role: "user", content: input.userMessage },
    ];
    const result = await generateText({
      model,
      system: buildSystemPrompt(input.user),
      messages,
      tools,
      stopWhen: stepCountIs(MAX_TOOL_STEPS),
      maxOutputTokens: 350,
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      ...(modelName.startsWith("groq:")
        ? { providerOptions: { groq: { reasoningEffort: "low" } } }
        : {}),
    });

    const usageRaw = result.usage as {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    };
    const inputTokens = usageRaw.inputTokens ?? 0;
    const outputTokens = usageRaw.outputTokens ?? 0;

    return {
      reply: result.text || "Done! Check your order slip on the right.",
      tool_trace: toolTrace,
      pending_preview: pendingPreview,
      cart,
      last_order: lastOrder,
      model: modelName,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: usageRaw.totalTokens ?? inputTokens + outputTokens,
      },
    };
  } catch (err) {
    throw classifyLlmError(err);
  } finally {
    await client.close();
  }
}

# Architecture

## System diagram

```mermaid
flowchart LR
  Web["React 19 + Vite UI (web/dist)"] -->|"httpOnly cookie / JSON"| Express["Express 5 Server (src/app.ts)"]
  Ext["MCP Client / Inspector"] -->|"Authorization: Bearer"| Express
  Eval["evals/run.ts"] -->|"POST /api/eval/token + Bearer"| Express

  subgraph Express["Single Render Service (dist/index.js)"]
    Health["GET /health"]
    Auth["src/auth/ (signup, login, logout, me, me/token, eval/token)"]
    REST["src/api/ (restaurants, cart, orders)"]
    MCP["src/mcp/ (POST /mcp stateless Streamable HTTP)"]
    Agent["src/agent/ (Genie loop, approval.ts, model.ts, prompt.ts)"]
    Services["src/services/ (auth, search, cart, orders, guardrails, eta, simulator)"]
  end

  Auth --> Services
  REST --> Services
  MCP --> Services
  Agent -->|"MCP Client + user token"| MCP
  Agent -->|"generateText, max 8 steps"| LLM["Groq (openai/gpt-oss-120b) or Gemini"]
  Services --> DB[("MongoDB Atlas (Mongoose 9)")]
```

## Module layout

- **`src/index.ts`** — Validates `MONGODB_URI`, connects Mongoose, starts Express on `process.env.PORT ?? 3000`.
- **`src/app.ts`** — Express 5 app factory with `trust proxy = 1`, `express.json()`, `cookieParser()`, `GET /health`, routers (`/api`, `/api/restaurants`, `/api/cart`, `/api/orders`, `/mcp`, `/api/chat`), optional static SPA serving from `web/dist` (`/{*splat}`), and centralized `AppError` / `ZodError` handler.
- **`src/services/`** — Single source of truth for all rules and persistence:
  - `constants.ts` — enums (`DIETS`, `ALLERGENS`, `CITIES`, `ORDER_STAGES`), `MAX_SEARCH_RESULTS = 10`, `DELIVERY_SPEED_KMH = 20`, `HIGH_VALUE_THRESHOLD = 2000`, `CONFIRMATION_TTL_MS = 5 min`, stable `ERROR_CODES`.
  - `errors.ts` — `AppError(status, code, message)`.
  - `guardrails.ts` — pure checks: `findAllergenConflicts`, `isDishAllowedForDiet`, `checkDishAllowed`, `assertRestaurantOpen`, `assertDishAllowedForCart`.
  - `eta.ts` — pure `haversineKm`, `calcEtaMinutes` (20 km/h), `averageCoords`, `resolveOrigin` (user address or average lat/lng of city restaurants).
  - `auth.service.ts` — signup, login, logout, `authenticateByToken` (`$or: [tokenHash, sessionTokenHash]`), profile read/update, `createEvalUser`, `rotateMcpToken`.
  - `search.service.ts` — `searchRestaurants` (city from profile, always applies diet + allergens, sorts rating desc then ETA asc, caps at 10) and `getRestaurantMenu` (returns allowed dishes + `hidden_count`). Uses explicit `RESTAURANT_PUBLIC_PROJECTION` (excludes `description`) and allowlisted DTO builders (`toPublicRestaurant`, `toPublicDish`).
  - `cart.service.ts` — one cart per user (`userId`), one restaurant at a time, DB-authoritative prices, `quantity: 0` removes items (deletes cart if empty), ETA uses longest `prep_minutes`.
  - `orders.service.ts` — `previewOrder` (re-checks safety, enforces `max_total`, warns on profile budget, enforces ₹2,000 gate, saves SHA-256 `Confirmation`), `placeOrder` (re-checks safety, atomically consumes confirmation, clears cart, snapshots address), `listOrders`, `trackOrder`, `cancelOrder`.
  - `simulator.ts` — pure `deriveOrderStatus`, `deriveStatusHistory`, `canCancelStatus`.
- **`src/auth/`** — `crypto.ts` (bcryptjs cost 10, `randomBytes(32)`, SHA-256), `middleware.ts` (`extractToken`, `setAuthCookie`, `requireAuth`), `routes.ts` (rate limits `/api/eval/token` at `200 req/min`).
- **`src/api/`** — thin Express routers for `/api/restaurants`, `/api/cart`, `/api/orders`.
- **`src/mcp/`** — `server.ts` (strict bearer-only `401`, fresh `McpServer` + stateless `StreamableHTTPServerTransport` per `POST /mcp`, `405` on `GET`/`DELETE`) and `tools.ts` (9 tools with Zod `inputSchema`, `outputSchema`, descriptions, and `{ code, message, fix }` on errors).
- **`src/agent/`** — `approval.ts` (`isExplicitYes`), `prompt.ts` (`buildSystemPrompt`), `model.ts` (`resolveLanguageModel`), `genie.ts` (MCP client loop with `compactForModel`, `stripNullish`, `.nullish()` tool args, `stepCountIs(8)`, `maxOutputTokens: 350`, `maxRetries: 1`, `45s` timeout, Groq `reasoningEffort: "low"`), `routes.ts` (`GET/POST/DELETE /api/chat`, `POST /api/chat/confirm`).
- **`web/src/`** — React 19 + Vite 8 SPA styled as a neighbourhood kitchen counter (`Anek Latin`, `#FAFBF8`, `#1B1F3B`, `#1F5C3F`, `#F2B705`, `#C6362C`, tabular prices, torn-edge order slip, Indian veg/egg/non-veg marks, mobile bottom sheet).

## Data model (`src/models.ts`)

| Collection | Fields | Indexes / Constraints |
|---|---|---|
| `Restaurant` | `_id` (`String`, e.g. `R001`), `name`, `city`, `cuisine`, `description` *(untrusted)*, `lat`, `lng`, `rating`, `open_hours`, `is_open`, `price_band` | Index on `city`; `description` never returned or searched |
| `Dish` | `_id` (`String`, e.g. `D0001`), `restaurant_id`, `name`, `veg_type` (`veg \| egg \| nonveg`), `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes`, `rating` | Index on `restaurant_id`; authoritative source for prices and safety |
| `User` | `email`, `passwordHash`, `tokenHash`, `sessionTokenHash`, `diet` (`veg \| jain \| eggetarian \| nonveg`), `allergens`, `city`, `address` (`{ line, lat, lng }`), `budget` | `email` unique sparse; indexes on `tokenHash` and `sessionTokenHash` |
| `Cart` | `userId`, `restaurantId`, `items` (`[{ dishId, name, price, qty >= 1 }]`) | `userId` unique + indexed (one cart per user) |
| `Confirmation` | `_id` (random 32-hex string), `userId`, `cartHash` (SHA-256), `total`, `used` (default `false`), `expiresAt` | Index on `userId`; MongoDB TTL index `expires: 0` on `expiresAt` (5-min expiry) |
| `Order` | `userId`, `restaurantId`, `restaurantName`, `items`, `total`, `etaMinutes`, `addressSnapshot`, `status`, `cancelledAt`, `statusHistory` (`[{ status, at }]`), `timestamps` | Index on `userId`; `status` enum `PLACED \| ACCEPTED \| PREPARING \| OUT_FOR_DELIVERY \| DELIVERED \| CANCELLED` |

## Safety & isolation flow

1. **Authentication & user isolation:** Every protected REST route reads `req.user.id` from `requireAuth` (Bearer header first, then `httpOnly` cookie). `/mcp` accepts **Bearer header only** (`401` otherwise). Zod strips unknown request keys, so client-supplied `userId` or `price` values are ignored. Every cart, confirmation, and order query filters by `userId`.
2. **Untrusted text (`description`):** `RESTAURANT_PUBLIC_PROJECTION` omits `description`, DTO builders allowlist fields, and text search only checks `restaurant.name`, `restaurant.cuisine`, and allowed `dish.name`.
3. **Triple-checked dish & restaurant rules:** `guardrails.ts` checks allergens (`ALLERGEN_BLOCKED`, prioritized first), diet including strict Jain (`veg && jain_friendly`, `DIET_BLOCKED`), and closed restaurants (`RESTAURANT_CLOSED`) at **cart add**, **order preview**, and **order place**.

## Key trade-offs

1. **Closed-restaurant rule uses `is_open` only:** `is_open: false` hard-blocks cart add, preview, and place with `RESTAURANT_CLOSED`. The `open_hours` string (including overnight `18:00-02:00` venues) is displayed for information only so behaviour stays deterministic across server timezones and eval runs instead of shifting with the clock.
2. **Confirmations live in MongoDB (not memory):** `preview_order` writes a `Confirmation` document with `_id`, `userId`, SHA-256 `cartHash`, authoritative DB `total`, `used: false`, and a 5-minute TTL `expiresAt`. `place_order` consumes it in one atomic `findOneAndUpdate`. This survives server restarts and prevents replay, cross-user use, expiry bypass, and post-preview cart tampering — at the cost of one extra DB write per preview.
3. **The server enforces "yes":** Prompting the LLM alone is not trusted. In `src/agent/genie.ts`, `place_order` only forwards to `/mcp` when `isExplicitYes(userMessage)` (`src/agent/approval.ts`, English + Hinglish regexes with negation/question rejection) returns `true` for the message immediately following a `pendingPreview.confirmation_id` — and `confirmation_id` must match exactly. Likewise, `approve_high_value: true` for orders > ₹2,000 is blocked with `APPROVAL_REQUIRED` unless the user explicitly said yes after the high-value preview. The UI's **Place order** button bypasses LLM phrasing via `POST /api/orders` (or `POST /api/chat/confirm`) using the explicit user click and `confirmation_id`.
4. **Stateless MCP per request:** Each `POST /mcp` builds a fresh `McpServer` and `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`. Slight per-request overhead buys strict per-user isolation and zero session state across restarts/replicas.
5. **Timestamp-derived delivery simulator:** `deriveOrderStatus` computes stage index from `createdAt` and `SIM_STEP_SECONDS` (default `20`), avoiding background timers or cron jobs that lose state when Render free tier sleeps or restarts. `cancelOrder` checks derived status so orders past `ACCEPTED` cannot be cancelled (`CANNOT_CANCEL`).
6. **Separate `tokenHash` and `sessionTokenHash`:** Web cookie login/logout writes `sessionTokenHash`, while `/api/eval/token` and **Profile → Create new MCP token** write `tokenHash`. Rotating a browser session never breaks an active MCP client token.
7. **Compacted tool payloads for the LLM:** `compactForModel` in `src/agent/genie.ts` trims `search_restaurants` (top 5, open first) and `get_menu` (top 12 safe dishes) before feeding them back to the LLM to cut token burn ~70% on tight Groq free-tier TPM quotas, while REST and `/mcp` keep full responses.
8. **In-memory chat history:** Genie conversation messages and `pendingPreview` live in a process-local `Map` keyed by `user.id`, trading multi-instance persistence for simplicity (while carts, confirmations, and orders are persisted in MongoDB).

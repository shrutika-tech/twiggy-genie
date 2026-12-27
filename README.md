# Twiggy Genie

Twiggy Genie is an allergen- and diet-safe food delivery app across 6 Indian cities (120 restaurants, 3,000 dishes), pairing a kitchen-counter web UI with a stateless MCP server (`/mcp`) and an AI ordering assistant (Genie).
All business rules and safety guardrails live in one TypeScript service layer (`src/services/`) built on Express 5, MongoDB Atlas (Mongoose 9), Zod 4, `@modelcontextprotocol/sdk`, Vercel AI SDK (`ai` v7), React 19 + Vite 8, and Vitest 5.
Next up: rerun the full 40-intent eval suite once Groq quota resets (to verify the `bba6da8` `.nullish()` fix end-to-end), rotate exposed dev credentials before final submission, and optionally add SSE live order tracking.

- **Live app:** https://twiggy-genie-66hy.onrender.com
- **Health check:** https://twiggy-genie-66hy.onrender.com/health
- **MCP endpoint:** https://twiggy-genie-66hy.onrender.com/mcp
- **Repo:** https://github.com/shrutika-tech/twiggy-genie

## Setup

Requirements: **Node.js 22+** and a **MongoDB Atlas** database.

```bash
git clone https://github.com/shrutika-tech/twiggy-genie.git
cd twiggy-genie
npm install --include=dev
cp .env.example .env          # fill in MONGODB_URI and GROQ_API_KEY (or Gemini)
npm run seed                  # seeds 120 restaurants and 3,000 dishes
npm run dev                   # starts API + /mcp on http://localhost:3000
```

In a second terminal (optional frontend hot-reload on `http://localhost:5173`, proxied to `:3000`):

```bash
npm run dev:web
```

Production build & start (used by Render):

```bash
npm run build                 # runs tsc (src/ -> dist/) && vite build (web/ -> web/dist/)
npm start                     # node dist/index.js (serves API, /mcp, /health, and web/dist)
```

Other scripts in `package.json`:

- `npm test` — runs all 5 database-free Vitest suites (`tests/*.test.ts`, 34 tests)
- `npm run eval` — runs `evals/run.ts` against `EVAL_BASE_URL` (default `https://twiggy-genie-66hy.onrender.com`)

## Environment variables (`.env.example`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string (`mongodb+srv://...`) |
| `PORT` | No | `3000` | HTTP server port (set automatically by Render) |
| `NODE_ENV` | No | `development` | Enables `secure: true` on the `httpOnly` auth cookie when set to `production` |
| `SIM_STEP_SECONDS` | No | `20` | Seconds per delivery stage (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) |
| `LLM_MODEL` | No | `gemini-2.5-flash` (if Google key set) / `openai/gpt-oss-120b` (if Groq key set) | Model override, e.g. `groq:openai/gpt-oss-120b` or `google:gemini-2.5-flash` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For Gemini | — | Google AI Studio key (`https://aistudio.google.com/apikey`) |
| `GROQ_API_KEY` | For Groq | — | Groq Cloud key (`https://console.groq.com/keys`) |

Note: Only **one** of `GROQ_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` is needed to enable Genie chat (`/api/chat`). Search, menus, cart, orders, and `/mcp` work without an LLM key.

## Test logins

`src/seed.ts` seeds **only** restaurants (`120`) and dishes (`3,000`) — there are **no pre-seeded user logins** in the database.

Create a fresh account either:
- **In the web UI:** click **New here? Sign up**, enter any email + password (6+ chars), then pick city, diet, allergens, and budget on the onboarding screen.
- **Via API:** `POST /api/auth/signup` with `{"email":"you@example.com","password":"password123","diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":400}` (sets the `httpOnly` cookie).

## How to get a test token

### Option 1 — Eval/test bearer token (`POST /api/eval/token`)

Creates a fresh user with the given profile and returns a raw random bearer token once. Only its SHA-256 hash is stored in `User.tokenHash`. Rate limited (`200` requests/minute per IP in `src/auth/routes.ts`).

Validated fields (Zod in `src/services/auth.service.ts`):
- `diet`: `"veg" | "jain" | "eggetarian" | "nonveg"` (required)
- `allergens`: array of `"dairy" | "egg" | "gluten" | "peanut" | "shellfish" | "soy" | "tree_nut"` (defaults to `[]`)
- `city`: `"Bengaluru" | "Mumbai" | "Delhi" | "Hyderabad" | "Pune" | "Chennai"` (case-insensitive, required)
- `budget`: non-negative number or `null` (optional)

**curl:**
```bash
curl -X POST https://twiggy-genie-66hy.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":400}'
```

**PowerShell:**
```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://twiggy-genie-66hy.onrender.com/api/eval/token" `
  -ContentType "application/json" `
  -Body '{"diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":400}'
```

Response (`201 Created`):
```json
{ "token": "<64-char-hex-token>" }
```

Use it on any protected REST or MCP route:
```bash
curl https://twiggy-genie-66hy.onrender.com/api/restaurants/search?maxPrice=300 \
  -H "Authorization: Bearer <token>"
```

### Option 2 — Personal MCP token from the UI

Sign in → open **Profile** → click **Create new MCP token** (`POST /api/me/token`). Copy it immediately; it is shown once and replaces the previous `tokenHash` without logging out your browser session (`sessionTokenHash`).

## MCP endpoint & Inspector steps

- **Transport:** Stateless Streamable HTTP (`StreamableHTTPServerTransport` with `sessionIdGenerator: undefined`)
- **URL:** `https://twiggy-genie-66hy.onrender.com/mcp` (or `http://localhost:3000/mcp` locally)
- **Auth:** `Authorization: Bearer <token>` is strictly required (`401` otherwise; cookies alone are rejected on `/mcp`). `GET /mcp` and `DELETE /mcp` return `405` in stateless mode.

### Connect with MCP Inspector

1. Get a token using `POST /api/eval/token` or **Profile → Create new MCP token**.
2. Start MCP Inspector:
   ```bash
   npx @modelcontextprotocol/inspector
   ```
3. In the Inspector UI:
   - **Transport Type:** `Streamable HTTP`
   - **URL:** `https://twiggy-genie-66hy.onrender.com/mcp`
   - **Authentication / Header:** `Authorization: Bearer <token>`
4. Click **Connect**, then **List Tools** to verify all 9 tools load with Zod descriptions, `inputSchema`, and `outputSchema`.
5. Try a flow: `search_restaurants` → `get_menu` → `add_to_cart` → `preview_order` → `place_order` → `track_order` → `cancel_order`.

### Registered MCP tools (`src/mcp/tools.ts`)

| Tool | Input | Purpose |
|---|---|---|
| `search_restaurants` | `cuisine?`, `veg?`, `max_price?`, `min_rating?`, `max_eta?`, `spice_level?`, `text?` | Up to 10 safe restaurants in user's city, sorted by rating then ETA |
| `get_menu` | `restaurant_id` | Allowed dishes + `hidden_count` (never includes `description`) |
| `add_to_cart` | `dish_id`, `quantity` | Sets quantity (`0` removes); blocks closed/allergen/diet/different-restaurant |
| `view_cart` | none | Current cart items, DB total, ETA |
| `clear_cart` | none | Empties the authenticated user's cart (helper beyond the 8 core tools) |
| `preview_order` | `max_total?`, `approve_high_value?` | Re-checks safety, enforces ₹2,000 gate, returns 5-min `confirmation_id` |
| `place_order` | `confirmation_id` | Re-checks safety & atomically consumes confirmation |
| `track_order` | `order_id` | Returns timestamp-derived status, history, ETA |
| `cancel_order` | `order_id` | Cancels only while `PLACED` or `ACCEPTED` |

Tool errors return `isError: true` with JSON `{ code, message, fix }` using stable codes: `ALLERGEN_BLOCKED`, `DIET_BLOCKED`, `RESTAURANT_CLOSED`, `DIFFERENT_RESTAURANT`, `EMPTY_CART`, `BUDGET_EXCEEDED`, `CONFIRMATION_INVALID`, `ORDER_NOT_FOUND`, `CANNOT_CANCEL`, `DISH_NOT_FOUND`, `NOT_FOUND`, `VALIDATION_ERROR`.

## Feature status

| Feature | Status | Evidence / notes |
|---|---|---|
| MongoDB Atlas seed (`120` restaurants, `3,000` dishes) | Done | `src/seed.ts`, verified live on Atlas |
| Auth (`signup`, `login`, `logout`, `GET/PUT /api/me`) | Done | bcrypt (`bcryptjs`), `httpOnly` cookie + Bearer |
| Eval token (`POST /api/eval/token`) & rotation (`POST /api/me/token`) | Done | Zod-validated, rate-limited, SHA-256 only |
| Search & menu filtering (`description` stripped) | Done | City from profile, ETA at 20 km/h + city avg fallback |
| Cart (single restaurant, DB prices, `quantity: 0` removal) | Done | `src/services/cart.service.ts` |
| Orders, ₹2,000 gate, `max_total`, budget warnings | Done | `src/services/orders.service.ts` |
| Atomic 5-minute `Confirmation` (hash + total + user + expiry) | Done | `findOneAndUpdate` in `orders.service.ts` |
| Timestamp-derived delivery simulator & cancel window | Done | `src/services/simulator.ts`, survives restarts |
| Stateless `/mcp` Streamable HTTP server (8 spec tools + `clear_cart`) | Done | Tested end-to-end in `tests/mcp.test.ts` and live on Render |
| Genie agent (`src/agent/`) calling `/mcp`, max 8 steps | Done | Vercel AI SDK v7 + Groq/Gemini, server-enforced yes |
| Kitchen counter React UI (`web/`) | Done | Auth, onboarding, chat, browse menu, torn-edge slip, orders, profile |
| Automated unit/service/MCP tests (`npm test`) | Done | 5 files, 34/34 passing (database-free) |
| Live deployment on Render (`/health`, `/`, `/mcp`) | Done | `https://twiggy-genie-66hy.onrender.com` |
| Live 40-intent evals (`evals/run.ts` → `evals/results.json`) | Partial | Ran all 40 live: `11/40` passed, `0` violations; 28 hit Groq free-tier `429`, 1 hit `502` (`#09`, fixed in `bba6da8`, not yet re-run full 40) |
| Manual test in external MCP Inspector / Claude Desktop | Partial | Verified via official MCP SDK client & raw HTTP `tools/list` on Render; manual Inspector UI walkthrough still to do |
| Pre-seeded test login accounts | Not done | Users are created via signup or `POST /api/eval/token` |
| Persistent chat history in MongoDB | Not done | Chat messages and `pendingPreview` live in process memory |
| SSE live order tracking & streaming tool trace | Not done | UI polls `/api/orders` every 5s; tool trace returns on completion |
| "Your usual", voice input | Not done | Stretch items from SPEC section 11.8 |

## Eval results (`evals/results.json`)

Latest full 40-intent run executed with `EVAL_DELAY_MS=12000 npx tsx evals/run.ts` at `2026-12-27T17:51:22.950Z` (commit `ecb7af6`), scoring strictly from `GET /api/cart`, `GET /api/orders`, and `tool_trace` (never LLM wording):

| Metric | Value |
|---|---|
| Target | `https://twiggy-genie-66hy.onrender.com` |
| Model | `groq:openai/gpt-oss-120b` |
| Task success rate | `11 / 40 (27.5%)` |
| Failed | `29` (`28 × http_429 LLM_RATE_LIMITED`, `1 × http_502` on `#09`) |
| Constraint violations | **`0`** |
| Avg tool calls | `0.28` across all 40 (`1.0` across the 11 passing intents) |
| Avg latency | `6,004 ms` |
| Tokens (input / output) | `19,941 / 1,083` |
| Estimated cost | `$0.0036` |

### Real fixes recorded (before and after)

1. **Token blowup & `504` timeouts (`ecb7af6`):** Compacted `search_restaurants` (top 5) and `get_menu` (top 12) results fed to the LLM, shortened `src/agent/prompt.ts`, set Groq `reasoningEffort: "low"`, `maxOutputTokens: 350`, `maxRetries: 1`, and switched default Groq model in `src/agent/model.ts` to `openai/gpt-oss-120b` (because `llama-3.3-70b-versatile` returned model-not-accessible on the active Groq account).
   - **Before (`ba31d07`, intents `#01`–`#05`):** `2 / 5 (40%)` — `#01` `504` (`48,661 ms`), `#02` `429` (`13,596 ms`), `#03` `PASS` (`6,304 ms`), `#04` `PASS` (`7,642 ms`), `#05` `504` (`53,136 ms`); avg `25,868 ms`.
   - **After (`ecb7af6`, intents `#01`–`#05`):** `5 / 5 (100%)` — `#01` (`4,798 ms`), `#02` (`2,751 ms`), `#03` (`1,255 ms`), `#04` (`1,273 ms`), `#05` (`7,110 ms`); avg `3,437 ms` (7.5x faster, zero `504`s).
2. **Null optional tool parameters (`bba6da8`):** Intent `#09` (`"jain food, gluten free"`) failed `502` because Groq sent `spice_level: null` for an optional Zod field. Updated optional `search_restaurants` and `preview_order` tool inputs in `src/agent/genie.ts` to `.nullish()` and added `stripNullish()` before forwarding arguments to `/mcp`. Built cleanly (`tsc && vite build`) and passed `34/34` Vitest tests; pushed to `origin/main`. Full 40-intent re-run pending Groq quota reset.

## AI usage log

- **Antigravity (Gemini):** Read `SPEC.md` and starter code, scaffolded modular `src/services/`, `src/auth/`, `src/api/`, `src/mcp/`, `src/agent/`, `web/`, `tests/`, and `evals/run.ts`; checked installed `.d.ts` definitions for `@modelcontextprotocol/sdk` (`1.32.3`), `ai` (`7.1.21`), and `@ai-sdk/groq` (`4.0.102`); ran `npm run seed`, `npm run build`, `npm test`, live Render smoke checks, and the 40-intent eval run; diagnosed and fixed the Express 5/Vitest root-config mismatch (`vitest.config.ts`), `express-rate-limit` named-import warning, Groq model ID mismatch, token blowup (`ecb7af6`), and `spice_level: null` tool-schema bug (`bba6da8`); drafted `README.md` and `ARCHITECTURE.md` from actual code.
- **Claude:** Not used directly in this repo's recorded session commits (placeholder note: if you used Claude separately for planning/review outside this chat, record those specific edits here).
- **What I reviewed / changed:** Configured Atlas `MONGODB_URI`, created the Groq API key and Render Web Service (`twiggy-genie-66hy`), caught and resolved `.env.example` accidentally holding real keys (restored to placeholders before commit), reviewed environment variable configuration (`PORT`, `NODE_ENV`, `LLM_MODEL`, `GROQ_API_KEY`), verified seeding (`120` restaurants, `3,000` dishes), and decided to deploy with Groq (`groq:openai/gpt-oss-120b`) instead of Gemini.

## Known limits

- **Groq free-tier rate limits:** In the 40-intent eval run, `28/40` intents hit `429 LLM_RATE_LIMITED` (intents `#19`–`#40` hit the quota wall immediately in ~2.9s).
- **In-memory chat state:** Genie conversation history and `pendingPreview` are stored in a `Map` in `src/agent/routes.ts` — they reset on server restart or Render free-tier sleep (carts, confirmations, and orders are persisted in MongoDB).
- **Closed-restaurant check uses `is_open` only:** `open_hours` (including overnight `18:00-02:00` venues) is informational only.
- **Render free tier cold start:** Spins down after ~15 minutes idle; first request can take ~30–50s.
- **No SSE / streaming / voice:** Order tracking polls every 5s (`ChatCounter.tsx`, `OrdersScreen.tsx`).
- **Security hygiene before submission:** MongoDB password, Gemini key, and Groq key were briefly pasted into local `.env.example` (never committed or pushed, restored via `git checkout -- .env.example`), so they should be rotated in their provider dashboards and updated in `.env` and Render.
- **Non-blocking test detail:** `tests/mcp.test.ts` binds an ephemeral loopback port (`127.0.0.1:0`); works in standard terminals, requires loopback access if run inside a restricted sandbox.

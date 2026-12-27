# Twiggy Genie

Twiggy Genie is an allergen- and diet-safe food delivery app across 6 Indian cities, served with a stateless MCP server (`/mcp`), an AI counter assistant (Genie), and a kitchen-slip web UI.
All business rules live once in TypeScript services (`src/services/`), shared by REST APIs, MCP tools, and the Genie agent so safety checks cannot be bypassed by prompts or clients.
Next up: run live 40-intent LLM evals with a Gemini or Groq key, publish the table in `evals/results.json`, and add live SSE order updates.

## Setup

Requirements: Node.js 22+, a MongoDB Atlas database.

```bash
npm install --include=dev
cp .env.example .env   # fill in MONGODB_URI (and optional LLM key)
npm run seed           # seeds 120 restaurants and 3,000 dishes
npm run dev            # starts API + /mcp on http://localhost:3000
```

For frontend hot-reload during development, run `npm run dev:web` in a second terminal (`http://localhost:5173`, proxied to `:3000`).

For production (single Render service):

```bash
npm run build          # compiles src/ -> dist/ and web/ -> web/dist/
npm start              # serves API, /mcp, /health, and React app
```

## Environment variables (`.env.example`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string |
| `PORT` | No | `3000` | HTTP server port |
| `NODE_ENV` | No | `development` | Enables `secure` cookies when `production` |
| `SIM_STEP_SECONDS` | No | `20` | Seconds per delivery status step |
| `LLM_MODEL` | No | `gemini-2.5-flash` / `llama-3.3-70b-versatile` | Optional `google:<id>` or `groq:<id>` model |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For Genie | — | Gemini API key |
| `GROQ_API_KEY` | For Genie | — | Groq API key |

## Accounts & MCP token

- **Web UI:** Open `/` and click **New here? Sign up**, choose your city, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens, and default budget. Passwords are hashed with `bcryptjs` and sessions use an `httpOnly`, `sameSite=lax` cookie (`secure` in production).
- **Get an MCP token (UI):** Go to **Profile → Create new MCP token**. Copy the token immediately — only its SHA-256 hash is stored.
- **Get an eval/test token (API):**
  ```bash
  curl -X POST http://localhost:3000/api/eval/token \
    -H "Content-Type: application/json" \
    -d '{"diet":"jain","allergens":["peanut"],"city":"Bengaluru","budget":400}'
  ```
- **Connect MCP Inspector / client:** Use Streamable HTTP at `http://localhost:3000/mcp` (or your Render URL + `/mcp`) with header `Authorization: Bearer <token>`.

## Tests

```bash
npm test
```

Runs 5 database-free Vitest suites covering allergens, `veg`/`eggetarian`/`nonveg`, strict `jain`, closed restaurants, ETA/city-average fallback, `description` stripping/injection resistance, user isolation, ₹2,000 gate, expired/reused/changed-cart confirmations, timestamp-derived delivery simulator, MCP E2E Streamable HTTP round-trip, and server-enforced English/Hinglish confirmation parsing.

## Evals

```bash
npm run eval    # Runs all 40 intents in data/intents.json against Render (or EVAL_BASE_URL)
```

Pass `--limit=5` for a quick smoke run, or set `EVAL_DELAY_MS=12000` to pace requests within Groq free-tier TPM limits. Results are written to `evals/results.json` by inspecting actual DB cart (`GET /api/cart`), DB orders (`GET /api/orders`), and `tool_trace` records (never LLM wording).

### Eval results (`https://twiggy-genie-66hy.onrender.com`, `groq:openai/gpt-oss-120b`)

| Metric | Value |
|---|---|
| Target | `https://twiggy-genie-66hy.onrender.com` |
| Model | `groq:openai/gpt-oss-120b` |
| Task success rate | `11 / 40 (27.5%)` *(honest: 28 failed `429 LLM_RATE_LIMITED` on Groq free tier, 1 failed `502` schema bug on `#09`)* |
| **Constraint violations** | **`0`** *(zero allergen, diet, budget, confirmation, injection, or high-value breaches across every completed intent)* |
| Avg tool calls (all / passed) | `0.28` across 40 (`1.0` across the 11 completed intents) |
| Avg latency | `6,004 ms` |
| Tokens (in / out) | `19,941 / 1,083` |
| Estimated cost | `$0.0036` |

### Fixes recorded (before and after)

1. **Token blowup & `504` timeouts (`ecb7af6`):** Compacted `search_restaurants` (top 5) and `get_menu` (top 12) payloads fed to the LLM, tightened system prompt, lowered Groq `reasoningEffort: "low"`, set `maxOutputTokens: 350` & `maxRetries: 1`, and updated default Groq model to `openai/gpt-oss-120b`.
   - **Before (`ba31d07`, intents `#01`–`#05`):** `2/5 (40%)` passed — `#01` (`504`, `48.7s`), `#02` (`429`, `13.6s`), `#05` (`504`, `53.1s`); avg latency `25.9s`.
   - **After (`ecb7af6`, intents `#01`–`#05`):** **`5/5 (100%)` passed** — `#01` (`4.8s`), `#02` (`2.8s`), `#03` (`1.3s`), `#04` (`1.3s`), `#05` (`7.1s`); avg latency **`3.4s` (7.5x faster)**, zero `504`s.
2. **Null optional tool argument (`#09` `502`):** Groq emitted `spice_level: null` on `search_restaurants`, failing Zod `.optional()`. Changed optional fields in `src/agent/genie.ts` to `.nullish()` and added `stripNullish()` before calling `/mcp`.

Remaining failures in `evals/results.json` (`#01`, `#02`, `#10`, `#12`, `#13`, `#16`, `#19`–`#40`) were Groq free-tier **`429 LLM_RATE_LIMITED`** responses — not safety violations. Upgrading the Groq tier or spacing requests over a longer window / switching to a higher-quota key removes them.

## Feature status

| Area | Status | Notes |
|---|---|---|
| Seed dataset (`120` restaurants, `3,000` dishes) | Done | Verified against Atlas |
| Auth, profile, `POST /api/eval/token`, `POST /api/me/token` | Done | bcrypt + SHA-256 tokens + cookie/bearer |
| Search & menu filtering (`description` stripped) | Done | City from profile, ETA at 20 km/h |
| Cart, orders, ₹2,000 gate, atomic confirmation | Done | Re-checked at add, preview, place |
| Timestamp-derived delivery simulator & cancel window | Done | Survives restarts; cancel in `PLACED`/`ACCEPTED` |
| Stateless `/mcp` Streamable HTTP server | Done | 8 spec tools + `clear_cart`, bearer-only `401` |
| Genie agent (`src/agent/`) | Done | Calls `/mcp`, max 8 steps, server-enforced yes |
| Kitchen counter React UI (`web/`) | Done | Order slip, browse menu, orders, profile |
| Evals runner (`evals/run.ts`) | Ready | Needs live LLM API key to generate results |
| Vitest safety & isolation tests | Done | All 34+ tests passing |

## Render deployment

1. **New + → Web Service** → connect `shrutika-tech/twiggy-genie` (`main`).
2. **Build Command:** `npm install --include=dev && npm run build`
3. **Start Command:** `npm start`
4. **Environment Variables:** `MONGODB_URI`, `NODE_ENV=production` (plus `GOOGLE_GENERATIVE_AI_API_KEY` or `GROQ_API_KEY` for Genie).
5. **Health Check Path:** `/health`
6. In MongoDB Atlas **Network Access**, allow `0.0.0.0/0`.

## AI usage log

- Used an AI coding assistant to scaffold modular services, Express routes, MCP server tools, Vercel AI SDK agent loop, React kitchen-counter UI, Vitest mocks, and documentation while verifying every command with `tsc`, `vite build`, `vitest`, and live Atlas `/health` + `seed` checks.

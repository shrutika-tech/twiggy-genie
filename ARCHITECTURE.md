# Architecture

## System diagram

```mermaid
flowchart LR
  Web["React + Vite UI (web/dist)"] -->|Cookie / JSON| Express["Express 5 Server"]
  Ext["MCP Client / Inspector"] -->|Authorization: Bearer| Express
  Eval["evals/run.ts"] -->|Bearer + /api/eval/token| Express

  subgraph Express
    Auth["src/auth/ (signup, login, me, token)"]
    REST["src/api/ (restaurants, cart, orders)"]
    MCP["src/mcp/ (/mcp Streamable HTTP)"]
    Agent["src/agent/ (Genie + server-enforced yes)"]
    Services["src/services/ (search, cart, orders, guardrails, eta, simulator)"]
  end

  Auth --> Services
  REST --> Services
  MCP --> Services
  Agent -->|MCP Client + user token| MCP
  Agent -->|tool calls, max 8 steps| LLM["Gemini / Groq"]
  Services --> DB[("MongoDB Atlas")]
```

## Single source of truth

All business rules and guardrails live in `src/services/`:

- `guardrails.ts` — pure checks for allergens, diets (`veg`, `jain`, `eggetarian`, `nonveg`), and closed restaurants.
- `eta.ts` — haversine distance at 20 km/h + city average lat/lng fallback when a user has no address.
- `search.service.ts` — always filters by authenticated user's city, diet, and allergens; explicitly projects out `description` and never searches it.
- `cart.service.ts` — one cart per user, single restaurant, DB-authoritative prices, `quantity: 0` removal.
- `orders.service.ts` — re-validates safety at preview and place, gates orders > ₹2,000 behind `approve_high_value: true`, checks `max_total`, warns on profile budget, and atomically consumes a 5-minute SHA-256 `Confirmation` matching `userId`, `cartHash`, and `total`.
- `simulator.ts` — pure timestamp-derived progression (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` every `SIM_STEP_SECONDS`, default `20`).

REST routes (`src/api/`), auth routes (`src/auth/`), and MCP tools (`src/mcp/`) are thin wrappers over those services.

## Data model (`src/models.ts`)

| Collection | Key fields | Notes |
|---|---|---|
| `Restaurant` | `_id` (`R001`), `city`, `cuisine`, `description`, `lat`, `lng`, `rating`, `open_hours`, `is_open` | `description` is untrusted and stripped from all API/MCP outputs |
| `Dish` | `_id` (`D0001`), `restaurant_id`, `veg_type`, `jain_friendly`, `spice_level`, `allergens`, `price`, `prep_minutes` | Authoritative source of prices and safety metadata |
| `User` | `email`, `passwordHash`, `tokenHash`, `sessionTokenHash`, `diet`, `allergens`, `city`, `address`, `budget` | Only SHA-256 hashes of tokens are stored; web cookie never overwrites MCP token |
| `Cart` | `userId` (unique), `restaurantId`, `items` | Always queried by authenticated `req.user.id` |
| `Confirmation` | `_id`, `userId`, `cartHash`, `total`, `used`, `expiresAt` (TTL index) | Consumed atomically via `findOneAndUpdate` |
| `Order` | `userId`, `restaurantId`, `restaurantName`, `items`, `total`, `etaMinutes`, `addressSnapshot`, `status`, `cancelledAt`, `statusHistory` | Status derived from `createdAt` so restarts preserve progress |

## Guardrail codes

| Code | Trigger | Where enforced |
|---|---|---|
| `ALLERGEN_BLOCKED` | Dish contains any user allergen | Search/menu hidden, cart add, preview, place |
| `DIET_BLOCKED` | Dish violates `veg`, `jain`, or `eggetarian` | Search/menu hidden, cart add, preview, place |
| `RESTAURANT_CLOSED` | `is_open: false` | Cart add, preview, place |
| `DIFFERENT_RESTAURANT` | Adding from another restaurant | Cart add |
| `BUDGET_EXCEEDED` | Total > `max_total` | Preview |
| `CONFIRMATION_INVALID` | Missing, expired, reused, wrong user, or changed cart | Place |
| `CANNOT_CANCEL` | Order past `ACCEPTED` | Cancel |
| `APPROVAL_REQUIRED` | LLM attempted `place_order` or `approve_high_value` without explicit yes | Agent wrapper (`src/agent/genie.ts`) |

## Key trade-offs

1. **`is_open` boolean vs `open_hours` string:** Restaurants with `is_open: false` are hard-blocked at add, preview, and place; `open_hours` (including overnight `18:00-02:00` venues) is displayed as informational context only so demo/eval behavior stays deterministic regardless of server clock timezone.
2. **Stateless MCP per request:** Each `POST /mcp` creates a fresh `McpServer` and `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`. This trades minor per-request instantiation overhead for strict user isolation and horizontal safety on Render.
3. **Timestamp-derived delivery simulator:** Order status is calculated from `createdAt` and `SIM_STEP_SECONDS` rather than cron timers, so Render sleeps or restarts never freeze or lose order progression.
4. **Separate `tokenHash` and `sessionTokenHash`:** Web login/logout uses `sessionTokenHash` in an `httpOnly` cookie, while MCP/eval tokens use `tokenHash` — rotating a browser session never breaks an active MCP client token.
5. **In-memory Genie chat history:** Conversation messages and `pendingPreview` live in process memory (keyed by `user.id`). Orders, carts, and confirmations are fully persisted in MongoDB; persisting chat transcripts is an easy follow-up if multi-instance scaling is needed.

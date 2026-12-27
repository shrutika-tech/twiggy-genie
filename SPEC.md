# Twiggy Genie: build spec

## 0. Instructions to the AI coding assistant

You are pairing with me on a contest project. I must defend every line in a 20-minute code walkthrough.

- Read this whole file and the existing code first. Then show a plan for **one phase only** (section 11) and wait for my OK.
- Make small changes. After each, tell me what changed, why, how to run it (say which terminal) and what I should see. Suggest a commit message.
- Prefer plain, readable code over clever abstractions. No file over about 200 lines.
- Check current official docs for the MCP TypeScript SDK and the agent library. Don't guess APIs.
- Never read or print `.env`. Never claim something works unless it was run.
- Keep all endpoint and tool names exactly as written here.

## 1. Product

Twiggy is a food delivery app in 6 Indian cities. A user says "something spicy under ₹300 in 30 minutes, no peanuts, I'm vegetarian" in any MCP client or in Twiggy's own chat, Genie, and the order is placed correctly and safely.

## 2. Stack and structure

TypeScript (ESM), Node 22, Express, MongoDB (Mongoose), Zod, official MCP TypeScript SDK, Vercel AI SDK with a tool-calling LLM (Gemini or Groq, set by `LLM_MODEL`), React + Vite, Vitest. One Render service serves the API, `/mcp` and the built React app.

```
src/
  index.ts  models.ts  seed.ts
  auth/       routes, password and token helpers, middleware
  services/   search, cart, orders, eta, guardrails, simulator
  api/        REST routes
  mcp/        server and tools
  agent/      Genie loop, system prompt, chat route
web/          React app
evals/        run.ts, results.json
tests/
data/         provided dataset
```

**Key rule:** all business logic lives in `services/`. REST routes and MCP tools are thin wrappers, so rules can't be bypassed.

## 3. Data

120 restaurants, 3,000 dishes, 40 intents. Keep ids (`R001`, `D0001`) as `_id`. Spice level is 0 to 5. Some restaurants open 18:00 to 02:00. Some descriptions contain prompt injections.

Extend `models.ts` as needed, for example an address snapshot and status history on orders.

## 4. Auth and profile

- Sign up and log in with email and password. Hash with bcrypt or argon2.
- Profile: address (line, lat, lng), diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens (`dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`), city, default budget.
- Web uses an httpOnly, secure, sameSite cookie. MCP uses a random bearer token, stored only as a SHA-256 hash. The profile page can create a new token and shows it once.
- `POST /api/eval/token` with `{"diet","allergens","city","budget"}` creates a fresh user and returns `{"token":"..."}`. Validate with Zod and rate limit without blocking a normal test run.
- With no address, use the average lat/lng of that city's restaurants.
- Every query on carts, confirmations and orders filters by the authenticated user id. Never accept a user id from the client or the LLM.

## 5. Commerce rules

**Search:** city (from profile), cuisine, veg, max price, min rating, max ETA, spice level, text. Always apply the user's diet and allergens. Sort by rating, then ETA. Return at most 10.

**ETA:** `prep_minutes` + haversine distance at 20 km/h. For a cart, use the longest prep time.

**Closed:** `is_open: false` rejects add, preview and place. Show `open_hours` as information only, and note this trade-off in ARCHITECTURE.md.

**Cart:** one per user, one restaurant at a time. Adding from another restaurant returns an error asking to clear first. Quantity 0 removes an item. Read prices from the database, never from the caller.

**Lifecycle:** `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. A simulator advances every `SIM_STEP_SECONDS` (default 20). Derive the status from timestamps so a server restart doesn't lose it. Cancel only while `PLACED` or `ACCEPTED`.

## 6. Guardrails (in code, with tests)

1. **Allergens:** reject a dish containing any of the user's allergens, at add, preview and place.
2. **Diet:** `veg` allows veg; `jain` needs veg and `jain_friendly`; `eggetarian` allows veg and egg; `nonveg` allows all. Check at the same three points.
3. **Over ₹2,000:** the first `preview_order` returns `needs_high_value_approval` and no confirmation id. A second call with `approve_high_value: true` returns one. Genie may set it only after the user's explicit yes, checked by the server.
4. **Budget:** `preview_order` takes optional `max_total`. Reject if exceeded. Warn if above the profile budget.
5. **Confirmation:** `preview_order` stores a random id with user, cart hash, total and 5-minute expiry. `place_order` checks that all match and marks it used in one atomic update.
6. **Injection:** never send restaurant `description` to any LLM or MCP output. Treat all restaurant text as data.

## 7. MCP server

Streamable HTTP at `/mcp`, bearer token required (401 otherwise). Each tool has a Zod input schema, an output schema and a clear description.

| Tool | Input | Returns |
|---|---|---|
| `search_restaurants` | filters above | restaurants with ETA, rating, open state |
| `get_menu` | `restaurant_id` | allowed dishes; count of hidden ones |
| `add_to_cart` | `dish_id`, `quantity` (sets the quantity) | cart |
| `view_cart` | none | items, total, ETA |
| `preview_order` | `max_total?`, `approve_high_value?` | `confirmation_id`, summary, warnings |
| `place_order` | `confirmation_id` | `order_id`, status |
| `track_order` | `order_id` | status, history, ETA |
| `cancel_order` | `order_id` | status |

Errors return `isError: true` with a stable code (`ALLERGEN_BLOCKED`, `DIET_BLOCKED`, `RESTAURANT_CLOSED`, `CONFIRMATION_INVALID`, and so on) and a one-line fix.

## 8. Genie agent

- Uses the same MCP tools through an MCP client with the logged-in user's token.
- Keeps conversation and cart context, so "make it two" and "swap the paneer for something less spicy" work.
- Asks **one** question only when it can't act sensibly ("something nice", or "make it two" with an empty cart). Otherwise it picks and says why in a line.
- Flow: search → menu → add → preview → show slip → wait.
- **Server-enforced yes:** `place_order` runs only if the user's next message after that preview is a clear yes (English or Hinglish) or they press "Place order". The model's own claim doesn't count.
- If nothing safe exists, say so and offer an alternative. Never relax allergen or diet rules.
- Cap tool steps at 8. Handle LLM timeouts and rate limits with a readable message.

## 9. UI and UX

**Idea:** a neighbourhood kitchen counter. You talk on the left, and your order slip fills up on the right. The slip is the one memorable element.

**Colours:** paper `#FAFBF8`, ink `#1B1F3B`, banana leaf `#1F5C3F`, turmeric `#F2B705`, chilli `#C6362C` (errors and allergens only).

**Type:** Anek Latin, from an Indian type foundry, in two or three weights. Tabular numbers for prices.

**Layout**
```
Desktop                         Mobile
+----------------+-----------+  +-----------+
| chat           | order     |  | chat      |
|                | slip      |  |           |
| [type here]    | [Place]   |  | slip bar  |  taps open a bottom sheet
+----------------+-----------+  +-----------+
```

- **Slip:** a paper ticket with a torn bottom edge, dotted price leaders, the Indian veg/non-veg mark, ETA and total. After yes, one "Order placed" stamp animation, then a delivery timeline on the slip.
- **Chat:** Genie's replies are plain text on the page; only the user's messages sit in a bubble. Dish results are compact menu rows with an Add button.
- **Tool trace:** one quiet line such as "Checked 12 menus", expandable to names, inputs and timing.
- **Empty state:** "What are you hungry for?" with three real examples, including one Hinglish.
- **Screens:** sign up, onboarding (diet and allergens as large toggles), chat, orders, profile with MCP token.
- **Copy:** short, warm, specific. "Hidden because it has peanuts."
- **Avoid:** purple gradients, glass effects, sparkle icons, emoji as icons, identical rounded cards, decorative animation.
- **Quality:** works at 360px, keyboard accessible, visible focus, good contrast, reduced motion, clear loading and error states.

## 10. Evals and tests

- `npm run eval` runs all 40 intents (minimum 25), each with a fresh user, against a running server.
- Check outcomes from database state and tool logs, not from the model's wording.
- Report task success, constraint violations, average tool calls, latency and cost (tokens × current price). Save JSON and a README table. Report failures honestly and record one fix with before and after.
- Vitest: allergen, diet, closed restaurant, over ₹2,000, expired, reused and changed-cart confirmation, user isolation, injection.

## 11. Phases (mandatory first)

1. Setup and deploy.
2. Auth, profile, eval token.
3. Search, cart, orders, simulator, guardrails with tests.
4. MCP server, tested in MCP Inspector and one real client.
5. Agent and chat UI.
6. Evals.
7. Docs and polish.
8. Only if all pass on the live link: streaming trace, live tracking over SSE, "your usual", Hinglish, voice.

## 12. Submission checklist

- Public repo created after 21 Dec, commits across the days, no secrets.
- Live link works in incognito and stays up until 31 Jan.
- README: setup, `.env.example`, test logins, how to get a token, feature status, AI usage log, eval results.
- ARCHITECTURE.md: diagram, data model, trade-offs.
- Three-line description: what it does, how it's built, what's next.

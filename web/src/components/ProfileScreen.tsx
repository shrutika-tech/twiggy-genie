import { useState, type FormEvent } from "react";
import { api, type UserProfile } from "../api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
const ALLERGENS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"];

interface Props {
  user: UserProfile;
  onUpdated: (user: UserProfile) => void;
}

export function ProfileScreen({ user, onUpdated }: Props) {
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<UserProfile["diet"]>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget !== null ? String(user.budget) : "");
  const [addrLine, setAddrLine] = useState(user.address?.line ?? "");
  const [lat, setLat] = useState(user.address ? String(user.address.lat) : "");
  const [lng, setLng] = useState(user.address ? String(user.address.lng) : "");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [token, setToken] = useState<string | null>(null);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSavedMsg(null);
    try {
      const address =
        addrLine.trim() && lat.trim() && lng.trim()
          ? { line: addrLine.trim(), lat: Number(lat), lng: Number(lng) }
          : !addrLine.trim()
            ? null
            : undefined;
      const data = await api<{ user: UserProfile }>("/api/me", {
        method: "PUT",
        body: JSON.stringify({
          city,
          diet,
          allergens,
          budget: budget.trim() ? Number(budget) : null,
          address,
        }),
      });
      onUpdated(data.user);
      setSavedMsg("Profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile.");
    } finally {
      setBusy(false);
    }
  }

  async function generateToken() {
    setTokenBusy(true);
    setError(null);
    setCopied(false);
    try {
      const data = await api<{ token: string }>("/api/me/token", { method: "POST" });
      setToken(data.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate token.");
    } finally {
      setTokenBusy(false);
    }
  }

  async function copyToken() {
    if (!token) return;
    await navigator.clipboard.writeText(token);
    setCopied(true);
  }

  return (
    <div className="inner-page stack">
      <h1>Profile & MCP token</h1>

      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {savedMsg && <div className="banner-ok">{savedMsg}</div>}

      <form className="stack" onSubmit={save}>
        <div className="field">
          <label htmlFor="prof-city">City</label>
          <select id="prof-city" className="select" value={city} onChange={(e) => setCity(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label>Diet</label>
          <div className="toggle-grid">
            {DIETS.map((d) => (
              <button
                key={d}
                type="button"
                className={`toggle ${diet === d ? "on" : ""}`}
                onClick={() => setDiet(d)}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Allergens</label>
          <div className="toggle-grid">
            {ALLERGENS.map((a) => (
              <button
                key={a}
                type="button"
                className={`toggle allergen ${allergens.includes(a) ? "on" : ""}`}
                onClick={() => toggleAllergen(a)}
              >
                {a.replace("_", " ")}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="prof-budget">Default budget (₹)</label>
          <input
            id="prof-budget"
            className="input num"
            type="number"
            min="0"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="prof-addr">Delivery address (optional — defaults to city center)</label>
          <input
            id="prof-addr"
            className="input"
            placeholder="Street / landmark"
            value={addrLine}
            onChange={(e) => setAddrLine(e.target.value)}
          />
        </div>
        <div className="row">
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="prof-lat">Latitude</label>
            <input
              id="prof-lat"
              className="input num"
              placeholder="12.9716"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="prof-lng">Longitude</label>
            <input
              id="prof-lng"
              className="input num"
              placeholder="77.5946"
              value={lng}
              onChange={(e) => setLng(e.target.value)}
            />
          </div>
        </div>

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Save changes"}
        </button>
      </form>

      <hr style={{ border: "none", borderTop: "1px solid var(--rule)", width: "100%", margin: "12px 0" }} />

      <div className="stack">
        <h2 style={{ margin: 0 }}>MCP bearer token</h2>
        <p className="muted" style={{ margin: 0 }}>
          Connect any MCP client to <code>/mcp</code> with <code>Authorization: Bearer &lt;token&gt;</code>.
          Only the SHA-256 hash is stored; creating a new token replaces the previous one.
        </p>
        <div>
          <button type="button" className="btn" disabled={tokenBusy} onClick={() => void generateToken()}>
            {tokenBusy ? "Generating..." : "Create new MCP token"}
          </button>
        </div>
        {token && (
          <div className="stack">
            <div className="banner-warn">Copy this now — it will only be shown once.</div>
            <div className="token-box">{token}</div>
            <div>
              <button type="button" className="btn btn-sm" onClick={() => void copyToken()}>
                {copied ? "Copied" : "Copy token"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

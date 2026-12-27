import { useState, type FormEvent } from "react";
import { api, type UserProfile } from "../api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const DIETS = [
  { id: "veg", label: "Veg" },
  { id: "jain", label: "Jain" },
  { id: "eggetarian", label: "Eggetarian" },
  { id: "nonveg", label: "Non-veg" },
] as const;
const ALLERGENS = ["dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"];

interface Props {
  user: UserProfile;
  onSaved: (user: UserProfile) => void;
}

export function OnboardingScreen({ user, onSaved }: Props) {
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<UserProfile["diet"]>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(user.budget !== null ? String(user.budget) : "400");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ user: UserProfile }>("/api/me", {
        method: "PUT",
        body: JSON.stringify({
          city,
          diet,
          allergens,
          budget: budget.trim() ? Number(budget) : null,
        }),
      });
      onSaved(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save preferences.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="inner-page">
      <h1>Tell the kitchen your rules</h1>
      <p className="muted">Genie enforces these in code on every search, menu, cart, and order.</p>

      {error && (
        <div className="banner-error" role="alert" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}

      <form className="stack" onSubmit={save}>
        <div className="field">
          <label htmlFor="onb-city">City</label>
          <select id="onb-city" className="select" value={city} onChange={(e) => setCity(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label>Diet</label>
          <div className="toggle-grid" role="radiogroup" aria-label="Diet">
            {DIETS.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={diet === d.id}
                className={`toggle ${diet === d.id ? "on" : ""}`}
                onClick={() => setDiet(d.id)}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>Allergens to block</label>
          <div className="toggle-grid">
            {ALLERGENS.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={allergens.includes(a)}
                className={`toggle allergen ${allergens.includes(a) ? "on" : ""}`}
                onClick={() => toggleAllergen(a)}
              >
                {a.replace("_", " ")}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="onb-budget">Default budget (₹)</label>
          <input
            id="onb-budget"
            className="input num"
            type="number"
            min="0"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Start ordering"}
        </button>
      </form>
    </div>
  );
}

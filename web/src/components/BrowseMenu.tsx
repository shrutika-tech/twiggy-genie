import { useEffect, useState } from "react";
import { api, type DishView, type RestaurantSummary } from "../api";
import { FoodMark } from "./Marks";

interface Props {
  onAddDish: (dishId: string) => Promise<void>;
  busy: boolean;
}

export function BrowseMenu({ onAddDish, busy }: Props) {
  const [text, setText] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selected, setSelected] = useState<RestaurantSummary | null>(null);
  const [dishes, setDishes] = useState<DishView[]>([]);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runSearch(searchText = text, price = maxPrice) {
    setLoading(true);
    setError(null);
    setSelected(null);
    try {
      const params = new URLSearchParams();
      if (searchText.trim()) params.set("text", searchText.trim());
      if (price.trim()) params.set("maxPrice", price.trim());
      const data = await api<{ restaurants: RestaurantSummary[] }>(
        `/api/restaurants/search?${params.toString()}`,
      );
      setRestaurants(data.restaurants);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed.");
    } finally {
      setLoading(false);
    }
  }

  async function openMenu(r: RestaurantSummary) {
    setLoading(true);
    setError(null);
    try {
      const data = await api<{ dishes: DishView[]; hidden_count: number }>(
        `/api/restaurants/${encodeURIComponent(r.id)}/menu`,
      );
      setSelected(r);
      setDishes(data.dishes);
      setHiddenCount(data.hidden_count);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load menu.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runSearch("", "");
  }, []);

  return (
    <div className="stack">
      <div className="row">
        <input
          className="input"
          placeholder="Search cuisine or dish..."
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void runSearch()}
          style={{ flex: 2, minWidth: 160 }}
        />
        <input
          className="input num"
          type="number"
          min="1"
          placeholder="Max ₹"
          value={maxPrice}
          onChange={(e) => setMaxPrice(e.target.value)}
          style={{ width: 100 }}
        />
        <button type="button" className="btn" disabled={loading} onClick={() => void runSearch()}>
          Search
        </button>
      </div>

      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}

      {loading && <p className="muted">Loading kitchen listings...</p>}

      {!loading && !selected && (
        <div>
          {restaurants.length === 0 && (
            <p className="muted">No safe restaurants matched that filter. Try raising the max price.</p>
          )}
          {restaurants.map((r) => (
            <div key={r.id} className="rest-row">
              <div>
                <button type="button" className="rest-btn" onClick={() => void openMenu(r)}>
                  {r.name}
                </button>
                <div className="muted">
                  {r.cuisine} · {r.rating.toFixed(1)} · ~{r.eta_minutes} min · {r.safe_dish_count} safe
                  {!r.is_open ? " · Closed" : ""}
                </div>
              </div>
              <span className="num muted">from ₹{r.min_price}</span>
            </div>
          ))}
        </div>
      )}

      {!loading && selected && (
        <div>
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
            <div>
              <strong>{selected.name}</strong>{" "}
              <span className="muted">
                · {selected.cuisine} · {selected.open_hours}
                {!selected.is_open ? " · Closed" : ""}
              </span>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
              Back to list
            </button>
          </div>

          {hiddenCount > 0 && (
            <div className="banner-warn" style={{ marginBottom: 10 }}>
              {hiddenCount} {hiddenCount === 1 ? "dish hidden" : "dishes hidden"} because of your diet
              or allergens.
            </div>
          )}

          {dishes.map((d) => (
            <div key={d.id} className="menu-row">
              <div>
                <div className="menu-row-title">
                  <FoodMark type={d.veg_type} />
                  <span>{d.name}</span>
                  {d.jain_friendly && <span className="muted">(Jain)</span>}
                </div>
                <div className="muted num">
                  Spice {d.spice_level}/5 · {d.prep_minutes} min prep
                </div>
              </div>
              <div className="row">
                <span className="num" style={{ fontWeight: 600 }}>
                  ₹{d.price}
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !selected.is_open}
                  onClick={() => void onAddDish(d.id)}
                >
                  Add
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

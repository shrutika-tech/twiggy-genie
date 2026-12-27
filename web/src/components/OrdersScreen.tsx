import { useEffect, useState } from "react";
import { api, type OrderView } from "../api";
import { DeliveryTimeline } from "./Marks";

export function OrdersScreen() {
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    try {
      const data = await api<{ orders: OrderView[] }>("/api/orders");
      setOrders(data.orders);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load orders.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, []);

  async function handleCancel(orderId: string) {
    setBusyId(orderId);
    setError(null);
    try {
      const updated = await api<OrderView>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: "POST",
      });
      setOrders((prev) => prev.map((o) => (o.order_id === orderId ? updated : o)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel order.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="inner-page">
      <h1>Orders</h1>
      {error && (
        <div className="banner-error" role="alert" style={{ marginBottom: 14 }}>
          {error}
        </div>
      )}
      {loading && <p className="muted">Loading orders...</p>}
      {!loading && orders.length === 0 && <p className="muted">No orders yet. Start from the counter.</p>}

      <div className="stack">
        {orders.map((o) => {
          const canCancel = o.status === "PLACED" || o.status === "ACCEPTED";
          return (
            <div key={o.order_id} className="slip-ticket">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <div>
                  <div className="slip-kicker num">#{o.order_id.slice(-6)}</div>
                  <h2 className="slip-title">{o.restaurant_name}</h2>
                </div>
                <strong className="num">₹{o.total}</strong>
              </div>
              <div className="muted num" style={{ marginTop: 4 }}>
                {o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}
              </div>
              <DeliveryTimeline status={o.status} history={o.history} />
              {canCancel && (
                <div style={{ marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busyId === o.order_id}
                    onClick={() => void handleCancel(o.order_id)}
                  >
                    {busyId === o.order_id ? "Cancelling..." : "Cancel order"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

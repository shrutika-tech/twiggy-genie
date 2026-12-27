import type { CartView, OrderView, PendingPreview } from "../api";
import { DeliveryTimeline } from "./Marks";

interface Props {
  cart: CartView;
  preview: PendingPreview | null;
  lastOrder: OrderView | null;
  busy: boolean;
  error: string | null;
  onChangeQty: (dishId: string, qty: number) => void;
  onClearCart: () => void;
  onPreview: (approveHighValue?: boolean) => void;
  onPlaceOrder: () => void;
}

export function OrderSlip({
  cart,
  preview,
  lastOrder,
  busy,
  error,
  onChangeQty,
  onClearCart,
  onPreview,
  onPlaceOrder,
}: Props) {
  const hasCart = cart.items.length > 0;
  const activePreview = preview && hasCart ? preview : null;

  return (
    <div className="slip-ticket" aria-label="Order slip">
      <div className="slip-head">
        <div className="slip-kicker">Kitchen Slip</div>
        <h2 className="slip-title">
          {hasCart
            ? cart.restaurant_name ?? "Your cart"
            : lastOrder
              ? lastOrder.restaurant_name
              : "Counter ready"}
        </h2>
        {hasCart && cart.eta_minutes !== null && (
          <div className="muted num">ETA ~{cart.eta_minutes} min</div>
        )}
      </div>

      {error && (
        <div className="banner-error" role="alert" style={{ marginBottom: 10 }}>
          {error}
        </div>
      )}

      {!hasCart && !lastOrder && (
        <p className="muted" style={{ margin: "12px 0" }}>
          Your slip fills up as you chat or add dishes from Browse.
        </p>
      )}

      {hasCart && (
        <>
          {cart.items.map((item) => (
            <div key={item.dishId} className="slip-line">
              <span>{item.name}</span>
              <span className="slip-dots" aria-hidden="true" />
              <span className="num">₹{item.price * item.qty}</span>
              <span className="slip-qty">
                <button
                  type="button"
                  aria-label={`Decrease quantity of ${item.name}`}
                  disabled={busy}
                  onClick={() => onChangeQty(item.dishId, Math.max(0, item.qty - 1))}
                >
                  −
                </button>
                <span className="num" aria-label={`Quantity ${item.qty}`}>
                  {item.qty}
                </span>
                <button
                  type="button"
                  aria-label={`Increase quantity of ${item.name}`}
                  disabled={busy}
                  onClick={() => onChangeQty(item.dishId, item.qty + 1)}
                >
                  +
                </button>
              </span>
            </div>
          ))}

          <div className="slip-total">
            <span>Total</span>
            <span className="num">₹{cart.total}</span>
          </div>

          {activePreview?.warnings.map((w, i) => (
            <div key={i} className="banner-warn" style={{ marginTop: 10 }}>
              {w}
            </div>
          ))}

          {activePreview?.needs_high_value_approval && (
            <div className="banner-warn" style={{ marginTop: 10 }}>
              This order is over ₹2,000. Approve to generate a confirmation.
            </div>
          )}

          <div className="stack" style={{ marginTop: 14 }}>
            {activePreview?.confirmation_id ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={onPlaceOrder}
              >
                {busy ? "Placing..." : `Place order · ₹${activePreview.summary.total}`}
              </button>
            ) : activePreview?.needs_high_value_approval ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => onPreview(true)}
              >
                Approve ₹{cart.total} & continue
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => onPreview(false)}
              >
                Preview order
              </button>
            )}
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onClearCart}>
              Clear cart
            </button>
          </div>
        </>
      )}

      {!hasCart && lastOrder && (
        <div>
          <div className="slip-stamp">Order placed</div>
          <div className="muted num" style={{ marginTop: 4 }}>
            #{lastOrder.order_id.slice(-6)} · ₹{lastOrder.total} · ETA ~{lastOrder.eta_minutes} min
          </div>
          {lastOrder.items.map((item) => (
            <div key={item.dishId} className="slip-line">
              <span>
                {item.qty}× {item.name}
              </span>
              <span className="slip-dots" aria-hidden="true" />
              <span className="num">₹{item.price * item.qty}</span>
            </div>
          ))}
          <DeliveryTimeline status={lastOrder.status} history={lastOrder.history} />
        </div>
      )}
    </div>
  );
}

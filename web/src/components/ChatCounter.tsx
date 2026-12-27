import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  type CartView,
  type OrderView,
  type PendingPreview,
  type ToolTraceEntry,
  type UserProfile,
} from "../api";
import { BrowseMenu } from "./BrowseMenu";
import { OrderSlip } from "./OrderSlip";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  tool_trace?: ToolTraceEntry[];
}

const EXAMPLES = [
  "Something spicy under ₹300 in 30 minutes",
  "Thoda spicy veg khana under ₹300, 30 min mein",
  "High-rated safe meal with short ETA",
];

const EMPTY_CART: CartView = {
  restaurant_id: null,
  restaurant_name: null,
  is_open: null,
  items: [],
  total: 0,
  eta_minutes: null,
};

function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  if (!trace.length) return null;
  const totalMs = trace.reduce((sum, t) => sum + t.duration_ms, 0);
  const label = `Checked ${trace.length} ${trace.length === 1 ? "tool" : "tools"} (${totalMs} ms)`;

  return (
    <div>
      <button type="button" className="trace-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? `Hide trace — ${label}` : label}
      </button>
      {open && (
        <div className="trace-box">
          {trace.map((t, i) => (
            <div key={i}>
              <strong>{t.name}</strong> ({t.duration_ms} ms) —{" "}
              <code>{JSON.stringify(t.args)}</code>{" "}
              {!t.ok && <span className="trace-err">[{t.error_code ?? "ERROR"}]</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChatCounter({ user }: { user: UserProfile }) {
  const [tab, setTab] = useState<"chat" | "browse">("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView>(EMPTY_CART);
  const [preview, setPreview] = useState<PendingPreview | null>(null);
  const [lastOrder, setLastOrder] = useState<OrderView | null>(null);
  const [sending, setSending] = useState(false);
  const [slipBusy, setSlipBusy] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ messages: ChatMessage[]; pending_preview: PendingPreview | null; cart: CartView }>(
      "/api/chat",
    )
      .then((d) => {
        setMessages(d.messages);
        setPreview(d.pending_preview);
        setCart(d.cart);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, sending]);

  useEffect(() => {
    if (!lastOrder || ["DELIVERED", "CANCELLED"].includes(lastOrder.status)) return;
    const id = setInterval(() => {
      api<OrderView>(`/api/orders/${encodeURIComponent(lastOrder.order_id)}`)
        .then(setLastOrder)
        .catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [lastOrder]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setTab("chat");
    setInput("");
    setChatError(null);
    setSlipError(null);
    setMessages((prev) => [...prev, { role: "user", content: trimmed }]);
    setSending(true);
    try {
      const res = await api<{
        reply: string;
        tool_trace: ToolTraceEntry[];
        pending_preview: PendingPreview | null;
        cart: CartView;
        last_order: OrderView | null;
      }>("/api/chat", { method: "POST", body: JSON.stringify({ message: trimmed }) });
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: res.reply, tool_trace: res.tool_trace },
      ]);
      setPreview(res.pending_preview);
      setCart(res.cart);
      if (res.last_order) setLastOrder(res.last_order);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Genie could not reply.");
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  async function handleSetQty(dishId: string, quantity: number) {
    setSlipBusy(true);
    setSlipError(null);
    try {
      const updated = await api<CartView>("/api/cart/items", {
        method: "POST",
        body: JSON.stringify({ dishId, quantity }),
      });
      setCart(updated);
      setPreview(null);
    } catch (err) {
      setSlipError(err instanceof Error ? err.message : "Could not update cart.");
    } finally {
      setSlipBusy(false);
    }
  }

  async function handleClearCart() {
    setSlipBusy(true);
    setSlipError(null);
    try {
      const updated = await api<CartView>("/api/cart", { method: "DELETE" });
      setCart(updated);
      setPreview(null);
    } catch (err) {
      setSlipError(err instanceof Error ? err.message : "Could not clear cart.");
    } finally {
      setSlipBusy(false);
    }
  }

  async function handlePreview(approveHighValue = false) {
    setSlipBusy(true);
    setSlipError(null);
    try {
      const data = await api<PendingPreview>("/api/orders/preview", {
        method: "POST",
        body: JSON.stringify({ approve_high_value: approveHighValue || undefined }),
      });
      setPreview(data);
    } catch (err) {
      setSlipError(err instanceof Error ? err.message : "Preview failed.");
    } finally {
      setSlipBusy(false);
    }
  }

  async function handlePlaceOrder() {
    const confirmationId = preview?.confirmation_id;
    if (!confirmationId) return;
    setSlipBusy(true);
    setSlipError(null);
    try {
      const order = await api<OrderView>("/api/orders", {
        method: "POST",
        body: JSON.stringify({ confirmation_id: confirmationId }),
      });
      setLastOrder(order);
      setCart(EMPTY_CART);
      setPreview(null);
    } catch (err) {
      setSlipError(err instanceof Error ? err.message : "Could not place order.");
    } finally {
      setSlipBusy(false);
    }
  }

  async function handleAddFromBrowse(dishId: string) {
    const current = cart.items.find((i) => i.dishId === dishId)?.qty ?? 0;
    await handleSetQty(dishId, current + 1);
  }

  const slipElement = (
    <OrderSlip
      cart={cart}
      preview={preview}
      lastOrder={lastOrder}
      busy={slipBusy}
      error={slipError}
      onChangeQty={(id, qty) => void handleSetQty(id, qty)}
      onClearCart={() => void handleClearCart()}
      onPreview={(approve) => void handlePreview(approve)}
      onPlaceOrder={() => void handlePlaceOrder()}
    />
  );

  const itemCount = cart.items.reduce((sum, i) => sum + i.qty, 0);

  return (
    <div className="counter">
      <section className="chat-pane" aria-label="Chat and menu">
        <div className="mode-strip">
          <div className="row">
            <button
              type="button"
              className={`nav-btn ${tab === "chat" ? "active" : ""}`}
              onClick={() => setTab("chat")}
            >
              Genie chat
            </button>
            <button
              type="button"
              className={`nav-btn ${tab === "browse" ? "active" : ""}`}
              onClick={() => setTab("browse")}
            >
              Browse safe menu
            </button>
          </div>
          <span className="muted">
            {user.city} · {user.diet}
            {user.allergens.length > 0 ? ` · no ${user.allergens.join(", ")}` : ""}
          </span>
        </div>

        <div className="chat-scroll" ref={scrollRef}>
          <div className="chat-inner">
            {tab === "browse" ? (
              <BrowseMenu onAddDish={handleAddFromBrowse} busy={slipBusy} />
            ) : (
              <>
                {messages.length === 0 && (
                  <div className="empty-state">
                    <h2>What are you hungry for?</h2>
                    <p className="muted" style={{ margin: 0 }}>
                      Ask in English or Hinglish. Your diet and allergen rules are always enforced.
                    </p>
                    <div className="example-list">
                      {EXAMPLES.map((ex) => (
                        <button
                          key={ex}
                          type="button"
                          className="example-btn"
                          onClick={() => void sendMessage(ex)}
                        >
                          {ex}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m, idx) =>
                  m.role === "user" ? (
                    <div key={idx} className="msg-user">
                      {m.content}
                    </div>
                  ) : (
                    <div key={idx} className="msg-genie">
                      <p>{m.content}</p>
                      {m.tool_trace && <ToolTrace trace={m.tool_trace} />}
                    </div>
                  ),
                )}

                {sending && <div className="muted">Checking menus and safety rules...</div>}
                {chatError && (
                  <div className="banner-error" role="alert">
                    {chatError}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <form className="composer" onSubmit={handleSubmit}>
          <input
            className="input"
            aria-label="Message Genie"
            placeholder="Ask Genie for food, swaps, or order status..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={sending}
          />
          <button type="submit" className="btn btn-primary" disabled={sending || !input.trim()}>
            Send
          </button>
        </form>

        <button
          type="button"
          className="mobile-slip-bar"
          onClick={() => setSheetOpen(true)}
        >
          <span>{itemCount > 0 ? `Order slip (${itemCount})` : lastOrder ? "Track order" : "Order slip"}</span>
          <span className="num">{itemCount > 0 ? `₹${cart.total}` : "Open"}</span>
        </button>
      </section>

      <aside className="slip-pane">{slipElement}</aside>

      {sheetOpen && (
        <div className="sheet-backdrop" onClick={() => setSheetOpen(false)}>
          <div className="sheet-body" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
              <strong>Your slip</strong>
              <button type="button" className="btn btn-sm" onClick={() => setSheetOpen(false)}>
                Close
              </button>
            </div>
            {slipElement}
          </div>
        </div>
      )}
    </div>
  );
}

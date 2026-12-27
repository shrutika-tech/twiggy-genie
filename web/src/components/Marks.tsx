const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

const LABELS: Record<string, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted by kitchen",
  PREPARING: "Preparing food",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function FoodMark({ type }: { type: string }) {
  const cls = type === "egg" ? "egg" : type === "nonveg" ? "nonveg" : "";
  const label = type === "egg" ? "Contains egg" : type === "nonveg" ? "Non-vegetarian" : "Vegetarian";
  return <span className={`food-mark ${cls}`} role="img" aria-label={label} title={label} />;
}

export function DeliveryTimeline({
  status,
  history,
}: {
  status: string;
  history: { status: string; at: string }[];
}) {
  const doneMap = new Map(history.map((h) => [h.status, h.at]));
  const currentIdx = STAGES.indexOf(status);

  return (
    <ol className="timeline" aria-label="Delivery progress">
      {STAGES.map((stage, idx) => {
        const done = status !== "CANCELLED" ? idx <= currentIdx : doneMap.has(stage);
        const at = doneMap.get(stage);
        return (
          <li key={stage} className={done ? "done" : ""}>
            <span className="tl-dot" aria-hidden="true" />
            <span>
              {LABELS[stage] ?? stage}
              {at && done ? ` · ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
            </span>
          </li>
        );
      })}
      {status === "CANCELLED" && (
        <li className="cancelled">
          <span className="tl-dot" aria-hidden="true" />
          <span>Cancelled</span>
        </li>
      )}
    </ol>
  );
}

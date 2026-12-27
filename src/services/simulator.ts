import { ORDER_STAGES, type OrderStage, type OrderStatus } from "./constants.js";

export interface StatusHistoryEntry {
  status: OrderStatus;
  at: string;
}

export function getSimStepSeconds(): number {
  const parsed = Number(process.env.SIM_STEP_SECONDS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

export function deriveOrderStatus(
  createdAt: Date,
  currentStatus: OrderStatus | string,
  now: Date = new Date(),
  stepSeconds: number = getSimStepSeconds(),
): OrderStatus {
  if (currentStatus === "CANCELLED") return "CANCELLED";
  const elapsedSeconds = Math.max(0, (now.getTime() - createdAt.getTime()) / 1000);
  const stageIndex = Math.min(
    ORDER_STAGES.length - 1,
    Math.floor(elapsedSeconds / stepSeconds),
  );
  return ORDER_STAGES[stageIndex];
}

export function deriveStatusHistory(
  createdAt: Date,
  currentStatus: OrderStatus | string,
  cancelledAt: Date | null | undefined,
  now: Date = new Date(),
  stepSeconds: number = getSimStepSeconds(),
): StatusHistoryEntry[] {
  const stepMs = stepSeconds * 1000;
  const endTime = currentStatus === "CANCELLED" && cancelledAt ? cancelledAt : now;
  const elapsedMs = Math.max(0, endTime.getTime() - createdAt.getTime());
  const reachedIndex = Math.min(ORDER_STAGES.length - 1, Math.floor(elapsedMs / stepMs));

  const history: StatusHistoryEntry[] = [];
  for (let i = 0; i <= reachedIndex; i++) {
    history.push({
      status: ORDER_STAGES[i] as OrderStage,
      at: new Date(createdAt.getTime() + i * stepMs).toISOString(),
    });
  }

  if (currentStatus === "CANCELLED") {
    history.push({
      status: "CANCELLED",
      at: (cancelledAt ?? endTime).toISOString(),
    });
  }

  return history;
}

export function canCancelStatus(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

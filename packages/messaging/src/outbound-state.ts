import type { DeliveryState } from "./types.js";

const transitions: Readonly<Record<DeliveryState, ReadonlySet<DeliveryState>>> = {
  queued: new Set(["sending", "cancelled"]),
  sending: new Set(["accepted", "failed", "uncertain", "cancelled"]),
  accepted: new Set(["delivered", "read"]),
  delivered: new Set(["read"]),
  read: new Set(),
  failed: new Set(),
  uncertain: new Set(),
  cancelled: new Set(),
};

export function canTransitionDelivery(
  from: DeliveryState,
  to: DeliveryState,
): boolean {
  return from === to || transitions[from].has(to);
}

export function isReceiptRegression(
  from: DeliveryState,
  to: DeliveryState,
): boolean {
  const receiptRank: Partial<Record<DeliveryState, number>> = {
    accepted: 1,
    delivered: 2,
    read: 3,
  };
  const fromRank = receiptRank[from];
  const toRank = receiptRank[to];
  return fromRank !== undefined && toRank !== undefined && toRank < fromRank;
}

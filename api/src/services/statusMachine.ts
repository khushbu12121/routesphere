import type { Role } from "../middleware/auth.js";

export const STATUSES = ["created", "assigned", "picked_up", "in_transit", "out_for_delivery", "delivered", "delayed", "failed_delivery", "cancelled"] as const;
export type ShipmentStatus = (typeof STATUSES)[number];

/** Allowed lifecycle transitions. Anything not listed is rejected by the API with 409 INVALID_TRANSITION. */
export const TRANSITIONS: Record<ShipmentStatus, ShipmentStatus[]> = {
  created: ["assigned", "cancelled"],
  assigned: ["picked_up", "delayed", "cancelled"],
  picked_up: ["in_transit", "delayed"],
  in_transit: ["out_for_delivery", "delayed"],
  out_for_delivery: ["delivered", "failed_delivery", "delayed"],
  delayed: ["in_transit", "out_for_delivery", "delivered", "failed_delivery", "cancelled"],
  failed_delivery: ["out_for_delivery", "cancelled"],
  delivered: [],
  cancelled: [],
};

export const ACTIVE_STATUSES: ShipmentStatus[] = ["assigned", "picked_up", "in_transit", "out_for_delivery", "delayed"];
export const TERMINAL_STATUSES: ShipmentStatus[] = ["delivered", "cancelled"];

export function canTransition(from: ShipmentStatus, to: ShipmentStatus) {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** Which roles may request a target status via PATCH /status (assigned/delivered have dedicated endpoints). */
const ROLE_TARGETS: Record<Role, ShipmentStatus[]> = {
  admin: ["picked_up", "in_transit", "out_for_delivery", "delayed", "failed_delivery", "cancelled"],
  dispatcher: ["picked_up", "in_transit", "out_for_delivery", "delayed", "failed_delivery", "cancelled"],
  warehouse: ["picked_up"],
  driver: ["picked_up", "in_transit", "out_for_delivery", "failed_delivery", "delayed"],
  customer: [],
};
export const roleMaySet = (role: Role, to: ShipmentStatus) => ROLE_TARGETS[role].includes(to);

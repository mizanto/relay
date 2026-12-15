import type { Request } from "../core/types.ts";
import { isCleanCheckout, type Checkout } from "./checkout.ts";
import type { Reservation } from "./state.ts";

export type Launch = { isolation: Reservation["isolation"]; reservation: Reservation };

/**
 * The only place that chooses isolation. Dispatch arguments and slot reservations both use its result.
 * A reader gets a worktree in a clean Git checkout and a shared checkout otherwise. A writer gets a
 * shared checkout unless the request asks for a worktree. A worktree needs a Git checkout.
 */
export function planLaunch(request: Request, checkout: Checkout, maxChildren: number,
  clean: (path: string) => boolean = isCleanCheckout): Launch | undefined {
  let isolation: Launch["isolation"];
  if (request.access === "read") {
    isolation = checkout.git && clean(checkout.path) ? "worktree" : "shared";
  } else if (request.isolation === "worktree") {
    if (!checkout.git) return undefined;
    isolation = "worktree";
  } else {
    isolation = "shared";
  }
  return { isolation, reservation: { access: request.access, isolation, maxChildren } };
}

import { resolveCheckout } from "../../src/cli/checkout.ts";
import { recordReservation } from "./record-reservation.ts";

const [directory, project, id, mode, stay, isolation] = process.argv.slice(2) as [string, string, string, "read" | "write", string?, ("shared" | "worktree")?];
const checkout = resolveCheckout(project);
const result = recordReservation(directory, {
  id, checkout, category: "implement_feature", now: Date.now(),
  decision: { action: "delegate", reasons: [], excluded: [] },
  reservation: { access: mode, isolation: isolation ?? "shared", maxChildren: 2 },
});
console.log(JSON.stringify(result));
if (stay) process.stdin.resume();

import { resolveCheckout } from "../../src/cli/checkout.ts";
import { withState } from "../../src/cli/state.ts";

const [directory, project, id, mode, stay] = process.argv.slice(2) as [string, string, string, "read" | "write", string?];
const checkout = resolveCheckout(project);
const result = withState(directory, (state) => state.recordDecision({
  id, checkout, category: "implement_feature", now: Date.now(),
  decision: { action: "delegate", reasons: [], excluded: [] },
  reservation: { access: mode, isolation: "shared", maxChildren: 2 },
}));
console.log(JSON.stringify(result));
if (stay) process.stdin.resume();

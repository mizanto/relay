import { resolveCheckout } from "../../src/cli/checkout.ts";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { readCatalog } from "../../src/cli/route.ts";
import { withState } from "../../src/cli/state.ts";
import { selectRoute } from "../../src/core/route.ts";
import { requestSchema } from "../../src/core/types.ts";

const [directory, policyPath, catalogPath, id] = process.argv.slice(2) as [string, string, string, string];
const request = requestSchema.parse(JSON.parse(process.argv[6]!));
const policy = readPolicy(policyPath);
const catalog = readCatalog(catalogPath);
const now = Date.now();
const checkout = resolveCheckout(request.project);
const decision = selectRoute({ policy, request, catalog, now });
console.log(JSON.stringify(withState(directory, (state) => state.recordDecision({
  id, checkout, category: request.category, now, decision, request,
  reservation: { access: request.access, isolation: "shared", maxChildren: 2 },
}))));

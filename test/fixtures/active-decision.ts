import { resolveCheckout } from "../../src/cli/checkout.ts";
import { readPolicy } from "../../src/cli/policy-file.ts";
import { readCatalog } from "../../src/cli/catalog-source.ts";
import { recordReservation } from "./record-reservation.ts";
import { selectRoute } from "../../src/core/route.ts";
import { requestSchema } from "../../src/core/types.ts";

const [directory, policyPath, catalogPath, id] = process.argv.slice(2) as [string, string, string, string];
const request = requestSchema.parse(JSON.parse(process.argv[6]!));
if (!("category" in request)) throw new Error("Expected a category request");
const policy = readPolicy(policyPath);
const catalog = readCatalog(catalogPath);
const now = Date.now();
const checkout = resolveCheckout(request.project);
const decision = selectRoute({ policy, request, catalog, now });
console.log(JSON.stringify(recordReservation(directory, {
  id, checkout, category: request.category, now, decision, request,
  reservation: { access: request.access, isolation: "shared", maxChildren: 2 },
})));

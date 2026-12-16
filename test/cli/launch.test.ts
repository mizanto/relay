import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDispatch } from "../../src/adapters/t3/dispatch.ts";
import type { Checkout } from "../../src/cli/checkout.ts";
import { planLaunch } from "../../src/cli/launch.ts";
import type { CategoryRequest, ResolvedRoute } from "../../src/core/types.ts";

const git: Checkout = { id: "g", path: "/repo", git: true };
const plain: Checkout = { id: "p", path: "/folder", git: false };
const request = (access: "read" | "write", isolation?: "worktree"): CategoryRequest =>
  ({ category: "routine_review", size: "normal", risk: "low", access, needs: [], project: "/repo", depth: 0, isolation });
const route: ResolvedRoute = { role: "sonnet", effort: "medium", source: "primary", provider: "anthropic",
  instance: "claude", model: "claude-sonnet-5-5" };

test("a reader gets a worktree in a clean Git checkout and a shared checkout otherwise", () => {
  assert.equal(planLaunch(request("read"), git, 2, () => true)?.isolation, "worktree");
  assert.equal(planLaunch(request("read"), git, 2, () => false)?.isolation, "shared");
  assert.equal(planLaunch(request("read"), plain, 2, () => true)?.isolation, "shared");
  assert.equal(planLaunch(request("read", "worktree"), git, 2, () => false)?.isolation, "shared");
});

test("a writer gets a shared checkout unless the request asks for a worktree", () => {
  assert.equal(planLaunch(request("write"), git, 2, () => true)?.isolation, "shared");
  assert.equal(planLaunch(request("write"), git, 2, () => false)?.isolation, "shared");
  assert.equal(planLaunch(request("write", "worktree"), git, 2, () => false)?.isolation, "worktree");
  assert.equal(planLaunch(request("write", "worktree"), plain, 2, () => false), undefined);
});

test("dispatch and slot reservation use the same isolation", () => {
  for (const access of ["read", "write"] as const) {
    for (const checkout of [git, plain]) {
      for (const clean of [true, false]) {
        for (const isolation of [undefined, "worktree"] as const) {
          const launch = planLaunch(request(access, isolation), checkout, 2, () => clean);
          if (!launch) continue;
          const dispatch = buildDispatch({ route, request: request(access, isolation), decisionId: "d", attempt: 1,
            isolation: launch.isolation });
          assert.equal(dispatch?.isolation, launch.reservation.isolation);
          assert.equal(launch.reservation.access, access);
        }
      }
    }
  }
});

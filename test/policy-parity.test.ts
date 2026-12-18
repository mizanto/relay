import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readPolicy } from "../src/cli/policy-file.ts";
import type { RouteSpec } from "../src/core/policy.ts";

const markdown = readFileSync(new URL("../docs/model-routing/policy.md", import.meta.url), "utf8");
const policy = readPolicy(new URL("../config/policy.toml", import.meta.url));

function routes(cell: string): RouteSpec[] {
  return cell.replace(/, then expert$/i, "").split(" or ").flatMap((route) => {
    if (/^expert$/i.test(route)) return [];
    const match = /^(\w+) ([LMH])$/.exec(route);
    assert.ok(match, `Invalid route in the policy table: ${route}`);
    const effort = { L: "low", M: "medium", H: "high" } as const;
    return [{ role: match[1]!.toLowerCase(), effort: effort[match[2] as keyof typeof effort] }];
  });
}

test("all 36 documented rows and every route match policy.toml", () => {
  const rows = [...markdown.matchAll(/^\| (\d+) \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|/gm)];
  const entries = Object.values(policy.tasks).sort((a, b) => a.row - b.row);
  const conditionalRow = markdown.match(/^When OpenCode Go is off or disabled for row (\d+),/m)?.[1];
  assert.equal(rows.length, 36);
  assert.equal(entries.length, rows.length);
  for (const [index, [, row, label, primary, fallback, escalation]] of rows.entries()) {
    assert.deepEqual(entries[index], {
      row: Number(row),
      label,
      primary: routes(primary!)[0],
      ...(row === conditionalRow ? { primary_requires_provider: true } : {}),
      fallback: routes(fallback!),
      escalation: routes(escalation!),
      human_review: /expert/i.test(escalation!),
    }, `Row ${row}: ${label}`);
  }
});

test("the documented model IDs match policy roles", () => {
  const models = [...markdown.matchAll(/^\| (\w+) \| \`([^\x60]+)\` \|/gm)];
  assert.equal(models.length, 9);
  assert.deepEqual(
    Object.fromEntries(models.map(([, role, model]) => [role!.toLowerCase(), model])),
    Object.fromEntries(Object.entries(policy.roles).map(([role, config]) => [role, config.model])),
  );
});

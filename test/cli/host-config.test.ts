import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readHostConfig } from "../../src/cli/host-config.ts";
import { applyBillingGate } from "../../src/core/billing.ts";
import type { Decision } from "../../src/core/types.ts";

const now = Date.parse("2026-12-15T00:00:00Z");
const decision: Decision = {
  action: "delegate", reasons: [], excluded: [],
  route: { model: "model", instance: "local", provider: "example", role: "role", effort: "medium", source: "primary" },
};

test("only a current explicit subscription attestation permits delegation", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "relay-hosts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "hosts.toml");
  const check = () => applyBillingGate(decision, readHostConfig(path), now).action;
  assert.equal(check(), "manual");
  const header = 'attestation_days = 7\n[t3.instances.local]\nprovider = "example"\n';
  const confirmation = 'sign_in = "subscription"\nbilling = "included_only"\n';
  for (const [body, expected] of [
    ['', 'manual'],
    ['sign_in = "subscription"\nverified_on = 2026-12-14', 'manual'],
    [confirmation + 'verified_on = 2026-12-14', 'delegate'],
    [confirmation + 'verified_on = 2026-12-08', 'manual'],
    [confirmation + 'verified_on = 2026-12-16', 'manual'],
    [confirmation + 'verified_on = 2026-12-14\ninvalidated = true', 'manual'],
    [confirmation.replace("subscription", "api_key") + 'verified_on = 2026-12-14', 'manual'],
  ]) {
    writeFileSync(path, header + body);
    assert.equal(check(), expected, body);
  }
  writeFileSync(path, header + '[t3.instances.other]\nprovider = "example"\n');
  assert.throws(() => readHostConfig(path), /one instance per provider/);
});

test("instance projects are optional and must be absolute paths", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "relay-hosts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, "hosts.toml");
  const header = '[t3.instances.opencode]\nprovider = "opencode-go"\n';
  writeFileSync(path, header);
  assert.equal(readHostConfig(path).instances.opencode?.projects, undefined);
  const project = join(directory, "project");
  writeFileSync(path, header + `projects = ${JSON.stringify([project])}\n`);
  assert.deepEqual(readHostConfig(path).instances.opencode?.projects, [project]);
  writeFileSync(path, header + 'projects = ["relative/project"]\n');
  assert.throws(() => readHostConfig(path), /Invalid hosts.toml configuration/);
});

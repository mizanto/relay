import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { effortSchema } from "../../src/core/policy.ts";

const markdown = readFileSync(new URL("../../docs/model-routing/policy.md", import.meta.url), "utf8");
const base = parse(readFileSync(new URL("../../config/policy.toml", import.meta.url), "utf8")) as Record<string, any>;

/** The documented OpenRouter example: its TOML block plus the fallback table, applied to the shipped policy. */
export function documentedMeteredPolicy(): Record<string, any> {
  const section = markdown.slice(markdown.indexOf("## Optional metered fallback (OpenRouter)"));
  const block = /```toml\n([\s\S]*?)```/.exec(section)?.[1];
  assert.ok(block, "The metered example has a TOML block");
  const example = parse(block) as Record<string, any>;
  const input = structuredClone(base);
  Object.assign(input.providers, example.providers);
  Object.assign(input.roles, example.roles);
  input.limits.forbidden_models.push("openrouter/anthropic/claude-fable-5.2");
  const rows = [...section.matchAll(/^\| ([a-z_]+) \| ([a-z-]+) (low|medium|high) \|$/gm)];
  assert.ok(rows.length >= 5, "The metered example lists appended fallbacks");
  for (const [, task, role, effort] of rows) {
    assert.ok(input.tasks[task!], `Unknown task ${task}`);
    input.tasks[task!].fallback.push({ role, effort: effortSchema.parse(effort) });
  }
  return input;
}


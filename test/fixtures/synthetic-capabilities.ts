import { readFileSync } from "node:fs";

/**
 * A T3 capabilities fixture with the Claude 5.5 IDs swapped for the shipped policy's 5.6 IDs.
 * The result is synthetic: T3 has not been observed advertising the 5.6 models.
 * The files in t3/ keep their original IDs, and OpenCode's `anthropic/` IDs are not touched.
 */
export function syntheticCapabilities(name: string): any {
  const text = readFileSync(new URL(`./t3/${name}`, import.meta.url), "utf8");
  return JSON.parse(text.replace(/"claude-(sonnet|opus)-5-5"/g, '"claude-$1-5-6"'));
}

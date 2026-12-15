import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { parsePolicy, type Policy } from "../core/policy.ts";

export function readPolicy(path: string | URL): Policy {
  try {
    return parsePolicy(parse(readFileSync(path, "utf8")));
  } catch (error) {
    throw new Error(`Invalid policy at ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

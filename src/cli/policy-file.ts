import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import { parsePolicy, type Policy } from "../core/policy.ts";

export function readPolicy(path: string | URL): Policy {
  let input;
  try {
    input = parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error("Cannot read or parse policy.toml");
  }
  return parsePolicy(input);
}

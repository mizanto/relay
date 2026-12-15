import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync, statSync } from "node:fs";

export type Checkout = { id: string; path: string; git: boolean };

export function gitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" };
  for (const key of Object.keys(env)) {
    if (key.startsWith("GIT_") && key !== "GIT_OPTIONAL_LOCKS") delete env[key];
  }
  // Read-only Git commands do not need checkout-configured executables.
  env.GIT_CONFIG_COUNT = "2";
  env.GIT_CONFIG_KEY_0 = "core.fsmonitor";
  env.GIT_CONFIG_VALUE_0 = "false";
  env.GIT_CONFIG_KEY_1 = "core.hooksPath";
  env.GIT_CONFIG_VALUE_1 = "/dev/null";
  return env;
}

export function projectId(path: string): string {
  return createHash("sha256").update(path).digest("hex");
}

export function resolveCheckout(project: string): Checkout {
  let path = realpathSync.native(project);
  if (!statSync(path).isDirectory()) throw new Error("Project must be a directory");
  const result = spawnSync("git", ["-C", path, "rev-parse", "--show-toplevel"], {
    encoding: "utf8", env: gitEnvironment(), timeout: 5000,
  });
  const git = result.status === 0;
  if (git) {
    path = realpathSync.native(result.stdout.replace(/\n$/, ""));
  } else if (result.error || !result.stderr?.startsWith("fatal: not a git repository")) {
    throw new Error("Cannot determine Git checkout");
  }
  return { path, id: projectId(path), git };
}

/** True only when Git confirms that nothing is modified, staged, or untracked (ignored files don't count). */
export function isCleanCheckout(path: string): boolean {
  const result = spawnSync("git", ["-C", path, "status", "--porcelain=v1", "-z", "--untracked-files=normal"], {
    env: gitEnvironment(), timeout: 5000, maxBuffer: 64 * 1024 * 1024,
  });
  return !result.error && result.status === 0 && result.stdout.length === 0;
}

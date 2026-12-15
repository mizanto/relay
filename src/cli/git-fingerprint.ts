import { spawnSync } from "node:child_process";
import { createHash, type Hash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readlinkSync, readSync } from "node:fs";
import { gitEnvironment, resolveCheckout } from "./checkout.ts";

export type GitFingerprint = { head: string | null; index: string; files: string };

function git(path: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", path, ...args], {
    env: gitEnvironment(), timeout: 5000, maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.signal) throw new Error("Cannot read Git fingerprint");
  return result;
}

function output(path: string, ...args: string[]): Buffer {
  const result = git(path, ...args);
  if (result.status !== 0) throw new Error("Cannot read Git fingerprint");
  return result.stdout;
}

function nulPaths(list: Buffer): Buffer[] {
  const paths = [];
  for (let start = 0, end = list.indexOf(0); end !== -1; end = list.indexOf(0, start)) {
    paths.push(list.subarray(start, end));
    start = end + 1;
  }
  return paths;
}

function field(hash: Hash, value: string | Buffer): void {
  const bytes = typeof value === "string" ? Buffer.from(value) : value;
  hash.update(String(bytes.length)).update(":").update(bytes);
}

function fileDigest(path: Buffer, scratch: Buffer): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) throw new Error("File changed during fingerprint");
    const hash = createHash("sha256");
    for (let length = readSync(fd, scratch); length > 0; length = readSync(fd, scratch)) {
      hash.update(scratch.subarray(0, length));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

function fileState(root: string, name: Buffer, scratch: Buffer): string | Buffer {
  // Git uses slash separators and may include a trailing slash for an embedded repository.
  if (name.at(-1) === 47) name = name.subarray(0, -1);
  const prefix = Buffer.from(`${root}/`);
  try {
    for (let i = name.indexOf(47); i !== -1; i = name.indexOf(47, i + 1)) {
      if (!lstatSync(Buffer.concat([prefix, name.subarray(0, i)])).isDirectory()) return "obstructed";
    }
    const path = Buffer.concat([prefix, name]);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return Buffer.concat([Buffer.from("link:"), readlinkSync(path, { encoding: "buffer" })]);
    if (stat.isFile()) return `file:${stat.mode}:${fileDigest(path, scratch)}`;
    if (stat.isDirectory()) {
      const directory = path.toString();
      if (!Buffer.from(directory).equals(path)) throw new Error("Cannot read embedded repository path");
      const nested = resolveCheckout(directory);
      return nested.git && nested.path !== root
        ? `git:${JSON.stringify(fingerprintGit(nested.path))}` : "directory";
    }
    throw new Error("Cannot fingerprint an unsupported file type");
  } catch (error) {
    if (error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR")) {
      return "missing";
    }
    throw error;
  }
}

function fingerprintGit(path: string): GitFingerprint {
  const head = git(path, "rev-parse", "--verify", "--quiet", "HEAD");
  if (head.status !== 0 && head.status !== 1) throw new Error("Cannot read Git HEAD");
  const index = output(path, "ls-files", "--stage", "-v", "-z");
  const names = nulPaths(output(path, "ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate", "-z"))
    .sort(Buffer.compare);
  const files = createHash("sha256");
  const scratch = Buffer.alloc(64 * 1024);
  for (const name of names) {
    field(files, name);
    field(files, fileState(path, name, scratch));
  }
  return {
    head: head.status === 0 ? head.stdout.toString("ascii").trim() : null,
    index: createHash("sha256").update(index).digest("hex"),
    files: files.digest("hex"),
  };
}

export function fingerprintCheckout(project: string): GitFingerprint | undefined {
  const checkout = resolveCheckout(project);
  return checkout.git ? fingerprintGit(checkout.path) : undefined;
}

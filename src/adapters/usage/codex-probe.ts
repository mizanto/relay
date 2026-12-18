// Runs as its own process: `codex app-server` answers only while its stdin stays open, and routing is synchronous.
// Prints the result of `account/rateLimits/read` as JSON and exits 0, or exits 1 without output.
import { spawn } from "node:child_process";

const command = JSON.parse(process.argv[2] ?? '["codex","app-server"]') as string[];
const timeout = Number(process.argv[3] ?? 5000);
const [executable, ...args] = command;
let done = false;

function finish(code: number, output?: string): void {
  if (done) return;
  done = true;
  clearTimeout(timer);
  child.kill();
  if (output === undefined) process.exit(code);
  process.stdout.write(output, () => process.exit(code));
}

const child = spawn(executable!, args, { stdio: ["pipe", "pipe", "ignore"] });
const timer = setTimeout(() => finish(1), timeout);
let buffer = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk: string) => {
  buffer += chunk;
  for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    let message: { id?: unknown; result?: unknown };
    try {
      message = JSON.parse(line) as typeof message;
    } catch {
      continue;
    }
    if (message.id === 1) finish(message.result ? 0 : 1, message.result ? JSON.stringify(message.result) : undefined);
  }
});
child.on("error", () => finish(1));
child.on("exit", () => finish(1));
child.stdin.on("error", () => finish(1));
child.stdin.write([
  { id: 0, method: "initialize", params: { clientInfo: { name: "relay", title: null, version: "0" } } },
  { method: "initialized" },
  { id: 1, method: "account/rateLimits/read" },
].map((message) => JSON.stringify(message)).join("\n") + "\n");

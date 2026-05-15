import { spawn } from "node:child_process";
/**
 * Small CLI smoke test for local development.
 * It sends initialize -> tools/list and prints the server response.
 */
async function main(): Promise<void> {
  const child = spawn("node", ["dist/index.js"], {
    stdio: ["pipe", "pipe", "inherit"],
  });

  const initializeRequest = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: {
        name: "local-smoke-test",
        version: "1.0.0",
      },
    },
  };

  const listToolsRequest = {
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {},
  };

  child.stdin.write(`${JSON.stringify(initializeRequest)}\n`);
  child.stdin.write(`${JSON.stringify(listToolsRequest)}\n`);
  child.stdin.end();

  let stdout = "";

  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });

  const exitCode = await new Promise<number>((resolve) => {
    child.on("close", (code) => resolve(code ?? 0));
  });

  process.stdout.write(stdout);

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

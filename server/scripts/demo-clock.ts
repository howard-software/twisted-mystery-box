/**
 * Demo clock: move the chain's clock, or wipe the chain.
 *
 *   bun run scripts/demo-clock.ts advance 86400   # +1 day
 *   bun run scripts/demo-clock.ts reset           # surfnet_resetNetwork
 *
 * Runs inside the API container (`docker compose exec server …`) so it reaches
 * the validator over the compose network. That matters on a hosted demo: the
 * edge gateway blocks `surfnet_*` from the browser, and `/api/dev/time-travel`
 * is off when DEV_TOOLS=false, but this path is the operator's own.
 */
import { config } from "../src/config";
import { timeTravel } from "../src/solana";

async function call(method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(config.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = (await response.json()) as { result?: unknown; error?: { message?: string } };
  if (payload.error) throw new Error(`${method}: ${payload.error.message ?? "unknown error"}`);
  return payload.result;
}

async function main(): Promise<void> {
  const [command, rawSeconds] = process.argv.slice(2);

  if (command === "advance") {
    const seconds = Math.floor(Number(rawSeconds ?? 86_400));
    if (!Number.isFinite(seconds) || seconds <= 0) {
      throw new Error("advance needs a positive number of seconds");
    }
    const target = await timeTravel(seconds);
    console.log(
      `advanced ${seconds}s — chain now ${new Date(target).toISOString().replace(".000Z", "Z")}`,
    );
    return;
  }

  if (command === "reset") {
    // Wipes every account, including the program and GlobalConfig: the
    // deployer has to run again before the app works.
    await call("surfnet_resetNetwork", []);
    console.log("chain reset");
    return;
  }

  throw new Error("usage: demo-clock.ts <advance [seconds] | reset>");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

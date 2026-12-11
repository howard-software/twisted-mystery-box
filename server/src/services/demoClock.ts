import { config } from "../config";
import { timeTravel } from "../solana";

/**
 * The hosted demo clock.
 *
 * `deploy/demo-tick.sh` needs a host crontab and `docker compose exec`, which a
 * PaaS that owns the containers (Coolify, Railway, Dokku) cannot offer. This is
 * the same one-day-a-minute loop driven from inside the API instead: a timer,
 * no route, so no cheatcode becomes reachable from the browser.
 *
 * Both knobs are env-gated and default to off, because a clock that runs away
 * from the wall clock is a bug on anything but this throwaway validator. The
 * chain keeps its offset across an API restart — Surfpool owns the time — so a
 * restart resumes the loop rather than rewinding it.
 *
 * `DEMO_CLOCK_TICKS` caps the run the way `TICKS` caps the script: the script
 * answers the cap by wiping the chain and redeploying, which needs a docker
 * socket this process does not have, so here the loop simply stops and says so.
 * Redeploying the stack is the reset.
 */
export interface DemoClockHandle {
  stop: () => void;
}

export function startDemoClock(): DemoClockHandle | null {
  if (!config.demoClockEnabled) return null;

  const { demoClockSeconds: seconds, demoClockIntervalMs: intervalMs } = config;
  const cap = config.demoClockTicks;
  let ticks = 0;
  let advancing = false;
  let finished = false;

  console.log(
    `[demo-clock] chain +${seconds}s every ${Math.round(intervalMs / 1000)}s` +
      (cap > 0 ? `, ${cap} ticks then stop` : "") +
      " (hosted replacement for deploy/demo-tick.sh)",
  );

  const timer = setInterval(() => {
    // A slow validator must not stack jumps: one advance at a time.
    if (advancing || finished) return;
    advancing = true;
    void (async () => {
      try {
        const timestamp = await timeTravel(seconds);
        ticks += 1;
        if (ticks === 1 || ticks % 10 === 0) {
          const driftHours = Math.round((timestamp / 1000 - Date.now() / 1000) / 3600);
          console.log(
            `[demo-clock] tick ${ticks}: chain clock ${driftHours >= 0 ? "+" : ""}${driftHours}h vs wall`,
          );
        }
        if (cap > 0 && ticks >= cap) {
          finished = true;
          clearInterval(timer);
          console.log(
            `[demo-clock] ${ticks} ticks done — the chain stays where it is. ` +
              "Redeploy the stack to wipe it and start a fresh cycle.",
          );
        }
      } catch (error) {
        console.warn(
          "[demo-clock] advance failed:",
          error instanceof Error ? error.message : error,
        );
      } finally {
        advancing = false;
      }
    })();
  }, intervalMs);

  return { stop: () => clearInterval(timer) };
}

import { useAppConfig } from "../../lib/appConfig";
import { useChainClock } from "../../hooks/useChainClock";
import { shortenAddress } from "../../lib/format";
import { Badge } from "../ui/Badge";

/**
 * The chain clock, on the homepage.
 *
 * Vesting is measured against the validator's clock, and a Surfpool demo can
 * move it (the demo loop advances a day a minute), so this strip shows the
 * chain's own date/time plus how far it has drifted from the browser's. The
 * rest of the row is the deployment a visitor is actually talking to.
 */

const UTC_DATE = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const UTC_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** 2d 3h / 5h 12m / 41m — enough to read at a glance. */
function span(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

function drift(seconds: number): { tone: "unsealed" | "warn" | "new"; label: string } {
  if (Math.abs(seconds) < 120) return { tone: "unsealed", label: "in sync with wall clock" };
  if (seconds > 0) return { tone: "warn", label: `+${span(seconds)} ahead of wall clock` };
  return { tone: "new", label: `${span(-seconds)} behind wall clock` };
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="chain-bar__fact">
      <div className="chain-bar__value mono">{value}</div>
      <div className="stat__label">{label}</div>
    </div>
  );
}

export function ChainStatusBar() {
  const { config } = useAppConfig();
  const { chainNow, driftSecs, slot, epoch, error } = useChainClock();

  const at = new Date(chainNow * 1000);
  const state = drift(driftSecs);

  return (
    <section className="card chain-bar" aria-label="Chain status">
      <div className="chain-bar__clock">
        <div className="stat__label">chain time · UTC</div>
        {error ? (
          <div className="chain-bar__time mono">--:--:--</div>
        ) : (
          <div className="chain-bar__time mono">{UTC_TIME.format(at)}</div>
        )}
        <div className="row row--wrap" style={{ gap: 10 }}>
          <span className="small muted">{UTC_DATE.format(at)}</span>
          {error ? <Badge tone="warn">clock unavailable</Badge> : <Badge tone={state.tone} dot>{state.label}</Badge>}
        </div>
      </div>

      <div className="chain-bar__facts">
        <Fact label="slot" value={slot === null ? "—" : slot.toLocaleString("en-GB")} />
        <Fact label="epoch" value={epoch === null ? "—" : String(epoch)} />
        <Fact label="cluster" value={config?.cluster ?? "localnet"} />
        <Fact label="swaps" value={config?.swapProvider ?? "—"} />
      </div>

      <p className="chain-bar__note tiny dim">
        Surfpool mainnet fork — boxes unlock against this clock, not your browser&apos;s.
        {config?.programId ? ` Program ${shortenAddress(config.programId, 6)}.` : ""}
      </p>
    </section>
  );
}

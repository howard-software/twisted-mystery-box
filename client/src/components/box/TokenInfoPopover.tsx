import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, type TokenProfile } from "../../lib/api";

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { profile: TokenProfile; at: number }>();
const POPOVER_WIDTH = 344;

const currency = (value: number, code: "EUR" | "USD", compact = false) => {
  // Sub-cent tokens need their significant digits or they read as €0.00.
  const tiny = !compact && value !== 0 && Math.abs(value) < 0.01;
  return new Intl.NumberFormat(code === "USD" ? "en-US" : "en-IE", {
    style: "currency",
    currency: code,
    ...(compact ? { notation: "compact" as const } : {}),
    maximumFractionDigits: compact ? 2 : tiny ? 8 : 2,
    minimumFractionDigits: tiny ? 6 : 2,
  }).format(value);
};

const pct = (value: number) => `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;

function money(value: number | null, compact = false): string {
  if (value == null) return "—";
  return currency(value, "EUR", compact);
}

function usd(value: number | null): string {
  if (value == null) return "—";
  return currency(value, "USD");
}

function date(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Clickable token identity: opens a popover with the CoinGecko record for the
 * mint (price in euro, performance, caps). Anchored to the trigger with a
 * portal so the modal's scroll container cannot clip it.
 */
export function TokenInfoPopover({
  mint,
  symbol,
  className,
  children,
}: {
  mint: string;
  symbol?: string;
  className?: string;
  children: ReactNode;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState<TokenProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; placement: "below" | "above" }>({
    left: 0,
    top: 0,
    placement: "below",
  });

  const load = useCallback(async () => {
    const hit = cache.get(mint);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      setProfile(hit.profile);
      setError(null);
      return;
    }
    setLoading(true);
    try {
      const response = await api.tokenProfile(mint, symbol);
      cache.set(mint, { profile: response.profile, at: Date.now() });
      setProfile(response.profile);
      setError(null);
    } catch (caught) {
      setProfile(null);
      setError(caught instanceof Error ? caught.message : "no CoinGecko data");
    } finally {
      setLoading(false);
    }
  }, [mint, symbol]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setProfile(null);
      setError(null);
      void load();
    }
  };

  // Place under the trigger, then flip above if the panel would run off-screen.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const height = panelRef.current?.offsetHeight ?? 360;
    const below = rect.bottom + 8;
    const placement: "below" | "above" =
      below + height > window.innerHeight - 8 && rect.top - height - 8 > 8 ? "above" : "below";
    const left = Math.min(
      Math.max(rect.left, 8),
      Math.max(8, window.innerWidth - POPOVER_WIDTH - 8),
    );
    setPos({
      left,
      top: placement === "below" ? below : Math.max(8, rect.top - height - 8),
      placement,
    });
  }, [open, profile, loading, error]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onScroll = () => setOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  const header = (
    <>
      <span className="token-info__avatar" aria-hidden>
        {profile?.image ? <img src={profile.image} alt="" /> : symbol?.slice(0, 3).toUpperCase() ?? "?"}
      </span>
      <span className="stack" style={{ gap: 0, minWidth: 0 }}>
        <span className="token-info__symbol">{profile?.symbol ?? symbol ?? "Token"}</span>
        <span className="tiny dim token-info__name">{profile?.name ?? "CoinGecko details"}</span>
      </span>
      <span className="token-info__chev" aria-hidden>
        ⌄
      </span>
    </>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`token-info__trigger${className ? ` ${className}` : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        {children ?? header}
      </button>

      {open
        ? createPortal(
            <div
              ref={panelRef}
              className="info-pop"
              role="dialog"
              aria-label={`CoinGecko data for ${profile?.symbol ?? symbol ?? "token"}`}
              style={{ left: pos.left, top: pos.top, width: POPOVER_WIDTH }}
            >
              <div className="info-pop__head">
                <span className="info-pop__img" aria-hidden>
                  {profile?.image ? (
                    <img src={profile.image} alt="" />
                  ) : (
                    (profile?.symbol ?? symbol ?? "?").slice(0, 3).toUpperCase()
                  )}
                </span>
                <span className="stack" style={{ gap: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 650 }}>{profile?.symbol ?? symbol ?? "Token"}</span>
                  <span className="tiny dim">
                    {profile?.name ?? "no CoinGecko record"}
                    {profile?.rank ? ` · #${profile.rank}` : ""}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm info-pop__close"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                >
                  ✕
                </button>
              </div>

              {loading ? <p className="tiny dim" style={{ marginTop: 12 }}>Loading CoinGecko data…</p> : null}

              {error ? (
                <div className="stack" style={{ gap: 6, marginTop: 12 }}>
                  <p className="small" style={{ color: "var(--red)" }}>
                    CoinGecko has no record for this mint.
                  </p>
                  <p className="tiny dim mono">{mint}</p>
                </div>
              ) : null}

              {profile && !loading ? (
                <>
                  <div className="info-pop__price">
                    {money(profile.priceEur)}
                    <span className="dim"> / {usd(profile.priceUsd)}</span>
                  </div>
                  <p className="tiny dim">
                    {profile.matchedBy === "symbol"
                      ? "matched by ticker — CoinGecko does not list this exact mint"
                      : "price in euro, USD beside it"}
                  </p>

                  <table className="info-table">
                    <tbody>
                      <tr>
                        <td>1h</td>
                        <td className={profile.change1h != null && profile.change1h < 0 ? "down" : "up"}>
                          {profile.change1h != null ? pct(profile.change1h) : "—"}
                        </td>
                      </tr>
                      <tr>
                        <td>24h</td>
                        <td
                          className={profile.change24h != null && profile.change24h < 0 ? "down" : "up"}
                        >
                          {profile.change24h != null ? pct(profile.change24h) : "—"}
                        </td>
                      </tr>
                      <tr>
                        <td>7d</td>
                        <td className={profile.change7d != null && profile.change7d < 0 ? "down" : "up"}>
                          {profile.change7d != null ? pct(profile.change7d) : "—"}
                        </td>
                      </tr>
                      <tr>
                        <td>30d</td>
                        <td
                          className={profile.change30d != null && profile.change30d < 0 ? "down" : "up"}
                        >
                          {profile.change30d != null ? pct(profile.change30d) : "—"}
                        </td>
                      </tr>
                      <tr>
                        <td>1y</td>
                        <td className={profile.change1y != null && profile.change1y < 0 ? "down" : "up"}>
                          {profile.change1y != null ? pct(profile.change1y) : "—"}
                        </td>
                      </tr>
                      <tr>
                        <td>Market cap</td>
                        <td>{money(profile.marketCapEur, true)}</td>
                      </tr>
                      <tr>
                        <td>24h volume</td>
                        <td>{money(profile.volume24hEur, true)}</td>
                      </tr>
                      <tr>
                        <td>24h range</td>
                        <td>
                          {money(profile.low24hEur)} – {money(profile.high24hEur)}
                        </td>
                      </tr>
                      <tr>
                        <td>All-time high</td>
                        <td>
                          {money(profile.athEur)}
                          {profile.athChangePct != null ? (
                            <span className="dim"> ({pct(profile.athChangePct)})</span>
                          ) : null}
                        </td>
                      </tr>
                      {date(profile.athDate) ? (
                        <tr>
                          <td>ATH date</td>
                          <td>{date(profile.athDate)}</td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>

                  <div className="info-pop__foot">
                    <span className="tiny dim">
                      {profile.updatedAt
                        ? `updated ${new Date(profile.updatedAt).toLocaleTimeString("en-IE")}`
                        : "CoinGecko"}
                    </span>
                    {profile.id ? (
                      <a
                        className="tiny"
                        href={`https://www.coingecko.com/en/coins/${profile.id}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View on CoinGecko →
                      </a>
                    ) : null}
                  </div>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

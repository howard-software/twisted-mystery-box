import { useCallback, useEffect, useRef, useState } from "react";
import { api, type TokenSearchResult } from "../../lib/api";
import { formatEurFromUsd, shortenAddress } from "../../lib/format";
import { useEurPerUsd } from "../../lib/fx";
import { TokenInfoPopover } from "./TokenInfoPopover";

export interface CustomPick {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  priceUsd: number | null;
  /** Euro behind this leg; the box value is the sum of these. */
  eur: number;
}

export const MIN_CUSTOM_TOKENS = 3;
export const MAX_CUSTOM_TOKENS = 4;

const SEARCH_DEBOUNCE_MS = 220;

/**
 * Token picker for hand-built boxes: search the cached Solana token list, add
 * up to four, give each one a euro amount. The box value is the sum, and the
 * weights follow those amounts.
 */
export function CustomTokenPicker({
  selections,
  onChange,
  maxEur,
}: {
  selections: CustomPick[];
  onChange: (next: CustomPick[]) => void;
  maxEur: number;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TokenSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const eurPerUsd = useEurPerUsd();

  const search = useCallback(async (value: string) => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const response = await api.searchTokens(value, 24);
      if (id !== requestId.current) return;
      setResults(response.tokens);
      setError(null);
    } catch (caught) {
      if (id !== requestId.current) return;
      setError(caught instanceof Error ? caught.message : "token search failed");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void search(query.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query, search]);

  const selected = new Set(selections.map((entry) => entry.mint));
  const full = selections.length >= MAX_CUSTOM_TOKENS;
  const total = selections.reduce((sum, entry) => sum + (Number(entry.eur) || 0), 0);

  const add = (token: TokenSearchResult) => {
    if (full || selected.has(token.mint)) return;
    onChange([
      ...selections,
      {
        mint: token.mint,
        symbol: token.symbol,
        name: token.name,
        image: token.image,
        priceUsd: token.priceUsd,
        eur: selections.length === 0 ? 5 : 2,
      },
    ]);
  };

  const remove = (mint: string) => onChange(selections.filter((entry) => entry.mint !== mint));

  const setEur = (mint: string, value: string) => {
    const eur = Number(value);
    onChange(
      selections.map((entry) =>
        entry.mint === mint ? { ...entry, eur: Number.isFinite(eur) ? eur : 0 } : entry,
      ),
    );
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="field">
        <span className="field__label">
          <span>Tokens</span>
          <span className="field__hint">
            {selections.length}/{MAX_CUSTOM_TOKENS} · pick {MIN_CUSTOM_TOKENS}–{MAX_CUSTOM_TOKENS}
          </span>
        </span>
        <div className="input">
          <input
            type="text"
            value={query}
            placeholder="Search by symbol or name — e.g. JUP, BONK, USDC"
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search tokens"
          />
        </div>
      </div>

      {selections.length > 0 ? (
        <div className="pick-list">
          {selections.map((entry) => (
            <div className="pick-row" key={entry.mint}>
              <TokenInfoPopover mint={entry.mint} symbol={entry.symbol} className="pick-row__id">
                <span className="row" style={{ gap: 10, minWidth: 0 }}>
                  {entry.image ? (
                    <img src={entry.image} alt="" width={24} height={24} className="asset-row__icon" />
                  ) : (
                    <span className="asset-row__icon asset-row__icon--empty" aria-hidden>
                      {entry.symbol.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{entry.symbol}</span>
                    <span className="tiny dim">
                      {entry.name} ·{" "}
                      {entry.priceUsd != null ? formatEurFromUsd(entry.priceUsd, eurPerUsd) : shortenAddress(entry.mint, 4)}
                    </span>
                  </span>
                </span>
              </TokenInfoPopover>
              <span className="row" style={{ gap: 6 }}>
                <input
                  type="number"
                  min={0.5}
                  step={0.5}
                  value={Number.isFinite(entry.eur) ? entry.eur : ""}
                  onChange={(event) => setEur(entry.mint, event.target.value)}
                  aria-label={`Euro amount for ${entry.symbol}`}
                />
                <span className="tiny dim">€</span>
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => remove(entry.mint)}
                aria-label={`Remove ${entry.symbol}`}
                title="Remove"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="row row--between">
        <span className="tiny dim">
          {selections.length < MIN_CUSTOM_TOKENS
            ? `Add ${MIN_CUSTOM_TOKENS - selections.length} more token${
                MIN_CUSTOM_TOKENS - selections.length === 1 ? "" : "s"
              } to price the box.`
            : "Each token gets its own share of the box."}
        </span>
        <span className="mono small">
          total €{total.toFixed(2)}
          {total > maxEur ? <span style={{ color: "var(--red)" }}> · over €{maxEur}</span> : null}
        </span>
      </div>

      {error ? <p className="small" style={{ color: "var(--red)" }}>{error}</p> : null}

      <div className="picker" role="listbox" aria-label="Token results">
        {loading && results.length === 0 ? (
          <div className="picker__row" aria-hidden>
            <span className="tiny dim">Searching…</span>
          </div>
        ) : null}
        {results.map((token) => {
          const isSelected = selected.has(token.mint);
          return (
            <div
              key={token.mint}
              className={`picker__row${isSelected || full ? " picker__row--off" : ""}`}
            >
              <TokenInfoPopover mint={token.mint} symbol={token.symbol} className="picker__id">
                <span className="row" style={{ gap: 10, minWidth: 0 }}>
                  {token.image ? (
                    <img src={token.image} alt="" width={22} height={22} className="asset-row__icon" />
                  ) : (
                    <span className="asset-row__icon asset-row__icon--empty" aria-hidden>
                      {token.symbol.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{token.symbol}</span>
                    <span className="tiny dim">{token.name}</span>
                  </span>
                </span>
              </TokenInfoPopover>
              <span className="row" style={{ gap: 10 }}>
                {token.priceUsd != null ? (
                  <span className="mono tiny dim">{formatEurFromUsd(token.priceUsd, eurPerUsd)}</span>
                ) : null}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => add(token)}
                  disabled={isSelected || full}
                  title={isSelected ? "Already in the box" : full ? "Four tokens is the maximum" : "Add"}
                >
                  {isSelected ? "added" : full ? "full" : "+ add"}
                </button>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

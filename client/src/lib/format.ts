/** Presentation helpers — every number in the UI goes through here. */

/**
 * Euro — the only money unit the UI reports. `compact` is for headline figures
 * (market caps) where the digits do not matter.
 */
export function formatEur(
  value: number | null | undefined,
  options: { compact?: boolean } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (options.compact) {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: "EUR",
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  }
  // Sub-euro prices need their significant digits or they read as €0.00.
  const digits = Math.abs(value) >= 1 ? 2 : 6;
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: digits,
    minimumFractionDigits: Math.abs(value) >= 1 ? 2 : 0,
  }).format(value);
}

/**
 * A dollar figure from the API (CoinGecko quotes token prices in USD) reported
 * in euro. Callers get `eurPerUsd` from `useEurPerUsd()`.
 */
export function formatEurFromUsd(
  value: number | null | undefined,
  eurPerUsd: number,
  options: { compact?: boolean } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return formatEur(value * eurPerUsd, options);
}

/**
 * A per-token price. Two decimals above €1; below that, significant digits so a
 * €0.0000042 token does not read as €0.00.
 */
export function formatEurPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0 || Math.abs(value) >= 1) return formatEur(value);
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "EUR",
    maximumSignificantDigits: 4,
    minimumSignificantDigits: 2,
  }).format(value);
}

export function formatSol(lamports: bigint | number | string, digits = 4): string {
  const value = Number(lamports) / 1e9;
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(digits).replace(/\.?0+$/, "")} SOL`;
}

export function formatAmount(raw: bigint | string, decimals: number, maxDigits = 4): string {
  const value = Number(raw) / 10 ** decimals;
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  if (value < 0.0001) return "<0.0001";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: maxDigits }).format(value);
}

/**
 * Whole-unit token counts (already divided by decimals). `compact` is for chart
 * axes, where 334K reads better than 333,500.00; tooltips keep the digits.
 */
export function formatUnits(
  value: number | null | undefined,
  options: { compact?: boolean } = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (options.compact) {
    const abs = Math.abs(value);
    return new Intl.NumberFormat("en-GB", {
      // Compact only helps above 1 000; below that the digits are the signal.
      notation: abs >= 1000 ? "compact" : "standard",
      maximumFractionDigits: abs >= 1 ? 1 : 6,
    }).format(value);
  }
  if (value === 0) return "0";
  if (value < 0.0001) return "<0.0001";
  return new Intl.NumberFormat("en-GB", {
    maximumFractionDigits: Math.abs(value) >= 1 ? 2 : 6,
  }).format(value);
}

export function shortenAddress(address: string, take = 4): string {
  if (!address) return "";
  if (address.length <= take * 2 + 3) return address;
  return `${address.slice(0, take)}…${address.slice(-take)}`;
}

export function formatPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function formatPct(value: number, digits = 0): string {
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return "instant";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d${hours ? ` ${hours}h` : ""}`;
  if (hours > 0) return `${hours}h${minutes ? ` ${minutes}m` : ""}`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

export function formatDate(ts: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function timeAgo(ts: number): string {
  if (!ts) return "—";
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function categoryLabel(id: string): string {
  return id
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** One-line description per category family, used in the create list. */
export function describeCategory(id: string, name?: string): string {
  const table: Array<[RegExp, string]> = [
    [/meme/, "Community-driven tokens with the loudest 24h swings."],
    [/stable/, "Dollar-pegged assets — the lowest-variance box you can roll."],
    [/liquid-staking|staking/, "Staked SOL derivatives that accrue validator yield."],
    [/artificial-intelligence|ai-|-ai|machine/, "Compute, data and agent tokens riding the AI cycle."],
    [/gaming|metaverse|play-to-earn/, "Play-to-earn economies and gaming infrastructure."],
    [/decentralized-finance|defi|dex|exchange|lending/, "DEXs, lending markets and perps protocols."],
    [/layer-1|smart-contract|proof-of/, "Base-layer and smart-contract platform tokens."],
    [/solana/, "The tokens built natively on Solana."],
    [/private-credit|invoice/, "Tokenised private credit and invoice financing."],
    [/treasur/, "Tokenised government treasuries and money-market funds."],
    [/real-world|rwa/, "Real-world assets: credit, treasuries and commodities."],
    [/privacy/, "Privacy-preserving chains and mixers."],
  ];
  for (const [pattern, text] of table) if (pattern.test(id)) return text;
  return `Tokens grouped under ${name ?? id}.`;
}

export function initials(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase();
}

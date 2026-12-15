import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Address } from "@solana/kit";
import { useWallet } from "../hooks/useWallet";
import { BoxCaseArt } from "../components/box/BoxCaseArt";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { CoinGeckoAttribution } from "../components/ui/CoinGeckoAttribution";
import { LoadingBlock } from "../components/ui/Spinner";
import {
  loadWalletSnapshot,
  type NftAsset,
  type TokenAsset,
  type WalletSnapshot,
} from "../lib/walletAssets";
import {
  categoryLabel,
  formatAmount,
  formatEur,
  formatEurFromUsd,
  formatSol,
  shortenAddress,
} from "../lib/format";
import { useEurPerUsd } from "../lib/fx";

const SOURCE_LABEL: Record<NftAsset["source"], string> = {
  metaplex: "Metaplex metadata",
  "token-2022": "Token-2022 metadata",
  box: "Box record (no on-chain metadata)",
  none: "No metadata",
};

function TokenRow({ token }: { token: TokenAsset }) {
  const eurPerUsd = useEurPerUsd();
  const ui = Number(formatAmount(token.amount, token.decimals, 6).replace(/,/g, ""));
  const value = token.priceUsd != null ? ui * token.priceUsd : null;

  return (
    <div className="asset-row">
      <span className="asset-row__ident">
        {token.image ? (
          <img src={token.image} alt="" width={26} height={26} className="asset-row__icon" />
        ) : (
          <span className="asset-row__icon asset-row__icon--empty" aria-hidden>
            {(token.symbol ?? token.mint).slice(0, 2).toUpperCase()}
          </span>
        )}
        <span className="stack" style={{ gap: 0 }}>
          <span style={{ fontWeight: 600 }}>{token.symbol ?? shortenAddress(token.mint, 4)}</span>
          <span className="tiny dim">
            {token.name ?? shortenAddress(token.mint, 6)} · {token.decimals} decimals
          </span>
        </span>
      </span>
      <span className="stack" style={{ gap: 0, alignItems: "flex-end" }}>
        <span className="mono small">{formatAmount(token.amount, token.decimals, 4)}</span>
        <span className="tiny dim">
          {value != null ? formatEurFromUsd(value, eurPerUsd) : shortenAddress(token.mint, 4)}
        </span>
      </span>
    </div>
  );
}

function NftCard({ nft }: { nft: NftAsset }) {
  return (
    <div className="nft-card">
      <div className="nft-card__art">
        {nft.image ? (
          // Remote artwork; broken URLs fall back to the placeholder below.
          <img
            src={nft.image}
            alt={nft.name ?? "NFT"}
            onError={(event) => {
              event.currentTarget.style.display = "none";
            }}
          />
        ) : nft.box ? (
          <BoxCaseArt tokens={nft.box.tokens ?? []} />
        ) : (
          <span className="nft-card__placeholder" aria-hidden>
            ◈
          </span>
        )}
      </div>
      <div className="nft-card__body">
        <div className="row row--between" style={{ gap: 8 }}>
          <span style={{ fontWeight: 650 }}>
            {nft.name ?? nft.box?.name ?? "Unnamed NFT"}
          </span>
          {nft.box ? <Badge tone="unsealed">box</Badge> : null}
        </div>
        <span className="mono tiny dim">{shortenAddress(nft.mint, 6)}</span>

        <div className="stack" style={{ gap: 2, marginTop: 6 }}>
          <span className="tiny dim">{SOURCE_LABEL[nft.source]}</span>
          {nft.symbol ? <span className="tiny dim">symbol {nft.symbol}</span> : null}
          {nft.box ? (
            <span className="tiny dim">
              {categoryLabel(nft.box.categoryId)} · {formatEur(Number(nft.box.valueUsdCents) / 100)} ·
              {" "}
              {Math.round(nft.box.unlockProgress * 100)}% unlocked
            </span>
          ) : null}
          {nft.uri ? (
            <a
              className="tiny dim"
              href={nft.uri.startsWith("ipfs://") ? nft.uri.replace("ipfs://", "https://ipfs.io/ipfs/") : nft.uri}
              target="_blank"
              rel="noreferrer"
            >
              metadata uri
            </a>
          ) : null}
        </div>

        {nft.box ? (
          <Link className="btn btn--ghost btn--sm" to={`/box/${nft.mint}`} style={{ marginTop: 8 }}>
            Open box
          </Link>
        ) : null}
      </div>
    </div>
  );
}

export function WalletPage() {
  const { account } = useWallet();
  const eurPerUsd = useEurPerUsd();
  const [snapshot, setSnapshot] = useState<WalletSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) {
      setSnapshot(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setSnapshot(await loadWalletSnapshot(account.address as Address));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not read the wallet");
    } finally {
      setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!account) {
    return (
      <div className="stack" style={{ gap: 20 }}>
        <div className="page-head" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">
              My <em>wallet</em>
            </h1>
            <p className="page-sub">Everything this wallet holds on Surfpool — NFTs, tokens and SOL.</p>
          </div>
        </div>
        <div className="empty">
          Connect a wallet with the button in the header, or create a local wallet there, to see
          its NFTs and token balances.
        </div>
      </div>
    );
  }

  const ownedBoxes = snapshot?.nfts.filter((nft) => nft.box).length ?? 0;
  const tokenValue = snapshot
    ? snapshot.tokens.reduce((sum, token) => {
        if (token.priceUsd == null) return sum;
        const ui = Number(formatAmount(token.amount, token.decimals, 6).replace(/,/g, ""));
        return sum + ui * token.priceUsd;
      }, 0)
    : 0;

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="page-head" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">
            My <em>wallet</em>
          </h1>
          <p className="page-sub">
            <span className="mono">{account.address}</span>
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
      </div>

      {error ? <div className="empty">{error}</div> : null}

      {loading && !snapshot ? <LoadingBlock rows={3} label="Reading the wallet" /> : null}

      {snapshot ? (
        <>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            <div className="stat">
              <div className="stat__value mono">{formatSol(snapshot.lamports, 4).replace(" SOL", "")}</div>
              <div className="stat__label">SOL balance</div>
            </div>
            <div className="stat">
              <div className="stat__value mono">{snapshot.nfts.length}</div>
              <div className="stat__label">NFTs</div>
            </div>
            <div className="stat">
              <div className="stat__value mono">{snapshot.tokens.length}</div>
              <div className="stat__label">token accounts</div>
            </div>
            <div className="stat">
              <div className="stat__value mono">{ownedBoxes}</div>
              <div className="stat__label">mystery boxes</div>
            </div>
          </div>

          <section className="stack" style={{ gap: 12 }}>
            <div className="row row--between">
              <h2 className="card__title" style={{ margin: 0 }}>
                NFTs
              </h2>
              <span className="tiny dim">decimals 0 · one unit held</span>
            </div>
            {snapshot.nfts.length === 0 ? (
              <div className="empty">
                No NFTs in this wallet. Mint a box from the Create page and it appears here.
              </div>
            ) : (
              <div className="nft-grid">
                {snapshot.nfts.map((nft) => (
                  <NftCard key={nft.mint} nft={nft} />
                ))}
              </div>
            )}
          </section>

          <section className="stack" style={{ gap: 12 }}>
            <div className="row row--between">
              <h2 className="card__title" style={{ margin: 0 }}>
                Tokens
              </h2>
              <span className="tiny dim">
                {tokenValue > 0 ? `≈ ${formatEurFromUsd(tokenValue, eurPerUsd)} priced` : "no priced tokens"}
              </span>
            </div>
            {snapshot.tokens.some((token) => token.priceUsd != null) ? (
              <CoinGeckoAttribution phrase="Price data by CoinGecko" />
            ) : null}
            {snapshot.tokens.length === 0 ? (
              <div className="empty">No token accounts yet. Vaults appear once a box is minted.</div>
            ) : (
              <div className="card">
                <div className="card__body stack" style={{ gap: 0 }}>
                  {snapshot.tokens.map((token) => (
                    <TokenRow key={token.account} token={token} />
                  ))}
                </div>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

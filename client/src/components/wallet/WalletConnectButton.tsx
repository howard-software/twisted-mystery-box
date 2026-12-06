import { useState } from "react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { useWallet } from "../../hooks/useWallet";
import { shortenAddress } from "../../lib/format";

export function WalletConnectButton() {
  const { wallets, wallet, account, connecting, connect, disconnect, error } = useWallet();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  const handleConnect = async (candidate: Parameters<typeof connect>[0]) => {
    setPending(candidate.name);
    try {
      await connect(candidate);
      setOpen(false);
    } catch {
      // error surfaced from the provider
    } finally {
      setPending(null);
    }
  };

  if (account) {
    return (
      <div className="row" style={{ gap: 8 }}>
        <Badge tone="unsealed" dot>
          {shortenAddress(account.address, 4)}
        </Badge>
        <Button variant="ghost" size="sm" onClick={disconnect}>
          Disconnect
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} loading={connecting}>
        Connect wallet
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Connect a wallet">
        <p className="muted small" style={{ marginBottom: 16 }}>
          Wallet Standard wallets are detected automatically. Point yours at{" "}
          <span className="mono">http://localhost:8899</span> to see your Surfpool boxes.
        </p>
        <div className="stack" style={{ gap: 10 }}>
          {wallets.length === 0 ? (
            <div className="empty">
              No Solana wallet detected. Install Phantom, Backpack or Solflare and refresh.
            </div>
          ) : (
            wallets.map((candidate) => (
              <button
                key={`${candidate.name}-${candidate.version ?? "0"}`}
                className="bid-row"
                style={{ width: "100%", background: "none", cursor: "pointer" }}
                onClick={() => void handleConnect(candidate)}
                disabled={Boolean(pending)}
              >
                <span className="row">
                  {candidate.icon ? (
                    <img src={candidate.icon} alt="" width={24} height={24} style={{ borderRadius: 6 }} />
                  ) : null}
                  <span style={{ fontWeight: 600 }}>{candidate.name}</span>
                </span>
                <span className="dim small">{pending === candidate.name ? "connecting…" : "connect"}</span>
              </button>
            ))
          )}
        </div>
        {error ? (
          <p className="small" style={{ color: "var(--red)", marginTop: 14 }}>
            {error}
          </p>
        ) : null}
        {wallet && !account ? (
          <p className="small muted" style={{ marginTop: 14 }}>
            Reconnect to {wallet.name} to restore your session.
          </p>
        ) : null}
      </Modal>
    </>
  );
}

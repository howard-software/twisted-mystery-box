import { useState } from "react";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Modal } from "../ui/Modal";
import { useWallet } from "../../hooks/useWallet";
import { useAppConfig } from "../../lib/appConfig";
import { RPC_URL } from "../../lib/solana";
import { shortenAddress } from "../../lib/format";
import { useToast } from "../../lib/toast";
import { LOCAL_WALLET_ICON } from "../../lib/localWallets";
import type { UiWallet } from "../../lib/walletStandard";

export function WalletConnectButton() {
  const { config } = useAppConfig();
  const {
    wallets,
    localWallets,
    wallet,
    account,
    connecting,
    connect,
    createLocalWallet,
    deleteLocalWallet,
    disconnect,
    error,
  } = useWallet();
  const { push } = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Set only by an explicit connect, so a wallet restored on page load does not
  // celebrate every visit.
  const [fresh, setFresh] = useState(false);

  const celebrate = (label: string, detail: string) => {
    push(detail, "success", { title: label });
    setFresh(true);
    window.setTimeout(() => setFresh(false), 2400);
  };

  // `wallets` is local wallets first, then extensions. Subtract the local ones
  // to get the extensions (Solflare is filtered out upstream).
  const localNames = new Set(localWallets.map((record) => record.label));
  const extensionWallets = wallets.filter((candidate) => !localNames.has(candidate.name));
  const localUiWallets = new Map(
    wallets
      .filter((candidate) => localNames.has(candidate.name))
      .map((candidate) => [candidate.name, candidate]),
  );

  const handleConnect = async (candidate: UiWallet) => {
    setPending(candidate.name);
    try {
      await connect(candidate);
      setOpen(false);
      celebrate("Wallet connected", `${candidate.name} is ready to sign.`);
    } catch {
      // error surfaced from the provider
    } finally {
      setPending(null);
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      const { record, funded, message } = await createLocalWallet();
      if (funded) {
        celebrate("Wallet created", `${record.label} is connected and funded with 10 SOL.`);
      } else {
        push(`${record.label} created — ${message}`, "error");
      }
      setOpen(false);
    } catch (caught) {
      push(caught instanceof Error ? caught.message : "could not create a wallet", "error");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = (id: string, label: string) => {
    deleteLocalWallet(id);
    push(`${label} deleted`, "success");
  };

  if (account) {
    return (
      <div className="row" style={{ gap: 8 }}>
        <span className={`wallet-pill${fresh ? " wallet-pill--fresh" : ""}`} title={account.address}>
          <span className="wallet-pill__check" aria-hidden>
            <Icon name="check" size={11} strokeWidth={3} />
          </span>
          <span className="mono">{shortenAddress(account.address, 4)}</span>
          <span className="sr-only">connected</span>
        </span>
        <Button variant="ghost" size="sm" onClick={disconnect}>
          Disconnect
        </Button>
      </div>
    );
  }

  return (
    <>
      <Button
        variant="primary"
        size="sm"
        onClick={() => setOpen(true)}
        loading={connecting}
        icon={<Icon name="wallet" size={15} />}
      >
        Connect wallet
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Connect a wallet">
        <p className="muted small" style={{ marginBottom: 16 }}>
          Local wallets are generated in this browser, funded from Surfpool and kept in
          localStorage. They sign against <span className="mono">{RPC_URL}</span>, so no
          extension is needed.
        </p>

        <div className="stack" style={{ gap: 10 }}>
          {localWallets.map((record) => {
            const candidate = localUiWallets.get(record.label);
            return (
              <div key={record.id} className="bid-row" style={{ width: "100%", gap: 8 }}>
                <span className="row" style={{ gap: 10, minWidth: 0 }}>
                  <img
                    src={LOCAL_WALLET_ICON}
                    alt=""
                    width={22}
                    height={22}
                    style={{ borderRadius: 0 }}
                  />
                  <span className="stack" style={{ gap: 0, minWidth: 0 }}>
                    <span style={{ fontWeight: 600 }}>{record.label}</span>
                    <span className="mono dim tiny">{shortenAddress(record.address, 5)}</span>
                  </span>
                </span>
                <span className="row" style={{ gap: 6 }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => candidate && void handleConnect(candidate)}
                    disabled={!candidate || Boolean(pending)}
                  >
                    {pending === record.label ? "connecting…" : "connect"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDelete(record.id, record.label)}
                    aria-label={`Delete ${record.label}`}
                    title="Delete this wallet from the browser"
                  >
                    ✕
                  </Button>
                </span>
              </div>
            );
          })}

          {config?.faucet === false ? (
            <p className="muted small" style={{ margin: "12px 0 0" }}>
              This deployment has no faucet — connect a wallet that already holds SOL.
            </p>
          ) : (
            <Button
              variant="primary"
              size="sm"
              block
              onClick={() => void handleCreate()}
              loading={creating}
            >
              {localWallets.length === 0 ? "Create a local wallet" : "Create another local wallet"}
            </Button>
          )}
        </div>

        {extensionWallets.length > 0 ? (
          <>
            <p className="muted small" style={{ margin: "18px 0 8px" }}>
              Browser wallets
            </p>
            <div className="stack" style={{ gap: 10 }}>
              {extensionWallets.map((candidate) => (
                <button
                  key={`${candidate.name}-${candidate.version ?? "0"}`}
                  className="bid-row"
                  style={{ width: "100%", background: "none", cursor: "pointer" }}
                  onClick={() => void handleConnect(candidate)}
                  disabled={Boolean(pending)}
                >
                  <span className="row">
                    {candidate.icon ? (
                      <img
                        src={candidate.icon}
                        alt=""
                        width={24}
                        height={24}
                        style={{ borderRadius: 0 }}
                      />
                    ) : null}
                    <span style={{ fontWeight: 600 }}>{candidate.name}</span>
                  </span>
                  <span className="dim small">
                    {pending === candidate.name ? "connecting…" : "connect"}
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : null}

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

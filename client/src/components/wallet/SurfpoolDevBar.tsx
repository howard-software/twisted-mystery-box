import { useState } from "react";
import { api } from "../../lib/api";
import { useAppConfig } from "../../lib/appConfig";
import { useToast } from "../../lib/toast";
import { Button } from "../ui/Button";
import { useWallet } from "../../hooks/useWallet";

export function SurfpoolDevBar({ onChainChanged }: { onChainChanged?: () => void }) {
  const { account } = useWallet();
  const { config } = useAppConfig();
  const { push } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  // The API exposes /api/dev/* only when DEV_TOOLS is on, so a hosted demo
  // never renders buttons that would answer 403.
  if (!config?.devTools) return null;

  const airdrop = async () => {
    if (!account) return;
    setBusy("airdrop");
    try {
      await api.airdrop(account.address, 10);
      push("Airdropped 10 SOL to your wallet", "success");
    } catch (error) {
      push(error instanceof Error ? error.message : "airdrop failed", "error");
    } finally {
      setBusy(null);
    }
  };

  const travel = async (seconds: number, label: string) => {
    setBusy(label);
    try {
      await api.timeTravel(seconds);
      push(`Surfpool clock advanced by ${label}`, "success");
      onChainChanged?.();
    } catch (error) {
      push(error instanceof Error ? error.message : "time travel failed", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="devtools" title="Local Surfpool helpers — disabled in production builds">
      <span className="mono tiny">surfpool</span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void airdrop()}
        loading={busy === "airdrop"}
        disabled={!account || Boolean(busy)}
      >
        Airdrop 10 SOL
      </Button>
      <span aria-hidden>·</span>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void travel(3600, "1h")}
        loading={busy === "1h"}
        disabled={Boolean(busy)}
      >
        +1h
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => void travel(86400, "1d")}
        loading={busy === "1d"}
        disabled={Boolean(busy)}
      >
        +1d
      </Button>
      <span aria-hidden>·</span>
      <span className="tiny">advance clock to demo vesting</span>
    </div>
  );
}

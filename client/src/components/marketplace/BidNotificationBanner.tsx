import type { BidNotification } from "../../hooks/useBidNotifications";
import { acceptBid } from "../../lib/bids";
import { formatSol, shortenAddress } from "../../lib/format";
import { useSignAndSendTx } from "../../hooks/useSignAndSendTx";
import { useToast } from "../../lib/toast";
import { Button } from "../ui/Button";

/**
 * Shows up right after sign-in when someone has bid on one of your boxes, with
 * a one-click accept for the most recent offer.
 */
export function BidNotificationBanner({
  notifications,
  programId,
  onAccept,
  onDismiss,
}: {
  notifications: BidNotification[];
  programId: string;
  onAccept?: (notification: BidNotification) => void;
  onDismiss: () => void;
}) {
  const { sendInstructions, busy } = useSignAndSendTx();
  const { push } = useToast();

  if (notifications.length === 0) return null;
  const latest = notifications[0]!;
  const totalSol = notifications.reduce(
    (sum, notification) => sum + Number(notification.bid.amountLamports) / 1e9,
    0,
  );

  const accept = async () => {
    try {
      await acceptBid({
        programId,
        box: latest.box,
        bid: latest.bid,
        seller: latest.box.owner,
        sendInstructions,
      });
      push(`Accepted ${formatSol(latest.bid.amountLamports, 3)} for “${latest.box.categoryId}”`, "success");
      onAccept?.(latest);
    } catch (error) {
      push(error instanceof Error ? error.message : "accept failed", "error");
    }
  };

  return (
    <div className="banner" role="status">
      <div>
        <div style={{ fontWeight: 600 }}>
          {notifications.length} new bid{notifications.length === 1 ? "" : "s"} on your boxes
        </div>
        <div className="small muted">
          Latest: {formatSol(latest.bid.amountLamports, 3)} from {shortenAddress(latest.bid.bidder, 5)}{" "}
          · {totalSol.toFixed(3)} SOL offered in total
        </div>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
        <Button size="sm" onClick={() => void accept()} loading={busy}>
          Accept latest
        </Button>
      </div>
    </div>
  );
}

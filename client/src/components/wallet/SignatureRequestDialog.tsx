import { useSyncExternalStore } from "react";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import { shortenAddress } from "../../lib/format";
import {
  getPendingSignRequest,
  settleSignRequest,
  subscribeToSignRequests,
} from "../../lib/signRequests";
import type { InstructionSummary, TransactionSummary } from "../../lib/txSummary";

const LAMPORTS = 1_000_000_000;

function solFromLamports(lamports: bigint): string {
  const value = Number(lamports) / LAMPORTS;
  if (value === 0) return "0";
  return value < 0.001 ? value.toFixed(9).replace(/0+$/, "") : value.toFixed(6).replace(/0+$/, "");
}

function InstructionRow({ entry }: { entry: InstructionSummary }) {
  return (
    <div className="sign-item">
      <span className="sign-item__dot" aria-hidden />
      <span className="sign-item__body">
        <span className="sign-item__label">{entry.label}</span>
        {entry.detail ? <span className="sign-item__detail">{entry.detail}</span> : null}
      </span>
      <span className="sign-item__program">{entry.programLabel}</span>
    </div>
  );
}

function TransactionBody({ summary, address }: { summary: TransactionSummary; address: string }) {
  const visible = summary.instructions.filter((entry) => !entry.technical);
  const technical = summary.instructions.filter((entry) => entry.technical);
  const pays = summary.feePayer === address;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div>
        <div className="sign-headline">{summary.headline}</div>
        <div className="muted small" style={{ marginTop: 4 }}>
          Signed by this local wallet and sent to Surfpool. Nothing leaves your machine.
        </div>
      </div>

      {visible.length > 0 ? (
        <div className="sign-list">
          {visible.map((entry, index) => (
            <InstructionRow key={`${entry.programAddress}-${index}`} entry={entry} />
          ))}
        </div>
      ) : (
        <p className="small muted">No user-facing instruction in this transaction.</p>
      )}

      {summary.notes.length > 0 ? (
        <div className="sign-note">
          {summary.notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </div>
      ) : null}

      <div className="sign-facts">
        <div className="row row--between">
          <span className="dim small">Network fee</span>
          <span className="mono small">
            {solFromLamports(summary.feeLamports)} SOL{pays ? " (you pay)" : ""}
          </span>
        </div>
        <div className="row row--between">
          <span className="dim small">Signatures</span>
          <span className="mono small">{summary.signerCount}</span>
        </div>
        <div className="row row--between">
          <span className="dim small">Instructions</span>
          <span className="mono small">{summary.instructions.length}</span>
        </div>
      </div>

      {technical.length > 0 ? (
        <details className="sign-more">
          <summary className="small">Fee and account setup ({technical.length})</summary>
          <div className="stack" style={{ gap: 8, marginTop: 10 }}>
            {technical.map((entry, index) => (
              <InstructionRow key={`${entry.programAddress}-tech-${index}`} entry={entry} />
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

/**
 * Confirmation for browser-generated wallets, which have no popup of their own.
 * Extension wallets never reach this: they confirm inside their own UI.
 */
export function SignatureRequestDialog() {
  const pending = useSyncExternalStore(
    subscribeToSignRequests,
    getPendingSignRequest,
    getPendingSignRequest,
  );

  if (!pending) return null;

  const { id, request } = pending;
  const reject = () => settleSignRequest(id, false);
  const approve = () => settleSignRequest(id, true);

  const isMessage = request.kind === "message";
  const signIn = isMessage && /wants you to sign in/i.test(request.message);
  const title = isMessage
    ? signIn
      ? "Sign in with your local wallet"
      : "Sign a message"
    : "Confirm transaction";

  return (
    <Modal
      open
      onClose={reject}
      title={title}
      footer={
        <div className="row row--between" style={{ width: "100%", gap: 12 }}>
          <span className="mono tiny dim">
            {request.wallet} · {shortenAddress(request.address, 5)}
          </span>
          <span className="row" style={{ gap: 8 }}>
            <Button variant="ghost" onClick={reject}>
              Reject
            </Button>
            <Button variant="primary" onClick={approve}>
              {isMessage ? (signIn ? "Sign in" : "Sign") : "Approve"}
            </Button>
          </span>
        </div>
      }
    >
      {pending.context ? (
        <div className="mono tiny dim" style={{ marginBottom: 8 }}>
          {pending.context}
        </div>
      ) : null}
      {request.kind === "message" ? (
        <div className="stack" style={{ gap: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>
            {signIn
              ? "This proves you own this wallet so the app can act for you. It does not send a transaction or cost SOL."
              : "This signature can prove you own the wallet. It cannot move funds on its own — but only sign text you understand."}
          </p>
          <pre className="sign-message">{request.message}</pre>
        </div>
      ) : request.summary ? (
        <TransactionBody summary={request.summary} address={request.address} />
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          <p className="small" style={{ margin: 0, color: "var(--amber, #f0b429)" }}>
            This transaction could not be decoded.
          </p>
          {request.decodeError ? <pre className="sign-message">{request.decodeError}</pre> : null}
        </div>
      )}
    </Modal>
  );
}

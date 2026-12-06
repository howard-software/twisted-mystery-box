/**
 * One-at-a-time approval gate for browser-generated wallets.
 *
 * An extension wallet shows its own confirmation popup. A local wallet is just
 * bytes in localStorage, so the app renders the confirmation itself: the
 * signing feature awaits `requestSignatureApproval` and gets `false` if the
 * user declines. Keeping the pending request in module scope means the dialog
 * can live anywhere in the tree.
 */
import type { TransactionSummary } from "./txSummary";

export interface MessageRequest {
  kind: "message";
  wallet: string;
  address: string;
  /** UTF-8 text of the bytes being signed. */
  message: string;
}

export interface TransactionRequest {
  kind: "transaction";
  wallet: string;
  address: string;
  summary?: TransactionSummary;
  /** Set when the wire transaction could not be decoded. */
  decodeError?: string;
}

export type SignRequest = MessageRequest | TransactionRequest;

export interface PendingRequest {
  id: string;
  request: SignRequest;
  createdAt: number;
  /** Optional caller label such as "Transaction 2 of 5". */
  context?: string;
}

interface Pending extends PendingRequest {
  settle: (approved: boolean) => void;
}

let pending: Pending | null = null;
let nextContext: string | null = null;
const listeners = new Set<() => void>();

/**
 * Attaches a one-shot label to the next approval request, so a multi-step
 * sequence can say where it is instead of showing four identical prompts.
 */
export function setSigningContext(context: string | null): void {
  nextContext = context;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeToSignRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPendingSignRequest(): PendingRequest | null {
  // Must return the same object between renders: useSyncExternalStore compares
  // snapshots by identity and an infinite render loop is the failure mode.
  return pending;
}

/** Resolves true when the user approves. Only one request may be open. */
export function requestSignatureApproval(request: SignRequest): Promise<boolean> {
  if (pending) {
    return Promise.reject(new Error("another signature request is already open"));
  }
  return new Promise<boolean>((resolve) => {
    const context = nextContext ?? undefined;
    nextContext = null;
    pending = {
      id:
        typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `sr_${Date.now().toString(36)}`,
      request,
      createdAt: Date.now(),
      context,
      settle: resolve,
    };
    emit();
  });
}

export function settleSignRequest(id: string, approved: boolean): void {
  if (!pending || pending.id !== id) return;
  const { settle } = pending;
  pending = null;
  emit();
  settle(approved);
}

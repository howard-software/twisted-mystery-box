/**
 * Browser-local wallets.
 *
 * Wallet extensions (Solflare especially) resolve their cluster themselves and
 * refuse to sign a transaction carrying a local validator's blockhash, so the
 * app can also mint its own keypair in the browser, fund it on Surfpool and
 * keep it in localStorage. Nothing here is a real wallet: the secret key is
 * readable by any script on this origin, which is acceptable for a throwaway
 * local chain and nothing else.
 */
import {
  createKeyPairFromPrivateKeyBytes,
  createKeyPairSignerFromBytes,
  getAddressFromPublicKey,
  getTransactionDecoder,
  getTransactionEncoder,
  signBytes,
  type KeyPairSigner,
} from "@solana/kit";
import type { UiAccount, UiWallet } from "./walletStandard";
import { requestSignatureApproval } from "./signRequests";
import { summarizeWireTransaction } from "./txSummary";

const STORAGE_KEY = "tmb.localWallets.v1";
const CHAIN = "solana:localnet";

export interface LocalWalletRecord {
  id: string;
  label: string;
  address: string;
  /** 64-byte Solana secret key: seed || public key. */
  secretKey: number[];
  createdAt: number;
}

export const LOCAL_WALLET_ICON =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iI2M2ZmY0ZiIvPjxwYXRoIGQ9Ik05IDE2aDE0TTE2IDl2MTQiIHN0cm9rZT0iIzE0MTEyMSIgc3Ryb2tlLXdpZHRoPSIzIi8+PC9zdmc+";

function isRecord(value: unknown): value is LocalWalletRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<LocalWalletRecord>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.label === "string" &&
    typeof candidate.address === "string" &&
    Array.isArray(candidate.secretKey) &&
    candidate.secretKey.length === 64 &&
    candidate.secretKey.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  );
}

function read(): LocalWalletRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRecord) : [];
  } catch {
    // Corrupt or unreadable storage is not worth a crash.
    return [];
  }
}

function write(records: LocalWalletRecord[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

export function listLocalWallets(): LocalWalletRecord[] {
  return read();
}

export function removeLocalWallet(id: string): LocalWalletRecord[] {
  const next = read().filter((record) => record.id !== id);
  write(next);
  return next;
}

function nextLabel(existing: LocalWalletRecord[]): string {
  const used = new Set(existing.map((record) => record.label));
  let index = existing.length + 1;
  while (used.has(`Local wallet ${index}`)) index += 1;
  return `Local wallet ${index}`;
}

/** Generates a keypair, stores it, and returns the saved record. */
export async function createLocalWalletRecord(): Promise<LocalWalletRecord> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));

  const secretKey = new Uint8Array(64);
  secretKey.set(seed, 0);
  secretKey.set(publicKey, 32);

  const existing = read();
  const record: LocalWalletRecord = {
    id:
      typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `lw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    label: nextLabel(existing),
    address: await getAddressFromPublicKey(keyPair.publicKey),
    secretKey: Array.from(secretKey),
    createdAt: Date.now(),
  };
  write([...existing, record]);
  return record;
}

/**
 * Wallet-Standard-shaped view over a stored keypair, so it can flow through the
 * same connect/sign path as a real extension. The signer is created lazily:
 * constructing this object stays synchronous.
 */
export function localWalletUi(record: LocalWalletRecord): UiWallet {
  const account: UiAccount = {
    address: record.address,
    publicKey: Uint8Array.from(record.secretKey).slice(32),
    chains: [CHAIN],
    label: record.label,
  };

  const signer: Promise<KeyPairSigner> = createKeyPairSignerFromBytes(
    Uint8Array.from(record.secretKey),
  );

  const signWith = async (bytes: Uint8Array): Promise<Uint8Array> =>
    signBytes((await signer).keyPair.privateKey, bytes);

  return {
    name: record.label,
    version: "1.0.0",
    icon: LOCAL_WALLET_ICON,
    chains: [CHAIN],
    accounts: [account],
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({ accounts: [account] }),
      },
      "standard:disconnect": {
        version: "1.0.0",
        disconnect: async () => {},
      },
      "solana:signMessage": {
        version: "1.0.0",
        signMessage: async (...inputs: Array<{ account: UiAccount; message: Uint8Array }>) =>
          Promise.all(
            inputs.map(async ({ message }) => {
              const approved = await requestSignatureApproval({
                kind: "message",
                wallet: record.label,
                address: record.address,
                message: new TextDecoder().decode(message),
              });
              if (!approved) throw new Error("You rejected the signature request");
              return { signature: await signWith(message), signedMessage: message };
            }),
          ),
      },
      "solana:signTransaction": {
        version: "1.0.0",
        signTransaction: async (
          ...inputs: Array<{ account: UiAccount; transaction: Uint8Array }>
        ) =>
          Promise.all(
            inputs.map(async ({ transaction }) => {
              let summary: ReturnType<typeof summarizeWireTransaction> | undefined;
              let decodeError: string | undefined;
              try {
                summary = summarizeWireTransaction(transaction);
              } catch (caught) {
                decodeError = caught instanceof Error ? caught.message : "undecodable transaction";
              }

              const approved = await requestSignatureApproval({
                kind: "transaction",
                wallet: record.label,
                address: record.address,
                summary,
                decodeError,
              });
              if (!approved) throw new Error("You rejected the transaction");

              const decoded = getTransactionDecoder().decode(transaction);
              const signature = await signWith(new Uint8Array(decoded.messageBytes));
              const signedTransaction = new Uint8Array(
                getTransactionEncoder().encode({
                  ...decoded,
                  signatures: { ...decoded.signatures, [record.address]: signature },
                } as typeof decoded),
              );
              return { signedTransaction };
            }),
          ),
      },
    },
  };
}

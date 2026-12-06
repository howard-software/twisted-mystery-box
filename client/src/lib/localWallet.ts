/**
 * Dev-only "Local test wallet".
 *
 * Wallet extensions (Solflare especially) resolve their cluster themselves and
 * refuse to sign a transaction carrying a local validator's blockhash. This
 * registers a Wallet Standard wallet backed by the server's seeded test
 * keypair, so the whole flow can be driven in the browser with no extension.
 *
 * Only registered when the API reports `devTools: true`.
 */
import { getWallets } from "@wallet-standard/app";
import {
  createKeyPairSignerFromBytes,
  getTransactionDecoder,
  getTransactionEncoder,
  signBytes,
  type KeyPairSigner,
} from "@solana/kit";

const CHAIN = "solana:localnet";

let registered = false;

export async function registerLocalWallet(apiUrl: string): Promise<void> {
  if (registered) return;

  let secretKey: number[];
  let address: string;
  try {
    const response = await fetch(`${apiUrl}/api/dev/signer`);
    if (!response.ok) return;
    ({ secretKey, address } = (await response.json()) as {
      secretKey: number[];
      address: string;
    });
  } catch {
    return; // API down or dev tools off — nothing to register
  }

  const signer: KeyPairSigner = await createKeyPairSignerFromBytes(
    Uint8Array.from(secretKey),
  );

  const account = {
    address,
    publicKey: Uint8Array.from(secretKey).slice(32),
    chains: [CHAIN],
    label: "Local test wallet",
    features: [],
  };

  const signWith = (messageBytes: Uint8Array) =>
    signBytes(signer.keyPair.privateKey, messageBytes);

  const wallet = {
    version: "1.0.0",
    name: "Local test wallet",
    icon:
      "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iI2M2ZmY0ZiIvPjxwYXRoIGQ9Ik05IDE2aDE0TTE2IDl2MTQiIHN0cm9rZT0iIzE0MTEyMSIgc3Ryb2tlLXdpZHRoPSIzIi8+PC9zdmc+",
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
        signMessage: async (
          ...inputs: Array<{ account: typeof account; message: Uint8Array }>
        ) =>
          Promise.all(
            inputs.map(async ({ message }) => ({
              signature: await signWith(message),
              signedMessage: message,
            })),
          ),
      },
      "solana:signTransaction": {
        version: "1.0.0",
        signTransaction: async (
          ...inputs: Array<{ account: typeof account; transaction: Uint8Array }>
        ) =>
          Promise.all(
            inputs.map(async ({ transaction }) => {
              const decoded = getTransactionDecoder().decode(transaction);
              const signature = await signWith(new Uint8Array(decoded.messageBytes));
              const signedTransaction = new Uint8Array(
                getTransactionEncoder().encode({
                  ...decoded,
                  signatures: { ...decoded.signatures, [address]: signature },
                } as typeof decoded),
              );
              return { signedTransaction };
            }),
          ),
      },
    },
  };

  getWallets().register(wallet as never);
  registered = true;
}

export function isLocalWallet(name: string): boolean {
  return name === "Local test wallet";
}

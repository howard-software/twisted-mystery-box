/**
 * Minimal Wallet Standard bridge.
 *
 * Deliberately dependency-light: `@wallet-standard/app` gives us the registry,
 * and the three features we need (`standard:connect`, `solana:signMessage`,
 * `solana:signTransaction`) are called directly. No `@solana/web3.js` adapter
 * layer is involved, and transactions stay in @solana/kit wire form the whole
 * way through.
 */
import { getWallets } from "@wallet-standard/app";

export interface UiAccount {
  address: string;
  publicKey: Uint8Array;
  chains: readonly string[];
  label?: string;
  icon?: string;
}

interface WalletFeature {
  version?: string;
  [key: string]: unknown;
}

export interface UiWallet {
  name: string;
  icon: string;
  version?: string;
  chains: readonly string[];
  accounts: readonly UiAccount[];
  features: Record<string, WalletFeature>;
}

interface ConnectFeature extends WalletFeature {
  connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly UiAccount[] }>;
}

interface SignMessageFeature extends WalletFeature {
  signMessage: (
    ...inputs: readonly { account: UiAccount; message: Uint8Array }[]
  ) => Promise<readonly { signature: Uint8Array; signedMessage: Uint8Array }[]>;
}

interface SignTransactionFeature extends WalletFeature {
  signTransaction: (
    ...inputs: readonly { account: UiAccount; transaction: Uint8Array; chain?: string }[]
  ) => Promise<readonly { signedTransaction: Uint8Array }[]>;
}

const registry = getWallets();

export function listWallets(): UiWallet[] {
  return registry.get() as unknown as UiWallet[];
}

export function subscribeToWallets(callback: () => void): () => void {
  const offRegister = registry.on("register", callback);
  const offUnregister = registry.on("unregister", callback);
  return () => {
    offRegister();
    offUnregister();
  };
}

export function supports(wallet: UiWallet, feature: string): boolean {
  return Boolean(wallet.features[feature]);
}

export function canSignTransactions(wallet: UiWallet): boolean {
  return supports(wallet, "solana:signTransaction") && supports(wallet, "standard:connect");
}

export async function connectWallet(wallet: UiWallet): Promise<readonly UiAccount[]> {
  const feature = wallet.features["standard:connect"] as unknown as ConnectFeature | undefined;
  if (!feature?.connect) throw new Error(`${wallet.name} does not implement standard:connect`);
  const { accounts } = await feature.connect();
  return accounts;
}

export async function signMessage(
  wallet: UiWallet,
  account: UiAccount,
  message: Uint8Array,
): Promise<Uint8Array> {
  const feature = wallet.features["solana:signMessage"] as unknown as SignMessageFeature | undefined;
  if (!feature?.signMessage) throw new Error(`${wallet.name} cannot sign messages`);
  const [output] = await feature.signMessage({ account, message });
  if (!output) throw new Error(`${wallet.name} returned no signature`);
  return output.signature;
}

export async function signTransaction(
  wallet: UiWallet,
  account: UiAccount,
  transaction: Uint8Array,
): Promise<Uint8Array> {
  const feature = wallet.features["solana:signTransaction"] as unknown as
    | SignTransactionFeature
    | undefined;
  if (!feature?.signTransaction) throw new Error(`${wallet.name} cannot sign transactions`);
  const chain = account.chains.find((candidate) => candidate === "solana:localnet") ?? account.chains[0];
  const [output] = await feature.signTransaction({ account, transaction, chain });
  if (!output) throw new Error(`${wallet.name} returned no signed transaction`);
  return output.signedTransaction;
}

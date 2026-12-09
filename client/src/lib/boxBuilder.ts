/**
 * Client-side create-box transaction.
 *
 * The server prices the box and issues the swap legs; everything else —
 * token accounts, `create_box`, the messages, the signature sets — is assembled
 * here. Setup transactions are signed and sent by the wallet alone; the final
 * one carries the co-signature the backend returns after auditing it.
 */
import {
  AccountRole,
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromBytes,
  createNoopSigner,
  createTransactionMessage,
  getBase58Encoder,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signBytes,
  type Address,
  type Base64EncodedWireTransaction,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import {
  buildCreateBoxInstruction,
  findAssociatedTokenAddress,
  findBoxPda,
  TOKEN_2022_PROGRAM_ADDRESS,
} from "@shared";
import type { BoxPlanResponse } from "./api";
import { hexToBytes } from "./hex";
import { rpc } from "./solana";

export interface BuiltBox {
  /** Compiled message bytes — what the backend co-signs. */
  messageBytes: Uint8Array;
  compiled: ReturnType<typeof compileTransaction>;
  boxAddress: Address;
  nftAta: Address;
}

export interface CreateBoxTransactions {
  /** Token setup: swap legs, demo mints, vault ATAs. Wallet signs each. */
  setup: Uint8Array[];
  /** The `create_box` transaction awaiting the backend co-signature. */
  final: BuiltBox;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Simulates a transaction before the wallet is asked to sign it.
 *
 * Wallets surface a single opaque line ("transaction simulation failed"), so we
 * preflight here and throw the failing instruction plus its logs — that is the
 * only way the user can see *why* a mint did not go through.
 */
export async function preflight(wire: Uint8Array, label: string): Promise<void> {
  const base64 = encodeBase64(wire) as Base64EncodedWireTransaction;
  const simulation = await rpc
    .simulateTransaction(base64, {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    .send();

  if (!simulation.value.err) return;

  const logs = simulation.value.logs ?? [];
  const failure = logs.filter((line) => /error|failed|insufficient/i.test(line)).slice(-3);
  const reason =
    typeof simulation.value.err === "string"
      ? simulation.value.err
      : JSON.stringify(simulation.value.err);

  throw new Error(
    `${label} would fail on chain: ${reason}${failure.length ? `\n${failure.join("\n")}` : ""}`,
  );
}

/** base64 for the co-sign request. */
export function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

/** Rebuilds a kit instruction from the wire form the API returns. */
function fromWire(wire: BoxPlanResponse["legs"][number]["instructions"][number]): Instruction {
  return {
    programAddress: wire.programAddress as Address,
    accounts: wire.accounts.map((account) => ({
      address: account.address as Address,
      role: (account.role ?? AccountRole.READONLY) as AccountRole,
    })),
    data: decodeBase64(wire.data ?? ""),
  };
}

async function compileWithLifetime(wallet: Address, instructions: Instruction[]) {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(wallet, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
  );
  return compileTransaction(message);
}

export async function buildCreateBoxTransactions(params: {
  plan: BoxPlanResponse;
  wallet: Address;
  programId: Address;
  nftMint: KeyPairSigner;
  categoryId: string;
  durationSecs: number;
  backendAuthority: Address;
}): Promise<CreateBoxTransactions> {
  const { plan, wallet, programId, nftMint, categoryId, durationSecs, backendAuthority } = params;

  const [boxAddress] = await findBoxPda(programId, nftMint.address);
  const nftAta = await findAssociatedTokenAddress(
    wallet,
    nftMint.address,
    TOKEN_2022_PROGRAM_ADDRESS,
  );

  // 1 — one setup transaction per leg: the swap (or demo mint) plus the vault
  //     account for that token. Keeps every message under the 1232-byte limit.
  const setup: Uint8Array[] = [];
  const triples: Array<{ mint: Address; userAta: Address; vaultAta: Address }> = [];

  for (const [index, leg] of plan.legs.entries()) {
    const token = plan.tokens[index];
    if (!token) continue;
    const mint = token.mint as Address;
    const userAta = await findAssociatedTokenAddress(wallet, mint);
    const vaultAta = await findAssociatedTokenAddress(boxAddress, mint);

    const instructions: Instruction[] = [
      ...leg.instructions.map(fromWire),
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(wallet),
        ata: vaultAta,
        owner: boxAddress,
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      }),
    ];

    const compiled = await compileWithLifetime(wallet, instructions);

    // Demo mints are new accounts, so their keypairs have to sign here.
    const signatures: Record<string, Uint8Array | null> = { ...compiled.signatures };
    if (leg.mintSecret) {
      const mintSigner = await createKeyPairSignerFromBytes(Uint8Array.from(leg.mintSecret));
      signatures[mintSigner.address] = await signBytes(
        mintSigner.keyPair.privateKey,
        new Uint8Array(compiled.messageBytes),
      );
    }

    setup.push(
      new Uint8Array(
        getTransactionEncoder().encode({ ...compiled, signatures } as typeof compiled),
      ),
    );

    triples.push({ mint, userAta, vaultAta });
  }

  // 2 — the box itself, co-signed by the backend.
  const createInstruction = await buildCreateBoxInstruction({
    programId,
    user: wallet,
    backendAuthority,
    nftMint: nftMint.address,
    nftAta,
    categoryId,
    durationSecs: BigInt(durationSecs),
    valueUsdCents: BigInt(plan.box.valueUsdCents),
    // The seed the backend rolled for this plan; the box's whole twist.
    seed: hexToBytes(plan.seed),
    amounts: plan.tokens.map((token) => BigInt(token.amount)),
    weights: plan.box.tokens.map((token) => token.weightBps),
    tokens: triples,
  });

  const compiled = await compileWithLifetime(wallet, [createInstruction]);

  return {
    setup,
    final: {
      compiled,
      messageBytes: new Uint8Array(compiled.messageBytes),
      boxAddress,
      nftAta,
    },
  };
}

/** Adds the mint signature to a backend-signed create_box transaction. */
export async function addMintSignature(
  transactionBase64: string,
  nftMint: KeyPairSigner,
): Promise<Uint8Array> {
  const binary = atob(transactionBase64);
  const raw = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) raw[i] = binary.charCodeAt(i);

  const transaction = getTransactionDecoder().decode(raw);
  const signature = await signBytes(nftMint.keyPair.privateKey, new Uint8Array(transaction.messageBytes));

  return new Uint8Array(
    getTransactionEncoder().encode({
      ...transaction,
      signatures: { ...transaction.signatures, [nftMint.address]: signature },
    } as typeof transaction),
  );
}

/**
 * Merges the backend + mint signatures into the compiled `create_box` message
 * and hands back the wire bytes for the wallet to complete.
 */
export async function assembleSignedWire(
  built: BuiltBox,
  nftMint: KeyPairSigner,
  backendSignatureBase58: string,
  backendAddress: Address,
): Promise<Uint8Array> {
  const mintSignature = await signBytes(nftMint.keyPair.privateKey, built.messageBytes);

  const transaction = {
    ...built.compiled,
    signatures: {
      ...built.compiled.signatures,
      [nftMint.address]: mintSignature,
      [backendAddress]: getBase58Encoder().encode(backendSignatureBase58),
    },
  } as typeof built.compiled;

  return new Uint8Array(getTransactionEncoder().encode(transaction));
}

/**
 * Turns an unsigned wire transaction into something a person can read before
 * they approve it: what the app is about to do, to whom, and what it costs in
 * fees. Deliberately best-effort — an unrecognised instruction is still shown
 * (with its program address) rather than hidden.
 */
import {
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  walkInstructions,
} from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

const SYSTEM_PROGRAM = "11111111111111111111111111111111";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ASSOCIATED_TOKEN = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

const SWAP_PROGRAMS = new Set([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
  "JUP4Fb2cqiRUcaTHdrPC8h2gNsA2ETXiPDD33WcGuJB",
  "routeUGWgWzqBWFcrCfv8tritsqukccJPu3q5GPP3xS",
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
]);

const LAMPORTS_PER_SOL = 1_000_000_000n;
const BASE_FEE_PER_SIGNATURE = 5_000n;

function discriminator(preimage: string): Uint8Array {
  return sha256(utf8.encode(preimage)).subarray(0, 8);
}

const TMB_INSTRUCTIONS = [
  { name: "initialize_config", label: "Initialise program config", disc: discriminator("global:initialize_config") },
  { name: "create_box", label: "Create a mystery box", disc: discriminator("global:create_box") },
  { name: "claim_vested", label: "Claim vested tokens", disc: discriminator("global:claim_vested") },
  { name: "place_bid", label: "Place a bid", disc: discriminator("global:place_bid") },
  { name: "accept_bid", label: "Accept a bid", disc: discriminator("global:accept_bid") },
  { name: "cancel_bid", label: "Cancel a bid", disc: discriminator("global:cancel_bid") },
] as const;

export interface InstructionSummary {
  label: string;
  detail?: string;
  programAddress: string;
  programLabel: string;
  dataLength: number;
  /** Fee plumbing / account setup — shown, but folded away by default. */
  technical?: boolean;
}

export interface TransactionSummary {
  headline: string;
  notes: string[];
  instructions: InstructionSummary[];
  feeLamports: bigint;
  feePayer: string | null;
  signerCount: number;
  usesLookupTables: boolean;
}

function short(value: string | undefined, keep = 4): string {
  if (!value) return "unknown";
  return value.length <= keep * 2 + 1 ? value : `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

function sol(lamports: bigint): string {
  const whole = lamports / LAMPORTS_PER_SOL;
  const fraction = (lamports % LAMPORTS_PER_SOL).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

class Reader {
  offset = 0;
  private readonly view: DataView;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get remaining(): number {
    return this.data.length - this.offset;
  }

  /** Skips a fixed-size field (e.g. the box seed) without decoding it. */
  skip(length: number): void {
    this.offset += length;
  }

  u8(): number {
    const value = this.view.getUint8(this.offset);
    this.offset += 1;
    return value;
  }

  u32(): number {
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }

  u64(): bigint {
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return value;
  }

  i64(): bigint {
    const value = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return value;
  }

  string(): string {
    if (this.remaining < 4) return "";
    const length = this.u32();
    if (length > this.remaining) return "";
    const value = utf8Decoder.decode(this.data.subarray(this.offset, this.offset + length));
    this.offset += length;
    return value;
  }
}

function startsWith(data: Uint8Array | undefined, disc: Uint8Array): boolean {
  if (!data || data.length < disc.length) return false;
  for (let i = 0; i < disc.length; i += 1) if (data[i] !== disc[i]) return false;
  return true;
}

function describeTwistedBox(data: Uint8Array): { label: string; detail?: string } | null {
  const match = TMB_INSTRUCTIONS.find((entry) => startsWith(data, entry.disc));
  if (!match) return null;

  switch (match.name) {
    case "create_box": {
      try {
        const reader = new Reader(data);
        reader.offset = 8;
        const categoryId = reader.string();
        const durationSecs = reader.i64();
        const valueCents = reader.u64();
        // 32-byte vesting seed sits between the value and the amounts.
        reader.skip(32);
        const amounts: bigint[] = [];
        const count = reader.u32();
        for (let i = 0; i < count && reader.remaining >= 8; i += 1) amounts.push(reader.u64());
        const days = Number(durationSecs) / 86_400;
        return {
          label: match.label,
          // `value_usd_cents` is named for dollars but the box builder fills
          // it with the euro amount the buyer typed.
          detail: `${amounts.length} tokens · €${(Number(valueCents) / 100).toFixed(
            2,
          )} · locked ${days >= 1 ? `${Number(days.toFixed(days % 1 === 0 ? 0 : 1))} days` : "under a day"}${
            categoryId ? ` · ${categoryId}` : ""
          }`,
        };
      } catch {
        return { label: match.label };
      }
    }
    case "place_bid": {
      try {
        const reader = new Reader(data);
        reader.offset = 8;
        return {
          label: match.label,
          detail: `${sol(reader.u64())} SOL escrowed until the owner accepts or you cancel`,
        };
      } catch {
        return { label: match.label };
      }
    }
    default:
      return { label: match.label };
  }
}

function describeSystem(
  data: Uint8Array | undefined,
  accounts: ReadonlyArray<{ address: string }>,
): { label: string; detail?: string } {
  if (!data || data.length < 4) return { label: "System program call" };
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const index = view.getUint32(0, true);

  switch (index) {
    case 0:
      if (data.length >= 52) {
        const lamports = view.getBigUint64(4, true);
        const space = view.getBigUint64(12, true);
        const owner = base58Encode(data.subarray(20, 52));
        return {
          label: "Create account",
          detail: `${sol(lamports)} SOL rent · ${space} bytes · owned by ${short(owner)}`,
        };
      }
      return { label: "Create account" };
    case 1:
      return { label: "Assign account" };
    case 2:
      if (data.length >= 12) {
        const amount = view.getBigUint64(4, true);
        return {
          label: "Transfer SOL",
          detail: `${sol(amount)} SOL to ${short(accounts[1]?.address)}`,
        };
      }
      return { label: "Transfer SOL" };
    case 8:
      return { label: "Allocate account space" };
    default:
      return { label: `System instruction ${index}` };
  }
}

function describeToken(data: Uint8Array | undefined): { label: string; detail?: string } {
  if (!data || data.length < 1) return { label: "Token program call" };
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const kind = data[0];

  switch (kind) {
    case 0:
    case 20:
      return { label: "Initialise token mint" };
    case 3:
      return data.length >= 9
        ? { label: "Transfer tokens", detail: `amount ${view.getBigUint64(1, true).toString()} (base units)` }
        : { label: "Transfer tokens" };
    case 12:
      return data.length >= 9
        ? { label: "Transfer tokens with fee", detail: `amount ${view.getBigUint64(1, true).toString()} (base units)` }
        : { label: "Transfer tokens with fee" };
    case 7:
      return data.length >= 9
        ? { label: "Mint tokens", detail: `amount ${view.getBigUint64(1, true).toString()} (base units)` }
        : { label: "Mint tokens" };
    case 6:
      return { label: "Change token authority" };
    case 9:
      return { label: "Close token account" };
    default:
      return { label: `Token instruction ${kind}` };
  }
}

/** Base58 without pulling another decoder into the bundle. */
function base58Encode(bytes: Uint8Array): string {
  const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let out = "";
  while (value > 0n) {
    const remainder = Number(value % 58n);
    value /= 58n;
    out = alphabet[remainder] + out;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = "1" + out;
  }
  return out || "1";
}

export function summarizeWireTransaction(wire: Uint8Array): TransactionSummary {
  const decoded = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);

  const feePayer = (message.staticAccounts[0] ?? null) as string | null;
  const signerCount = message.header.numSignerAccounts;
  const usesLookupTables =
    message.version === 0 && (message.addressTableLookups?.length ?? 0) > 0;

  const instructions: InstructionSummary[] = [];
  let priorityFee = 0n;
  let computeUnitLimit: bigint | null = null;
  let computeUnitPrice: bigint | null = null;

  for (const instruction of walkInstructions({ compiledMessage: message })) {
    const programAddress = instruction.programAddress as string;
    const data = (instruction.data ?? new Uint8Array()) as Uint8Array;
    const accounts = (instruction.accounts ?? []) as ReadonlyArray<{ address: string }>;
    const base = { programAddress, dataLength: data.length };

    if (programAddress === SYSTEM_PROGRAM) {
      instructions.push({
        ...base,
        programLabel: "System",
        ...describeSystem(data, accounts),
        technical: false,
      });
      continue;
    }

    if (programAddress === COMPUTE_BUDGET) {
      if (data[0] === 2 && data.length >= 5) {
        computeUnitLimit = BigInt(new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(1, true));
      } else if (data[0] === 3 && data.length >= 9) {
        computeUnitPrice = new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(1, true);
      }
      instructions.push({
        ...base,
        programLabel: "Compute budget",
        label: "Priority fee settings",
        technical: true,
      });
      continue;
    }

    if (programAddress === ASSOCIATED_TOKEN) {
      instructions.push({
        ...base,
        programLabel: "Associated token account",
        label: "Create token account",
      });
      continue;
    }

    if (programAddress === TOKEN_PROGRAM || programAddress === TOKEN_2022_PROGRAM) {
      instructions.push({
        ...base,
        programLabel: programAddress === TOKEN_PROGRAM ? "SPL Token" : "Token-2022",
        ...describeToken(data),
      });
      continue;
    }

    if (programAddress === MEMO_PROGRAM) {
      instructions.push({
        ...base,
        programLabel: "Memo",
        label: "Memo",
        detail: utf8Decoder.decode(data).slice(0, 120),
      });
      continue;
    }

    const twisted = describeTwistedBox(data);
    if (twisted) {
      instructions.push({ ...base, programLabel: "Twisted Mystery Box", ...twisted });
      continue;
    }

    if (SWAP_PROGRAMS.has(programAddress)) {
      instructions.push({ ...base, programLabel: "Swap", label: "Swap route (Jupiter/Raydium/Orca)" });
      continue;
    }

    instructions.push({
      ...base,
      programLabel: short(programAddress),
      label: "Program call",
      detail: "This program is not part of the app; check the address",
    });
  }

  if (computeUnitLimit !== null && computeUnitPrice !== null) {
    priorityFee = (computeUnitLimit * computeUnitPrice + 999_999n) / 1_000_000n;
  }
  const feeLamports = BIGINT_FEE(signerCount) + priorityFee;

  const appInstruction = instructions.find((entry) => entry.programLabel === "Twisted Mystery Box");
  const hasMintInit = instructions.some((entry) => entry.label === "Initialise token mint");
  const hasCreateAccount = instructions.some((entry) => entry.label === "Create account");
  const hasAta = instructions.some((entry) => entry.programLabel === "Associated token account");
  const hasTokenFlow = instructions.some(
    (entry) => entry.label.startsWith("Transfer tokens") || entry.label === "Mint tokens",
  );
  const hasSolTransfer = instructions.some((entry) => entry.label === "Transfer SOL");

  const headline =
    appInstruction?.label ??
    (hasMintInit && hasCreateAccount
      ? "Create a token mint"
      : instructions.some((entry) => entry.label.startsWith("Swap"))
        ? "Swap SOL into tokens"
        : hasTokenFlow || hasAta
          ? "Set up the box's token accounts"
          : hasSolTransfer
            ? "Send SOL"
            : instructions.length === 1
              ? instructions[0]!.label
              : `Transaction with ${instructions.length} instructions`);

  const notes: string[] = [];
  if (usesLookupTables) notes.push("This transaction loads accounts from lookup tables; some details may be hidden.");
  if (instructions.some((entry) => entry.programLabel === short(entry.programAddress))) {
    notes.push("It includes a program the app does not recognise.");
  }

  return {
    headline,
    notes,
    instructions,
    feeLamports,
    feePayer,
    signerCount,
    usesLookupTables,
  };
}

function BIGINT_FEE(signerCount: number): bigint {
  return BASE_FEE_PER_SIGNATURE * BigInt(Math.max(1, signerCount));
}

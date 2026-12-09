/**
 * Hand-written client for the Twisted Mystery Box Anchor program.
 *
 * The program IDL is not used at runtime: every instruction and account layout
 * here is derived from the Rust source, which keeps the Bun backend, the React
 * client and the deploy scripts on one definition.
 */
import {
  AccountRole,
  getAddressDecoder,
  getAddressEncoder,
  getBase58Decoder,
  getProgramDerivedAddress,
  type Address,
  type Instruction,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { sha256 } from "@noble/hashes/sha2.js";

export const SYSTEM_PROGRAM_ADDRESS =
  "11111111111111111111111111111111" as Address<"11111111111111111111111111111111">;
export const TOKEN_PROGRAM_ADDRESS =
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" as Address<"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA">;
export const TOKEN_2022_PROGRAM_ADDRESS =
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb" as Address<"TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb">;
export const ASSOCIATED_TOKEN_PROGRAM_ADDRESS =
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL" as Address<"ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL">;
export const RENT_SYSVAR_ADDRESS =
  "SysvarRent111111111111111111111111111111111" as Address<"SysvarRent111111111111111111111111111111111">;

export const CONFIG_SEED = "config";
export const BOX_SEED = "box";
export const BID_SEED = "bid";
export const MAX_BOX_TOKENS = 4;
export const MIN_BOX_TOKENS = 3;

const addressEncoder = getAddressEncoder();
const addressDecoder = getAddressDecoder();
const base58Decoder = getBase58Decoder();
const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

// ---------------------------------------------------------------------------
// Encoding helpers
// ---------------------------------------------------------------------------

class Writer {
  private bytes: number[] = [];

  u8(value: number) {
    this.bytes.push(value & 0xff);
    return this;
  }

  u16(value: number) {
    const view = new DataView(new ArrayBuffer(2));
    view.setUint16(0, value & 0xffff, true);
    this.bytes.push(...new Uint8Array(view.buffer));
    return this;
  }

  u32(value: number) {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, value, true);
    this.bytes.push(...new Uint8Array(view.buffer));
    return this;
  }

  u64(value: bigint) {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigUint64(0, value, true);
    this.bytes.push(...new Uint8Array(view.buffer));
    return this;
  }

  i64(value: bigint) {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigInt64(0, value, true);
    this.bytes.push(...new Uint8Array(view.buffer));
    return this;
  }

  raw(data: ReadonlyUint8Array) {
    this.bytes.push(...data);
    return this;
  }

  string(value: string) {
    const encoded = utf8.encode(value);
    this.u32(encoded.length);
    return this.raw(encoded);
  }

  vecU16(values: number[]) {
    this.u32(values.length);
    for (const value of values) this.u16(value);
    return this;
  }

  vecU64(values: bigint[]) {
    this.u32(values.length);
    for (const value of values) this.u64(value);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

class Reader {
  offset = 0;
  private readonly view: DataView;

  constructor(private readonly data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  get remaining() {
    return this.data.length - this.offset;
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

  u16(): number {
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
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

  bool(): boolean {
    return this.u8() !== 0;
  }

  address(): Address {
    const bytes = this.data.subarray(this.offset, this.offset + 32);
    this.offset += 32;
    return addressDecoder.decode(bytes);
  }

  string(): string {
    const length = this.u32();
    const value = utf8Decoder.decode(this.data.subarray(this.offset, this.offset + length));
    this.offset += length;
    return value;
  }

  bytes(length: number): Uint8Array {
    const value = this.data.slice(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }
}

function discriminator(preimage: string): Uint8Array {
  return sha256(utf8.encode(preimage)).subarray(0, 8);
}

const GLOBAL_DISCRIMINATORS = {
  initialize_config: discriminator("global:initialize_config"),
  create_box: discriminator("global:create_box"),
  claim_vested: discriminator("global:claim_vested"),
  place_bid: discriminator("global:place_bid"),
  accept_bid: discriminator("global:accept_bid"),
  cancel_bid: discriminator("global:cancel_bid"),
} as const;

export type InstructionName = keyof typeof GLOBAL_DISCRIMINATORS;

export const ACCOUNT_DISCRIMINATORS = {
  GlobalConfig: discriminator("account:GlobalConfig"),
  BoxState: discriminator("account:BoxState"),
  BidState: discriminator("account:BidState"),
} as const;

/** Base58 form, for `getProgramAccounts` memcmp filters. */
export const DISCRIMINATOR_BASE58 = {
  BoxState: base58Decoder.decode(ACCOUNT_DISCRIMINATORS.BoxState),
  BidState: base58Decoder.decode(ACCOUNT_DISCRIMINATORS.BidState),
} as const;

// ---------------------------------------------------------------------------
// PDAs
// ---------------------------------------------------------------------------

export async function findConfigPda(programId: Address): Promise<readonly [Address, number]> {
  return getProgramDerivedAddress({
    programAddress: programId,
    seeds: [utf8.encode(CONFIG_SEED)],
  });
}

export async function findBoxPda(
  programId: Address,
  nftMint: Address,
): Promise<readonly [Address, number]> {
  return getProgramDerivedAddress({
    programAddress: programId,
    seeds: [utf8.encode(BOX_SEED), addressEncoder.encode(nftMint)],
  });
}

export async function findBidPda(
  programId: Address,
  nftMint: Address,
  bidder: Address,
): Promise<readonly [Address, number]> {
  return getProgramDerivedAddress({
    programAddress: programId,
    seeds: [utf8.encode(BID_SEED), addressEncoder.encode(nftMint), addressEncoder.encode(bidder)],
  });
}

/** Associated token account address (classic token program by default). */
export async function findAssociatedTokenAddress(
  owner: Address,
  mint: Address,
  tokenProgram: Address = TOKEN_PROGRAM_ADDRESS,
): Promise<Address> {
  const [address] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
    seeds: [
      addressEncoder.encode(owner),
      addressEncoder.encode(tokenProgram),
      addressEncoder.encode(mint),
    ],
  });
  return address;
}

// ---------------------------------------------------------------------------
// Account decoders (mirror of state.rs)
// ---------------------------------------------------------------------------

export interface BoxTokenState {
  mint: Address;
  totalAmount: bigint;
  claimedAmount: bigint;
  /** Share of the box this token was bought with, in basis points. */
  weightBps: number;
}

export interface BoxStateAccount {
  address: Address;
  owner: Address;
  nftMint: Address;
  categoryId: string;
  durationSecs: bigint;
  valueUsdCents: bigint;
  startTs: bigint;
  /** Seed every token's vesting schedule derives from. */
  seed: Uint8Array;
  tokens: BoxTokenState[];
  bump: number;
}

export interface BidStateAccount {
  address: Address;
  bidder: Address;
  nftMint: Address;
  amountLamports: bigint;
  createdSlot: bigint;
  bump: number;
}

function matches(data: Uint8Array, disc: Uint8Array): boolean {
  if (data.length < 8) return false;
  for (let i = 0; i < 8; i += 1) if (data[i] !== disc[i]) return false;
  return true;
}

export function decodeBoxState(address: Address, data: Uint8Array): BoxStateAccount | null {
  if (!matches(data, ACCOUNT_DISCRIMINATORS.BoxState)) return null;
  const reader = new Reader(data);
  reader.offset = 8;
  const owner = reader.address();
  const nftMint = reader.address();
  const categoryId = reader.string();
  const durationSecs = reader.i64();
  const valueUsdCents = reader.u64();
  const startTs = reader.i64();
  const seed = reader.bytes(32);
  const tokenCount = reader.u32();
  const tokens: BoxTokenState[] = [];
  for (let i = 0; i < tokenCount; i += 1) {
    tokens.push({
      mint: reader.address(),
      totalAmount: reader.u64(),
      claimedAmount: reader.u64(),
      weightBps: reader.u16(),
    });
  }
  const bump = reader.u8();
  return {
    address,
    owner,
    nftMint,
    categoryId,
    durationSecs,
    valueUsdCents,
    startTs,
    seed,
    tokens,
    bump,
  };
}

export function decodeBidState(address: Address, data: Uint8Array): BidStateAccount | null {
  if (!matches(data, ACCOUNT_DISCRIMINATORS.BidState)) return null;
  const reader = new Reader(data);
  reader.offset = 8;
  return {
    address,
    bidder: reader.address(),
    nftMint: reader.address(),
    amountLamports: reader.u64(),
    createdSlot: reader.u64(),
    bump: reader.u8(),
  };
}

// ---------------------------------------------------------------------------
// Instruction builders
// ---------------------------------------------------------------------------

const read = (address: Address) => ({ address, role: AccountRole.READONLY });
const write = (address: Address) => ({ address, role: AccountRole.WRITABLE });
const readSigner = (address: Address) => ({ address, role: AccountRole.READONLY_SIGNER });
const writeSigner = (address: Address) => ({ address, role: AccountRole.WRITABLE_SIGNER });

function instruction(
  programId: Address,
  name: InstructionName,
  accounts: { address: Address; role: AccountRole }[],
  data?: Uint8Array,
): Instruction {
  const discriminatorBytes = GLOBAL_DISCRIMINATORS[name];
  if (!data) return { programAddress: programId, accounts, data: discriminatorBytes };
  const payload = new Uint8Array(discriminatorBytes.length + data.length);
  payload.set(discriminatorBytes, 0);
  payload.set(data, discriminatorBytes.length);
  return { programAddress: programId, accounts, data: payload };
}

export interface InitializeConfigArgs {
  programId: Address;
  admin: Address;
  backendAuthority: Address;
}

export async function buildInitializeConfigInstruction({
  programId,
  admin,
  backendAuthority,
}: InitializeConfigArgs): Promise<Instruction> {
  const [config] = await findConfigPda(programId);
  const data = new Writer().raw(addressEncoder.encode(backendAuthority)).build();
  return instruction(programId, "initialize_config", [
    writeSigner(admin),
    write(config),
    read(SYSTEM_PROGRAM_ADDRESS),
  ], data);
}

export interface CreateBoxToken {
  mint: Address;
  userAta: Address;
  vaultAta: Address;
}

export interface CreateBoxArgs {
  programId: Address;
  user: Address;
  backendAuthority: Address;
  nftMint: Address;
  nftAta: Address;
  categoryId: string;
  durationSecs: bigint;
  valueUsdCents: bigint;
  /** 32-byte seed the per-token vesting schedules derive from. */
  seed: Uint8Array;
  /** Amounts in the token's smallest unit, same order as `tokens`. */
  amounts: bigint[];
  /** Each token's share of the box in basis points; must sum to 10 000. */
  weights: number[];
  tokens: CreateBoxToken[];
}

export async function buildCreateBoxInstruction(args: CreateBoxArgs): Promise<Instruction> {
  const { programId, tokens, amounts, weights, seed } = args;
  if (tokens.length !== amounts.length) throw new Error("tokens/amounts length mismatch");
  if (tokens.length !== weights.length) throw new Error("tokens/weights length mismatch");
  if (seed.length !== 32) throw new Error("seed must be 32 bytes");
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightTotal !== 10_000) throw new Error(`weights must sum to 10 000, got ${weightTotal}`);
  if (tokens.length < MIN_BOX_TOKENS || tokens.length > MAX_BOX_TOKENS) {
    throw new Error(`a box holds ${MIN_BOX_TOKENS}-${MAX_BOX_TOKENS} tokens`);
  }
  const [config] = await findConfigPda(programId);
  const [boxState] = await findBoxPda(programId, args.nftMint);

  const data = new Writer()
    .string(args.categoryId)
    .i64(args.durationSecs)
    .u64(args.valueUsdCents)
    .raw(seed)
    .vecU64(amounts)
    .vecU16(weights)
    .build();

  const accounts = [
    writeSigner(args.user),
    read(config),
    readSigner(args.backendAuthority),
    writeSigner(args.nftMint),
    write(boxState),
    write(args.nftAta),
    read(TOKEN_PROGRAM_ADDRESS),
    read(TOKEN_2022_PROGRAM_ADDRESS),
    read(ASSOCIATED_TOKEN_PROGRAM_ADDRESS),
    read(SYSTEM_PROGRAM_ADDRESS),
    read(RENT_SYSVAR_ADDRESS),
    ...tokens.flatMap((token) => [read(token.mint), write(token.userAta), write(token.vaultAta)]),
  ];

  return instruction(programId, "create_box", accounts, data);
}

export interface ClaimVestedToken {
  mint: Address;
  vaultAta: Address;
  ownerAta: Address;
}

export interface ClaimVestedArgs {
  programId: Address;
  owner: Address;
  boxState: Address;
  tokens: ClaimVestedToken[];
}

export async function buildClaimVestedInstruction({
  programId,
  owner,
  boxState,
  tokens,
}: ClaimVestedArgs): Promise<Instruction> {
  return instruction(programId, "claim_vested", [
    writeSigner(owner),
    write(boxState),
    read(TOKEN_PROGRAM_ADDRESS),
    ...tokens.flatMap((token) => [read(token.mint), write(token.vaultAta), write(token.ownerAta)]),
  ]);
}

export interface PlaceBidArgs {
  programId: Address;
  bidder: Address;
  boxState: Address;
  bidState: Address;
  amountLamports: bigint;
}

export function buildPlaceBidInstruction({
  programId,
  bidder,
  boxState,
  bidState,
  amountLamports,
}: PlaceBidArgs): Instruction {
  return instruction(programId, "place_bid", [
    writeSigner(bidder),
    read(boxState),
    write(bidState),
    read(SYSTEM_PROGRAM_ADDRESS),
  ], new Writer().u64(amountLamports).build());
}

export interface AcceptBidArgs {
  programId: Address;
  seller: Address;
  boxState: Address;
  bidState: Address;
  bidder: Address;
  nftMint: Address;
  sellerNftAta: Address;
  bidderNftAta: Address;
}

export function buildAcceptBidInstruction({
  programId,
  seller,
  boxState,
  bidState,
  bidder,
  nftMint,
  sellerNftAta,
  bidderNftAta,
}: AcceptBidArgs): Instruction {
  return instruction(programId, "accept_bid", [
    writeSigner(seller),
    write(boxState),
    write(bidState),
    write(bidder),
    write(nftMint),
    write(sellerNftAta),
    write(bidderNftAta),
    read(TOKEN_2022_PROGRAM_ADDRESS),
    read(ASSOCIATED_TOKEN_PROGRAM_ADDRESS),
    read(SYSTEM_PROGRAM_ADDRESS),
  ]);
}

export interface CancelBidArgs {
  programId: Address;
  bidder: Address;
  boxState: Address;
  bidState: Address;
}

export function buildCancelBidInstruction({
  programId,
  bidder,
  boxState,
  bidState,
}: CancelBidArgs): Instruction {
  return instruction(programId, "cancel_bid", [
    writeSigner(bidder),
    read(boxState),
    write(bidState),
  ]);
}

export { base58Decoder };

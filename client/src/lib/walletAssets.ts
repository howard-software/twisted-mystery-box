/**
 * Reads everything the connected wallet holds, straight from the validator.
 *
 * Token accounts come from `getTokenAccountsByOwner` on both token programs,
 * decimals come from the mint (they are not stored on the account), and an NFT
 * is a mint with zero decimals holding exactly one unit. Artwork is resolved
 * from Metaplex metadata, from a Token-2022 metadata extension, or — for this
 * app's own box NFTs, which carry no on-chain metadata by design — from the
 * API's box record.
 */
import {
  getAddressEncoder,
  getBase58Decoder,
  getBase64Encoder,
  getProgramDerivedAddress,
  type Address,
  type ReadonlyUint8Array,
} from "@solana/kit";
import {
  TOKEN_2022_PROGRAM_ADDRESS,
  TOKEN_PROGRAM_ADDRESS,
} from "@shared";
import { api, boxArtUrl, type BoxDto } from "./api";
import { rpc, RPC_URL } from "./solana";

const base64ToBytes = getBase64Encoder();
const base58 = getBase58Decoder();
const addressEncoder = getAddressEncoder();
const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

const METAPLEX_PROGRAM = "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s" as Address;
const TOKEN_METADATA_EXTENSION = 19;

export interface TokenAsset {
  mint: string;
  account: string;
  amount: bigint;
  decimals: number;
  symbol: string | null;
  name: string | null;
  image: string | null;
  priceUsd: number | null;
}

export interface NftAsset {
  mint: string;
  account: string;
  name: string | null;
  symbol: string | null;
  uri: string | null;
  image: string | null;
  description: string | null;
  source: "metaplex" | "token-2022" | "box" | "none";
  box: BoxDto | null;
}

export interface WalletSnapshot {
  lamports: bigint;
  tokens: TokenAsset[];
  nfts: NftAsset[];
  fetchedAt: number;
}

interface RawTokenAccount {
  account: string;
  mint: string;
  amount: bigint;
}

function u64(data: ReadonlyUint8Array, offset: number): bigint {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true);
}

function u32(data: ReadonlyUint8Array, offset: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}

function u16(data: ReadonlyUint8Array, offset: number): number {
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(offset, true);
}

function parseTokenAccount(addressValue: string, data: ReadonlyUint8Array): RawTokenAccount | null {
  if (data.length < 72) return null;
  return {
    account: addressValue,
    mint: base58.decode(data.subarray(0, 32)),
    amount: u64(data, 64),
  };
}

async function tokenAccountsOf(owner: Address): Promise<RawTokenAccount[]> {
  const out: RawTokenAccount[] = [];
  for (const programId of [TOKEN_PROGRAM_ADDRESS, TOKEN_2022_PROGRAM_ADDRESS] as Address[]) {
    try {
      const { value } = await rpc
        .getTokenAccountsByOwner(owner, { programId }, { encoding: "base64" })
        .send();
      for (const entry of value) {
        const bytes = base64ToBytes.encode(entry.account.data[0]);
        const parsed = parseTokenAccount(entry.pubkey, bytes);
        if (parsed) out.push(parsed);
      }
    } catch {
      // A token program the validator does not serve is not fatal.
    }
  }
  return out;
}

interface MintInfo {
  decimals: number;
  metadata: { name: string; symbol: string; uri: string } | null;
}

function readPaddedString(data: ReadonlyUint8Array, offset: number, length: number): string {
  const slice = data.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return utf8Decoder.decode(end >= 0 ? slice.subarray(0, end) : slice).trim();
}

/** Token-2022 TokenMetadata extension: name/symbol/uri live inside the mint. */
function parseToken2022Metadata(data: ReadonlyUint8Array): MintInfo["metadata"] {
  // 82-byte base mint + 1 byte account type, then TLV entries.
  let offset = 83;
  while (offset + 4 <= data.length) {
    const type = u16(data, offset);
    const length = u16(data, offset + 2);
    const start = offset + 4;
    if (start + length > data.length) break;
    if (type === TOKEN_METADATA_EXTENSION) {
      try {
        let cursor = start;
        const hasAuthority = data[cursor] === 1;
        cursor += 1;
        if (hasAuthority) cursor += 32;
        cursor += 32; // mint
        const readString = () => {
          const size = u32(data, cursor);
          const value = utf8Decoder.decode(data.subarray(cursor + 4, cursor + 4 + size));
          cursor += 4 + size;
          return value;
        };
        const name = readString();
        const symbol = readString();
        const uri = readString();
        return { name, symbol, uri };
      } catch {
        return null;
      }
    }
    offset = start + length;
  }
  return null;
}

async function loadMints(mints: string[]): Promise<Map<string, MintInfo>> {
  const out = new Map<string, MintInfo>();
  const chunks: string[][] = [];
  for (let i = 0; i < mints.length; i += 100) chunks.push(mints.slice(i, i + 100));

  for (const chunk of chunks) {
    try {
      const { value } = await rpc
        .getMultipleAccounts(chunk as Address[], { encoding: "base64" })
        .send();
      chunk.forEach((mint, index) => {
        const account = value[index];
        if (!account) return;
        const data = base64ToBytes.encode(account.data[0]);
        if (data.length < 45) return;
        out.set(mint, {
          decimals: data[44] ?? 0,
          metadata: data.length > 83 ? parseToken2022Metadata(data) : null,
        });
      });
    } catch {
      // Leave the mints unresolved; they render with their raw amount.
    }
  }
  return out;
}

async function metaplexMetadata(mint: string): Promise<MintInfo["metadata"]> {
  try {
    const [pda] = await getProgramDerivedAddress({
      programAddress: METAPLEX_PROGRAM,
      seeds: [
        utf8.encode("metadata"),
        addressEncoder.encode(METAPLEX_PROGRAM),
        addressEncoder.encode(mint as Address),
      ],
    });
    const { value } = await rpc.getAccountInfo(pda, { encoding: "base64" }).send();
    if (!value) return null;
    const data = base64ToBytes.encode(value.data[0]);
    if (data.length < 307) return null;
    return {
      name: readPaddedString(data, 65, 32),
      symbol: readPaddedString(data, 97, 10),
      uri: readPaddedString(data, 107, 200),
    };
  } catch {
    return null;
  }
}

function gatewayUrl(uri: string): string {
  if (uri.startsWith("ipfs://")) {
    return `https://ipfs.io/ipfs/${uri.slice("ipfs://".length).replace(/^ipfs\//, "")}`;
  }
  if (uri.startsWith("ar://")) return `https://arweave.net/${uri.slice("ar://".length)}`;
  return uri;
}

interface JsonMetadata {
  name?: string;
  image?: string;
  description?: string;
}

async function fetchJsonMetadata(uri: string | null): Promise<JsonMetadata | null> {
  if (!uri) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const response = await fetch(gatewayUrl(uri), { signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return null;
    return (await response.json()) as JsonMetadata;
  } catch {
    return null;
  }
}

/**
 * A failed balance read must not render as `0 SOL`: an unreachable validator
 * (wrong RPC endpoint, blocked by the browser's local-network permission) looks
 * exactly like a wallet the faucet never funded, and the user has nothing to act
 * on. Throw so the page can name the endpoint it could not reach.
 */
async function readBalance(owner: Address): Promise<bigint> {
  try {
    const { value } = await rpc.getBalance(owner).send();
    return value;
  } catch (caught) {
    throw new Error(`cannot read the chain at ${RPC_URL} — ${describeRpcFailure(caught)}`);
  }
}

/** One line a user can act on; kit's raw text ends in a decoder invocation. */
function describeRpcFailure(caught: unknown): string {
  if (caught instanceof TypeError) return "the browser could not reach it";
  const raw = caught instanceof Error ? caught.message : String(caught);
  if (raw.startsWith("Solana error #8100002")) {
    return "the endpoint answered with an HTTP error (is /rpc proxied?)";
  }
  const trimmed = raw.split(/;\s*Decode this error/)[0] ?? raw;
  return trimmed.length > 120 ? `${trimmed.slice(0, 117)}…` : trimmed;
}

export async function loadWalletSnapshot(owner: Address): Promise<WalletSnapshot> {
  const lamports = await readBalance(owner);
  const [accounts, boxes] = await Promise.all([
    tokenAccountsOf(owner),
    api.marketplace().then((response) => response.boxes).catch(() => [] as BoxDto[]),
  ]);

  const mints = [...new Set(accounts.map((entry) => entry.mint))];
  const mintInfo = await loadMints(mints);

  const nftAccounts = accounts.filter((entry) => {
    const info = mintInfo.get(entry.mint);
    return info?.decimals === 0 && entry.amount === 1n;
  });
  // Empty ATAs are rent-only noise; keep what the wallet actually holds.
  const tokenAccounts = accounts.filter(
    (entry) => !nftAccounts.includes(entry) && entry.amount > 0n,
  );

  const fungibleMints = [...new Set(tokenAccounts.map((entry) => entry.mint))];
  const tokenMeta = new Map<string, { symbol?: string; name?: string; image?: string | null; priceUsd?: number | null }>();
  for (let i = 0; i < fungibleMints.length; i += 25) {
    try {
      const response = await api.tokens(fungibleMints.slice(i, i + 25));
      for (const token of response.tokens) tokenMeta.set(token.mint, token);
    } catch {
      // Prices are a nicety; holdings still render without them.
    }
  }

  const nfts = await Promise.all(
    nftAccounts.map(async (entry): Promise<NftAsset> => {
      const box = boxes.find((candidate) => candidate.nftMint === entry.mint) ?? null;
      const onChain = mintInfo.get(entry.mint)?.metadata ?? null;
      const metaplex = onChain ? null : await metaplexMetadata(entry.mint);
      const metadata = onChain ?? metaplex;
      const json = await fetchJsonMetadata(metadata?.uri ?? null);

      const source: NftAsset["source"] = onChain
        ? "token-2022"
        : metaplex
          ? "metaplex"
          : box
            ? "box"
            : "none";

      return {
        mint: entry.mint,
        account: entry.account,
        name: json?.name ?? metadata?.name ?? box?.name ?? null,
        symbol: metadata?.symbol ?? null,
        uri: metadata?.uri ?? null,
        // A box mint has no metadata: its artwork is the animated SVG the API
        // draws from the box's own composition and seed.
        image: json?.image ? gatewayUrl(json.image) : box ? boxArtUrl(box.nftMint) : null,
        description: json?.description ?? null,
        source,
        box,
      };
    }),
  );

  const tokens = tokenAccounts
    .map((entry): TokenAsset => {
      const meta = tokenMeta.get(entry.mint);
      return {
        mint: entry.mint,
        account: entry.account,
        amount: entry.amount,
        decimals: mintInfo.get(entry.mint)?.decimals ?? 0,
        symbol: meta?.symbol ?? null,
        name: meta?.name ?? null,
        image: meta?.image ?? null,
        priceUsd: meta?.priceUsd ?? null,
      };
    })
    .sort((a, b) => Number(b.amount) - Number(a.amount));

  return { lamports, tokens, nfts, fetchedAt: Date.now() };
}

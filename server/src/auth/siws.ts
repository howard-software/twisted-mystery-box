/**
 * Sign-In With Solana (CAIP-122 flavoured) + JWT sessions.
 *
 * Nonces live in memory with a 5 minute TTL: the backend is stateless apart
 * from short-lived anti-reroll caches, so nothing here is durable by design.
 */
import { randomBytes } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import {
  getBase58Encoder,
  getPublicKeyFromAddress,
  verifySignature,
  type Address,
  type ReadonlyUint8Array,
  type SignatureBytes,
} from "@solana/kit";
import { config } from "../config";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_NONCES = 5_000;

interface Challenge {
  address: Address;
  message: string;
  expiresAt: number;
}

const challenges = new Map<string, Challenge>();
const utf8 = new TextEncoder();

/**
 * HS256 signing key. An unset JWT_SECRET mints a random per-boot secret, so a
 * deployment can never be signed with a key that appears in the repo. Sessions
 * then stop working across a restart, which is the right trade for local use.
 */
const secret = (() => {
  if (config.jwtSecret.length > 0) return utf8.encode(config.jwtSecret);
  console.warn(
    "[siws] JWT_SECRET is unset — signing sessions with a random per-boot secret (sessions end on restart).",
  );
  return new Uint8Array(randomBytes(32));
})();

export interface SessionClaims {
  wallet: Address;
  issuedAt: number;
  expiresAt: number;
}

function pruneExpired(now = Date.now()): void {
  for (const [nonce, challenge] of challenges) {
    if (challenge.expiresAt <= now) challenges.delete(nonce);
  }
  // Defensive bound: a flood of challenges must not grow without limit.
  if (challenges.size > MAX_NONCES) {
    const overflow = challenges.size - MAX_NONCES;
    let removed = 0;
    for (const nonce of challenges.keys()) {
      challenges.delete(nonce);
      if (++removed >= overflow) break;
    }
  }
}

export function buildChallenge(address: Address): { nonce: string; message: string; expiresAt: number } {
  pruneExpired();
  const nonce = randomBytes(16).toString("hex");
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MS);

  const message = [
    `${config.siwsDomain} wants you to sign in with your Solana account:`,
    address,
    "",
    "Sign in to Twisted Mystery Box. This request will not trigger a blockchain transaction or cost any gas.",
    "",
    `URI: ${config.siwsUri}`,
    "Version: 1",
    "Chain ID: solana:localnet",
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join("\n");

  challenges.set(nonce, { address, message, expiresAt: expiresAt.getTime() });
  return { nonce, message, expiresAt: expiresAt.getTime() };
}

export class SiwsError extends Error {}

export async function verifyChallenge(
  address: Address,
  message: string,
  signature: string,
): Promise<void> {
  pruneExpired();
  const match = /^Nonce: ([0-9a-f]{32})$/m.exec(message);
  if (!match?.[1]) throw new SiwsError("challenge is missing a nonce");
  const nonce = match[1];

  const challenge = challenges.get(nonce);
  if (!challenge) throw new SiwsError("unknown or already-used nonce");
  // Single use, success or failure, to stop replay attempts.
  challenges.delete(nonce);

  if (challenge.expiresAt <= Date.now()) throw new SiwsError("challenge expired");
  if (challenge.address !== address) throw new SiwsError("challenge was issued for another wallet");
  if (challenge.message !== message) throw new SiwsError("challenge message was modified");

  let signatureBytes: ReadonlyUint8Array;
  try {
    signatureBytes = getBase58Encoder().encode(signature);
  } catch {
    throw new SiwsError("signature is not valid base58");
  }
  if (signatureBytes.length !== 64) throw new SiwsError("signature must be 64 bytes");

  const publicKey = await getPublicKeyFromAddress(address);
  const valid = await verifySignature(
    publicKey,
    signatureBytes as SignatureBytes,
    utf8.encode(message),
  );
  if (!valid) throw new SiwsError("signature does not match the message");
}

export async function issueToken(address: Address): Promise<{ token: string; expiresAt: number }> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + config.jwtTtlSeconds;
  const token = await new SignJWT({ wallet: address })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(address)
    .setIssuedAt(now)
    .setExpirationTime(expiresAt)
    .setIssuer(config.siwsDomain)
    .setAudience("twisted-mystery-box")
    .sign(secret);
  return { token, expiresAt: expiresAt * 1000 };
}

/** Returns the wallet for a `Bearer` token, or null. */
export async function readSession(authorization: string | undefined): Promise<Address | null> {
  if (!authorization?.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: config.siwsDomain,
      audience: "twisted-mystery-box",
    });
    const wallet = (payload.wallet ?? payload.sub) as Address | undefined;
    return wallet ?? null;
  } catch {
    return null;
  }
}

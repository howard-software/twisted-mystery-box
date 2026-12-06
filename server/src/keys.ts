/**
 * Ed25519 key helpers built on @solana/keys primitives.
 *
 * `KeyPairSigner` never exposes its private half, so any flow that needs the
 * 64-byte secret (wallet import banner, demo mint keypairs) derives it here
 * from a raw 32-byte seed instead.
 */
import {
  createKeyPairFromPrivateKeyBytes,
  createKeyPairSignerFromBytes,
  type KeyPairSigner,
} from "@solana/kit";

export interface KeypairWithSecret {
  signer: KeyPairSigner;
  /** 64 bytes: seed || public key, the Solana wallet-import format. */
  secretKey: Uint8Array;
}

export async function secretKeyFromSeed(seed: Uint8Array): Promise<Uint8Array> {
  if (seed.length !== 32) throw new Error("seed must be 32 bytes");
  const keyPair = await createKeyPairFromPrivateKeyBytes(seed);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  const secretKey = new Uint8Array(64);
  secretKey.set(seed, 0);
  secretKey.set(publicKey, 32);
  return secretKey;
}

export async function signerFromSecret(secretKey: Uint8Array): Promise<KeyPairSigner> {
  if (secretKey.length !== 64) throw new Error("secret key must be 64 bytes");
  return createKeyPairSignerFromBytes(secretKey);
}

export async function generateKeypair(): Promise<KeypairWithSecret> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const secretKey = await secretKeyFromSeed(seed);
  return { signer: await signerFromSecret(secretKey), secretKey };
}

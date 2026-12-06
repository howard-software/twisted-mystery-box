import { readFile } from "node:fs/promises";
import {
  address,
  createKeyPairSignerFromBytes,
  type Address,
  type KeyPairSigner,
} from "@solana/kit";
import { config } from "./config";

export interface Deployment {
  programId: Address;
  backendAuthority: Address;
  rpcUrl: string;
  initialized: boolean;
  deployedAt?: string;
}

let deployment: Deployment | null = null;
let backendSigner: KeyPairSigner | null = null;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson<T>(path: string): Promise<T> {
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as T;
}

/**
 * The anchor-deployer container writes these files, so startup waits for it.
 * `depends_on: service_completed_successfully` normally makes this instant; the
 * retry loop is what makes `bun src/index.ts` usable outside Docker too.
 */
export async function loadDeployment(timeoutMs = 180_000): Promise<Deployment> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    try {
      const program = await readJson<{
        programId: string;
        backendAuthority: string;
        rpcUrl?: string;
        initialized?: boolean;
        deployedAt?: string;
      }>(config.programSharedPath);

      const secret = await readJson<number[]>(config.backendKeyPath);
      const signer = await createKeyPairSignerFromBytes(Uint8Array.from(secret));

      const loaded: Deployment = {
        programId: address(program.programId),
        backendAuthority: address(program.backendAuthority),
        rpcUrl: program.rpcUrl ?? config.rpcUrl,
        initialized: program.initialized ?? false,
        deployedAt: program.deployedAt,
      };

      if (signer.address !== loaded.backendAuthority) {
        throw new Error(
          `backend authority mismatch: keypair ${signer.address} != program.json ${loaded.backendAuthority}`,
        );
      }

      deployment = loaded;
      backendSigner = signer;
      return loaded;
    } catch (error) {
      lastError = error;
      await sleep(2000);
    }
  }

  throw new Error(
    `could not load deployment from ${config.programSharedPath}: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

export function getDeployment(): Deployment {
  if (!deployment) throw new Error("deployment not loaded yet");
  return deployment;
}

export function getBackendSigner(): KeyPairSigner {
  if (!backendSigner) throw new Error("backend signer not loaded yet");
  return backendSigner;
}

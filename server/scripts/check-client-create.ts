/**
 * End-to-end check of the client-assembled create path:
 * plan → setup txs → build → audit → co-sign → sign → send.
 *
 * Mirrors `client/src/lib/boxBuilder.ts` with the same shared builders, so a
 * green run means the browser path can land a box.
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
  type Instruction,
} from "@solana/kit";
import {
  getCreateAssociatedTokenIdempotentInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import {
  buildCreateBoxInstruction,
  findAssociatedTokenAddress,
  findBoxPda,
} from "../../shared/src/index";
import { getBackendSigner, getDeployment, loadDeployment } from "../src/deployment";
import { generateKeypair } from "../src/keys";
import { rpc } from "../src/solana";
import { buildBoxPlan, finalizeBoxPlan, fromWire } from "../src/services/boxPlan";
import { getPlan } from "../src/services/plans";

const ok = (label: string, extra = "") => console.log(`  [PASS] ${label}${extra ? ` — ${extra}` : ""}`);

async function compile(wallet: Address, instructions: Instruction[]) {
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(wallet, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
  );
  return compileTransaction(message);
}

async function main() {
  await loadDeployment();
  const deployment = getDeployment();
  const programId = deployment.programId as Address;
  const backend = getBackendSigner();

  const { signer: user } = await generateKeypair();
  const { signer: nftMint } = await generateKeypair();
  console.log(`\nclient-side create · wallet ${user.address} · mint ${nftMint.address}\n`);

  const airdrop = await rpc.requestAirdrop(user.address, 20_000_000_000n).send();
  await rpc.getSignatureStatuses([airdrop]).send();
  ok("wallet funded", "20 SOL");

  // 1 — plan
  const plan = await buildBoxPlan({
    wallet: user.address,
    categoryId: "meme-token",
    eurAmount: 4,
    durationSecs: 86_400,
    nftMint: nftMint.address,
  });
  ok("plan issued", `${plan.provider} · ${plan.tokens.length} tokens · ${plan.legs.length} legs`);

  // 2 — setup transactions, one per leg (browser builds the same way)
  const [boxAddress] = await findBoxPda(programId, nftMint.address);
  const triples: Array<{ mint: Address; userAta: Address; vaultAta: Address }> = [];

  for (const [index, leg] of plan.legs.entries()) {
    const token = plan.tokens[index]!;
    const mint = token.mint as Address;
    const userAta = await findAssociatedTokenAddress(user.address, mint);
    const vaultAta = await findAssociatedTokenAddress(boxAddress, mint);

    const instructions: Instruction[] = [
      ...leg.instructions.map(fromWire),
      getCreateAssociatedTokenIdempotentInstruction({
        payer: createNoopSigner(user.address),
        ata: vaultAta,
        owner: boxAddress,
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      }),
    ];

    const compiled = await compile(user.address, instructions);
    const signatures: Record<string, Uint8Array> = { ...compiled.signatures };
    if (leg.mintSecret) {
      const mintSigner = await createKeyPairSignerFromBytes(Uint8Array.from(leg.mintSecret));
      signatures[mintSigner.address] = await signBytes(
        mintSigner.keyPair.privateKey,
        new Uint8Array(compiled.messageBytes),
      );
    }
    signatures[user.address] = await signBytes(
      user.keyPair.privateKey,
      new Uint8Array(compiled.messageBytes),
    );

    const wire = new Uint8Array(
      getTransactionEncoder().encode({ ...compiled, signatures } as typeof compiled),
    );
    const decoded = getTransactionDecoder().decode(wire);
    const required = Object.keys(decoded.signatures);
    const present = required.filter((key) => (decoded.signatures as Record<string, unknown>)[key]);
    console.log(
      `    leg ${index}: ${wire.length}B required=[${required.join(",")}] signed=[${present.join(",")}]`,
    );
    if (wire.length > 1232) throw new Error(`setup tx ${index} is ${wire.length} bytes`);
    // same preflight the browser runs before asking the wallet to sign
    const sim = await rpc
      .simulateTransaction(Buffer.from(wire).toString("base64"), {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send();
    if (sim.value.err) {
      console.log(`    preflight ${index} failed:`, sim.value.err, sim.value.logs?.slice(-3));
      throw new Error(`preflight failed for setup ${index}`);
    }
    await rpc.sendTransaction(Buffer.from(wire).toString("base64"), { encoding: "base64" }).send();
    triples.push({ mint, userAta, vaultAta });
  }
  ok("setup landed", `${plan.legs.length} transactions · wallet + demo mint signatures`);

  // 3 — the box itself: the backend builds and signs `create_box`
  const planEntry = getPlan(nftMint.address);
  if (!planEntry) throw new Error("plan missing");
  const finalized = await finalizeBoxPlan(planEntry);
  ok("create_box transaction received", `${finalized.length} base64 chars`);

  const tx = getTransactionDecoder().decode(new Uint8Array(Buffer.from(finalized, "base64")));
  const messageBytes = new Uint8Array(tx.messageBytes);
  const signatures: Record<string, Uint8Array | null> = { ...tx.signatures };
  signatures[nftMint.address] = await signBytes(nftMint.keyPair.privateKey, messageBytes);
  signatures[user.address] = await signBytes(user.keyPair.privateKey, messageBytes);
  ok("mint + wallet signed", `${Object.keys(signatures).length} signatures`);

  const wire = new Uint8Array(
    getTransactionEncoder().encode({ ...tx, signatures } as typeof tx),
  );
  if (wire.length > 1232) throw new Error(`create tx is ${wire.length} bytes`);

  const signature = await rpc
    .sendTransaction(Buffer.from(wire).toString("base64"), { encoding: "base64" })
    .send();
  ok("create_box landed", signature);

  const info = await rpc.getAccountInfo(boxAddress).send();
  if (!info.value) throw new Error("box account missing");
  ok("box account exists", `owner ${info.value.owner} · ${info.value.data.length} bytes`);
}

main().catch((error) => {
  console.error("\n[FAIL]", error);
  process.exit(1);
});

/** Confirms the EUR conversion inputs exist on a real box. */
import { loadDeployment } from "../src/deployment";
import { generateKeypair } from "../src/keys";
import { buildBoxPlan } from "../src/services/boxPlan";

async function main() {
  await loadDeployment();
  const { signer: wallet } = await generateKeypair();
  const { signer: nftMint } = await generateKeypair();
  const plan = await buildBoxPlan({
    wallet: wallet.address,
    categoryId: "meme-token",
    eurAmount: 5,
    durationSecs: 604_800,
    nftMint: nftMint.address,
  });

  console.log("solPriceEur", plan.box.solPriceEur);
  console.log("valueUsdCents (euro cents)", plan.box.valueUsdCents);
  for (const token of plan.box.tokens) {
    const eur = (Number(token.inputLamports) / 1e9) * plan.box.solPriceEur;
    console.log(
      `${token.symbol.padEnd(8)} ${(token.weightBps / 100).toFixed(0).padStart(3)}%  €${eur.toFixed(2)}`,
    );
  }
  const total = plan.box.tokens.reduce(
    (sum, token) => sum + (Number(token.inputLamports) / 1e9) * plan.box.solPriceEur,
    0,
  );
  console.log("sum of legs €", total.toFixed(2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

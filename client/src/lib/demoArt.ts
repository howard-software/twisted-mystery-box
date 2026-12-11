/**
 * Placeholder artwork for the marketplace. The files live in client/public/demo
 * and are stand-ins: replace them with real renders under the same names, or
 * point these paths at new ones. The NFT's own generated art stays on the box
 * detail page.
 */
export const HERO_ART = "/demo/hero-open.svg";
export const COLLECTION_ART = "/demo/hero-collection.svg";

const BOX_ART = Array.from(
  { length: 10 },
  (_, i) => `/demo/box-${String(i + 1).padStart(2, "0")}.svg`,
);

/** Same box, same picture: the image is picked from a hash of the mint. */
export function demoBoxArt(nftMint: string): string {
  let hash = 0;
  for (let i = 0; i < nftMint.length; i += 1) {
    hash = (hash * 31 + nftMint.charCodeAt(i)) >>> 0;
  }
  return BOX_ART[hash % BOX_ART.length] ?? "/demo/box-01.svg";
}

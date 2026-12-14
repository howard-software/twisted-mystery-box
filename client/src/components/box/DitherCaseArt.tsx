import { useEffect, useRef } from "react";
import { CASE_ART } from "./BoxCaseArt";

/** 8×8 Bayer matrix: the order cells cross a threshold, spread evenly. */
const BAYER = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28,
  52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39,
  13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

/** Dark to lime, the app's accent ramp. */
const RAMP: ReadonlyArray<readonly [number, number, number]> = [
  [7, 10, 8],
  [38, 52, 30],
  [118, 158, 52],
  [197, 242, 74],
];

/** Screen pixels per dither cell. */
const CELL = 2;
const REVEAL_MS = 650;

interface Dithered {
  width: number;
  height: number;
  /** Dithered RGBA, transparent where the render is. */
  pixels: Uint8ClampedArray;
  /** Bayer threshold per cell: the cell reveals once progress passes it. */
  order: Float32Array;
}

function dither(image: HTMLImageElement, width: number, height: number): Dithered {
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const context = source.getContext("2d")!;
  context.drawImage(image, 0, 0, width, height);
  const input = context.getImageData(0, 0, width, height).data;

  const pixels = new Uint8ClampedArray(width * height * 4);
  const order = new Float32Array(width * height);
  const levels = RAMP.length - 1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const cell = y * width + x;
      const i = cell * 4;
      const threshold = BAYER[(y % 8) * 8 + (x % 8)]!;
      order[cell] = threshold;
      if (input[i + 3]! < 128) continue;

      // A slight lift: the case is mostly near-black, but too much flattens the lid.
      const luma = (0.2126 * input[i]! + 0.7152 * input[i + 1]! + 0.0722 * input[i + 2]!) / 255;
      // Stretched around the mid-tones, so the evenly lit green interior
      // still spreads over more than one step of the ramp.
      const contrasted = Math.max(0, Math.min(1, (Math.pow(luma, 0.9) - 0.42) * 1.7 + 0.42));
      const scaled = contrasted * levels;
      const base = Math.floor(scaled);
      const level = Math.min(levels, base + (scaled - base > threshold ? 1 : 0));
      const [r, g, b] = RAMP[level]!;
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels, order };
}

/**
 * The landing hero's case: dithered at rest, and on hovering its panel the
 * dither dissolves cell by cell, in Bayer order, into the full render under it.
 */
export function DitherCaseArt({ className }: { className?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const context = canvas.getContext("2d")!;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let data: Dithered | null = null;
    let frame: ImageData | null = null;
    let progress = 0;
    let target = 0;
    let raf = 0;
    let last = 0;
    let cancelled = false;

    const paint = () => {
      if (!data || !frame) return;
      const out = frame.data;
      const { pixels, order } = data;
      for (let cell = 0; cell < order.length; cell += 1) {
        const i = cell * 4;
        out[i + 3] = order[cell]! < progress ? 0 : pixels[i + 3]!;
      }
      context.putImageData(frame, 0, 0);
    };

    const step = (now: number) => {
      const delta = last ? now - last : 16;
      last = now;
      const direction = Math.sign(target - progress);
      progress = reduceMotion
        ? target
        : Math.max(0, Math.min(1, progress + (direction * delta) / REVEAL_MS));
      paint();
      if (progress !== target) raf = requestAnimationFrame(step);
      else last = 0;
    };

    const animateTo = (value: number) => {
      target = value;
      cancelAnimationFrame(raf);
      last = 0;
      raf = requestAnimationFrame(step);
    };

    const image = new Image();
    const build = () => {
      if (cancelled || !image.naturalWidth) return;
      const width = Math.max(1, Math.round(wrap.clientWidth / CELL));
      const height = Math.max(1, Math.round((width * image.naturalHeight) / image.naturalWidth));
      data = dither(image, width, height);
      canvas.width = width;
      canvas.height = height;
      frame = new ImageData(new Uint8ClampedArray(data.pixels), width, height);
      paint();
    };
    image.onload = build;
    image.src = CASE_ART;

    const resize = new ResizeObserver(build);
    resize.observe(wrap);

    // The whole panel is the hover target, so the reveal starts before the
    // pointer reaches the case.
    const panel = wrap.closest(".promo") ?? wrap;
    const enter = () => animateTo(1);
    const leave = () => animateTo(0);
    panel.addEventListener("pointerenter", enter);
    panel.addEventListener("pointerleave", leave);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      resize.disconnect();
      panel.removeEventListener("pointerenter", enter);
      panel.removeEventListener("pointerleave", leave);
    };
  }, []);

  return (
    <div ref={wrapRef} className={`dither-art ${className ?? ""}`} aria-hidden>
      <img src={CASE_ART} alt="" width={640} height={629} />
      <canvas ref={canvasRef} />
    </div>
  );
}

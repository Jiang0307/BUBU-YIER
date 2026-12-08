export interface ChairMotion {
  camera: DOMMatrix;
  swivel: number;
  headAlign: number;
  scoop: number;
  feet: readonly [number, number];
  weightShift: number;
  hipsForward: number;
  tableReach: number;
  seatBlend: number;
  bodyScale: number;
  desk: number;
}

const chair = new Image();
chair.src = new URL('../assets/swivel-chair-667.webp', import.meta.url).href;
const pinkChair = new Image();
pinkChair.src = new URL('../assets/swivel-chair-667-pink.webp', import.meta.url).href;
const sheetWidth = 460;
const layerHeight = 410;
const scale = 0.30;

export function redrawWhenChairLoads(render: () => void): void {
  if (!chair.complete) chair.addEventListener('load', render, { once: true });
  if (!pinkChair.complete) pinkChair.addEventListener('load', render, { once: true });
}

export function drawSwivelChair(ctx: CanvasRenderingContext2D, swivel: number, pink: boolean): void {
  const image = pink ? pinkChair : chair;
  if (!image.complete || image.naturalWidth === 0) return;
  ctx.drawImage(image, 62 + 3 * swivel, 114 - swivel, sheetWidth * scale, layerHeight * scale);
}

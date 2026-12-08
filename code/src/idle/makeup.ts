import { drawSceneChair, drawWorkstation, type HeadHitArea, type Workstation } from '../scene/bearScene';
import { makeupReturnMs, makeupTileAt, type MakeupPose } from './makeupMotion';

const frames = new Image();
frames.src = new URL('../assets/makeup-frames.webp', import.meta.url).href;

const left = 123;
const top = 58;
const width = 390;
const height = 366;
const columns = 10;
const padding = 2;
const head = new Path2D('M 164 218 C 156 160 176 116 195 103 C 183 60 225 42 248 80 C 291 64 353 64 387 80 C 422 42 459 72 445 108 C 477 146 479 212 465 254 C 455 295 417 316 308 318 C 219 319 166 305 163 266 C 162 250 167 234 164 218 Z');

export function makeupFramesReady(): boolean {
  return frames.complete && frames.naturalWidth > 0;
}

function drawTile(ctx: CanvasRenderingContext2D, elapsedMs: number, x: number, y: number): void {
  const tile = makeupTileAt(elapsedMs);
  const sourceX = (tile % columns) * (width + padding * 2) + padding;
  const sourceY = Math.floor(tile / columns) * (height + padding * 2) + padding;
  ctx.drawImage(frames, sourceX, sourceY, width, height, x, y, width, height);
}

let blendLayer: CanvasRenderingContext2D | undefined;

function drawCharacter(ctx: CanvasRenderingContext2D, { elapsedMs, returnBlend = 0 }: MakeupPose): void {
  if (returnBlend === 0) {
    drawTile(ctx, elapsedMs, left, top);
    return;
  }

  if (!blendLayer) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    blendLayer = canvas.getContext('2d')!;
  }
  const layer = blendLayer;
  layer.clearRect(0, 0, width, height);
  layer.save();
  layer.globalAlpha = 1 - returnBlend;
  drawTile(layer, elapsedMs, 0, 0);
  layer.globalCompositeOperation = 'lighter';
  layer.globalAlpha = returnBlend;
  drawTile(layer, makeupReturnMs, 0, 0);
  layer.restore();
  ctx.drawImage(layer.canvas, left, top);
}

export function drawMakeupFrame(ctx: CanvasRenderingContext2D, workstation: Workstation, pose: MakeupPose): HeadHitArea {
  drawSceneChair(ctx, '一二');
  drawCharacter(ctx, pose);
  drawWorkstation(ctx, workstation, '一二');
  return { path: head, transform: ctx.getTransform() };
}

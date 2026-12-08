import {
  drawBearScene, drawSceneChair, drawWorkstation, scene, type Character, type HeadHitArea, type Workstation,
} from '../scene/bearScene';
import { clamp, clipAboveKeyboard, easeOutBack, easeOutCubic, smoothStep } from '../scene/drawUtils';

const frames = new Image();
frames.src = new URL('../assets/pinch-frames.webp', import.meta.url).href;

// 720×720（3× 高清重绘）图集，每角色 6 帧：0 轻捏 → 1–2 向左扯开 → 3–5 向上提起。
const tileSize = 720;
const sourceScale = 3;
const frameCount = 6;
const handoffStart = 0.48;
const handoffSpan = 0.08;
const staticReducedFrame = 4;

// 按一二本体头身尺寸（302×251）统一标定；布布第 0 帧偏低需微抬齐平。
const spriteFit: Record<Character, {
  scale: number;
  x: number;
  y: number;
  f0LiftY: number;
  tiltRad: number;
  dx: number;
  dy: number;
  gazeX: number;
  gazeY: number;
}> = {
  一二: { scale: 1.80, x: 48, y: -9, f0LiftY: 0, tiltRad: 0.205, dx: -4, dy: 2, gazeX: -11.5, gazeY: 3.5 },
  布布: { scale: 1.80, x: 48, y: -9, f0LiftY: -8.5, tiltRad: 0.145, dx: -4, dy: 2, gazeX: -10.5, gazeY: 4.0 },
};

const pivotX = 309;
const pivotY = 308;
const zeroRub = { x: 0, y: 0, amount: 0 };

// 抵消原图第 4–5 帧整体向上窜起的位移，让拽脸时上半身稳稳留在转椅里。
const frameSeatOffsetY = [0, -2, -3, 2, 11, 16] as const;

const pinchHeadHitPath = new Path2D(
  'M 155 215 C 155 120 220 58 314 58 C 408 58 468 118 468 212 C 468 290 412 332 314 332 C 216 332 155 292 155 215 Z',
);
const pinchCheekHitPath = (() => {
  const path = new Path2D();
  path.ellipse(180, 266, 52, 48, -0.15, 0, Math.PI * 2);
  return path;
})();

export interface CheekPinchMotion {
  x: number;
  y: number;
  amount: number;
  returning: boolean;
}

export function pinchFramesReady(): boolean {
  return frames.complete && frames.naturalWidth > 0;
}

// 按鼠标拖动方向与距离实时映射捏脸帧；从上方划向右侧时随拉力减弱平滑收脸并向右跟转。
function frameForDrag(x: number, y: number): number {
  // 鼠标从左上经过上方画弧转向右侧时（x 超过 -12 逐步向右），左侧拉扯张力平滑减弱，脸颊顺势收回。
  const leftTension = clamp((36 - x) / 48, 0, 1);
  const outward = clamp(-x / 60, 0, 1);
  const lift = clamp(-y / 56, 0, 1) * leftTension;
  const pull = clamp(Math.hypot(Math.min(0, x), Math.min(0, y) * leftTension) / 62, 0, 1);
  if (pull < 0.14) return 0;
  if (lift < 0.22) return outward < 0.50 ? 1 : 2;
  if (lift < 0.44) return 3;
  return lift < 0.72 ? 4 : 5;
}

let tileLayer: CanvasRenderingContext2D | undefined;
let blendLayer: CanvasRenderingContext2D | undefined;
let layerA: CanvasRenderingContext2D | undefined;
let layerB: CanvasRenderingContext2D | undefined;

function ensureOffscreen(
  existing: CanvasRenderingContext2D | undefined,
  width: number,
  height: number,
): CanvasRenderingContext2D {
  if (!existing) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d')!;
  }
  if (existing.canvas.width !== width) existing.canvas.width = width;
  if (existing.canvas.height !== height) existing.canvas.height = height;
  return existing;
}

function prepareTile(character: Character, frameIndex: number, pawOnly = false): HTMLCanvasElement {
  tileLayer = ensureOffscreen(tileLayer, tileSize, tileSize);
  const ctx = tileLayer;
  const row = character === '一二' ? 0 : 1;
  const col = clamp(Math.round(frameIndex), 0, frameCount - 1);

  ctx.clearRect(0, 0, tileSize, tileSize);
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(frames, col * tileSize, row * tileSize, tileSize, tileSize, 0, 0, tileSize, tileSize);

  // 淡出左缘截断的腕部，使其与揉头爪一样自然融入背景。
  ctx.globalCompositeOperation = 'destination-in';
  const wristFade = ctx.createLinearGradient(0, 0, 15 * sourceScale, 0);
  wristFade.addColorStop(0, 'rgba(0, 0, 0, 0)');
  wristFade.addColorStop(0.45, 'rgba(0, 0, 0, 0.65)');
  wristFade.addColorStop(1, 'rgba(0, 0, 0, 1)');
  ctx.fillStyle = wristFade;
  ctx.fillRect(0, 0, tileSize, tileSize);

  if (pawOnly) {
    const pawMask = ctx.createLinearGradient(50 * sourceScale, 0, 57 * sourceScale, 0);
    pawMask.addColorStop(0, 'rgba(0, 0, 0, 1)');
    pawMask.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = pawMask;
    ctx.fillRect(0, 0, tileSize, tileSize);
  }

  ctx.globalCompositeOperation = 'source-over';
  return ctx.canvas;
}

function drawSpritePose(
  ctx: CanvasRenderingContext2D,
  character: Character,
  frameIndex: number,
  extraRotRad = 0,
  extraDx = 0,
  extraDy = 0,
  extraScaleX = 1,
  extraScaleY = 1,
): void {
  const fit = spriteFit[character];
  const frame = clamp(Math.round(frameIndex), 0, frameCount - 1);
  const baseY = fit.y + (frame === 0 ? fit.f0LiftY : 0) + frameSeatOffsetY[frame];
  const drawSize = (tileSize / sourceScale) * fit.scale;

  ctx.save();
  clipAboveKeyboard(ctx, 2);
  ctx.translate(pivotX + extraDx, pivotY + extraDy);
  ctx.rotate(extraRotRad);
  ctx.scale(extraScaleX, extraScaleY);
  ctx.translate(-pivotX, -pivotY);
  ctx.drawImage(prepareTile(character, frame), fit.x, baseY, drawSize, drawSize);
  ctx.restore();
}

function drawTiltedBear(
  ctx: CanvasRenderingContext2D,
  workstation: Workstation,
  character: Character,
  motion: number,
  gazeProgress: number,
  scaleX: number,
  scaleY: number,
): void {
  const fit = spriteFit[character];
  ctx.save();
  clipAboveKeyboard(ctx, 2);
  ctx.translate(pivotX + fit.dx * motion, pivotY + fit.dy * motion);
  ctx.rotate(fit.tiltRad * motion);
  ctx.scale(scaleX, scaleY);
  ctx.translate(-pivotX, -pivotY);
  drawBearScene(
    ctx, null, null, workstation, character, 'left', zeroRub, null,
    undefined, 0, null, true, { x: fit.gazeX * gazeProgress, y: fit.gazeY * gazeProgress },
  );
  ctx.restore();
}

function drawIncomingPaw(
  ctx: CanvasRenderingContext2D,
  character: Character,
  motion: number,
  pawSlide: number,
  alpha: number,
): void {
  const opacity = alpha * smoothStep(pawSlide / 0.40);
  if (opacity <= 0.01) return;
  const fit = spriteFit[character];
  const pawEase = easeOutCubic(pawSlide);
  const pawBaseY = fit.y + fit.f0LiftY;
  const drawSize = (tileSize / sourceScale) * fit.scale;
  const remain = 1 - motion;

  ctx.save();
  clipAboveKeyboard(ctx, 2);
  ctx.translate(pivotX - fit.dx * remain, pivotY - fit.dy * remain);
  ctx.rotate(-fit.tiltRad * remain);
  ctx.translate(-pivotX, -pivotY);
  ctx.globalAlpha *= opacity;
  ctx.drawImage(
    prepareTile(character, 0, true),
    fit.x - 24 * (1 - pawEase),
    pawBaseY + 2 * (1 - pawEase),
    drawSize,
    drawSize,
  );
  ctx.restore();
}

export function drawCheekPinchFrame(
  ctx: CanvasRenderingContext2D,
  workstation: Workstation,
  character: Character,
  pinch: CheekPinchMotion,
  reducedMotion = false,
): HeadHitArea {
  const { x, y, amount, returning } = pinch;
  const fit = spriteFit[character];
  const hitArea: HeadHitArea = {
    path: pinchHeadHitPath,
    cheek: pinchCheekHitPath,
    transform: ctx.getTransform(),
  };

  if (amount <= 0.001) {
    return drawBearScene(ctx, null, null, workstation, character, 'left', zeroRub, null);
  }

  const chairShift = amount * 1.6 - x * 0.04;
  drawSceneChair(ctx, character, { camera: new DOMMatrix().translate(-chairShift, amount * 0.6 + clamp(y * 0.02, -1.5, 2)) });

  if (reducedMotion) {
    const frame = Math.hypot(x, y) > 8 ? frameForDrag(x, y) : staticReducedFrame;
    drawSpritePose(ctx, character, frame);
    drawWorkstation(ctx, workstation, character);
    return hitArea;
  }

  // 叠加随鼠标位移的连续微偏移、同向倾角与软弹压扁：限制竖向抬升不离椅，向右画弧时顺势跟过去。
  const dragDx = clamp(x * 0.15, -11, 13) * amount;
  const dragDy = clamp(y * 0.055, -4, 5) * amount;
  const dragRot = clamp((x * 0.0014 - y * 0.00045) * amount, -0.09, 0.11);
  const dragStretch = clamp(Math.hypot(x, y) / 78, 0, 1) * amount;

  if (amount >= 0.995) {
    const frame = frameForDrag(x, y);
    drawSpritePose(
      ctx, character, frame,
      dragRot, dragDx, dragDy,
      1 + 0.022 * dragStretch, 1 - 0.018 * dragStretch,
    );
    drawWorkstation(ctx, workstation, character);
    return hitArea;
  }

  const p = clamp(amount);
  const motion = returning ? 1 - easeOutBack(1 - p, 1.35) : easeOutCubic(p);
  const handoff = smoothStep((p - handoffStart) / handoffSpan);
  const gazeProgress = smoothStep(p / handoffStart);
  const pawSlide = clamp(p / handoffStart);
  const squeeze = Math.sin(Math.PI * p);
  const scaleX = 1 + 0.018 * squeeze + 0.022 * dragStretch;
  const scaleY = 1 - 0.018 * squeeze - 0.018 * dragStretch;
  const frame = frameForDrag(x, y);

  if (handoff === 0) {
    drawTiltedBear(ctx, workstation, character, motion, gazeProgress, scaleX, scaleY);
    drawIncomingPaw(ctx, character, motion, pawSlide, 1);
  } else if (handoff === 1) {
    const remain = 1 - motion;
    drawSpritePose(
      ctx, character, frame,
      -fit.tiltRad * remain + dragRot,
      -fit.dx * remain + dragDx,
      -fit.dy * remain + dragDy,
      scaleX, scaleY,
    );
  } else {
    const pixelWidth = ctx.canvas.width;
    const pixelHeight = ctx.canvas.height;
    const dprX = pixelWidth / scene.width;
    const dprY = pixelHeight / scene.height;

    layerA = ensureOffscreen(layerA, pixelWidth, pixelHeight);
    layerB = ensureOffscreen(layerB, pixelWidth, pixelHeight);
    blendLayer = ensureOffscreen(blendLayer, pixelWidth, pixelHeight);

    layerA.setTransform(dprX, 0, 0, dprY, 0, 0);
    layerA.clearRect(0, 0, scene.width, scene.height);
    drawTiltedBear(layerA, workstation, character, motion, gazeProgress, scaleX, scaleY);

    layerB.setTransform(dprX, 0, 0, dprY, 0, 0);
    layerB.clearRect(0, 0, scene.width, scene.height);
    const remain = 1 - motion;
    drawSpritePose(
      layerB, character, frame,
      -fit.tiltRad * remain + dragRot,
      -fit.dx * remain + dragDx,
      -fit.dy * remain + dragDy,
      scaleX, scaleY,
    );

    blendLayer.setTransform(1, 0, 0, 1, 0, 0);
    blendLayer.clearRect(0, 0, pixelWidth, pixelHeight);
    blendLayer.save();
    blendLayer.globalCompositeOperation = 'source-over';
    blendLayer.globalAlpha = 1 - handoff;
    blendLayer.drawImage(layerA.canvas, 0, 0);
    blendLayer.globalCompositeOperation = 'lighter';
    blendLayer.globalAlpha = handoff;
    blendLayer.drawImage(layerB.canvas, 0, 0);
    blendLayer.restore();

    blendLayer.save();
    blendLayer.setTransform(dprX, 0, 0, dprY, 0, 0);
    drawIncomingPaw(blendLayer, character, motion, pawSlide, 1 - handoff);
    blendLayer.restore();

    ctx.drawImage(blendLayer.canvas, 0, 0, scene.width, scene.height);
  }

  drawWorkstation(ctx, workstation, character);
  return hitArea;
}

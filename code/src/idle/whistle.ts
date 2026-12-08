import { clamp, mix, oval, smoothStep } from '../scene/drawUtils';

// 640.gif 的眼口与 641.gif 的音符共用原帧的节奏。
const expressions = new Image();
expressions.src = new URL('../assets/whistle-expression.webp', import.meta.url).href;
const notes = new Image();
notes.src = new URL('../assets/whistle-notes.webp', import.meta.url).href;

const framesPerRow = 7;
const frameMs = 80;
const relaxMs = 330;
const wakeMs = 260;
const noteRise = 13;
const staticFrame = 4;

type FaceOffset = readonly [eyes: number, mouth: number];
const lookRight: FaceOffset = [1.14, 1.36];
const lookLeft: FaceOffset = [-2.66, -1.36];
const faceOffsets: readonly FaceOffset[] = [
  ...Array<FaceOffset>(10).fill(lookRight),
  [0.38, 0.68], [-0.76, 0], [-1.52, -0.68],
  ...Array<FaceOffset>(18).fill(lookLeft),
  [-1.52, -0.34], [-0.76, 0], [0.38, 1.02],
  ...Array<FaceOffset>(8).fill(lookRight),
];
const frameCount = faceOffsets.length;
const clipDurationMs = frameCount * frameMs;
const headOffsetFrames = new Set([0, 1, 2, 5, 6, 7, 8, 10, 11, 12, 31, 32, 33, 35, 36, 37, 38, 41]);
const emptyNoteFrames = new Set([28, 29]);

export const whistleEnterMs = 290;
export const whistleDurationMs = whistleEnterMs + clipDurationMs + relaxMs;

export interface WhistlePose {
  frame: number;
  amount: number;
  headRise: number;
  note?: { opacity: number; lift: number };
}

function headOffsetAt(frame: number): number {
  return headOffsetFrames.has(frame) ? 0.48 : 0;
}

export function whistleFramesReady(): boolean {
  return expressions.complete && expressions.naturalWidth > 0 && notes.complete && notes.naturalWidth > 0;
}

/** 貼貼親親用的噘嘴姿勢（amount 0–1：從平常嘴型漸變成噘嘴）。 */
export function kissPose(amount: number): WhistlePose {
  return { frame: staticFrame, amount, headRise: 0 };
}

export function whistlePoseAt(elapsedMs: number, reducedMotion: boolean): WhistlePose | null {
  if (reducedMotion) {
    return { frame: staticFrame, amount: 1, headRise: -2 + headOffsetAt(staticFrame), note: { opacity: 1, lift: 0 } };
  }
  if (elapsedMs <= 0 || elapsedMs >= whistleDurationMs) return null;

  const clipMs = elapsedMs - whistleEnterMs;
  const tail = clamp((clipMs - clipDurationMs) / relaxMs);
  const remaining = 1 - smoothStep(tail);
  const amount = smoothStep(elapsedMs / whistleEnterMs) * remaining;
  const time = clamp(clipMs, 0, frameMs * (frameCount - 1));
  const frame = Math.floor(time / frameMs);
  const next = Math.min(frameCount - 1, frame + 1);
  const fraction = (time - frame * frameMs) / frameMs;
  return {
    frame,
    amount,
    headRise: -2 * amount + mix(headOffsetAt(frame), headOffsetAt(next), fraction) * amount,
    note: clipMs >= 0 && !emptyNoteFrames.has(frame) ? { opacity: remaining, lift: tail * noteRise } : undefined,
  };
}

export function whistleExitPoseAt(from: WhistlePose, elapsedMs: number): WhistlePose | null {
  const progress = smoothStep(elapsedMs / wakeMs);
  if (progress === 1) return null;

  const remaining = 1 - progress;
  return {
    frame: from.frame,
    amount: from.amount * remaining,
    headRise: from.headRise * remaining,
    note: from.note ? { opacity: from.note.opacity * remaining, lift: from.note.lift + noteRise * progress } : undefined,
  };
}

export function drawWhistleEye(ctx: CanvasRenderingContext2D, x: number, y: number, pose: WhistlePose): void {
  const { frame, amount } = pose;
  if (amount <= 0.48) {
    oval(ctx, x, y, 6.9, mix(7.2, 1, smoothStep(amount / 0.48)));
    return;
  }

  const open = smoothStep((amount - 0.48) / 0.52);
  const scale = 0.74;
  const height = 36 * scale * mix(0.1, 1, open);
  const offset = faceOffsets[frame][0] * amount;
  ctx.drawImage(expressions, frame % framesPerRow * 44, Math.floor(frame / framesPerRow) * 64, 44, 36,
    x + offset - 22 * scale, y - height / 2, 44 * scale, height);
}

export function drawWhistleMouth(ctx: CanvasRenderingContext2D, smile: Path2D, pose: WhistlePose): void {
  const { frame, amount } = pose;
  if (amount <= 0.49) {
    const p = smoothStep(amount / 0.49);
    ctx.save();
    ctx.translate(111, 114.7);
    ctx.scale(mix(1, 0.28, p), mix(1, 0.21, p));
    ctx.translate(-111, -114.7);
    ctx.stroke(smile);
    ctx.restore();
    return;
  }

  const open = smoothStep((amount - 0.49) / 0.51);
  const scale = 0.69;
  const height = 29 * scale * mix(0.13, 1, open);
  ctx.drawImage(expressions, frame % framesPerRow * 44, Math.floor(frame / framesPerRow) * 64 + 35, 44, 29,
    110 + faceOffsets[frame][1] * amount - 22 * scale, 117 - (13 / 29) * height, 44 * scale, height);
}

export function drawWhistleNotes(ctx: CanvasRenderingContext2D, pose: WhistlePose, visibility: number): void {
  const { frame, note } = pose;
  if (!note || visibility === 0) return;

  const scale = 0.69;
  ctx.save();
  ctx.globalAlpha *= note.opacity * visibility;
  ctx.drawImage(notes, frame % framesPerRow * 272, Math.floor(frame / framesPerRow) * 330, 272, 330,
    83 - 71 * scale - note.lift * 0.28, 107 - 145 * scale - note.lift, 136 * scale, 165 * scale);
  ctx.restore();
}

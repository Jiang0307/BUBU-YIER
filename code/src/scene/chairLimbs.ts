import type { Character } from './bearScene';
import { mix } from './drawUtils';
import type { ChairMotion } from './swivelChair';

const seated = new Image();
seated.src = new URL('../assets/seated-667.webp', import.meta.url).href;
const tileWidth = 344;
const tileHeight = 240;
const scale = 0.30;
// 和椅子的 667 原图坐标对齐，脚掌、髋和胸口共享比例。
const x = 59;
const y = 128.1;

const legs = [
  { tile: 1, hip: { x: 115, y: 170 }, pad: { x: 66, y: 176 }, landing: { x: 55.5, y: 164 } },
  { tile: 2, hip: { x: 148, y: 171 }, pad: { x: 117, y: 189 }, landing: { x: 120, y: 175 } },
];

const forepaws = [
  { tile: 3, x: 80, y: 156, dx: -17, dy: -9, turn: -12 },
  { tile: 4, x: 136, y: 158, dx: -19, dy: -6, turn: 15 },
];

// 与坐姿图集的上半身对齐，布布的下巴在胸口重叠处收笔。
const torsoOcclusion = new Path2D('M 82.1 133.5 C 100.1 131.4 127.1 133.8 144.2 141.6 C 151.7 145.2 156.8 152.7 156.8 163.8 L 154 186 L 72 182 L 69.8 163 C 70.4 155 68.9 147 71 143.5 C 73 137.5 76.7 135.6 82.1 133.5 Z');

export function seatedReferenceReady(): boolean {
  return seated.complete && seated.naturalWidth > 0;
}

export function seatedWeight(chair: ChairMotion): DOMMatrix {
  const shift = chair.weightShift;
  const forward = chair.hipsForward;
  // 臀部沿坐垫后移，后仰从坐面上的支点转动。
  return new DOMMatrix()
    .translate(7 * shift - 7 * forward, -1.5 * shift - 2 * forward)
    .translate(134, 190).rotate(8 * shift - 5 * forward).translate(-134, -190);
}

function drawTile(ctx: CanvasRenderingContext2D, character: Character, tile: number): void {
  ctx.drawImage(seated, tile * tileWidth, character === '布布' ? tileHeight : 0, tileWidth, tileHeight,
    x, y, tileWidth * scale, tileHeight * scale);
}

export function drawChairTorso(ctx: CanvasRenderingContext2D, character: Character): Path2D {
  drawTile(ctx, character, 0);
  return torsoOcclusion;
}

export function drawChairHands(ctx: CanvasRenderingContext2D, character: Character, chair: ChairMotion): void {
  for (const paw of forepaws) {
    const travel = chair.scoop;
    ctx.save();
    ctx.translate(paw.x + paw.dx * travel, paw.y + paw.dy * travel);
    ctx.rotate(paw.turn * Math.PI / 180 * travel);
    ctx.translate(-paw.x, -paw.y);
    drawTile(ctx, character, paw.tile);
    ctx.restore();
  }
}

export function drawChairFeet(
  ctx: CanvasRenderingContext2D, character: Character, chair: ChairMotion, tabletop: DOMMatrix, above: boolean,
): void {
  const fromTable = ctx.getTransform().inverse().multiply(tabletop);
  for (const [side, leg] of legs.entries()) {
    const lift = chair.feet[side];
    if ((lift > 0.66) !== above) continue;
    const { hip, pad, landing } = leg;
    const contact = fromTable.transformPoint(landing);
    const reach = mix(pad.x + (side === 0 ? 3 : 7) * lift, contact.x, chair.tableReach);
    const height = mix(pad.y - 20 * lift, contact.y, chair.tableReach);

    // 脚掌沿抬脚弧线移动，连接端一直留在臀部；脚搭上后锁在桌面坐标。
    const restX = pad.x - hip.x;
    const restY = pad.y - hip.y;
    const nextX = reach - hip.x;
    const nextY = height - hip.y;
    const restAngle = Math.atan2(restY, restX);
    const nextAngle = Math.atan2(nextY, nextX);
    const stretch = Math.hypot(nextX, nextY) / Math.hypot(restX, restY);
    ctx.save();
    ctx.translate(hip.x, hip.y);
    ctx.rotate(nextAngle);
    ctx.scale(stretch, 1);
    ctx.rotate(-restAngle);
    ctx.translate(-hip.x, -hip.y);
    drawTile(ctx, character, leg.tile);
    ctx.restore();
  }
}

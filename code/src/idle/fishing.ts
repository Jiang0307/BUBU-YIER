import type { Character, HeadHitArea } from "../scene/bearScene";

export const fishingFrameMs = 90;

export const fishingEntryFrame = 8;

const entryFrameMs = fishingEntryFrame * fishingFrameMs;

const frameSize = 240;

const framesPerRow = 5;

const frameCount = 20;

const bubuRow = 4;

const titleX = 194;

const titleHeight = 156;

const titleWidth = frameSize - titleX;

// 圖集保留 666.gif 的影格順序，布布的耳朵、小腿和腳使用同一影格的 670.gif 原始圖。
const frames = new Image();

frames.src = new URL("../assets/fishing-frames.webp", import.meta.url).href;

const head = new Path2D(
	"M 13 60 C 3 50 5 32 25 32 L 40 34 C 68 14 109 15 131 22 C 142 9 164 16 163 42 C 183 57 185 88 184 108 C 196 139 173 165 129 168 C 96 171 43 181 23 150 C 7 135 7 83 13 60 Z",
);

const fishingScale = 1.68;

const fishingX = 75;

const fishingY = 34;

const artwork = new Path2D();

artwork.rect(0, 0, frameSize, frameSize);

artwork.rect(titleX, 0, titleWidth, titleHeight);

// 保留 666.gif 的角色和魚，並移除兩側的舊椅子，改由 667.gif 的椅子圖層呈現。
artwork.addPath(
	new Path2D(
		"M -3 131 L 15 131 C 20 139 26 143 34 144 L 51 144 C 59 145 64 153 69 157 L 73 159 Q 71 169 68 174 Q 63 181 55 184 L 60 201 L 61 204 L 27 208 L -3 208 Z",
	),
);

// 遠側扶手緊貼下臉頰與握魚的爪子，裁切線沿著原始圖的深色描邊外側繪製。
artwork.addPath(
	new Path2D(
		"M 193 126 C 191 132 190 135 186 137 C 183 139 180 143 177.7 146 C 181 149 182 154 181.9 158.8 C 181.5 162.5 179 165.2 177 167 L 184 170 L 193 168 Z",
	),
);

// 原本的扶手遮住了近側臉頰和肩背。
// 使用原始圖露出的兩端重新接回輪廓，並讓臉頰覆蓋在肩背上。
const backEdge = new Path2D(
	"M 53 157 C 44 164 45 180 51 191 Q 55 199 59.5 203",
);

const backFill = new Path2D(backEdge);

backFill.lineTo(80, 201);

backFill.lineTo(81, 149);

backFill.closePath();

const cheekEdge = new Path2D(
	"M 16.6 130.7 C 20.5 142.3 26.4 151.8 36.7 156 C 47.6 160.9 59 164.6 73 162.7",
);

const cheekFill = new Path2D(cheekEdge);

cheekFill.lineTo(78, 138);

cheekFill.lineTo(24, 121);

cheekFill.closePath();

const nearBlush = new Path2D();

nearBlush.ellipse(57.5, 136.5, 15.7, 16.3, 0, 0, Math.PI * 2);

const desk = new Path2D(
	"M 15 208 L 217 180 C 230 182 239 191 239 199 C 241 211 190 226 128 232 C 88 237 55 239 36 234 Q 19 230 15 208 Z",
);

// 在 666.gif 的交接影格中，兩隻爪子和魚屬於同一張原始圖。
// 抬起時維持原始圖中的接觸位置。
const heldFish = new Path2D(
	"M 72 177 Q 72 169 86 170 L 89 166 Q 81 168 77 164 L 77 159 C 83 149 98 145 104 151 Q 106 153 107 157 C 127 146 150 140 163 144 Q 171 142 176 147 Q 183 153 181 161 Q 179 170 173 171 L 166 173 C 154 186 133 194 111 191 Q 106 190 103 188 Q 96 182 89 185 Q 84 188 85 194 Q 82 198 78 195 Q 74 191 78 184 Q 73 183 72 177 Z",
);

const tabletopFeet = new Path2D(
	"M 81 195 Q 84 181 96 180 Q 108 179 111 188 Q 115 192 113 199 Q 111 208 105 210 Q 99 211 92 206 Q 89 204 86 200 Z M 148 189 L 158 180 Q 160 172 167 168 Q 174 166 179 170 Q 184 174 185 183 Q 186 190 180 194 Q 174 197 165 193 L 159 190 Z",
);

export function fishingFramesReady(): boolean {
	return frames.complete && frames.naturalWidth > 0;
}

function fishingFrameSource(
	character: Character,
	elapsedMs: number,
): { x: number; y: number } {
	const frame = Math.floor(elapsedMs / fishingFrameMs) % frameCount;

	const row =
		Math.floor(frame / framesPerRow) + (character === "布布" ? bubuRow : 0);

	return {
		x: (frame % framesPerRow) * frameSize,
		y: row * frameSize,
	};
}

function positionMirroredArtwork(
	ctx: CanvasRenderingContext2D,
	offsetY = 0,
): void {
	ctx.translate(fishingX + frameSize * fishingScale, fishingY + offsetY);

	ctx.scale(-fishingScale, fishingScale);
}

export function drawFishingFrame(
	ctx: CanvasRenderingContext2D,
	character: Character,
	elapsedMs: number,
	titleOpacity: number,
): HeadHitArea {
	const { x: sourceX, y: sourceY } = fishingFrameSource(character, elapsedMs);

	ctx.save();

	positionMirroredArtwork(ctx);

	const transform = ctx.getTransform();

	ctx.fillStyle = character === "布布" ? "#e4ad92" : "#ffffff";

	ctx.strokeStyle = "#4a251f";

	ctx.lineWidth = 4.4;

	ctx.lineCap = "round";

	ctx.fill(backFill);

	ctx.stroke(backEdge);

	ctx.fill(cheekFill);

	ctx.save();

	ctx.clip(cheekFill);

	ctx.fillStyle = character === "布布" ? "#feca8c" : "#ffc2bb";

	ctx.fill(nearBlush);

	ctx.restore();

	ctx.stroke(cheekEdge);

	ctx.clip(artwork, "evenodd");

	ctx.drawImage(
		frames,
		sourceX,
		sourceY,
		frameSize,
		frameSize,
		0,
		0,
		frameSize,
		frameSize,
	);

	ctx.restore();

	// 將文字放在鏡像後的左側，並維持原本的文字方向。
	ctx.save();

	ctx.translate(fishingX, fishingY);

	ctx.scale(fishingScale, fishingScale);

	ctx.globalAlpha *= titleOpacity;

	ctx.drawImage(
		frames,
		sourceX + titleX,
		sourceY,
		titleWidth,
		titleHeight,
		0,
		0,
		titleWidth,
		titleHeight,
	);

	ctx.restore();

	return { path: head, transform };
}

export function clipAboveDesk(ctx: CanvasRenderingContext2D): void {
	const left = fishingY + 177 * fishingScale;

	const right = fishingY + 217 * fishingScale;

	ctx.beginPath();

	ctx.moveTo(0, -160);

	ctx.lineTo(600, -160);

	ctx.lineTo(600, right);

	ctx.lineTo(0, left);

	ctx.closePath();

	ctx.clip();
}

export function drawFishingDesk(
	ctx: CanvasRenderingContext2D,
	opacity: number,
): void {
	const { x, y } = fishingFrameSource("一二", entryFrameMs);

	ctx.save();

	ctx.globalAlpha *= opacity;

	positionMirroredArtwork(ctx);

	ctx.clip(artwork, "evenodd");

	ctx.clip(desk);

	ctx.drawImage(
		frames,
		x,
		y,
		frameSize,
		frameSize,
		0,
		0,
		frameSize,
		frameSize,
	);

	ctx.restore();
}

export function drawScoopingFish(
	ctx: CanvasRenderingContext2D,
	character: Character,
	scoop: number,
): void {
	const { x, y } = fishingFrameSource(character, entryFrameMs);

	ctx.save();

	clipAboveDesk(ctx);

	positionMirroredArtwork(ctx, 70 * (1 - scoop));

	ctx.clip(heldFish);

	ctx.drawImage(
		frames,
		x,
		y,
		frameSize,
		frameSize,
		0,
		0,
		frameSize,
		frameSize,
	);

	ctx.restore();
}

export function drawFishingFeet(
	ctx: CanvasRenderingContext2D,
	character: Character,
	contact: number,
): void {
	const { x, y } = fishingFrameSource(character, entryFrameMs);

	ctx.save();

	ctx.globalAlpha *= contact;

	positionMirroredArtwork(ctx, -4 * (1 - contact));

	ctx.clip(tabletopFeet);

	ctx.drawImage(
		frames,
		x,
		y,
		frameSize,
		frameSize,
		0,
		0,
		frameSize,
		frameSize,
	);

	ctx.restore();
}

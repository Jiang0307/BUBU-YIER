/**
 * 畫面上的小粒子特效：貼貼時的愛心、音樂律動時的音符。
 * 座標是桌寵場景座標（600×500，頭約在 x=312、y=100–150）。
 * 狀態放在模組層級：每個桌寵視窗各有自己的 JS 環境，不會互相影響。
 */
import { smoothStep } from "../scene/drawUtils";

interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	born: number;
	life: number;
	size: number;
	rot: number;
}

interface MusicNote extends Particle {
	kind: 0 | 1;
	color: string;
}

const noteColors = ["#6c8cff", "#ff8fb1", "#ffb347", "#4fc99a", "#b07cff"];
const hearts: Particle[] = [];
const notes: MusicNote[] = [];
let lastNoteAt = 0;

/** 從頭的兩側冒出一顆愛心，往上飄。 */
export function spawnHeart(now: number): void {
	const side = Math.random() < 0.5 ? -1 : 1;
	hearts.push({
		x: 312 + side * (70 + Math.random() * 45),
		y: 105 + Math.random() * 40,
		vx: side * (4 + Math.random() * 8),
		vy: -(20 + Math.random() * 14),
		born: now,
		life: 1700 + Math.random() * 500,
		size: 14 + Math.random() * 10,
		rot: (Math.random() - 0.5) * 0.6,
	});
}

/** 隨機冒一個音符（有最短間隔與機率，避免太擠）；回傳是否真的冒出。 */
export function maybeSpawnNote(now: number): boolean {
	if (now - lastNoteAt <= 260 || Math.random() >= 0.75) return false;
	lastNoteAt = now;
	const side = Math.random() < 0.5 ? -1 : 1;
	notes.push({
		x: 312 + side * (65 + Math.random() * 55),
		y: 95 + Math.random() * 50,
		vx: side * (3 + Math.random() * 9),
		vy: -(24 + Math.random() * 18),
		born: now,
		life: 1600 + Math.random() * 700,
		size: 20 + Math.random() * 10,
		rot: (Math.random() - 0.5) * 0.7,
		kind: Math.random() < 0.55 ? 0 : 1,
		color: noteColors[Math.floor(Math.random() * noteColors.length)],
	});
	return true;
}

/** 推進愛心；回傳是否還有愛心在畫面上。 */
export function stepHearts(now: number, seconds: number): boolean {
	for (let i = hearts.length - 1; i >= 0; i--) {
		const heart = hearts[i];
		if (now - heart.born >= heart.life) {
			hearts.splice(i, 1);
			continue;
		}
		heart.x += heart.vx * seconds + Math.sin((now - heart.born) / 260) * 0.25;
		heart.y += heart.vy * seconds;
	}
	return hearts.length > 0;
}

export function stepNotes(now: number, seconds: number): boolean {
	for (let i = notes.length - 1; i >= 0; i--) {
		const note = notes[i];
		if (now - note.born >= note.life) {
			notes.splice(i, 1);
			continue;
		}
		note.x +=
			note.vx * seconds + Math.sin((now - note.born) / 220) * 0.4;
		note.y += note.vy * seconds;
	}
	return notes.length > 0;
}

export function drawHearts(ctx: CanvasRenderingContext2D, now: number): void {
	for (const heart of hearts) {
		const t = (now - heart.born) / heart.life;
		const alpha = t < 0.15 ? t / 0.15 : 1 - smoothStep((t - 0.55) / 0.45);
		const scale = heart.size * (0.5 + 0.5 * smoothStep(t / 0.2));
		ctx.save();
		ctx.globalAlpha *= Math.max(0, alpha);
		ctx.translate(heart.x, heart.y);
		ctx.rotate(heart.rot);
		ctx.scale(scale / 10, scale / 10);
		ctx.beginPath();
		ctx.moveTo(0, 8);
		ctx.bezierCurveTo(-14, -2, -8, -12, 0, -5);
		ctx.bezierCurveTo(8, -12, 14, -2, 0, 8);
		ctx.closePath();
		ctx.fillStyle = "#ff6f8f";
		ctx.fill();
		ctx.lineWidth = 1.4;
		ctx.strokeStyle = "#e0486f";
		ctx.stroke();
		ctx.restore();
	}
}

/** `unmirror`：畫布被 CSS 左右翻轉時設 true，音符會先翻回來，文字／音符才不會反向。 */
export function drawNotes(ctx: CanvasRenderingContext2D, now: number, unmirror = false): void {
	for (const note of notes) {
		const t = (now - note.born) / note.life;
		const alpha = t < 0.12 ? t / 0.12 : 1 - smoothStep((t - 0.55) / 0.45);
		const k = (note.size / 10) * (0.6 + 0.4 * smoothStep(t / 0.2));
		ctx.save();
		ctx.globalAlpha *= Math.max(0, alpha);
		ctx.translate(note.x, note.y);
		if (unmirror) ctx.scale(-1, 1);
		ctx.rotate(note.rot + Math.sin((now - note.born) / 260) * 0.15);
		ctx.scale(k, k);
		ctx.fillStyle = note.color;
		ctx.strokeStyle = note.color;
		ctx.lineWidth = 1.8;
		ctx.lineCap = "round";
		const head = (x: number, y: number): void => {
			ctx.beginPath();
			ctx.ellipse(x, y, 4.2, 3.2, -0.45, 0, Math.PI * 2);
			ctx.fill();
		};
		if (note.kind === 0) {
			// ♪
			head(0, 6);
			ctx.beginPath();
			ctx.moveTo(3.6, 5.2);
			ctx.lineTo(3.6, -9);
			ctx.bezierCurveTo(4.5, -4, 9.5, -5, 8.5, 0);
			ctx.stroke();
		} else {
			// ♫
			head(-5, 7);
			head(5, 5);
			ctx.beginPath();
			ctx.moveTo(-1.4, 6.2);
			ctx.lineTo(-1.4, -8);
			ctx.moveTo(8.6, 4.2);
			ctx.lineTo(8.6, -10);
			ctx.stroke();
			ctx.beginPath();
			ctx.moveTo(-1.4, -8);
			ctx.lineTo(8.6, -10);
			ctx.lineTo(8.6, -6);
			ctx.lineTo(-1.4, -4);
			ctx.closePath();
			ctx.fill();
		}
		ctx.restore();
	}
}

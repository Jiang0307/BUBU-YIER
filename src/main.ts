import "./style.css";
import {
	keyAtPoint,
	keyForCode,
	keyPoint,
	keyPosition,
	type KeyPlacement,
} from "./keyboard";
import { mouseGripPoint, mouseHome, type MousePosition } from "./mouse";
import {
	drawBearScene,
	drawSceneChair,
	scene,
	type Character,
	type HeadHitArea,
	type HeadRubMotion,
	type PawMotion,
} from "./bearScene";
import {
	drawFishingFrame,
	fishingEntryFrame,
	fishingFrameMs,
	fishingFramesReady,
} from "./fishing";
import {
	fishingChairMotion,
	fishingEnterMs,
	fishingHandoff,
} from "./fishingChairMotion";
import { smoothStep } from "./drawUtils";
import {
	bobaDurationMs,
	deepSleepIdleMs,
	deskIdleEnterMs,
	deskIdleExitPoseAt,
	deskIdleFrameMs,
	deskIdlePoseAt,
	isLateNight,
	shortIdleCooldownMs,
	teaDurationMs,
	shortIdleMaxMs,
	shortIdleMinMs,
	shortIdleTriggerChance,
	type DeskIdlePose,
	type IdleKind,
} from "./idleActions";
import { drawEntrance, entranceMs } from "./entrance";
import { drawExit, exitMs, redrawWhenExitLoads } from "./exit";
import { redrawWhenChairLoads } from "./swivelChair";
import { seatedReferenceReady } from "./chairLimbs";
import { drawStretchFrame, stretchFramesReady } from "./stretch";
import { stretchChairMotion, stretchDurationMs } from "./stretchMotion";
import { whistleDurationMs, whistleFramesReady } from "./whistle";
import { drawMakeupFrame, makeupFramesReady } from "./makeup";
import { makeupDurationMs, makeupNextFrameIn } from "./makeupMotion";
import { nosePickDurationMs, nosePickNextFrameIn } from "./nosePick";
import {
	drawCheekPinchFrame,
	pinchFramesReady,
	type CheekPinchMotion,
} from "./cheekPinch";
import { showKeyProjection } from "./keyProjection";
import { tauri, type PetPreferences, type PetSettings } from "./desktopApi";

const contactProgress = 0.75;
const minTapProgress = 0.94;
const changeKeySeconds = 0.06;
const mouseIdleDelayMs = 350;
const keyReleaseForMouse = 0.38;
const headRubRadius = 78;
const windowDragThreshold = 4;
const rapidKeyGapMs = 300;
const sweatDelayMs = 3_000;
const sweatFadeMs = 240;
const fishingExitMs = 1_340;
const fishingCycleStartMs = fishingEnterMs * fishingHandoff;
const fishingEntryOffsetMs = 62;

type PetAction =
	| { kind: "key" | "backgroundKey"; code: string; down: boolean }
	| { kind: "mouse"; dx: number; dy: number }
	| { kind: "activity" }
	| { kind: "reset" };

const petWindow = tauri?.window.getCurrentWindow();
if (petWindow) document.documentElement.classList.add("desktop-pet");

interface KeyMotion {
	key: KeyPlacement;
	holds: number;
	progress: number;
	completingTap: boolean;
}

interface HandTarget {
	id: KeyPlacement | "mouse";
	pose: PawMotion;
}

interface HandMotion {
	target: HandTarget["id"] | null;
	pose: PawMotion | null;
	from: PawMotion | null;
	travel: number;
}

interface HeadRubGesture {
	pointerId: number;
	start: MousePosition;
	offset: MousePosition;
}

interface PendingKeyTap {
	pointerId: number;
	start: MousePosition;
	key: KeyPlacement;
}

interface FishingMotion {
	amount: number;
	elapsedMs: number;
}

type LongIdleKind = "fishing" | "phone";

const shortIdleActions = {
	tea: { durationMs: teaDurationMs, weight: 2 },
	boba: { durationMs: bobaDurationMs, weight: 2 },
	stretch: {
		durationMs: stretchDurationMs,
		weight: 2,
		ready: () => stretchFramesReady() && seatedReferenceReady(),
	},
	whistle: {
		durationMs: whistleDurationMs,
		weight: 1,
		ready: whistleFramesReady,
	},
	makeup: {
		durationMs: makeupDurationMs,
		weight: 2,
		nextFrameIn: makeupNextFrameIn,
		ready: (character: Character) =>
			character === "一二" && makeupFramesReady(),
	},
	nosePick: {
		durationMs: nosePickDurationMs,
		weight: 2,
		nextFrameIn: (elapsedMs: number) =>
			nosePickNextFrameIn(elapsedMs, deskIdleFrameMs),
		ready: (character: Character) => character === "布布",
	},
};
type ShortIdleKind = keyof typeof shortIdleActions;
const shortIdleKinds = Object.keys(shortIdleActions) as ShortIdleKind[];

function isShortIdle(kind: IdleKind): kind is ShortIdleKind {
	return Object.hasOwn(shortIdleActions, kind);
}

function pickShortIdle(character: Character): ShortIdleKind {
	const available = shortIdleKinds.filter((kind) => {
		const action = shortIdleActions[kind];
		return !("ready" in action) || action.ready(character);
	});
	let draw =
		Math.random() *
		available.reduce(
			(total, kind) => total + shortIdleActions[kind].weight,
			0,
		);
	for (const kind of available) {
		draw -= shortIdleActions[kind].weight;
		if (draw < 0) return kind;
	}
	return available[available.length - 1];
}

function randomShortIdleDelay(): number {
	return shortIdleMinMs + Math.random() * (shortIdleMaxMs - shortIdleMinMs);
}

type IdleExit =
	| { kind: "fishing"; at: number; elapsedMs: number }
	| { kind: "desk"; at: number; from: DeskIdlePose };

const idleDescriptions: Record<IdleKind, string> = {
	fishing: "正在摸魚",
	phone: "正在偷偷玩手機",
	tea: "正在喝熱茶",
	boba: "正在喝珍珠奶茶",
	stretch: "正在伸懶腰",
	whistle: "正在吹口哨",
	makeup: "正在補妝",
	nosePick: "正在摳鼻屎",
	sleep: "正在打瞌睡",
};

function idleEnterDuration(kind: IdleKind): number {
	return kind === "fishing" ? fishingEnterMs : deskIdleEnterMs[kind];
}

function isMirroredDirection(
	preferences: Pick<PetPreferences, "yierDirection" | "bubuDirection">,
	character: Character,
): boolean {
	const dir =
		character === "布布"
			? preferences.bubuDirection
			: preferences.yierDirection;
	return dir === "right";
}

const canvas = document.querySelector<HTMLCanvasElement>("#bear-scene");
const status = document.querySelector<HTMLParagraphElement>("#press-status");

if (!canvas || !status) {
	throw new Error("一二和布布的畫面需要 Canvas 2D 與按鍵狀態提示。");
}

const assignedCharacter: Character =
	petWindow?.label === "main2" ? "布布" : "一二";
void startBearScene(
	canvas,
	canvas.getContext("2d")!,
	status,
	assignedCharacter,
);

function pressDepthAt(progress: number): number {
	return Math.max(0, (progress - contactProgress) / (1 - contactProgress));
}

function keyTarget(
	motion: KeyMotion | null,
	devicesFacePet: boolean,
): HandTarget | null {
	if (!motion) return null;
	const depth = pressDepthAt(motion.progress);
	return {
		id: motion.key,
		pose: {
			aim: keyPoint(motion.key, depth, devicesFacePet),
			swing: Math.min(1, motion.progress / contactProgress),
			pressDepth: depth,
		},
	};
}

function updateHand(
	hand: HandMotion,
	target: HandTarget | null,
	seconds: number,
): boolean {
	if (!target) {
		hand.target = null;
		hand.pose = null;
		hand.from = null;
		return false;
	}

	const next = target.pose;
	if (hand.target !== target.id) {
		hand.target = target.id;
		hand.from = hand.pose;
		hand.travel = 0;
	}

	hand.travel = Math.min(1, hand.travel + seconds / changeKeySeconds);
	if (hand.from && hand.travel < 1) {
		const mix = hand.travel * hand.travel * (3 - 2 * hand.travel);
		const from = hand.from;
		hand.pose = {
			aim: {
				x: from.aim.x + (next.aim.x - from.aim.x) * mix,
				y: from.aim.y + (next.aim.y - from.aim.y) * mix,
			},
			swing: Math.max(
				0,
				from.swing +
					(next.swing - from.swing) * mix -
					0.26 * Math.sin(Math.PI * mix),
			),
			pressDepth:
				from.pressDepth + (next.pressDepth - from.pressDepth) * mix,
			mouseGrip:
				(from.mouseGrip ?? 0) * (1 - mix) + (next.mouseGrip ?? 0) * mix,
		};
		return true;
	}

	hand.pose = next;
	hand.from = null;
	return false;
}

function approach(
	value: number,
	target: number,
	blend: number,
	tolerance: number,
): number {
	const next = value + (target - value) * blend;
	return Math.abs(next - target) < tolerance ? target : next;
}

function drawBubbleText(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	time: number,
	mirrored = false,
) {
	ctx.save();
	const shakeX = Math.sin(time / 50) * 1.5;
	const shakeY = Math.cos(time / 60) * 1.5;
	ctx.translate(x + shakeX, y + shakeY);
	ctx.rotate(Math.sin(time / 100) * 0.04);

	if (mirrored) {
		ctx.scale(-1, 1);
	}

	ctx.font = '900 24px "ZCOOL KuaiLe", "Microsoft YaHei", sans-serif';
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.lineJoin = "round";

	ctx.lineWidth = 10;
	ctx.strokeStyle = "#fff";
	ctx.strokeText(text, 0, 0);

	ctx.lineWidth = 0;
	ctx.fillStyle = "#48241c";
	ctx.fillText(text, 0, 0);
	ctx.restore();
}

async function startBearScene(
	canvas: HTMLCanvasElement,
	ctx: CanvasRenderingContext2D,
	status: HTMLParagraphElement,
	assignedCharacter: Character,
): Promise<void> {
	const header = document.querySelector("header")!;
	const stage = canvas.closest<HTMLDivElement>(".scene-stage")!;
	const projectionControl = document.querySelector<HTMLInputElement>(
		"#pet-key-projection",
	)!;
	const projectionLayer =
		document.querySelector<HTMLDivElement>("#key-projections")!;
	let inputEnabled = true;
	let projectionEnabled = projectionControl
		? projectionControl.checked
		: true;
	let mirrored = false;

	let petPrefs: PetPreferences | undefined;

	let tomatoStartAt = performance.now();
	let isTomatoBreak = false;
	let tomatoBreakText = "";
	let comboCount = 0;
	let lastComboAt = 0;
	let surpriseFaceUntil = 0;
	let comboResetTimer: number | undefined;
	let surpriseClearTimer: number | undefined;

	let currentEdge: "none" | "bottom" = "none";
	let edgePeekStartAt = 0;
	let peekLoopTimer: number | undefined;

	const depths = new Map<KeyPlacement, number>();
	const mouse = { ...mouseHome };
	const workstation = { pressDepths: depths, mouse, devicesFacePet: false };
	const character = assignedCharacter;

	function applyDirection(
		preferences: Pick<PetPreferences, "yierDirection" | "bubuDirection">,
	): void {
		mirrored = isMirroredDirection(preferences, character);
		canvas.classList.toggle("mirrored", mirrored);
	}

	function setSceneOpacity(percentage: number): void {
		const opacity = String(percentage / 100);
		if (stage.style.opacity !== opacity) stage.style.opacity = opacity;
	}

	// 獨立的探頭推進計時器：每 30ms 強制推進一幀，無視系統休眠與 reducedMotion 限制
	function runPeekLoop(): void {
		peekLoopTimer = undefined;
		if (currentEdge !== "bottom") return;
		render();
		peekLoopTimer = window.setTimeout(runPeekLoop, 30);
	}

	// 主動邊界檢查：視窗下方約有 115px 透明留白，貼齊工作列時 bottomY 約為 923；設 130 讓貼齊工作列時觸發、往上拉開即還原
	function checkBottomEdge(): void {
		if (!petPrefs?.edgePeek) {
			if (currentEdge !== "none") {
				currentEdge = "none";
				window.clearTimeout(peekLoopTimer);
				peekLoopTimer = undefined;
				scheduleMotion();
			}
			return;
		}

		const bottomY = window.screenY + window.outerHeight;
		const threshold = window.screen.availHeight - 130;
		const isAtBottom = bottomY >= threshold;

		const newEdge = isAtBottom ? "bottom" : "none";
		if (newEdge !== currentEdge) {
			currentEdge = newEdge;
			if (newEdge === "bottom") {
				edgePeekStartAt = performance.now();
				if (peekLoopTimer === undefined) runPeekLoop();
			} else {
				window.clearTimeout(peekLoopTimer);
				peekLoopTimer = undefined;
				scheduleMotion();
			}
		} else if (currentEdge === "bottom" && peekLoopTimer === undefined) {
			runPeekLoop();
		}
	}

	if (tauri) {
		const { core } = tauri;
		try {
			const settings = await core.invoke<PetSettings>("get_pet_settings");
			petPrefs = settings.preferences;
			inputEnabled = settings.inputEnabled;
			projectionEnabled = settings.preferences.keyProjection;
			workstation.devicesFacePet = settings.preferences.devicesFacePet;
			applyDirection(settings.preferences);
			setSceneOpacity(settings.preferences.opacity);
			checkBottomEdge();
		} catch (error) {
			console.error("讀取桌寵設定失敗", error);
		}
		canvas.tabIndex = 0;
		canvas.title =
			"按住頭頂揉一揉，按住左臉頰捏一捏，拖曳身體或鍵盤移動桌寵，右鍵打開桌寵選單";
		canvas.addEventListener("contextmenu", (event) => {
			event.preventDefault();
			void core
				.invoke("open_pet_menu", { x: event.clientX, y: event.clientY })
				.catch(() => {});
		});
	} else if (projectionControl) {
		projectionControl.addEventListener("change", () =>
			setProjectionEnabled(projectionControl.checked),
		);
	}

	let gazeKey: KeyPlacement | undefined;
	const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
	let entranceStartedAt: number | null =
		reducedMotion.matches || document.hidden ? null : performance.now();
	let exitStartedAt: number | null = null;
	const inputs = new Map<string, KeyMotion>();
	const motions = new Map<KeyPlacement, KeyMotion>();
	const left: HandMotion = {
		target: null,
		pose: null,
		from: null,
		travel: 1,
	};
	const right: HandMotion = { ...left };
	const headRub: HeadRubMotion = { x: 0, y: 0, amount: 0 };
	const cheekPinch: CheekPinchMotion = {
		x: 0,
		y: 0,
		amount: 0,
		returning: false,
	};
	let headHitArea: HeadHitArea | null = null;
	let headRubGesture: HeadRubGesture | null = null;
	let cheekPinchGesture: HeadRubGesture | null = null;
	let pendingKeyTap: PendingKeyTap | null = null;
	let pointer: MousePosition | null = null;
	let nativeMouse = false;
	let mouseIdleTimer: number | undefined;
	let frameId: number | null = null;
	let previousTime = 0;
	let typingStartedAt = -Infinity;
	let lastKeyPressAt = -Infinity;
	let sweat: { startedAt: number; lastPressAt: number } | null = null;
	let sweatIdleTimer: number | undefined;
	let lastActivityAt = performance.now();
	let activeIdle: { kind: IdleKind; startedAt: number } | null = null;
	let idleExit: IdleExit | null = null;
	let pendingSleep = false;
	let lastLongIdle: LongIdleKind | null = null;
	let lastShortIdleEndedAt = -Infinity;
	let shortIdleAttemptedForAt = -1;
	let shortIdleDelayMs = randomShortIdleDelay();
	let idleTimer: number | undefined;
	let idleTimerAt = Infinity;
	let fishingFrameVisible = false;

	// 低頻保底邊界檢查
	window.setInterval(() => {
		checkBottomEdge();
	}, 250);

	window.setInterval(() => {
		const now = performance.now();
		if (petPrefs?.tomatoEnabled) {
			const intervalMs = petPrefs.tomatoInterval * 60_000;
			if (!isTomatoBreak && now - tomatoStartAt > intervalMs) {
				isTomatoBreak = true;
				tomatoBreakText =
					Math.random() > 0.5 ? "該喝水囉！" : "起來伸懶腰～";
				wakeFromIdle();
				startIdle(Math.random() > 0.5 ? "tea" : "stretch", now);
				scheduleMotion();
			}
		} else {
			isTomatoBreak = false;
			tomatoStartAt = now;
		}
	}, 5000);

	function getIdleDelayMs(): number {
		return petPrefs?.idleEnabled
			? petPrefs.idleInterval * 60_000
			: Infinity;
	}

	function setProjectionEnabled(enabled: boolean): void {
		projectionEnabled = enabled;
		if (!enabled) projectionLayer.replaceChildren();
	}

	function fishingMotionAt(now: number): FishingMotion | null {
		if (reducedMotion.matches) {
			if (idleExit?.kind === "fishing") idleExit = null;
			return activeIdle?.kind === "fishing"
				? { elapsedMs: fishingEnterMs, amount: 1 }
				: null;
		}
		if (activeIdle?.kind === "fishing") {
			const elapsedMs = now - activeIdle.startedAt;
			return {
				elapsedMs,
				amount: Math.min(1, elapsedMs / fishingEnterMs),
			};
		}
		if (idleExit?.kind !== "fishing") return null;
		const remaining = 1 - (now - idleExit.at) / fishingExitMs;
		if (remaining <= 0) {
			idleExit = null;
			return null;
		}
		const { elapsedMs } = idleExit;
		return {
			elapsedMs,
			amount: Math.min(1, elapsedMs / fishingEnterMs) * remaining,
		};
	}

	function isFishingVisible(
		fishing: FishingMotion | null,
	): fishing is FishingMotion {
		return (
			fishing !== null &&
			fishing.amount > 0 &&
			fishingFramesReady() &&
			(reducedMotion.matches || seatedReferenceReady())
		);
	}

	function currentDeskIdleAt(now: number): DeskIdlePose | null {
		if (reducedMotion.matches) {
			if (idleExit?.kind === "desk") idleExit = null;
			return activeIdle && activeIdle.kind !== "fishing"
				? deskIdlePoseAt(
						activeIdle.kind,
						deskIdleEnterMs[activeIdle.kind],
						true,
						character,
					)
				: null;
		}
		if (activeIdle && activeIdle.kind !== "fishing") {
			return deskIdlePoseAt(
				activeIdle.kind,
				now - activeIdle.startedAt,
				false,
				character,
			);
		}
		if (idleExit?.kind === "desk") {
			const pose = deskIdleExitPoseAt(idleExit.from, now - idleExit.at);
			if (!pose) idleExit = null;
			return pose;
		}
		return null;
	}

	function pickLongIdle(now: number): IdleKind {
		if (isLateNight() || now - lastActivityAt >= deepSleepIdleMs)
			return "sleep";
		const next: LongIdleKind = lastLongIdle
			? lastLongIdle === "fishing"
				? "phone"
				: "fishing"
			: Math.random() < 0.5
				? "fishing"
				: "phone";
		lastLongIdle = next;
		return next;
	}

	function nextShortIdleAt(): number {
		if (!petPrefs?.idleEnabled) return Infinity;
		if (shortIdleAttemptedForAt === lastActivityAt) return Infinity;
		return Math.max(
			lastActivityAt + shortIdleDelayMs,
			lastShortIdleEndedAt + shortIdleCooldownMs,
		);
	}

	function nextIdleWaitMs(now: number): number {
		return (
			Math.min(lastActivityAt + getIdleDelayMs(), nextShortIdleAt()) - now
		);
	}

	function startIdle(kind: IdleKind, now: number): void {
		activeIdle = { kind, startedAt: now };
		pendingSleep = false;
		projectionLayer.replaceChildren();
		updateSceneLabel();
		status.textContent = `${character}${idleDescriptions[kind]}`;
	}

	function beginIdleExit(now: number, queueSleep = false): void {
		if (!activeIdle) return;

		if (isTomatoBreak) {
			isTomatoBreak = false;
			tomatoStartAt = now;
		}

		const elapsedMs = now - activeIdle.startedAt;
		if (isShortIdle(activeIdle.kind)) lastShortIdleEndedAt = now;
		if (reducedMotion.matches) {
			idleExit = null;
		} else if (activeIdle.kind === "fishing") {
			idleExit = { kind: "fishing", at: now, elapsedMs };
		} else {
			const from = deskIdlePoseAt(
				activeIdle.kind,
				elapsedMs,
				false,
				character,
			);
			idleExit = from ? { kind: "desk", at: now, from } : null;
		}
		const previousText = `${character}${idleDescriptions[activeIdle.kind]}`;
		activeIdle = null;
		pendingSleep = queueSleep;
		if (status.textContent === previousText) status.textContent = "";
		updateSceneLabel();
	}

	function armIdleTimer(now: number, waitMs: number): void {
		const delay = Math.max(1, Math.ceil(waitMs));
		idleTimerAt = now + delay;
		idleTimer = window.setTimeout(updateIdleScene, delay);
	}

	function scheduleIdleTick(now: number): void {
		window.clearTimeout(idleTimer);
		idleTimer = undefined;
		idleTimerAt = Infinity;
		if (
			document.hidden ||
			entranceStartedAt !== null ||
			exitStartedAt !== null
		)
			return;

		if (!activeIdle) {
			if (pendingSleep || idleExit) return;
			armIdleTimer(now, nextIdleWaitMs(now));
			return;
		}

		if (isShortIdle(activeIdle.kind)) {
			const action = shortIdleActions[activeIdle.kind];
			const elapsed = now - activeIdle.startedAt;
			const remaining = action.durationMs - elapsed;
			if (remaining <= 0) {
				beginIdleExit(now);
				scheduleMotion();
				if (reducedMotion.matches) scheduleIdleTick(now);
				return;
			}
			if (reducedMotion.matches) {
				armIdleTimer(now, remaining);
				return;
			}
			if ("nextFrameIn" in action) {
				armIdleTimer(now, action.nextFrameIn(elapsed));
				return;
			}
			const enterMs = deskIdleEnterMs[activeIdle.kind];
			if (elapsed < enterMs) scheduleMotion();
			const wait =
				elapsed < enterMs ? enterMs - elapsed : deskIdleFrameMs;
			armIdleTimer(now, Math.min(wait, remaining));
			return;
		}

		const deepSleepRemaining =
			activeIdle.kind !== "sleep"
				? lastActivityAt + deepSleepIdleMs - now
				: Infinity;
		if (deepSleepRemaining <= 0) {
			beginIdleExit(now, true);
			scheduleMotion();
			return;
		}

		if (reducedMotion.matches) {
			if (Number.isFinite(deepSleepRemaining))
				armIdleTimer(now, deepSleepRemaining);
			return;
		}

		const elapsed = now - activeIdle.startedAt;
		const enterMs = idleEnterDuration(activeIdle.kind);
		if (elapsed < enterMs) scheduleMotion();
		const wait =
			elapsed < enterMs
				? enterMs - elapsed
				: activeIdle.kind === "fishing"
					? fishingFrameMs -
						((elapsed -
							fishingCycleStartMs +
							fishingEntryOffsetMs) %
							fishingFrameMs)
					: deskIdleFrameMs;
		armIdleTimer(now, Math.min(wait, deepSleepRemaining));
	}

	function drawOverlays(ctx: CanvasRenderingContext2D, now: number) {
		// 【除錯面板】保留狀態顯示
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.font = "12px monospace";
		ctx.fillStyle = "#00ff00";
		ctx.strokeStyle = "#000";
		ctx.lineWidth = 3;

		const line1 = `Edge:${currentEdge} Loop:${peekLoopTimer !== undefined ? "T" : "F"}`;
		const line2 = `SY:${window.screenY}+${window.outerHeight}/${window.screen.availHeight}`;
		const line3 = `Prefs:${petPrefs ? "OK" : "NULL"} Peek:${petPrefs?.edgePeek}`;

		ctx.strokeText(line1, 8, 16);
		ctx.fillText(line1, 8, 16);
		ctx.strokeText(line2, 8, 30);
		ctx.fillText(line2, 8, 30);
		ctx.strokeText(line3, 8, 44);
		ctx.fillText(line3, 8, 44);
		ctx.restore();

		if (isTomatoBreak) {
			drawBubbleText(
				ctx,
				tomatoBreakText,
				scene.width / 2,
				scene.height * 0.15,
				now,
				mirrored,
			);
		}

		if (petPrefs?.comboCounter) {
			if (now < surpriseFaceUntil) {
				drawBubbleText(
					ctx,
					"∑(O_O;)",
					scene.width / 2,
					scene.height * 0.05,
					now,
					mirrored,
				);
			} else if (comboCount > 3) {
				const pop = Math.max(0, 1 - (now - lastComboAt) / 150);
				const scale = 1 + pop * 0.3;

				ctx.save();
				ctx.translate(scene.width / 2, scene.height * 0.02);

				if (mirrored) {
					ctx.scale(-scale, scale);
				} else {
					ctx.scale(scale, scale);
				}
				ctx.globalAlpha = 1;

				ctx.font = '900 32px "ZCOOL KuaiLe", system-ui';
				ctx.textAlign = "center";
				ctx.textBaseline = "top";
				const text = `${comboCount} Combo!`;

				ctx.lineWidth = 10;
				ctx.strokeStyle = "#fff";
				ctx.strokeText(text, 0, 0);

				ctx.lineWidth = 0;
				ctx.fillStyle = "#ff7657";
				ctx.fillText(text, 0, 0);
				ctx.restore();
			}
		}
	}

	function render(): void {
		const now = performance.now();
		checkBottomEdge();

		ctx.setTransform(
			canvas.width / scene.width,
			0,
			0,
			canvas.height / scene.height,
			0,
			0,
		);
		ctx.clearRect(0, 0, scene.width, scene.height);

		if (exitStartedAt !== null) {
			const elapsed = Math.min(now - exitStartedAt, exitMs);
			headHitArea = null;
			fishingFrameVisible = false;
			drawExit(ctx, elapsed, character, workstation);
			return;
		}

		if (entranceStartedAt !== null) {
			const elapsed = now - entranceStartedAt;
			if (elapsed < entranceMs) {
				headHitArea = null;
				fishingFrameVisible = false;
				drawEntrance(ctx, elapsed, character, workstation);
				return;
			}
			endEntrance(now);
		}

		if (currentEdge === "bottom") {
			headHitArea = null;
			fishingFrameVisible = false;

			const cycle = 4500;
			const t = (now - edgePeekStartAt) % cycle;

			const maxPeek = 1200;
			let peekElapsed = 0;

			if (t < 1000) {
				peekElapsed = (t / 1000) * maxPeek;
			} else if (t < 2500) {
				peekElapsed = maxPeek;
			} else if (t < 3500) {
				peekElapsed = maxPeek - ((t - 2500) / 1000) * maxPeek;
			} else {
				peekElapsed = 0;
			}

			ctx.save();
			if (t >= 1000 && t < 2500) {
				const breathe = Math.sin((t - 1000) / 150) * 1.5;
				ctx.translate(0, breathe);
			}

			drawEntrance(ctx, peekElapsed, character, workstation);
			ctx.restore();

			// 淨空頂部 32% 移除原本出現字樣
			ctx.clearRect(0, 0, scene.width, scene.height * 0.32);

			drawOverlays(ctx, now);
			return;
		}

		const sweatMotion = sweat && {
			elapsedMs: reducedMotion.matches ? 750 : now - sweat.startedAt,
			opacity: reducedMotion.matches
				? 1
				: 1 -
					Math.min(
						1,
						Math.max(
							0,
							(now - sweat.lastPressAt - rapidKeyGapMs) /
								sweatFadeMs,
						),
					),
		};
		const fishing = fishingMotionAt(now);
		let deskIdle = currentDeskIdleAt(now);
		if (
			!fishing &&
			!deskIdle &&
			!activeIdle &&
			pendingSleep &&
			!document.hidden
		) {
			startIdle("sleep", now);
			deskIdle = currentDeskIdleAt(now);
			scheduleIdleTick(now);
		}
		const amount = isFishingVisible(fishing) ? fishing.amount : 0;
		const facing = gazeKey
			? keyPosition(gazeKey, workstation.devicesFacePet).facing
			: "left";

		if (cheekPinch.amount > 0 && pinchFramesReady()) {
			fishingFrameVisible = false;
			headHitArea = drawCheekPinchFrame(
				ctx,
				workstation,
				character,
				cheekPinch,
				reducedMotion.matches,
			);
		} else if (deskIdle?.kind === "makeup") {
			fishingFrameVisible = false;
			headHitArea = drawMakeupFrame(ctx, workstation, deskIdle.pose);
		} else if (deskIdle?.kind === "stretch") {
			fishingFrameVisible = false;
			const { artwork, chairMs } = deskIdle.pose;
			const chair = stretchChairMotion(chairMs);
			headHitArea = artwork
				? drawStretchFrame(ctx, workstation, character, artwork, chair)
				: drawBearScene(
						ctx,
						left.pose,
						right.pose,
						workstation,
						character,
						facing,
						headRub,
						sweatMotion,
						chair,
					);
		} else if (!fishing || amount === 0) {
			fishingFrameVisible = false;
			headHitArea = drawBearScene(
				ctx,
				left.pose,
				right.pose,
				workstation,
				character,
				facing,
				headRub,
				sweatMotion,
				undefined,
				1,
				deskIdle,
			);
		} else {
			fishingFrameVisible = amount >= fishingHandoff;
			if (fishingFrameVisible) {
				const entryTime = fishingEntryFrame * fishingFrameMs;
				const elapsed = reducedMotion.matches
					? 0
					: entryTime +
						fishingEntryOffsetMs +
						Math.max(0, fishing.elapsedMs - fishingCycleStartMs);
				const titleOpacity = smoothStep((amount - 0.82) / 0.18);
				drawSceneChair(ctx, character, { swivel: 1 });
				headHitArea = drawFishingFrame(
					ctx,
					character,
					elapsed,
					titleOpacity,
				);
				const exitFrom = Math.min(
					1,
					fishing.elapsedMs / fishingEnterMs,
				);
				if (
					idleExit?.kind === "fishing" &&
					amount < exitFrom &&
					exitFrom > fishingHandoff
				) {
					ctx.save();
					ctx.globalAlpha = smoothStep(
						(exitFrom - amount) / (exitFrom - fishingHandoff),
					);
					headHitArea = drawFishingFrame(
						ctx,
						character,
						entryTime,
						0,
					);
					ctx.restore();
				}
			} else {
				headHitArea = drawBearScene(
					ctx,
					left.pose,
					right.pose,
					workstation,
					character,
					facing,
					headRub,
					sweatMotion,
					fishingChairMotion(amount),
				);
			}
		}

		drawOverlays(ctx, now);
	}

	function updateSceneLabel(): void {
		const label =
			exitStartedAt !== null
				? `${character}正在蹬桌下班`
				: entranceStartedAt !== null
					? `${character}正在從鍵盤後出現`
					: cheekPinchGesture
						? `${character}正在被捏臉`
						: activeIdle === null
							? `${character}坐在鍵盤和滑鼠前`
							: `${character}${idleDescriptions[activeIdle.kind]}`;
		canvas.setAttribute("aria-label", label);
	}

	function endEntrance(now = performance.now()): void {
		if (entranceStartedAt === null) return;
		entranceStartedAt = null;
		lastActivityAt = now;
		updateSceneLabel();
	}

	function updateIdleScene(): void {
		window.clearTimeout(idleTimer);
		idleTimer = undefined;
		idleTimerAt = Infinity;
		if (
			document.hidden ||
			entranceStartedAt !== null ||
			exitStartedAt !== null
		)
			return;

		const now = performance.now();
		if (activeIdle === null) {
			if (pendingSleep || idleExit) {
				scheduleMotion();
				return;
			}
			if (now >= lastActivityAt + getIdleDelayMs()) {
				startIdle(pickLongIdle(now), now);
			} else if (now >= nextShortIdleAt()) {
				shortIdleAttemptedForAt = lastActivityAt;
				shortIdleDelayMs = randomShortIdleDelay();
				if (Math.random() < shortIdleTriggerChance) {
					startIdle(pickShortIdle(character), now);
				} else {
					scheduleIdleTick(now);
					return;
				}
			} else {
				scheduleIdleTick(now);
				return;
			}
		}
		render();
		scheduleIdleTick(now);
	}

	function recordActivity(): void {
		if (inputEnabled) wakeFromIdle();
	}

	function wakeFromIdle(): void {
		const now = performance.now();
		lastActivityAt = now;
		pendingSleep = false;
		if (activeIdle !== null) {
			beginIdleExit(now);
			scheduleIdleTick(now);
			scheduleMotion();
			return;
		}
		if (
			!idleExit &&
			idleTimer !== undefined &&
			idleTimerAt > now + nextIdleWaitMs(now)
		) {
			scheduleIdleTick(now);
		}
	}

	function resizeCanvas(): void {
		const box = canvas.getBoundingClientRect();
		const scale = Math.min(window.devicePixelRatio || 1, 2);
		const width = Math.max(1, Math.round(box.width * scale));
		const height = Math.max(1, Math.round(box.height * scale));
		if (canvas.width !== width) canvas.width = width;
		if (canvas.height !== height) canvas.height = height;
		render();
	}

	function keyForMousePaw(mouseActive: boolean): KeyMotion | null {
		let target: KeyMotion | null = null;
		for (const motion of motions.values()) {
			if (
				keyPosition(motion.key, workstation.devicesFacePet).hand !==
				"left"
			)
				continue;
			const finishingRelease = !mouseActive && left.target === motion.key;
			if (
				motion.holds > 0 ||
				motion.completingTap ||
				motion.progress > keyReleaseForMouse ||
				finishingRelease
			) {
				target = motion;
			}
		}
		return target;
	}

	function updateScene(seconds: number, immediate = false): boolean {
		const { devicesFacePet } = workstation;
		const mouseActive = mouseIdleTimer !== undefined;
		let leftTarget = keyTarget(keyForMousePaw(mouseActive), devicesFacePet);
		let rightTarget: KeyMotion | null = null;
		let activeKey: KeyPlacement | undefined;
		depths.clear();
		for (const [key, motion] of motions) {
			if (keyPosition(key, devicesFacePet).hand === "right")
				rightTarget = motion;
			if (motion.holds > 0 || motion.completingTap) activeKey = key;
			const depth = pressDepthAt(motion.progress);
			if (depth > 0) depths.set(key, depth);
		}
		if (activeKey || motions.size === 0) gazeKey = activeKey;

		let mouseMoving = false;
		if (!leftTarget && (mouseActive || left.target === "mouse")) {
			const goal = mouseActive ? 1 : 0;
			const swing = approach(
				left.pose?.swing ?? 0,
				goal,
				immediate ? 1 : 1 - Math.exp(-18 * seconds),
				0.004,
			);
			mouseMoving = swing !== goal;
			if (swing > 0) {
				leftTarget = {
					id: "mouse",
					pose: {
						aim: mouseGripPoint(mouse),
						swing,
						pressDepth: 0,
						mouseGrip: 1,
					},
				};
			}
		}
		const leftMoving = updateHand(left, leftTarget, seconds);
		const rightMoving = updateHand(
			right,
			keyTarget(rightTarget, devicesFacePet),
			seconds,
		);
		const rubX = headRubGesture?.offset.x ?? 0;
		const rubY = headRubGesture?.offset.y ?? 0;
		const rubAmount = headRubGesture ? 1 : 0;
		const rubBlend = immediate
			? 1
			: 1 - Math.exp(-(headRubGesture ? 24 : 16) * seconds);
		headRub.x = approach(headRub.x, rubX, rubBlend, 0.1);
		headRub.y = approach(headRub.y, rubY, rubBlend, 0.1);
		headRub.amount = approach(headRub.amount, rubAmount, rubBlend, 0.006);
		const headMoving =
			headRub.x !== rubX ||
			headRub.y !== rubY ||
			headRub.amount !== rubAmount;
		const pinchX = cheekPinchGesture?.offset.x ?? 0;
		const pinchY = cheekPinchGesture?.offset.y ?? 0;
		const pinchAmount = cheekPinchGesture ? 1 : 0;
		if (cheekPinchGesture) cheekPinch.returning = false;
		const pinchDragBlend = immediate
			? 1
			: 1 - Math.exp(-(cheekPinchGesture ? 24 : 20) * seconds);
		cheekPinch.x = approach(cheekPinch.x, pinchX, pinchDragBlend, 0.1);
		cheekPinch.y = approach(cheekPinch.y, pinchY, pinchDragBlend, 0.1);
		const settledToRest =
			cheekPinchGesture !== null ||
			Math.hypot(cheekPinch.x, cheekPinch.y) < 10;
		const pinchAmountBlend = immediate
			? 1
			: 1 - Math.exp(-(cheekPinchGesture ? 14 : 13) * seconds);
		if (settledToRest)
			cheekPinch.amount = approach(
				cheekPinch.amount,
				pinchAmount,
				pinchAmountBlend,
				0.005,
			);
		if (cheekPinch.amount === 0) cheekPinch.returning = false;
		const pinchMoving =
			cheekPinch.x !== pinchX ||
			cheekPinch.y !== pinchY ||
			cheekPinch.amount !== pinchAmount;
		render();
		return (
			leftMoving ||
			rightMoving ||
			mouseMoving ||
			headMoving ||
			pinchMoving
		);
	}

	function animate(): void {
		const now = performance.now();
		frameId = null;
		const seconds =
			previousTime === 0
				? 1 / 60
				: Math.min((now - previousTime) / 1_000, 0.05);
		previousTime = now;
		let keysMoving = false;

		for (const [key, motion] of motions) {
			const held = motion.holds > 0 ? 1 : 0;
			const target = motion.completingTap ? 1 : held;
			const speed = target > motion.progress ? 19 : 17;
			motion.progress +=
				(target - motion.progress) * (1 - Math.exp(-speed * seconds));
			if (motion.completingTap && motion.progress >= minTapProgress)
				motion.completingTap = false;
			if (
				!motion.completingTap &&
				Math.abs(held - motion.progress) < 0.005
			)
				motion.progress = held;
			if (motion.progress === 0 && !motion.completingTap && !held)
				motions.delete(key);
			keysMoving ||= motion.completingTap || motion.progress !== held;
		}

		if (comboCount > 0 && now - lastComboAt > 2000) {
			if (comboCount > 3) {
				surpriseFaceUntil = now + 1200;
			}
			comboCount = 0;
		}

		const isComboActive =
			(petPrefs?.comboCounter ?? false) && comboCount > 0;
		const surpriseActive =
			(petPrefs?.comboCounter ?? false) && now < surpriseFaceUntil;
		const isPeeking = currentEdge === "bottom";

		const handsMoving = updateScene(seconds);
		const idleEntering =
			!document.hidden &&
			activeIdle !== null &&
			now - activeIdle.startedAt < idleEnterDuration(activeIdle.kind);

		if (
			keysMoving ||
			handsMoving ||
			sweat ||
			idleExit ||
			idleEntering ||
			pendingSleep ||
			entranceStartedAt !== null ||
			(exitStartedAt !== null && now - exitStartedAt < exitMs) ||
			isComboActive ||
			surpriseActive ||
			isPeeking
		) {
			frameId = requestAnimationFrame(animate);
		} else {
			previousTime = 0;
			if (!activeIdle && !idleExit && !pendingSleep)
				scheduleIdleTick(now);
		}
	}

	function finishMotion(): void {
		if (currentEdge === "bottom") return;

		if (frameId !== null) cancelAnimationFrame(frameId);
		frameId = null;
		previousTime = 0;
		if (reducedMotion.matches) endEntrance();
		for (const [key, motion] of motions) {
			motion.completingTap = false;
			motion.progress = motion.holds > 0 ? 1 : 0;
			if (motion.progress === 0) motions.delete(key);
		}
		updateScene(changeKeySeconds, true);
		if (
			!reducedMotion.matches &&
			(sweat ||
				idleExit ||
				pendingSleep ||
				entranceStartedAt !== null ||
				exitStartedAt !== null)
		)
			scheduleMotion();
	}

	function scheduleMotion(): void {
		if (reducedMotion.matches) finishMotion();
		else if (frameId === null) frameId = requestAnimationFrame(animate);
	}

	function updateInput(motion: KeyMotion): void {
		status.textContent = `${character}${motion.holds > 0 ? "按下" : "鬆開"} ${motion.key.label} 鍵`;
		scheduleMotion();
	}

	function clearSweat(): void {
		window.clearTimeout(sweatIdleTimer);
		sweatIdleTimer = undefined;
		sweat = null;
	}

	function recordKeyPress(): void {
		const now = performance.now();
		if (now - lastKeyPressAt > rapidKeyGapMs) {
			typingStartedAt = now;
		}

		if (now - lastComboAt <= 1500) {
			comboCount++;
		} else {
			comboCount = 1;
		}
		lastComboAt = now;
		lastKeyPressAt = now;

		// 獨立計時器保證停止打字滿 2 秒後清除 Combo 並觸發驚訝表情，不依賴可能被凍結的 requestAnimationFrame
		window.clearTimeout(comboResetTimer);
		comboResetTimer = window.setTimeout(() => {
			comboResetTimer = undefined;
			if (comboCount > 3) {
				surpriseFaceUntil = performance.now() + 1200;
				window.clearTimeout(surpriseClearTimer);
				surpriseClearTimer = window.setTimeout(() => {
					surpriseClearTimer = undefined;
					render();
				}, 1250);
			}
			comboCount = 0;
			render();
		}, 2000);

		if (now - typingStartedAt <= sweatDelayMs) return;

		sweat = { startedAt: sweat?.startedAt ?? now, lastPressAt: now };
		window.clearTimeout(sweatIdleTimer);
		sweatIdleTimer = window.setTimeout(() => {
			clearSweat();
			scheduleMotion();
		}, rapidKeyGapMs + sweatFadeMs);
	}

	function hold(
		source: string,
		key: KeyPlacement,
		fromKeyboard = false,
	): void {
		if (inputs.has(source)) return;
		if (fromKeyboard) recordKeyPress();
		const motion = motions.get(key) ?? {
			key,
			holds: 0,
			progress: 0,
			completingTap: false,
		};
		inputs.set(source, motion);
		if (motion.holds++ > 0) {
			if (fromKeyboard) scheduleMotion();
			return;
		}
		motion.completingTap = true;
		motions.delete(key);
		motions.set(key, motion);
		if (
			projectionEnabled &&
			!fishingFrameVisible &&
			entranceStartedAt === null
		) {
			showKeyProjection(
				projectionLayer,
				key,
				character,
				workstation.devicesFacePet,
				mirrored,
			);
		}
		updateInput(motion);
	}

	function release(source: string): void {
		const motion = inputs.get(source);
		if (!motion) return;
		inputs.delete(source);
		if (--motion.holds === 0) updateInput(motion);
	}

	function preserveBrowserShortcut(event: KeyboardEvent): boolean {
		return (
			event.code === "Tab" ||
			event.code === "Escape" ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey
		);
	}

	window.addEventListener("keydown", (event) => {
		if (!inputEnabled || exitStartedAt !== null) return;
		recordActivity();
		if (
			event.target instanceof Element &&
			header &&
			header.contains(event.target) &&
			(event.code === "Space" ||
				event.code === "Enter" ||
				event.code.startsWith("Arrow"))
		)
			return;
		const key = keyForCode(event.code);
		if (!key) return;
		if (!preserveBrowserShortcut(event)) event.preventDefault();
		if (!event.repeat) hold(`key:${event.code}`, key, true);
	});

	window.addEventListener("keyup", (event) => {
		if (!inputEnabled || exitStartedAt !== null) return;
		recordActivity();
		const source = `key:${event.code}`;
		if (!inputs.has(source)) return;
		if (!preserveBrowserShortcut(event)) event.preventDefault();
		release(source);
	});

	function resetPointer(): void {
		pointer = null;
		window.clearTimeout(mouseIdleTimer);
		mouseIdleTimer = undefined;
	}

	function moveMouse(deltaX: number, deltaY: number): void {
		if (headRubGesture || cheekPinchGesture) return;
		if (!keyForMousePaw(true)) {
			const signX = mirrored ? -1 : 1;
			const dx =
				((deltaX * signX * scene.width) /
					Math.max(1, canvas.clientWidth)) *
				0.18;
			const dy =
				((deltaY * scene.height) / Math.max(1, canvas.clientHeight)) *
				0.18;
			mouse.x = Math.max(
				mouseHome.x - 10,
				Math.min(mouseHome.x + 10, mouse.x + dx),
			);
			mouse.y = Math.max(
				mouseHome.y - 12,
				Math.min(mouseHome.y + 12, mouse.y + dy),
			);
		}
		window.clearTimeout(mouseIdleTimer);
		mouseIdleTimer = window.setTimeout(() => {
			mouseIdleTimer = undefined;
			scheduleMotion();
		}, mouseIdleDelayMs);
		scheduleMotion();
	}

	window.addEventListener("pointermove", (event) => {
		if (event.pointerType !== "mouse" || !inputEnabled) return;
		recordActivity();
		if (cheekPinchGesture?.pointerId === event.pointerId) {
			if ((event.buttons & 1) === 0) {
				if (stopCheekPinch()) scheduleMotion();
				return;
			}
			if (!canvas.hasPointerCapture(event.pointerId))
				canvas.setPointerCapture(event.pointerId);
			const point = scenePoint(event);
			const dx = point.x - cheekPinchGesture.start.x;
			const dy = point.y - cheekPinchGesture.start.y;
			const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
			cheekPinchGesture.offset = { x: dx / scale, y: dy / scale };
			scheduleMotion();
			return;
		}
		if (headRubGesture?.pointerId === event.pointerId) {
			if ((event.buttons & 1) === 0) {
				if (stopHeadRub()) scheduleMotion();
				return;
			}
			if (!canvas.hasPointerCapture(event.pointerId))
				canvas.setPointerCapture(event.pointerId);
			const point = scenePoint(event);
			const dx = point.x - headRubGesture.start.x;
			const dy = point.y - headRubGesture.start.y;
			const scale = Math.max(1, Math.hypot(dx, dy) / headRubRadius);
			headRubGesture.offset = { x: dx / scale, y: dy / scale };
			scheduleMotion();
			return;
		}
		if (pendingKeyTap?.pointerId === event.pointerId) {
			if ((event.buttons & 1) === 0) {
				finishKeyTap(false);
			} else if (movedPastTap(event, pendingKeyTap.start)) {
				finishKeyTap(false);
				void petWindow?.startDragging();
			}
			return;
		}
		if (!petWindow && event.target === canvas) {
			const hovered = scenePoint(event);
			canvas.classList.toggle(
				"head-rub-hover",
				isOnHead(hovered) || isOnCheek(hovered),
			);
		}
		if (nativeMouse) return;
		const next = { x: event.clientX, y: event.clientY };
		if (pointer && next.x === pointer.x && next.y === pointer.y) return;
		moveMouse(
			pointer ? next.x - pointer.x : 0,
			pointer ? next.y - pointer.y : 0,
		);
		pointer = next;
	});

	document.documentElement.addEventListener("pointerleave", (event) => {
		if (event.pointerType !== "mouse") return;
		recordActivity();
		if (nativeMouse || !pointer) return;
		resetPointer();
		scheduleMotion();
	});

	function scenePoint(event: PointerEvent): MousePosition {
		const box = canvas.getBoundingClientRect();
		const ratioX = (event.clientX - box.left) / box.width;
		return {
			x: (mirrored ? 1 - ratioX : ratioX) * scene.width,
			y: ((event.clientY - box.top) * scene.height) / box.height,
		};
	}

	function hitTestHead(
		path: Path2D | undefined,
		point: MousePosition,
	): boolean {
		if (!headHitArea || !path) return false;
		ctx.save();
		ctx.setTransform(headHitArea.transform);
		const hit = ctx.isPointInPath(
			path,
			(point.x * canvas.width) / scene.width,
			(point.y * canvas.height) / scene.height,
		);
		ctx.restore();
		return hit;
	}

	function isOnHead(point: MousePosition): boolean {
		return hitTestHead(headHitArea?.path, point);
	}

	function isOnCheek(point: MousePosition): boolean {
		return pinchFramesReady() && hitTestHead(headHitArea?.cheek, point);
	}

	function stopHeadRub(): boolean {
		if (!headRubGesture) return false;
		const { pointerId } = headRubGesture;
		headRubGesture = null;
		if (canvas.hasPointerCapture(pointerId))
			canvas.releasePointerCapture(pointerId);
		canvas.classList.remove("head-rubbing");
		status.textContent = "";
		return true;
	}

	function stopCheekPinch(immediate = false): boolean {
		const hadGesture = cheekPinchGesture !== null;
		if (cheekPinchGesture) {
			const { pointerId } = cheekPinchGesture;
			cheekPinchGesture = null;
			if (canvas.hasPointerCapture(pointerId))
				canvas.releasePointerCapture(pointerId);
			canvas.classList.remove("head-rubbing");
			if (status.textContent === `正在捏${character}的臉`)
				status.textContent = "";
		}
		if (immediate) {
			const wasActive = cheekPinch.amount > 0;
			cheekPinch.x = 0;
			cheekPinch.y = 0;
			cheekPinch.amount = 0;
			cheekPinch.returning = false;
			if (wasActive || hadGesture) updateSceneLabel();
			return wasActive || hadGesture;
		}
		if (hadGesture) {
			cheekPinch.returning = true;
			updateSceneLabel();
		}
		return hadGesture;
	}

	function movedPastTap(event: MouseEvent, start: MousePosition): boolean {
		return (
			Math.hypot(event.clientX - start.x, event.clientY - start.y) >=
			windowDragThreshold
		);
	}

	function finishKeyTap(tapped: boolean): void {
		if (!pendingKeyTap) return;
		const { pointerId, key } = pendingKeyTap;
		pendingKeyTap = null;
		if (canvas.hasPointerCapture(pointerId))
			canvas.releasePointerCapture(pointerId);
		if (tapped) {
			const source = `pointer:${pointerId}`;
			hold(source, key);
			release(source);
		}
	}

	if (!petWindow)
		canvas.addEventListener("pointerleave", () =>
			canvas.classList.remove("head-rub-hover"),
		);

	canvas.addEventListener("pointerdown", (event) => {
		if (
			event.button !== 0 ||
			(event.ctrlKey && navigator.platform.startsWith("Mac")) ||
			exitStartedAt !== null
		)
			return;
		if (!inputEnabled) {
			if (event.isPrimary) void petWindow?.startDragging();
			return;
		}
		const point = scenePoint(event);
		const key =
			fishingFrameVisible || entranceStartedAt !== null
				? undefined
				: keyAtPoint(point.x, point.y, workstation.devicesFacePet);
		if (!key) {
			if (
				event.isPrimary &&
				event.pointerType === "mouse" &&
				!activeIdle &&
				!idleExit &&
				isOnCheek(point)
			) {
				canvas.setPointerCapture(event.pointerId);
				cheekPinchGesture = {
					pointerId: event.pointerId,
					start: point,
					offset: { x: 0, y: 0 },
				};
				cheekPinch.returning = false;
				resetPointer();
				canvas.classList.remove("head-rub-hover");
				canvas.classList.add("head-rubbing");
				status.textContent = `正在捏${character}的臉`;
				updateSceneLabel();
				scheduleMotion();
			} else if (
				event.isPrimary &&
				event.pointerType === "mouse" &&
				isOnHead(point)
			) {
				canvas.setPointerCapture(event.pointerId);
				headRubGesture = {
					pointerId: event.pointerId,
					start: point,
					offset: { x: 0, y: 0 },
				};
				resetPointer();
				canvas.classList.remove("head-rub-hover");
				canvas.classList.add("head-rubbing");
				status.textContent = `正在揉${character}的頭`;
				scheduleMotion();
			} else if (petWindow && event.isPrimary)
				void petWindow.startDragging();
			return;
		}
		canvas.setPointerCapture(event.pointerId);
		if (petWindow && event.isPrimary && event.pointerType === "mouse") {
			pendingKeyTap = {
				pointerId: event.pointerId,
				start: { x: event.clientX, y: event.clientY },
				key,
			};
		} else {
			hold(`pointer:${event.pointerId}`, key);
		}
	});
	const endPointer = (event: PointerEvent) => {
		if (
			cheekPinchGesture?.pointerId === event.pointerId &&
			stopCheekPinch()
		)
			scheduleMotion();
		if (headRubGesture?.pointerId === event.pointerId && stopHeadRub())
			scheduleMotion();
		if (pendingKeyTap?.pointerId === event.pointerId) {
			finishKeyTap(
				event.type === "pointerup" &&
					event.button === 0 &&
					!movedPastTap(event, pendingKeyTap.start),
			);
		}
		release(`pointer:${event.pointerId}`);
	};
	window.addEventListener("pointerup", endPointer);
	window.addEventListener("pointercancel", endPointer);
	window.addEventListener("pointerdown", recordActivity);
	window.addEventListener("pointerup", recordActivity);
	window.addEventListener("wheel", recordActivity, { passive: true });
	canvas.addEventListener("lostpointercapture", (event) => {
		const isGesture =
			cheekPinchGesture?.pointerId === event.pointerId ||
			headRubGesture?.pointerId === event.pointerId ||
			pendingKeyTap?.pointerId === event.pointerId;
		if (!isGesture || (event.buttons & 1) === 0) endPointer(event);
	});
	window.addEventListener("mouseup", (event) => {
		if (event.button !== 0) return;
		if (stopCheekPinch()) scheduleMotion();
		if (stopHeadRub()) scheduleMotion();
		if (pendingKeyTap)
			finishKeyTap(!movedPastTap(event, pendingKeyTap.start));
	});

	function resetInput(cancelGestures = true): void {
		inputs.clear();
		motions.clear();
		typingStartedAt = -Infinity;
		lastKeyPressAt = -Infinity;
		clearSweat();
		if (cancelGestures) {
			stopCheekPinch();
			stopHeadRub();
			finishKeyTap(false);
		}
		canvas.classList.remove("head-rub-hover");
		resetPointer();
		if (headRubGesture || cheekPinchGesture || cheekPinch.amount > 0) {
			scheduleMotion();
		} else {
			if (activeIdle === null) status.textContent = "";
			finishMotion();
		}
	}

	window.addEventListener("blur", () => resetInput());
	if (petWindow) {
		void petWindow.listen<{
			bottom: boolean;
			left: boolean;
			right: boolean;
		}>("pet-edge", () => {
			checkBottomEdge();
		});

		void petWindow.listen<boolean>("pet-input-enabled", ({ payload }) => {
			if (inputEnabled === payload) return;
			inputEnabled = payload;
			resetInput();
			projectionLayer.replaceChildren();
		});
		void petWindow.listen<PetPreferences>(
			"pet-preferences",
			({ payload }) => {
				petPrefs = payload;
				setSceneOpacity(payload.opacity);
				applyDirection(payload);
				checkBottomEdge();

				if (workstation.devicesFacePet !== payload.devicesFacePet) {
					workstation.devicesFacePet = payload.devicesFacePet;
					finishKeyTap(false);
					projectionLayer.replaceChildren();
					if (left.target === "mouse") left.from = null;
					else updateHand(left, null, 0);
					updateHand(right, null, 0);
					scheduleMotion();
				}
				setProjectionEnabled(payload.keyProjection);
			},
		);
		void petWindow.listen<PetAction>("pet-input", ({ payload }) => {
			if (payload.kind === "reset") nativeMouse = false;
			if (!inputEnabled || document.hidden || exitStartedAt !== null)
				return;
			if (payload.kind !== "reset") recordActivity();
			if (payload.kind === "mouse") {
				nativeMouse = true;
				moveMouse(payload.dx, payload.dy);
			} else if (payload.kind === "reset") {
				resetInput();
			} else if (
				payload.kind === "key" ||
				payload.kind === "backgroundKey"
			) {
				const source = `background:${payload.code}`;
				if (!payload.down) {
					release(source);
				} else if (
					payload.kind === "backgroundKey" ||
					!document.hasFocus()
				) {
					const key = keyForCode(payload.code);
					if (key) hold(source, key, true);
				}
			}
		});
		void petWindow.listen<{ x: number; y: number }>("tauri://move", () => {
			checkBottomEdge();
			if (currentEdge !== "bottom") render();
		});
		void petWindow.listen(`${petWindow.label}-moved`, () => {
			checkBottomEdge();
			scheduleMotion();
		});
		void petWindow.listen("pet-exit", () => {
			if (exitStartedAt !== null) return;
			endEntrance();
			wakeFromIdle();
			stopCheekPinch(true);
			resetInput();
			projectionLayer.replaceChildren();
			exitStartedAt = performance.now();
			updateSceneLabel();
			scheduleMotion();
		});
		window.addEventListener("focus", () => resetInput(false));
	}
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) {
			endEntrance();
			stopCheekPinch(true);
			resetInput();
			projectionLayer.replaceChildren();
		}
		updateIdleScene();
	});
	reducedMotion.addEventListener("change", () => {
		projectionLayer.replaceChildren();
		finishMotion();
		if (activeIdle !== null || pendingSleep) updateIdleScene();
	});
	new ResizeObserver(resizeCanvas).observe(canvas);
	window.addEventListener("resize", resizeCanvas);
	redrawWhenChairLoads(render);
	redrawWhenExitLoads(render);
	updateSceneLabel();
	resizeCanvas();
	if (entranceStartedAt !== null) scheduleMotion();
	updateIdleScene();
}

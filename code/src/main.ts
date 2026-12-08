import "./style.css";
import {
	keyAtPoint,
	keyForCode,
	keyPoint,
	keyPosition,
	type KeyPlacement,
} from "./scene/keyboard";
import { mouseGripPoint, mouseHome, type MousePosition } from "./scene/mouse";
import {
	drawBearScene,
	huddleFace,
	headSway,
	drawSceneChair,
	scene,
	type Character,
	type HeadHitArea,
	type HeadRubMotion,
	type PawMotion,
} from "./scene/bearScene";
import {
	drawFishingFrame,
	fishingEntryFrame,
	fishingFrameMs,
	fishingFramesReady,
} from "./idle/fishing";
import {
	fishingChairMotion,
	fishingEnterMs,
	fishingHandoff,
} from "./idle/fishingChairMotion";
import { smoothStep } from "./scene/drawUtils";
import {
	drawHearts,
	drawNotes,
	maybeSpawnNote,
	spawnHeart,
	stepHearts,
	stepNotes,
} from "./effects/particles";
import {
	bobaDurationMs,
	deskIdleEnterMs,
	deskIdleExitPoseAt,
	deskIdleFrameMs,
	deskIdlePoseAt,
	isLateNight,
	teaDurationMs,
	type DeskIdlePose,
	type IdleKind,
} from "./idle/idleActions";
import { drawEntrance, entranceMs } from "./transitions/entrance";
import { drawExit, exitMs, redrawWhenExitLoads } from "./transitions/exit";
import {
	drawWalkAway,
	drawWalkIn,
	switchSpritesReady,
	walkAwayMs,
	walkInMs,
} from "./transitions/characterSwitch";
import { redrawWhenChairLoads } from "./scene/swivelChair";
import { seatedReferenceReady } from "./scene/chairLimbs";
import { drawStretchFrame, stretchFramesReady } from "./idle/stretch";
import { stretchChairMotion, stretchDurationMs } from "./idle/stretchMotion";
import { whistleDurationMs, whistleFramesReady } from "./idle/whistle";
import { drawMakeupFrame, makeupFramesReady } from "./idle/makeup";
import { makeupDurationMs, makeupNextFrameIn } from "./idle/makeupMotion";
import { nosePickDurationMs, nosePickNextFrameIn } from "./idle/nosePick";
import {
	drawCheekPinchFrame,
	pinchFramesReady,
	type CheekPinchMotion,
} from "./interaction/cheekPinch";
import { showKeyProjection } from "./scene/keyProjection";
import { tauri, type PetPreferences, type PetSettings } from "./desktopApi";

const contactProgress = 0.75;
const minTapProgress = 0.94;
const changeKeySeconds = 0.06;
const mouseIdleDelayMs = 350;
const keyReleaseForMouse = 0.38;
const headRubRadius = 78;
const windowDragThreshold = 4;
const danceTypingPauseMs = 2500;
const rapidKeyGapMs = 300;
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

// 由後端自行控制拖曳（Windows），不進入系統原生的拖曳迴圈。
// 原生 startDragging 搭配透明 WebView2 視窗會讓網頁在拖曳中凍結，導致探頭動畫無法觸發。
// 後端回傳 false（非 Windows 或無法接手）時，才退回原生拖曳。
function startPetDrag(): void {
	if (!tauri || !petWindow) return;
	void tauri.core
		.invoke<boolean>("begin_pet_drag")
		.then((handled) => {
			if (!handled) void petWindow.startDragging();
		})
		.catch(() => {
			void petWindow.startDragging();
		});
}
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

// 短待機要等多久才嘗試觸發（秒數來自設定頁，預設 25–45 秒）
function randomShortIdleDelay(prefs?: PetPreferences): number {
	const min = (prefs?.shortIdleMinSec ?? 25) * 1000;
	const max = Math.max(min, (prefs?.shortIdleMaxSec ?? 45) * 1000);
	return min + Math.random() * (max - min);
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
	// 貼貼感應（要早於 applyDirection 的第一次呼叫宣告）
	let huddleActive = false;
	let huddleToward: "left" | "right" = "right";
	// 貼貼時偶爾親親
	/** 每 12 秒一個週期，週期內的親親起點由週期編號決定（所有視窗算出來都一樣）。 */
	function sharedKissActive(wallMs: number): boolean {
		const period = 12_000;
		const cycle = Math.floor(wallMs / period);
		const r = Math.sin(cycle * 12.9898) * 43758.5453;
		const start = cycle * period + 2_500 + (r - Math.floor(r)) * 7_000;
		return wallMs >= start && wallMs < start + 1_500;
	}
	let kissAmount = 0;
	let kissWasActive = 0;

	let petPrefs: PetPreferences | undefined;

	let tomatoStartAt = performance.now();
	let isTomatoBreak = false;
	let tomatoBreakText = "";
	let comboCount = 0;
	let lastComboAt = 0;
	let comboResetTimer: number | undefined;

	let currentEdge: "none" | "bottom" = "none";
	let edgePeekStartAt = 0;
	let peekLoopTimer: number | undefined;
	let isBottomColliding = false;
	let edgeEventCount = 0;
	let moveEventCount = 0;
	let rustDebug: {
		posY: number;
		sizeH: number;
		areaY: number;
		areaH: number;
		maxY: number;
		threshold: number;
		scale: number;
		isBottom: boolean;
	} | null = null;

	const depths = new Map<KeyPlacement, number>();
	const mouse = { ...mouseHome };
	const workstation = { pressDepths: depths, mouse, devicesFacePet: true };
	const character = assignedCharacter;

	function applyDirection(
		preferences: Pick<PetPreferences, "yierDirection" | "bubuDirection">,
	): void {
		mirrored = huddleActive
			? huddleToward === "right"
			: isMirroredDirection(preferences, character);
		canvas.classList.toggle("mirrored", mirrored);
	}

	function setSceneOpacity(percentage: number): void {
		const opacity = String(percentage / 100);
		if (stage.style.opacity !== opacity) stage.style.opacity = opacity;
	}

	// 獨立的探頭推進計時器：每 30ms 強制推進一幀，無視系統休眠與 reducedMotion 限制
	function runPeekLoop(): void {
		if (currentEdge !== "bottom") {
			peekLoopTimer = undefined;
			return;
		}
		// 必須在 render() 之前先掛上下一次的計時器：
		// render() 開頭會呼叫 checkBottomEdge()，若此時 peekLoopTimer 仍是 undefined，
		// 它會再次呼叫 runPeekLoop()，造成無限遞迴（Maximum call stack size exceeded）使畫面凍結。
		peekLoopTimer = window.setTimeout(runPeekLoop, 30);
		render();
	}

	function checkBottomEdge(): void {
		const isAtBottom = Boolean(petPrefs?.edgePeek && isBottomColliding);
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
	let entranceWalk = false; // 本次進場是否為「走路上班」
	let exitStartedAt: number | null = null;
	let exitStyle: "desk" | "walk" = "desk";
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
	// 音樂律動：由 Rust 偵測系統輸出的音量與節拍（pet-music 事件）
	let musicActive = false;
	let musicLevel = 0;
	let lastMusicEventAt = -Infinity;
	let danceAmount = 0;
	let danceDir = 1;
	let danceSwayX = 0;
	let dancePulse = 0;
	let musicEventCount = 0;
	let lastMusicReport = "";
	let lastMusicReportAt = 0;
	// 貼貼感應：由 Rust 依兩隻的距離判斷，面對面、臉紅、冒愛心
	let huddleAmount = 0;
	let nextHeartAt = 0;
	let sweat: { startedAt: number; lastPressAt: number } | null = null;
	let sweatIdleTimer: number | undefined;
	let lastActivityAt = performance.now();
	let activeIdle: { kind: IdleKind; startedAt: number } | null = null;
	let idleExit: IdleExit | null = null;
	let pendingSleep = false;
	let lastLongIdle: LongIdleKind | null = null;
	let lastShortIdleEndedAt = -Infinity;
	let shortIdleAttemptedForAt = -1;
	let shortIdleDelayMs = randomShortIdleDelay(petPrefs);
	let idleTimer: number | undefined;
	let idleTimerAt = Infinity;
	let fishingFrameVisible = false;

	// 合併定時器：每 250ms 檢查邊界與查詢後端物理座標，每 20 次（5 秒）檢查番茄鐘
	let backgroundTick = 0;
	window.setInterval(() => {
		backgroundTick++;
		checkBottomEdge();

		if (tauri) {
			void tauri.core
				.invoke<typeof rustDebug>("debug_window_bounds")
				.then((res) => {
					if (res) {
						rustDebug = res;
						// 輪詢補強：拖曳中若漏掉 Moved 事件，也能在 250ms 內修正狀態
						if (isBottomColliding !== res.isBottom) {
							isBottomColliding = res.isBottom;
							checkBottomEdge();
						}
						if (currentEdge !== "bottom") render();
					}
				})
				.catch(() => {});
		}

		if (backgroundTick % 20 === 0) {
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
		}
	}, 250);

	function getIdleDelayMs(): number {
		return petPrefs?.idleEnabled
			? petPrefs.idleInterval * 60_000
			: Infinity;
	}

	// 以下數值都來自設定頁（舊設定檔沒有的欄位會用預設值）
	function deepSleepMs(): number {
		return (petPrefs?.deepSleepMin ?? 8) * 60_000;
	}

	function shortIdleCooldownMs(): number {
		return (petPrefs?.shortIdleCooldownMin ?? 3) * 60_000;
	}

	function shortIdleChance(): number {
		return (petPrefs?.shortIdleChance ?? 35) / 100;
	}

	function sweatDelayMs(): number {
		return (petPrefs?.sweatDelaySec ?? 3) * 1000;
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
		if (
			(petPrefs?.nightSleep !== false && isLateNight()) ||
			now - lastActivityAt >= deepSleepMs()
		)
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
			lastShortIdleEndedAt + shortIdleCooldownMs(),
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
				? lastActivityAt + deepSleepMs() - now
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
		/* 除錯用診斷面板（綠色文字）：需要時把這段註解拿掉即可重新顯示。
		// 【完整診斷面板】
		ctx.save();
		ctx.setTransform(1, 0, 0, 1, 0, 0);
		ctx.font = "11px monospace";
		ctx.fillStyle = "#00ff00";
		ctx.strokeStyle = "#000";
		ctx.lineWidth = 3;

		const line1 = `Edge:${currentEdge} Loop:${peekLoopTimer !== undefined ? "T" : "F"}`;
		const line2 = `JS_Y:${window.screenY}+${window.outerHeight}=${window.screenY + window.outerHeight}/${window.screen.availHeight}`;
		const line3 = `Prefs:${petPrefs ? "OK" : "NULL"} Peek:${petPrefs?.edgePeek} Col:${isBottomColliding}`;
		const line4 = `Evt Edge:${edgeEventCount} Move:${moveEventCount} DPR:${window.devicePixelRatio}`;
		const line5 = rustDebug
			? `RS_Y:${rustDebug.posY} MaxY:${rustDebug.maxY} Diff:${rustDebug.posY - rustDebug.maxY}`
			: `RS_Y:NO_CMD`;
		const line6 = rustDebug
			? `Area:${rustDebug.areaY}+${rustDebug.areaH} H:${rustDebug.sizeH} Thr:${rustDebug.threshold}`
			: `Area:N/A`;

		const lines = [line1, line2, line3, line4, line5, line6];
		if (petPrefs?.musicDance) {
			const blocker = danceBlocker(now);
			lines.push(
				`Music:${musicActive ? "ON" : "off"} evt:${musicEventCount} lvl:${musicLevel.toFixed(2)} dance:${danceAmount.toFixed(2)}`,
				`Dance:${blocker ?? "OK"}`,
			);
		}
		if (petPrefs?.huddleEnabled) {
			lines.push(`Huddle:${huddleActive ? huddleToward : "-"}`);
		}
		lines.forEach((text, i) => {
			const y = 14 + i * 14;
			ctx.strokeText(text, 8, y);
			ctx.fillText(text, 8, y);
		});
		ctx.restore();
		*/

		drawHearts(ctx, now);
		drawNotes(ctx, now, mirrored);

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
			if (comboCount > 3) {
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
			if (exitStyle === "walk" && switchSpritesReady()) {
				drawWalkAway(
					ctx,
					Math.min(elapsed, walkAwayMs),
					character,
					"left",
					workstation,
				);
			} else {
				drawExit(ctx, elapsed, character, workstation);
			}
			return;
		}

		if (entranceStartedAt !== null) {
			const elapsed = now - entranceStartedAt;
			if (elapsed < (entranceWalk ? walkInMs : entranceMs)) {
				headHitArea = null;
				fishingFrameVisible = false;
				if (entranceWalk)
					drawWalkIn(ctx, elapsed, character, "left", workstation);
				else drawEntrance(ctx, elapsed, character, workstation);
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

			// 不畫「出現」字樣、也不畫滑鼠（兩個 false）：探頭時手都放在鍵盤上，
			// 滑鼠會跟著使用者的滑鼠移動而不合理；也不再裁掉畫面頂部，頭頂才不會被切掉
			drawEntrance(ctx, peekElapsed, character, workstation, false, false);
			ctx.restore();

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
		entranceWalk = false;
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
		if (activeIdle === null && !idleExit && (danceWanted(now) || huddleActive)) {
			// 正在聽音樂律動：視為有活動，不要馬上進入待機動作
			lastActivityAt = now;
			scheduleMotion();
		}
		if (activeIdle === null) {
			if (pendingSleep || idleExit) {
				scheduleMotion();
				return;
			}
			if (now >= lastActivityAt + getIdleDelayMs()) {
				startIdle(pickLongIdle(now), now);
			} else if (now >= nextShortIdleAt()) {
				shortIdleAttemptedForAt = lastActivityAt;
				shortIdleDelayMs = randomShortIdleDelay(petPrefs);
				if (Math.random() < shortIdleChance()) {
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

	/** 目前不能律動的原因（null 代表可以律動）；同時用於除錯顯示。 */
	function danceBlocker(now: number): string | null {
		if (petPrefs?.musicDance !== true) return "設定未開啟";
		if (!musicActive) return "後端判定沒有音樂";
		if (now - lastMusicEventAt >= 800) return "超過0.8秒沒收到音樂事件";
		if (now - lastKeyPressAt <= danceTypingPauseMs) return "正在打字";
		if (document.hidden) return "視窗被隱藏";
		if (sweat) return "流汗中";
		if (pendingSleep) return "準備睡覺";
		if (entranceStartedAt !== null) return "進場動畫中";
		if (exitStartedAt !== null) return "下班動畫中";
		if (currentEdge === "bottom") return "探頭中";
		if (headRubGesture || headRub.amount !== 0) return "揉頭中";
		if (cheekPinchGesture || cheekPinch.amount !== 0) return "捏臉中";
		if (huddleActive) return "貼貼中";
		return null;
	}

	function danceWanted(now: number): boolean {
		return danceBlocker(now) === null;
	}

	/** 把律動狀態回報給後端，顯示在設定頁（除錯用）；內容有變或每秒回報一次。 */
	function reportMusic(now: number): void {
		if (!tauri) return;
		const blocker = danceBlocker(now);
		const text = `收到${musicEventCount}次｜${blocker === null ? "律動中" : `未律動（${blocker}）`}`;
		if (text === lastMusicReport && now - lastMusicReportAt < 1000) return;
		lastMusicReport = text;
		lastMusicReportAt = now;
		void tauri.core.invoke("report_music_frontend", { text });
	}

	/** 貼貼時冒愛心（只有貼貼，捏臉不會）；回傳是否還有愛心在動。 */
	function updateHearts(now: number, seconds: number): boolean {
		if (huddleAmount > 0.6 && now >= nextHeartAt) {
			nextHeartAt = now + 380 + Math.random() * 320;
			spawnHeart(now);
		}
		const moving = stepHearts(now, seconds);
		return moving || huddleActive || huddleAmount > 0.6;
	}

	/** 更新頭部搖擺；回傳是否仍在律動（需要繼續跑動畫幀）。 */
	function updateDance(now: number, seconds: number): boolean {
		const target = danceWanted(now) && !activeIdle && !idleExit ? 1 : 0;
		danceAmount += (target - danceAmount) * (1 - Math.exp(-6 * seconds));
		if (target === 0 && danceAmount < 0.004) danceAmount = 0;
		dancePulse *= Math.exp(-6 * seconds);
		const huddleTarget = huddleActive ? 1 : 0;
		huddleAmount +=
			(huddleTarget - huddleAmount) * (1 - Math.exp(-5 * seconds));
		if (huddleTarget === 0 && huddleAmount < 0.004) huddleAmount = 0;
		huddleFace.amount = huddleAmount;
		// 兩隻桌寵是兩個獨立視窗，所以親親時機不能各自隨機：
		// 兩邊都用同一個系統時鐘算出「同一個時間表」，就會同時親親。
		const kissTarget =
			huddleActive && huddleAmount > 0.8 && sharedKissActive(Date.now())
				? 1
				: 0;
		if (kissTarget === 1 && kissWasActive === 0) spawnHeart(now);
		kissWasActive = kissTarget;
		kissAmount += (kissTarget - kissAmount) * (1 - Math.exp(-9 * seconds));
		if (kissTarget === 0 && kissAmount < 0.004) kissAmount = 0;
		huddleFace.kiss = kissAmount;
		if (
			danceAmount === 0 &&
			danceSwayX === 0 &&
			dancePulse < 0.01 &&
			huddleAmount === 0 &&
			kissAmount === 0
		) {
			dancePulse = 0;
			headSway.dx = headSway.dy = headSway.rot = 0;
			return false;
		}
		const strength = 0.55 + 0.45 * musicLevel;
		danceSwayX +=
			(danceDir * danceAmount - danceSwayX) *
			(1 - Math.exp(-9 * seconds));
		if (Math.abs(danceSwayX) < 0.002 && danceAmount === 0) danceSwayX = 0;
		headSway.dx = danceSwayX * 5 * strength;
		headSway.rot = danceSwayX * 0.05 * strength;
		headSway.dy = danceAmount * dancePulse * 3.2 * strength;
		if (huddleAmount > 0) {
			// 朝夥伴的方向（畫面左側；右側由鏡像處理）輕輕靠過去，並緩慢蹭一蹭
			const nuzzle = Math.sin(now / 280);
			headSway.dx -= huddleAmount * (4.5 + 1.8 * nuzzle);
			headSway.rot -= huddleAmount * (0.045 + 0.014 * nuzzle);
			headSway.dy += huddleAmount * 1.2;
		}
		return true;
	}

	function onMusicBeat(): void {
		danceDir = -danceDir;
		dancePulse = 1;
		const now = performance.now();
		// 隨機冒音符，讓使用者一眼看出是音樂模式（貼貼中也要冒）
		const blocker = danceBlocker(now);
		if (blocker === null || blocker === "貼貼中" || blocker === "探頭中")
			maybeSpawnNote(now);
	}

	// 律動／貼貼／愛心用獨立計時器推進（約 30fps），不依賴 requestAnimationFrame，
	// 也不受系統「減少動態效果」影響（否則 reducedMotion 時 animate 根本不會跑）。
	let ambientTimer: number | undefined;
	let ambientPrevious = 0;

	// 聽音樂時偶爾（約每 12–30 秒）吹一次口哨：直接播原本的「吹口哨」待機動作，
	// 吹完會自然回到律動。
	let nextMusicWhistleAt = 0;

	function maybeWhistleToMusic(now: number): void {
		if (!danceWanted(now) || danceAmount < 0.8) {
			if (!musicActive) nextMusicWhistleAt = 0;
			return;
		}
		if (nextMusicWhistleAt === 0) {
			nextMusicWhistleAt = now + 12_000 + Math.random() * 18_000;
			return;
		}
		if (now < nextMusicWhistleAt || activeIdle || idleExit) return;
		nextMusicWhistleAt = now + 20_000 + Math.random() * 25_000;
		if (!whistleFramesReady()) return;
		startIdle("whistle", now);
		render();
		scheduleMotion();
		updateIdleScene();
	}

	function startAmbient(): void {
		if (ambientTimer !== undefined || document.hidden) return;
		ambientPrevious = performance.now();
		ambientTimer = window.setTimeout(ambientTick, 0);
	}

	function ambientTick(): void {
		ambientTimer = undefined;
		const now = performance.now();
		const seconds = Math.min((now - ambientPrevious) / 1_000, 0.05);
		ambientPrevious = now;
		const danceMoving = updateDance(now, seconds);
		const heartsMoving = updateHearts(now, seconds);
		const notesMoving = stepNotes(now, seconds);
		maybeWhistleToMusic(now);
		// 離場／走路上班動畫也由這個計時器推進（減少動態效果時 rAF 不會跑）
		const transitioning =
			(exitStartedAt !== null && now - exitStartedAt < exitMs) ||
			(entranceStartedAt !== null && entranceWalk);
		if (danceMoving || heartsMoving || notesMoving || transitioning) {
			ambientTimer = window.setTimeout(ambientTick, 33);
		}
		if (currentEdge !== "bottom" || !danceMoving) render();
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

		if (comboCount > 0 && now - lastComboAt > 2000) comboCount = 0;

		const isComboActive =
			(petPrefs?.comboCounter ?? false) && comboCount > 0;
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
		if (reducedMotion.matches && !entranceWalk) endEntrance();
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

		// 獨立計時器保證停止打字滿 2 秒後清除 Combo（不再顯示驚訝表情），不依賴可能被凍結的 requestAnimationFrame
		window.clearTimeout(comboResetTimer);
		comboResetTimer = window.setTimeout(() => {
			comboResetTimer = undefined;
			comboCount = 0;
			render();
		}, 2000);

		if (now - typingStartedAt <= sweatDelayMs()) return;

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
				startPetDrag();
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
		return (
			petPrefs?.headRubEnabled !== false &&
			hitTestHead(headHitArea?.path, point)
		);
	}

	function isOnCheek(point: MousePosition): boolean {
		return (
			petPrefs?.cheekPinchEnabled !== false &&
			pinchFramesReady() &&
			hitTestHead(headHitArea?.cheek, point)
		);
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
		// 處於底部探頭狀態時，點視窗內任何位置皆可直接拖曳往上拉，避免角色縮下去後點不到而卡死
		if (currentEdge === "bottom" && petWindow && event.isPrimary) {
			startPetDrag();
			return;
		}
		if (!inputEnabled) {
			if (event.isPrimary) startPetDrag();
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
				startPetDrag();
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
		}>("pet-edge", ({ payload }) => {
			edgeEventCount++;
			isBottomColliding = payload.bottom;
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
				// 待機頻率改了：重新抽等待時間並重排待機計時器
				shortIdleDelayMs = randomShortIdleDelay(payload);
				updateIdleScene();
				if (danceAmount > 0 || danceSwayX !== 0) startAmbient();
			},
		);
		void petWindow.listen<{ active: boolean; level: number; beat: boolean }>(
			"pet-music",
			({ payload }) => {
				const now = performance.now();
				musicEventCount++;
				musicActive = payload.active;
				musicLevel = Math.min(1, Math.max(0, payload.level));
				lastMusicEventAt = now;
				reportMusic(now);
				// 貼貼中也要冒音符（只是頭不搖擺，改由貼貼的蹭蹭動作）
				const blocker = danceBlocker(now);
				if (
					!payload.active ||
					(blocker !== null && blocker !== "貼貼中" && blocker !== "探頭中")
				) {
					// 音樂停了（或不該律動）時讓動畫幀把搖擺收回來
					if (danceAmount > 0 || danceSwayX !== 0) startAmbient();
					return;
				}
				if (payload.beat) onMusicBeat();
				startAmbient();
			},
		);
		void petWindow.listen<{ active: boolean; toward: "left" | "right" }>(
			"pet-huddle",
			({ payload }) => {
				const active = payload.active && petPrefs?.huddleEnabled !== false;
				if (active === huddleActive && payload.toward === huddleToward)
					return;
				const started = active && !huddleActive;
				huddleActive = active;
				huddleToward = payload.toward;
				if (petPrefs) applyDirection(petPrefs);
				if (started) {
					nextHeartAt = 0;
					wakeFromIdle();
				}
				render();
				scheduleMotion();
				startAmbient();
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
			moveEventCount++;
			checkBottomEdge();
			if (currentEdge !== "bottom") render();
		});
		void petWindow.listen(`${petWindow.label}-moved`, () => {
			checkBottomEdge();
			scheduleMotion();
		});
		void petWindow.listen("pet-exit", () => {
			if (exitStartedAt !== null) return;
			window.clearTimeout(peekLoopTimer);
			peekLoopTimer = undefined;
			endEntrance();
			wakeFromIdle();
			stopCheekPinch(true);
			resetInput();
			projectionLayer.replaceChildren();
			exitStyle = petPrefs?.leaveStyle === "walk" ? "walk" : "desk";
			exitStartedAt = performance.now();
			updateSceneLabel();
			scheduleMotion();
			startAmbient();
		});
		// 切換角色時：留下來的視窗取消下班狀態；新出現的視窗播放進場動畫
		void petWindow.listen("pet-exit-reset", () => {
			exitStartedAt = null;
			lastActivityAt = performance.now();
			updateSceneLabel();
			render();
			scheduleMotion();
			updateIdleScene();
		});
		void petWindow.listen("pet-enter", () => {
			exitStartedAt = null;
			// 切換角色時上班的熊一律走路進場（跳進來、走到椅子、跳上去），
			// 與下班動畫的風格無關；不論系統是否開啟減少動態效果都會播放。
			entranceWalk = switchSpritesReady();
			if (entranceWalk || !reducedMotion.matches)
				entranceStartedAt = performance.now();
			updateSceneLabel();
			render();
			scheduleMotion();
			startAmbient();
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

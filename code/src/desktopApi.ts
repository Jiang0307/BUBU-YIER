import type { Character } from "./scene/bearScene";

export type CharacterSetting = Character | "一二&布布";
export type PetDirection = "left" | "right";
export type LeaveStyle = "desk" | "walk";

interface PetWindow {
	readonly label: string;
	startDragging(): Promise<void>;
	listen<T>(
		event: string,
		callback: (event: { payload: T }) => void,
	): Promise<() => void>;
}

export interface PetPreferences {
	character: CharacterSetting;
	yierDirection: PetDirection;
	bubuDirection: PetDirection;
	scale: number;
	opacity: number;
	alwaysOnTop: boolean;
	keyProjection: boolean;
	devicesFacePet: boolean;
	// ===== 新增進階互動設定 =====
	tomatoEnabled: boolean;
	tomatoInterval: number; // 分鐘
	idleEnabled: boolean;
	idleInterval: number; // 分鐘
	musicDance: boolean;
	edgePeek: boolean;
	comboCounter: boolean;
	// ===== 可調頻率與互動開關 =====
	shortIdleMinSec: number; // 短待機：最短等待（秒）
	shortIdleMaxSec: number; // 短待機：最長等待（秒）
	shortIdleChance: number; // 短待機：到時間後實際觸發的機率（%）
	shortIdleCooldownMin: number; // 短待機：兩次之間的冷卻（分鐘）
	deepSleepMin: number; // 無操作多久後趴桌打瞌睡（分鐘）
	nightSleep: boolean; // 深夜（23:00–05:00）自動打瞌睡
	sweatDelaySec: number; // 連續快速敲擊幾秒後開始冒汗
	headRubEnabled: boolean; // 允許揉頭
	cheekPinchEnabled: boolean; // 允許捏臉
	musicSensitivity: number; // 音樂律動靈敏度（1–100）
	huddleEnabled: boolean; // 兩隻靠近時自動貼貼
	huddleDistance: number; // 貼貼感應距離（邏輯像素）
	leaveStyle: LeaveStyle; // 下班／切換角色時的離場動畫
}

export type PreferenceChange =
	| {
			[Name in keyof PetPreferences]: {
				kind: Name;
				value: PetPreferences[Name];
			};
	  }[keyof PetPreferences]
	| { kind: "autostart" | "overFullscreen"; value: boolean };

export interface PetSettings {
	preferences: PetPreferences;
	inputEnabled: boolean;
	autostart: boolean;
	gameMode?: boolean;
	macosInput?: MacosInputStatus;
	overFullscreen?: boolean;
}

export type MacosInputStatus =
	| "running"
	| "paused"
	| "needsPermission"
	| "unavailable"
	| "unsupported";

declare global {
	interface Window {
		__TAURI__?: {
			window: { getCurrentWindow(): PetWindow };
			core: {
				invoke<T>(
					command: string,
					args?: Record<string, unknown>,
				): Promise<T>;
			};
		};
	}
}

export const tauri = window.__TAURI__;

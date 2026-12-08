import "./settings.css";
import {
	tauri,
	type CharacterSetting,
	type MacosInputStatus,
	type PetPreferences,
	type PetSettings,
	type PreferenceChange,
} from "../desktopApi";

const form = document.querySelector<HTMLFormElement>("#settings")!;
const fields = document.querySelector<HTMLFieldSetElement>("#settings-fields")!;
const status =
	document.querySelector<HTMLParagraphElement>("#settings-status")!;

// 基礎範圍控制
const ranges = (["scale", "opacity"] as const).map((kind) => ({
	kind,
	input: document.querySelector<HTMLInputElement>(`#pet-${kind}`)!,
	output: document.querySelector<HTMLOutputElement>(`#${kind}-value`)!,
}));

// 時間範圍控制
const timeRanges = (["tomatoInterval", "idleInterval"] as const).map(
	(kind) => ({
		kind,
		input: document.querySelector<HTMLInputElement>(`#pet-${kind}`)!,
		output: document.querySelector<HTMLOutputElement>(`#${kind}-value`)!,
	}),
);

// 新增的頻率／靈敏度／感應距離滑桿（HTML 以 data-extra 標記）
const extraRanges = [
	...document.querySelectorAll<HTMLInputElement>(
		'input[type="range"][data-extra]',
	),
].map((input) => ({
	kind: input.name as keyof PetPreferences & PreferenceChange["kind"],
	input,
	output: document.querySelector<HTMLOutputElement>(
		`#${input.name}-value`,
	)!,
}));

function displayExtra(
	input: HTMLInputElement,
	output: HTMLOutputElement,
): void {
	output.value = `${input.value} ${input.dataset.unit ?? ""}`.trim();
}

const deviceDirection =
	document.querySelector<HTMLSelectElement>("#device-direction")!;
const gameMode = document.querySelector<HTMLElement>("#game-mode")!;
const gameModeAction =
	document.querySelector<HTMLButtonElement>("#game-mode-action")!;
const gameModeActive =
	document.querySelector<HTMLSpanElement>("#game-mode-active")!;
const gameModeStatus =
	document.querySelector<HTMLParagraphElement>("#game-mode-status")!;
const gameModeDialog =
	document.querySelector<HTMLDialogElement>("#game-mode-dialog")!;
const macosInput = document.querySelector<HTMLDivElement>("#macos-input")!;
const macosInputAction = document.querySelector<HTMLButtonElement>(
	"#macos-input-action",
)!;
const macosInputStatus = document.querySelector<HTMLParagraphElement>(
	"#macos-input-status",
)!;
const macosOverFullscreen = document.querySelector<HTMLDivElement>(
	"#macos-over-fullscreen",
)!;
const macosInputLabels: Record<
	MacosInputStatus,
	{ action?: string; detail: string }
> = {
	running: { action: "暫停", detail: "桌寵可在背景回應鍵鼠。" },
	paused: { action: "恢復", detail: "全域鍵鼠同步已暫停。" },
	needsPermission: {
		action: "請求授權",
		detail: "請在系統設定的「隱私權與安全性 → 輸入監控」中允許 BUBU-YIER。若系統提示，請重新打開應用程式。",
	},
	unavailable: {
		action: "重試",
		detail: "暫時無法開啟鍵鼠同步，請重試或重新打開應用程式。",
	},
	unsupported: { detail: "全域鍵鼠同步需要 macOS 10.15 或更新版本。" },
};
let macosInputState: MacosInputStatus | undefined;
let macosInputUpdating = false;
let macosInputRefreshPending = false;
let saving = Promise.resolve();

function displayPercentage(
	input: HTMLInputElement,
	output: HTMLOutputElement,
): void {
	const label = `${input.value}%`;
	output.value = label;
	input.setAttribute("aria-valuetext", label);
}

function displayMinutes(
	input: HTMLInputElement,
	output: HTMLOutputElement,
): void {
	output.value = `${input.value} 分鐘`;
}

function displayPreferences(
	preferences: PetPreferences,
	autostart: boolean,
	overFullscreen?: boolean,
): void {
	for (const { kind, input, output } of ranges) {
		input.value = String(preferences[kind] ?? 100);
		displayPercentage(input, output);
	}
	for (const { kind, input, output } of timeRanges) {
		input.value = String(
			preferences[kind] ?? (kind === "tomatoInterval" ? 45 : 5),
		);
		displayMinutes(input, output);
	}

	for (const { kind, input, output } of extraRanges) {
		input.value = String(preferences[kind] ?? input.defaultValue);
		displayExtra(input, output);
	}

	deviceDirection.value = String(preferences.devicesFacePet);
	macosOverFullscreen.hidden = overFullscreen === undefined;
	for (const input of form.querySelectorAll<HTMLInputElement>(
		'input[type="radio"], input[type="checkbox"]',
	)) {
		if (input.name === "autostart" || input.name === "overFullscreen") {
			input.checked =
				(input.name === "autostart" ? autostart : overFullscreen) ===
				true;
			continue;
		}
		const value = preferences[input.name as keyof PetPreferences];
		input.checked =
			input.type === "radio"
				? input.value === String(value)
				: value === true;
	}
}

function showError(message: string, error?: unknown): void {
	if (error) console.error(message, error);
	status.textContent = message;
	status.hidden = false;
}

async function loadSettings(): Promise<void> {
	if (!tauri) {
		showError("請從桌寵打開設定。");
		return;
	}
	try {
		const {
			preferences,
			autostart,
			gameMode: gameModeEnabled,
			macosInput,
			overFullscreen,
		} = await tauri.core.invoke<PetSettings>("get_pet_settings");
		displayPreferences(preferences, autostart, overFullscreen);
		displayMacosInput(macosInput);
		gameMode.hidden = gameModeEnabled === undefined;
		gameModeAction.hidden = gameModeEnabled === true;
		gameModeActive.hidden = gameModeEnabled !== true;
		fields.disabled = false;
	} catch (error) {
		showError("讀取設定失敗。", error);
	}
}

gameModeAction.addEventListener("click", () => {
	gameModeStatus.textContent = "";
	gameModeDialog.showModal();
});

gameModeDialog.addEventListener("submit", async (event) => {
	if (!tauri || event.submitter?.getAttribute("value") !== "restart") return;
	event.preventDefault();
	fields.disabled = true;
	gameModeDialog.close();
	gameModeStatus.textContent = "正在請求 Windows 系統管理員權限…";
	try {
		await saving;
		await tauri.core.invoke("restart_in_game_mode");
	} catch (error) {
		gameModeStatus.textContent =
			typeof error === "string" ? error : "無法重啟 BUBU-YIER，請重試。";
		fields.disabled = false;
		gameModeAction.focus();
	}
});

function displayMacosInput(state: MacosInputStatus | undefined): void {
	macosInputState = state;
	macosInput.hidden = state === undefined;
	if (state === undefined) return;
	const { action, detail } = macosInputLabels[state];
	macosInputAction.hidden = action === undefined;
	macosInputAction.textContent = action ?? "";
	macosInputStatus.textContent = detail;
}

async function updateMacosInput(enabled?: boolean): Promise<void> {
	if (!tauri || macosInputState === undefined) return;
	const refreshing = enabled === undefined;
	if (macosInputUpdating) {
		if (refreshing) macosInputRefreshPending = true;
		return;
	}
	macosInputUpdating = true;
	macosInputAction.disabled = true;
	try {
		if (refreshing) {
			const settings =
				await tauri.core.invoke<PetSettings>("get_pet_settings");
			displayMacosInput(settings.macosInput);
		} else {
			displayMacosInput(
				await tauri.core.invoke<MacosInputStatus>("set_macos_input", {
					enabled,
				}),
			);
			status.hidden = true;
		}
	} catch (error) {
		showError(
			refreshing ? "讀取鍵鼠同步狀態失敗。" : "更新鍵鼠同步狀態失敗。",
			error,
		);
	} finally {
		macosInputUpdating = false;
		macosInputAction.disabled = false;
		if (macosInputRefreshPending) {
			macosInputRefreshPending = false;
			void updateMacosInput();
		}
	}
}

window.addEventListener("focus", () => {
	void updateMacosInput();
});

macosInputAction.addEventListener("click", () => {
	void updateMacosInput(macosInputState !== "running");
});

function preferenceFor(
	input: EventTarget | null,
): PreferenceChange | undefined {
	if (input === deviceDirection)
		return {
			kind: "devicesFacePet",
			value: deviceDirection.value === "true",
		};
	if (!(input instanceof HTMLInputElement)) return;
	switch (input.name) {
		case "character": {
			const value: CharacterSetting =
				input.value === "布布"
					? "布布"
					: input.value === "一二"
						? "一二"
						: "一二&布布";
			return { kind: "character", value };
		}
		case "leaveStyle":
			return {
				kind: "leaveStyle",
				value: input.value === "walk" ? "walk" : "desk",
			};
		case "yierDirection":
		case "bubuDirection":
			return {
				kind: input.name,
				value: input.value === "right" ? "right" : "left",
			};

		// 進階設定的 Checkbox
		case "alwaysOnTop":
		case "keyProjection":
		case "headRubEnabled":
		case "cheekPinchEnabled":
		case "nightSleep":
		case "huddleEnabled":
		case "tomatoEnabled":
		case "idleEnabled":
		case "musicDance":
		case "edgePeek":
		case "comboCounter":
		case "autostart":
		case "overFullscreen":
			return { kind: input.name, value: input.checked } as PreferenceChange;
	}
}

async function savePreference(change: PreferenceChange): Promise<void> {
	try {
		await tauri?.core.invoke("set_pet_preference", { change });
		status.hidden = true;
	} catch (error) {
		showError("儲存設定失敗。", error);
	}
}

// 綁定基礎範圍條
for (const { kind, input, output } of ranges) {
	let pending: number | undefined;
	let queued = false;
	input.addEventListener("input", () => {
		displayPercentage(input, output);
		pending = input.valueAsNumber;
		if (queued) return;
		queued = true;
		saving = saving.then(async () => {
			while (pending !== undefined) {
				const value = pending;
				pending = undefined;
				await savePreference({ kind, value });
			}
			queued = false;
		});
	});
}

// 綁定時間範圍條
for (const { kind, input, output } of timeRanges) {
	let pending: number | undefined;
	let queued = false;
	input.addEventListener("input", () => {
		displayMinutes(input, output);
		pending = input.valueAsNumber;
		if (queued) return;
		queued = true;
		saving = saving.then(async () => {
			while (pending !== undefined) {
				const value = pending;
				pending = undefined;
				await savePreference({ kind, value });
			}
			queued = false;
		});
	});
}

// 綁定新增的滑桿；小動作最短／最長間隔由後端維持 min ≤ max，儲存後重新讀回
for (const { kind, input, output } of extraRanges) {
	let pending: number | undefined;
	let queued = false;
	input.addEventListener("input", () => {
		displayExtra(input, output);
		pending = input.valueAsNumber;
		if (queued) return;
		queued = true;
		saving = saving.then(async () => {
			while (pending !== undefined) {
				const value = pending;
				pending = undefined;
				await savePreference({ kind, value } as PreferenceChange);
			}
			queued = false;
			if (kind === "shortIdleMinSec" || kind === "shortIdleMaxSec")
				await loadSettings();
		});
	});
}

// 音樂偵測狀態（除錯用）：每 500ms 向後端讀一次
const musicStatus =
	document.querySelector<HTMLParagraphElement>("#music-status")!;
window.setInterval(async () => {
	if (!tauri || document.hidden) return;
	try {
		musicStatus.textContent = await tauri.core.invoke<string>(
			"get_music_status",
		);
	} catch {
		musicStatus.textContent = "音樂偵測狀態：此平台不支援";
	}
}, 500);

form.addEventListener("submit", (event) => event.preventDefault());
form.addEventListener("change", (event) => {
	const change = preferenceFor(event.target);
	if (!change) return;
	saving = saving.then(() => savePreference(change));
});

void loadSettings();

use std::{fs, io, path::PathBuf, sync::Mutex, time::Duration};

#[cfg(any(windows, target_os = "macos"))]
use std::sync::{
    atomic::{AtomicBool, Ordering},
    OnceLock,
};

use serde::{Deserialize, Serialize};
use tauri::{
    async_runtime::{self, JoinHandle},
    App, AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, State, WebviewWindow,
    WebviewWindowBuilder,
};
#[cfg(any(windows, target_os = "macos"))]
use tauri::{
    menu::{MenuBuilder, MenuItem},
    tray::TrayIcon,
};
use tauri_plugin_autostart::ManagerExt;

#[cfg(target_os = "macos")]
use crate::pet_input::macos::{self, InputStatus};

mod bounds;
pub mod debug;
pub mod drag;
mod huddle;

pub use bounds::{enforce_bounds, EdgeState};
use bounds::{keep_above_taskbar, max_window_y};
#[cfg(windows)]
pub use debug::music_settings;
pub use huddle::update_huddle;

const SCALE_RANGE: std::ops::RangeInclusive<u16> = 25..=150;
const OPACITY_RANGE: std::ops::RangeInclusive<u16> = 10..=100;
#[cfg(target_os = "macos")]
const MACOS_SETTINGS_HEIGHT: f64 = 820.0;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
pub enum Character {
    一二,
    布布,
    #[default]
    #[serde(rename = "一二&布布")]
    一二與布布,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    #[default]
    Left,
    Right,
}

/// 下班／切換角色時離場的動畫：蹬桌（原本的下班動畫）或圖集走路。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LeaveStyle {
    #[default]
    Desk,
    Walk,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Preferences {
    character: Character,
    yier_direction: Direction,
    bubu_direction: Direction,
    scale: u16,
    opacity: u16,
    always_on_top: bool,
    key_projection: bool,
    devices_face_pet: bool,
    tomato_enabled: bool,
    tomato_interval: u16,
    idle_enabled: bool,
    idle_interval: u16,
    music_dance: bool,
    edge_peek: bool,
    combo_counter: bool,
    // ===== 可調頻率與互動開關（舊設定檔缺少這些欄位時使用預設值）=====
    short_idle_min_sec: u16,
    short_idle_max_sec: u16,
    short_idle_chance: u16,
    short_idle_cooldown_min: u16,
    deep_sleep_min: u16,
    night_sleep: bool,
    sweat_delay_sec: u16,
    head_rub_enabled: bool,
    cheek_pinch_enabled: bool,
    music_sensitivity: u16,
    huddle_enabled: bool,
    huddle_distance: u16,
    leave_style: LeaveStyle,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            character: Character::一二與布布,
            yier_direction: Direction::Left,
            bubu_direction: Direction::Left,
            scale: 100,
            opacity: 100,
            always_on_top: true,
            key_projection: false,
            devices_face_pet: true,
            tomato_enabled: false,
            tomato_interval: 45,
            idle_enabled: true,
            idle_interval: 5,
            music_dance: false,
            edge_peek: false,
            combo_counter: false,
            short_idle_min_sec: 25,
            short_idle_max_sec: 45,
            short_idle_chance: 35,
            short_idle_cooldown_min: 3,
            deep_sleep_min: 8,
            night_sleep: true,
            sweat_delay_sec: 3,
            head_rub_enabled: true,
            cheek_pinch_enabled: true,
            music_sensitivity: 50,
            huddle_enabled: true,
            huddle_distance: 260,
            leave_style: LeaveStyle::Desk,
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum PreferenceChange {
    Character(Character),
    YierDirection(Direction),
    BubuDirection(Direction),
    Scale(u16),
    Opacity(u16),
    AlwaysOnTop(bool),
    KeyProjection(bool),
    DevicesFacePet(bool),
    Autostart(bool),
    TomatoEnabled(bool),
    TomatoInterval(u16),
    IdleEnabled(bool),
    IdleInterval(u16),
    MusicDance(bool),
    EdgePeek(bool),
    ComboCounter(bool),
    ShortIdleMinSec(u16),
    ShortIdleMaxSec(u16),
    ShortIdleChance(u16),
    ShortIdleCooldownMin(u16),
    DeepSleepMin(u16),
    NightSleep(bool),
    SweatDelaySec(u16),
    HeadRubEnabled(bool),
    CheekPinchEnabled(bool),
    MusicSensitivity(u16),
    HuddleEnabled(bool),
    HuddleDistance(u16),
    LeaveStyle(LeaveStyle),
    #[cfg(target_os = "macos")]
    OverFullscreen(bool),
}

#[derive(Clone, Copy, Deserialize, PartialEq, Serialize)]
struct Position {
    x: i32,
    y: i32,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
struct SavedSettings {
    preferences: Preferences,
    position: Option<Position>,
    position2: Option<Position>,
    #[cfg(target_os = "macos")]
    macos_input_paused: bool,
    #[cfg(target_os = "macos")]
    macos_over_fullscreen: bool,
}

struct SettingsFile {
    path: PathBuf,
    saved: SavedSettings,
    pending_save: Option<JoinHandle<()>>,
}

impl SettingsFile {
    fn load(path: PathBuf) -> Self {
        let mut saved = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|error| {
                eprintln!("failed to read pet settings: {error}");
                SavedSettings::default()
            }),
            Err(error) => {
                if error.kind() != io::ErrorKind::NotFound {
                    eprintln!("failed to open pet settings: {error}");
                }
                SavedSettings::default()
            }
        };
        if !SCALE_RANGE.contains(&saved.preferences.scale) {
            saved.preferences.scale = 100;
        }
        if !OPACITY_RANGE.contains(&saved.preferences.opacity) {
            saved.preferences.opacity = 100;
        }
        Self {
            path,
            saved,
            pending_save: None,
        }
    }

    fn save(&self) -> io::Result<()> {
        if let Some(directory) = self.path.parent() {
            fs::create_dir_all(directory)?;
        }
        let temp = self
            .path
            .with_extension(format!("{}.tmp", std::process::id()));
        fs::write(&temp, serde_json::to_vec(&self.saved)?)?;
        fs::rename(&temp, &self.path)
    }
}

fn character_shows_main(character: Character) -> bool {
    matches!(character, Character::一二 | Character::一二與布布)
}

fn character_shows_main2(character: Character) -> bool {
    matches!(character, Character::布布 | Character::一二與布布)
}

pub struct Desktop {
    file: Mutex<SettingsFile>,
    base_size: LogicalSize<f64>,
    settings_window: Mutex<()>,
    #[cfg(any(windows, target_os = "macos"))]
    visible: AtomicBool,
    #[cfg(any(windows, target_os = "macos"))]
    paused: AtomicBool,
    #[cfg(any(windows, target_os = "macos"))]
    click_through: AtomicBool,
    #[cfg(any(windows, target_os = "macos"))]
    settings_focused: AtomicBool,
    #[cfg(any(windows, target_os = "macos"))]
    tray_items: OnceLock<TrayItems>,
}

impl Desktop {
    fn size(&self, scale: u16) -> LogicalSize<f64> {
        let factor = f64::from(scale) / 100.0;
        LogicalSize::new(
            self.base_size.width * factor,
            self.base_size.height * factor,
        )
    }

    #[cfg(any(windows, target_os = "macos"))]
    pub fn input_enabled(&self) -> bool {
        self.visible.load(Ordering::Relaxed)
            && !self.paused.load(Ordering::Relaxed)
            && !self.settings_focused.load(Ordering::Relaxed)
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    fn input_enabled(&self) -> bool {
        true
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetSettings {
    preferences: Preferences,
    input_enabled: bool,
    autostart: bool,
    #[cfg(windows)]
    game_mode: bool,
    #[cfg(target_os = "macos")]
    macos_input: InputStatus,
    #[cfg(target_os = "macos")]
    over_fullscreen: bool,
}

#[tauri::command]
pub fn get_pet_settings(
    window: WebviewWindow,
    app: AppHandle,
    desktop: State<'_, Desktop>,
) -> PetSettings {
    #[cfg(target_os = "macos")]
    let macos_input = {
        let paused = desktop.file.lock().unwrap().saved.macos_input_paused;
        macos::sync(&app, paused)
    };
    #[cfg(target_os = "macos")]
    let over_fullscreen = desktop.file.lock().unwrap().saved.macos_over_fullscreen;
    let preferences = desktop.file.lock().unwrap().saved.preferences;
    let char_visible = match window.label() {
        "main" => character_shows_main(preferences.character),
        "main2" => character_shows_main2(preferences.character),
        _ => true,
    };
    PetSettings {
        preferences,
        input_enabled: desktop.input_enabled() && char_visible,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        #[cfg(windows)]
        game_mode: crate::game_mode::is_elevated(),
        #[cfg(target_os = "macos")]
        macos_input,
        #[cfg(target_os = "macos")]
        over_fullscreen,
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_macos_input(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    enabled: bool,
) -> Result<InputStatus, String> {
    if window.label() != "settings" {
        return Err("請從桌寵設定調整鍵鼠同步".into());
    }
    let app = window.app_handle();
    let paused = !enabled;
    {
        let mut file = desktop.file.lock().unwrap();
        let previous = file.saved.macos_input_paused;
        if previous != paused {
            file.saved.macos_input_paused = paused;
            if let Err(error) = file.save() {
                file.saved.macos_input_paused = previous;
                return Err(error.to_string());
            }
            if let Some(task) = file.pending_save.take() {
                task.abort();
            }
        }
    }
    if enabled {
        macos::request_permission();
    }
    Ok(macos::sync(app, paused))
}

#[tauri::command]
pub fn set_pet_preference(
    app: AppHandle,
    desktop: State<'_, Desktop>,
    change: PreferenceChange,
) -> Result<(), String> {
    for label in ["main", "main2"] {
        if let Some(window) = app.get_webview_window(label) {
            match change {
                PreferenceChange::Scale(scale) => {
                    if SCALE_RANGE.contains(&scale) {
                        let _ = resize_window(&window, desktop.size(scale));
                    }
                }
                PreferenceChange::AlwaysOnTop(value) => {
                    let _ = window.set_always_on_top(value);
                }
                PreferenceChange::Autostart(enabled) => {
                    let manager = app.autolaunch();
                    let _ = if enabled {
                        manager.enable()
                    } else {
                        manager.disable()
                    };
                }
                #[cfg(target_os = "macos")]
                PreferenceChange::OverFullscreen(enabled) => {
                    let _ = set_over_fullscreen(&app, enabled);
                    if let Some(settings) = app.get_webview_window("settings") {
                        let _ = settings.set_focus();
                    }
                }
                _ => {}
            }
        }
    }

    let mut file = desktop.file.lock().unwrap();
    let old_character = file.saved.preferences.character;
    match change {
        PreferenceChange::Character(value) => file.saved.preferences.character = value,
        PreferenceChange::YierDirection(value) => file.saved.preferences.yier_direction = value,
        PreferenceChange::BubuDirection(value) => file.saved.preferences.bubu_direction = value,
        PreferenceChange::Scale(value) => file.saved.preferences.scale = value,
        PreferenceChange::Opacity(value) => {
            if OPACITY_RANGE.contains(&value) {
                file.saved.preferences.opacity = value;
            }
        }
        PreferenceChange::AlwaysOnTop(value) => file.saved.preferences.always_on_top = value,
        PreferenceChange::KeyProjection(value) => file.saved.preferences.key_projection = value,
        PreferenceChange::DevicesFacePet(value) => file.saved.preferences.devices_face_pet = value,

        PreferenceChange::TomatoEnabled(value) => file.saved.preferences.tomato_enabled = value,
        PreferenceChange::TomatoInterval(value) => file.saved.preferences.tomato_interval = value,
        PreferenceChange::IdleEnabled(value) => file.saved.preferences.idle_enabled = value,
        PreferenceChange::IdleInterval(value) => file.saved.preferences.idle_interval = value,
        PreferenceChange::MusicDance(value) => file.saved.preferences.music_dance = value,
        PreferenceChange::EdgePeek(value) => file.saved.preferences.edge_peek = value,
        PreferenceChange::ComboCounter(value) => file.saved.preferences.combo_counter = value,
        // 以下數值一律限制在合理範圍內；短待機的最短／最長等待時間維持「最短 <= 最長」
        PreferenceChange::ShortIdleMinSec(value) => {
            let preferences = &mut file.saved.preferences;
            preferences.short_idle_min_sec = value.clamp(5, 300);
            preferences.short_idle_max_sec = preferences
                .short_idle_max_sec
                .max(preferences.short_idle_min_sec);
        }
        PreferenceChange::ShortIdleMaxSec(value) => {
            let preferences = &mut file.saved.preferences;
            preferences.short_idle_max_sec = value.clamp(5, 600);
            preferences.short_idle_min_sec = preferences
                .short_idle_min_sec
                .min(preferences.short_idle_max_sec);
        }
        PreferenceChange::ShortIdleChance(value) => {
            file.saved.preferences.short_idle_chance = value.min(100)
        }
        PreferenceChange::ShortIdleCooldownMin(value) => {
            file.saved.preferences.short_idle_cooldown_min = value.min(60)
        }
        PreferenceChange::DeepSleepMin(value) => {
            file.saved.preferences.deep_sleep_min = value.clamp(1, 120)
        }
        PreferenceChange::NightSleep(value) => file.saved.preferences.night_sleep = value,
        PreferenceChange::SweatDelaySec(value) => {
            file.saved.preferences.sweat_delay_sec = value.clamp(1, 10)
        }
        PreferenceChange::HeadRubEnabled(value) => file.saved.preferences.head_rub_enabled = value,
        PreferenceChange::CheekPinchEnabled(value) => {
            file.saved.preferences.cheek_pinch_enabled = value
        }
        PreferenceChange::MusicSensitivity(value) => {
            file.saved.preferences.music_sensitivity = value.clamp(1, 100)
        }
        PreferenceChange::LeaveStyle(value) => file.saved.preferences.leave_style = value,
        PreferenceChange::HuddleEnabled(value) => file.saved.preferences.huddle_enabled = value,
        PreferenceChange::HuddleDistance(value) => {
            file.saved.preferences.huddle_distance = value.clamp(100, 600)
        }

        PreferenceChange::Autostart(_) => unreachable!(),
        #[cfg(target_os = "macos")]
        PreferenceChange::OverFullscreen(value) => file.saved.macos_over_fullscreen = value,
    }
    let preferences = file.saved.preferences;
    let saved = if matches!(
        change,
        PreferenceChange::Scale(_)
            | PreferenceChange::Opacity(_)
            | PreferenceChange::TomatoInterval(_)
            | PreferenceChange::IdleInterval(_)
            | PreferenceChange::ShortIdleMinSec(_)
            | PreferenceChange::ShortIdleMaxSec(_)
            | PreferenceChange::ShortIdleChance(_)
            | PreferenceChange::ShortIdleCooldownMin(_)
            | PreferenceChange::DeepSleepMin(_)
            | PreferenceChange::SweatDelaySec(_)
            | PreferenceChange::MusicSensitivity(_)
            | PreferenceChange::HuddleDistance(_)
    ) {
        schedule_settings_save(&app, &mut file);
        Ok(())
    } else {
        if let Some(task) = file.pending_save.take() {
            task.abort();
        }
        file.save()
    };
    drop(file);

    if let PreferenceChange::Character(new_character) = change {
        switch_character(&app, old_character, new_character).map_err(|error| error.to_string())?;
    }
    update_huddle(&app);

    for label in ["main", "main2"] {
        let _ = app.emit_to(label, "pet-preferences", preferences);
    }
    saved.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn open_pet_settings(app: AppHandle) -> Result<(), String> {
    async_runtime::spawn_blocking(move || show_settings(&app))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())
}

fn show_settings(app: &AppHandle) -> tauri::Result<()> {
    let desktop = app.state::<Desktop>();
    let _opening = desktop.settings_window.lock().unwrap();
    if let Some(window) = app.get_webview_window("settings") {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }

    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "settings")
        .expect("desktop settings window is configured");
    let builder = WebviewWindowBuilder::from_config(app, config)?;
    #[cfg(windows)]
    let builder = builder.additional_browser_args(WEBVIEW_BROWSER_ARGS);
    #[cfg(target_os = "macos")]
    let builder = builder.inner_size(config.width, MACOS_SETTINGS_HEIGHT);
    #[cfg(windows)]
    let builder = {
        let tray = app
            .tray_by_id("pet-tray")
            .expect("Windows tray is configured");
        builder.owner_raw(tray_owner(&tray)?)
    };
    let window = builder.build()?;
    window.show()?;
    window.set_focus()
}

#[cfg(windows)]
fn tray_owner(tray: &TrayIcon) -> tauri::Result<windows::Win32::Foundation::HWND> {
    let owner = tray.with_inner_tray_icon(|icon| icon.window_handle() as usize)?;
    Ok(windows::Win32::Foundation::HWND(owner as *mut _))
}

#[cfg(target_os = "macos")]
fn set_over_fullscreen(app: &AppHandle, enabled: bool) -> tauri::Result<()> {
    app.set_activation_policy(if enabled {
        tauri::ActivationPolicy::Accessory
    } else {
        tauri::ActivationPolicy::Regular
    })?;
    for label in ["main", "main2", "pet-menu"] {
        if let Some(window) = app.get_webview_window(label) {
            crate::dock_menu::set_overlay(&window, enabled)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn with_launch_policy(mut app: App) -> App {
    let over_fullscreen = app.path().app_config_dir().is_ok_and(|directory| {
        SettingsFile::load(directory.join("desktop.json"))
            .saved
            .macos_over_fullscreen
    });
    if over_fullscreen {
        app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
    app
}

#[cfg(any(windows, target_os = "macos"))]
pub fn set_settings_focus(app: &AppHandle, focused: bool) {
    let desktop = app.state::<Desktop>();
    if desktop.settings_focused.swap(focused, Ordering::Relaxed) != focused {
        let character = desktop.file.lock().unwrap().saved.preferences.character;
        let base_input = desktop.input_enabled();
        let _ = app.emit_to(
            "main",
            "pet-input-enabled",
            base_input && character_shows_main(character),
        );
        let _ = app.emit_to(
            "main2",
            "pet-input-enabled",
            base_input && character_shows_main2(character),
        );
    }
}

/// 切換角色：要離開的那隻先播「跑走（下班）」動畫，播完才隱藏；新出現的那隻播進場動畫。
fn switch_character(app: &AppHandle, old: Character, new: Character) -> tauri::Result<()> {
    let pairs = [
        ("main", character_shows_main(old), character_shows_main(new)),
        (
            "main2",
            character_shows_main2(old),
            character_shows_main2(new),
        ),
    ];
    let leaving: Vec<&'static str> = pairs
        .iter()
        .filter(|(_, was, now)| *was && !*now)
        .map(|(label, _, _)| *label)
        .collect();

    // 要（繼續）顯示的視窗：取消可能殘留的下班狀態；原本沒顯示的播進場動畫
    for (label, was, now) in pairs {
        if now {
            let _ = app.emit_to(label, "pet-exit-reset", ());
            if !was {
                let _ = app.emit_to(label, "pet-enter", ());
            }
        }
    }

    sync_pet_windows_keeping(app, &leaving)?;

    for label in leaving {
        let _ = app.emit_to(label, "pet-exit", ());
        let handle = app.clone();
        async_runtime::spawn(async move {
            // 下班動畫約 2.7 秒；結束後依「目前」的角色設定隱藏（期間若又切回來就不會隱藏）
            tokio::time::sleep(Duration::from_millis(2850)).await;
            let _ = sync_pet_windows(&handle);
            let _ = handle.emit_to(label, "pet-exit-reset", ());
        });
    }
    Ok(())
}

fn sync_pet_windows(app: &AppHandle) -> tauri::Result<()> {
    sync_pet_windows_keeping(app, &[])
}

/// 同步兩個桌寵視窗的顯示／隱藏；`keep` 內的視窗即使不該顯示也暫時保留（用於播離場動畫）。
fn sync_pet_windows_keeping(app: &AppHandle, keep: &[&str]) -> tauri::Result<()> {
    let desktop = app.state::<Desktop>();
    let character = desktop.file.lock().unwrap().saved.preferences.character;
    #[cfg(any(windows, target_os = "macos"))]
    let base_visible = desktop.visible.load(Ordering::Relaxed);
    #[cfg(not(any(windows, target_os = "macos")))]
    let base_visible = true;
    let base_input = desktop.input_enabled();

    let targets = [
        (
            "main",
            base_visible && (character_shows_main(character) || keep.contains(&"main")),
        ),
        (
            "main2",
            base_visible && (character_shows_main2(character) || keep.contains(&"main2")),
        ),
    ];

    for (label, should_show) in targets {
        if let Some(window) = app.get_webview_window(label) {
            if should_show {
                window.show()?;
            } else {
                window.hide()?;
            }
            let _ = app.emit_to(label, "pet-input-enabled", should_show && base_input);
        }
    }
    #[cfg(any(windows, target_os = "macos"))]
    if let Some(items) = desktop.tray_items.get() {
        items.visibility.set_text(if base_visible {
            "隱藏桌寵"
        } else {
            "顯示桌寵"
        })?;
    }
    Ok(())
}

pub fn setup(app: &mut App) -> Result<(), Box<dyn std::error::Error>> {
    let config_main = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .expect("desktop pet window is configured")
        .clone();

    let file = SettingsFile::load(app.path().app_config_dir()?.join("desktop.json"));
    let initial = file.saved.preferences;
    let position = file.saved.position;
    let position2 = file.saved.position2;

    #[cfg(target_os = "macos")]
    let macos_input_paused = file.saved.macos_input_paused;
    #[cfg(target_os = "macos")]
    let macos_over_fullscreen = file.saved.macos_over_fullscreen;

    app.manage(Desktop {
        file: Mutex::new(file),
        base_size: LogicalSize::new(config_main.width, config_main.height),
        settings_window: Mutex::new(()),
        #[cfg(any(windows, target_os = "macos"))]
        visible: AtomicBool::new(true),
        #[cfg(any(windows, target_os = "macos"))]
        paused: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos"))]
        click_through: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos"))]
        settings_focused: AtomicBool::new(false),
        #[cfg(any(windows, target_os = "macos"))]
        tray_items: OnceLock::new(),
    });

    let size = app.state::<Desktop>().size(initial.scale);

    #[cfg(windows)]
    let tray = app
        .tray_by_id("pet-tray")
        .expect("Windows tray is configured");

    let window_specs = [("main", position, 1), ("main2", position2, 0)];

    for (label, saved_pos, offset_index) in window_specs {
        let mut config = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == label)
            .unwrap()
            .clone();
        config.width = size.width;
        config.height = size.height;
        config.always_on_top = initial.always_on_top;
        config.visible = false;

        let builder = WebviewWindowBuilder::from_config(app, &config)?;
        #[cfg(windows)]
        let builder = builder.additional_browser_args(WEBVIEW_BROWSER_ARGS);
        #[cfg(target_os = "macos")]
        let builder = builder.visible_on_all_workspaces(true);
        #[cfg(windows)]
        let builder = builder.owner_raw(tray_owner(&tray)?);

        let window = builder.build()?;

        #[cfg(windows)]
        if let Ok(hwnd) = window.hwnd() {
            use windows::Win32::Graphics::Dwm::{
                DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_COLOR_NONE,
            };
            let color = DWMWA_COLOR_NONE;
            let _ = unsafe {
                DwmSetWindowAttribute(
                    hwnd,
                    DWMWA_BORDER_COLOR,
                    std::ptr::from_ref(&color).cast(),
                    std::mem::size_of_val(&color) as u32,
                )
            };
        }

        let result = match saved_pos {
            Some(pos) if position_is_reachable(&window, pos, size) => {
                window.set_position(PhysicalPosition::new(pos.x, pos.y))
            }
            _ => reset_position_with_offset(&window, size, offset_index),
        };

        if let Err(error) = result {
            eprintln!("failed to restore pet position: {error}");
        }
        keep_above_taskbar(&window);

        if let Ok(pos) = window.outer_position() {
            remember_position(app.handle(), label, pos);
        }
    }

    #[cfg(windows)]
    setup_tray(app, &tray)?;
    #[cfg(target_os = "macos")]
    if let Some(tray) = app.tray_by_id("pet-tray") {
        setup_tray(app, &tray)?;
    }

    #[cfg(any(windows, target_os = "macos"))]
    {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|w| w.label == "pet-menu")
            .unwrap()
            .clone();
        let builder = WebviewWindowBuilder::from_config(app, &config)?;
        #[cfg(windows)]
        let builder = builder.additional_browser_args(WEBVIEW_BROWSER_ARGS);
        #[cfg(windows)]
        let builder = {
            if let Some(main_win) = app.get_webview_window("main") {
                builder.owner(&main_win)?
            } else {
                builder
            }
        };
        #[cfg(target_os = "macos")]
        let builder = builder.visible_on_all_workspaces(true);
        builder.build()?;
    }

    #[cfg(target_os = "macos")]
    if macos_over_fullscreen {
        set_over_fullscreen(app.handle(), true)?;
    }
    #[cfg(target_os = "macos")]
    crate::dock_menu::install(app.handle());

    sync_pet_windows(app.handle())?;

    #[cfg(windows)]
    match crate::pet_input::PetInput::start(app.handle().clone()) {
        Ok(input) => {
            app.manage(input);
        }
        Err(error) => eprintln!("failed to start Windows background input: {error}"),
    }
    #[cfg(windows)]
    crate::music::start(app.handle().clone());
    #[cfg(target_os = "macos")]
    macos::sync(app.handle(), macos_input_paused);

    Ok(())
}

/// WebView2 啟動參數：關閉「視窗被遮蔽就停止繪製／節流」的行為。
/// 桌寵被拖到工作列下方、部分移出螢幕時，Chromium 會判定視窗被遮蔽而停止繪製與節流計時器，
/// 畫面就會停在最後一幀（探頭動畫不會播、狀態也不會更新）。
/// 同一個 WebView2 環境的所有視窗參數必須一致，因此三個視窗都要套用同一組。
#[cfg(windows)]
const WEBVIEW_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
--disable-backgrounding-occluded-windows \
--disable-renderer-backgrounding \
--disable-background-timer-throttling";

fn position_is_reachable(
    window: &WebviewWindow,
    position: Position,
    size: LogicalSize<f64>,
) -> bool {
    window.available_monitors().is_ok_and(|monitors| {
        monitors.iter().any(|monitor| {
            let area = monitor.work_area();
            let size = size.to_physical::<i32>(monitor.scale_factor());
            let margin = (50.0 * monitor.scale_factor()).round() as i32;
            let visible_width = position
                .x
                .saturating_add(size.width)
                .min(area.position.x + area.size.width as i32)
                .saturating_sub(position.x.max(area.position.x));
            let visible_height = position
                .y
                .saturating_add(size.height)
                .min(area.position.y + area.size.height as i32)
                .saturating_sub(position.y.max(area.position.y));
            visible_width >= margin && visible_height >= margin
        })
    })
}

fn reset_position_with_offset(
    window: &WebviewWindow,
    size: LogicalSize<f64>,
    index: i32,
) -> tauri::Result<()> {
    let monitor = window
        .primary_monitor()?
        .or_else(|| window.current_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let mut pos = bottom_right(&monitor, size);
        pos.x -= index * (size.to_physical::<i32>(monitor.scale_factor()).width + 20);
        window.set_position(pos)?;
    }
    Ok(())
}

fn resize_window(window: &WebviewWindow, size: LogicalSize<f64>) -> tauri::Result<()> {
    window.set_size(size)?;
    if let (Ok(Some(monitor)), Ok(position)) = (window.current_monitor(), window.outer_position()) {
        let area = monitor.work_area();
        let size = size.to_physical::<i32>(monitor.scale_factor());
        let target = PhysicalPosition::new(
            position.x.clamp(
                area.position.x,
                area.position.x + (area.size.width as i32 - size.width).max(0),
            ),
            position.y.clamp(
                area.position.y,
                max_window_y(area.position.y, area.size.height, size.height as u32)
                    .max(area.position.y),
            ),
        );
        if target != position {
            if let Err(error) = window.set_position(target) {
                eprintln!("failed to keep resized pet on screen: {error}");
            }
        }
    }
    Ok(())
}

fn bottom_right(monitor: &Monitor, size: LogicalSize<f64>) -> PhysicalPosition<i32> {
    let area = monitor.work_area();
    let size = size.to_physical::<i32>(monitor.scale_factor());
    let margin = (16.0 * monitor.scale_factor()).round() as i32;
    PhysicalPosition::new(
        area.position.x + (area.size.width as i32 - size.width - margin).max(0),
        area.position.y + (area.size.height as i32 - size.height - margin).max(0),
    )
}

pub fn remember_position(app: &AppHandle, label: &str, at: PhysicalPosition<i32>) {
    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let mut file = desktop.file.lock().unwrap();
    let position = Position { x: at.x, y: at.y };
    let slot = if label == "main2" {
        &mut file.saved.position2
    } else {
        &mut file.saved.position
    };
    if *slot == Some(position) {
        return;
    }
    *slot = Some(position);
    schedule_settings_save(app, &mut file);
}

fn schedule_settings_save(app: &AppHandle, file: &mut SettingsFile) {
    if let Some(task) = file.pending_save.take() {
        task.abort();
    }
    let app = app.clone();
    file.pending_save = Some(async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        flush_settings(&app);
    }));
}

#[cfg(target_os = "macos")]
pub fn pet_needs_recovery(app: &AppHandle) -> bool {
    app.try_state::<Desktop>().is_some_and(|desktop| {
        !desktop.visible.load(Ordering::Relaxed) || desktop.click_through.load(Ordering::Relaxed)
    })
}

pub fn focus_existing(app: &AppHandle) {
    #[cfg(any(windows, target_os = "macos"))]
    if let Some(desktop) = app.try_state::<Desktop>() {
        #[cfg(target_os = "macos")]
        if desktop.click_through.load(Ordering::Relaxed) {
            let _ = run_menu_action(app, MenuAction::DisablePassThrough);
        }
        desktop.visible.store(true, Ordering::Relaxed);
    }
    let _ = sync_pet_windows(app);
    let character = app
        .try_state::<Desktop>()
        .map(|d| d.file.lock().unwrap().saved.preferences.character)
        .unwrap_or_default();
    for (label, active) in [
        ("main", character_shows_main(character)),
        ("main2", character_shows_main2(character)),
    ] {
        if active {
            if let Some(window) = app.get_webview_window(label) {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }
    }
}

pub fn flush_settings(app: &AppHandle) {
    if let Some(desktop) = app.try_state::<Desktop>() {
        let mut file = desktop.file.lock().unwrap();
        if file.pending_save.take().is_some() {
            if let Err(error) = file.save() {
                eprintln!("failed to save pet settings: {error}");
            }
        }
    }
}

#[cfg(any(windows, target_os = "macos"))]
struct TrayItems {
    visibility: MenuItem<tauri::Wry>,
    pause: MenuItem<tauri::Wry>,
    click_through: MenuItem<tauri::Wry>,
}

#[cfg(any(windows, target_os = "macos"))]
fn setup_tray(app: &App, tray: &TrayIcon) -> tauri::Result<()> {
    let item = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let items = TrayItems {
        visibility: item("visibility", "隱藏桌寵")?,
        pause: item("pause-input", "暫停鍵鼠回應")?,
        click_through: item("click-through", "開啟滑鼠穿透")?,
    };
    let menu = MenuBuilder::new(app)
        .text("settings", "設定…")
        .separator()
        .items(&[&items.visibility, &items.pause, &items.click_through])
        .text("reset-position", "重設位置")
        .separator()
        .text("quit", "結束")
        .build()?;
    tray.set_menu(Some(menu))?;
    let _ = app.state::<Desktop>().tray_items.set(items);
    tray.on_menu_event(|app, event| {
        let desktop = app.state::<Desktop>();
        let action = match event.id().as_ref() {
            "settings" => MenuAction::Settings,
            "visibility" if desktop.visible.load(Ordering::Relaxed) => MenuAction::Hide,
            "visibility" => MenuAction::Show,
            "pause-input" if desktop.paused.load(Ordering::Relaxed) => MenuAction::Resume,
            "pause-input" => MenuAction::Pause,
            "click-through" if desktop.click_through.load(Ordering::Relaxed) => {
                MenuAction::DisablePassThrough
            }
            "click-through" => MenuAction::EnablePassThrough,
            "reset-position" => MenuAction::Reset,
            "quit" => MenuAction::Quit,
            _ => return,
        };
        if let Err(error) = run_menu_action(app, action) {
            eprintln!("failed to apply tray action: {error}");
        }
    });
    Ok(())
}

#[cfg(any(windows, target_os = "macos"))]
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MenuAction {
    Settings,
    Hide,
    Show,
    Pause,
    Resume,
    EnablePassThrough,
    DisablePassThrough,
    Reset,
    Quit,
}

#[cfg(any(windows, target_os = "macos"))]
pub fn run_menu_action(app: &AppHandle, action: MenuAction) -> Result<(), String> {
    let desktop = app.state::<Desktop>();
    if matches!(action, MenuAction::Quit) {
        static EXITING: AtomicBool = AtomicBool::new(false);
        if !EXITING.swap(true, Ordering::Relaxed) {
            let character = desktop.file.lock().unwrap().saved.preferences.character;
            for (label, active) in [
                ("main", character_shows_main(character)),
                ("main2", character_shows_main2(character)),
            ] {
                if active {
                    if let Some(window) = app.get_webview_window(label) {
                        let _ = window.show();
                        let _ = app.emit_to(label, "pet-exit", ());
                    }
                }
            }
            let handle = app.clone();
            async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(2850)).await;
                handle.exit(0);
            });
        }
        return Ok(());
    }
    let apply = || -> tauri::Result<()> {
        match action {
            MenuAction::Settings => {
                let app = app.clone();
                async_runtime::spawn(async move {
                    if let Err(error) = open_pet_settings(app).await {
                        eprintln!("打開設定失敗: {error}");
                    }
                });
            }
            MenuAction::Hide | MenuAction::Show => {
                let visible = matches!(action, MenuAction::Show);
                desktop.visible.store(visible, Ordering::Relaxed);
                sync_pet_windows(app)?;
            }
            MenuAction::Pause | MenuAction::Resume => {
                let paused = matches!(action, MenuAction::Pause);
                desktop.paused.store(paused, Ordering::Relaxed);
                let character = desktop.file.lock().unwrap().saved.preferences.character;
                let base_input = desktop.input_enabled();
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.emit(
                        "pet-input-enabled",
                        base_input && character_shows_main(character),
                    );
                }
                if let Some(window) = app.get_webview_window("main2") {
                    let _ = window.emit(
                        "pet-input-enabled",
                        base_input && character_shows_main2(character),
                    );
                }
                #[cfg(any(windows, target_os = "macos"))]
                if let Some(items) = desktop.tray_items.get() {
                    items.pause.set_text(if paused {
                        "恢復鍵鼠回應"
                    } else {
                        "暫停鍵鼠回應"
                    })?;
                }
            }
            MenuAction::EnablePassThrough | MenuAction::DisablePassThrough => {
                let enabled = matches!(action, MenuAction::EnablePassThrough);
                desktop.click_through.store(enabled, Ordering::Relaxed);
                for label in ["main", "main2"] {
                    if let Some(window) = app.get_webview_window(label) {
                        window.set_ignore_cursor_events(enabled)?;
                    }
                }
                #[cfg(any(windows, target_os = "macos"))]
                if let Some(items) = desktop.tray_items.get() {
                    items.click_through.set_text(if enabled {
                        "關閉滑鼠穿透"
                    } else {
                        "開啟滑鼠穿透"
                    })?;
                }
            }
            MenuAction::Reset => {
                let scale = desktop.file.lock().unwrap().saved.preferences.scale;
                let size = desktop.size(scale);
                for (label, offset_index) in [("main", 1), ("main2", 0)] {
                    if let Some(window) = app.get_webview_window(label) {
                        reset_position_with_offset(&window, size, offset_index)?;
                    }
                }
                desktop.visible.store(true, Ordering::Relaxed);
                sync_pet_windows(app)?;
            }
            MenuAction::Quit => unreachable!(),
        }
        Ok(())
    };
    apply().map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "macos"))]
#[tauri::command]
pub fn open_pet_menu(window: WebviewWindow, x: f64, y: f64) -> Result<(), String> {
    if window.label() != "main" && window.label() != "main2" {
        return Err("請從桌寵打開選單".into());
    }
    let menu = window
        .get_webview_window("pet-menu")
        .ok_or("找不到桌寵選單")?;
    let place = || -> tauri::Result<()> {
        use tauri::LogicalPosition;
        let scale = window.scale_factor()?;
        let origin = window.inner_position()?.to_logical::<f64>(scale);
        let anchor = LogicalPosition::new(origin.x + x, origin.y + y);

        #[cfg(windows)]
        let point = anchor.to_physical::<f64>(scale);
        #[cfg(target_os = "macos")]
        let point = anchor;

        let mut left = point.x;
        let mut top = point.y;
        if let Some(monitor) = window
            .monitor_from_point(left, top)?
            .or(window.current_monitor()?)
        {
            let config = window
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "pet-menu")
                .unwrap()
                .clone();
            let area = monitor.work_area();
            let dpi = monitor.scale_factor();
            #[cfg(windows)]
            let (start, span, size) = (
                area.position.cast::<f64>(),
                area.size.cast::<f64>(),
                LogicalSize::new(config.width, config.height).to_physical::<f64>(dpi),
            );
            #[cfg(target_os = "macos")]
            let (start, span, size) = (
                area.position.to_logical::<f64>(dpi),
                area.size.to_logical::<f64>(dpi),
                LogicalSize::new(config.width, config.height),
            );
            left = fit_menu_axis(left, size.width, start.x, span.width);
            top = fit_menu_axis(top, size.height, start.y, span.height);
        }
        #[cfg(windows)]
        menu.set_position(PhysicalPosition::new(
            left.round() as i32,
            top.round() as i32,
        ))?;
        #[cfg(target_os = "macos")]
        menu.set_position(LogicalPosition::new(left, top))?;
        menu.show()?;
        menu.set_focus()
    };
    place().map_err(|e| e.to_string())
}

#[cfg(any(windows, target_os = "macos"))]
fn fit_menu_axis(anchor: f64, size: f64, start: f64, span: f64) -> f64 {
    let end = start + span;
    let origin = if anchor + size > end {
        anchor - size
    } else {
        anchor
    };
    origin.clamp(start, (end - size).max(start))
}

#[cfg(not(any(windows, target_os = "macos")))]
#[tauri::command]
pub async fn open_pet_menu(app: AppHandle) -> Result<(), String> {
    open_pet_settings(app).await
}

#[cfg(any(windows, target_os = "macos"))]
#[tauri::command]
pub fn pet_menu_paused(desktop: State<'_, Desktop>) -> bool {
    desktop.paused.load(Ordering::Relaxed)
}

#[cfg(any(windows, target_os = "macos"))]
#[tauri::command]
pub fn close_pet_menu(window: WebviewWindow, action: Option<MenuAction>) -> Result<(), String> {
    if window.label() != "pet-menu" {
        return Err("請從桌寵選單操作".into());
    }
    window.hide().map_err(|e| e.to_string())?;
    if let Some(action) = action {
        run_menu_action(window.app_handle(), action)?;
    }
    Ok(())
}

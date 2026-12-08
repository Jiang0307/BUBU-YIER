//! 系統音訊偵測（Windows）：讀取預設播放裝置的峰值表（WASAPI `IAudioMeterInformation`），
//! 不需要麥克風權限，也不會錄音；只讀「目前輸出到喇叭的音量峰值」。
//! 峰值交給 [`crate::beat::BeatDetector`] 判斷是否有音樂與節拍，再以 `pet-music` 事件通知兩隻小熊。
//!
//! 優先使用 WASAPI loopback 擷取聲音（[`crate::loopback`]），以頻譜分析（[`crate::tempo`]）
//! 追蹤速度與拍點，比單看音量峰值準得多；loopback 開不起來時退回峰值偵測。

use std::{
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use windows::Win32::{
    Media::Audio::{
        eMultimedia, eRender, Endpoints::IAudioMeterInformation, IMMDeviceEnumerator,
        MMDeviceEnumerator,
    },
    System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED},
};

use crate::{
    beat::{with_status, BeatDetector},
    desktop,
    loopback::Loopback,
    tempo::TempoTracker,
};

const TICK: Duration = Duration::from_millis(20);
/// 偵測關閉時的輪詢間隔。
const IDLE_TICK: Duration = Duration::from_millis(500);
/// 沒有裝置或讀取失敗時的重試間隔。
const RETRY: Duration = Duration::from_secs(3);
/// 定期重新取得預設裝置，使用者切換耳機／喇叭後才會跟著換。
const REOPEN_EVERY: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Serialize)]
struct MusicEvent {
    active: bool,
    level: f32,
    beat: bool,
    /// 追蹤到的速度（BPM），0 表示尚未可靠。
    bpm: f32,
}

fn open_meter() -> windows::core::Result<IAudioMeterInformation> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        device.Activate::<IAudioMeterInformation>(CLSCTX_ALL, None)
    }
}

fn emit(app: &AppHandle, event: MusicEvent) {
    let _ = app.emit_to("main", "pet-music", event);
    let _ = app.emit_to("main2", "pet-music", event);
}

pub fn start(app: AppHandle) {
    let spawned = thread::Builder::new()
        .name("pet-music".into())
        .spawn(move || run(app));
    if let Err(error) = spawned {
        eprintln!("failed to start music detection: {error}");
    }
}

fn run(app: AppHandle) {
    // 這條執行緒自己的 COM 環境（MTA）；失敗（例如已初始化成別種模式）仍可嘗試繼續。
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };

    let mut detector = BeatDetector::default();
    let mut loopback: Option<Loopback> = None;
    let mut tempo: Option<TempoTracker> = None;
    let mut loopback_failures = 0u32;
    let mut loopback_retry_at = Instant::now();
    let mut loopback_opened_at = Instant::now();
    let mut last_data_at = Instant::now();
    let mut samples: Vec<f32> = Vec::new();
    let mut meter: Option<IAudioMeterInformation> = None;
    let mut opened_at = Instant::now();
    let mut last = Instant::now();
    let mut was_active = false;
    let mut quiet_ticks = 0u32;
    let mut beats = 0u64;
    let mut emitted = 0u64;
    let mut peak_max = 0f32;
    let mut peak_max_at = Instant::now();

    loop {
        let (enabled, sensitivity) = desktop::music_settings(&app);
        if !enabled {
            if was_active {
                emit(
                    &app,
                    MusicEvent {
                        active: false,
                        level: 0.0,
                        beat: false,
                        bpm: 0.0,
                    },
                );
                was_active = false;
            }
            meter = None;
            loopback = None;
            tempo = None;
            detector.reset();
            with_status(|st| {
                st.backend = "已關閉（音樂節拍律動未開啟）".into();
                st.active = false;
                st.peak = 0.0;
            });
            thread::sleep(IDLE_TICK);
            last = Instant::now();
            continue;
        }

        if meter.is_none() || opened_at.elapsed() >= REOPEN_EVERY {
            match open_meter() {
                Ok(new_meter) => {
                    if meter.is_none() {
                        eprintln!("[music] 已連接預設播放裝置的音量表");
                    }
                    meter = Some(new_meter);
                    opened_at = Instant::now();
                    with_status(|st| st.backend = "已連接預設播放裝置".into());
                }
                Err(error) => {
                    eprintln!("[music] 開啟音量表失敗：{error}");
                    with_status(|st| st.backend = format!("開啟失敗：{error}"));
                    // 沒有播放裝置：保留舊的 meter（若有）或稍後再試
                    if meter.is_none() {
                        thread::sleep(RETRY);
                        last = Instant::now();
                        continue;
                    }
                    opened_at = Instant::now();
                }
            }
        }

        let peak = match meter.as_ref().map(|m| unsafe { m.GetPeakValue() }) {
            Some(Ok(value)) => value,
            _ => {
                // 裝置被拔除或切換：丟掉舊 meter，下一輪重新取得
                eprintln!("[music] 讀取峰值失敗，重新連接裝置");
                with_status(|st| st.backend = "讀取失敗，重新連接中".into());
                meter = None;
                0.0
            }
        };

        let now = Instant::now();
        let dt = now.duration_since(last).as_millis().clamp(1, 200) as u32;
        last = now;
        let mut out = detector.update(peak, dt, sensitivity);

        // 優先用 loopback 擷取的聲音做頻譜分析；失敗就沿用上面的峰值偵測結果
        if loopback.is_none() && now >= loopback_retry_at {
            match Loopback::open() {
                Ok(opened) => {
                    eprintln!(
                        "[music] 已啟用 loopback 頻譜分析（{} Hz）",
                        opened.sample_rate
                    );
                    tempo = Some(TempoTracker::new(opened.sample_rate));
                    loopback = Some(opened);
                    loopback_failures = 0;
                    loopback_opened_at = now;
                    last_data_at = now;
                }
                Err(error) => {
                    loopback_failures += 1;
                    eprintln!("[music] loopback 開啟失敗（改用峰值偵測）：{error}");
                    // 失敗越多次，重試間隔越長（最多 30 秒）
                    loopback_retry_at =
                        now + Duration::from_secs(u64::from(loopback_failures.min(6)) * 5);
                }
            }
        }
        let mut spectral = false;
        if let (Some(lb), Some(tracker)) = (loopback.as_mut(), tempo.as_mut()) {
            samples.clear();
            match lb.read(&mut samples) {
                Ok(()) => {
                    if !samples.is_empty() {
                        last_data_at = now;
                    } else if now.duration_since(last_data_at) >= Duration::from_millis(200) {
                        // loopback 在靜音時不會有封包：超過 200ms 都沒資料，就補上這段時間的靜音，
                        // 讓「音樂停了」能被判斷（短暫沒封包不補，避免打亂正在播放的音訊時間軸）
                        let silent = (lb.sample_rate as u64 * u64::from(dt) / 1000) as usize;
                        samples.resize(silent, 0.0);
                    }
                    out = tracker.process(&samples, sensitivity);
                    spectral = true;
                }
                Err(error) => {
                    // 裝置被切換或拔除：丟掉，稍後重新開啟
                    eprintln!("[music] loopback 讀取失敗，重新連接：{error}");
                    loopback = None;
                    tempo = None;
                    loopback_retry_at = now + Duration::from_secs(1);
                }
            }
        }
        // 定期重新取得預設裝置（切換耳機／喇叭）：到時間就丟掉 loopback，下一輪重開
        if loopback.is_some() && loopback_opened_at.elapsed() >= REOPEN_EVERY * 6 {
            loopback = None;
            tempo = None;
            loopback_retry_at = now;
        }
        with_status(|st| {
            st.backend = if spectral {
                "loopback 頻譜分析".into()
            } else {
                "音量峰值（loopback 不可用）".into()
            };
        });
        if now.duration_since(peak_max_at) >= Duration::from_secs(1) {
            peak_max = 0.0;
            peak_max_at = now;
        }
        peak_max = peak_max.max(peak);
        if out.beat {
            beats += 1;
        }
        with_status(|st| {
            st.peak = peak;
            st.peak_max = peak_max;
            st.active = out.active;
            st.beats = beats;
            st.bpm = out.bpm;
            st.emitted = emitted;
        });

        if out.active {
            quiet_ticks += 1;
            // 節拍立刻送；沒有節拍時約每 60ms 送一次音量更新
            if out.beat || quiet_ticks >= 3 {
                quiet_ticks = 0;
                emitted += 1;
                emit(
                    &app,
                    MusicEvent {
                        active: true,
                        level: out.level,
                        beat: out.beat,
                        bpm: out.bpm,
                    },
                );
            }
            was_active = true;
        } else if was_active {
            was_active = false;
            emit(
                &app,
                MusicEvent {
                    active: false,
                    level: 0.0,
                    beat: false,
                    bpm: 0.0,
                },
            );
        }

        thread::sleep(TICK);
    }
}

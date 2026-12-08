//! 以音訊內容（頻譜）追蹤節拍與速度（純演算法，不依賴任何平台 API，方便單元測試）。
//!
//! 流程：單聲道取樣 → 每 512 個取樣做一次 2048 點 FFT → 取低／中／高頻帶的對數能量，
//! 只看「突然增加」的部分（頻譜流量）當作鼓點強度 → 對鼓點強度做自相關估計速度
//! （同時參考 2 倍、3 倍週期以避免半速／倍速誤判）→ 在一個週期內找出最吻合的相位，
//! 之後以規律的節奏表送出節拍。可信度不足時退回「鼓點強度尖峰」直接當節拍。

use crate::beat::Output;
use realfft::{num_complex::Complex, RealFftPlanner, RealToComplex};
use std::collections::VecDeque;
use std::sync::Arc;

const FRAME: usize = 2048;
const HOP: usize = 512;

/// 速度範圍（折疊到 60–180 BPM）。
const MIN_BPM: f32 = 60.0;
const MAX_BPM: f32 = 180.0;
/// 自相關使用的歷史長度與權重半衰期（秒）：越新的鼓點越重要，換速度時能快速跟上。
const HISTORY_SEC: f32 = 8.0;
const HALF_LIFE_SEC: f32 = 3.0;
/// 多久重新估計一次速度（秒）。
const ESTIMATE_EVERY_SEC: f32 = 0.25;
/// 至少累積這麼久的資料才開始估計速度（秒）。
const MIN_HISTORY_SEC: f32 = 2.5;
/// 速度估計的最低可信度（最佳週期的分數 / 所有週期的平均分數）。
const MIN_CONFIDENCE: f32 = 1.8;
/// 靜音判定：低於此 RMS 視為沒聲音；持續這麼久才判定音樂停了。
const SILENCE_RMS: f32 = 0.0004;
const QUIET_GRACE_SEC: f32 = 1.2;
/// 退回模式下兩次節拍的最短間隔。
const MIN_BEAT_GAP_SEC: f32 = 0.26;
/// 退回模式下，太久沒有節拍就補一個（約 85 BPM）。
const FALLBACK_BEAT_SEC: f32 = 0.7;

pub struct TempoTracker {
    sample_rate: f32,
    frame_sec: f32,
    fft: Arc<dyn RealToComplex<f32>>,
    window: Vec<f32>,
    samples: VecDeque<f32>,
    fft_in: Vec<f32>,
    fft_out: Vec<Complex<f32>>,
    prev_bands: [f32; 3],
    /// 鼓點強度歷史（每個 HOP 一格）。
    flux: VecDeque<f32>,
    /// 已處理的格數（時間軸）。
    frame_index: u64,
    frames_since_estimate: u32,
    /// 目前鎖定的週期（單位：格，可為小數）。
    period_frames: Option<f32>,
    /// 下一個預定節拍的時間（格）。
    next_beat: f64,
    // 退回模式
    flux_mean: f32,
    was_above: bool,
    last_beat_frame: u64,
    // 音量
    rms_smooth: f32,
    quiet_sec: f32,
    last_bpm: f32,
}

impl TempoTracker {
    pub fn new(sample_rate: u32) -> Self {
        let sr = sample_rate.max(8_000) as f32;
        let fft = RealFftPlanner::<f32>::new().plan_fft_forward(FRAME);
        let window = (0..FRAME)
            .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / FRAME as f32).cos())
            .collect();
        let fft_in = fft.make_input_vec();
        let fft_out = fft.make_output_vec();
        Self {
            sample_rate: sr,
            frame_sec: HOP as f32 / sr,
            fft,
            window,
            samples: VecDeque::with_capacity(FRAME * 2),
            fft_in,
            fft_out,
            prev_bands: [0.0; 3],
            flux: VecDeque::new(),
            frame_index: 0,
            frames_since_estimate: 0,
            period_frames: None,
            next_beat: 0.0,
            flux_mean: 0.0,
            was_above: false,
            last_beat_frame: 0,
            rms_smooth: 0.0,
            quiet_sec: QUIET_GRACE_SEC,
            last_bpm: 0.0,
        }
    }

    fn reset_tracking(&mut self) {
        self.samples.clear();
        self.prev_bands = [0.0; 3];
        self.flux.clear();
        self.frames_since_estimate = 0;
        self.period_frames = None;
        self.flux_mean = 0.0;
        self.was_above = false;
        self.rms_smooth = 0.0;
        self.last_bpm = 0.0;
    }

    /// 餵入新的單聲道取樣（-1.0–1.0），回傳這段期間的狀態。
    /// `sensitivity`：1–100，越大越容易在退回模式下判定節拍。
    pub fn process(&mut self, mono: &[f32], sensitivity: u16) -> Output {
        if mono.is_empty() {
            return Output {
                active: self.quiet_sec < QUIET_GRACE_SEC,
                level: (self.rms_smooth * 4.0).min(1.0),
                beat: false,
                bpm: self.last_bpm,
            };
        }
        let chunk_sec = mono.len() as f32 / self.sample_rate;
        let rms = (mono.iter().map(|v| v * v).sum::<f32>() / mono.len() as f32).sqrt();
        if rms > SILENCE_RMS {
            self.quiet_sec = 0.0;
        } else {
            self.quiet_sec += chunk_sec;
        }
        if self.quiet_sec >= QUIET_GRACE_SEC {
            self.reset_tracking();
            return Output {
                active: false,
                level: 0.0,
                beat: false,
                bpm: 0.0,
            };
        }
        self.rms_smooth += (rms - self.rms_smooth) * (chunk_sec / 0.25).min(1.0);

        let mut beat = false;
        for &s in mono {
            self.samples.push_back(if s.is_finite() {
                s.clamp(-1.0, 1.0)
            } else {
                0.0
            });
        }
        while self.samples.len() >= FRAME {
            if self.process_frame(sensitivity) {
                beat = true;
            }
            self.samples.drain(..HOP);
        }
        Output {
            active: true,
            level: (self.rms_smooth * 4.0).min(1.0),
            beat,
            bpm: self.last_bpm,
        }
    }

    /// 處理一格；回傳這一格是否是節拍。
    fn process_frame(&mut self, sensitivity: u16) -> bool {
        for (i, (dst, w)) in self.fft_in.iter_mut().zip(&self.window).enumerate() {
            *dst = self.samples[i] * w;
        }
        if self
            .fft
            .process(&mut self.fft_in, &mut self.fft_out)
            .is_err()
        {
            return false;
        }
        // 低頻（大鼓）、中頻（小鼓／貝斯）、高頻（hi-hat），單位 Hz → 頻率格
        let bin_hz = self.sample_rate / FRAME as f32;
        let range = |lo: f32, hi: f32| {
            let a = ((lo / bin_hz).round() as usize).max(1);
            let b = ((hi / bin_hz).round() as usize).clamp(a + 1, FRAME / 2);
            (a, b)
        };
        let edges = [
            range(30.0, 160.0),
            range(160.0, 2_000.0),
            range(2_000.0, 8_000.0),
        ];
        let mut bands = [0.0f32; 3];
        for (band, &(a, b)) in bands.iter_mut().zip(&edges) {
            let power: f32 = self.fft_out[a..b].iter().map(|c| c.norm_sqr()).sum();
            let mean = power / (b - a) as f32 / (FRAME as f32 * FRAME as f32);
            *band = (1.0 + 1.0e5 * mean).ln();
        }
        let weights = [1.0f32, 0.6, 0.35];
        let mut flux = 0.0;
        for k in 0..3 {
            flux += weights[k] * (bands[k] - self.prev_bands[k]).max(0.0);
        }
        self.prev_bands = bands;

        self.flux.push_back(flux);
        let max_len = (HISTORY_SEC / self.frame_sec) as usize;
        while self.flux.len() > max_len {
            self.flux.pop_front();
        }
        self.frame_index += 1;
        self.flux_mean += (flux - self.flux_mean) * 0.03;

        self.frames_since_estimate += 1;
        if self.frames_since_estimate as f32 * self.frame_sec >= ESTIMATE_EVERY_SEC {
            self.frames_since_estimate = 0;
            self.estimate();
        }

        let now = self.frame_index as f64;
        if let Some(period) = self.period_frames {
            if now >= self.next_beat {
                self.next_beat += f64::from(period);
                if now > self.next_beat {
                    self.next_beat = now + f64::from(period);
                }
                self.last_beat_frame = self.frame_index;
                return true;
            }
            return false;
        }

        // 退回模式：鼓點強度明顯高於平均的尖峰就是節拍；太久沒有就補一個
        let sens = f32::from(sensitivity.clamp(1, 100)) / 100.0;
        let threshold = self.flux_mean * (2.6 - 1.4 * sens) + 0.05;
        let above = flux > threshold;
        let since = (self.frame_index - self.last_beat_frame) as f32 * self.frame_sec;
        let mut beat = above && !self.was_above && since >= MIN_BEAT_GAP_SEC;
        self.was_above = above;
        if !beat && since >= FALLBACK_BEAT_SEC {
            beat = true;
        }
        if beat {
            self.last_beat_frame = self.frame_index;
        }
        beat
    }

    /// 重新估計速度與相位。
    fn estimate(&mut self) {
        let n = self.flux.len();
        if (n as f32) * self.frame_sec < MIN_HISTORY_SEC {
            return;
        }
        // 去掉區域平均，讓持續的低頻嗡嗡聲不影響自相關
        let mean = self.flux.iter().sum::<f32>() / n as f32;
        let hl_frames = HALF_LIFE_SEC / self.frame_sec;
        let env: Vec<f32> = self
            .flux
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                let age = (n - 1 - i) as f32;
                (v - mean).max(0.0) * 0.5f32.powf(age / hl_frames)
            })
            .collect();

        let min_lag = (60.0 / MAX_BPM / self.frame_sec).floor() as usize;
        let max_lag = (60.0 / MIN_BPM / self.frame_sec).ceil() as usize;
        let max_multiple_lag = 3 * max_lag;
        let ac = |lag: usize| -> f32 {
            if lag == 0 || lag >= n {
                return 0.0;
            }
            let count = (n - lag) as f32;
            env[lag..]
                .iter()
                .zip(&env[..n - lag])
                .map(|(a, b)| a * b)
                .sum::<f32>()
                / count
        };
        // 預先算好所有會用到的 lag
        let mut table = vec![0.0f32; max_multiple_lag + 2];
        for (lag, slot) in table.iter_mut().enumerate().skip(1) {
            *slot = ac(lag);
        }
        let mut scores: Vec<f32> = vec![0.0; max_lag + 2];
        for lag in min_lag..=max_lag {
            let bpm = 60.0 / (lag as f32 * self.frame_sec);
            // 偏好 120 BPM 附近（對數距離的高斯），讓二選一時比較不會選到半速／倍速
            let oct = (bpm / 120.0).log2();
            let prior = 0.65 + 0.35 * (-0.5 * (oct / 0.8) * (oct / 0.8)).exp();
            let harmonic = table[lag] + 0.5 * table[2 * lag] + 0.33 * table[3 * lag];
            scores[lag] = harmonic * prior;
        }
        let (mut best_lag, mut best_score) = (0usize, 0.0f32);
        for lag in min_lag..=max_lag {
            if scores[lag] > best_score {
                best_score = scores[lag];
                best_lag = lag;
            }
        }
        let valid = (max_lag - min_lag + 1) as f32;
        let avg = scores[min_lag..=max_lag].iter().sum::<f32>() / valid;
        if best_lag == 0 || avg <= 0.0 || best_score / avg < MIN_CONFIDENCE {
            self.period_frames = None;
            self.last_bpm = 0.0;
            return;
        }
        // 拋物線內插，得到小於一格的精度
        let mut period = best_lag as f32;
        if best_lag > min_lag && best_lag < max_lag {
            let (a, b, c) = (scores[best_lag - 1], scores[best_lag], scores[best_lag + 1]);
            let denom = a - 2.0 * b + c;
            if denom.abs() > 1e-12 {
                period += (0.5 * (a - c) / denom).clamp(-0.5, 0.5);
            }
        }

        // 小幅變動才平滑；差很多（換歌、變速）就直接換成新速度
        let changed = self
            .period_frames
            .map_or(true, |old| (old - period).abs() >= old * 0.04);
        let smoothed = match self.period_frames {
            Some(old) if !changed => old + (period - old) * 0.3,
            _ => period,
        };
        self.period_frames = Some(smoothed);
        self.last_bpm = 60.0 / (smoothed * self.frame_sec);

        // 相位：在一個週期內找出「往回每隔一個週期取一次鼓點強度」總和最大的位置
        let p = smoothed;
        let steps = p.round() as usize;
        let beats_back = ((n as f32 / p) as usize).clamp(2, 8);
        let mut best_offset = 0usize;
        let mut best_sum = -1.0f32;
        for offset in 0..steps {
            let mut sum = 0.0f32;
            for k in 0..beats_back {
                let pos = offset as f32 + k as f32 * p;
                let idx = n as f32 - 1.0 - pos;
                if idx < 1.0 {
                    break;
                }
                let i = idx as usize;
                // 容許 ±1 格的誤差
                sum += env[i.saturating_sub(1)..=(i + 1).min(n - 1)]
                    .iter()
                    .cloned()
                    .fold(0.0, f32::max);
            }
            if sum > best_sum {
                best_sum = sum;
                best_offset = offset;
            }
        }
        let latest_beat = self.frame_index as f64 - best_offset as f64;
        let mut next = latest_beat + f64::from(p);
        while next <= self.frame_index as f64 {
            next += f64::from(p);
        }
        let period64 = f64::from(p);
        if changed || self.next_beat <= 0.0 {
            self.next_beat = next;
        } else {
            // 已鎖定：只在相位差不大時往新相位靠 30%，避免來回跳動
            let mut diff = (next - self.next_beat) % period64;
            if diff > period64 / 2.0 {
                diff -= period64;
            } else if diff < -period64 / 2.0 {
                diff += period64;
            }
            self.next_beat += diff * 0.3;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 48_000;

    struct Lcg(u32);
    impl Lcg {
        fn next(&mut self) -> f32 {
            self.0 = self.0.wrapping_mul(1664525).wrapping_add(1013904223);
            (self.0 >> 8) as f32 / (1u32 << 24) as f32 * 2.0 - 1.0
        }
    }

    /// 合成一段「像音樂」的訊號：大鼓每拍、小鼓在 2、4 拍、八分音符 hi-hat、持續的貝斯與和弦。
    fn render(
        bpm_at: impl Fn(f32) -> f32,
        secs: f32,
        kick_every_beat: bool,
    ) -> (Vec<f32>, Vec<f32>) {
        let total = (secs * SR as f32) as usize;
        let mut out = vec![0.0f32; total];
        let mut rng = Lcg(12345);
        // 先決定所有節拍時間
        let mut beat_times = Vec::new();
        let mut t = 0.3f32;
        while t < secs {
            beat_times.push(t);
            t += 60.0 / bpm_at(t);
        }
        for (i, &bt) in beat_times.iter().enumerate() {
            let kick = kick_every_beat || i % 2 == 0;
            let start = (bt * SR as f32) as usize;
            if kick {
                for n in 0..(0.12 * SR as f32) as usize {
                    if start + n >= total {
                        break;
                    }
                    let tt = n as f32 / SR as f32;
                    let freq = 50.0 + 70.0 * (-tt / 0.03).exp();
                    out[start + n] +=
                        0.8 * (-tt / 0.05).exp() * (2.0 * std::f32::consts::PI * freq * tt).sin();
                }
            }
            if i % 2 == 1 {
                for n in 0..(0.15 * SR as f32) as usize {
                    if start + n >= total {
                        break;
                    }
                    let tt = n as f32 / SR as f32;
                    out[start + n] += 0.3 * (-tt / 0.06).exp() * rng.next();
                }
            }
            // 八分音符 hi-hat（拍點與拍間）
            for half in 0..2 {
                let hs = start + ((half as f32) * 0.5 * 60.0 / bpm_at(bt) * SR as f32) as usize;
                for n in 0..(0.03 * SR as f32) as usize {
                    if hs + n >= total {
                        break;
                    }
                    let tt = n as f32 / SR as f32;
                    out[hs + n] += 0.08 * (-tt / 0.01).exp() * rng.next();
                }
            }
        }
        for (n, v) in out.iter_mut().enumerate() {
            let tt = n as f32 / SR as f32;
            *v += 0.08 * (2.0 * std::f32::consts::PI * 55.0 * tt).sin()
                + 0.05 * (2.0 * std::f32::consts::PI * 220.0 * tt).sin()
                + 0.04 * (2.0 * std::f32::consts::PI * 330.0 * tt).sin();
        }
        (out, beat_times)
    }

    /// 以約 20ms 為單位餵入，回傳 (時間秒, 輸出)。
    fn run(tracker: &mut TempoTracker, audio: &[f32], from_sec: f32) -> Vec<(f32, Output)> {
        let chunk = 960;
        audio
            .chunks(chunk)
            .enumerate()
            .map(|(i, c)| {
                let o = tracker.process(c, 50);
                (from_sec + (i + 1) as f32 * chunk as f32 / SR as f32, o)
            })
            .collect()
    }

    #[test]
    fn tracks_common_tempos_accurately() {
        for bpm in [80.0f32, 100.0, 120.0, 128.0, 140.0, 160.0] {
            let (audio, _) = render(|_| bpm, 12.0, true);
            let mut t = TempoTracker::new(SR);
            let out = run(&mut t, &audio, 0.0);
            let got = out.last().unwrap().1.bpm;
            assert!((got - bpm).abs() <= bpm * 0.02, "{bpm} BPM → {got}");
        }
    }

    #[test]
    fn tracks_when_kick_only_on_beats_one_and_three() {
        for bpm in [90.0f32, 120.0, 140.0] {
            let (audio, _) = render(|_| bpm, 14.0, false);
            let mut t = TempoTracker::new(SR);
            let out = run(&mut t, &audio, 0.0);
            let got = out.last().unwrap().1.bpm;
            // 可能被判成同一個速度，也可能判成一半（每兩拍一次大鼓）；兩者都可接受，但不能亂跳
            let ok = (got - bpm).abs() <= bpm * 0.03
                || (got - bpm / 2.0).abs() <= bpm * 0.03
                || (got - bpm * 2.0).abs() <= bpm * 0.06;
            assert!(ok, "{bpm} BPM → {got}");
        }
    }

    #[test]
    fn emitted_beats_line_up_with_the_drums() {
        let (audio, truth) = render(|_| 120.0, 16.0, true);
        let mut t = TempoTracker::new(SR);
        let out = run(&mut t, &audio, 0.0);
        let beats: Vec<f32> = out
            .iter()
            .filter(|(s, o)| *s > 8.0 && o.beat)
            .map(|(s, _)| *s)
            .collect();
        assert!(beats.len() >= 10, "beats = {}", beats.len());
        let mut errs: Vec<f32> = beats
            .iter()
            .map(|b| truth.iter().map(|t| (b - t).abs()).fold(f32::MAX, f32::min))
            .collect();
        errs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let median = errs[errs.len() / 2];
        assert!(median <= 0.07, "median error = {median}s");
    }

    #[test]
    fn follows_a_sudden_tempo_change() {
        let (audio, _) = render(|t| if t < 10.0 { 100.0 } else { 140.0 }, 18.0, true);
        let mut t = TempoTracker::new(SR);
        let out = run(&mut t, &audio, 0.0);
        let at = |sec: f32| out.iter().find(|(s, _)| *s >= sec).unwrap().1.bpm;
        assert!((at(9.5) - 100.0).abs() <= 3.0, "before = {}", at(9.5));
        assert!((at(15.0) - 140.0).abs() <= 4.0, "5s after = {}", at(15.0));
    }

    #[test]
    fn locks_within_a_few_seconds() {
        let (audio, _) = render(|_| 128.0, 6.0, true);
        let mut t = TempoTracker::new(SR);
        let out = run(&mut t, &audio, 0.0);
        let got = out.last().unwrap().1.bpm;
        assert!((got - 128.0).abs() <= 4.0, "after 6s = {got}");
    }

    #[test]
    fn silence_is_inactive_and_music_is_active() {
        let mut t = TempoTracker::new(SR);
        let out = run(&mut t, &vec![0.0; SR as usize * 3], 0.0);
        assert!(out.iter().all(|(_, o)| !o.active && !o.beat));
        let (audio, _) = render(|_| 120.0, 4.0, true);
        let out = run(&mut t, &audio, 0.0);
        assert!(out.iter().skip(5).all(|(_, o)| o.active));
    }

    #[test]
    fn steady_tone_has_no_tempo_but_still_gets_beats() {
        let mut t = TempoTracker::new(SR);
        let audio: Vec<f32> = (0..SR as usize * 8)
            .map(|n| 0.3 * (2.0 * std::f32::consts::PI * 220.0 * n as f32 / SR as f32).sin())
            .collect();
        let out = run(&mut t, &audio, 0.0);
        assert_eq!(out.last().unwrap().1.bpm, 0.0);
        let beats = out.iter().filter(|(_, o)| o.beat).count();
        assert!((6..=14).contains(&beats), "beats = {beats}");
    }

    #[test]
    fn invalid_samples_are_safe() {
        let mut t = TempoTracker::new(SR);
        let junk = vec![f32::NAN, f32::INFINITY, 5.0, -5.0].repeat(2_000);
        let o = t.process(&junk, 50);
        assert!(o.level <= 1.0);
    }
}

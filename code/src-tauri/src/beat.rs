//! 節拍偵測（純演算法，不依賴任何平台 API，方便單元測試）。
//!
//! 輸入是系統輸出的「峰值」（0.0–1.0，約每 20ms 取樣一次），輸出是：
//! - `active`：目前是否有音樂在播放；
//! - `level`：平滑後的音量（0.0–1.0），用來決定搖擺幅度；
//! - `beat`：這一刻是否出現節拍。
//!
//! 做法：用快、慢兩條包絡線，峰值瞬間明顯高於慢速平均時視為一次節拍（低音鼓、重拍）。
//! 如果音樂持續播放卻太久沒偵測到節拍（例如很平穩的音樂），就用固定節奏補上節拍，
//! 讓桌寵仍然會持續律動。

/// 低於此峰值視為靜音（約 -54 dBFS；系統音量調很小時峰值也會很低，所以門檻放低）。
const SILENCE: f32 = 0.002;
/// 靜音持續多久才判定為「音樂停了」，避免歌曲間的短暫空白讓動作中斷。
const QUIET_GRACE_MS: u32 = 1200;
/// 兩次節拍之間的最短間隔（約 230 BPM 上限）。
const MIN_BEAT_GAP_MS: u32 = 260;
/// 超過這麼久沒偵測到節拍就補一個（約 85 BPM）。
const FALLBACK_BEAT_MS: u32 = 700;

/// 速度（BPM）追蹤的範圍：折疊到 60–180 BPM（週期 333–1000ms）。
const MIN_PERIOD_MS: f32 = 333.0;
const MAX_PERIOD_MS: f32 = 1000.0;
/// 只用最近這麼久的節拍來估計速度。
const HISTORY_MS: u64 = 6_000;
/// 間隔的權重半衰期：越新的節拍越重要，換速度時舊速度很快被淡出。
const WEIGHT_HALF_LIFE_MS: f32 = 2_000.0;
/// 至少要有這麼多個間隔才開始追蹤速度。
const MIN_ONSETS: usize = 4;
/// 追蹤速度所需的最低可信度（落在主週期附近的間隔比例）。
const MIN_CONFIDENCE: f32 = 0.5;

pub struct BeatDetector {
    fast: f32,
    avg: f32,
    was_above: bool,
    since_beat_ms: u32,
    /// 距離上一次「真實節拍」的時間（補上的假拍不影響它）。
    since_onset_ms: u32,
    quiet_ms: u32,
    /// 內部時鐘（累計的毫秒數）。
    clock_ms: u64,
    /// 偵測到的真實節拍時間（不含補上的假拍）。
    onsets: std::collections::VecDeque<u64>,
    /// 追蹤到的節拍週期（毫秒）；None 表示還不可靠。
    period_ms: Option<f32>,
    /// 下一個預定節拍的時間（只在追蹤速度時使用）。
    next_beat_ms: f64,
    confidence: f32,
}

impl Default for BeatDetector {
    /// 初始狀態視為「已經安靜很久」，所以沒有聲音時不會誤報為播放中。
    fn default() -> Self {
        Self {
            fast: 0.0,
            avg: 0.0,
            was_above: false,
            since_beat_ms: 0,
            since_onset_ms: 0,
            quiet_ms: QUIET_GRACE_MS,
            clock_ms: 0,
            onsets: std::collections::VecDeque::new(),
            period_ms: None,
            next_beat_ms: 0.0,
            confidence: 0.0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Output {
    pub active: bool,
    pub level: f32,
    pub beat: bool,
    /// 追蹤到的速度（BPM）；0 表示還沒有可靠的估計。
    pub bpm: f32,
}

/// 把間隔折疊進 [MIN_PERIOD_MS, MAX_PERIOD_MS]（處理「半速／倍速」誤判）。
fn fold_period(mut ms: f32) -> f32 {
    while ms < MIN_PERIOD_MS {
        ms *= 2.0;
    }
    while ms > MAX_PERIOD_MS {
        ms /= 2.0;
    }
    ms
}

impl BeatDetector {
    pub fn reset(&mut self) {
        *self = Self::default();
    }

    /// `peak`：這次取樣的峰值；`dt_ms`：與上次取樣的間隔；`sensitivity`：1–100，越大越容易判定節拍。
    pub fn update(&mut self, peak: f32, dt_ms: u32, sensitivity: u16) -> Output {
        let peak = if peak.is_finite() {
            peak.clamp(0.0, 1.0)
        } else {
            0.0
        };

        if peak > SILENCE {
            self.quiet_ms = 0;
        } else {
            self.quiet_ms = self.quiet_ms.saturating_add(dt_ms);
        }
        let active = self.quiet_ms < QUIET_GRACE_MS;
        if !active {
            self.reset();
            return Output {
                active: false,
                level: 0.0,
                beat: false,
                bpm: 0.0,
            };
        }

        self.clock_ms += u64::from(dt_ms);
        self.since_beat_ms = self.since_beat_ms.saturating_add(dt_ms);
        self.since_onset_ms = self.since_onset_ms.saturating_add(dt_ms);
        // 快線約 30ms、慢線約 500ms 的時間常數
        self.fast += (peak - self.fast) * (dt_ms as f32 / 30.0).min(1.0);
        self.avg += (peak - self.avg) * (dt_ms as f32 / 500.0).min(1.0);

        let sens = f32::from(sensitivity.clamp(1, 100)) / 100.0;
        let ratio = 1.6 - 0.5 * sens; // 靈敏度 1 → 1.6 倍；100 → 1.1 倍
        let above = self.fast > self.avg * ratio + 0.02;

        let onset = above && !self.was_above && self.since_onset_ms >= MIN_BEAT_GAP_MS;
        self.was_above = above;
        if onset {
            self.since_onset_ms = 0;
            self.register_onset();
        }

        let mut beat;
        if let Some(period) = self.period_ms {
            // 速度已鎖定：依節奏表送出規律的節拍（真實節拍只用來校正相位）。
            beat = (self.clock_ms as f64) >= self.next_beat_ms;
            if beat {
                self.next_beat_ms += f64::from(period);
                if (self.clock_ms as f64) > self.next_beat_ms {
                    self.next_beat_ms = self.clock_ms as f64 + f64::from(period);
                }
            }
        } else {
            beat = onset;
            if !beat && self.since_beat_ms >= FALLBACK_BEAT_MS {
                beat = true;
            }
        }
        if beat {
            self.since_beat_ms = 0;
        }

        Output {
            active: true,
            level: (self.avg * 2.5).min(1.0),
            beat,
            bpm: self.period_ms.map_or(0.0, |p| 60_000.0 / p),
        }
    }

    /// 記錄一次真實節拍，重新估計速度，並校正節拍相位。
    fn register_onset(&mut self) {
        let now = self.clock_ms;
        self.onsets.push_back(now);
        while self
            .onsets
            .front()
            .is_some_and(|&t| now.saturating_sub(t) > HISTORY_MS)
        {
            self.onsets.pop_front();
        }

        // 相鄰節拍與隔一拍的間隔都納入（容忍漏抓一拍），再折疊進 60–180 BPM；
        // 越新的間隔權重越大（半衰期 2 秒）。
        let times: Vec<u64> = self.onsets.iter().copied().collect();
        let mut intervals: Vec<(f32, f32)> = Vec::new();
        for gap in 1..=2usize {
            for w in times.windows(gap + 1) {
                let age = now.saturating_sub(w[gap]) as f32;
                // 隔一拍的間隔只當輔助（可信度減半），避免和相鄰間隔的兩倍週期搶票
                let skip = if gap == 1 { 1.0 } else { 0.5 };
                let weight = skip * 0.5f32.powf(age / WEIGHT_HALF_LIFE_MS);
                intervals.push((fold_period((w[gap] - w[0]) as f32), weight));
            }
        }
        if times.len() < MIN_ONSETS {
            self.confidence = 0.0;
            if self.period_ms.is_some() && times.len() <= 2 {
                self.period_ms = None;
            }
            return;
        }

        // 以每個間隔為中心，加總落在 ±8% 內的權重，取最大者
        let total: f32 = intervals.iter().map(|&(_, w)| w).sum();
        let mut best = (0.0f32, 0.0f32);
        for &(candidate, _) in &intervals {
            let tol = candidate * 0.08;
            let (weight, sum) = intervals
                .iter()
                .filter(|&&(v, _)| (v - candidate).abs() <= tol)
                .fold((0.0f32, 0.0f32), |(c, s), &(v, w)| (c + w, s + v * w));
            if weight > best.0 {
                best = (weight, sum / weight);
            }
        }
        self.confidence = if total > 0.0 { best.0 / total } else { 0.0 };
        if self.confidence < MIN_CONFIDENCE {
            self.period_ms = None;
            return;
        }
        let target = best.1;
        // 小幅變動才平滑；差很多（換歌、變速）就直接換成新速度並重新對拍
        let smoothed = match self.period_ms {
            Some(old) if (old - target).abs() < old * 0.08 => old + (target - old) * 0.4,
            _ => target,
        };
        let retarget = self
            .period_ms
            .is_some_and(|old| (old - target).abs() >= old * 0.08);
        let first_lock = self.period_ms.is_none() || retarget;
        self.period_ms = Some(smoothed);

        // 相位：第一次鎖定直接對齊；之後若這個節拍接近預定位置就往它靠 40%
        let now_f = now as f64;
        if first_lock {
            self.next_beat_ms = now_f + f64::from(smoothed);
        } else {
            let expected = self.next_beat_ms;
            let period = f64::from(smoothed);
            let mut offset = (now_f - expected) % period;
            if offset > period / 2.0 {
                offset -= period;
            } else if offset < -period / 2.0 {
                offset += period;
            }
            if offset.abs() < period * 0.3 {
                self.next_beat_ms = expected + offset * 0.4;
            }
        }
    }
}

/// 音樂偵測的即時狀態，給設定頁顯示（除錯用）。
#[derive(Default)]
pub struct MusicStatus {
    pub backend: String,
    pub peak: f32,
    pub peak_max: f32,
    pub active: bool,
    pub beats: u64,
    pub bpm: f32,
    pub emitted: u64,
    pub frontend: String,
}

pub static MUSIC_STATUS: std::sync::Mutex<Option<MusicStatus>> = std::sync::Mutex::new(None);

pub fn with_status(f: impl FnOnce(&mut MusicStatus)) {
    if let Ok(mut guard) = MUSIC_STATUS.lock() {
        f(guard.get_or_insert_with(MusicStatus::default));
    }
}

pub fn status_text() -> String {
    let guard = match MUSIC_STATUS.lock() {
        Ok(guard) => guard,
        Err(_) => return "音樂偵測狀態：讀取失敗".into(),
    };
    match guard.as_ref() {
        None => "音樂偵測狀態：尚未啟動（請先開啟「音樂節拍律動」）".into(),
        Some(s) => format!(
            "音樂偵測：{}｜峰值 {:.3}（近 1 秒最大 {:.3}）｜判定播放：{}｜節拍 {}｜速度 {}｜已送出 {}｜前端：{}",
            s.backend,
            s.peak,
            s.peak_max,
            if s.active { "是" } else { "否" },
            s.beats,
            if s.bpm > 0.0 { format!("{:.0} BPM", s.bpm) } else { "偵測中".to_string() },
            s.emitted,
            if s.frontend.is_empty() { "尚無回報" } else { &s.frontend },
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DT: u32 = 20;

    fn run(detector: &mut BeatDetector, ms: u32, mut peak: impl FnMut(u32) -> f32) -> Vec<Output> {
        (0..ms / DT)
            .map(|i| detector.update(peak(i * DT), DT, 50))
            .collect()
    }

    #[test]
    fn silence_is_inactive() {
        let mut d = BeatDetector::default();
        let out = run(&mut d, 3000, |_| 0.0);
        assert!(out.iter().all(|o| !o.active && !o.beat && o.level == 0.0));
    }

    #[test]
    fn kick_drum_pulses_are_detected_once_each() {
        // 每 500ms 一次重拍（峰值 0.9，持續 60ms），其餘時間 0.25
        let mut d = BeatDetector::default();
        let out = run(&mut d, 10_000, |t| if t % 500 < 60 { 0.9 } else { 0.25 });
        let beats = out.iter().filter(|o| o.beat).count();
        // 10 秒 / 0.5 秒 = 20 拍，允許開頭暖機的誤差
        assert!((18..=22).contains(&beats), "beats = {beats}");
        assert!(out.iter().skip(100).all(|o| o.active));
    }

    #[test]
    fn steady_loud_signal_still_gets_fallback_beats() {
        let mut d = BeatDetector::default();
        let out = run(&mut d, 7_000, |_| 0.5);
        let beats = out.iter().filter(|o| o.beat).count();
        // 沒有明顯重拍時約每 0.7 秒補一拍
        assert!((8..=11).contains(&beats), "beats = {beats}");
    }

    #[test]
    fn brief_gap_between_songs_does_not_deactivate() {
        let mut d = BeatDetector::default();
        run(&mut d, 2000, |_| 0.5);
        let gap = run(&mut d, 800, |_| 0.0);
        assert!(gap.iter().all(|o| o.active));
        let after = run(&mut d, 2000, |_| 0.0);
        assert!(!after.last().unwrap().active);
    }

    #[test]
    fn beats_never_closer_than_minimum_gap() {
        let mut d = BeatDetector::default();
        // 很吵的快速抖動
        let out = run(&mut d, 5_000, |t| if (t / 40) % 2 == 0 { 0.9 } else { 0.1 });
        let mut last: Option<usize> = None;
        for (i, o) in out.iter().enumerate() {
            if o.beat {
                if let Some(prev) = last {
                    assert!((i - prev) as u32 * DT >= MIN_BEAT_GAP_MS);
                }
                last = Some(i);
            }
        }
    }

    #[test]
    fn higher_sensitivity_detects_at_least_as_many_beats() {
        let signal = |t: u32| if t % 400 < 60 { 0.45 } else { 0.3 };
        let count = |sens: u16| {
            let mut d = BeatDetector::default();
            (0..10_000 / DT)
                .filter(|i| d.update(signal(i * DT), DT, sens).beat)
                .count()
        };
        assert!(count(95) >= count(5));
    }

    fn kick_pattern(period: u32) -> impl FnMut(u32) -> f32 {
        move |t| if t % period < 60 { 0.9 } else { 0.25 }
    }

    fn final_bpm(period: u32) -> (f32, usize, Vec<usize>) {
        let mut d = BeatDetector::default();
        let out = run(&mut d, 20_000, kick_pattern(period));
        let beats: Vec<usize> = out
            .iter()
            .enumerate()
            .filter(|(_, o)| o.beat)
            .map(|(i, _)| i)
            .collect();
        (out.last().unwrap().bpm, beats.len(), beats)
    }

    #[test]
    fn tracks_80_120_and_160_bpm() {
        for (period, expected) in [(750u32, 80.0f32), (500, 120.0), (375, 160.0)] {
            let (bpm, _, _) = final_bpm(period);
            assert!((bpm - expected).abs() <= expected * 0.05, "period {period}: bpm = {bpm}");
        }
    }

    #[test]
    fn locked_beats_are_evenly_spaced() {
        let (_, _, beats) = final_bpm(500);
        // 取後半段（已鎖定）的相鄰間隔，應該都接近 500ms
        let tail: Vec<_> = beats.iter().skip(beats.len() / 2).collect();
        for w in tail.windows(2) {
            let gap = (*w[1] - *w[0]) as u32 * DT;
            assert!((400..=600).contains(&gap), "gap = {gap}");
        }
    }

    #[test]
    fn follows_tempo_change() {
        let mut d = BeatDetector::default();
        run(&mut d, 12_000, kick_pattern(750));
        let out = run(&mut d, 20_000, kick_pattern(400));
        let bpm = out.last().unwrap().bpm;
        assert!((bpm - 150.0).abs() <= 8.0, "bpm = {bpm}");
    }

    #[test]
    fn retargets_within_a_few_seconds_after_tempo_change() {
        let mut d = BeatDetector::default();
        run(&mut d, 12_000, kick_pattern(750)); // 80 BPM
        let out = run(&mut d, 4_000, kick_pattern(400)); // 換成 150 BPM，只給 4 秒
        let bpm = out.last().unwrap().bpm;
        assert!((bpm - 150.0).abs() <= 8.0, "bpm after 4s = {bpm}");
    }

    #[test]
    fn locks_within_three_seconds_from_start() {
        let mut d = BeatDetector::default();
        let out = run(&mut d, 3_500, kick_pattern(500));
        let bpm = out.last().unwrap().bpm;
        assert!((bpm - 120.0).abs() <= 6.0, "bpm after 3.5s = {bpm}");
    }

    #[test]
    fn fast_double_time_is_folded_into_range() {
        // 每 200ms 一下（300 BPM）折疊後應在 60–180 內
        let mut d = BeatDetector::default();
        let out = run(&mut d, 20_000, |t| if t % 300 < 60 { 0.9 } else { 0.25 });
        let bpm = out.last().unwrap().bpm;
        assert!(bpm == 0.0 || (60.0..=180.0).contains(&bpm), "bpm = {bpm}");
    }

    #[test]
    fn steady_signal_has_no_tempo() {
        let mut d = BeatDetector::default();
        let out = run(&mut d, 10_000, |_| 0.5);
        assert_eq!(out.last().unwrap().bpm, 0.0);
    }

    #[test]
    fn invalid_input_is_safe() {
        let mut d = BeatDetector::default();
        let o = d.update(f32::NAN, DT, 50);
        assert!(!o.beat);
        let o = d.update(f32::INFINITY, DT, 50);
        assert!(o.level <= 1.0);
    }
}

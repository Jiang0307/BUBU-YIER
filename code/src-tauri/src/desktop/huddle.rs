//! 貼貼感應：兩隻靠近時通知兩個桌寵視窗。

use super::*;

/// 貼貼感應狀態：0 = 沒有貼貼、1 = 一二（main）的夥伴在右邊、2 = 夥伴在左邊。
static HUDDLE_STATE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// 依兩隻目前的位置判斷是否「貼貼」：距離（視窗中心，邏輯像素）進入設定距離就開始，
/// 超過 1.2 倍距離才結束（避免在邊界來回抖動）。狀態改變時通知兩個視窗。
pub fn update_huddle(app: &AppHandle) {
    use std::sync::atomic::Ordering as AtomicOrdering;

    let Some(desktop) = app.try_state::<Desktop>() else {
        return;
    };
    let (enabled, distance, character) = {
        let file = desktop.file.lock().unwrap();
        let prefs = file.saved.preferences;
        (
            prefs.huddle_enabled,
            f64::from(prefs.huddle_distance),
            prefs.character,
        )
    };
    let previous = HUDDLE_STATE.load(AtomicOrdering::Relaxed);

    let centers = || -> Option<((f64, f64), (f64, f64), f64)> {
        let a = app.get_webview_window("main")?;
        let b = app.get_webview_window("main2")?;
        if !a.is_visible().unwrap_or(false) || !b.is_visible().unwrap_or(false) {
            return None;
        }
        let center = |w: &tauri::WebviewWindow| -> Option<(f64, f64)> {
            let p = w.outer_position().ok()?;
            let s = w.outer_size().ok()?;
            Some((
                f64::from(p.x) + f64::from(s.width) / 2.0,
                f64::from(p.y) + f64::from(s.height) / 2.0,
            ))
        };
        Some((center(&a)?, center(&b)?, a.scale_factor().ok()?))
    };

    let next = if enabled && matches!(character, Character::一二與布布) {
        match centers() {
            Some((a, b, scale)) => {
                let dist = ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt() / scale.max(0.1);
                let limit = if previous == 0 {
                    distance
                } else {
                    distance * 1.2
                };
                if dist <= limit {
                    if b.0 >= a.0 {
                        1
                    } else {
                        2
                    }
                } else {
                    0
                }
            }
            None => 0,
        }
    } else {
        0
    };

    if next == previous {
        return;
    }
    HUDDLE_STATE.store(next, AtomicOrdering::Relaxed);

    #[derive(Clone, Serialize)]
    struct Huddle {
        active: bool,
        toward: &'static str,
    }
    let (toward_main, toward_main2) = match next {
        1 => ("right", "left"),
        2 => ("left", "right"),
        _ => ("right", "right"),
    };
    let _ = app.emit_to(
        "main",
        "pet-huddle",
        Huddle {
            active: next != 0,
            toward: toward_main,
        },
    );
    let _ = app.emit_to(
        "main2",
        "pet-huddle",
        Huddle {
            active: next != 0,
            toward: toward_main2,
        },
    );
}

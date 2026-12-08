//! 除錯用指令：音樂偵測狀態、視窗邊界數值。

use super::*;

/// 設定頁顯示的音樂偵測即時狀態（除錯用）。
#[tauri::command]
pub fn get_music_status() -> String {
    crate::beat::status_text()
}

/// 桌寵前端回報目前是否在律動、被什麼擋住（除錯用）。
#[tauri::command]
pub fn report_music_frontend(text: String) {
    crate::beat::with_status(|st| st.frontend = text);
}

/// 音樂律動是否開啟、以及節拍靈敏度（給背景偵測執行緒使用）。
#[cfg(windows)]
pub fn music_settings(app: &AppHandle) -> (bool, u16) {
    let desktop = app.state::<Desktop>();
    let file = desktop.file.lock().unwrap();
    let prefs = file.saved.preferences;
    (prefs.music_dance, prefs.music_sensitivity)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugBounds {
    pub pos_y: i32,
    pub size_h: u32,
    pub area_y: i32,
    pub area_h: u32,
    pub max_y: i32,
    pub threshold: i32,
    pub scale: f64,
    pub is_bottom: bool,
}

#[tauri::command]
pub fn debug_window_bounds(window: WebviewWindow) -> Option<DebugBounds> {
    let monitor = window.current_monitor().ok()??;
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let threshold = (6.0 * scale).round() as i32;
    // 與 enforce_bounds 使用同一套判斷，面板與實際行為一致
    let is_bottom = enforce_bounds(&window, pos).bottom;

    Some(DebugBounds {
        pos_y: pos.y,
        size_h: size.height,
        area_y: area.position.y,
        area_h: area.size.height,
        max_y: max_window_y(area.position.y, area.size.height, size.height),
        threshold,
        scale,
        is_bottom,
    })
}

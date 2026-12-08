//! 視窗邊界：角色最底端不能低於工作列上緣，以及貼底探頭的判定。

use super::*;

/// 角色畫面最底端位於視窗高度的 90.3% 處（用實際場景繪圖量測，一二與布布相同），下方是透明留白。
/// 「碰到工作列」以角色最底端為準，而不是視窗底邊。
pub(super) const CONTENT_BOTTOM_RATIO: f64 = 0.903;

/// 視窗頂端 Y 的最大值：角色最底端剛好碰到工作區底部（工作列上緣），不允許再往下。
pub(super) fn max_window_y(area_y: i32, area_h: u32, window_h: u32) -> i32 {
    area_y + area_h as i32 - (f64::from(window_h) * CONTENT_BOTTOM_RATIO).round() as i32
}

/// 若視窗被放在工作列以下，拉回到剛好碰到工作列的位置。
pub(super) fn keep_above_taskbar(window: &WebviewWindow) {
    if let (Ok(Some(monitor)), Ok(pos), Ok(size)) = (
        window.current_monitor(),
        window.outer_position(),
        window.outer_size(),
    ) {
        let area = monitor.work_area();
        let max_y = max_window_y(area.position.y, area.size.height, size.height);
        if pos.y > max_y {
            let _ = window.set_position(PhysicalPosition::new(pos.x, max_y));
        }
    }
}

#[derive(Clone, Default, serde::Serialize)]
pub struct EdgeState {
    pub bottom: bool,
    pub left: bool,
    pub right: bool,
}

pub fn enforce_bounds(window: &WebviewWindow, position: PhysicalPosition<i32>) -> EdgeState {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    // 每個視窗目前是否處於「貼底探頭」狀態（用來做遲滯，避免在邊界抖動）
    static BOTTOM_STATE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    let map = BOTTOM_STATE.get_or_init(|| Mutex::new(HashMap::new()));

    let mut state = EdgeState::default();
    if let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), window.outer_size()) {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let side = (30.0 * scale).round() as i32;
        let enter = (6.0 * scale).round() as i32; // 角色最底端離工作列上緣 <= 6px 才進入探頭（只容許極小誤差）
        let exit = (25.0 * scale).round() as i32; // 往上拉超過 25px 就恢復一般動畫

        let min_x = area.position.x;
        let max_x = area.position.x + (area.size.width as i32 - size.width as i32).max(0);
        state.left = position.x <= min_x + side;
        state.right = position.x >= max_x - side;

        // 角色最底端離工作列上緣的距離（0 = 剛好碰到；不依賴任何歷史紀錄）
        let gap = max_window_y(area.position.y, area.size.height, size.height) - position.y;

        let mut m = map.lock().unwrap();
        let was = *m.get(window.label()).unwrap_or(&false);
        let now = if was { gap <= exit } else { gap <= enter };
        m.insert(window.label().to_string(), now);
        state.bottom = now;
    }
    // 完全不呼叫 window.set_position，避免與 Windows 原生拖曳衝突造成卡住
    state
}

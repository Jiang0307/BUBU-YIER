//! 桌寵拖曳（Windows 自行控制，不用系統的 modal 移動迴圈）。

use super::*;

// ---------------------------------------------------------------------------
// 自行控制的桌寵拖曳（Windows）
//
// 不使用 Windows 原生拖曳（startDragging 會進入系統的 modal 移動迴圈）。
// 透明 WebView2 視窗在該迴圈中會讓網頁停止更新，放開後也不一定恢復，
// 因此「拖到底部 → 探頭動畫」整個流程會卡死。
// 改由背景執行緒輪詢滑鼠位置與左鍵狀態，用 set_position 移動視窗：
// 沒有 modal 迴圈、網頁持續運作，放開滑鼠一定能偵測到。
// ---------------------------------------------------------------------------
#[cfg(windows)]
static PET_DRAGGING: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
struct DragGuard;

#[cfg(windows)]
impl Drop for DragGuard {
    fn drop(&mut self) {
        PET_DRAGGING.store(false, Ordering::SeqCst);
    }
}

/// 目前「主要滑鼠鍵」是否按下（考慮左右鍵對調）。
#[cfg(windows)]
fn primary_button_down() -> bool {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
    };
    let key = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 {
        VK_RBUTTON
    } else {
        VK_LBUTTON
    };
    (unsafe { GetAsyncKeyState(i32::from(key.0)) } as u16 & 0x8000) != 0
}

/// 拖曳時的位置限制：角色最底端不能超過工作列上緣；左右至少保留一部分在工作區內，避免視窗消失。
/// 限制的範圍是游標目前所在螢幕的工作區，所以可以拖到旁邊的螢幕。
#[cfg(windows)]
fn clamp_drag_position(
    window: &WebviewWindow,
    x: i32,
    y: i32,
    size: tauri::PhysicalSize<u32>,
) -> (i32, i32) {
    // 以「游標所在的螢幕」為準，而不是視窗目前所在的螢幕：
    // 視窗橫跨兩個螢幕時（尤其是兩個螢幕上下錯位），current_monitor 會一直停在原本那一個，
    // 視窗就被卡在螢幕邊緣過不去。
    let cursor_monitor = window
        .cursor_position()
        .ok()
        .and_then(|cursor| window.monitor_from_point(cursor.x, cursor.y).ok().flatten());
    let Some(monitor) = cursor_monitor.or_else(|| window.current_monitor().ok().flatten()) else {
        return (x, y);
    };
    let area = monitor.work_area();
    let keep = (150.0 * monitor.scale_factor()).round() as i32;
    let min_x = area.position.x - size.width as i32 + keep;
    let max_x = area.position.x + area.size.width as i32 - keep;
    let min_y = area.position.y;
    // 角色最底端不能超過工作列上緣
    let max_y = max_window_y(area.position.y, area.size.height, size.height).max(min_y);
    (x.min(max_x).max(min_x), y.min(max_y).max(min_y))
}

/// 由前端在 pointerdown 時呼叫。回傳 true 表示已由後端接手拖曳；false 表示請前端改用 startDragging。
#[cfg(windows)]
#[tauri::command]
pub fn begin_pet_drag(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" && window.label() != "main2" {
        return Err("只有桌寵視窗可以拖曳".into());
    }
    if PET_DRAGGING.swap(true, Ordering::SeqCst) {
        return Ok(true); // 已經在拖曳中
    }
    let guard = DragGuard;
    let (cursor0, origin, size) = match (
        window.cursor_position(),
        window.outer_position(),
        window.outer_size(),
    ) {
        (Ok(cursor), Ok(origin), Ok(size)) => (cursor, origin, size),
        _ => return Ok(false), // guard 離開時會自動清除拖曳狀態
    };

    std::thread::spawn(move || {
        let _guard = guard;
        let mut last = (origin.x, origin.y);
        while primary_button_down() {
            if let Ok(cursor) = window.cursor_position() {
                let x = origin.x + (cursor.x - cursor0.x).round() as i32;
                let y = origin.y + (cursor.y - cursor0.y).round() as i32;
                let (x, y) = clamp_drag_position(&window, x, y, size);
                if (x, y) != last {
                    last = (x, y);
                    let _ = window.set_position(PhysicalPosition::new(x, y));
                }
            }
            std::thread::sleep(Duration::from_millis(12));
        }
    });
    Ok(true)
}

#[cfg(not(windows))]
#[tauri::command]
pub fn begin_pet_drag(_window: WebviewWindow) -> Result<bool, String> {
    Ok(false)
}

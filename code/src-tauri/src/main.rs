#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{Emitter, EventTarget, Manager};

#[cfg_attr(not(windows), allow(dead_code))]
mod beat;
mod desktop;
#[cfg(target_os = "macos")]
mod dock_menu;
#[cfg(windows)]
mod game_mode;
#[cfg(windows)]
mod loopback;
#[cfg(windows)]
mod music;
#[cfg_attr(not(windows), allow(dead_code))]
mod tempo;
#[cfg(any(windows, target_os = "macos"))]
mod pet_input;

fn main() {
    #[cfg(windows)]
    if let Err(error) = game_mode::prepare_startup() {
        eprintln!("failed to start Windows game mode: {error}");
        std::process::exit(1);
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::focus_existing(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ));
    #[cfg(windows)]
    let builder = builder.device_event_filter(tauri::DeviceEventFilter::Always);

    let app = builder
        .setup(desktop::setup)
        .invoke_handler(tauri::generate_handler![
            desktop::debug::debug_window_bounds,
            desktop::drag::begin_pet_drag,
            desktop::debug::get_music_status,
            desktop::debug::report_music_frontend,
            desktop::get_pet_settings,
            desktop::set_pet_preference,
            desktop::open_pet_settings,
            desktop::open_pet_menu,
            #[cfg(windows)]
            game_mode::restart_in_game_mode,
            #[cfg(any(windows, target_os = "macos"))]
            desktop::pet_menu_paused,
            #[cfg(any(windows, target_os = "macos"))]
            desktop::close_pet_menu,
            #[cfg(target_os = "macos")]
            desktop::set_macos_input,
        ])
        .on_window_event(|window, event| {
            if window.label() == "pet-menu" {
                match event {
                    tauri::WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    tauri::WindowEvent::Focused(false) => {
                        let _ = window.hide();
                    }
                    _ => {}
                }
            }
            if window.label() == "main" || window.label() == "main2" {
                match event {
                    tauri::WindowEvent::Moved(position) => {
                        let label = window.label().to_string();

                        // 1. 強制限制在工作列上方，並取得精準的邊緣探頭訊號
                        let edge_state = if let Some(wv_window) =
                            window.app_handle().get_webview_window(&label)
                        {
                            desktop::enforce_bounds(&wv_window, *position)
                        } else {
                            desktop::EdgeState::default()
                        };

                        // 2. 記憶最後位置
                        desktop::remember_position(window.app_handle(), &label, *position);
                        desktop::update_huddle(window.app_handle());

                        // 3. 廣播邊緣訊號給對應的桌寵，讓他探頭
                        let _ = window.app_handle().emit_to(
                            EventTarget::window(&label),
                            "pet-edge",
                            edge_state,
                        );

                        // 4. 廣播座標，做為日後「貼貼感應」的基準
                        #[derive(Clone, serde::Serialize)]
                        struct PosPayload {
                            x: i32,
                            y: i32,
                        }
                        let payload = PosPayload {
                            x: position.x,
                            y: position.y,
                        };

                        let _ = window.app_handle().emit_to(
                            EventTarget::window("main"),
                            &format!("{}-moved", label),
                            payload.clone(),
                        );
                        let _ = window.app_handle().emit_to(
                            EventTarget::window("main2"),
                            &format!("{}-moved", label),
                            payload,
                        );
                    }
                    tauri::WindowEvent::CloseRequested { .. } => window.app_handle().exit(0),
                    _ => {}
                }
            }
            #[cfg(any(windows, target_os = "macos"))]
            if window.label() == "settings" {
                match event {
                    tauri::WindowEvent::Focused(focused) => {
                        desktop::set_settings_focus(window.app_handle(), *focused);
                    }
                    tauri::WindowEvent::Destroyed => {
                        desktop::set_settings_focus(window.app_handle(), false);
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build BUBU_YIER");

    #[cfg(target_os = "macos")]
    let app = desktop::with_launch_policy(app);

    app.run(|app, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } = &event
        {
            if !has_visible_windows || desktop::pet_needs_recovery(app) {
                desktop::focus_existing(app);
            }
        }
        if matches!(event, tauri::RunEvent::Exit) {
            #[cfg(windows)]
            if let Some(input) = app.try_state::<pet_input::PetInput>() {
                input.stop();
            }
            #[cfg(target_os = "macos")]
            pet_input::macos::stop();
            desktop::flush_settings(app);
        }
    });
}

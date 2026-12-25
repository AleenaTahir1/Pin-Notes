mod clipboard;
mod commands;
mod copies;
mod edge_dock;
mod hidden;
mod hide_all;
mod hotkey;
mod import;
mod pdf;
mod reminders;
mod i18n;
mod settings;
mod storage;
mod spaces;
mod sync;
mod tray;
mod window;

use commands::*;
use settings::SettingsStore;
use storage::NotesStorage;
use tauri::{Emitter, Manager};
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Single-instance MUST be the first plugin registered. It guarantees that
        // launching Pin Notes again (shortcut, autostart, updater relaunch) routes
        // back to the already-running process instead of spawning a second one —
        // which is what was stacking up duplicate icons in the system tray.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // A second launch happened — just surface the existing notes list
            // instead of starting a new instance.
            if let Err(e) = window::create_notes_list_window(app) {
                eprintln!("Failed to focus notes list on second launch: {}", e);
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_positioner::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None::<Vec<&str>>))
        .manage(pdf::PrintPages::default())
        .register_uri_scheme_protocol(pdf::SCHEME, pdf::serve)
        .manage(NotesStorage::new())
        .manage(SettingsStore::new())
        .manage(copies::Copies::new())
        .manage(edge_dock::DockedHidden::default())
        .manage(hidden::HiddenNotes::default())
        .manage(hide_all::HiddenByShortcut::default())
        .manage(clipboard::LastCopy::default())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            set_language,
            create_note,
            update_note,
            delete_note,
            restore_note,
            open_note,
            open_notes_list,
            get_all_notes,
            get_note,
            close_note,
            toggle_pin_note,
            set_note_on_top,
            show_all_notes,
            reveal_note,
            set_obsidian_vault,
            disconnect_obsidian,
            backup_status,
            check_backup_folder,
            copies::next_copy,
            backup_folder_ok,
            sync_obsidian_now,
            get_vault_templates,
            save_image,
            get_data_dir,
            read_image,
            export_note,
            export_file,
            export_pdf,
            import_file,
            set_note_content,
            hidden::hide_note,
            clipboard::copy_note,
            clipboard::last_copy,
            reminders::set_note_reminder,
            reminders::dismiss_reminder,
            edge_dock::snap_note_to_edge,
            edge_dock::reveal_docked_note,
        ])
        .setup(|app| {
            // Pasted images are shown straight from the images folder.
            {
                let storage = app.state::<NotesStorage>();
                let images = storage.images_dir();
                let _ = std::fs::create_dir_all(&images);
                // tidy pictures that were removed from their notes in earlier sessions
                storage.remove_orphan_images(std::time::Duration::from_secs(3600));
                if let Err(e) = app.asset_protocol_scope().allow_directory(&images, true) {
                    eprintln!("[Pin Notes] Could not allow the images folder: {}", e);
                }
            }

            std::thread::spawn(clipboard::tidy);

            // Set up system tray
            if let Err(e) = tray::setup_tray(app.handle()) {
                eprintln!("Failed to setup tray: {}", e);
            }

            // Keep the OS autostart entry in sync with the setting on every launch.
            // Windows auto-launch can silently drop the registry entry after one
            // boot (tauri plugins-workspace #771); re-enabling here heals it.
            {
                use tauri_plugin_autostart::ManagerExt;
                let settings = app.state::<SettingsStore>();
                let manager = app.autolaunch();
                let desired = settings.auto_start();
                let actual = manager.is_enabled().unwrap_or(false);
                if desired != actual {
                    let result = if desired { manager.enable() } else { manager.disable() };
                    if let Err(e) = result {
                        eprintln!("Failed to sync auto start: {}", e);
                    }
                }
            }

            // Register global hotkey (Alt+Shift+N)
            if let Err(e) = hotkey::register_global_hotkey(app.handle()) {
                eprintln!("Failed to register global hotkey: {}", e);
            }

            // Open the notes list window
            if let Err(e) = window::create_notes_list_window(app.handle()) {
                eprintln!("Failed to open notes list: {}", e);
            }

            // Restore previously visible notes
            if let Err(e) = window::restore_all_notes(app.handle()) {
                eprintln!("Failed to restore notes: {}", e);
            }

            // Background writer: edits only touch memory; this saves them (atomically) a
            // few hundred ms later, mirrors changed notes to Obsidian, and tells the notes
            // list to refresh. Typing never waits on the disk.
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    let storage = handle.state::<NotesStorage>();
                    storage.wait_for_change();
                    std::thread::sleep(std::time::Duration::from_millis(400));
                    match storage.flush() {
                        Ok(true) => {
                            let ids = storage.take_changed_ids();
                            if let Some(vault) = handle.state::<SettingsStore>().sync_folder() {
                                let vault = vault.as_path();
                                for id in &ids {
                                    if let Ok(Some(note)) = storage.get_note(id) {
                                        let _ = sync::write_note_file(vault, &note);
                                        sync::copy_images(&note.content, &storage.images_dir(), &vault.join("images"));
                                    }
                                }
                            }
                            let _ = handle.emit_to("notes-list", "notes-changed", ());
                        }
                        Ok(false) => {}
                        Err(e) => {
                            eprintln!("[Pin Notes] Saving notes failed (will retry): {}", e);
                            std::thread::sleep(std::time::Duration::from_secs(2));
                        }
                    }
                });
            }

            // Reminders: check every 10 s and pop up notes that are due (also catches the
            // ones that came due while the app was closed, right after start-up).
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(10));
                    reminders::fire_due(&handle);
                });
            }

            // Background Obsidian sync: every few seconds reconcile storage with the
            // connected vault (no-op when no vault is configured). This is what pulls
            // edits made inside Obsidian back into Pin Notes.
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || loop {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    let settings = handle.state::<SettingsStore>();
                    copies::tick(&handle);
                    if let Some(vault) = settings.sync_folder() {
                        let storage = handle.state::<NotesStorage>();
                        if sync::sync_once(&storage, &vault) {
                            // Open notes pick up the new text (NoteWindow.tsx).
                            let _ = handle.emit("notes-pulled", ());
                        }
                    }
                });
            }

            // If no notes exist yet, create one on first run
            if let Some(storage) = app.try_state::<NotesStorage>() {
                if let Ok(notes) = storage.get_all_notes() {
                    if notes.is_empty() {
                        if let Err(e) = window::spawn_new_note(app.handle(), None) {
                            eprintln!("Failed to create initial note: {}", e);
                        }
                    }
                }
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app_handle, event| match event {
            tauri::RunEvent::ExitRequested { code, api, .. } => {
                // Keep the app alive in the tray ONLY when it's the windows closing
                // (code == None) — so global shortcuts keep working. An explicit Quit
                // from the tray calls `app.exit(0)`, which sets code == Some(0); in that
                // case we must let the app actually exit.
                if code.is_none() {
                    api.prevent_exit();
                }
            }
            // Click on the Dock icon: same as the menu bar icon.
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { has_visible_windows, .. } => {
                if !has_visible_windows || hidden::any(app_handle) {
                    if let Err(e) = hidden::bring_back(app_handle) {
                        eprintln!("Failed to bring a note back: {}", e);
                    }
                }
            }
            // Last chance to write anything typed in the final few hundred ms.
            tauri::RunEvent::Exit => {
                if let Err(e) = app_handle.state::<NotesStorage>().flush() {
                    eprintln!("[Pin Notes] Final save failed: {}", e);
                }
            }
            _ => {}
        });
}

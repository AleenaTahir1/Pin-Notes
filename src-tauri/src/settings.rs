use crate::storage::{data_dir, read_json_with_backup, write_atomic};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;

/// Persisted app settings. Currently just the Obsidian vault folder that notes
/// are mirrored into for two-way sync. Stored next to notes.json.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Settings {
    /// Absolute path to the folder notes are synced with (an Obsidian vault or a
    /// subfolder of one). `None` means sync is off.
    pub vault_path: Option<String>,
    /// When enabled, dragging a note to a screen edge docks it there; leaving it
    /// alone auto-hides it to a thin reveal strip (QQ-style edge docking).
    #[serde(default)]
    pub edge_dock_enabled: bool,
    /// macOS: notes kept on top follow to other desktops and stay over full screen apps.
    #[serde(default = "default_true")]
    pub follow_spaces: bool,
    /// What backup copies are saved as: "md" (two-way sync) or "txt", "pdf", "docx",
    /// "html" (copies only, see copies.rs).
    #[serde(default = "default_format")]
    pub backup_format: String,
    /// Launch Pin Notes automatically when the user signs in to Windows.
    #[serde(default)]
    pub auto_start: bool,
    /// UI language: "zh" or "en". Kept in settings.json so tray labels and
    /// window titles created by Rust can match the frontend on every launch.
    #[serde(default = "default_language")]
    pub language: String,
}

fn default_language() -> String {
    "en".to_string()
}

fn default_true() -> bool {
    true
}

fn default_format() -> String {
    "md".to_string()
}

// Not derived: a derived default has an empty language, which gave brand-new installs a
// Chinese tray menu.
impl Default for Settings {
    fn default() -> Self {
        Self {
            vault_path: None,
            edge_dock_enabled: false,
            follow_spaces: true,
            backup_format: default_format(),
            auto_start: false,
            language: default_language(),
        }
    }
}

pub struct SettingsStore {
    pub data: Mutex<Settings>,
    pub file_path: PathBuf,
}

impl SettingsStore {
    pub fn new() -> Self {
        let file_path = data_dir().join("settings.json");
        let data = read_json_with_backup(&file_path);
        Self {
            data: Mutex::new(data),
            file_path,
        }
    }

    fn save(&self) -> Result<(), String> {
        let json = {
            let data = self.data.lock().map_err(|e| e.to_string())?;
            serde_json::to_string_pretty(&*data).map_err(|e| e.to_string())?
        };
        write_atomic(&self.file_path, json.as_bytes()).map_err(|e| e.to_string())
    }

    pub fn vault_path(&self) -> Option<String> {
        self.data.lock().ok().and_then(|d| d.vault_path.clone())
    }

    pub fn set_vault_path(&self, path: Option<String>) -> Result<(), String> {
        {
            let mut data = self.data.lock().map_err(|e| e.to_string())?;
            data.vault_path = path;
        }
        self.save()
    }

    pub fn snapshot(&self) -> Result<Settings, String> {
        self.data.lock().map(|d| d.clone()).map_err(|e| e.to_string())
    }

    pub fn edge_dock_enabled(&self) -> bool {
        self.data.lock().map(|d| d.edge_dock_enabled).unwrap_or(false)
    }

    pub fn set_edge_dock_enabled(&self, enabled: bool) -> Result<(), String> {
        {
            let mut data = self.data.lock().map_err(|e| e.to_string())?;
            data.edge_dock_enabled = enabled;
        }
        self.save()
    }

    pub fn follow_spaces(&self) -> bool {
        self.data.lock().map(|d| d.follow_spaces).unwrap_or(true)
    }

    pub fn set_follow_spaces(&self, on: bool) -> Result<(), String> {
        self.data.lock().map_err(|e| e.to_string())?.follow_spaces = on;
        self.save()
    }

    pub fn backup_format(&self) -> String {
        self.data.lock().map(|d| d.backup_format.clone()).unwrap_or_else(|_| default_format())
    }

    pub fn set_backup_format(&self, format: &str) -> Result<(), String> {
        if !["md", "txt", "pdf", "docx", "html"].contains(&format) {
            return Err("Unknown file type".into());
        }
        self.data.lock().map_err(|e| e.to_string())?.backup_format = format.to_string();
        self.save()
    }

    /// The folder notes are synced with as Markdown, or None when backup is off or the
    /// folder only gets copies in another file type.
    pub fn sync_folder(&self) -> Option<PathBuf> {
        self.vault_path().filter(|_| self.backup_format() == "md").map(PathBuf::from)
    }

    /// The folder that gets copies in another file type, with that type.
    pub fn copies_folder(&self) -> Option<(PathBuf, String)> {
        let format = self.backup_format();
        self.vault_path().filter(|_| format != "md").map(|p| (PathBuf::from(p), format))
    }

    pub fn auto_start(&self) -> bool {
        self.data.lock().map(|d| d.auto_start).unwrap_or(false)
    }

    pub fn set_auto_start(&self, enabled: bool) -> Result<(), String> {
        {
            let mut data = self.data.lock().map_err(|e| e.to_string())?;
            data.auto_start = enabled;
        }
        self.save()
    }

    pub fn language(&self) -> String {
        let lang = self
            .data
            .lock()
            .map(|d| d.language.clone())
            .unwrap_or_else(|_| default_language());
        if lang == "zh" {
            lang
        } else {
            default_language()
        }
    }

    pub fn set_language(&self, language: String) -> Result<(), String> {
        if language != "zh" && language != "en" {
            return Err("Unsupported language".to_string());
        }
        {
            let mut data = self.data.lock().map_err(|e| e.to_string())?;
            data.language = language;
        }
        self.save()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_install_is_in_english() {
        let store = SettingsStore { data: Mutex::new(Settings::default()), file_path: PathBuf::new() };
        assert_eq!(store.language(), "en");
        store.data.lock().unwrap().language = String::new(); // saved by older versions
        assert_eq!(store.language(), "en");
        store.data.lock().unwrap().language = "zh".into();
        assert_eq!(store.language(), "zh");
    }
}

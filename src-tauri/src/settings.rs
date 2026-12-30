//! Application preferences, persisted under the `settings` key of
//! `config.json` (the same opaque document `config.rs` manages, so
//! `layout` / `bounds` / `migratedFrom` survive untouched). Every field
//! has a default and unknown stored keys are ignored, so a document
//! from a future version degrades instead of breaking startup.
//! `quake_shortcut` is the one setting with a Rust-side side effect:
//! changing it re-registers the global hotkey, so it is deliberately
//! **not** accepted through `save_settings` patches.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Schema version: 2 records the focus/tab shortcut migration as done;
/// see `normalize`.
pub const SCHEMA_VERSION: u32 = 2;

/// The quake toggle's accelerator, in `global-hotkey` syntax.
pub const DEFAULT_QUAKE_SHORTCUT: &str = "alt+`";

/// Bundled Geist Mono variable face; fallbacks keep the terminal
/// legible if a build ever ships without the font.
pub const DEFAULT_FONT_FAMILY: &str =
    "\"Geist Mono Variable\", \"Geist Mono\", ui-monospace, monospace";

/// Terminal colour preset ids. Kept in sync with `src/settings/themes.js`
/// (the renderer refuses to render an unknown id, the backend refuses
/// to store one).
pub const THEMES: [&str; 4] = ["default", "light", "high-contrast", "solarized-dark"];

pub const DEFAULT_THEME: &str = "default";
pub const QUAKE_EDGES: [&str; 4] = ["top", "bottom", "left", "right"];
pub const DEFAULT_QUAKE_EDGE: &str = "top";
pub const DEFAULT_QUAKE_HEIGHT_PERCENT: u32 = 50;
pub const MIN_QUAKE_HEIGHT_PERCENT: u32 = 10;
pub const MAX_QUAKE_HEIGHT_PERCENT: u32 = 100;

pub const MIN_FONT_SIZE: u32 = 8;
pub const MAX_FONT_SIZE: u32 = 32;
pub const DEFAULT_FONT_SIZE: u32 = 14;
pub const MAX_FONT_FAMILY_LEN: usize = 200;

/// Cap so a fat-fingered paste cannot push a 100 kB string into the config.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcuts {
    pub toggle_top_bar: String,
    pub focus_next: String,
    pub focus_previous: String,
    /// In-app keyboard shortcuts, as accelerator strings. The renderer
    /// matches `KeyboardEvent`s against these (`src/platform/shortcuts.js`).
    pub tab_next: String,
    pub tab_previous: String,
    pub terminal_search: String,
    pub open_settings: String,
    pub split_terminal: String,
    pub close_tab: String,
    pub copy_selection: String,
    pub paste: String,
    /// Open the command palette. Not a global binding — the renderer
    /// matches it in-app only.
    pub open_command_palette: String,
    /// Resize the quake window vertically (the renderer calls
    /// `adjust_quake_height` with +5/-5 when these fire). Arrow keys arrive
    /// as `KeyboardEvent.key` = 'ArrowUp'/'ArrowDown'; stored lower-cased.
    pub quake_height_up: String,
    pub quake_height_down: String,
}

impl Default for Shortcuts {
    fn default() -> Self {
        Self {
            toggle_top_bar: "ctrl+t".to_owned(),
            focus_next: "alt+arrowright".to_owned(),
            focus_previous: "alt+arrowleft".to_owned(),
            tab_next: "ctrl+tab".to_owned(),
            tab_previous: "ctrl+shift+tab".to_owned(),
            terminal_search: "ctrl+f".to_owned(),
            open_settings: "ctrl+,".to_owned(),
            split_terminal: "ctrl+shift+d".to_owned(),
            close_tab: "ctrl+w".to_owned(),
            copy_selection: "ctrl+shift+c".to_owned(),
            paste: "ctrl+v".to_owned(),
            open_command_palette: "ctrl+shift+p".to_owned(),
            // Direction is inverted on purpose: ArrowUp decreases the console
            // height, ArrowDown increases it.
            quake_height_up: "ctrl+alt+arrowdown".to_owned(),
            quake_height_down: "ctrl+alt+arrowup".to_owned(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Missing in pre-version documents: field default 0 (not the struct
    /// default, which would stamp the current version and hide them from
    /// one-shot migrations in `normalize`).
    #[serde(default)]
    pub schema_version: u32,
    pub theme: String,
    pub font_family: String,
    pub font_size: u32,
    pub cursor_blink: bool,
    pub default_shell: Option<String>,
    /// Ids of built-in/detected shells the user has disabled.
    /// Missing/empty (the default) means every detected shell is enabled.
    /// A disabled id is hidden from every picker and never launched; it is
    /// inert when no shell with that id is currently detected. Custom
    /// profiles are not listed here and are always available.
    #[serde(default)]
    pub disabled_shells: Vec<String>,
    pub quake_shortcut: String,
    pub quake_edge: String,
    pub quake_height_percent: u32,
    pub editor_minimap: bool,
    /// Default for newly created terminals — whether their scrollback
    /// history is saved automatically. Existing tabs keep their own
    /// per-tab flag; this only seeds new terminals at creation.
    #[serde(default)]
    pub save_history_auto: bool,
    /// Name terminal tabs dynamically from the shell's current folder
    /// (`<shell>: <folder>`), updated on cwd pushes. Off keeps the
    /// initial shell-based names.
    #[serde(default)]
    pub dynamic_tab_names: bool,
    pub shortcuts: Shortcuts,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            theme: DEFAULT_THEME.to_owned(),
            font_family: DEFAULT_FONT_FAMILY.to_owned(),
            font_size: DEFAULT_FONT_SIZE,
            cursor_blink: true,
            default_shell: None,
            disabled_shells: Vec::new(),
            quake_shortcut: DEFAULT_QUAKE_SHORTCUT.to_owned(),
            quake_edge: DEFAULT_QUAKE_EDGE.to_owned(),
            quake_height_percent: DEFAULT_QUAKE_HEIGHT_PERCENT,
            editor_minimap: true,
            save_history_auto: false,
            dynamic_tab_names: false,
            shortcuts: Shortcuts::default(),
        }
    }
}

impl Settings {
    /// Clamp/repair everything a patch or a hand-edited file could get
    /// wrong. Called on load and after every patch, so the persisted and
    /// the rendered values are always the sanitised ones.
    pub fn normalize(mut self) -> Self {
        // Capture the stored version before stamping the current one: it is
        // the only record of whether the one-shot migration already ran.
        let stored_version = self.schema_version;
        self.schema_version = SCHEMA_VERSION;

        if self.font_family.trim().is_empty() {
            self.font_family = DEFAULT_FONT_FAMILY.to_owned();
        }
        if self.font_family.chars().count() > MAX_FONT_FAMILY_LEN {
            self.font_family = self.font_family.chars().take(MAX_FONT_FAMILY_LEN).collect();
        }

        self.font_size = self.font_size.clamp(MIN_FONT_SIZE, MAX_FONT_SIZE);

        if !THEMES.contains(&self.theme.as_str()) {
            self.theme = DEFAULT_THEME.to_owned();
        }

        // An unparseable stored shortcut would fail registration at startup
        // (fatal on Windows), so repair it here, where the document is
        // sanitised, rather than leaving it for the registration step.
        self.quake_shortcut = self.quake_shortcut.trim().to_owned();
        if self
            .quake_shortcut
            .parse::<tauri_plugin_global_shortcut::Shortcut>()
            .is_err()
        {
            self.quake_shortcut = DEFAULT_QUAKE_SHORTCUT.to_owned();
        }

        if !QUAKE_EDGES.contains(&self.quake_edge.as_str()) {
            self.quake_edge = DEFAULT_QUAKE_EDGE.to_owned();
        }
        self.quake_height_percent = self
            .quake_height_percent
            .clamp(MIN_QUAKE_HEIGHT_PERCENT, MAX_QUAKE_HEIGHT_PERCENT);

        // Clean the disabled list (trim, drop empties, dedupe preserving
        // first-seen order) and never keep a default shell that is disabled
        // — `None` falls back to the backend default, which only picks
        // enabled shells. Runs on load as well as after every patch, so a
        // hand-edited or stale document self-heals.
        let mut seen: Vec<String> = Vec::new();
        for id in self
            .disabled_shells
            .iter()
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
        {
            if !seen.contains(&id) {
                seen.push(id);
            }
        }
        self.disabled_shells = seen;
        if self
            .default_shell
            .as_deref()
            .is_some_and(|id| self.disabled_shells.iter().any(|d| d == id))
        {
            self.default_shell = None;
        }

        // One-shot migration: only documents stored before the migration
        // was recorded (`stored_version < SCHEMA_VERSION`) are rewritten,
        // so a user who deliberately rebinds the focus cycle to the old
        // keys afterwards is not reverted. Rebinds the focus cycle when a
        // document still carries the pre-migration defaults for *both*
        // focus bindings, which would collide with the new tab defaults.
        if stored_version < SCHEMA_VERSION
            && self.shortcuts.focus_next == "ctrl+tab"
            && self.shortcuts.focus_previous == "ctrl+shift+tab"
        {
            self.shortcuts.focus_next = "alt+arrowright".to_owned();
            self.shortcuts.focus_previous = "alt+arrowleft".to_owned();
        }

        self
    }

    /// Apply a partial settings object (camelCase keys, as the renderer
    /// sends them). Unknown keys are an error — typos in the settings UI
    /// must surface, not silently vanish. `quakeShortcut` is rejected
    /// here: it needs a live re-registration.
    pub fn apply_patch(&mut self, patch: &Map<String, Value>) -> Result<(), String> {
        for (key, value) in patch {
            match key.as_str() {
                "theme" => {
                    let theme = value.as_str().ok_or("theme must be a string")?;
                    if !THEMES.contains(&theme) {
                        return Err(format!("unknown theme '{theme}'"));
                    }
                    self.theme = theme.to_owned();
                }
                "fontFamily" => {
                    let family = value.as_str().ok_or("fontFamily must be a string")?;
                    if family.trim().is_empty() {
                        return Err("fontFamily must not be empty".to_owned());
                    }
                    self.font_family = family.to_owned();
                }
                "fontSize" => {
                    // Lenient: the UI stepper sends integers, but a hand-edited
                    // document or a stray float should still land sanely.
                    let size = value.as_f64().ok_or("fontSize must be a number")?.round() as i64;
                    self.font_size = size.clamp(MIN_FONT_SIZE as i64, MAX_FONT_SIZE as i64) as u32;
                }
                "cursorBlink" => {
                    self.cursor_blink = value.as_bool().ok_or("cursorBlink must be a boolean")?;
                }
                "editorMinimap" => {
                    self.editor_minimap =
                        value.as_bool().ok_or("editorMinimap must be a boolean")?;
                }
                "saveHistoryAuto" => {
                    self.save_history_auto =
                        value.as_bool().ok_or("saveHistoryAuto must be a boolean")?;
                }
                "dynamicTabNames" => {
                    self.dynamic_tab_names =
                        value.as_bool().ok_or("dynamicTabNames must be a boolean")?;
                }
                "defaultShell" => match value {
                    Value::Null => self.default_shell = None,
                    Value::String(id) => self.default_shell = Some(id.clone()),
                    _ => return Err("defaultShell must be a string or null".to_owned()),
                },
                "disabledShells" => {
                    let Value::Array(ids) = value else {
                        return Err("disabledShells must be an array".to_owned());
                    };
                    let mut parsed = Vec::with_capacity(ids.len());
                    for id in ids {
                        parsed.push(
                            id.as_str()
                                .ok_or("disabledShells must be an array of strings")?
                                .to_owned(),
                        );
                    }
                    self.disabled_shells = parsed;
                }
                "shortcuts" => {
                    let Value::Object(map) = value else {
                        return Err("shortcuts must be an object".to_owned());
                    };
                    self.apply_shortcut_patch(map)?;
                }
                "quakeShortcut" => {
                    return Err(
                        "quakeShortcut is changed through the set_quake_shortcut command"
                            .to_owned(),
                    );
                }
                "quakeEdge" => {
                    let edge = value.as_str().ok_or("quakeEdge must be a string")?;
                    if !QUAKE_EDGES.contains(&edge) {
                        return Err(format!("unknown quake edge '{edge}'"));
                    }
                    self.quake_edge = edge.to_owned();
                }
                "quakeHeightPercent" => {
                    let pct = value
                        .as_f64()
                        .ok_or("quakeHeightPercent must be a number")?;
                    self.quake_height_percent = (pct.round() as i64).clamp(
                        MIN_QUAKE_HEIGHT_PERCENT as i64,
                        MAX_QUAKE_HEIGHT_PERCENT as i64,
                    ) as u32;
                }
                "schemaVersion" => {
                    return Err("schemaVersion is managed by the app".to_owned());
                }
                other => return Err(format!("unknown setting '{other}'")),
            }
        }
        Ok(())
    }

    fn apply_shortcut_patch(&mut self, patch: &Map<String, Value>) -> Result<(), String> {
        for (key, value) in patch {
            let text = value.as_str().ok_or("shortcut must be a string")?;
            if text.trim().is_empty() {
                return Err(format!("shortcut '{key}' must not be empty"));
            }
            match key.as_str() {
                "toggleTopBar" => self.shortcuts.toggle_top_bar = text.to_owned(),
                "focusNext" => self.shortcuts.focus_next = text.to_owned(),
                "focusPrevious" => self.shortcuts.focus_previous = text.to_owned(),
                "tabNext" => self.shortcuts.tab_next = text.to_owned(),
                "tabPrevious" => self.shortcuts.tab_previous = text.to_owned(),
                "terminalSearch" => self.shortcuts.terminal_search = text.to_owned(),
                "openSettings" => self.shortcuts.open_settings = text.to_owned(),
                "splitTerminal" => self.shortcuts.split_terminal = text.to_owned(),
                "closeTab" => self.shortcuts.close_tab = text.to_owned(),
                "copySelection" => self.shortcuts.copy_selection = text.to_owned(),
                "paste" => self.shortcuts.paste = text.to_owned(),
                "openCommandPalette" => self.shortcuts.open_command_palette = text.to_owned(),
                "quakeHeightUp" => self.shortcuts.quake_height_up = text.to_owned(),
                "quakeHeightDown" => self.shortcuts.quake_height_down = text.to_owned(),
                other => return Err(format!("unknown shortcut '{other}'")),
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_match_the_pre_settings_behaviour() {
        let s = Settings::default();
        assert_eq!(s.theme, "default");
        assert_eq!(s.font_family, DEFAULT_FONT_FAMILY);
        assert_eq!(s.font_size, 14);
        assert!(s.cursor_blink);
        assert_eq!(s.default_shell, None);
        assert_eq!(s.quake_shortcut, "alt+`");
        assert_eq!(s.quake_edge, "top");
        assert_eq!(s.quake_height_percent, 50);
        assert!(!s.save_history_auto);
        assert!(!s.dynamic_tab_names);
        assert_eq!(s.shortcuts.toggle_top_bar, "ctrl+t");
        assert_eq!(s.shortcuts.focus_next, "alt+arrowright");
        assert_eq!(s.shortcuts.focus_previous, "alt+arrowleft");
        assert_eq!(s.shortcuts.tab_next, "ctrl+tab");
        assert_eq!(s.shortcuts.tab_previous, "ctrl+shift+tab");
        assert_eq!(s.shortcuts.terminal_search, "ctrl+f");
        assert_eq!(s.shortcuts.open_settings, "ctrl+,");
        assert_eq!(s.shortcuts.split_terminal, "ctrl+shift+d");
        assert_eq!(s.shortcuts.close_tab, "ctrl+w");
        assert_eq!(s.shortcuts.copy_selection, "ctrl+shift+c");
        assert_eq!(s.shortcuts.paste, "ctrl+v");
        assert_eq!(s.shortcuts.open_command_palette, "ctrl+shift+p");
        assert_eq!(s.shortcuts.quake_height_up, "ctrl+alt+arrowdown");
        assert_eq!(s.shortcuts.quake_height_down, "ctrl+alt+arrowup");
    }

    #[test]
    fn a_stored_document_missing_fields_falls_back_to_defaults() {
        let partial = json!({ "fontFamily": "Consolas" });
        let s: Settings = serde_json::from_value::<Settings>(partial)
            .unwrap()
            .normalize();
        assert_eq!(s.font_family, "Consolas");
        assert_eq!(s.font_size, DEFAULT_FONT_SIZE);
        assert_eq!(s.theme, DEFAULT_THEME);
        assert_eq!(s.shortcuts.focus_next, "alt+arrowright");
    }

    #[test]
    fn a_partial_shortcuts_object_falls_back_to_defaults() {
        // A document saved before `splitTerminal` existed: the missing key
        // must not sink the whole settings document.
        let partial = json!({ "shortcuts": { "toggleTopBar": "ctrl+j" } });
        let s: Settings = serde_json::from_value::<Settings>(partial)
            .unwrap()
            .normalize();
        assert_eq!(s.shortcuts.toggle_top_bar, "ctrl+j");
        assert_eq!(s.shortcuts.split_terminal, "ctrl+shift+d");
    }

    #[test]
    fn patch_touches_only_the_listed_fields() {
        let mut s = Settings::default();
        let patch = json!({ "fontFamily": "Cascadia Code", "fontSize": 18 });
        s.apply_patch(patch.as_object().unwrap()).unwrap();
        s = s.normalize();

        assert_eq!(s.font_family, "Cascadia Code");
        assert_eq!(s.font_size, 18);
        assert_eq!(s.theme, DEFAULT_THEME);
        assert_eq!(s.quake_shortcut, DEFAULT_QUAKE_SHORTCUT);
        assert_eq!(s.shortcuts.focus_next, "alt+arrowright");
    }

    #[test]
    fn patch_rejects_unknown_keys() {
        let mut s = Settings::default();
        let err = s
            .apply_patch(&json!({ "fontColour": "red" }).as_object().unwrap().clone())
            .unwrap_err();
        assert!(err.contains("unknown setting"), "{err}");

        let err = s
            .apply_patch(
                &json!({ "shortcuts": { "nope": "ctrl+x" } })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("unknown shortcut"), "{err}");
    }

    #[test]
    fn patch_rejects_the_fields_with_side_effects_or_app_ownership() {
        let mut s = Settings::default();
        let err = s
            .apply_patch(
                &json!({ "quakeShortcut": "ctrl+g" })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("set_quake_shortcut"), "{err}");

        let err = s
            .apply_patch(&json!({ "schemaVersion": 99 }).as_object().unwrap().clone())
            .unwrap_err();
        assert!(err.contains("schemaVersion"), "{err}");
    }

    #[test]
    fn normalize_clamps_and_repairs() {
        let s = Settings {
            font_size: 999,
            font_family: "   ".to_owned(),
            theme: "chartreuse".to_owned(),
            quake_shortcut: "  ".to_owned(),
            ..Default::default()
        }
        .normalize();

        assert_eq!(s.font_size, MAX_FONT_SIZE);
        assert_eq!(s.font_family, DEFAULT_FONT_FAMILY);
        assert_eq!(s.theme, DEFAULT_THEME);
        assert_eq!(s.quake_shortcut, DEFAULT_QUAKE_SHORTCUT);

        let s = Settings {
            font_size: 0,
            ..Default::default()
        }
        .normalize();
        assert_eq!(s.font_size, MIN_FONT_SIZE);

        let s = Settings {
            quake_edge: "middle".to_owned(),
            quake_height_percent: 500,
            ..Default::default()
        }
        .normalize();
        assert_eq!(s.quake_edge, DEFAULT_QUAKE_EDGE);
        assert_eq!(s.quake_height_percent, MAX_QUAKE_HEIGHT_PERCENT);

        let s = Settings {
            quake_height_percent: 1,
            ..Default::default()
        }
        .normalize();
        assert_eq!(s.quake_height_percent, MIN_QUAKE_HEIGHT_PERCENT);
    }

    #[test]
    fn f12_quake_edge_and_height_patch_and_validate() {
        let mut s = Settings::default();
        let patch = json!({ "quakeEdge": "bottom", "quakeHeightPercent": 33 });
        s.apply_patch(patch.as_object().unwrap()).unwrap();
        s = s.normalize();
        assert_eq!(s.quake_edge, "bottom");
        assert_eq!(s.quake_height_percent, 33);
        assert_eq!(s.quake_shortcut, DEFAULT_QUAKE_SHORTCUT);
        assert_eq!(s.theme, DEFAULT_THEME);

        let err = s
            .apply_patch(
                &json!({ "quakeEdge": "sideways" })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("unknown quake edge"), "{err}");

        s.apply_patch(json!({ "quakeHeightPercent": 5 }).as_object().unwrap())
            .unwrap();
        assert_eq!(s.quake_height_percent, MIN_QUAKE_HEIGHT_PERCENT);
    }

    #[test]
    fn quake_height_shortcut_keys_patch_and_validate() {
        let mut s = Settings::default();
        let patch = json!({ "shortcuts": {
            "quakeHeightUp": "ctrl+alt+arrowup",
            "quakeHeightDown": "ctrl+alt+pagedown"
        } });
        s.apply_patch(patch.as_object().unwrap()).unwrap();
        assert_eq!(s.shortcuts.quake_height_up, "ctrl+alt+arrowup");
        assert_eq!(s.shortcuts.quake_height_down, "ctrl+alt+pagedown");
        assert_eq!(s.shortcuts.toggle_top_bar, "ctrl+t");

        let err = s
            .apply_patch(
                &json!({ "shortcuts": { "quakeHeightUp": "  " } })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("must not be empty"), "{err}");
    }

    #[test]
    fn shortcut_patch_merges_key_by_key() {
        let mut s = Settings::default();
        let patch = json!({ "shortcuts": { "focusNext": "alt+right" } });
        s.apply_patch(patch.as_object().unwrap()).unwrap();

        assert_eq!(s.shortcuts.focus_next, "alt+right");
        assert_eq!(s.shortcuts.focus_previous, "alt+arrowleft");

        let err = s
            .apply_patch(
                &json!({ "shortcuts": { "focusNext": "  " } })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("must not be empty"), "{err}");
    }

    #[test]
    fn f23_tab_shortcut_keys_patch_and_validate() {
        let mut s = Settings::default();
        let patch = json!({ "shortcuts": {
            "tabNext": "ctrl+arrowdown",
            "tabPrevious": "ctrl+arrowup"
        } });
        s.apply_patch(patch.as_object().unwrap()).unwrap();
        assert_eq!(s.shortcuts.tab_next, "ctrl+arrowdown");
        assert_eq!(s.shortcuts.tab_previous, "ctrl+arrowup");
        assert_eq!(s.shortcuts.focus_next, "alt+arrowright");
        assert_eq!(s.shortcuts.toggle_top_bar, "ctrl+t");

        let err = s
            .apply_patch(
                &json!({ "shortcuts": { "tabNext": "  " } })
                    .as_object()
                    .unwrap()
                    .clone(),
            )
            .unwrap_err();
        assert!(err.contains("must not be empty"), "{err}");
    }

    #[test]
    fn f23_migration_rebinds_stale_focus_defaults() {
        // A stored document from before the focus/tab migration carries the
        // old component-focus defaults (`ctrl+tab` / `ctrl+shift+tab`).
        // Those keys now belong to tab navigation, so `normalize()` rebinds
        // the focus cycle to alt+arrows instead of leaving a collision.
        let stored = json!({
            "shortcuts": { "focusNext": "ctrl+tab", "focusPrevious": "ctrl+shift+tab" }
        });
        let s: Settings = serde_json::from_value::<Settings>(stored)
            .unwrap()
            .normalize();
        assert_eq!(s.shortcuts.focus_next, "alt+arrowright");
        assert_eq!(s.shortcuts.focus_previous, "alt+arrowleft");
        assert_eq!(s.shortcuts.tab_next, "ctrl+tab");
        assert_eq!(s.shortcuts.tab_previous, "ctrl+shift+tab");

        let s2 = s.clone().normalize();
        assert_eq!(s2.shortcuts.focus_next, "alt+arrowright");

        // A user who customised only one focus binding is left alone (no
        // collision to resolve, and their intent is preserved).
        let stored = json!({
            "shortcuts": { "focusNext": "ctrl+tab", "focusPrevious": "ctrl+j" }
        });
        let s: Settings = serde_json::from_value::<Settings>(stored)
            .unwrap()
            .normalize();
        assert_eq!(s.shortcuts.focus_next, "ctrl+tab");
        assert_eq!(s.shortcuts.focus_previous, "ctrl+j");
    }

    #[test]
    fn normalize_repairs_an_unparseable_quake_shortcut() {
        let s = Settings {
            quake_shortcut: "ctrl+definitely-not-a-key".to_owned(),
            ..Default::default()
        }
        .normalize();
        assert_eq!(s.quake_shortcut, DEFAULT_QUAKE_SHORTCUT);

        let s = Settings {
            quake_shortcut: "ctrl+shift+g".to_owned(),
            ..Default::default()
        }
        .normalize();
        assert_eq!(s.quake_shortcut, "ctrl+shift+g");
    }

    #[test]
    fn f23_migration_is_one_shot_once_schema_is_current() {
        // A document already stamped with the current schema version keeps
        // the old focus bindings: the migration ran when it was written, so
        // these are the user's deliberate choice.
        let stored = json!({
            "schemaVersion": SCHEMA_VERSION,
            "shortcuts": { "focusNext": "ctrl+tab", "focusPrevious": "ctrl+shift+tab" }
        });
        let s: Settings = serde_json::from_value::<Settings>(stored)
            .unwrap()
            .normalize();
        assert_eq!(s.shortcuts.focus_next, "ctrl+tab");
        assert_eq!(s.shortcuts.focus_previous, "ctrl+shift+tab");
    }

    #[test]
    fn f3_shortcut_keys_patch_and_validate() {
        let mut s = Settings::default();
        let patch = json!({ "shortcuts": {
            "closeTab": "ctrl+q",
            "copySelection": "ctrl+c", "paste": "shift+insert"
        } });
        s.apply_patch(patch.as_object().unwrap()).unwrap();
        assert_eq!(s.shortcuts.close_tab, "ctrl+q");
        assert_eq!(s.shortcuts.copy_selection, "ctrl+c");
        assert_eq!(s.shortcuts.paste, "shift+insert");
        assert_eq!(s.shortcuts.toggle_top_bar, "ctrl+t");
    }

    #[test]
    fn stale_tab_jump_keys_in_a_stored_document_are_ignored() {
        // Old config files may still carry removed tab-jump keys (`tabJump`
        // array and `tabJumpN`). Unknown keys must not sink deserialisation.
        let stored = json!({
            "shortcuts": { "tabJump": ["ctrl+1", "ctrl+2"], "tabJump3": "alt+3" }
        });
        let s: Settings = serde_json::from_value::<Settings>(stored)
            .unwrap()
            .normalize();
        assert_eq!(s.shortcuts.close_tab, "ctrl+w"); // defaults intact
        assert_eq!(s.shortcuts.copy_selection, "ctrl+shift+c");
    }

    #[test]
    fn disabled_shells_default_empty_and_missing_field_migrates() {
        let s: Settings = serde_json::from_value::<Settings>(json!({ "fontSize": 18 }))
            .unwrap()
            .normalize();
        assert_eq!(s.disabled_shells, Vec::<String>::new());
        assert_eq!(Settings::default().disabled_shells, Vec::<String>::new());
    }

    #[test]
    fn disabled_shells_patch_normalises_and_clears_a_disabled_default() {
        let mut s = Settings::default();
        s.apply_patch(
            &json!({ "defaultShell": "zsh", "disabledShells": [" zsh ", "fish", "fish", "", "  "] })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        s = s.normalize();
        assert_eq!(s.disabled_shells, vec!["zsh", "fish"]);
        assert_eq!(s.default_shell, None);

        let mut s = Settings::default();
        s.apply_patch(
            &json!({ "defaultShell": "bash", "disabledShells": ["zsh"] })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        s = s.normalize();
        assert_eq!(s.default_shell.as_deref(), Some("bash"));
        assert_eq!(s.disabled_shells, vec!["zsh"]);

        let mut s = Settings::default();
        assert!(s
            .apply_patch(
                &json!({ "disabledShells": "zsh" })
                    .as_object()
                    .unwrap()
                    .clone()
            )
            .is_err());
        assert!(s
            .apply_patch(
                &json!({ "disabledShells": [1, 2] })
                    .as_object()
                    .unwrap()
                    .clone()
            )
            .is_err());
    }

    #[test]
    fn save_history_auto_defaults_off_and_missing_field_migrates() {
        let s: Settings = serde_json::from_value::<Settings>(json!({ "fontSize": 18 }))
            .unwrap()
            .normalize();
        assert!(!s.save_history_auto);
        assert!(!Settings::default().save_history_auto);
    }

    #[test]
    fn save_history_auto_patch_round_trips_and_rejects_non_bool() {
        let mut s = Settings::default();
        s.apply_patch(
            &json!({ "saveHistoryAuto": true })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        s = s.normalize();
        assert!(s.save_history_auto);
        let value = serde_json::to_value(&s).unwrap();
        assert_eq!(value["saveHistoryAuto"], json!(true));

        s.apply_patch(
            &json!({ "saveHistoryAuto": false })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert!(!s.save_history_auto);

        assert!(s
            .apply_patch(
                &json!({ "saveHistoryAuto": "yes" })
                    .as_object()
                    .unwrap()
                    .clone()
            )
            .is_err());
    }

    #[test]
    fn dynamic_tab_names_defaults_off_and_missing_field_migrates() {
        let s: Settings = serde_json::from_value::<Settings>(json!({ "fontSize": 18 }))
            .unwrap()
            .normalize();
        assert!(!s.dynamic_tab_names);
        assert!(!Settings::default().dynamic_tab_names);
    }

    #[test]
    fn dynamic_tab_names_patch_round_trips_and_rejects_non_bool() {
        let mut s = Settings::default();
        s.apply_patch(
            &json!({ "dynamicTabNames": true })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        s = s.normalize();
        assert!(s.dynamic_tab_names);
        let value = serde_json::to_value(&s).unwrap();
        assert_eq!(value["dynamicTabNames"], json!(true));

        s.apply_patch(
            &json!({ "dynamicTabNames": false })
                .as_object()
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert!(!s.dynamic_tab_names);

        assert!(s
            .apply_patch(
                &json!({ "dynamicTabNames": "yes" })
                    .as_object()
                    .unwrap()
                    .clone()
            )
            .is_err());
    }

    #[test]
    fn themes_list_matches_the_renderer_presets() {
        // If this fails, update `src/settings/themes.js` (or vice versa).
        assert_eq!(
            THEMES,
            ["default", "light", "high-contrast", "solarized-dark"]
        );
    }
}

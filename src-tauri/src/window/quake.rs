//! Alt+` toggle: visible+focused → slide out and hide, visible+unfocused
//! → focus, hidden → show and focus. Windows slides in 9 frames (60 fps,
//! 150 ms, floored interpolation), parking fully off-screen before
//! `show()`; Linux toggles instantly, since Muffin clamps managed windows
//! to the work area. `animating` suppresses `bounds::save` mid-slide, and
//! `generation` invalidates superseded animation/activation threads.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
#[cfg(not(target_os = "linux"))]
use std::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::config::Config;
use crate::settings::{MAX_QUAKE_HEIGHT_PERCENT, MIN_QUAKE_HEIGHT_PERCENT};
use crate::state::AppState;
use crate::window::activate::activate;

/// Toggle debounce: a press within this window is ignored, so one
/// physical press cannot queue two toggles.
pub const TOGGLE_DEBOUNCE_MS: u64 = 250;

/// 60 fps × 150 ms = 9 frames, linear, floored.
#[cfg(any(not(target_os = "linux"), test))]
const FRAMES: u32 = 9;
#[cfg(not(target_os = "linux"))]
const FRAME_DELAY: Duration = Duration::from_nanos(16_666_667);

/// Shared toggle state (shortcut handler, run loop, animation threads).
#[derive(Default)]
pub struct QuakeCtl {
    /// True while a Windows slide is in flight; `bounds::save` is gated
    /// on it in the run loop. Linux never sets it.
    pub animating: AtomicBool,
    /// Bumped on every animation start / instant toggle; a stale
    /// thread/worker exits without clearing `animating` or activating.
    pub generation: AtomicU64,
    /// Unix ms of the last accepted toggle, for the debounce.
    pub last_toggle_ms: AtomicU64,
}

impl QuakeCtl {
    pub fn new() -> Self {
        Self::default()
    }
}

/// Linear interpolation with per-frame flooring. `frame` runs
/// `0..=FRAMES`; axis-agnostic (left/right edges move x too).
#[cfg(any(not(target_os = "linux"), test))]
pub fn slide_y(start: i32, end: i32, frame: u32) -> i32 {
    let step = (end - start) as f64 / FRAMES as f64;
    (start as f64 + step * frame as f64).floor() as i32
}

/// Toggle due when at least `TOGGLE_DEBOUNCE_MS` passed since the last
/// accepted one; `saturating_sub` keeps a backwards clock jump blocked.
pub fn toggle_due(last_toggle_ms: u64, now_ms: u64) -> bool {
    now_ms.saturating_sub(last_toggle_ms) >= TOGGLE_DEBOUNCE_MS
}

fn unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Register the toggle handler for `shortcut` on the app's global-shortcut
/// plugin. Used at startup (`lib.rs`) and by `set_quake_shortcut` when the
/// user rebinds it in settings.
pub fn register(app: &tauri::AppHandle, shortcut: &str) -> Result<(), String> {
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(shortcut, move |_app, _shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            let Some(window) = handle.get_webview_window(crate::WINDOW_LABEL) else {
                return;
            };
            let state = handle.state::<AppState>();
            toggle(
                &window,
                state.focused.load(Ordering::SeqCst),
                &state.config,
                &state.quake,
            );
        })
        .map_err(|e| e.to_string())
}

pub fn toggle(window: &WebviewWindow, focused: bool, config: &Config, ctl: &Arc<QuakeCtl>) {
    let now = unix_ms();
    if !toggle_due(ctl.last_toggle_ms.load(Ordering::SeqCst), now) {
        return;
    }
    ctl.last_toggle_ms.store(now, Ordering::SeqCst);

    let visible = window.is_visible().unwrap_or(false);
    // Decide focus from `_NET_ACTIVE_WINDOW`, not the `Focused` event:
    // the event can lag or be missed while the main loop is busy, leaving
    // `state.focused` stale-false and every press re-focusing. Fall back
    // to the event state when no X11 answer is available.
    #[cfg(target_os = "linux")]
    let focused = if visible {
        crate::window::activate::is_active(window).unwrap_or(focused)
    } else {
        focused
    };

    if visible {
        if focused {
            slide(window, config, ctl, false);
        } else {
            // Visible but not focused: bring it to front, no animation.
            let _ = window.set_focus();
            // `set_focus` alone is denied by Muffin's focus-stealing
            // prevention, so also send the EWMH activation.
            activate(window);
        }
    } else {
        slide(window, config, ctl, true);
    }
}

/// The monitor rect `(x, y, width, height)` the window is on, or `None`
/// (caller falls back to a plain show/hide). Uses the window's current
/// monitor, so the slide targets the monitor it last opened on.
pub(crate) fn monitor_rect(window: &WebviewWindow) -> Option<(i32, i32, u32, u32)> {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())?;
    let position = monitor.position();
    let size = monitor.size();
    Some((position.x, position.y, size.width, size.height))
}

/// Quake target and off-screen park positions, derived from the monitor
/// rect, current rect, configured edge and height percentage (physical
/// pixels). `top`/`bottom`: full monitor width, pinned flush to the edge;
/// `left`/`right`: current width (capped to the monitor), vertically
/// centred. The percentage is clamped here too, so a hand-edited config
/// cannot push the window off-screen.
pub struct QuakeGeometry {
    /// Where the window comes to rest: `(x, y, width, height)`.
    pub target: (i32, i32, u32, u32),
    /// Fully off-screen parking position on the slide axis.
    #[cfg_attr(target_os = "linux", allow(dead_code))]
    pub park: (i32, i32),
}

pub fn quake_geometry(
    monitor: (i32, i32, u32, u32),
    window: (i32, i32, u32, u32),
    edge: &str,
    height_percent: u32,
) -> QuakeGeometry {
    let (mx, my, mw, mh) = monitor;
    let ww = window.2; // current window width (x, y, width, height)
    let pct = height_percent.clamp(MIN_QUAKE_HEIGHT_PERCENT, MAX_QUAKE_HEIGHT_PERCENT);
    let h = (((mh as f64) * (pct as f64)) / 100.0).round().max(1.0) as u32;
    let h = h.min(mh);
    // Side edges keep the current width, capped to the monitor.
    let w = match edge {
        "top" | "bottom" => mw,
        _ => ww.min(mw).max(1),
    };
    let (tx, ty) = match edge {
        "bottom" => (mx, my + mh as i32 - h as i32),
        "left" => (mx, my + (mh as i32 - h as i32) / 2),
        "right" => (mx + mw as i32 - w as i32, my + (mh as i32 - h as i32) / 2),
        // "top" and unrecognised edges: flush to the top-left.
        _ => (mx, my),
    };
    let park = match edge {
        "bottom" => (tx, my + mh as i32),
        "left" => (mx - w as i32, ty),
        "right" => (mx + mw as i32, ty),
        _ => (tx, my - h as i32),
    };
    QuakeGeometry {
        target: (tx, ty, w, h),
        park,
    }
}

/// Quake geometry from the window's current position/size, monitor and
/// fresh settings, or `None` when unplaceable (maximized, or no
/// position/size/monitor) — callers fall back to the plain toggle.
fn quake_geometry_for(
    window: &WebviewWindow,
    config: &Config,
) -> Option<(QuakeGeometry, (i32, i32))> {
    if window.is_maximized().unwrap_or(true) {
        return None;
    }
    let pos = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    let monitor = monitor_rect(window)?;
    let settings = config.get_settings();
    let geo = quake_geometry(
        monitor,
        (pos.x, pos.y, size.width, size.height),
        &settings.quake_edge,
        settings.quake_height_percent,
    );
    Some((geo, (pos.x, pos.y)))
}

/// Linux instant toggle, no slide: apply the slide's target size/position
/// (never the park), then show/focus or hide. No animation thread or
/// sleeps, and `animating` stays unset so `Resized`/`Moved` persist
/// bounds; no synchronous `bounds::save`, which could persist the
/// pre-apply position. Every toggle bumps `generation` first, and show
/// defers EWMH activation to a worker (see `spawn_deferred_activate`).
#[cfg(target_os = "linux")]
fn instant(
    window: &WebviewWindow,
    config: &Config,
    ctl: &Arc<QuakeCtl>,
    show: bool,
    geo: &QuakeGeometry,
) {
    let gen = ctl.generation.fetch_add(1, Ordering::SeqCst) + 1;
    if show {
        let _ = window.set_size(PhysicalSize::new(geo.target.2, geo.target.3));
        let _ = window.set_position(PhysicalPosition::new(geo.target.0, geo.target.1));
        let _ = window.show();
        let _ = window.set_focus();
        spawn_deferred_activate(window, ctl, gen);
    } else {
        let _ = window.hide();
        config.flush();
    }
}

/// Schedule EWMH activation on a `quake-activate` worker instead of
/// calling `activate` inline: its XID retry sleeps on the calling
/// thread and would stall the main loop that must process the pending
/// `show()`/map. The worker re-checks `generation` and visibility, so a
/// superseded show cannot re-focus a window a newer toggle hid.
#[cfg(target_os = "linux")]
fn spawn_deferred_activate(window: &WebviewWindow, ctl: &Arc<QuakeCtl>, gen: u64) {
    let win = window.clone();
    let ctl = Arc::clone(ctl);
    if let Err(e) = std::thread::Builder::new()
        .name("quake-activate".to_owned())
        .spawn(move || {
            if ctl.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            if !win.is_visible().unwrap_or(false) {
                return;
            }
            activate(&win);
        })
    {
        eprintln!("WARN: quake-activate thread spawn failed: {e}");
    }
}

/// Quake toggle entry point: shared geometry resolution, then the instant
/// path on Linux and the 9-frame slide on other platforms.
fn slide(window: &WebviewWindow, config: &Config, ctl: &Arc<QuakeCtl>, show: bool) {
    let Some(geo_and_pos) = quake_geometry_for(window, config) else {
        plain(window, config, ctl, show);
        return;
    };

    #[cfg(target_os = "linux")]
    {
        instant(window, config, ctl, show, &geo_and_pos.0);
    }

    #[cfg(not(target_os = "linux"))]
    slide_animated(window, config, ctl, show, geo_and_pos.0, geo_and_pos.1);
}

/// Windows slide: park off-screen, move through `FRAMES` frames to the
/// target (show) or back to the park spot, then hide. Runs on a thread;
/// `animating`/`generation` guard saved bounds and newer toggles.
#[cfg(not(target_os = "linux"))]
fn slide_animated(
    window: &WebviewWindow,
    config: &Config,
    ctl: &Arc<QuakeCtl>,
    show: bool,
    geo: QuakeGeometry,
    current_pos: (i32, i32),
) {
    // Show: park off-screen, slide to target. Hide: slide from current
    // position back to the park spot, then hide.
    let (start_x, start_y) = if show { geo.park } else { current_pos };
    let (end_x, end_y) = if show {
        (geo.target.0, geo.target.1)
    } else {
        geo.park
    };

    let gen = ctl.generation.fetch_add(1, Ordering::SeqCst) + 1;
    ctl.animating.store(true, Ordering::SeqCst);

    if show {
        // Resize before parking so the first visible frame is the right
        // size (frameless: outer == inner).
        let _ = window.set_size(PhysicalSize::new(geo.target.2, geo.target.3));
        let _ = window.set_position(PhysicalPosition::new(start_x, start_y));
        let _ = window.show();
        let _ = window.set_focus();
        // May run before the map lands; the animation thread re-activates
        // after the slide if still inactive.
        activate(window);
    }

    let win = window.clone();
    let cfg = config.clone();
    let thread_ctl = Arc::clone(ctl);
    if let Err(e) = std::thread::Builder::new()
        .name("quake-slide".to_owned())
        .spawn(move || {
            for frame in 0..=FRAMES {
                // Frame 0 lands immediately; each later frame one tick
                // later, spanning FRAMES × 16.67 ms ≈ 150 ms.
                if frame > 0 {
                    std::thread::sleep(FRAME_DELAY);
                }
                if thread_ctl.generation.load(Ordering::SeqCst) != gen {
                    // Superseded: the newer toggle owns `animating`.
                    return;
                }
                let x = slide_y(start_x, end_x, frame);
                let y = slide_y(start_y, end_y, frame);
                let _ = win.set_position(PhysicalPosition::new(x, y));
            }

            // Re-check after the loop: a toggle may have superseded this
            // slide, and a stale show thread must not re-show a window
            // the newer hide put away.
            if thread_ctl.generation.load(Ordering::SeqCst) != gen {
                return;
            }
            if show {
                // Re-activate once mapped (the first attempt can race the
                // map), but only if inactive: re-sending to the active
                // window bounces focus and can break the next hide.
                if !crate::window::activate::is_active(&win).unwrap_or(false) {
                    activate(&win);
                }
                // Persist the explicit target: the final `set_position`
                // may still be queued, so the live position may be stale.
                cfg.set_bounds(crate::config::Bounds {
                    x: geo.target.0,
                    y: geo.target.1,
                    width: geo.target.2,
                    height: geo.target.3,
                    scale_factor: win.scale_factor().unwrap_or(1.0),
                });
            } else {
                // Persist the on-screen target before hiding, so the park
                // rect never reaches config via a `Moved` event.
                cfg.set_bounds(crate::config::Bounds {
                    x: geo.target.0,
                    y: geo.target.1,
                    width: geo.target.2,
                    height: geo.target.3,
                    scale_factor: win.scale_factor().unwrap_or(1.0),
                });
                let _ = win.hide();
                // Webview survives `hide()` (PTYs keep running); flush
                // the geometry now.
                cfg.flush();
            }
            // Clear last, so a `Moved` event for the final frame is
            // still skipped by the run loop.
            thread_ctl.animating.store(false, Ordering::SeqCst);
        })
    {
        // No animation thread: drop the guard and settle on the target
        // (show) or hidden (hide).
        ctl.animating.store(false, Ordering::SeqCst);
        eprintln!("WARN: quake-slide thread spawn failed: {e}");
        if show {
            let _ = window.set_size(PhysicalSize::new(geo.target.2, geo.target.3));
            let _ = window.set_position(PhysicalPosition::new(geo.target.0, geo.target.1));
            let _ = window.show();
            let _ = window.set_focus();
        } else {
            let _ = window.hide();
        }
        config.flush();
    }
}

/// Fallback plain show/hide when no quake geometry can be resolved.
fn plain(window: &WebviewWindow, config: &Config, ctl: &Arc<QuakeCtl>, show: bool) {
    if show {
        let _ = window.show();
        let _ = window.set_focus();
        #[cfg(target_os = "linux")]
        {
            // EWMH activation, deferred to a worker for the same reason
            // as in `instant`.
            let gen = ctl.generation.fetch_add(1, Ordering::SeqCst) + 1;
            spawn_deferred_activate(window, ctl, gen);
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = ctl;
            activate(window);
        }
    } else {
        let _ = window.hide();
        config.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slide_y_hits_both_endpoints_and_is_linear_in_between() {
        assert_eq!(slide_y(40, 640, 0), 40);
        assert_eq!(slide_y(40, 640, FRAMES), 640);
        assert_eq!(slide_y(640, -300, 0), 640);
        assert_eq!(slide_y(640, -300, FRAMES), -300);

        assert_eq!(slide_y(0, 100, 4), 44);
        assert_eq!(slide_y(0, 100, 5), 55);
        // Flooring, not rounding: 0.9 must not become 1.
        assert_eq!(slide_y(0, 1, 1), 0);
    }

    #[test]
    fn toggle_debounce_blocks_rapid_repeats() {
        assert!(toggle_due(0, 1_000));
        assert!(!toggle_due(1_000, 1_249));
        assert!(toggle_due(1_000, 1_250));
        // A backwards clock jump saturates to 0 and stays blocked rather
        // than letting a toggle through.
        assert!(!toggle_due(5_000, 100));
    }

    #[test]
    fn quake_ctl_starts_idle() {
        let ctl = QuakeCtl::new();
        assert!(!ctl.animating.load(Ordering::SeqCst));
        assert_eq!(ctl.generation.load(Ordering::SeqCst), 0);
        assert_eq!(ctl.last_toggle_ms.load(Ordering::SeqCst), 0);
    }

    // 1920×1080 monitor at the origin, window 1920×540 at (0, 0).
    const MON: (i32, i32, u32, u32) = (0, 0, 1920, 1080);
    const WIN: (i32, i32, u32, u32) = (0, 0, 1920, 540);

    #[test]
    fn top_edge_parks_above_and_targets_monitor_top() {
        let g = quake_geometry(MON, WIN, "top", 50);
        assert_eq!(g.target, (0, 0, 1920, 540));
        assert_eq!(g.park, (0, -540));
    }

    #[test]
    fn bottom_edge_parks_below_and_targets_monitor_bottom() {
        let g = quake_geometry(MON, WIN, "bottom", 50);
        assert_eq!(g.target, (0, 1080 - 540, 1920, 540));
        assert_eq!(g.park, (0, 1080));
    }

    #[test]
    fn left_and_right_edges_keep_width_and_centre_vertically() {
        let l = quake_geometry(MON, WIN, "left", 50);
        assert_eq!(l.target, (0, (1080 - 540) / 2, 1920, 540));
        assert_eq!(l.park, (-1920, (1080 - 540) / 2));

        let r = quake_geometry(MON, WIN, "right", 50);
        assert_eq!(r.target, (1920 - 1920, (1080 - 540) / 2, 1920, 540));
        assert_eq!(r.park, (1920, (1080 - 540) / 2));
    }

    #[test]
    fn height_percent_drives_height_and_is_clamped() {
        assert_eq!(quake_geometry(MON, WIN, "top", 25).target.3, 270);
        assert_eq!(quake_geometry(MON, WIN, "top", 100).target.3, 1080);
        // Out-of-range values clamp (5 % → 10 % = 108).
        assert_eq!(quake_geometry(MON, WIN, "top", 5).target.3, 108);
        assert_eq!(quake_geometry(MON, WIN, "top", 500).target.3, 1080);
    }

    #[test]
    fn side_edges_never_exceed_the_monitor_width() {
        let wide: (i32, i32, u32, u32) = (0, 0, 3000, 540);
        let g = quake_geometry(MON, wide, "right", 50);
        assert_eq!(g.target.2, 1920);
        assert_eq!(g.target.0, 0);
    }

    #[test]
    fn geometry_respects_monitor_origin() {
        let mon = (-1920, 0, 1920, 1080);
        let win = (-1920, 0, 1920, 540);
        let g = quake_geometry(mon, win, "bottom", 50);
        assert_eq!(g.target, (-1920, 1080 - 540, 1920, 540));
        assert_eq!(g.park, (-1920, 1080));
    }
}

//! Window geometry: defaults, validation and scale-factor handling.

use tauri::{Monitor, WebviewWindow};

use crate::config::{Bounds, Config};

/// Fallback for the pathological case where no monitor can be enumerated.
const FALLBACK: Bounds = Bounds {
    x: 0,
    y: 0,
    width: 1280,
    height: 720,
    scale_factor: 1.0,
};

/// Primary display full width × half height, at the display's origin
/// (`windowUtils.js:3-11`).
pub fn default_bounds(m: &Monitor) -> Bounds {
    let position = m.position();
    let size = m.size();
    Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height / 2,
        scale_factor: m.scale_factor(),
    }
}

/// The monitor to base geometry on: the one under the window, else the primary.
fn target_monitor(window: &WebviewWindow) -> Option<Monitor> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
}

/// Rescales a saved physical size for a changed display scale factor.
/// `saved_scale <= 0` is explicit corruption (a missing field fails
/// deserialization outright): keep the size rather than rescale by a
/// guess. Position is not rescaled — see `resolve`.
fn rescaled_size(width: u32, height: u32, saved_scale: f64, current_scale: f64) -> (u32, u32) {
    let ratio = if saved_scale > 0.0 {
        current_scale / saved_scale
    } else {
        1.0
    };
    (
        ((width as f64) * ratio).round().max(1.0) as u32,
        ((height as f64) * ratio).round().max(1.0) as u32,
    )
}

/// The rect centre in `i64`, so a hand-edited extreme `x`/`y` cannot
/// overflow the addition. `None` for a degenerate (zero-size) rect.
fn rect_centre(x: i32, y: i32, width: u32, height: u32) -> Option<(i64, i64)> {
    if width == 0 || height == 0 {
        return None;
    }
    Some((
        x as i64 + (width / 2) as i64,
        y as i64 + (height / 2) as i64,
    ))
}

fn centre_in_monitor(centre: (i64, i64), monitor: (i32, i32, i32, i32)) -> bool {
    let (mx, my, mw, mh) = monitor;
    let (cx, cy) = centre;
    cx >= mx as i64 && cx < mx as i64 + mw as i64 && cy >= my as i64 && cy < my as i64 + mh as i64
}

/// True when the rect's centre falls inside any monitor rect. A
/// centre off-screen is unreachable by dragging, so it is rejected even
/// if the top-left is on-screen. An empty monitor list (transient
/// enumeration failure) is never rejected.
fn centre_on_screen(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[(i32, i32, i32, i32)],
) -> bool {
    let Some(centre) = rect_centre(x, y, width, height) else {
        return false;
    };
    monitors.is_empty() || monitors.iter().any(|&m| centre_in_monitor(centre, m))
}

/// Index of the monitor containing the saved rect's centre, or `None`.
/// Rescaling must use *this* monitor's scale factor, not the (possibly
/// primary) monitor under the freshly built window — they differ on
/// mixed-DPI setups.
fn monitor_containing_centre(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    monitors: &[(i32, i32, i32, i32)],
) -> Option<usize> {
    let centre = rect_centre(x, y, width, height)?;
    monitors.iter().position(|&m| centre_in_monitor(centre, m))
}

/// Saved bounds if they still make sense, rescaled to the current display.
/// Only the size is rescaled: the saved physical position still points at
/// the same desktop region, and rescaling it would move the window
/// relative to monitors. An unusable stale position is rejected by the
/// centre test.
pub fn resolve(window: &WebviewWindow, saved: Option<Bounds>) -> Bounds {
    let monitors = window.available_monitors().unwrap_or_default();

    let Some(monitor) = target_monitor(window) else {
        return saved.unwrap_or(FALLBACK);
    };

    let Some(bounds) = saved else {
        return default_bounds(&monitor);
    };

    if bounds.width == 0 || bounds.height == 0 {
        return default_bounds(&monitor);
    }

    let rects: Vec<(i32, i32, i32, i32)> = monitors
        .iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            (p.x, p.y, s.width as i32, s.height as i32)
        })
        .collect();

    // Rescale against the monitor that held the saved rect; fall back
    // to the window's monitor only when none contains the saved centre.
    let current_scale =
        monitor_containing_centre(bounds.x, bounds.y, bounds.width, bounds.height, &rects)
            .and_then(|i| monitors.get(i))
            .map(|m| m.scale_factor())
            .unwrap_or_else(|| monitor.scale_factor());
    let (width, height) = rescaled_size(
        bounds.width,
        bounds.height,
        bounds.scale_factor,
        current_scale,
    );

    if !centre_on_screen(bounds.x, bounds.y, width, height, &rects) {
        return default_bounds(&monitor);
    }

    Bounds {
        x: bounds.x,
        y: bounds.y,
        width,
        height,
        scale_factor: current_scale,
    }
}

/// Persist the current geometry (called from `Resized`/`Moved`; the
/// config writer debounces disk writes). Skipped while maximized, and
/// while minimized, whose placeholder rect (`-32000` position) would
/// restore as a stuck window. Saves outer position + inner size, which
/// is what `setup` restores; equal for a frameless window.
pub fn save(window: &WebviewWindow, config: &Config) {
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }

    let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };

    config.set_bounds(Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale_factor: window.scale_factor().unwrap_or(1.0),
    });
}

/// Convenience for `setup`: resolve from the saved document.
pub fn resolve_saved(window: &WebviewWindow, config: &Config) -> Bounds {
    resolve(window, config.get_bounds())
}

#[cfg(test)]
mod tests {
    use super::*;

    // A single 1920×1080 display at the origin — the common case.
    const ONE_MONITOR: [(i32, i32, i32, i32); 1] = [(0, 0, 1920, 1080)];

    #[test]
    fn rescale_100_to_150_keeps_apparent_size() {
        // Saved at 100 %, display moved to 150 %.
        assert_eq!(rescaled_size(1280, 720, 1.0, 1.5), (1920, 1080));
    }

    #[test]
    fn rescale_150_to_100_keeps_apparent_size() {
        assert_eq!(rescaled_size(1920, 1080, 1.5, 1.0), (1280, 720));
    }

    #[test]
    fn unchanged_scale_is_a_noop() {
        assert_eq!(rescaled_size(1600, 900, 1.25, 1.25), (1600, 900));
    }

    #[test]
    fn corrupt_scale_factor_keeps_the_size() {
        // A missing `scaleFactor` fails deserialization entirely (no
        // `#[serde(default)]`), so 0/negative here means explicit corruption:
        // unknown scale → keep the saved size, do not guess a rescale.
        assert_eq!(rescaled_size(1280, 720, 0.0, 1.5), (1280, 720));
        assert_eq!(rescaled_size(1280, 720, -1.0, 1.5), (1280, 720));
    }

    #[test]
    fn centre_inside_a_monitor_rect_is_kept() {
        assert!(centre_on_screen(100, 100, 800, 600, &ONE_MONITOR));
    }

    #[test]
    fn centre_on_the_far_edge_is_inside() {
        // Half-open interval: centre_x == 1919 is the last inside pixel.
        assert!(centre_on_screen(1519, 0, 800, 600, &ONE_MONITOR));
        assert!(!centre_on_screen(1520, 0, 800, 600, &ONE_MONITOR));
    }

    #[test]
    fn centre_off_every_monitor_is_rejected() {
        // Unplugged-monitor case: rect sits where a display was.
        assert!(!centre_on_screen(2560, 0, 800, 600, &ONE_MONITOR));
        // Straddle: top-left on-screen but centre past the right edge.
        assert!(!centre_on_screen(1600, 0, 800, 600, &ONE_MONITOR));
        // Fully off-screen below.
        assert!(!centre_on_screen(0, 1200, 800, 600, &ONE_MONITOR));
    }

    #[test]
    fn negative_monitor_coords_are_handled() {
        // A display to the left of the primary one.
        let two_monitors = [(-1920, 0, 1920, 1080), (0, 0, 1920, 1080)];
        assert!(centre_on_screen(-1500, 100, 800, 600, &two_monitors));
        // Centre left of every rect is rejected.
        assert!(!centre_on_screen(-2800, 100, 800, 600, &two_monitors));
    }

    #[test]
    fn extreme_coords_do_not_overflow_the_centre_test() {
        // i32 extremes would wrap `x + width/2` in i32 arithmetic.
        assert!(!centre_on_screen(
            i32::MAX,
            i32::MAX,
            u32::MAX,
            u32::MAX,
            &ONE_MONITOR
        ));
        assert!(!centre_on_screen(
            i32::MIN,
            i32::MIN,
            u32::MAX,
            u32::MAX,
            &ONE_MONITOR
        ));
        // Degenerate rects are invalid, not kept.
        assert!(!centre_on_screen(100, 100, 0, 600, &ONE_MONITOR));
        assert!(!centre_on_screen(100, 100, 800, 0, &ONE_MONITOR));
    }

    #[test]
    fn monitor_containing_centre_selects_the_saved_monitor() {
        let monitors = [(-1920, 0, 1920, 1080), (0, 0, 1920, 1080)];
        assert_eq!(
            monitor_containing_centre(-1500, 100, 800, 600, &monitors),
            Some(0)
        );
        assert_eq!(
            monitor_containing_centre(100, 100, 800, 600, &monitors),
            Some(1)
        );
        assert_eq!(
            monitor_containing_centre(2560, 0, 800, 600, &monitors),
            None
        );
        assert_eq!(monitor_containing_centre(100, 100, 0, 600, &monitors), None);
    }

    #[test]
    fn no_monitors_enumerated_is_not_rejected() {
        // Transient enumeration failure: keep the saved rect.
        assert!(centre_on_screen(9999, 9999, 100, 100, &[]));
    }
}

/* FlexTerm landing page behaviour.
   1. In-motion clip: pause/play and lazy, motion-sensitive autoplay.
   2. Quake console demo: the big button and right-edge Console dock manually
      drop/retract the fixed overlay. Auto-open happens only on a downward
      scroll, once the Screenshots heading has been visible and its top
      reaches 42% of the viewport; an auto-opened overlay retracts on an
      upward scroll, and auto-hide happens when the Shortcuts section top
      reaches the overlay bottom + 24px. No keyboard shortcut is registered
      on the page. */
(function () {
  "use strict";

  // ------------------------------------------------------------------------
  // In-motion clip: pause/play control, reduced-motion and lazy autoplay.
  // The markup keeps autoplay as a no-JS fallback; script takes over playback
  // so reduced-motion visitors see the poster and nothing moves unprompted.
  // ------------------------------------------------------------------------
  (function initMotion() {
    var video = document.getElementById("motion-video");
    var toggle = document.getElementById("motion-toggle");
    if (!video || !toggle) return;

    var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    var narrow = window.matchMedia("(max-width: 700px)");
    var saveData = !!(navigator.connection && navigator.connection.saveData);
    var wantPlay = !reduce.matches && !narrow.matches && !saveData;

    video.removeAttribute("autoplay");
    if (!wantPlay) video.pause();

    function setToggle(playing) {
      toggle.textContent = playing ? "Pause clip" : "Play clip";
    }
    setToggle(false);

    video.addEventListener("play", function () { setToggle(true); });
    video.addEventListener("pause", function () { setToggle(false); });

    toggle.addEventListener("click", function () {
      if (video.paused) {
        wantPlay = true;
        var playing = video.play();
        if (playing && typeof playing.catch === "function") {
          playing.catch(function () { wantPlay = false; setToggle(false); });
        }
      } else {
        wantPlay = false;
        video.pause();
      }
    });

    if ("IntersectionObserver" in window) {
      var observer = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            if (wantPlay && video.paused) {
              var started = video.play();
              if (started && typeof started.catch === "function") started.catch(function () {});
            }
          } else if (!video.paused) {
            video.pause();
          }
        }
      }, { threshold: 0.25 });
      observer.observe(video);
    } else if (wantPlay) {
      var fallbackPlay = video.play();
      if (fallbackPlay && typeof fallbackPlay.catch === "function") fallbackPlay.catch(function () {});
    }

    function onPreferenceChange() {
      if (reduce.matches || narrow.matches) {
        wantPlay = false;
        video.pause();
      }
    }
    [reduce, narrow].forEach(function (query) {
      if (typeof query.addEventListener === "function") query.addEventListener("change", onPreferenceChange);
      else if (typeof query.addListener === "function") query.addListener(onPreferenceChange);
    });
  })();

  // ------------------------------------------------------------------------
  // Slide-down quake console.
  // Auto-open: the Screenshots heading has been visible, its top reaches 42%
  // of the viewport height on a downward scroll (after at least 24px of
  // scrolling), and the heading is still on screen. Hero, demo, Features and
  // In motion never auto-open on their own. An auto-opened overlay retracts
  // on an upward scroll (6px hysteresis) and auto-hides when the Shortcuts
  // section top reaches the overlay's own bottom edge plus 24px. Re-arm only
  // once the Screenshots heading is back below the 42% line plus 48px (a deep
  // link that lands past the heading therefore stays closed).
  // ------------------------------------------------------------------------
  var overlay = document.getElementById("demo-overlay");
  var trigger = document.getElementById("demo-trigger");
  var dock = document.getElementById("workspace-dock");
  var triggerLabel = document.getElementById("demo-trigger-label");
  var screenshotsTitle = document.getElementById("screenshots-title");
  var shortcutsSection = document.getElementById("shortcuts");
  if (!overlay || !trigger || !dock || !triggerLabel) return;

  var dockLabel = dock.querySelector(".dock-label");
  var wideQuery = window.matchMedia("(min-width: 960px)");

  var OPEN_AT = 0.42;
  var REARM_GAP = 48;
  var HIDE_GAP = 24;
  var MIN_SCROLL = 24;
  var DIR_HYSTERESIS = 6;

  var hashTarget = null;
  if (window.location.hash.length > 1) {
    try {
      hashTarget = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    } catch (error) {
      hashTarget = null;
    }
  }

  var state = {
    open: false,
    mode: null, // "auto" | "manual" | null
    autoArmed: false,
    headerSeen: false,
    hashLanding: !!hashTarget,
    lastOpener: null,
    scheduled: false,
    scrolled: false,
    lastY: window.scrollY,
    dir: null, // "down" | "up" | null
    dirPx: 0
  };
  var hashTimer = 0;

  // A fragment link scrolls (smoothly) to its target after load. Suppress
  // auto-open until that landing has settled, then arm from where it ended:
  // a deep link past the heading stays closed until the heading is seen again.
  function scheduleHashSettle() {
    if (!state.hashLanding) return;
    window.clearTimeout(hashTimer);
    hashTimer = window.setTimeout(function () {
      state.hashLanding = false;
      state.lastY = window.scrollY;
      state.dir = null;
      state.dirPx = 0;
      state.scrolled = false;
      var rearmLine = window.innerHeight * OPEN_AT + REARM_GAP;
      state.autoArmed = !!(screenshotsTitle && screenshotsTitle.getBoundingClientRect().top > rearmLine);
    }, 150);
  }

  function isEditable(target) {
    if (!(target instanceof Element)) return false;
    var tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return target.isContentEditable || !!target.closest('[contenteditable="true"]');
  }

  function setExpanded(expanded) {
    trigger.setAttribute("aria-expanded", expanded ? "true" : "false");
    triggerLabel.textContent = expanded ? "Close the console" : "Open the console";
    dock.setAttribute("aria-expanded", expanded ? "true" : "false");
    dock.setAttribute("aria-label", expanded ? "Close the quake console" : "Open the quake console");
    if (dockLabel) dockLabel.textContent = expanded ? "Close" : "Console";
  }

  function focusIfPossible(element) {
    if (!element || typeof element.focus !== "function") return;
    if (element.getClientRects().length === 0) return;
    try {
      element.focus({ preventScroll: true });
    } catch (error) {
      element.focus();
    }
  }

  function openOverlay(source, opener) {
    if (state.open || !wideQuery.matches) return;
    state.open = true;
    state.mode = source;
    if (source === "manual" && opener) state.lastOpener = opener;
    overlay.removeAttribute("inert");
    overlay.setAttribute("aria-hidden", "false");
    overlay.setAttribute("data-open", "true");
    setExpanded(true);

    if (source === "manual") {
      // Leave the focus alone for scroll-triggered opens.
      var closeButton = overlay.querySelector("[data-demo-close]");
      focusIfPossible(closeButton || overlay);
    }
  }

  function closeOverlay(source, focusTarget) {
    if (!state.open) return;
    var focusWasInside = overlay.contains(document.activeElement);
    var opener = state.lastOpener;
    state.open = false;
    state.mode = null;
    overlay.setAttribute("data-open", "false");
    overlay.setAttribute("inert", "");
    overlay.setAttribute("aria-hidden", "true");
    setExpanded(false);
    window.dispatchEvent(new CustomEvent("demo-overlay-closed"));
    // Re-arm only when the heading is back below the trigger line plus the
    // gap; a close inside the zone waits for an upward pass before reopening.
    var rearmLine = window.innerHeight * OPEN_AT + REARM_GAP;
    state.autoArmed = !!(screenshotsTitle && screenshotsTitle.getBoundingClientRect().top > rearmLine);

    var target = focusTarget;
    if (!target && source === "auto" && focusWasInside) {
      target = opener || trigger;
    }
    if (target) focusIfPossible(target);
    state.lastOpener = null;
  }

  trigger.addEventListener("click", function () {
    if (state.open) closeOverlay("user", trigger);
    else openOverlay("manual", trigger);
  });

  dock.addEventListener("click", function () {
    if (state.open) closeOverlay("user", dock);
    else openOverlay("manual", dock);
  });

  // The React demo renders its own Close button with data-demo-close.
  overlay.addEventListener("click", function (event) {
    var node = event.target;
    var closer = node && node.closest ? node.closest("[data-demo-close]") : null;
    if (!closer) return;
    var target = state.lastOpener || (overlay.contains(document.activeElement) ? trigger : null);
    closeOverlay("user", target || trigger);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !state.open) return;
    if (isEditable(event.target)) return;
    event.preventDefault();
    var inside = overlay.contains(document.activeElement);
    var target = state.lastOpener || (inside ? trigger : null);
    closeOverlay("user", target || (inside ? trigger : null));
  });

  function updateAuto() {
    state.scheduled = false;
    if (!wideQuery.matches || !screenshotsTitle || !shortcutsSection) return;

    var y = window.scrollY;
    var delta = y - state.lastY;
    state.lastY = y;
    if (delta > 0) {
      if (state.dir === "down") {
        state.dirPx = 0;
      } else {
        state.dirPx = Math.max(0, state.dirPx) + delta;
        if (state.dirPx >= DIR_HYSTERESIS) {
          state.dir = "down";
          state.dirPx = 0;
        }
      }
    } else if (delta < 0) {
      if (state.dir === "up") {
        state.dirPx = 0;
      } else {
        state.dirPx = Math.min(0, state.dirPx) + delta;
        if (state.dirPx <= -DIR_HYSTERESIS) {
          state.dir = "up";
          state.dirPx = 0;
        }
      }
    }

    var viewportHeight = window.innerHeight;
    var titleRect = screenshotsTitle.getBoundingClientRect();
    var openLine = viewportHeight * OPEN_AT;
    var shortcutsTop = shortcutsSection.getBoundingClientRect().top;
    var overlayHeight = overlay.offsetHeight || viewportHeight * 0.68;
    var scrolled = state.scrolled;
    state.scrolled = false;

    // A deep link below the heading must not auto-open; the heading has to
    // have been on screen first, and the fragment landing has to settle.
    if (titleRect.top < viewportHeight && titleRect.bottom > 0) state.headerSeen = true;

    if (!state.open) {
      if (!state.hashLanding && titleRect.top > openLine + REARM_GAP) state.autoArmed = true;
      var inZone = titleRect.top <= openLine && titleRect.bottom > 0;
      var beforeShortcuts = shortcutsTop > overlayHeight + HIDE_GAP;
      if (scrolled && !state.hashLanding && state.dir === "down" && state.autoArmed &&
          state.headerSeen && inZone && beforeShortcuts && y > MIN_SCROLL) {
        openOverlay("auto");
      }
      return;
    }

    if (state.mode === "auto" && (state.dir === "up" || shortcutsTop <= overlayHeight + HIDE_GAP)) {
      closeOverlay("auto");
    }
  }

  function scheduleAuto() {
    if (state.scheduled) return;
    state.scheduled = true;
    window.requestAnimationFrame(updateAuto);
  }

  window.addEventListener("scroll", function () {
    state.scrolled = true;
    if (state.hashLanding) scheduleHashSettle();
    scheduleAuto();
  }, { passive: true });
  window.addEventListener("resize", function () {
    if (!wideQuery.matches && state.open) closeOverlay("resize");
    scheduleAuto();
  });
  if (typeof wideQuery.addEventListener === "function") {
    wideQuery.addEventListener("change", function () {
      if (!wideQuery.matches && state.open) closeOverlay("resize");
      scheduleAuto();
    });
  } else if (typeof wideQuery.addListener === "function") {
    wideQuery.addListener(function () {
      if (!wideQuery.matches && state.open) closeOverlay("resize");
      scheduleAuto();
    });
  }

  // Keep the initial state consistent with the markup.
  setExpanded(false);
  overlay.setAttribute("data-open", "false");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
  if (state.hashLanding) scheduleHashSettle();
  scheduleAuto();
})();

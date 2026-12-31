/* FlexTerm landing page behaviour.
   1. In-motion clip: pause/play and lazy, motion-sensitive autoplay.
   2. Quake console demo: the big button and right-edge Console dock manually
      drop/retract the fixed overlay. Auto-open happens once the Screenshots
      heading has been visible and its top reaches 42% of the viewport;
      auto-hide happens when the In motion section top reaches the overlay
      bottom + 24px. No keyboard shortcut is registered on the page. */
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
  // Auto-open: the Screenshots heading has been visible, then its top reaches
  // 42% of the viewport height (after at least 24px of scrolling). Heroes and
  // the demo section never auto-open. Auto-hide: the In motion section top
  // reaches the overlay's own bottom edge plus 24px. A manual close disarms
  // auto-open until the Screenshots heading is back below that line plus 48px.
  // ------------------------------------------------------------------------
  var overlay = document.getElementById("demo-overlay");
  var trigger = document.getElementById("demo-trigger");
  var dock = document.getElementById("workspace-dock");
  var triggerLabel = document.getElementById("demo-trigger-label");
  var screenshotsTitle = document.getElementById("screenshots-title");
  var motionSection = document.getElementById("motion");
  if (!overlay || !trigger || !dock || !triggerLabel) return;

  var dockLabel = dock.querySelector(".dock-label");
  var wideQuery = window.matchMedia("(min-width: 960px)");

  var OPEN_AT = 0.42;
  var REARM_GAP = 48;
  var HIDE_GAP = 24;
  var MIN_SCROLL = 24;

  var state = {
    open: false,
    mode: null, // "auto" | "manual" | null
    autoArmed: true,
    headerSeen: false,
    lastOpener: null,
    scheduled: false
  };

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
    if (source === "user") {
      // Closing while already above the trigger line leaves auto-open armed;
      // closing at/near it requires scrolling back above it to re-arm.
      var rearmLine = window.innerHeight * OPEN_AT + REARM_GAP;
      state.autoArmed = !!(screenshotsTitle && screenshotsTitle.getBoundingClientRect().top > rearmLine);
    } else if (source !== "auto") {
      state.autoArmed = false;
    }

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
    if (!wideQuery.matches || !screenshotsTitle || !motionSection) return;

    var viewportHeight = window.innerHeight;
    var titleRect = screenshotsTitle.getBoundingClientRect();
    var openLine = viewportHeight * OPEN_AT;
    var motionTop = motionSection.getBoundingClientRect().top;
    var overlayHeight = overlay.offsetHeight || viewportHeight * 0.68;

    // A deep link below the heading must not auto-open; the heading has to
    // have been on screen first.
    if (titleRect.top < viewportHeight && titleRect.bottom > 0) state.headerSeen = true;

    if (!state.open) {
      if (titleRect.top > openLine + REARM_GAP) state.autoArmed = true;
      var inZone = titleRect.top <= openLine;
      var beforeMotion = motionTop > overlayHeight + HIDE_GAP;
      if (state.autoArmed && state.headerSeen && inZone && beforeMotion && window.scrollY > MIN_SCROLL) {
        openOverlay("auto");
      }
      return;
    }

    if (state.mode === "auto" && motionTop <= overlayHeight + HIDE_GAP) {
      closeOverlay("auto");
    }
  }

  function scheduleAuto() {
    if (state.scheduled) return;
    state.scheduled = true;
    window.requestAnimationFrame(updateAuto);
  }

  window.addEventListener("scroll", scheduleAuto, { passive: true });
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
  scheduleAuto();
})();

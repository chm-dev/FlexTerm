/* FlexTerm landing page behaviour.
   1. In-motion clip: pause/play and lazy, motion-sensitive autoplay.
   2. Quake console demo: the big button and right-edge Console dock manually
      drop/retract the fixed overlay. Scrolling never opens, closes or hides
      the console. No keyboard shortcut is registered on the page. */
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
  // Manual slide-down quake console. There are deliberately no scroll listeners:
  // the buttons and dock are the only ways to open the console on this page.
  // ------------------------------------------------------------------------
  var overlay = document.getElementById("demo-overlay");
  var trigger = document.getElementById("demo-trigger");
  var triggers = Array.prototype.slice.call(document.querySelectorAll(".key-trigger"));
  var dock = document.getElementById("workspace-dock");
  if (!overlay || !trigger || !dock || !triggers.length) return;

  var dockLabel = dock.querySelector(".dock-label");
  var wideQuery = window.matchMedia("(min-width: 960px)");
  var state = { open: false, lastOpener: null };

  function isEditable(target) {
    if (!(target instanceof Element)) return false;
    var tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return target.isContentEditable || !!target.closest('[contenteditable="true"]');
  }

  function setExpanded(expanded) {
    triggers.forEach(function (button) {
      button.setAttribute("aria-expanded", expanded ? "true" : "false");
      var label = button.querySelector(".key-trigger-title");
      if (label) label.textContent = expanded ? "Close the console" : "Open the console";
    });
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

  function openOverlay(opener) {
    if (state.open || !wideQuery.matches) return;
    state.open = true;
    state.lastOpener = opener || null;
    overlay.removeAttribute("inert");
    overlay.setAttribute("aria-hidden", "false");
    overlay.setAttribute("data-open", "true");
    setExpanded(true);
    var closeButton = overlay.querySelector("[data-demo-close]");
    focusIfPossible(closeButton || overlay);
  }

  function closeOverlay(focusTarget) {
    if (!state.open) return;
    var focusWasInside = overlay.contains(document.activeElement);
    var opener = state.lastOpener;
    state.open = false;
    state.lastOpener = null;
    overlay.setAttribute("data-open", "false");
    overlay.setAttribute("inert", "");
    overlay.setAttribute("aria-hidden", "true");
    setExpanded(false);
    window.dispatchEvent(new CustomEvent("demo-overlay-closed"));

    var target = focusTarget;
    if (!target && focusWasInside) target = opener || trigger;
    if (target) focusIfPossible(target);
  }

  triggers.forEach(function (button) {
    button.addEventListener("click", function () {
      if (state.open) closeOverlay(button);
      else openOverlay(button);
    });
  });

  dock.addEventListener("click", function () {
    if (state.open) closeOverlay(dock);
    else openOverlay(dock);
  });

  // The React demo renders its own Close button with data-demo-close.
  overlay.addEventListener("click", function (event) {
    var node = event.target;
    var closer = node && node.closest ? node.closest("[data-demo-close]") : null;
    if (!closer) return;
    closeOverlay(state.lastOpener || trigger);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !state.open) return;
    if (isEditable(event.target)) return;
    event.preventDefault();
    var inside = overlay.contains(document.activeElement);
    closeOverlay(inside ? state.lastOpener || trigger : null);
  });

  function handleViewportChange() {
    if (!wideQuery.matches && state.open) closeOverlay(state.lastOpener || trigger);
  }
  window.addEventListener("resize", handleViewportChange);
  if (typeof wideQuery.addEventListener === "function") {
    wideQuery.addEventListener("change", handleViewportChange);
  } else if (typeof wideQuery.addListener === "function") {
    wideQuery.addListener(handleViewportChange);
  }

  // Keep the initial state consistent with the markup.
  setExpanded(false);
  overlay.setAttribute("data-open", "false");
  overlay.setAttribute("aria-hidden", "true");
  overlay.setAttribute("inert", "");
})();

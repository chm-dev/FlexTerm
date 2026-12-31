/* FlexTerm landing page — static demo toggle.
   The demo is progressive enhancement: the button always works, and Alt+`
   is a convenience mirroring the app's quake hotkey. Alt+` is only listened
   for on wide viewports, where the demo exists. */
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

  var trigger = document.getElementById("demo-trigger");
  var stage = document.getElementById("demo-stage");
  var closeButton = document.getElementById("demo-close");
  var label = document.getElementById("demo-trigger-label");
  if (!trigger || !stage || !closeButton || !label) return;

  var narrowQuery = window.matchMedia("(max-width: 959px)");
  var reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  var closedLabel = "Open the demo";
  var openLabel = "Close the demo";

  function isOpen() {
    return trigger.getAttribute("aria-expanded") === "true";
  }

  function isEditable(target) {
    if (!(target instanceof Element)) return false;
    var tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return target.isContentEditable || !!target.closest('[contenteditable="true"]');
  }

  function openDemo() {
    if (narrowQuery.matches) return;
    stage.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    label.textContent = openLabel;

    // Move the reading position into the revealed region; the stage is
    // non-interactive, so it is a landing anchor rather than a focus trap.
    stage.focus({ preventScroll: true });

    var header = document.querySelector(".site-header");
    var headerHeight = header ? header.offsetHeight : 0;
    var rect = stage.getBoundingClientRect();
    var viewport = window.innerHeight;
    var wellPlaced = rect.top >= headerHeight + 8 && rect.top <= viewport - 160;
    if (!wellPlaced) {
      stage.scrollIntoView({
        block: "start",
        behavior: reduceQuery.matches ? "auto" : "smooth"
      });
    }
  }

  function closeDemo(restoreFocus) {
    if (!isOpen() && stage.hidden) return;
    stage.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    label.textContent = closedLabel;
    if (restoreFocus !== false && !narrowQuery.matches) {
      trigger.focus();
    }
  }

  function toggleDemo() {
    if (isOpen()) {
      closeDemo();
    } else {
      openDemo();
    }
  }

  trigger.addEventListener("click", toggleDemo);
  closeButton.addEventListener("click", function () {
    closeDemo();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && isOpen()) {
      if (isEditable(event.target)) return;
      event.preventDefault();
      closeDemo();
      return;
    }

    // Alt+` (physical Backquote key, plus the character on layouts where it
    // differs). Never fire while typing, and never on narrow viewports.
    var isBackquote = event.code === "Backquote" || event.key === "`" || event.key === "~";
    if (!isBackquote || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (isEditable(event.target) || narrowQuery.matches) return;
    event.preventDefault();
    toggleDemo();
  });

  // If the viewport shrinks past the breakpoint while open, hide the stage.
  var onViewportChange = function () {
    if (narrowQuery.matches && isOpen()) closeDemo(false);
  };
  if (typeof narrowQuery.addEventListener === "function") {
    narrowQuery.addEventListener("change", onViewportChange);
  } else if (typeof narrowQuery.addListener === "function") {
    narrowQuery.addListener(onViewportChange);
  }

  // Keep the initial state consistent with the markup.
  trigger.setAttribute("aria-expanded", "false");
  stage.hidden = true;
  label.textContent = closedLabel;
})();

// Mirrored-drag state machine for `tauri://drag-*`: the OS drag emits no
// DOM mouse events, so FlexLayout is driven by synthesised moves.
// Drag starts synchronously on enter with a language-only state; the file
// read runs in parallel as a validation gate only (the editor owns its
// mount read — seeding `content` would suppress it). Per-drag sessions
// keep stale reads from touching a newer drag.

import { classifyReadError, fileBaseName } from './fileDrop';
import { languageForFileName } from './editorLanguage';

// FlexLayout drag threshold: `mousemove` starts the drag only >5px from
// origin (0,0 for `addTabWithDragAndDrop(undefined, …)`).
export const DRAG_THRESHOLD_PX = 5;

// Physical px → viewport CSS px; undefined for a missing position.
export function toCssPosition(position, devicePixelRatio = 1) {
  if (!position || typeof position.x !== 'number' || typeof position.y !== 'number') {
    return undefined;
  }
  const dpr = devicePixelRatio || 1;
  return { x: position.x / dpr, y: position.y / dpr };
}

// True when the move crosses the threshold (flips `_dragging`).
export function exceedsDragThreshold(position, startPosition = { x: 0, y: 0 }) {
  if (!position || !startPosition) return false;
  return (
    Math.abs(startPosition.x - position.x) > DRAG_THRESHOLD_PX ||
    Math.abs(startPosition.y - position.y) > DRAG_THRESHOLD_PX
  );
}

// Guaranteed threshold-crossing position near the drop (exact move follows).
export function primePosition(position) {
  return {
    x: Math.max(position.x + 6, DRAG_THRESHOLD_PX + 1),
    y: Math.max(position.y + 6, DRAG_THRESHOLD_PX + 1),
  };
}

// Guarded `_onDragCancel`: a second call after `_onMouseUp` dereferences
// the cleared `_rootElement`. Only cancel while actually active.
export function cancelMirroredDrag(dragDrop) {
  if (!dragDrop || typeof dragDrop.isActive !== 'function' || !dragDrop.isActive()) {
    return false;
  }
  try {
    dragDrop._onDragCancel?.();
    return true;
  } catch {
    return false;
  }
}

// WebKitGTK DOM drag events interleave with the mirror and can cancel it
// or throw after `hideGlass()`. Remove FlexLayout's HTML5 handlers; keep
// only a preventDefault guard against WebKit navigation.
const guardedGlassPanes = new WeakSet();
const preventDefaultDragHandler = (event) => {
  if (event.type === 'dragenter' || event.type === 'dragover' || event.type === 'drop') {
    event.preventDefault();
    event.stopPropagation();
  }
};

export function suppressGlassDomDrag(dragDrop) {
  const glass = dragDrop?._glass;
  if (!glass) return false;
  if (dragDrop._onDragEnter) glass.removeEventListener('dragenter', dragDrop._onDragEnter);
  if (dragDrop._onMouseMove) glass.removeEventListener('dragover', dragDrop._onMouseMove);
  if (dragDrop._onDragLeave) glass.removeEventListener('dragleave', dragDrop._onDragLeave);
  if (!guardedGlassPanes.has(glass)) {
    glass.addEventListener('dragenter', preventDefaultDragHandler, { passive: false });
    glass.addEventListener('dragover', preventDefaultDragHandler, { passive: false });
    glass.addEventListener('drop', preventDefaultDragHandler, { passive: false });
    guardedGlassPanes.add(glass);
  }
  return true;
}

// Adapters supplied by App.jsx: readTextFile, allocateEditorId,
// seedEditorState, removeEditorState, startDrag, synthesize, cancelDrag,
// deleteTab, toast, requestFocus.
export function createNativeFileDragController(deps) {
  const {
    readTextFile,
    allocateEditorId,
    seedEditorState,
    removeEditorState,
    startDrag,
    synthesize,
    cancelDrag,
    deleteTab,
    toast,
    requestFocus,
  } = deps;

  // Most recent session; dropped sessions stay reachable via their read
  // closure until it settles. Only a still-dragging one is superseded.
  let current = null;

  const clearCurrent = (session) => {
    if (current === session) current = null;
  };

  // Close before cancelDrag so a re-entrant onDrop sees an ended phase.
  const endDraggingSession = (session, { cancel = false } = {}) => {
    if (session.phase !== 'dragging' && session.phase !== 'dropping') return;
    session.phase = 'ended';
    clearCurrent(session);
    removeEditorState(session.editorId);
    if (cancel) cancelDrag();
  };

  const failRead = (session, error) => {
    if (session.phase === 'dragging') {
      endDraggingSession(session, { cancel: true });
      toast(fileBaseName(session.path), classifyReadError(error));
    } else if (session.phase === 'added') {
      session.phase = 'closed';
      clearCurrent(session);
      deleteTab(session.editorId);
      removeEditorState(session.editorId);
      toast(fileBaseName(session.path), classifyReadError(error));
    }
    // Other phases: already resolved/settled — a late failure is a no-op.
  };

  const settleRead = (session, res) => {
    if (!res?.success) {
      failRead(session, res?.error);
      return;
    }
    // Gate passed; after a drop the editor's mount read owns content.
    if (session.phase === 'added') {
      session.phase = 'closed';
      clearCurrent(session);
    }
  };

  const move = (session, position) => {
    if (!position) return;
    if (exceedsDragThreshold(position)) session.primed = true;
    synthesize('mousemove', position.x, position.y);
  };

  return {
    // Same tick for drag + read, so a fast drop is never lost to IPC.
    handleEnter({ paths, position } = {}) {
      if (!paths || paths.length === 0) return false;
      const path = paths[0];
      if (current?.phase === 'dragging') {
        // Re-enter: tear down, else startDrag early-returns on `_dragging`.
        endDraggingSession(current, { cancel: true });
      }
      const editorId = allocateEditorId();
      const session = {
        path,
        editorId,
        phase: 'dragging',
        primed: false,
        lastPosition: position,
      };
      const started = startDrag(
        {
          type: 'tab',
          name: fileBaseName(path),
          component: 'editor',
          id: editorId,
          helpText: path,
          enableRename: false,
          config: { filePath: path },
        },
        (node) => {
          if (session.phase !== 'dragging' && session.phase !== 'dropping') return;
          if (node?.getId?.()) {
            session.phase = 'added';
            requestFocus(node.getId());
          } else {
            // No node: cancelled while dragging (non-dragging mouseups
            // never reach onDrop).
            endDraggingSession(session);
          }
        },
      );
      if (!started) return false;
      current = session;
      // Language-only: no `content` key, or the mount read is suppressed.
      seedEditorState(editorId, path);
      if (position) move(session, position);
      Promise.resolve()
        .then(() => readTextFile(path))
        .then(
          (res) => settleRead(session, res),
          (error) => failRead(session, error?.message ?? String(error)),
        );
      return true;
    },

    handleOver({ position } = {}) {
      if (current?.phase !== 'dragging' || !position) return;
      current.lastPosition = position;
      move(current, position);
    },

    handleDrop({ position } = {}) {
      const session = current;
      if (session?.phase !== 'dragging') return;
      const dropPosition = position ?? session.lastPosition;
      if (!dropPosition) {
        endDraggingSession(session);
        return;
      }
      session.phase = 'dropping';
      // Unprimed mouseup takes the cancel path; prime, then exact drop.
      if (!session.primed) {
        const prime = primePosition(dropPosition);
        session.primed = true;
        synthesize('mousemove', prime.x, prime.y);
      }
      move(session, dropPosition);
      synthesize('mouseup', dropPosition.x, dropPosition.y);
      // Still 'dropping' = no dropInfo (released outside layout): no tab
      // was added, so drop the optimistic state instead of stranding it.
      if (session.phase === 'dropping') {
        session.phase = 'ended';
        clearCurrent(session);
        removeEditorState(session.editorId);
      }
    },

    handleLeave() {
      // Only a still-dragging session needs teardown; 'added' awaits its
      // validation read.
      if (current?.phase === 'dragging') {
        endDraggingSession(current, { cancel: true });
      }
    },
  };
}

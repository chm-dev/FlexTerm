import { useRef, useEffect, useCallback } from 'react';
import { matchesBinding, DEFAULT_SHORTCUTS } from '../platform/shortcuts';
import { isComponentFocused } from '../platform/tabFocus';
import { shouldTakeInitialFocus } from '../platform/initialFocus';
import { findFocusedComponentId } from '../platform/topBarFocus';
import { isSplitterPress, splitterDragMoved, shouldRestoreSplitterFocus } from '../platform/splitterFocus';

// Focus cycling + focus-on-registration. `revision` bumps on structural
// change; `onFocusChange` syncs flexlayout's active tabset after a
// programmatic focus (mouse handlers alone leave it stale).
export const useFocusManager = (model, revision = 0, options = {}) => {
  const {
    shortcuts = {
      focusNext: DEFAULT_SHORTCUTS.focusNext,
      focusPrevious: DEFAULT_SHORTCUTS.focusPrevious,
    },
    enabled = true,
    onFocusChange,
  } = options;
  // Latest onFocusChange, reachable without dep-array churn.
  const onFocusChangeRef = useRef(onFocusChange);
  useEffect(() => {
    onFocusChangeRef.current = onFocusChange;
  });
  // Dep-free register/unregister must see the live model, not first-render null.
  const modelRef = useRef(model);
  useEffect(() => {
    modelRef.current = model;
  });
  const focusableComponents = useRef(new Map());
  const currentFocusIndex = useRef(-1);
  const componentOrder = useRef([]);
  // Focus-on-registration marks (new components); restored layouts use
  // `focusFirstVisible` instead, so no focus stealing on preset apply.
  const pendingFocusRef = useRef(new Set());
  // Last focused component id; the bar root is not registered, so opening
  // it never overwrites the memory.
  const lastFocusedComponentRef = useRef(null);

  // `focusin` bubbles, so one listener sees every move; only registered
  // components update the memory.
  useEffect(() => {
    const handleFocusIn = () => {
      const id = findFocusedComponentId(focusableComponents.current, document.activeElement);
      if (id) lastFocusedComponentRef.current = id;
    };
    document.addEventListener('focusin', handleFocusIn);
    return () => document.removeEventListener('focusin', handleFocusIn);
  }, []);

  // Splitter drags focus FlexLayout's drag glass pane, and removing it
  // on release drops focus to the body. Remember the component holding
  // focus at press time and hand it back synchronously on release —
  // before the glass is removed and before any following `click`, so a
  // deliberate click on another pane still wins. `pointer` events cover
  // touch; `mouse` events are the fallback where pointer events are
  // absent (the first release clears the record, so the second is a
  // no-op).
  useEffect(() => {
    let pending = null;

    const restore = (end) => {
      if (!pending) return;
      const { componentId, start } = pending;
      pending = null;
      const entry = focusableComponents.current.get(componentId);
      if (!entry) return;
      const focusLost = !isComponentFocused(entry, document.activeElement);
      if (!shouldRestoreSplitterFocus({
        moved: end ? splitterDragMoved(start, end) : true,
        hadFocus: componentId != null,
        focusLost,
      })) return;
      try {
        entry.focus();
      } catch (error) {
        console.warn(`Failed to restore focus to ${componentId} after splitter drag:`, error);
      }
    };

    const onPress = (event) => {
      if (!isSplitterPress(event.target)) return;
      pending = {
        componentId: findFocusedComponentId(focusableComponents.current, document.activeElement),
        start: { x: event.clientX, y: event.clientY },
      };
    };
    const onRelease = (event) => restore({ x: event.clientX, y: event.clientY });
    // Release outside the window never delivers a release event; on
    // window blur the same restore is the last chance to hand focus back.
    const onBlur = () => restore(null);

    document.addEventListener('pointerdown', onPress);
    document.addEventListener('pointerup', onRelease);
    document.addEventListener('mousedown', onPress);
    document.addEventListener('mouseup', onRelease);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('pointerup', onRelease);
      document.removeEventListener('mousedown', onPress);
      document.removeEventListener('mouseup', onRelease);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Mark an id to focus when it registers; consumed/dropped on register/unregister.
  const requestFocus = useCallback((componentId) => {
    pendingFocusRef.current.add(componentId);
  }, []);

  // Unselected tabs stay `display:none`, so focus must defer across frames
  // and retry until `activeElement` moves. Unregistered -> mark for
  // registration; already-focused -> no-op (retry would warn spuriously).
  // Active tabset is not re-synced: callers select first (SELECT_TAB does it).
  const focusComponent = useCallback((componentId) => {
    if (!focusableComponents.current.has(componentId)) {
      requestFocus(componentId);
      return;
    }
    const MAX_ATTEMPTS = 5;
    let attempts = 0;
    const tryFocus = () => {
      const component = focusableComponents.current.get(componentId);
      if (!component) return;
      if (isComponentFocused(component, document.activeElement)) {
        currentFocusIndex.current = componentOrder.current.indexOf(componentId);
        return;
      }
      const before = document.activeElement;
      try {
        component.focus();
      } catch (error) {
        console.warn(`Failed to focus component ${componentId}:`, error);
        return;
      }
      if (document.activeElement !== before) {
        currentFocusIndex.current = componentOrder.current.indexOf(componentId);
      } else if (++attempts < MAX_ATTEMPTS) {
        requestAnimationFrame(tryFocus);
      } else {
        console.warn(
          `focusComponent: ${componentId} never took focus after ${MAX_ATTEMPTS} attempts`
        );
      }
    };
    requestAnimationFrame(tryFocus);
  }, [requestFocus]);

  // `rootElement` enables the already-focused check (root contains
  // `activeElement`); optional, without it the check never fires.
  const registerFocusable = useCallback((componentId, focusFunction, componentType = 'unknown', rootElement = null) => {
    const entry = {
      focus: focusFunction,
      type: componentType,
      id: componentId,
      root: rootElement
    };
    focusableComponents.current.set(componentId, entry);

    // Re-registration on a ready flip fires no new `focusin`, so re-remember
    // a component that already holds focus (else the memory is wiped).
    if (isComponentFocused(entry, document.activeElement)) {
      lastFocusedComponentRef.current = componentId;
    }

    updateComponentOrder();

    // Consume the mark here: focus exactly once, at registration.
    if (pendingFocusRef.current.delete(componentId)) {
      try {
        focusFunction();
        currentFocusIndex.current = componentOrder.current.indexOf(componentId);
      } catch (error) {
        console.warn(`Failed to focus newly created component ${componentId}:`, error);
      }
    }
  }, []);

  const unregisterFocusable = useCallback((componentId) => {
    focusableComponents.current.delete(componentId);
    pendingFocusRef.current.delete(componentId);
    if (lastFocusedComponentRef.current === componentId) {
      lastFocusedComponentRef.current = null;
    }
    updateComponentOrder();
  }, []);

  // Reads `modelRef` so dep-free register/unregister see the live model.
  const updateComponentOrder = useCallback(() => {
    const liveModel = modelRef.current;
    if (!liveModel) return;

    const newOrder = [];
    try {
      liveModel.visitNodes((node) => {
        if (node.getType() === 'tab') {
          const id = node.getId();
          if (focusableComponents.current.has(id)) {
            newOrder.push(id);
          }
        }
      });
    } catch (error) {
      console.warn('Error traversing layout nodes:', error);
    }

    componentOrder.current = newOrder;
  }, []);

  // Selected tab of each tabset, live model via ref.
  const getVisibleComponents = useCallback(() => {
    const liveModel = modelRef.current;
    if (!liveModel) return [];
    const visibleIds = [];

    try {
      liveModel.visitNodes((node) => {
        if (node.getType() === 'tabset') {
          const selectedTab = node.getSelectedNode ? node.getSelectedNode() : null;
          if (selectedTab && focusableComponents.current.has(selectedTab.getId())) {
            visibleIds.push(selectedTab.getId());
          }
        }
      });
    } catch (error) {
      console.warn('Error getting visible components:', error);
    }

    return visibleIds;
  }, []);

  // Launch focus: components register over ~seconds (Monaco), so retry on
  // wall-clock budget, not frame count. Stand down if the user moved focus.
  const focusFirstVisible = useCallback(() => {
    const BUDGET_MS = 5000;
    const start = performance.now();
    const tryFocus = () => {
      const visible = getVisibleComponents();
      if (visible.length > 0) {
        if (!shouldTakeInitialFocus(document.activeElement, document.body)) {
          return;
        }
        focusComponent(visible[0]);
        // Programmatic focus fires no mouse SET_ACTIVE_TABSET; sync it.
        onFocusChangeRef.current?.(visible[0]);
        return;
      }
      if (performance.now() - start < BUDGET_MS) {
        requestAnimationFrame(tryFocus);
      }
      // Exhausted with nothing visible: silent no-op.
    };
    requestAnimationFrame(tryFocus);
  }, [getVisibleComponents, focusComponent]);

  // Ctrl+T close: restore the pre-bar component (no-op if none/gone).
  const restoreLastFocus = useCallback(() => {
    const componentId = lastFocusedComponentRef.current;
    if (!componentId || !focusableComponents.current.has(componentId)) return;
    focusComponent(componentId);
  }, [focusComponent]);

  const focusNext = useCallback(() => {
    const visibleIds = getVisibleComponents();
    if (visibleIds.length === 0) return;

    let nextIndex;
    if (currentFocusIndex.current === -1 || !visibleIds.includes(componentOrder.current[currentFocusIndex.current])) {
      nextIndex = 0;
    } else {
      const currentId = componentOrder.current[currentFocusIndex.current];
      const currentVisibleIndex = visibleIds.indexOf(currentId);
      nextIndex = (currentVisibleIndex + 1) % visibleIds.length;
    }

    const targetId = visibleIds[nextIndex];
    const component = focusableComponents.current.get(targetId);
    
    if (component && component.focus) {
      try {
        component.focus();
        currentFocusIndex.current = componentOrder.current.indexOf(targetId);
        // Programmatic focus fires no mouse SET_ACTIVE_TABSET; sync it.
        onFocusChangeRef.current?.(targetId);
        console.log(`Focused component: ${targetId} (${component.type})`);
      } catch (error) {
        console.warn(`Failed to focus component ${targetId}:`, error);
      }
    }
  }, [getVisibleComponents]);

  const focusPrevious = useCallback(() => {
    const visibleIds = getVisibleComponents();
    if (visibleIds.length === 0) return;

    let prevIndex;
    if (currentFocusIndex.current === -1 || !visibleIds.includes(componentOrder.current[currentFocusIndex.current])) {
      prevIndex = visibleIds.length - 1;
    } else {
      const currentId = componentOrder.current[currentFocusIndex.current];
      const currentVisibleIndex = visibleIds.indexOf(currentId);
      prevIndex = currentVisibleIndex === 0 ? visibleIds.length - 1 : currentVisibleIndex - 1;
    }

    const targetId = visibleIds[prevIndex];
    const component = focusableComponents.current.get(targetId);
    
    if (component && component.focus) {
      try {
        component.focus();
        currentFocusIndex.current = componentOrder.current.indexOf(targetId);
        onFocusChangeRef.current?.(targetId);
        console.log(`Focused component: ${targetId} (${component.type})`);
      } catch (error) {
        console.warn(`Failed to focus component ${targetId}:`, error);
      }
    }
  }, [getVisibleComponents]);

  // `enabled:false` while a modal owns the keyboard.
  useEffect(() => {
    if (!enabled) return undefined;
    const handleKeyDown = (event) => {
      if (matchesBinding(event, shortcuts.focusNext)) {
        event.preventDefault();
        event.stopPropagation();
        focusNext();
      } else if (matchesBinding(event, shortcuts.focusPrevious)) {
        event.preventDefault();
        event.stopPropagation();
        focusPrevious();
      }
    };

    // Capture phase: intercept before the terminal sees the keys.
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [focusNext, focusPrevious, shortcuts.focusNext, shortcuts.focusPrevious, enabled]);

  // Re-traverse on structural change (registration also re-traverses).
  useEffect(() => {
    updateComponentOrder();
  }, [revision, model, updateComponentOrder]);

  return {
    registerFocusable,
    unregisterFocusable,
    requestFocus,
    focusComponent,
    focusFirstVisible,
    restoreLastFocus,
    focusNext,
    focusPrevious,
    getVisibleComponents
  };
};

// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

// FortuneSheet's Workbook is replaced by a ref-forwarding stub that records
// the props it was given and exposes a controllable getAllSheets() API.
vi.mock('@fortune-sheet/react', () => {
  const state = {
    props: null,
    detached: false,
    api: { getAllSheets: vi.fn(() => []) },
  };
  const Workbook = React.forwardRef((props, ref) => {
    state.props = props;
    if (ref) {
      if (typeof ref === 'function') ref(state.api);
      else ref.current = state.api;
    }
    // Detach on unmount, as React does for refs before passive cleanups
    // of the parent run — the flush must not depend on the live ref.
    React.useEffect(
      () => () => {
        state.detached = true;
        if (ref) {
          if (typeof ref === 'function') ref(null);
          else ref.current = null;
        }
      },
      [],
    );
    return React.createElement('div', { 'data-testid': 'workbook' });
  });
  return { Workbook, __state: state };
});

vi.mock('@fortune-sheet/core', () => ({
  defaultStyle: {},
  locale: () => ({ fontarray: ['Default'], fontjson: {} }),
}));

vi.mock('@fortune-sheet/react/dist/index.css', () => ({}));

let SpreadsheetComponent;
let workbookState;

const renderSheet = (overrides = {}) => {
  const onDataChange = vi.fn();
  const utils = render(
    <SpreadsheetComponent
      spreadsheetId="ss1"
      layoutRevision={0}
      initialData={[{ name: 'Sheet1', data: [['a']] }]}
      onDataChange={onDataChange}
      registerFocusable={vi.fn()}
      unregisterFocusable={vi.fn()}
      {...overrides}
    />,
  );
  return { ...utils, onDataChange };
};

const advance = (ms) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(async () => {
  vi.useFakeTimers();
  // jsdom has no ResizeObserver; the component only observes, never reads.
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    disconnect() {}
  };
  if (!SpreadsheetComponent) {
    SpreadsheetComponent = (await import('./SpreadsheetComponent.jsx')).default;
  }
  const mocked = await import('@fortune-sheet/react');
  workbookState = mocked.__state;
  workbookState.detached = false;
  workbookState.api.getAllSheets.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SpreadsheetComponent debounced persist', () => {
  it('flushes a pending debounced persist on unmount, exactly once', () => {
    workbookState.api.getAllSheets.mockReturnValue([
      { name: 'Sheet1', data: [['edited']] },
    ]);
    const { unmount, onDataChange } = renderSheet();

    workbookState.props.onOp();
    advance(25);
    expect(onDataChange).not.toHaveBeenCalled();

    unmount();
    // The mock detached the ref before the parent's passive cleanup ran,
    // so this flush only works via the snapshotted API.
    expect(workbookState.detached).toBe(true);
    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(onDataChange).toHaveBeenCalledWith('ss1', [
      {
        name: 'Sheet1',
        data: [['edited']],
        celldata: [{ r: 0, c: 0, v: 'edited' }],
      },
    ]);

    // The debounce timer was cleared: no second persist when it would fire.
    advance(200);
    expect(onDataChange).toHaveBeenCalledTimes(1);
  });

  it('coalesces rapid edits into one persist with the latest data', () => {
    const { onDataChange } = renderSheet();

    workbookState.api.getAllSheets.mockReturnValue([{ name: 'Sheet1', data: [['one']] }]);
    workbookState.props.onOp();
    workbookState.api.getAllSheets.mockReturnValue([{ name: 'Sheet1', data: [['two']] }]);
    workbookState.props.onOp();

    advance(49);
    expect(onDataChange).not.toHaveBeenCalled();
    advance(1);
    expect(onDataChange).toHaveBeenCalledTimes(1);
    expect(onDataChange).toHaveBeenCalledWith('ss1', [
      { name: 'Sheet1', data: [['two']], celldata: [{ r: 0, c: 0, v: 'two' }] },
    ]);
  });

  it('adopts externally replaced initialData only on a layout revision', () => {
    const first = [{ name: 'Sheet1', data: [['first']] }];
    const second = [{ name: 'Sheet1', data: [['second']] }];
    const { rerender } = renderSheet({ initialData: first });
    expect(workbookState.props.data).toEqual(first);

    // A persist echo (same revision) must not remount the workbook.
    rerender(
      <SpreadsheetComponent
        spreadsheetId="ss1"
        layoutRevision={0}
        initialData={second}
        onDataChange={vi.fn()}
        registerFocusable={vi.fn()}
        unregisterFocusable={vi.fn()}
      />,
    );
    expect(workbookState.props.data).toEqual(first);

    rerender(
      <SpreadsheetComponent
        spreadsheetId="ss1"
        layoutRevision={1}
        initialData={second}
        onDataChange={vi.fn()}
        registerFocusable={vi.fn()}
        unregisterFocusable={vi.fn()}
      />,
    );
    expect(workbookState.props.data).toEqual(second);
  });
});

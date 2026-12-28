import React, { useCallback, useEffect, useRef } from 'react';
import { Workbook } from '@fortune-sheet/react';
import { defaultStyle, locale } from '@fortune-sheet/core';
import '@fortune-sheet/react/dist/index.css';

const DEFAULT_SHEET_FONT_SIZE = 11;
const SHEET_FONT_FAMILY = 'Geist Variable';
const SHEET_MONO_FONT_STACK = '"Geist Mono Variable", ui-monospace, monospace';
const SHEET_CELL_BG = '#303032';
const SHEET_CELL_FG = '#ededf0';
const SHEET_GRID_LINE = 'rgba(255, 255, 255, 0.075)';
const SHEET_HEADER_BG = '#303032';
const SHEET_HEADER_FG = '#d9d9df';
const SHEET_DARK_TEXT = '#151517';
const SHEET_HEADER_LINE = 'rgba(255, 255, 255, 0.075)';
const SHEET_HEADER_FONT_SIZE = 10;
const SHEET_HEADER_BASE_HEIGHT = 19;
const SHEET_HEADER_BASE_WIDTH = 45;
const CELL_TEXT_OVERRIDES =
  globalThis.__flextermSheetTextOverrides ||
  (globalThis.__flextermSheetTextOverrides = new WeakMap());

// FortuneSheet owns the canvas grid, so a global CSS invert/grayscale filter
// was used for the earlier dark sheet. That made every chosen cell or font
// colour render inverted and colourless (red became near-white). The grid now
// renders with native dark defaults and leaves real cell colours untouched.
defaultStyle.strokeStyle = SHEET_GRID_LINE;
defaultStyle.fillStyle = SHEET_CELL_FG;

// The canvas renderer does not read CSS fonts. Its default cell font is the
// first entry in each locale's `fontarray`; patch that to Geist so typed and
// unstyled cells keep the Quiet Studio typography. New cells use the same
// default font slot, so this covers cells created after load too.
['en', 'zh', 'zh-TW', 'es', 'hi', 'ru'].forEach((lang) => {
  const table = locale({ lang });
  if (!table?.fontarray?.length) return;
  table.fontarray[0] = SHEET_FONT_FAMILY;
  if (table.fontjson) {
    table.fontjson['geist variable'] = 0;
    table.fontjson['geist'] = 0;
  }
});

const isDefaultWhite = (color) => {
  if (typeof color !== 'string') return false;
  const value = color.trim().toLowerCase();
  return (
    value === '#fff' ||
    value === '#ffffff' ||
    value === 'white' ||
    value === 'rgb(255, 255, 255)' ||
    value === 'rgba(255, 255, 255, 1)'
  );
};

const isDefaultBlack = (color) => {
  if (typeof color !== 'string') return false;
  const value = color.trim().toLowerCase();
  return (
    value === '#000' ||
    value === '#000000' ||
    value === 'black' ||
    value === 'rgb(0, 0, 0)' ||
    value === 'rgba(0, 0, 0, 1)'
  );
};

// FortuneSheet's cell text falls back to black when a cell has no `fc`; it is
// not configurable through settings. Cell objects are frozen by Immer, so the
// render hook cannot add a temporary `fc`. Instead, during a cell's render a
// scoped fillText shim swaps only that default black for the theme foreground.
// Explicit cell/font colours are untouched, and other canvases are ignored.
if (
  typeof CanvasRenderingContext2D !== 'undefined' &&
  !CanvasRenderingContext2D.prototype.__flextermSheetTextPatched
) {
  const originalFillText = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function patchedFillText(...args) {
    const override = CELL_TEXT_OVERRIDES.get(this.canvas);
    if (!override || !isDefaultBlack(this.fillStyle)) {
      return originalFillText.apply(this, args);
    }
    const previousFill = this.fillStyle;
    this.fillStyle = override;
    const result = originalFillText.apply(this, args);
    this.fillStyle = previousFill;
    return result;
  };
  Object.defineProperty(CanvasRenderingContext2D.prototype, '__flextermSheetTextPatched', {
    value: true,
  });
}

const parseCssColor = (color) => {
  if (typeof color !== 'string') return null;
  const value = color.trim().toLowerCase();
  if (value === 'black') return [0, 0, 0];
  if (value === 'white') return [255, 255, 255];

  if (value.startsWith('#')) {
    const hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const [r, g, b] = hex.slice(0, 3).split('').map((part) => parseInt(part + part, 16));
      return [r, g, b];
    }
    if (hex.length === 6 || hex.length === 8) {
      return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
    }
    return null;
  }

  const match = value.match(/^rgba?\(([^)]+)\)$/);
  if (!match) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (part) =>
    part.endsWith('%') ? Math.round(parseFloat(part) * 2.55) : Math.round(parseFloat(part));
  const rgb = parts.slice(0, 3).map(channel);
  return rgb.every(Number.isFinite) ? rgb : null;
};

const foregroundForFill = (fill) => {
  const rgb = parseCssColor(fill);
  if (!rgb) return SHEET_CELL_FG;
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return luminance > 0.179 ? SHEET_DARK_TEXT : SHEET_CELL_FG;
};

const headerFont = (zoom) => {
  const size = Math.max(1, SHEET_HEADER_FONT_SIZE * zoom);
  return `500 ${size.toFixed(2)}px ${SHEET_MONO_FONT_STACK}`;
};

const paintHeaderLabel = (label, x, y, zoom, ctx) => {
  ctx.save();
  ctx.font = headerFont(zoom);
  ctx.fillStyle = SHEET_HEADER_FG;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y);
  ctx.restore();
};

// Cell + header rendering hooks. The cell hooks keep FortuneSheet's default
// white backgrounds from showing through while preserving any explicit bg/fc
// colour the user has chosen. The header hooks repaint the index rail over the
// library's built-in white headers; they run after its default text so the dark
// header is drawn once, over the top.
const SHEET_HOOKS = {
  beforeRenderCell: (cell, _info, ctx) => {
    if ((!cell || !cell.bg) && isDefaultWhite(ctx.fillStyle)) {
      ctx.fillStyle = SHEET_CELL_BG;
    }

    if (ctx?.canvas) {
      if (!cell || !cell.fc) {
        // Pick default text colour from the effective cell fill: dark text on
        // a user's light fill, light text on the default dark grid.
        CELL_TEXT_OVERRIDES.set(ctx.canvas, foregroundForFill(ctx.fillStyle));
      } else {
        CELL_TEXT_OVERRIDES.delete(ctx.canvas);
      }
    }
  },
  afterRenderCell: (_cell, _info, ctx) => {
    if (ctx?.canvas) CELL_TEXT_OVERRIDES.delete(ctx.canvas);
  },
  afterRenderColumnHeaderCell: (label, _index, left, width, height, ctx) => {
    const zoom = Math.max(0.5, height / SHEET_HEADER_BASE_HEIGHT);
    ctx.save();
    ctx.fillStyle = SHEET_HEADER_BG;
    ctx.fillRect(left, 0, width, height);
    ctx.strokeStyle = SHEET_HEADER_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left + width - 0.5, 0);
    ctx.lineTo(left + width - 0.5, height);
    ctx.moveTo(left, height - 0.5);
    ctx.lineTo(left + width, height - 0.5);
    ctx.stroke();
    ctx.restore();

    paintHeaderLabel(label, left + width / 2, height / 2 + 0.5, zoom, ctx);
  },
  afterRenderRowHeaderCell: (label, _index, top, width, height, ctx) => {
    const zoom = Math.max(0.5, width / SHEET_HEADER_BASE_WIDTH);
    ctx.save();
    ctx.fillStyle = SHEET_HEADER_BG;
    ctx.fillRect(0, top, width, height);
    ctx.strokeStyle = SHEET_HEADER_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(width - 0.5, top);
    ctx.lineTo(width - 0.5, top + height);
    ctx.moveTo(0, top + height - 0.5);
    ctx.lineTo(width, top + height - 0.5);
    ctx.stroke();
    ctx.restore();

    paintHeaderLabel(label, width / 2, top + height / 2 + 0.5, zoom, ctx);
  },
};

// A compact single-row toolbar: the formatting tools that still earn their
// space in a sheet pane. The full FortuneSheet toolbar is far wider than the
// default pane; alignment, filters, freezing and the rest remain available
// through the sheet's own menus/context menu.
const SHEET_TOOLBAR_ITEMS = [
  'undo',
  'redo',
  '|',
  'format',
  '|',
  'font-size',
  '|',
  'bold',
  'italic',
  'underline',
  '|',
  'font-color',
  'background',
  '|',
  'border',
  'merge-cell',
  '|',
  'horizontal-align',
];

// Convert fortune-sheet's internal 2D data array back to the flat celldata format
// that fortune-sheet uses for initialization ({r, c, v} entries).
const dataToCelldata = (data) => {
  if (!Array.isArray(data)) return [];
  const celldata = [];
  for (let r = 0; r < data.length; r++) {
    if (!data[r]) continue;
    for (let c = 0; c < data[r].length; c++) {
      if (data[r][c] != null) {
        celldata.push({ r, c, v: data[r][c] });
      }
    }
  }
  return celldata;
};

const SpreadsheetComponent = ({
  spreadsheetId,
  layoutRevision,
  initialData,
  onDataChange,
  registerFocusable,
  unregisterFocusable,
}) => {
  const containerRef = useRef(null);
  const workbookRef = useRef(null);
  const resizeRafRef = useRef(null);
  const persistRafRef = useRef(null);
  const lastSizeRef = useRef({ width: 0, height: 0 });
  const initialDataRef = useRef(
    initialData && initialData.length > 0 ? initialData : [{ name: 'Sheet1' }]
  );


  const persistWorkbookData = useCallback(() => {
    const workbookApi = workbookRef.current;
    if (!workbookApi || typeof workbookApi.getAllSheets !== 'function') {
      return;
    }

    const nextData = workbookApi.getAllSheets();
    if (!nextData) {
      return;
    }

    const persistedData = nextData.map((sheet, index) => {
      const sheetData = Array.isArray(sheet?.data) ? sheet.data : [];
      return {
        ...sheet,
        name: sheet?.name || `Sheet${index + 1}`,
        data: sheetData,
        // fortune-sheet initializes from celldata ({r,c,v} flat array), not data (2D array).
        // We must convert and persist celldata so the sheet restores correctly on reload.
        celldata: dataToCelldata(sheetData),
      };
    });

    if (onDataChange) {
      onDataChange(spreadsheetId, persistedData);
    }
  }, [spreadsheetId, onDataChange]);

  const scheduleWorkbookPersist = useCallback(() => {
    if (persistRafRef.current) {
      clearTimeout(persistRafRef.current);
    }

    // Use setTimeout instead of requestAnimationFrame: onOp fires inside React's
    // setState updater, so the new context hasn't been committed to ref.current yet.
    // setTimeout (macrotask) fires after React completes its render + useLayoutEffect.
    persistRafRef.current = setTimeout(() => {
      persistWorkbookData();
    }, 50);
  }, [persistWorkbookData]);

  const triggerSpreadsheetResize = useCallback(() => {
    if (resizeRafRef.current) {
      cancelAnimationFrame(resizeRafRef.current);
    }

    resizeRafRef.current = requestAnimationFrame(() => {
      // fortune-sheet listens for native window resize events internally.
      // Dispatching a synthetic resize notifies it when only the flex panel resizes.
      window.dispatchEvent(new Event('resize'));
    });
  }, []);

  useEffect(() => {
    if (registerFocusable && containerRef.current) {
      const focusFunction = () => {
        const container = containerRef.current;
        if (!container) return;
        // fortune-sheet captures keyboard input through a React `onKeyDown` on
        // its `.fortune-container`. For a keydown to reach that handler, focus
        // must sit on the container or one of its *descendants* — focusing the
        // outer `.spreadsheet-container` (an ancestor) leaves keystrokes outside
        // the fortune-sheet subtree entirely, so nothing is editable. The grid's
        // focusable surface is the `.fortune-sheet-overlay` (`<main tabIndex=-1>`);
        // focusing it lets arrows / Enter / typing bubble to fortune-sheet and
        // act on the selected cell. (The previous selector targeted luckysheet's
        // `.luckysheet-grid-window`, which does not exist in fortune-sheet, and
        // hidden `contenteditable` formula-bar / cell-editor fields, which would
        // swallow keystrokes into an invisible input.)
        const focusGrid = () => {
          const grid = container.querySelector('.fortune-sheet-overlay');
          if (grid) {
            grid.focus();
            return true;
          }
          return false;
        };
        if (focusGrid()) return;
        // The overlay may not be mounted yet — fortune-sheet initialises its
        // context/canvas asynchronously, so a freshly created spreadsheet can
        // register before the grid exists. Retry on the next frames, then fall
        // back to the screen-reader/keyboard section inside the fortune-sheet
        // container (also a descendant, so it still bubbles), then the outer
        // container as a last resort.
        let attempts = 0;
        const retry = () => {
          if (focusGrid()) return;
          if (++attempts < 10) {
            requestAnimationFrame(retry);
            return;
          }
          const sr = container.querySelector('.fortune-container .sr-only');
          if (sr) {
            sr.focus();
            return;
          }
          container.focus();
        };
        requestAnimationFrame(retry);
      };

      // 4th arg (tab-click focus fix): the container ref, so focusComponent can
      // detect "already focused" and no-op when this tab is clicked again.
      registerFocusable(spreadsheetId, focusFunction, 'spreadsheet', containerRef);

      return () => {
        if (unregisterFocusable) {
          unregisterFocusable(spreadsheetId);
        }
      };
    }

    return undefined;
  }, [spreadsheetId, registerFocusable, unregisterFocusable]);

  useEffect(() => {
    if (!containerRef.current) {
      return undefined;
    }

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      const { width: prevWidth, height: prevHeight } = lastSizeRef.current;

      if (width === prevWidth && height === prevHeight) {
        return;
      }

      lastSizeRef.current = { width, height };
      triggerSpreadsheetResize();
    });

    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      if (resizeRafRef.current) {
        cancelAnimationFrame(resizeRafRef.current);
      }
    };
  }, [triggerSpreadsheetResize]);

  useEffect(() => {
    triggerSpreadsheetResize();
  }, [layoutRevision, triggerSpreadsheetResize]);

  useEffect(() => {
    return () => {
      if (persistRafRef.current) {
        clearTimeout(persistRafRef.current);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="spreadsheet-container"
      tabIndex={0}
      style={{ '--sheet-default-font-size': `${DEFAULT_SHEET_FONT_SIZE}pt` }}
    >
      <Workbook
        ref={workbookRef}
        data={initialDataRef.current}
        defaultFontSize={DEFAULT_SHEET_FONT_SIZE}
        hooks={SHEET_HOOKS}
        toolbarItems={SHEET_TOOLBAR_ITEMS}
        onOp={scheduleWorkbookPersist}
      />
    </div>
  );
};

export default SpreadsheetComponent;

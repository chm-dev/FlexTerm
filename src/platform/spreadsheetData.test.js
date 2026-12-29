// "Has data" decision for the spreadsheet close guard: only a sheet with a
// cell counts, so untouched workbooks close without prompting.

import { describe, it, expect } from 'vitest';
import { spreadsheetHasData } from './spreadsheetData';

describe('spreadsheetHasData', () => {
  it('is false for an absent or malformed state', () => {
    expect(spreadsheetHasData(undefined)).toBe(false);
    expect(spreadsheetHasData(null)).toBe(false);
    expect(spreadsheetHasData('Sheet1')).toBe(false);
    expect(spreadsheetHasData(42)).toBe(false);
    expect(spreadsheetHasData({ name: 'Sheet1' })).toBe(false);
  });

  it('is false for no sheets or sheets with no cells', () => {
    expect(spreadsheetHasData([])).toBe(false);
    expect(spreadsheetHasData([{ name: 'Sheet1' }])).toBe(false);
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [], celldata: [] }])).toBe(false);
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [[], []] }])).toBe(false);
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [[null, undefined]] }])).toBe(false);
  });

  it('is true for one cell, via celldata or via 2D data', () => {
    expect(spreadsheetHasData([{ name: 'Sheet1', celldata: [{ r: 0, c: 0, v: '111' }] }])).toBe(true);
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [['111']] }])).toBe(true);
    // Falsy-but-present values are still cells.
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [[0]] }])).toBe(true);
    expect(spreadsheetHasData([{ name: 'Sheet1', data: [[false]] }])).toBe(true);
  });

  it('is true when any sheet has data, not only the first', () => {
    expect(
      spreadsheetHasData([
        { name: 'Sheet1', data: [], celldata: [] },
        { name: 'Sheet2', data: [[null, 'x']] },
      ])
    ).toBe(true);
  });

  it('never throws on malformed sheet entries', () => {
    expect(
      spreadsheetHasData([null, undefined, 'sheet', 42, { celldata: 'nope', data: 'nope' }, { celldata: [null], data: [[null]] }])
    ).toBe(false);
    expect(spreadsheetHasData([{ data: ['not-a-row'] }])).toBe(false);
  });
});

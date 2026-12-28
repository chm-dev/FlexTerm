import { describe, it, expect } from 'vitest';
import { Model, Actions, DockLocation } from 'flexlayout-react';
import { collectTabsetIds, nextTabsetId, sourceTabsetId } from './nextTabset.js';

// Builds a root row of `tabsets.length` tabsets (active = first unless
// specified), mirroring moveFocus.test.js's builder.
function buildModel(tabsets) {
  return Model.fromJson({
    global: {},
    borders: [],
    layout: {
      type: 'row',
      weight: 100,
      children: tabsets.map((ts) => ({
        type: 'tabset',
        weight: 100 / tabsets.length,
        ...(ts.active ? { active: true } : {}),
        children: ts.tabs.map((id) => ({
          type: 'tab',
          name: id,
          component: 'terminal',
          id,
        })),
      })),
    },
  });
}

describe('collectTabsetIds', () => {
  it('returns tabset ids in layout (preorder) order', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }, { tabs: ['t2'] }, { tabs: ['t3'] }]);
    const ids = collectTabsetIds(model);
    expect(ids).toEqual([
      model.getNodeById('t1').getParent().getId(),
      model.getNodeById('t2').getParent().getId(),
      model.getNodeById('t3').getParent().getId(),
    ]);
  });
});

describe('nextTabsetId', () => {
  it('returns the following tabset after the source terminal', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }, { tabs: ['t2'] }, { tabs: ['t3'] }]);
    expect(nextTabsetId(model, 't1')).toBe(model.getNodeById('t2').getParent().getId());
    expect(nextTabsetId(model, 't2')).toBe(model.getNodeById('t3').getParent().getId());
  });

  it('wraps from the last tabset to the first', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }, { tabs: ['t2'] }]);
    expect(nextTabsetId(model, 't2')).toBe(model.getNodeById('t1').getParent().getId());
  });

  it('falls back to the active tabset when no source terminal is given', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }, { tabs: ['t2'] }]);
    expect(sourceTabsetId(model)).toBe(model.getNodeById('t1').getParent().getId());
    expect(nextTabsetId(model, null)).toBe(model.getNodeById('t2').getParent().getId());
  });

  it('returns null with a single tabset (caller creates a new one)', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }]);
    expect(nextTabsetId(model, 't1')).toBeNull();
    expect(nextTabsetId(model, null)).toBeNull();
  });
});

describe('placement actions (library facts)', () => {
  it('ADD_NODE CENTER inserts the tab into the target tabset', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }, { tabs: ['t2'] }]);
    const target = model.getNodeById('t2').getParent().getId();
    model.doAction(Actions.addNode(
      { type: 'tab', name: 'new', component: 'editor', id: 'ed1' },
      target, DockLocation.CENTER, -1, true,
    ));
    expect(model.getNodeById('ed1').getParent().getId()).toBe(target);
  });

  it('ADD_NODE RIGHT on the only tabset creates a new tabset', () => {
    const model = buildModel([{ tabs: ['t1'], active: true }]);
    const only = model.getNodeById('t1').getParent().getId();
    expect(collectTabsetIds(model)).toHaveLength(1);
    model.doAction(Actions.addNode(
      { type: 'tab', name: 'new', component: 'terminal', id: 't9' },
      only, DockLocation.RIGHT, -1, true,
    ));
    expect(collectTabsetIds(model)).toHaveLength(2);
    expect(model.getNodeById('t9').getParent().getId()).not.toBe(only);
  });
});

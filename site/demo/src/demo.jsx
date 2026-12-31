import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Layout, Model, Actions, DockLocation } from "flexlayout-react";

/* -------------------------------------------------------------------------
   Static demo of the FlexTerm quake console, rendered inside the landing
   page's slide-down overlay. React + flexlayout-react are bundled by
   site/demo/build.mjs; this file is the only app code for the demo.
   ------------------------------------------------------------------------- */

const SHELLS = [
  { id: "bash", label: "Bash" },
  { id: "zsh", label: "Zsh" },
  { id: "fish", label: "Fish" },
  { id: "sh", label: "Sh" },
];

const COMPONENT_CARDS = [
  { type: "terminal", name: "Terminal", desc: "Shell session" },
  { type: "editor", name: "Editor", desc: "Code & text" },
  { type: "spreadsheet", name: "Spreadsheet", desc: "Tables & data" },
];

const GLOBAL_OPTIONS = {
  tabEnableClose: true,
  tabEnableRename: false,
  tabSetEnableClose: false,
  tabSetEnableDrop: true,
  tabSetEnableDrag: true,
  tabSetEnableDivide: true,
  tabSetEnableMaximize: false,
  tabSetEnableDeleteWhenEmpty: true,
  tabSetTabStripHeight: 38,
  tabSetMinWidth: 150,
  tabSetMinHeight: 100,
  splitterSize: 6,
  enableEdgeDock: true,
};

function initialModelJson() {
  return {
    global: { ...GLOBAL_OPTIONS },
    borders: [],
    layout: {
      type: "row",
      weight: 100,
      children: [
        {
          type: "tabset",
          weight: 43,
          children: [
            {
              type: "tab",
              name: "Terminal",
              component: "terminal",
              id: "terminal-1",
              config: { shell: "bash" },
            },
          ],
        },
        {
          type: "row",
          weight: 57,
          children: [
            {
              type: "tabset",
              weight: 56,
              children: [
                { type: "tab", name: "app.ts", component: "editor", id: "editor-1" },
              ],
            },
            {
              type: "tabset",
              weight: 44,
              children: [
                {
                  type: "tab",
                  name: "Milestones",
                  component: "spreadsheet",
                  id: "sheet-1",
                },
              ],
            },
          ],
        },
      ],
    },
  };
}

function countTabs(model) {
  let count = 0;
  model.visitNodes((node) => {
    if (node.getType() === "tab") count += 1;
  });
  return count;
}

/* ------------------------------- icons ---------------------------------- */

function TerminalGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="1.8" y="2.5" width="12.4" height="11" rx="2.4" />
      <path d="M4.6 6.4 6.8 8 4.6 9.6M8.2 10h3.2" />
    </svg>
  );
}

function EditorGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 2.5h5.2l2.8 2.8v8.2H4z" />
      <path d="M9.2 2.5v2.8H12" />
      <path d="M6 8.4 4.9 9.5 6 10.6M10 8.4l1.1 1.1L10 10.6" />
    </svg>
  );
}

function SheetGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M2 6.2h12M2 9.6h12M6 2.5v11M10 2.5v11" />
    </svg>
  );
}

const CARD_GLYPHS = {
  terminal: TerminalGlyph,
  editor: EditorGlyph,
  spreadsheet: SheetGlyph,
};

function PlusGlyph() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" focusable="false">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

/* ------------------------------ mock content ---------------------------- */

function terminalLines(prompt) {
  return [
    [[prompt, "t-prompt"], [" ./run-demo.sh", ""]],
    [["  ", ""], ["compiling", "t-dim"], ["  src/app.ts        ", ""], ["ok", "t-ok"]],
    [["  ", ""], ["compiling", "t-dim"], ["  src/checklist.ts  ", ""], ["ok", "t-ok"]],
    [["  ", ""], ["bundling", "t-dim"], ["   1.4 kB            ", ""], ["ok", "t-ok"]],
    [["build complete in 0.42s", "t-ok"]],
    [],
    [[prompt, "t-prompt"], [" test", ""]],
    [["  ", ""], ["PASS", "t-ok"], ["  nextMilestone picks the active milestone", ""]],
    [["  ", ""], ["PASS", "t-ok"], ["  greet includes the next milestone title", ""]],
    [["  ", ""], ["PASS", "t-ok"], ["  progress counts done milestones", ""]],
    [],
    [["3 passed", "t-ok"], [", 0 failed  ", ""], ["(0.18s)", "t-dim"]],
    [],
    [[prompt, "t-prompt"], [" status", ""]],
    [["  ", ""], ["terminal", "t-blue"], ["  flexterm-demo   ", ""], ["idle", "t-dim"]],
    [["  ", ""], ["editor", "t-amber"], ["    src/app.ts      ", ""], ["saved", "t-dim"]],
    [["  ", ""], ["sheet", "t-violet"], ["     Milestones      5 rows", ""]],
    [[prompt, "t-prompt"], [" "], ["\u258A", "t-cursor"]],
  ];
}

const CODE_LINES = [
  [["// Launch checklist \u2014 demo project", "c"]],
  [["// A small TypeScript demo service.", "c"]],
  [],
  [["interface", "k"], [" Milestone {", ""]],
  [["  id: ", ""], ["string", "t"], [";", ""]],
  [["  title: ", ""], ["string", "t"], [";", ""]],
  [["  status: ", ""], ['"done"', "s"], [" | ", ""], ['"active"', "s"], [" | ", ""], ['"next"', "s"], [";", ""]],
  [["}", ""]],
  [],
  [["const", "k"], [" milestones: Milestone[] = [", ""]],
  [["  { id: ", ""], ['"M1"', "s"], [", title: ", ""], ['"Workspace"', "s"], [", status: ", ""], ['"done"', "s"], [" },", ""]],
  [["  { id: ", ""], ['"M2"', "s"], [", title: ", ""], ['"Launch panel"', "s"], [", status: ", ""], ['"active"', "s"], [" },", ""]],
  [["];", ""]],
  [],
  [["export", "k"], [" ", ""], ["function", "k"], [" nextMilestone(list: Milestone[]) {", ""]],
  [["  ", ""], ["return", "k"], [" list.find((m) => m.status === ", ""], ['"active"', "s"], [");", ""]],
  [["}", ""]],
  [],
  [["export", "k"], [" ", ""], ["function", "k"], [" greet(name: ", ""], ["string", "t"], ["): ", ""], ["string", "t"], [" {", ""]],
  [["  ", ""], ["const", "k"], [" next = nextMilestone(milestones);", ""]],
  [["  ", ""], ["return", "k"], [" ", ""], ["`Hello, ${name} \u2014 next up: ${next?.title}`", "s"], [";", ""]],
  [["}", ""]],
];

const SHEET_HEAD = ["Milestone", "Feature", "Owner", "Status", "Progress"];
const SHEET_ROWS = [
  ["M1", "Workspace layout", "Ada", "Done", "100%"],
  ["M2", "Launch panel", "Ben", "Done", "100%"],
  ["M3", "Spreadsheet cut", "Cy", "Active", "65%"],
  ["M4", "Landing page", "Dee", "Next", "0%"],
  ["M5", "First release", "Ada", "Next", "0%"],
];
const SHEET_COLS = ["A", "B", "C", "D", "E"];

function TextLines({ lines }) {
  return lines.map((line, i) => (
    <React.Fragment key={i}>
      {line.map(([text, cls], j) =>
        cls ? (
          <span key={j} className={cls}>{text}</span>
        ) : (
          <React.Fragment key={j}>{text}</React.Fragment>
        ),
      )}
      {i < lines.length - 1 ? "\n" : ""}
    </React.Fragment>
  ));
}

function CodeLines() {
  return CODE_LINES.map((line, i) => (
    <React.Fragment key={i}>
      <span className="ln" aria-hidden="true">{i + 1}</span>
      {line.map(([text, cls], j) =>
        cls ? (
          <span key={j} className={cls}>{text}</span>
        ) : (
          <React.Fragment key={j}>{text}</React.Fragment>
        ),
      )}
      {i < CODE_LINES.length - 1 ? "\n" : ""}
    </React.Fragment>
  ));
}

function TerminalMock({ node }) {
  const config = node.getConfig ? node.getConfig() : undefined;
  const shell = (config && config.shell) || "bash";
  const prompt = shell === "zsh" ? "flexterm-demo %" : shell === "fish" ? "flexterm-demo >" : "flexterm-demo $";
  const lines = useMemo(() => terminalLines(prompt), [prompt]);
  return (
    <div className="demo-pane demo-pane--terminal">
      <pre className="demo-term" tabIndex={0} aria-label={`Static sample of a ${shell} terminal session`}>
        <TextLines lines={lines} />
      </pre>
    </div>
  );
}

function EditorMock() {
  return (
    <div className="demo-pane demo-pane--editor">
      <pre className="demo-code" tabIndex={0} aria-label="Static sample of app.ts in the editor">
        <CodeLines />
      </pre>
    </div>
  );
}

function SpreadsheetMock() {
  return (
    <div className="demo-pane demo-pane--sheet">
      <div className="demo-sheet-tools" aria-hidden="true">
        <span className="demo-sheet-tool-strong">Automatic</span>
        <span>11</span>
        <span className="demo-sheet-tool-strong">B</span>
        <span>I</span>
        <span>U</span>
        <span>A</span>
        <span className="demo-sheet-tool-sep" />
        <span>Grid</span>
        <span>Align</span>
      </div>
      <div className="demo-sheet-wrap">
        <table className="demo-sheet" aria-label="Static sample: Milestones spreadsheet">
          <thead>
            <tr>
              <th scope="col" aria-hidden="true" className="demo-sheet-corner"></th>
              {SHEET_COLS.map((col) => (
                <th scope="col" key={col} aria-hidden="true">{col}</th>
              ))}
            </tr>
            <tr>
              <th scope="row" aria-hidden="true">1</th>
              {SHEET_HEAD.map((name) => (
                <th scope="col" key={name}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SHEET_ROWS.map((row, index) => (
              <tr key={row[0]}>
                <th scope="row" aria-hidden="true">{index + 2}</th>
                {row.map((cell, i) => (
                  <td key={i}>{cell}</td>
                ))}
              </tr>
            ))}
            {[7, 8, 9, 10].map((n) => (
              <tr key={"empty-" + n}>
                <th scope="row" aria-hidden="true">{n}</th>
                {SHEET_COLS.map((col) => (
                  <td key={col}></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ------------------------------ demo app -------------------------------- */

function DemoApp() {
  const [model, setModel] = useState(() => Model.fromJson(initialModelJson()));
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const layoutRef = useRef(null);
  const launchBtnRef = useRef(null);
  const panelRef = useRef(null);
  const dragCleanupRef = useRef(null);
  const countersRef = useRef({ terminal: 1, editor: 1, spreadsheet: 1 });

  const cancelPendingDrag = useCallback(() => {
    if (dragCleanupRef.current) {
      dragCleanupRef.current();
      dragCleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onClosed = () => {
      cancelPendingDrag();
      setLauncherOpen(false);
    };
    window.addEventListener("demo-overlay-closed", onClosed);
    return () => {
      window.removeEventListener("demo-overlay-closed", onClosed);
      cancelPendingDrag();
    };
  }, [cancelPendingDrag]);

  // Close the launch panel when pressing outside it (and its top-bar button).
  useEffect(() => {
    if (!launcherOpen) return undefined;
    const onDown = (event) => {
      if (panelRef.current && panelRef.current.contains(event.target)) return;
      if (launchBtnRef.current && launchBtnRef.current.contains(event.target)) return;
      setLauncherOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [launcherOpen]);

  const uniqueName = useCallback(
    (base) => {
      const names = new Set();
      model.visitNodes((node) => {
        if (node.getType() === "tab") names.add(node.getName());
      });
      if (!names.has(base)) return base;
      let n = 2;
      while (names.has(base + " " + n)) n += 1;
      return base + " " + n;
    },
    [model],
  );

  const makeTab = useCallback(
    (spec) => {
      if (spec.type === "terminal") {
        const shell = spec.shell || "bash";
        countersRef.current.terminal += 1;
        const shellLabel = SHELLS.find((s) => s.id === shell);
        return {
          type: "tab",
          name: uniqueName(spec.shell && shellLabel ? shellLabel.label : "Terminal"),
          component: "terminal",
          id: "terminal-" + countersRef.current.terminal,
          config: { shell },
        };
      }
      if (spec.type === "editor") {
        countersRef.current.editor += 1;
        return {
          type: "tab",
          name: uniqueName("Editor"),
          component: "editor",
          id: "editor-" + countersRef.current.editor,
        };
      }
      countersRef.current.spreadsheet += 1;
      return {
        type: "tab",
        name: uniqueName("Spreadsheet"),
        component: "spreadsheet",
        id: "spreadsheet-" + countersRef.current.spreadsheet,
      };
    },
    [uniqueName],
  );

  const addTab = useCallback(
    (tabJson) => {
      const layout = layoutRef.current;
      if (layout && typeof layout.addTabToActiveTabSet === "function") {
        const added = layout.addTabToActiveTabSet(tabJson);
        if (added) return;
      }
      const target = model.getActiveTabset() || model.getFirstTabSet();
      if (target && typeof target.getId === "function") {
        model.doAction(Actions.addNode(tabJson, target.getId(), DockLocation.CENTER, -1, true));
      } else {
        // No tabsets left: add a fresh one beside the root row.
        model.doAction(Actions.addNode(tabJson, model.getRoot().getId(), DockLocation.RIGHT, -1, true));
      }
    },
    [model],
  );

  const addFromLauncher = useCallback(
    (spec) => {
      addTab(makeTab(spec));
      setLauncherOpen(false);
      window.requestAnimationFrame(() => {
        if (launchBtnRef.current) launchBtnRef.current.focus({ preventScroll: true });
      });
    },
    [addTab, makeTab],
  );

  // Click adds; dragging past a 5px threshold hands off to FlexLayout's own
  // drag engine (same mechanism as tab drag), so dropping on a pane edge splits.
  const beginCardMouseDown = useCallback(
    (event, spec) => {
      if (event.button !== 0 || !layoutRef.current) return;
      event.preventDefault();
      cancelPendingDrag();
      const startX = event.clientX;
      const startY = event.clientY;
      let active = true;

      const cleanup = () => {
        if (!active) return;
        active = false;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        dragCleanupRef.current = null;
      };
      const onMove = (moveEvent) => {
        if (!active) return;
        if (Math.abs(moveEvent.clientX - startX) <= 5 && Math.abs(moveEvent.clientY - startY) <= 5) return;
        cleanup();
        const tab = makeTab(spec);
        setLauncherOpen(false);
        if (layoutRef.current) {
          layoutRef.current.addTabWithDragAndDrop(undefined, tab, () => {});
        }
      };
      const onUp = () => {
        cleanup();
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [cancelPendingDrag, makeTab],
  );

  const handleCardClick = useCallback(
    (spec) => {
      addFromLauncher(spec);
    },
    [addFromLauncher],
  );

  const handleModelChange = useCallback(() => {
    setRevision((value) => value + 1);
  }, []);

  const resetLayout = useCallback(() => {
    cancelPendingDrag();
    setLauncherOpen(false);
    countersRef.current = { terminal: 1, editor: 1, spreadsheet: 1 };
    setModel(Model.fromJson(initialModelJson()));
    setRevision((value) => value + 1);
  }, [cancelPendingDrag]);

  const factory = useCallback((node) => {
    switch (node.getComponent()) {
      case "terminal":
        return <TerminalMock node={node} />;
      case "editor":
        return <EditorMock />;
      case "spreadsheet":
        return <SpreadsheetMock />;
      default:
        return null;
    }
  }, []);

  const iconFactory = useCallback((node) => {
    return <span className={"demo-tab-dot demo-tab-dot--" + node.getComponent()} aria-hidden="true" />;
  }, []);

  const tabCount = useMemo(() => countTabs(model), [model, revision]);

  return (
    <div className="demo-app-shell">
      <div className="demo-topbar">
        <div className="demo-brand">
          <img src="assets/brand/flexterm-icon.svg" alt="" width="24" height="24" aria-hidden="true" />
          <span className="demo-brand-name">FlexTerm</span>
          <span className="demo-brand-tag">Quake console</span>
        </div>

        <button
          ref={launchBtnRef}
          type="button"
          className="demo-launch-btn"
          id="demo-launcher"
          aria-expanded={launcherOpen ? "true" : "false"}
          aria-controls="demo-launch-panel"
          aria-haspopup="dialog"
          onClick={() => setLauncherOpen((open) => !open)}
        >
          <PlusGlyph />
          <span>Launch</span>
        </button>

        <div className="demo-topbar-end">
          <button type="button" className="demo-tbtn" onClick={resetLayout}>
            Reset layout
          </button>
          <button type="button" className="demo-tbtn demo-tbtn--close" data-demo-close aria-label="Close the quake console demo">
            <span>Close</span>
            <kbd aria-hidden="true">Esc</kbd>
          </button>
        </div>
      </div>

      <div
        className="demo-launch-panel"
        id="demo-launch-panel"
        role="dialog"
        aria-modal="false"
        aria-label="Launch panel"
        ref={panelRef}
        hidden={!launcherOpen}
      >
          <div className="demo-launch-head">
            <img src="assets/brand/flexterm-icon.svg" alt="" width="22" height="22" aria-hidden="true" />
            <span className="demo-launch-name">FlexTerm</span>
            <span className="demo-launch-sub">Local workspace</span>
          </div>
          <div className="demo-launch-cards">
            {COMPONENT_CARDS.map((card) => {
              const Glyph = CARD_GLYPHS[card.type];
              return (
                <button
                  key={card.type}
                  type="button"
                  className={"demo-launch-card demo-launch-card--" + card.type}
                  aria-label={`Add ${card.name} (${card.desc}). Click to add, or drag onto a pane edge to split.`}
                  onMouseDown={(event) => beginCardMouseDown(event, { type: card.type })}
                  onClick={() => handleCardClick({ type: card.type })}
                >
                  <span className="demo-launch-card-top">
                    <span className="demo-launch-card-icon" aria-hidden="true"><Glyph /></span>
                    <span className="demo-launch-card-plus" aria-hidden="true"><PlusGlyph /></span>
                  </span>
                  <span className="demo-launch-card-name">{card.name}</span>
                  <span className="demo-launch-card-desc">{card.desc}</span>
                </button>
              );
            })}
          </div>
          <div className="demo-launch-shells">
            <span className="demo-launch-label">Shells</span>
            {SHELLS.map((shell) => (
              <button
                key={shell.id}
                type="button"
                className="demo-shell-chip"
                aria-label={`Add a ${shell.label} terminal. Click to add, or drag onto a pane edge to split.`}
                onMouseDown={(event) => beginCardMouseDown(event, { type: "terminal", shell: shell.id })}
                onClick={() => handleCardClick({ type: "terminal", shell: shell.id })}
              >
                {shell.label}
              </button>
            ))}
          </div>
        <p className="demo-launch-note">Click to add a tab · drag a card onto a pane edge to split it</p>
      </div>

      <div className="demo-workspace">
        <Layout
          ref={layoutRef}
          model={model}
          factory={factory}
          iconFactory={iconFactory}
          onModelChange={handleModelChange}
        />
        {tabCount === 0 && (
          <div className="demo-empty">
            <p>No panes are open.</p>
            <button type="button" className="demo-empty-btn" onClick={() => setLauncherOpen(true)}>
              Launch a component
            </button>
          </div>
        )}
      </div>

      <div className="demo-statusbar" aria-hidden="true">
        <span className="demo-status-left"><span className="demo-status-dot"></span>Quake console demo · React + FlexLayout</span>
        <span>Drag tabs · drag gutters · drag Launch cards to split</span>
      </div>
    </div>
  );
}

const host = document.getElementById("demo-app");
if (host) {
  createRoot(host).render(<DemoApp />);
}

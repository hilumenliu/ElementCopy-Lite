/*
 * ElementCopy Lite V1.5.1+ — all code is encapsulated in an isolated content-script world.
 * No third-party runtime, telemetry, injected page scripts, or remote server.
 */
(() => {
  'use strict';
  const INSTANCE_KEY = '__ELEMENTCOPY_LITE_INSTANCE_V1__';
  if (globalThis[INSTANCE_KEY]) {
    globalThis[INSTANCE_KEY].destroy();
    return;
  }

  const MAX_ITEMS = 12;
  const STABLE_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa', 'data-hook'];
  const MAX_SELECTOR_CHARS = 700;
  const CAPTURE_MIN_INTERVAL_MS = 550;
  const SVG_CHILD_TAGS = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'ellipse', 'use', 'tspan']);

  const rootHost = document.createElement('elementcopy-lite-root');
  rootHost.setAttribute('data-elementcopy-lite', '');
  // The host must not block page pointer events. Interactive controls opt back in.
  rootHost.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;';
  const shadow = rootHost.attachShadow({ mode: 'closed' });

  let items = [];
  let activeIndex = -1;
  let hovered = null;
  let paused = false;
  let multiMode = true;
  let inlineEditorOpen = false;
  let drawerOpen = false;
  let visualPreviewOn = true;
  let dockPos = null;
  let undoState = null;
  let pendingVisualBlob = null;
  let frame = 0;
  let disposed = false;
  let feedbackTimer = 0;
  let locateTimer = 0;
  let toastTimer = 0;
  let copyingVisual = false;
  let lastCaptureAt = 0;
  const disposers = [];

  const styles = document.createElement('style');
  styles.textContent = `
    :host {
      color-scheme: light dark;
      --ec-bg: #ffffff;
      --ec-text: #19202b;
      --ec-sub: #647084;
      --ec-line: #e2e7ef;
      --ec-muted: #f3f6fa;
      --ec-blue: #2563eb;
      --ec-blue-soft: rgba(37,99,235,.10);
      --ec-green: #128052;
      --ec-green-bg: #e8f6ef;
      --ec-amber: #9b6a20;
      --ec-amber-bg: #fff8eb;
      --ec-callout-bg: rgba(255,255,255,.97);
      --ec-callout-text: #1e375e;
      --ec-callout-empty-bg: rgba(255,251,243,.97);
      --ec-callout-empty-text: #82521c;
      --ec-shadow: 0 14px 44px rgba(18,28,45,.18), 0 2px 10px rgba(18,28,45,.08);
    }
    *, *::before, *::after { box-sizing: border-box; }
    @media (prefers-color-scheme: dark) {
      :host {
        --ec-bg: #1e222b;
        --ec-text: #f3f5f9;
        --ec-sub: #a3abb8;
        --ec-line: #363d4b;
        --ec-muted: #292e3a;
        --ec-blue: #6aa1ff;
        --ec-blue-soft: rgba(106,161,255,.16);
        --ec-green: #4ade80;
        --ec-green-bg: rgba(34,197,94,.16);
        --ec-amber: #fbbf24;
        --ec-amber-bg: rgba(245,158,11,.16);
        --ec-callout-bg: rgba(30,34,43,.96);
        --ec-callout-text: #e6eefc;
        --ec-callout-empty-bg: rgba(44,36,24,.96);
        --ec-callout-empty-text: #fcd34d;
        --ec-shadow: 0 18px 50px rgba(0,0,0,.52), 0 2px 12px rgba(0,0,0,.3);
      }
    }
    .ec { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; color: var(--ec-text); font-size: 13px; line-height: 1.45; -webkit-font-smoothing: antialiased; }
    button, textarea { font: inherit; }
    button { cursor: pointer; }
    button:focus-visible, textarea:focus-visible { outline: 2px solid var(--ec-blue); outline-offset: 2px; }
    [hidden] { display: none !important; }

    /* Top compact floating dock */
    .dock {
      position: fixed;
      left: 50%;
      top: 12px;
      transform: translateX(-50%);
      z-index: 7;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      background: var(--ec-bg);
      border: 1px solid var(--ec-line);
      border-radius: 999px;
      box-shadow: var(--ec-shadow);
      pointer-events: auto;
      max-width: calc(100vw - 16px);
      white-space: nowrap;
      user-select: none;
    }
    .dock.paused { border-color: #d97706; }
    .dock-drag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 6px 3px 4px;
      border-radius: 999px;
      cursor: grab;
      touch-action: none;
      color: var(--ec-text);
      flex: none;
    }
    .dock-drag:active { cursor: grabbing; }
    .dock-mark { display: grid; place-items: center; color: var(--ec-blue); }
    .dock-title { font-size: 12px; font-weight: 700; letter-spacing: -.2px; }
    .dock-hint { color: var(--ec-sub); font-size: 11px; padding: 0 4px; overflow: hidden; text-overflow: ellipsis; }
    .dock-hint.warn { color: var(--ec-amber); font-weight: 600; }
    .dock-sep { width: 1px; height: 18px; background: var(--ec-line); flex: none; }

    .chip-strip {
      display: flex;
      align-items: center;
      gap: 4px;
      overflow-x: auto;
      flex: 0 1 auto;
      min-width: 0;
      max-width: min(320px, 38vw);
      scrollbar-width: none;
      padding: 1px 0;
    }
    .chip-strip::-webkit-scrollbar { display: none; }
    .task-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 26px;
      padding: 0 8px;
      border-radius: 999px;
      border: 1px solid var(--ec-line);
      background: var(--ec-muted);
      color: var(--ec-text);
      font-size: 11px;
      font-weight: 650;
      font-variant-numeric: tabular-nums;
      flex: none;
      transition: border-color .12s, background .12s;
    }
    .task-chip:hover { border-color: var(--ec-blue); }
    .task-chip.active { border-color: var(--ec-blue); background: var(--ec-blue-soft); color: var(--ec-blue); }
    .task-chip .dot { width: 6px; height: 6px; border-radius: 50%; background: #d97706; flex: none; }
    .task-chip.done .dot { background: #16a34a; }

    .pill-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 28px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid var(--ec-line);
      background: var(--ec-bg);
      color: var(--ec-text);
      font-size: 11px;
      font-weight: 600;
      flex: none;
    }
    .pill-btn:hover { background: var(--ec-muted); }
    .pill-btn:disabled { opacity: .5; cursor: progress; }
    .pill-btn.active { border-color: var(--ec-blue); color: var(--ec-blue); background: var(--ec-blue-soft); }
    .pill-btn.warn { border-color: #d97706; color: var(--ec-amber); background: var(--ec-amber-bg); }
    .pill-btn.primary { background: #2563eb; border-color: #2563eb; color: #fff; font-weight: 650; padding: 0 11px; }
    .pill-btn.primary:hover { background: #1d4ed8; border-color: #1d4ed8; }

    .icon-btn {
      border: 0;
      background: transparent;
      color: var(--ec-sub);
      border-radius: 8px;
      width: 26px;
      height: 26px;
      display: grid;
      place-items: center;
      padding: 0;
      flex: none;
    }
    .icon-btn:hover { background: var(--ec-muted); color: var(--ec-text); }
    .icon-btn:disabled { opacity: .28; cursor: not-allowed; }
    .icon-btn:disabled:hover { background: transparent; color: var(--ec-sub); }
    .dock .icon-btn { border-radius: 999px; }

    /* Optional collapsible task drawer */
    .drawer {
      position: fixed;
      z-index: 6;
      width: min(352px, calc(100vw - 16px));
      max-height: min(58vh, 460px);
      display: flex;
      flex-direction: column;
      background: var(--ec-bg);
      border: 1px solid var(--ec-line);
      border-radius: 15px;
      box-shadow: var(--ec-shadow);
      padding: 13px;
      pointer-events: auto;
    }
    .drawer-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 9px; }
    .drawer-title { font-size: 12px; font-weight: 700; display: flex; align-items: center; gap: 7px; }
    .count { font-variant-numeric: tabular-nums; color: var(--ec-sub); font-weight: 400; font-size: 11px; }
    .drawer-tools { display: flex; align-items: center; gap: 8px; }
    .preview-toggle { border: 0; background: transparent; color: var(--ec-blue); font-size: 11px; padding: 2px 4px; border-radius: 6px; }
    .preview-toggle:hover { background: var(--ec-muted); }

    .selection-list { display: flex; flex-direction: column; gap: 6px; overflow: auto; scrollbar-width: thin; min-height: 0; flex: 1; padding-right: 2px; }
    .selection-row { border: 1px solid var(--ec-line); border-radius: 10px; padding: 7px; display: flex; align-items: center; gap: 6px; min-width: 0; }
    .selection-row.active { border-color: var(--ec-blue); background: var(--ec-muted); }
    .selection-number { flex: none; display: grid; place-items: center; height: 22px; width: 22px; border-radius: 6px; background: var(--ec-muted); color: var(--ec-blue); font-weight: 650; font-size: 11px; }
    .selection-number.done { background: var(--ec-green-bg); color: var(--ec-green); }
    .selection-target { background: none; color: inherit; min-width: 0; flex: 1; display: block; text-align: left; padding: 0; border: 0; }
    .selection-target:hover .selection-title { color: var(--ec-blue); }
    .selection-title { font-weight: 600; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: block; }
    .selection-selector { font: 11px/1.4 ui-monospace, SFMono-Regular, Consolas, monospace; color: var(--ec-sub); white-space: nowrap; text-overflow: ellipsis; overflow: hidden; margin-top: 1px; }
    .selection-note { font-size: 10px; color: var(--ec-blue); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
    .selection-note.empty { color: var(--ec-amber); }
    .selection-actions { display: flex; align-items: center; gap: 1px; flex: none; }
    .selection-actions .icon-btn { width: 22px; height: 23px; border-radius: 5px; }
    .locate { color: var(--ec-blue); }

    .shortcuts { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--ec-line); display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--ec-sub); font-size: 11px; min-width: 0; }
    .shortcut-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .shortcut-settings { border: 0; background: transparent; padding: 2px; color: var(--ec-blue); font-size: 11px; flex: none; }
    .shortcut-settings:hover { text-decoration: underline; }
    .drawer-foot { margin-top: 6px; font-size: 10px; color: var(--ec-sub); display: flex; justify-content: space-between; gap: 8px; }

    /* Anchored inline note editor right next to the selected element */
    .inline-editor {
      position: fixed;
      z-index: 5;
      width: min(300px, calc(100vw - 16px));
      background: var(--ec-bg);
      border: 1.5px solid var(--ec-blue);
      border-radius: 13px;
      box-shadow: var(--ec-shadow);
      padding: 9px 10px 8px;
      pointer-events: auto;
    }
    .ie-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 6px; }
    .ie-identity { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
    .ie-num { flex: none; padding: 1px 6px; border-radius: 6px; background: #2563eb; color: #fff; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .ie-title { font-size: 12px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ie-actions { display: flex; align-items: center; gap: 1px; flex: none; }
    .ie-actions .icon-btn { width: 23px; height: 23px; border-radius: 6px; }
    .ie-note {
      display: block;
      width: 100%;
      min-height: 44px;
      max-height: 132px;
      resize: none;
      overflow-y: auto;
      background: var(--ec-muted);
      color: var(--ec-text);
      border: 1px solid var(--ec-line);
      border-radius: 9px;
      padding: 7px 9px;
      font-size: 12px;
      line-height: 1.5;
      outline: none;
    }
    .ie-note::placeholder { color: var(--ec-sub); }
    .ie-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 10px; color: var(--ec-sub); }
    .ie-selector { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ie-hint { flex: none; white-space: nowrap; }

    /* Passive highlights & in-page callouts */
    .outline { position: fixed; pointer-events: none; border: 2px solid #3478f6; background: rgba(52,120,246,.10); border-radius: 5px; z-index: 1; box-shadow: 0 0 0 1px rgba(255,255,255,.85) inset; }
    .outline.hover { border: 1.5px dashed #3478f6; background: rgba(52,120,246,.065); }
    .outline.selected { border: 2px solid #2865e9; background: rgba(52,120,246,.12); }
    .outline.selected.active { border-width: 3px; box-shadow: 0 0 0 2px rgba(40,101,233,.20); }
    .outline-tag { position: absolute; left: 0; top: -22px; height: 19px; padding: 1px 6px; border-radius: 5px; background: #2865e9; color: #fff; white-space: nowrap; font: 11px/16px ui-monospace, SFMono-Regular, Consolas, monospace; max-width: 190px; overflow: hidden; text-overflow: ellipsis; }
    .outline.hover .outline-tag { background: #172a48; }

    .ec-callout {
      position: fixed;
      z-index: 3;
      display: flex;
      align-items: center;
      gap: 6px;
      max-width: 260px;
      min-width: 64px;
      padding: 5px 8px;
      border: 1px solid #6da4ff;
      background: var(--ec-callout-bg);
      box-shadow: 0 3px 12px rgba(27,58,117,.18);
      border-radius: 8px;
      color: var(--ec-callout-text);
      font: 11px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      pointer-events: none;
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
    }
    .ec-callout .num { flex: none; border-radius: 5px; background: #245fe4; color: #fff; padding: 1px 5px; font-weight: 700; }
    .ec-callout .preview { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ec-callout.compact .preview { display: none; }
    .ec-callout.empty { border-color: #e6bb74; color: var(--ec-callout-empty-text); background: var(--ec-callout-empty-bg); }
    .ec-callout.empty .num { background: #b87c26; }
    .ec-callout.active { box-shadow: 0 0 0 2px rgba(42,111,238,.25), 0 3px 12px rgba(27,58,117,.18); }

    .locate-pulse { animation: ec-locate-pulse .75s ease-out 2; }
    @keyframes ec-locate-pulse { from { box-shadow: 0 0 0 2px rgba(37,99,235,.55); } to { box-shadow: 0 0 0 16px rgba(37,99,235,0); } }

    .toast {
      position: fixed;
      left: 50%;
      top: 64px;
      transform: translateX(-50%);
      border-radius: 10px;
      background: #18253d;
      color: #fff;
      padding: 8px 12px;
      font-size: 12px;
      box-shadow: 0 9px 28px rgba(0,0,0,.24);
      pointer-events: none;
      z-index: 8;
      max-width: calc(100vw - 24px);
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .toast.interactive { pointer-events: auto; }
    .toast-action {
      border: 1px solid rgba(255,255,255,.32);
      background: rgba(255,255,255,.12);
      color: #fff;
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      flex: none;
    }
    .toast-action:hover { background: rgba(255,255,255,.22); }

    @media (max-width: 640px) {
      .dock { padding: 5px 7px; gap: 4px; }
      .dock-title, .dock-hint { display: none; }
      .chip-strip { max-width: 34vw; }
    }
    @media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto !important; } }
  `;
  shadow.append(styles);

  const $ = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = String(text);
    return el;
  };
  const svg = (name, size = 15) => {
    const wrap = document.createElement('span');
    wrap.style.cssText = `display:inline-flex;width:${size}px;height:${size}px;align-items:center;justify-content:center;flex:none`;
    wrap.innerHTML = ({
      cross: '<path d="M18 6 6 18M6 6l12 12"/>',
      scan: '<path d="M7 3H5a2 2 0 0 0-2 2v2m14-4h2a2 2 0 0 1 2 2v2M3 17v2a2 2 0 0 0 2 2h2m14-4v2a2 2 0 0 1-2 2h-2"/><rect x="8" y="8" width="8" height="8" rx="2"/>',
      copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
      check: '<path d="m5 12 4 4L19 6"/>',
      trash: '<path d="M3 6h18m-2 0-.8 14H5.8L5 6m3 0V4h8v2m-6 4v7m4-7v7"/>',
      keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
      up: '<path d="m18 15-6-6-6 6"/>',
      down: '<path d="m6 9 6 6 6-6"/>',
      camera: '<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/>',
      locate: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
      pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
      play: '<polygon points="6 4 20 12 6 20 6 4"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'
    })[name] || '';
    const markup = wrap.innerHTML;
    wrap.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${markup}</svg>`;
    return wrap;
  };
  const iconButton = (icon, title, fn, size = 15) => {
    const el = $('button', 'icon-btn');
    el.type = 'button';
    el.title = title;
    el.setAttribute('aria-label', title);
    el.append(svg(icon, size));
    el.addEventListener('click', fn);
    return el;
  };

  function openShortcutSettings() {
    try {
      chrome.runtime.sendMessage({ type: 'ELEMENTCOPY_LITE_OPEN_SHORTCUTS' }, (reply) => {
        if (chrome.runtime.lastError || !reply?.ok) showToast('请手动打开 chrome://extensions/shortcuts');
      });
    } catch (_) { showToast('请手动打开 chrome://extensions/shortcuts'); }
  }

  // Passive highlight layer behind dock, drawer, and inline editor.
  const marksLayer = $('div', 'ec');
  shadow.append(marksLayer);
  const hoverBox = $('div', 'outline hover');
  const hoverTag = $('div', 'outline-tag');
  hoverBox.append(hoverTag);
  hoverBox.hidden = true;
  marksLayer.append(hoverBox);
  const selectedBoxes = [];
  const callouts = [];

  // Compact top floating dock
  const dock = $('div', 'ec dock');
  dock.setAttribute('role', 'region');
  dock.setAttribute('aria-label', 'ElementCopy 悬浮工具栏');

  const dockDrag = $('div', 'dock-drag');
  dockDrag.title = '按住拖动工具栏位置 · 双击恢复顶部居中';
  const dockMark = $('span', 'dock-mark');
  dockMark.append(svg('scan', 16));
  const dockTitle = $('span', 'dock-title', 'ElementCopy');
  dockDrag.append(dockMark, dockTitle);

  const dockHint = $('span', 'dock-hint', '点击选元素 · 双击快速复制');
  const chipStrip = $('div', 'chip-strip');
  chipStrip.setAttribute('aria-label', '已选任务序号');

  const dockSep = $('span', 'dock-sep');

  const pauseBtn = $('button', 'pill-btn');
  pauseBtn.type = 'button';
  pauseBtn.addEventListener('click', () => {
    paused = !paused;
    if (paused) hovered = null;
    updateDock();
    updateInlineEditor();
    scheduleDraw();
  });

  const modeBtn = $('button', 'pill-btn');
  modeBtn.type = 'button';
  modeBtn.addEventListener('click', () => {
    multiMode = !multiMode;
    updateDock();
    showToast(multiMode ? '已切到连选模式：点击新元素直接追加' : '已切到单选模式：点击新元素替换（按住 Shift 仍可多选）');
  });

  const drawerBtn = $('button', 'pill-btn');
  drawerBtn.type = 'button';
  drawerBtn.addEventListener('click', () => {
    drawerOpen = !drawerOpen;
    updateDrawer();
    positionDrawer();
  });

  const visualBtn = $('button', 'pill-btn');
  visualBtn.type = 'button';
  visualBtn.title = '逐项定位页面中的已选元素，分别截图并合成一张带独立备注的 PNG';
  visualBtn.append(svg('camera', 13), document.createTextNode('附图'));
  visualBtn.addEventListener('click', () => void copyWithVisual());

  const copyBtn = $('button', 'pill-btn primary');
  copyBtn.type = 'button';
  copyBtn.append(svg('copy', 13), document.createTextNode('复制'));
  copyBtn.addEventListener('click', () => void copyToClipboard());

  const clearBtn = iconButton('trash', '清空已选元素', () => {
    if (!items.length) return;
    saveUndo('已清空所选元素');
    items = [];
    activeIndex = -1;
    inlineEditorOpen = false;
    drawerOpen = false;
    hovered = null;
    clearTimeout(feedbackTimer);
    render();
  }, 14);

  const shortcutIconBtn = iconButton('keyboard', '设置启动 / 复制快捷键', openShortcutSettings, 14);
  const exitBtn = iconButton('cross', '退出拾取 (Esc)', destroy, 14);

  dock.append(
    dockDrag, dockHint, chipStrip, dockSep,
    pauseBtn, modeBtn, drawerBtn, visualBtn, copyBtn, clearBtn, shortcutIconBtn, exitBtn
  );
  shadow.append(dock);

  // Drag-to-move dock (prevents top-center dock from blocking elements beneath it)
  let dragState = null;
  dockDrag.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = dock.getBoundingClientRect();
    dragState = { startX: e.clientX, startY: e.clientY, origLeft: r.left, origTop: r.top, moved: false };
    dockDrag.setPointerCapture?.(e.pointerId);
  });
  dockDrag.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
    dragState.moved = true;
    const r = dock.getBoundingClientRect();
    const left = Math.max(8, Math.min(innerWidth - r.width - 8, dragState.origLeft + dx));
    const top = Math.max(8, Math.min(innerHeight - r.height - 8, dragState.origTop + dy));
    dockPos = { left, top };
    applyDockPosition();
    if (drawerOpen) positionDrawer();
  });
  const endDrag = () => { dragState = null; };
  dockDrag.addEventListener('pointerup', endDrag);
  dockDrag.addEventListener('pointercancel', endDrag);
  dockDrag.addEventListener('dblclick', () => {
    dockPos = null;
    applyDockPosition();
    if (drawerOpen) positionDrawer();
  });

  function applyDockPosition() {
    if (!dockPos) {
      dock.style.left = '50%';
      dock.style.top = '12px';
      dock.style.transform = 'translateX(-50%)';
      return;
    }
    const r = dock.getBoundingClientRect();
    dockPos.left = Math.max(8, Math.min(innerWidth - r.width - 8, dockPos.left));
    dockPos.top = Math.max(8, Math.min(innerHeight - r.height - 8, dockPos.top));
    dock.style.left = `${dockPos.left}px`;
    dock.style.top = `${dockPos.top}px`;
    dock.style.transform = 'none';
  }

  // Collapsible task list drawer (hidden by default to keep screen open)
  const drawer = $('section', 'ec drawer');
  drawer.setAttribute('role', 'dialog');
  drawer.setAttribute('aria-label', 'ElementCopy 任务清单');
  drawer.hidden = true;
  const drawerHead = $('div', 'drawer-head');
  const drawerTitleWrap = $('div', 'drawer-title');
  const drawerTitle = $('span', '', '任务清单');
  const count = $('span', 'count', '0 / 12');
  drawerTitleWrap.append(drawerTitle, count);
  const drawerTools = $('div', 'drawer-tools');
  const togglePreview = $('button', 'preview-toggle', '隐藏页内标签');
  togglePreview.type = 'button';
  togglePreview.addEventListener('click', () => {
    visualPreviewOn = !visualPreviewOn;
    togglePreview.textContent = visualPreviewOn ? '隐藏页内标签' : '显示页内标签';
    scheduleDraw();
  });
  drawerTools.append(togglePreview, iconButton('cross', '收起清单 (Esc)', () => { drawerOpen = false; updateDrawer(); }, 14));
  drawerHead.append(drawerTitleWrap, drawerTools);

  const selectedList = $('div', 'selection-list');
  selectedList.setAttribute('aria-label', '已选择的元素');

  const shortcuts = $('div', 'shortcuts');
  const shortcutText = $('span', 'shortcut-text', '启动 / 复制：读取快捷键…');
  const shortcutSettings = $('button', 'shortcut-settings', '设置 ›');
  shortcutSettings.type = 'button';
  shortcutSettings.addEventListener('click', openShortcutSettings);
  shortcuts.append(shortcutText, shortcutSettings);

  const drawerFoot = $('div', 'drawer-foot');
  drawerFoot.append($('span', '', '⌘/Ctrl+Enter 复制 · +Shift 附图 · ↑↓ 调父子级'), $('span', '', 'Esc 收起/退出'));
  drawer.append(drawerHead, selectedList, shortcuts, drawerFoot);
  shadow.append(drawer);

  // Anchored inline note editor right next to the selected element
  const inlineEditor = $('section', 'ec inline-editor');
  inlineEditor.setAttribute('role', 'dialog');
  inlineEditor.setAttribute('aria-label', '当前元素修改要求');
  inlineEditor.hidden = true;

  const ieHead = $('div', 'ie-head');
  const ieIdentity = $('div', 'ie-identity');
  const ieNum = $('span', 'ie-num', '#1');
  const ieTitle = $('span', 'ie-title', '');
  ieIdentity.append(ieNum, ieTitle);

  const ieActions = $('div', 'ie-actions');
  const ieUpBtn = iconButton('up', '选择父元素 (↑)', () => navigateParent(), 14);
  const ieDownBtn = iconButton('down', '返回子元素 (↓)', () => navigateChild(), 14);
  const ieDelBtn = iconButton('trash', '移除此元素', () => {
    if (activeIndex >= 0) removeTask(activeIndex);
  }, 13);
  const ieDoneBtn = iconButton('check', '完成并收起气泡 (Enter)', () => closeInlineEditor(), 14);
  ieActions.append(ieUpBtn, ieDownBtn, ieDelBtn, ieDoneBtn);
  ieHead.append(ieIdentity, ieActions);

  const note = $('textarea', 'ie-note');
  note.id = 'elementcopy-lite-note';
  note.maxLength = 4000;
  note.placeholder = '输入修改要求… (Enter 收起 · Shift+Enter 换行 · ⌘/Ctrl+Enter 复制)';
  note.setAttribute('aria-label', '当前元素的修改要求');

  function syncNoteHeight() {
    note.style.height = 'auto';
    note.style.height = `${Math.max(44, Math.min(132, note.scrollHeight))}px`;
  }

  note.addEventListener('input', () => {
    const curr = currentItem();
    if (!curr) return;
    curr.note = note.value;
    syncNoteHeight();
    updateInlineMeta();
    updateRowNote(activeIndex);
    updateChipNote(activeIndex);
    scheduleDraw();
  });

  note.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      closeInlineEditor();
    }
  });

  const ieFoot = $('div', 'ie-foot');
  const ieSelector = $('span', 'ie-selector', '');
  const ieHint = $('span', 'ie-hint', 'Enter 完成');
  ieFoot.append(ieSelector, ieHint);
  inlineEditor.append(ieHead, note, ieFoot);
  shadow.append(inlineEditor);

  function loadShortcuts() {
    try {
      chrome.runtime.sendMessage({ type: 'ELEMENTCOPY_LITE_SHORTCUTS' }, (reply) => {
        if (disposed || chrome.runtime.lastError) return;
        const commands = reply?.commands || [];
        const startup = commands.find((c) => c.name === '_execute_action')?.shortcut || '';
        const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || '');
        const pretty = (key) => {
          if (!key) return '';
          if (isMac || /Command|MacCtrl/i.test(key)) {
            return key.replace(/Command/gi, '⌘').replace(/MacCtrl/gi, '⌃').replace(/Shift/gi, '⇧').replace(/Alt/gi, '⌥').replace(/\+/g, '');
          }
          return key;
        };
        if (!startup) {
          shortcutText.textContent = '启动快捷键未绑定（点图标可用）';
          shortcutText.style.color = '';
          shortcutSettings.textContent = '去设置 ›';
          shortcutSettings.title = '在 Chrome 快捷键页绑定启动/退出键（建议 Alt+Shift+E）';
        } else {
          shortcutText.textContent = `启动 ${pretty(startup)} · ${isMac ? '⌘Enter' : 'Ctrl+Enter'} 复制`;
          shortcutText.style.color = '';
          shortcutSettings.textContent = '修改 ›';
          shortcutSettings.title = '在 Chrome 原生扩展快捷键页面修改启动/退出键';
        }
        shortcutText.title = shortcutText.textContent;
      });
    } catch (_) { shortcutText.textContent = '快捷键可在扩展设置中修改'; }
  }

  const toast = $('div', 'ec toast');
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.hidden = true;
  shadow.append(toast);

  // Privacy: never copy URL query/hash, input values, passwords, or src/href tokens.
  const redact = (value) => String(value || '')
    .replace(/\b(?:Bearer\s+)[A-Za-z0-9._~+\/-]{6,}/gi, 'Bearer [已隐藏]')
    .replace(/\b(?:sk-(?:proj-)?|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{8,}/gi, '[令牌已隐藏]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[邮箱已隐藏]')
    .replace(/\b(?:\d[ -]?){12,19}\b/g, '[数字已隐藏]');
  const concise = (text, limit = 90) => redact(String(text || '').replace(/[\r\n\t\u00a0\s]+/g, ' ').trim()).slice(0, limit);
  const pageURL = () => {
    try { const url = new URL(location.href); return url.origin === 'null' ? url.href.split(/[?#]/)[0] : url.origin + url.pathname; }
    catch { return location.pathname || '[unknown]'; }
  };
  const composedParent = (el) => el?.parentElement || (el?.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const isSensitive = (el) => {
    try {
      if (el.matches('input[type="password"],input[type="hidden"],input[type="file"]')) return true;
      for (let node = el, depth = 0; node && depth < 28; node = composedParent(node), depth++) {
        if (node.matches('[data-private],[data-sensitive],[data-secret]')) return true;
      }
    } catch {}
    return false;
  };
  const isChartSVG = (el) => {
    if (el?.localName !== 'svg') return false;
    try {
      const { width, height } = el.getBoundingClientRect();
      if (width < 240 || height < 110) return false;
      return el.querySelectorAll('text').length >= 4
        || (el.querySelectorAll('path,line,polyline,rect,circle').length >= 20
          && el.querySelectorAll('g').length >= 3);
    } catch { return false; }
  };
  const roleOf = (el) => {
    if (isChartSVG(el)) return '图表';
    const explicit = concise(el.getAttribute('role'), 32);
    if (explicit) return explicit;
    const tag = el.localName;
    if (tag === 'a') return '链接';
    if (tag === 'button') return '按钮';
    if (tag === 'img') return '图片';
    if (tag === 'input') return '输入框';
    if (tag === 'textarea') return '多行输入框';
    if (tag === 'select') return '下拉框';
    if (/^h[1-6]$/.test(tag)) return '标题';
    if (tag === 'nav') return '导航';
    if (tag === 'svg') return '图标';
    return tag;
  };
  const sensitiveField = (el) => {
    if (isSensitive(el)) return true;
    const field = el.closest('input,textarea,select,[contenteditable]');
    if (!field) return false;
    const hint = `${field.getAttribute('name') || ''} ${field.getAttribute('autocomplete') || ''} ${field.getAttribute('id') || ''}`;
    return /password|token|secret|api.?key|auth|credit|card.?number|cvv|otp|one.?time|ssn/i.test(hint);
  };
  const hasSensitiveDescendants = (el) => !!el.querySelector?.('[data-private],[data-sensitive],[data-secret],input[type="password"],input[type="hidden"],input[autocomplete="one-time-code"]');
  const visibleText = (el) => {
    if (sensitiveField(el)) return '[敏感元素，内容已省略]';
    if (hasSensitiveDescendants(el)) return '[包含敏感子元素，文本已省略]';
    if (el.matches('input,textarea,select,[contenteditable]')) {
      return concise(el.getAttribute('aria-label') || el.getAttribute('placeholder') || '', 100);
    }
    const label = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title');
    if (label) return concise(label, 100);
    if (el.localName === 'svg') {
      const title = el.querySelector(':scope > title');
      if (title?.textContent) return concise(title.textContent, 100);
      if (isChartSVG(el)) return 'SVG 图表区域（含图形与坐标标签）';
      return '';
    }
    return concise(el.textContent, 100);
  };
  const cssEscape = (v) => {
    if (globalThis.CSS && typeof CSS.escape === 'function') return CSS.escape(v);
    return String(v).replace(/(^[0-9])|([^a-zA-Z0-9_-])/g, (match, digit) => digit ? `\\3${digit} ` : `\\${match}`);
  };
  const escapeAttr = (v) => String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
  const isGeneratedIdentifier = (value) => {
    const v = String(value || '');
    return /^_[a-z0-9-]{12,}_\d+$/i.test(v)
      || /^(?:id__|react-select-|radix-|headlessui-|ember|:r[0-9a-z]+:|rc_select_)/i.test(v)
      || /^(?=[a-f0-9]*\d)[a-f0-9]{8,}$/i.test(v)
      || /(?:^|[-_])(?=[a-z0-9]*\d)[a-z0-9]{10,}$/i.test(v)
      || /(?:^|[-_])(?=(?:[a-z0-9]*[A-Z]){3,})[a-zA-Z0-9]{10,}$/.test(v)
      || /\d{8,}/.test(v);
  };
  const isSemanticClass = (s) => s.length >= 2 && s.length <= 26 && /^[a-zA-Z][\w-]*$/.test(s) && !/^(css-|jsx-|sc-|_|ng-|__[a-zA-Z])/i.test(s) && !/^(?=[a-f0-9]*\d)[a-f0-9]{8,}$/i.test(s) && !/^[a-z]{1,3}\d{4,}$/i.test(s) && !isGeneratedIdentifier(s) && !/^r-[a-z0-9]{5,}$/i.test(s);
  const nthOfType = (el) => {
    let n = 1;
    for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (sibling.localName === el.localName) n++;
    }
    return n;
  };
  const tagOf = (el) => el.localName || el.tagName.toLowerCase();
  const isUnique = (root, selector, el) => {
    try {
      const hits = root.querySelectorAll(selector);
      return hits.length === 1 && hits[0] === el;
    } catch { return false; }
  };
  function withinRootSelector(el, root) {
    const segment = (node) => {
      const tag = tagOf(node);
      for (const key of STABLE_ATTRS) {
        const val = node.getAttribute(key);
        if (val && val.length <= 90 && !isGeneratedIdentifier(val)) {
          const valSelector = `[${key}="${escapeAttr(val)}"]`;
          if (isUnique(root, valSelector, node)) return { value: valSelector, stable: true };
        }
      }
      const id = node.getAttribute('id');
      if (id && id.length < 90 && !isGeneratedIdentifier(id) && isUnique(root, `#${cssEscape(id)}`, node)) return { value: `#${cssEscape(id)}`, stable: true };
      const classes = Array.from(node.classList || []).filter(isSemanticClass).slice(0, 2);
      if (classes.length) {
        const cls = `${tag}.${classes.map(cssEscape).join('.')}`;
        if (isUnique(root, cls, node)) return { value: cls, stable: true };
      }
      const typeIndex = nthOfType(node);
      return { value: `${tag}:nth-of-type(${typeIndex})`, stable: false };
    };
    const leaf = segment(el);
    if (leaf.stable) return leaf.value;
    const segments = [leaf.value];
    let node = el;
    for (let depth = 0; depth < 32; depth++) {
      const parent = node.parentElement;
      if (!parent) break;
      const part = segment(parent);
      segments.unshift(part.value);
      const path = segments.join(' > ');
      if (part.stable || isUnique(root, path, el)) return path;
      node = parent;
    }
    const full = segments.join(' > ');
    return isUnique(root, full, el) ? full : '[unresolvable]';
  }
  const selectorStrategy = (selector) => {
    if (/^#(?!\d)/.test(selector) && !isGeneratedIdentifier(selector.slice(1)) || /^\[(?:data-testid|data-test-id|data-test|data-cy|data-qa|data-hook)=/.test(selector)) return '稳定标识（仍需验证刷新后是否有效）';
    if (/:nth-of-type\(/.test(selector)) return '结构路径（可能随布局变化）';
    return 'CSS 类名 / 结构（需要验证）';
  };
  const selectorOf = (el) => {
    const parts = [];
    let node = el;
    for (let i = 0; i < 20 && node; i++) {
      const root = node.getRootNode();
      if (!root || !root.querySelectorAll) return { short: '[unresolvable]', full: '' };
      const part = withinRootSelector(node, root);
      if (part === '[unresolvable]') return { short: part, full: '' };
      parts.unshift(part);
      if (root instanceof ShadowRoot) {
        if (root.mode !== 'open') return { short: part, full: '[closed Shadow DOM]' };
        node = root.host;
      } else break;
    }
    const short = parts[parts.length - 1] || '';
    let full = parts.join(' >>> ');
    let frame = el.ownerDocument?.defaultView?.frameElement;
    let frameDepth = 0;
    while (frame && frameDepth++ < 6) {
      const frameRoot = frame.getRootNode();
      const framePart = withinRootSelector(frame, frameRoot);
      full = `${framePart} >>> ${full}`;
      frame = frame.ownerDocument?.defaultView?.frameElement;
    }
    return {
      short,
      full,
      strategy: frameDepth ? '同源 iframe 内路径（需按 frame 分层定位）' : selectorStrategy(short)
    };
  };
  const breadcrumb = (el) => {
    const ancestors = [];
    let parent = composedParent(el);
    for (let i = 0; parent && i < 5; i++, parent = composedParent(parent)) {
      if (['html', 'body'].includes(parent.localName)) break;
      const label = (parent.getAttribute('aria-label') || parent.getAttribute('data-testid') || '').slice(0, 35);
      const cls = Array.from(parent.classList || []).find(isSemanticClass);
      ancestors.unshift(`${tagOf(parent)}${label ? `[${label}]` : cls ? '.' + cls : ''}`);
    }
    return ancestors.join(' > ');
  };
  const elementAttributes = (el) => {
    if (sensitiveField(el)) return '';
    const keys = ['role', 'aria-label', 'title', 'alt', 'placeholder', 'type', ...STABLE_ATTRS];
    return keys.map((key) => {
      const value = el.getAttribute(key);
      if (!value || (key === 'type' && ['password', 'hidden', 'file'].includes(value))) return '';
      return `${key}="${concise(value, 60).replace(/"/g, "'")}"`;
    }).filter(Boolean).slice(0, 5).join(' ');
  };
  const nearContext = (el) => {
    if (el.localName === 'svg' || sensitiveField(el)) return '';
    const parent = el.parentElement;
    if (!parent || parent.matches('body,html') || hasSensitiveDescendants(parent)) return '';
    if (parent.children.length > 20 || (parent.textContent || '').length > 400) return '';
    return concise(parent.textContent, 105);
  };
  const accessibleName = (el) => {
    if (sensitiveField(el)) return '';
    const direct = el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title');
    if (direct) return concise(direct, 70);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const root = el.getRootNode();
      const names = labelledBy.split(/\s+/).slice(0, 3).map((id) => {
        const found = root.getElementById?.(id);
        return found && !sensitiveField(found) ? concise(found.textContent, 70) : '';
      }).filter(Boolean).join(' ');
      if (names) return concise(names, 90);
    }
    if (el.labels?.length) return concise([...el.labels].filter((l) => !sensitiveField(l)).map((l) => l.textContent).join(' '), 90);
    const label = el.closest('label');
    return label && !sensitiveField(label) ? concise(label.textContent, 90) : '';
  };
  const regionOf = (el) => {
    const candidates = [];
    let node = composedParent(el);
    for (let d = 0; node && d < 9; d++, node = composedParent(node)) {
      if (['html', 'body'].includes(node.localName)) break;
      if (!node.matches('main,section,article,form,nav,aside,header,footer,[role="region"],[role="dialog"],[role="main"]')) continue;
      const name = node.getAttribute('aria-label') || node.getAttribute('data-testid') || '';
      const heading = node.querySelector(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > [role="heading"]');
      const headingName = heading && !sensitiveField(heading) ? concise(heading.textContent, 55) : '';
      const descriptor = [node.localName, concise(name || headingName, 55)].filter(Boolean).join(' · ');
      if (descriptor) candidates.unshift(descriptor);
      if (candidates.length === 3) break;
    }
    return candidates.join(' / ');
  };
  const nearbyElements = (el) => {
    if (sensitiveField(el)) return '';
    const parent = el.parentElement;
    if (!parent || parent.children.length > 18) return '';
    const controls = [...parent.querySelectorAll('button,a,[role="button"]')].slice(0, 8)
      .filter((node) => node !== el && !node.contains(el) && !sensitiveField(node))
      .map((node) => concise(node.getAttribute('aria-label') || node.textContent, 30))
      .filter(Boolean).slice(0, 2);
    return [...new Set(controls)].join('、');
  };
  const renderInfo = (el) => {
    try {
      const rect = el.getBoundingClientRect();
      const cs = el.ownerDocument.defaultView.getComputedStyle(el);
      const appearance = [];
      if (cs.display && cs.display !== 'inline') appearance.push(`display:${cs.display}`);
      if (cs.position && cs.position !== 'static') appearance.push(`position:${cs.position}`);
      if (cs.borderRadius && cs.borderRadius !== '0px') appearance.push(`border-radius:${cs.borderRadius}`);
      return { size: `${Math.round(rect.width)}×${Math.round(rect.height)} CSS px`, appearance: appearance.slice(0, 3).join(' · ') };
    } catch { return { size: '', appearance: '' }; }
  };
  const frameInfo = (el) => {
    try {
      const w = el.ownerDocument?.defaultView;
      if (!w || w === window) return '';
      const u = new URL(w.location.href);
      return u.origin === 'null' ? '[srcdoc / about: iframe]' : `${u.origin}${u.pathname}`;
    } catch { return '[iframe]'; }
  };
  const capture = (el) => {
    const selector = selectorOf(el);
    return {
      el, selector, text: visibleText(el), name: accessibleName(el),
      role: roleOf(el), tag: tagOf(el), breadcrumb: breadcrumb(el),
      region: regionOf(el), attrs: elementAttributes(el),
      frame: frameInfo(el), visual: renderInfo(el),
      context: nearContext(el), neighbors: nearbyElements(el),
      note: '', forward: []
    };
  };

  // Recover disconnected SPA elements if their unique selector still resolves cleanly.
  function resolveItemElement(item) {
    if (item.el?.isConnected) return item.el;
    const path = item.selector?.full || item.selector?.short;
    if (!path || path === '[unresolvable]' || path === '[closed Shadow DOM]') return null;
    try {
      const segments = path.split(' >>> ').map((s) => s.trim()).filter(Boolean);
      let ctx = document;
      for (let i = 0; i < segments.length; i++) {
        const hits = ctx.querySelectorAll(segments[i]);
        if (hits.length !== 1) return null;
        const found = hits[0];
        if (i === segments.length - 1) {
          item.el = found;
          return found;
        }
        if (found.localName === 'iframe' && found.contentDocument) ctx = found.contentDocument;
        else if (found.shadowRoot) ctx = found.shadowRoot;
        else return null;
      }
    } catch (_) {}
    return null;
  }

  const currentItem = () => items[activeIndex] || null;
  function usableParent(el) {
    const parent = composedParent(el);
    return parent && !['html', 'body'].includes(parent.localName) && parent !== rootHost ? parent : null;
  }
  function navigateParent() {
    const curr = currentItem();
    if (!curr) return;
    const el = resolveItemElement(curr);
    if (!el) return showToast('网页内容已变化，此元素已失效');
    const parent = usableParent(el);
    if (!parent) return showToast('已经到达可选的最高层级');
    if (items.some((item, i) => i !== activeIndex && item.el === parent)) return showToast('父元素已在选择列表中');
    items[activeIndex] = { ...capture(parent), note: curr.note, forward: [...curr.forward, el] };
    hovered = null;
    render({ focusEditor: inlineEditorOpen });
  }
  function navigateChild() {
    const curr = currentItem();
    if (!curr?.forward?.length) return;
    const forward = curr.forward.slice();
    const child = forward.pop();
    if (!child?.isConnected) return showToast('页面已更新，无法返回原来的子元素');
    if (items.some((item, i) => i !== activeIndex && item.el === child)) return showToast('子元素已在选择列表中');
    items[activeIndex] = { ...capture(child), note: curr.note, forward };
    hovered = null;
    render({ focusEditor: inlineEditorOpen });
  }

  function saveUndo(message) {
    if (!items.length) return;
    undoState = {
      items: items.map((item) => ({ ...item, forward: [...(item.forward || [])] })),
      activeIndex
    };
    showToast(message, {
      actionText: '撤销',
      duration: 4500,
      onAction: () => {
        if (!undoState) return;
        items = undoState.items;
        activeIndex = undoState.activeIndex;
        undoState = null;
        inlineEditorOpen = activeIndex >= 0;
        render({ focusEditor: inlineEditorOpen });
      }
    });
  }

  function closeInlineEditor() {
    if (!inlineEditorOpen) return;
    inlineEditorOpen = false;
    if (shadow.activeElement instanceof HTMLElement) shadow.activeElement.blur();
    updateInlineEditor();
    scheduleDraw();
  }

  function focusInlineNote() {
    if (!inlineEditorOpen || inlineEditor.hidden) return;
    try {
      note.focus({ preventScroll: true });
      const end = note.value.length;
      note.setSelectionRange(end, end);
    } catch (_) {}
  }

  function updateDock() {
    const hasItems = items.length > 0;
    dock.classList.toggle('paused', paused);
    dockHint.hidden = hasItems && !paused;
    if (paused) {
      dockHint.textContent = '已暂停拾取 · 可正常点击页面';
      dockHint.classList.add('warn');
      dockHint.hidden = false;
    } else if (!hasItems) {
      dockHint.textContent = multiMode ? '点击选元素 · 双击复制 · 拖动可移位' : '点击单选 · Shift 多选 · 双击复制';
      dockHint.classList.remove('warn');
    }

    chipStrip.hidden = !hasItems || paused;
    chipStrip.replaceChildren();
    if (hasItems && !paused) {
      items.forEach((item, index) => {
        const done = !!item.note?.trim();
        const chip = $('button', `task-chip${index === activeIndex ? ' active' : ''}${done ? ' done' : ''}`);
        chip.type = 'button';
        const label = item.name || item.text || item.tag;
        const preview = done ? item.note.trim().replace(/\s+/g, ' ').slice(0, 40) : '待填写修改要求';
        chip.title = `#${index + 1} ${item.role} · ${label}（${preview}）`;
        chip.append($('span', 'dot'), document.createTextNode(`#${index + 1}`));
        chip.addEventListener('click', () => focusTask(index, { openEditor: true }));
        chipStrip.append(chip);
      });
    }

    pauseBtn.classList.toggle('warn', paused);
    pauseBtn.title = paused ? '恢复元素拾取' : '暂停拾取，临时正常操作网页（打开菜单/弹窗等）';
    pauseBtn.replaceChildren(svg(paused ? 'play' : 'pause', 12), document.createTextNode(paused ? '继续' : '暂停'));

    modeBtn.hidden = paused;
    modeBtn.classList.toggle('active', multiMode);
    modeBtn.title = multiMode ? '连选模式：点击新元素直接追加（点击切换为单选）' : '单选模式：点击新元素替换当前选择（Shift+点击仍可多选）';
    modeBtn.textContent = multiMode ? '连选' : '单选';

    drawerBtn.hidden = !hasItems;
    drawerBtn.classList.toggle('active', drawerOpen);
    drawerBtn.title = '展开或收起完整任务清单（调整顺序 / 删除 / 查看全部）';
    drawerBtn.replaceChildren(svg('list', 12), document.createTextNode(`清单 ${items.length}`));

    visualBtn.hidden = !hasItems;
    copyBtn.hidden = !hasItems;
    clearBtn.hidden = !hasItems;
    updateCopyLabel();
    applyDockPosition();
  }

  function updateChipNote(index) {
    const chip = chipStrip.children[index];
    if (!chip || !items[index]) return;
    const item = items[index];
    const done = !!item.note?.trim();
    chip.classList.toggle('done', done);
    const label = item.name || item.text || item.tag;
    const preview = done ? item.note.trim().replace(/\s+/g, ' ').slice(0, 40) : '待填写修改要求';
    chip.title = `#${index + 1} ${item.role} · ${label}（${preview}）`;
  }

  function updateCopyLabel() {
    if (copyingVisual) return;
    copyBtn.replaceChildren(svg('copy', 13), document.createTextNode(items.length > 1 ? `复制 ${items.length}` : '复制'));
  }

  function updateDrawer() {
    if (!items.length) drawerOpen = false;
    drawer.hidden = !drawerOpen;
    drawerBtn.classList.toggle('active', drawerOpen);
    count.textContent = `${items.length} / ${MAX_ITEMS} · 已写 ${items.filter((i) => i.note?.trim()).length}`;
    if (drawerOpen) positionDrawer();
  }

  function positionDrawer() {
    if (drawer.hidden) return;
    const dr = dock.getBoundingClientRect();
    const w = Math.min(352, innerWidth - 16);
    const left = Math.max(8, Math.min(innerWidth - w - 8, dr.left + dr.width / 2 - w / 2));
    drawer.style.left = `${left}px`;
    const spaceBelow = innerHeight - dr.bottom - 16;
    const spaceAbove = dr.top - 16;
    if (spaceBelow >= 220 || spaceBelow >= spaceAbove) {
      drawer.style.top = `${Math.min(innerHeight - 60, dr.bottom + 8)}px`;
      drawer.style.bottom = 'auto';
      drawer.style.maxHeight = `${Math.max(180, Math.min(460, spaceBelow))}px`;
    } else {
      drawer.style.top = 'auto';
      drawer.style.bottom = `${Math.max(8, innerHeight - dr.top + 8)}px`;
      drawer.style.maxHeight = `${Math.max(180, Math.min(460, spaceAbove))}px`;
    }
  }

  function updateInlineMeta() {
    const curr = currentItem();
    if (!curr) return;
    const label = curr.name || curr.text || curr.tag;
    ieNum.textContent = `#${activeIndex + 1}`;
    ieTitle.textContent = `${curr.role} · ${label}`;
    ieSelector.textContent = curr.selector.short;
    ieSelector.title = curr.selector.full || curr.selector.short;
    const len = (curr.note || '').length;
    ieHint.textContent = len ? `${len}/${note.maxLength} · Enter 完成` : 'Enter 完成 · Esc 收起';
    const el = resolveItemElement(curr);
    ieUpBtn.disabled = !el || !usableParent(el);
    ieDownBtn.disabled = !curr.forward?.length;
  }

  function updateInlineEditor() {
    const curr = currentItem();
    if (!curr || !inlineEditorOpen || paused) {
      inlineEditor.hidden = true;
      return;
    }
    inlineEditor.hidden = false;
    updateInlineMeta();
    if (note.value !== (curr.note || '')) note.value = curr.note || '';
    syncNoteHeight();
    positionInlineEditor();
  }

  function positionInlineEditor() {
    if (inlineEditor.hidden) return;
    const curr = currentItem();
    const el = curr ? resolveItemElement(curr) : null;
    const r = el ? viewportRect(el) : null;
    const typing = shadow.activeElement === note;
    if (!r && !typing) {
      inlineEditor.hidden = true;
      return;
    }
    const w = inlineEditor.offsetWidth || Math.min(300, innerWidth - 16);
    const h = inlineEditor.offsetHeight || 130;
    if (!r) {
      inlineEditor.style.left = `${Math.max(8, Math.round((innerWidth - w) / 2))}px`;
      inlineEditor.style.top = `${Math.max(8, innerHeight - h - 14)}px`;
      return;
    }
    const dr = dock.getBoundingClientRect();
    const overlapsDock = (x, y) => !(x + w + 6 < dr.left || x > dr.right + 6 || y + h + 6 < dr.top || y > dr.bottom + 6);

    const candidates = [
      { left: r.left, top: r.bottom + 8 },
      { left: r.left, top: r.top - h - 8 },
      { left: r.right + 8, top: r.top },
      { left: r.left - w - 8, top: r.top }
    ];
    let chosen = null;
    for (const c of candidates) {
      const clampedLeft = Math.max(8, Math.min(innerWidth - w - 8, c.left));
      const clampedTop = Math.max(8, Math.min(innerHeight - h - 8, c.top));
      const overlapsTarget = !(clampedLeft + w <= r.left + 2 || clampedLeft >= r.right - 2 || clampedTop + h <= r.top + 2 || clampedTop >= r.bottom - 2);
      if (!overlapsTarget && !overlapsDock(clampedLeft, clampedTop)) {
        chosen = { left: clampedLeft, top: clampedTop };
        break;
      }
    }
    if (!chosen) {
      const fallbackTop = r.bottom + 8 + h <= innerHeight - 8 ? r.bottom + 8
        : r.top - h - 8 >= 8 ? r.top - h - 8
        : Math.max(8, innerHeight - h - 12);
      chosen = {
        left: Math.max(8, Math.min(innerWidth - w - 8, r.left)),
        top: Math.max(8, Math.min(innerHeight - h - 8, fallbackTop))
      };
    }
    inlineEditor.style.left = `${chosen.left}px`;
    inlineEditor.style.top = `${chosen.top}px`;
  }

  function syncCallout(index) {
    const badge = callouts[index];
    const item = items[index];
    if (!badge || !item) return;
    const value = (item.note || '').trim().replace(/\s+/g, ' ');
    const compact = badge.classList.contains('compact');
    badge.className = `ec-callout${value ? '' : ' empty'}${index === activeIndex ? ' active' : ''}${compact ? ' compact' : ''}`;
    badge.replaceChildren($('span', 'num', `#${index + 1}`), $('span', 'preview', value ? `✓ ${value.slice(0, 75)}` : '○ 点击元素编辑'));
    badge.title = value ? `任务 ${index + 1}: ${value}` : `任务 ${index + 1}: 尚未填写修改要求`;
    badge._dirty = true;
  }

  function updateRowNote(index) {
    count.textContent = `${items.length} / ${MAX_ITEMS} · 已写 ${items.filter((i) => i.note?.trim()).length}`;
    const row = selectedList.children[index];
    const preview = row?.querySelector('.selection-note');
    if (preview) {
      const value = (items[index]?.note || '').replace(/\s+/g, ' ').trim();
      preview.textContent = value ? `✓ ${value.slice(0, 70)}` : '○ 待填写修改要求';
      preview.classList.toggle('empty', !value);
      preview.title = value || '尚未填写';
      row.querySelector('.selection-number')?.classList.toggle('done', !!value);
    }
    syncCallout(index);
  }

  function moveTask(index, direction) {
    const dest = index + direction;
    if (dest < 0 || dest >= items.length) return;
    const selected = currentItem();
    [items[index], items[dest]] = [items[dest], items[index]];
    activeIndex = items.indexOf(selected);
    render();
  }

  function removeTask(index) {
    const selected = currentItem();
    const removed = items[index];
    if (removed?.note?.trim()) saveUndo(`已移除 #${index + 1}`);
    items.splice(index, 1);
    if (removed === selected) {
      activeIndex = Math.min(index, items.length - 1);
      if (!items.length) inlineEditorOpen = false;
    } else {
      activeIndex = items.indexOf(selected);
    }
    render({ focusEditor: inlineEditorOpen });
  }

  function render({ focusEditor = false } = {}) {
    if (disposed) return;
    if (items.length && (activeIndex < 0 || activeIndex >= items.length)) activeIndex = items.length - 1;
    if (!items.length) {
      activeIndex = -1;
      inlineEditorOpen = false;
      drawerOpen = false;
    }

    updateDock();
    updateDrawer();
    clearTimeout(feedbackTimer);

    selectedList.replaceChildren();
    items.forEach((item, index) => {
      const row = $('div', `selection-row${index === activeIndex ? ' active' : ''}`);
      const num = $('div', 'selection-number', index + 1);
      const detail = $('button', 'selection-target');
      detail.type = 'button';
      detail.title = '跳转到此元素并打开就地编辑';
      detail.setAttribute('aria-pressed', String(index === activeIndex));
      detail.append(
        $('div', 'selection-title', `${item.role} · ${item.name || item.text || item.tag}`),
        $('div', 'selection-selector', item.selector.short),
        $('div', 'selection-note')
      );
      detail.addEventListener('click', () => focusTask(index, { openEditor: true }));

      const actions = $('div', 'selection-actions');
      const locate = iconButton('locate', `跳转定位第 ${index + 1} 项元素`, () => focusTask(index, { openEditor: true }), 14);
      locate.classList.add('locate');
      const moveUp = iconButton('up', `上移第 ${index + 1} 项任务`, () => moveTask(index, -1), 14);
      moveUp.disabled = index === 0;
      const moveDown = iconButton('down', `下移第 ${index + 1} 项任务`, () => moveTask(index, 1), 14);
      moveDown.disabled = index === items.length - 1;
      const remove = iconButton('cross', `移除第 ${index + 1} 个元素及其备注`, () => removeTask(index), 14);
      actions.append(locate, moveUp, moveDown, remove);

      row.append(num, detail, actions);
      selectedList.append(row);
      updateRowNote(index);
    });

    callouts.forEach((box) => box.remove());
    callouts.length = 0;
    selectedBoxes.forEach((box) => box.remove());
    selectedBoxes.length = 0;

    items.forEach((item, i) => {
      const box = $('div', `outline selected${i === activeIndex ? ' active' : ''}`);
      const tag = $('div', 'outline-tag', `${i + 1} · ${item.tag}`);
      box.append(tag);
      marksLayer.append(box);
      selectedBoxes.push(box);

      const callout = $('div', 'ec-callout');
      marksLayer.append(callout);
      callouts.push(callout);
      syncCallout(i);
    });

    updateInlineEditor();
    draw();
    if (focusEditor) focusInlineNote();
  }

  function focusTask(index, { openEditor = true } = {}) {
    const item = items[index];
    if (!item) return;
    activeIndex = index;
    if (openEditor) inlineEditorOpen = true;
    const el = resolveItemElement(item);
    render({ focusEditor: false });
    if (!el) return showToast('网页内容已变化，此元素已失效');
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
      let w = el.ownerDocument.defaultView;
      let depth = 0;
      while (w && w !== window && depth++ < 8) {
        const host = w.frameElement;
        if (!host) break;
        host.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        w = host.ownerDocument.defaultView;
      }
    } catch (_) { el.scrollIntoView(); }
    clearTimeout(locateTimer);
    locateTimer = setTimeout(() => {
      updateInlineEditor();
      draw();
      if (openEditor) focusInlineNote();
      selectedBoxes[index]?.classList.add('locate-pulse');
      setTimeout(() => selectedBoxes[index]?.classList.remove('locate-pulse'), 1550);
    }, 320);
  }

  function scheduleDraw() {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  }
  function positionBoxRect(box, r) {
    if (!r) { box.style.display = 'none'; return; }
    box.style.display = 'block';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.right - r.left}px`;
    box.style.height = `${r.bottom - r.top}px`;
  }
  function draw() {
    frame = 0;
    if (disposed) return;
    const hoverRect = !paused && hovered && !items.some((x) => x.el === hovered) ? viewportRect(hovered) : null;
    positionBoxRect(hoverBox, hoverRect);
    hoverBox.style.visibility = hoverRect ? 'visible' : 'hidden';

    const placed = [];
    let denseCount = 0;
    for (let i = 0; i < selectedBoxes.length; i++) {
      const el = resolveItemElement(items[i]);
      const r = el ? viewportRect(el) : null;
      positionBoxRect(selectedBoxes[i], r);
      const badge = callouts[i];
      const outlineTag = selectedBoxes[i].firstElementChild;
      const showEditorHere = inlineEditorOpen && !paused && i === activeIndex;
      if (outlineTag) outlineTag.style.display = (!visualPreviewOn && !showEditorHere) ? 'block' : 'none';
      if (!badge) continue;
      // Hide callout for the active item while its inline editor is open right next to it.
      if (!visualPreviewOn || !r || showEditorHere) {
        badge.style.display = 'none';
        continue;
      }
      badge.style.display = 'flex';
      if (badge._dirty) {
        badge.classList.remove('compact');
        const br = badge.getBoundingClientRect();
        badge._fullW = Math.max(96, Math.min(260, br.width || 165));
        badge._height = br.height || 28;
        badge._dirty = false;
      }
      const width = badge._fullW || 165;
      const height = badge._height || 28;
      const candidateLefts = [r.left, r.right + 8, r.left, r.left - width - 8];
      const candidateTops = [r.bottom + 6, r.top, r.top - height - 6, r.top];
      let chosen = null;
      for (let k = 0; k < candidateLefts.length && !chosen; k++) {
        const left = Math.max(6, Math.min(innerWidth - width - 6, candidateLefts[k]));
        const top = Math.max(6, Math.min(innerHeight - height - 6, candidateTops[k]));
        const bounds = { l: left, t: top, r: left + width, b: top + height };
        if (placed.every((b) => bounds.r + 5 < b.l || bounds.l > b.r + 5 || bounds.b + 5 < b.t || bounds.t > b.b + 5)) chosen = bounds;
      }
      if (!chosen) {
        badge.classList.add('compact');
        const w = badge._compactW || (badge._compactW = Math.min(68, Math.max(36, badge.getBoundingClientRect().width || 44)));
        const col = denseCount % 4;
        const row = Math.floor(denseCount / 4);
        const left = Math.max(6, Math.min(innerWidth - w - 6, r.left + col * (w + 6)));
        const top = Math.max(6, Math.min(innerHeight - 28 - row * 30, r.bottom + 6));
        denseCount++;
        chosen = { l: left, t: top, r: left + w, b: top + 28 };
      } else {
        badge.classList.remove('compact');
      }
      badge.style.left = `${chosen.l}px`;
      badge.style.top = `${chosen.t}px`;
      placed.push(chosen);
    }

    if (inlineEditorOpen && !paused && currentItem()) {
      inlineEditor.hidden = false;
      positionInlineEditor();
    } else {
      inlineEditor.hidden = true;
    }
    if (drawerOpen) positionDrawer();
  }

  const isPanelEvent = (event) => event.composedPath().includes(rootHost);
  function targetFrom(event) {
    if (isPanelEvent(event)) return null;
    let element = event.composedPath().find((node) => node && node.nodeType === 1 && node !== rootHost && !rootHost.contains(node));
    if (!element) return null;
    // Snap inner SVG drawing primitives up to their <svg> container so icon picks need fewer ↑ steps.
    if (SVG_CHILD_TAGS.has(element.localName)) {
      const ownerSvg = element.closest('svg');
      if (ownerSvg && !isChartSVG(ownerSvg)) element = ownerSvg;
    }
    return element;
  }

  function onHover(event) {
    if (disposed || paused) return;
    const el = targetFrom(event);
    if (hovered === el) return;
    hovered = el;
    hoverTag.textContent = el ? `${el.localName} · ${roleOf(el)}` : '';
    scheduleDraw();
  }
  function onPress(event) {
    if (disposed || paused || isPanelEvent(event) || event.button !== 0) return;
    const el = targetFrom(event);
    if (!el) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function onClick(event) {
    if (disposed || paused || isPanelEvent(event) || event.button !== 0) return;
    const el = targetFrom(event);
    if (!el) return;
    event.preventDefault();
    event.stopImmediatePropagation();

    const existing = items.findIndex((x) => x.el === el);
    if (existing >= 0) {
      if (event.shiftKey) {
        removeTask(existing);
        return;
      }
      // Clicking an already-selected element opens/focuses its inline note editor.
      activeIndex = existing;
      inlineEditorOpen = true;
      render({ focusEditor: true });
      return;
    }

    const shouldAppend = multiMode || event.shiftKey || items.length === 0;
    if (shouldAppend) {
      if (items.length >= MAX_ITEMS) return showToast(`最多选择 ${MAX_ITEMS} 个元素`);
      items.push(capture(el));
      activeIndex = items.length - 1;
    } else {
      if (items.length > 1 || items.some((i) => i.note?.trim())) saveUndo('已替换选中元素');
      items = [capture(el)];
      activeIndex = 0;
    }
    inlineEditorOpen = true;
    render({ focusEditor: true });
  }
  function onDoubleClick(event) {
    if (disposed || paused || isPanelEvent(event) || event.button !== 0) return;
    const el = targetFrom(event);
    if (!el) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!items.some((item) => item.el === el)) {
      if (!items.length || !multiMode) {
        items = [capture(el)];
        activeIndex = 0;
      } else if (items.length < MAX_ITEMS) {
        items.push(capture(el));
        activeIndex = items.length - 1;
      }
      render();
    }
    void copyToClipboard();
  }
  function onKeyDown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (inlineEditorOpen) {
        closeInlineEditor();
        return;
      }
      if (drawerOpen) {
        drawerOpen = false;
        updateDrawer();
        return;
      }
      destroy();
      return;
    }
    if (paused || !items.length) return;
    const inNote = shadow.activeElement === note;
    const fromEditable = event.composedPath().some((node) =>
      node && node.nodeType === 1 && (node.matches('textarea,input,select,[contenteditable=""],[contenteditable="true"]') || node.isContentEditable));
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.altKey && (inNote || !fromEditable)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.shiftKey) void copyWithVisual();
      else void copyToClipboard();
      return;
    }
    if (event.key === 'Enter' && !inlineEditorOpen && !isPanelEvent(event) && !fromEditable && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation();
      inlineEditorOpen = true;
      updateInlineEditor();
      draw();
      focusInlineNote();
      return;
    }
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const canNavInNote = inNote && (!note.value || event.altKey);
    if (!canNavInNote && (isPanelEvent(event) || fromEditable)) return;
    if ((event.altKey && !canNavInNote) || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === 'ArrowUp') navigateParent();
    else navigateChild();
  }

  const addsMeaningfulContext = (item) => {
    const nearby = item.context || '';
    const own = item.text || item.name || '';
    if (!nearby || nearby === own) return false;
    if (!own) return true;
    if (nearby.includes(own) && nearby.replace(own, '').trim().length < 18) return false;
    return true;
  };
  function buildPrompt(visualCount = 0) {
    const hasNotes = items.some((item) => item.note?.trim());
    const lines = [
      hasNotes ? '[ElementCopy Lite · UI 修改任务]' : '[ElementCopy Lite · UI 定位]',
      `页面: ${pageURL()}`,
      `标题: ${concise(document.title, 100)}`,
      `目标元素: ${items.length} 个`
    ];
    if (items.length > 1) lines.push('以下任务按照列表顺序排列，每项修改要求只对应其目标元素。');
    if (visualCount) lines.push(`视觉附件: 请另行粘贴 ${visualCount} 个任务的编号截图；图片与文字需分别复制。`);
    items.forEach((item, i) => {
      const aliveEl = resolveItemElement(item);
      const el = aliveEl || item.el;
      lines.push('', items.length > 1 ? `[任务 ${i + 1} / ${items.length}]` : '[元素 1]', `类型: ${item.role} (${item.tag})`);
      if (!aliveEl) lines.push('状态: 页面已更新，此元素已脱离当前 DOM（以下为选中时快照）');
      if (item.name && item.name !== item.text) lines.push(`可访问名称: ${item.name}`);
      if (item.text) lines.push(`文字: ${item.text}`);
      lines.push(`CSS Selector: ${item.selector.short}`);
      if (item.selector.full && item.selector.full !== item.selector.short) lines.push(`完整定位路径: ${item.selector.full.slice(0, MAX_SELECTOR_CHARS)}`);
      if (item.selector.strategy) lines.push(`选择器类型: ${item.selector.strategy}`);
      if (el?.id && isGeneratedIdentifier(el.id)) lines.push('动态标识提示: 已避开可能随刷新变化的 ID；请结合所在区域重新定位。');
      if (item.region) lines.push(`所属区域: ${item.region}`);
      if (item.breadcrumb) lines.push(`DOM 层级: ${item.breadcrumb}`);
      if (item.attrs) lines.push(`关键属性: ${item.attrs}`);
      if (item.frame) lines.push(`所在 iframe: ${item.frame}`);
      if (item.visual?.size) lines.push(`渲染尺寸: ${item.visual.size}`);
      if (item.visual?.appearance) lines.push(`渲染布局: ${item.visual.appearance}`);
      if (item.neighbors) lines.push(`同组控件: ${item.neighbors}`);
      if (addsMeaningfulContext(item)) lines.push(`附近文本: ${item.context}`);
      if (item.note?.trim()) lines.push('', '[此元素修改要求]', redact(item.note.trim()).slice(0, 4000));
      else if (items.length > 1) lines.push('修改要求: [未填写，仅提供定位信息]');
    });
    return lines.join('\n');
  }

  // Map an element's client rectangle through overflow containers & same-origin iframes.
  function viewportRect(el) {
    if (!el?.isConnected) return null;
    const doc = el.ownerDocument;
    const w = doc?.defaultView;
    if (!w) return null;
    const rect = el.getBoundingClientRect();
    let r = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };

    // Clip against scrollable/overflow-clipping ancestors when element is not fixed.
    try {
      const selfPos = w.getComputedStyle(el).position;
      if (selfPos !== 'fixed') {
        let parent = composedParent(el);
        for (let d = 0; parent && d < 25; d++, parent = composedParent(parent)) {
          if (parent === doc.documentElement || parent === doc.body) break;
          if (parent.ownerDocument !== doc) break;
          const cs = w.getComputedStyle(parent);
          if (cs.display !== 'contents' && cs.display !== 'inline') {
            const ov = `${cs.overflowX} ${cs.overflowY}`;
            if (/hidden|clip|scroll|auto/.test(ov)) {
              const pr = parent.getBoundingClientRect();
              r.left = Math.max(r.left, pr.left);
              r.top = Math.max(r.top, pr.top);
              r.right = Math.min(r.right, pr.right);
              r.bottom = Math.min(r.bottom, pr.bottom);
            }
          }
          if (cs.position === 'fixed') break;
        }
      }
    } catch (_) {}

    let curWin = w;
    let steps = 0;
    try {
      while (curWin && curWin !== window && steps++ < 8) {
        const frameEl = curWin.frameElement;
        if (!frameEl) return null;
        const f = frameEl.getBoundingClientRect();
        const xScale = f.width / (frameEl.offsetWidth || frameEl.width || 1);
        const yScale = f.height / (frameEl.offsetHeight || frameEl.height || 1);
        r = {
          left: f.left + frameEl.clientLeft * xScale + r.left * xScale,
          top: f.top + frameEl.clientTop * yScale + r.top * yScale,
          right: f.left + frameEl.clientLeft * xScale + r.right * xScale,
          bottom: f.top + frameEl.clientTop * yScale + r.bottom * yScale
        };
        r.left = Math.max(r.left, f.left); r.right = Math.min(r.right, f.right);
        r.top = Math.max(r.top, f.top); r.bottom = Math.min(r.bottom, f.bottom);
        curWin = frameEl.ownerDocument.defaultView;
      }
    } catch { return null; }

    r.left = Math.max(0, r.left); r.top = Math.max(0, r.top);
    r.right = Math.min(innerWidth, r.right); r.bottom = Math.min(innerHeight, r.bottom);
    if (r.right <= r.left || r.bottom <= r.top) return null;
    return r;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function captureTabImage(alreadyHidden = false) {
    const oldVisibility = rootHost.style.getPropertyValue('visibility');
    const oldPriority = rootHost.style.getPropertyPriority('visibility');
    if (!alreadyHidden) rootHost.style.setProperty('visibility', 'hidden', 'important');
    try {
      if (!alreadyHidden) await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const requestOnce = () => new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: 'ELEMENTCOPY_LITE_CAPTURE' }, (answer) => {
          const error = chrome.runtime.lastError;
          if (error || !answer?.ok || !answer.dataUrl) reject(new Error(error?.message || answer?.error || '无法获取截图'));
          else resolve(answer.dataUrl);
        });
      });
      for (let attempt = 0; attempt < 3; attempt++) {
        if (disposed) throw new Error('已退出拾取');
        if (lastCaptureAt) {
          const waitMs = CAPTURE_MIN_INTERVAL_MS - (Date.now() - lastCaptureAt);
          if (waitMs > 0) await sleep(waitMs);
        }
        try {
          lastCaptureAt = Date.now();
          return await requestOnce();
        } catch (err) {
          lastCaptureAt = Date.now();
          if (attempt < 2 && /quota|MAX_CAPTURE|rate/i.test(String(err?.message || ''))) {
            await sleep(750);
            continue;
          }
          throw err;
        }
      }
      throw new Error('无法获取截图');
    } finally {
      if (!alreadyHidden) {
        if (oldVisibility) rootHost.style.setProperty('visibility', oldVisibility, oldPriority);
        else rootHost.style.removeProperty('visibility');
      }
    }
  }

  function saveScrollPositions() {
    const entries = [], seen = new Set();
    const save = (target) => {
      if (!target || seen.has(target)) return;
      seen.add(target);
      if (target.scrollTop != null) {
        entries.push({
          target,
          top: target.scrollTop,
          left: target.scrollLeft,
          scrollBehavior: target.style ? target.style.scrollBehavior : ''
        });
      }
    };
    for (const item of items) {
      let current = resolveItemElement(item) || item.el, steps = 0;
      while (current && steps++ < 70) {
        save(current);
        const doc = current.ownerDocument;
        if (current === doc.documentElement) {
          save(doc.scrollingElement); save(doc.body);
          const owner = doc.defaultView;
          try { current = owner && owner !== window ? owner.frameElement : null; } catch { current = null; }
        } else current = composedParent(current) || doc.documentElement;
      }
    }
    save(document.scrollingElement); save(document.body);
    return {
      disableSmooth: () => {
        for (const { target } of entries) {
          try { if (target.style) target.style.scrollBehavior = 'auto'; } catch (_) {}
        }
      },
      restore: () => {
        for (const { target, top, left } of entries.slice().reverse()) {
          try { target.scrollTop = top; target.scrollLeft = left; } catch (_) {}
        }
        for (const { target, scrollBehavior } of entries) {
          try { if (target.style) target.style.scrollBehavior = scrollBehavior; } catch (_) {}
        }
        scheduleDraw();
      }
    };
  }

  const afterPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  function needsScrollForCapture(el) {
    const r = viewportRect(el);
    if (!r) return true;
    if (r.top < 32 || r.bottom > innerHeight - 32 || r.left < 16 || r.right > innerWidth - 16) return true;
    if (el.ownerDocument === document) {
      const raw = el.getBoundingClientRect();
      if (Math.abs((r.right - r.left) - raw.width) > 2 || Math.abs((r.bottom - r.top) - raw.height) > 2) return true;
    }
    return false;
  }
  async function screenshotTasks(onProgress) {
    const result = [];
    const scrollState = saveScrollPositions();
    const scrollStyles = [];
    const changeStyle = (doc) => {
      const element = doc.documentElement;
      if (!element || scrollStyles.some((x) => x.el === element)) return;
      scrollStyles.push({ el: element, value: element.style.scrollBehavior });
      element.style.scrollBehavior = 'auto';
    };
    const wasVisible = rootHost.style.getPropertyValue('visibility');
    const wasPriority = rootHost.style.getPropertyPriority('visibility');
    rootHost.style.setProperty('visibility', 'hidden', 'important');
    try {
      scrollState.disableSmooth();
      changeStyle(document);
      await afterPaint();
      for (let i = 0; i < items.length; i++) {
        if (disposed) break;
        onProgress?.(i + 1, items.length);
        const item = items[i];
        const el = resolveItemElement(item);
        if (!el || sensitiveField(el) || hasSensitiveDescendants(el)) {
          result.push({ order: i + 1, item, reason: '元素失效或包含敏感内容，未截取' });
          continue;
        }
        try {
          changeStyle(el.ownerDocument);
          if (needsScrollForCapture(el)) {
            el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
            let w = el.ownerDocument.defaultView, depth = 0;
            while (w && w !== window && depth++ < 8) {
              const host = w.frameElement;
              if (!host) break;
              changeStyle(host.ownerDocument);
              host.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
              w = host.ownerDocument.defaultView;
            }
            await afterPaint();
          }
          const rect = viewportRect(el);
          if (!rect) { result.push({ order: i + 1, item, reason: '元素不在可捕获区域' }); continue; }
          const dataUrl = await captureTabImage(true);
          result.push({ order: i + 1, item, rect, dataUrl });
        } catch (error) {
          result.push({ order: i + 1, item, reason: '页面滚动或截图失败' });
        }
      }
    } finally {
      scrollState.restore();
      scrollStyles.forEach(({ el, value }) => { el.style.scrollBehavior = value; });
      if (wasVisible) rootHost.style.setProperty('visibility', wasVisible, wasPriority);
      else rootHost.style.removeProperty('visibility');
      await afterPaint();
    }
    return result;
  }

  async function annotatedImage(targets) {
    const WIDTH = 860, SIDE = 26, CONTENT = WIDTH - SIDE * 2;
    const NOTE_MAX = 520;
    const canvas = document.createElement('canvas'); canvas.width = WIDTH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('截图画布不可用');
    function wrapped(text, maxWidth, font, maxLines = 999) {
      ctx.font = font; const lines = [];
      const ellipsize = () => {
        if (!lines.length) return;
        let last = lines[lines.length - 1];
        while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
        lines[lines.length - 1] = `${last}…`;
      };
      const paragraphs = String(text || '').split(/\r?\n/);
      for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
        const paragraph = paragraphs[pIdx];
        let line = '';
        for (const char of paragraph) {
          if (ctx.measureText(line + char).width > maxWidth && line) {
            lines.push(line); line = char;
            if (lines.length >= maxLines) { ellipsize(); return lines; }
          } else line += char;
        }
        lines.push(line);
        if (lines.length >= maxLines) {
          if (pIdx < paragraphs.length - 1) ellipsize();
          return lines;
        }
      }
      return lines;
    }
    const cards = [];
    for (const target of targets) {
      const { item, rect, reason } = target;
      const noteText = redact((item.note || '').trim());
      const displayedNote = noteText ? noteText.slice(0, NOTE_MAX) + (noteText.length > NOTE_MAX ? '… [完整内容请复制文字]' : '') : '[未填写修改要求]';
      const noteLines = wrapped(displayedNote, CONTENT - 36, '15px sans-serif', 13);
      const selectorLines = wrapped(`定位: ${item.selector.short}`, CONTENT - 34, '12px monospace', 2);
      const label = concise(item.name || item.text || '', 100);
      const labelLines = label ? wrapped(`元素: ${label}`, CONTENT - 30, '13px sans-serif', 2) : [];
      const region = concise(item.region || '', 160);
      const regionLines = region ? wrapped(`区域: ${region}`, CONTENT - 30, '12px sans-serif', 2) : [];
      const c = { ...target, noteLines, selectorLines, labelLines, regionLines };
      if (!reason && target.dataUrl) {
        try {
          const img = new Image(); img.src = target.dataUrl; await img.decode();
          const sx = img.naturalWidth / innerWidth, sy = img.naturalHeight / innerHeight;
          function bounds(start, end, max, minSize, maxSize, pad) {
            const center = (start + end) / 2;
            const length = Math.min(max, Math.min(maxSize, Math.max(minSize, end - start + 2 * pad)));
            const from = Math.max(0, Math.min(max - length, center - length / 2));
            return [from, from + length];
          }
          const [l, r] = bounds(rect.left, rect.right, innerWidth, Math.min(innerWidth, 400), innerWidth, 50);
          const [t, b] = bounds(rect.top, rect.bottom, innerHeight, Math.min(innerHeight, 180), Math.min(innerHeight, 300), 76);
          const w = r - l, h = b - t;
          c.image = img; c.bounds = { l, t, r, b }; c.sx = sx; c.sy = sy; c.scale = Math.min(CONTENT / w, 1.35);
          c.outW = Math.round(w * c.scale); c.outH = Math.round(h * c.scale);
        } catch (_) { c.reason = '图片解码失败'; }
      }
      c.outH = c.image ? c.outH : 92;
      c.outW = c.image ? c.outW : CONTENT;
      c.blockHeight = 42 + c.outH + 62 + selectorLines.length * 18 + labelLines.length * 19 + regionLines.length * 18 + noteLines.length * 23;
      cards.push(c);
    }
    const total = 110 + cards.reduce((sum, c) => sum + c.blockHeight + 18, 0) + 18;
    if (total > 14000) throw new Error('任务截图总高度超过限制，请减少任务或缩短备注');
    canvas.height = total;
    ctx.fillStyle = '#f4f6fb'; ctx.fillRect(0, 0, WIDTH, total);
    ctx.fillStyle = '#111b32'; ctx.font = 'bold 22px sans-serif';
    ctx.fillText('ElementCopy Lite · UI 修改任务截图', SIDE, 40);
    ctx.font = '13px sans-serif'; ctx.fillStyle = '#607087';
    ctx.fillText(`共 ${items.length} 项 · 本图含 ${cards.length} 项 · 已写 ${items.filter((i) => i.note?.trim()).length} 项（不可截图的会注明原因）`, SIDE, 65);
    ctx.font = '12px sans-serif'; ctx.fillStyle = '#7c879a';
    const source = `来源: ${pageURL()}`;
    let summary = source;
    while (summary.length > 12 && ctx.measureText(summary).width > CONTENT) summary = summary.slice(0, -2);
    if (summary !== source) summary = summary.slice(0, -1) + '…';
    ctx.fillText(summary, SIDE, 84);
    let y = 110;
    for (const c of cards) {
      const top = y;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#dbe3ef'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(SIDE, top, CONTENT, c.blockHeight, 13); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#17243b'; ctx.font = 'bold 17px sans-serif';
      ctx.fillText(`任务 ${c.order} / ${items.length} · ${c.item.role}`, SIDE + 15, y + 28);
      ctx.fillStyle = c.item.note?.trim() ? '#128052' : '#9b6a20';
      ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'right';
      ctx.fillText(c.item.note?.trim() ? '✓ 已填写' : '○ 待填写', SIDE + CONTENT - 16, y + 27);
      ctx.textAlign = 'left';
      y += 42;
      if (c.image) {
        const imageX = SIDE + Math.floor((CONTENT - c.outW) / 2), imageY = y;
        ctx.save(); ctx.beginPath(); ctx.rect(imageX, imageY, c.outW, c.outH); ctx.clip();
        ctx.drawImage(c.image, c.bounds.l * c.sx, c.bounds.t * c.sy, (c.bounds.r - c.bounds.l) * c.sx, (c.bounds.b - c.bounds.t) * c.sy, imageX, imageY, c.outW, c.outH);
        const ox = imageX + (c.rect.left - c.bounds.l) * c.scale;
        const oy = imageY + (c.rect.top - c.bounds.t) * c.scale;
        const rw = (c.rect.right - c.rect.left) * c.scale, rh = (c.rect.bottom - c.rect.top) * c.scale;
        ctx.strokeStyle = '#2469ed'; ctx.lineWidth = 3; ctx.strokeRect(ox, oy, Math.max(3, rw), Math.max(3, rh));
        ctx.font = 'bold 13px sans-serif';
        const tagLabel = `#${c.order} · ${c.item.tag}`;
        const tagW = Math.min(c.outW - 8, Math.max(64, Math.ceil(ctx.measureText(tagLabel).width) + 14));
        const tagX = Math.max(imageX + 3, Math.min(ox, imageX + c.outW - tagW - 3));
        const preferAbove = oy - 24 >= imageY + 3;
        const preferBelow = !preferAbove && oy + rh + 26 <= imageY + c.outH;
        const tagY = preferAbove ? oy - 24 : preferBelow ? oy + rh + 2 : Math.max(imageY + 3, Math.min(oy - 24, imageY + c.outH - 25));
        ctx.fillStyle = '#2469ed'; ctx.fillRect(tagX, tagY, tagW, 22);
        ctx.fillStyle = '#fff'; ctx.fillText(tagLabel, tagX + 6, tagY + 15, tagW - 12);
        ctx.restore();
      } else {
        ctx.fillStyle = '#f9ecec'; ctx.fillRect(SIDE + 14, y, CONTENT - 28, c.outH - 4);
        ctx.fillStyle = '#a34141'; ctx.font = '14px sans-serif';
        ctx.fillText(`无法截图：${c.reason || '未知错误'}。本任务文字仍会保留。`, SIDE + 26, y + 45);
      }
      y += c.outH + 13;
      ctx.fillStyle = '#667085'; ctx.font = '12px monospace';
      for (const line of c.selectorLines) { ctx.fillText(line, SIDE + 17, y + 12); y += 18; }
      ctx.fillStyle = '#32435e'; ctx.font = '13px sans-serif';
      for (const line of c.labelLines) { ctx.fillText(line, SIDE + 17, y + 12); y += 19; }
      ctx.fillStyle = '#50647e'; ctx.font = '12px sans-serif';
      for (const line of c.regionLines) { ctx.fillText(line, SIDE + 17, y + 12); y += 18; }
      y += 7;
      ctx.fillStyle = c.item.note?.trim() ? '#1652c4' : '#9b6a20'; ctx.font = 'bold 14px sans-serif';
      ctx.fillText('此元素修改要求', SIDE + 17, y + 14); y += 22;
      ctx.font = '15px sans-serif'; ctx.fillStyle = '#18263e';
      for (const line of c.noteLines) { ctx.fillText(line, SIDE + 17, y + 15); y += 23; }
      y = top + c.blockHeight + 18;
    }
    return await new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成 PNG')), 'image/png'));
  }

  function downloadBlob(blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `elementcopy-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function copyWithVisual() {
    if (copyingVisual) return;
    if (!items.length) return showToast('请先选择元素');
    copyingVisual = true; visualBtn.disabled = true;
    visualBtn.replaceChildren(svg('camera', 13), document.createTextNode('截图中…'));
    try {
      const shots = await screenshotTasks((done, total) => {
        visualBtn.replaceChildren(svg('camera', 13), document.createTextNode(`${done}/${total}`));
      });
      if (!shots.some((shot) => !!shot.dataUrl)) throw new Error('没有可截图的目标');
      const blob = await annotatedImage(shots);
      pendingVisualBlob = blob;
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('浏览器不支持图片剪贴板');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      pendingVisualBlob = null;
      const missed = shots.filter((s) => !s.dataUrl).length;
      showToast(
        missed ? `已复制全部 ${shots.length} 项任务；${missed} 项截图不可用，图中有注明` : `已复制 ${shots.length} 项截图及修改要求`,
        {
          actionText: '再复制文字',
          duration: 4500,
          onAction: () => { void copyToClipboard(shots.length); }
        }
      );
    } catch (error) {
      console.warn('[ElementCopy Lite] Screenshot unavailable:', error);
      if (pendingVisualBlob) {
        const blob = pendingVisualBlob;
        showToast('图片已生成但写入剪贴板受限', {
          actionText: '下载 PNG',
          duration: 6000,
          onAction: () => { downloadBlob(blob); pendingVisualBlob = null; }
        });
      } else {
        showToast('附图复制失败，请检查剪贴板权限或减少任务数量');
      }
    } finally {
      copyingVisual = false; visualBtn.disabled = false;
      visualBtn.replaceChildren(svg('camera', 13), document.createTextNode('附图'));
    }
  }

  async function copyToClipboard(visualCount = 0) {
    if (!items.length) {
      showToast('请先点击网页，选中需要定位的元素');
      return false;
    }
    const vc = typeof visualCount === 'number' && visualCount > 0 ? visualCount : 0;
    const staleCount = items.filter((item) => !resolveItemElement(item)).length;
    const text = buildPrompt(vc);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) {}
    if (!copied) {
      const tmp = $('textarea');
      tmp.value = text;
      tmp.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none';
      shadow.append(tmp);
      tmp.focus(); tmp.select();
      try { copied = document.execCommand('copy'); } catch (_) {}
      tmp.remove();
      if (inlineEditorOpen) focusInlineNote();
    }
    if (copied) {
      copyBtn.replaceChildren(svg('check', 13), document.createTextNode(items.length > 1 ? `已复制 ${items.length}` : '已复制'));
      const msg = staleCount
        ? `已复制 ${items.length} 项（其中 ${staleCount} 项已脱离页面，保留定位快照）`
        : (items.length > 1 ? `已合并复制 ${items.length} 项任务，可直接粘贴给 AI` : '已复制定位信息，可直接粘贴给 AI');
      showToast(msg);
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(updateCopyLabel, 1700);
    } else {
      showToast('复制失败，请检查浏览器剪贴板权限');
    }
    return copied;
  }

  function showToast(message, options = null) {
    toast.replaceChildren(document.createTextNode(message));
    toast.classList.toggle('interactive', !!options?.actionText);
    if (options?.actionText && typeof options.onAction === 'function') {
      const btn = $('button', 'toast-action', options.actionText);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        toast.hidden = true;
        options.onAction();
      });
      toast.append(btn);
    }
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, options?.duration || 2400);
  }

  function watch(target, type, listener, options) {
    target.addEventListener(type, listener, options);
    disposers.push(() => target.removeEventListener(type, listener, options));
  }

  function notify(active) {
    try { chrome.runtime.sendMessage({ type: 'ELEMENTCOPY_LITE_STATE', active }, () => void chrome.runtime?.lastError); }
    catch (_) {}
  }
  function destroy() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    clearTimeout(toastTimer);
    clearTimeout(feedbackTimer);
    clearTimeout(locateTimer);
    disposers.forEach((dispose) => dispose());
    rootHost.remove();
    items = [];
    activeIndex = -1;
    hovered = null;
    undoState = null;
    pendingVisualBlob = null;
    delete globalThis[INSTANCE_KEY];
    notify(false);
  }

  (document.documentElement || document.body).append(rootHost);
  function watchPickerDocument(doc) {
    watch(doc, 'pointermove', onHover, { capture: true, passive: true });
    watch(doc, 'pointerdown', onPress, true);
    watch(doc, 'pointerup', onPress, true);
    watch(doc, 'mousedown', onPress, true);
    watch(doc, 'mouseup', onPress, true);
    watch(doc, 'click', onClick, true);
    watch(doc, 'dblclick', onDoubleClick, true);
    watch(doc, 'keydown', onKeyDown, true);
  }
  watchPickerDocument(document);

  const seenFrameDocs = new WeakSet();
  const seenFrames = new WeakSet();
  function scanFrames(doc = document, depth = 0) {
    if (depth > 5 || disposed) return;
    for (const iframe of doc.querySelectorAll('iframe')) {
      if (!seenFrames.has(iframe)) {
        seenFrames.add(iframe);
        watch(iframe, 'load', () => { scanFrames(doc, depth); scheduleDraw(); });
      }
      try {
        const child = iframe.contentDocument;
        if (!child || !child.documentElement) continue;
        if (!seenFrameDocs.has(child)) {
          seenFrameDocs.add(child);
          watchPickerDocument(child);
          watch(child.defaultView, 'scroll', scheduleDraw, { capture: true, passive: true });
        }
        scanFrames(child, depth + 1);
      } catch (_) {}
    }
  }
  scanFrames();

  let scanPending = false;
  const frameObserver = new MutationObserver((mutations) => {
    if (scanPending || disposed) return;
    const hasIframeMutation = mutations.some((m) =>
      Array.from(m.addedNodes).some((node) => node.nodeType === 1 && (node.localName === 'iframe' || node.querySelector?.('iframe')))
    );
    if (!hasIframeMutation) return;
    scanPending = true;
    queueMicrotask(() => { scanPending = false; scanFrames(); });
  });
  frameObserver.observe(document.documentElement, { childList: true, subtree: true });
  disposers.push(() => frameObserver.disconnect());

  watch(window, 'focus', loadShortcuts, { passive: true });
  watch(window, 'scroll', scheduleDraw, { capture: true, passive: true });
  watch(window, 'resize', () => { applyDockPosition(); scheduleDraw(); }, { passive: true });

  globalThis[INSTANCE_KEY] = { destroy };
  updateDock();
  loadShortcuts();
  notify(true);
})();

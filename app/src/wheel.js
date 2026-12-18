// 工具轮盘（issue #11「G4_工具轮盘」，按用户 4 条修改：玻璃半透明/浮出/更大/字号自适应/浅紫高亮/二级按需/设置可收起）
//
// 视觉与手势参数不是拍脑袋：本机 StarPie（D:\starpie v2.0.0）把轮盘参数写在
//   %LOCALAPPDATA%\StarPie\config.json，本次直接对齐它的实测值：
//     DragThreshold=50px · CoreDeadzoneRadius=35px · OuterEscapeDistance=380px
//     SubWheelTriggerDistance=160px · SubWheelRadiusRatio=1.55 · LockParentSectorOnSubmenu=true
//     AutoExpandSubRingsOnPopup=false（★轮盘出现时不显示二级环）· UiStyle=Glassmorphism
//
// 用户 4 条 → 实现：
//   ① 二级默认不显示；需要时只画"整圆里截下的一段弧"（父扇区角度范围）→ paint()
//   ② 半透明玻璃底 + 浮出动画 + 更大圆盘(默认150) + 标签字号自适应换行 + 高亮默认浅紫 → paint()/styles.css
//   ③ 设置页「操作」里轮盘设置单独一块、可收起/展开 → settingsMain.js
//   ④ 二级项直达（函数→函数生成器 直接开生成器；傅里叶变换 直接开卡片）→ runSub()
import { getSetting, setSetting, onSettingChange } from './settings.js';

/** 主扇区数量（StarPie Profiles[0].SectorCount = 8） */
export const SLOT_COUNT = 8;

/** 工具清单：subs = 二级项（ui = main.js 直连入口；tool = 点工具栏按钮；csact = 坐标系菜单项） */
export const WHEEL_TOOLS = {
  select: { label: '选择', hint: 'V' },
  point: { label: '点', hint: 'P' },
  segment: { label: '线段', hint: 'L' },
  circle: { label: '圆', hint: 'C' },
  freehand: { label: '画笔', hint: 'B' },
  angle: { label: '角度' },
  coordsys: {
    label: '坐标系',
    subs: [
      { csact: 'create', label: '新建坐标系' },
      { csact: 'view', label: '坐标系视图' },
      { csact: 'manage', label: '坐标系管理' },
    ],
  },
  fx: {
    label: '函数',
    subs: [
      { ui: 'fxDrawer', label: '函数生成器' },
      { ui: 'fourier', label: '傅里叶变换' },
      { tool: 'presets', label: '预设库' },
    ],
  },
  presets: { label: '预设库', hint: 'M' },
};

/** 默认布局：8 个扇区依次放哪些工具（设置 →「操作 → 工具轮盘」可改） */
export const DEFAULT_LAYOUT = ['select', 'point', 'segment', 'circle', 'freehand', 'angle', 'coordsys', 'fx'];

/** StarPie 实测参数（默认半径 150 时与 StarPie 数值一致；半径可调时等比缩放） */
export const GEOMETRY = {
  dragPx: 50,
  deadPx: 35,
  subTriggerPx: 160,
  cancelPx: 380,
  subRatio: 1.55,
  animMs: 170,
};

const BASE_RADIUS = 150;
const FALLBACK_ACCENT = '#A78BFA';
const SECTOR_GAP_DEG = 2.2;

function parseLayout(raw) {
  let arr = null;
  try { arr = JSON.parse(String(raw || '')); } catch { arr = null; }
  const out = DEFAULT_LAYOUT.slice();
  if (Array.isArray(arr)) {
    for (let i = 0; i < SLOT_COUNT; i++) {
      const k = arr[i];
      out[i] = (typeof k === 'string' && (k === '' || WHEEL_TOOLS[k])) ? (k || null) : DEFAULT_LAYOUT[i];
    }
  }
  return out;
}

/** 当前布局（长度恒为 SLOT_COUNT，元素是工具键或 null=空位） */
export function getWheelLayout() { return parseLayout(getSetting('wheelLayout')); }

/** 写布局（只接受已知工具键；空位用 ''）——存设置键 wheelLayout，随账号同步 */
export function setWheelLayout(arr) {
  const clean = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const k = Array.isArray(arr) ? arr[i] : null;
    clean.push(typeof k === 'string' && WHEEL_TOOLS[k] ? k : '');
  }
  return setSetting('wheelLayout', JSON.stringify(clean));
}

/** 圆盘半径（px，主环外径；110–260，默认 150） */
export function wheelRadius() {
  const v = Number(getSetting('wheelRadius'));
  return (Number.isFinite(v) && v >= 110 && v <= 260) ? v : BASE_RADIUS;
}
export function wheelAccent() {
  const v = String(getSetting('wheelAccent') || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v : FALLBACK_ACCENT;
}
export function toolMode() { return getSetting('toolMode') === 'bar' ? 'bar' : 'wheel'; }

/** 把当前形式应用到 DOM（main.js 启动时与设置变化时调用） */
export function applyToolMode() {
  const wheel = toolMode() === 'wheel';
  document.body.classList.toggle('iw-tool-wheel', wheel);
  if (!wheel) hideAll();
  return wheel;
}

// ---------- DOM 与状态 ----------
let root = null;      // #toolWheel
let glassEl = null;   // 半透明玻璃底盘（只覆盖主环，不再向外多一圈）
let svg = null;
let hintEl = null;
let armed = false;
let shown = false;
let pid = null;
let cx = 0, cy = 0;
let startX = 0, startY = 0;
let cur = null;
let rafId = 0;
// ★ 闪烁修复：轮盘只在"选中项真正变化"时重绘。
//   在此之前 pointermove 每一帧都重建整个 svg（含二级面板），而 .twSub 又带入场动画，
//   于是每移动一下鼠标二级面板就整块重播一次 → 用户看到"整个二级页面一直闪"。
let lastPaintedSig = null;
let paintCount = 0;

/** 选中项签名：只包含"会影响画面"的字段（r / deg 每帧都在变，不能进签名） */
function selSig(sel) {
  if (!sel) return '-';
  return [sel.level, sel.slot, sel.sub, sel.cancel ? 1 : 0, sel.dead ? 1 : 0].join('|');
}
let installed = false;
let currentTool = () => 'select';
// 呼出时快照：getSetting 要读 localStorage + JSON.parse，不能放进 pointermove（60–120Hz）
let snap = { R: BASE_RADIUS, scale: 1, accent: FALLBACK_ACCENT, layout: DEFAULT_LAYOUT.slice(), icons: {} };

function ensureDom() {
  if (root) return;
  root = document.createElement('div');
  root.id = 'toolWheel';
  root.className = 'toolWheel';
  root.hidden = true;
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', '工具轮盘');
  root.innerHTML = '<div class="twGlass"></div><svg class="twSvg" aria-hidden="true"></svg><div class="twCenter"></div>';
  document.body.appendChild(root);
  glassEl = root.querySelector('.twGlass');
  svg = root.querySelector('.twSvg');
  hintEl = root.querySelector('.twCenter');
}

function hideAll() {
  armed = false; shown = false; pid = null; cur = null; lastPaintedSig = null;
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (root) { root.hidden = true; root.classList.remove('on', 'cancel'); }
  document.body.classList.remove('tw-active');
}

function takeSnapshot() {
  snap.R = wheelRadius();
  snap.scale = snap.R / BASE_RADIUS;
  snap.accent = wheelAccent();
  snap.layout = getWheelLayout();
  snap.icons = {};
  for (const key of snap.layout) {
    if (!key) continue;
    const icon = document.querySelector('#dockBar [data-tool="' + key + '"] svg');
    snap.icons[key] = icon ? icon.innerHTML : '';
  }
}

function showAt(x, y) {
  ensureDom();
  takeSnapshot();
  cx = x; cy = y;
  root.style.left = x + 'px';
  root.style.top = y + 'px';
  root.hidden = false;
  shown = true;
  document.body.classList.add('tw-active');
  root.classList.remove('on');
  void root.offsetWidth;
  root.classList.add('on');
  paint();
  lastPaintedSig = selSig(cur);
}

// 几何（px）：死区/二级触发/取消直接来自 StarPie 的绝对像素，按半径等比缩放
const deadDist = () => GEOMETRY.deadPx * snap.scale;
const subTriggerDist = () => GEOMETRY.subTriggerPx * snap.scale;
const cancelDist = () => GEOMETRY.cancelPx * snap.scale;
const subOuterRadius = () => snap.R * GEOMETRY.subRatio;

// StarPie 语义：正东 0°，顺时针递增，正 Y 轴向下
function polar(clientX, clientY) {
  const dx = clientX - cx, dy = clientY - cy;
  const r = Math.hypot(dx, dy);
  let deg = Math.atan2(dy, dx) * 180 / Math.PI;
  if (deg < 0) deg += 360;
  return { r, deg };
}

function slotOf(deg) {
  const span = 360 / SLOT_COUNT;
  return Math.floor(((deg + span / 2) % 360) / span) % SLOT_COUNT;
}

/** 二级子项索引：在父扇区角度范围内等分（LockParentSectorOnSubmenu） */
function subIndexOf(deg, slot, count) {
  const span = 360 / SLOT_COUNT;
  const start = slot * span - span / 2;
  let rel = (deg - start + 720) % 360;
  if (rel > span) rel = span;
  return Math.min(count - 1, Math.floor(rel / (span / count)));
}

function computeSelection(clientX, clientY) {
  const R = snap.R;
  const layout = snap.layout;
  const { r, deg } = polar(clientX, clientY);
  const res = { level: 0, slot: -1, sub: -1, cancel: false, dead: false, r, deg };

  const slot = slotOf(deg);
  const key = layout[slot];
  const def = key ? WHEEL_TOOLS[key] : null;
  if (!def) { res.dead = true; return res; }                // 空位：不选中

  if (r < deadDist()) { res.dead = true; return res; }      // 中心死区
  if (r > cancelDist()) { res.cancel = true; return res; }  // 外环外 = 取消

  res.slot = slot;
  if (r > R) {
    const subs = def.subs;
    if (!subs || !subs.length) { res.cancel = true; return res; } // 主轴外、无二级 → 取消
    if (r >= subTriggerDist()) {                                 // 越过触发距离才进入二级
      res.level = 1;
      res.sub = subIndexOf(deg, slot, subs.length);
    }
  }
  return res;
}

// ---------- 文字排版（字号自适应 + 换行） ----------
let measureCtx = null;
const textCache = new Map();
function textWidth(str, fontPx) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = fontPx + 'px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif';
  return measureCtx.measureText(str).width;
}

/** 按字符贪心换行（中文按字、英文/数字按词） */
function wrapText(text, maxWidth, fontPx) {
  const units = String(text).match(/[A-Za-z0-9_.%]+|[\s\S]/g) || [];
  const lines = [];
  let line = '';
  for (const u of units) {
    const next = line + u;
    if (line && textWidth(next, fontPx) > maxWidth) { lines.push(line); line = u === ' ' ? '' : u; }
    else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** 在 maxLines 行内尽量用大字号放下 text（超出则最小字号+省略号） */
function fitLabel(text, maxWidth, maxFont, minFont = 9, maxLines = 2) {
  const cacheKey = text + '|' + Math.round(maxWidth) + '|' + maxFont + '|' + maxLines;
  const hit = textCache.get(cacheKey);
  if (hit) return hit;
  let best = null;
  for (let fs = maxFont; fs >= minFont; fs -= 0.5) {
    const lines = wrapText(text, maxWidth, fs);
    if (lines.length <= maxLines) { best = { fs, lines }; break; }
  }
  if (!best) {
    const lines = wrapText(text, maxWidth, minFont);
    best = { fs: minFont, lines: lines.slice(0, maxLines) };
    if (lines.length > maxLines) {
      const last = best.lines[maxLines - 1];
      best.lines[maxLines - 1] = last.slice(0, Math.max(1, last.length - 1)) + '…';
    }
  }
  if (textCache.size > 400) textCache.clear();
  textCache.set(cacheKey, best);
  return best;
}

// ---------- 绘制 ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function annulus(a0, a1, r0, r1) {
  const p = (a, r) => [Math.cos(a * Math.PI / 180) * r, Math.sin(a * Math.PI / 180) * r];
  const large = (a1 - a0) > 180 ? 1 : 0;
  const [x0, y0] = p(a0, r0), [x1, y1] = p(a1, r0), [x2, y2] = p(a1, r1), [x3, y3] = p(a0, r1);
  return 'M' + x0.toFixed(2) + ',' + y0.toFixed(2)
    + 'A' + r0.toFixed(2) + ',' + r0.toFixed(2) + ' 0 ' + large + ' 1 ' + x1.toFixed(2) + ',' + y1.toFixed(2)
    + 'L' + x2.toFixed(2) + ',' + y2.toFixed(2)
    + 'A' + r1.toFixed(2) + ',' + r1.toFixed(2) + ' 0 ' + large + ' 0 ' + x3.toFixed(2) + ',' + y3.toFixed(2) + 'Z';
}

function schedule() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; if (shown) paint(); });
}

function paint() {
  if (!root || !shown) return;
  paintCount++;
  const R = snap.R;
  const accent = snap.accent;
  const layout = snap.layout;
  const span = 360 / SLOT_COUNT;
  const dead = deadDist();
  const subOuter = subOuterRadius();
  const S = Math.max(R, subOuter) + 26;

  svg.setAttribute('viewBox', (-S) + ' ' + (-S) + ' ' + (S * 2) + ' ' + (S * 2));
  svg.style.width = (S * 2) + 'px';
  svg.style.height = (S * 2) + 'px';
  svg.style.left = (-S) + 'px';
  svg.style.top = (-S) + 'px';
  glassEl.style.width = (R * 2 + 18) + 'px';
  glassEl.style.height = (R * 2 + 18) + 'px';
  glassEl.style.left = (-(R + 9)) + 'px';
  glassEl.style.top = (-(R + 9)) + 'px';
  root.style.setProperty('--tw-accent', accent);

  const parts = [];
  const midR = (dead + R) / 2;
  const chord = 2 * midR * Math.sin((span * Math.PI / 180) / 2) - 14;
  const maxFont = Math.max(11, Math.min(15.5, 12 + (R - 110) * 0.027));

  for (let i = 0; i < SLOT_COUNT; i++) {
    const key = layout[i];
    const def = key ? WHEEL_TOOLS[key] : null;
    const a0 = i * span - span / 2 + SECTOR_GAP_DEG / 2;
    const a1 = a0 + span - SECTOR_GAP_DEG;
    const on = !!(cur && !cur.dead && !cur.cancel && cur.slot === i);
    parts.push('<path class="twSec' + (on ? ' on' : '') + '" d="' + annulus(a0, a1, dead + 2, R) + '"></path>');

    if (!def) {
      const mx = Math.cos(i * span * Math.PI / 180) * midR;
      const my = Math.sin(i * span * Math.PI / 180) * midR;
      parts.push('<text class="twEmpty" transform="translate(' + mx.toFixed(1) + ',' + my.toFixed(1) + ')">空位</text>');
      continue;
    }
    const rad = i * span * Math.PI / 180;
    const lx = Math.cos(rad) * midR;
    const ly = Math.sin(rad) * midR;
    const fs = fitLabel(def.label, chord, maxFont);
    const icon = snap.icons[key] || '';
    const iconSize = Math.max(15, Math.min(24, 16 + (R - 110) * 0.05));
    const lineH = fs.fs * 1.16;
    const labelY = 8 + (icon ? iconSize / 2 : 0);
    const tspans = fs.lines.map((ln, li) =>
      '<tspan x="0" dy="' + (li === 0 ? 0 : lineH.toFixed(1)) + '">' + esc(ln) + '</tspan>').join('');

    parts.push('<g class="twItem' + (on ? ' on' : '') + '" transform="translate(' + lx.toFixed(2) + ',' + ly.toFixed(2) + ')">'
      + (icon
        ? '<g class="twIcon" transform="translate(' + (-iconSize / 2).toFixed(1) + ',' + (-iconSize / 2 - 8).toFixed(1) + ') scale(' + (iconSize / 24).toFixed(3) + ')">' + icon + '</g>'
        : '')
      + '<text class="twLabel" y="' + labelY.toFixed(1) + '" font-size="' + fs.fs + '">' + tspans + '</text>'
      + (def.hint ? '<text class="twHint" y="' + (labelY + lineH * fs.lines.length + 2).toFixed(1) + '">' + esc(def.hint) + '</text>' : '')
      + '</g>');

  }

  // ★ 二级面板：只在需要时出现，而且只画父扇区那一段弧（"整圆里截下的一段"）
  if (cur && cur.level === 1 && !cur.cancel) {
    const key = layout[cur.slot];
    const def = key ? WHEEL_TOOLS[key] : null;
    const subs = def && def.subs;
    if (subs && subs.length) {
      const start = cur.slot * span - span / 2;
      const itemSpan = span / subs.length;
      const subInner = Math.max(subTriggerDist(), R + 14);
      const subMidR = subInner + (subOuter - subInner) * 0.58;
      const subChord = 2 * subMidR * Math.sin((itemSpan * Math.PI / 180) / 2) - 10;
      const subMaxFont = Math.max(8.5, Math.min(12, 10 + (R - 110) * 0.02));

      parts.push('<g class="twSub">');
      parts.push('<path class="twSubBand" d="' + annulus(start + 1, start + span - 1, subInner, subOuter) + '"></path>');
      for (let j = 0; j < subs.length; j++) {
        const b0 = start + j * itemSpan + SECTOR_GAP_DEG / 2;
        const b1 = b0 + itemSpan - SECTOR_GAP_DEG;
        const on = j === cur.sub;
        parts.push('<path class="twSubSec' + (on ? ' on' : '') + '" d="' + annulus(b0, b1, subInner + 2, subOuter - 2) + '"></path>');
        const mid = start + (j + 0.5) * itemSpan;
        const rad = mid * Math.PI / 180;
        const lx = Math.cos(rad) * subMidR;
        const ly = Math.sin(rad) * subMidR;
        const fs = fitLabel(subs[j].label, subChord, subMaxFont, 8.5, 2);
        const lineH = fs.fs * 1.14;
        const tspans = fs.lines.map((ln, li) =>
          '<tspan x="0" dy="' + (li === 0 ? 0 : lineH.toFixed(1)) + '">' + esc(ln) + '</tspan>').join('');
        parts.push('<text class="twSubLabel' + (on ? ' on' : '') + '" transform="translate(' + lx.toFixed(2) + ',' + ly.toFixed(2) + ')" font-size="' + fs.fs + '">' + tspans + '</text>');
      }
      parts.push('</g>');
    }
  }

  svg.innerHTML = parts.join('');
  root.classList.toggle('cancel', !!(cur && cur.cancel));

  // 中心文字：当前工具 / 悬停项 / 取消提示 —— "松手会发生什么"始终可见
  const curName = currentTool();
  const curDef = WHEEL_TOOLS[curName];
  let centerName = curDef ? curDef.label : '选择';
  let tag = curDef && curDef.hint ? curDef.hint : '';
  if (cur && !cur.dead && !cur.cancel && cur.slot >= 0 && layout[cur.slot]) {
    const def = WHEEL_TOOLS[layout[cur.slot]];
    if (cur.level === 1 && def.subs && def.subs[cur.sub]) { centerName = def.subs[cur.sub].label; tag = '二级'; }
    else { centerName = def.label; tag = '主环'; }
  } else if (cur && cur.cancel) { centerName = '取消'; tag = '松开不切换'; }
  else if (cur && cur.dead) { centerName = curDef ? curDef.label : '保持'; tag = '保持'; }
  hintEl.innerHTML = '<b>' + esc(centerName) + '</b><span>' + esc(tag) + '</span>';
  const centerFont = Math.max(11, Math.min(15, 15 - Math.max(0, centerName.length - 4) * 0.8));
  hintEl.style.setProperty('--tw-cf', centerFont + 'px');
}

// ---------- 提交（要求 ④：二级项必须直达目标，不能退回一级扇区的动作） ----------
function clickTool(tool) {
  if (!tool) return false;
  const btn = document.querySelector('#dockBar [data-tool="' + tool + '"]');
  if (!btn) return false;
  btn.click();               // 复用工具栏既有行为（打开抽屉 / 高亮 / setTool）
  return true;
}

function doCsAction(act) {
  const btn = document.querySelector('#csMenu [data-csact="' + act + '"]');
  if (!btn) return false;
  btn.click();               // 复用坐标系菜单既有行为
  return true;
}

/** 二级项三种目标：ui（main.js 的直连入口）/ csact（坐标系菜单）/ tool（工具栏按钮） */
function runSub(sub) {
  if (!sub) return false;
  if (sub.ui) {
    const api = window.__IW && window.__IW.toolUI;
    if (api && typeof api[sub.ui] === 'function') return !!api[sub.ui]();
    return false;
  }
  if (sub.csact) return doCsAction(sub.csact);
  if (sub.tool) return clickTool(sub.tool);
  return false;
}

function commit(sel) {
  if (!sel || sel.dead || sel.cancel) return false;   // 死区 / 取消 → 保持当前工具
  const layout = snap.layout;
  const key = layout[sel.slot];
  const def = key ? WHEEL_TOOLS[key] : null;
  if (!def) return false;
  if (sel.level === 1 && def.subs && sel.sub >= 0) return runSub(def.subs[sel.sub]);
  return clickTool(key);
}

// ---------- 事件 ----------
const isMiddle = (e) => e.button === 1;

function onMouseDownCapture(e) {
  // 中键在 Windows 上默认会触发"自动滚动"，只在轮盘形态吃掉；工具栏形态保持系统默认
  if (!isMiddle(e) || toolMode() !== 'wheel') return;
  if (!(e.target && e.target.closest && e.target.closest('#cv'))) return;
  e.preventDefault();
}

function onPointerDown(e) {
  if (!isMiddle(e) || toolMode() !== 'wheel') return;
  if (!(e.target && e.target.closest && e.target.closest('#cv'))) return;
  e.preventDefault();
  armed = true;
  pid = e.pointerId;
  shown = false;
  cur = null;
  startX = e.clientX; startY = e.clientY;
  cx = e.clientX; cy = e.clientY;
}

function onPointerMove(e) {
  if (!armed) return;
  if (pid !== null && e.pointerId !== pid) return;
  if (!shown) {
    if (Math.hypot(e.clientX - startX, e.clientY - startY) < GEOMETRY.dragPx) return;
    showAt(startX, startY);
  }
  cur = computeSelection(e.clientX, e.clientY);
  const sig = selSig(cur);
  if (sig !== lastPaintedSig) { lastPaintedSig = sig; schedule(); }
}

function onPointerUp(e) {
  if (!armed) return;
  if (pid !== null && e.pointerId !== pid) return;
  const wasShown = shown;
  const sel = cur;
  hideAll();
  if (wasShown) commit(sel);
}

function onKeyDown(e) {
  if (e.key === 'Escape' && shown) { hideAll(); e.stopPropagation(); }
}

/** 安装轮盘（main.js 启动时调用一次） */
export function installToolWheel({ currentTool: getCur } = {}) {
  if (installed) return;
  installed = true;
  if (typeof getCur === 'function') currentTool = getCur;
  ensureDom();
  applyToolMode();
  window.addEventListener('mousedown', onMouseDownCapture, true);
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', () => { if (armed) hideAll(); }, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('blur', () => { if (armed) hideAll(); });
  window.addEventListener('auxclick', (e) => { if (isMiddle(e) && toolMode() === 'wheel') e.preventDefault(); }, true);
  onSettingChange((key) => { if (key === 'toolMode') applyToolMode(); });
}

/** 测试 / 调试用：几何与选中计算（只读，不改状态） */
export function wheelDebug() {
  const R = wheelRadius();
  const scale = R / BASE_RADIUS;
  return {
    slotCount: SLOT_COUNT,
    layout: getWheelLayout(),
    radius: R,
    accent: wheelAccent(),
    mode: toolMode(),
    shown,
    armed,
    paints: paintCount,
    selection: cur,
    tools: Object.keys(WHEEL_TOOLS),
    geometry: {
      dragPx: GEOMETRY.dragPx,
      dead: GEOMETRY.deadPx * scale,
      subTrigger: GEOMETRY.subTriggerPx * scale,
      cancel: GEOMETRY.cancelPx * scale,
      subOuter: R * GEOMETRY.subRatio,
      animMs: GEOMETRY.animMs,
    },
  };
}

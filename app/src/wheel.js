// 工具轮盘（issue #11「G4_工具轮盘」）
//
// 需求原文：把整个工具栏替换为**鼠标中键轮盘**的形式，语义严格参考本机 StarPie
// （D:\starpie，其插件文档 StarPie.Plugin.Abstractions.xml 给出了轮盘的完整语义：
//  物理中心坐标 / 主扇区（N=4,8,12…）/ 二级子扇区 / 中心死区 / 外环无选中 / 角度以正东为 0° 顺时针递增）。
//   · 按住并拖拽**一定距离**才显示轮盘；松开后换上鼠标**所悬停**的工具
//   · 支持**超过一定距离取消**（外环外 = 放弃，不切换）
//   · **二级子功能**（同一个扇区里再分出一圈子项）
//   · 轮盘形态下**底部工具栏隐藏**；设置「操作」里可切回工具栏形式（默认轮盘）
//   · 颜色、工具位置可在设置里自定义
//
// 关键设计（避免与既有代码重复实现）：
//   · **选中即"点按钮"**：确定工具后直接 click() 工具栏里那个按钮 —— 打开预设抽屉 / 函数生成器、
//     高亮同步、tools.setTool 全部走既有唯一实现，本模块不复制任何工具行为。
//   · **坐标系二级项**同理：click() #csMenu 里既有的 [data-csact] 按钮。
//   · 中键在既有指针逻辑里是空闲的（tools.js 只处理左键与右键+空格平移），因此不需要改工具手势代码。
//   · 轮盘 DOM 完全由本模块创建（index.html 不新增节点），样式挂在 styles.css 的 .toolWheel 上。
import { getSetting, setSetting, onSettingChange } from './settings.js';

/** 主扇区数量（StarPie 支持 4/8/12；本成品工具量用 8 最均衡） */
export const SLOT_COUNT = 8;

/** 工具清单：label 供轮盘显示，hint 沿用现有快捷键（不新增快捷键） */
export const WHEEL_TOOLS = {
  select: { label: '选择', hint: 'V' },
  point: { label: '点', hint: 'P' },
  segment: { label: '线段', hint: 'L' },
  circle: { label: '圆', hint: 'C' },
  freehand: { label: '画笔', hint: 'B' },
  angle: { label: '角度' },
  coordsys: {
    label: '坐标系',
    // 二级子项：与 #csMenu 的三个既有点击项一一对应（不重写逻辑，直接点它）
    subs: [
      { csact: 'create', label: '新建坐标系' },
      { csact: 'view', label: '坐标系视图' },
      { csact: 'manage', label: '坐标系管理' },
    ],
  },
  fx: {
    label: '函数',
    // 二级子项：点击工具栏上的 fx / 预设库按钮（各自会打开自己的抽屉）
    subs: [
      { tool: 'fx', label: '函数生成器' },
      { tool: 'presets', label: '预设库' },
    ],
  },
  presets: { label: '预设库', hint: 'M' },
};

/** 默认布局：8 个扇区依次放哪些工具（用户可在设置「操作 → 轮盘工具位置」里改） */
export const DEFAULT_LAYOUT = ['select', 'point', 'segment', 'circle', 'freehand', 'angle', 'coordsys', 'fx'];

/** 几何常量（屏幕像素，随设置 wheelRadius 缩放） */
const SHOW_DRAG_PX = 14;      // 按住中键拖动超过这么多像素才显示轮盘（"拖拽一定距离"）
const DEAD_RATIO = 0.30;      // 中心死区：不选中任何项 → 松开保持当前工具
const MAIN_RATIO = 0.98;      // 主轴最大半径（相对 R）
const SUB_RATIO = 1.50;       // 二级环最大半径
const CANCEL_RATIO = 1.58;    // 超出这个半径 = 取消（"超过一定距离取消"）

const FALLBACK_ACCENT = '#4f6ef7';

// ---------- 布局持久化（存设置键 wheelLayout，跟着账号同步） ----------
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

export function wheelRadius() {
  const v = Number(getSetting('wheelRadius'));
  return (Number.isFinite(v) && v >= 64 && v <= 220) ? v : 104;
}
export function wheelAccent() {
  const v = String(getSetting('wheelAccent') || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v : FALLBACK_ACCENT;
}

/** 工具形式：'wheel' | 'bar'（默认轮盘）——轮盘形态下底部工具栏隐藏 */
export function toolMode() { return getSetting('toolMode') === 'bar' ? 'bar' : 'wheel'; }

/** 把当前形式应用到 DOM（main.js 启动时与设置变化时调用） */
export function applyToolMode() {
  const wheel = toolMode() === 'wheel';
  document.body.classList.toggle('iw-tool-wheel', wheel);
  // 切回工具栏形态时，若轮盘正开着要收掉，避免"看不见却还在"的状态残留
  if (!wheel) hideAll();
  return wheel;
}

// ---------- 轮盘 DOM ----------
let root = null;      // #toolWheel
let svg = null;
let hintEl = null;    // 中心文字
let armed = false;    // 中键已按下
let shown = false;    // 轮盘已显示
let pid = null;       // 当前指针 id
let cx = 0, cy = 0;   // 中心（client 坐标）
let startX = 0, startY = 0;
let cur = null;       // 当前选中：{ level, slot, sub, cancel, dead }
let rafId = 0;
let installed = false;
let currentTool = () => 'select';
// 呼出时的配置快照：getSetting 要读 localStorage 并 JSON.parse 整份设置，
// 放在 pointermove（60–120Hz）里读会白白拖慢拖拽手感 —— 呼出时读一次，拖动期间只用快照。
let snap = { R: 104, accent: FALLBACK_ACCENT, layout: DEFAULT_LAYOUT.slice(), icons: {} };

function takeSnapshot() {
  snap.R = wheelRadius();
  snap.accent = wheelAccent();
  snap.layout = getWheelLayout();
  snap.icons = {};
  for (const key of snap.layout) {
    if (!key) continue;
    const icon = document.querySelector(`#dockBar [data-tool="${key}"] svg`);
    snap.icons[key] = icon ? icon.innerHTML : '';
  }
}

function ensureDom() {
  if (root) return;
  root = document.createElement('div');
  root.id = 'toolWheel';
  root.className = 'toolWheel';
  root.hidden = true;
  root.setAttribute('role', 'menu');
  root.setAttribute('aria-label', '工具轮盘');
  root.innerHTML = '<svg class="twSvg" viewBox="-220 -220 440 440" aria-hidden="true"></svg>'
    + '<div class="twCenter"><b data-twcur>选择</b><span data-twhint>V</span></div>';
  document.body.appendChild(root);
  svg = root.querySelector('.twSvg');
  hintEl = root.querySelector('.twCenter');
}

function hideAll() {
  armed = false; shown = false; pid = null; cur = null;
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
  if (root) root.hidden = true;
  document.body.classList.remove('tw-active');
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
  paint();
}

// 极坐标：StarPie 语义 —— 正东 0°，顺时针递增，正 Y 轴向下
function polar(clientX, clientY) {
  const dx = clientX - cx;
  const dy = clientY - cy;
  const r = Math.hypot(dx, dy);
  let deg = Math.atan2(dy, dx) * 180 / Math.PI;
  if (deg < 0) deg += 360;
  return { r, deg };
}

function slotOf(deg) {
  const span = 360 / SLOT_COUNT;
  return Math.floor(((deg + span / 2) % 360) / span) % SLOT_COUNT;
}

function subsOf(slot) {
  const layout = snap.layout;
  const key = layout[slot];
  const def = key ? WHEEL_TOOLS[key] : null;
  return def && def.subs ? def.subs : null;
}

function computeSelection(clientX, clientY) {
  const R = snap.R;
  const layout = snap.layout;
  const { r, deg } = polar(clientX, clientY);
  const res = { level: 0, slot: -1, sub: -1, cancel: false, dead: false, r, deg };

  if (r < R * DEAD_RATIO) { res.dead = true; return res; }       // 中心死区
  if (r > R * CANCEL_RATIO) { res.cancel = true; return res; }    // 外环外 = 取消

  const slot = slotOf(deg);
  const key = layout[slot];
  const def = key ? WHEEL_TOOLS[key] : null;
  if (!def) { res.dead = true; return res; }                      // 空位 = 不选中

  res.slot = slot;
  const subs = def.subs;
  if (subs && subs.length) {
    if (r > R * MAIN_RATIO) {
      // 二级环：同一扇区的角度范围内再等分
      const span = 360 / SLOT_COUNT;
      const subs_span = span / subs.length;
      let rel = (deg - (slot * span - span / 2) + 360) % 360;
      if (rel > span) rel = span;                                  // 数值兜底（浮点边界）
      res.level = 1;
      res.sub = Math.min(subs.length - 1, Math.floor(rel / subs_span));
    }
  } else if (r > R * MAIN_RATIO) {
    // 没有二级项的工具：外环按"取消"处理（StarPie：外环 = 无选中）
    res.cancel = true;
  }
  return res;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function annulus(a0, a1, r0, r1) {
  const p = (a, r) => [Math.cos(a * Math.PI / 180) * r, Math.sin(a * Math.PI / 180) * r];
  const large = (a1 - a0) > 180 ? 1 : 0;
  const [x0, y0] = p(a0, r0), [x1, y1] = p(a1, r0), [x2, y2] = p(a1, r1), [x3, y3] = p(a0, r1);
  return `M${x0.toFixed(2)},${y0.toFixed(2)}A${r0},${r0} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`
    + `L${x2.toFixed(2)},${y2.toFixed(2)}A${r1},${r1} 0 ${large} 0 ${x3.toFixed(2)},${y3.toFixed(2)}Z`;
}

// 触发重绘（pointermove 高频 → rAF 合并）
function schedule() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; if (shown) paint(); });
}

function paint() {
  if (!root || !shown) return;
  const R = snap.R;
  const accent = snap.accent;
  const layout = snap.layout;
  const span = 360 / SLOT_COUNT;
  const r0 = R * DEAD_RATIO;
  const r1 = R * MAIN_RATIO;
  // 视口跟着半径走（半径可在设置里调大，写死 viewBox 会把外环裁掉）
  const S = R * CANCEL_RATIO + 20;
  svg.setAttribute('viewBox', `${-S} ${-S} ${S * 2} ${S * 2}`);
  svg.style.width = (S * 2) + 'px';
  svg.style.height = (S * 2) + 'px';
  svg.style.left = (-S) + 'px';
  svg.style.top = (-S) + 'px';
  const parts = [];

  // 底板：外发光 + 纸面圆
  parts.push(`<circle r="${(R * CANCEL_RATIO + 8).toFixed(1)}" class="twHalo"></circle>`);
  parts.push(`<circle r="${r0.toFixed(1)}" class="twHub"></circle>`);

  // 主轴 8 个扇区
  for (let i = 0; i < SLOT_COUNT; i++) {
    const key = layout[i];
    const def = key ? WHEEL_TOOLS[key] : null;
    const a0 = i * span - span / 2;
    const a1 = a0 + span;
    const on = cur && !cur.dead && !cur.cancel && cur.slot === i && cur.level === 0;
    const dim = cur && !cur.dead && !cur.cancel && cur.slot === i && cur.level === 1;
    parts.push(`<path class="twSec${on ? ' on' : ''}${dim ? ' dim' : ''}" d="${annulus(a0 + 1.4, a1 - 1.4, r0 + 2, r1)}" ${on ? `style="--tw-accent:${accent}"` : ''}></path>`);
    // 图标 + 文字：图标直接取工具栏按钮里的 SVG 路径（同一份图形，不重复画）
    const mid = (a0 + a1) / 2;
    const mr = (r0 + r1) / 2;
    const mx = Math.cos(mid * Math.PI / 180) * mr;
    const my = Math.sin(mid * Math.PI / 180) * mr;
    if (def) {
      const inner = snap.icons[key] || '';
      const scale = Math.min(1, 24 / Math.max(24, R * 0.16)) * (R / 104);
      parts.push(`<g class="twItem${on ? ' on' : ''}" transform="translate(${mx.toFixed(1)},${my.toFixed(1)})">`
        + `<g transform="translate(-12,-20) scale(${(0.92 * scale).toFixed(3)})" class="twIcon">${inner}</g>`
        + `<text y="${(16 * scale).toFixed(1)}" class="twLabel">${esc(def.label)}</text>`
        + (def.hint ? `<text y="${(30 * scale).toFixed(1)}" class="twHint">${esc(def.hint)}</text>` : '')
        + '</g>');
    } else {
      parts.push(`<text class="twEmpty" transform="translate(${mx.toFixed(1)},${my.toFixed(1)})">空位</text>`);
    }
  }

  // 二级环：只在"选中带二级项的扇区 + 光标已越过主轴"时出现
  let subInfo = null;
  if (cur && cur.level === 1 && !cur.cancel && !cur.dead) {
    const key = layout[cur.slot];
    const def = key ? WHEEL_TOOLS[key] : null;
    const subs = def && def.subs;
    if (subs && subs.length) {
      subInfo = { subs, slot: cur.slot, sel: cur.sub };
      const s2 = span / subs.length;
      for (let j = 0; j < subs.length; j++) {
        const b0 = cur.slot * span - span / 2 + j * s2;
        const b1 = b0 + s2;
        const on = j === cur.sub;
        parts.push(`<path class="twSec sub${on ? ' on' : ''}" d="${annulus(b0 + 1.1, b1 - 1.1, r1 + 4, R * SUB_RATIO)}" ${on ? `style="--tw-accent:${accent}"` : ''}></path>`);
        const mid = (b0 + b1) / 2;
        const mr = (r1 + 4 + R * SUB_RATIO) / 2;
        const mx = Math.cos(mid * Math.PI / 180) * mr;
        const my = Math.sin(mid * Math.PI / 180) * mr;
        parts.push(`<text class="twSubLabel${on ? ' on' : ''}" transform="translate(${mx.toFixed(1)},${my.toFixed(1)})">${esc(subs[j].label)}</text>`);
      }
    }
  }

  svg.innerHTML = parts.join('');
  svg.style.setProperty('--tw-accent', accent);

  // 中心文字：当前工具 / 悬停项 / 取消提示 —— 让"松手会发生什么"始终可见
  const curName = currentTool();
  const curDef = WHEEL_TOOLS[curName];
  const centerName = (cur && subInfo && cur.sub >= 0) ? subInfo.subs[cur.sub].label
    : (cur && !cur.dead && !cur.cancel && cur.slot >= 0 && layout[cur.slot]) ? WHEEL_TOOLS[layout[cur.slot]].label
    : (curDef ? curDef.label : '选择');
  const tag = cur ? (cur.cancel ? '取消' : cur.dead ? '保持' : (subInfo ? '二级' : '主环')) : '';
  hintEl.innerHTML = `<b>${esc(centerName)}</b><span>${esc(tag || (curDef && curDef.hint) || '')}</span>`;
  root.classList.toggle('cancel', !!(cur && cur.cancel));
}

// ---------- 提交 ----------
function clickTool(tool) {
  if (!tool) return false;
  const btn = document.querySelector(`#dockBar [data-tool="${tool}"]`);
  if (!btn) return false;
  btn.click();               // 复用工具栏的既有行为（打开抽屉 / 高亮 / setTool）
  return true;
}

function doCsAction(act) {
  const btn = document.querySelector(`#csMenu [data-csact="${act}"]`);
  if (!btn) return false;
  btn.click();               // 复用坐标系菜单的既有行为
  return true;
}

function commit(sel) {
  if (!sel || sel.dead || sel.cancel) return false;   // 死区 / 取消 → 保持当前工具
  const layout = snap.layout;
  const key = layout[sel.slot];
  const def = key ? WHEEL_TOOLS[key] : null;
  if (!def) return false;
  if (sel.level === 1 && def.subs && sel.sub >= 0) {
    const sub = def.subs[sel.sub];
    if (sub.csact) return doCsAction(sub.csact);
    if (sub.tool) return clickTool(sub.tool);
    return false;
  }
  return clickTool(key);
}

// ---------- 事件 ----------
function isMiddle(e) { return e.button === 1; }

function onMouseDownCapture(e) {
  // 中键在 Windows 上默认会触发"自动滚动"光标，必须在这里吃掉；只在轮盘形态生效。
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
    if (Math.hypot(e.clientX - startX, e.clientY - startY) < SHOW_DRAG_PX) return;
    showAt(startX, startY);
  }
  cur = computeSelection(e.clientX, e.clientY);
  schedule();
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

/**
 * 安装轮盘。currentTool 只是给中心那行文字用（读当前工具名，不改变任何状态）。
 */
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

/** 测试 / 调试用：暴露几何与选中计算（不改变状态） */
export function wheelDebug() {
  return {
    slotCount: SLOT_COUNT,
    layout: getWheelLayout(),
    radius: wheelRadius(),
    accent: wheelAccent(),
    mode: toolMode(),
    shown,
    armed,
    selection: cur,
    tools: Object.keys(WHEEL_TOOLS),
    constants: { SHOW_DRAG_PX, DEAD_RATIO, MAIN_RATIO, SUB_RATIO, CANCEL_RATIO },
  };
}

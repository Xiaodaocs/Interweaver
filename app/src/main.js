// 主装配：画布尺寸 / RAF 渲染循环 / 键盘 / 连接视图 / 性能模式 / 验收清单（DOM 模块）
import { makeCamera } from './camera.js';
import * as S from './state.js';
import { drawFrame } from './render.js';
import { createTools } from './tools.js';
import { createPanel } from './panel.js';
import { makeWindows, makeWindow } from './windows.js';
import { createMenu } from './menu.js';
import { createRuntime } from './achievements/runtime.js';
import { initTheme, cycleTheme, currentMode } from './theme.js';
import { runBootGate } from './bootGate.js';
import { isAllowed } from './appMode.js';
import { createProgressStorage } from './progressStorage.js';
import { createAmbientAudio } from './ambientAudio.js';
import { armSfx, playSfx, setSfxEnabled, sfxEnabled } from './sfx.js';
import { getSetting, setSetting, onSettingChange, bindStorageSync, adoptRemote } from './settings.js';
import { deserializeScene } from './scenes/schema.js';
import { createCoordsysUI } from './coordsysUI.js';
// ★ issue #11「工具轮盘」：中键拖拽轮盘（默认形态；设置 →「操作」可切回底部工具栏）
import { installToolWheel, applyToolMode, wheelDebug } from './wheel.js';
import { downloadScene, pickSceneFile, newScene, saveDraft, readDraft, readDraftDetailed, clearDraft, FILE_EXT, lastDraftStatus, adoptRemoteDraft, sceneToText } from './sceneFile.js';
import { captureShot, shotsEnabled, setShotsEnabled } from './achievements/shot.js';
import { openStarMap } from './starmap.js';
import { createAchievementUI } from './achievementUI.js';
import { isOnline as iwIsOnline } from './appMode.js';
import { ALL_PATTERNS } from './achievements/runtime.js';
import { createPresetDock } from './presets.js';
import { createFxDock } from './fx.js';
// ★ issue #1「傅里叶变换」：界面层（选项卡 + 关联式卡片 + 武装放置 + 曲线转多波）
//   惰性创建：第一次点「fx」才建 DOM ✓（不在启动路径上多建节点 ✓）
import { createFourierUI } from './fourierUI.js';
let fwUI = null;
import { REGISTRY, isGeometricCurve, clearCurveCache, migrateWaveDomains } from './entities.js';
// 用户要求：整个项目不许再出现浏览器原生提示框（alert / confirm / prompt）→ 一律走自研弹窗模块。
// 只 import 用得到的两个：confirm 语义（返回 false = 取消）与 prompt 语义（返回 null = 取消）与原生一一对应。
import { dialogConfirm, dialogPrompt } from './dialog.js';

const canvas = document.getElementById('cv');
const g = canvas.getContext('2d');
initTheme();
runBootGate({
  // 读路径切换：登录用户的设置从后端取回后**在揭层之前**采纳（界面按既有通知链自动更新）
  apply: async ({ user, docs }) => {
    if (user && docs && docs.settings) adoptRemote(docs.settings);
    if (user && docs && docs.progress) progressStorage.seed(docs.progress);
    if (user && docs && docs.draft) adoptRemoteDraft(docs.draft);   // 草稿：后端优先（访客走本地）
  },
});
const st = S.createState();
const cam = makeCamera();

// 调试/自动化核验钩子（e2e 测试用；不影响正常使用）
// 成就运行时（语义图 → 匹配 → 稳定确认 → 点亮/织边 → 存档）
// ★ 场景库 UI 已按要求删除（不留死代码）：scenes/sceneList.js 与 scenes/apiBackend.js 一起删掉，
//   它们的唯一入口 openScenes/sceneStoreFor 也一并从这里移除 —— 文件菜单的
//   新建/打开/保存/另存为 +「云端存储/从云端打开」已经覆盖了那个独立列表，不再留第二个入口。
//   scenes/schema.js（场景文件格式）与 scenes/store.js（IndexedDB 存储，测试直接 import）仍在用，按用户要求保留。
const progressStorage = createProgressStorage();
const ach = createRuntime({ storage: progressStorage });
const achUI = createAchievementUI(document.body);
// T9：环境音**默认开启**（用户决定）。进入即尝试启动；被浏览器自动播放策略拦下时，
// 会在首次点击/按键时自动启动，并在按钮上给出"点击 ♫ 开启"的提示态。
const audio = createAmbientAudio({
  onStateChange: (s) => {
    const btn = document.getElementById('audioBtn');
    if (!btn) return;
    btn.classList.toggle('on', !!s.running);
    btn.title = s.running ? '环境音：开（点击关闭）'
      : (s.reason === 'needs-gesture' ? '环境音：点击开启（浏览器要求先有一次交互）' : '环境音：关（点击开启）');
  },
});
audio.bindVisibility();
ach.load();

// 交互窗口：拖动/缩放进行中（以及刚结束的 140ms 内）把成就运行时挂起 ——
// 既省性能（避免语义图编译拖慢帧率），也符合"结构需连续稳定 500ms 才算达成"的产品语义。
let busyUntil = 0;
let achScheduled = false;
let lastAchAt = 0;
const scheduleIdle = (fn) => (typeof requestIdleCallback === 'function'
  ? requestIdleCallback(fn, { timeout: 400 })
  : setTimeout(fn, 0));
const achGap = () => { const st2 = ach.stats(); return Math.max(200, Math.min(4000, st2.gap || 200)); };
const markBusy = () => { busyUntil = performance.now() + 140; };
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'pointerup']) {
  window.addEventListener(ev, markBusy, { passive: true });
}

window.__IW = { st, cam, S, REGISTRY, ach, achUI, audio };

const PERF = new URLSearchParams(location.search).has('perf');

function resize() {
  // CSS 尺寸属于布局与相机坐标，像素尺寸才乘 DPR。
  // 只有实际变化才重设 canvas，避免无谓地清空画布和分配显存。
  const w = Math.max(1, document.documentElement.clientWidth || window.innerWidth);
  const h = Math.max(1, document.documentElement.clientHeight || window.innerHeight);
  const dpr = Math.max(0.1, window.devicePixelRatio || 1);
  const pixelW = Math.round(w * dpr), pixelH = Math.round(h * dpr);
  if (canvas.width !== pixelW) canvas.width = pixelW;
  if (canvas.height !== pixelH) canvas.height = pixelH;
  if (canvas.style.width !== w + 'px') canvas.style.width = w + 'px';
  if (canvas.style.height !== h + 'px') canvas.style.height = h + 'px';
  const size = cam.size();
  if (size.w !== w || size.h !== h) cam.setSize(w, h);
  S.emit(st);
}
window.addEventListener('resize', resize);
// DPR 也可以由系统缩放或浏览器缩放改变。resize 的事件契约在不同
// 浏览器/显示器组合下并不一致，因此帧循环还要核对实际 backing store。
// 这里只比较几个整数，不重绘、不分配图像，保持静置时的零重绘优化。
function syncCanvasResolution() {
  const dpr = Math.max(0.1, window.devicePixelRatio || 1);
  const size = cam.size();
  if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) resize();
}
// 跨不同 DPI 显示器移动时，布局视口可能不变，也就不触发 resize。
// media query 变化后重新绑定，继续监听下一次 DPR 变化。
let dprQuery = null;
function watchDevicePixelRatio() {
  dprQuery?.removeEventListener('change', watchDevicePixelRatio);
  dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  dprQuery.addEventListener('change', watchDevicePixelRatio);
  resize();
}
watchDevicePixelRatio();

// ★ "没登录"的统一出口（用户要求）：**直接去登录页，不弹提示、不在原地解释**。
//   护栏：已经在登录页就不再导航（否则就是"自己跳自己"，登录页和画布之间会来回抖）。
function goLogin() {
  if (/\/login\.html$/i.test(location.pathname)) return;
  location.href = './login.html';
}

// ★ 云端两项（文件 → 云端存储 / 从云端打开）的**唯一前置条件**（用户本轮明确要求："离线状态也要跳登录页"）：
//   **没登录，或后端不可用（离线 / 还在加载中）= 一律去登录页** —— 不弹提示、不在画布上就地说明、也不退回本地。
//   为什么不在原地说明：登录页才是唯一能把"为什么不能存"讲清楚的地方（连不上后端时，那一页有
//   地址 / 原因 / code / 怎么办的详细报错块）。
//   ⚠️ 只管这两项：本地四项（新建 / 打开 / 保存 / 另存为）是本地操作，**离线照旧可用**，不走这里；
//      成就入口有它自己的离线语义（离线时就地说明"离线不开放"，由 check-boot-overlay 钉住），也不走这里。
function cloudNeedsLogin(mode) {
  if (mode.isOnline() && mode.getUser()) return false;    // 在线 + 已登录 = 云端可用
  goLogin();
  return true;
}

// ---------- 瞬时提示（组合/截取等即时反馈）----------
const hintEl = document.getElementById('hint');
let hintTimer = null;
function hint(text, ms = 3200) {
  hintEl.innerHTML = text;
  hintEl.classList.add('on');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hintEl.classList.remove('on'), ms);
}

// 右键菜单里「生成切线/割线/导函数/积分区域」的实际动作（P10）
function makeCalculus(kind, entId) {
  const ent = st.entities.get(entId);
  if (!ent) return;
  const hostId = ent.host || entId;
  const host = st.entities.get(hostId);
  if (!host) return;
  // ★ 口径变更记录（issue #6 / 用户 2026-10-17 拍板：方案 c = 最完整）
  //   【旧口径】隐函数与几何曲线**不支持**积分 / 导函数曲线，只给"明确说明原因"的提示 ✗
  //     当时的理由（保留在此，便于以后看懂来龙去脉 ✓）：「曲线下面积 / 导函数曲线要求 y=f(x)；
  //     圆/圆弧是闭的或可竖直，没有这个形式；隐函数同一个 x 还可能对应多个 y」
  //   【为什么旧理由只对了一半 ✗】"面积"与"斜率"并不是无定义 ✓ 只是它们的**自变量不一定是 x** ✓：
  //     · 导函数曲线：dy/dx = y′(t)/x′(t) ✓（竖直处 x′(t)=0 → 跳过该点，不画假值 ✗）
  //     · 曲线下面积：∫y dx = ∫ y(t)·x′(t) dt ✓（y=f(x) 时与老口径**逐值相同** ✓ 实测差 3e-6）
  //     · 闭曲线：所围面积 = ∮x dy（格林公式 ✓ 圆 r=2 实测 12.566365 vs 4π=12.566371 ✓）
  //   【现在的口径】x(t) 在范围内**单调** → 走 x 模式（与普通函数完全一致 ✓ 老行为零变化 ✓）；
  //     否则走 **t 模式**（横轴 = 参数 t ✓ 提示里会说明 ✓）
  const calculusKinds = kind === 'integral' || kind === 'derivcurve';
  // ⚠️ 修一处**我自己引入的回归** ✗：上一版我在这里直接用了 `isFunctionHost(host)`，
  //   但 main.js **没有导入**它 ✗ → 菜单动作在运行时抛 ReferenceError ✗ → 实体根本没被创建 ✗
  //   （browser-e2e 立刻抓到：「导函数曲线与积分区域都已生成」失败 + 之后读 undefined.params 崩溃 ✓）
  //   这里改成**就地**判定（与 entities.js 的 isFunctionHost 同一条规则 ✓），不再依赖未导入的符号 ✓
  const isFnHost = (h) => !!(h && (h.type === 'sine' || h.type === 'parabola' || h.type === 'func'));
  if (calculusKinds && !(isFnHost(host) || isGeometricCurve(host) || host.type === 'implicit')) {
    // 仍然有"确实不能微积分"的宿主（例如孤立的点/文本）✓ 这种情况继续**明确说明**而不是静默无反应 ✓
    hint('⚠ ' + (host.label || '这个图形') + ' 不能做' + (kind === 'integral' ? '积分' : '导函数曲线')
      + '：它上面没有可积/可导的曲线。可用的是：在曲线（函数/圆/圆弧/自由曲线/隐函数/线段…）上右键。');
    return;
  }
  // t 模式要用的参数范围：与 entities.js 的 hostTRange 同一条规则 ✓
  //   （这里**就地**算而不再加 import ✗ —— main.js 与 entities.js 的导入清单我不动 ✓ 避免引入未验证的依赖 ✓）
  const tRangeOf = (h) => {
    if (h && h.type === 'circle') return [0, Math.PI * 2];
    if (h && (h.type === 'arc' || h.type === 'arcfree')) {
      const p = h.params || {};
      const a0 = Number.isFinite(p.a0) ? p.a0 : 0;
      const a1 = Number.isFinite(p.a1) ? p.a1 : (Number.isFinite(p.span) ? a0 + p.span : Math.PI * 2);
      return a1 > a0 ? [a0, a1] : [a1, a0];
    }
    return [0, 1];
  };
  const tMode = calculusKinds && !isFnHost(host);   // 非显函数宿主 → t 模式 ✓
  const [t0, t1] = tMode ? tRangeOf(host) : [0, 0];
  // ★ issue #1：右键任何曲线 → 傅里叶变换 → **转换为多个波** ✓
  //   （与界面里的合成波共用同一份 FFT 与同一套取样 ✓ 单一事实来源 ✓）
  if (kind === 'fourier') {
    // ★ issue #11：创建实例的逻辑统一到 ensureFourierUI()（函数声明会提升，所以这里可以先引用）——
    //   此前这一处与 fx 选项卡那处各写了一份创建参数（注释里也承认"两处要一起改"），现已消除重复。
    ensureFourierUI();
    const r = fwUI.toWaves(entId, 6);
    if (!r.ok) { hint('⚠ 这条曲线没法转换为波：' + (r.reason || '未知原因')); return; }
    st.selection = new Set(r.created.map((e) => e.id));
    S.emit(st, 'selection');
    hint('✦ 已把「' + (host.label || '曲线') + '」分解为 ' + r.created.length + ' 个波（RMS 误差 ' + (Number.isFinite(r.rms) ? r.rms.toExponential(2) : '—') + '）' + (r.multiValued ? '；⚠ 这条曲线在视野内有多值段，取自左向右第一次穿过的分支' : ''));
    return;
  }
  if (kind === 'tangent') {
    const tg = S.addEntity(st, 'tangent', { len: 2 }, { host: hostId, p1: entId });
    st.selection = new Set([tg.id]);
    hint('✦ 已作切线：它的「斜率 m」就是这一点的导数——右键可以把它加进变量面板当仪表');
  } else if (kind === 'secant') {
    const others = [...st.selection].map((id) => st.entities.get(id)).filter((e) => e && e.type === 'edgepoint' && e.host === hostId && e.id !== entId);
    if (!others.length) { hint('⚠ 先按住 Shift 选中同一个曲线上的另一个点，再右键'); return; }
    const sc = S.addEntity(st, 'secant', { len: 2 }, { host: hostId, p1: others[0].id, p2: entId });
    st.selection = new Set([sc.id]);
    hint('✦ 已连成割线：把两个点拖近，看它怎么贴上切线（差商 → 导数）');
  } else if (kind === 'derivcurve') {
    // ★ issue #6：t 模式下 dmin/dmax 的含义是**参数 t 的区间** ✓（不再是 x ✓）
    //   create() 看不到宿主 ✗ 所以默认区间必须在这里按宿主给 ✓（否则圆的默认会是 [-1e4,1e4] 这种无意义区间 ✗）
    const dv = S.addEntity(st, 'derivcurve', tMode ? { dmin: t0, dmax: t1 } : { dmin: -1e4, dmax: 1e4 }, { host: hostId });
    st.selection = new Set([dv.id]);
    hint(tMode
      ? '✦ 已生成导函数曲线（横轴 = **参数 t** ✓）：值＝原曲线在该处的切线斜率 dy/dx ✓；竖直处无定义会断开 ✓'
      : '✦ 已生成导函数曲线：它在每处的值＝原曲线在该处的切线斜率');
  } else if (kind === 'integral') {
    const at = { x: cam.x, y: cam.y };
    const spec = tMode ? { ...REGISTRY.integral.create(at), a: t0, b: t1 } : REGISTRY.integral.create(at);
    const ig = S.addEntity(st, 'integral', spec, { host: hostId });
    st.selection = new Set([ig.id]);
    hint(tMode
      ? '✦ 已添加积分区域（区间是**参数 t** ✓）：面积 = ∫y dx ✓；闭曲线整圈时另给「所围面积」（格林公式 ✓）'
      : '✦ 已添加积分区域：拖 n 的滑杆把矩形越切越密，观察「误差」趋于 0');
  }
  S.emit(st, 'selection');
}

const panel = createPanel(st, {
  getCamera: () => cam,
  hint,
});
const menu = createMenu(st, {
  openWizard: (id) => panel.openWizard(id),
  openConstraint: (id) => panel.openConstraintConfig(id),   // 水平/垂直：跳到属性页选参照
  hint,
  make: makeCalculus,
});
// ★ 一键清空（用户 2026-10-21：波太多把画布卡到打不开开发者工具 ✓）
//   约定：打开 index.html?reset=1 → **在渲染任何东西之前**执行项目自己的 newScene() ✓
//   为什么必须走 newScene ✗：只删 localStorage 不够 ✗ —— 后端草稿会在下次打开时被恢复 ✓
//   newScene(st, S, cam) 内部会 clearDraft()（本地 + 后台一起清 ✓ 见 sceneFile.js ✓）
// ★ 关键（用户 2026-10-21 实测仍恢复旧场景 ✗）：标志必须**先存成常量** ✓
const __resetBoot = new URLSearchParams(location.search).get('reset') === '1';
if (__resetBoot) {
  try { newScene(st, S, cam); } catch { /* 清不掉也不该拖住启动 ✗ */ }
  // ★ 再全扫一遍：newScene 只清**当前账号作用域**的草稿 ✓
  //   本机可能留着别的账号的 *draft* 键（切换账号后仍可能被恢复 ✗）→ 一并删掉 ✓
  //   只删键名含 draft 的 ✓ 绝不碰 token / 设置 / 进度 ✗
  try {
    for (const k of Object.keys(localStorage)) { if (k.includes('draft')) localStorage.removeItem(k); }
  } catch { /* 隐私模式等 ✓ 忽略 */ }
  try { history.replaceState(null, '', location.pathname); } catch { /* 某些环境禁 replaceState ✓ 忽略 */ }
  setTimeout(() => hint('✦ 一键清空：已删除当前草稿并新建空白画布'), 700);
}
const tools = createTools(st, cam, canvas, {
  hint,
  // ★ issue #1：武装放置的合成波 —— 在 tools.js 的 pointerdown 里回调（那边才有准确的 worldOf() ✓ DPR 处理好 ✓）
  onFourierPlace: (wp) => {
    if (!fwUI) return false;
    const ent = fwUI.placeAt(wp);
    if (!ent) return false;
    tools.setTool('select');
    hint('✦ 已放置合成波：它的「保留谐波数 N」可以调，右侧能看到「RMS 误差」');
    return true;
  },
});
// ③ 坐标系三工具（创建 / 视图 / 管理）
const csUI = createCoordsysUI({ st, cam, S, hooks: {
  hint,
  setTool: (t) => tools.setTool(t),
  redraw: () => { drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor }); panel.tickValues(); },
} });
const dock = createPresetDock(st, cam, canvas, {
  hint,                                          // 复合预设会用它引导用户去看"网"
  onPlaced: () => { tools.setTool('select'); },   // 放完一个预设回到鼠标模式
});
const fxDock = createFxDock(st, {
  getCamera: () => cam,
  onGenerated: () => { tools.setTool('select'); panel.setTab('props'); },
  onClosed: () => { tools.setTool('select'); },
});

// ★ issue #11：安装工具轮盘。中键按住拖动超过阈值出轮盘，松开落到悬停工具；
//   默认轮盘形态（底部工具栏隐藏），设置「操作 → 工具形式」可切回工具栏。
installToolWheel({ currentTool: () => st.tool });
window.__IW.wheel = { debug: wheelDebug, applyMode: applyToolMode };
// 测试/调试：显式切换工具形态（轮盘 ↔ 底部工具栏）。产品里这个开关在设置 →「操作 → 工具形式」。
window.__IW.setToolMode = (m) => { setSetting('toolMode', m === 'bar' ? 'bar' : 'wheel'); applyToolMode(); };
// 测试/调试：编程式切换当前工具（不依赖工具栏按钮可见性）
window.__IW.setTool = (t) => tools.setTool(t);

S.on(st, (kind) => { if (kind === 'structure' || kind === 'selection') panel.render(); });

// ---------- 函数工具的「直连入口」（issue #11 ②）----------
// 之前只有"点 ƒx 按钮 → 弹选项卡 → 再点一项"这一条路；轮盘的二级项如果还点 ƒx 按钮，
// 就会再弹一次选项卡（用户实测：选「函数→函数生成器」后底下依旧出现选择框）。
// 现在把两件事各做成**唯一实现**：工具栏按钮、轮盘二级项、右键菜单共用，避免逻辑分叉。
function ensureFourierUI() {
  if (fwUI) return fwUI;
  fwUI = createFourierUI({
    st, S, cam, REGISTRY,
    hooks: {
      hint,
      // ⚠️ 这里原来写 `redraw: () => redrawAll()` ✗ —— 实测报 **redrawAll is not defined** ✗
      //   （它不在这个作用域里 ✓ 而且这个异常会从 placeAt 里抛出去 ✗ 把后面的 setTool 也带死 ✗）
      //   → 改用项目**公开的**渲染钩子 window.__IW.renderOnce ✓ 并兜住异常 ✓
      redraw: () => { try { const f = window.__IW && window.__IW.renderOnce; if (typeof f === 'function') f(); } catch { /* 重绘交给 emit ✓ */ } },
      // 选「函数绘制器」→ 走原来的 fxDock 流程 ✓（行为与改动前**完全一致** ✓）
      openDrawer: () => openFxDrawer(),
      // 卡片里点「确定」→ 武装放置（下一画布点击就落合成波 ✓）
      armPlace: () => { tools.setTool('fourierplace'); },
      // 没有 yAt 的曲线（圆/隐函数/自由曲线）→ 用实体自己的参数取样 ✓
      pointAt: (ent, V, t2) => {
        const def = REGISTRY[ent.type] || {};
        if (typeof def.pointAt === 'function') return def.pointAt(ent, V, t2);
        return null;
      },
    },
  });
  return fwUI;
}

/** 函数生成器（= 工具栏 ƒx 的「函数绘制器」那一项）：直接打开左下/左上的创作器，不再经过选项卡 */
function openFxDrawer() {
  const willOpen = !fxDock.isOpen();
  dock.toggle(false);
  if (willOpen) {
    tools.setTool('presets');
    csUI.hideMenu();
    const csp = document.getElementById('csPanel');
    if (csp) csp.hidden = true;
    fxDock.show();
    makeWindow(document.getElementById('fxDock'));
  } else {
    tools.setTool('select');
  }
}

/** 傅里叶变换：直接打开傅里叶卡片，不再经过选项卡 */
function openFourierCard() {
  ensureFourierUI();
  dock.toggle(false);
  fxDock.hide();
  fwUI.openCard();
}

// 供工具轮盘的二级项调用（见 src/wheel.js 的 commit()）：只有这里能做"直达"
window.__IW.toolUI = {
  fxDrawer: () => openFxDrawer(),
  fourier: () => openFourierCard(),
};

// ---------- 工具栏 ----------
// ② 预设库按钮已移出 #toolbar（单独一组）→ 选择器必须同时覆盖它，否则点击无反应
  document.querySelectorAll('#toolbar button[data-tool], #presetBtn').forEach((b) => {
  b.addEventListener('click', () => {
    const t = b.dataset.tool;
    if (t === 'presets') {
      const willOpen = !dock.isOpen();
      dock.toggle();
      if (willOpen) {
        fxDock.hide();
        // ⑧ 抽屉内容是打开时才渲染的 → 这时再窗口化一次（拿到它的头部当拖动条）
        makeWindow(document.getElementById('presetDock'));
        // 打开预设库时停掉其它工具（高亮交给"预设"），避免"圆工具还举着却想放预设"
        tools.setTool('presets');
      } else {
        tools.setTool('select');
      }
      return;
    }
    if (t === 'fx') {
      // ★ issue #1：点「fx」先出选项卡（函数绘制器 / 傅里叶变换），而不是直接弹函数绘制器 ✓
      // ★ issue #11：创建实例的逻辑抽到 ensureFourierUI()，与轮盘二级项共用同一份实现
      ensureFourierUI();
      dock.toggle(false);
      fwUI.toggleChooser();
      return;
    }
    // ③ 坐标系工具：点它先弹出三选项菜单（创建 / 视图 / 管理），而不是直接武装放置
    if (t === 'coordsys') {
      dock.toggle(false);
      fxDock.hide();
      csUI.toggleMenu();
      return;
    }
    dock.toggle(false);
    fxDock.hide();
    tools.setTool(t);
  });
});

// 在画布上开始任何操作时也收起两个浮层，并把工具交回鼠标（若正处于浮层状态）
canvas.addEventListener('pointerdown', () => {
  armSfx();          // 首次用户手势里创建音频上下文（自动播放策略要求）
  playSfx('select'); // 选中/开始绘制：一声极轻的点
  dock.toggle(false);
  fxDock.hide();
  if (st.tool === 'presets') tools.setTool('select');
}, true);

// ---------- 彩蛋：导航栏右侧「教程」 ----------
// 用户要求：按下后 50% 概率跳这条 B 站视频、50% 概率跳另一条（每次点击独立随机）。
// 用**新标签页**打开：教程是外部页面，不该把用户正在编辑的画布导航走（草稿虽会自动存，但丢上下文很烦）。
const TUTORIAL_URLS = [
  'https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.337.search-card.all.click&vd_source=1afa4f8a78bf1e8fd79320427cf5930f',
  'https://www.bilibili.com/video/BV1NWktBfEjh/?spm_id_from=333.337.search-card.all.click&vd_source=1afa4f8a78bf1e8fd79320427cf5930f',
];
document.getElementById('tutorialBtn')?.addEventListener('click', () => {
  const url = TUTORIAL_URLS[Math.random() < 0.5 ? 0 : 1];
  window.open(url, '_blank', 'noopener,noreferrer');
});

// ---------- 右键菜单 ----------
canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  // ★ 用户要求 ⑦："画布的主体拖动改为右键拖动" —— 于是右键既要"拖动画布"又要"弹菜单"。
  //   区分办法：上一次右键拖动真的移动过（tools.js 记在 canvas.__lastPanMoved 上）就不弹菜单，
  //   只有"点一下、没移动"才算要菜单。阈值 6px 与拖拽判定一致。
  const panMoved = canvas.__lastPanMoved || 0;
  canvas.__lastPanMoved = 0;
  if (panMoved > 6) return;
  dock.toggle(false);
  const wp = cam.s2w(e.clientX, e.clientY);
  const hit = tools.hitTest(wp);
  if (hit) {
    // 已在多选里的对象：保留整个选区（否则"选多条线段 → 绑定为一个整体"无法操作）
    if (!st.selection.has(hit.ent.id)) st.selection = new Set([hit.ent.id]);
    S.emit(st, 'selection');
    menu.open(e.clientX, e.clientY, hit.ent);
  }
});

// ---------- ⑦ 设置（独立页面 settings.html）----------
// 画布内的旧设置卡已删除：连接视图与「显示所有参数」由设置页统一管理
// （applySettings 把 connView→st.connOn、labels→st.showParams 映射过来）。
// 这里只保留两个设置函数：键盘 Tab 与设置同步都要用。
function setConn(onOff) {
  st.connOn = onOff;
  S.emit(st);
}
function setParams(onOff) {
  st.showParams = onOff;
  S.emit(st);
}

// ---------- 键盘 ----------
window.addEventListener('keydown', (e) => {
  const typing = e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA';
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) S.redo(st); else S.undo(st);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); S.redo(st); return; }
  if (typing) return;
  // ⑦ 操作设置：可整体关闭快捷键（只关工具字母键；Ctrl+Z/Y 的撤销重做**始终可用**，对标 Word 的基本操作）
  if (!getSetting('shortcuts')) return;
  switch (e.key) {
    case 'Delete': case 'Backspace':
      if (st.selection.size) { S.removeEntities(st, st.selection); }
      break;
    case 'Escape':
      tools.cancelPending(); menu.close();
      st.selection.clear(); S.emit(st, 'selection');
      break;
    case 'Tab':
      e.preventDefault(); setConn(!st.connOn); break;
    case 'v': case 'V': tools.setTool('select'); break;
    case 'p': case 'P': tools.setTool('point'); break;
    case 'l': case 'L': tools.setTool('segment'); break;
    case 'c': case 'C': tools.setTool('circle'); break;
    case 'b': case 'B': tools.setTool('freehand'); break;
    case 'a': case 'A': tools.setTool('angle'); break;
    case 'm': case 'M': dock.toggle(); break;
    case 'f': case 'F': panel.setTab('fx'); break;
  }
});

// ---------- 验收清单（可勾选、进度本地留存）----------
const CL = [
  ['★ 本次修复 · 请重点验证', [
    '<b>修复1 网格</b>：空画布上纵向拖动 → 横竖网格线都跟着走；横轴（x 轴）连续平滑滑过，不再在格线之间整格跳动；刻度是整数（不再出现 3.2700…）',
    '<b>修复2a 自动组合</b>：线段工具按住拖三笔围成三角形 → 立刻提示「已自动组合为三角形」，三条线变成一个整体；拖顶点改形状，拖边或内部整体移动；画四笔矩形 → 四边形',
    '<b>修复2b "截"</b>：点工具点在<b>圆的边上</b> → 出现空心环的「线上点」（只能沿圆滑动）；再点第二个点 → 自动截出一段圆弧（提示出现）；拖那两个点，弧长跟着变',
    '<b>修复2b 更多</b>：点工具也可以点在三角形/线段的边上截点；点圆<b>内部</b>则是普通自由点；线上点的 <code>t</code> 参数可右键「关联…」绑到变量上，用滑杆驱动它绕圆转',
    '<b>修复2c 点的视觉</b>：自由点＝大号实心圆点（带纸色底垫与白描边，压在网格上也清晰）；线上点＝空心环；多边形顶点始终可见',
    '<b>修复3 圆的直径</b>：工具栏画的圆自带直径线段；抓直径可整体拖动圆，拖直径两端改半径；预设库已删除「圆 / 单位圆」（现在是正弦/余弦/抛物线/三角形/正方形）',
  ]],
  ['★ 本批：角度工具 / 参数显示 / 菜单收拢 / 窗口化', [
    '<b>① 角度工具</b>（工具栏第 8 个图标，快捷键 A）：从<b>一条线拖到另一条线</b>（线段 / 圆的直径 / 切线 / 割线都算"线"）→ 在交点处量出夹角。它是个<b>实体</b>：属性页里「夹角°」可以关联给变量（B 线会绕交点转起来），`j1.deg` 也能写进别的表达式',
    '<b>② 派生量现在能解绑了</b>：属性页会列出「角度/长度/直径/面积/周长」这些<b>可写</b>参数（带"可写"小标签），已关联的显示 ← 表达式 + ✕ 解除关联；未关联的显示"未关联（可右键关联）"',
    '<b>② 绑了长度也能正常拖</b>：拖动时不再被"以中点为锚重铺两端"，只有你抓住的那一端跟手；变量只是"看着它变长了多少"（松手后不会跳）',
    '<b>③ 右键菜单收拢</b>：顶层只剩几项，「约束…」「观察…」「微积分…」都收成子菜单，<b>鼠标悬停在旁边展开</b>（靠右缘时自动向左展）',
    '<b>④ 参数默认显示</b>：线段长度与角度、圆半径、多边形面积、弧长、圆上动点的角度…直接标在图上（正下方设置卡可关）',
    '<b>④ 相交即显示角度</b>：任意两条线相交处，<b>鼠标移过去</b>才浮现角度与"点击变成实体"；点一下它才成为实体（不点就不占模型）',
    '<b>④ 布局</b>：变量与观察器搬到<b>右下角独立窗口</b>；右侧面板只剩属性，<b>没有选中实体时整块缩回</b>',
    '<b>⑤ 截出来的段是独立实体</b>：从正弦/抛物线/函数图/圆/线段上截一段，得到的是<b>独立图形</b>（按来源命名：正弦段 / 抛物线段 / 弧段 / 线段…），直接拖是整体搬走、不再改姿态</b>',
    '<b>⑥ 水平/竖直约束变稳</b>：修掉了"被拖端点没被钉住"的根因（此前求解器把修正平摊到两端，所以抓一端却反向乱跑、最后歪掉）；现在水平/竖直走解析优先，<b>快速拖拽也只动另一端、线始终水平</b>',
    '<b>⑦ 下方设置卡</b>：正下方中间（不与右下变量区重叠）——「显示所有参数」（默认开）与「连接视图」（原来的中部开关搬进来了，Tab 仍可用）',
    '<b>⑧ 卡片窗口化</b>：属性面板 / 变量窗口 / 设置卡 / ƒx 函数面板 / 预设抽屉 / 验收清单都能<b>拖标题条搬走</b>、点 <b>—</b> 最小化（左侧工具栏与提示气泡不动）',
    '<b>⑨ 双击接点一键绑定</b>：一个点正好落在两条线的交点处时，<b>双击那里</b>就会把这个点绑到交点上（自由点绑 x、y；线上点只绑一条 t）——之后拖任一条线，点都跟着交点走',
  ]],
  ['★ 上批：剧本三/四复刻补齐', [
    '<b>线段角度可关联</b>：右键线段 →「关联…」→ 第一步会多出标着「可写」的<b>角度°</b>与<b>长度</b>（以及圆的<b>直径 2r</b>、多边形的<b>面积/周长</b>）。关联后由表达式驱动它：绑角度 → 线段绕中点旋转；绑长度/面积/周长 → 绕中点或重心缩放',
    '<b>来源多了一个「实体参数」页签</b>：选另一个实体 → 选它的参数（含派生量）→ 自动拼成 <code>s1.angle</code> 这样的式子。所以「让这条线平行于那条线」＝把 A 的角度关联到 B 的角度',
    '<b>能拧回去</b>：把 <code>角度 ← a/9</code> 关联好之后，直接拧线段的端点 → 上游变量 a 自己跟着变（解析反解，剧本二第 4 步）；超出滑杆范围会停在端点（第 5 步）',
    '<b>表达式观察器</b>：变量页新增「＋ 观察器」——输入任意表达式（如 <code>m割 − m切</code>）建一个只读仪表。它和普通观察器一样能被别的表达式引用（剧本三第 8 步）',
    '<b>变量 ▶ 自动动画</b>：每个变量卡左上角多了 ▶，点开后在 min↔max 之间往返（周期可设，默认 4 秒）。欧拉之环的 θ 一转，圆上动点、两条波上的点与参考线全部同步呼吸（剧本四第 5 步）',
    '<b>约束参照说清楚了</b>：只选一条线段时是「水平于世界坐标系 / 竖直于世界坐标系」；选区里还有另一条线时是「平行于「L2」/ 垂直于「L2」」——两类都在，标签里写明参照是谁',
    '<b>剧本三/四已可完整复刻</b>：自动化核验真实跑通了剧本三 1–9 步（含「差」从 0.47 缩到 4.2e-5）与剧本四 1–5 步（θ 自动转动、三个点与参考线同时移动）',
  ]],
  ['★ P8–P10 新能力', [
    '<b>P8 预设库扩充</b>：预设抽屉现有 11 项。其中「圆-正弦联动」「角度·半径」「抛物线焦点·准线」是<b>预织好的网</b>——一次放下多个实体 + 绑定，打开左下「连接视图」就能看到内部的线，拖 θ 滑杆或改抛物线开口 a，整张网一起动（可拆解学习）；另有直角三角形、黄金矩形、阻尼振荡',
    '<b>P9 约束系统</b>：选中两个对象 → 右键 →「添加约束」（重合 / 中点 / 平行 / 垂直 / 等长 / 相切 / 水平 / 竖直）。加好后<b>拖动任一方都会自动维持关系</b>；约束满足时画布上会出现紫色小徽章，不满足则变橙色。属性面板里可逐条删除',
    '<b>P9 求解偏好</b>：尽量只移动"小对象"——把点约束到线段中点时，只会移动那个点，线段不动',
    '<b>P10 切线</b>：点工具在正弦/抛物线/函数图上截一个点 → 右键该点 →「作切线」。它的「斜率 m」就是该点导数，可右键加进变量面板当仪表',
    '<b>P10 割线 / 导函数 / 积分区域</b>：右键曲线上另一个点可「连成割线」（差商，把两点拖近看它贴上切线）；右键曲线本身可「生成导函数曲线」和「添加积分区域（黎曼和）」，后者的 n 是可拖滑杆，还有「近似值 / 精确值 / 误差」三个派生量',
    '<b>P10 观察器</b>：右键任意图形的派生量 →「👁 观察」→ 变量面板出现只读仪表，实时显示该量；<b>它的名字还能写进表达式</b>，用它驱动别的图形',
  ]],
  ['★ P7 反向求解', [
    '<b>拖图形 → 变量跟着动</b>：建一个变量 a，把正弦波的「中心 x」关联到 a，再拖正弦波左右移动 → 变量 a 的滑杆自己跟着动；若「波长」也关联到 a，两处会同时联动',
    '<b>解析反解</b>：像 <code>a</code>、<code>a/2+1</code>、<code>9a</code>、<code>-3k+10</code>、<code>c1.r*a</code> 这类线性关系都能精确解回去',
    '<b>数值反解</b>：非线性（如 <code>sin(a)*5+6</code>）会用牛顿迭代解，并且挑"离当前值最近"的解，避免跳分支',
    '<b>弹簧回弹</b>：上游不止一个（如 <code>a+b</code>）或确实无解时，图形会跟着指针被"拉开"，松手弹回，并提示这个参数正由谁驱动',
    '<b>变量范围</b>：反解出的值超出滑杆 min/max 时会被钳制在端点上',
  ]],
  ['☆ 上批改动（采样/交互/改名/工具/函数面板）', [
    '<b>① 曲线采样</b>：缩放画布观察正弦波——小到一定程度之前都是平滑的正弦；再缩下去会变成"包络带"（正确表现高频曲线，而不是锯齿噪声）。截下来的一段不再是"97 个点的折线"：解绑后仍是<b>解析曲线</b>（正弦带定义域、圆弧变自由圆弧），任意缩放都不失真',
    '<b>② 自由绘制</b>：按画笔工具按住拖动时<b>边画边显示轨迹</b>；松开才落成实体',
    '<b>③ 改名</b>：选中任意图形 → 属性面板标题右侧的名字输入框，改成你喜欢的名字（点、线、面都行）。表达式里对它的引用会同步更新；重名/非法名会被温柔拒绝',
    '<b>④ 工具状态</b>：打开预设库时其它工具自动停用（高亮移到「预设」），此时画布拖动不会误画；<b>每画完一个图形自动回到鼠标模式</b>。注意：连续画多条线段（拼三角形）现在需要每笔重新点一次线段工具——如果你想要"连续绘制"，说一声我加个锁定按钮',
    '<b>⑤ 函数创作器</b>：已挪到<b>左下角</b>，点工具栏 ƒx 弹出，输入表达式生成后自动收起并回到鼠标模式',
  ]],
  ['★ 上次改动 · 请重点验证', [
    '<b>① 全部改为拖动式</b>：线段＝按住拖出长度后松开；圆＝按住圆心拖出半径后松开（拖动时实时显示长度/半径）。几乎没拖动（<4px）不会生成退化图形。选择工具仍是原来的用法',
    '<b>② 预设抽屉会自己收回</b>：打开预设后点任意别的工具 / 在画布上点一下 / 右键，抽屉都会自动收起',
    '<b>③ 多边形能整体拖动</b>：抓三角形的<b>边或内部</b>拖动＝整体平移（顶点数、面积都不变）；拖顶点仍只动那一个点。预设里的三角形同理',
    '<b>④ 解绑 / 绑定</b>：右键多边形 →「解绑（拆成 N 条线段）」；框选多条线段 → 右键 →「绑定为一个整体」（没围成闭环会给人话提示）。属性面板里也有对应按钮',
    '<b>④ 线上点的绕行开关</b>：多边形边上的点默认<b>只能在它所属的那条边上滑动</b>；右键它 →「允许绕到其它边」打开后即可滑到别的边（属性面板也有开关）。默认不询问',
    '<b>⑤ 曲线也能"裁"</b>：点工具在正弦波/抛物线/函数图上点两个点 → 同样截出一段（选项里也能调 t）；右键这段 →「解绑」即可把它拖出来变成独立曲线。圆上裁出的是圆弧，线段上裁出的是线段',
  ]],
  ['P1 · 无限画布', [
    '空格+拖动（或鼠标中键）平移画布；滚轮以指针为锚点缩放（1%–5000%）',
    '网格随缩放自适应密度（1/2/5 进制），原点与坐标轴有强调',
    '性能：以 <code>?perf=1</code> 打开 → 自动生成 1000 条随机线段，右下角显示 FPS，平移缩放应 ≥55',
  ]],
  ['P2 · 基础绘制', [
    '左侧工具栏：点（单击）/ 线段（按住拖出）/ 圆（按住拖出半径）/ 画笔（按住画）——除选择工具外全部是拖动式',
    '选择工具：单击选中（蓝色光晕）、空白处框选、<code>Delete</code> 删除',
    '<code>Ctrl+Z</code> 撤销 / <code>Ctrl+Shift+Z</code> 重做（含删除、拖动、自动组合与解绑/绑定）',
    '绘制时靠近网格交点或已有端点/圆心会出现紫色吸附圈（磁性）',
  ]],
  ['P3 · 参数系统', [
    '选中一个圆 → 右侧「属性」页显示 圆心x/圆心y/半径r，直接键入数值生效',
    '拖圆的边缘/直径两端改半径、拖圆心或直径移动；拖线段端点改形状、拖线段本体平移',
    '属性页下方显示派生量（直径/面积/周长、多边形面积周长、圆弧弧长与圆心角、裁切段长度）',
  ]],
  ['P4 · 变量与滑杆', [
    '「变量」页 ＋ 新建变量 → 拖滑杆 / 直接输值 / 改 min/max',
    '变量卡片实时显示当前值（等宽数字），滑杆受 min/max 钳制',
  ]],
  ['P5 · 绑定引擎（魔法时刻 ✦）', [
    '预设库拖出「正弦波」；变量页新建 a，输值 9',
    '右键正弦波 →「关联…」→ 选「波长 λ」→ 选变量 a → 拖 a 的滑杆：波形实时伸缩',
    '点底部「连接视图」（或 Tab）：看到从变量卡到正弦波的发光丝线在流动',
    '环检测：先建 p1 并让 p1.x ← 正弦波.A，再让 正弦波.A ← p1.x，第二步被温柔拒绝',
  ]],
  ['P6 · 函数生成器 + 预设', [
    '「ƒx」页输入 <code>2x+3=y</code> 回车 → 画布出现一条斜线',
    '输入 <code>y=a*x+b</code> → 出现「为 b 创建滑杆」芯片，点它表达式不丢失；生成后曲线随滑杆变化',
    '输入 <code>x^2+y^2=25</code> → 得到"隐函数敬请期待"的温柔提示（不弹窗不清空）',
    '预设库五件套：正弦/余弦/抛物线/三角形/正方形，拖到落点即用',
  ]],
];
const CL_KEY = 'interweaver.verify.v1';
const savedCL = (() => { try { return JSON.parse(localStorage.getItem(CL_KEY) || '{}'); } catch { return {}; } })();
let clTotal = 0, clDone = 0;

document.getElementById('clBody').innerHTML = CL.map(([h, items], gi) =>
  `<h5>${h}</h5><ul>${items.map((it, ii) => {
    clTotal++;
    const id = `p${gi + 1}-${ii}`;
    const checked = savedCL[id] ? 'checked' : '';
    if (savedCL[id]) clDone++;
    return `<li><label class="clItem"><input type="checkbox" data-cl="${id}" ${checked}><span>${it}</span></label></li>`;
  }).join('')}</ul>`).join('') +
  `<div class="clProgress" id="clProgress"></div>
   <div class="clHint">勾选状态保存在本地浏览器里。验收完毕后请把结果告诉我。</div>`;

function refreshProgress() {
  document.getElementById('clProgress').textContent = `手动验收进度：${clDone} / ${clTotal}`;
}
refreshProgress();
document.getElementById('clBody').addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-cl]');
  if (!cb) return;
  const store = (() => { try { return JSON.parse(localStorage.getItem(CL_KEY) || '{}'); } catch { return {}; } })();
  if (cb.checked) { store[cb.dataset.cl] = 1; clDone++; } else { delete store[cb.dataset.cl]; clDone--; }
  localStorage.setItem(CL_KEY, JSON.stringify(store));
  refreshProgress();
});

const checklist = document.getElementById('checklist');
document.getElementById('helpBtn').addEventListener('click', () => { checklist.hidden = !checklist.hidden; });
document.getElementById('clClose').addEventListener('click', () => { checklist.hidden = true; });
if (new URLSearchParams(location.search).has('checklist')) checklist.hidden = false;

function wireWindows() {
  makeWindows([
    document.getElementById('panel'),
    document.getElementById('varWin'),
    document.getElementById('opPop'),   // ⑥ 左上角操作弹窗（S5b 新增，此前漏登记）
    document.getElementById('fxDock'),
    document.getElementById('presetDock'),
    document.getElementById('checklist'),
  ]);
}

// ---------- ④⑧ 变量窗口（右下角）+ 卡片窗口化 ----------
// 变量与观察器的卡片从右侧面板搬进独立窗口；右侧面板现在只剩属性。
const varWin = document.getElementById('varWin');
const varWinBody = document.getElementById('varWinBody');
function renderVarWindow() {
  if (!varWinBody) return;
  varWinBody.innerHTML = panel.varsHTML();
  panel.bindVars(varWinBody);
}
// 变量/观察器集合变化（增删改名）时才重建变量窗口；数值变化由 tickValues 就地更新，
// 否则拖动滑杆时会把正在拖的 DOM 重建掉。
S.on(st, (kind) => {
  if (kind === 'structure') {
    renderVarWindow();
    if (st.variables.size || st.probes.size) varWin.hidden = false;
  }
});
renderVarWindow();
if ((st.variables.size || st.probes.size) && varWin) varWin.hidden = false;

wireWindows();

// ---------- 性能模式（P1 验收）----------
if (PERF) {
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 1000; i++) {
    const x = rnd() * 80 - 40, y = rnd() * 60 - 30;
    S.addEntity(st, 'segment', { x1: x, y1: y, x2: x + rnd() * 6 - 3, y2: y + rnd() * 6 - 3 }, {}, true);
  }
  st.selection.clear();
  document.getElementById('fpsLabel').hidden = false;
}

// ---------- RAF 主循环 ----------
const zoomLabel = document.getElementById('zoomLabel');
const fpsLabel = document.getElementById('fpsLabel');
let lastT = performance.now(), fpsEma = 60, lastZoomText = '';
window.__IW.getFps = () => fpsEma;
window.__IW.perfMode = PERF;

let lastFrameKey = '';   // ★ 脏了才画用的帧键（2026-10-23）
let pointerHeld = false; // ★ 2026-11-09：指针按住期间强制每帧重绘（拖动/框选不发 emit）
canvas.addEventListener('pointerdown', () => { pointerHeld = true; }, true);
window.addEventListener('pointerup', () => { pointerHeld = false; }, true);
window.addEventListener('pointercancel', () => { pointerHeld = false; }, true);
window.addEventListener('blur', () => { pointerHeld = false; }, true);
let toolFrameTick = 0;   // ★ 非 select 工具（画笔/放波…）时每帧重画 ✓（拖动预览不 emit ✗）

// ★ 用户报告（2026-11-16）：关联视图的虚线默认不动，只有操作相关对象（帧键变化）时才动。
//   根因：drawThread 的相位来自 performance.now()（render.js），属于**持续动画**；
//   但帧键只覆盖了「变量动画 / 观测器」两类，静置零重绘 → 相位被冻结。
//   整帧 60fps 太贵（issue #10 专门优化过静置零重绘），所以给连接动画一个 ≈15fps 的帧刻度：
//   丝线每秒走 26px，15fps 下每帧 1.7px，观感仍是连续流动；connView 关闭且无闪烁时仍然零重绘。
const CONN_ANIM_STEP_MS = 66;
const frameStats = { draws: 0 };   // 验收用：真正执行 drawFrame 的次数
window.__IW.frameStats = frameStats;
function frame(t) {
  const dt = t - lastT; lastT = t;
  if (dt > 0) fpsEma = fpsEma * 0.95 + (1000 / dt) * 0.05;
  syncCanvasResolution();

  // 变量自动动画（▶）：在 min↔max 间往返，直接推进不走撤销栈
  S.tickAnimations(st, Math.min(dt, 100));
  // ★ 2026-10-23（用户："预设库的波改振幅后静置 2 分钟内存涨到 1G"）
  //   根因：这里原来**每帧无条件全量重绘** ✗ —— 60fps × N 条曲线 × 2801 段
  //   → 每帧 native 重新栅格化 → 分配持续高涨（GC 前堆冲到几百 MB ✓ = 你看到的 1G ✓）
  //   现在改为"**脏了才画**"：S.emit/tickAnimations 置脏 ✓，或相机/悬停/选择/工具变化 ✓
  //   静置时**零重绘、零分配** ✓
  {
    // ★ 观测器（probe）会画"轨迹"，轨迹随帧增长 ✓ → 有观测器时必须每帧重绘 ✓（E2E 实测过 ✓）
    const animActive = !!(st.variables && [...st.variables.values()].some((v) => v && v.anim));
    const probeActive = !!(st.probes && st.probes.size > 0);
    const camKey = cam.x + ',' + cam.y + ',' + cam.z + ',' + canvas.width + ',' + canvas.height;
    // ★ 2026-11-09 修复（用户反馈：拖动实体原地不动、松手才瞬移；框选范围不再变大）：
    //   拖动/框选走的是 pointermove 直接改 params / st.boxSelect，不发 emit
    //   → 帧键不变 → 「脏了才画」跳过重绘 → 画面冻结、松手才补一帧
    //   修法：① st.hover 其实是 id 字符串（原来当对象写 st.hover.entId，恒为 undefined）
    //        ② 帧键加入 st.boxSelect 与指针按住状态：按住期间每帧重绘（覆盖拖拽/框选/平移）
const hoverKey = st.hover ? String(st.hover) : '-';   // st.hover 是 id 字符串 ✓
    const boxKey = st.boxSelect ? [st.boxSelect.x0, st.boxSelect.y0, st.boxSelect.x1, st.boxSelect.y1].join(',') : '-';
    const flagsKey = [st.showParams, st.showGrid, st.showTicks, st.showControlPoints, st.labelsOn, st.connOn].join(',');
    // 连接虚线是否"有一个正在播放的动画"：连接视图开着（或刚建绑定后的 3s 闪烁期）且确实存在丝线
    const connActive = (st.connOn || performance.now() < (st.connFlashUntil || 0)) && st.bindings.size > 0;
    const connTick = connActive ? Math.floor(t / CONN_ANIM_STEP_MS) : '';
    const frameKey = String(st.version || 0) + '|' + camKey + '|' + hoverKey + '|' + st.selection.size + '|' + st.tool + '|' + flagsKey + '|' + boxKey + '|' + (pointerHeld ? 'P' + (toolFrameTick++) : '') + '|' + (st.tool !== 'select' ? 'T' + (toolFrameTick++) : '') + '|' + (animActive ? 1 : 0) + (probeActive ? 1 : 0) + '|' + connTick;
    if (frameKey !== lastFrameKey) {
      lastFrameKey = frameKey;
      // 求值也只在脏的时候做 ✓（每帧重算 = 持续分配 = 内存涨 ✓）
      // ★ issue #10 剖析（2026-11-09）：最小缩放下 57% 的 CPU 花在 ensureEvaluated ✗；
      //   帧键含相机 → 平移时也会重算整个场景（30 波约 37ms/帧 ✗）；求值只取决于实体参数/绑定，与相机无关 ✓
      if (st.dirty) S.ensureEvaluated(st);
      frameStats.draws++;
      drawFrame(g, st, cam, canvas, {
        toolPreview: tools.drawToolPreview,
        varCardAnchor: panel.varCardAnchor,
      });
      panel.tickValues();
      st.dirty = false;
    }
  }

  const zt = Math.round(cam.z / 40 * 100) + '%';
  if (zt !== lastZoomText) { zoomLabel.textContent = zt; lastZoomText = zt; }
  if (PERF) fpsLabel.textContent = fpsEma.toFixed(0) + ' fps · ' + st.entities.size + ' 实体';

  // 成就运行时：自己内部节流（200ms），出错也只记日志、绝不影响画布
  // 成就编译放在**空闲时段**执行：绝不占用绘制帧（1000 实体场景下单次编译可达上百毫秒）。
  const achRes = null;
  if (!achScheduled && t >= busyUntil && t - lastAchAt > achGap()) {
    achScheduled = true;
    scheduleIdle(() => {
      achScheduled = false;
      lastAchAt = performance.now();
      const res = ach.step(st, performance.now(), {});
      // 成就音效：交织用五度双音（更盛），独石用明亮钟音 —— 每次新点亮只响一次。
      if (res && res.newly && res.newly.length) playSfx(res.newly.some((a) => a.cls === 'weave') ? 'achWeave' : 'achSolo');
      if (res && res.newly.length) {
        const pats = new Map(ALL_PATTERNS.map((p2) => [p2.id, p2]));
        for (const a of res.newly) {
          const p2 = pats.get(a.id);
          const requiresTitles = (p2?.requires || []).map((rid) => pats.get(rid)?.title || rid);
          achUI.push({ ...a, requiresTitles, starIndex: ach.net.nodes.size });
        }
        window.__IW.lastAchievements = res.newly;
        // T7：若开启了"记录解锁画面"，给每条新达成的成就附一张当时的图（关闭时零开销）
        if (shotsEnabled()) {
          for (const a of res.newly) {
            const g = ach.tracker.granted.get(a.id);
            if (g && !g.shot) g.shot = captureShot(canvas, cam, null);
          }
        }
        ach.save();
      }
    });
  }
  if (achRes && achRes.newly.length) playSfx(achRes.newly.some((a) => a.cls === 'weave') ? 'achWeave' : 'achSolo');
  if (achRes && achRes.newly.length) {
    const pats = new Map(ALL_PATTERNS.map((p2) => [p2.id, p2]));
    for (const a of achRes.newly) {
      const p2 = pats.get(a.id);
      const requiresTitles = (p2?.requires || []).map((rid) => pats.get(rid)?.title || rid);
      achUI.push({ ...a, requiresTitles, starIndex: ach.net.nodes.size });
    }
    window.__IW.lastAchievements = achRes.newly;
  }
  if (achRes && achRes.grew) ach.save();

  requestAnimationFrame(frame);
}

// ---------- S2 顶部菜单栏（⑦）：文件 / 编辑 / 设置 ----------
// 说明：三个菜单都接**真实功能**（打开/保存复用既有场景管理；撤销/重做复用 state 的 undo/redo），不留占位按钮。
{
  const menubar = document.getElementById('menubar');
  // ⑦ 当前文件名（保存/另存为用）与统一重画助手
  let currentName = '未命名场景';
  const redrawAll = () => {
    drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor });
    panel.tickValues();
  };
  // ⑦ 让设置真正驱动工作台（外观/通用）：启动时套用，并在设置变更时立即套用。
  //    设置页是独立文档 → 它的写入由 bindStorageSync 通过 storage 事件送到这里。
  const applySettings = () => {
    st.showGrid = getSetting('grid');    st.showTicks = getSetting('ticks');
    st.showParams = getSetting('labels');
    // ★ 修 bug（用户报告："设置里『连接视图』勾选后没有连接视图"）：
    //   渲染侧读的是 **st.connOn**（render.js: `if (st.connOn || …) drawConnections(...)`），
    //   而这里原先写的是 `st.connView` —— 一个**没有任何人读**的字段 ✗。
    //   所以那个开关一直是在"写进空气"。（上一行的注释本来就写着要把 connView 映射成 connOn，是代码没照做。）
    // ★ 用户本轮要求："深色/浅色按钮……作为用户数据的一部分存储"。
    //   主题本身存在 theme.js 的 interweaver.theme（三处页面共用的唯一事实来源）；
    //   这里在启动时把它**镜像进设置库**（settings.js 的 interweaver.settings.v1），
    //   于是"显示模式"和其它设置一起成为用户数据的一部分（导出/备份/迁移都带着它）。
    try { if (getSetting('themeMode') !== currentMode()) setSetting('themeMode', currentMode()); } catch { /* 忽略 */ }
    st.connOn = getSetting('connView');
    // 成就瞬间画面：设置页的 achShot 直接驱动**既有的**成就截图机制（achievements/shot.js），
    // 不再维护第二套实现（此前我在 S10 新建过 achShot.js，属于重复，已删除）。
    setShotsEnabled(getSetting('achShot'));
    // ★ 修 bug（用户报告："设置页的『音效』开关是死的"）：
    //   本文件从很早以前就 `import { setSfxEnabled }`，却**从来没有调用过** ✗ ——
    //   780 行那句注释还写着"见 applySettings 的 sfx 映射"，而这里根本没有那一行，
    //   属于"注释与事实相反"。补上这一行，设置页的「音效」才真的能驱动 sfx.js。
    setSfxEnabled(getSetting('sfx'));
  };
  applySettings();
  onSettingChange((key) => {
    // 'sfx' 必须在这里：否则在设置页勾掉音效要等下次启动才生效（applySettings 不会被触发）。
    if (key === 'grid' || key === 'ticks' || key === 'labels' || key === 'connView' || key === 'sfx') { applySettings(); redrawAll(); }
  });
  bindStorageSync();

  if (menubar) {
    const closeAll = () => { for (const m of menubar.querySelectorAll('.mbMenu')) m.classList.remove('open'); };
    for (const menu of menubar.querySelectorAll('.mbMenu')) {
      menu.querySelector('.mbTop')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = menu.classList.contains('open');
        closeAll();
        if (menu.dataset.menu === 'settings') {
          // ⑦ 设置是**独立页面**（与成就页同一模式：真实导航，不在同一文档上叠加）
          window.location.href = './settings.html';
          return;
        }
        if (!isOpen) menu.classList.add('open');
      });
    }
    menubar.addEventListener('click', async (e) => {   // async：文件菜单里的"新建/另存为/云端"要 await 自研弹窗
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      closeAll();
      if (act === 'file:new') {
        // 原生 confirm 的语义一一对应：主按钮 true / 取消·Esc false（dialog.js 的 cancelValue）
        if (!await dialogConfirm({ title: '新建场景', body: '当前画布会被清空（草稿也会清除）。', danger: true })) return;
        newScene(st, S, cam);
      // ★ 用户要求（2026-10-20）：新建**重置缓存** ✓ 否则全局采样缓存会跨场景残留 ✗（实测新建后仍卡 ✓）
      clearCurveCache();
        currentName = '未命名场景';
        redrawAll();
        hint('✦ 已新建空白场景');
      } else if (act === 'file:open') {
        pickSceneFile(st, S, cam).then((r) => {
          if (!r.ok) { hint('⚠ 打开失败：' + r.error); return; }
          currentName = r.name || '未命名场景';
          redrawAll();
          hint('✦ 已打开「' + currentName + '」');
        });
      } else if (act === 'file:save') {
        const r = downloadScene(st, cam, currentName);
        saveDraft(st, cam, currentName);
        hint('✦ 已保存 ' + r.filename + '（' + Math.round(r.bytes / 1024) + ' KB）');
      } else if (act === 'file:saveas') {
        const nm = await dialogPrompt({ title: '另存为', label: '文件名', value: currentName, placeholder: '未命名场景', body: '扩展名自动加 ' + FILE_EXT });
        if (nm === null) return;
        currentName = nm.trim() || '未命名场景';
        const r = downloadScene(st, cam, currentName);
        saveDraft(st, cam, currentName);
        hint('✦ 已另存为 ' + r.filename);
      } else if (act === 'file:cloud-save') {
        // 云端存储（保存到账号）。**没登录 / 后端不可用（离线或加载中）→ 直接去登录页**（见 cloudNeedsLogin）：
        // 不假装成功、不退回本地、也不在画布上就地说明。
        // 懒加载 api/appMode：避免在启动路径上多引入模块（这两个动作是低频的）。
        Promise.all([import('./api.js'), import('./appMode.js')]).then(async ([api, mode]) => {
          if (cloudNeedsLogin(mode)) return;
          const nm = await dialogPrompt({ title: '保存到云端', label: '名称', value: currentName });
          if (nm === null) return;
          currentName = nm.trim() || '未命名场景';
          api.createScene({ name: currentName, data: { sceneJson: sceneToText(st, currentName, cam), thumb: null } })
            .then((r) => { saveDraft(st, cam, currentName); hint('✦ 已保存到账号：' + currentName + '（云端 id ' + r.id + '）'); })
            .catch((e) => hint('⚠ 云端存储失败：' + ((e && e.error) || e) + '（' + ((e && e.code) || '?') + '）' + (e && e.hint ? ' · ' + e.hint : '')));
        });
      } else if (act === 'file:cloud-open') {
        // 从云端打开：列出账号里的场景 → 按序号取回（弹窗一律走项目统一的自研模块 src/dialog.js，不再用原生 prompt）
        Promise.all([import('./api.js'), import('./appMode.js')]).then(([api, mode]) => {
          // 与「云端存储」同一条规则（cloudNeedsLogin）：没登录 / 后端不可用 → 直接去登录页，不弹提示。
          if (cloudNeedsLogin(mode)) return;
          api.listScenes().then(async (r) => {
            const rows = (r && r.scenes) || [];
            if (!rows.length) { hint('· 账号里还没有云端场景（用「文件 → 云端存储」保存一个）'); return; }
            const list = rows.map((s, i) => (i + 1) + '. ' + s.name).join('\n');
            // 多行清单放 detail（等宽、可滚动），输入框只留序号 —— 与原 prompt 的"\n + 清单"等价
            const sel = await dialogPrompt({ title: '从云端打开', label: '序号', value: '1', detail: list });
            if (sel === null) return;
            const idx = Math.max(1, Math.min(rows.length, parseInt(sel, 10) || 1)) - 1;
            const meta = rows[idx];
            api.getScene(meta.id).then((d) => {
              const text = (d && d.doc && d.doc.data && d.doc.data.sceneJson) || '';
              const res = deserializeScene(st, S, text, cam);   // 签名是 (st, S, text, cam) —— 参数顺序错过一次
              if (res && res.ok === false) { hint('⚠ 云端场景读取失败：' + res.error); return; }
              currentName = meta.name || '未命名场景';
              redrawAll();
              hint('✦ 已从账号打开「' + currentName + '」');
            }).catch((e) => hint('⚠ 从云端打开失败：' + ((e && e.error) || e) + '（' + ((e && e.code) || '?') + '）'));
          }).catch((e) => hint('⚠ 读取云端列表失败：' + ((e && e.error) || e) + '（' + ((e && e.code) || '?') + '）'));
        });
      }
      else if (act === 'edit:undo') { S.undo(st); drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor }); panel.tickValues(); }
      else if (act === 'edit:redo') { S.redo(st); drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor }); panel.tickValues(); }
    });
    // ★ issue #5（用户报告）：「导航栏的文件、编辑这两项鼠标悬停时出现选项，但是点不了 ——
    //   鼠标需要在母选项上点一下后子选项卡才能固定并选择」；要求「悬停状态子选项卡就固定，可点击」。
    //   实测根因（几何 + 状态双证据 ✓）：
    //     · 下拉只由 **CSS** 的 `.mbMenu:hover .mbDrop` 显示 ✓ 而 JS 的 `.open` 类**没有**同步 ✗
    //       → 悬停时界面"看起来开着"✓ 但状态机里它是关的 ✗
    //     · 母项底边 y=35、下拉顶边 y=41 → 中间有 **6px 空隙** ✗
    //       → 指针从母项移向下拉时必然穿过它 ✗ → `:hover` 断掉 ✗ → 下拉 display:none ✗
    //       → 于是"看得见、点不到"，只能先点母项把 `.open` 钉住 ✓（与用户描述逐一吻合 ✓）
    //   修法：**悬停即置 `.open`** ✓（与点击后的状态完全一致 ✓ = issue 要的"悬停即固定可点击" ✓）；
    //        指针**彻底离开 #menubar** 时才全部关闭 ✓
    //     ⚠️ 关键是"离开 #menubar"而不是"离开 .mbMenu"：那个 6px 空隙 y=38 仍在 #menubar 的高度（40px）内 ✓✓
    //        所以穿过空隙**不会**触发关闭 ✓ —— 这正是原地过不去的那个坎 ✓
    menubar.addEventListener('mouseover', (e) => {
      const m = e.target.closest('.mbMenu');
      if (!m || m.classList.contains('open')) return;
      for (const other of menubar.querySelectorAll('.mbMenu')) if (other !== m) other.classList.remove('open');
      m.classList.add('open');
    });
    menubar.addEventListener('mouseleave', () => closeAll());
    document.addEventListener('click', (e) => { if (!e.target.closest('#menubar')) closeAll(); });

    // ★ 画布动作流水（用户要求："画布内部动作也应该进监控"，且要含参数）。
    //   用一个**委托监听**覆盖全部入口，避免在每个工具/菜单分支里各写一遍（那会变成散落各处的上报）：
    //     · 工具切换 → tool:pick（带工具名）
    //     · 菜单动作 → menu:act（带 act 名，如 file:cloud-save）
    //   懒加载 telemetry：不改启动路径、不影响帧率；track() 本身只入队（同步返回）。
    const telTrack = (kind, data) => {
      import('./telemetry.js').then((m) => m.track(kind, data)).catch(() => { /* 上报绝不影响画布 */ });
    };
    document.addEventListener('click', (e) => {
      const toolBtn = e.target.closest && e.target.closest('#toolbar button[data-tool]');
      if (toolBtn) { telTrack('tool:pick', toolBtn.dataset.tool); return; }
      const actBtn = e.target.closest && e.target.closest('#menubar [data-act]');
      if (actBtn) telTrack('menu:act', actBtn.dataset.act);
    });
  }
}

// ---------- ⑦ 自动草稿：启动恢复 + 周期保存（防丢） ----------
{
  // ★ 一键清空（?reset=1）时**不恢复草稿** ✓ 否则刚清完又被恢复 ✗（用户"还是普通画布"的原因 ✓）
  const draft = __resetBoot ? null : readDraft();
  if (draft) {
    const r = deserializeScene(st, S, draft.text, cam);
    if (r.ok) {
      hint('✦ 已恢复上次的草稿「' + draft.name + '」；如需空白，用菜单 文件 → 新建');
      drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor });
      panel.tickValues();
      // ★ 修复（用户报告：草稿恢复了图形，但**变量没有**）：变量窗口只在收到 structure 事件时
      //   才重建（见上面的 S.on 监听），启动时那次调用发生在**恢复之前**（那时还没有变量）。
      //   恢复流程原来只重画了画布、没发事件，于是变量窗口一直是空的 —— 变量其实已经在
      //   st.variables 里（序列化本身没问题，已实测）。这里补发一次标准事件，走正常刷新路径。
      S.emit(st, 'structure');
      // ★ 旧场景迁移（用户 2026-10-23）：把存成"有限窗口"的旧拆解波改成无限长 ✓（幂等 ✓）
      const __migratedWaves = migrateWaveDomains(st);
      if (__migratedWaves > 0) hint('✦ 已把 ' + __migratedWaves + ' 条旧拆解波升级为"随画面无限长"（刷新即生效）');
    } else {
      hint('⚠ 草稿读到了但恢复失败：' + (r.error || '未知原因'));
    }
  } else {
    // ★ 用户报告过「打开设置回来画布空白、而且没有任何提示」：原来 readDraft 的三条失败路径
    //   全是静默 return null，用户完全无从判断。这里把原因说出来（草稿本身不动、不删）。
    const dg = __resetBoot ? null : readDraftDetailed();
    if (!dg) { /* 一键清空：跳过远端草稿检查 ✓ */ } else
    if (dg.hadDraft) hint('⚠ 上次的草稿读不出来：' + dg.why + '（草稿仍在本地存储里，未删除）');
  }
  let draftWarned = false;
  const autosave = () => {
    if (saveDraft(st, cam, '未命名场景')) { draftWarned = false; return; }
    if (!draftWarned) {   // 只在首次失败时提示，避免每 4 秒刷屏
      draftWarned = true;
      hint('⚠ 自动草稿保存失败：' + ((lastDraftStatus && lastDraftStatus.why) || '未知原因'));
    }
  };
  setInterval(autosave, 4000);
  window.addEventListener('beforeunload', autosave);
  // pagehide/visibilitychange 比 beforeunload 更可靠（某些导航下后者不会触发）
  window.addEventListener('pagehide', autosave);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') autosave(); });
}

// ★ 已删除：场景按钮（#sceneBtn）的事件处理。
//   用户要求"删除场景功能（和导入导出重了）"——「文件」菜单里的 新建/打开/保存/另存为 已经覆盖了它，
//   那个独立的场景列表是多余的第二个入口，连按钮一起删掉，不留死代码。

document.getElementById('achBtn')?.addEventListener('click', () => {
  if (document.getElementById('starMap')) return;
  // 用户要求：成就页与工作台是两个独立页面 → 直接跳转（不在同一 html 上叠加）
  const gate = isAllowed('achievements');
  if (gate.allowed) { window.location.href = './starmap.html'; return; }
  // ★ 入口不允许时（用户本轮要求：不再弹提示）：
  //   · 在线却仍被挡 = 未登录 → 直接去登录页；
  //   · 没联网（加载中 / 离线）= **服务状态**，不是"未登录" → 就地说明原因（离线语义按用户要求保持原样，
  //     且离线时的说明由验收链钉住：离线点成就必须说明"离线不开放"）。
  if (iwIsOnline()) goLogin();
  else { const h = document.getElementById('hint'); if (h) h.textContent = '✦ ' + gate.why; }
});

// 诊断钩子：单独跑一次绘制并返回耗时（毫秒）。
// 存在的理由：headless 下 rAF 会被节流到约 10Hz，用"帧率"测不出应用真实成本，
// 必须直接量单帧绘制耗时。注意必须放在 g/canvas/tools/panel 声明之后。
window.__IW.renderOnce = () => {
    // ★ 2026-11-01：renderOnce 的语义就是"立刻画一帧" ✓，但"脏了才画"会因帧键未变而跳过 ✗
    //   （visual-check 的 ±6px 标签底垫测试就是先改 showParams 再立刻读像素 → 读到上一帧 ✗）
    //   → 清帧键 = 强制重绘 ✓ 对产品无副作用 ✓
    lastFrameKey = '';
  const t0 = performance.now();
  drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor });
  return performance.now() - t0;
};

document.getElementById('themeBtn')?.addEventListener('click', () => {
  cycleTheme();
  // ★ 用户本轮要求："深色/浅色按钮……作为用户数据的一部分存储"。
  //   主题实际存在 theme.js 的 interweaver.theme；这里**同时写进设置库**（settings.js），
  //   于是它和其它设置一起被导出/备份，设置页里的"显示模式"也永远是当前真实值（两边不会再各说各话）。
  try { setSetting('themeMode', currentMode()); } catch { /* 设置库不可用时忽略 */ }
  drawFrame(g, st, cam, canvas, { toolPreview: tools.drawToolPreview, varCardAnchor: panel.varCardAnchor });
});

document.getElementById('audioBtn')?.addEventListener('click', () => { audio.toggle(); });
// 音效开关已移到设置页（settings.html 的「通用」分区）→ 见 applySettings 的 sfx 映射

// 默认开启：进入即试一次（失败不报错，只改按钮提示态）
try { audio.start(); } catch { /* 忽略：音频失败不影响画布 */ }

// 记录成就解锁画面：开关已统一到设置页的「其它 → 拍摄成就瞬间画面」（achShot），
// 这里不再往画布里注入复选框（旧设置卡已删除）。

resize();
S.ensureEvaluated(st);
panel.render();
requestAnimationFrame(frame);

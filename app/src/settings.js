// 设置存储（用户要求 ⑦：独立设置页 + 所有设置及时生效）
//
// 设计要点：
//   · **单一事实来源**：全部偏好键、默认值、读写与变更通知都在这里，设置页与工作台共用，
//     避免"页面写一个键、工作台读另一个键"这种分裂（本项目此前 theme / sfx 各自散落）。
//   · **跨页及时生效**：设置页是独立文档 → 写入 localStorage 后，工作台通过 storage 事件
//     立刻收到变更并应用（浏览器对其它文档的 localStorage 变更会派发 storage 事件）。
//   · **Node 安全**：没有 localStorage 时退化为内存存储（单元测试可直接断言，不依赖浏览器）。
//   · ★ **每个账号独立**（用户报告的 bug）：键名按当前账号命名空间化
//     （interweaver.u<id>.settings.v1；访客仍是 interweaver.settings.v1），
//     并把设置**同步到后端的 settings 文档**（开屏闸门本来就会读它 → 换设备/换浏览器也能取回）。
//     升级前留下的全局旧键由 userScope 判归属：只归一个账号，认领后旧键即被清掉，
//     所以"账号 2 看到账号 1 的设置"从根上不可能再发生。
//
// 分组与键（对应设置页的四个分区）：
//   general    常用：showParams 显示所有参数 / connView 连接视图 / sfx 音效
//   appearance 外观：themeMode 显示模式(dark|light|system) / grid 网格 / ticks 刻度 / labels 参数标签
//   operation  操作：snapGrid 网格吸附 / snapEndpoint 端点吸附 / snapAngle 角度吸附 / shortcuts 快捷键开关
//   other      其它：achShot 拍摄成就瞬间画面

import { scopedKey, currentUserId, onScopeChange, claimLegacy } from './userScope.js';
import { getToken, putDoc } from './api.js';

const NS = 'interweaver.settings.v1';   // **基准键**（真实键名由 scopedKey 按账号生成）

/** 每个键的元信息：分组、默认值、类型（用于设置页渲染与读写校验） */
export const SETTINGS_SCHEMA = [
  { group: 'general', key: 'showParams', label: '显示所有参数', type: 'bool', def: true },
  { group: 'general', key: 'connView', label: '连接视图（Tab）', type: 'bool', def: false },
  { group: 'general', key: 'sfx', label: '音效', type: 'bool', def: true },

  { group: 'appearance', key: 'themeMode', label: '显示模式', type: 'enum', def: 'light', options: ['light', 'dark', 'system'] },
  { group: 'appearance', key: 'grid', label: '显示网格', type: 'bool', def: true },
  { group: 'appearance', key: 'ticks', label: '显示刻度数字', type: 'bool', def: true },
  { group: 'appearance', key: 'labels', label: '显示参数标签', type: 'bool', def: true },

  { group: 'operation', key: 'snapGrid', label: '吸附到网格', type: 'bool', def: true },   // 默认 true：此前该行为恒开，改成 false 会静默改变手感
  { group: 'operation', key: 'snapEndpoint', label: '吸附到端点/交点', type: 'bool', def: true },
  { group: 'operation', key: 'snapAngle', label: '角度吸附（15°）', type: 'bool', def: false },
  { group: 'operation', key: 'shortcuts', label: '启用快捷键', type: 'bool', def: true },
  // ★ issue #11「工具轮盘」：工具形态（默认轮盘）/ 轮盘主色 / 轮盘半径 / 每个扇区放哪个工具
  { group: 'operation', key: 'toolMode', label: '工具形式', type: 'enum', def: 'wheel', options: ['wheel', 'bar'] },
  { group: 'operation', key: 'wheelAccent', label: '轮盘高亮色', type: 'color', def: '#A78BFA' },
  { group: 'operation', key: 'wheelRadius', label: '轮盘半径（px）', type: 'number', def: 150 },
  { group: 'operation', key: 'wheelLayout', label: '轮盘工具位置', type: 'slotmap', def: '' },
  // ⑦ 自定义右键菜单：分组开关（默认全开 = 保持现有行为；关掉即从右键菜单里移除该组）
  { group: 'operation', key: 'menuCalculus', label: '右键菜单：微积分', type: 'bool', def: true },
  { group: 'operation', key: 'menuProbe', label: '右键菜单：观察（观察器）', type: 'bool', def: true },
  { group: 'operation', key: 'menuCoordsys', label: '右键菜单：坐标系（含互连）', type: 'bool', def: true },
  { group: 'operation', key: 'menuConstraint', label: '右键菜单：约束', type: 'bool', def: true },

  { group: 'other', key: 'achShot', label: '拍摄成就瞬间画面', type: 'bool', def: true },
];

export const GROUPS = [
  { id: 'general', label: '通用' },
  { id: 'appearance', label: '外观' },
  { id: 'operation', label: '操作' },
  { id: 'other', label: '其它' },
];

const DEFAULTS = (() => {
  const o = {};
  for (const s of SETTINGS_SCHEMA) o[s.key] = s.def;
  return o;
})();

/** 内存回退（Node / 隐私模式）：没有 localStorage 时也能读写与通知 */
const memory = { ...DEFAULTS };
const listeners = new Set();
let useMemory = false;

function ls() {
  if (useMemory) return null;
  try {
    if (typeof localStorage === 'undefined') { useMemory = true; return null; }
    return localStorage;
  } catch { useMemory = true; return null; }
}

/** 当前账号的键名（访客 = 旧的全局键） */
function storageKey() { return scopedKey(NS); }

// ★ 账号切换：把本机还没归属的旧设置判给该账号（复制到它的命名空间），然后换键重读并通知界面。
//   场景：升级前就登录着的账号 —— 页面按旧全局键读到了自己的设置，随 /auth/me 回来后要搬到新命名空间，
//   否则这份数据会被"当成访客的"留在全局键里（那正是账号 2 能看到账号 1 设置的原因）。
let scopeId = currentUserId();
onScopeChange(({ to }) => {
  scopeId = to;
  try { claimLegacy(to); } catch { /* 归属失败不影响读写 */ }
  const all = readAllRaw();
  for (const s of SETTINGS_SCHEMA) for (const cb of listeners) { try { cb(s.key, all[s.key]); } catch { /* 忽略 */ } }
});
function syncScope() {
  const id = currentUserId();
  if (id === scopeId) return;
  scopeId = id;
  try { claimLegacy(id); } catch { /* 忽略 */ }
}

function readAllRaw() {
  const store = ls();
  if (!store) return { ...memory };
  try {
    const raw = store.getItem(storageKey());
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULTS, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch { return { ...DEFAULTS }; }
}

function readAll() { syncScope(); return readAllRaw(); }

function writeAll(obj) {
  syncScope();
  const store = ls();
  if (!store) { Object.assign(memory, obj); return; }
  try { store.setItem(storageKey(), JSON.stringify(obj)); } catch { Object.assign(memory, obj); }
  pushRemote(obj);
}

// ---------- 后端同步（设置也是**用户数据**）----------
// 开屏闸门启动时本来就会 GET /settings 并用 adoptRemote() 采纳（读路径早就在了），
// 这里补上写路径：登录状态下改一项就 PUT 一次。失败**不假装成功**（api.js 的 onBackendState 会上报），
// 本地那份照旧写好了 —— 离线/访客时本地就是唯一副本，与本项目"访客数据在本地"的既有语义一致。
let applyingRemote = false;
function pushRemote(all) {
  if (applyingRemote) return;                       // 采纳后端数据时不要回灌
  if (!getToken() || currentUserId() === null) return;   // 未登录：本地就是全部
  try {
    const doc = {};
    for (const s of SETTINGS_SCHEMA) doc[s.key] = all[s.key] === undefined ? s.def : all[s.key];
    putDoc('settings', doc).catch(() => { /* 已在 onBackendState 上报，不假装成功 */ });
  } catch { /* 忽略：同步失败不影响本地设置 */ }
}

function coerce(def, value) {
  if (typeof def === 'boolean') return !!value;
  if (typeof def === 'string') return String(value);
  if (typeof def === 'number') return Number(value);
  return value;
}

export function getSetting(key) {
  const spec = SETTINGS_SCHEMA.find((s) => s.key === key);
  const all = readAll();
  const v = all[key];
  if (spec) {
    if (spec.type === 'enum') return spec.options.includes(v) ? v : spec.def;
    return coerce(spec.def, v === undefined ? spec.def : v);
  }
  return v;
}

export function allSettings() {
  const out = {};
  for (const s of SETTINGS_SCHEMA) out[s.key] = getSetting(s.key);
  return out;
}

/** 写入一个设置并**立即通知**订阅者（设置页与工作台共用同一条通知链） */
export function setSetting(key, value) {
  const spec = SETTINGS_SCHEMA.find((s) => s.key === key);
  if (!spec) throw new Error('未知设置项：' + key);
  const v = spec.type === 'enum' ? (spec.options.includes(value) ? value : spec.def) : coerce(spec.def, value);
  const all = readAll();
  all[key] = v;
  writeAll(all);
  for (const cb of listeners) {
    try { cb(key, v); } catch { /* 单个订阅者出错不影响其它订阅者 */ }
  }
  return v;
}

/**
 * 采纳来自**后端**的用户设置（前后端分离：用户数据在服务器，前端开机把它取回来）。
 * 设计要点：
 *   · 这是**读路径**：不新增任何"应用"逻辑 —— 逐个走 setSetting，既有的 onSettingChange 会照常触发，
 *     设置页与工作台按原有链路自己更新；
 *   · 只认 SETTINGS_SCHEMA 里的键（旧数据/脏数据里的奇怪字段直接忽略）；
 *   · 与当前值相同的键不写、不通知（避免无意义的重绘）；
 *   · 返回实际采纳的键数，便于调用方与检查断言。
 */
export function adoptRemote(doc) {
  if (!doc || typeof doc !== 'object') return 0;
  let n = 0;
  applyingRemote = true;              // 采纳期间不回灌后端（否则等于把自己刚取回的文档再 PUT 一遍）
  try {
    for (const spec of SETTINGS_SCHEMA) {
      if (!Object.prototype.hasOwnProperty.call(doc, spec.key)) continue;
      const v = doc[spec.key];
      if (v === undefined || v === null) continue;
      if (getSetting(spec.key) === v) continue;
      setSetting(spec.key, v);
      n += 1;
    }
  } finally { applyingRemote = false; }
  return n;
}

export function resetSettings() {
  writeAll({ ...DEFAULTS });
  for (const s of SETTINGS_SCHEMA) for (const cb of listeners) { try { cb(s.key, s.def); } catch { /* 忽略 */ } }
  return allSettings();
}

/** 订阅设置变更；返回取消订阅函数 */
export function onSettingChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * 跨文档实时同步：设置页是独立页面，写入后由工作台通过 storage 事件收到并应用。
 * ★ 键名按账号命名空间化之后，判据是"**当前账号的那个键**"（同一账号的两个页面键名相同）；
 *   兼容旧的全局键（升级瞬间可能还有一份）。
 * 返回取消订阅函数。
 */
export function bindStorageSync() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const handler = (e) => {
    if (e && e.key && e.key !== storageKey() && e.key !== NS) return;
    const all = readAll();
    for (const s of SETTINGS_SCHEMA) for (const cb of listeners) { try { cb(s.key, all[s.key]); } catch { /* 忽略 */ } }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

/** 基准键名（供测试与诊断使用）；当前账号的真实键名见 scopedKey(STORAGE_KEY) */
export const STORAGE_KEY = NS;

/** 诊断用：当前账号 + 实际使用的键名 + 归属记录（验收脚本据此断言"没有串号"） */
export function settingsDebug() {
  return { base: NS, key: storageKey(), userId: currentUserId() };
}

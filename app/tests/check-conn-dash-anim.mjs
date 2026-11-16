// 关联视图虚线动画验收（用户报告：虚线默认不动，只有操作相关对象时才动）
//
// 根因：drawThread 的相位来自 performance.now()，是持续动画；而「脏了才画」静置零重绘 → 相位冻结。
// 修法：连接动画有一个 ≈15fps 的帧刻度并入帧键（connView 开且有丝线时），关掉后依旧零重绘。
//
// 本脚本用两种独立证据验证：
//   ① 帧计数 frameStats.draws 在 connView 开启且静止时持续增长（≈15fps），关掉后完全停止；
//   ② 真正传给 canvas 的 lineDashOffset 在持续变化（不是只重绘同一相位）。
process.on('uncaughtException', (e) => { console.log('崩溃：' + (e && e.message ? e.message : String(e))); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('崩溃(async)：' + (e && e.message ? e.message : String(e))); process.exit(1); });

import puppeteer from 'file:///D:/zhuo_mian/Interweaver/app/node_modules/puppeteer/lib/puppeteer/puppeteer.js';

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 200000, args: ['--window-size=1500,940', '--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
function check(name, ok, extra = '') {
  if (!ok) fails++;
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (extra ? ' —— ' + extra : ''));
}

await page.goto('http://localhost:5188/index.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__IW && !!window.__IW.frameStats, { timeout: 20000 });
await wait(800);

console.log('══ ① 造一条真实的关联丝线（变量 a → 正弦波 A），开启连接视图 ══');
const made = await page.evaluate(async () => {
  const IW = window.__IW, S = IW.S, st = IW.st;
  const m = await import('/src/settings.js');
  m.setSetting('connView', true);                 // 触发 applySettings：st.connOn = true + redrawAll
  st.entities.clear(); st.bindings.clear(); st.selection.clear();
  const w = S.addEntity(st, 'sine', { A: 1, lam: 6, phi: 0, cx: 0, cy: 0, dmin: -Infinity, dmax: Infinity });
  S.addVariable(st, 'a', { value: 1, min: 0, max: 5 });
  const r = S.addBinding(st, w.id, 'A', 'a');
  S.ensureEvaluated(st); S.emit(st, 'structure');
  IW.renderOnce();
  return { connOn: !!st.connOn, bindings: st.bindings.size, ok: !!r.ok, error: r.error || '' };
});
check('连接视图已开启', made.connOn === true, 'connOn=' + made.connOn);
check('绑定创建成功（丝线数据就绪）', made.bindings === 1 && made.ok === true, JSON.stringify(made));

// addBinding 会让丝线闪烁 3 秒（connFlashUntil）→ 等闪烁结束，再验证"常态下的默认动画"
await page.waitForFunction(() => performance.now() > (window.__IW.st.connFlashUntil || 0) + 200, { timeout: 8000 });
await wait(200);

console.log('══ ② 静置时虚线仍在动：帧计数持续增长 + lineDashOffset 持续变化 ══');
await page.evaluate(() => {
  const proto = CanvasRenderingContext2D.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'lineDashOffset')
    || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(proto), 'lineDashOffset');
  window.__dashOffsets = [];
  window.__restoreDash = () => { if (desc) Object.defineProperty(proto, 'lineDashOffset', desc); };
  if (!desc) return { patched: false };
  Object.defineProperty(proto, 'lineDashOffset', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) { if (typeof v === 'number' && v !== 0) window.__dashOffsets.push(v); desc.set.call(this, v); },
  });
});
const d0 = await page.evaluate(() => window.__IW.frameStats.draws);
await wait(700);
const mid = await page.evaluate(() => ({ draws: window.__IW.frameStats.draws, dash: window.__dashOffsets.slice() }));
const framesMoved = mid.draws - d0;
const uniqDash = [...new Set(mid.dash.map((v) => v.toFixed(2)))];
check('静置 0.7s 内仍在重绘（≈15fps）', framesMoved >= 4 && framesMoved <= 20, 'draws +' + framesMoved);
check('虚线相位确实在推进（出现多个不同的 lineDashOffset）', uniqDash.length >= 3, '不同相位 ' + uniqDash.length + ' 个，样例 ' + JSON.stringify(uniqDash.slice(0, 3)));
check('相位随时间是单调推进的（负值越来越大）',
  uniqDash.length >= 3 && Number(uniqDash[uniqDash.length - 1]) < Number(uniqDash[0]),
  uniqDash[0] + ' → ' + uniqDash[uniqDash.length - 1]);

console.log('══ ③ 关掉连接视图后必须回到"零重绘"（不能为了动画牺牲静置优化） ══');
await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.setSetting('connView', false);
  window.__dashOffsets = [];
});
await wait(450);   // 让"关闭本身"产生的那一帧落定
const base = await page.evaluate(() => ({ draws: window.__IW.frameStats.draws, dash: window.__dashOffsets.length }));
await wait(700);
const idle = await page.evaluate(() => ({ draws: window.__IW.frameStats.draws, dash: window.__dashOffsets.length }));
check('关掉后静置 0.7s：零重绘', idle.draws === base.draws, 'draws ' + base.draws + ' → ' + idle.draws);
check('关掉后不再画虚线（无 lineDashOffset 写入）', idle.dash === 0, 'dash 写入 ' + idle.dash + ' 次');

console.log('══ ④ 收尾 ══');
await page.evaluate(() => { if (window.__restoreDash) window.__restoreDash(); });
const restored = await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.resetSettings();
  return m.allSettings();
});
check('设置已复原（connView 默认关闭）', restored.connView === false, 'connView=' + restored.connView);
check('页面错误为 0', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(fails === 0 ? '\n✅ 关联虚线动画验收通过（0 项失败）' : '\n❌ 关联虚线动画验收失败：' + fails + ' 项');
process.exit(fails ? 1 : 0);

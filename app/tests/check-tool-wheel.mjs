// issue #11「G4_工具轮盘」验收脚本
//
// 需求（GitHub issue #11 原文要点）：
//   ① 按住鼠标中键拖拽一定距离 → 呼出轮盘；松开 → 换上鼠标所悬停的工具
//   ② 支持超过一定距离取消（外环外 = 放弃，不切换）
//   ③ 二级子功能（同一个扇区再往外展开一圈子项）
//   ④ 使用轮盘时底部工具栏隐藏；设置「操作 → 工具形式」可切回工具栏（默认轮盘）
//   ⑤ 颜色、工具位置可在设置里自定义
// 本脚本把上面每一条都变成可回归的断言（几何常量与语意见 src/wheel.js 顶部注释：
// 中心死区 / 主轴 / 二级环 / 外环取消；角度以正东为 0°，顺时针递增 —— 与 StarPie 一致）。
process.on('uncaughtException', (e) => { console.log('崩溃：' + (e && e.message ? e.message : String(e))); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('崩溃(async)：' + (e && e.message ? e.message : String(e))); process.exit(1); });

import puppeteer from 'file:///D:/zhuo_mian/Interweaver/app/node_modules/puppeteer/lib/puppeteer/puppeteer.js';

const URL = 'http://localhost:5188/index.html';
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

await page.goto(URL, { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__IW && !!window.__IW.wheel, { timeout: 20000 });
await wait(1200);

const dbg = () => page.evaluate(() => window.__IW.wheel.debug());
const tool = () => page.evaluate(() => window.__IW.st.tool);
const state = () => page.evaluate(() => ({
  mode: window.__IW.wheel.debug().mode,
  body: document.body.className,
  bar: (() => { const b = document.querySelector('#dockBar'); return b ? getComputedStyle(b).display : null; })(),
  wheel: (() => { const w = document.querySelector('#toolWheel'); return w ? !w.hidden : false; })(),
}));

// 把鼠标放在画布空白处，再按住中键拖到指定极坐标（角度：正东 0°，顺时针；半径：相对 R）
const CENTER = { x: 620, y: 470 };
async function dragMiddle({ deg = 0, r = 0.6, steps = 8, hold = 120 }) {
  const R = (await dbg()).radius;
  const tx = CENTER.x + Math.cos(deg * Math.PI / 180) * R * r;
  const ty = CENTER.y + Math.sin(deg * Math.PI / 180) * R * r;
  await page.mouse.move(CENTER.x, CENTER.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(tx, ty, { steps });
  await wait(hold);
  return { tx, ty, R };
}

console.log('══ ① 默认形态：轮盘 + 底部工具栏隐藏 ══');
{
  const s = await state();
  check('默认 mode=wheel', s.mode === 'wheel', 'mode=' + s.mode);
  check('body 带 iw-tool-wheel', s.body.includes('iw-tool-wheel'), s.body);
  check('#dockBar 被隐藏', s.bar === 'none', 'display=' + s.bar);
}

console.log('══ ② 拖拽阈值：不足阈值不显示，越过阈值才显示 ══');
{
  await page.mouse.move(CENTER.x, CENTER.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(CENTER.x + 6, CENTER.y + 4, { steps: 3 });
  await wait(90);
  const early = await state();
  check('拖动 7px 时轮盘不显示', early.wheel === false);
  await page.mouse.up({ button: 'middle' });     // 先松开，避免重复 down
  await wait(120);
  const { R } = await dragMiddle({ deg: 0, r: 0.62 });
  const s = await state();
  check('越过阈值后轮盘出现', s.wheel === true);
  const d = await dbg();
  check('主轴选中 slot=0（正东）', d.selection && d.selection.slot === 0 && d.selection.level === 0, JSON.stringify(d.selection));
  check('拖动中 body 禁止选中文字', s.body.includes('tw-active'), s.body);
  await page.mouse.up({ button: 'middle' });
  await wait(220);
  const s2 = await state();
  check('松手后轮盘收起', s2.wheel === false);
  check('默认半径 104（设置可控）', R === 104, 'R=' + R);
}

console.log('══ ③ 松开 → 换上悬停的工具 ══');
{
  // 先确保从 select 出发（1 号扇区 = 点）
  await page.evaluate(() => window.__IW.setTool('select'));
  await dragMiddle({ deg: 45, r: 0.62 });
  await page.mouse.up({ button: 'middle' });
  await wait(260);
  check('落到 1 号扇区 → tool=point', (await tool()) === 'point', 'tool=' + (await tool()));
  // 6 号扇区 = 坐标系：它的"主环"行为与工具栏按钮一致 —— 弹出三选项菜单（不直接改工具）
  await dragMiddle({ deg: 270, r: 0.62 });
  await page.mouse.up({ button: 'middle' });
  await wait(300);
  const csMenuOpen = await page.evaluate(() => {
    const m = document.querySelector('#csMenu');
    return m ? (!m.hidden && getComputedStyle(m).display !== 'none') : false;
  });
  check('落到 6 号扇区（坐标系）→ 弹出三选项菜单', csMenuOpen === true, 'menu open=' + csMenuOpen);
  await page.mouse.click(10, 10);   // 点空白处关掉菜单，避免影响后续断言
  await wait(200);
}

console.log('══ ④ 中心死区：保持当前工具 ══');
{
  await page.evaluate(() => window.__IW.setTool('circle'));
  await dragMiddle({ deg: 90, r: 0.18 });
  const d = await dbg();
  check('死区内 dead=true', d.selection && d.selection.dead === true, JSON.stringify(d.selection));
  await page.mouse.up({ button: 'middle' });
  await wait(220);
  check('死区松手 → 工具不变（circle）', (await tool()) === 'circle', 'tool=' + (await tool()));
}

console.log('══ ⑤ 外环取消：不切换 ══');
{
  await page.evaluate(() => window.__IW.setTool('segment'));
  await dragMiddle({ deg: 135, r: 1.9 });
  const d = await dbg();
  check('外环外 cancel=true', d.selection && d.selection.cancel === true, JSON.stringify(d.selection));
  await page.mouse.up({ button: 'middle' });
  await wait(220);
  check('取消松手 → 工具不变（segment）', (await tool()) === 'segment', 'tool=' + (await tool()));
}

console.log('══ ⑥ 二级子功能：外推展开子环并生效 ══');
{
  await dragMiddle({ deg: 270, r: 1.22 });     // 6 号扇区（坐标系）外推 → 二级环
  const d = await dbg();
  const subHtml = await page.evaluate(() => document.querySelector('#toolWheel svg').innerHTML);
  check('进入二级 level=1', d.selection && d.selection.level === 1, JSON.stringify(d.selection));
  check('子项标签已渲染（新建坐标系/坐标系视图/坐标系管理）',
    subHtml.includes('新建坐标系') && subHtml.includes('坐标系视图') && subHtml.includes('坐标系管理'));
  // 选中「坐标系视图」（第 2 个子项）后松手：应真的打开坐标系面板
  await page.evaluate(() => {
    // 用调试接口拿到当前二级项索引，再按索引算角度（正东 0°，顺时针）
    const sel = window.__IW.wheel.debug().selection;
    window.__IW.__lastSub = sel && sel.sub;
  });
  const subIdx = await page.evaluate(() => window.__IW.__lastSub);
  const span = 360 / 8;
  const subDeg = 270 - span / 2 + span / 3 * (Number(subIdx) + 0.5);
  await page.mouse.move(CENTER.x + Math.cos(subDeg * Math.PI / 180) * 130, CENTER.y + Math.sin(subDeg * Math.PI / 180) * 130, { steps: 6 });
  await wait(160);
  const d2 = await dbg();
  await page.mouse.up({ button: 'middle' });
  await wait(420);
  check('二级子项可被选中', d2.selection && d2.selection.level === 1 && d2.selection.sub >= 0, JSON.stringify(d2.selection));
  const s = await state();
  check('二级松手后轮盘收起', s.wheel === false);
  // 二级项真的执行了：第 2 项「坐标系视图」应打开坐标系面板（等价于点工具栏→坐标系→视图）
  const csPanelOpen = await page.evaluate(() => {
    const card = document.querySelector('#csPanel');
    return card ? (!card.hidden && getComputedStyle(card).display !== 'none') : false;
  });
  check('二级项「坐标系视图」真的打开了面板', csPanelOpen === true, 'csPanel open=' + csPanelOpen);
  await page.mouse.click(10, 10);
  await wait(200);
}

console.log('══ ⑦ 工具形态可切换：工具栏 ↔ 轮盘 ══');
{
  await page.evaluate(() => window.__IW.setToolMode('bar'));
  await wait(320);
  const s = await state();
  check('切到 bar：body 去掉 iw-tool-wheel', !s.body.includes('iw-tool-wheel'), s.body);
  check('切到 bar：#dockBar 显示', s.bar !== 'none', 'display=' + s.bar);
  // bar 形态下中键不应再呼出轮盘
  await dragMiddle({ deg: 0, r: 0.8 });
  const s2 = await state();
  check('bar 形态下中键不呼出轮盘', s2.wheel === false);
  await page.mouse.up({ button: 'middle' });
  await wait(150);
  await page.evaluate(() => window.__IW.setToolMode('wheel'));
  await wait(320);
  const s3 = await state();
  check('切回 wheel：工具栏重新隐藏', s3.bar === 'none', 'display=' + s3.bar);
}

console.log('══ ⑧ 设置可自定义：主色 / 半径 / 工具位置 ══');
{
  await page.evaluate(async () => {
    const m = await import('/src/settings.js');
    m.setSetting('wheelAccent', '#e5484d');
    m.setSetting('wheelRadius', '140');
    m.setSetting('wheelLayout', JSON.stringify(['circle', 'select', 'point', 'segment', 'freehand', 'angle', 'coordsys', 'fx']));
  });
  await wait(260);
  const d = await dbg();
  check('主色生效', d.accent === '#e5484d', d.accent);
  check('半径生效', d.radius === 140, 'R=' + d.radius);
  check('工具位置生效（0 号扇区=圆）', d.layout[0] === 'circle', JSON.stringify(d.layout));
  await dragMiddle({ deg: 0, r: 0.62 });
  const svgAccent = await page.evaluate(() => {
    const svg = document.querySelector('#toolWheel svg');
    return svg ? svg.style.getPropertyValue('--tw-accent') : '';
  });
  check('轮盘 SVG 使用自定义主色', svgAccent.trim() === '#e5484d', svgAccent);
  await page.mouse.up({ button: 'middle' });
  await wait(220);
  check('自定义 0 号扇区松手 → tool=circle', (await tool()) === 'circle', 'tool=' + (await tool()));
}

console.log('══ ⑨ 运行时零错误 ══');
check('页面错误为 0', errors.length === 0, errors.slice(0, 3).join(' | '));

// 复原设置：其它测试与真实用户都以默认值为准（本脚本改过主色/半径/位置）
await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.resetSettings();
});
await wait(120);

await browser.close();
console.log(fails === 0 ? '\n✅ 工具轮盘验收通过（0 项失败）' : '\n❌ 工具轮盘验收失败：' + fails + ' 项');
process.exit(fails ? 1 : 0);

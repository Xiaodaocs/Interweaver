// issue #11「G4_工具轮盘」验收脚本（按用户 4 条修改后的新几何与行为）
//
// 参数对齐 StarPie（config.json 实测值）：拖拽 50px / 死区 35px / 二级触发 160px / 取消 380px / 二级外径比 1.55
// 4 条要求对应断言：
//   ① 轮盘出现时**没有**第二层圆；二级只在鼠标越过触发距离且父扇区有子项时出现，且只画父扇区那段弧
//   ② 玻璃半透明由 CSS 保证（这里断言 .twGlass 存在与浮出动画类 .on）；
//      更大圆盘（默认 150px）、标签字号自适应（SVG font-size 落在 9–15 且长标签会换行）、默认浅紫高亮
//   ③ 设置页「操作」里的轮盘设置是单独可折叠一栏（[data-wsgroup]，可收起/展开）
//   ④ 二级项直达：函数→函数生成器 直接开 #fxDock（不再出现选项卡 #fwMenu）；
//      函数→傅里叶变换 直接开 #fwCard（不是选项卡）；坐标系→视图 直接开面板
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
await page.waitForFunction(() => !!window.__IW && !!window.__IW.wheel && !!window.__IW.toolUI, { timeout: 20000 });
await wait(1200);

const dbg = () => page.evaluate(() => window.__IW.wheel.debug());
const tool = () => page.evaluate(() => window.__IW.st.tool);
const state = () => page.evaluate(() => ({
  mode: window.__IW.wheel.debug().mode,
  body: document.body.className,
  bar: (() => { const b = document.querySelector('#dockBar'); return b ? getComputedStyle(b).display : null; })(),
  wheel: (() => { const w = document.querySelector('#toolWheel'); return w ? !w.hidden : false; })(),
  hasGlass: !!document.querySelector('#toolWheel .twGlass'),
  hasSubRing: !!document.querySelector('#toolWheel .twSub'),
  svgText: (() => { const s = document.querySelector('#toolWheel svg'); return s ? s.textContent : ''; })(),
}));
const vis = (sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return false;
  return !el.hidden && getComputedStyle(el).display !== 'none';
}, sel);

const CENTER = { x: 620, y: 470 };
/** 按住中键拖到指定角度/绝对半径（px，相对圆盘半径） */
async function dragTo(deg, px, steps = 10) {
  const tx = CENTER.x + Math.cos(deg * Math.PI / 180) * px;
  const ty = CENTER.y + Math.sin(deg * Math.PI / 180) * px;
  await page.mouse.move(CENTER.x, CENTER.y);
  await page.mouse.down({ button: 'middle' });
  // 先到一半距离再出最终位置：模拟"先拖出阈值、再继续移动到目标"
  await page.mouse.move(CENTER.x + Math.cos(deg * Math.PI / 180) * px * 0.35,
    CENTER.y + Math.sin(deg * Math.PI / 180) * px * 0.35, { steps: 4 });
  await page.mouse.move(tx, ty, { steps });
  await wait(140);
  return { tx, ty };
}
const endDrag = () => page.mouse.up({ button: 'middle' });

console.log('══ ① 默认形态：轮盘 + 玻璃底 + 工具栏隐藏 ══');
{
  const s = await state();
  const d = await dbg();
  check('默认 mode=wheel', s.mode === 'wheel', 'mode=' + s.mode);
  check('body 带 iw-tool-wheel', s.body.includes('iw-tool-wheel'), s.body);
  check('#dockBar 被隐藏', s.bar === 'none', 'display=' + s.bar);
  check('默认半径 150（已增大）', d.radius === 150, 'R=' + d.radius);
  check('默认高亮=浅紫 #A78BFA', d.accent === '#A78BFA', d.accent);
  check('几何对齐 StarPie：拖拽50/死区35/二级160/取消380/比例1.55',
    d.geometry.dragPx === 50 && d.geometry.dead === 35 && d.geometry.subTrigger === 160
    && d.geometry.cancel === 380 && Math.abs(d.geometry.subOuter - 232.5) < 0.01,
    JSON.stringify(d.geometry));
}

console.log('══ ② 拖拽阈值 50px + 浮出 + 默认没有第二层圆 ══');
{
  await page.mouse.move(CENTER.x, CENTER.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(CENTER.x + 30, CENTER.y + 20, { steps: 4 });   // 36px < 50
  await wait(120);
  let s = await state();
  check('拖动 36px 时轮盘不显示', s.wheel === false);
  await page.mouse.up({ button: 'middle' });
  await wait(120);

  await dragTo(0, 150 * 0.6);
  s = await state();
  const cls = await page.evaluate(() => document.getElementById('toolWheel').className);
  check('越过阈值后轮盘出现', s.wheel === true);
  check('玻璃底盘存在（半透明 CSS 生效的前提）', s.hasGlass === true);
  check('浮出动画类 .on 已挂上', /\bon\b/.test(cls), cls);
  check('轮盘出现时没有第二层圆（无 .twSub）', s.hasSubRing === false);
  const d = await dbg();
  check('主轴选中 slot=0 且在 level 0', d.selection && d.selection.slot === 0 && d.selection.level === 0, JSON.stringify(d.selection));
  const labelInfo = await page.evaluate(() => {
    const t = document.querySelector('#toolWheel svg .twLabel');
    return t ? { fs: Number(t.getAttribute('font-size')), lines: t.querySelectorAll('tspan').length } : null;
  });
  check('标签字号自适应（9–15px）', labelInfo && labelInfo.fs >= 9 && labelInfo.fs <= 15, JSON.stringify(labelInfo));
  await endDrag();
  await wait(220);
}

console.log('══ ③ 松开 → 换上悬停的工具 ══');
{
  await page.evaluate(() => window.__IW.setTool('select'));
  await dragTo(45, 150 * 0.62);              // 1 号扇区 = 点
  await endDrag();
  await wait(260);
  check('落到 1 号扇区 → tool=point', (await tool()) === 'point', 'tool=' + (await tool()));
  // 6 号扇区 = 坐标系：主环动作 = 弹三选项菜单（与工具栏按钮一致）
  await dragTo(270, 150 * 0.62);
  await endDrag();
  await wait(320);
  check('落到 6 号扇区（坐标系）→ 弹出三选项菜单', (await vis('#csMenu')) === true);
  await page.mouse.click(10, 10);
  await wait(200);
}

console.log('══ ④ 中心死区 35px：保持当前工具 ══');
{
  await page.evaluate(() => window.__IW.setTool('circle'));
  // 真实用法：先拖出阈值让轮盘出现，再移回中心死区"反悔"（20px < 35px 死区半径）
  await dragTo(90, 120);
  await page.mouse.move(CENTER.x, CENTER.y + 20, { steps: 4 });
  await wait(180);
  const d = await dbg();
  check('死区内 dead=true', d.selection && d.selection.dead === true, JSON.stringify(d.selection));
  await endDrag();
  await wait(220);
  check('死区松手 → 工具不变（circle）', (await tool()) === 'circle', 'tool=' + (await tool()));
}

console.log('══ ⑤ 外环取消 380px：不切换 ══');
{
  await page.evaluate(() => window.__IW.setTool('segment'));
  await dragTo(135, 400);                     // 400 > 380
  const d = await dbg();
  check('外环外 cancel=true', d.selection && d.selection.cancel === true, JSON.stringify(d.selection));
  await endDrag();
  await wait(220);
  check('取消松手 → 工具不变（segment）', (await tool()) === 'segment', 'tool=' + (await tool()));
}

console.log('══ ⑥ 二级面板：按需出现、只画父扇区那段弧、并真实执行 ══');
{
  // 6 号扇区（坐标系）在主轴内：不应出现二级
  await dragTo(270, 140);
  let s = await state();
  check('主轴内没有二级弧（.twSub 不存在）', s.hasSubRing === false);
  check('主轴内不含二级标签', !s.svgText.includes('坐标系视图'), '');
  await endDrag();
  await wait(200);

  // 越过 160px 触发距离 → 二级弧出现（只画父扇区那段）
  await dragTo(270, 200);
  s = await state();
  const d = await dbg();
  check('越过触发距离后进入二级 level=1', d.selection && d.selection.level === 1, JSON.stringify(d.selection));
  check('二级面板出现且是弧段（.twSub 存在）', s.hasSubRing === true);
  check('二级弧只覆盖父扇区：子项标签齐全', s.svgText.includes('新建坐标系') && s.svgText.includes('坐标系视图') && s.svgText.includes('坐标系管理'));
  await endDrag();
  await wait(420);
  check('二级项「坐标系视图」真的打开了面板', (await vis('#csPanel')) === true);
  await page.evaluate(() => { const b = document.getElementById('csPanelClose'); if (b) b.click(); });
  await wait(220);
  await page.mouse.click(10, 10);
  await wait(200);
}

console.log('══ ⑥½ 二级面板不闪烁：选中项不变就不重绘 ══');
{
  await dragTo(270, 200);                    // 进入坐标系二级（sub1 = 坐标系视图）
  let d = await dbg();
  check('已进入二级', d.selection && d.selection.level === 1, JSON.stringify(d.selection));
  const anim = await page.evaluate(() => {
    const el = document.querySelector('#toolWheel .twSub');
    return el ? getComputedStyle(el).animationName : 'missing';
  });
  check('二级面板没有入场动画（不再随重建反复重播）', anim === 'none', String(anim));

  const before = (await dbg()).paints;
  // 在同一个子项内连续微动 12 次（角度 ±3°、半径 190–206）—— 选中项不变，不应产生任何重绘
  for (let k = 0; k < 12; k++) {
    const deg = 270 + (k % 2 === 0 ? 3 : -3);
    const px = 190 + (k % 3) * 8;
    await page.mouse.move(CENTER.x + Math.cos(deg * Math.PI / 180) * px,
      CENTER.y + Math.sin(deg * Math.PI / 180) * px, { steps: 1 });
    await wait(20);
  }
  await wait(120);
  const afterSame = (await dbg()).paints;
  check('同一子项内连续移动 12 次：重绘次数不增加（不再闪）', afterSame === before, 'paints ' + before + ' → ' + afterSame);

  // 跨到相邻子项（270° → 285°）必须重绘一次，证明"该刷新时仍然刷新"
  await page.mouse.move(CENTER.x + Math.cos(285 * Math.PI / 180) * 200,
    CENTER.y + Math.sin(285 * Math.PI / 180) * 200, { steps: 2 });
  await wait(160);
  const afterCross = await dbg();
  check('跨到相邻子项时才重绘一次',
    afterCross.paints > afterSame && afterCross.selection && d.selection && afterCross.selection.sub !== d.selection.sub,
    'paints ' + afterSame + ' → ' + afterCross.paints + ', sub ' + (d.selection && d.selection.sub) + ' → ' + (afterCross.selection && afterCross.selection.sub));
  await endDrag();
  await wait(240);
  await page.mouse.click(10, 10);
  await wait(180);
}

console.log('══ ⑦ 二级直达：函数生成器 / 傅里叶变换不再弹选项卡 ══');
{
  // 7 号扇区（函数）子项 3 个：300° 生成器 / 315° 傅里叶 / 330° 预设库
  await dragTo(300, 200);
  const d0 = await dbg();
  check('函数扇区二级索引=0（生成器）', d0.selection && d0.selection.level === 1 && d0.selection.sub === 0, JSON.stringify(d0.selection));
  await endDrag();
  await wait(450);
  const fxOpen = await vis('#fxDock');
  const chooser = await vis('#fwMenu');
  check('「函数生成器」直接打开生成器（#fxDock 可见）', fxOpen === true);
  check('不再弹出选项卡（#fwMenu 不可见）', chooser === false);
  await page.evaluate(() => { const b = document.getElementById('fxClose'); if (b) b.click(); });
  await wait(250);
  await page.mouse.click(10, 10);
  await wait(200);

  await dragTo(315, 200);
  const d1 = await dbg();
  check('函数扇区二级索引=1（傅里叶）', d1.selection && d1.selection.level === 1 && d1.selection.sub === 1, JSON.stringify(d1.selection));
  await endDrag();
  await wait(500);
  const card = await vis('#fwCard');
  const chooser2 = await vis('#fwMenu');
  check('「傅里叶变换」直接打开傅里叶卡片（#fwCard 可见）', card === true);
  check('同样不再弹选项卡（#fwMenu 不可见）', chooser2 === false);
  await page.evaluate(() => { const b = document.getElementById('fwCardClose'); if (b) b.click(); });
  await wait(250);
  await page.mouse.click(10, 10);
  await wait(200);
}

console.log('══ ⑧ 工具形态可切换：工具栏 ↔ 轮盘 ══');
{
  await page.evaluate(() => window.__IW.setToolMode('bar'));
  await wait(320);
  let s = await state();
  check('切到 bar：body 去掉 iw-tool-wheel', !s.body.includes('iw-tool-wheel'), s.body);
  check('切到 bar：#dockBar 显示', s.bar !== 'none', 'display=' + s.bar);
  await dragTo(0, 200);
  s = await state();
  check('bar 形态下中键不呼出轮盘', s.wheel === false);
  await endDrag();
  await wait(150);
  await page.evaluate(() => window.__IW.setToolMode('wheel'));
  await wait(320);
  s = await state();
  check('切回 wheel：工具栏重新隐藏', s.bar === 'none', 'display=' + s.bar);
}

console.log('══ ⑨ 设置可自定义：主色 / 半径（等比缩放）/ 工具位置 ══');
{
  await page.evaluate(async () => {
    const m = await import('/src/settings.js');
    m.setSetting('wheelAccent', '#e5484d');
    m.setSetting('wheelRadius', '200');
    m.setSetting('wheelLayout', JSON.stringify(['circle', 'select', 'point', 'segment', 'freehand', 'angle', 'coordsys', 'fx']));
  });
  await wait(260);
  const d = await dbg();
  check('主色生效', d.accent === '#e5484d', d.accent);
  check('半径生效', d.radius === 200, 'R=' + d.radius);
  check('几何随半径等比缩放（取消距离≈506.7）', Math.abs(d.geometry.cancel - 200 / 150 * 380) < 0.01, String(d.geometry.cancel));
  check('工具位置生效（0 号扇区=圆）', d.layout[0] === 'circle', JSON.stringify(d.layout));
  await dragTo(0, 200 * 0.62);
  const accent = await page.evaluate(() => document.querySelector('#toolWheel').style.getPropertyValue('--tw-accent'));
  check('轮盘使用自定义主色', String(accent).trim() === '#e5484d', accent);
  await endDrag();
  await wait(260);
  check('自定义 0 号扇区松手 → tool=circle', (await tool()) === 'circle', 'tool=' + (await tool()));
}

console.log('══ ⑩ 设置页：轮盘设置是单独一栏且可收起/展开 ══');
{
  await page.goto('http://localhost:5188/settings.html', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => !!window.__SET, { timeout: 20000 });
  await wait(900);
  await page.evaluate(() => document.querySelector('[data-goto="operation"]').click());
  await wait(400);
  const g = await page.evaluate(() => {
    const grp = document.querySelector('[data-wsgroup]');
    if (!grp) return null;
    const inGroup = (k) => !!grp.querySelector('[data-sk="' + k + '"]');
    return {
      exists: true,
      open: grp.classList.contains('open'),
      hasMode: inGroup('toolMode'),
      hasColor: inGroup('wheelAccent'),
      hasRadius: inGroup('wheelRadius'),
      slots: grp.querySelectorAll('[data-wslot]').length,
      headText: grp.querySelector('.wsTitle')?.textContent || '',
    };
  });
  check('「工具轮盘」是单独一栏（[data-wsgroup]）', !!(g && g.exists), JSON.stringify(g));
  check('默认展开', !!(g && g.open));
  check('4 类轮盘控件都在这一栏内', !!(g && g.hasMode && g.hasColor && g.hasRadius && g.slots === 8), JSON.stringify(g));
  check('栏标题为「工具轮盘」', !!(g && g.headText === '工具轮盘'), g && g.headText);
  await page.evaluate(() => document.querySelector('[data-wstoggle]').click());
  await wait(420);
  const collapsed = await page.evaluate(() => !document.querySelector('[data-wsgroup]').classList.contains('open'));
  check('点击后可以收起', collapsed === true);
  await page.evaluate(() => document.querySelector('[data-wstoggle]').click());
  await wait(420);
  const expanded = await page.evaluate(() => document.querySelector('[data-wsgroup]').classList.contains('open'));
  check('再次点击可以展开', expanded === true);
}

console.log('══ ⑪ 运行时零错误 ══');
check('页面错误为 0', errors.length === 0, errors.slice(0, 3).join(' | '));

// 复原设置（其它测试与真实用户都以默认值为准）
await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.resetSettings();
});
await wait(120);
await browser.close();
console.log(fails === 0 ? '\n✅ 工具轮盘验收通过（0 项失败）' : '\n❌ 工具轮盘验收失败：' + fails + ' 项');
process.exit(fails ? 1 : 0);

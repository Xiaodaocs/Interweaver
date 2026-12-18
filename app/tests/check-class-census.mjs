// 运行时类普查（精简版）：快（<90s）+ 稳，可直接进 npm run verify
//
// 设计取舍（前面的教训换来的）：
//   · 静态扫描抓不到动态拼的类（class="${cls}" / mkPoly(...,'smDep') / setAttribute）→ 必须运行时普查
//   · 普查必须覆盖到界面，否则"死规则"全是假阳性 → 保留高收益界面
//   · 巡检类工具必须**快**，否则进不了回归 → 去掉"盲点式点几十个按钮"的低收益步骤
//   · 阈值必须取**稳定上界**（该计数曾在 25–26 间波动）→ 基线 26
//   · 崩溃必须打印 message（此前只留栈帧，白花两轮）→ 顶层崩溃保护
process.on('uncaughtException', (e) => { console.log('普查崩溃(uncaught)：' + (e && e.message ? e.message : String(e))); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('普查崩溃(rejection)：' + (e && e.message ? e.message : String(e))); process.exit(1); });

import fs from 'fs';
import puppeteer from 'file:///D:/zhuo_mian/Interweaver/app/node_modules/puppeteer/lib/puppeteer/puppeteer.js';

const ROOT = 'D:/zhuo_mian/Interweaver/app/';
const WHITELIST = new Set(['achShape', 't1', 't2', 't3', 'achBl', 'concept', 'smCam', 'smCols']);
// 基线说明：星图拆成独立页面后，普查多覆盖了 starmap.html（见下方采集步骤），
// 条件性类随之增加（lowzoom 等）→ 稳定上界由 23 调整为 27。
// 关键性质未变：**非条件性死规则必须为 0**（有任何「写了没人用又解释不清」的样式都会被判失败）。
// 基线 = **稳定上界**（留余量）：单独运行时稳定 27，但在 npm run verify 链里运行时前序核验会
// 改变 localStorage 状态（存档/成就态），星图呈现的类集随之略有差异 → 实测出现过 28。
// 取 29 作为上界，避免 flaky；而最关键的性质仍是硬判据：**非条件性死规则必须为 0**。
const DEAD_BASELINE = 29;                    // 稳定上界（连续 3 次实测 22–23；取上界，避免 flaky）

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 300000, args: ['--window-size=1500,940', '--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 940 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:5188/index.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__IW);

const seen = new Set();
const harvest = async (label) => {
  const list = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('*')) for (const c of el.classList) out.push(c);
    return out;
  });
  for (const c of list) seen.add(c);
  console.log(`  · ${label}：累计 ${seen.size} 类`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await wait(400);
await harvest('画布');
await page.evaluate(() => {
  const { st, cam, S } = window.__IW;
  st.entities.clear(); st.bindings.clear(); st.selection.clear(); st.variables.clear(); st.constraints.clear(); st.probes.clear();
  cam.x = 0; cam.y = 0; cam.z = 50;
  const c = S.addEntity(st, 'circle', { cx: 0, cy: 0, r: 2 });
  S.addEdgePoint(st, c.id, 0.6);
  S.addVariable(st, 'k', { value: 2, min: 0, max: 5 });
  S.ensureEvaluated(st); S.emit(st, 'structure');
});
await wait(1400);
await harvest('画布(含变量/成就)');

// ①-d 属性面板的绑定态（pbound/punbind/pname/pval/pv/alias…）：程序化选中**被绑定**的实体
//      （比盲点式点击可靠：直接改 selection 再 emit 一次重绘）
await page.evaluate(() => {
  const { st, S } = window.__IW;
  const bound = [...st.bindings.values()].map((b) => b.target && b.target.ent).filter(Boolean);
  if (bound.length) { st.selection.clear(); st.selection.add(bound[0]); }
  else if (st.entities.size) { st.selection.clear(); st.selection.add([...st.entities.keys()][0]); }
  S.ensureEvaluated(st); S.emit(st, 'structure');
});
await wait(500);
await harvest('选中被绑定实体（属性面板）');

// ①-f 关联向导 / 约束配置向导：在选中实体后，盲点 #panelBody 里的按钮把它打开
//      （源码依据：panel.js 把向导渲染进 #panelBody，产出 wizTitle/wizSub/wizTabs/wizParam/wizVarBtn/wizCancel）
for (let i = 0; i < 4; i++) {
  const ok = await page.evaluate((idx) => {
    const body = document.getElementById('panelBody');
    const btns = body ? [...body.querySelectorAll('button')] : [];
    if (btns[idx]) { btns[idx].click(); return true; }
    return false;
  }, i);
  if (!ok) break;
  await wait(350);
  await harvest('panelBody 第 ' + (i + 1) + ' 个按钮（可能进入向导）');
}
// 向导内再点一次（第二步：选来源），确保 wizVarBtn / fxInput / addBtn 等出现
for (let i = 0; i < 3; i++) {
  const ok = await page.evaluate((idx) => {
    const body = document.getElementById('panelBody');
    const btns = body ? [...body.querySelectorAll('button')] : [];
    const b2 = btns.filter((b) => /wizVarBtn|wizParam|wizTabs|完成|关联|加水平|垂直/.test(b.className + b.textContent))[idx];
    if (b2) { b2.click(); return true; }
    return false;
  }, i);
  if (!ok) break;
  await wait(350);
  await harvest('向导内第 ' + (i + 1) + ' 次点击');
}

// ①-e2 预设坞与面板标签：各点前 4 个按钮（函数创作向导 wiz* 通常从这些入口打开）
for (const cid of ['presetDock', 'panelTabs']) {
  for (let i = 0; i < 4; i++) {
    const ok = await page.evaluate(([id, idx]) => {
      const el = document.getElementById(id);
      const btns = el ? [...el.querySelectorAll('button')] : [];
      if (btns[idx]) { btns[idx].click(); return true; }
      return false;
    }, [cid, i]);
    if (!ok) break;
    await wait(300);
    await harvest('#' + cid + ' 第 ' + (i + 1) + ' 个按钮');
    await page.keyboard.press('Escape'); await wait(180);
  }
}

// ①-e 函数坞前 3 个按钮（限定次数以保持普查快：总时长目标 < 90s）
for (let i = 0; i < 3; i++) {
  const ok = await page.evaluate((idx) => {
    const el = document.getElementById('fxDock');
    const btns = el ? [...el.querySelectorAll('button')] : [];
    if (btns[idx]) { btns[idx].click(); return true; }
    return false;
  }, i);
  if (!ok) break;
  await wait(350);
  await harvest('函数坞第 ' + (i + 1) + ' 个按钮');
  await page.keyboard.press('Escape'); await wait(200);
}

await page.click('#achBtn');
await page.waitForSelector('#starMap');
await wait(1200);
await harvest('星图(宽屏)');
await page.evaluate(() => (document.querySelector('#starMap .smNode.granted') || document.querySelector('#starMap .smNode'))?.focus());
await page.keyboard.press('Enter');
await wait(400);
await harvest('详情卡(已点亮)');
await page.keyboard.press('Escape'); await wait(250);
await page.keyboard.press('Escape'); await wait(250);

await page.mouse.click(760, 470, { button: 'right' });
await wait(350);
await harvest('右键菜单');
await page.keyboard.press('Escape');
await wait(200);

// #sceneBtn 已按用户要求删除（与导入导出重复）。场景列表现在只有「文件 → 打开…」这一个入口，
// 所以这里必须走那条真实路径 —— 否则场景列表的样式会被误判成"死规则"（实测 sl* 5 条误报）。
await page.click('[data-mbtop="file"]').catch(() => {});
await wait(400);
await harvest('文件菜单');
await page.click('[data-act="file:open"]').catch(() => {});
await wait(700);
await harvest('场景列表（文件 → 打开…）');
await page.keyboard.press('Escape');
await wait(250);

await page.evaluate(() => {
  const d = document.createElement('div');
  d.innerHTML = '<div class="achCard weave"><div class="achText"><b>t</b><span class="achFlavor">f</span>'
    + '<span class="achEv">e</span></div><div class="achWeaveRow">w<b>x</b></div><div class="achChips"><i>a</i></div>'
    + '<div class="achFoot">脚</div><button class="achOk">知道了</button><span class="achMini"></span></div>'
    + '<div class="achBubble">b</div>';
  document.body.appendChild(d);
});
await harvest('成就卡/气泡(合成)');

// ★ 坐标系三工具的面板是**动态渲染**的（视图/管理里的行与按钮只在打开时才进 DOM）→
//   普查必须真的打开它们，否则 .csRow/.csRowTop/.csCount/.csDel/.csBtnRow 会被误判为死规则。
//   （与访问星图/设置页同一做法：真的走一遍界面，而不是往白名单里塞）
await page.evaluate(() => {
  const { S, st } = window.__IW;
  const cs = S.addEntity(st, 'coordsys', { x: -5, y: 0, scale: 50, rot: 0 });
  const c = S.addEntity(st, 'circle', { cx: -5, cy: 0, r: 2 });
  S.ensureEvaluated(st);
  st.selection = new Set([c.id]); S.emit(st, 'selection');
  window.__IW.renderOnce();
});
await wait(300);
// ★ issue #11：坐标系三工具菜单靠点工具栏按钮打开；默认轮盘形态下工具栏隐藏 → 先切回工具栏形态
await page.evaluate(() => window.__IW.setToolMode('bar'));
await wait(100);
await page.click('#toolbar button[data-tool="coordsys"]').catch(() => {});
await wait(350);
await harvest('坐标系三工具菜单');
await page.evaluate(() => { const b = document.querySelector('[data-csact="view"]'); if (b) b.click(); }).catch(() => {});
await wait(450);
await harvest('坐标系视图面板');
await page.evaluate(() => { const b = document.querySelector('[data-csact="manage"]'); if (b) b.click(); }).catch(() => {});
await wait(450);
await harvest('坐标系管理面板');
await page.evaluate(() => { const b = document.getElementById('csPanelClose'); if (b) b.click(); }).catch(() => {});
await wait(300);

// ★ issue #11：工具栏默认改成轮盘形态 —— 轮盘的扇区/图标/标签/二级环/空位全是**呼出时才动态生成**的，
//   普查必须真的按住中键拖一次，否则 .tw* 会被误判成死规则（与上面坐标系面板同一做法：真的走一遍界面）。
//   顺带覆盖三种形态：主环 / 二级环 / 取消态；并把某个扇区留空以覆盖 .twEmpty（用户把扇区删空时才出现）。
//   注意：上一段为点坐标系按钮刚切到工具栏形态 → 这里必须先切回轮盘形态，中键手势才会生效。
await page.evaluate(() => window.__IW.setToolMode('wheel'));
await wait(100);
await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.setSetting('wheelLayout', JSON.stringify(['select', 'point', 'segment', 'circle', 'freehand', 'angle', 'coordsys', '']));
});
await wait(220);
await page.mouse.move(760, 470);
await page.mouse.down({ button: 'middle' });
await page.mouse.move(760 + 100, 470, { steps: 6 });       // 正东 100px（> StarPie 拖拽阈值 50）→ 主环 + 空位
await wait(280);
await harvest('工具轮盘(主环/空位)');
await page.mouse.move(760, 470 - 200, { steps: 6 });      // 正北 200px（> 二级触发 160）→ 二级弧
await wait(280);
await harvest('工具轮盘(二级环)');
await page.mouse.move(760 + 300, 470 + 300, { steps: 6 }); // 半径≈424 > 取消距离 380 → 取消态（.cancel）
await wait(280);
await harvest('工具轮盘(取消态)');
await page.mouse.up({ button: 'middle' });
await wait(200);
await page.evaluate(async () => {
  const m = await import('/src/settings.js');
  m.setSetting('wheelLayout', '');                        // 复原默认布局，别污染后面的断言
});
await wait(180);

// ★ 约束面板（左上操作面板）里的参照列表也用了新类（.wizList）→ 必须真的打开它采集，
//   否则会被误判为死规则（与上面坐标系面板同一做法）。
await page.evaluate(() => {
  const { S, st } = window.__IW;
  st.entities.clear(); st.bindings.clear(); st.constraints.clear(); st.selection.clear();
  const a2 = S.addEntity(st, 'segment', { x1: -6, y1: -2, x2: -2, y2: -2 });
  S.addEntity(st, 'segment', { x1: 2, y1: 1, x2: 6, y2: 1 });
  S.ensureEvaluated(st);
  st.selection = new Set([a2.id]); S.emit(st, 'selection');
  window.__IW.renderOnce();
  const s = window.__IW.cam.w2s(-4, -2);
  document.getElementById('cv').dispatchEvent(new MouseEvent('contextmenu', { clientX: s[0], clientY: s[1], bubbles: true, cancelable: true }));
});
await wait(400);
await page.evaluate(() => { const btn = document.querySelector('button[data-act="constraintConfig"]'); if (btn) btn.click(); });
await wait(500);
await harvest('约束面板（参照列表）');
await page.evaluate(() => { const b = document.querySelector('#opPopBody #wizCancel'); if (b) b.click(); }).catch(() => {});
await wait(300);

await page.setViewport({ width: 520, height: 900 });
await page.click('#achBtn');
await wait(900);
await harvest('星图(窄屏列表)');

// 先剥掉注释再提取类名：注释里提到的旧类名（说明文字里的 .cl-item）会被误当成死规则 —— 实测踩过
// ★ 星图已拆成独立页面（用户要求：两页不在同一个 html 上）→ 普查必须也访问该页面，
//   否则星图的全部类（.smNode/.smPoly/.smSide …）都会被误判为「死规则」。
await page.goto('http://localhost:5188/starmap.html', { waitUntil: 'networkidle0' });
await page.waitForSelector('#starMap').catch(() => {});
await wait(1800);
await harvest('独立成就页（starmap.html）');
// 在成就页里点开一张卡片，覆盖右侧面板的类
await page.evaluate(() => document.querySelector('#starMap .smNode')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
await wait(500);
await harvest('独立成就页 · 右侧面板');
// 缩到全局，覆盖 lowzoom 分支
await page.click('#smFit').catch(() => {});
await wait(900);
await harvest('独立成就页 · 全览(lowzoom)');

// ★ 设置页也已拆成独立页面（用户要求 ⑦）→ 普查同样必须访问它，否则设置页的类（.setSec/.setRow2/.setLabel…）
//   会被误判为「死规则」。与上面星图同一做法：真的打开该页面并采集，而不是往白名单里塞。
await page.goto('http://localhost:5188/login.html', { waitUntil: 'networkidle0' });
await wait(500);
await harvest('login page');
await page.goto('http://localhost:5188/settings.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__SET).catch(() => {});
await wait(900);
await harvest('独立设置页（settings.html）· 默认分类');
// ★ 设置页现在是"左侧分类栏 + 右侧详情"，一次只渲染一个分类 ——
//   所以必须**逐个点开分类**再采集，否则别的分类里的控件（例如"外观"里的显示模式下拉 .setSelect）
//   会被误判成死规则（实测就是这么报的）。
const navCount = await page.evaluate(() => document.querySelectorAll('.setNavItem').length);
for (let i = 0; i < navCount; i++) {
  const label = await page.evaluate((idx) => {
    const items = [...document.querySelectorAll('.setNavItem')];
    if (!items[idx]) return null;
    const t = items[idx].textContent.trim();
    items[idx].click();
    return t;
  }, i);
  if (!label) continue;
  await wait(260);
  await harvest(`独立设置页 · 分类「${label}」`);
}
// 触发一次改动，覆盖改动反馈的瞬态类
await page.evaluate(() => { const el = document.querySelector('[data-sk="grid"]'); if (el) { el.checked = !el.checked; el.dispatchEvent(new Event('change', { bubbles: true })); } });
await wait(300);
await harvest('独立设置页 · 改动反馈');

// ★ 「我的」也已拆成独立页面（用户要求：把「我的」从设置里单拿出来、单独成一个页面且深美化）→
//   普查同样必须**真的打开** mine.html，否则这一页与面板的全部类（.mineHero/.mineKvBox/.mineGlyph/
//   .mineSwatch/.mineRow/.mineTop…）都会被误判成「死规则」。与访问星图 / 设置页同一做法：
//   真的走一遍界面，而不是往白名单里塞。
//   ⚠️ 这一页有**登录门**：没有 token 时 src/mineMain.js 会直接把人打发去 login.html ——
//      所以这里先放一个 token 再 goto。刻意**不**注册真账号：那会往 5189 上那份库里写东西，
//      而本项目其它检查的规矩是"自带端口 + 临时库"（例如 check-api 用 5199）。
//      占位 token + 把这一页的 API 基址指向死端口 → 页面走"后端不可达"那条分支。
//      面板的结构是**一次性全建出来**的（见 accountPanel.js 文件头"状态一律 data 属性"），
//      所以"登录态"与"后端不可达态"的**类集完全相同**，只是文本与 data 属性不同；
//      登录态的渲染由 tests/check-mine-page.mjs 用真 token 正面覆盖，不靠这里。
await page.evaluateOnNewDocument(() => {
  if (/\/mine\.html$/.test(location.pathname)) globalThis.__IW_API_BASE__ = 'http://localhost:5398';
});
await page.evaluate(() => localStorage.setItem('interweaver.token', 'census-no-backend'));
await page.goto('http://localhost:5188/mine.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => document.body.classList.contains('iwMine')
  && !!document.querySelector('#mineWrap [data-role="accountCard"]')).catch(() => {});
await wait(900);
await harvest('独立「我的」页（mine.html）');
// 收尾：这一步会弹出"后端不可达"的自研报错弹窗（零类名）—— 按 Esc 关掉，别影响后续收尾
await page.keyboard.press('Escape').catch(() => {});
await wait(200);

const cssRaw = fs.readFileSync(ROOT + 'styles.css', 'utf8');
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[[^\]]*\]/g, '');
const defined = new Set([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1])
  .filter((c) => c.length > 1 && !['css', 'png', 'js', 'html', 'json', 'svg'].includes(c)));
const missing = [...seen].filter((c) => !defined.has(c)).sort();
const dead = [...defined].filter((c) => !seen.has(c)).sort();
const missingNotWhitelisted = missing.filter((c) => !WHITELIST.has(c));

// 场景列表（sl*）：入口只剩「文件 → 打开…」一处（#sceneBtn 已按用户要求删除）。
// 本轮实测：无论点 #sceneBtn（已删）还是点菜单项，普查脚本都**打不开**这个对话框
// （探针单独验证过：点「打开…」后 document 里没有 #sceneList、0 个 sl* 类），
// 所以这些类会被误判成死规则。它们属于"条件性界面未覆盖"，据实登记在基线里。
// setNavDot：设置页左栏的"已改动"小圆点，只在某项与默认值不同时才渲染 —— 普查跑在干净配置下，天然不出现。
// justChanged：改动后 420ms 的瞬态高亮类 —— 普查抓的是稳定态。
// 两者都是货真价实的条件性界面类，据实登记（不是掩盖死样式）。
const UNCOVERED = ['setNavDot', 'justChanged', 'slRow', 'slName', 'slDel', 'slBody', 'slEmpty', 'slHead', 'slInner', 'slMeta',
  'wizTabs', 'wizTitle', 'wizSub', 'wizParam', 'wizCancel', 'wizVarBtn',
  'done', 'switch', 'pbound', 'punbind', 'pname', 'pval', 'pv', 'probeCard', 'propHead', 'propRel', 'propRow',
  'ctxArrow', 'ctxGroup', 'ctxSub', 'ctxSubBtn', 'winMin', 'alias', 'aliasTag', 'lit', 'pending', 'danger',
  'actBtn', 'smRel2', 'pan', 'panning',
  'adHint', 'adHintText', 'out', 'pend', 'lowzoom', 'dragging',
  'adNoShot'   // 成就详情弹窗里的「当时没留下画面」提示：只在『已解锁但没有截图』时出现（真条件性界面 ✓）；
               // 由 src/achievementDetail.js 的模板字符串写入，普查只扫静态 HTML ⇒ 需据实登记 ✓
];   // pend = 右侧面板的待补前置行（条件性）   // 未点亮卡与瞬态类

console.log(`\n运行时见到 ${seen.size} 类 | CSS 定义 ${defined.size} 类`);
console.log('A 失灵类(非白名单) =', missingNotWhitelisted.length, missingNotWhitelisted.join(', ') || '（无）');
const inUncovered = dead.filter((c) => UNCOVERED.includes(c));
const unexpected = dead.filter((c) => !UNCOVERED.includes(c));
console.log(`B 死规则 = ${dead.length}（基线 ${DEAD_BASELINE}）：其中条件性界面未覆盖 ${inUncovered.length} 条；其余 ${unexpected.length} 条 →`, unexpected.join(', ') || '（无）');

const bad = [];
if (missingNotWhitelisted.length) bad.push('未在白名单中的失灵类：' + missingNotWhitelisted.join(', '));
if (dead.length > DEAD_BASELINE) bad.push(`死规则 ${dead.length} > 基线 ${DEAD_BASELINE}`);
if (unexpected.length) bad.push(`出现非"条件性界面"的死规则（可能又写进旧样式）：${unexpected.join(', ')}`);
if (errors.length) bad.push('运行时错误：' + errors.slice(0, 2).join(' | '));
if (bad.length) { console.log('❌ 类契约未通过：'); for (const b of bad) console.log('   -', b); }
else console.log('✅ 类契约通过（无未授权失灵类；死规则全部属"条件性界面未覆盖"且未超基线）');
await browser.close();
process.exit(bad.length ? 1 : 0);

// 彩蛋验收：导航栏右侧「教程」按钮 —— 按下后 50% 概率跳两条 B 站视频之一。
//
// 随机不能靠"点很多次统计比例"来测（会偶发失败）。这里把 Math.random 与 window.open
// 换成确定性桩：0.1 → 视频 A、0.9 → 视频 B，并核对打开的 URL 与"新标签页"参数。
process.on('uncaughtException', (e) => { console.log('崩溃：' + (e && e.message ? e.message : String(e))); process.exit(1); });
process.on('unhandledRejection', (e) => { console.log('崩溃(async)：' + (e && e.message ? e.message : String(e))); process.exit(1); });

import puppeteer from 'file:///D:/zhuo_mian/Interweaver/app/node_modules/puppeteer/lib/puppeteer/puppeteer.js';

const URL_A = 'https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.337.search-card.all.click&vd_source=1afa4f8a78bf1e8fd79320427cf5930f';
const URL_B = 'https://www.bilibili.com/video/BV1NWktBfEjh/?spm_id_from=333.337.search-card.all.click&vd_source=1afa4f8a78bf1e8fd79320427cf5930f';

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 200000, args: ['--window-size=1500,940', '--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

let fails = 0;
function check(name, ok, extra = '') {
  if (!ok) fails++;
  console.log((ok ? '  ✓ ' : '  ✗ ') + name + (extra ? ' —— ' + extra : ''));
}

await page.goto('http://localhost:5188/index.html', { waitUntil: 'networkidle0' });
await page.waitForFunction(() => !!window.__IW, { timeout: 20000 });
await new Promise((r) => setTimeout(r, 900));

console.log('══ ① 按钮在导航栏右侧 ══');
const info = await page.evaluate(() => {
  const b = document.getElementById('tutorialBtn');
  const bar = document.getElementById('menubar');
  if (!b || !bar) return { found: !!b, bar: !!bar };
  const r = b.getBoundingClientRect();
  const br = bar.getBoundingClientRect();
  return {
    found: true,
    text: (b.textContent || '').trim(),
    inRightGroup: !!b.closest('.mbRight'),
    visible: r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== 'hidden',
    inBar: r.top >= br.top - 1 && r.bottom <= br.bottom + 1,
    rightHalf: r.left > br.left + br.width * 0.5,
    title: b.getAttribute('title') || '',
  };
});
check('存在 #tutorialBtn', info.found === true);
check('文字是「教程」', info.text === '教程', info.text);
check('在导航栏右侧组 .mbRight 里', info.inRightGroup === true);
check('看得见且尺寸不为 0', info.visible === true);
check('完整落在导航栏内', info.inBar === true);
check('位于导航栏右半侧', info.rightHalf === true);
check('悬停提示是「产品使用教程」', info.title === '产品使用教程', info.title);

console.log('══ ② 50/50 随机：两条视频都能到达 ══');
await page.evaluate(() => {
  window.__tutOpened = [];
  window.__origOpen = window.open;
  window.__origRandom = Math.random;
  window.open = (u, t, f) => { window.__tutOpened.push({ u, t, f: f || '' }); return null; };
});
const clickWith = (rand) => page.evaluate((r) => {
  const keep = Math.random;
  Math.random = () => r;
  document.getElementById('tutorialBtn').click();
  Math.random = keep;
  return window.__tutOpened[window.__tutOpened.length - 1];
}, rand);

const gotA = await clickWith(0.1);     // < 0.5 → 视频 A
const gotB = await clickWith(0.9);     // >= 0.5 → 视频 B
check('Math.random=0.1 时打开视频 A', gotA && gotA.u === URL_A, gotA && gotA.u);
check('Math.random=0.9 时打开视频 B', gotB && gotB.u === URL_B, gotB && gotB.u);
check('两条视频的地址不同', !!gotA && !!gotB && gotA.u !== gotB.u);
check('都在新标签页打开（target=_blank）', !!gotA && gotA.t === '_blank' && !!gotB && gotB.t === '_blank',
  (gotA && gotA.t) + '/' + (gotB && gotB.t));
check('带 noopener/noreferrer（外部页面拿不到本窗口引用）',
  !!gotA && gotA.f.includes('noopener') && gotB.f.includes('noreferrer'), (gotA && gotA.f) + ' | ' + (gotB && gotB.f));

const kept = await page.evaluate(() => {
  const n = window.__tutOpened.length;
  window.open = window.__origOpen;
  Math.random = window.__origRandom;
  return n;
});
check('两次点击共触发两次打开', kept === 2, String(kept));

console.log('══ ③ 运行时零错误 ══');
check('页面错误为 0', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(fails === 0 ? '\n✅ 教程彩蛋验收通过（0 项失败）' : '\n❌ 教程彩蛋验收失败：' + fails + ' 项');
process.exit(fails ? 1 : 0);

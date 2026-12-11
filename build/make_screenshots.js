/* 重新生成 README 截图（示例数据，420 宽整页）。
   跑法：node build/make_screenshots.js   （先 python build/build_single.py）
   六张：今日首页 / 血压报告 / 化验趋势 / 透析趋势 / 用药页 / 费用页。 */
'use strict';
const { chromium } = require('playwright');
const path = require('path');
const { appUrl } = require('./_app_url');

const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
const SHOTS = [
  ['01-bp-today', '#/bp/today'],
  ['02-bp-report', '#/bp/report'],
  ['03-labs-trend', '#/labs/trend'],
  ['04-dialysis-trend', '#/dialysis/trend'],
  ['05-meds-today', '#/bp/meds'],
  ['06-expense', '#/me/expense'],
];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#saveBp', { state: 'visible', timeout: 20000 });
  /* 走 UI 载入示例（有确认框，自动接受） */
  p.on('dialog', d => d.accept());
  await p.goto(appUrl() + '#/me/data', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#btnDemoLoad', { state: 'visible', timeout: 20000 });
  await p.click('#btnDemoLoad');
  await p.waitForTimeout(800);
  for (const [name, hash] of SHOTS) {
    await p.goto(appUrl() + hash, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(1200);
    await p.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
    console.log('已生成 ' + name + '.png');
  }
  console.log(errs.length ? '⚠ JS 报错：' + errs.join(' | ') : '零 JS 报错');
  await b.close();
  process.exit(errs.length ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
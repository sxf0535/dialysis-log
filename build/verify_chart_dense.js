/* 密集图表验收：>120 点不画 dot 时，图表级「就近取点」仍要取对点。
   旧实现遍历 .pt 找 dot，密集时一个都没有 → nearest 恒 0，点哪都读最旧一点。
   路径：血压趋势「全部 + 按日」（150 天 > 120 点）。
   跑法：node build/verify_chart_dense.js（先重建单文件产物） */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

(async () => {
  const b = await chromium.launch();
  let pass = 0, fail = 0;
  const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : '')); };
  /* 150 天、每天一条晨起血压 */
  const bp = [];
  for (let i = 149; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i); d.setHours(7, 10, 0, 0);
    bp.push({ id: 'bp' + i, at: d.toISOString(), sys: 130 + (i % 7), dia: 80 + (i % 5), hr: 70, ctx: 'morning' });
  }
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, timezoneId: 'Asia/Shanghai' });
  await ctx.addInitScript((rows) => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [2, 4, 6] }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: rows, sessions: [], labs: [],
      meds: [], medChanges: [], events: [], expenses: [],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  }, bp);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(appUrl() + '#/bp/today', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#trendChart svg', { state: 'visible', timeout: 20000 });
  await p.click('[data-range="0"]');
  await p.click('[data-agg="day"]');
  await p.waitForTimeout(600);
  const nPts = await p.evaluate(() => document.querySelectorAll('#trendChart .pt').length);
  ck('150 点确实不画 dot（走进密集分支）', nPts === 0, nPts);
  const read = () => p.evaluate(() => (document.getElementById('trendRead') || {}).textContent || '');
  const def = await read();           // 默认读数 = 最新一天
  ck('默认读数是最新一天', def.length > 0, def);
  const box = await p.evaluate(() => {
    const r = document.querySelector('#trendChart svg').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await p.mouse.click(box.x + box.w * 0.97, box.y + box.h / 2);
  await p.waitForTimeout(250);
  const right = await read();
  ck('点右缘仍读最新一天（旧实现会读最旧）', right === def, { def, right });
  await p.mouse.click(box.x + box.w * 0.03, box.y + box.h / 2);
  await p.waitForTimeout(250);
  const left = await read();
  ck('点左缘读最旧一天（与最新不同）', left !== def && left.length > 0, { def, left });
  ck('零 JS 错误', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
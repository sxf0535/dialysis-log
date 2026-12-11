/* 抽屉竞态验收：关旧抽屉立即开新抽屉，240ms 延迟隐藏不能把新抽屉的遮罩/本体藏掉。
   路径：化验月度档案 → 明细抽屉 → 「修改本批」（closeSheet 旧 + openSheet 新 同帧）。
   跑法：node build/verify_sheet_race.js（先重建单文件产物） */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const b = await chromium.launch();
  let pass = 0, fail = 0;
  const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : '')); };
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
  await ctx.addInitScript((d) => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [2, 4, 6] }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: [], sessions: [],
      labs: [{ id: 'l1', month: d.slice(0, 7), date: d, val: { k: 5.2 }, note: '', src: [], edited: false }],
      meds: [], medChanges: [], events: [], expenses: [],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  }, today());
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(appUrl() + '#/labs/archive', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-labopen="l1"]', { state: 'visible', timeout: 20000 });
  await p.click('[data-labopen="l1"]');
  await p.waitForSelector('#ldEdit', { state: 'visible', timeout: 10000 });
  /* 关明细 + 开修改同帧发生 */
  await p.click('#ldEdit');
  await p.waitForTimeout(350);   // 越过 240ms 延迟隐藏
  const st = await p.evaluate(() => ({
    scrimHidden: document.getElementById('scrim').hasAttribute('hidden'),
    scrimOn: document.getElementById('scrim').classList.contains('on'),
    editOn: !!document.querySelector('#labSheet.on'),
    editHidden: (document.getElementById('labSheet') || {}).hasAttribute?.('hidden') ?? null,
    detailOn: !!document.querySelector('#labDetail.on'),
  }));
  ck('新抽屉开着', st.editOn && st.editHidden === false, st);
  ck('遮罩没被旧 timeout 藏掉', !st.scrimHidden && st.scrimOn, st);
  ck('旧抽屉已关', !st.detailOn, st);
  /* 点遮罩能关掉新抽屉（遮罩失效时这条会挂） */
  await p.click('#scrim', { position: { x: 5, y: 5 } });
  await p.waitForTimeout(350);
  const after = await p.evaluate(() => ({
    editOn: !!document.querySelector('#labSheet.on'),
    scrimHidden: document.getElementById('scrim').hasAttribute('hidden'),
  }));
  ck('点遮罩关闭新抽屉生效', !after.editOn && after.scrimHidden, after);
  ck('零 JS 错误', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
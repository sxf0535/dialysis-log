/* IDH 症状记录入口验收（2026-12-11 第五批）：
   日历 → 日详情 → 记症状 → 选症状保存 → 写入场次 events type:'idh'；
   日详情显示症状行；可删除。趋势页「症状记过才算」从此有数据来源。
   跑法：node build/verify_idh_entry.js（先重建单文件产物） */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const b = await chromium.launch();
  let pass = 0, fail = 0;
  const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : '')); };
  const D = today();
  const ago = ms => new Date(Date.now() - ms).toISOString();
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, timezoneId: 'Asia/Shanghai' });
  await ctx.addInitScript((o) => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [2, 4, 6], scheduleDetail: {} }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: [],
      sessions: [{ id: 's1', date: o.d, shift: 'PM', status: 'done',
        startAt: o.start, endAt: o.end, startAtSrc: 'auto', endAtSrc: 'auto',
        pre: { sys: 150, dia: 90 }, post: { sys: 125, dia: 80 }, rx: {},
        intra: [{ time: '14:00', sys: 120, dia: 75 }], events: [], medsGiven: [] }],
      labs: [], meds: [], medChanges: [], events: [], expenses: [],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  }, { d: D, start: ago(3 * 3600000), end: ago(3 * 3600000 - 4 * 3600000) });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  await p.goto(appUrl() + '#/dialysis/calendar', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector(`.cal-cell[data-date="${D}"]`, { state: 'visible', timeout: 20000 });
  await p.click(`.cal-cell[data-date="${D}"]`);
  await p.waitForSelector('#dayIdh', { state: 'visible', timeout: 10000 });
  ck('日详情有「记症状」入口', true);
  await p.click('#dayIdh');
  await p.waitForSelector('#idhSave', { state: 'visible', timeout: 10000 });
  /* 不选症状直接保存 → 拦 */
  await p.click('#idhSave');
  await p.waitForTimeout(250);
  const errTxt = await p.evaluate(() => (document.getElementById('idhErr') || {}).textContent || '');
  ck('没选症状被拦', /至少选一个/.test(errTxt), errTxt);
  await p.click('#idhChips [data-sym="头晕"]');
  await p.click('#idhChips [data-sym="出冷汗"]');
  await p.click('#idhSave');
  await p.waitForTimeout(600);
  const ev = await p.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return ((a.sessions || [])[0] || {}).events || [];
  });
  ck('症状写入场次 events type=idh', ev.length === 1 && ev[0].type === 'idh', ev);
  ck('症状内容与时辰带全', ev[0].note === '头晕、出冷汗' && /^\d{2}:\d{2}$/.test(ev[0].time || ''), ev[0]);
  const dayTxt = await p.evaluate(() => document.body.innerText);
  ck('日详情显示症状行', dayTxt.includes('症状 头晕、出冷汗'), dayTxt.slice(0, 60));
  /* 删除 */
  await p.click('[data-idhdel]');
  await p.waitForTimeout(600);
  const ev2 = await p.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return ((a.sessions || [])[0] || {}).events || [];
  });
  ck('症状可删除', ev2.length === 0, ev2);
  ck('零 JS 错误', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
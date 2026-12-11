/* 小修组合验收（2026-12-11 第二批共有修复）：
   1) 复诊摘要用药调整不再双重转义（& < > 显示原字符）
   2) 导入 fileInput 复位：同一文件选两次都触发确认
   3) 点排班格不绕过时长范围校验
   4) 透析页 medsGiven 含 null 不整页崩溃
   跑法：node build/verify_small_fixes.js（先重建单文件产物） */
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { appUrl } = require('./_app_url');

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const b = await chromium.launch();
  let pass = 0, fail = 0;
  const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : '')); };
  const D = today();
  /* 种子用相对现在的偏移（过去 2h/1h、场次 3h 前做 24 分钟），避免固定钟点在不同运行时刻变成"未来记录" */
  const ago = ms => new Date(Date.now() - ms).toISOString();
  const ctx = await b.newContext({ viewport: { width: 420, height: 900 }, timezoneId: 'Asia/Shanghai' });
  await ctx.addInitScript((o) => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [2, 4, 6], scheduleDetail: {} }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [],
      bp: [
        { id: 'b1', at: o.a7, sys: 130, dia: 80, hr: 70, ctx: 'morning' },
        { id: 'b2', at: o.a8, sys: 135, dia: 85, hr: 72, ctx: 'morning' }
      ],
      sessions: [
        { id: 's1', date: o.d, shift: 'PM', status: 'done', startAt: o.sStart, endAt: '', startAtSrc: 'auto', endAtSrc: '', medsGiven: [null, { name: '甲药', dose: '1g' }], pre: { sys: 150, dia: 90 }, rx: {}, post: {}, intra: [], events: [] },
        { id: 's2', date: o.y, shift: 'PM', status: 'done', startAt: o.yStart, endAt: o.yEnd, startAtSrc: 'auto', endAtSrc: 'auto', medsGiven: [], pre: {}, rx: {}, post: {}, intra: [], events: [] }
      ],
      labs: [], meds: [],
      medChanges: [{ id: 'mc1', date: o.d, medId: 'm0', from: 'A&B', to: 'C<D', basisMetric: '', basisValue: null, decidedBy: '', recheckDue: o.d, result: '', verdict: '' }],
      events: [], expenses: [],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  }, { d: D, y: (() => { const d = new Date(Date.now() - 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })(),
       a7: ago(2 * 3600000), a8: ago(3600000), sStart: ago(3600000), sEnd: ago(3600000 - 24 * 60000),
       yStart: ago(27 * 3600000), yEnd: ago(27 * 3600000 - 24 * 60000) });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));

  /* 1) 摘要双重转义 */
  await p.goto(appUrl() + '#/me/summary', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(900);
  const sumTxt = await p.evaluate(() => document.body.innerText);
  ck('摘要显示原字符 A&B → C<D', sumTxt.includes('A&B') && sumTxt.includes('C<D'), sumTxt.slice(0, 80));
  ck('摘要没有转义实体残留', !sumTxt.includes('&amp;') && !sumTxt.includes('&lt;'), '');

  /* 4) medsGiven 含 null 不崩（「本次用药」行在日历日详情抽屉里） */
  await p.goto(appUrl() + '#/dialysis/calendar', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector(`.cal-cell[data-date="${D}"]`, { state: 'visible', timeout: 15000 });
  await p.click(`.cal-cell[data-date="${D}"]`);
  await p.waitForTimeout(700);
  const diaTxt = await p.evaluate(() => document.body.innerText);
  ck('透析日详情无 errbox', !diaTxt.includes('页面渲染出错'), diaTxt.slice(0, 60));
  ck('本次用药行带 null 守卫（? 占位）', diaTxt.includes('本次用药') && diaTxt.includes('?'), '');

  /* 3) 排班格时长校验 */
  await p.goto(appUrl() + '#/me/profile', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#pf-hours', { state: 'visible', timeout: 15000 });
  await p.fill('#pf-hours', '99');
  await p.click('#pfSchedule .sched-cell[data-dow="2"]');
  await p.waitForTimeout(400);
  const toastTxt = await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '');
  ck('越界时长被拦（toast 提示范围）', /0\.25–12|0\.5–12/.test(toastTxt), toastTxt);
  const sched = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).profile.scheduleDetail || {});
  ck('越界时未写库', !sched['2'], sched);

  /* 2) fileInput 复位：同一文件两次都弹确认 */
  const tmp = path.join(os.tmpdir(), 'ha_import_test.json');
  fs.writeFileSync(tmp, JSON.stringify({ schema: 2, kind: 'dialysis-health-archive', bp: [], sessions: [], labs: [] }));
  let dialogs = 0;
  p.on('dialog', d => { dialogs++; d.dismiss(); });
  await p.goto(appUrl() + '#/me/data', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#fileInput', { state: 'attached', timeout: 15000 });
  await p.setInputFiles('#fileInput', tmp);
  await p.waitForTimeout(600);
  await p.setInputFiles('#fileInput', tmp);
  await p.waitForTimeout(600);
  ck('同一文件选两次都触发导入确认', dialogs === 2, dialogs);
  fs.unlinkSync(tmp);

  /* 5) 6 秒内连删两条：撤销一次恢复全部（旧实现前一条撤销被覆盖丢失） */
  await p.goto(appUrl() + '#/bp/today', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-del]', { state: 'visible', timeout: 15000 });
  await p.click('[data-del="b1"]');
  await p.waitForTimeout(250);
  await p.click('[data-del="b2"]');
  await p.waitForTimeout(250);
  const delToast = await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '');
  ck('连删两条 toast 报 2 条', /已删除 2 条/.test(delToast), delToast);
  await p.click('#toast button');
  await p.waitForTimeout(500);
  const bpBack = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).bp.length);
  ck('撤销一次恢复全部两条', bpBack === 2, bpBack);

  /* 6) 编辑血压：未来测量时间被拦 */
  await p.click('[data-edit="b1"]');
  await p.waitForSelector('#ed-at', { state: 'visible', timeout: 10000 });
  const tm = new Date(Date.now() + 86400000);
  const fut = `${tm.getFullYear()}-${String(tm.getMonth() + 1).padStart(2, '0')}-${String(tm.getDate()).padStart(2, '0')}T09:00`;
  await p.fill('#ed-at', fut);
  await p.click('#edSave');
  await p.waitForTimeout(300);
  const edErr = await p.evaluate(() => (document.getElementById('ed-err') || {}).textContent || '');
  ck('未来测量时间被拦', /未来/.test(edErr), edErr);
  await p.click('#edClose');
  await p.waitForTimeout(300);

  /* 7) 0.4h（24 分钟）场次能直接保存（旧下限 0.5 恒报越界）。
     昨天的场次走 日历→日详情→修改（今天已结束场次走 topEnded 布局，没有 #hdEdit） */
  const Y = await p.evaluate(() => { const d = new Date(Date.now() - 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await p.goto(appUrl() + '#/dialysis/calendar', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector(`.cal-cell[data-date="${Y}"]`, { state: 'visible', timeout: 15000 });
  await p.click(`.cal-cell[data-date="${Y}"]`);
  await p.waitForSelector('#dayEdit', { state: 'visible', timeout: 10000 });
  await p.click('#dayEdit');
  await p.waitForSelector('#fSave', { state: 'visible', timeout: 10000 });
  await p.click('#fSave');
  await p.waitForTimeout(600);
  const st7 = await p.evaluate(() => ({
    err: document.body.innerText.includes('超出范围') || document.body.innerText.includes('页面渲染出错'),
    sheetHidden: (document.getElementById('hdSheet') || {}).hasAttribute?.('hidden') ?? false
  }));
  ck('24 分钟场次保存不报时长越界', !st7.err && st7.sheetHidden, st7);

  /* 8) 结束后键盘槽残留：透析中选干体重格 → 结束 → 按键应写进可见的涨水量格 */
  await p.goto(appUrl() + '#/dialysis/session', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#sNext', { state: 'visible', timeout: 15000 });
  await p.click('#sNext');           // 第 7 段把日期停在昨天，拨回今天（今天这场进行中）
  await p.waitForTimeout(400);
  await p.waitForSelector('[data-qk="dw"]', { state: 'visible', timeout: 15000 });
  await p.click('[data-qk="dw"]');
  await p.click('#qPad [data-qkey="6"]');
  await p.click('#qPad [data-qkey="0"]');
  await p.click('[data-qk="uf"]');
  await p.click('#qPad [data-qkey="2"]');
  await p.click('#qMain');           // 结束透析
  await p.waitForTimeout(600);
  await p.click('#qPad [data-qkey="1"]');
  await p.waitForTimeout(300);
  const slots = await p.evaluate(() => [...document.querySelectorAll('.slot')].map(s => ({
    k: s.dataset.qk, v: (s.querySelector('.v') || {}).textContent || '',
    sel: s.getAttribute('aria-selected'), dis: s.getAttribute('aria-disabled')
  })));
  const gain = slots.find(s => s.k === 'gain');
  ck('结束后按键写进可见的涨水量格', gain && gain.v === '1', slots);
  const selSlot = slots.find(s => s.sel === 'true');
  ck('选中格不是只读格', selSlot && selSlot.dis === 'false', selSlot);

  /* 9) 投影行「透析」跳转：先把本次页停到昨天，再点投影行应回到今天（死事件修复） */
  await p.click('#sPrev');
  await p.waitForTimeout(400);
  await p.goto(appUrl() + '#/bp/today', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('[data-proj]', { state: 'visible', timeout: 15000 });
  await p.click('[data-proj]');
  await p.waitForTimeout(600);
  const nav = await p.evaluate(() => ({
    hash: location.hash,
    label: ((document.querySelector('#sPrev + span') || {}).textContent || '')
  }));
  const md = `${new Date().getMonth() + 1}/${new Date().getDate()}`;
  ck('投影跳转回到今天场次（ha:openSession 有监听）', nav.hash.indexOf('#/dialysis/session') === 0 && nav.label === md, nav);

  ck('零 JS 错误', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
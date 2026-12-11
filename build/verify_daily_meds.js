/* 「今日 → 用药」验收
   覆盖：一级今日/分段血压·用药·报告 / 只列 scope=other / 胶囊点选 +「记录用药」/
        补记时间 / 撤销与改剂量 / 同名药在别的分类不挡新增 / 默认候选 /
        管理抽屉里停用后可删除 / 不写血压记录 / 调整历史跳转 / 降压药仍在血压页 / 零 JS 错误 */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const p2 = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };

(async () => {
  const D = todayStr();
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
  const errs = [];
  await ctx.addInitScript(() => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [] }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: [], sessions: [], labs: [],
      meds: [
        { id: 'm1', name: '碳酸氢钠片', dose: '0.5g', scope: 'other', start: '2026-12-01' },
        { id: 'm2', name: '叶酸片', dose: '5mg', scope: 'other', start: '2026-12-01' },
        { id: 'm3', name: '氨氯地平', dose: '100mg', scope: 'daily', start: '2026-12-01' },
        { id: 'm4', name: '促红素', dose: '4000IU', scope: 'dialysis', start: '2026-12-01' },
        /* 复现用户报的 bug：别的分类里有同名药，但清单里根本没有 */
        { id: 'm5', name: '碳酸氢钠片', dose: '0.5g', scope: 'dialysis', start: '2026-12-01' }
      ],
      medChanges: [], events: [], expenses: [],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(500);

  const tabNames = await p.evaluate(() => [...document.querySelectorAll('#tabbar button[data-tab]')].map(e => e.textContent.trim()));
  ck('A1 一级标签改成「今日」', tabNames[0] === '今日' && tabNames.length === 4, tabNames.join('/'));
  const segNames = await p.evaluate(() => [...document.querySelectorAll('.segmented button')].map(e => e.textContent.trim()));
  ck('A2 分段=血压 / 用药 / 报告', segNames.join('/') === '血压/用药/报告', segNames.join('/'));

  await p.evaluate(() => { location.hash = '#/bp/meds'; });
  await p.waitForTimeout(600);
  const cards = await p.evaluate(() => [...document.querySelectorAll('.card-hd h2')].map(e => e.textContent.trim()));
  ck('B1 用药页三卡：今日用药 / 用药流水账 / 调整历史', cards.join('/') === '今日用药/用药流水账/调整历史', cards.join('/'));
  ck('B1b 标题行两个按钮，管理为 ghost',
    await p.evaluate(() => {
      const a = document.querySelector('#dmAdd'), m = document.querySelector('#dmManage');
      return !!a && !!m && m.classList.contains('ghost') && a.closest('.card-hd') === m.closest('.card-hd');
    }));
  const note = await p.evaluate(() => document.querySelector('.dmnote').textContent.replace(/\s+/g, ''));
  ck('B2 顶部说明已缩短', note === '只记降压药、透析用药以外的日常用药。', note);
  ck('B2b 新增用药按钮在首屏卡标题上', await p.evaluate(() => !!document.querySelector('.card-hd #dmAdd')));
  const pills = await p.evaluate(() => [...document.querySelectorAll('.dmpill [data-dmpick]')].map(e => e.textContent.trim().replace(/\s+/g, ' ')));
  ck('B3 只列不绑血压/透析的药，胶囊显示', pills.join('/') === '碳酸氢钠片 0.5g/叶酸片 5mg', pills.join('/'));
  const zero = await p.evaluate(() => ({
    txt: document.querySelector('#viewRoot').innerText,
    tile: document.querySelector('.tile-v').textContent.trim()
  }));
  ck('B4 删掉「今天没记」，不写漏服/应服', !/今天没记|漏服|应服/.test(zero.txt), '');

  /* 内嵌点选 →「记录用药」 */
  ck('B5 按钮叫「记录用药」，未选时不可按',
    await p.evaluate(() => document.querySelector('#dmSave').textContent.trim() === '记录用药' && document.querySelector('#dmSave').disabled));
  await p.click('[data-dmpick="m1"]'); await p.waitForTimeout(300);
  ck('B6 点胶囊是选中不是直接记',
    await p.evaluate(() => document.querySelector('[data-dmpick="m1"]').getAttribute('aria-pressed') === 'true'
      && document.querySelector('.dmpill').classList.contains('picked')
      && JSON.parse(localStorage.getItem('healthArchive.v2')).events.length === 0
      && document.querySelector('#dmSave').textContent.trim() === '记录用药（1 种）'));
  await p.click('#dmSave'); await p.waitForTimeout(500);
  const one = await p.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return { n: a.events.length, e: a.events[0], bp: a.bp.length,
      pill: document.querySelector('.dmpill').textContent.replace(/\s+/g, ' ') };
  });
  ck('B7 按「记录用药」后落库（药名/剂量/本地日）', one.n === 1 && one.e.title === '碳酸氢钠片' && one.e.note === '0.5g' && one.e.date === D, JSON.stringify(one.e));
  ck('B8 ★ 不生成血压记录（与血压解绑）', one.bp === 0, one.bp);
  ck('B9 胶囊内显示已服次数与时刻', /已服 1 次/.test(one.pill) && /\d{2}:\d{2}/.test(one.pill), one.pill);
  ck('B10 记完清空点选', await p.evaluate(() => document.querySelector('#dmSave').disabled));

  /* 一次记两种 */
  await p.click('[data-dmpick="m1"]'); await p.click('[data-dmpick="m2"]'); await p.waitForTimeout(300);
  await p.click('#dmSave'); await p.waitForTimeout(500);
  const batch = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).events.map(e => e.title));
  ck('B11 多选型一次记下同一时刻', batch.length === 3 && batch.filter(x => x === '叶酸片').length === 1, batch.join('/'));

  /* 补记时间 */
  await p.click('#dmManual'); await p.waitForTimeout(300);
  await p.selectOption('#dmMMed', 'm2');
  await p.fill('#dmMTime', '09:30');
  await p.click('#dmMSave'); await p.waitForTimeout(500);
  const manual = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).events.filter(e => e.title === '叶酸片'));
  ck('B12 补记时间按本地时刻落库', manual.some(e => new Date(e.at).getHours() === 9 && new Date(e.at).getMinutes() === 30),
    manual.map(e => e.at).join('/'));

  /* 改剂量 / 撤销 */
  await p.click('[data-dmrow="m1"]'); await p.waitForTimeout(300);
  await p.click('[data-dmee]'); await p.waitForTimeout(300);
  await p.fill('#dmEDose', '1g');
  await p.click('#dmESave'); await p.waitForTimeout(500);
  ck('B13 改剂量只改事件不动清单', await p.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return a.events.some(e => e.title === '碳酸氢钠片' && e.note === '1g')
      && a.meds.find(m => m.id === 'm1').dose === '0.5g';
  }));
  await p.click('#dmClose'); await p.waitForTimeout(300);
  await p.click('[data-dmrow="m1"]'); await p.waitForTimeout(300);
  const beforeUndo = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).events.filter(e => e.title === '碳酸氢钠片').length);
  p.once('dialog', d => d.accept());
  await p.click('[data-dmde]'); await p.waitForTimeout(500);
  ck('B14 撤销走墓碑且计数回落', await p.evaluate(n => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return a.events.filter(e => e.title === '碳酸氢钠片').length === n - 1 && Object.keys(a.meta.deleted || {}).length >= 1;
  }, beforeUndo));
  await p.click('#dmClose'); await p.waitForTimeout(300);

  /* ★ 用户报的 bug：别的分类有同名药，也不能挡住新增 */
  await p.click('#dmAdd'); await p.waitForTimeout(300);
  await p.click('[data-dmcand]'); await p.waitForTimeout(200);
  const form = await p.evaluate(() => ({ n: document.querySelector('#dmFName').value, d: document.querySelector('#dmFDose').value }));
  ck('B15 碳酸氢钠片默认候选一键带入', form.n === '碳酸氢钠片' && form.d === '0.5g', JSON.stringify(form));
  const beforeAdd = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.length);
  await p.fill('#dmFName', '维生素C');
  await p.fill('#dmFDose', '100mg');
  await p.click('#dmFSave'); await p.waitForTimeout(500);
  const added = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.find(m => m.name === '维生素C'));
  ck('B16 ★ 别的分类有同名药时仍能添加（旧版误报「已有」）',
    !!added && added.scope === 'other' && await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.length) === beforeAdd + 1,
    JSON.stringify(added));

  /* 同一清单里重名才提示，且不新增 */
  await p.click('#dmAdd'); await p.waitForTimeout(300);
  await p.fill('#dmFName', '碳酸氢钠');
  await p.fill('#dmFDose', '0.5g');
  await p.click('#dmFSave'); await p.waitForTimeout(500);
  ck('B17 同一清单里的相似名不新增', await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.filter(m => m.scope === 'other' && m.name.indexOf('碳酸氢钠') === 0).length === 1));

  /* 管理抽屉：停用 → 删除 */
  await p.click('#dmManage'); await p.waitForTimeout(300);
  ck('B18a 管理入口收进抽屉，不单占页面板块',
    await p.evaluate(() => !!document.querySelector('#dmSheet:not([hidden]) [data-dmstop="m2"]')));
  p.once('dialog', d => d.accept(D));
  await p.click('[data-dmstop="m2"]'); await p.waitForTimeout(500);
  ck('B18 停用写日期而不是删记录', await p.evaluate(D => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return a.meds.find(m => m.id === 'm2').end === D && !!document.querySelector('[data-dmdel="m2"]');
  }, D));
  const beforeDel = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).events.length);
  p.once('dialog', d => d.accept());
  await p.click('[data-dmdel="m2"]'); await p.waitForTimeout(500);
  const afterDel = await p.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return { has: a.meds.some(m => m.id === 'm2'), n: a.events.length, tomb: Object.keys(a.meta.deleted || {}).length };
  });
  ck('B19 ★ 停用药可删除，历史服药记录保留', !afterDel.has && afterDel.n === beforeDel && afterDel.tomb >= 1, JSON.stringify(afterDel));
  await p.click('#dmClose'); await p.waitForTimeout(300);

  /* 补记到昨天 */
  await p.click('[data-dmday="-1"]'); await p.waitForTimeout(400);
  await p.click('[data-dmpick="m1"]'); await p.click('#dmSave'); await p.waitForTimeout(500);
  const yz = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).events.filter(e => e.title === '碳酸氢钠片'));
  const yesterday = new Date(new Date(`${D}T12:00:00`).getTime() - 86400000);
  const yKey = `${yesterday.getFullYear()}-${p2(yesterday.getMonth() + 1)}-${p2(yesterday.getDate())}`;
  ck('B20 过去日期补记落在那天', yz.some(e => e.date === yKey), yKey + ' / ' + yz.map(e => e.date).join(','));

  await p.click('#dmToAdjust'); await p.waitForTimeout(500);
  ck('B21 调整历史跳到验血页', await p.evaluate(() => location.hash === '#/labs/meds' && document.querySelector('#mcAdd') !== null));

  await p.evaluate(() => { location.hash = '#/bp/today'; }); await p.waitForTimeout(600);
  const bp = await p.evaluate(() => ({
    cards: [...document.querySelectorAll('.card-hd h2')].map(e => e.textContent.trim()),
    meds: [...document.querySelectorAll('#medChips [data-med]')].map(e => e.dataset.med)
  }));
  ck('B22 血压卡名与降压药三 chip 不变', bp.cards[0] === '血压' && bp.meds.join('/') === '氨氯地平/缬沙坦/硝苯地平',
    bp.cards[0] + ' / ' + bp.meds.join('/'));
  const feedText = await p.evaluate(() => [...document.querySelectorAll('#viewRoot .lrow')]
    .filter(e => /服药/.test(e.innerText)).map(e => e.innerText.replace(/\s+/g, ' ')).join(' | '));
  ck('B23 日常药在今日记录里不写「未关联血压」', /日常用药/.test(feedText) && !/未关联血压/.test(feedText), feedText.slice(0, 80));

  /* ── 近 7 天流水账：独立档案，避免被前面的操作污染 ── */
  const ctx2 = await b.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Shanghai' });
  const errs2 = [];
  await ctx2.addInitScript(() => {
    const pad = n => String(n).padStart(2, '0');
    const day = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    const at = (d, hhmm) => { const [y, m, dd] = d.split('-').map(Number); const [h, mi] = hhmm.split(':').map(Number);
      return new Date(y, m - 1, dd, h, mi).toISOString(); };
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [] }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: [], sessions: [], labs: [],
      meds: [{ id: 'm1', name: '碳酸氢钠片', dose: '0.5g', scope: 'other', start: '2026-01-01' },
             { id: 'm2', name: '叶酸片', dose: '5mg', scope: 'other', start: '2026-01-01' }],
      medChanges: [], events: [
        { id: 'h2', date: day(-2), type: 'medTaken', title: '碳酸氢钠片', note: '0.5g', at: at(day(-2), '08:10'), kind: 'daily' },
        { id: 'h8', date: day(-8), type: 'medTaken', title: '碳酸氢钠片', note: '0.5g', at: at(day(-8), '08:10'), kind: 'daily' },
        { id: 'h3', date: day(-3), type: 'medTaken', title: '氨氯地平', note: '100mg', at: at(day(-3), '09:00') },
        { id: 'h4', date: day(-4), type: 'medTaken', title: '叶酸片', note: '5mg', at: at(day(-4), '20:05') }
      ],
      expenses: [], meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  });
  const q = await ctx2.newPage();
  q.on('pageerror', e => errs2.push(e.message));
  q.on('console', m => { if (m.type() === 'error') errs2.push(m.text()); });
  await q.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await q.waitForTimeout(500);
  await q.evaluate(() => { location.hash = '#/bp/meds'; });
  await q.waitForTimeout(600);
  const led = await q.evaluate(() => [...document.querySelectorAll('[data-dmjump]')].map(e => e.innerText.replace(/\s+/g, ' ')));
  ck('B25 流水账只列近 7 天内的日常药（8 天前 / 降压药不列）',
    led.length === 2 && led.some(x => /碳酸氢钠片/.test(x)) && led.some(x => /叶酸片/.test(x))
      && !led.some(x => /氨氯地平/.test(x)), led.join(' | '));
  ck('B26 老数据无 kind 标记但药名在清单里 → 仍列出', led.some(x => /叶酸片/.test(x)), led.join(' | '));
  ck('B27 流水账只读：行上没有改/删按钮', await q.evaluate(() =>
    [...document.querySelectorAll('[data-dmjump]')].every(e => !e.querySelector('button'))));
  const d2 = await q.evaluate(() => { const d = new Date(); d.setHours(12,0,0,0); d.setDate(d.getDate()-2);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; });
  await q.click('[data-dmjump="h2"]'); await q.waitForTimeout(500);
  ck('B28 ★ 点流水账一行 → 日期切到那天 + 抽屉打开',
    await q.evaluate(d => document.querySelector('.dmd .sub').textContent.trim() === d
      && !document.querySelector('#dmSheet').hasAttribute('hidden')
      && /碳酸氢钠片/.test(document.querySelector('#dmSheet').innerText), d2), d2);
  await q.click('#dmClose'); await q.waitForTimeout(300);
  const afterJump = await q.evaluate(() => [...document.querySelectorAll('[data-dmjump]')].length);
  ck('B29 跳到过去日期后流水账仍是近 7 天（不随日期切换缩水）', afterJump === 2, afterJump);
  ck('B30 流水账环境零 JS 错误', errs2.length === 0, errs2.join(' | '));
  await ctx2.close();

  ck('B24 零 JS 错误', errs.length === 0, errs.join(' | '));
  await ctx.close(); await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

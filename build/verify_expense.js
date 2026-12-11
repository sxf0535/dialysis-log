/* 费用板块验收（我的 → 费用）
   覆盖：5 类固定原因 / 两格金额（原价+自费）键盘切换与位数上限 / 自费>原价拦截 /
        本地日统计（自费与原价分开累计）/ 改删 / 老记录无原价兼容 / 云同步字段归一 */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };

(async () => {
  /* ── A 计算/schema 层（纯 node） ── */
  const { EXPENSE_REASONS, ARRAY_KEYS, ID_PREFIX, emptyArchive, normalize } = await import('../app/js/schema.js');
  ck('A1 五个固定原因', EXPENSE_REASONS.map(x => x.id).join(',') === 'hd,hdmed,lab,daily,other', EXPENSE_REASONS.map(x => x.name).join('/'));
  ck('A2 expenses 进入 ARRAY_KEYS（participates 云合并）', ARRAY_KEYS.includes('expenses'));
  ck('A3 前缀 ex 不撞其它', ID_PREFIX.expenses === 'ex');
  const a = emptyArchive();
  ck('A4 emptyArchive 带 expenses', Array.isArray(a.expenses));
  const n = normalize({ expenses: [{ date: '2026-12-05', reason: 'hd', amount: 380 }] });
  ck('A5 normalize 补 id/updatedAt', !!n.expenses[0].id && n.expenses[0].id.startsWith('ex') && !!n.expenses[0].updatedAt,
    JSON.stringify(n.expenses[0]));
  const n2 = normalize({ expenses: [{ date: '2026-12-05', reason: 'hd', amount: 140, origAmount: 520 }] });
  ck('A6 normalize 保留 origAmount（新增可选字段不进迁移）', n2.expenses[0].origAmount === 520 && n2.schema === 2,
    JSON.stringify(n2.expenses[0]) + ' schema=' + n2.schema);

  /* ── B UI 层 ── */
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Shanghai' });
  const errs = [];
  await ctx.addInitScript(() => {
    localStorage.setItem('healthArchive.v2', JSON.stringify({
      schema: 2, kind: 'dialysis-health-archive',
      profile: { schedule: [] }, targets: {}, prefs: {},
      dryWeights: [], prescriptions: [], bp: [], sessions: [], labs: [], meds: [], medChanges: [], events: [],
      /* 老记录：没有 origAmount，用来验兼容 */
      expenses: [{ id: 'exold', date: '2026-12-01', reason: 'hd', amount: 88.5, note: '老记录', updatedAt: '2026-12-01T00:00:00.000Z' }],
      meta: { savedAt: '', rev: 0, deleted: {} }
    }));
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(400);
  await p.evaluate(() => { location.hash = '#/me/expense'; });
  await p.waitForTimeout(500);

  const cards = await p.evaluate(() => [...document.querySelectorAll('.card-hd h2')].map(e => e.textContent.trim()));
  ck('B1 三张卡齐全', ['记一笔', '本月账本', '最近记录'].every(t => cards.includes(t)), cards.join('/'));
  const reasons = await p.evaluate(() => [...document.querySelectorAll('#exReasons [data-reason]')].map(e => e.dataset.reason));
  ck('B2 五个原因都是可点 chip', reasons.join(',') === 'hd,hdmed,lab,daily,other', reasons.join(','));
  ck('B3 默认选中透析费', await p.evaluate(() => document.querySelector('[data-reason="hd"]').getAttribute('aria-pressed')) === 'true');

  const slots = await p.evaluate(() => [...document.querySelectorAll('#exSlots [data-exslot]')].map(e => ({
    k: e.dataset.exslot, kk: e.querySelector('.k').textContent.trim(), on: e.getAttribute('aria-selected')
  })));
  ck('B4 两格金额：原价 + 自费，默认键盘写自费',
    slots.length === 2 && slots[0].kk === '原价' && slots[1].kk === '自费'
    && slots[0].on === 'false' && slots[1].on === 'true', JSON.stringify(slots));

  const key = async k => { await p.click(`#exPad [data-exkey="${k}"]`); };
  const pick = async which => { await p.click(`#exSlots [data-exslot="${which}"]`); };
  const readSlot = () => p.evaluate(() => ({
    orig: document.querySelector('[data-exslot="orig"] .v').textContent.trim(),
    self: document.querySelector('[data-exslot="self"] .v').textContent.trim(),
    origOn: document.querySelector('[data-exslot="orig"]').getAttribute('aria-selected'),
    confirm: document.querySelector('#exConfirm').textContent.trim(),
    btn: document.querySelector('#exSave').textContent.trim()
  }));

  /* 金额规则：整数 5 位 + 小数 2 位（自费格） */
  for (const k of '123456') await key(k);
  let s = await readSlot();
  ck('B5 整数最多 5 位（第 6 位被吞）', s.self === '12345', s.self);
  await key('back'); await key('back');
  await key('.'); await key('7'); await key('8'); await key('9');
  s = await readSlot();
  ck('B6 小数最多 2 位', s.self === '123.78', s.self);

  /* 切到原价格：键盘从此只写原价，自费格不动 */
  await pick('orig');
  s = await readSlot();
  ck('B7 点格子切到原价格（高亮互换）', s.origOn === 'true' && s.self === '123.78', JSON.stringify(s));
  for (const k of '520') await key(k);
  s = await readSlot();
  ck('B8 键盘写进原价格，自费不受影响', s.orig === '520' && s.self === '123.78', JSON.stringify(s));
  ck('B9 确认行带原因+自费+原价+医保', /透析费/.test(s.confirm) && /自费/.test(s.confirm) && /123\.78/.test(s.confirm)
    && /原价/.test(s.confirm) && /520/.test(s.confirm) && /医保/.test(s.confirm) && /396\.22/.test(s.confirm), s.confirm);

  /* 自费 > 原价：拦下不落库 */
  await pick('orig'); await key('back'); await key('back'); await key('back'); await key('1'); await key('0'); await key('0');
  s = await readSlot();
  ck('B10 原价改小后确认行提示自费高于原价', s.orig === '100' && /自费高于原价/.test(s.confirm), s.confirm);
  await p.click('#exSave'); await p.waitForTimeout(400);
  const blocked = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses.length);
  ck('B11 自费高于原价时不保存（还是 1 条老记录）', blocked === 1, blocked);

  /* 改回 520 保存 */
  await pick('orig'); await key('back'); await key('back'); await key('back');
  for (const k of '520') await key(k);
  await pick('self');
  await p.click('#exSave'); await p.waitForTimeout(500);
  const afterSave = await p.evaluate(() => {
    const ar = JSON.parse(localStorage.getItem('healthArchive.v2'));
    const e = ar.expenses.find(x => x.id !== 'exold');
    return {
      n: ar.expenses.length,
      e,
      slot: document.querySelector('[data-exslot="self"] .v').textContent.trim(),
      origSlot: document.querySelector('[data-exslot="orig"] .v').textContent.trim(),
      tiles: [...document.querySelectorAll('.tile-k')].map(e => e.textContent.trim()),
      monthText: [...document.querySelectorAll('#viewRoot .card')][1].innerText
    };
  });
  ck('B12 保存落库：自费 123.78 + 原价 520', afterSave.n === 2 && afterSave.e && afterSave.e.amount === 123.78
    && afterSave.e.origAmount === 520 && afterSave.e.reason === 'hd', JSON.stringify(afterSave.e));
  ck('B13 保存后两格都复位', afterSave.slot === '—' && afterSave.origSlot === '—', afterSave.slot + '/' + afterSave.origSlot);
  ck('B14 账本四块瓦片：本月/今年 × 自费/原价',
    ['本月自费', '本月原价', '今年自费', '今年原价'].every(t => afterSave.tiles.includes(t)), afterSave.tiles.join('/'));
  ck('B15 原价合计只算填了原价的（520.00，不是 608.50）', /520\.00/.test(afterSave.monthText), '');
  ck('B16 医保估算写进账本脚注', /医保/.test(afterSave.monthText) && /396\.22/.test(afterSave.monthText), '');

  /* 老记录行：只有自费，不显示原价行 */
  const oldRow = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('#viewRoot .card:last-child .lrow')];
    const r = rows.find(x => /88\.50/.test(x.innerText));
    return r ? { text: r.innerText, l2: [...r.querySelectorAll('.main .l2')].map(e => e.textContent.trim()) } : null;
  });
  ck('B17 老记录不显示原价/医保行', !!oldRow && !/原价/.test(oldRow.text) && oldRow.l2.length === 0, JSON.stringify(oldRow));

  /* 改：点某行的「改」，两格都回填 */
  await p.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-exedit]')];
    const btn = rows.find(b => b.dataset.exedit !== 'exold');
    btn.click();
  });
  await p.waitForTimeout(400);
  const editing = await p.evaluate(() => ({
    orig: document.querySelector('[data-exslot="orig"] .v').textContent.trim(),
    self: document.querySelector('[data-exslot="self"] .v').textContent.trim(),
    btn: document.querySelector('#exSave').textContent.trim(),
    on: document.querySelector('[data-exslot="self"]').getAttribute('aria-selected')
  }));
  ck('B18 修改回填两格金额 + 按钮文案 + 键盘回到自费格',
    editing.orig === '520' && editing.self === '123.78' && editing.btn === '保存修改' && editing.on === 'true',
    JSON.stringify(editing));

  /* 编辑时把原价清空 → 落库应为 null（不能残留旧值） */
  await pick('orig');
  for (let i = 0; i < 3; i++) await key('back');
  await p.click('#exSave'); await p.waitForTimeout(500);
  const cleared = await p.evaluate(() => {
    const ar = JSON.parse(localStorage.getItem('healthArchive.v2'));
    const e = ar.expenses.find(x => x.id !== 'exold');
    return { n: ar.expenses.length, orig: e.origAmount, amount: e.amount };
  });
  ck('B19 清空原价后落库为 null（走 upsert 不新增）', cleared.n === 2 && cleared.orig === null && cleared.amount === 123.78,
    JSON.stringify(cleared));

  /* 删：接受 confirm（删老记录） */
  p.once('dialog', d => d.accept());
  await p.evaluate(() => document.querySelector('[data-exdel="exold"]').click());
  await p.waitForTimeout(500);
  const del = await p.evaluate(() => {
    const ar = JSON.parse(localStorage.getItem('healthArchive.v2'));
    return { n: ar.expenses.length, tomb: Object.keys(ar.meta.deleted || {}).length };
  });
  ck('B20 删除走墓碑（不直接消失）', del.n === 1 && del.tomb >= 1, JSON.stringify(del));

  /* 零 JS 错误 */
  ck('B21 零 JS 错误', errs.length === 0, errs.join(' | '));
  await ctx.close(); await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();

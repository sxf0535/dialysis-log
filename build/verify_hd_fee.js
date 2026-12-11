/* 透析页「透析费用」板块验收（现场手输版，去掉清单模板）
   覆盖：卡片位置 / 与费用页共用的原因菜单+双格+键盘 / 自费必填、原价可空 /
        自费高于原价拦下 / 保存写 expenses（血滤改备注、药费另一笔）/ 这天已记列表 /
        与「我的→费用」同一本账 / 草稿按日期隔离 / 历史补记写在该日 /
        320 窄屏不溢出 / 零 JS 错误 */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const p2 = n => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const dayStr = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };

const seed = {
  schema: 2, kind: 'dialysis-health-archive',
  profile: { schedule: [2, 4, 6] }, targets: {}, prefs: {},
  dryWeights: [], prescriptions: [], bp: [], sessions: [], labs: [],
  meds: [], medChanges: [], events: [], expenses: [],
  feeTemplates: [
    { id: 'ft1', name: '旧模板', reason: 'hd', amount: 140, origAmount: null, note: '', rev: 1 }
  ],
  meta: { savedAt: '', rev: 0, deleted: {} }
};

async function makePage(b, data, errs, width = 390) {
  const ctx = await b.newContext({ viewport: { width, height: 844 }, timezoneId: 'Asia/Shanghai' });
  await ctx.addInitScript((s) => localStorage.setItem('healthArchive.v2', JSON.stringify(s)), data);
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(450);
  await p.evaluate(() => { location.hash = '#/dialysis/session'; });
  await p.waitForTimeout(600);
  return p;
}
const key = async (p, k) => { await p.click(`#hfPad [data-hfkey="${k}"]`); await p.waitForTimeout(60); };
const pickReason = async (p, id) => { await p.click(`#hfReasons [data-reason="${id}"]`); await p.waitForTimeout(80); };
const typeNum = async (p, s) => { for (const c of s) await key(p, c); };
const slots = p => p.evaluate(() => ({
  orig: document.querySelector('[data-hfslot="orig"] .v')?.textContent.trim(),
  self: document.querySelector('[data-hfslot="self"] .v')?.textContent.trim(),
  confirm: document.querySelector('#hfConfirm')?.textContent.trim(),
  btn: document.querySelector('#hfSave')?.textContent.trim()
}));

(async () => {
  const D = todayStr();
  const b = await chromium.launch();

  /* ── 主流程 ── */
  const errs = [];
  const p = await makePage(b, JSON.parse(JSON.stringify(seed)), errs);

  const cards = await p.evaluate(() => [...document.querySelectorAll('.card-hd h2')].map(e => e.textContent));
  ck('B1 三张卡顺序：透析记录 / 透析费用 / 最近场次',
    cards.join('/') === '透析记录/透析费用/最近场次', cards.join('/'));

  const reasons = await p.evaluate(() => [...document.querySelectorAll('#hfReasons [data-reason]')].map(e => e.dataset.reason));
  ck('B2 五个固定原因齐（和费用页同一套）', reasons.join(',') === 'hd,hdmed,lab,daily,other', reasons.join(','));

  const noTemplate = await p.evaluate(() => !document.querySelector('[data-hfee]') && !document.querySelector('#hfeeAdd'));
  ck('B3 清单模板已去掉（无胶囊、无加项按钮）', noTemplate);

  const s0 = await slots(p);
  const defReason = await p.evaluate(() => document.querySelector('#hfReasons [aria-pressed="true"]')?.dataset.reason);
  ck('B4 默认透析费+自费格+按钮文案', defReason === 'hd' && s0.btn === '记下这笔费用' && s0.self === '—', JSON.stringify({ defReason, ...s0 }));

  /* 自费必填：空金额点保存不写库 */
  await p.click('#hfSave'); await p.waitForTimeout(200);
  const emptyN = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses.length);
  ck('B5 自费没填不让保存', emptyN === 0, 'n=' + emptyN);

  /* 血滤那笔：自费 140 + 原价 520 + 备注 */
  await typeNum(p, '140');
  await p.click('[data-hfslot="orig"]'); await p.waitForTimeout(80);
  await typeNum(p, '520');
  await p.fill('#hfNote', '血滤');
  const sf = await slots(p);
  ck('B6 双格录入+确认行带医保估算', sf.orig === '520' && sf.self === '140' && /医保 380\.00/.test(sf.confirm), JSON.stringify(sf));

  await p.click('#hfSave'); await p.waitForTimeout(400);
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses);
  ck('B7 血滤费写库：金额/原价/日期/备注都对',
    saved.length === 1 && saved[0].amount === 140 && saved[0].origAmount === 520 && saved[0].date === D && saved[0].note === '血滤', JSON.stringify(saved[0]));
  ck('B8 保存后草稿清空（可连续记第二笔）',
    (await slots(p)).self === '—' && (await slots(p)).orig === '—');

  /* 这次有帕利：透析药费 36.5，原价留空 */
  await pickReason(p, 'hdmed');
  await typeNum(p, '36.5');
  await p.click('#hfSave'); await p.waitForTimeout(400);
  const saved2 = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses);
  const hm = saved2.find(x => x.reason === 'hdmed');
  ck('B9 透析药费：原价留空为 null，分类正确',
    saved2.length === 2 && hm && hm.amount === 36.5 && hm.origAmount === null && hm.date === D, JSON.stringify(hm));

  const rec = await p.evaluate(() => document.querySelector('.hfee-rec')?.innerText || '');
  ck('B10 这天已记列表出现两笔+原价', /已记/.test(rec) && /透析药费/.test(rec) && /原价/.test(rec), rec.slice(0, 100));

  /* 校验：自费高于原价当场拦 */
  await typeNum(p, '600');
  await p.click('[data-hfslot="orig"]'); await p.waitForTimeout(80);
  await typeNum(p, '500');
  await p.click('#hfSave'); await p.waitForTimeout(200);
  const afterBad = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses.length);
  const badConfirm = (await slots(p)).confirm;
  ck('B11 自费高于原价不落库，确认行提示', afterBad === 2 && /高于原价/.test(badConfirm), badConfirm);

  /* 与费用页同一本账 */
  await p.evaluate(() => { location.hash = '#/me/expense'; });
  await p.waitForTimeout(500);
  const exText = await p.evaluate(() => document.querySelector('#viewRoot').innerText);
  ck('B12 费用页账本读得到透析页记的血滤费', /血滤/.test(exText) && /140/.test(exText), exText.slice(0, 90));
  ck('B13 主流程零 JS 错误', errs.length === 0, errs.join(' | '));

  /* ── 历史日期补记 + 草稿按日期隔离 ── */
  const errs2 = [];
  const d2 = JSON.parse(JSON.stringify(seed));
  const p2p = await makePage(b, d2, errs2);
  const prev = dayStr(-1);
  /* 今天先敲一半草稿 */
  await typeNum(p2p, '99');
  await p2p.click('#sPrev'); await p2p.waitForTimeout(500);
  const prevSlot = await slots(p2p);
  ck('B14 翻到昨天草稿不串台（金额清空）', prevSlot.self === '—' && prevSlot.orig === '—', JSON.stringify(prevSlot));

  /* 昨天记一笔 */
  await typeNum(p2p, '200');
  await p2p.click('#hfSave'); await p2p.waitForTimeout(350);
  const prevSaved = await p2p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses);
  ck('B15 历史补记写在昨天', prevSaved.length === 1 && prevSaved[0].date === prev && prevSaved[0].amount === 200, JSON.stringify(prevSaved[0]));

  /* 翻回今天，刚才那半截草稿还在 */
  await p2p.click('#sNext'); await p2p.waitForTimeout(500);
  const backToday = await slots(p2p);
  ck('B16 翻回今天草稿仍在（按日期隔离）', backToday.self === '99', JSON.stringify(backToday));
  ck('B17 历史补记零 JS 错误', errs2.length === 0, errs2.join(' | '));

  /* ── 320 窄屏排版 ── */
  const errs3 = [];
  const p3 = await makePage(b, JSON.parse(JSON.stringify(seed)), errs3, 320);
  const overflow = await p3.evaluate(() => {
    const c = [...document.querySelectorAll('.card')].find(x => x.querySelector('h2')?.textContent === '透析费用');
    return { cardW: Math.round(c.getBoundingClientRect().width), scrollW: c.scrollWidth, clientW: c.clientWidth };
  });
  ck('B18 320 窄屏卡片无横向溢出', overflow.scrollW <= overflow.clientW + 1, JSON.stringify(overflow));
  ck('B19 320 窄屏零 JS 错误', errs3.length === 0, errs3.join(' | '));

  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

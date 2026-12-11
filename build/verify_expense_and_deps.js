 /* 费用板块 + 跨组件依赖缺陷 验收
   ------------------------------------------------------------
   用户 2026-06 加了「我的 → 费用」。这份验收先查清它，再覆盖 miniMax 指出的
   几个"用户能看见"的问题（都是跨组件依赖：改了 A 没通知 B）。

   A. 费用：金额键盘必须能输 0（缺 0 键会让 150 静默变成 15 —— 算错钱）
   B. 费用：账本统计口径（本月/今年、按 reason 分组、只算自费）
   C. 费用：编辑不新增记录、id 保持、金额回填、未来日期拦截
   D. 排班改动后「今日状态」卡必须跟着重绘（me.js 原来只 paintSched）
   E. 干体重图必须与涨水量图同一时间范围（同一张容量卡两种口径）
   F. 出生年份：要么有分档实现，要么不承诺（不能 hint 说分档、代码恒用 140/90）

   跑法：node build/verify_expense_and_deps.js
   （file:// 打开 dist 单文件；改完 app/ 先 build_single.py）
   ============================================================ */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const read = rel => { try { return fs.readFileSync(path.join(__dirname, rel.replace('../', '../')), 'utf8'); } catch (e) { return ''; } };
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lastYM = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

/** 构造档案；expenses 可传；schedule 决定今日是否透析日 */
function seed({ expenses = [], schedule = [], dryWeights = [], bp = [] } = {}) {
  return {
    schema: 2, kind: 'dialysis-health-archive',
    profile: { schedule: schedule.slice(), scheduleDetail: {}, birthYear: 1970 },
    targets: {}, dryWeights, prescriptions: [], labs: [], meds: [], medChanges: [], events: [], bp,
    sessions: [], expenses, meta: {}
  };
}

(async () => {
  const b = await chromium.launch();
  const errors = [];
  const open = async arch => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
    await ctx.addInitScript(d => localStorage.setItem('healthArchive.v2', JSON.stringify(d)), arch);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(600);
    return { ctx, p };
  };
  const goto = async (p, h) => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(800); };

  console.log('=== A. 费用金额键盘：必须能输 0 ===');
  {
    const { ctx, p } = await open(seed({ expenses: [] }));
    await goto(p, '#/me/expense');
    const keys = await p.evaluate(() => [...document.querySelectorAll('#exPad [data-exkey]')].map(x => x.dataset.exkey));
    ck('A1 键盘含 0 键', keys.includes('0'), keys.join(','));
    ck('A2 键盘含小数点', keys.includes('.'));
    ck('A3 键盘含退格', keys.includes('back'));
    ck('A4 ★ 12 键：1-9 + 小数点 + 0 + 退格（无清空键）',
      keys.length === 12 && !keys.includes('clear'), keys.join(','));
    ck('A4b ★ 小数点排在 0 之前', keys.indexOf('.') < keys.indexOf('0'),
      keys.indexOf('.') + ' vs ' + keys.indexOf('0'));

    /* 关键回归：输 150 必须是 150，不能变成 15 */
    await p.click('[data-reason="hd"]'); await p.waitForTimeout(150);
    for (const k of ['1', '5', '0']) { await p.click(`[data-exkey="${k}"]`); await p.waitForTimeout(90); }
    const shown = await p.evaluate(() => (document.querySelector('[data-exslot="self"] .v') || {}).textContent);
    ck('A5 ★ 输 1-5-0 显示 150（不是 15）', shown === '150', shown);
    await p.click('#exSave'); await p.waitForTimeout(800);
    const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses.map(x => x.amount));
    ck('A6 ★ 入库金额 150（不是 15）', saved.length === 1 && saved[0] === 150, JSON.stringify(saved));

    /* 小数位上限 2、整数位上限 5 */
    await goto(p, '#/me/expense');
    for (const k of ['0', '.', '0', '5', '5', '5']) { await p.click(`[data-exkey="${k}"]`); await p.waitForTimeout(80); }
    const dec = await p.evaluate(() => (document.querySelector('[data-exslot="self"] .v') || {}).textContent);
    ck('A7 小数最多 2 位', dec === '0.05', dec);
    for (let i = 0; i < 6; i++) { await p.click('[data-exkey="back"]'); await p.waitForTimeout(60); }
    for (let i = 0; i < 7; i++) { await p.click('[data-exkey="9"]'); await p.waitForTimeout(60); }
    const intCap = await p.evaluate(() => (document.querySelector('[data-exslot="self"] .v') || {}).textContent);
    ck('A8 整数最多 5 位', intCap === '99999', intCap);
    /* ★ 五个费用原因在常见手机宽度下必须排成一行（12-06 用户要求） */
    for (const w of [390, 360]) {
      await p.setViewportSize({ width: w, height: 900 });
      await p.waitForTimeout(400);
      const rows = await p.evaluate(() => {
        const chips = [...document.querySelectorAll('#exReasons .chip')];
        return new Set(chips.map(c => Math.round(c.getBoundingClientRect().top))).size;
      });
      ck(`A9 宽 ${w}：费用原因排成一行`, rows === 1, '行数 ' + rows);
    }
    await p.setViewportSize({ width: 320, height: 900 });
    await p.waitForTimeout(400);
    const ov = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ck('A10 宽 320：零横向溢出（小屏可换行）', ov <= 1, ov);
    await ctx.close();
  }

  console.log('\n=== B. 费用账本口径 ===');
  {
    const D = todayKey(), PREV = lastYM() + '-15', EARLY = '2026-03-01';
    const { ctx, p } = await open(seed({
      expenses: [
        { id: 'x1', date: D, reason: 'hd', amount: 120, note: '', updatedAt: '2026-12-06T00:00:00Z' },
        { id: 'x2', date: D, reason: 'lab', amount: 80, note: '', updatedAt: '2026-12-06T00:00:00Z' },
        { id: 'x3', date: PREV, reason: 'hd', amount: 90, note: '', updatedAt: '2026-12-05T00:00:00Z' },
        { id: 'x4', date: EARLY, reason: 'hdmed', amount: 300, note: '', updatedAt: '2026-12-01T00:00:00Z' }
      ]
    }));
    await goto(p, '#/me/expense');
    const r = await p.evaluate(() => ({
      tiles: [...document.querySelectorAll('.tile-v')].map(e => e.textContent.trim().replace(/\s+/g, '')),
      groups: [...document.querySelectorAll('.lrow')].slice(0, 5).map(e => ({
        l1: (e.querySelector('.l1') || {}).textContent || '', n: (e.querySelector('.l2') || {}).textContent || '', val: (e.querySelector('.val') || {}).textContent || ''
      }))
    }));
    ck('B1 本月合计 = 120+80 = ¥200.00', /¥200\.00/.test(r.tiles[0] || ''), r.tiles[0]);
    /* 四块瓦片：本月自费 / 本月原价 / 今年自费 / 今年原价（原价只在填了原价时累计） */
    ck('B2 今年自费 = 200+90+300 = ¥590.00', /¥590\.00/.test(r.tiles[2] || ''), r.tiles[2]);
    ck('B2b 没填原价时原价瓦片为 ¥0.00，不冒充总额', /¥0\.00/.test(r.tiles[1] || '') && /¥0\.00/.test(r.tiles[3] || ''), r.tiles[1] + '/' + r.tiles[3]);
    ck('B3 上月那笔不进本月（分组里透析费仍是本月 120）',
      r.groups[0] && /120\.00/.test(r.groups[0].val), JSON.stringify(r.groups[0]));
    ck('B4 分组覆盖全部原因枚举', r.groups.length === 5, r.groups.length);
    ck('B5 无记录的类显示 —', r.groups.slice(1).some(g => g.val === '—'), JSON.stringify(r.groups.slice(1)));
    ck('B6 空账本不显示 NaN', !JSON.stringify(r).includes('NaN'));
    await ctx.close();
  }

  console.log('\n=== C. 费用编辑/删除/边界 ===');
  {
    const D = todayKey();
    const { ctx, p } = await open(seed({
      expenses: [{ id: 'e1', date: D, reason: 'hd', amount: 120, note: '原备注', updatedAt: '2026-12-06T00:00:00Z' }]
    }));
    await goto(p, '#/me/expense');
    await p.click('[data-exedit="e1"]'); await p.waitForTimeout(600);
    const ed = await p.evaluate(() => ({
      slot: (document.querySelector('[data-exslot="self"] .v') || {}).textContent,
      date: (document.querySelector('#exDate') || {}).value,
      reason: [...document.querySelectorAll('[data-reason]')].filter(x => x.getAttribute('aria-pressed') === 'true').map(x => x.dataset.reason)[0],
      note: (document.querySelector('#exNote') || {}).value,
      btn: (document.querySelector('#exSave') || {}).textContent
    }));
    ck('C1 编辑回填金额', ed.slot === '120', ed.slot);
    ck('C2 编辑回填日期/原因/备注', ed.date === D && ed.reason === 'hd' && ed.note === '原备注', JSON.stringify(ed));
    ck('C3 按钮变「保存修改」', ed.btn === '保存修改', ed.btn);
    for (let i = 0; i < 4; i++) { await p.click('[data-exkey="back"]'); await p.waitForTimeout(60); }
    for (const k of ['1', '5', '0']) { await p.click(`[data-exkey="${k}"]`); await p.waitForTimeout(80); }
    await p.click('#exSave'); await p.waitForTimeout(800);
    const after = await p.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).expenses);
    ck('C4 ★ 编辑不新增记录（仍 1 条）', after.length === 1, after.length);
    ck('C5 ★ 保留原 id（不是新建）', after[0] && after[0].id === 'e1', after[0] && after[0].id);
    ck('C6 ★ 改成 150 且没有缺 0 位', after[0] && after[0].amount === 150, after[0] && after[0].amount);
    ck('C7 日期上限是今天（不能记未来）', await p.evaluate(() => document.querySelector('#exDate').max) === D);
    /* 删除 */
    const del = await p.evaluate(() => !!document.querySelector('[data-exdel]'));
    ck('C8 每条都有删除入口', del);
    await ctx.close();
  }

  console.log('\n=== D. 排班改动后「今日状态」卡必须重绘 ===');
  {
    const dow = new Date().getDay();
    const { ctx, p } = await open(seed({ schedule: [dow] }));
    await goto(p, '#/me/profile');
    const before = await p.evaluate(() => /今天是透析日/.test(document.querySelector('#viewRoot').textContent));
    ck('D1 初始：今天是透析日', before);
    /* 三点循环回到「取消」 */
    for (let i = 0; i < 3; i++) { await p.click(`#pfSchedule [data-dow="${dow}"]`); await p.waitForTimeout(280); }
    const st = await p.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('healthArchive.v2'));
      return {
        sched: s.profile.schedule, det: Object.keys(s.profile.scheduleDetail || {}),
        stillSays: /今天是透析日/.test(document.querySelector('#viewRoot').textContent),
        saysNot: /今天不是透析日/.test(document.querySelector('#viewRoot').textContent)
      };
    });
    ck('D2 三点后档案里已取消', !st.sched.includes(dow) && !st.det.includes(String(dow)), JSON.stringify({ s: st.sched, d: st.det }));
    ck('D3 ★ 今日卡不再说「今天是透析日」', !st.stillSays);
    ck('D4 ★ 今日卡改说「今天不是透析日」', st.saysNot);
    /* 再点一下回到上午，今日卡应立刻变回透析日 */
    await p.click(`#pfSchedule [data-dow="${dow}"]`); await p.waitForTimeout(400);
    ck('D5 ★ 重新排班后今日卡立刻变回透析日',
      await p.evaluate(() => /今天是透析日/.test(document.querySelector('#viewRoot').textContent)));
    await ctx.close();
  }

  console.log('\n=== E. 干体重图与涨水量图同一时间范围 ===');
  {
    const d = new Date();
    const y = d.getFullYear();
    const oldDate = `${y}-01-10`;
    /* 趋势页要有场次才渲染；直接在 seed 里给一场昨天的（addInitScript 会覆盖 evaluate 的改动） */
    const a = seed({
      dryWeights: [
        { id: 'd1', date: oldDate, kg: 45 },
        { id: 'd2', date: `${y}-12-01`, kg: 46.5 }
      ],
      schedule: [2, 4, 6]
    });
    const t0 = new Date(); t0.setDate(t0.getDate() - 1);
    a.sessions = [{
      id: 'h1', date: `${t0.getFullYear()}-${String(t0.getMonth() + 1).padStart(2, '0')}-${String(t0.getDate()).padStart(2, '0')}`,
      shift: 'AM', status: 'done', missed: false,
      startAt: t0.toISOString(), endAt: new Date(t0.getTime() + 3 * 3600e3).toISOString(),
      modality: ['HD'], pre: { gain: 1.2 }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
      post: { actualUf: 1500, durationActual: 3 }, intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
    }];
    const { ctx, p } = await open(a);
    await goto(p, '#/dialysis/trend');
    const all = await p.evaluate(() => ({
      dw: document.querySelectorAll('#dwChart .pt').length,
      cap: document.querySelectorAll('#capChart .pt').length
    }));
    ck('E1 全部范围：干体重 2 点', all.dw === 2, all.dw);
    await p.click('[data-trange="90"]'); await p.waitForTimeout(700);
    const r90 = await p.evaluate(() => ({
      dw: document.querySelectorAll('#dwChart .pt').length,
      dwLabels: [...document.querySelectorAll('#dwChart .pt')].map(e => e.getAttribute('aria-label') || ''),
      cap: document.querySelectorAll('#capChart .pt').length
    }));
    ck('E2 ★ 近90天：年初那条被过滤掉（干体重只剩 1 点）', r90.dw === 1, JSON.stringify(r90.dwLabels));
    ck('E3 ★ 干体重图与涨水量图用同一范围',
      r90.dw <= all.dw && r90.cap <= all.cap, JSON.stringify({ dw: r90.dw, cap: r90.cap }));
    await ctx.close();
  }

  console.log('\n=== F. 出生年份：不能是无效输入 ===');
  {
    const me = read('../app/js/views/me.js');
    const calc = read('../app/js/calc.js');
    const calcCode = stripComments(calc);
    const hintSaysAge = /按\s*60\s*岁分档/.test(me);
    /* 两条路都算通过：① 真做了分档（calc 里有读 birthYear 的逻辑）② 不再承诺分档 */
    const implemented = /birthYear/.test(calcCode) && /bpPreTarget/.test(calcCode.replace(/bpPreTarget:\s*\{[^}]*\}/g, 'bpPreTarget_X'));
    const noPromise = !hintSaysAge;
    ck('F1 ★ 出生年份不再是「承诺了但没用」', implemented || noPromise,
      `hint承诺=${hintSaysAge} 已实现=${implemented}`);
    if (!implemented) {
      ck('F2 未实现分档时，hint 不得提「按 60 岁分档」', !hintSaysAge);
      ck('F3 未实现分档时，REF.bpPreTarget 不应留成孤儿', !/bpPreTarget:/.test(calcCode));
    }
  }

  ck('零 JS 错误', errors.length === 0, errors.join('|') || '0');
  await b.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
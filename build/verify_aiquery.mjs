/* ============================================================
   aiQuery.js 纯函数自检（不启浏览器）
   跑法：node build/verify_aiquery.mjs
   ============================================================ */
import { aiQueryRun } from '../app/js/aiQuery.js';

let pass = 0, fail = 0;
function ck(name, cond, got) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + '  →  ' + (got === undefined ? '' : JSON.stringify(got))); }
}

const NOW = new Date('2026-12-07T10:00:00');   // 固定「今天」，否则测试随日期漂

const STATE = {
  labs: [
    { date: '2026-12-03', val: { k: 5.1, p: 1.8, hb: 108 } },
    { date: '2026-11-05', val: { k: 5.4, p: 1.9, hb: 105 } },
    { date: '2026-09-10', val: { k: 6.2, p: 2.1, hb: 99 } },
    { date: '2026-07-08', val: { k: 5.8, p: 2.0, hb: 101 } },
    { date: '2026-03-12', val: { k: 4.9, p: 1.7, hb: 96 } },
    { month: '2025-11', val: { k: 6.0, p: 2.2 } },       // 只有月份（月度档案）
    { date: '2024-01-05', val: { k: 5.5 } }              // 超出 2 年
  ],
  sessions: [
    { date: '2026-12-05', shift: 'AM', status: 'done', pre: { gain: 2.1, sys: 141, dia: 88 }, rx: { dryWt: 46.5, hours: 4 }, post: { actualUf: 2000, sys: 128, dia: 80 } },
    { date: '2026-12-03', shift: 'AM', status: 'done', pre: { gain: 3.4 }, rx: { dryWt: 46.5, hours: 4 }, post: { actualUf: 3200 } },
    { date: '2026-11-30', shift: 'AM', status: 'done', pre: { gain: 1.2 }, rx: { dryWt: 46.5, hours: 4 }, post: { actualUf: 1200 } },
    { date: '2026-11-28', shift: 'AM', status: 'missed', pre: { gain: 9.9 } }   // 未透析，应排除
  ],
  expenses: [
    { date: '2026-12-01', reason: 'transport', amount: 20 },
    { date: '2026-11-20', reason: 'transport', amount: 30 },
    { date: '2026-11-02', reason: 'drug', amount: 288.5 }
  ],
  events: [
    { date: '2026-11-15', type: 'fever', title: '发热 38.5' },
    { date: '2026-11-16', type: 'medTaken', title: '甲药' },
    { date: '2026-06-01', type: 'admit', title: '住院 3 天' }
  ]
};

const BP = [];
(function () {
  /* 造 100 天、每天一条的血压：检验「长跨度按月聚合」和「短跨度按日列」 */
  for (let i = 0; i < 100; i++) {
    const d = new Date(NOW.getTime() - i * 86400000);
    BP.push({ at: d.toISOString(), sys: 140 + (i % 7), dia: 86 + (i % 5), hr: 70, ctx: 'morning' });
  }
})();

const snap = JSON.stringify([STATE, BP]);
const q = args => aiQueryRun(STATE, BP, args, NOW);

/* ── A 化验 ── */
let r = q({ kind: 'lab', metric: '血钾', from: '2026-01-01', to: '2026-12-07' });
ck('A1 查血钾拿到 5 批（含 7 个月前的 5.8）', r.ok && /2026-07-08 5\.8/.test(r.text), r.text);
ck('A2 同一批里带了统计行（最高 6.2 / 2026-09-10）', /最高 6\.2.*2026-09-10/.test(r.text), r.text);
ck('A3 「钾」也能认（别名）', q({ kind: 'lab', metric: '钾', from: '2026-01-01' }).count === r.count, '');
ck('A4 英文 id 「K」也能认（大写转小写）', q({ kind: 'lab', metric: 'K', from: '2026-01-01' }).count === r.count, '');
ck('A5 2024 年那条不在 2026 范围里', !/2024-01-05/.test(r.text), r.text);
r = q({ kind: 'lab', metric: '血钾', from: '2025-01-01', to: '2026-12-07' });
ck('A6 月度档案只有月份也能查到（2025-11-01）', /2025-11-01 6/.test(r.text), r.text);
r = q({ kind: 'lab', metric: '铁蛋白' });
ck('A7 没有数据也要 ok=true（查了确实没有 ≠ 没查成）', r.ok && r.count === 0 && /没有/.test(r.text), r.text);
r = q({ kind: 'lab', metric: '肺功能' });
ck('A8 指标名不认识 → ok=false 并给出可查清单', !r.ok && /血钾/.test(r.text), r.text);
r = q({ kind: 'lab' });
ck('A9 不给指标名 → ok=false，不猜', !r.ok, r.text);

/* ── B 血压 ── */
r = q({ kind: 'bp', from: '2026-09-09', to: '2026-12-07' });
ck('B1 跨度 >45 天按月聚合（出现 2026-09 月行）', /2026-09 \d+ 条 均/.test(r.text), r.text.slice(0, 120));
r = q({ kind: 'bp', from: '2026-11-07', to: '2026-12-07' });
ck('B2 跨度 30 天按日列（出现 12/07 这种日行）', /12\/07/.test(r.text), r.text.slice(0, 120));
ck('B3 血压统计带均值和最高最低', /均 \d+\/\d+；最高/.test(r.text), r.text);

/* ── C 透析 ── */
r = q({ kind: 'session', from: '2026-11-01', to: '2026-12-07' });
ck('C1 未透析的场次被排除（3 次不是 4 次）', r.count === 3, r.count);
ck('C2 脱水 mL 归一成 kg（2000 → 脱2）', /脱2\b/.test(r.text), r.text);
ck('C3 涨水统计：平均 2.2kg、最大 3.4kg、超 2.5 的 1 次',
  /平均 2\.2kg，最大 3\.4kg，超过 2\.5kg 的 1 次/.test(r.text), r.text.slice(-80));

/* ── D 费用 ── */
r = q({ kind: 'expense', from: '2026-01-01', to: '2026-12-07' });
ck('D1 合计金额正确（338.5）', /合计 338\.5 元/.test(r.text), r.text);
ck('D2 按原因分组合计（transport 50）', /transport 50 元（2 笔）/.test(r.text), r.text);

/* ── E 事件 ── */
r = q({ kind: 'event', from: '2026-01-01', to: '2026-12-07' });
ck('E1 事件里排除服药（只有发热和住院两条）', r.count === 2, r.count);
ck('E2 住院那条查得到（6 个月前）', /住院 3 天/.test(r.text), r.text);

/* ── F 范围与防御 ── */
r = q({ kind: 'lab', metric: '血钾', from: '2026-02-31' });
ck('F1 假日期 2026-02-31 被拒', !r.ok && /不是合法日期/.test(r.text), r.text);
r = q({ kind: 'lab', metric: '血钾', from: '2026-12-01', to: '2026-01-01' });
ck('F2 from 晚于 to 自动对调（仍拿到数据）', r.ok && r.count > 0, r.count);
r = q({ kind: 'bp', from: '2015-01-01', to: '2026-12-07' });
ck('F3 范围超 5 年被拒，并让他缩小', !r.ok && /上限 5 年/.test(r.text), r.text);
r = q({ kind: 'bp', from: '2026-12-01', to: '2030-01-01' });
ck('F4 未来日期截到今天，不许查未来', r.ok, r.text.slice(0, 40));
r = q({ kind: 'lab', metric: '血钾', from: '2020-01-01', to: '2026-12-07' });
ck('F5 结果长度上限 1700 字内（不把整份档案塞回去）', r.text.length < 1700, r.text.length);
r = q({ kind: 'dialysis' });
ck('F6 不认识的 kind → ok=false 并列出可用值', !r.ok && /lab \/ bp \/ session/.test(r.text), r.text);
r = aiQueryRun(STATE, BP, null, NOW);
ck('F7 args 缺失不崩（按 kind 空处理）', !r.ok, r.text);

/* ── G 只读 ── */
ck('G1 全程没有改动 state / BP（纯函数）', JSON.stringify([STATE, BP]) === snap, '');
const before = JSON.stringify(STATE);
q({ kind: 'lab', metric: '血钾' });
ck('G2 再查一次仍然不带写入痕迹', JSON.stringify(STATE) === before, '');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

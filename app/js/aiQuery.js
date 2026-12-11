/* ============================================================
   健康档案 · AI 只读查询（纯函数）
   ★ 存在意义：上下文摘要只带近 7 天。用户问「三个月前那次钾多少」，
     模型没看见就只能答「我没看到」——不是笨，是窗口太窄。
   ★ 为什么不干脆把整份档案发过去：几年的记录几十万 token，
     每次提问都发一遍，钱和延迟都受不了，而且大部分内容与这次问题无关。
     正确做法是让模型**自己点名要哪一段**，本地查完只回传那几行。
   ★ 纯函数：只吃 state / bpRows，不碰 store、不碰网络、不碰 localStorage。
     任何情况下都不得读 healthArchive.ai —— Key 永不进入这里。
   ★ 只读：本文件没有任何写入路径。删/改永远只能人来点。
   ★ 单文件构建时进「共享作用域」，内部名统一加 aiq 前缀避免撞名。
   ============================================================ */
import { labDerived, hoursOf } from './calc.js';

/* 化验指标白名单（id / 显示名 / 单位 / 中文别名）。
   ★ 只收透析随访真会问的项。77 个指标全放进来，模型反而更容易张冠李戴。 */
const AIQ_LAB = [
  ['k', '血钾', 'mmol/L', ['钾', '血钾', 'k']],
  ['p', '血磷', 'mmol/L', ['磷', '血磷', 'p']],
  ['ca', '血钙', 'mmol/L', ['钙', '血钙', 'ca']],
  ['ca_corr', '校正钙', 'mmol/L', ['校正钙']],
  ['na', '血钠', 'mmol/L', ['钠', '血钠', 'na']],
  ['cl', '血氯', 'mmol/L', ['氯', '血氯', 'cl']],
  ['tco2', '碳酸氢根', 'mmol/L', ['二氧化碳', '碳酸氢根', 'co2', 'tco2']],
  ['alb', '白蛋白', 'g/L', ['白蛋白', 'alb']],
  ['hb', '血红蛋白', 'g/L', ['血红蛋白', '血色素', 'hb']],
  ['crea', '肌酐', 'μmol/L', ['肌酐', 'crea']],
  ['urea', '尿素氮（透前）', 'mmol/L', ['尿素', '尿素氮', 'urea']],
  ['pth', '甲状旁腺激素', 'pg/mL', ['pth', '甲状旁腺', '甲旁亢']],
  ['ferr', '铁蛋白', 'μg/L', ['铁蛋白', 'ferr']],
  ['tsat', '转铁蛋白饱和度', '%', ['转铁蛋白饱和度', 'tsat']],
  ['crp', 'C反应蛋白', 'mg/L', ['crp', 'c反应蛋白']],
  ['ua', '尿酸', 'μmol/L', ['尿酸', 'ua']],
  ['glu', '血糖', 'mmol/L', ['血糖', 'glu']],
  ['tc', '总胆固醇', 'mmol/L', ['总胆固醇', '胆固醇']],
  ['tg', '甘油三酯', 'mmol/L', ['甘油三酯', 'tg']],
  ['ldl', '低密度脂蛋白', 'mmol/L', ['低密度', 'ldl']],
  ['alt', '谷丙转氨酶', 'U/L', ['谷丙', 'alt']],
  ['alp', '碱性磷酸酶', 'U/L', ['碱性磷酸酶', 'alp']],
  ['ktv', 'spKt/V', '', ['ktv', 'kt/v', 'spktv', '充分性']],
  ['urr', 'URR', '%', ['urr', '尿素下降率']],
  ['b2mg', 'β2微球蛋白', 'mg/L', ['β2', 'b2mg', '微球蛋白']]
];

/* 别名 → 指标。规范化：去空格、转小写；同时把「血钾」和「钾」都收进来，
   因为模型一会儿说「血钾」一会儿说「钾」，两种都得认。 */
const AIQ_MAP = (() => {
  const m = new Map();
  AIQ_LAB.forEach(([id, name, unit, alias]) => {
    [id, name].concat(alias).forEach(a => {
      m.set(String(a).toLowerCase().replace(/\s+/g, ''), { id, name, unit });
    });
  });
  return m;
})();

/* 库里没有、改用现算值的指标：别名表里的 id → labDerived 的键 */
const AIQ_DERIVED = { ca_corr: 'ca_corr', tsat: 'tsat_calc' };

const AIQ_KINDS = ['lab', 'bp', 'session', 'expense', 'event'];

const aiqPad = n => String(n).padStart(2, '0');
const aiqDay = dt => `${dt.getFullYear()}-${aiqPad(dt.getMonth() + 1)}-${aiqPad(dt.getDate())}`;

/** 严格 YYYY-MM-DD 且真实存在（2026-02-31 不算）；也接受 2026-06 这种只到月 */
function aiqYmd(v, allowMonth) {
  const s = String(v || '').trim();
  if (allowMonth && /^\d{4}-\d{2}$/.test(s)) {
    const [y, m] = s.split('-').map(Number);
    if (m < 1 || m > 12) return '';
    return `${y}-${aiqPad(m)}-01`;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
  return s;
}

const aiqNum = (v, d) => {
  const n = Number(v);
  return (v == null || v === '' || !isFinite(n)) ? null : +n.toFixed(d == null ? 1 : d);
};
/* 按码点截断（slice 会把 emoji 切成半个代理对） */
const aiqCutChars = (s, n) => Array.from(String(s == null ? '' : s)).slice(0, n).join('');

/** 化验批次的日期：val 里可能只有 month（月度档案） */
function aiqLabDate(x) {
  const raw = String(x && (x.date || x.month) || '').trim();
  if (/^\d{4}-\d{2}$/.test(raw)) return raw + '-01';
  return aiqYmd(raw, false) || '';
}

function aiqInRange(ymd, from, to) {
  if (!ymd) return false;
  return ymd >= from && ymd <= to;
}

/** 范围解析：默认值按 kind 给，最长 5 年，from > to 自动对调 */
function aiqRange(args, defDays, now) {
  const today = aiqDay(now);
  let from = aiqYmd(args.from, true);
  let to = aiqYmd(args.to, true);
  if (args.from != null && !from) return { err: `起始日期「${args.from}」不是合法日期（要 YYYY-MM-DD）` };
  if (args.to != null && !to) return { err: `结束日期「${args.to}」不是合法日期（要 YYYY-MM-DD）` };
  if (!to) to = today;
  if (to > today) to = today;                   // 未来范围没意义，直接截到今天
  if (!from) from = aiqDay(new Date(new Date(to + 'T00:00:00').getTime() - defDays * 86400000));
  if (from > to) { const t = from; from = to; to = t; }
  const span = (new Date(to + 'T00:00:00') - new Date(from + 'T00:00:00')) / 86400000;
  if (span > 1825) return { err: `范围跨了 ${Math.round(span)} 天，太长了（上限 5 年），缩小一点再查` };
  return { from, to, days: Math.round(span) };
}

/** 截断：工具结果要塞进下一轮请求，太长等于又把整包发出去了 */
function aiqCut(rows, limit, more) {
  if (rows.length <= limit) return rows;
  const head = rows.slice(0, limit);
  head.push(`…还有 ${rows.length - limit} 行没列（${more}）`);
  return head;
}

/* ── 单个 kind 的实现 ── */

function aiqLab(s, args, rg) {
  const key = String(args.metric || args.name || '').toLowerCase().replace(/\s+/g, '');
  const hit = AIQ_MAP.get(key);
  if (!hit) {
    return { ok: false, text: `没有「${args.metric || ''}」这个指标。可查：血钾、血磷、血钙、白蛋白、血红蛋白、肌酐、尿素、PTH、铁蛋白、CRP、碳酸氢根、spKt/V、URR 等。` };
  }
  /* ★ 2026-12-10：校正钙与转铁蛋白饱和度已从指标库删掉（与派生库重名），化验单上
     本来也不再手填这两项。库里没有就现算，否则问「校正钙多少」永远答"没有记录"。 */
  const derivedKey = AIQ_DERIVED[hit.id];
  const rows = (s.labs || [])
    .map(x => {
      const stored = x && x.val ? x.val[hit.id] : null;
      const raw = stored != null ? stored : (derivedKey && x ? labDerived(x, {})[derivedKey] : null);
      return { d: aiqLabDate(x), v: aiqNum(raw, 2) };
    })
    .filter(r => aiqInRange(r.d, rg.from, rg.to) && r.v != null)
    .sort((a, b) => a.d.localeCompare(b.d));
  if (!rows.length) {
    return { ok: true, count: 0, text: `${rg.from} ~ ${rg.to} 之间没有${hit.name}的记录。` };
  }
  const vals = rows.map(r => r.v);
  const mx = rows.reduce((a, b) => (b.v > a.v ? b : a));
  const mn = rows.reduce((a, b) => (b.v < a.v ? b : a));
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const u = hit.unit ? ' ' + hit.unit : '';
  const lines = [`${hit.name} ${rg.from} ~ ${rg.to}，共 ${rows.length} 批：`];
  aiqCut(rows.map(r => `  ${r.d} ${r.v}${u}`), 40, `只列最早的 40 批`).forEach(l => lines.push(l));
  lines.push(`统计：最近 ${rows[rows.length - 1].v}${u}；平均 ${+avg.toFixed(2)}${u}；最高 ${mx.v}${u}（${mx.d}）；最低 ${mn.v}${u}（${mn.d}）`);
  return { ok: true, count: rows.length, text: lines.join('\n') };
}

function aiqBp(s, bpRows, args, rg) {
  const rows = (bpRows || [])
    .filter(r => r && r.at)
    .map(r => ({ d: aiqDay(new Date(r.at)), t: new Date(r.at), sys: aiqNum(r.sys, 0), dia: aiqNum(r.dia, 0), hr: aiqNum(r.hr, 0), ctx: r.ctx }))
    .filter(r => r.sys != null && r.dia != null && aiqInRange(r.d, rg.from, rg.to))
    .sort((a, b) => b.t - a.t);
  if (!rows.length) return { ok: true, count: 0, text: `${rg.from} ~ ${rg.to} 之间没有血压记录。` };
  const avg = k => Math.round(rows.reduce((a, b) => a + b[k], 0) / rows.length);
  const hi = rows.reduce((a, b) => (b.sys > a.sys ? b : a));
  const lo = rows.reduce((a, b) => (b.sys < a.sys ? b : a));
  const lines = [`血压 ${rg.from} ~ ${rg.to}，共 ${rows.length} 条：`];
  if (rg.days > 45) {
    /* 长跨度按月聚合：一天一行的列表在这个跨度上读不出趋势，只会淹掉模型 */
    const g = new Map();
    rows.forEach(r => {
      const k = r.d.slice(0, 7);
      const c = g.get(k) || { n: 0, sys: 0, dia: 0 };
      c.n++; c.sys += r.sys; c.dia += r.dia;
      g.set(k, c);
    });
    [...g.entries()].sort((a, b) => a[0].localeCompare(b[0])).forEach(([k, c]) => {
      lines.push(`  ${k} ${c.n} 条 均 ${Math.round(c.sys / c.n)}/${Math.round(c.dia / c.n)}`);
    });
  } else {
    const CTX = { morning: '晨', preHD: '透前', postHD: '透后', evening: '晚', bedtime: '睡前', other: '其他' };
    aiqCut(rows.map(r => `  ${r.d.slice(5).replace('-', '/')} ${CTX[r.ctx] || ''} ${r.sys}/${r.dia}${r.hr ? ' 脉' + r.hr : ''}`.replace(/\s+/g, ' ')),
      40, '只列最近 40 条').forEach(l => lines.push(l));
  }
  lines.push(`统计：均 ${avg('sys')}/${avg('dia')}；最高 ${hi.sys}/${hi.dia}（${hi.d.slice(5)}）；最低 ${lo.sys}/${lo.dia}（${lo.d.slice(5)}）`);
  return { ok: true, count: rows.length, text: lines.join('\n') };
}

function aiqSession(s, args, rg) {
  const rows = (s.sessions || [])
    .filter(x => x && x.date && x.status !== 'missed' && aiqInRange(x.date, rg.from, rg.to))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!rows.length) return { ok: true, count: 0, text: `${rg.from} ~ ${rg.to} 之间没有透析场次。` };
  const gains = rows.map(x => aiqNum(x.pre && x.pre.gain, 1)).filter(v => v != null);
  const lines = [`透析 ${rg.from} ~ ${rg.to}，共 ${rows.length} 次：`];
  aiqCut(rows.map(x => {
    const pre = x.pre || {}, rx = x.rx || {}, post = x.post || {};
    const p = [x.date, x.shift === 'AM' ? '上午' : x.shift === 'PM' ? '下午' : ''];
    if (pre.gain != null) p.push(`涨${aiqNum(pre.gain, 1)}`);
    if (post.actualUf) p.push(`脱${aiqNum(Number(post.actualUf) / 1000, 1)}`);
    if (rx.dryWt) p.push(`干${aiqNum(rx.dryWt, 1)}`);
    /* ★ 2026-12-11：时长走 hoursOf（时间窗 → 手填 → 计划），不再直读库里存的时长。 */
    const hh = aiqNum(hoursOf(x, rx.hours).h, 1);
    if (hh) p.push(`${hh}h`);
    return '  ' + p.filter(Boolean).join(' ');
  }), 40, '只列最近 40 次').forEach(l => lines.push(l));
  if (gains.length) {
    const mx = Math.max.apply(null, gains);
    const avg = gains.reduce((a, b) => a + b, 0) / gains.length;
    const over = gains.filter(v => v > 2.5).length;
    lines.push(`涨水：平均 ${+avg.toFixed(1)}kg，最大 ${mx}kg，超过 2.5kg 的 ${over} 次（共 ${gains.length} 次有记录）`);
  }
  return { ok: true, count: rows.length, text: lines.join('\n') };
}

function aiqExpense(s, args, rg) {
  const rows = (s.expenses || [])
    .filter(x => x && aiqInRange(aiqYmd(x.date, false), rg.from, rg.to))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!rows.length) return { ok: true, count: 0, text: `${rg.from} ~ ${rg.to} 之间没有费用记录。` };
  const sum = rows.reduce((a, b) => a + (aiqNum(b.amount, 2) || 0), 0);
  const byR = new Map(), byM = new Map();
  rows.forEach(x => {
    const v = aiqNum(x.amount, 2) || 0;
    const c = byR.get(x.reason || 'other') || { n: 0, v: 0 };
    c.n++; c.v += v; byR.set(x.reason || 'other', c);
    const m = String(x.date).slice(0, 7);
    byM.set(m, (byM.get(m) || 0) + v);
  });
  const lines = [`费用 ${rg.from} ~ ${rg.to}，共 ${rows.length} 笔，自费合计 ${+sum.toFixed(2)} 元：`];
  [...byR.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 6)
    .forEach(([k, c]) => lines.push(`  ${k} ${+c.v.toFixed(2)} 元（${c.n} 笔）`));
  [...byM.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-12)
    .forEach(([k, v]) => lines.push(`  ${k} ${+v.toFixed(2)} 元`));
  /* 原价是后加的字段，老记录没有 —— 只统计填了的，并明说覆盖率，别让 AI 把半截数据当全量 */
  const withOrig = rows.filter(x => aiqNum(x.origAmount, 2) > 0);
  if (withOrig.length) {
    const orig = withOrig.reduce((a, b) => a + (aiqNum(b.origAmount, 2) || 0), 0);
    const ins = withOrig.reduce((a, b) => a + Math.max(0, (aiqNum(b.origAmount, 2) || 0) - (aiqNum(b.amount, 2) || 0)), 0);
    lines.push(`其中 ${withOrig.length}/${rows.length} 笔填了原价：原价合计 ${+orig.toFixed(2)} 元，医保支付约 ${+ins.toFixed(2)} 元（原价−自费）。`);
  } else {
    lines.push('这批记录都没填原价（只有自费金额）。');
  }
  return { ok: true, count: rows.length, text: lines.join('\n') };
}

function aiqEvent(s, args, rg) {
  const rows = (s.events || [])
    .filter(x => x && x.type !== 'medTaken' && aiqInRange(aiqYmd(x.date, false), rg.from, rg.to))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!rows.length) return { ok: true, count: 0, text: `${rg.from} ~ ${rg.to} 之间没有事件记录。` };
  const lines = [`事件 ${rg.from} ~ ${rg.to}，共 ${rows.length} 条：`];
  aiqCut(rows.map(x => `  ${x.date} ${x.type || ''} ${aiqCutChars(x.title, 30)}`), 30, '只列最近 30 条')
    .forEach(l => lines.push(l));
  return { ok: true, count: rows.length, text: lines.join('\n') };
}

/**
 * 执行一次只读查询。
 * @param {object} state   store.get()
 * @param {Array}  bpRows  store.allBp()
 * @param {object} args    { kind, metric?, from?, to? }
 * @returns {{ok:boolean, text:string, count:number}}
 *   ★ ok=false 表示参数不对（模型该改口重问），text 是给模型看的原因；
 *     ok=true 但没有数据也走 ok=true —— 「查了，确实没有」和「没查成」必须分开，
 *     否则模型会把参数错误说成「你没有这条记录」。
 */
export function aiQueryRun(state, bpRows, args, now = new Date()) {
  const a = args || {};
  const kind = String(a.kind || '').toLowerCase().trim();
  if (AIQ_KINDS.indexOf(kind) < 0) {
    return { ok: false, count: 0, text: `kind 只能是 ${AIQ_KINDS.join(' / ')}，收到的是「${a.kind || ''}」。` };
  }
  const defDays = kind === 'bp' ? 30 : kind === 'session' ? 90 : kind === 'expense' ? 365 : 365;
  const rg = aiqRange(a, defDays, now);
  if (rg.err) return { ok: false, count: 0, text: rg.err };
  const s = state || {};
  const r = kind === 'lab' ? aiqLab(s, a, rg)
    : kind === 'bp' ? aiqBp(s, bpRows, a, rg)
      : kind === 'session' ? aiqSession(s, a, rg)
        : kind === 'expense' ? aiqExpense(s, a, rg)
          : aiqEvent(s, a, rg);
  /* 兜底截断：单个结果 1600 字上限，超了说明这次问得太宽 */
  if (r.text && r.text.length > 1600) {
    r.text = r.text.slice(0, 1600) + '\n…（结果太长已截断，缩小时间范围再查更准）';
  }
  return r;
}

/** 给系统提示用的一句话（列出能查什么），避免提示词里手写一份会过期的清单 */
export function aiQueryKinds() { return AIQ_KINDS.slice(); }

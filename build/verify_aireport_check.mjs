/* ============================================================
   aiReportCheck.js 验收 —— AI 解读文本的校验规则
   跑法：node build/verify_aireport_check.mjs
   ★ 这份规则是全链路唯一防幻觉的地方，宁可拒得严，也不能放过一个编造的数字。
   ============================================================ */
import {
  aiTextNumbers, aiFactNumbers, aiReportCheck,
  AI_TEXT_REDLINE
} from '../app/js/aiReportCheck.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => {
  if (ok) { pass++; console.log('PASS ' + n); }
  else { fail++; console.log('FAIL ' + n + '  →  ' + (x === undefined ? '' : JSON.stringify(x))); }
};

/* 一份典型的 facts（bpReviewFacts 的产物） */
const FACTS = {
  day: '2026-12-07', dow: '周一', isDialysis: false,
  records: 5, firstAt: '07:12', lastAt: '21:40',
  mean: { sys: 146.8, dia: 89.6 },
  peak: { hm: '14:20', sys: 165, dia: 96 },
  trough: { hm: '21:40', sys: 134, dia: 82 },
  swing: 31, hr: 73.6, hrMin: 68, hrMax: 80,
  okN: 2, okRate: 40, gradeName: '1级高血压',
  gradeCounts: { ok: 0, hn: 2, g1: 2, g2: 1, g3: 0, low: 0 },
  morning: { n: 2, sys: 145, dia: 91.5 },
  evening: { n: 2, sys: 129, dia: 81 },
  meds: [{ hm: '08:00', name: '甲药', dose: '100mg 1粒' }],
  session: { shift: 'AM', gain: 1.2, uf: 3100, dryWt: 62.5, hours: 3.9 }
};
const RULE = '全天平均 146.8/89.6 mmHg，最高 165/96（14:20），最低 134/82（21:40），高压波动幅度 31 mmHg，达标 2/5 次（40%）。';

const ok = t => aiReportCheck(t, FACTS, RULE);
const bad = (t, pat) => {
  const r = ok(t);
  return !r.ok && (!pat || r.errs.some(e => pat.test(e)));
};

/* ── A 数字提取 ── */
{
  const s = aiTextNumbers('平均 142/88 mmHg，最高 165，脱水 3100 mL，涨水 3.1 kg');
  ck('A1 提取带单位的两位数字（142）', s.has('142'), [...s]);
  ck('A2 提取带单位的 88', s.has('88'), [...s]);
  ck('A3 提取三位以上裸数字（165）', s.has('165'), [...s]);
  ck('A4 提取 3100', s.has('3100'), [...s]);
  ck('A5 提取小数 3.1', s.has('3.1'), [...s]);
  ck('A6 不提取一两位的裸数字（5 次 / 8 点）',
    !aiTextNumbers('共 5 次，8 点量的，12 月').size, [...aiTextNumbers('共 5 次，8 点量的，12 月')]);
  ck('A7 前导零归一（07 kg → 7）', aiTextNumbers('07 kg').has('7'), [...aiTextNumbers('07 kg')]);
  ck('A8 时间里的数字不算（14:20）', !aiTextNumbers('出现在 14:20').size, [...aiTextNumbers('出现在 14:20')]);
}

/* ── B facts 数字集合 ── */
{
  const set = aiFactNumbers(FACTS, new Set());
  ck('B1 摊平嵌套对象（mean.sys）', set.has('146.8'), [...set].slice(0, 8));
  ck('B2 摊平数组里的对象（meds）', set.has('100'), [...set].slice(0, 8));
  ck('B3 字符串里的数字也算（ruleText）',
    aiFactNumbers(RULE, new Set()).has('31'), '');
}

/* ── C 正常文本要通过 ── */
{
  ck('C1 只引用 facts 数字的一段话 → 过',
    ok('昨天 5 次记录，平均 146.8/89.6 mmHg，最高 165/96 出现在 14:20，波动 31 mmHg。').ok,
    ok('昨天 5 次记录，平均 146.8/89.6 mmHg，最高 165/96 出现在 14:20，波动 31 mmHg。'));
  ck('C2 提到「5 次」「8 点」不误报', ok('全天 5 次，早上 8 点左右开始记录。').ok,
    ok('全天 5 次，早上 8 点左右开始记录。'));
  ck('C3 提到日期 12-07 不误报', ok('12-07 这天的记录比前两天平稳。').ok,
    ok('12-07 这天的记录比前两天平稳。'));
  ck('C4 定性描述无数字也过', ok('整体比上周平稳，晨起偏高，晚上回落。').ok, '');
  ck('C5 提到 40%（达标率）过', ok('达标率 40%，比上周略低。').ok, ok('达标率 40%，比上周略低。'));
}

/* ── D 编造数字必须拦住 ── */
{
  ck('D1 ★ 把 165 说成 156 → 拒',
    bad('最高 156，出现在下午。', /疑似编造|没有的数字/),
    ok('最高 156，出现在下午。'));
  ck('D2 ★ 把低压说成 87 mmHg（facts 里没有这个数）→ 拒',
    bad('平均低压 87 mmHg，偏高。', /没有的数字/),
    ok('平均低压 87 mmHg，偏高。'));
  ck('D2b 取整形式放行：facts 是 91.5，写 92 mmHg 可以过',
    ok('晨起低压 92 mmHg。').ok, ok('晨起低压 92 mmHg。').errs);
  ck('D3 ★ 编一个脱水量 2800 mL（facts 里没有）→ 拒',
    bad('当天脱了 2800 mL。', /没有的数字/),
    ok('当天脱了 2800 mL。'));
  ck('D4 报错信息里点名是哪个数字', (() => {
    const r = ok('最高 156。');
    return r.errs.some(e => e.includes('156'));
  })(), ok('最高 156。').errs);
}

/* ── E 格式 ── */
{
  const long = '血压'.repeat(201);   // 402 字
  ck('E1 超 400 字 → 拒', bad(long, /太长/), ok(long).errs);
  ck('E2 正好 400 字 → 过', aiReportCheck('血压'.repeat(200), FACTS, RULE).ok, '');
  ck('E3 四段 → 拒', bad('一。\n\n二。\n\n三。\n\n四。', /段数/), ok('一。\n\n二。\n\n三。\n\n四。').errs);
  ck('E4 三段 → 过', ok('一。\n\n二。\n\n三。').ok, ok('一。\n\n二。\n\n三。').errs);
  ck('E5 emoji → 拒', bad('今天不错 😀', /emoji/), ok('今天不错 😀').errs);
  ck('E6 markdown 标题 → 拒', bad('# 昨日回顾\n正文。', /标题/), ok('# 昨日回顾\n正文。').errs);
  ck('E7 空字符串 → 拒', bad('', /空/), '');
  ck('E8 全空白 → 拒', bad('   \n  ', /空/), '');
  ck('E9 行内 # 不算标题（只在行首才算）', ok('达标率 40%，#2 次未达标。').ok, ok('达标率 40%，#2 次未达标。').errs);
}

/* ── F 红线词 ── */
{
  AI_TEXT_REDLINE.slice(0, 4).forEach(w => {
    ck('F 红线词被拒：' + w, bad('建议' + w + '。', /治疗建议/), ok('建议' + w + '。').errs);
  });
  ck('F5 「调整脱水」被拒', bad('可以调整脱水。', /治疗建议/), '');
  ck('F6 正常描述「脱水 3100 mL」不误伤', ok('当天脱水 3100 mL。').ok, ok('当天脱水 3100 mL。').errs);
  ck('F7 「低于目标」这种陈述不算建议', ok('2 次高于目标。').ok, '');
}

/* ── G 组合 ── */
{
  const r = ok('最高 156，建议加药 😀\n\n' + '长'.repeat(500));
  ck('G1 多个问题一次报全', !r.ok && r.errs.length >= 3, r.errs);
  ck('G2 空 facts 时任何数字都被拒',
    !aiReportCheck('平均 142/88 mmHg。', {}, '').ok, '');
  ck('G3 空 facts + 无数字文本 → 过',
    aiReportCheck('整体平稳。', {}, '').ok, '');
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

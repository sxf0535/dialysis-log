/* ============================================================
   aiMacro.js 纯函数自检（不启浏览器）
   跑法：node build/verify_aimacro.mjs
   ============================================================ */
import {
  AI_MACRO_MAX, aiMacroNorm, aiMacroMatch, aiMacroMedParse, aiMacroToFill, aiMacroCheck
} from '../app/js/aiMacro.js';

let pass = 0, fail = 0;
function ck(name, cond, got) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + '  →  ' + (got === undefined ? '' : JSON.stringify(got))); }
}

const NOW = new Date('2026-12-07T10:00:00');
const LIST = [
  { key: 'aa', text: '刚吃了甲药100mg1粒、乙药10mg1粒' },
  { key: 'bb', text: '今天涨水2.1' }
];

/* ── A 触发词归一与整句匹配 ── */
ck('A1 小写写出即命中', aiMacroMatch(LIST, 'aa') && aiMacroMatch(LIST, 'aa').key === 'aa', aiMacroMatch(LIST, 'aa'));
ck('A2 大写 AA 也命中', aiMacroMatch(LIST, 'AA') !== null, aiMacroMatch(LIST, 'AA'));
ck('A3 全角 ａａ 也命中', aiMacroMatch(LIST, 'ａａ') !== null, aiMacroNorm('ａａ'));
ck('A4 中间有空格 a a 也命中', aiMacroMatch(LIST, 'a a') !== null, aiMacroNorm('a a'));
ck('A5 前后空白 trim 后命中', aiMacroMatch(LIST, '  aa  ') !== null, aiMacroMatch(LIST, '  aa  '));
ck('A6 多一个字不命中（整句必须完全等于）', aiMacroMatch(LIST, 'aa 但只吃了一粒') === null, aiMacroMatch(LIST, 'aa 但只吃了一粒'));
ck('A7 aaa 不命中（不做前缀匹配）', aiMacroMatch(LIST, 'aaa') === null, aiMacroMatch(LIST, 'aaa'));
ck('A8 空输入返回 null', aiMacroMatch(LIST, '') === null && aiMacroMatch(LIST, '   ') === null, '');
ck('A9 表为空不崩', aiMacroMatch(null, 'aa') === null && aiMacroMatch([], 'aa') === null, '');
ck('A10 缺 key/text 的坏条目被跳过', aiMacroMatch([{ key: 'aa' }, { text: 'x' }, { key: 'aa', text: '对了' }], 'aa').text === '对了', '');

/* ── B 吃药句式解析 ── */
let m = aiMacroMedParse('刚吃了甲药100mg1粒、乙药10mg1粒');
ck('B1 一句话两种药解析出两条', m && m.length === 2, m);
ck('B2 药名不带剂量', m && m[0].name === '甲药' && m[0].dose === '100mg1粒', m && m[0]);
ck('B3 第二种药也对', m && m[1].name === '乙药' && m[1].dose === '10mg1粒', m && m[1]);

m = aiMacroMedParse('甲药 100mg 1粒');
ck('B4 药名与剂量之间有空格也拆得开', m && m[0].name === '甲药' && /^100mg/.test(m[0].dose), m);

/* ★ 2026-12-11：这里原来用的是作者的真实用药名，
   与「个人药名只允许出现在自用版 variant.config.js」的红线冲突 —— 测试夹具也会随仓库公开。
   换成开源版 variant.config.js 里已经采用的通用示例药名，断言内容不变。 */
m = aiMacroMedParse('刚吃了碳酸钙');
ck('B5 没说剂量：剂量留空，药名保留', m && m[0].name === '碳酸钙' && m[0].dose === '', m);

m = aiMacroMedParse('服了维生素B12 1粒');
ck('B6 药名自带数字时不当成切开点', m && m[0].name === '维生素B12' && m[0].dose === '1粒', m);

ck('B7 「我吃了饭」不算服药（没有药名特征）', aiMacroMedParse('我吃了饭') === null, aiMacroMedParse('我吃了饭'));
ck('B8 「吃了药」不产生药名', aiMacroMedParse('吃了药') === null, aiMacroMedParse('吃了药'));
ck('B9 空串返回 null', aiMacroMedParse('') === null, '');

m = aiMacroMedParse('吃了' + Array.from({ length: 20 }, (_, i) => `药${String.fromCharCode(65 + i)}1粒`).join('、'));
ck('B10 一次最多 12 种（超出截断，不整条丢）', m && m.length === 12, m && m.length);

m = aiMacroMedParse('吃了乙药10mg 1片；甲药100mg 1粒');
ck('B11 分号也当分隔符', m && m.length === 2, m);

/* ── C 口令 → 待填字段 ── */
const v = aiMacroToFill(LIST[0], NOW);
ck('C1 服药口令产出待填卡', v.ok && v.f.kind === 'med', v);
ck('C2 卡片带两种药', v.ok && v.f.fields.list.length === 2, v.ok ? v.f.fields.list : v.msg);
ck('C3 卡片标题含药名与剂量', v.ok && /甲药 100mg1粒/.test(v.f.label), v.ok ? v.f.label : v.msg);
ck('C4 日期用今天（本地日）', v.ok && v.f.fields.date === '2026-12-07', v.ok ? v.f.fields.date : v.msg);
ck('C5 非服药口令不硬转，交回上层降级', aiMacroToFill(LIST[1], NOW).ok === false, aiMacroToFill(LIST[1], NOW));
ck('C6 空条目不崩', aiMacroToFill(null, NOW).ok === false, aiMacroToFill(null, NOW));

/* ── D 保存校验 ── */
ck('D1 触发词空 → 拒', aiMacroCheck('', 'x', []).ok === false, aiMacroCheck('', 'x', []));
ck('D2 内容空 → 拒', aiMacroCheck('aa', '', []).ok === false, '');
ck('D3 触发词重复 → 拒（含大小写差异）', aiMacroCheck('AA', 'x', LIST).ok === false, aiMacroCheck('AA', 'x', LIST));
ck('D4 改自己那条不算重复', aiMacroCheck('aa', '换了内容', LIST, 0).ok === true, aiMacroCheck('aa', '换了内容', LIST, 0));
ck('D5 触发词过长 → 拒', aiMacroCheck('abcdefghijklmnopq', 'x', []).ok === false, '');
ck('D6 内容过长 → 拒', aiMacroCheck('cc', 'x'.repeat(81), []).ok === false, '');
ck('D7 满 ' + AI_MACRO_MAX + ' 条时新增 → 拒', aiMacroCheck('zz', 'x', new Array(AI_MACRO_MAX).fill({ key: 'k', text: 't' })).ok === false, '');

/* ── E 纯函数：不改入参 ── */
const snap = JSON.stringify(LIST);
aiMacroMatch(LIST, 'aa'); aiMacroToFill(LIST[0], NOW); aiMacroCheck('nn', 'y', LIST);
ck('E1 全线不修改传入的列表', JSON.stringify(LIST) === snap, '');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

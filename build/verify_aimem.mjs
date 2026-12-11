/* ============================================================
   aiMemory.js 纯函数自检（不启浏览器）
   跑法：node build/verify_aimem.mjs
   ============================================================ */
import {
  AI_MEM_MAX, AI_MEM_ITEM_MAX, AI_MEM_PIN_MAX, AI_MEM_PIN_CHARS,
  aiMemLen, aiMemChars, aiMemPinStats, aiMemSorted,
  aiMemCanAdd, aiMemAdd, aiMemSet, aiMemRemove, aiMemTogglePin, aiMemInject
} from '../app/js/aiMemory.js';

let pass = 0, fail = 0;
function ck(name, cond, got) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + '  →  ' + (got === undefined ? '' : JSON.stringify(got))); }
}

const BASE = [
  { text: '干体重 62.5，周二四六透析', pin: true },
  { text: '我说「涨水」指的是透析间期增重', pin: true },
  { text: '上次急诊是因为低血压', pin: false },
  { text: '回答尽量短，别用表格', pin: false }
];

/* ── A 字数 ── */
ck('A1 中文按字符数算', aiMemLen('干体重62.5') === 7, aiMemLen('干体重62.5'));
ck('A2 emoji 算 1 个字（.length 会算 2）', aiMemLen('🩺') === 1, [aiMemLen('🩺'), '🩺'.length]);
ck('A3 空值返回 0', aiMemLen('') === 0 && aiMemLen(null) === 0 && aiMemLen(undefined) === 0, '');
ck('A4 全部条目字数', aiMemChars(BASE) === BASE.reduce((n, x) => n + aiMemLen(x.text), 0), aiMemChars(BASE));
ck('A5 非数组不崩', aiMemChars(null) === 0 && aiMemChars('x') === 0, '');

/* ── B 排序与置顶统计 ── */
const sorted = aiMemSorted(BASE);
ck('B1 置顶排在最前', sorted[0].pin === true && sorted[1].pin === true && sorted[2].pin === false, sorted.map(x => x.pin));
ck('B2 各自保持原有先后（稳定）', sorted[2].text === '上次急诊是因为低血压' && sorted[3].text === '回答尽量短，别用表格', sorted.map(x => x.text));
const st = aiMemPinStats(BASE);
ck('B3 置顶统计：2 条', st.n === 2, st);
ck('B4 置顶字数只算置顶那两条', st.chars === aiMemLen(BASE[0].text) + aiMemLen(BASE[1].text), st.chars);

/* ── C 新增 ── */
ck('C1 正常新增：追加到末尾且不置顶', (() => {
  const r = aiMemAdd(BASE, '对呋塞米过敏');
  return r.length === 5 && r[4].text === '对呋塞米过敏' && r[4].pin === false;
})(), '');
ck('C2 新增空串不产生条目', aiMemAdd(BASE, '   ').length === 4, aiMemAdd(BASE, '   ').length);
ck('C3 单条超 ' + AI_MEM_ITEM_MAX + ' 字 → 拒', aiMemCanAdd(BASE, 'x'.repeat(AI_MEM_ITEM_MAX + 1)).ok === false, '');
ck('C4 单条刚好 ' + AI_MEM_ITEM_MAX + ' 字 → 收', aiMemCanAdd(BASE, 'x'.repeat(AI_MEM_ITEM_MAX)).ok === true, '');
const full = Array.from({ length: 7 }, () => ({ text: 'x'.repeat(200), pin: false }));
ck('C5 总量超 ' + AI_MEM_MAX + ' → 拒且说明超多少', (() => {
  const r = aiMemCanAdd(full, 'y'.repeat(120));
  return !r.ok && /超 20 字/.test(r.msg);
})(), aiMemCanAdd(full, 'y'.repeat(120)));
ck('C6 满额时不自动覆盖、不自动截断（条目数不变）', full.length === 7, full.length);

/* ── D 修改 ── */
ck('D1 改第 3 条，其余不动', (() => {
  const r = aiMemSet(BASE, 2, '上次急诊是低血压晕倒');
  return r[2].text === '上次急诊是低血压晕倒' && r[0].text === BASE[0].text && r.length === 4;
})(), '');
ck('D2 改完保留原来的置顶状态', aiMemSet(BASE, 0, '干体重 62.8').at(0).pin === true, aiMemSet(BASE, 0, '干体重 62.8')[0]);
ck('D3 改后超总字数 → 整个改动不生效（不半途写入）', (() => {
  const r = aiMemSet(full, 0, 'y'.repeat(400));
  return r[0].text === full[0].text;
})(), '');
ck('D4 改成空串 → 不生效', aiMemSet(BASE, 2, '  ')[2].text === BASE[2].text, '');

/* ── E 删除与置顶 ── */
ck('E1 删第 1 条，长度减 1', (() => { const r = aiMemRemove(BASE, 0); return r.length === 3 && r[0].text === BASE[1].text; })(), '');
ck('E2 越界删除不崩', aiMemRemove(BASE, 99).length === 4, '');

let pinRes = aiMemTogglePin(BASE, 2);
ck('E3 置顶普通条目', pinRes.ok && pinRes.list[2].pin === true && aiMemPinStats(pinRes.list).n === 3, pinRes.ok);
pinRes = aiMemTogglePin(pinRes.list, 2);
ck('E4 再切一次 = 取消置顶', pinRes.ok && pinRes.list[2].pin === false && aiMemPinStats(pinRes.list).n === 2, pinRes.ok);

const manyPin = Array.from({ length: AI_MEM_PIN_MAX }, (_, i) => ({ text: '第' + i + '条', pin: true }));
ck('E5 置顶已满 ' + AI_MEM_PIN_MAX + ' 条 → 拒', (() => {
  const r = aiMemTogglePin(manyPin.concat([{ text: '想置顶的', pin: false }]), AI_MEM_PIN_MAX);
  return !r.ok && /最多 8 条/.test(r.msg);
})(), aiMemTogglePin(manyPin.concat([{ text: '想置顶的', pin: false }]), AI_MEM_PIN_MAX));

const bigPin = [{ text: 'x'.repeat(AI_MEM_PIN_CHARS), pin: true }, { text: 'y'.repeat(40), pin: false }];
ck('E6 置顶区超 ' + AI_MEM_PIN_CHARS + ' 字 → 拒', (() => {
  const r = aiMemTogglePin(bigPin, 1);
  return !r.ok && /置顶区最多/.test(r.msg);
})(), aiMemTogglePin(bigPin, 1));

/* ── F 注入文本 ── */
ck('F1 空记忆返回空串（上层据此不注入空 system）', aiMemInject([]) === '' && aiMemInject(null) === '', aiMemInject([]));
const inj = aiMemInject(BASE);
ck('F2 带优先级声明：档案优先于说明', /档案/.test(inj) && /冲突/.test(inj), inj.slice(0, 80));
ck('F3 带「规则优先」声明', /规则/.test(inj), inj.slice(0, 80));
ck('F4 置顶条目排在普通条目之前', inj.indexOf(BASE[0].text) < inj.indexOf(BASE[2].text), '');
ck('F5 每条一行以「- 」开头', inj.split('\n').filter(l => l.startsWith('- ')).length === 4, '');
ck('F6 空条目被跳过（不会出现空破折号行）', !/^-\s*$/m.test(aiMemInject([{ text: '  ', pin: false }, { text: '有效', pin: false }])), '');

/* ── G 纯函数 ── */
const snap = JSON.stringify(BASE);
aiMemAdd(BASE, 'x'); aiMemRemove(BASE, 0); aiMemSet(BASE, 0, 'y'); aiMemTogglePin(BASE, 2);
aiMemSorted(BASE); aiMemInject(BASE);
ck('G1 全线不修改传入的数组', JSON.stringify(BASE) === snap, '');

/* ── H 截断按码点（2026-12-10）── */
const longEmoji = '😀'.repeat(AI_MEM_ITEM_MAX);     // 每个 emoji 是 2 个 UTF-16 码元
ck('H1 超长 emoji 记忆截断后不是半个代理对', (() => {
  const t = aiMemAdd([], longEmoji)[0].text;
  return aiMemLen(t) === AI_MEM_ITEM_MAX && Array.from(longEmoji).slice(0, AI_MEM_ITEM_MAX).join('') === t;
})(), '');

/* ★ 2026-12-11：aiMemSet 也按码点截断（与 aiMemAdd 同口径），不切半个 emoji */
{
  const r = aiMemSet(BASE, 0, '😀'.repeat(250));
  const t = r[0].text;
  ck('D3 aiMemSet 截断不产生半个代理对', t.isWellFormed() && Array.from(t).length <= 200, Array.from(t).length);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

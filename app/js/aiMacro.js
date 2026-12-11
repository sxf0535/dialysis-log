/* ============================================================
   健康档案 · AI 快捷口令（纯函数、零依赖、零写入）
   ------------------------------------------------------------
   ★ 为什么不是「让模型记住 aa 是什么药」：那是拿确定的事赌概率。
     口令是死映射，代码查表 100% 正确、0 次 API 调用；交给模型则
     每轮都要塞 token，还会偶尔把「aa」当成药名存进 events。
   ★ 命中判定必须是「整句完全等于触发词」：差一个字就降级走正常对话。
     否则「aa 但只吃了一粒」会被整句吞掉，用户的话就丢了。
   ★ 吃的这一路在本地直出确认卡（不调 API）；其余内容原样交给 AI 解析。
     所以「别的方面」不需要另设语法 —— 写自然语言就行。
   ★ 单文件构建时本文件进共享作用域，内部辅助名统一 amk 前缀。
   ============================================================ */
import { aiValidateTool } from './aiTools.js';

export const AI_MACRO_MAX = 30;        // 口令表最多几条（再多也记不住，且手机上滚不动）
const AMK_KEY_ECHO = /[\s\u3000]+/g;   // 触发词里的空格一律抹掉（「a a」等于「aa」）

/** 触发词/输入归一：去空白、全角转半角、转小写。
 *  全角数字/字母在中文输入法下极常见（「ａａ」），不归一就永远匹配不上。 */
export function aiMacroNorm(s) {
  const raw = String(s == null ? '' : s);
  const half = raw.replace(/[\uFF01-\uFF5E]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/\u3000/g, ' ');
  return half.replace(AMK_KEY_ECHO, '').toLowerCase();
}

/**
 * 整句匹配口令。
 * @param {Array} list  [{key,text}]
 * @param {string} input 用户输入框里的整句
 * @returns {{key:string,text:string}|null}
 */
export function aiMacroMatch(list, input) {
  const q = aiMacroNorm(input);
  if (!q) return null;
  const arr = Array.isArray(list) ? list : [];
  for (const it of arr) {
    if (!it || !it.key || !it.text) continue;
    if (aiMacroNorm(it.key) === q) return { key: it.key, text: it.text };
  }
  return null;
}

/* 「吃」这个动作的动词前缀。只认这些，不做泛化——
   泛化以后「我吃了饭」也会被当成服药记录。 */
const AMK_EAT_HEAD = /^\s*(刚|刚刚|刚才|今天|今早|早上|中午|晚上|夜里|睡前)?\s*(吃了|吃|服了|服|喝了|用了)\s*/;
const AMK_SPLIT = /[、,，;；+\n]/;
/* 段内：名字 + 剂量。按「第一个数字」切，因为剂量一定以数字开头
   （100mg / 1粒 / 0.5片），而药名几乎不含数字。 */
function amkSplitMed(seg) {
  const s = String(seg || '').trim();
  if (!s) return null;
  let i = s.search(/\d/);
  /* ★ 药名自带数字（维生素B12、复合维生素B1）：数字紧跟在拉丁字母后面时，
     它是名字的一部分，不是剂量的开头。往后找下一个数字当剂量起点。 */
  while (i > 0 && /[A-Za-z]/.test(s[i - 1])) {
    let j = i;
    while (j < s.length && /\d/.test(s[j])) j++;
    const k = s.slice(j).search(/\d/);
    if (k < 0) { i = -1; break; }
    i = j + k;
  }
  if (i < 0) return { name: s, dose: '' };   // 名字里的数字吃到了末尾，没有剂量
  if (i === 0) return null;                  // 以数字开头 = 没有药名
  const name = s.slice(0, i).trim();
  if (!name) return { name: s, dose: '' };
  return { name, dose: s.slice(i).trim() };
}

/**
 * 从「刚吃了氨氯地平100mg1粒、缬沙坦10mg1粒」里解析出药清单。
 * @returns {Array<{name:string,dose:string}>|null} 解析不出返回 null
 */
export function aiMacroMedParse(text) {
  let s = String(text || '').trim();
  if (!s) return null;
  const m = s.match(AMK_EAT_HEAD);
  /* 没有动词前缀也可以（口令内容可能只写「氨氯地平100mg1粒」），
     但整句里必须出现「药/片/粒/mg」之一，否则不像服药。 */
  if (m) s = s.slice(m[0].length).trim();
  if (!s) return null;
  if (!m && !/(药|片|粒|mg|毫克|ml|g)/i.test(s)) return null;
  const out = [];
  s.split(AMK_SPLIT).forEach(seg => {
    const it = amkSplitMed(seg);
    if (!it || !it.name) return;
    if (/^(药|吃药|服药|这个药|那个药)$/.test(it.name)) return;
    out.push(it);
  });
  return out.length ? out.slice(0, 12) : null;
}

/**
 * 口令 → 待填字段。走 aiValidateTool 的 fill_med，复用同一套校验，
 * 不另写一份「药名能不能为空 / 超 12 种」的规则。
 * @returns {{ok:true, f:object}|{ok:false, msg:string}}
 */
export function aiMacroToFill(macro, now = new Date()) {
  const text = macro && macro.text ? String(macro.text) : '';
  const meds = aiMacroMedParse(text);
  if (!meds) return { ok: false, msg: '这条口令不是服药句式，交给 AI 解析' };
  const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const v = aiValidateTool('fill_med', { date: ymd, meds });
  if (!v || !v.ok) return { ok: false, msg: (v && v.msg) || '校验没通过' };
  return { ok: true, f: v };
}

/** 校验一条口令（给「我的」页保存时用）。两栏都能填才算好。 */
export function aiMacroCheck(key, text, list, skipIndex = -1) {
  const k = String(key || '').trim();
  const t = String(text || '').trim();
  if (!k) return { ok: false, msg: '触发词没填' };
  if (!t) return { ok: false, msg: '内容没填' };
  if (Array.from(k).length > 16) return { ok: false, msg: '触发词太长（最多 16 个字）' };
  if (Array.from(t).length > 80) return { ok: false, msg: '内容太长（最多 80 个字）' };
  const arr = Array.isArray(list) ? list : [];
  if (skipIndex < 0 && arr.length >= AI_MACRO_MAX) {
    return { ok: false, msg: `最多 ${AI_MACRO_MAX} 条，先删一条` };
  }
  const nk = aiMacroNorm(k);
  for (let i = 0; i < arr.length; i++) {
    if (i === skipIndex) continue;
    if (aiMacroNorm(arr[i] && arr[i].key) === nk) {
      return { ok: false, msg: `「${k}」这个触发词已经有了` };
    }
  }
  return { ok: true };
}

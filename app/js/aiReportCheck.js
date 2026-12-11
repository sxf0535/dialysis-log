/* ============================================================
   AI 解读文本的校验（纯函数、零依赖）
   ★ 这是整条链路唯一防幻觉的地方，服务端与前端共用同一份规则：
     定时任务推送前用它拦，App 显示前再用它验一次（防旧数据/被改过的数据）。
   ★ 校验思路（为什么不校验所有数字）：
     要求 AI 说全数字是不现实的，但**它说的每个数都必须在 facts 里出现过**。
       1) 三位以上的裸数字：142 / 165 / 3100 —— 血压值与脱水量都在这个量级
       2) 任何带单位的数字：88 mmHg / 3.1 kg / 62.5 kg / 74 bpm / 25%
     一两位的数字（「5 次」「8 点」「12 月」）不校验 —— 误报率高到没法用，
     而它们恰好也不是会致错的那个量级。
   ============================================================ */

/** 正文长度上限。服务端存 800，这里更严：一段话就该这么长，长了说明在套模板。 */
export const AI_TEXT_MAX = 400;
/** 段数上限 */
export const AI_TEXT_MAX_PARA = 3;

/** 这些词一出现就该拒：用药与处方是医生的事，AI 不许给。 */
export const AI_TEXT_REDLINE = [
  '加药', '减药', '加量', '减量', '停药', '换药',
  '调整脱水', '调整干体重', '加大剂量', '减少剂量', '调整用药'
];

/* 变体选择符 \uFE0F 单拎出来（放字符类里会被当成"组合字符"）：单它一个不算 emoji，带上它的基本都是 */
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F02F}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
const UNIT_RE = /(\d+(?:\.\d+)?)\s*(?:mmHg|kg|mL|ml|毫升|bpm|%)/gi;

/** 文本里「需要被核对」的数字集合（归一化：去前导零） */
export function aiTextNumbers(t) {
  const out = new Set();
  const push = x => {
    const n = Number(x);
    if (Number.isFinite(n)) out.add(String(n));
  };
  (String(t).match(/\d{3,}(?:\.\d+)?/g) || []).forEach(push);
  const re = new RegExp(UNIT_RE.source, 'gi');
  let m;
  while ((m = re.exec(String(t)))) push(m[1]);
  return out;
}

/** 把所有 facts（含 ruleText 这种字符串）里的数字摊平成集合
 *  ★ 同时收进「取整形式」：facts 里是 157.5，人写「157」是很自然的取整，
 *    不放行会天天误报；但 156 这种改过的数仍然会被拒（它不是任何一处的取整）。
 *    这是「允许取整、不允许改数」的边界。 */
export function aiFactNumbers(obj, set) {
  const acc = set || new Set();
  if (obj === null || obj === undefined) return acc;
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) return acc;
    acc.add(String(obj));
    if (!Number.isInteger(obj)) {
      acc.add(String(Math.round(obj)));
      acc.add(String(Math.floor(obj)));
      acc.add(String(Math.ceil(obj)));
    }
    return acc;
  }
  if (typeof obj === 'string') {
    (obj.match(/\d+(?:\.\d+)?/g) || []).forEach(x => {
      const n = Number(x);
      acc.add(String(n));
      if (!Number.isInteger(n)) {
        acc.add(String(Math.round(n)));
        acc.add(String(Math.floor(n)));
        acc.add(String(Math.ceil(n)));
      }
    });
    return acc;
  }
  if (Array.isArray(obj)) {
    obj.forEach(x => aiFactNumbers(x, acc));
    return acc;
  }
  if (typeof obj === 'object') {
    Object.keys(obj).forEach(k => aiFactNumbers(obj[k], acc));
  }
  return acc;
}

/**
 * 校验 AI 文本。
 * @param {string} text    AI 写的那段
 * @param {object} facts   bpReviewFacts() 的产物
 * @param {string} ruleText 规则版正文（里面的数字同样算「出现过」）
 * @returns {{ok:boolean, errs:string[]}}
 */
export function aiReportCheck(text, facts, ruleText = '') {
  const t = String(text == null ? '' : text).trim();
  if (!t) return { ok: false, errs: ['AI 文本是空的'] };
  const errs = [];

  if (t.length > AI_TEXT_MAX) errs.push('太长：' + t.length + ' 字（上限 ' + AI_TEXT_MAX + '）');
  if (/^#{1,6}\s/m.test(t)) errs.push('出现了 markdown 标题（#）');
  if (EMOJI_RE.test(t)) errs.push('出现了 emoji');

  const paras = t.split(/\n\s*\n/).filter(x => x.trim());
  if (paras.length > AI_TEXT_MAX_PARA) {
    errs.push('段数太多：' + paras.length + ' 段（上限 ' + AI_TEXT_MAX_PARA + '）');
  }
  const red = AI_TEXT_REDLINE.filter(w => t.includes(w));
  if (red.length) errs.push('出现治疗建议词：' + red.join('、'));

  const allowed = aiFactNumbers(facts, new Set());
  aiFactNumbers(ruleText, allowed);
  const bad = [...aiTextNumbers(t)].filter(x => !allowed.has(x));
  if (bad.length) errs.push('出现 facts 里没有的数字：' + bad.join('、') + '（疑似编造）');

  return { ok: !errs.length, errs };
}

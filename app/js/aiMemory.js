/* ============================================================
   健康档案 · AI 长期记忆（纯函数、零依赖、零写入）
   ------------------------------------------------------------
   ★ 记忆装的是「长期不变的陈述」：干体重、透析日、称呼、词义约定、
     表达偏好。不装单次数值（「今天涨水 2.1」三个月后就是错的，
     模型会当真引用）、不装口令（口令有专门的表，混进来会退回不可靠）。
   ★ 满了不自动删、不自动截断：删哪条是价值判断，程序不替用户做；
     截断会把一条切成半句，半句记忆比没有更糟。
   ★ 注入顺序：置顶 → 普通。位置靠前是真的有用（长对话中间段容易被
     模型弱化），但不是「保证优先读」——没有任何提示词手段能保证那个。
   ★ 单文件构建时本文件进共享作用域，内部辅助名统一 amn 前缀。
   ============================================================ */

export const AI_MEM_MAX = 1500;        // 总字数（按字符算，中文 1 字 = 1）
export const AI_MEM_ITEM_MAX = 200;    // 单条上限，防一条顶满
export const AI_MEM_PIN_MAX = 8;       // 置顶条数上限，防全部置顶 = 没有分层
export const AI_MEM_PIN_CHARS = 500;   // 置顶区字数上限

/** 字符数：用 Array.from 而不是 .length —— emoji / 生僻字是代理对，
 *  .length 会把它算成 2，界面上的「还剩 N 字」会莫名跳。 */
export function aiMemLen(s) {
  return Array.from(String(s == null ? '' : s)).length;
}

/** 全部条目的内容字数（不含注入时加的抬头与破折号） */
export function aiMemChars(list) {
  const arr = Array.isArray(list) ? list : [];
  return arr.reduce((n, it) => n + aiMemLen(it && it.text), 0);
}

/** 置顶区的字数与条数 */
export function aiMemPinStats(list) {
  const arr = (Array.isArray(list) ? list : []).filter(x => x && x.pin);
  return { n: arr.length, chars: arr.reduce((n, x) => n + aiMemLen(x.text), 0) };
}

/** 排序：置顶在前，各自保持原有先后（稳定，不按长度/时间搅） */
export function aiMemSorted(list) {
  const arr = Array.isArray(list) ? list : [];
  return arr.filter(x => x && x.pin).concat(arr.filter(x => x && !x.pin));
}

/**
 * 能不能再加一条。
 * @returns {{ok:boolean, msg?:string}}
 */
export function aiMemCanAdd(list, text) {
  const t = String(text || '').trim();
  if (!t) return { ok: false, msg: '内容空着' };
  if (aiMemLen(t) > AI_MEM_ITEM_MAX) {
    return { ok: false, msg: `一条最多 ${AI_MEM_ITEM_MAX} 字，这条 ${aiMemLen(t)} 字` };
  }
  const now = aiMemChars(list) + aiMemLen(t);
  if (now > AI_MEM_MAX) {
    const over = now - AI_MEM_MAX;
    return { ok: false, msg: `记忆已满 ${AI_MEM_MAX} 字，这条要超 ${over} 字，先删几条再来` };
  }
  if ((Array.isArray(list) ? list : []).length >= 60) {
    return { ok: false, msg: '最多 60 条，先删一些' };
  }
  return { ok: true };
}

/** 追加一条（永远不加在置顶区，pin 是人的价值判断，不外派） */
export function aiMemAdd(list, text) {
  const arr = Array.isArray(list) ? list.slice() : [];
  const t = String(text || '').trim();
  if (!t) return arr;
  /* ★ 2026-12-10：按码点截断 —— slice(0,n) 会把 emoji 切成半个代理对，发给模型是个坏字符 */
  arr.push({ text: Array.from(t).slice(0, AI_MEM_ITEM_MAX).join(''), pin: false });
  return arr;
}

/** 改第 i 条（改完的字数要算进去，所以先按「排除自己」重算） */
export function aiMemSet(list, i, text) {
  const arr = Array.isArray(list) ? list.slice() : [];
  if (!arr[i]) return arr;
  const t = String(text || '').trim();
  if (!t) return arr;
  const rest = arr.filter((_, k) => k !== i);
  if (aiMemChars(rest) + aiMemLen(t) > AI_MEM_MAX) return arr;   // 静默拒绝由调用方先查
  arr[i] = { text: Array.from(t).slice(0, AI_MEM_ITEM_MAX).join(''), pin: !!arr[i].pin };
  return arr;
}

export function aiMemRemove(list, i) {
  const arr = Array.isArray(list) ? list.slice() : [];
  if (!arr[i]) return arr;
  arr.splice(i, 1);
  return arr;
}

/**
 * 切换置顶。
 * @returns {{list:Array, ok:boolean, msg?:string}}
 */
export function aiMemTogglePin(list, i) {
  const arr = Array.isArray(list) ? list.slice() : [];
  if (!arr[i]) return { list: arr, ok: false, msg: '没有这一条' };
  if (arr[i].pin) {
    arr[i] = { text: arr[i].text, pin: false };
    return { list: arr, ok: true };
  }
  const st = aiMemPinStats(arr);
  if (st.n >= AI_MEM_PIN_MAX) {
    return { list: arr, ok: false, msg: `置顶最多 ${AI_MEM_PIN_MAX} 条，先取消一条` };
  }
  if (st.chars + aiMemLen(arr[i].text) > AI_MEM_PIN_CHARS) {
    return { list: arr, ok: false, msg: `置顶区最多 ${AI_MEM_PIN_CHARS} 字，这条放不下` };
  }
  arr[i] = { text: arr[i].text, pin: true };
  return { list: arr, ok: true };
}

/**
 * 生成要注入 system 的那一段。空记忆返回 ''（空串不注入 ——
 * 发一条空的 system 出去，有些服务商直接 400）。
 * @returns {string}
 */
export function aiMemInject(list) {
  const arr = aiMemSorted(list).filter(x => x && aiMemLen(String(x.text == null ? '' : x.text).trim()));
  if (!arr.length) return '';
  /* ★ 措辞是这段的核心，改之前先看这条事故（2026-12-07）：
     用户在记忆里写「称呼我 master」，问「你怎么称呼我」，模型答「你没告诉我」。
     数据链路是通的（请求体里确实有这一行），是**措辞让模型把它当成了"背景资料"**：
     原来那句「优先级低于上面的规则」+ SYS 第 7 条「没附带记录就说没看到数据」，
     叠起来等于告诉模型「关于他本人的事你没被告知」。于是它把称呼也归进"没附带的数据"。
     现在明说：这**就是**他告诉你的关于他自己的事，问到必须用它回答。 */
  const head =
    '【用户本人写的长期说明（关于他自己的事实）】\n' +
    '（这些是他亲口告诉你的：称呼、习惯、固定背景、表达偏好。上面的规则仍然优先——' +
    '不诊断、不建议改药这些约束不会因为这段话松动。但凡他问到自己——「你怎么称呼我」' +
    '「我平时怎样」——就直接照这里回答，不要说你没被告知，也不要让他再说一遍。' +
    '与档案里的数值冲突时以档案为准，并把冲突说出来。不要整段复述这里的内容。）';
  const body = arr.map(x => '- ' + String(x.text).trim()).join('\n');
  return head + '\n' + body;
}

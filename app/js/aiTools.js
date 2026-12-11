/* ============================================================
   健康档案 · AI 填表工具的协议层（纯函数）
   ------------------------------------------------------------
   ★ 边界：这一层只「把模型输出翻译成待填字段」，绝不写库。
     写入永远由用户点保存后，走各视图原有的 addBp / upsertExpense / upsertSession。
   ★ 为什么单位强制「人话」：库里 post.actualUf 存的是 mL，表单按 kg 显示。
     让模型直接吐 2100 还是 2.1，它永远会错一半。所以工具参数一律用
     公斤 / 小时 / mL·min⁻¹，归一化（uf kg → actualUf mL）只在这里做一次。
   ★ 为什么校验要在这里再判一遍：模型不受 LIMITS 约束，会给出 sys=400、
     amount=200000 这类值。UI 后面还有一层校验，但那层会把用户晾在
     一个填了错值的表单里；不如在生成卡片前就拦下来，直接告诉他超范围。
   ★ 单文件构建时本文件进「共享作用域」，内部辅助名统一 aif / AIT 前缀，
     函数名带 ai 前缀，避免与 store/calc 的 num、md、at 这类短名相撞。
   ============================================================ */
import { BP_CTX, LIMITS, EXPENSE_REASONS, validateBp } from './schema.js';
import { MED_EX_TOOL } from './variant.config.js';

const AIT_CTX_IDS = BP_CTX.map(x => x.id);
const AIT_REASON_IDS = EXPENSE_REASONS.map(x => x.id);
const AIT_REASON_NAME = Object.fromEntries(EXPENSE_REASONS.map(x => [x.id, x.name]));
const AIT_CTX_NAME = Object.fromEntries(BP_CTX.map(x => [x.id, x.name]));

/* 时段 → 默认时刻（本地小时）。
   ★ 模型给的是「昨天早上」这种粒度，不是精确到分。这里落一个合理时刻，
     卡片上会把它显示出来，用户看着不对可以去表单细改。
   ★ 不把「透前」绑到实际场次时间上：那要查库、要判断有没有场次，
     错误路径太多。9 点是个安全默认。 */
const AIT_CTX_HOUR = {
  morning: 7, preHD: 9, intraHD: 11, postHD: 12,
  bedtime: 21, symptom: 12, other: 12
};

/* ── 工具声明（OpenAI function calling 格式） ──
   ★ description 写的是「什么时候调」不是「这个工具做什么」——模型判断
     该不该出手全靠这句。写「记录血压」它会看到血压两个字就调；
     写成「用户明确给出要记录的新数值时才调」才拦得住「我血压高吗」。 */
export const AI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'fill_bp',
      description: '当用户明确说出要记录的新的血压数值（如「刚量了 145 92 心跳 78」「昨天早上 138/86」）时调用。只是询问、评价、回忆历史时不要调用。数值不全或有歧义时不要调用，先用一句话反问。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '本地日期 YYYY-MM-DD。说「今天」用今天，说「昨天」用昨天' },
          ctx: {
            type: 'string',
            enum: AIT_CTX_IDS,
            description: '时段：morning 晨起 / preHD 透前 / intraHD 透中 / postHD 透后 / bedtime 睡前 / symptom 不适时 / other 其他'
          },
          sys: { type: 'integer', description: '高压（收缩压）。「145/92」里前面那个是高压' },
          dia: { type: 'integer', description: '低压（舒张压）。「145/92」里后面那个是低压' },
          hr: { type: 'integer', description: '心率（脉搏）。用户没提就不填' }
        },
        required: ['date', 'ctx', 'sys', 'dia']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fill_expense',
      description: '当用户明确说出要记的一笔支出（如「今天停车费 20」「买了三盒降压药 86 块 5」「这次透析原价 520 自费 140」）时调用。amount 一律填自费（自己实际掏的钱）；用户提到原价 / 总费用 / 发票金额时才填 origAmount。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '本地日期 YYYY-MM-DD，默认今天' },
          reason: {
            type: 'string',
            enum: AIT_REASON_IDS,
            description: '分类：hd 透析费 / hdmed 透析药费 / lab 化验费 / daily 日常药费 / other 其他。停车、交通、伙食这类都归 other'
          },
          amount: { type: 'number', description: '自费金额（元），最多两位小数' },
          origAmount: { type: 'number', description: '原价（医保前总费用，元）。只有用户明确说了原价才填，没说就省略' },
          note: { type: 'string', description: '简短备注，可空' }
        },
        required: ['date', 'reason', 'amount']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fill_session',
      description: '当用户明确说出要补记的一次透析数据（涨水、脱水量、干体重、时长、血流量、透前透后血压）时调用。单位一律用公斤 / 小时 / mL每分钟，不要换算。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '透析日期 YYYY-MM-DD' },
          gain: { type: 'number', description: '涨水量，公斤（如「涨了 2.1」就是 2.1）' },
          uf: { type: 'number', description: '脱水量，公斤（如「脱了 2 公斤」就是 2，不要写成 2000）' },
          dryWt: { type: 'number', description: '干体重，公斤。只有用户明确说到干体重才填' },
          hours: { type: 'number', description: '透析时长，小时（如 4 或 3.5）' },
          qb: { type: 'integer', description: '血流量，mL/min' },
          preSys: { type: 'integer', description: '透前高压' },
          preDia: { type: 'integer', description: '透前低压' },
          postSys: { type: 'integer', description: '透后高压' },
          postDia: { type: 'integer', description: '透后低压' }
        },
        required: ['date']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fill_med',
      description: `当用户明确说出「吃了什么药」这件已经发生的事（如「${MED_EX_TOOL[0]}」「${MED_EX_TOOL[1]}」）时调用。只记用户说出口的药名和剂量，绝不自己补通用名、绝不推断剂量。用户只是在问「你能不能记药」「我吃了什么」而没有给出具体药名时，不要调用。`,
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: '服药日期 YYYY-MM-DD，默认今天' },
          meds: {
            type: 'array',
            description: '这次吃的药，一次可以多种',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: '药名，用用户说的那个名字，不要补全或翻译' },
                dose: { type: 'string', description: '剂量，如「2粒」「1片」「10mg」。用户没说就不填' }
              },
              required: ['name']
            }
          }
        },
        required: ['date', 'meds']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'query_history',
      description: '只读查询历史记录。上下文里只带了近 7 天的摘要，任何超出这个窗口的问题（三个月前的钾、去年的涨水、上个月花了多少）都必须先调这个工具查，不许直接说「我看不到」。返回的是本地查出的原文，不是整份档案。',
      parameters: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            enum: ['lab', 'bp', 'session', 'expense', 'event'],
            description: 'lab=化验单项趋势；bp=血压；session=透析场次（含涨水/脱水/干体重）；expense=费用；event=事件（住院、发热等）'
          },
          metric: {
            type: 'string',
            description: 'kind=lab 时必填，中文名即可：血钾、血磷、血钙、白蛋白、血红蛋白、肌酐、尿素、PTH、铁蛋白、CRP、碳酸氢根、spKt/V、URR 等'
          },
          from: { type: 'string', description: '起始日期 YYYY-MM-DD。不确定就不填，按 kind 的默认范围查' },
          to: { type: 'string', description: '结束日期 YYYY-MM-DD，默认今天' }
        },
        required: ['kind']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_memo',
      description: '用户希望你长期记住某件**不会变**的事时调用（如「记住我的干体重是 62.5」「以后别叫我患者，叫我老张」「我说涨水指的是透析间期增重」）。只提议长期背景与表达偏好。绝对不要提议：单次数值（今天的体重、这次的血压）、口令缩写（「aa 就是那两种药」）、化验结果、任何会过期的东西。调用只是提议，用户还要自己点「记下」才生效。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '一句长期有效的陈述，用用户自己的说法，不要加工成结论' }
        },
        required: ['text']
      }
    }
  }
];

/* ── 流式 tool_calls 分片累加 ──
   OpenAI 兼容协议里，流式下的工具调用是这么来的：
     chunk1: delta.tool_calls = [{index:0, id:'call_x', function:{name:'fill_bp', arguments:''}}]
     chunk2: delta.tool_calls = [{index:0, function:{arguments:'{"date"'}}]
     chunk3: delta.tool_calls = [{index:0, function:{arguments:':"2026-12-06",...'}}]
   所以 name 只出现一次、arguments 要按 index 逐片拼。
   ★ 但不同服务商实现有差异：有的把整个 arguments 一次给完（拼一次也对），
     有的用扁平结构（d.name / d.arguments 而不是 d.function.*），
     有的 index 缺失。下面三条兼容分支就是为它们准备的，别删。 */
export function aiNewToolAcc() { return { list: [] }; }

export function aiPushToolDelta(acc, deltas) {
  if (!acc || !Array.isArray(deltas)) return;
  deltas.forEach(d => {
    if (!d || typeof d !== 'object') return;
    /* index 缺失时按「追加到末尾」处理（单工具调用场景最常见） */
    let i = typeof d.index === 'number' ? d.index : (acc.list.length ? acc.list.length - 1 : 0);
    if (d.id) {
      /* 同一 index 换 id = 换了一个新调用（多工具并行），往后挪一格 */
      const cur = acc.list[i];
      if (cur && cur.id && cur.id !== d.id) i = acc.list.length;
    }
    while (acc.list.length <= i) acc.list.push({ index: acc.list.length, id: '', name: '', args: '' });
    const t = acc.list[i];
    if (d.id && !t.id) t.id = String(d.id);
    const fn = d.function || null;
    if (fn) {
      if (fn.name && !t.name) t.name = String(fn.name);
      if (typeof fn.arguments === 'string') t.args += fn.arguments;
      else if (fn.arguments && typeof fn.arguments === 'object') t.args += JSON.stringify(fn.arguments);
    }
    /* 扁平写法兜底 */
    if (d.name && !t.name) t.name = String(d.name);
    if (typeof d.arguments === 'string') t.args += d.arguments;
  });
}

/** 收尾：解析 JSON。解析不了的 args 置 null —— 上层据此提示「没解析出」，绝不猜。
 *  ★ 带上 id：查询类工具要把结果作为 role:'tool' 回传，必须用同一个 tool_call_id 对上。 */
export function aiFinishTools(acc) {
  return (acc && acc.list ? acc.list : [])
    .map(t => {
      let args = null;
      try { args = t.args ? JSON.parse(t.args) : {}; } catch (e) { /* 解析不了保持 null：上层据此提示「没解析出」 */ }
      return { id: String(t.id || ''), name: String(t.name || ''), args };
    })
    .filter(t => t.name);
}

/* ── 校验辅助 ── */
function aifNum(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
}
function aifInt(v) {
  const n = aifNum(v);
  return n == null || !Number.isInteger(n) ? null : n;
}
/** 严格校验 YYYY-MM-DD 且是真实存在的日期（2026-02-31 不算） */
function aifYmd(v) {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return '';
  return s;
}
/** 本地日期键（与 calc.dayKey 同语义，不引它是因为这里要能独立单测） */
function aifDay(dt) {
  const p = n => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

/** 「昨天早上」→ 具体 ISO 时刻。
 *  推算时刻落在未来（比如上午 10 点说「今天睡前」）就退回「现在」，
 *  否则会存出一个未来时间的血压，趋势图会把它排到最前面。 */
function aifAt(ymd, ctx, now) {
  const [y, m, d] = ymd.split('-').map(Number);
  const h = AIT_CTX_HOUR[ctx] != null ? AIT_CTX_HOUR[ctx] : 12;
  const dt = new Date(y, m - 1, d, h, 0, 0, 0);
  if (dt.getTime() > now.getTime() + 5 * 60000) return now.toISOString();
  return dt.toISOString();
}

function aifMd(ymd) {
  const [, m, d] = String(ymd).split('-').map(Number);
  return `${m}/${d}`;
}
const aifMoney = n => Number(n).toLocaleString('zh-CN', {
  minimumFractionDigits: 2, maximumFractionDigits: 2
});

/* ── 校验 + 归一 ──
   返回 {ok:true, kind, fields, label} | {ok:false, msg}
   fields 是「归一后、可直接交给 store 的字段」，卡片显示 label。
   ★ 这里判失败时**不弹卡片**，直接把 msg 显示在气泡里 —— 让用户知道
     是数值有问题，而不是 AI 没听懂。 */
export function aiValidateTool(name, args, now = new Date()) {
  if (!args || typeof args !== 'object') {
    return { ok: false, msg: '模型返回的参数不是合法 JSON，没解析出要记的数。再说一遍试试。' };
  }
  const today = aifDay(now);

  if (name === 'fill_bp') {
    const date = aifYmd(args.date);
    if (!date) return { ok: false, msg: `日期「${String(args.date || '空')}」不是有效日期，没记。` };
    if (date > today) return { ok: false, msg: `日期 ${date} 在未来，没记。` };
    if (date < '2000-01-01') return { ok: false, msg: `日期 ${date} 太早，没记。` };
    const ctx = AIT_CTX_IDS.indexOf(String(args.ctx)) >= 0 ? String(args.ctx) : 'other';
    const sys = aifInt(args.sys), dia = aifInt(args.dia);
    const hrRaw = args.hr == null || args.hr === '' ? null : aifInt(args.hr);
    if (sys == null) return { ok: false, msg: '高压不是整数，没记。' };
    if (dia == null) return { ok: false, msg: '低压不是整数，没记。' };
    /* 规则与快录/编辑抽屉同一套（schema.validateBp），这里只换文案语气 */
    const chk = validateBp({ sys, dia, hr: hrRaw });
    if (!chk.ok) {
      const msg = {
        missing: '高压或低压缺失，没记。',
        sysRange: `高压 ${sys} 超出可录入范围 ${LIMITS.sys.join('–')}，请核对。`,
        diaRange: `低压 ${dia} 超出可录入范围 ${LIMITS.dia.join('–')}，请核对。`,
        reversed: `高压 ${sys} 不高于低压 ${dia}，像填反了，没记。`,
        hrRange: `心率 ${hrRaw} 超出范围 ${LIMITS.hr.join('–')}，请核对。`
      }[chk.code];
      return { ok: false, msg };
    }
    const at = aifAt(date, ctx, now);
    const label = `${aifMd(date)} ${AIT_CTX_NAME[ctx]} ${sys}/${dia}${hrRaw != null ? ` 脉${hrRaw}` : ''}`;
    return { ok: true, kind: 'bp', fields: { at, ctx, sys, dia, hr: hrRaw }, label };
  }

  if (name === 'fill_expense') {
    const date = aifYmd(args.date);
    if (!date) return { ok: false, msg: `日期「${String(args.date || '空')}」不是有效日期，没记。` };
    if (date > today) return { ok: false, msg: `日期 ${date} 在未来，没记。` };
    const reason = AIT_REASON_IDS.indexOf(String(args.reason)) >= 0 ? String(args.reason) : 'other';
    const raw = aifNum(args.amount);
    if (raw == null) return { ok: false, msg: '金额不是数字，没记。' };
    if (raw <= 0) return { ok: false, msg: '金额必须大于 0，没记。' };
    /* 与费用页键盘同一口径：上限 99999.99、两位小数 */
    const amount = Math.round(raw * 100) / 100;
    if (amount > 99999.99) return { ok: false, msg: '金额超过 99999.99，没记。' };
    /* 原价可选：只在用户明确说了才带上；比自费还小就是录错，退回让用户自己填 */
    let origAmount = null;
    if (args.origAmount != null && args.origAmount !== '') {
      const o = aifNum(args.origAmount);
      if (o == null) return { ok: false, msg: '原价不是数字，没记。' };
      origAmount = Math.round(o * 100) / 100;
      if (origAmount > 99999.99) return { ok: false, msg: `原价超过 99999.99，没记。` };
      if (origAmount < amount) return { ok: false, msg: `原价 ${origAmount} 比自费 ${amount} 还小，没记。` };
    }
    const note = args.note == null ? '' : Array.from(String(args.note)).slice(0, 40).join('');
    const label = `${AIT_REASON_NAME[reason]} ${aifMoney(amount)} 元${origAmount ? `（原价 ${aifMoney(origAmount)}）` : ''} · ${aifMd(date)}${note ? ' · ' + note : ''}`;
    return { ok: true, kind: 'expense', fields: { date, reason, amount, origAmount, note }, label };
  }

  if (name === 'fill_session') {
    const date = aifYmd(args.date);
    if (!date) return { ok: false, msg: `日期「${String(args.date || '空')}」不是有效日期，没记。` };
    if (date > today) return { ok: false, msg: `日期 ${date} 在未来，没记。` };
    const f = { date };
    const num = (k, range, dec) => {
      if (args[k] == null || args[k] === '') return true;
      const n = aifNum(args[k]);
      if (n == null) return `${k} 不是数字`;
      if (range && (n < range[0] || n > range[1])) return `${k} ${n} 超出范围 ${range.join('–')}`;
      f[k] = dec ? +n.toFixed(dec) : n;
      return true;
    };
    const checks = [
      num('gain', [0, 20], 1), num('uf', [0, 10], 1), num('dryWt', LIMITS.wt, 1),
      num('hours', LIMITS.hours, 1), num('qb', LIMITS.qb, 0),
      num('preSys', LIMITS.sys, 0), num('preDia', LIMITS.dia, 0),
      num('postSys', LIMITS.sys, 0), num('postDia', LIMITS.dia, 0)
    ];
    const bad = checks.find(c => c !== true);
    if (bad) return { ok: false, msg: bad + '，没记。' };
    /* ★ 2026-12-10：只有日期不算「补记」。原来这样也能过，保存后是一条全空的「已完成」
       场次，会污染次数与涨水统计，并随自动同步上云。 */
    if (Object.keys(f).length <= 1) {
      return { ok: false, msg: '没听出要补记什么（只有日期）。说一下涨水、脱水、时长或透前透后血压里的任一项。' };
    }
    if (f.preSys != null && f.preDia != null && f.preSys <= f.preDia) {
      return { ok: false, msg: `透前 ${f.preSys}/${f.preDia} 高压不高于低压，像填反了，没记。` };
    }
    if (f.postSys != null && f.postDia != null && f.postSys <= f.postDia) {
      return { ok: false, msg: `透后 ${f.postSys}/${f.postDia} 高压不高于低压，像填反了，没记。` };
    }
    /* ★ 唯一的单位归一：公斤 → mL。表单显示 kg，库里存 mL。 */
    const norm = {};
    if (f.uf != null) norm.actualUf = Math.round(f.uf * 1000);
    const bits = [aifMd(date)];
    if (f.gain != null) bits.push(`涨${f.gain}kg`);
    if (f.uf != null) bits.push(`脱${f.uf}kg`);
    if (f.dryWt != null) bits.push(`干${f.dryWt}kg`);
    if (f.hours != null) bits.push(`${f.hours}h`);
    if (f.qb != null) bits.push(`${f.qb}mL/min`);
    if (f.preSys != null && f.preDia != null) bits.push(`透前${f.preSys}/${f.preDia}`);
    if (f.postSys != null && f.postDia != null) bits.push(`透后${f.postSys}/${f.postDia}`);
    return { ok: true, kind: 'session', fields: f, norm, label: bits.join(' ') };
  }

  if (name === 'fill_med') {
    /* 日期缺省按今天（用户说「刚吃了」不会带日期），但显式给了未来日期要拒 */
    const date = aifYmd(args.date) || today;
    if (date > today) return { ok: false, msg: `日期 ${date} 在未来，没记。` };
    if (date < '2000-01-01') return { ok: false, msg: `日期 ${date} 太早，没记。` };
    /* 兼容三种写法：{meds:[{name,dose}]} / {meds:['药名']} / {names:[...]} */
    const raw = Array.isArray(args.meds) ? args.meds
      : (Array.isArray(args.names) ? args.names : null);
    if (!raw) return { ok: false, msg: '没解析出药名，没记。' };
    const list = [];
    for (const it of raw) {
      const nm = typeof it === 'string' ? it
        : (it && it.name != null ? String(it.name) : '');
      const name2 = Array.from(nm.trim().replace(/\s+/g, ' ')).slice(0, 24).join('');
      if (!name2) continue;
      /* 「药」「吃药」这种没有辨识度的词不算药名 —— 存进去等于没记 */
      if (/^(药|吃药|服药|这个药|那个药)$/.test(name2)) continue;
      const dRaw = it && typeof it === 'object' && it.dose != null ? String(it.dose) : '';
      list.push({ name: name2, dose: Array.from(dRaw.trim()).slice(0, 12).join('') });
    }
    if (!list.length) return { ok: false, msg: '没听出具体是哪几种药，没记。再说一次药名？' };
    if (list.length > 12) return { ok: false, msg: `一次说了 ${list.length} 种药，太多了，没记。` };
    /* 当天用「现在」，补记的往日用中午 12 点 —— 卡片上会显示，不对可以去血压页改 */
    const at = date === today ? now.toISOString() : aifAt(date, 'other', now);
    const label = `${aifMd(date)} ${list.map(m => m.name + (m.dose ? ' ' + m.dose : '')).join('、')}`;
    return { ok: true, kind: 'med', fields: { at, date, list }, label };
  }

  if (name === 'propose_memo') {
    /* ★ 记忆写入没有「自动」这一说：这里只产出一张待确认的卡，
       用户点「记下」才落进 prefs.aiMem。理由见 ask.js 的 saveFill。 */
    const t = String(args.text == null ? '' : args.text).trim().replace(/\s+/g, ' ');
    if (!t) return { ok: false, msg: '没听出要记什么，没记。' };
    if (Array.from(t).length < 2) return { ok: false, msg: '这条太短，没记。' };
    if (Array.from(t).length > 200) {
      return { ok: false, msg: `一条记忆最多 200 字，这条 ${Array.from(t).length} 字，拆成几条再说。` };
    }
    /* 单次数值不进记忆：模型很容易把「今天涨水 2.1」当成长期事实记下来，
       三个月后它会拿这一个点当规律回答。这里拦一道，比事后发现好。 */
    if (/\d+\s*(kg|公斤|毫升|ml|mmHg|次\/分)/i.test(t) && !/维持|固定|一直是|平时/.test(t)) {
      return { ok: false, msg: '这条像单次数值，不适合进长期记忆（会过期）。如果要留，说「我平时…」这种长期说法。' };
    }
    return { ok: true, kind: 'memo', fields: { text: t }, label: t };
  }

  return { ok: false, msg: `模型调了一个没实现的工具 ${name}，没记。` };
}

/** 给 prompt 用：「今天 2026-12-07 星期日」—— 不注入这个，模型算「昨天」会错。 */
export function aiTodayLine(now = new Date()) {
  const wd = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
  return `今天是 ${aifDay(now)}（${wd}），当前时刻 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}。`;
}

/* ============================================================
   健康档案 · schema：结构定义、默认值、校验、版本
   v2 §3：一切以事件为中心；派生值不入库；schema 版本号硬门槛。
   ============================================================ */
export const SCHEMA = 2;
export const KIND = 'dialysis-health-archive';

/** 空档案。P0 阶段站点从这里开始，不导入任何旧数据。 */
export function emptyArchive() {
  return {
    schema: SCHEMA,
    kind: KIND,
    profile: {
      name: '', sex: '', birthYear: null, height: null,
      dialysisStart: '', primaryDisease: '',
      center: '', schedule: [2, 4, 6],       // 周二四六（保留：血压板块 7 处在用）
      /* P2 新增：按星期配班次。有它时以它为准，schedule 自动同步为它的键。
         只有 schedule 的老数据 → 班次留空，不猜上午下午。 */
      scheduleDetail: {},                    // { 2:{shift:'PM',hours:3}, ... }
      residualUrine: null, allergies: '', notes: ''
    },
    targets: {},          // 指标目标覆盖（医嘱优先）
    /* 个人偏好：随档案云同步，换设备不用重设。
       favMetrics=null 表示未自定义（用默认血磷/血钙/甲状旁腺）；customMeds=自定义降压药名。
       ★ 2026-12-10：AI 口令表（aiMacro）与长期记忆（aiMem）已从档案里拿掉 ——
         它们会随档案上云、跟着备份导出，而内容是用户说过的原话与长期说明。
         现在只存在本机独立键里（store.js 的 aiLocal），旧档案里的那两份在启动时搬过去。 */
    prefs: { favMetrics: null, customMeds: [] },
    dryWeights: [],       // {id, date, kg, reason, by}
    prescriptions: [],    // {id, date, hours, qb, qd, dialysate{}, anticoag{}, dialyzer, note, rev}
    /* ★ 2026-12-06：`access`（血管通路）整块删掉 —— 只有一张「P4 期实现」的占位卡，
       从没有过录入入口。normalize 是 Object.assign(emptyArchive(), raw)，
       云端若还存着这个键会被带进来，但移出 ARRAY_KEYS 后不补 id/updatedAt、不参与合并。 */
    bp: [],               // {id, at, sys, dia, hr, ctx, arm, posture, medTaken, sessionId, note}
    sessions: [],         // 见 emptySession()
    labs: [],             // {id, month, date, val{}, note, src[], edited}
    /* 用药方案。scope：daily=日常（降压药随血压记）/ dialysis=透析中给药 /
       other=其它日常药（不绑血压也不绑透析，如碳酸氢钠）—— 只有 other 进「今日·用药」页。 */
    meds: [],             // {id, name, scope, dose, unit, freq, start, end, metricId, note, rev}
    medChanges: [],       // {id, date, medId, from, to, basisMetric, basisValue, decidedBy, recheckDue, result, verdict}
    events: [],           // {id, date, type, title, note}
    /* 费用：自费必填 + 原价（医保前总费用）可空，按本地日 date 统计月度/年度。
       ★ 医保支付不落库：= 原价 − 自费，只是展示时的减法。各地规则不同，
         存下来就得维护规则表，坏数据比没数据更难收拾。
       reason 固定枚举（见 EXPENSE_REASONS），不给自由输入 —— 分类一碎统计就废。 */
    expenses: [],         // {id, date, reason, amount, origAmount|null, note}
                          //  amount = 自费；origAmount = 原价，老记录没有此字段
    /* meta.savedAt：整份档案最后写入时间（合并时用于记录时间戳打平时的决胜）。
       meta.deleted：墓碑表 { 记录id: 删除时刻 ISO }。删除必须随档案上云，
       否则"手机删掉的记录会在电脑复活并被推回云端"（并集合并的必然结果）。
       ★ 墓碑是数据不是垃圾：会随档案同步，且不按时间清理（原因见 normalize 里的说明）。 */
    meta: { savedAt: '', rev: 0, deleted: {} }
  };
}

/** 参与合并的数组字段（每条都必须有 id 与 updatedAt） */
export const ARRAY_KEYS = ['dryWeights', 'prescriptions', 'bp', 'sessions', 'labs', 'meds', 'medChanges', 'events', 'expenses'];

/** 费用原因：固定枚举，不可自由输入（自由输入会把「透析费/血透/透析」碎成三类） */
export const EXPENSE_REASONS = [
  { id: 'hd', name: '透析费' },
  { id: 'hdmed', name: '透析药费' },
  { id: 'lab', name: '化验费' },
  { id: 'daily', name: '日常药费' },
  { id: 'other', name: '其他' }
];

/** 记录 id 的前缀（补 id 时用，便于人工辨认来源） */
export const ID_PREFIX = {
  dryWeights: 'dw', prescriptions: 'rx', bp: 'bp',
  sessions: 'hd', labs: 'lab', meds: 'med', medChanges: 'mc', events: 'ev', expenses: 'ex'
};

/** 血压场景（v2 §3.6） */
export const BP_CTX = [
  { id: 'morning', name: '晨起' },
  { id: 'preHD',   name: '透前' },
  { id: 'intraHD', name: '透中' },
  { id: 'postHD',  name: '透后' },
  { id: 'bedtime', name: '睡前' },
  { id: 'symptom', name: '不适时' },
  { id: 'other',   name: '其他' }
];

/** 班次：只留上午/下午（用户 2026-12-04 决定去掉夜档） */
export const SHIFT = [
  { id: 'AM', name: '上午' },
  { id: 'PM', name: '下午' }
];
/** 场次状态：进行中 / 已完成 / 漏透 / 提前下机。
 *  ★ `running` 是**自动态**，不给人手动选 —— 由 startAt/endAt 推导（有开始无结束），
 *    判定在 calc.phaseOf，不要另立一张状态表。 */
/** 漏透原因（chip 单选，可留空） */
export const MISSED_REASONS = [
  { id: 'fever', name: '发热不适' },
  { id: 'access', name: '内瘘问题' },
  { id: 'personal', name: '个人原因' },
  { id: 'center', name: '中心停诊' },
  { id: 'other', name: '其他' }
];

/** 治疗模式：可多选（HD+HP = 常规透析 + 灌流 串联）。默认只有常规透析。 */
export const MODALITY = [
  { id: 'HD',  name: '常规透析', full: '血液透析 HD' },
  { id: 'HDF', name: '血滤',     full: '血液透析滤过 HDF' },
  { id: 'HP',  name: '灌流',     full: '血液灌流 HP' }
];

/** 治疗模式 id → 中文缩写。老数据里可能存着 HF / UF 等已不在选项里的值，保留可读映射。 */
const MOD_LABEL = { HD: '常规透析', HDF: '血滤', HP: '灌流', HF: '血滤', UF: '单纯超滤' };
export function modLabel(id) { return MOD_LABEL[id] || id || ''; }

/** 一次透析（五段式，v2 §3.4）。P0 只建结构，不填数据。 */
export function emptySession(date = '', shift = '') {
  return {
    id: '', date, shift,                    // A 基本
    /* P2 新增：漏透与状态。漏透场次不参与派生计算，但计入日历与月度统计。 */
    status: 'done',                         // done | missed | partial
    missed: false,
    missedReason: '',
    startAt: '', endAt: '', center: '',
    /* 时间戳来源：'' 未定 / auto 由录入自动打点 / manual 人手动改。
       只有两端都是 auto 时才允许用「时长」反推校准开始时刻，人不许被机器改。 */
    startAtSrc: '', endAtSrc: '',
    modality: ['HD'],
    dialyzer: '',
    pre: {                                   // B 透前
      wt: null, sys: null, dia: null, hr: null,
      /* 涨水量（间期增重）kg：新表单直接手填，不再靠「透前体重 − 上次透后体重」推。
         老数据没有这个字段，calc 会自动退回老算法，历史记录照旧能算。 */
      gain: null,
    },
    rx: {                                    // C 本次处方（默认沿用上次）
      dryWt: null, targetUf: null, hours: null, qb: null,
      na: null, k: null, ca: null, bicarb: null, temp: null,
      anticoag: ''
    },
    intra: [],                               // D 透中监测点 {time,sys,dia,hr,ufDone,symptoms,action}
    events: [],                              // D 事件 {id,type,time,note,action,result}
    medsGiven: [],                           // D 透析中给药 {medId,dose}
    post: {                                  // E 透后
      wt: null, actualUf: null, durationActual: null,
      /* 时长来源：'' 自动（= 下机 − 上机）/ manual 人改过。
         ★ 2026-12-05：开始与结束时刻是机器给的真实值，时长只是它的差；
           默认跟着时刻算，人改过才存成手动，免得改了时刻忘了改时长。 */
      durationSrc: '',
      sys: null, dia: null, hr: null,
    },
    adequacy: { bunPre: null, bunPost: null, spKtV: null },  // F 充分性
    note: '', edited: false
  };
}

/** 字段校验范围（录入笔误防线，不是医学判定） */
export const LIMITS = {
  sys: [50, 300], dia: [30, 180], hr: [20, 260],
  wt: [20, 200], uf: [0, 8000], hours: [0.25, 12],
  qb: [50, 600], qd: [100, 1000], temp: [30, 42]
};

/** at 统一成 UTC ISO（Z）。
 *  ★ 迁移数据写的是 +08:00、新录入写的是 Z，同一个数组里两种写法并存。
 *    排序与日键都走 Date（calc.ts / calc.dayKey）所以现在不出错，
 *    但任何按字符串比较或截取的代码都会踩坑（Z 与 +08:00 混排会错位）。
 *  只改写法、不改时刻；解析不了的原样保留，绝不猜。 */
function canonAt(v) {
  if (typeof v !== 'string' || !v) return v;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : v;
}

/** 把对象上指定的键过一遍 num()：只接受 number | null，其余归 null。键不存在的不动。 */
function numKeys(o, keys) {
  if (!o || typeof o !== 'object') return o;
  keys.forEach(k => { if (k in o) o[k] = num(o[k]); });
  return o;
}
/* 各记录类型里的数值字段（库里只该是 number | null）。文本字段一律不碰。 */
const NUM_KEYS = {
  bp: ['sys', 'dia', 'hr'],
  dryWeights: ['kg'],
  expenses: ['amount', 'origAmount'],
  medChanges: ['basisValue'],
  prescriptions: ['hours', 'qb', 'qd']
};
const DIALYSATE_NUM = ['na', 'k', 'ca', 'bicarb', 'temp'];
const PROFILE_NUM = ['height', 'birthYear', 'residualUrine'];
const SESS_PRE_NUM = ['wt', 'sys', 'dia', 'hr', 'gain'];
const SESS_RX_NUM = ['dryWt', 'targetUf', 'hours', 'qb', 'na', 'k', 'ca', 'bicarb', 'temp'];
const SESS_POST_NUM = ['wt', 'actualUf', 'durationActual', 'sys', 'dia', 'hr'];
const SESS_ADE_NUM = ['bunPre', 'bunPost', 'spKtV'];
const INTRA_NUM = ['sys', 'dia', 'hr', 'ufDone'];

/** 归一化：补齐缺字段、修正类型，永不猜字段 */
export function normalize(raw) {
  const base = emptyArchive();
  const d = Object.assign(base, raw || {});
  d.profile = Object.assign(base.profile, d.profile || {});
  numKeys(d.profile, PROFILE_NUM);
  /* P2：scheduleDetail 与 schedule 保持一致。
     有 detail 以它为准；只有 schedule（老数据）则 detail 留空，不猜班次。 */
  if (!d.profile.scheduleDetail || typeof d.profile.scheduleDetail !== 'object') d.profile.scheduleDetail = {};
  const detKeys = Object.keys(d.profile.scheduleDetail).map(Number).filter(n => n >= 0 && n <= 6);
  if (detKeys.length) {
    d.profile.schedule = detKeys.sort((a, b) => a - b);
    for (const k of detKeys) {
      const it = d.profile.scheduleDetail[k] || {};
      d.profile.scheduleDetail[k] = {
        shift: it.shift === 'AM' || it.shift === 'PM' ? it.shift : '',
        hours: num(it.hours)
      };
    }
  } else if (!Array.isArray(d.profile.schedule)) {
    d.profile.schedule = [];
  }
  for (const k of ['targets']) d[k] = d[k] || {};
  /* prefs 归一 + 旧本机键一次性迁移（换设备/旧版本升级时不丢自定义） */
  d.prefs = Object.assign(
    { favMetrics: null, customMeds: [] },
    d.prefs || {}
  );
  if (!Array.isArray(d.prefs.favMetrics)) d.prefs.favMetrics = null;
  if (!Array.isArray(d.prefs.customMeds)) d.prefs.customMeds = [];
  d.prefs.customMeds = d.prefs.customMeds.filter(x => typeof x === 'string' && x).slice(0, 8);
  /* ★ 2026-12-10：AI 口令表与长期记忆不再属于档案（原来在 prefs 里，会随档案上云、随备份导出）。
     这里一律从档案里摘掉 —— 旧档案里的那两份由 store.init() 一次性搬进本机独立键（aiLocal），
     归一规则也搬到了 store.js 的 aiLocalNorm()。 */
  delete d.prefs.aiMacro;
  delete d.prefs.aiMem;
  delete d.prefs.aiMemOn;
  try {
    if (d.prefs.favMetrics == null && typeof localStorage !== 'undefined') {
      const oldFav = JSON.parse(localStorage.getItem('ha_lab_favs') || 'null');
      if (Array.isArray(oldFav) && oldFav.length) d.prefs.favMetrics = oldFav.filter(x => typeof x === 'string');
    }
    if (!d.prefs.customMeds.length && typeof localStorage !== 'undefined') {
      const oldMed = JSON.parse(localStorage.getItem('ha_bp_meds') || '[]');
      if (Array.isArray(oldMed)) d.prefs.customMeds = oldMed.filter(x => typeof x === 'string' && x).slice(0, 8);
    }
  } catch (e) { /* 无 localStorage 环境（Node 测试）跳过 */ }
  for (const k of ARRAY_KEYS) {
    if (!Array.isArray(d[k])) d[k] = [];
  }
  d.meta = Object.assign(base.meta, d.meta || {});
  /* 墓碑归一：老版本把删除记在本机 localStorage 的数组里（不进档案、不上云），
     这里统一成 { id: ISO }。数组形式的老数据按档案 savedAt 补时间。 */
  const stampAt = d.meta.savedAt || new Date(0).toISOString();
  const rawDel = d.meta.deleted;
  const del = {};
  if (Array.isArray(rawDel)) {
    rawDel.forEach(id => { if (id) del[String(id)] = stampAt; });
  } else if (rawDel && typeof rawDel === 'object') {
    Object.keys(rawDel).forEach(id => {
      const t = Date.parse(String(rawDel[id] || ''));
      del[String(id)] = Number.isFinite(t) ? new Date(t).toISOString() : stampAt;
    });
  }
  /* ★ 2026-12-11：不再按时间清理墓碑。
     原来这里删掉 120 天前的条目，理由是"删除已传播到所有设备"。但传播没有确认机制：
     一台超过 120 天没同步的设备（或一份旧备份）手里还留着那条记录，墓碑一被清掉，
     下次合并它就把记录推回来 —— 删除被撤销，还会扩散到其它设备。
     墓碑很小（一条 = 一个 id + 一个时间），不清理的代价可以忽略；
     真要清理，也得等能确认"对端已无该 id"的时候，那需要服务端配合。 */
  d.meta.deleted = del;
  /* 每条记录补 id 与 updatedAt：合并按记录级时间戳决胜，
     不再"本地一律覆盖远端"（那会让电脑的旧副本赢过手机的新改动）。
     老记录没有 updatedAt，用档案 savedAt 兜底。 */
  for (const k of ARRAY_KEYS) {
    /* ★ 2026-12-10：非对象元素（null / 字符串 / 数组）直接丢掉。原来原样留着，
       合并时 lMap.set(r.id, r) 会抛 TypeError、同步静默中断。导入入口已拦一层，
       这里兜住云端下发的坏数据。 */
    d[k] = d[k].filter(r => r && typeof r === 'object' && !Array.isArray(r)).map(r => {
      if (!r.id) r.id = uid(ID_PREFIX[k] || 'x');
      if (!r.updatedAt) r.updatedAt = stampAt;
      /* 只归一血压与服药事件的 at（迁移 +08:00 / 新录入 Z 混写）。
         date 字段是"本地日"语义，不动；updatedAt 已由 nowIso 统一成 Z，也不动。 */
      if ((k === 'bp' || k === 'events') && r.at) r.at = canonAt(r.at);
      /* ★ 2026-12-10：数值字段统一过 num()。原来字符串会原样留着 ——
         渲染层一旦漏转义就是存储型注入（P0-4），"120" 这种字符串参与运算还会走拼接。 */
      if (NUM_KEYS[k]) numKeys(r, NUM_KEYS[k]);
      if (k === 'prescriptions') numKeys(r.dialysate, DIALYSATE_NUM);
      if (k === 'labs' && r.val && typeof r.val === 'object' && !Array.isArray(r.val)) {
        for (const id of Object.keys(r.val)) r.val[id] = num(r.val[id]);
      }
      return r;
    });
  }
  d.sessions = d.sessions.map(s => {
    const e = emptySession(s.date, s.shift);
    const out = Object.assign(e, s);
    out.pre = Object.assign(e.pre, s.pre || {});
    out.rx = Object.assign(e.rx, s.rx || {});
    out.post = Object.assign(e.post, s.post || {});
    out.post.durationSrc = out.post.durationSrc === 'manual' ? 'manual' : '';
    out.adequacy = Object.assign(e.adequacy, s.adequacy || {});
    /* ★ 2026-12-10：数值字段统一过 num()（理由同记录数组那一处）；
       透中点里的非对象元素直接丢掉（原来会让 intraMin / sessionIdh 抛 TypeError）。 */
    numKeys(out.pre, SESS_PRE_NUM); numKeys(out.rx, SESS_RX_NUM);
    numKeys(out.post, SESS_POST_NUM); numKeys(out.adequacy, SESS_ADE_NUM);
    if (Array.isArray(out.intra)) {
      out.intra = out.intra.filter(p => p && typeof p === 'object' && !Array.isArray(p)).map(p => numKeys(p, INTRA_NUM));
    }
    /* P2：状态归一。missed 与 status 必须自洽，不留下矛盾数据。
       ★ 2026-12-05：开始/结束时间戳是状态的唯一真相 ——
         有开始无结束 = 进行中；有结束 = 已完成（除非漏透/提前下机）。
         这样老数据（没有时间戳）不会被误判成"进行中"，仍按原 status 保留。 */
    out.missed = out.missed === true || out.status === 'missed';
    out.startAt = out.startAt || '';
    out.endAt = out.endAt || '';
    out.startAtSrc = out.startAtSrc === 'auto' || out.startAtSrc === 'manual' ? out.startAtSrc : '';
    out.endAtSrc = out.endAtSrc === 'auto' || out.endAtSrc === 'manual' ? out.endAtSrc : '';
    if (out.missed) out.status = 'missed';
    else if (out.startAt && !out.endAt) out.status = 'running';
    else if (out.status !== 'partial') out.status = 'done';
    if (!['done', 'missed', 'partial', 'running'].includes(out.status)) out.status = 'done';
    out.shift = out.shift === 'AM' || out.shift === 'PM' ? out.shift : '';
    return out;
  });
  d.meta = Object.assign(base.meta, d.meta || {});
  d.schema = SCHEMA;
  d.kind = KIND;
  return d;
}

/** 版本迁移：每次结构变更 +1，在此加一条迁移函数 */
const MIGRATIONS = {
  // 1: (old) => {...}   // v1 → v2 在 P6 数据迁移期实现
};
export function migrate(data) {
  let d = data || {};
  let v = Number(d.schema) || 1;
  while (v < SCHEMA) {
    const fn = MIGRATIONS[v];
    if (!fn) { d = normalize(d); break; }   // 无迁移函数则按新结构归一
    d = fn(d); v += 1; d.schema = v;
  }
  return normalize(d);
}

/** 数值解析：空串/空白/null → null，非有限数 → null
 *  ★ 2026-12-10 两处修正：
 *    1) 纯空白串原来落成 0（Number('') === 0），于是空输入被当成"0 公斤 / 0 mL"；
 *    2) 逗号原来无条件去掉，"1,5" 这种小数点写法会被放大成 15。
 *       现在只去"后面正好跟 3 位数字"的千分位逗号，其余一律按不是数字处理（null）。 */
export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s.replace(/(\d),(?=\d{3}(?!\d))/g, '$1'));
  return Number.isFinite(n) ? n : null;
}

/** 血压数值规则 —— 快录、编辑抽屉、AI 填表三处共用一套。
 *  ★ 只判规则、不判文案：三处语气不同（撒 toast / 表单内联红字 / AI 气泡），
 *    文案由调用方按 code 自己写。否则「高压不能低于低压」这句话会出现三种版本。
 *  ★ 阈值只认 LIMITS，别在这里写死数字。
 *  @returns {{ok:true} | {ok:false, code:'missing'|'sysRange'|'diaRange'|'reversed'|'hrRange'}} */
export function validateBp(v) {
  const s = num(v && v.sys), d = num(v && v.dia), h = num(v && v.hr);
  if (s == null || d == null) return { ok: false, code: 'missing' };
  if (s < LIMITS.sys[0] || s > LIMITS.sys[1]) return { ok: false, code: 'sysRange' };
  if (d < LIMITS.dia[0] || d > LIMITS.dia[1]) return { ok: false, code: 'diaRange' };
  /* 相等也算填反：血压不可能上下一样，多半是两个格子填重了 */
  if (s <= d) return { ok: false, code: 'reversed' };
  if (h != null && (h < LIMITS.hr[0] || h > LIMITS.hr[1])) return { ok: false, code: 'hrRange' };
  return { ok: true };
}
export function uid(prefix = 'x') {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
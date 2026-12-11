/* ============================================================
   示例数据：一份"看起来像真的"的三个月档案

   ★ 为什么是生成器而不是一个静态 demo-data.json：
     静态文件的日期是死的，半年后打开会看到"最近三个月"其实是去年 —— 那不是示例，
     是误导。这里按"今天往前 90 天"现算，永远是一份新鲜的近况。
     （要一份看得见的 JSON 快照，跑 build/make_demo.mjs，它用同一个生成器落盘。）

   ★ 数值为什么这么定（这部分比代码重要，改之前先读）：
     - 干体重 46.5 kg，三个月里缓慢降到 46.1 —— 干体重是**每周微调**的量，不是常量
     - 涨水 1.5–2.4 kg（干体重的 3–5%）；周六那场前面隔了 3 天，涨水明显更多
     - 血压：晨起偏高 142–165、透前最高、透后掉到 108–128、睡前 132–152
       这个形状是透析患者真实的日内节律，不是随机数
     - 化验：Hb 105–114（轻度贫血，目标 110–130）、血磷 1.55–2.05（偏高，HD 患者常见）、
       PTH 280–480、透前尿素 22–27 / 透后 7–9（URR 66–72%，刚好过 65% 线）
     - 假得离谱的示例（涨水 0.3 kg、血压全 120/80）会让真正的患者一眼关掉页面

   ★ 确定性：固定种子的 PRNG。同一台机器同一天跑两次，结果完全一样（方便截图与验收）。
   ============================================================ */
import { SCHEMA, KIND, emptySession } from './schema.js';
import { store } from './store.js';

/** 32 位确定性伪随机（mulberry32）—— 不用 Math.random，否则每次载入数据都不一样 */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const ymm = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

/**
 * 生成示例档案。
 * @param {{days?:number, seed?:number, today?:Date}} opts
 *   days  往前生成多少天（默认 90）
 *   seed  随机种子（默认固定值，保证可复现）
 *   today 基准日（默认今天；测试里可传固定日期）
 */
export function buildDemoArchive(opts = {}) {
  const days = opts.days || 90;
  const seed = opts.seed == null ? 20261210 : opts.seed;
  const now = opts.today instanceof Date ? opts.today : new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()); // 本地零点

  const rnd = mulberry32(seed);
  const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const rf = (a, b, dec = 1) => {
    const p = Math.pow(10, dec);
    return Math.round((a + rnd() * (b - a)) * p) / p;
  };
  const dayAt = off => { const d = new Date(today); d.setDate(d.getDate() + off); return d; };
  const isoAt = (d, hh, mm) => {
    const x = new Date(d); x.setHours(hh, mm, 0, 0); return x.toISOString();
  };
  /* 记录 id 用固定前缀 + 序号：可复现，且一眼能看出是示例数据 */
  let n = 0;
  const nid = p => `${p}_demo${String(++n).padStart(4, '0')}`;
  const stamp = isoAt(today, 8, 0);

  const bp = [];
  const sessions = [];
  const dryWeights = [];
  const events = [];

  /* 干体重基线：每月往下调 0.2（真实世界里就是这个量级，不是随机抖动） */
  const dryWtAt = off => Math.round((46.5 - 0.2 * Math.floor(-off / 30)) * 10) / 10;

  for (let off = -(days - 1); off <= 0; off++) {
    const d = dayAt(off);
    const dow = d.getDay();
    const isHD = [2, 4, 6].includes(dow);          // 周二四六
    const isToday = off === 0;

    /* ── 透析场次（今天不开，避免出现"进行中"） ── */
    if (isHD && !isToday) {
      const dryWt = dryWtAt(off);
      /* 周二前面隔了 3 天（周六→周二），涨水明显更多 —— 这是间期增重的真实形态 */
      const gain = dow === 2 ? rf(2.0, 2.8, 1) : rf(1.4, 2.2, 1);
      const s = emptySession(ymd(d), 'PM');
      s.id = nid('hd');
      s.status = 'done';
      s.center = '示例透析中心';
      s.startAt = isoAt(d, 13, ri(0, 9));
      s.startAtSrc = 'auto';
      s.endAt = isoAt(d, 17, ri(0, 12));
      s.endAtSrc = 'auto';
      s.modality = [dow === 4 ? 'HDF' : 'HD'];     // 每周四做一次血滤，和真实排班一致
      s.dialyzer = 'FX80';
      s.pre = {
        wt: Math.round((dryWt + gain) * 10) / 10,
        sys: ri(148, 168), dia: ri(84, 100), hr: ri(66, 82),
        gain
      };
      s.rx = {
        dryWt, targetUf: Math.round(gain * 1000),
        hours: 4, qb: dow === 4 ? 260 : 250, na: 138, k: 2.0, ca: 1.5,
        bicarb: 32, temp: 36.5, anticoag: '低分子肝素 3000 IU'
      };
      const postWt = Math.round((dryWt + rf(0, 0.15, 1)) * 10) / 10;
      s.post = {
        wt: postWt,
        actualUf: Math.round(gain * 1000 * rf(0.92, 1.06, 2)),
        durationActual: 4,
        durationSrc: '',
        sys: ri(108, 128), dia: ri(66, 84), hr: ri(72, 88)
      };
      /* 透前/透后尿素：URR 落在 66–72%，刚好过 65% 那条线 —— 既有说服力又不完美 */
      const bunPre = rf(22, 27.5, 1);
      s.adequacy = {
        bunPre,
        bunPost: Math.round(bunPre * rf(0.28, 0.34, 3) * 10) / 10,
        spKtV: null                                 // 机器值放在化验单里，不在这里重复
      };
      sessions.push(s);

      /* 服药：每次透析前吃一片降压药（对应 今日记录 里的服药行） */
      events.push({
        id: nid('ev'), date: ymd(d), type: 'medTaken',
        title: '氨氯地平', note: '5mg', at: isoAt(d, 7, ri(30, 50)), updatedAt: stamp
      });
    }

    /* ── 血压：透析日 4 次，非透析日 2 次（今天只记早上那一次） ── */
    const push = (hh, mm, sys, dia, hr, ctx) => {
      bp.push({
        id: nid('bp'), at: isoAt(d, hh, mm), sys, dia, hr, ctx,
        arm: 'left', posture: '', medTaken: null, sessionId: '', note: '',
        updatedAt: stamp
      });
    };
    push(7, ri(5, 50), ri(142, 165), ri(82, 98), ri(62, 78), 'morning');
    if (isToday) continue;                          // 今天只到早上，别再往后编
    if (isHD) {
      push(12, ri(20, 50), ri(148, 168), ri(84, 100), ri(68, 84), 'preHD');
      push(17, ri(5, 25), ri(108, 128), ri(66, 84), ri(72, 88), 'postHD');
    } else if (rnd() < 0.4) {
      push(15, ri(0, 59), ri(128, 148), ri(78, 92), ri(64, 78), 'other');
    }
    push(21, ri(10, 55), ri(132, 152), ri(78, 92), ri(60, 76), 'bedtime');
  }

  /* ── 化验：每月一张，落在透析日（充分性要靠同日场次配对） ── */
  const sessionDates = sessions.map(s => s.date).sort();
  const nearSession = off => {
    const target = ymd(dayAt(off));
    let pick = sessionDates[0];
    let best = Infinity;
    sessionDates.forEach(dt => {
      const gap = Math.abs(Date.parse(dt) - Date.parse(target));
      if (gap < best) { best = gap; pick = dt; }
    });
    return pick;
  };
  const labs = [-14, -44, -74].map(off => {
    const date = nearSession(off);
    const bunPre = rf(22, 27.5, 1);
    const val = {
      wbc: rf(4.8, 7.2, 2),
      neut_n: rf(2.8, 4.5, 2),
      rbc: rf(3.4, 3.9, 2),
      hb: ri(105, 114),
      hct: rf(32, 36, 1),
      mcv: rf(88, 96, 1),
      plt: ri(170, 230),
      alb: rf(37.5, 41, 1),
      urea: bunPre,
      urea_post: Math.round(bunPre * rf(0.28, 0.34, 3) * 10) / 10,
      crea: ri(820, 980),
      crea_post: ri(300, 380),
      ktv: rf(1.25, 1.42, 2),
      k: rf(4.4, 5.6, 1),
      na: ri(136, 141),
      cl: ri(98, 104),
      ca: rf(2.18, 2.42, 2),
      p: rf(1.55, 2.05, 2),
      pth: ri(280, 480),
      crp: rf(1.2, 5.5, 1),
      ferr: ri(180, 380),
      tsat: rf(21, 32, 1),
      tco2: ri(21, 26),
      alp: ri(60, 110),
      glu: rf(5.2, 8.5, 1),
      tc: rf(3.8, 5.2, 2),
      tg: rf(1.4, 2.4, 2),
      alt: ri(12, 30),
      ast: ri(14, 28)
      /* ★ 不写 urr / creadrop：它们是派生指标，由 urea/urea_post 现算。
         写进去等于给演示版一个"算不出来也不会报错"的假象。 */
    };
    const d = new Date(date);
    return { id: nid('lab'), month: ymm(d), date, val, note: '', src: [], edited: false, updatedAt: stamp };
  });

  /* ── 干体重调整记录：与 sessions 里 rx.dryWt 的台阶对得上 ── */
  dryWeights.push({ id: nid('dw'), date: ymd(dayAt(-days + 2)), kg: 46.5, reason: '入院评估', by: '示例医生', updatedAt: stamp });
  dryWeights.push({ id: nid('dw'), date: ymd(dayAt(-60)), kg: 46.3, reason: '复诊调整（下机后偏低）', by: '示例医生', updatedAt: stamp });
  dryWeights.push({ id: nid('dw'), date: ymd(dayAt(-30)), kg: 46.1, reason: '复诊调整（血压偏低）', by: '示例医生', updatedAt: stamp });

  /* ── 处方 / 用药 ── */
  const prescriptions = [-88, -58, -28].map(off => {
    const d = dayAt(off);
    return {
      id: nid('rx'), date: ymd(d), hours: 4,
      qb: off <= -58 ? 260 : 250, qd: 500,
      dialysate: { na: 138, k: 2.0, ca: 1.5, bicarb: 32, temp: 36.5 },
      anticoag: '低分子肝素 3000 IU',
      dialyzer: 'FX80',
      note: off === -28 ? '干体重下调 0.2 kg' : '',
      rev: 1, updatedAt: stamp
    };
  });

  /* scope 三个合法值：'daily'（日常口服，降压药随血压记）/ 'dialysis'（透析中给）/
     'other'（其它日常药，不绑血压也不绑透析，进「今日 → 用药」页）。
     药品分类属于展示信息，放 note 里 —— 写进 scope 会让分组判错。 */
  const meds = [
    { id: nid('med'), name: '氨氯地平', scope: 'daily', dose: '5mg', freq: '每日一次', start: ymd(dayAt(-200)), end: '', metricId: 'sys', note: '降压', rev: 1 },
    { id: nid('med'), name: '缬沙坦', scope: 'daily', dose: '80mg', freq: '每日一次', start: ymd(dayAt(-200)), end: '', metricId: 'sys', note: '降压', rev: 1 },
    { id: nid('med'), name: '碳酸钙', scope: 'daily', dose: '0.6g', freq: '每日三次（餐中）', start: ymd(dayAt(-200)), end: '', metricId: 'p', note: '降磷', rev: 1 },
    { id: nid('med'), name: '骨化三醇', scope: 'daily', dose: '0.25μg', freq: '每日一次', start: ymd(dayAt(-120)), end: '', metricId: 'pth', note: 'CKD-MBD', rev: 1 },
    { id: nid('med'), name: '重组人促红素', scope: 'dialysis', dose: '4000IU', freq: '每周三次（透析中）', start: ymd(dayAt(-200)), end: '', metricId: 'hb', note: '贫血', rev: 1 },
    { id: nid('med'), name: '碳酸氢钠片', scope: 'other', dose: '0.5g', freq: '每日两次', start: ymd(dayAt(-150)), end: '', metricId: 'tco2', note: '纠酸', rev: 1 },
    { id: nid('med'), name: '叶酸片', scope: 'other', dose: '5mg', freq: '每日一次', start: ymd(dayAt(-150)), end: '', metricId: 'hb', note: '贫血辅助', rev: 1 }
  ].map(m => Object.assign(m, { updatedAt: stamp }));

  /* 日常用药流水（近 7 天，kind='daily'）：让「今日 → 用药」的胶囊与流水账有内容。
     今天只到早上 —— 与血压同一条规矩，不编"还没到点"的记录。 */
  for (let off = -6; off <= 0; off++) {
    const d = dayAt(off);
    events.push({
      id: nid('ev'), date: ymd(d), type: 'medTaken', kind: 'daily',
      title: '碳酸氢钠片', note: '0.5g', at: isoAt(d, 8, ri(0, 25)), updatedAt: stamp
    });
    events.push({
      id: nid('ev'), date: ymd(d), type: 'medTaken', kind: 'daily',
      title: '叶酸片', note: '5mg', at: isoAt(d, 8, ri(26, 45)), updatedAt: stamp
    });
    if (off < 0) events.push({
      id: nid('ev'), date: ymd(d), type: 'medTaken', kind: 'daily',
      title: '碳酸氢钠片', note: '0.5g', at: isoAt(d, 19, ri(0, 30)), updatedAt: stamp
    });
  }

  const medChanges = [{
    id: nid('mc'), date: ymd(dayAt(-28)), medId: meds[0].id,
    from: '5mg', to: '5mg', basisMetric: 'sys', basisValue: '透前 150–165',
    decidedBy: '示例医生', recheckDue: ymd(dayAt(2)),
    result: '透前高压仍偏高，维持原量观察', verdict: 'keep', updatedAt: stamp
  }];

  /* ── 费用：自费必填 + 原价可空（月度透析费带原价，药费/化验费只记自费 ——
     覆盖率不全正是真实形态，AI 查询会明说"几笔填了原价"） ── */
  const expenses = [];
  [-2, -1, 0].forEach(k => {
    const d = dayAt(k * 30 - 2);
    const m = ymm(d);
    expenses.push({ id: nid('ex'), date: `${m}-05`, reason: 'hd', amount: 1180, origAmount: ri(4600, 5200), note: '本月透析自费', updatedAt: stamp });
    expenses.push({ id: nid('ex'), date: `${m}-12`, reason: 'hdmed', amount: ri(260, 420), note: '', updatedAt: stamp });
    expenses.push({ id: nid('ex'), date: `${m}-20`, reason: 'lab', amount: ri(160, 240), note: '月度化验', updatedAt: stamp });
  });

  return {
    schema: SCHEMA,
    kind: KIND,
    profile: {
      name: '示例患者', sex: 'M', birthYear: 1968, height: 170,
      dialysisStart: '2021-03', primaryDisease: '糖尿病肾病',
      center: '示例透析中心',
      schedule: [2, 4, 6],
      scheduleDetail: { 2: { shift: 'PM', hours: 4 }, 4: { shift: 'PM', hours: 4 }, 6: { shift: 'PM', hours: 4 } },
      residualUrine: 200, allergies: '', notes: ''
    },
    targets: {},                                   // 走默认/年龄档，不预设"医嘱目标"
    prefs: { favMetrics: null, customMeds: [] },
    dryWeights,
    prescriptions,
    bp,
    sessions,
    labs,
    meds,
    medChanges,
    events,
    expenses,
    meta: { savedAt: stamp, rev: 1, deleted: {} }
  };
}

/** 示例数据的一句话说明（按钮旁边用，别让用户以为这是他的记录） */
export const DEMO_NOTE = '示例数据是一份虚构的三个月档案，用来看看图表长什么样；它不是你的记录，也不会同步到云端。';

/* ── 载入 / 清除 ──
   ★ 这两件事放在这里而不是视图里：它们会整份替换档案，是最容易出事的一步，
     必须只有一处实现。视图只负责问一句"确定吗"和弹 toast。 */

/** 当前档案是不是示例数据（用于首页顶部提示条与"清除"入口） */
export function isDemo() {
  return !!store.getMeta().demo;
}

/** 载入示例数据。返回 { ok, counts } —— 和 importJSON 同构，视图不用分两套 */
export function loadDemo(opts) {
  const archive = buildDemoArchive(opts);
  const r = store.importJSON(JSON.stringify(archive));
  if (!r.ok) return r;
  /* 打标记：首页要靠它提醒"这是示例，不是你的记录"，
     否则用户在演示数据上录了真实血压，事后分不清哪条是真的。 */
  store.setMeta({ demo: true, demoAt: new Date().toISOString() });
  return r;
}

/** 清除示例数据：整份清空并摘掉标记。只清本机（reset 内部 push:false） */
export function clearDemo() {
  store.reset();
  store.setMeta({ demo: false });
}

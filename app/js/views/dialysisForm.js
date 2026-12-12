/* ============================================================
   健康档案 · 透析「修改」抽屉（原五段表单）
   ------------------------------------------------------------
   ★ 2026-12-05 改版：主页面不再用这张表单，改成「快录」——
     一格数字 + 一个按钮（开始 / 结束），每一步落库。
     这张表单整体搬进底部抽屉，点标题右侧「修改」才打开，
     承担「把这一场所有数据再改一遍」：五个数值 + 时间段 + 治疗模式 +
     抗凝 + 透析液成分 + 用药 + 备注。

   只记每次真正会看的东西：
     五格  干体重 / 涨水量 / 脱水量 / 透析时长 / 血流量
     派生  涨水占比、超滤率、**脱水量建议范围**
     用药  数值填完自动展开药单 → 点一下带默认剂量，可改可删
   ------------------------------------------------------------
   ★ 不再录透前/透后体重：涨水量改为直接手填（透析机上直接读得到），
     干体重从处方带出（「透析 · 处方」里有完整时间线，两处入口不如一处）。
   ★ 「血流量」是国标 GB/T 13074 术语（QB，mL/min，临床常用 200–400），
     不是透析液流量（QD）。
   ★ 派生值全部走 calc.js，视图内不另写公式
   ★ 表单只写自己管的字段；透中监测/事件/充分性等历史字段原样保留，
     不因为这次没画出来就被清空（collect 以原场次为基底）
   ============================================================ */
import { store } from '../store.js';
import { LIMITS, num, SHIFT, MODALITY, emptySession } from '../schema.js';
import {
  REF, fmt, sessionDerived, targetUf, ufAdvice, ufRate, hoursOf, clockOf, ts
} from '../calc.js';
import { $, $$, esc, toast, card, badge, ICON_BACK } from '../ui/components.js';

/* 表单状态：抽屉开着时才有值，关掉即丢弃未保存的改动 */
let F = null;

/** 五格定义：key=写入路径，dec=小数位，ph=占位
 *  ★ 2026-12-05：脱水量原来是 mL，和干体重/涨水量（kg）混着填，
 *    同一个「水量」三格两种单位，核对时还得心算 ×1000。
 *    现在 UI 统一 kg；**存储仍是 mL**（post.actualUf / rx.targetUf 不动），
 *    只在填/显示两端换算，历史数据与所有派生计算不受影响。 */
const SLOTS = [
  { key: 'dryWt', name: '干体重',   unit: 'kg',     dec: 1, ph: '如 46.5' },
  { key: 'gain',  name: '涨水量',   unit: 'kg',     dec: 1, ph: '如 2.5' },
  { key: 'uf',    name: '脱水量',   unit: 'kg',     dec: 1, ph: '如 2.5' },
  { key: 'hours', name: '透析时长', unit: 'h',      dec: 1, ph: '如 3' },
  { key: 'qb',    name: '血流量',   unit: 'mL/min', dec: 0, ph: '如 220' }
];

/** 默认血流量：临床常用 200–400，取 220 作为首次录入的缺省值 */
const DEFAULT_QB = 220;


/** 透析常用药预设：默认剂量来自用户口述与常规用法，**以医嘱为准** */
export const MED_PRESETS = [
  { id: 'lmwh',     name: '低分子肝素', dose: '3500', unit: 'IU', note: '抗凝，一般上机时给' },
  { id: 'epo',      name: '促红素',     dose: '4000', unit: 'IU', note: '通常每周 2–3 次，不是每次都打' },
  { id: 'lcar',     name: '左卡尼汀',   dose: '1',     unit: 'g',  note: '透后静注，常用 1–2 g' },
  { id: 'parical',  name: '帕立骨化醇', dose: '5',     unit: 'μg', note: '约 0.04–0.1 μg/kg，不超过隔日一次' },
  { id: 'iron',     name: '补铁剂',     dose: '',      unit: 'mg', note: '蔗糖铁常用 100–200 mg/次' },
  { id: 'glucose',  name: '葡萄糖',     dose: '',      unit: 'mL', note: '50% 高糖，按需（低血压/低血糖）' }
];

/** ★2026-12-12：编辑抽屉的快捷药签以「可管理的透析清单」为准——一旦 meds[] 里有 scope=dialysis
 *  的条目（进过快录页会种子、或用户改过），就用它；否则回退到 MED_PRESETS（还没种子时）。
 *  这样在快录页 ⚙ 里新增/改名的透析药，也能在这里一键加入本场。 */
function dialMedMenu() {
  const seeded = (store.get().meds || []).filter(m => m && m.scope === 'dialysis' && !m.end);
  if (seeded.length) return seeded.map(m => ({ id: m.id, name: m.name, dose: m.dose || '', unit: m.unit || '', note: m.note || '' }));
  return MED_PRESETS;
}

/** 回填显示：按格的小数位补齐（体重 49 → "49.0"，避免看起来像漏了精度） */
function fmtSlot(key, raw) {
  if (raw == null || raw === '') return '';
  const sl = SLOTS.find(s => s.key === key);
  const n = num(raw);
  if (n == null) return String(raw);
  return sl && sl.dec > 0 ? n.toFixed(sl.dec) : String(n);
}

/** 读已有场次里的给药记录：兼容老结构 {medId,dose} */
function readMeds(ses) {
  const src = (ses && Array.isArray(ses.medsGiven)) ? ses.medsGiven : [];
  const all = store.get().meds || [];
  return src.map(m => {
    if (!m) return null;
    if (m.name) return { name: String(m.name), dose: m.dose == null ? '' : String(m.dose), unit: m.unit || '' };
    const ref = all.find(x => x && x.id === m.medId);
    return { name: ref ? ref.name : '（已删用药）', dose: m.dose == null ? '' : String(m.dose), unit: ref ? (ref.unit || '') : '' };
  }).filter(Boolean);
}

/** ISO → 「HH:MM」（本地时区）；空值返回空串 */
function timeStr(iso) {
  const t = ts(iso);
  if (t == null) return '';
  return clockOf(new Date(t).toISOString());
}

/** 初始化表单状态：已有场次回填，新建则干体重/时长/血流量沿用上次处方 */
export function initForm(date, session, prefill) {
  const dw = store.currentDryWt();
  const lastRx = store.latestRxBefore(date);
  const ses = session || null;
  const rx = (ses && ses.rx) || {};
  /* 时长：有真实时间段就以「下机 − 上机」为准（机器给的两个时刻比手填更可信）；
     没有就用本次处方时长，再退回上一场的处方 */
  const planH = (ses && ses.rx && ses.rx.hours != null) ? ses.rx.hours
    : (lastRx && lastRx.hours != null ? lastRx.hours : null);
  const hEff = hoursOf(ses, planH);
  const raw = {
    dryWt: rx.dryWt != null ? rx.dryWt : dw,
    gain: ses && ses.pre ? ses.pre.gain : null,
    /* 脱水量：库里程 mL，表单里按 kg 显示（÷1000，保留 1 位） */
    uf: ses && ses.post && ses.post.actualUf != null ? ses.post.actualUf / 1000 : null,
    hours: hEff.h,
    qb: rx.qb != null ? rx.qb
      : (lastRx && lastRx.qb != null ? lastRx.qb : DEFAULT_QB)
  };
  const vals = {};
  Object.keys(raw).forEach(k => { vals[k] = fmtSlot(k, raw[k]); });

  F = {
    date,
    id: ses ? ses.id : '',
    ses,                                   // 原场次，作 collect 的基底（保住表单没画的字段）
    slot: 'gain',
    vals,
    dirty: false,
    shift: ses ? ses.shift : '',
    modality: ses && ses.modality && ses.modality.length ? ses.modality.slice() : ['HD'],
    meds: readMeds(ses),
    /* 药单默认收起；数值填完（见 maybeOpenMeds）自动展开 */
    medPicker: false,
    /* 时长来源：'manual' 人改过；否则跟着时间段算 */
    durSrc: (ses && ses.post && ses.post.durationSrc === 'manual') ? 'manual' : '',
    /* 时间段（本地时刻）—— 与快录的两个按钮写的是同一对字段 */
    times: {
      start: ses ? timeStr(ses.startAt) : '',
      end: ses ? timeStr(ses.endAt) : '',
      /* ★ 2026-12-10：下机在次日（跨零点）。原来两个时刻都落在 F.date 当天，
         23:00 上机、01:00 下机的场次在表单里改不动（校验报"结束要晚于开始"）。 */
      nextDay: ses ? isNextDay(date, ses.endAt) : false
    },
    more: {
      /* 体外无肝素（有出血时用）：存 rx.anticoag = 'none'，默认不勾 */
      hepFree: !!(ses && ses.rx && ses.rx.anticoag === 'none'),
      na: rx.na != null ? String(rx.na) : '',
      k: rx.k != null ? String(rx.k) : '',
      ca: rx.ca != null ? String(rx.ca) : '',
      bicarb: rx.bicarb != null ? String(rx.bicarb) : '',
      temp: rx.temp != null ? String(rx.temp) : '',
      note: (ses && ses.note) || ''
    },
    open: { more: false }
  };
  /* AI 预填：只覆盖它给了的槽位，没给的保留表单原值（别把算出来的时长、沿用的血流量清掉） */
  if (prefill) applyPrefill(prefill);
  return F;
}

/** 把 AI 给的字段映射到表单槽位。
 *  ★ 单位不用换算：表单本身就按 kg/h/mL·min 显示，collect() 里才做 uf kg → mL。 */
function applyPrefill(p) {
  SLOTS.forEach(sl => {
    if (p[sl.key] == null || p[sl.key] === '') return;
    const n = num(p[sl.key]);
    if (n == null) return;
    F.vals[sl.key] = sl.dec > 0 ? n.toFixed(sl.dec) : String(n);
  });
}

/** 抽屉关闭：丢弃未保存的改动（保存过的不受影响，早就在库里） */
export function resetForm() {
  F = null;
}

/** 表单是否有未保存改动。供 main.js 判断「回前台拿到云端新数据时能不能整页重绘」 */
export function hasUnsaved() {
  return !!(F && F.dirty);
}

/** 把表单值组装成场次对象（只写本表单管的字段，其余沿用原场次） */
function collect() {
  const v = F.vals, m = F.more;
  const n = x => (x === '' || x == null) ? null : num(x);
  const base = F.ses ? JSON.parse(JSON.stringify(F.ses)) : emptySession(F.date, F.shift);
  const gain = num(v.gain);
  const uf = num(v.uf), dw = num(v.dryWt);

  base.id = F.id || '';
  base.date = F.date;
  base.shift = F.shift || '';
  base.missed = false;
  base.modality = F.modality.slice();

  /* 时间段：两个时刻是真实记录，摘要在快录里按出来的 */
  const sIso = F.times.start ? isoAt(F.date, F.times.start) : '';
  const eIso = F.times.end ? isoAt(F.date, F.times.end, F.times.nextDay) : '';
  base.startAt = sIso;
  base.endAt = eIso;
  base.startAtSrc = sIso ? 'manual' : '';
  base.endAtSrc = eIso ? 'manual' : '';

  /* 时长：跟着时间段算（有人改过就以人为准）。两端都有才有真实差值。 */
  const winH = (sIso && eIso && ts(eIso) > ts(sIso))
    ? Math.round((ts(eIso) - ts(sIso)) / 36000) / 100 : null;
  const typedH = num(v.hours);
  base.post = Object.assign({}, base.post, {
    actualUf: uf != null ? Math.round(uf * 1000) : null
  });
  if (F.durSrc === 'manual' && typedH != null) {
    base.post.durationActual = typedH;
    base.post.durationSrc = 'manual';
  } else if (winH != null) {
    base.post.durationActual = winH;
    base.post.durationSrc = '';
  } else {
    base.post.durationActual = typedH;
    /* 没手改过就保持「自动」—— 预填的处方时长不该变成手动值，
       否则以后补上时间段，时长不会再跟着时刻走 */
    base.post.durationSrc = '';
  }

  /* 涨水量手填进 pre.gain；透前/透后体重表单不再管，保留原值不动（老数据不被清空） */
  base.pre = Object.assign({}, base.pre, { gain });
  /* 抗凝：勾了「体外无肝素」→ none；取消勾选只在原值是 none 时清空，
     其余历史值（如「低分子肝素」）原样保留，不被这次保存抹掉 */
  const origAnti = (base.rx && base.rx.anticoag) || '';
  const anti = F.more.hepFree ? 'none' : (origAnti === 'none' ? '' : origAnti);
  base.rx = Object.assign({}, base.rx, {
    dryWt: dw,
    /* 拟脱水 = 涨水量折 mL（脱到干体重所需）；无涨水量时退回老算法 */
    targetUf: gain != null ? Math.round(gain * 1000) : targetUf(num(base.pre && base.pre.wt), dw),
    qb: n(v.qb),
    anticoag: anti,
    na: n(m.na), k: n(m.k), ca: n(m.ca), bicarb: n(m.bicarb), temp: n(m.temp)
  });
  base.medsGiven = F.meds.map(x => ({ name: x.name, dose: x.dose, unit: x.unit }));
  base.note = m.note || '';

  /* status 跟时间戳走：upsertSession 不归一 status，这里自己写 */
  if (base.startAt && !base.endAt) base.status = 'running';
  else if (base.startAt || base.endAt) base.status = base.status === 'partial' ? 'partial' : 'done';
  else base.status = base.status === 'partial' ? 'partial' : 'done';

  base.edited = true;
  return base;
}

/** 「YYYY-MM-DD」+「HH:MM」→ 本地 ISO 时间戳；任一非法返回空串。nextDay = 落在次日（跨零点下机） */
function isoAt(date, hhmm, nextDay) {
  const [y, m, d] = String(date).split('-').map(Number);
  const [hh, mm] = String(hhmm || '').split(':').map(Number);
  if (!y || !m || !d || !Number.isFinite(hh) || !Number.isFinite(mm)) return '';
  return new Date(y, m - 1, d + (nextDay ? 1 : 0), hh, mm).toISOString();
}

/** iso 的本地日是不是比 date 晚（这场透析跨了零点） */
function isNextDay(date, iso) {
  if (!iso) return false;
  const e = new Date(iso);
  if (isNaN(e.getTime())) return false;
  const [y, m, d] = String(date).split('-').map(Number);
  if (!y || !m || !d) return false;
  return e.getFullYear() !== y || e.getMonth() !== m - 1 || e.getDate() !== d;
}

/** 当前派生（不写库，仅供显示） */
function derived() {
  const last = store.lastPostBefore(F.date);
  const s = collect();
  const d = sessionDerived(s, { dryWt: num(F.vals.dryWt), lastPost: last });
  /* 涨水量已手填：脱到干体重所需 = 涨水量 ×1000，直接喂给建议函数 */
  const gain = num(F.vals.gain);
  d.advice = ufAdvice(d.preWt, d.dryWt, d.hours, gain != null ? gain * 1000 : null);
  return d;
}

/** 校验：返回错误文案或 null。只挡笔误，不做医学判断。 */
function validate() {
  const v = F.vals;
  const inR = (x, r) => x != null && x >= r[0] && x <= r[1];
  const chk = (key, label, r, unit) => {
    const x = num(v[key]);
    return x != null && !inR(x, r) ? `${label} ${x} 超出可录入范围 ${r.join('–')} ${unit}，请核对` : null;
  };
  const err = chk('dryWt', '干体重', LIMITS.wt, 'kg')
    || chk('gain', '涨水量', [0, 30], 'kg')
    || chk('uf', '脱水量', [0, 8], 'kg')
    || chk('hours', '透析时长', LIMITS.hours, '小时')
    || chk('qb', '血流量', LIMITS.qb, 'mL/min');
  if (err) return err;
  const { start, end } = F.times;
  if (start && end && ts(isoAt(F.date, end, F.times.nextDay)) <= ts(isoAt(F.date, start))) {
    return '结束时间要晚于开始时间；若这次跨了零点，请勾选「下机在次日」';
  }
  return null;
}

/** 软提醒（不阻止保存，只提示核对）：脱水量与涨水量差太多时提醒 */
function softWarn(d) {
  const hep = F.meds.some(x => /肝素/.test(x.name || ''));
  if (F.more.hepFree && hep) return '已标记体外无肝素，但本次用药里加了肝素类——请核对（仍已保存）';
  /* 涨水量与脱水量现在同一单位（kg），直接相减即可，不用再 ×1000 */
  const gain = num(F.vals.gain), ufKg = num(F.vals.uf);
  if (gain != null && ufKg != null) {
    const gap = Math.abs(gain - ufKg);
    if (gap > 1.5) return `涨水量 ${fmt(gain, 1)} kg，与填的脱水量 ${fmt(ufKg, 1)} kg 相差 ${fmt(gap, 1)} kg，建议核对（仍已保存）`;
  }
  return '';
}

/* ── 渲染整张表单（放进底部抽屉） ── */
export function renderForm(root, onSaved) {
  if (!F) return;
  const err = validate();
  const shName = F.shift ? (SHIFT.find(x => x.id === F.shift) || {}).name : '';
  const winMs = (F.times.start && F.times.end)
    ? ts(isoAt(F.date, F.times.end, F.times.nextDay)) - ts(isoAt(F.date, F.times.start)) : null;
  const auto = !F.durSrc && winMs != null && winMs >= 15 * 60000;
  const durHint = auto
    ? '透析时长按这两个时刻自动算，不用另填。'
    : F.durSrc === 'manual'
      ? '时长是手动改过的值，不再跟着时刻变。'
      : (winMs != null && winMs < 15 * 60000
        ? '两个时刻相差不到 15 分钟，时长没跟着算，请核对。'
        : '结束留空＝仍在透析中。');

  root.innerHTML = `
    ${card({
      title: '时间段',
      more: `<span class="sub">上机 / 下机</span>`,
      body: `
        <div class="row">
          <label class="tin" for="fStart">开始
            <input type="time" id="fStart" value="${esc(F.times.start)}"></label>
          <label class="tin" for="fEnd">结束
            <input type="time" id="fEnd" value="${esc(F.times.end)}"></label>
        </div>
        <label class="tin"><input type="checkbox" id="fNextDay" ${F.times.nextDay ? 'checked' : ''}> 下机在次日（跨零点）</label>
        <div class="hint">${esc(durHint)}</div>
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '本次数值',
      more: `<span class="sub" id="fProgress"></span>`,
      body: `
        ${slotsHtml()}
        <div class="mt2 numpad dec compact" data-pad="1">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-fkey="${n}">${n}</button>`).join('')}
          <button type="button" class="fn" data-fkey="clear">清空</button>
          <button type="button" data-fkey="0">0</button>
          <button type="button" class="fn" data-fkey="back" aria-label="退格">${ICON_BACK}</button>
          <button type="button" class="fn dot" data-fkey="." aria-label="小数点">.</button>
          <button type="button" class="fn next" data-fkey="next">下一项 ›</button>
        </div>
        <div class="mt3 derive" id="fDerive"></div>
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '本次用药',
      more: `<button type="button" class="btn sm" id="tgMed" aria-expanded="${F.medPicker}">${F.medPicker ? '收起' : '＋ 添加用药'}</button>`,
      body: `
        <div id="medPicker" ${F.medPicker ? '' : 'hidden'}>
          <div class="sub mb2">点一下加入，剂量加完再改。以医嘱为准。</div>
          <div class="chips" id="medPresets">
            ${dialMedMenu().map(p => `<button type="button" class="chip" data-preset="${p.id}" aria-pressed="${F.meds.some(x => x.name === p.name)}">${esc(p.name)}${p.dose ? ' ' + esc(p.dose) + esc(p.unit) : ''}</button>`).join('')}
          </div>
          <div class="mt2 hint">${dialMedMenu().map(p => `${esc(p.name)}：${esc(p.note)}`).join('\u3000')}</div>
          <div class="mt3 row wrap">
            <div class="field grow"><label for="medCName">其他药</label>
              <div class="ctrl"><input id="medCName" type="text" placeholder="药名"></div></div>
            <div class="field grow"><label for="medCDose">剂量</label>
              <div class="ctrl"><input id="medCDose" type="text" inputmode="decimal" placeholder="如 100"></div></div>
            <div class="field grow"><label for="medCUnit">单位</label>
              <div class="ctrl"><input id="medCUnit" type="text" placeholder="如 mg"></div></div>
            <button type="button" class="btn sm" id="medCAdd">加入</button>
          </div>
        </div>
        <div id="medList" class="${F.medPicker ? 'mt3' : ''}"></div>
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '更多',
      more: `<button type="button" class="btn sm ghost" id="tgMore" aria-expanded="${F.open.more}">${F.open.more ? '收起' : '一般不用填'}</button>`,
      body: `<div id="moreBody" ${F.open.more ? '' : 'hidden'}>
        <div class="field">
          <label>治疗模式 <span class="sub">（可多选，默认常规透析）</span></label>
          <div class="chips" id="fModality">
            ${MODALITY.map(m => `<button type="button" class="chip" data-mod="${m.id}" title="${esc(m.full)}" aria-pressed="${F.modality.includes(m.id)}">${esc(m.name)}</button>`).join('')}
          </div>
        </div>
        <div class="mt3 field">
          <label>抗凝</label>
          <div class="chips" id="fAnti">
            <button type="button" class="chip" id="f-hepfree" aria-pressed="${F.more.hepFree}">体外无肝素</button>
          </div>
          <div class="mt2 hint" id="hepFreeHint" ${F.more.hepFree ? '' : 'hidden'}>本次不打低分子肝素，走体外无肝素（有出血时用）。</div>
        </div>
        <div class="mt3 sub mb2">透析液成分（问过医院再填，平时留空）</div>
        <div class="row wrap">
          ${inp('f-na', '钠', F.more.na, 'mmol/L')}
          ${inp('f-k', '钾', F.more.k, 'mmol/L')}
          ${inp('f-ca', '钙', F.more.ca, 'mmol/L')}
        </div>
        <div class="mt2 row wrap">
          ${inp('f-bicarb', '碳酸氢根', F.more.bicarb, 'mmol/L')}
          ${inp('f-temp', '透析液温度', F.more.temp, '℃')}
        </div>
        <div class="mt3 field">
          <label for="f-note">本次备注</label>
          <div class="ctrl"><input id="f-note" type="text" value="${esc(F.more.note)}" placeholder="如 机器报警 / 穿刺情况 / 提前下机"></div>
        </div>
      </div>`
    })}

    <div class="mt3"></div>

    <div class="fmsg" id="fErr" ${err ? '' : 'hidden'} role="alert">${esc(err || '')}</div>
    <div class="mt2 hint">${shName ? esc(shName) + ' · ' : ''}${esc(F.date)}。填得不全也能存，日历会标「待补」，随时回来补。</div>
    <button type="button" class="btn primary big mt2" id="fSave">保存修改</button>
  `;

  bindForm(root, onSaved);
  paintDerive(root);
  paintMeds(root);
}

/** 通用输入框（半宽并排用） */
function inp(id, label, value, ph) {
  return `<div class="field grow">
    <label for="${esc(id)}">${esc(label)}</label>
    <div class="ctrl"><input id="${esc(id)}" type="text" inputmode="decimal" value="${esc(value == null ? '' : value)}" placeholder="${esc(ph || '')}"></div>
  </div>`;
}

function slotsHtml() {
  return `<div class="slots" role="tablist" aria-label="本次透析录入">
    ${SLOTS.map(sl => {
      const v = F.vals[sl.key];
      return `<div class="slot" role="tab" data-fslot="${sl.key}" tabindex="0" aria-selected="${F.slot === sl.key}">
        <div class="k">${esc(sl.name)}</div>
        <div class="v${v ? '' : ' ph'}">${esc(v || '—')}</div>
        <div class="u">${esc(sl.unit)}</div>
      </div>`;
    }).join('')}
  </div>`;
}

/** 数值填完就自动展开药单：核心四项（干体重/涨水量/脱水量/时长）齐了就不再需要点按钮。
    已展开过或已加过药则不重复处理；只展开不滚动，避免打断录入节奏。 */
function maybeOpenMeds(root) {
  if (F.medPicker) return;
  const need = ['dryWt', 'gain', 'uf', 'hours'];
  if (!need.every(k => num(F.vals[k]) != null)) return;
  F.medPicker = true;
  const picker = $('#medPicker', root), tg = $('#tgMed', root);
  if (picker) picker.removeAttribute('hidden');
  if (tg) { tg.setAttribute('aria-expanded', 'true'); tg.textContent = '收起'; }
  paintMeds(root);
}

/** 已加用药列表（只增删时重绘；改剂量走 oninput，不重绘以免丢焦点） */
function paintMeds(root) {
  const host = $('#medList', root);
  if (!host) return;
  if (!F.meds.length) {
    host.innerHTML = F.medPicker ? '' : '<div class="hint">这次没给药就留空。</div>';
    return;
  }
  host.innerHTML = `<div class="med-list">${F.meds.map((m, i) => `
    <div class="med-row">
      <span class="med-name">${esc(m.name)}</span>
      <input class="med-dose" data-mdose="${i}" type="text" inputmode="decimal" value="${esc(m.dose)}" placeholder="剂量" aria-label="${esc(m.name)} 剂量">
      <input class="med-unit" data-munit="${i}" type="text" value="${esc(m.unit)}" placeholder="单位" aria-label="${esc(m.name)} 单位">
      <button type="button" class="btn sm ghost" data-mdel="${i}" aria-label="删除 ${esc(m.name)}">✕</button>
    </div>`).join('')}</div>`;

  $$('[data-mdose]', host).forEach(el => el.oninput = () => { F.meds[+el.dataset.mdose].dose = el.value.trim(); F.dirty = true; });
  $$('[data-munit]', host).forEach(el => el.oninput = () => { F.meds[+el.dataset.munit].unit = el.value.trim(); F.dirty = true; });
  $$('[data-mdel]', host).forEach(el => el.onclick = () => {
    F.meds.splice(+el.dataset.mdel, 1); F.dirty = true;
    paintMeds(root);
    $$('[data-preset]', root).forEach(c => {
      const p = dialMedMenu().find(x => x.id === c.dataset.preset);
      c.setAttribute('aria-pressed', String(F.meds.some(x => x.name === p.name)));
    });
  });
}

function bindForm(root, onSaved) {
  const curSlot = () => SLOTS.find(s => s.key === F.slot) || SLOTS[0];

  const paintSlots = () => {
    $$('[data-fslot]', root).forEach(el => {
      const k = el.dataset.fslot;
      el.setAttribute('aria-selected', String(F.slot === k));
      const v = $('.v', el);
      v.textContent = F.vals[k] || '—';
      v.classList.toggle('ph', !F.vals[k]);
    });
  };

  $$('[data-fslot]', root).forEach(el => {
    const pick = () => { F.slot = el.dataset.fslot; paintSlots(); };
    el.onclick = pick;
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });

  const pad = $('[data-pad]', root);
  if (pad) pad.onclick = e => {
    const b = e.target.closest('[data-fkey]'); if (!b) return;
    const k = b.dataset.fkey;
    const cur = curSlot();
    let v = F.vals[cur.key];
    /* 整数位上限：脱水量 4 位（最大 8000），其余 3 位 */
    const maxInt = cur.key === 'uf' ? 4 : 3;
    if (k === 'clear') v = '';
    else if (k === 'back') v = v.slice(0, -1);
    else if (k === 'next') {
      const i = SLOTS.findIndex(s => s.key === F.slot);
      F.slot = SLOTS[(i + 1) % SLOTS.length].key;
      paintSlots(); paintDerive(root); return;
    } else if (k === '.') {
      if (cur.dec > 0 && !v.includes('.')) v = (v || '0') + '.';
    } else {
      const [ip, dp] = v.split('.');
      if (v.includes('.')) { if ((dp || '').length < cur.dec) v += k; }
      else if ((ip || '').length < maxInt) v += k;
    }
    F.vals[cur.key] = v;
    /* 时长被手动改过：标记来源，别让时间段把它盖回去 */
    if (cur.key === 'hours' && k !== 'next') F.durSrc = 'manual';
    F.dirty = true;
    /* 自动跳格：位数填满才跳，且到最后一格就停住 */
    if (k !== 'clear' && k !== 'back' && k !== '.') {
      const nv = num(v);
      const full = cur.dec === 0 ? v.length >= maxInt
        : (v.includes('.') && v.split('.')[1].length >= cur.dec);
      const i = SLOTS.findIndex(s => s.key === cur.key);
      if (full && nv != null && i < SLOTS.length - 1) F.slot = SLOTS[i + 1].key;
    }
    paintSlots(); paintDerive(root);
    maybeOpenMeds(root);
  };

  /* ── 时间段：改了就按它算时长（同一笔记录里，时刻差就是时长）
     ★ 手改过时长之后又改时刻 → 时长回到「时刻差」：界面写着 08:15–12:05 却按 4.5 h
       算超滤率，是自相矛盾的数。谁最后动，谁说了算。 ── */
  const recalcFromTimes = () => {
    F.dirty = true;
    F.durSrc = '';
    const s = F.times.start, e = F.times.end;
    const sT = s ? ts(isoAt(F.date, s)) : NaN, eT = e ? ts(isoAt(F.date, e, F.times.nextDay)) : NaN;
    if (Number.isFinite(sT) && Number.isFinite(eT) && eT > sT) {
      const h = (eT - sT) / 3600000;
      if (h >= 0.25) {
        F.vals.hours = fmtSlot('hours', Math.round(h * 10) / 10);
        paintSlots();
      }
    }
    paintDerive(root);
  };
  ['start', 'end'].forEach(k => {
    const el = $('#f' + (k === 'start' ? 'Start' : 'End'), root);
    if (!el) return;
    el.oninput = () => { F.times[k] = el.value; recalcFromTimes(); };
  });
  const nd = $('#fNextDay', root);
  if (nd) nd.onchange = () => { F.times.nextDay = nd.checked; recalcFromTimes(); };

  /* ── 用药 ── */
  const tgMed = $('#tgMed', root), picker = $('#medPicker', root);
  if (tgMed && picker) tgMed.onclick = () => {
    F.medPicker = !F.medPicker;
    if (F.medPicker) picker.removeAttribute('hidden'); else picker.setAttribute('hidden', '');
    tgMed.setAttribute('aria-expanded', String(F.medPicker));
    tgMed.textContent = F.medPicker ? '收起' : '＋ 添加用药';
    paintMeds(root);
  };
  const ph = $('#medPresets', root);
  if (ph) ph.onclick = e => {
    const b = e.target.closest('[data-preset]'); if (!b) return;
    const p = dialMedMenu().find(x => x.id === b.dataset.preset);
    if (!p) return;
    const i = F.meds.findIndex(x => x.name === p.name);
    if (i >= 0) F.meds.splice(i, 1);
    else F.meds.push({ name: p.name, dose: p.dose, unit: p.unit });
    b.setAttribute('aria-pressed', String(F.meds.some(x => x.name === p.name)));
    F.dirty = true;
    paintMeds(root);
  };
  const cAdd = $('#medCAdd', root);
  if (cAdd) cAdd.onclick = () => {
    const name = ($('#medCName', root).value || '').trim();
    if (!name) { toast('先填药名'); return; }
    F.meds.push({
      name,
      dose: ($('#medCDose', root).value || '').trim(),
      unit: ($('#medCUnit', root).value || '').trim()
    });
    $('#medCName', root).value = ''; $('#medCDose', root).value = ''; $('#medCUnit', root).value = '';
    F.dirty = true;
    paintMeds(root);
  };

  /* ── 更多 ── */
  const tgMore = $('#tgMore', root), moreBody = $('#moreBody', root);
  if (tgMore && moreBody) tgMore.onclick = () => {
    F.open.more = !F.open.more;
    if (F.open.more) moreBody.removeAttribute('hidden'); else moreBody.setAttribute('hidden', '');
    tgMore.setAttribute('aria-expanded', String(F.open.more));
    tgMore.textContent = F.open.more ? '收起' : '一般不用填';
  };
  ['na', 'k', 'ca', 'bicarb', 'temp', 'note'].forEach(k => {
    const el = $('#f-' + k, root);
    if (el) el.oninput = () => { F.more[k] = el.value.trim(); F.dirty = true; paintDerive(root); };
  });
  const hfBtn = $('#f-hepfree', root), hfHint = $('#hepFreeHint', root);
  if (hfBtn) hfBtn.onclick = () => {
    F.more.hepFree = !F.more.hepFree;
    hfBtn.setAttribute('aria-pressed', String(F.more.hepFree));
    if (hfHint) { if (F.more.hepFree) hfHint.removeAttribute('hidden'); else hfHint.setAttribute('hidden', ''); }
    F.dirty = true;
  };
  const mh = $('#fModality', root);
  if (mh) mh.onclick = e => {
    const b = e.target.closest('[data-mod]'); if (!b) return;
    const id = b.dataset.mod;
    const i = F.modality.indexOf(id);
    if (i >= 0) { if (F.modality.length > 1) F.modality.splice(i, 1); }
    else F.modality.push(id);
    $$('#fModality .chip', root).forEach(c => c.setAttribute('aria-pressed', String(F.modality.includes(c.dataset.mod))));
    F.dirty = true;
  };

  $('#fSave', root).onclick = () => {
    const e2 = validate();
    if (e2) { toast(e2); return; }
    const d = derived();
    if (d.n === 0 && !F.meds.length && !F.more.note) { toast('还没有填任何内容'); return; }
    const saved = store.upsertSession(collect());
    F.id = saved.id;
    F.ses = saved;
    F.dirty = false;
    const warn = softWarn(d);
    const hh = hoursOf(saved).h;
    toast(warn || `已保存${hh != null ? ` · ${fmt(hh, 1)} h` : ''}${d.ufRate != null ? ` · 超滤率 ${fmt(d.ufRate, 1)}` : ''}`);
    if (onSaved) onSaved(saved);
  };
}

/** 重绘派生区与错误态（不重建表单，保住焦点与键盘状态） */
function paintDerive(root) {
  const d = derived();
  const err = validate();
  const host = $('#fDerive', root);
  const prog = $('#fProgress', root);
  const filled = SLOTS.filter(s => F.vals[s.key]).length;
  if (prog) prog.textContent = `${filled}/${SLOTS.length} 项`;

  const eb = $('#fErr', root);
  if (eb) {
    if (err) { eb.textContent = err; eb.removeAttribute('hidden'); }
    else eb.setAttribute('hidden', '');
  }
  if (!host) return;

  const a = d.advice;
  const rj = d.ufRateJudge;
  const rate = d.ufRate != null ? ufRate(d.actualUf, d.dryWt, d.hours) : null;

  /* 建议脱水范围
     ★ 2026-12-05：内部一律 mL（ufAdvice 返回 mL），显示时 ÷1000 转 kg，
       与干体重/涨水量同单位，避免同一屏两种水量单位。 */
  const kg = ml => (ml == null ? '—' : fmt(ml / 1000, 1));
  let advice = '';
  if (a.hi != null) {
    const src = a.hiBy === 'ufr'
      ? `超滤率 ≤${REF.ufRate} mL/kg/h（${fmt(d.dryWt, 1)} kg × ${fmt(d.hours, 1)} h）→ ${kg(a.maxUfr)} kg`
      : `单次 ≤干体重 5% → ${kg(a.maxPct)} kg`;
    const second = a.hiBy === 'ufr'
      ? `单次 ≤干体重 5% → ${kg(a.maxPct)} kg`
      : (a.maxUfr != null ? `超滤率 ≤${REF.ufRate} → ${kg(a.maxUfr)} kg` : '');
    let verdict = '';
    if (a.need != null) {
      if (a.over != null) {
        verdict = `<div class="dv-row"><span class="dv-rk">涨水折合</span>
          <span class="dv-rv">${kg(a.need)} kg</span>
          <span class="dv-rn">超出上限 ${kg(a.over)} kg${a.minHours != null ? ` · 要脱这么多，时长至少 ${fmt(a.minHours, 1)} h` : ''}</span>
          ${badge('超上限', 'bad')}</div>`;
      } else {
        verdict = `<div class="dv-row"><span class="dv-rk">涨水折合</span>
          <span class="dv-rv">${kg(a.need)} kg</span>
          <span class="dv-rn">在上限内</span>
          ${badge('可行', 'ok')}</div>`;
      }
    }
    const actualRow = d.actualUf != null ? `<div class="dv-row"><span class="dv-rk">本次实际</span>
      <span class="dv-rv">${kg(d.actualUf)} kg</span>
      <span class="dv-rn">${d.actualUf > a.hi ? `高出上限 ${kg(d.actualUf - a.hi)} kg` : `低于上限 ${kg(a.hi - d.actualUf)} kg`}</span>
      ${d.actualUf > a.hi ? badge('超上限', 'bad') : badge('在上限内', 'ok')}</div>` : '';
    advice = `
      <div class="dv-hero">
        <div class="dv-k">建议脱水量</div>
        <div class="dv-v ${a.over != null ? 'bad' : 'ok'}">${a.need != null && a.over == null ? kg(a.need) : '≤ ' + kg(a.hi)}<span class="unit"> kg</span></div>
        <div class="dv-note">上限 ${kg(a.hi)} kg（取最严一条）：${esc(src)}${second ? '；' + esc(second) : ''}。<br>
        舒适线 ≤干体重 3% ≈ ${kg(a.comfy)} kg。<b>参考线，不是医嘱</b>，以医生定的为准。</div>
      </div>
      ${verdict}
      ${actualRow}
    `;
  }

  host.innerHTML = `
    ${row('涨水量', d.idwg != null ? `${fmt(d.idwg, 2)} kg` : '—',
      d.idwgPct != null ? `占干体重 ${fmt(d.idwgPct, 1)}%` : '填涨水量后自动算占比',
      d.idwgPct != null ? badge(d.idwgPct >= REF.idwgPct ? `≥${REF.idwgPct}%` : `<${REF.idwgPct}%`, d.idwgPct >= REF.idwgPct ? 'warn' : 'ok') : '')}
    <div class="dv-hero">
      <div class="dv-k">超滤率</div>
      <div class="dv-v ${rj.lvl}">${rate != null ? fmt(rate, 1) : '—'}<span class="unit"> mL/kg/h</span></div>
      <div class="dv-note">${rate != null
        ? `${rj.lvl === 'ok' ? '在参考线内' : '高于参考线'} ${REF.ufRate}\u3000= 脱水 ${kg(d.actualUf)} kg ÷ 干体重 ${fmt(d.dryWt, 1)} kg ÷ ${fmt(d.hours, 1)} h`
        : '填齐脱水量、干体重与时长后自动算'}</div>
    </div>
    ${advice}
  `;
}

function row(k, v, note, badgeHtml) {
  return `<div class="dv-row">
    <span class="dv-rk">${esc(k)}</span>
    <span class="dv-rv">${esc(v)}</span>
    ${note ? `<span class="dv-rn">${esc(note)}</span>` : ''}
    ${badgeHtml || ''}
  </div>`;
}

/* ============================================================
   健康档案 · UI 运行时：组件工厂 + 反馈（Toast/Sheet）
   零依赖。所有 HTML 输出经 esc() 转义。
   ============================================================ */

/** HTML 转义：任何用户数据进 DOM 前必须过这里 */
export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** 退格键里的图标。
 *  ★ 12-06：三套键盘原来不统一 —— 血压页用的这个 SVG（20×20），
 *    快录与抽屉用的字符 `⌫`（U+232B）。同一格按钮里，字符字形比图标细一圈、
 *    且上下带字体留白，看起来「大小不一样」。现在三处共用这一个，尺寸就一致了。 */
export const ICON_BACK = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l-5 6 5 6h10a2 2 0 002-2V8a2 2 0 00-2-2z"/><path d="M13 10l4 4M17 10l-4 4"/></svg>`;

/* ── Toast：6 秒撤销，aria-live ── */
let toastTimer = null;
export function toast(msg, opts = {}) {
  const el = $('#toast');
  if (!el) return;
  const { action, duration = 3000 } = opts;
  el.innerHTML = `<span>${esc(msg)}</span>` +
    (action ? `<button type="button" id="toastAct">${esc(action[0])}</button>` : '');
  el.classList.add('on');
  if (action) {
    const b = $('#toastAct');
    if (b) b.onclick = () => { clearTimeout(toastTimer); hideToast(); action[1](); };
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 6000 : duration);
}
export function hideToast() {
  const el = $('#toast');
  if (el) el.classList.remove('on');
  clearTimeout(toastTimer);
}

/* ── Sheet：底部抽屉，Esc 与遮罩可关 ── */
let sheetEsc = null;
/** 按需创建抽屉容器（index.html 里只静态放了 AI 抽屉，其余都是第一次打开时建的）。
 *  ★ labs.js 里另有一份同功能私有实现（lbSheet），历史原因没合并 —— 改这里别以为它也变了。 */
export function sheetEl(id, label) {
  let el = document.getElementById(id);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = id;
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label || '');
  document.body.appendChild(el);
  return el;
}
export function openSheet(id) {
  const sheet = $('#' + id), scrim = $('#scrim');
  if (!sheet) return;
  sheet.classList.add('on');
  sheet.removeAttribute('hidden');
  if (scrim) { scrim.classList.add('on'); scrim.removeAttribute('hidden'); }
  document.body.style.overflow = 'hidden';
  const first = sheet.querySelector('input,select,textarea,button');
  if (first) setTimeout(() => first.focus(), 60);
  sheetEsc = e => { if (e.key === 'Escape') closeSheet(id); };
  document.addEventListener('keydown', sheetEsc);
}
export function closeSheet(id) {
  const sheet = id ? $('#' + id) : $('.sheet.on');
  const scrim = $('#scrim');
  /* ★ 立即停止拦截点击：遮罩有 .2s 淡出动画，若等动画结束才 pointer-events:none，
     用户「关抽屉后立刻点下一处」会被透明遮罩挡住（P2-a 实测踩到）。
     这里先把 on 去掉（CSS 里 .scrim 默认 pointer-events:none），动画仍照常播。
     ★ 2026-12-11：延迟隐藏到期时必须复核"仍是关着的"——关旧抽屉立即开新抽屉
     （化验明细→修改本批、透析日历→修改）共用 #scrim 与抽屉骨架，
     旧 timeout 会把新抽屉的遮罩/本体藏掉。.on 回来了就跳过。 */
  if (scrim) { scrim.classList.remove('on'); setTimeout(() => { if (!scrim.classList.contains('on')) scrim.setAttribute('hidden', ''); }, 240); }
  if (sheet) { sheet.classList.remove('on'); setTimeout(() => { if (!sheet.classList.contains('on')) sheet.setAttribute('hidden', ''); }, 240); }
  document.body.style.overflow = '';
  if (sheetEsc) { document.removeEventListener('keydown', sheetEsc); sheetEsc = null; }
  /* ★ 2026-12-10：抽屉自己的收尾钩子 —— Esc、点遮罩、路由切换关闭时也必须跑。
     原来只有「关闭」按钮与保存会调 done()，Esc 与遮罩关掉后表单的脏标记一直留着
     （hasUnsaved() 恒为真，回前台拿到云端新数据时永远只 toast 不重绘）。 */
  if (sheet && typeof sheet.__onClose === 'function') {
    const f = sheet.__onClose;
    sheet.__onClose = null;
    try { f(); } catch (e) { /* 收尾失败不该让抽屉关不掉 */ }
  }
}

/* ── 组件工厂：返回 HTML 字符串 ── */

/** 状态标签（语义色只在此处/数值/区间条/图表点出现） */
export function badge(text, lvl = '') {
  return `<span class="badge ${lvl}"><span>${esc(text)}</span></span>`;
}

/** 指标磁贴。sm=true 用于"146/91"这类复合值，避免窄栏截断 */
export function tile({ k, v, unit = '', foot = '', lvl = '', hero = false, sm = false }) {
  return `<div class="tile">
    <div class="tile-k">${esc(k)}</div>
    <div class="tile-v ${lvl}${hero ? ' hero' : ''}${sm ? ' sm' : ''}">${esc(v)}${unit ? `<span class="unit"> ${esc(unit)}</span>` : ''}</div>
    ${foot ? `<div class="tile-f">${esc(foot)}</div>` : ''}
  </div>`;
}

/** 分段控件
 *  disabledIds：这些档位保留可见但点不动（置灰）。
 *  ★ 2026-12-05：不要用"隐藏整组"来表达"这一档用不上" —— 少一组控件会让卡片高度变化，
 *    点一下档位整页就往上跳。宁可显示但置灰，也不让布局变。 */
export function segmented(items, activeId, attr = 'data-seg', disabledIds = []) {
  return `<div class="segmented" role="group">` + items.map(it => {
    const off = disabledIds.includes(it.id);
    return `<button type="button" ${attr}="${esc(it.id)}" aria-pressed="${it.id === activeId}"`
      + (off ? ` disabled title="${esc(it.offHint || '该区间用不上这一档')}"` : '')
      + `>${esc(it.name)}</button>`;
  }).join('') + `</div>`;
}

/** 空态：给方向，不给情绪 */
export function empty({ icon = '＋', title, desc, actionLabel, actionAttr }) {
  return `<div class="empty">
    <div class="ico" aria-hidden="true">${esc(icon)}</div>
    <b>${esc(title)}</b>
    ${desc ? `<p>${esc(desc)}</p>` : ''}
    ${actionLabel ? `<button type="button" class="btn primary" ${actionAttr || ''}>${esc(actionLabel)}</button>` : ''}
  </div>`;
}

/** 错误态 */
/** 表单行 */
export function field({ id, label, type = 'number', value = '', unit = '', hint = '', placeholder = '', attrs = '' }) {
  return `<div class="field">
    <label for="${esc(id)}">${esc(label)}</label>
    <div class="ctrl">
      <input id="${esc(id)}" type="${esc(type)}" value="${esc(value)}" placeholder="${esc(placeholder)}"
        ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} ${attrs}>
      ${unit ? `<span class="suffix">${esc(unit)}</span>` : ''}
    </div>
    ${hint ? `<div class="hint">${esc(hint)}</div>` : ''}
    <div class="err-msg" id="${esc(id)}-err" hidden></div>
  </div>`;
}

/** 列表行
 *  ★ 2026-12-05：加 cls / attrs 两个可选参数。
 *    血压流水中「透析期间」那几条要靠整行底色区分（不再写"透中"字样），
 *    而 l1/l2 都走 esc，没地方挂类名；attrs 用来带 title/aria-label。 */
export function listRow({ t = '', l1, l2 = '', l3 = '', l4 = '', val = '', badgeHtml = '', acts = '', cls = '', attrs = '' }) {
  return `<div class="lrow${cls ? ' ' + cls : ''}"${attrs ? ' ' + attrs : ''}>
    ${t ? `<span class="t">${esc(t)}</span>` : ''}
    <div class="main"><div class="l1">${esc(l1)}</div>${l2 ? `<div class="l2">${esc(l2)}</div>` : ''}${l3 ? `<div class="l3" title="${esc(l3)}">${esc(l3)}</div>` : ''}${l4 ? `<div class="l4" title="${esc(l4)}">${esc(l4)}</div>` : ''}</div>
    ${val ? `<span class="val">${esc(val)}</span>` : ''}
    ${badgeHtml}
    ${acts ? `<div class="acts">${acts}</div>` : ''}
  </div>`;
}

/** 区间条（v2 核心组件，几何由 calc.rangeGeometry 提供） */
export function rangeRow({ name, unit, v, dec = 1, lo, hi, prev, geo, judge: j, fmtFn }) {
  const f = fmtFn || (x => x == null ? '—' : Number(x).toFixed(dec));
  const lvl = j ? j.lvl : 'none';
  const bandStyle = `left:${geo.bandL.toFixed(2)}%;width:${(geo.bandR - geo.bandL).toFixed(2)}%`;
  const say = j ? (j.lvl === 'ok' ? '在目标内' : `${j.label} ${f(j.dev)}`) : '';
  const tgt = '目标 ' + (lo != null ? f(lo) : '') + (lo != null && hi != null ? '–' : '') +
    (hi != null ? (lo == null ? '≤' : '') + f(hi) : '≥' + f(lo));
  const d = prev != null ? v - prev : null;
  const dl = d == null ? '<span class="delta flat">上次无值</span>'
    : d > 0 ? `<span class="delta up">↑ ${f(d)}</span>`
    : d < 0 ? `<span class="delta dn">↓ ${f(-d)}</span>` : '<span class="delta flat">持平</span>';
  return `<div class="range-row">
    <div class="r1">
      <span class="nm"><i class="flag ${lvl}"></i>${esc(name)}</span>
      <span class="range-v ${lvl}">${f(v)}<span class="unit"> ${esc(unit || '')}</span></span>
    </div>
    <div class="rangebar">
      <div class="track"></div>
      <div class="band${lo == null ? ' open-l' : ''}${hi == null ? ' open-r' : ''}" style="${bandStyle}"></div>
      ${geo.prev != null ? `<div class="prev" style="left:${geo.prev.toFixed(2)}%" title="上次 ${f(prev)}"></div>` : ''}
      <div class="cur" style="left:${geo.cur.toFixed(2)}%"></div>
      ${geo.tickLo != null ? `<span class="tick" style="left:${geo.tickLo.toFixed(2)}%">${f(lo)}</span>` : ''}
      ${geo.tickHi != null ? `<span class="tick" style="left:${geo.tickHi.toFixed(2)}%">${f(hi)}</span>` : ''}
    </div>
    <div class="r2"><span>${esc(say)} · ${esc(tgt)}</span>${dl}</div>
  </div>`;
}



/** 卡片 */
export function card({ title, more = '', body, id = '', cls = '' }) {
  return `<section class="card${cls ? ' ' + cls : ''}"${id ? ` id="${esc(id)}"` : ''}>
    ${title ? `<div class="card-hd"><h2>${esc(title)}</h2>${more}</div>` : ''}
    ${body}
  </section>`;
}
/* ============================================================
   健康档案 · 今日 → 用药
   ★ 这里只记「降压药、透析用药以外」的日常用药（scope=other，如碳酸氢钠）。
     降压药仍随血压一起记（血压页），透析中给药仍随场次记（透析页）。
   ★ 只记「已服」事实，不建用药计划、不算「应服 / 漏服」——
     经常按化验调药的人，计划天生易过期；事实记下来就永远成立。
   ★ 药名只能从清单里点，不允许在记录时自由打字 ——
     否则「碳酸氢钠 / 小苏打 / 碳酸氢钠片」会碎成三种药，统计全废。
   ★ 2026-12-11 精简：取消独立「用药清单」卡，新增按钮上移到今日用药卡；
     药名改胶囊点选；管理（改 / 停用 / 删除）收进抽屉，不占页面板块。
   ★ 2026-12-11 追加：标题行加「管理用药」按钮（ghost）；下方加近 7 天只读
     流水账，点一行跳到那天并打开记录抽屉 —— 编辑入口只留胶囊时刻与抽屉，
     流水账本身不改数据。
   ============================================================ */
import { store } from '../store.js';
import { dayKey, mdLabel, clockOf } from '../calc.js';
import { navigate } from '../router.js';
import { $, $$, esc, toast, card, tile, empty, field, badge, listRow, openSheet, closeSheet } from '../ui/components.js';

const CANDIDATE = { name: '碳酸氢钠片', dose: '0.5g' };
let ui = { date: dayKey(new Date()) };
/* 内嵌点选：先在胶囊里点要记的药，再按「记录用药」一次录入。
   ★ 不是点一下就记 —— 手滑点错会直接写进病历，撤销也麻烦。 */
let picked = new Set();

const otherMeds = () => (store.get().meds || []).filter(m => m && m.scope === 'other');
const activeMeds = () => otherMeds().filter(m => !m.end);
const today = () => dayKey(new Date());

/** 本地日期 + 时分 → ISO（不用 UTC 拼接，凌晨补记不会串日） */
function dmIsoAt(date, hhmm) {
  const ymd = String(date).split('-').map(Number);
  const hm = String(hhmm || '12:00').split(':').map(Number);
  return new Date(ymd[0], (ymd[1] || 1) - 1, ymd[2] || 1, hm[0] || 0, hm[1] || 0).toISOString();
}
const timeOf = e => (e.at ? clockOf(e.at) : '');
const dateLabel = d => (d === today() ? `${mdLabel(d)} 今天` : mdLabel(d));
const medName = id => {
  const m = (store.get().meds || []).find(x => x.id === id);
  return m ? m.name : '已删除的药';
};

/** 当天服药事件，按时间正序；老事件缺 date 时用 at 的本地日兜底 */
function eventsOf(date) {
  return (store.get().events || [])
    .filter(e => e && e.type === 'medTaken' && (e.date || (e.at ? dayKey(e.at) : '')) === date)
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
}

/** 近 7 天用药流水账：只列日常药，按时间倒序。
 *  ★ kind='daily' 是本页写事件时打的标记；药被删除后标记仍在，历史不会消失。
 *    老数据没这个标记，用「药名命中当前清单」兜底。降压药不进来。 */
function ledgerOf() {
  const end = today();
  const start = dayKey(new Date(new Date(`${end}T12:00:00`).getTime() - 6 * 86400000));
  const names = new Set(otherMeds().map(m => m.name));
  return (store.get().events || [])
    .filter(e => e && e.type === 'medTaken' && e.at)
    .filter(e => {
      const d = e.date || dayKey(e.at);
      return d >= start && d <= end && (e.kind === 'daily' || names.has(e.title));
    })
    .sort((a, b) => new Date(b.at) - new Date(a.at));
}

/** 给本页写出的服药事件打标记。
 *  ★ 药被删除后，光靠药名就认不出它属于哪一页——
 *    标记留在事件上，血压页的自定义药名候选和「未关联血压」行才不会被污染。 */
function markDaily(list) {
  (list || []).forEach(e => { if (e && e.id) store.updateEvent(e.id, { kind: 'daily' }); });
}

export function renderDailyMeds(root) {
  if (ui.date > today()) ui.date = today();
  const meds = activeMeds();
  const led = ledgerOf();
  const evs = eventsOf(ui.date);
  const countOf = name => evs.filter(e => e.title === name).length;
  const lastOf = name => {
    const list = evs.filter(e => e.title === name && e.at);
    return list.length ? clockOf(list[list.length - 1].at) : '';
  };
  /* 切换日期后，上一天选中的药不能带过来 */
  [...picked].forEach(id => { if (!meds.some(m => m.id === id)) picked.delete(id); });

  root.innerHTML = `
    ${card({
      title: '今日用药',
      more: `<div class="dm-hdacts">
        <button type="button" class="btn sm" id="dmAdd">＋ 新增用药</button>
        <button type="button" class="btn sm ghost" id="dmManage">管理用药</button>
      </div>`,
      body: `
        <div class="dmnote">只记降压药、透析用药以外的日常用药。</div>
        <div class="dmd mt2">
          <button type="button" class="btn sm ghost" data-dmday="-1" aria-label="前一天">‹</button>
          <span class="sub">${esc(ui.date)}</span>
          <button type="button" class="btn sm ghost" data-dmday="1" aria-label="后一天" ${ui.date >= today() ? 'disabled' : ''}>›</button>
        </div>
        <div class="mt2 tiles c2">
          ${tile({ k: `${mdLabel(ui.date)} 已服`, v: `${evs.length} 次` })}
          ${tile({ k: '在用', v: `${meds.length} 种`, sm: true })}
        </div>
        <div class="mt2 sub">点胶囊选中（可多选），再按「记录用药」</div>
        <div class="dmcaps mt2">
          ${meds.length ? meds.map(m => {
            const n = countOf(m.name), last = lastOf(m.name), on = picked.has(m.id);
            return `<div class="dmpill${on ? ' picked' : ''}">
              <button type="button" class="dp-main" data-dmpick="${esc(m.id)}" aria-pressed="${on}">${on ? '<span class="dp-tick">✓</span>' : ''}${esc(m.name)}
                <span class="dp-sub">${esc(m.dose || '未填剂量')}${n ? ' · 已服 ' + n + ' 次' : ''}</span></button>
              ${n ? `<button type="button" class="dp-time" data-dmrow="${esc(m.id)}" aria-label="查看 ${esc(m.name)} 这一天的服药记录">${esc(last)}</button>` : ''}
            </div>`;
          }).join('')
          : empty({ icon: '℞', title: '还没有日常用药', desc: '点右上角「新增用药」，或直接从碳酸氢钠片开始。' })}
        </div>
        <div class="mt3 row wrap">
          <button type="button" class="btn primary" id="dmSave" ${!picked.size ? 'disabled' : ''}>
            记录用药${picked.size ? `（${picked.size} 种）` : ''}</button>
          <button type="button" class="btn" id="dmManual" ${!meds.length ? 'disabled' : ''}>补记时间</button>
        </div>
        <div class="mt2 sub">${esc(dateLabel(ui.date))} · 点胶囊右边时刻可改或撤销</div>`
    })}

    <div class="mt3"></div>

    ${card({
      title: '用药流水账',
      more: `<span class="sub">近 7 天</span>`,
      body: led.length
        ? `<div class="list">${led.map(e => {
            const d = e.date || dayKey(e.at);
            return listRow({
              t: `${mdLabel(d)} ${clockOf(e.at)}`,
              l1: `服药 ${e.title}${e.note ? ' ' + e.note : ''}`,
              l2: '日常用药',
              badgeHtml: badge('药', 'none'),
              attrs: `data-dmjump="${esc(e.id)}" role="button" tabindex="0"`
            });
          }).join('')}</div>`
        : empty({ icon: '◷', title: '近 7 天还没有用药记录', desc: '在上面点胶囊记一次，这里会自动列出来。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '调整历史',
      body: `<div class="sub">调量、换药、依据哪个指标、哪天复查，都记在验血那边；这一页只管今天吃了没。</div>
        <button type="button" class="btn mt3" id="dmToAdjust">去验血 · 用药调整</button>`
    })}`;

  dmBind(root);
}

function dmSheet() {
  let el = document.getElementById('dmSheet');
  if (!el) {
    el = document.createElement('div');
    el.className = 'sheet'; el.id = 'dmSheet';
    el.setAttribute('hidden', '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '用药');
    document.body.appendChild(el);
  }
  return el;
}

/** 新增 / 编辑清单里的药：只有三样 —— 药名、常用剂量、开始日期 */
function openMedForm(root, editId) {
  const med = editId ? (store.get().meds || []).find(x => x.id === editId) : null;
  if (editId && !med) return;
  const el = dmSheet();
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>${med ? '编辑日常用药' : '新增日常用药'}</h2>
      <button type="button" class="btn sm ghost" id="dmClose">关闭</button></div>
    <div class="stack">
      <div class="chips" id="dmCand">
        <button type="button" class="chip" data-dmcand="${esc(CANDIDATE.name)}">${esc(CANDIDATE.name)} ${esc(CANDIDATE.dose)}</button>
      </div>
      <div class="sub">点上面的候选一键带入，也可以自己填药名。</div>
      ${field({ id: 'dmFName', label: '药名', type: 'text', value: med ? med.name : '', placeholder: '如 碳酸氢钠片' })}
      ${field({ id: 'dmFDose', label: '常用剂量', type: 'text', value: med ? (med.dose || '') : '', placeholder: '如 0.5g' })}
      ${field({ id: 'dmFStart', label: '开始日期', type: 'date', value: med ? (med.start || '') : today() })}
      <div class="err-msg" id="dmErr" hidden></div>
      <button type="button" class="btn primary big" id="dmFSave">保存</button>
    </div>`;
  const err = $('#dmErr', el);
  const fail = msg => { err.textContent = msg; err.removeAttribute('hidden'); };
  $('#dmCand', el).onclick = e => {
    const b = e.target.closest('[data-dmcand]'); if (!b) return;
    $('#dmFName', el).value = CANDIDATE.name;
    $('#dmFDose', el).value = CANDIDATE.dose;
    err.setAttribute('hidden', '');
  };
  $('#dmClose', el).onclick = () => closeSheet('dmSheet');
  $('#dmFSave', el).onclick = () => {
    const name = Array.from($('#dmFName', el).value.trim()).slice(0, 24).join('');
    const dose = Array.from($('#dmFDose', el).value.trim()).slice(0, 30).join('');
    const start = $('#dmFStart', el).value.trim();
    if (!name) return fail('请填药名，或点上面的候选');
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) return fail('开始日期格式应为 YYYY-MM-DD');
    /* 防碎名只查「同一本清单」里的药。别的分类里有同名药不再挡住新增。 */
    const dup = otherMeds().find(m => m.id !== editId && m.name &&
      (m.name === name || m.name.includes(name) || name.includes(m.name)));
    if (dup) {
      closeSheet('dmSheet');
      toast(`「${dup.name}」已在清单里，直接点它选中药`);
      renderDailyMeds(root); return;
    }
    store.upsertMed({
      id: med ? med.id : undefined,
      name, dose, start,
      scope: 'other',
      end: med ? (med.end || '') : '',
      freq: med ? (med.freq || '') : '',
      metricId: med ? (med.metricId || '') : '',
      note: med ? (med.note || '') : ''
    });
    closeSheet('dmSheet'); toast(med ? '已更新用药' : `已添加 ${name}`); renderDailyMeds(root);
  };
  openSheet('dmSheet');
}

/** 管理抽屉：改 / 停用 / 删除，不占页面板块 */
function openManageSheet(root) {
  const el = dmSheet();
  const paint = () => {
    const meds = otherMeds();
    const alive = meds.filter(m => !m.end), ended = meds.filter(m => !!m.end);
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>管理用药</h2>
        <button type="button" class="btn sm ghost" id="dmClose">关闭</button></div>
      <div class="stack">
        <div class="sub">在用</div>
        ${alive.length ? alive.map(m => `<div class="dmrow">
          <div class="n">${esc(m.name)}<div class="sub">${esc(m.dose || '未填剂量')}${m.start ? ' · 起 ' + esc(mdLabel(m.start)) : ''}</div></div>
          <div class="acts">
            <button type="button" class="btn sm ghost" data-dmedit="${esc(m.id)}">改</button>
            <button type="button" class="btn sm ghost" data-dmstop="${esc(m.id)}">停用</button>
          </div>
        </div>`).join('') : `<div class="sub">还没有在用的日常用药。</div>`}
        ${ended.length ? `<div class="mt3 sub">已停用（删除后旧服药记录仍在流水账里）</div>
          ${ended.map(m => `<div class="dmrow">
            <div class="n">${esc(m.name)}<div class="sub">${m.end ? '停于 ' + esc(mdLabel(m.end)) : ''}</div></div>
            <button type="button" class="btn sm ghost danger" data-dmdel="${esc(m.id)}">删除</button>
          </div>`).join('')}` : ''}
        <button type="button" class="btn mt3" id="dmAddIn">＋ 新增用药</button>
      </div>`;
    $('#dmClose', el).onclick = () => closeSheet('dmSheet');
    $('#dmAddIn', el).onclick = () => openMedForm(root);
    $$('[data-dmedit]', el).forEach(b => b.onclick = () => openMedForm(root, b.dataset.dmedit));
    $$('[data-dmstop]', el).forEach(b => b.onclick = () => {
      const m = (store.get().meds || []).find(x => x.id === b.dataset.dmstop);
      if (!m) return;
      const d = prompt(`停用「${m.name}」的日期（YYYY-MM-DD，留空＝今天）`, today());
      if (d === null) return;
      const stop = d.trim() || today();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(stop)) { toast('日期格式不对'); return; }
      store.upsertMed({ id: m.id, end: stop });
      picked.delete(m.id);
      toast(`已停用 ${m.name}`); paint(); renderDailyMeds(root);
    });
    $$('[data-dmdel]', el).forEach(b => b.onclick = () => {
      const m = (store.get().meds || []).find(x => x.id === b.dataset.dmdel);
      if (!m) return;
      if (!confirm(`删除「${m.name}」？\n旧服药记录仍留在流水账里，只是不再出现在清单。`)) return;
      store.removeMed(b.dataset.dmdel);
      picked.delete(b.dataset.dmdel);
      toast('已删除'); paint(); renderDailyMeds(root);
    });
  };
  paint(); openSheet('dmSheet');
}

/** 某一种药这一天的记录：改时间 / 改剂量 / 撤销。
 *  forcedName：流水账点行时药可能已从清单删除，直接用药名快照定位。 */
function openEventsSheet(root, medId, forcedName) {
  const name = forcedName || medName(medId);
  const el = dmSheet();
  const paint = () => {
    const list = eventsOf(ui.date).filter(e => e.title === name);
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>${esc(name)} · ${esc(mdLabel(ui.date))}</h2>
        <button type="button" class="btn sm ghost" id="dmClose">关闭</button></div>
      <div class="stack">
        ${list.length ? list.map(e => `<div class="dmrow">
          <div class="n"><div>${esc(timeOf(e))}</div><div class="sub">${esc(e.note || '未填剂量')}</div></div>
          <div class="acts">
            <button type="button" class="btn sm ghost" data-dmee="${esc(e.id)}">改</button>
            <button type="button" class="btn sm ghost danger" data-dmde="${esc(e.id)}" aria-label="撤销这一次">✕</button>
          </div>
        </div>`).join('')
        : empty({ icon: '℞', title: '这天没有记录', desc: '点胶囊选中后按「记录用药」。' })}
      </div>`;
    $('#dmClose', el).onclick = () => closeSheet('dmSheet');
    $$('[data-dmde]', el).forEach(b => b.onclick = () => {
      if (!confirm('撤销这一条服药记录？')) return;
      store.removeMedEvents([b.dataset.dmde]);
      paint(); renderDailyMeds(root); toast('已撤销');
    });
    $$('[data-dmee]', el).forEach(b => b.onclick = () => {
      const e = (store.get().events || []).find(x => x.id === b.dataset.dmee);
      if (!e) return;
      el.innerHTML = `
        <div class="grip" aria-hidden="true"></div>
        <div class="sheet-hd"><h2>改这一条</h2>
          <button type="button" class="btn sm ghost" id="dmBack">返回</button></div>
        <div class="stack">
          ${field({ id: 'dmETime', label: '时间', type: 'time', value: e.at ? clockOf(e.at) : '12:00' })}
          ${field({ id: 'dmEDose', label: '剂量', type: 'text', value: e.note || '', placeholder: '如 0.5g' })}
          <button type="button" class="btn primary big" id="dmESave">保存</button>
        </div>`;
      $('#dmBack', el).onclick = paint;
      $('#dmESave', el).onclick = () => {
        const t = $('#dmETime', el).value || '12:00';
        store.updateEvent(e.id, { at: dmIsoAt(ui.date, t), note: Array.from($('#dmEDose', el).value.trim()).slice(0, 30).join('') });
        paint(); renderDailyMeds(root); toast('已保存');
      };
    });
  };
  paint(); openSheet('dmSheet');
}

/** 记录用药：把页面上点选中的药，一次写成同一时刻的多条服药事件 */
function recordPicked(root) {
  const list = activeMeds().filter(m => picked.has(m.id));
  if (!list.length) return;
  const at = ui.date === today() ? new Date().toISOString() : dmIsoAt(ui.date, '12:00');
  markDaily(store.addMedEvents(list.map(m => ({ name: m.name, dose: m.dose || '' })), at));
  picked.clear();
  renderDailyMeds(root);
  toast(`已记 ${list.length} 种 ${clockOf(at)}`);
}

/** 补记时间：选药 + 时刻，不打断当天正常记录 */
function openManualSheet(root) {
  const el = dmSheet();
  const meds = activeMeds();
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>补记时间</h2>
      <button type="button" class="btn sm ghost" id="dmClose">关闭</button></div>
    <div class="stack">
      <div class="field"><label for="dmMMed">药名</label>
        <div class="ctrl"><select id="dmMMed">${meds.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></div></div>
      ${field({ id: 'dmMTime', label: '时间', type: 'time', value: '12:00' })}
      <button type="button" class="btn primary big" id="dmMSave">记下</button>
    </div>`;
  $('#dmClose', el).onclick = () => closeSheet('dmSheet');
  $('#dmMSave', el).onclick = () => {
    const m = meds.find(x => x.id === $('#dmMMed', el).value);
    if (!m) return;
    const t = $('#dmMTime', el).value || '12:00';
    markDaily(store.addMedEvents([{ name: m.name, dose: m.dose || '' }], dmIsoAt(ui.date, t)));
    closeSheet('dmSheet'); renderDailyMeds(root); toast(`已补记 ${m.name} ${t}`);
  };
  openSheet('dmSheet');
}

function dmBind(root) {
  $$('[data-dmday]', root).forEach(b => b.onclick = () => {
    const d = Number(b.dataset.dmday);
    const next = dayKey(new Date(new Date(`${ui.date}T12:00:00`).getTime() + d * 86400000));
    if (next > today()) return;
    ui.date = next; picked.clear(); renderDailyMeds(root);
  });
  $$('[data-dmpick]', root).forEach(b => b.onclick = () => {
    const id = b.dataset.dmpick;
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    renderDailyMeds(root);
  });
  $$('[data-dmrow]', root).forEach(b => b.onclick = () => openEventsSheet(root, b.dataset.dmrow));
  /* 流水账只读：点一行＝切到那天 + 打开那天的记录抽屉，不在列表里改数据 */
  $$('[data-dmjump]', root).forEach(b => {
    const go = () => {
      const e = (store.get().events || []).find(x => x.id === b.dataset.dmjump);
      if (!e) return;
      ui.date = e.date || dayKey(e.at);
      picked.clear();
      renderDailyMeds(root);
      openEventsSheet(root, '', e.title);
    };
    b.onclick = go;
    b.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } };
  });
  $('#dmSave', root).onclick = () => recordPicked(root);
  $('#dmManual', root).onclick = () => openManualSheet(root);
  $('#dmAdd', root).onclick = () => openMedForm(root);
  $('#dmManage', root).onclick = () => openManageSheet(root);
  $('#dmToAdjust', root).onclick = () => navigate('labs', 'meds');
}

/** 主入口按 VIEWS[tab].render 分发；本页只挂在这个分段上，别名出口即可 */
export const render = root => renderDailyMeds(root);

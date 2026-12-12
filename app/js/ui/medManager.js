/* ============================================================
   用药清单编辑器（可复用）
   ---------------------------------------------------------------
   从 views/dailyMeds.js 抽出：给任意 scope 的 meds[] 提供
   「新增 / 编辑 / 停用 / 删除」的抽屉式清单管理；录入页的胶囊点选各自实现。

   纪律（沿用 dailyMeds）：药名先入清单再点选（防碎名）；只记已用事实不建计划；
   删除留墓碑、停用只写 end，历史不受影响。

   为让迁移零回归，DOM id/选择器由前缀 p 拼出：dailyMeds 传 p='dm'、
   sheetId='dmSheet' 时，产出的 #dmFName/#dmFDose/#dmFSave/[data-dmcand]/[data-dmstop]
   …与旧代码逐字相同，UI 验收无需改选择器。
   ============================================================ */
import { store } from '../store.js';
import { $, $$, esc, field, toast, openSheet, closeSheet } from './components.js';
import { mdLabel } from '../calc.js';

// 字段 → DOM 后缀 + 输入元数据
const FIELD = {
  name:  { suf: 'Name',  label: '药名',   type: 'text', placeholder: '如 碳酸氢钠片', max: 24 },
  dose:  { suf: 'Dose',  label: '常用剂量', type: 'text', placeholder: '如 0.5g',    max: 30 },
  unit:  { suf: 'Unit',  label: '单位',   type: 'text', placeholder: '如 mg / IU / g', max: 8 },
  freq:  { suf: 'Freq',  label: '频率',   type: 'text', placeholder: '如 每日三次',  max: 24 },
  start: { suf: 'Start', label: '开始日期', type: 'date', max: 10 },
  note:  { suf: 'Note',  label: '说明',   type: 'text', placeholder: '如 抗凝、纠正贫血', max: 40 },
};

export function makeMedManager(cfg) {
  const { scope, sheetId, p, today, onChange } = cfg;
  const picked = cfg.picked || new Set();
  const fields = cfg.fields || ['name', 'dose', 'start'];
  const candidates = cfg.candidates || [];
  const T = Object.assign({
    add: '新增用药', edit: '编辑用药', manage: '管理用药',
    note: '', emptyAlive: '还没有在用的药。', candHint: '点上面的候选一键带入，也可以自己填药名。',
  }, cfg.title || {});
  const fid = k => '#' + p + 'F' + FIELD[k].suf;
  const clip = (v, max) => Array.from(String(v == null ? '' : v).trim()).slice(0, max).join('');

  const meds = () => (store.get().meds || []).filter(m => m && m.scope === scope);
  const active = () => meds().filter(m => !m.end);

  function sheet() {
    let el = document.getElementById(sheetId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'sheet'; el.id = sheetId;
      el.setAttribute('hidden', '');
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', '用药');
      document.body.appendChild(el);
    }
    return el;
  }

  function openMedForm(root, editId) {
    const med = editId ? (store.get().meds || []).find(x => x.id === editId) : null;
    if (editId && !med) return;
    const el = sheet();
    const chips = candidates.length ? `
        <div class="chips" id="${p}Cand">${candidates.map(c =>
          `<button type="button" class="chip" data-${p}cand="${esc(c.name)}">${esc(c.name)}${c.dose ? ' ' + esc(c.dose) : ''}</button>`).join('')}</div>
        <div class="sub">${esc(T.candHint)}</div>` : '';
    const inputs = fields.map(k => {
      const m = FIELD[k];
      return field({ id: p + 'F' + m.suf, label: m.label, type: m.type,
        value: med ? (med[k] || '') : (k === 'start' ? today() : ''), placeholder: m.placeholder || '' });
    }).join('');
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>${med ? T.edit : T.add}</h2>
        <button type="button" class="btn sm ghost" id="${p}Close">关闭</button></div>
      <div class="stack">${chips}
        ${inputs}
        <div class="err-msg" id="${p}Err" hidden></div>
        <button type="button" class="btn primary big" id="${p}FSave">保存</button>
      </div>`;
    const err = $('#' + p + 'Err', el);
    const fail = msg => { err.textContent = msg; err.removeAttribute('hidden'); };
    const cand = $('#' + p + 'Cand', el);
    if (cand) cand.onclick = e => {
      const b = e.target.closest(`[data-${p}cand]`); if (!b) return;
      const c = candidates.find(x => x.name === b.dataset[p + 'Cand'] || b.getAttribute('data-' + p + 'cand')) || {};
      fields.forEach(k => { const inp = $(fid(k), el); if (inp && c[k] != null) inp.value = c[k]; });
      err.setAttribute('hidden', '');
    };
    $('#' + p + 'Close', el).onclick = () => closeSheet(sheetId);
    $('#' + p + 'FSave', el).onclick = () => {
      const val = {};
      fields.forEach(k => { val[k] = clip($(fid(k), el).value, FIELD[k].max); });
      if (fields.includes('name') && !val.name) return fail('请填药名，或点上面的候选');
      if (fields.includes('start') && val.start && !/^\d{4}-\d{2}-\d{2}$/.test(val.start)) return fail('开始日期格式应为 YYYY-MM-DD');
      const dup = meds().find(m => m.id !== editId && m.name &&
        (m.name === val.name || m.name.includes(val.name) || val.name.includes(m.name)));
      if (dup) {
        closeSheet(sheetId);
        toast(`「${dup.name}」已在清单里，直接点它选中药`);
        onChange && onChange(root); return;
      }
      const rec = Object.assign({
        id: med ? med.id : undefined, scope,
        end: med ? (med.end || '') : '', freq: med ? (med.freq || '') : '',
        metricId: med ? (med.metricId || '') : '', note: med ? (med.note || '') : '', unit: med ? (med.unit || '') : '',
      }, val);
      store.upsertMed(rec);
      closeSheet(sheetId);
      toast(med ? '已更新用药' : `已添加 ${val.name}`);
      onChange && onChange(root);
    };
    openSheet(sheetId);
  }

  function openManageSheet(root) {
    const el = sheet();
    const paint = () => {
      const all = meds();
      const alive = all.filter(m => !m.end), ended = all.filter(m => !!m.end);
      el.innerHTML = `
        <div class="grip" aria-hidden="true"></div>
        <div class="sheet-hd"><h2>${T.manage}</h2>
          <button type="button" class="btn sm ghost" id="${p}Close">关闭</button></div>
        <div class="stack">
          ${T.note ? `<div class="dmnote">${esc(T.note)}</div>` : ''}
          <div class="sub">在用</div>
          ${alive.length ? alive.map(m => `<div class="dmrow">
            <div class="n">${esc(m.name)}<div class="sub">${esc(m.dose || '未填剂量')}${m.start ? ' · 起 ' + esc(mdLabel(m.start)) : ''}</div></div>
            <div class="acts">
              <button type="button" class="btn sm ghost" data-${p}edit="${esc(m.id)}">改</button>
              <button type="button" class="btn sm ghost" data-${p}stop="${esc(m.id)}">停用</button>
            </div>
          </div>`).join('') : `<div class="sub">${esc(T.emptyAlive)}</div>`}
          ${ended.length ? `<div class="mt3 sub">已停用（删除后旧记录仍在流水账里）</div>
            ${ended.map(m => `<div class="dmrow">
              <div class="n">${esc(m.name)}<div class="sub">${m.end ? '停于 ' + esc(mdLabel(m.end)) : ''}</div></div>
              <button type="button" class="btn sm ghost danger" data-${p}del="${esc(m.id)}">删除</button>
            </div>`).join('')}` : ''}
          <button type="button" class="btn mt3" id="${p}AddIn">＋ 新增用药</button>
        </div>`;
      $('#' + p + 'Close', el).onclick = () => closeSheet(sheetId);
      $('#' + p + 'AddIn', el).onclick = () => openMedForm(root);
      $$(`[data-${p}edit]`, el).forEach(b => b.onclick = () => openMedForm(root, b.getAttribute('data-' + p + 'edit')));
      $$(`[data-${p}stop]`, el).forEach(b => b.onclick = () => {
        const id = b.getAttribute('data-' + p + 'stop');
        const m = (store.get().meds || []).find(x => x.id === id); if (!m) return;
        const d = prompt(`停用「${m.name}」的日期（YYYY-MM-DD，留空＝今天）`, today());
        if (d === null) return;
        const stop = d.trim() || today();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(stop)) { toast('日期格式不对'); return; }
        store.upsertMed({ id, end: stop });
        picked.delete(id);
        toast(`已停用 ${m.name}`); paint(); onChange && onChange(root);
      });
      $$(`[data-${p}del]`, el).forEach(b => b.onclick = () => {
        const id = b.getAttribute('data-' + p + 'del');
        const m = (store.get().meds || []).find(x => x.id === id); if (!m) return;
        if (!confirm(`删除「${m.name}」？\n旧服药记录仍留在流水账里，只是不再出现在清单。`)) return;
        store.removeMed(id);
        picked.delete(id);
        toast('已删除'); paint(); onChange && onChange(root);
      });
    };
    paint(); openSheet(sheetId);
  }

  return { meds, active, openMedForm, openManageSheet };
}

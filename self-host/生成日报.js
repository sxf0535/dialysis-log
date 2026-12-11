/**
 * 生成日报.js —— 单日血压回顾的「算数 / 校验 / 推送」三件事
 * ---------------------------------------------------------------
 * 为什么要拆成三个模式：每一步失败都要能单独看出来。
 *   数字永远由 --facts 保证（纯计算、不花积分、不会变）；
 *   AI 只负责把数字写成话，写成什么样不影响数字本身。
 *
 * 用法：
 *   node 生成日报.js --check                     列最近 7 天「有血压但没解读」的日期
 *   node 生成日报.js --facts --day=2026-12-07    算这一天的 facts → _backup/_facts/<day>.json
 *   node 生成日报.js --publish --day=2026-12-07  校验 AI 文本 → 推云端 + 写本地 md
 *
 * 典型串联（定时任务里）：
 *   --check → 对每个缺失日 --facts → AI 读 facts 写 _backup/_ai/<day>.txt → --publish
 *
 * 退出码：
 *   0 成功
 *   1 本地读写失败（磁盘/权限）
 *   2 云端拉取或推送失败（网络/口令）
 *   3 输入缺失（没有 facts / 没有 AI 文本 / 参数不对）
 *   4 校验不通过（AI 编了数字、超长、含红线词）—— 需要重写，不是重试
 * ---------------------------------------------------------------
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
/* app/ 在仓库根（与 self-host/ 平级），不是 self-host/app/。
   ★ 2026-12-10：原来写 import('./app/js/…')，相对脚本解析成 self-host/app/js/…（不存在），
   文档里的 `node self-host/生成日报.js --facts` 照抄必失败。改成按仓库根解析。 */
const APP_JS = path.join(ROOT, '..', 'app', 'js');
const importApp = (name) => import(pathToFileURL(path.join(APP_JS, name)).href);
/* 开源版不设默认域名：数据发往哪里必须由使用者显式指定 */
const HOST = (process.env.HA_HOST || '').replace(/\/+$/, '');
if (!HOST) { console.log('🔴 缺 HA_HOST（例：HA_HOST=https://your-site.example.com）'); process.exit(2); }
const TOKEN_FILE = path.join(ROOT, '.bp-token');
const SNAP_DIR = path.join(ROOT, '_backup', '快照');
const FACTS_DIR = path.join(ROOT, '_backup', '_facts');
const AI_DIR = path.join(ROOT, '_backup', '_ai');
const MD_DIR = path.join(ROOT, '_backup', '报告');

const AI_MAX = 400;          // 正文上限（服务端 800，这里更严：一段话就该这么长）
const CHECK_DAYS = 7;        // 回看天数

/* ── 小工具 ── */
const p2 = n => String(n).padStart(2, '0');
const dayKeyOf = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => dayKeyOf(new Date());
const addDays = (key, n) => {
  const [y, m, d] = String(key).split('-').map(Number);
  return dayKeyOf(new Date(y, m - 1, d + n, 12));
};
const nowIso = () => new Date().toISOString();

function mkdir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function readToken() {
  let t = process.env.BP_TOKEN || '';
  if (!t && fs.existsSync(TOKEN_FILE)) t = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
  return t;
}
function argOf(name) {
  const hit = process.argv.find(a => a.startsWith('--' + name + '='));
  return hit ? hit.slice(name.length + 3) : '';
}

/* ── 云端 ── */
async function cloudGet(query, token) {
  const r = await fetch(HOST + '/api/data' + query, {
    headers: { 'X-BP-Token': token },
    signal: AbortSignal.timeout(30000),
  });
  if (r.status === 401) throw new Error('401 口令不对（.bp-token 与云端不一致）');
  if (r.status === 429) throw new Error('429 限流锁定（该出口 IP 输错口令太多次，等约 1 小时）');
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function cloudPost(body, token) {
  const r = await fetch(HOST + '/api/data', {
    method: 'POST',
    headers: { 'X-BP-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  let j = null;
  try { j = await r.json(); } catch (e) { /* 解析不了就按没有错误信息处理 */ }
  if (r.status === 401) throw new Error('401 口令不对');
  if (r.status === 429) throw new Error('429 限流锁定');
  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + ((j && j.error) || ''));
  return j;
}

/* ── 取档案：优先最新本地快照，没有再拉云端 ──
 * 为什么优先快照：定时任务里 `每日备份.js` 刚拉过一份，没必要再打一次云端；
 * 而且快照是「当时的云端」的副本，facts 与实际存档对得上。 */
function latestSnapshot() {
  if (!fs.existsSync(SNAP_DIR)) return null;
  const files = fs.readdirSync(SNAP_DIR).filter(f => /^health-.*\.json$/.test(f)).sort();
  if (!files.length) return null;
  const f = path.join(SNAP_DIR, files[files.length - 1]);
  try {
    const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
    return doc && doc.archive ? { archive: doc.archive, from: path.basename(f) } : null;
  } catch (e) { return null; }
}
async function getArchive(token) {
  const snap = latestSnapshot();
  if (snap) return { archive: snap.archive, source: 'snapshot:' + snap.from };
  const j = await cloudGet('?health=1', token);
  if (!j || !j.archive) throw new Error('云端没有档案（archive 为空）');
  return { archive: j.archive, source: 'cloud' };
}

/* ── --check ── */
async function doCheck() {
  const token = readToken();
  if (!token) { console.log('🔴 找不到口令（.bp-token 或环境变量 BP_TOKEN）'); return 2; }
  const { archive, source } = await getArchive(token);
  const daysWithBp = new Set(
    (archive.bp || []).map(r => {
      const d = new Date(r.at);
      return Number.isFinite(d.getTime()) ? dayKeyOf(d) : '';
    }).filter(Boolean)
  );

  const t = today();
  const rows = [];
  for (let i = 1; i <= CHECK_DAYS; i++) {
    const d = addDays(t, -i);
    if (!daysWithBp.has(d)) continue;                     // 那天没血压，不需要解读
    let hasReport = false;
    try {
      const j = await cloudGet('?ai_report=' + d, token);
      hasReport = !!(j && j.text);
    } catch (e) {
      console.log('⚠️ 查询 ' + d + ' 的报告状态失败：' + e.message);
    }
    rows.push({
      day: d,
      hasReport,
      hasFacts: fs.existsSync(path.join(FACTS_DIR, d + '.json')),
      hasAiText: fs.existsSync(path.join(AI_DIR, d + '.txt'))
    });
  }
  const missing = rows.filter(r => !r.hasReport).map(r => r.day);
  console.log(JSON.stringify({
    ok: true, asOf: nowIso(), source,
    window: { from: addDays(t, -CHECK_DAYS), to: addDays(t, -1) },
    missing, rows
  }, null, 2));
  return 0;
}

/* ── --facts ── */
async function doFacts(day) {
  const token = readToken();
  if (!token) { console.log('🔴 找不到口令（.bp-token 或环境变量 BP_TOKEN）'); return 2; }

  const { bpReviewOf, bpReviewFacts } = await importApp('bpReview.js');
  const { archive, source } = await getArchive(token);
  const rev = bpReviewOf(archive, day);
  if (!rev.n) {
    console.log(JSON.stringify({ ok: false, day, reason: '这一天没有血压记录', source }, null, 2));
    return 3;
  }
  const facts = bpReviewFacts(rev);
  mkdir(FACTS_DIR);
  const out = {
    day, ok: true, generatedAt: nowIso(), source,
    facts,
    ruleText: rev.text,
    tips: rev.tips
  };
  fs.writeFileSync(path.join(FACTS_DIR, day + '.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log(JSON.stringify({
    ok: true, day, source,
    wrote: '_backup/_facts/' + day + '.json'
  }, null, 2));
  return 0;
}

/* ── 校验：整条链路唯一防幻觉的地方 ──
 * 规则本体在 app/js/aiReportCheck.js（纯函数、前端也用它再验一次），
 * 这里只负责「读文件 → 调校验 → 决定推不推」。 */
async function loadChecker() {
  return await importApp('aiReportCheck.js');
}

/* ── 文档版排版（给云文档用）──
   ★ 只排 facts 里已有的数字，一个都不算、一个都不改。排版归排版，统计归 bpReview。
   ★ 为什么单独一份：Markdown 里单换行会被合并成一大段，手机上会挤成一坨。
     云文档要的是「一行一条」，所以血压那些数字必须走列表，不能靠软换行。
   ★ 为什么不让 AI 来排：AI 排版会顺手「润色」数字。模板固定，AI 就只剩搬运。 */
function docMd(f, aiText) {
  const L = [];
  const head = [f.isDialysis ? '透析日' : '不是透析日', '记录 ' + f.records + ' 次'];
  if (f.meds && f.meds.length) head.push('服药 ' + f.meds.length + ' 次');
  if (f.firstAt && f.lastAt) head.push(f.firstAt + ' 至 ' + f.lastAt);

  L.push('## ' + f.day + '（' + f.dow + '）', '', head.join(' · '), '');
  L.push('- 平均 **' + f.mean.sys + ' / ' + f.mean.dia + '** mmHg · ' + f.gradeName);
  L.push('- 达标 ' + f.okN + '/' + f.records + ' 次（' + f.okRate + '%）');
  L.push('- 最高 ' + f.peak.sys + ' / ' + f.peak.dia + '（' + f.peak.hm + '）');
  L.push('- 最低 ' + f.trough.sys + ' / ' + f.trough.dia + '（' + f.trough.hm + '）');
  L.push('- 高压波动 ' + f.swing + ' mmHg');
  L.push('- 心率平均 ' + f.hr + ' bpm（' + f.hrMin + '–' + f.hrMax + '）');

  const dayPart = [];
  if (f.morning) dayPart.push('晨起平均 ' + f.morning.sys + ' / ' + f.morning.dia + '（' + f.morning.n + ' 次）');
  if (f.evening) dayPart.push('睡前平均 ' + f.evening.sys + ' / ' + f.evening.dia + '（' + f.evening.n + ' 次）');
  if (dayPart.length) L.push('- ' + dayPart.join('；'));
  if (typeof f.morningEveningDelta === 'number') {
    const d = f.morningEveningDelta;
    L.push('- 晨起收缩压比睡前' + (d > 0 ? '高 ' + d : d < 0 ? '低 ' + Math.abs(d) : '持平') + ' mmHg');
  }
  if (f.meds && f.meds.length) {
    L.push('- 服药 ' + f.meds.map(m => m.hm + ' ' + m.name + (m.dose ? ' ' + m.dose : '')).join('；'));
  }
  if (f.session) {
    const sh = f.session.shift === 'AM' ? '上午' : (f.session.shift === 'PM' ? '下午' : '');
    const bits = ['涨水 ' + f.session.gain + ' kg', '脱水 ' + f.session.uf + ' mL', '干体重 ' + f.session.dryWt + ' kg'];
    L.push('- 透析' + (sh ? '（' + sh + '）' : '') + '：' + bits.join('、'));
  }

  /* 提示沿用规则文本里的 · 行：口径只有一处，不在排版层重新判断 */
  const tips = String(f.rules || '').split('\n').map(s => s.trim())
    .filter(s => s.startsWith('·')).map(s => s.replace(/^·\s*/, ''));
  if (tips.length) { L.push('', '**提示**', ''); tips.forEach(t => L.push('- ' + t)); }

  L.push('', '### AI 解读', '', String(aiText || '').trim(), '');
  return L.join('\n');
}

/* 取某天的 AI 文本：优先 _ai/<day>.txt，退回日报 md 的「## AI 解读」段 */
function aiTextOf(day) {
  const p = path.join(AI_DIR, day + '.txt');
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
  const m = path.join(MD_DIR, '日报-' + day + '.md');
  if (fs.existsSync(m)) {
    const t = fs.readFileSync(m, 'utf8');
    const hit = t.match(/##\s*AI 解读\s*\n([\s\S]*?)(?:\n---|\s*$)/);
    if (hit) return hit[1].trim();
  }
  return '';
}

async function doDoc(day) {
  const fp = path.join(FACTS_DIR, day + '.json');
  if (!fs.existsSync(fp)) {
    console.log(JSON.stringify({ ok: false, day, stage: 'doc', reason: '没有 facts，先跑 --facts' }, null, 2));
    return 3;
  }
  const doc = JSON.parse(fs.readFileSync(fp, 'utf8'));
  const aiText = aiTextOf(day);
  const md = docMd(doc.facts, aiText);
  mkdir(MD_DIR);
  const out = path.join(MD_DIR, '文档版-' + day + '.md');
  fs.writeFileSync(out, md, 'utf8');
  console.log(JSON.stringify({ ok: true, day, hasAi: !!aiText, chars: md.length, doc: path.relative(ROOT, out) }, null, 2));
  return 0;
}

/* ── 整篇文档（所有天，新在上，供云文档整篇替换）──
   ★ 为什么全量重生成而不是每天追加：定时任务无人值守，append 一旦插错就污染文档、
     回滚困难；整篇 replace 是幂等的，重跑一次就修正，AI 也只需「读文件 + 替换」两步。
   ★ 只收「有 AI 解读」的天：没有解读的节在文档里是半截的，不如不收。 */
async function doDocAll() {
  if (!fs.existsSync(FACTS_DIR)) {
    console.log(JSON.stringify({ ok: false, stage: 'docall', reason: '没有 _facts 目录，先跑 --facts' }, null, 2));
    return 3;
  }
  const days = fs.readdirSync(FACTS_DIR)
    .filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map(f => f.replace(/\.json$/, ''))
    .sort().reverse();

  const parts = [];
  const skipped = [];
  for (const day of days) {
    const aiText = aiTextOf(day);
    if (!aiText) { skipped.push(day); continue; }
    const doc = JSON.parse(fs.readFileSync(path.join(FACTS_DIR, day + '.json'), 'utf8'));
    parts.push(docMd(doc.facts, aiText));
  }
  if (!parts.length) {
    console.log(JSON.stringify({ ok: false, stage: 'docall', reason: '没有任何一天同时有 facts 和解读' }, null, 2));
    return 3;
  }

  const md = '> 数字由本机规则计算（bpReview.js），AI 只负责把数字写成话。最新的一天在最上面。\n\n---\n\n'
    + parts.join('\n---\n\n');
  mkdir(MD_DIR);
  const out = path.join(MD_DIR, '健康日报-文档版.md');
  fs.writeFileSync(out, md, 'utf8');
  console.log(JSON.stringify({
    ok: true, days: parts.length, chars: md.length,
    newest: days.filter(d => parts.length && aiTextOf(d))[0],
    skipped,
    doc: path.relative(ROOT, out)
  }, null, 2));
  return 0;
}

async function validateAiText(text, factsDoc) {
  const M = await loadChecker();
  return await M.aiReportCheck(text, factsDoc.facts, factsDoc.ruleText || '');
}

/* ── --publish ── */
async function doPublish(day) {
  const token = readToken();
  if (!token) { console.log('🔴 找不到口令（.bp-token 或环境变量 BP_TOKEN）'); return 2; }

  const factsPath = path.join(FACTS_DIR, day + '.json');
  const aiPath = path.join(AI_DIR, day + '.txt');
  if (!fs.existsSync(factsPath)) {
    console.log(JSON.stringify({ ok: false, day, reason: '还没有 facts，先跑 --facts --day=' + day }, null, 2));
    return 3;
  }
  if (!fs.existsSync(aiPath)) {
    console.log(JSON.stringify({ ok: false, day, reason: '还没有 AI 文本：_backup/_ai/' + day + '.txt' }, null, 2));
    return 3;
  }
  const factsDoc = JSON.parse(fs.readFileSync(factsPath, 'utf8'));
  const aiText = fs.readFileSync(aiPath, 'utf8').trim();

  const v = await validateAiText(aiText, factsDoc);
  if (!v.ok) {
    console.log(JSON.stringify({
      ok: false, day, stage: 'validate',
      reason: 'AI 文本没通过校验，不要硬推',
      errors: v.errs,
      hint: '让模型重写：数字只能照抄 facts，不许自己算；不写治疗建议；' + AI_MAX + ' 字以内。'
    }, null, 2));
    return 4;
  }

  /* 推送 */
  let pushed;
  try {
    pushed = await cloudPost({
      action: 'ai_report_put', day, text: aiText,
      model: process.env.HA_AI_MODEL || '',
      facts: factsDoc.facts
    }, token);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, day, stage: 'push', reason: e.message }, null, 2));
    return 2;
  }

  /* 本地 md：续上 _backup/报告/ 那 81 份的序列，格式沿用旧版 */
  let mdPath;
  try {
    mkdir(MD_DIR);
    mdPath = path.join(MD_DIR, '日报-' + day + '.md');
    const md = [
      '# 血压每日报告 · ' + day + '（' + (factsDoc.facts.dow || '') + '）',
      '',
      '> 数字由本机规则计算（bpReview.js），AI 只负责写成话。',
      '',
      factsDoc.ruleText || '',
      '',
      '## AI 解读',
      '',
      aiText,
      '',
      '---',
      '',
      '生成时间：' + nowIso() + '　·　来源：' + (factsDoc.source || '') + '　·　模型：' + (pushed.model || '未记录'),
      ''
    ].join('\n');
    fs.writeFileSync(mdPath, md, 'utf8');
  } catch (e) {
    console.log(JSON.stringify({
      ok: false, day, stage: 'local-md',
      reason: '云端已推送成功，但本地 md 写失败：' + e.message,
      cloud: pushed
    }, null, 2));
    return 1;
  }

  /* 顺手产出一份文档版（云端文档 append 用它，排版固定，AI 只负责搬运） */
  let docPath = '';
  let docWarn = '';
  try {
    docPath = path.join(MD_DIR, '文档版-' + day + '.md');
    fs.writeFileSync(docPath, docMd(factsDoc.facts, aiText), 'utf8');
  } catch (e) {
    docWarn = '文档版写失败（不影响已推送的解读）：' + e.message;
  }

  console.log(JSON.stringify({
    ok: true, day,
    cloud: { savedAt: pushed.savedAt, chars: pushed.chars },
    md: path.relative(ROOT, mdPath),
    doc: docPath ? path.relative(ROOT, docPath) : '',
    warn: docWarn || undefined
  }, null, 2));
  return 0;
}

/* ── 入口 ── */
(async () => {
  const mode = process.argv.includes('--check') ? 'check'
    : process.argv.includes('--facts') ? 'facts'
      : process.argv.includes('--publish') ? 'publish'
        : process.argv.includes('--doc') ? 'doc'
          : process.argv.includes('--docall') ? 'docall' : '';
  const day = argOf('day') || addDays(today(), -1);

  let code = 3;
  try {
    if (mode === 'check') code = await doCheck();
    else if (mode === 'facts') code = await doFacts(day);
    else if (mode === 'publish') code = await doPublish(day);
    else if (mode === 'doc') code = await doDoc(day);
    else if (mode === 'docall') code = await doDocAll();
    else {
      console.log('用法：node 生成日报.js --check | --facts --day=YYYY-MM-DD | --publish --day=YYYY-MM-DD | --doc --day=YYYY-MM-DD');
    }
  } catch (e) {
    console.log(JSON.stringify({ ok: false, stage: mode, reason: e.message }, null, 2));
    code = /401|429|HTTP|fetch|network|ENOTFOUND/i.test(e.message) ? 2 : 1;
  }
  process.exit(code);
})();

/* 验收：原固定的「医嘱默认(血压) / MED_PRESETS(透析)」已并入可管理清单——可改/停用/删除，删后不复活。
   跑仓库根 index.html（file://，本机模式，不碰云端）。 */
'use strict';
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');
let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + (typeof x === 'string' ? x : JSON.stringify(x)) + ']' : '')); };
const EMPTY = { schema: 2, kind: 'dialysis-health-archive', profile: {}, targets: {}, prefs: {}, dryWeights: [], prescriptions: [], bp: [], sessions: [], labs: [], meds: [], medChanges: [], events: [], expenses: [], meta: { rev: 0, deleted: {} } };
const BP_DEF = ['氨氯地平', '缬沙坦', '硝苯地平'];
const HD_DEF = ['低分子肝素', '促红素', '左卡尼汀', '帕立骨化醇', '补铁剂', '葡萄糖'];

(async () => {
  const b = await chromium.launch();

  /* A 血压 */
  const cA = await b.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Shanghai' });
  cA.on('dialog', async d => { await d.accept(d.type() === 'confirm' ? '' : '2026-01-01'); });
  const pa = await cA.newPage(); const errA = []; pa.on('pageerror', e => errA.push(String(e).slice(0, 120)));
  await pa.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await pa.evaluate(a => localStorage.setItem('healthArchive.v2', JSON.stringify(a)), EMPTY);
  await pa.reload({ waitUntil: 'domcontentloaded' }); await pa.waitForTimeout(700);
  await pa.evaluate(() => { location.hash = '#/bp/today'; }); await pa.waitForTimeout(600);
  const seeded = await pa.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.map(m => m.name));
  ck('A1 血压把医嘱默认种子进 meds[]', BP_DEF.every(n => seeded.includes(n)), seeded);
  const chipInfo = await pa.evaluate(() => ({ chips: [...document.querySelectorAll('#medChips [data-med]')].map(x => x.dataset.med), other: !!document.querySelector('#medOtherBtn'), manage: !!document.querySelector('#bpmMedManage') }));
  ck('A2 血压无「其他药…」按钮、有⚙管理', !chipInfo.other && chipInfo.manage, chipInfo);
  await pa.click('#bpmMedManage'); await pa.waitForTimeout(400);
  ck('A3 血压管理抽屉列出可停用条目', (await pa.evaluate(() => document.querySelectorAll('[data-bpmstop]').length)) >= 3);
  const delId = await pa.evaluate(() => (JSON.parse(localStorage.getItem('healthArchive.v2')).meds.find(m => m.name === '硝苯地平') || {}).id);
  await pa.click(`[data-bpmstop="${delId}"]`); await pa.waitForTimeout(300);
  await pa.click(`[data-bpmdel="${delId}"]`); await pa.waitForTimeout(400);
  const chips2 = await pa.evaluate(() => [...document.querySelectorAll('#medChips [data-med]')].map(x => x.dataset.med));
  ck('A4 删除后血压 chips 不再含该默认', !chips2.includes('硝苯地平'), chips2);
  await pa.evaluate(() => { const s = JSON.parse(localStorage.getItem('healthArchive.v2')); s.meta.rev = (s.meta.rev || 0) + 1; localStorage.setItem('healthArchive.v2', JSON.stringify(s)); });
  await pa.reload({ waitUntil: 'domcontentloaded' }); await pa.waitForTimeout(800);
  const st2 = await pa.evaluate(() => { const s = JSON.parse(localStorage.getItem('healthArchive.v2')); return { meds: s.meds.map(m => m.name), flag: (s.prefs || {}).bpDefaultsSeeded }; });
  ck('A5 ★ 刷新后不复活（标记 + 墓碑）', !st2.meds.includes('硝苯地平') && st2.flag === true, st2);
  ck('A0 血压无 JS 错误', errA.length === 0, errA.slice(0, 3));

  /* B 透析 */
  const cB = await b.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Shanghai' });
  const pb = await cB.newPage(); const errB = []; pb.on('pageerror', e => errB.push(String(e).slice(0, 120)));
  await pb.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await pb.evaluate(e => localStorage.setItem('healthArchive.v2', JSON.stringify(
    Object.assign({}, e, { meds: [{ id: 'pre', name: '某种既有透析药', scope: 'dialysis', dose: '', unit: '', start: '2026-01-01' }] }))), EMPTY);
  await pb.reload({ waitUntil: 'domcontentloaded' }); await pb.waitForTimeout(700);
  await pb.evaluate(() => { location.hash = '#/dialysis'; }); await pb.waitForTimeout(700);
  const hd = await pb.evaluate(() => JSON.parse(localStorage.getItem('healthArchive.v2')).meds.filter(x => x.scope === 'dialysis').map(x => x.name));
  ck('B1 ★ 档案已有一条透析药时，预设仍被灌入清单', HD_DEF.every(n => hd.includes(n)), hd);
  await pb.click('#hdMedManage'); await pb.waitForTimeout(500);
  ck('B2 透析管理抽屉列出可停用条目>=6', (await pb.evaluate(() => document.querySelectorAll('[data-hdstop]').length)) >= 6);
  ck('B0 透析无 JS 错误', errB.length === 0, errB.slice(0, 3));

  /* C 编辑抽屉快捷药签反映可管理清单（本阶段重点） */
  const cC = await b.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Shanghai' });
  cC.on('dialog', async d => { await d.accept(d.type() === 'confirm' ? '' : '2026-01-01'); });
  const pc = await cC.newPage(); const errC = []; pc.on('pageerror', e => errC.push(String(e).slice(0, 120)));
  const day = new Date().toLocaleDateString('en-CA');   // Asia/Shanghai 本地日（_app_url 已钉时区）
  await pc.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await pc.evaluate(([e, d]) => localStorage.setItem('healthArchive.v2', JSON.stringify(
    Object.assign({}, e, { sessions: [{ id: 'hd1', date: d, shift: 'AM', status: 'done', startAt: d + 'T08:00:00', endAt: d + 'T11:30:00', modality: ['HD'], pre: { gain: 1 }, rx: { dryWt: 46.5, hours: 3.5 }, post: { actualUf: 1500 }, medsGiven: [], events: [], adequacy: {}, note: '' }] }))), [EMPTY, day]);
  await pc.reload({ waitUntil: 'domcontentloaded' }); await pc.waitForTimeout(700);
  await pc.evaluate(() => { location.hash = '#/dialysis'; }); await pc.waitForTimeout(700);
  await pc.click('#hdMedManage'); await pc.waitForTimeout(400);
  await pc.click('#hdAddIn'); await pc.waitForTimeout(400);
  await pc.fill('#hdFName', '测试透析药X'); await pc.waitForTimeout(150);
  await pc.click('#hdFSave'); await pc.waitForTimeout(500);
  await pc.evaluate(() => { const b = document.querySelector('[data-edit]'); if (b) b.click(); }); await pc.waitForTimeout(700);
  const presetChips = await pc.evaluate(() => [...document.querySelectorAll('#medPresets [data-preset]')].map(x => x.textContent.trim()));
  ck('C1 编辑抽屉快捷药签含清单里新增的自定义透析药', presetChips.some(t => t.includes('测试透析药X')), presetChips);
  ck('C0 编辑抽屉无 JS 错误', errC.length === 0, errC.slice(0, 3));

  console.log(`\n${pass} passed, ${fail} failed`);
  await b.close();
  process.exit(fail ? 1 : 0);
})();

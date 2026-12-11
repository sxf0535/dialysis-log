/* 血压页「只记用药」验收（本地单文件版，自自用版移植）：
   真实用法是先存血压、读数高再吃药，第二次进表单只点药不重填血压。
   跑的是仓库根 index.html（file://，本机模式，不碰任何云端）。 */
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

(async () => {
  const browser = await chromium.launch();
  const results = [];
  const ok = (n, p, d) => results.push({ n, p, d });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: 'Asia/Shanghai' });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));

  await p.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#saveBp', { state: 'visible', timeout: 20000 });

  const state = () => p.evaluate(() => {
    let a = null;
    try { a = JSON.parse(localStorage.getItem('healthArchive.v2') || 'null'); } catch (e) {}
    return {
      bp: a ? (a.bp || []).length : null,
      ev: a ? (a.events || []).length : null,
      btn: (document.getElementById('saveBp') || {}).textContent || '',
      preview: (document.getElementById('padPreview') || {}).textContent || '',
      brief: (document.getElementById('todayBrief') || {}).textContent || '',
      toast: (document.getElementById('toast') || {}).textContent || '',
      /* 2026-12-05 起服药不再是「另记服药：」一行文字，而是独立一行 listRow */
      hasOrphan: [...document.querySelectorAll('.lrow .l1')].some(x => /^服药 /.test(x.textContent.trim())),
    };
  });
  const clickMed = async () => { await p.click('#medChips [data-med]'); await p.waitForTimeout(120); };
  const pad = async keys => { for (const k of keys) { await p.click(`#numpad [data-key="${k}"]`); await p.waitForTimeout(80); } };

  /* 1) 只点药、不填血压：按钮应变「只保存用药」，提示说明不生成血压记录 */
  await clickMed();
  let st = await state();
  ok('选药后按钮改为「只保存用药」', st.btn.includes('只保存用药'), st.btn);
  ok('预览说明只记服药', /只记录服药/.test(st.preview), st.preview);

  /* 2) 保存 → 只产生服药事件，不产生血压记录 */
  await p.click('#saveBp');
  await p.waitForTimeout(600);
  st = await state();
  ok('只记用药：不生成血压记录', st.bp === 0, 'bp=' + st.bp);
  ok('只记用药：写入 1 条服药事件', st.ev === 1, 'ev=' + st.ev);
  ok('提示「已记录服药」', /已记录服药 1 种/.test(st.toast), st.toast);
  ok('摘要行显示今日服药次数', /已服药 1 次/.test(st.brief), st.brief);
  ok('保存后按钮恢复「保 存」', st.btn.trim() === '保 存', st.btn);
  ok('保存后药名取消选中', await p.evaluate(() => !document.querySelector('#medChips [data-med][aria-pressed="true"]')), '');
  ok('今日记录能看到这条服药', st.hasOrphan, '列表里找不到该行');

  /* 3) 正常记血压（先存血压） */
  await pad(['1', '2', '0', '8', '0']);
  st = await state();
  ok('填完高压自动跳低压（按钮仍为「保 存」）', !st.btn.includes('只保存用药'), st.btn);
  await p.click('#saveBp');
  await p.waitForTimeout(600);
  st = await state();
  ok('记血压成功', st.bp === 1 && st.ev === 1, `bp=${st.bp} ev=${st.ev}`);
  ok('记血压提示含数值', /120\/80/.test(st.toast), st.toast);

  /* 4) 只填高压（没填低压）+ 选药：必须仍拦，不能悄悄只存药 */
  await pad(['1', '3', '0']);
  await clickMed();
  await p.click('#saveBp');
  await p.waitForTimeout(500);
  st = await state();
  ok('半填血压仍提示补全', /请先填高压和低压/.test(st.toast), st.toast);
  ok('半填时不误存服药事件', st.ev === 1, 'ev=' + st.ev);
  ok('半填时不误存血压', st.bp === 1, 'bp=' + st.bp);

  /* 5) 刷新后仍在（本机落盘；自用版此处验云端写入企图，本地版验落盘） */
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#saveBp', { state: 'visible', timeout: 20000 });
  st = await state();
  ok('刷新后服药与血压都还在', st.bp === 1 && st.ev === 1, `bp=${st.bp} ev=${st.ev}`);
  ok('无 JS 报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  results.forEach(r => console.log((r.p ? '✅' : '❌') + ' ' + r.n + (r.p ? '' : ' → ' + r.d)));
  const bad = results.filter(r => !r.p).length;
  console.log(`\n${results.length - bad}/${results.length} 通过`);
  process.exit(bad ? 1 : 0);
})();
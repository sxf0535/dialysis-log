/* 血压页「服药并入今日流水账」验收（本地单文件版，自自用版移植）：
   1) 服药不再挤成一行文字，而是和血压一样一条一行、按时间混排
   2) 服药行能改（药名/剂量/时间）、能删（可撤销）
   3) 服药的 l2 直接写明「哪次血压之后多久吃的」
   4) 「我的 → 时间轴 → 血压」里能看到服药条目
   跑的是仓库根 index.html（file://，本机模式，不碰任何云端）。 */
const { chromium } = require('playwright');
const { appUrl } = require('./_app_url');

(async () => {
  const browser = await chromium.launch();
  const results = [];
  const ok = (n, p, d) => results.push({ n, p, d: d || '' });

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1100 }, timezoneId: 'Asia/Shanghai' });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));

  await page.goto(appUrl(), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#saveBp', { state: 'visible', timeout: 20000 });

  /* 今日记录卡片里的行（不含血压卡片的假行） */
  const rows = () => page.evaluate(() => {
    const cards = [...document.querySelectorAll('.card')];
    const c = cards.find(x => (x.querySelector('.hk, h2, .card-hd, .hd, .title') || {}).textContent?.includes('今日记录'))
      || cards.find(x => x.textContent.includes('今日记录'));
    if (!c) return [];
    return [...c.querySelectorAll('.lrow')].map(r => ({
      t: (r.querySelector('.t') || {}).textContent || '',
      l1: (r.querySelector('.l1') || {}).textContent || '',
      l2: (r.querySelector('.l2') || {}).textContent || '',
      hasEdit: !!r.querySelector('[data-edit],[data-mededit]'),
      hasDel: !!r.querySelector('[data-del],[data-meddel]'),
      medId: (r.querySelector('[data-mededit]') || {}).dataset?.mededit || '',
    }));
  });
  const pad = async keys => { for (const k of keys) { await page.click(`#numpad [data-key="${k}"]`); await page.waitForTimeout(70); } };
  const clickMed = async () => { await page.click('#medChips [data-med]'); await page.waitForTimeout(120); };

  /* ---- 1) 先记一条高血压 150/95 ---- */
  await pad(['1', '5', '0', '9', '5']);
  await page.click('#saveBp');
  await page.waitForTimeout(700);
  let rs = await rows();
  ok('血压行出现', rs.length === 1 && /150\/95/.test(rs[0].l1), JSON.stringify(rs));

  /* ---- 2) 只记服药（首个候选药，默认剂量）---- */
  await clickMed();
  await page.click('#saveBp');
  await page.waitForTimeout(700);
  rs = await rows();
  ok('服药也成了独立一行', rs.length === 2, '共 ' + rs.length + ' 行：' + JSON.stringify(rs.map(r => r.l1)));
  ok('最新一条排在最前（流水账降序）', /服药/.test(rs[0].l1 || ''), rs[0] && rs[0].l1);
  ok('服药行写明是「哪次血压之后」', /150\/95 之后/.test(rs[0].l2 || ''), rs[0] && rs[0].l2);
  ok('服药行有「改」和「✕」', rs[0].hasEdit && rs[0].hasDel, JSON.stringify({ e: rs[0].hasEdit, d: rs[0].hasDel }));
  ok('原来那行「另记服药：」已不存在', !(await page.evaluate(() => document.body.innerText.includes('另记服药'))), '仍能搜到「另记服药」');
  const medId = rs[0].medId;
  ok('服药行带可编辑 id', !!medId, medId);

  /* ---- 3) 点「改」→ 抽屉打开 → 改剂量 → 保存 ---- */
  await page.click(`[data-mededit="${medId}"]`);
  await page.waitForTimeout(400);
  const sheetOpen = await page.evaluate(() => {
    const el = document.getElementById('bpEditSheet');
    return !!el && !el.hasAttribute('hidden') && !!el.querySelector('#md-name');
  });
  ok('点「改」打开服药编辑抽屉', sheetOpen, '抽屉没打开');
  const prefilled = await page.evaluate(() => ({
    name: (document.getElementById('md-name') || {}).value,
    dose: (document.getElementById('md-dose') || {}).value,
    at: (document.getElementById('md-at') || {}).value,
  }));
  ok('抽屉带出原药名', !!(prefilled.name || '').trim(), JSON.stringify(prefilled));
  ok('抽屉带出原剂量', !!(prefilled.dose || '').trim(), JSON.stringify(prefilled));
  ok('抽屉带出原时间', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(prefilled.at || ''), prefilled.at);

  await page.fill('#md-dose', '200mg');
  await page.click('#mdSave');
  await page.waitForTimeout(700);
  rs = await rows();
  const medRow = rs.find(r => /服药/.test(r.l1 || '')) || rs[0];
  ok('改剂量后行内文本更新', /200mg/.test(medRow.l1 || ''), medRow.l1);
  ok('改剂量后行仍排在血压行之前', rs[0] && /服药/.test(rs[0].l1 || ''), JSON.stringify(rs.map(r => r.t + ' ' + r.l1)));
  ok('改完抽屉已关闭', await page.evaluate(() => document.getElementById('bpEditSheet').hasAttribute('hidden')), '');

  /* ---- 4) 药名清空必须拦住 ---- */
  await page.click(`[data-mededit="${medId}"]`);
  await page.waitForTimeout(300);
  await page.fill('#md-name', '');
  await page.click('#mdSave');
  await page.waitForTimeout(300);
  ok('药名清空被拦', await page.evaluate(() => !document.getElementById('md-err').hidden), '没提示');
  const origName = prefilled.name;
  await page.fill('#md-name', origName);
  await page.click('#mdSave');
  await page.waitForTimeout(500);

  /* ---- 5) 删除 → 消失 → 撤销 → 回来 ---- */
  await page.click(`[data-meddel="${medId}"]`);
  await page.waitForTimeout(600);
  rs = await rows();
  ok('删除后服药行消失', rs.length === 1 && !/服药/.test(rs[0].l1 || ''), JSON.stringify(rs.map(r => r.l1)));
  const undo = await page.evaluate(() => {
    const t = document.getElementById('toast');
    const b = t && t.querySelector('button');
    return { has: !!b, txt: (b || {}).textContent || '', idx: t ? t.className : '' };
  });
  ok('删除提示带「撤销」', undo.has, JSON.stringify(undo));
  if (undo.has) {
    await page.click('#toast button');
    await page.waitForTimeout(700);
    rs = await rows();
    ok('撤销后服药行恢复', rs.length === 2 && /服药/.test(rs[0].l1 || ''), JSON.stringify(rs.map(r => r.l1)));
  } else {
    ok('撤销后服药行恢复', false, '没找到撤销按钮');
  }

  /* ---- 6) 时间轴：筛选「血压」能看到服药 ---- */
  await page.goto(appUrl() + '#/me/timeline', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const tl = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('#tlKinds [data-tlk]')].map(b => ({ k: b.dataset.tlk, t: b.textContent }));
    const rowsAll = [...document.querySelectorAll('.tl-row')].map(r => r.textContent.replace(/\s+/g, ' ').trim());
    return { chips, rowsAll, hasMedRow: rowsAll.some(x => x.includes('服药')) };
  });
  ok('时间轴有「血压」筛选且含服药', tl.hasMedRow, JSON.stringify(tl.rowsAll.slice(0, 6)));
  if (tl.chips.some(c => c.k === 'bp')) {
    await page.click('#tlKinds [data-tlk="bp"]');
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => [...document.querySelectorAll('.tl-row')].map(r => r.textContent.replace(/\s+/g, ' ').trim()));
    ok('筛「血压」时服药条目仍在', after.some(x => x.includes('服药')), JSON.stringify(after.slice(0, 6)));
    ok('筛「血压」时血压条目也在', after.some(x => x.includes('150/95')), JSON.stringify(after.slice(0, 6)));
    ok('筛「血压」后不含其他类别（透析/化验）', !after.some(x => /透析|化验/.test(x)), JSON.stringify(after.slice(0, 8)));
  } else {
    ok('筛「血压」时服药条目仍在', false, '没有 bp 筛选按钮');
    ok('筛「血压」时血压条目也在', false, '');
    ok('筛「血压」后不含其他类别（透析/化验）', false, '');
  }

  ok('无 JS 报错', errs.length === 0, errs.join(' | '));

  await browser.close();
  results.forEach(r => console.log((r.p ? '✅' : '❌') + ' ' + r.n + (r.p ? '' : ' → ' + r.d)));
  const bad = results.filter(r => !r.p).length;
  console.log(`\n${results.length - bad}/${results.length} 通过`);
  process.exit(bad ? 1 : 0);
})();
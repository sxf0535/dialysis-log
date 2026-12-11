/* ============================================================
   冒烟测试：真浏览器里跑一遍「打开 → 录入 → 刷新还在」。
   跑法：npm run smoke            首次需要：npx playwright install chromium
   CI：.github/workflows/tests.yml 的 smoke job

   ★ 为什么需要：700 多条断言全是纯函数，视图层与本机存储没有一个真浏览器跑过。
     「产物没重建」「选择器写错」「本机存储没落盘」这类错只有真浏览器能发现。
   ★ 跑的是仓库根的 index.html（构建产物）—— 顺带把"产物能不能用"验了。
   ============================================================ */
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const ck = (n, ok, x) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : ''));
};

/* 只服务 index.html：任何路径都回它 —— 这样 /api/data?health=ping 拿到的是 HTML，
   前端探测不到后端，按本机模式启动（与"只把单文件传到静态托管"一致）。 */
const server = createServer(async (req, res) => {
  try {
    const html = await readFile(path.join(ROOT, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String(e && e.message));
  }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
const page = await context.newPage();
const problems = [];
page.on('pageerror', e => problems.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') problems.push('console.error: ' + m.text()); });

try {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#saveBp', { timeout: 20000 });
  ck('1 打开：首页渲染出录入键盘', await page.locator('#numpad [data-key="1"]').isVisible());

  /* 高压首位 1 → 3 位输满自动跳低压；低压首位 8 → 2 位输满自动跳心率；心率固定 3 位 */
  for (const k of ['1', '2', '0', '8', '0', '7', '0']) await page.click(`#numpad [data-key="${k}"]`);
  const slotText = await page.locator('.slot[data-slot="sys"] .v').textContent();
  ck('2 录入：键盘输入 120/80/70', slotText === '120', slotText);

  await page.click('#saveBp');
  await page.getByText('120/80').first().waitFor({ timeout: 10000 });
  ck('3 保存：今日记录里出现 120/80', true);

  const n1 = await page.evaluate(() => {
    const a = JSON.parse(localStorage.getItem('healthArchive.v2') || '{}');
    return (a.bp || []).length;
  });
  ck('4 落盘：localStorage 里有 1 条血压', n1 === 1, n1);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#saveBp', { timeout: 20000 });
  await page.getByText('120/80').first().waitFor({ timeout: 10000 });
  ck('5 刷新：记录还在', true);

  ck('6 全程没有脚本错误', problems.length === 0, problems.slice(0, 3));
} catch (e) {
  ck('冒烟测试跑完', false, String(e && e.message || e).slice(0, 200));
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

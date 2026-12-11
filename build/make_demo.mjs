/* ============================================================
   把示例数据落盘成 demo/demo-data.json

   为什么要这个文件，而应用里又是现算的：
   - 应用内「载入示例数据」按"今天往前 90 天"现算 —— 永远是一份新鲜的近况；
   - 这个 JSON 是它某一天的**快照**，给三种场合用：不打开应用也能看数据结构、
     贴到 issue 里说明问题、以及做导入功能的测试素材。

   ★ 只有一处真相：生成器 app/js/demoData.js。这个脚本不自己造数据，
     只调用它。谁改了生成器，跑一次这个脚本，快照就跟着更新。
     （verify_demo.mjs 会按快照里记的基准日重新生成，断言两者一致。）

   跑：node build/make_demo.mjs                     基准日 = 今天
   跑：node build/make_demo.mjs --today 2026-12-10  固定基准日（可复现）
   ============================================================ */
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildSnapshot, parseYmd } from './_demo_snapshot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const i = process.argv.indexOf('--today');
const today = i > 0 && process.argv[i + 1] ? parseYmd(process.argv[i + 1]) : new Date();

const archive = await buildSnapshot(today);

const outDir = path.join(ROOT, 'demo');
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'demo-data.json');
const text = JSON.stringify(archive, null, 2);
writeFileSync(outFile, text + '\n', 'utf-8');

const kb = (Buffer.byteLength(text) / 1024).toFixed(1);
/* ★ 日期要用本地日，不能 at.slice(0,10)：那是 UTC 日。
   北京时间早上 7 点的读数，UTC 还是前一天 23 点 —— 直接切会差一天。 */
const localDay = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
console.log(`已写入 demo/demo-data.json（${kb} KB，基准日 ${archive._today}）`);
console.log(`  血压 ${archive.bp.length} · 透析 ${archive.sessions.length} · 化验 ${archive.labs.length}` +
  ` · 干体重 ${archive.dryWeights.length} · 处方 ${archive.prescriptions.length} · 用药 ${archive.meds.length}` +
  ` · 费用 ${archive.expenses.length}`);
console.log(`  日期范围 ${localDay(archive.bp[0].at)} → ${localDay(archive.bp[archive.bp.length - 1].at)}`);

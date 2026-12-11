/* ============================================================
   一条命令跑完仓库里全部纯逻辑验收

   用法：node build/run_tests.mjs

   设计取舍：
   - 每个 verify_*.mjs 自己就是独立进程，这里只做编排 —— 单个脚本崩了不该让
     其余结果消失，所以逐个 spawn、逐个收尾，最后统一汇总。
   - 脚本里有中文输出，Windows 控制台默认 GBK，spawn 时统一按 utf8 解。
   - 只认 "N passed, M failed" 和 "N 通过 / M 失败" 两种收尾行；认不出来的
     一律按"输出格式变了"报错，而不是当成功 —— 静默通过比失败更危险。
   - 带 SKIP 的脚本（缺少可选素材）单独计数，不算失败也不算通过。
   ============================================================ */
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const files = readdirSync(HERE).filter(f => /^verify_.*\.mjs$/.test(f)).sort();

let totalPass = 0, totalFail = 0, totalSkip = 0;
const broken = [];
const failed = [];

for (const f of files) {
  const r = spawnSync(process.execPath, [path.join(HERE, f)], {
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, TZ: 'Asia/Shanghai' },
  });
  const out = (r.stdout || '') + (r.stderr || '');
  const tail = out.trim().split('\n').slice(-1)[0] || '';

  const m = /(\d+)\s*(?:passed,\s*(\d+)\s*failed|通过\s*\/\s*(\d+)\s*失败)/.exec(out);
  if (!m) {
    broken.push({ f, why: tail || `exit ${r.status}` });
    continue;
  }
  const pass = Number(m[1]);
  const fail = Number(m[2] ?? m[3] ?? 0);
  totalPass += pass;
  totalFail += fail;
  /* 只有"整个脚本跳过"才算 SKIP —— 脚本内部的局部跳过会打印在中间，
     不能算进来（否则统计数会虚高） */
  if (/^SKIP/.test(out.trim())) totalSkip++;
  if (fail > 0 || r.status !== 0) failed.push({ f, pass, fail });

  console.log(`${fail > 0 ? 'FAIL' : ' ok '}  ${f.padEnd(32)} ${String(pass).padStart(4)} 通过`);
}

console.log('\n' + '='.repeat(52));
console.log(`脚本 ${files.length} 个：${files.length - broken.length} 个正常收尾，${broken.length} 个输出异常`);
console.log(`断言合计 ${totalPass} 条通过，${totalFail} 条失败`);
if (totalSkip) console.log(`其中 ${totalSkip} 个脚本因缺少可选素材而 SKIP`);
if (failed.length) console.log('失败：' + failed.map(x => `${x.f}(${x.fail})`).join(', '));
if (broken.length) console.log('异常：' + broken.map(x => `${x.f} → ${x.why}`).join(' | '));

process.exit(totalFail || broken.length ? 1 : 0);

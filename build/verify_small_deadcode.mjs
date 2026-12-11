/* P3 / P5 / P6 / P7 · 小残留清理验收
   ------------------------------------------------------------
   这四项和 P2 同类：**没有错误输出**，是"重复实现 / 孤儿代码 / 死样式 / 遗留文件"。
   所以验收抓两件事：
     ① 清理前：证明它确实是死的 / 重复的（结构断言，改前应当 FAIL）
     ② 清理后：证明活着的口径分毫未变（行为断言，改前改后都必须 PASS）

   四项各自的"活口径"是什么 —— 这是本支的重点，删错了就会红：
     P3 年月/日期键格式化 → 日历翻月（含跨年）、趋势按范围过滤的边界日
     P5 store.cloudPush    → 自动推送链路 runAutoPush / 冲突合并 / 顶栏状态
     P6 .mt4 / .mb3        → 同一行相邻的 .mt2/.mt3/.mb2 必须还在
     P7 manifest.webmanifest → 真正在用的 health.webmanifest 与 PWA 注册

   跑法：node build/verify_small_deadcode.mjs
        （纯静态 + 纯计算，不开浏览器、不联网）

   ★ 改代码前先跑一次：A 组「已清理」类断言应当 FAIL（证明问题真实存在），
     B 组「活口径」类断言应当全 PASS（基线）。改完再跑：全部 PASS。
   ============================================================ */
import fs from 'fs';
import * as C from '../app/js/calc.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const read = rel => { try { return fs.readFileSync(new URL(rel, import.meta.url), 'utf8'); } catch (e) { return ''; } };
const exists = rel => fs.existsSync(new URL(rel, import.meta.url));
/* 判断"代码里还有没有"必须剥掉注释 —— 清理后原地留的说明注释会提到旧名字，
   按裸文本数会把注释误判成"还没删干净"（本轮实测踩到）。 */
const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const dialysis = read('../app/js/views/dialysis.js');
const bp = read('../app/js/views/bp.js');
const dt = read('../app/js/views/dialysisTrend.js');
const store = read('../app/js/store.js');
const calc = read('../app/js/calc.js');
const baseCss = read('../app/css/base.css');
const indexHtml = read('../app/index.html');
const buildDeploy = read('./build_deploy.py');
const allViews = ['dialysis.js', 'dialysisForm.js', 'dialysisTrend.js', 'bp.js', 'labs.js', 'me.js', 'summary.js']
  .map(n => read('../app/js/views/' + n)).join('\n');
const allJs = [calc, store, allViews, read('../app/js/main.js'), read('../app/js/polish.js'),
  read('../app/js/ui/chart.js'), read('../app/js/ui/components.js')].join('\n');

console.log('=== A. 清理目标：改前应 FAIL，改后应 PASS ===');

/* P3 —— 年月/日期键格式化散落 4 处（2 处年月 + 2 处日期键），应收敛到 calc */
{
  const ymInline = (allViews.match(/getMonth\(\) \+ 1\)\.padStart\(2, '0'\)\}`/g) || []).length;
  ck('P3 视图层不再内联拼年月（原 thisYM/shiftYM 两处）', ymInline === 0, '内联年月拼接 ' + ymInline + ' 处');
  const dateInline = (allViews.match(/getMonth\(\) \+ 1\)\.padStart\(2, '0'\)\}-\$\{String\([a-zA-Z_$][\w$]*\.getDate\(\)/g) || []).length;
  ck('P3 视图层不再内联拼日期键（原 bp/dialysisTrend 两处）', dateInline === 0, '内联日期键 ' + dateInline + ' 处');
  ck('P3 calc 导出 monthKey（年月唯一真相）', /export function monthKey\(/.test(calc));
  ck('P3 calc 导出 shiftMonth（翻月唯一真相）', /export function shiftMonth\(/.test(calc));
  ck('P3 dialysis 复用 calc 的年月工具', /monthKey|shiftMonth/.test(dialysis) && !/function thisYM\(/.test(dialysis));
}

/* P5 —— store.cloudPush 孤儿方法（自动同步走 runAutoPush） */
{
  const storeCode = stripComments(store);
  const declCount = (storeCode.match(/\bcloudPush\b/g) || []).length;
  ck('P5 store.cloudPush 已删（原仅定义处 1 次、零调用）', declCount === 0, '代码中出现 ' + declCount + ' 次（已剥注释）');
  ck('P5 全项目无 cloudPush 调用', !/\bcloudPush\b/.test(stripComments(allJs)));
}

/* P6 —— .mt4 / .mb3 死工具类（同一行还有活类，只能摘词） */
{
  ck('P6 .mt4 已删', !/\.mt4\s*\{/.test(baseCss));
  ck('P6 .mb3 已删', !/\.mb3\s*\{/.test(baseCss));
  ck('P6 视图层确实不用 mt4/mb3', !/\b(mt4|mb3)\b/.test(allJs + indexHtml));
}

/* P7 —— app/manifest.webmanifest 旧演示版遗留（真正在用的是 health.webmanifest） */
{
  ck('P7 app/manifest.webmanifest 已删', !exists('../app/manifest.webmanifest'));
}

console.log('\n=== B. 活口径锁定：改前改后都必须 PASS ===');

/* P3 的活口径：日历翻月与趋势范围过滤 */
console.log('-- P3 年月/日期键行为 --');
{
  const mk = typeof C.monthKey === 'function' ? C.monthKey : null;
  const sm = typeof C.shiftMonth === 'function' ? C.shiftMonth : null;
  if (mk && sm) {
    ck('monthKey(Date) 本地年月', mk(new Date(2026, 11, 6, 0, 30)) === '2026-12', mk(new Date(2026, 11, 6, 0, 30)));
    ck('monthKey 补零（1月）', mk(new Date(2026, 0, 1)) === '2026-01', mk(new Date(2026, 0, 1)));
    ck('monthKey 非法输入 → 空串', mk('not-a-date') === '', mk('not-a-date'));
    ck('shiftMonth 往前一月', sm('2026-12', -1) === '2026-11', sm('2026-12', -1));
    ck('shiftMonth 往后一月', sm('2026-12', 1) === '2027-01', sm('2026-12', 1));
    ck('★ 跨年往前：2026-01 −1 → 2025-12', sm('2026-01', -1) === '2025-12', sm('2026-01', -1));
    ck('★ 跨年往后：2026-12 +1 → 2027-01', sm('2026-12', 1) === '2027-01', sm('2026-12', 1));
    ck('★ 跨多年：2026-03 −15 → 2024-12', sm('2026-03', -15) === '2024-12', sm('2026-03', -15));
    ck('shiftMonth 0 → 原月', sm('2026-07', 0) === '2026-07', sm('2026-07', 0));
    ck('shiftMonth 非法 → 空串', sm('bad', 1) === '', sm('bad', 1));
  } else {
    /* 改前：calc 还没有这两个函数，用视图现有实现的等价手算锁住期望值 */
    const ymOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const shift = (ym, delta) => { const [y, m] = ym.split('-').map(Number); return ymOf(new Date(y, m - 1 + delta, 1)); };
    ck('（改前基线）跨年往前 2026-01 −1 → 2025-12', shift('2026-01', -1) === '2025-12', shift('2026-01', -1));
    ck('（改前基线）跨多年 2026-03 −15 → 2024-12', shift('2026-03', -15) === '2024-12', shift('2026-03', -15));
    ck('（改前基线）补零 1月', ymOf(new Date(2026, 0, 1)) === '2026-01');
  }
  /* dayKey / addDays 是既有真相，P3 收敛后视图要复用它们 —— 先锁住行为 */
  ck('dayKey 用本地日（东八区 00:30 不算前一天）', C.dayKey(new Date(2026, 11, 6, 0, 30)) === '2026-12-06', C.dayKey(new Date(2026, 11, 6, 0, 30)));
  ck('dayKey 补零', C.dayKey(new Date(2026, 0, 5)) === '2026-01-05', C.dayKey(new Date(2026, 0, 5)));
  ck('addDays 跨月', C.addDays('2026-12-01', -1) === '2026-11-30', C.addDays('2026-12-01', -1));
  ck('addDays 跨年', C.addDays('2026-01-01', -1) === '2025-12-31', C.addDays('2026-01-01', -1));
  ck('★ 趋势范围起点：today −(days−1)（7天 → 11-30）', C.addDays('2026-12-06', -6) === '2026-11-30', C.addDays('2026-12-06', -6));
  ck('★ 趋势范围起点：30天 → 11-07', C.addDays('2026-12-06', -29) === '2026-11-07', C.addDays('2026-12-06', -29));
  /* 视图仍须保留这两处能力（收敛不等于删功能） */
  ck('日历仍能翻月（shiftYM 或 shiftMonth 在用）', /shiftYM|shiftMonth/.test(dialysis));
  ck('趋势仍按范围过滤（dtInRange 还在）', /function dtInRange\(/.test(dt));
  ck('血压编辑仍生成本地 datetime-local 值', /function localInputValue\(/.test(bp));
}

/* P5 的活口径：自动推送链路 */
console.log('-- P5 自动同步链路 --');
{
  ck('runAutoPush 仍在（真正的推送实现）', /async function runAutoPush\(/.test(store));
  ck('scheduleAutoPush 仍在（防抖入口）', /function scheduleAutoPush\(/.test(store));
  ck('persist 后仍会触发自动推送', /if \(push\) scheduleAutoPush\(\)/.test(store));
  ck('冲突仍走拉取合并再推', /r\.conflict/.test(store) && /mergeArchives\(/.test(store));
  ck('cloud.push 底层仍在（runAutoPush 用）', /cloud\.push\(state, cloudBase\)/.test(store));
  ck('retryAutoPush 仍在（联网补推）', /retryAutoPush\(/.test(store));
  ck('cloudPullMerge 仍在（打开即合并）', /cloudPullMerge\(/.test(store));
  ck('顶栏状态仍由 cloudState 驱动', /cloudState = \{ status: 'pushing'/.test(store));
}

/* P6 的活口径：同一行的相邻工具类 */
console.log('-- P6 相邻活类未被误删 --');
{
  ck('.mt2 仍在', /\.mt2\s*\{/.test(baseCss));
  ck('.mt3 仍在', /\.mt3\s*\{/.test(baseCss));
  ck('.mb2 仍在', /\.mb2\s*\{/.test(baseCss));
  ck('.mt2/.mt3 仍被大量使用', (allJs.match(/\bmt2\b/g) || []).length > 20 && (allJs.match(/\bmt3\b/g) || []).length > 20,
    `mt2 ${(allJs.match(/\bmt2\b/g) || []).length} / mt3 ${(allJs.match(/\bmt3\b/g) || []).length}`);
  ck('.mt3 仍指向 --s3（变量未被改坏）', /\.mt3\{margin-top:var\(--s3\)\}/.test(baseCss));
}

/* P7 的活口径：真正在用的 manifest 与 PWA */
console.log('-- P7 PWA 注册链路 --');
{
  ck('health.webmanifest 仍在', exists('../app/health.webmanifest'));
  ck('index.html 仍引用 health.webmanifest', /rel="manifest"\s+href="health\.webmanifest"/.test(indexHtml));
  const hw = read('../app/health.webmanifest');
  ck('health.webmanifest 是健康档案（不是旧演示版）', /"name":\s*"健康档案"/.test(hw) && !/演示版/.test(hw));
  /* ★ 2026-12-10：start_url 原来指向仓库里不存在的 ./health.html（多文件部署时
     从主屏启动直接 404）。改成 ./index.html。 */
  ck('start_url 是 ./index.html', /"start_url":\s*"\.\/index\.html"/.test(hw));
  ck('图标两项齐全', /icon-192\.png/.test(hw) && /icon-512\.png/.test(hw));
  /* 开源仓库走 Git 直部署，没有 build_deploy.py（那是自用 CLI 打包脚本），
     这两条断言只在自用仓库里有意义 —— 文件不在就跳过，不要算成失败。 */
  if (buildDeploy) {
    ck('构建器 PWA_ASSETS 仍只收 health.webmanifest', /PWA_ASSETS = \["health\.webmanifest"/.test(buildDeploy));
    ck('构建器未引用被删的 manifest.webmanifest', !/[^.]manifest\.webmanifest/.test(buildDeploy.replace(/health\.webmanifest/g, '')));
  } else {
    console.log('SKIP 没有 build_deploy.py（Git 直部署时不需要）');
  }
  ck('setupPWA 仍在', /export function setupPWA\(/.test(read('../app/js/polish.js')));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
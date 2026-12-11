/* ============================================================
   验收：首次引导的"完成状态"判定

   重点不是"条能显示出来"，而是**它在什么情况下必须消失**：
   三步都做完了还挂在那儿，等于每天都在说"你还没开始"；
   做完了却判断不出来，用户会以为程序没记。

   跑：node build/verify_onboard.mjs
   ============================================================ */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'build', '.tmp_verify_ob');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
cpSync(path.join(ROOT, 'app', 'js'), path.join(TMP, 'app', 'js'), { recursive: true });
writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');

/* 最小 DOM 桩：onboard.js 只在渲染时才碰 document，逻辑层用不到 */
const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
};
globalThis.document = { cookie: '', getElementById: () => null, querySelector: () => null };
globalThis.location = { protocol: 'https:', href: 'https://x.test/', origin: 'https://x.test', hash: '' };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
globalThis.window = globalThis;

const imp = p => import(pathToFileURL(path.join(TMP, 'app', 'js', p)).href);
const { store } = await imp('store.js');
const { onboardSteps, onboardTodo, onboardBar, resetOnboard } = await imp('views/onboard.js');

/* ══════════ 1. 空档案：三步全未完成 ══════════ */
console.log('\n[1] 空档案');
store.init();
const s1 = onboardSteps();
ok('三步都未完成', s1.every(x => !x.done), JSON.stringify(s1.map(x => x.done)));
ok('还差 3 步', onboardTodo() === 3, String(onboardTodo()));
ok('引导条出现', onboardBar().indexOf('onboardBar') >= 0);
ok('条上写的是"还有 3 步"', onboardBar().indexOf('还有 3 步') >= 0, onboardBar().slice(0, 80));
ok('默认目标算"没定过"（140/90 通用值不算）', s1[0].done === false);

/* ══════════ 2. 只填出生年份：靶值按年龄推，第 1 步算完成 ══════════ */
console.log('\n[2] 只填出生年份');
store.setProfile({ birthYear: 1968 });
const s2 = onboardSteps();
ok('第 1 步变完成', s2[0].done === true);
ok('第 1 步文案变成"出生年份估的参考线"', s2[0].desc.indexOf('出生年份') >= 0, s2[0].desc);
ok('还差 2 步', onboardTodo() === 2, String(onboardTodo()));

/* ══════════ 3. 自己设靶值：覆盖年龄档 ══════════ */
console.log('\n[3] 自己设靶值');
store.setTarget('bp', [150, 95]);
const s3 = onboardSteps();
ok('第 1 步仍完成', s3[0].done === true);
ok('文案变成"你设的值"', s3[0].desc.indexOf('你设的值') >= 0, s3[0].desc);
ok('描述里带 150/95', s3[0].desc.indexOf('150/95') >= 0, s3[0].desc);

/* ══════════ 4. 录一条血压 / 记一场透析 ══════════ */
console.log('\n[4] 记录数据');
store.addBp({ sys: 138, dia: 86, at: '2026-12-10T08:00:00+08:00', ctx: 'morning' });
ok('第 2 步完成', onboardSteps()[1].done === true);
ok('还差 1 步', onboardTodo() === 1, String(onboardTodo()));

store.upsertSession({ date: '2026-12-09', gain: 1.8, uf: 1800, dryWt: 46.5 });
ok('第 3 步完成', onboardSteps()[2].done === true);
ok('★ 三步全完成 → 还差 0 步', onboardTodo() === 0, String(onboardTodo()));
ok('★ 三步全完成 → 引导条消失', onboardBar() === '', JSON.stringify(onboardBar()));

/* ══════════ 5. 手动收起与还原 ══════════ */
console.log('\n[5] 收起 / 还原');
store.reset();                                   // 回到空档案，条应该重新出现
ok('清空数据后条回来了', onboardBar().indexOf('onboardBar') >= 0);

store.setMeta({ onboardOff: true });
ok('点过 × 之后条不再出现', onboardBar() === '', JSON.stringify(onboardBar()));
resetOnboard();
ok('★ 能还原（否则那条 toast 就是在骗人）', onboardBar().indexOf('onboardBar') >= 0);

/* ── 收尾 ── */
rmSync(TMP, { recursive: true, force: true });
console.log('\n' + (fail === 0 ? '全部通过' : '失败 ' + fail + ' 项') + '：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);

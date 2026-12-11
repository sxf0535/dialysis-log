/* ============================================================
   示例数据快照的唯一生成入口

   make_demo.mjs 用它落盘；verify_demo.mjs 用同一个函数、按快照里记的基准日重新生成，
   断言"仓库里的快照没有和生成器漂移"。

   ★ 2026-12-11：原来这段逻辑只写在 make_demo.mjs 里（生成器输出 + _note），验收脚本复用不了，
     于是没人查快照是否还和生成器一致 —— 快照会悄悄漂移。实测仓库里的快照 prefs 还留着
     已经搬走的 aiMacro / aiMem / aiMemOn（2026-12-10 那次修复把它们移出了档案）。
   ============================================================ */
import { writeFileSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'build', '.tmp_demo_snapshot');

/** 快照自带的说明。normalize 会原样保留这个键，不会影响任何计算。 */
export const SNAP_NOTE = '示例数据快照，由 build/make_demo.mjs 生成。应用内「载入示例数据」用的是同一个生成器，日期按当天现算。';

const pad2 = n => String(n).padStart(2, '0');
/** 本地日 YYYY-MM-DD（不能用 toISOString().slice(0,10)：那是 UTC 日） */
export const ymdOf = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** 'YYYY-MM-DD' → 本地零点的 Date；不存在的日期（2026-02-31）直接报错 */
export function parseYmd(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) throw new Error('基准日要写成 YYYY-MM-DD：' + s);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (ymdOf(d) !== s) throw new Error('不存在的日期：' + s);
  return d;
}

/** 生成"带自描述"的快照档案：生成器输出 + _note + _today（基准日）。
 *  today 传 Date 或 'YYYY-MM-DD'；不传 = 今天。
 *  ★ _today 是这次加的：没有它，验收脚本没法用同一个基准日重新生成，也就没法比对。 */
export async function buildSnapshot(today = new Date()) {
  const base = today instanceof Date ? today : parseYmd(today);

  /* 把 app/js 复制到带 type:module 的临时目录再导入
     （最初根目录没有 package.json；现在有了，这一步保留不动）。 */
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  cpSync(path.join(ROOT, 'app', 'js'), path.join(TMP, 'app', 'js'), { recursive: true });
  writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');

  /* demoData 会 import store，store 在模块级只用 localStorage 的私有封装（调用时才碰），
     但 normalize 里会读 localStorage —— 给个空壳兜住 */
  const mem = new Map();
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => { mem.set(k, String(v)); },
    removeItem: k => { mem.delete(k); },
  };
  globalThis.document = { cookie: '' };
  globalThis.location = { protocol: 'file:', href: 'file:///x/', origin: 'null', hash: '' };
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, writable: true, configurable: true });
  globalThis.window = globalThis;

  let buildDemoArchive;
  try {
    ({ buildDemoArchive } = await import(pathToFileURL(path.join(TMP, 'app', 'js', 'demoData.js')).href));
  } finally {
    rmSync(TMP, { recursive: true, force: true });
  }

  const archive = buildDemoArchive({ today: base });
  archive._note = SNAP_NOTE;
  archive._today = ymdOf(base);
  return archive;
}

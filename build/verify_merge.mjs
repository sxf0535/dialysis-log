/* 新同步逻辑回归测试：直接跑 app/js/store.js（stub localStorage + fetch） */
const LS = new Map();
globalThis.localStorage = {
  getItem: k => (LS.has(k) ? LS.get(k) : null),
  setItem: (k, v) => LS.set(k, String(v)),
  removeItem: k => LS.delete(k)
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const { store, cloud } = await import('../app/js/store.js');
const { emptyArchive, normalize } = await import('../app/js/schema.js');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
};
const base = () => normalize(JSON.parse(JSON.stringify(emptyArchive())));
const reset = () => { LS.clear(); store.init(); };

console.log('\n[1] 记录级时间戳：远端较新的记录赢过本地旧副本');
{
  reset();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80, updatedAt: '2026-12-01T02:00:00.000Z' }];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  // 模拟另一台设备改了这条
  const remote = JSON.parse(JSON.stringify(a));
  remote.bp[0].sys = 145;
  remote.bp[0].updatedAt = '2026-12-02T02:00:00.000Z';
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  const r = await store.cloudPullMerge();
  ok('远端新值生效', store.get().bp[0].sys === 145, store.get().bp[0]);
  ok('gained 计数 > 0', r.gained > 0, r);
  ok('不需要回推', r.push === 0, r);
}

console.log('\n[2] 本地较新的记录不被远端旧值盖掉，且会回推');
{
  reset();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80, updatedAt: '2026-12-03T02:00:00.000Z' }];
  a.meta.savedAt = '2026-12-03T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = JSON.parse(JSON.stringify(a));
  remote.bp[0].sys = 145;
  remote.bp[0].updatedAt = '2026-12-01T02:00:00.000Z';
  remote.meta.savedAt = '2026-12-01T02:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  const r = await store.cloudPullMerge();
  ok('本地新值保留', store.get().bp[0].sys === 120, store.get().bp[0]);
  ok('标记需要回推', r.push > 0, r);
}

console.log('\n[3] 墓碑：手机删掉的记录在电脑也消失，并推回云端');
{
  reset();
  const a = base();
  a.bp = [
    { id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80, updatedAt: '2026-12-01T02:00:00.000Z' },
    { id: 'bp2', at: '2026-12-02T10:00:00+08:00', sys: 130, dia: 85, updatedAt: '2026-12-02T02:00:00.000Z' }
  ];
  a.meta.savedAt = '2026-12-03T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  store.removeBp('bp2');                        // 本机删
  const remote = JSON.parse(JSON.stringify(a));  // 云端还留着两条
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: '2026-12-03T02:00:00.000Z', archive: remote }) });
  cloud.setToken('t');
  const r = await store.cloudPullMerge();
  ok('已删记录没有复活', store.get().bp.length === 1 && store.get().bp[0].id === 'bp1', store.get().bp.map(x => x.id));
  ok('墓碑进了档案', !!store.get().meta.deleted.bp2, store.get().meta.deleted);
  ok('删除要推上云', r.push > 0, r);
}

console.log('\n[4] 墓碑不会误删"删除之后又重新编辑"的记录');
{
  reset();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80, updatedAt: '2026-12-01T02:00:00.000Z' }];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  // 远端带着墓碑，但本机这条记录在删除之后又被改过
  const remote = JSON.parse(JSON.stringify(a));
  remote.meta.deleted = { bp1: '2026-12-02T02:00:00.000Z' };
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';
  store.updateBp('bp1', { sys: 150 });           // updatedAt = now，远晚于墓碑
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('重新编辑的记录保留', store.get().bp.length === 1 && store.get().bp[0].sys === 150, store.get().bp);
}

console.log('\n[5] profile 字段级合并：本地 null 不盖掉云端有值');
{
  reset();
  const a = base();
  a.meta.savedAt = '2026-12-05T02:00:00.000Z';   // 本机档案较新
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = base();
  remote.profile.height = 155;
  remote.profile.birthYear = 1985;
  remote.meta.savedAt = '2026-12-01T02:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('height 保留 155', store.get().profile.height === 155, store.get().profile.height);
  ok('birthYear 保留 1985', store.get().profile.birthYear === 1985, store.get().profile.birthYear);
}

console.log('\n[6] 血压按 id 去重：编辑一条不会合并出两条');
{
  reset();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80, hr: 70, updatedAt: '2026-12-03T02:00:00.000Z' }];
  a.meta.savedAt = '2026-12-03T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = JSON.parse(JSON.stringify(a));
  remote.bp[0].sys = 125;                        // 同一 id，另一台设备改过
  remote.bp[0].updatedAt = '2026-12-02T02:00:00.000Z';
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('只有一条', store.get().bp.length === 1, store.get().bp.length);
  ok('取较新的本机值', store.get().bp[0].sys === 120, store.get().bp[0].sys);
}

console.log('\n[7] 排序用时间戳：Z 与 +08:00 混排不错位');
{
  reset();
  const a = base();
  a.bp = [
    { id: 'b1', at: '2026-12-04T12:45:53.532Z', sys: 130, dia: 80, updatedAt: '2026-12-04T00:00:00.000Z' },
    { id: 'b2', at: '2026-12-04T15:29:00+08:00', sys: 125, dia: 78, updatedAt: '2026-12-04T00:00:00.000Z' }
  ];
  a.meta.savedAt = '2026-12-04T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const ids = store.allBp().map(x => x.id);
  ok('Z(北京 20:45) 排在 +08:00(15:29) 之后', ids[0] === 'b2' && ids[1] === 'b1', ids);
}

console.log('\n[8] 清空本机 / 导入 / 撤销载入 都不推云');
{
  reset();
  cloud.setToken('t');
  let pushed = 0;
  globalThis.fetch = async (url, opt) => {
    if (opt && opt.method === 'POST') pushed++;
    return { ok: true, status: 200, json: async () => ({ ok: true, savedAt: '2026-12-04T00:00:00.000Z', archive: null }) };
  };
  store.addBp({ sys: 120, dia: 80 });
  await new Promise(r => setTimeout(r, 900));
  const before = pushed;
  store.reset();
  store.importJSON(JSON.stringify(base()));
  await new Promise(r => setTimeout(r, 900));
  ok('清空+导入没有触发推送', pushed === before, { before, pushed });
  ok('清空后本机为空', store.counts().bp === 0, store.counts());
}

console.log('\n[9] 合并不改动入参（不污染本机 state）');
{
  reset();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00+08:00', sys: 120, dia: 80 }];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = JSON.parse(JSON.stringify(a));
  remote.bp.push({ id: 'bp2', at: '2026-12-02T10:00:00+08:00', sys: 131, dia: 81 });
  const snapshot = JSON.stringify(remote);
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('远端入参未被改写', JSON.stringify(remote) === snapshot);
  ok('两边记录都在', store.get().bp.length === 2, store.get().bp.length);
}

console.log('\n[10] 本地独有的化验/透析（不是血压）也会回推');
{
  reset();
  const a = base();
  a.meta.savedAt = '2026-12-05T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  store.upsertLab({ date: '2026-12-01', val: { ca: 1.88 } });
  const remote = base();
  remote.meta.savedAt = '2026-12-04T02:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  const r = await store.cloudPullMerge();
  ok('化验被标记回推', r.push > 0, r);
  ok('化验没丢', store.get().labs.length === 1, store.get().labs.length);
}

/* 新增三组（2026-12-10）：内容键去重的范围、三路合并。
   每组开头用 store.reset() 而不是只清 localStorage —— 它会顺带清掉合并基线与挂起的推送计时器，
   否则上一组留在内存里的基线会漏到下一组。 */
const fresh = () => { store.reset(); LS.clear(); store.init(); };
const postOk = () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: new Date().toISOString() }) });
const getOk = (savedAt, archive) => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt, archive }) });

console.log('\n[11] 内容键去重只针对缺 id 的老记录');
{
  fresh();
  const a = base();
  a.bp = [{ id: 'bp1', at: '2026-12-01T10:00:00.000Z', sys: 120, dia: 80, hr: 70, updatedAt: '2026-12-01T02:00:00.000Z' }];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = JSON.parse(JSON.stringify(a));
  // 另一台设备在同一分钟记了一条数值完全相同、但 id 不同的记录 —— 是真的两条
  remote.bp.push({ id: 'bp2', at: '2026-12-01T10:00:30.000Z', sys: 120, dia: 80, hr: 70, updatedAt: '2026-12-01T02:00:00.000Z' });
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('两条真实重复都保留', store.get().bp.length === 2, store.get().bp.map(x => x.id));
}
{
  fresh();
  // 老记录没有 id：两边各自补了随机 id，必须按内容键合成一条
  const legacy = { at: '2026-12-01T10:00:00.000Z', sys: 120, dia: 80, hr: 70 };
  const a = base();
  a.bp = [JSON.parse(JSON.stringify(legacy))];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  const remote = base();
  remote.bp = [JSON.parse(JSON.stringify(legacy))];
  remote.meta.savedAt = '2026-12-01T02:00:00.000Z';
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('缺 id 的老记录按内容合成一条', store.get().bp.length === 1, store.get().bp.length);
}

console.log('\n[12] 三路合并：两台设备各改一个字段，两边改动都保留');
{
  fresh();
  const a = base();
  a.profile.height = 170;
  a.targets = { bp: [140, 90] };
  a.prefs.customMeds = ['氨氯地平'];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  cloud.setToken('t');
  // 第一次同步：云端与本机一致 → 记下共同祖先
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(a.meta.savedAt, JSON.parse(JSON.stringify(a)));
  await store.cloudPullMerge();
  // 本机改身高；另一台设备改医嘱目标与自定义药名
  store.get().profile.height = 172;
  const remote = JSON.parse(JSON.stringify(a));
  remote.targets.bp = [130, 80];
  remote.prefs.customMeds = ['缬沙坦'];
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  const r = await store.cloudPullMerge();
  ok('本机改的身高保留', store.get().profile.height === 172, store.get().profile.height);
  ok('对方的医嘱目标也保留', JSON.stringify(store.get().targets.bp) === '[130,80]', store.get().targets.bp);
  ok('对方的自定义药名也保留', store.get().prefs.customMeds[0] === '缬沙坦', store.get().prefs.customMeds);
  ok('没有冲突', r.conflict === 0, r);
}

console.log('\n[13] 三路合并：同一个字段两边改成不同的值 → 取较新的一方，并报冲突');
{
  fresh();
  const a = base();
  a.profile.height = 170;
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  cloud.setToken('t');
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(a.meta.savedAt, JSON.parse(JSON.stringify(a)));
  await store.cloudPullMerge();                        // 记下共同祖先
  store.get().profile.height = 172;                    // 本机改
  const remote = JSON.parse(JSON.stringify(a));
  remote.profile.height = 175;                         // 另一台也改了同一个字段
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';    // 对方较新
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  const r = await store.cloudPullMerge();
  ok('取较新一方（175）', store.get().profile.height === 175, store.get().profile.height);
  ok('冲突数记为 1', r.conflict === 1, r);
  ok('同步提示里说了这件事', /不同值/.test(store.cloudStatus().note || ''), store.cloudStatus().note);
}

console.log('\n[14] 本地是空档案却带着旧基线 → 不抹云端设置');
{
  fresh();
  const a = base();
  a.profile.height = 170;
  a.targets = { bp: [140, 90] };
  a.prefs.customMeds = ['氨氯地平'];
  a.meta.savedAt = '2026-12-01T02:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  cloud.setToken('t');
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(a.meta.savedAt, JSON.parse(JSON.stringify(a)));
  await store.cloudPullMerge();                      // 记下基线
  ok('基线已存进本机 META', /"base"/.test(LS.get('healthArchive.meta.v2') || ''));

  // 本机档案被换成了空档案（基线没动）—— 三路合并不能把它当成"每个字段都被清空了"
  LS.set('healthArchive.v2', JSON.stringify(base()));
  store.init();
  const remote = JSON.parse(JSON.stringify(a));
  remote.meta.savedAt = '2026-12-02T02:00:00.000Z';
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  await store.cloudPullMerge();
  ok('云端的身高没被空档案抹掉', store.get().profile.height === 170, store.get().profile.height);
  ok('云端的医嘱目标没被抹掉', JSON.stringify(store.get().targets.bp) === '[140,90]', store.get().targets.bp);
  ok('云端的自定义药名没被抹掉', store.get().prefs.customMeds[0] === '氨氯地平', store.get().prefs.customMeds);

  // 档案键整个没了（清缓存）：基线直接作废
  LS.delete('healthArchive.v2');
  store.init();
  ok('没有本机档案时基线作废', !/"base"/.test(LS.get('healthArchive.meta.v2') || ''));
}

console.log('\n[15] 墓碑不按时间清理：超过 120 天的删除仍然生效，旧设备不会让记录复活');
{
  reset();
  const day = 86400000;
  const delAt = new Date(Date.now() - 200 * day).toISOString();     // 200 天前删的
  const editAt = new Date(Date.now() - 260 * day).toISOString();    // 记录最后修改早于删除
  const a = base();
  a.meta.deleted = { bp1: delAt };
  a.meta.savedAt = delAt;
  LS.set('healthArchive.v2', JSON.stringify(a));
  store.init();
  ok('normalize 保留 200 天前的墓碑', store.get().meta.deleted.bp1 === delAt, store.get().meta.deleted);
  // 另一台设备半年没同步，手里还留着那条记录
  const remote = base();
  remote.bp = [{ id: 'bp1', at: '2026-01-01T10:00:00+08:00', sys: 120, dia: 80, updatedAt: editAt }];
  remote.meta.savedAt = editAt;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('旧设备手里的记录没有复活', store.get().bp.length === 0, store.get().bp.map(x => x.id));
  ok('墓碑仍在', store.get().meta.deleted.bp1 === delAt, store.get().meta.deleted);
}

console.log('\n[11] 撤销删除打新时间戳：云端旧墓碑不能再删恢复的记录');
{
  reset();
  const ev = store.addMedEvents([{ name: '甲药', dose: '5mg' }], '2026-12-01T08:00:00.000Z')[0];
  store.removeMedEvents([ev.id]);
  const delAt = store.get().meta.deleted[ev.id];
  await new Promise(r => setTimeout(r, 5));   // 撤销发生在删除之后（真实场景间隔秒级）
  store.restoreEvents([ev]);
  const back = store.get().events.find(e => e.id === ev.id);
  ok('撤销后记录恢复', !!back);
  ok('撤销后 updatedAt 新于墓碑', Date.parse(back.updatedAt) > Date.parse(delAt), back.updatedAt + ' vs ' + delAt);
  /* 撤销那次推送失败：云端仍持旧墓碑、没有记录；拉取合并不能把刚恢复的再删掉 */
  const remote = base();
  remote.meta.deleted = { [ev.id]: delAt };
  remote.meta.savedAt = delAt;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  ok('合并后恢复的记录仍在（未被旧墓碑再删）', store.get().events.some(e => e.id === ev.id), JSON.stringify(store.get().events));
}

console.log('\n[12] expenses 合并后按日期倒序（最近记录 slice 才取对）');
{
  reset();
  const a = base();
  a.expenses = [{ id: 'e1', date: '2026-12-01', reason: 'hd', amount: 100, updatedAt: '2026-12-01T00:00:00.000Z' }];
  a.meta.savedAt = '2026-12-01T00:00:00.000Z';
  LS.set('healthArchive.v2', JSON.stringify(a)); store.init();
  const remote = base();
  remote.expenses = [{ id: 'e2', date: '2026-12-05', reason: 'hd', amount: 200, updatedAt: '2026-12-05T00:00:00.000Z' }];
  remote.meta.savedAt = '2026-12-05T00:00:00.000Z';
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: remote.meta.savedAt, archive: remote }) });
  cloud.setToken('t');
  await store.cloudPullMerge();
  const ex = store.get().expenses;
  ok('合并后 expenses[0] 是较新一笔', ex[0].id === 'e2', ex.map(x => x.id));
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);

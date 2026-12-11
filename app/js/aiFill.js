/* ============================================================
   健康档案 · 跨模块的「AI 预填」交接（内存，不持久化）
   ------------------------------------------------------------
   ★ 为什么不用 CustomEvent：跳页是异步的（改 hash → router → view 渲染），
     在跳转前 dispatch 事件时目标视图还没挂载，事件直接丢了。
     现有 ha:openSession 是靠 setTimeout 60ms 硬等的，很脆。
     改成「放一份 pending，视图渲染时取一次就消费掉」，与时序解耦。
   ★ 为什么放内存不放 localStorage：预填是一次性的交接，
     刷新后还残留一份「待填」会让下次打开莫名被填一身数据。
   ★ 单文件构建时进共享作用域，导出名统一 ai 前缀防撞。
   ============================================================ */

let aiFillPending = null;

/**
 * 放一份待填数据。
 * @param {{kind:'bp'|'expense'|'session', fields:object, label?:string}} p
 */
export function aiFillPut(p) {
  if (!p || !p.kind) return;
  aiFillPending = p;
}

/** 取走对应类型的待填数据（取完即清，别的地方不会再拿到同一份） */
export function aiFillTake(kind) {
  const p = aiFillPending;
  if (!p || p.kind !== kind) return null;
  aiFillPending = null;
  return p;
}

/** 有没有待填（给顶栏/气泡提示用，不消费） */
export function aiFillPeek() {
  return aiFillPending;
}

/** 丢弃（用户说「不用了」/ 保存完清场） */
export function aiFillClear() {
  aiFillPending = null;
}

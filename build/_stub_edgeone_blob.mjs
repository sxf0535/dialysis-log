/* @edgeone/pages-blob 的最小替身（内存版），只给 build/verify_cloud_data.mjs 用。
   按云函数实际用到的四个方法实现：get / setJSON / list / delete。

   给测试的钩子：
     __afterSet(fn)          每次 setJSON 之后调 fn(key, value) —— 模拟「另一个实例抢写」
     __setRaw(name,key,val)  直接改存储（配合上面的钩子）
     __keys(name, prefix)    列 key
     __reset()               清空                                                        */
const stores = new Map();
let afterSet = null;

function makeStore(map) {
  return {
    async get(key) {
      const v = map.get(key);
      return v === undefined ? null : JSON.parse(JSON.stringify(v));
    },
    async setJSON(key, value) {
      map.set(key, JSON.parse(JSON.stringify(value)));
      if (afterSet) await afterSet(key, map.get(key));
    },
    async list({ prefix = '' } = {}) {
      return { blobs: [...map.keys()].filter(k => k.startsWith(prefix)).map(key => ({ key })) };
    },
    async delete(key) { map.delete(key); }
  };
}

export function getStore({ name } = {}) {
  if (!stores.has(name)) stores.set(name, new Map());
  return makeStore(stores.get(name));
}

export function __afterSet(fn) { afterSet = fn; }
export function __setRaw(name, key, value) {
  if (!stores.has(name)) stores.set(name, new Map());
  stores.get(name).set(key, value);
}
export function __keys(name, prefix = '') {
  const m = stores.get(name);
  return m ? [...m.keys()].filter(k => k.startsWith(prefix)) : [];
}
export function __reset() { stores.clear(); afterSet = null; }

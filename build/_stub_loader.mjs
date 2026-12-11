/* ESM 解析钩子：把云函数依赖的 @edgeone/pages-blob 换成同目录的 _stub_edgeone_blob.mjs。
   只给 build/verify_cloud_data.mjs 用（node:module 的 register）。别的脚本不受影响。 */
const STUB = new URL('./_stub_edgeone_blob.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@edgeone/pages-blob') return { url: STUB, shortCircuit: true };
  return nextResolve(specifier, context);
}

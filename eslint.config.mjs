/* ESLint 扁平配置（ESLint 9+）。
   ---------------------------------------------------------------
   应用本身零运行时依赖；这里的工具只装在开发期（npm install），不参与构建与部署。
   跑法：npm run lint

   为什么需要：项目用 innerHTML 拼字符串、模块之间靠构建脚本剥 import 合成单文件，
   拼错一个变量名、留一个没用到的导入，运行时不会报错 —— 静态检查正好补这一段。 */
import js from '@eslint/js';
import globals from 'globals';

/* 统一的规则微调（各文件组的差别只在全局变量）：
   - no-unused-vars：死变量是错误；但函数参数与 catch 参数不查 ——
     项目里大量「catch (e) 后面只带一句说明」的写法与占位参数，删掉反而丢信息。
   - no-empty：空 catch 放行（都带注释），其余空块降成警告。 */
const RULES = {
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
  'no-empty': ['warn', { allowEmptyCatch: true }]
};

export default [
  {
    ignores: [
      'node_modules/**',
      'index.html',                         // 构建产物
      'demo/**',                            // 生成的示例数据快照
      'build/.tmp*/**',
      'build/_adequacy_baseline.json',
      'self-host/_backup/**',
      'self-host/cloud-functions/node_modules/**'
    ]
  },
  js.configs.recommended,
  {
    // 应用源码：浏览器 + ES Module（sw.js 也在内，browser 全局里有 caches / self）
    files: ['app/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser }
    },
    rules: RULES
  },
  {
    // 构建与验收脚本：Node
    files: ['build/**/*.mjs'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.node } },
    rules: RULES
  },
  {
    // UI 验收脚本与助手：CommonJS（build/package.json 不带 type，与根 ESM 划界）。
    // page.evaluate 回调在浏览器里跑，document/window 等全局也要认。
    files: ['build/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } },
    rules: RULES
  },
  {
    // 自建后端：EdgeOne 云函数（ESM；Response / Headers / URL 来自 Web 标准）
    files: ['self-host/cloud-functions/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser }
    },
    rules: RULES
  },
  {
    // 两个定时脚本：CommonJS
    files: ['self-host/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'commonjs', globals: { ...globals.node } },
    rules: RULES
  },
  {
    files: ['eslint.config.mjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: RULES
  }
];

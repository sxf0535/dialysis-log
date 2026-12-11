# 参与贡献

先读 [docs/develop.md](docs/develop.md)：怎么跑起来、代码怎么分层、想改什么动哪个文件。
这里只讲提之前要做什么，以及几条不能破的线。

## 流程

1. **大的改动先开 Issue**：加字段、改计算口径、换算法、动同步与合并。
   修错别字、改文档、明显的 bug 可以直接提 PR。
2. 一次 PR 只做一件事，按 [PR 模板](.github/PULL_REQUEST_TEMPLATE.md) 填。
3. 界面改动贴截图——用示例数据，别用真实病历。

安全问题不要开 Issue，走 [SECURITY.md](SECURITY.md)。

## 环境

| 需要 | 版本 | 用途 |
|---|---|---|
| Node.js | 22（CI 用 22；18 也能跑单元断言） | 验收脚本 |
| Python | 3.x（只用标准库） | `build/build_single.py` |
| npm（可选） | — | ESLint 与 Playwright；应用本身零运行时依赖 |

```bash
node build/run_tests.mjs          # 单元断言，不装依赖、不起浏览器
npm install                       # 可选：装开发依赖
npm run lint                      # ESLint
npx playwright install chromium   # 首次跑冒烟前
npm run smoke                     # 真浏览器：打开 → 录入 → 刷新还在
npm run test:ui                   # 真浏览器：UI 验收（用药页 / 费用 / 服药流水账）
python build/build_single.py      # 改了 app/ 就重建产物
```

## 提交前自检

- [ ] `node build/run_tests.mjs` 全绿
- [ ] 动了视图：`npm run smoke` 与 `npm run test:ui` 全绿
- [ ] 改了 `app/` 就重建了 `index.html`，并一起提交
- [ ] 改了计算口径，同步改了 `build/verify_*.mjs` 里的手算期望值
- [ ] 动了 `schema.js`，在 PR 里说明老数据怎么兼容（`normalize()` 补了什么）
- [ ] 文档里**没有写具体的断言数、脚本数、产物体积** —— 这些数字会漂移（2026-12-11 一次漂了 4 处），
      要看就跑命令看输出。例外：`tests.yml` 的 job 名「断言（861 条）」与分支保护的必需检查绑定，改名要同步改规则集
- [ ] 改动写进了 [CHANGELOG.md](CHANGELOG.md) 的"未发布"段

## 几条不能破的线

1. **隐私红线**。真实档案、真实药名与剂量、口令、API Key、域名一律不进仓库。
   测试夹具用通用药名（甲药 / 乙药、氨氯地平这类通用名），不暗示任何人的用药方案；示例数据用虚构人物。
   药名本身不算敏感（降压/透析常规用药）；CI 门禁拦的是凭据指纹（64 位 hex 哈希、`sk-` Key），无需配置 secret。
2. **三条铁律**（[data-model.md](docs/data-model.md) 第 0 节）：派生量不入库、删除留墓碑、
   每条记录带 `id` 与 `updatedAt`。违反任何一条，合并会悄悄丢数据，而且不报错。
3. **分层是硬的**。`calc.js` 只放纯函数；页面要派生值，从 `calc.js` 取，不在视图里另写公式。
4. **用户数据进 HTML 一律 `esc()`**。这个项目用 `innerHTML` 拼字符串，漏一处就是存储型注入。
5. **零运行时依赖**。不要给应用引入 npm 包；开发工具可以。
6. **医学数值不是代码问题**。目标区间、参考线、提示语，改之前对照具体版本的指南或问医生，
   并在 PR 里写明依据。拿不准就别改——这类值写错了，界面照样正常，使用者却会照着它判断自己有没有危险。
7. **测试不能自我确认**。期望值要手算或来自文献算例，不能从被测实现里取。

## 改了口径，通常还要同步这些

| 改了什么 | 还要动 |
|---|---|
| `calc.js` | `build/verify_*.mjs` 的手算期望值 |
| `schema.js` | `normalize()` 给老数据补字段；说明兼容方式 |
| `metricsData.js` | 文档里的指标数（77 项） |
| `demoData.js` | `node build/make_demo.mjs` 更新 `demo/demo-data.json`（不更新的话 `verify_demo.mjs` 会红） |
| 新增 / 删除 `app/js/*.js` | `build/build_single.py` 里的模块清单（`MODULES` / `PUBLIC`） |

## 风格

- 注释写"为什么"，中文优先；变量名、函数名用英文。
- 文档里的数字（断言数、产物大小）和代码一样会过期，改了顺手更新。
- 提交信息用中文，一句话说清做了什么。

## 许可

提交即表示你同意按 [MIT](LICENSE) 授权你的贡献。

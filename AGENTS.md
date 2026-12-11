# AGENTS.md — 给 AI 的项目说明（开源版 dialysis-log）

> 这份文件是给接手改代码的 AI 看的。人的说明在 `README.md` / `docs/` / `CONTRIBUTING.md`。
> 写在这里的都是**踩过坑或实测确认过**的事实，不要凭印象改。

## 这是什么

透析患者自用健康档案。单文件、零运行时依赖的纯前端应用：

- 源码在 `app/`，构建产物是仓库根的 **`index.html`**。
- 部署出去的是产物，不是源码 —— **改了 `app/` 必须重新构建并把 `index.html` 一起提交**，
  否则 CI 的「产物是否最新」job 会红。
- 构建：`python build/build_single.py`（只用标准库）。写产物时带 `newline="\n"`，产物是纯 LF。

## 命令

| 命令 | 干什么 | 现状 |
|---|---|---|
| `node build/run_tests.mjs`（= `npm test`） | 纯逻辑断言，不需要 `npm install` | 必须全绿 |
| `npm run lint` | ESLint（`js.configs.recommended` + 两条微调） | 需 `npm ci` |
| `npm run smoke` | 真浏览器：打开 → 录入 → 刷新还在 | 必须全绿 |
| `npm run test:ui` | 真浏览器验收脚本（`build/verify_*.js`） | 必须全绿 |
| `python build/build_single.py` | 重新生成 `index.html` | 改 `app/` 后必跑 |

## 红线（不能破）

1. **零个人数据**。仓库是公开的：作者的真实药名、域名、患者 ID 一律不许进来
   —— 包括**测试夹具和注释**（曾经泄漏过一次，在 `build/verify_aimacro.mjs`）。
   CI 有两道门禁：凭据指纹（64 位 hex / `sk-` 长串）、档案 JSON（按内容查 `dialysis-health-archive`）。
2. **`main` 受保护**。只能走：分支 → 推远端 → 开 PR → 四个 job 全绿 → 合并。
   不能直接推、不能强推、不能删 `main`。强推前必须先临时禁用规则集。
3. **新增 `app/js` 文件必须登记** `build/build_single.py` 的 `MODULES` / `PUBLIC`，
   漏登记构建会直接报错退出。
4. **不要把临时文件留在仓库里**。`PLAN.md` 之类内部文档已在 `.gitignore`。

## 已知的坑

- **时区**：所有 UI 脚本把浏览器钉在 `timezoneId: 'Asia/Shanghai'`，但一部分断言是在
  **Node 侧**读时间（`new Date(e.at).getHours()`、`todayStr()`）。CI runner 是 UTC，
  两边差 8 小时。`build/_app_url.js` 最前面已经 `process.env.TZ = 'Asia/Shanghai'` 对齐
  —— **不要删掉那一行**，删了 CI 的 `verify_daily_meds.js` B12 会红。
- **文档里不写具体的断言数、脚本数、产物体积**。这些数字会漂移（2026-12-11 一次漂了 4 处：
  `develop.md` 的 891 KB、README 的"十个"却只列 9 项、`CHANGELOG` 的 158 与 190 自相矛盾）。
  要看实际数字就跑命令看输出；改文档时**不要**再把具体数字写回去。
  唯一例外：`tests.yml` 的 job 名「断言（861 条）」与分支保护的必需检查绑定，改名要同步改规则集。
- **Pages 版功能不完整**：`https://sxf0535.github.io/dialysis-log/` 从仓库根发布，
  而根目录只有 `index.html` → `sw.js` 与 `health.webmanifest` 都 404（无离线、不能安装为应用）。
  经 http 访问还会先弹口令门（`DEFAULT_BASE='/api/data'` 连不到后端）；`file://` 双击打开则直接进应用。
- **`checkJs` 保持 false**。`tsconfig.json` 只是占位，作者评估过：先给 `$` / `$$` / `esc`
  和数据形状补 JSDoc，再逐个修约 240 个推断假阳性。
- **`app/js/views/labs.js` 有一份私有 `lbSheet`**（`components.js` 的注释自曝"历史原因没合并"），
  改抽屉行为要改两处。

## 目录

```
app/js/          34 个文件：schema（结构/归一）→ calc（纯函数）→ store（持久化/合并）→ views/ui（渲染）
build/           验收脚本（verify_*.mjs 纯 Node；smoke.mjs 与 verify_*.js 用 Playwright）
self-host/       可选的自建后端（EdgeOne 云函数 + 定时备份脚本）
demo/            示例数据快照（CI 校验与生成器一致）
docs/            数据模型、术语表、自建与改造指南、截图
```

## 发版

`CHANGELOG.md` 顶部留一个空的「未发布」段，发版时改成 `## [X.Y.Z] - 日期`，
然后 `git tag -a vX.Y.Z` 并推 tag，再在 GitHub 上建 Release。当前最新：`v1.0.0`。

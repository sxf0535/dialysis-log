# 改它：从跑起来到提交

> 给想改代码的人。只想自己用、不改代码的话看 [README](../README.md) 就够了。
>
> 这份文档只讲**这个仓库里的真实文件**，不讲通用前端套路。

---

## 一、先分清两个 `index.html`

仓库里有两个同名文件，改错地方是最常见的第一道坎：

| 路径 | 是什么 | 能直接双击打开吗 |
|---|---|---|
| `index.html`（仓库根） | **构建产物**，`app/` 全部内联成的一个文件，878 KB（899,293 字节） | ✅ 能，`file://` 直接跑 |
| `app/index.html` | **源码入口**，用 `<script type="module">` 引 `app/js/main.js` | ❌ 不能，会白屏 |

**为什么 `app/index.html` 双击白屏**：ES module 在 `file://` 下被浏览器按跨域拦掉，
控制台是这一句：

```
Access to script at 'file:///…/app/js/main.js' from origin 'null'
has been blocked by CORS policy
```

**永远改 `app/` 下的文件，别手改根目录的 `index.html`** —— 下次构建就被覆盖。

---

## 二、跑起来（30 秒）

```bash
cd dialysis-log
python -m http.server 8080
# 打开 http://localhost:8080/app/index.html
```

没有构建步骤、没有 `npm install`。起服务只是为了让 ES module 能加载。

改完 `app/` 里的东西，刷新浏览器就能看到；改完要发布/分发时再构建：

```bash
python build/build_single.py     # → 根目录 index.html（单文件产物）
```

判断产物是否干净（应该没有输出）：

```bash
grep -n "from ['\"]\." index.html
```

**产物必须自包含**：不能有 `import … from`、不能引外部 CDN，否则 `file://` 又打不开。

---

## 三、代码怎么分的层

```
app/js/
├── variant.config.js  变体配置：默认后端地址 / 血压页快捷药名 / AI 示例药名
│                    ← 两版唯一允许整文件不同的模块，其余源码保持同构
├── schema.js        档案的结构、默认值、校验、schema 版本号   ← 纯数据，不碰 DOM
├── calc.js          所有派生量（达标率、Kt/V、URR、趋势…）    ← 纯函数，不读不写存储
├── metricsData.js   77 项化验指标的定义（名称/单位/目标区间/方向）
├── store.js         本机存储 + 云端读写 + 合并 + 墓碑
├── router.js        四个板块与分段的路由（hash）
├── main.js          启动、口令门、顶栏/底栏渲染
├── views/           页面：bp（今日：血压/用药）/ dialysis / labs / me / summary / onboard …
│                    dailyMeds（用药页）/ feeEntry（费用录入共用组件）/ dialysisFee（透析页费用卡）
├── ui/              components.js（组件）、chart.js（图表）
└── ai*.js           AI 相关：aiQuery 问答 / aiReportCheck 校验 / aiFill 补录
                     / aiMacro 宏 / aiMemory 记忆 / askContext 上下文拼装
```

**分层是硬的，不是风格问题**：

- `calc.js` 里全是纯函数 —— 同样的输入永远同样的输出，不碰 `localStorage`、不读 `document`。
  所以 861 条断言能在 Node 里直接跑，不用开浏览器。
- `schema.js` 只管"数据长什么样"，不知道页面。
- `views/*` 负责拼 HTML（这个项目用 `innerHTML` 字符串拼接，没有虚拟 DOM、没有框架依赖）。

想让某个算法可测，就往 `calc.js` 放；想在页面里算东西，先从 `calc.js` 取结果。

---

## 四、想改什么，动哪个文件

| 想改的 | 改这里 | 注意 |
|---|---|---|
| 配色 / 字号 / 圆角 / 深色 | `app/css/tokens.css` | 只有这一处有颜色常量，别在组件里写死色值 |
| 某个页面的排版 | `app/js/views/<页面>.js` | 结构在 `render()` 里拼 |
| 加一项化验指标 | `app/js/metricsData.js` | 照着现有项加一条；`cat` 决定分组，`target`/`dir` 决定趋势图的带子 |
| 改目标区间默认值 | `app/js/metricsData.js` 的 `target` | 用户在「我的」里覆盖的值存 `targets`，优先级更高 |
| 改达标率 / Kt/V / URR 算法 | `app/js/calc.js` | 改完必须同步改 `build/verify_*.mjs` 里的手算期望值 |
| 示例数据 | `app/js/demoData.js` | 固定随机种子，同一个种子永远同一份；改完跑 `node build/make_demo.mjs` 更新快照（不更新的话 `verify_demo.mjs` 会红） |
| 本机存储 / 云端同步 / 合并冲突 | `app/js/store.js` | 合并是并集 + 墓碑 + `updatedAt` 比新旧，改之前先读 `docs/data-model.md` 第 0 节 |
| AI 提问时带哪些数据 | `app/js/askContext.js` | 这里决定"模型能看见什么"，**别把整份档案塞进去** |
| 文案 / 提示语 | 对应的 `views/*.js` | 硬编码在模板字符串里，没有 i18n 层 |

改配色有个坑：`tokens.css` 里的深色是**四层明度**（外框 < 画布 < 控件 < 选中），
改一层要跟着改另外三层，只用 `background` 简写会把颗粒底图重置掉 —— 必须写 `background-color`。

---

## 五、加一个字段，要同步五处

以给「透析场次」加一个 `post.dizzy`（透后是否头晕）为例，最容易漏的是第 3、4 处：

1. **`schema.js` 的 `emptyArchive()`** —— 给出默认值（新档案从这开始）
2. **`schema.js` 的 `normalize()`** —— 老数据没有这个字段时补上，否则页面读到 `undefined`
3. **录入页**（`views/dialysisForm.js`）—— 让用户能填
4. **`demoData.js`** —— 示例数据也要有，否则「载入示例数据」后这个字段永远是空
5. **展示处**（`views/dialysis.js`、`summary.js`）—— 列表、详情、复诊摘要要不要显示

跑一遍 `node build/run_tests.mjs`，`verify_p2cd_calc.mjs` 会检查"派生值不入库"。
**如果这个值能由别的字段算出来，它就不该进 schema** —— 放进 `calc.js` 当纯函数，
页面现算现显示。脉压（`sys − dia`）就是这种，不需要存。

---

## 六、三条不能碰的规则

来自 [data-model.md](data-model.md) 第 0 节，整个数据层都靠这三条成立：

1. **派生量不入库**。达标率、Kt/V、URR、趋势都是算的，存下来就一定会和原始值打架。
2. **删除留墓碑**（`meta.deleted[id]`）。两台设备同步时，"这边删了"必须能和"那边没有"区分开。
3. **每条记录带 `id` 与 `updatedAt`**。合并靠 `updatedAt` 比新旧，没有时间戳的记录只能人工判断。

违反任何一条，合并就会悄悄丢数据 —— 而且不会报错。

---

## 七、提交前

```bash
node build/run_tests.mjs       # 861 条断言，全绿再提
python build/build_single.py   # 改了 app/ 就必须重建产物并一起提交
npm run lint                   # 装了开发依赖的话：ESLint 也得全绿
npm run smoke                  # 动了视图或产物的话：真浏览器跑一遍「打开 → 录入 → 刷新还在」
npm run test:ui                # 动了用药页/费用/透析费用卡/服药流水：十个 UI 验收（190 断言）
node build/make_screenshots.js # 动了界面：重生成 README 六张截图（示例数据）
```

**产物要一起提交**：GitHub Pages / EdgeOne 部署的是仓库里的 `index.html`。
只改 `app/css/*.css` 不重建，线上会一直是上一版的样式 —— 这个坑作者自己踩过。

给外部贡献者的完整流程（环境、自检清单、几条不能破的线）见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

顺手注意：

- 别把真实档案提交上来。`data/`、`_backup/`、`.bp-token` 都不该进仓库。
- 别在代码里写死域名、口令、模型 Key。
- 写注释可以写中文，这个项目本来就是中文优先。

---

## 八、完全不懂透析，能改吗

能。透析只影响**字段含义**，不影响工程结构。改这些不需要医学背景：

- UI / 配色 / 排版 / 图标 / 深色模式
- 图表样式（`ui/chart.js`）
- 存储、备份、同步、导入导出
- 把 77 项指标里的某一项换成别的检验项目（改 `metricsData.js` 即可，形状一样）

需要医学判断的是**目标区间**和**提示语**（比如"透后收缩压低于 90 要提示"）。
拿不准时：保持原值不改，或者去问医生，别凭感觉调 —— 这类默认值写错了，
使用者会照着它判断自己有没有危险。

术语看不懂时查 [glossary.md](glossary.md)，那里标了 5 个"直译就错"的词
（例如"脱水"在这里是 ultrafiltration，不是 dehydration）。

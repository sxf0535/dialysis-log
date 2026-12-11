# 健康档案 · Dialysis Log

[![tests](https://github.com/sxf0535/dialysis-log/actions/workflows/tests.yml/badge.svg)](https://github.com/sxf0535/dialysis-log/actions/workflows/tests.yml)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![single file](https://img.shields.io/badge/单文件-878%20KB-lightgrey)
![deps](https://img.shields.io/badge/运行时依赖-0-lightgrey)

> **A self-hosted record book for hemodialysis patients.** Single HTML file, works offline,
> data stays in your browser. Chinese-first, but the data model is documented in English:
> [docs/data-model.en.md](docs/data-model.en.md) · terminology: [docs/glossary.md](docs/glossary.md).
>
> ⚠️ Not a medical device. Records and arithmetic only — no diagnosis, no treatment advice.

一个给**血液透析患者自己用**的记录工具（程序内显示为「健康档案」）。血压、透析场次、化验、用药、费用，
一个单文件 HTML，双击就能用，数据存在你自己的浏览器里。

它不做健康建议。它做的事只有一件：**把该记的东西记对，把该算的算出来，把该看的画出来。**

**▶ 在线试用**：<https://sxf0535.github.io/dialysis-log/>
打开后点「我的 → 数据与设置 → 示例数据 → 载入示例数据」，会生成一份虚构的三个月档案。
（在线版只是让你看界面；**认真记录时请下载 `index.html` 双击用**，数据存在你自己设备上。）

---

## ⚠️ 先说清楚这是什么，不是什么

| 是 | 不是 |
|---|---|
| 一本记得比纸本更准的记录册 | ❌ 医疗器械（没有任何认证） |
| 一个把 77 项化验、透前透后血压画出趋势的计算器 | ❌ 诊断工具 |
| 一份复诊时能直接给医生看的一页纸 | ❌ 用药建议来源 |
| 一个把数据存在你自己设备上的工具 | ❌ 云端健康服务平台 |

**所有目标值、参考线、提示语都是"参考"，不是医嘱。** 你的医生说什么，就以什么为准。
如果本程序和医生的意见不一致，一定是本程序错了。

---

## 截图

| 首页：录一笔 | 报告：达标率与分级 |
|---|---|
| ![今日首页](docs/screenshots/01-bp-today.png) | ![血压报告](docs/screenshots/02-bp-report.png) |

| 化验趋势（含目标带） | 透析趋势（容量 / 血压 / 超滤率） |
|---|---|
| ![化验趋势](docs/screenshots/03-labs-trend.png) | ![透析趋势](docs/screenshots/04-dialysis-trend.png) |

| 今日 → 用药（日常药胶囊 + 近 7 天流水账） | 费用（原价 / 自费双格） |
|---|---|
| ![用药页](docs/screenshots/05-meds-today.png) | ![费用页](docs/screenshots/06-expense.png) |

> 截图里是**示例数据**（虚构的三个月档案），不是任何真实患者。

---

## 快速开始

### 桌面：双击就行

下载 `index.html`，双击打开。

不需要装任何东西，不需要联网，不要服务器，不要账号。

### 手机：需要一个地址

| 手机 | 能直接打开本地 html 吗 | 怎么办 |
|---|---|---|
| 安卓 | ✅ 可以（用文件管理器选浏览器打开） | 直接传文件 |
| iPhone | ❌ iOS 不允许 | 必须托管到一个 https 地址，再「添加到主屏幕」 |

托管到 GitHub Pages / Vercel / 对象存储都行，纯静态，没有后端。
具体见 [docs/self-host.md](docs/self-host.md) 最后一节。

### 想先看看长什么样

打开后：**我的 → 数据与设置 → 示例数据 → 载入示例数据**。
会生成一份虚构的三个月档案（血压 270 余条、透析 38 场、化验 3 张，另含日常用药流水与带原价的费用），随时可一键清除。

---

## 它记得比通用健康 App 多什么

通用 App 只有"早上/晚上"两个血压槽位。透析患者的实际情况是：

| 这个程序 | 通用 App |
|---|---|
| 血压分**晨起 / 透前 / 透中 / 透后 / 睡前 / 不适 / 其他**（7 类） | 早 / 晚 |
| 每次透析记**透前体重、涨水、干体重、拟脱水、实际脱水、时长、血流速** | 没有 |
| **干体重**独立成一张调整史表（每周可能变，要能回溯）| 一个字段 |
| **调药记录**带依据、复查日期、结论 | 没有（因为普通人药不怎么调）|
| **日常用药**独立一页（不绑血压也不绑透析）：胶囊点选记一次、近 7 天只读流水账 | 没有 |
| 费用记**原价 + 自费**两个金额，医保支付 = 原价 − 自费 只做展示；透析页也能随手记一笔 | 只有一个金额 |
| 透析充分性三件套：Kt/V、URR、**肌酐下降率** | 没有 |
| 77 项化验按真实化验单建库，含目标区间与方向 | 十几个常见项 |

为什么这么设计，见 [docs/data-model.md](docs/data-model.md) —— 那份文档讲的是**每个字段为什么存在**。

---

## 技术上，它是这样的

- **单文件，但不是"糊成一坨"**：`app/` 下 33 个模块分四层（`schema` 纯数据 / `calc` 纯函数 /
  `store` 存储与同步 / `views` 渲染），构建时内联成一个约 878 KB（899,293 字节）的 HTML。产物里没有 `import`、
  没有外部 CDN，所以能 `file://` 双击跑。
- **算出来的东西不入库**：达标率、Kt/V、URR、趋势全是现算，落盘的只有原始记录 ——
  所以不会出现"存的数和算的数打架"。这是 `docs/data-model.md` 开头那三条铁律的由来。
- **861 条断言跑在 Node 里**：不用浏览器、不用 `npm install`，`node build/run_tests.mjs`
  十几秒跑完，CI 每个提交都跑一遍。能这么测，是因为计算层全是纯函数。
  **覆盖的是计算、合并与云函数**（派生量、场景判定、合并、示例数据、引导状态、后端 CORS / 鉴权 / 乐观锁）；
  视图与交互由真浏览器验收覆盖：冒烟（`npm run smoke`：打开 → 录入 → 刷新还在）＋
  十个 UI 验收（`npm run test:ui`：用药页 / 费用双金额 / 费用依赖 / 透析费用卡 / 服药流水账 /
  只记用药 / 抽屉竞态 / 密集图表 / 小修组合 / IDH 入口，190 断言）。
  本机存储失败、Service Worker 仍不在其中 —— 全绿不等于没 bug。
- **多设备合并靠墓碑**：删除记 `meta.deleted[id]`，每条记录带 `updatedAt`，
  两台设备同时改也不会把删掉的东西复活。

想动代码： [docs/develop.md](docs/develop.md)（怎么跑、改哪、怎么验）。

---

## 想用在别的情况

这套骨架不是透析专用的。剥掉术语，它记录的是这个形态：**长期指标 + 周期性干预 +
干预前后成对测量 + 化验 + 药物调整史 + 目标区间**。透析是其中最难装的一种，
往下兼容简单场景基本是减法。

改造量大致分四档：

| 档 | 改什么 | 对应的人群 |
|---|---|---|
| 换指标库 | `metricsData.js` | 慢性肾病非透析期、痛风、甲状腺、骨密度、肿瘤标志物随访 |
| 换测量场景 | 血压的 `ctx` 枚举 | 家庭血压监测、糖尿病血糖、心衰每日体重、妊娠高血压 |
| 换场次语义 | `sessions` → 周期 / 发作 | 腹膜透析、化疗、放疗、精神科量表、癫痫发作日志 |
| 换算法 | `calc.js` 的派生量 | 抗凝 TTR、移植后药物浓度、哮喘 PEF 变异率 |

完整清单、每档要动哪几个文件、以及抗凝与化疗两个示例：[docs/adapt.md](docs/adapt.md)。

**可以让 AI 帮着改**，但两条必须自己盯：改完**跑一遍测试**（它不会主动跑），
以及**核对目标区间和换算系数**（这类值写错了，界面照样显示正常）。

---

## 数据存在哪

| 模式 | 数据在哪 | 怎么备份 |
|---|---|---|
| **本机（默认）** | 你这台设备的浏览器里 | 我的 → 导出备份（JSON）|
| 云端（可选，需自建）| 你自己的服务器 | 导出 + 服务端备份 |

**本机模式的实话**：清浏览器数据、换手机、卸载 App，数据就没了。
程序会在「我的 · 数据与设置」显示上次导出时间，但**它没法替你自动备份** ——
网页在后台会被系统冻结，定时任务这件事浏览器做不了。

所以请**定期导出**，自己存网盘或发给自己。导入会整份替换，不会合并。

---

## 可选功能

### AI 解读（不配也能用）

程序可以调用任意兼容 OpenAI 协议的模型（DeepSeek、通义、本地 Ollama 等），
把当天的数字写成一段话。

**默认不配置，也就不会调用任何模型。** 要启用：我的 → 数据与设置 → AI 接入，
填 API 地址、Key、模型名，点「测试连接」。

Key 只存在你这台设备的浏览器里，**不进档案、不随同步、不进导出备份**；落盘时用你设的口令加密
（不填口令则只在本次打开期间有效）。AI 长期记忆与快捷口令同样只留在这台设备上，换设备要重新写。

不配 AI 的降级路径：程序本身就有规则版解读（"当日达标率 28.6%，5/7 次偏高"），
不依赖任何模型。

---

## 文档

| 文件 | 内容 |
|---|---|
| [docs/data-model.md](docs/data-model.md) | **核心**：每个字段为什么存在，三类派生量，三条铁律 |
| [docs/develop.md](docs/develop.md) | **改代码的入口**：怎么跑起来、分层、想改什么动哪个文件、提交前自检 |
| [docs/glossary.md](docs/glossary.md) | 中英术语表（含 5 个"直译就错"的词）|
| [docs/data-model.en.md](docs/data-model.en.md) | 英文版数据模型（同结构，供非中文开发者）|
| [docs/adapt.md](docs/adapt.md) | 想用到别的病 / 别的人群：哪些能直接用、四档改造、两个完整示例 |
| [docs/self-host.md](docs/self-host.md) | 自建云端同步的完整步骤与风险 |
| [SECURITY.md](SECURITY.md) | 怎么私下报安全漏洞、什么算漏洞、自建后端必须做的事、已知的历史泄露 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 参与贡献：环境、提交前自检、几条不能破的线 |
| [CHANGELOG.md](CHANGELOG.md) | 改动记录 |

想改这套东西做自己的版本：**先读 [develop.md](docs/develop.md)**（工程结构、改哪、怎么验），
再读 [data-model.md](docs/data-model.md)（字段名可以改，那里面讲的"为什么"不能丢）。

---

## 开发

```bash
# 本地跑源码。注意 app/index.html 双击会白屏 —— ES module 在 file:// 下被 CORS 拦掉
python -m http.server 8080
# → 打开 http://localhost:8080/app/index.html

# 构建单文件（把 app/ 内联成仓库根的 index.html，产物才是能双击的那个）
python build/build_single.py

# 验收（全部纯逻辑断言，不用浏览器、不连网）
node build/run_tests.mjs
# → 19 个脚本、861 条断言、0 失败

# 也可以单个跑，出错时定位更快
node build/verify_local_mode.mjs    # 本机模式下不发任何网络请求
node build/verify_onboard.mjs       # 首次引导的完成状态判定
node build/verify_demo.mjs          # 示例数据的数值量级是否像真的
node build/verify_calc.mjs          # 派生计算与手算逐项比对
node build/verify_merge.mjs         # 两设备同时改同一份档案时的合并
node build/verify_cloud_data.mjs   # 云函数：CORS / 鉴权 / health_put 并发（Blob 用内存替身，不联网）
node build/verify_ai_privacy.mjs   # AI Key 加密、记忆不随档案走、清空本机连凭据一起清

# 开发期工具（可选）：要先 npm install 装开发依赖；应用本身仍然零运行时依赖
npm run lint                       # ESLint：未定义变量、死代码
npm run smoke                      # 真浏览器冒烟（首次要 npx playwright install chromium）
npm run test:ui                    # 六个 UI 验收：用药页 / 费用 / 透析费用卡 / 服药流水账（同上需浏览器）

# 重新生成示例数据快照（demo/demo-data.json）；加 --today 2026-12-10 可固定基准日
# 改了 app/js/demoData.js 却不更新快照，verify_demo.mjs 会红
node build/make_demo.mjs

# 重新生成 README 六张截图（示例数据、420 宽整页）；改了界面就跑一次
node build/make_screenshots.js
```

源码结构：

```
app/js/           33 个模块、约 1.52 万行
  ├── *.js        数据层：schema / calc / store / metricsData / bpReview …
  ├── views/      页面：今日（血压/用药）/ 透析 / 化验 / 我的 / 引导；费用录入共用组件 feeEntry
  └── ui/         组件与图表
build/            构建与验收脚本（verify_*.mjs 零依赖，只用 Node 内置模块；smoke 与六个 UI 验收用 Playwright）
self-host/         可选后端与定时脚本（云函数 + 备份/日报）—— 见下方说明
demo/             示例数据快照
docs/             文档与截图
package.json      开发期工具（ESLint / Playwright）的依赖声明，不参与构建与部署
edgeone.json      静态部署配置（显式跳过 npm install 与构建命令）
index.html        构建产物（单文件，可直接分发）
```

**后端不绑定平台**：整个后端只有一个入口 `/api/data` —— `GET` 读整份存档，
`POST { action:'health_put', archive, baseSavedAt }` 写整份（乐观锁），
口令放在 `X-BP-Token` 头里（跨域部署才退回 `?token=`，且要服务端开 `ALLOW_QUERY_TOKEN`）。想换成 Vercel / Supabase / 自己的 VPS，
在那边实现这三个动作就行；现成代码只有 EdgeOne 版，鉴权那段要自己写
（契约见 [docs/self-host.md](docs/self-host.md) 第六节）。

**`self-host/cloud-functions/` 为什么不在根目录**：EdgeOne 会把根目录的
`cloud-functions/` 自动识别成函数目录并部署。一旦部署，`/api/data` 会返回 JSON，
前端启动时探测到"有后端"就会弹出输口令的门 —— 纯静态部署因此变成打不开的页面。
要用云端同步，按 [docs/self-host.md](docs/self-host.md) 把它复制到根目录。

**`self-host/每日备份.js` / `生成日报.js`**：不想动云函数、只想在自己电脑上定时跑的人用这两个。
它们通过 HTTP 拉云端存档、落成本地快照，日报还会先算出 `facts` 再交给 AI 写话
（数字由脚本保证，AI 只负责措辞）。两个脚本都没有默认域名，跑之前必须给
`HA_HOST` 和 `BP_TOKEN`，见 [docs/self-host.md](docs/self-host.md) 第七节。

**改了 `app/js/` 里的东西，记得重新跑 `build_single.py`** —— `index.html` 是产物不是源码。

---

## 免责声明

```
本程序不是医疗器械，未经过任何药监部门审批或认证。
它只做记录、计算与可视化，不提供诊断、治疗建议或用药指导。
所有目标值、参考线、趋势判断均为通用参考，可能与你的实际情况不符。

使用本程序不构成医患关系。任何医疗决策请咨询你的主治医生。
因使用本程序产生的任何后果，作者不承担责任。

你的数据存在你自己的设备上，作者无法访问、也无法帮你恢复。
请自行定期导出备份。
```

## License

MIT，见 [LICENSE](LICENSE)。

## 第三方与许可

- **字体**：[Geist](https://github.com/vercel/geist-font) 与 Geist Mono（Vercel 出品），SIL Open Font License 1.1。
  仓库里是按用到的字形裁过的子集（`app/assets/fonts/*.subset.woff2`），构建时以 base64 内联进 `index.html`；
  许可全文见 [app/assets/fonts/LICENSE-OFL.txt](app/assets/fonts/LICENSE-OFL.txt)，单文件产物里也带着同一份文本。
- 开发期工具（ESLint、Playwright）不进入产物，各自按其许可使用。

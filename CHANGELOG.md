# 改动记录

版本号用 git tag 标记（`vX.Y.Z`），发版时把「未发布」段改成版本号与日期。
分类沿用 Keep a Changelog 的写法：Added / Changed / Fixed / Security / Removed。

## 未发布

### Added

- **统一用药清单编辑器**：抽出可复用的 `app/js/ui/medManager.js`（按 `scope` 给任意 `meds[]`
  子集提供「改/停用/删除/新增」），`日常（other）`、`透析（dialysis）`、`血压（daily）` 三处用药页共用一套。

### Changed

- **血压 / 透析用药并入可管理清单**：原先写死在代码里的医嘱默认降压药（`variant.config.js` 的
  `MED_NAMES`）与透析预设（`MED_PRESETS`）不再是只读。首次进入对应页面时，它们作为普通条目一次性
  种子进 `meds[]`（一次性 `prefs` 标记守护 + 尊重删除墓碑，**删了不复活**），之后可改剂量、停用或删除。
  仅视图层种子，不进 `store.init`，不污染纯逻辑测试。
- **透析「修改」抽屉的快捷药签跟随可管理清单**：`dialysisForm.js` 的新增 `dialMedMenu()` 以 `meds[]`
  里 `scope=dialysis` 的条目为准（还没种子时回退 `MED_PRESETS`）。在快录页 ⚙ 里新增/改名的透析药，
  现在也能在编辑本场时一键加入。

### Fixed

- **血压页不再串显透析药名**：`medCustomList()` 历史候选此前只排除 `scope=other`，会把出现过在
  服药事件/自定义名里的透析药名漏进降压 chips；现同时排除 `scope=dialysis`。
- **透析已结束态 / 历史日期也有「⚙ 管理」入口**：管理按钮原只在「未结束」分支，今天下机后或翻看
  历史日期时没有入口；现两分支都有。

### Removed

- **下线 AI 日报/解读功能**：生成源头（定时任务）早已停、全站无代码再调用，只剩一条读路径。
  按整条流水线清掉：`app/js/aiReportCheck.js`、血压页复盘卡的 AI 解读块、`store.getAiReport`、
  自建脚本 `self-host/生成日报.js`，以及验收 `verify_aireport_check.mjs`。
  注：`ask.js` 的「AI 帮你记录/问答」是另一功能，保留未动。
- **`data.js` 接口面从四个收缩到两个**：删掉 `GET ?ai_report=` 与 `POST { action:'ai_report_put' }`
  两个端点及 `AI_REPORT_*` 常量。保留 `?health=1` 读取与 `health_put` 写入。

### Changed

- **邮件备份附件格式 `v1` → `v2`**：档案正文顶层摊开（`kind`/`schema`/各数组在根上），
  本身就是一份「从文件导入」能直接吃的档案，不再需要人工抠 `archive` 字段；改紧凑 JSON（省体积）。
  附件不再包含 AI 解读；邮件正文相应改写，删去「载入 archive 字段」「附件含全部 AI 解读可独立恢复」等说法。
- Service Worker 不再缓存带 `ai_report` 查询参数的请求（该参数已不存在）。

### Fixed

- UI 验收脚本时区：`build/_app_url.js` 把 Node 侧时区对齐到页面钉住的 `Asia/Shanghai`，
  修掉 CI（UTC runner）上 `verify_daily_meds.js` 的 B12 假失败。

## [1.0.0] - 2026-12-11

### Added

- 「今日 → 用药」页（`views/dailyMeds.js`）：不绑血压也不绑透析的日常药（`meds.scope='other'`），
  胶囊点选 +「记录用药（N 种）」、管理抽屉（改 / 停用 / 删除走墓碑）、近 7 天只读流水账（点行跳到那天）；
  服药事件带 `kind:'daily'` 标记，血压页候选与文案据此解绑
- 费用双金额：原价（医保前总费用，可空）+ 自费（必填）共用键盘双格；医保支付 = 原价 − 自费 只做展示；
  录入抽成共用组件 `views/feeEntry.js`，费用页与透析页费用卡（`views/dialysisFee.js`）共用一份规则
- 一级板块「血压」改名「今日」（路由 id 不动，老书签不断），分段加「用药」
- AI：`fill_expense` 支持原价参数与校验；费用查询统计原价 / 医保覆盖率；AI 落库带原价
- 真浏览器 UI 验收（`npm run test:ui`）：用药页 / 费用双金额 / 费用依赖 /
  透析费用卡 / 服药流水账 / 只记用药 / 抽屉竞态 / 密集图表 / 小修组合 / IDH 入口；
  `build/_app_url.js` 带产物新鲜度防呆
- 示例数据展示新功能：scope=other 日常药两种 + 近 7 天服药流水 + 带原价的透析费；
  README 截图增补（`build/make_screenshots.js` 可重生成）
- `SECURITY.md`：怎么私下报漏洞、什么算漏洞、自建后端必须做的事、已知的历史泄露与未修项
- `CONTRIBUTING.md`：环境、提交前自检、几条不能破的线
- `CHANGELOG.md`：本文件
- 字体许可文本 `app/assets/fonts/LICENSE-OFL.txt`（Geist / Geist Mono，SIL OFL 1.1）；
  单文件产物里也带同一份文本（OFL 第 2 条要求每份拷贝都带着版权声明与许可）
- `.gitignore` 补上验收脚本的临时目录、基线快照与常见导出格式（`*.csv` / `*.xlsx` / `*.zip`）
- 示例数据快照与生成器的一致性纳入验收：`verify_demo.mjs` 按快照里记的基准日（`_today`）重新生成并逐字段比对；
  `make_demo.mjs` 支持 `--today` 固定基准日；快照已按原基准日重新生成

- 「立即同步」按钮（云端模式 · 备份与云端恢复）与 `store.syncNow()`：自动链路只在「有改动」或「打开页面」时跑，
  云端为空（刚部署 / 云端那份被删）时本机数据不会自动上云 —— 现在点一下就推，冲突时照样自动合并再推

### Changed

- 变体配置抽成 `app/js/variant.config.js`：默认后端地址、血压页快捷药名、AI 提示词与占位文案里的示例药名
  都搬到这里。它是两版唯一允许整文件不同的模块，其余源码保持同构（同步时按整文件处理）；
  `build_single.py` 的 MODULES / PUBLIC 已登记，漏登记会被构建的防呆检查直接拦下
- `data.js` 文件头改写：只描述当前真实存在的四个接口（`?health=1` / `?ai_report=` / `health_put` / `ai_report_put`）

### Removed

- `self-host/cloud-functions/api/data.js` 删掉约 1100 行死代码：内联的 `bp-analyze`（约 860 行）、
  旧站的 `data/bp.json` / `data/med.json` / `data/labs.json` 三个 key、
  `add` / `del` / `replace` / `report` / `backup` / `labs_put` 六个写动作，
  以及 `?report=` / `?reports` / `?labs` 三个读分支。
  前端与两个定时脚本只用 `?health=1` / `?ai_report=` / `health_put` / `ai_report_put`，
  删掉后接口面只剩这四个（`verify_cloud_data.mjs` 全过）

### Fixed

- 撤销删除服药事件补打新时间戳（与撤销血压同构）：删除已上云而撤销推送失败时，
  下次合并不再把刚恢复的记录按旧墓碑再删一次（两版同修，回归见 verify_merge / verify_backport）
- 血压日复盘：当天有记录但全无效（高压/低压空）时不再抛 TypeError，
  也不再在 0===0 时谎报"各次读数都在目标范围内"，改为明说"有记录但都无效"
- 抽屉 240ms 延迟隐藏到期复核"仍是关着的"：关旧抽屉立即开新抽屉（化验明细→修改本批、
  透析日历→修改）不再把新抽屉的遮罩/本体藏掉（verify_sheet_race）
- 密集图表（>120 点不画 dot）就近取点改读 svg 上的 x 坐标表：
  点图表任意位置不再恒读最旧一点（verify_chart_dense）
- 复诊摘要用药调整行去掉双重转义（& < > 不再显示成实体）
- 导入文件选择后复位 fileInput：同一文件选两次都能触发导入确认
- 点排班格写入时长前过 LIMITS.hours 校验（与 pfSave 同口径，不再绕过）
- 透析页 medsGiven 含 null 元素不再整页崩溃（? 占位）
  （以上四条与自用版同修，verify_small_fixes 8 断言）
- 血压/服药连删共用一个 toast 时撤销不再丢：pendingUndo 累积栈，撤销一次恢复全部
- 血压编辑与服药编辑不收未来时间（与费用页/AI 同口径，+60s 容差）
- LIMITS.hours 下限 0.5 → 0.25，与 hoursOf 的时刻差接受口径一致：
  15–29 分钟的场次不再"打开修改就恒报越界"
- aiMemSet 改按码点截断（与 aiMemAdd 同口径，不切半个 emoji）
  （以上四条与自用版同修，verify_small_fixes 增至 12 断言、verify_aimem +1）
- 投影兜底分钟改 Date 自然进位：≥12 个无时刻透中点不再产非法时间戳被静默跳过
- 缺超滤量时 Kt/V 明说"按 0 估算、可能偏低"，不再把估算值当实测值一声不吭
- 合并后 expenses 按日期倒序（与 upsertExpense 同口径），「最近记录」slice 取对
- 损坏档案备份失败时启动提示改口（不再谎报"原文已另存"），并 console.error 留痕
- 口令门加飞行中锁：连点/回车不再并发两次 cloudPullMerge
- self-host：SMTP 报错回显掩掉收件地址；RCPT 被拒不再回显地址；
  每日备份限流注释同步 AUTH_MAX_FAIL=100；data.js 去掉不存在的"根目录正本"引用
- build_single：MODULES 与 app/js 实际文件核对（sw.js 除外），漏登记直接报错退出
  （以上与自用版同修，verify_calc +2、verify_merge +1）
- 达标边界统一为 ≤：血压恰好等于目标上限算达标，与化验页 judge 同口径
  （原血压页严格 <、化验页 <=，同一条记录两页判定不一致；verify_calc 边界断言同步）
- IDH 症状记录入口：透析日详情加「记症状」（头晕/恶心/出冷汗/抽筋/心慌/视物模糊
  多选 + 时刻），写入场次 events type:'idh'，与 sessionIdh / dialysisSeries 消费口径一致；
  症状行可删除。趋势页「症状只在事件里记过才算」从此有数据来源（verify_idh_entry 7 断言）
- 跨零点透析：血压窗口注册到开始与结束两天，次日凌晨血压能判透中/透后（不再漏判 IDH）；
  dialysisSeries 按真实时间窗把凌晨血压归到所属场次（不再落到第二天）
- 今日状态 / 复诊摘要的达标率走医嘱/年龄档目标（bpTarget），不再恒用 140/90
- 透析趋势「整块隐藏」分支修复：块 id 映射去掉 Chart 后缀（原来永远找不到块）
- Service Worker：带 health/token/ai_report 查询参数的请求一律不缓存
  （自定义后端地址不含 /api/ 时不再命中旧缓存死循环）
- 服务端备份 stamp 带毫秒：同秒两写不再覆盖同一份备份（health 与 labs 两处）
  （以上与自用版同修，verify_calc +5）
- 血压页投影行「透析」跳转不再是死事件：dialysis.js 注册 ha:openSession 监听，
  跳转更新 sessionUI.date 并重绘（原来停在别的日期会渲染错场次）
- 结束透析后快捷键盘不再写进只读的干体重格：quickCurKey 按可用格回退
  （q.slot 残留 'dw' 时按键看似失灵）；自用版顺删 dailyMeds 死变量 endedMeds
  （verify_small_fixes 12→15；README/截图/断言数终 sync）
- 自检同步批：labs 用药方案补 scope=other 的「其他药」chip/列表标签/提示
  （原来在化验页编辑其他药会被误存成 daily，从用药页消失）；
  镜像到自用版：dailyMeds 三处码点截断、AI 记录 src:'ai' 溯源（ask 三处 + 血压页「AI 记的」徽章）、
  数据页 syncLine 同步状态行 + 存储失败常驻警告 + 损坏原文导出按钮；
  清理自用版死代码（chart clamp/dayDiff、polish dayDiff/esc、summary metricOf/toast、
  bp durText、calc first、main TITLES）
- 合并基线快照改在**推送前**取：推送飞行期间的编辑不再被标成共同祖先，
  补推失败时云端旧值不会覆盖本地新编辑（`cloudPullMerge` 拉取期间有编辑 likewise 等推送成功再立基线）
- `init()` 的 `clearBase()` 挪到读 META 之后：无本机档案时主题 / 字号等已存偏好不再被覆盖
- 「清空本机」连 `.corrupt` 损坏副本与旧迁移键（`ha_bp_meds` / `ha_lab_favs`）一起清：
  送修 / 转让场景不再残留整份明文病历，自定义药名也不会被 normalize 捡回
- 墓碑不再按 120 天清理：超期未同步的设备（或旧备份）会让已删记录复活
- 时长统一走 `hoursOf`：超滤率、Kt/V、昨日回顾、AI 上下文原先有 6 处直读库里存的时长
- 缺尿素配对时不再误报"那场没有时长 / 没有透析记录"
- 化验页的透前血压目标与血压页统一（医嘱 → 年龄档 → 默认 140/90）
- 漏透场次不再被算成"实际透析日"
- `build_single.py`：帮助文本改回"默认 index.html"；`--embed-data` 必须显式给 `--out`，
  且不能指向 `index.html`（那是已提交进仓库的公开产物）

### Security

- CI 敏感内容门禁去字面量：改为通用凭据指纹扫描（64 位 hex 哈希 + `sk-` 长串），不依赖 secrets。
  旧门禁把口令哈希写在公开 workflow 里、又排除自身所在目录，永远查不到自己。
  药名不在拦截范围：降压/透析用药是常规药名，不是个人秘密
- `SECURITY.md` 如实记录泄漏窗口（12-10 ~ 12-11）与处置时间线：仓库已私有化、
  将新建干净历史仓库、生产口令按已泄漏处置须轮换

- 没带口令的请求不再读存储：`?token=` 缺失时直接 401，提到限流闸门（`authGate`，要读一次 Blob）之前。
  扫描器的无口令洪泛原本每个请求都会白读一次存储；语义不变 —— 带了口令的请求照样先判锁再验口令
- `.gitignore` 补上常见命名的导出档案（`*导出*.json` / `*备份*.json` / `health-*.json`），
  CI 新增「档案 JSON 门禁」：按内容查已跟踪的 `.json` 里有没有 `dialysis-health-archive` / `health-archive-backup/v1`，
  命名再怪也拦得住（`demo/demo-data.json` 是唯一例外）

## 2026-12-10

仓库公开的第一天，20 次提交都在这一天。

### 首次公开

- 本机模式：血压、透析、化验、用药、费用记录；不配后端就是纯本机，不发任何网络请求
- 首次使用引导、示例数据（生成器 + 快照）
- 可选云端同步：EdgeOne 云函数；合并规则是并集 + 墓碑 + 记录级时间戳
- 文档：README、数据模型（中英）、开发说明、术语表、自建指南、改造指南
- CI：单元断言 + 产物一致性；issue / PR 模板；LICENSE

### 修复与加固（代码审查后，同日）

- **凭据**：删除备份脚本里的口令哈希；AI Key 改为口令加密落盘；AI 记忆与快捷口令不再随档案上云与导出；
  "清空本机"连凭据一起清
- **后端**：CORS 默认关闭；口令比对改常量时间；`?token=` 默认关闭；请求体上限前置检查；
  过期失败计数清理；备份邮件附件上限且不回显收件人
- **数据安全**："清空本机"不再覆盖云端；`profile / targets / prefs` 改三路合并；多标签页协调；导入加校验与确认
- **正确性**：两处漏转义；指标库去重；`num()` 的解析陷阱；进行中透析误判透后；医嘱目标下提示自相矛盾；
  删除当天场次后数字键盘崩溃；月度完成率超过 100%
- **工程**：ESLint；真浏览器冒烟测试；云函数测试；恒真断言清理

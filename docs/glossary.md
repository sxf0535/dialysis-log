# 术语表（中英对照）

> 做英文版或让 AI 翻译时，**先看这张表**。
> 里面有五个词直译就是错的 —— 翻错之后读的人会得到相反的意思，比不翻更糟。

---

## 一、五个会翻错的词（先看这个）

### 1. 脱水 → **不是** dehydration

| | |
|---|---|
| 中文 | 脱水（本项目语境） |
| 正确英文 | **ultrafiltration volume (UF volume)** / fluid removed |
| 错误英文 | ~~dehydration~~ |

医学上的 dehydration 是"脱水症"（身体缺水，是病理状态）。
透析语境里的"脱水"是**机器从血液里滤出多少液体**，是一个治疗参数，单位 mL。

「脱水 1600 mL」= `UF volume 1600 mL`。翻成 `dehydration 1600 mL`，读的人会以为患者在脱水 ——
**意思正好反了**。

### 2. 涨水 → **不是** weight gain

| | |
|---|---|
| 中文 | 涨水 |
| 正确英文 | **interdialytic weight gain (IDWG)** |
| 错误英文 | ~~weight gain~~ / ~~water gain~~ |

"weight gain" 在英文里是泛指的体重增加（长胖）。这里的"涨水"特指**两次透析之间**体内累积的水，
是透析充分性和依从性的核心指标。

必须带 `interdialytic` 这个限定词，否则失去全部临床含义。

### 3. 干体重 → **不是** dry weight 的字面意思

| | |
|---|---|
| 中文 | 干体重 |
| 正确英文 | **dry weight** / target weight（英文文献两者都用） |
| 注意 | 它**不是**"体重"，是"透析后应该达到的目标体重" |

"干"指的是"没有多余水分"，不是"干燥"。它是医生设定的**目标值**，每周可能调整。
所以本项目存成一张调整史表，而不是一个字段（见 `data-model.md` 第 4 节）。

### 4. 透前 / 透后 → pre-dialysis / post-dialysis

| | |
|---|---|
| 中文 | 透前 / 透后 |
| 正确英文 | **pre-dialysis / post-dialysis**（口语 pre / post） |
| 错误英文 | ~~before dialysis~~（能用但不专业）/ ~~pre-HD~~（缩写仅限内部） |

**这两个不是"时间点"，是"生理状态"**：透前是涨水到顶点，透后是脱完水。
血压、体重、尿素在这个两点的值反映完全不同的事，不能平均。

### 5. 肌酐下降率 → **不是** creatinine clearance

| | |
|---|---|
| 中文 | 肌酐下降率 |
| 正确英文 | **creatinine reduction rate** |
| 错误英文 | ~~creatinine clearance~~ / ~~CrCl~~ |

肌酐**清除率**（CrCl）需要 24 小时尿量 + 尿肌酐，或 Cockcroft-Gault 公式。
本项目只有透前/透后配对的两个肌酐值，算的是**下降幅度**，口径与 URR 相同。

这两个概念在中文里只差一个字，在临床上完全是两件事。

---

## 二、透析相关

| 中文 | 英文 | 说明 |
|---|---|---|
| 血液透析 | hemodialysis (HD) | 常规透析，每周 2–3 次 |
| 血液透析滤过 | hemodiafiltration (HDF) | 加做对流清除大分子，常每周一次 |
| 血液灌流 | hemoperfusion (HP) | 用吸附柱清除蛋白结合毒素，可与 HD 串联 |
| 透析器 | dialyzer | 一次性耗材，型号如 FX80 |
| 血流速 | blood flow rate (Qb) | mL/min，常 200–300 |
| 透析液流速 | dialysate flow rate (Qd) | mL/min，常 500 |
| 透析液配方 | dialysate composition | 含钠/钾/钙/碳酸氢根/温度 |
| 抗凝 | anticoagulation | 常用低分子肝素 |
| 血管通路 | vascular access | 内瘘 AVF / 导管 CVC / 人工血管 AVG |
| 内瘘 | arteriovenous fistula (AVF) | |
| 上机 / 下机 | start / end of session | 本项目用 `startAt` / `endAt` |
| 漏透 | missed session | 该做没做，计入日历但不参与派生计算 |
| 提前下机 | early termination (`partial`) | 没做满预定时长 |
| 残余尿 | residual urine | 24h 尿量 mL，影响脱水上限 |
| 透析龄 | dialysis vintage | 从开始透析至今 |

## 三、充分性

| 中文 | 英文 | 说明 |
|---|---|---|
| 尿素下降率 | urea reduction ratio (URR) | `(BUN前−BUN后)/BUN前×100`，参考 ≥65% |
| spKt/V | single-pool Kt/V | 标准化透析剂量，参考 ≥1.2；机器值优先，无则 Daugirdas 二代估算 |
| Daugirdas 二代公式 | Daugirdas II equation | `−ln(R−0.008t) + (4−3.5R)×UF/W` |
| 透前 / 透后尿素氮 | pre / post BUN | 注意：中国化验单常写"尿素"（mmol/L），实为尿素氮口径 |

## 四、化验与指标

| 中文 | 英文 | 说明 |
|---|---|---|
| 血红蛋白 | hemoglobin (Hb) | 透析患者目标 110–130 g/L |
| 血磷 | serum phosphorus (P) | 目标 0.87–1.45 mmol/L，HD 患者普遍偏高 |
| 血钙 | serum calcium (Ca) | 目标 2.2–2.55 mmol/L |
| 校正钙 | corrected calcium | 白蛋白低时按 `Ca + 0.02×(40−alb)` 校正 |
| 钙磷乘积 | calcium-phosphorus product | 单位 mg²/dL²，参考 <55 |
| 全段甲状旁腺激素 | intact PTH (iPTH) | 目标 130–300 pg/mL（CKD-MBD 指南区间随分期变） |
| 铁蛋白 | ferritin | 目标 100–500 μg/L |
| 转铁蛋白饱和度 | transferrin saturation (TSAT) | 目标 20–45% |
| C 反应蛋白 | C-reactive protein (CRP) | 炎症指标，透析患者常轻度升高 |
| 碳酸氢根 | bicarbonate (HCO₃⁻ / TCO₂) | 透析充分性的一部分 |
| 促红素 | erythropoiesis-stimulating agent (ESA) | 如重组人促红素 |
| CKD-MBD | chronic kidney disease–mineral and bone disorder | 钙磷代谢紊乱，透析患者几乎都有 |

## 五、产品与界面用词

| 中文 | 英文 | 说明 |
|---|---|---|
| 档案 | archive | 整份数据的根对象 |
| 记录 | record | 数组里的一条 |
| 场次 | session | 一次透析 |
| 场景 | context (`ctx`) | 血压的测量情境：晨起/透前/透中/透后/睡前/不适/其他 |
| 靶值 / 目标 | target | 判定达标的上下限 |
| 达标率 | on-target rate | 达标次数 / 总次数 |
| 派生指标 | derived metric | 现算不入库，见 `data-model.md` 第 12 节 |
| 墓碑 | tombstone (`meta.deleted`) | 删除标记，多端同步用 |
| 复诊摘要 | visit summary | 带去给医生看的一页纸 |
| 干体重调整 | dry weight adjustment | |
| 调药记录 | medication change log | 含依据/复查/结论 |
| 日常用药 | everyday meds (`scope:'other'`) | 不绑血压也不绑透析，在「今日 → 用药」页按次记录 |
| 用药流水账 | medication ledger | 近 7 天只读清单，点行跳到那天改 |
| 原价 / 自费 | pre-insurance total / out-of-pocket | 费用两个金额；医保支付 = 原价 − 自费，只做展示不落库 |
| 边界声明 | scope disclaimer | "不是医疗器械"那段 |

---

## 六、翻译时的三条原则

1. **领域词查这张表，别让 AI 自己选**。AI 没有透析语境，`脱水` 十次有九次会翻成 dehydration。
2. **单位跟着走，别换算**。中国化验单是 mmol/L，英文文献常是 mg/dL。示例数据全用 mmol/L，
   翻译时保持原单位，不要"顺手"换成 mg/dL —— 换算错了没人看得出来。
3. **代码注释不翻**。注释是维护者的思考记录（"当初为什么这么写"），翻成英文会失去提醒作用。
   要翻的是 README、这份术语表、`data-model.md`。

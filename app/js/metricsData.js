/* 初版由 build/extract_metrics.py 从旧站 metrics.js 一次性迁移生成。
   ★ 2026-12-08：之后新增的派生指标（如 creadrop）直接在此维护 ——
     生成脚本读的是旧站快照，再跑会丢失这些新增项。 */
export const METRICS = [
 {
  "id": "wbc",
  "name": "白细胞计数",
  "en": "WBC",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   3.5,
   9.5
  ],
  "ref": [
   3.5,
   9.5
  ],
  "dir": "both"
 },
 {
  "id": "neut_n",
  "name": "中性粒细胞绝对值",
  "en": "NEUT",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   1.8,
   6.3
  ],
  "ref": [
   1.8,
   6.3
  ],
  "dir": "both",
  "desc": "绝对值比百分比更能反映感染与用药影响"
 },
 {
  "id": "lymph_n",
  "name": "淋巴细胞绝对值",
  "en": "LYMPH",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   1.1,
   3.2
  ],
  "ref": [
   1.1,
   3.2
  ],
  "dir": "both"
 },
 {
  "id": "mono_n",
  "name": "单核细胞绝对值",
  "en": "MONO",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   0.1,
   0.6
  ],
  "ref": [
   0.1,
   0.6
  ],
  "dir": "both"
 },
 {
  "id": "eo_n",
  "name": "嗜酸性粒细胞绝对值",
  "en": "EO",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   0.02,
   0.52
  ],
  "ref": [
   0.02,
   0.52
  ],
  "dir": "both"
 },
 {
  "id": "baso_n",
  "name": "嗜碱性粒细胞绝对值",
  "en": "BASO",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   0.0,
   0.06
  ],
  "ref": [
   0.0,
   0.06
  ],
  "dir": "both"
 },
 {
  "id": "neut_p",
  "name": "中性粒细胞百分比",
  "en": "NEUT%",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   40.0,
   75.0
  ],
  "ref": [
   40.0,
   75.0
  ],
  "dir": "both"
 },
 {
  "id": "lymph_p",
  "name": "淋巴细胞百分比",
  "en": "LYMPH%",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   20.0,
   50.0
  ],
  "ref": [
   20.0,
   50.0
  ],
  "dir": "both"
 },
 {
  "id": "mono_p",
  "name": "单核细胞百分比",
  "en": "MONO%",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   3.0,
   10.0
  ],
  "ref": [
   3.0,
   10.0
  ],
  "dir": "both"
 },
 {
  "id": "eo_p",
  "name": "嗜酸性粒细胞百分比",
  "en": "EO%",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   0.4,
   8.0
  ],
  "ref": [
   0.4,
   8.0
  ],
  "dir": "both"
 },
 {
  "id": "baso_p",
  "name": "嗜碱性粒细胞百分比",
  "en": "BASO%",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   0.0,
   1.0
  ],
  "ref": [
   0.0,
   1.0
  ],
  "dir": "both"
 },
 {
  "id": "rbc",
  "name": "红细胞计数",
  "en": "RBC",
  "unit": "10¹²/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   3.5,
   5.0
  ],
  "ref": [
   4.3,
   5.8
  ],
  "dir": "both"
 },
 {
  "id": "hb",
  "name": "血红蛋白",
  "en": "HGB",
  "unit": "g/L",
  "dec": 0,
  "cat": "血常规",
  "target": [
   110.0,
   130.0
  ],
  "ref": [
   130.0,
   175.0
  ],
  "dir": "both",
  "desc": "透析患者用促红素一般维持 110–130，多数指南不建议长期 >130",
  "warnLow": true
 },
 {
  "id": "hct",
  "name": "红细胞压积",
  "en": "HCT",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   33.0,
   40.0
  ],
  "ref": [
   40.0,
   50.0
  ],
  "dir": "both"
 },
 {
  "id": "mcv",
  "name": "平均红细胞体积",
  "en": "MCV",
  "unit": "fL",
  "dec": 1,
  "cat": "血常规",
  "target": [
   82.0,
   100.0
  ],
  "ref": [
   82.0,
   100.0
  ],
  "dir": "both",
  "desc": "偏低提示缺铁，偏高提示叶酸/B12 不足"
 },
 {
  "id": "mch",
  "name": "平均红细胞血红蛋白量",
  "en": "MCH",
  "unit": "pg",
  "dec": 1,
  "cat": "血常规",
  "target": [
   27.0,
   34.0
  ],
  "ref": [
   27.0,
   34.0
  ],
  "dir": "both"
 },
 {
  "id": "mchc",
  "name": "平均红细胞血红蛋白浓度",
  "en": "MCHC",
  "unit": "g/L",
  "dec": 0,
  "cat": "血常规",
  "target": [
   316.0,
   354.0
  ],
  "ref": [
   316.0,
   354.0
  ],
  "dir": "both"
 },
 {
  "id": "rdw_cv",
  "name": "红细胞分布宽度CV",
  "en": "RDW-CV",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   11.6,
   16.6
  ],
  "ref": [
   11.6,
   16.6
  ],
  "dir": "both"
 },
 {
  "id": "rdw_sd",
  "name": "红细胞分布宽度SD",
  "en": "RDW-SD",
  "unit": "fL",
  "dec": 1,
  "cat": "血常规",
  "target": [
   39.0,
   52.0
  ],
  "ref": [
   39.0,
   52.0
  ],
  "dir": "both"
 },
 {
  "id": "plt",
  "name": "血小板计数",
  "en": "PLT",
  "unit": "10⁹/L",
  "dec": 0,
  "cat": "血常规",
  "target": [
   100.0,
   300.0
  ],
  "ref": [
   125.0,
   350.0
  ],
  "dir": "both",
  "desc": "偏低时透析抗凝与穿刺止血要提醒医生",
  "warnLow": true
 },
 {
  "id": "mpv",
  "name": "平均血小板体积",
  "en": "MPV",
  "unit": "fL",
  "dec": 1,
  "cat": "血常规",
  "target": [
   6.8,
   13.6
  ],
  "ref": [
   6.8,
   13.6
  ],
  "dir": "both"
 },
 {
  "id": "pdw",
  "name": "血小板分布宽度",
  "en": "PDW",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   9.6,
   18.1
  ],
  "ref": [
   9.6,
   18.1
  ],
  "dir": "both"
 },
 {
  "id": "p_lcr",
  "name": "大血小板比率",
  "en": "P-LCR",
  "unit": "%",
  "dec": 1,
  "cat": "血常规",
  "target": [
   13.0,
   43.0
  ],
  "ref": [
   13.0,
   43.0
  ],
  "dir": "both"
 },
 {
  "id": "p_pct",
  "name": "血小板压积",
  "en": "P-CT",
  "unit": "%",
  "dec": 2,
  "cat": "血常规",
  "target": [
   0.11,
   0.28
  ],
  "ref": [
   0.11,
   0.28
  ],
  "dir": "both"
 },
 {
  "id": "nrbc_n",
  "name": "有核红细胞绝对值",
  "en": "NRBC#",
  "unit": "10⁹/L",
  "dec": 2,
  "cat": "血常规",
  "target": [
   null,
   0.01
  ],
  "ref": [
   0.0,
   0.01
  ],
  "dir": "up"
 },
 {
  "id": "nrbc_p",
  "name": "有核红细胞百分比",
  "en": "NRBC%",
  "unit": "%",
  "dec": 2,
  "cat": "血常规",
  "target": [
   null,
   0.01
  ],
  "ref": [
   0.0,
   0.01
  ],
  "dir": "up"
 },
 {
  "id": "plcc",
  "name": "PLCC（原单项目，含义请核对）",
  "en": "PLCC",
  "unit": "",
  "dec": 1,
  "cat": "血常规",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "原化验单 PDF 的中文列无法提取文字，只知道代码 PLCC、数值 21–23；请对照纸质单确认这项是什么，再决定要不要保留"
 },
 {
  "id": "fe",
  "name": "血清铁",
  "en": "Fe",
  "unit": "μmol/L",
  "dec": 1,
  "cat": "铁代谢",
  "target": [
   10.6,
   36.7
  ],
  "ref": [
   10.6,
   36.7
  ],
  "dir": "both"
 },
 {
  "id": "tibc",
  "name": "总铁结合力",
  "en": "TIBC",
  "unit": "μmol/L",
  "dec": 1,
  "cat": "铁代谢",
  "target": [
   40.8,
   76.6
  ],
  "ref": [
   40.8,
   76.6
  ],
  "dir": "both"
 },
 {
  "id": "uibc",
  "name": "未饱和铁结合力",
  "en": "UIBC",
  "unit": "μmol/L",
  "dec": 1,
  "cat": "铁代谢",
  "target": [
   22.3,
   51.0
  ],
  "ref": null,
  "dir": "both"
 },
 {
  "id": "ferr",
  "name": "铁蛋白",
  "en": "FERR",
  "unit": "μg/L",
  "dec": 1,
  "cat": "铁代谢",
  "target": [
   100.0,
   500.0
  ],
  "ref": [
   30.0,
   400.0
  ],
  "dir": "both",
  "desc": "透析患者一般希望 >100；<100 多提示缺铁，>500–800 慎用静脉铁",
  "warnLow": true
 },
 {
  "id": "crea",
  "name": "肌酐",
  "en": "CREA",
  "unit": "μmol/L",
  "dec": 0,
  "cat": "肾功能与电解质",
  "target": null,
  "ref": [
   57.0,
   97.0
  ],
  "dir": "none",
  "desc": "透析患者肌酐本来就高，主要看趋势、透析充分性和肌肉量，不看是否达到健康人区间"
 },
 {
  "id": "urea",
  "name": "尿素氮（透前）",
  "en": "Urea",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": [
   15.0,
   30.0
  ],
  "ref": [
   3.1,
   8.0
  ],
  "dir": "up",
  "desc": "透前值，结合饮食蛋白与充分性看"
 },
 {
  "id": "egfr",
  "name": "估算肾小球滤过率",
  "en": "eGFR",
  "unit": "mL/min/1.73m²",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": null,
  "ref": [
   90.0,
   null
  ],
  "dir": "none",
  "desc": "透析后这个值只反映残余肾功能，不作为治疗目标"
 },
 {
  "id": "ua",
  "name": "尿酸",
  "en": "UA",
  "unit": "μmol/L",
  "dec": 1,
  "cat": "肾功能与电解质",
  "target": [
   null,
   420.0
  ],
  "ref": [
   208.3,
   428.4
  ],
  "dir": "up"
 },
 {
  "id": "k",
  "name": "血钾",
  "en": "K",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": [
   3.5,
   5.5
  ],
  "ref": [
   3.5,
   5.3
  ],
  "dir": "both",
  "desc": "透析前一般控制在 5.5 以下；≥6.0 属危险值",
  "warnLow": true
 },
 {
  "id": "na",
  "name": "血钠",
  "en": "Na",
  "unit": "mmol/L",
  "dec": 1,
  "cat": "肾功能与电解质",
  "target": [
   135.0,
   145.0
  ],
  "ref": [
   137.0,
   147.0
  ],
  "dir": "both"
 },
 {
  "id": "cl",
  "name": "血氯",
  "en": "CL",
  "unit": "mmol/L",
  "dec": 1,
  "cat": "肾功能与电解质",
  "target": [
   96.0,
   108.0
  ],
  "ref": [
   99.0,
   110.0
  ],
  "dir": "both"
 },
 {
  "id": "ca",
  "name": "血钙",
  "en": "Ca",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": [
   2.2,
   2.55
  ],
  "ref": [
   2.11,
   2.52
  ],
  "dir": "both"
 },
 {
  "id": "mg",
  "name": "血镁",
  "en": "Mg",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": [
   0.75,
   1.2
  ],
  "ref": [
   0.75,
   1.02
  ],
  "dir": "both",
  "desc": "透析患者常偏高（含镁的磷结合剂、透析液镁）；原单参考区间上限 1.02"
 },
 {
  "id": "p",
  "name": "血磷",
  "en": "P",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "肾功能与电解质",
  "target": [
   0.87,
   1.45
  ],
  "ref": [
   0.8,
   1.62
  ],
  "dir": "up",
  "desc": "透析患者首要控制指标之一，直接决定磷结合剂和饮食方案"
 },
 {
  "id": "tco2",
  "name": "碳酸氢根 / CO₂结合力",
  "en": "TCO₂",
  "unit": "mmol/L",
  "dec": 1,
  "cat": "酸碱与阴离子间隙",
  "target": [
   22.0,
   29.0
  ],
  "ref": [
   20.0,
   32.0
  ],
  "dir": "both",
  "desc": "透析前 ≥22 为宜，长期偏低提示透析液碱基不足或酸中毒控制不佳"
 },
 {
  "id": "ag",
  "name": "阴离子间隙",
  "en": "AG",
  "unit": "mmol/L",
  "dec": 1,
  "cat": "酸碱与阴离子间隙",
  "target": [
   8.0,
   16.0
  ],
  "ref": [
   5.0,
   18.0
  ],
  "dir": "up",
  "desc": "原单参考区间 5–18；升高与尿毒症酸中毒相关"
 },
 {
  "id": "pth",
  "name": "全段甲状旁腺激素",
  "en": "PTH",
  "unit": "pg/mL",
  "dec": 1,
  "cat": "骨代谢/CKD-MBD",
  "target": [
   130.0,
   300.0
  ],
  "ref": [
   15.0,
   65.0
  ],
  "dir": "both",
  "desc": "维持性血透一般维持在正常上限 2–9 倍（约 130–300）"
 },
 {
  "id": "alp",
  "name": "碱性磷酸酶",
  "en": "ALP",
  "unit": "U/L",
  "dec": 1,
  "cat": "骨代谢/CKD-MBD",
  "target": [
   45.0,
   125.0
  ],
  "ref": [
   45.0,
   125.0
  ],
  "dir": "both",
  "desc": "趋势明显升高常与甲旁亢/骨代谢活跃有关"
 },
 {
  "id": "tp",
  "name": "总蛋白",
  "en": "TP",
  "unit": "g/L",
  "dec": 1,
  "cat": "蛋白与营养",
  "target": [
   65.0,
   85.0
  ],
  "ref": [
   65.0,
   85.0
  ],
  "dir": "both"
 },
 {
  "id": "alb",
  "name": "白蛋白",
  "en": "ALB",
  "unit": "g/L",
  "dec": 1,
  "cat": "蛋白与营养",
  "target": [
   38.0,
   50.0
  ],
  "ref": [
   40.0,
   55.0
  ],
  "dir": "down",
  "desc": "<35 与营养不良、预后相关",
  "warnLow": true
 },
 {
  "id": "glob",
  "name": "球蛋白",
  "en": "GLOB",
  "unit": "g/L",
  "dec": 1,
  "cat": "蛋白与营养",
  "target": [
   20.0,
   40.0
  ],
  "ref": [
   20.0,
   40.0
  ],
  "dir": "both"
 },
 {
  "id": "ag_ratio",
  "name": "白球比 A/G",
  "en": "A/G",
  "unit": "",
  "dec": 2,
  "cat": "蛋白与营养",
  "target": [
   1.1,
   2.4
  ],
  "ref": [
   1.1,
   2.4
  ],
  "dir": "both"
 },
 {
  "id": "pa",
  "name": "前白蛋白",
  "en": "PA",
  "unit": "mg/L",
  "dec": 1,
  "cat": "蛋白与营养",
  "target": [
   200.0,
   400.0
  ],
  "ref": [
   200.0,
   400.0
  ],
  "dir": "down",
  "desc": "比白蛋白更早反映营养变化"
 },
 {
  "id": "alt",
  "name": "谷丙转氨酶",
  "en": "ALT",
  "unit": "U/L",
  "dec": 1,
  "cat": "肝功与酶",
  "target": [
   9.0,
   50.0
  ],
  "ref": [
   9.0,
   50.0
  ],
  "dir": "up"
 },
 {
  "id": "ast",
  "name": "谷草转氨酶",
  "en": "AST",
  "unit": "U/L",
  "dec": 1,
  "cat": "肝功与酶",
  "target": [
   15.0,
   40.0
  ],
  "ref": [
   15.0,
   40.0
  ],
  "dir": "up"
 },
 {
  "id": "alt_ast",
  "name": "ALT/AST 比值",
  "en": "ALT/AST",
  "unit": "",
  "dec": 2,
  "cat": "肝功与酶",
  "target": null,
  "ref": null,
  "dir": "none"
 },
 {
  "id": "tbil",
  "name": "总胆红素",
  "en": "TBIL",
  "unit": "μmol/L",
  "dec": 2,
  "cat": "肝功与酶",
  "target": [
   null,
   26.0
  ],
  "ref": [
   0.0,
   26.0
  ],
  "dir": "up"
 },
 {
  "id": "glu",
  "name": "血糖",
  "en": "GLU",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   3.9,
   6.1
  ],
  "ref": [
   3.9,
   6.1
  ],
  "dir": "up",
  "desc": "透析日抽血常非空腹，偶发高值要结合当时是否进食看"
 },
 {
  "id": "tc",
  "name": "总胆固醇",
  "en": "TCH",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   3.0,
   5.2
  ],
  "ref": [
   3.5,
   5.5
  ],
  "dir": "up"
 },
 {
  "id": "tg",
  "name": "甘油三酯",
  "en": "TG-SH",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   null,
   1.7
  ],
  "ref": [
   null,
   1.7
  ],
  "dir": "up"
 },
 {
  "id": "hdl",
  "name": "高密度脂蛋白",
  "en": "HDL-C",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   1.0,
   null
  ],
  "ref": [
   1.0,
   null
  ],
  "dir": "down"
 },
 {
  "id": "ldl",
  "name": "低密度脂蛋白",
  "en": "LDL-C",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   null,
   2.6
  ],
  "ref": [
   null,
   3.4
  ],
  "dir": "up",
  "desc": "透析患者多按 <2.6 管理（原单提示 <3.4）"
 },
 {
  "id": "nhdl",
  "name": "非高密度脂蛋白胆固醇",
  "en": "non-HDL-C",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "血糖血脂",
  "target": [
   null,
   3.4
  ],
  "ref": [
   null,
   4.1
  ],
  "dir": "up",
  "desc": "总胆固醇 − 高密度脂蛋白，代表所有致动脉粥样硬化脂蛋白的总量；血脂管理时通常要求比 LDL 目标再高 0.8 左右"
 },
 {
  "id": "crp",
  "name": "C反应蛋白（超敏）",
  "en": "CRP",
  "unit": "mg/L",
  "dec": 2,
  "cat": "炎症",
  "target": [
   null,
   5.0
  ],
  "ref": [
   0.0,
   10.0
  ],
  "dir": "up",
  "desc": "排除感染后看慢性炎症水平"
 },
 {
  "id": "urea_post",
  "name": "尿素氮（透后）",
  "en": "Urea(透后)",
  "unit": "mmol/L",
  "dec": 2,
  "cat": "透析充分性",
  "target": null,
  "ref": [
   3.1,
   8.0
  ],
  "dir": "none",
  "desc": "同次透析结束时抽的复查管，用于算尿素下降率"
 },
 {
  "id": "crea_post",
  "name": "肌酐（透后）",
  "en": "CREA(透后)",
  "unit": "μmol/L",
  "dec": 0,
  "cat": "透析充分性",
  "target": null,
  "ref": [
   57.0,
   97.0
  ],
  "dir": "none"
 },
 {
  "id": "urr",
  "name": "尿素下降率 URR",
  "en": "URR=(透前-透后)/透前",
  "unit": "%",
  "dec": 1,
  "cat": "透析充分性",
  "target": [
   65.0,
   null
  ],
  "ref": null,
  "dir": "down",
  "desc": "自动由透前后尿素算出；一般希望 ≥65%"
 },
 {
  "id": "creadrop",
  "name": "肌酐下降率",
  "en": "(透前肌酐-透后肌酐)/透前肌酐",
  "unit": "%",
  "dec": 1,
  "cat": "透析充分性",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "自动由透前后肌酐算出，口径同 URR；无公认参考线，不判达标，不是肌酐清除率"
 },
 {
  "id": "ktv",
  "name": "spKt/V",
  "en": "Kt/V",
  "unit": "",
  "dec": 2,
  "cat": "透析充分性",
  "target": [
   1.2,
   null
  ],
  "ref": null,
  "dir": "down",
  "desc": "由同批透前/透后尿素氮按 Daugirdas 二代公式估算，参数取当天那场透析的时长、超滤量与体重；化验单里医生算好的 Kt/V 优先用医生的"
 },
 {
  "id": "b2mg",
  "name": "β2-微球蛋白",
  "en": "β2-MG",
  "unit": "mg/L",
  "dec": 2,
  "cat": "大分子毒素",
  "target": [
   null,
   30.0
  ],
  "ref": [
   1.1,
   2.53
  ],
  "dir": "up",
  "desc": "长期明显升高与透析相关淀粉样变有关，HDF 清除更多"
 },
 {
  "id": "uacr",
  "name": "尿蛋白/肌酐（TP/CR）",
  "en": "TP/CR",
  "unit": "",
  "dec": 2,
  "cat": "尿与残余肾功能",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "原单该项单位未能提取（数值 0.03–0.06），请对照纸质单确认单位后在「目标设置」里补上"
 },
 {
  "id": "wt",
  "name": "透析前体重",
  "en": "Predial wt",
  "unit": "kg",
  "dec": 1,
  "cat": "体重与血压",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "非化验单项目，按透析记录单填"
 },
 {
  "id": "postwt",
  "name": "透后体重",
  "en": "Postdial wt",
  "unit": "kg",
  "dec": 1,
  "cat": "体重与血压",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "下机时的体重；与透前体重之差就是实际超滤量"
 },
 {
  "id": "vuf",
  "name": "单次超滤量",
  "en": "VuF",
  "unit": "mL",
  "dec": 0,
  "cat": "体重与血压",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "本次透析脱掉的水量（透析记录单上的「超滤量/脱水」栏）"
 },
 {
  "id": "hdt",
  "name": "本次透析时长",
  "en": "Session h",
  "unit": "h",
  "dec": 1,
  "cat": "体重与血压",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "实际透析小时数，用于算超滤率"
 },
 {
  "id": "drywt",
  "name": "干体重",
  "en": "Dry wt",
  "unit": "kg",
  "dec": 1,
  "cat": "体重与血压",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "非化验单项目，医生调整后在「用药/处方」里也记一条"
 },
 {
  "id": "sbp",
  "name": "收缩压（透前）",
  "en": "SBP",
  "unit": "mmHg",
  "dec": 0,
  "cat": "体重与血压",
  "target": [
   110.0,
   140.0
  ],
  "ref": null,
  "dir": "both",
  "desc": "非化验单项目，按透析记录单填"
 },
 {
  "id": "dbp",
  "name": "舒张压（透前）",
  "en": "DBP",
  "unit": "mmHg",
  "dec": 0,
  "cat": "体重与血压",
  "target": [
   70.0,
   90.0
  ],
  "ref": null,
  "dir": "both"
 },
 {
  "id": "access",
  "name": "通路类型",
  "en": "Access",
  "unit": "",
  "dec": 0,
  "cat": "血管通路",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "自体内瘘 / 人工血管 / 长期导管"
 },
 {
  "id": "access_note",
  "name": "通路评估",
  "en": "-",
  "unit": "",
  "dec": 0,
  "cat": "血管通路",
  "target": null,
  "ref": null,
  "dir": "none",
  "desc": "血流量、内瘘震颤、穿刺点情况等"
 }
];

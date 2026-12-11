# -*- coding: utf-8 -*-
"""健康档案 · 单文件构建：把 app/ 内联成仓库根的 index.html
用法: python build/build_single.py
产物零依赖、可拷走、断网可用（ES Module 转经典脚本，避免 file:// 的 CORS 限制）。

防呆检查（沿用旧站教训）：
  1) JS/CSS 里引用的 --var 必须在 tokens.css 里有定义，否则报错退出
     （曾因 --blue 漏定义导致趋势线不画）
  2) 不得残留外部引用（src=/href= 指向本地文件）
  3) 关键探针必须存在
"""
import base64
import json
import re
import sys
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"

# 模块依赖顺序（拓扑：被依赖者在前）
MODULES = [
    "js/variant.config.js",
    "js/schema.js",
    "js/calc.js",
    "js/bpReview.js",
    "js/aiCrypto.js",
    "js/store.js",
    "js/demoData.js",
    "js/metricsData.js",
    "js/metrics.js",
    "js/router.js",
    "js/askContext.js",
    "js/aiFill.js",
    "js/aiTools.js",
    "js/aiQuery.js",
    "js/aiMacro.js",
    "js/aiMemory.js",
    "js/aiReportCheck.js",
    "js/ui/components.js",
    "js/ui/chart.js",
    "js/views/feeEntry.js",
    "js/views/onboard.js",
    "js/views/dailyMeds.js",
    "js/views/bp.js",
    "js/views/dialysisFee.js",
    "js/views/dialysisForm.js",
    "js/views/dialysisTrend.js",
    "js/views/summary.js",
    "js/polish.js",
    "js/views/dialysis.js",
    "js/views/labs.js",
    "js/views/expense.js",
    "js/views/me.js",
    "js/views/ask.js",
    "js/main.js",
]
# ★ 2026-12-11 防呆：MODULES 与 app/js 实际文件核对。
#   新增模块忘登记时单文件产物会静默缺模块，而 CI「重建 vs 已提交」两边同缺仍绿。
_actual = {p.relative_to(APP).as_posix() for p in APP.rglob("*.js") if p.name != "sw.js"}   # sw.js 是独立 Service Worker，不内联
_missing = _actual - set(MODULES)
_extra = set(MODULES) - _actual
if _missing or _extra:
    raise SystemExit("MODULES 与 app/js 不一致：漏登记 %s / 不存在 %s" % (sorted(_missing), sorted(_extra)))
CSS = ["css/tokens.css", "css/base.css", "css/components.css"]


def read(rel):
    return (APP / rel).read_text(encoding="utf-8")


def inline_fonts(css: str) -> str:
    """把 url(../assets/fonts/x.woff2) 换成 base64，保住"拷一个文件仍可用"。"""
    def sub(m):
        name = m.group(1)
        p = APP / "assets" / "fonts" / name
        sub = p.with_name(p.stem + ".subset.woff2") if not p.stem.endswith(".subset") else p
        if sub.exists():
            p = sub
        if not p.exists():
            raise SystemExit("字体缺失：%s" % p)
        b64 = base64.b64encode(p.read_bytes()).decode("ascii")
        return 'url("data:font/woff2;base64,%s")' % b64
    return re.sub(r'url\("\.\./assets/fonts/([^"]+)"\)', sub, css)


def check_css_vars(css_all: str, js_all: str):
    defined = set(re.findall(r'(--[a-z0-9-]+)\s*:', css_all))
    used = set(re.findall(r'var\((--[a-z0-9-]+)', css_all + js_all))
    missing = sorted(used - defined)
    if missing:
        raise SystemExit("CSS 变量未定义（会导致静默失效）：%s" % ", ".join(missing))


def strip_modules(src: str, name: str):
    """ES Module → 经典脚本：去掉 import/export，命名空间导入映射到全局对象。"""
    # 命名空间导入：import * as ns from './views/x.js'  →  const ns = window.__ha.x
    ns_map = {
        "views/bp.js": "bpView", "views/dialysis.js": "dialysisView",
        "views/labs.js": "labsView", "views/me.js": "meView",
        "views/dailyMeds.js": "dailyMedsView",
    }
    ns_lines = []
    for m in re.finditer(r'^\s*import\s+\*\s+as\s+(\w+)\s+from\s+[\'"]([^\'"]+)[\'"]\s*;?\s*$', src, flags=re.M):
        alias, path = m.group(1), m.group(2).replace('./', '')
        key = next((k for k in ns_map if path.endswith(k)), None)
        if not key:
            raise SystemExit("%s 未知命名空间导入：%s" % (name, path))
        ns_lines.append("var %s = window.__ha.%s;" % (alias, ns_map[key]))
    src = re.sub(r'^\s*import\s+\*\s+as\s+\w+\s+from\s+[\'"][^\'"]+[\'"]\s*;?\s*$', '', src, flags=re.M)
    # 去掉普通 import 行
    src = re.sub(r'^\s*import\s+[^;]+?;\s*$', '', src, flags=re.M)
    # export const/let/function/class → 普通声明
    src = re.sub(r'^\s*export\s+(const|let|var|function|class|async function)\s', r'\1 ', src, flags=re.M)
    exports = []
    for m in re.finditer(r'^\s*export\s*\{([^}]+)\}\s*;?\s*$', src, flags=re.M):
        exports += [x.strip().split(' as ')[-1].strip() for x in m.group(1).split(',')]
    src = re.sub(r'^\s*export\s*\{[^}]+\}\s*;?\s*$', '', src, flags=re.M)
    if re.search(r'^\s*export\s+(\*|default)', src, flags=re.M):
        raise SystemExit("%s 含未支持的 export 形式" % name)
    return "\n".join(ns_lines) + ("\n" if ns_lines else "") + src, exports


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--embed-data", metavar="JSON",
                    help="把档案内嵌进单文件（仅本机无数据时导入一次）；必须同时用 --out 指定一个不是 index.html 的文件名")
    ap.add_argument("--out", metavar="NAME", help="产物文件名（默认 index.html）")
    args = ap.parse_args()
    out = ROOT / (args.out or "index.html")
    # ★ 2026-12-11：--embed-data 会把真实档案写进产物，而默认产物 index.html 是已提交进仓库的
    #   公开文件 —— 带数据生成后再 git add，病历就跟着仓库公开了。帮助文本原来还写着
    #   "默认 健康档案.html"（与实现不符），照着做的人正好会踩中。两条一起堵：
    #   帮助文本改对；带数据构建必须显式给 --out，且不能指向 index.html。
    if args.embed_data and out.resolve() == (ROOT / "index.html").resolve():
        raise SystemExit("--embed-data 会把真实档案写进产物，不能写 index.html（那是已提交进仓库的公开产物）。"
                         "请用 --out 指定一个别的文件名，例如：--out 健康档案.html")
    html = read("index.html")
    # ★ 2026-12-11：内嵌字体的许可必须随产物一起分发。
    #   OFL 第 2 条要求每份拷贝都带着版权声明与许可全文。子集字体裁字时把 name 表里的
    #   版权 / 许可字段一起丢掉了（实测两个 woff2 的 name 表只剩 1/2/4/5 号字段），
    #   所以把许可文本作为 HTML 注释写进产物。许可文件缺失时构建直接失败 ——
    #   免得哪天误删了它，产物又变成"带着字体却没有许可"。
    #   注释放在 <meta charset> 之后：charset 声明必须留在文档前 1024 字节内，否则
    #   编码探测可能失效，中文会变乱码。
    font_license_path = APP / "assets" / "fonts" / "LICENSE-OFL.txt"
    if not font_license_path.exists():
        raise SystemExit("字体许可文本缺失：%s（OFL 要求许可随字体一起分发）" % font_license_path)
    font_license = font_license_path.read_text(encoding="utf-8")
    if "-->" in font_license or "--!>" in font_license or font_license.rstrip().endswith("<!-"):
        raise SystemExit("字体许可文本里出现了会提前结束 HTML 注释的序列")
    charset = '<meta charset="utf-8">'
    if charset not in html:
        raise SystemExit("index.html 里找不到 %s，字体许可无法注入" % charset)
    html = html.replace(charset, charset + "\n<!--\n"
                        "本文件内嵌了 Geist 与 Geist Mono 的子集字体（base64）。以下是它们的许可全文（SIL OFL 1.1），\n"
                        "仓库里同一份文本在 app/assets/fonts/LICENSE-OFL.txt。\n"
                        + font_license.rstrip() + "\n-->", 1)
    css_parts = [inline_fonts(read(c)) for c in CSS]
    print_css = read("css/print.css")
    css_all = "\n".join(css_parts)

    # 模块转经典脚本：
    #  - 公共模块（schema/calc/store/router/components）在同一作用域，顶层声明彼此可见
    #  - 视图模块各自包 IIFE（四者都有同名 render/内部函数，同作用域会互相覆盖），
    #    只把 render 挂到 window.__ha，内部通过参数接收公共依赖
    PUBLIC = ["js/variant.config.js", "js/schema.js", "js/calc.js", "js/bpReview.js", "js/aiCrypto.js", "js/store.js", "js/demoData.js", "js/router.js",
              "js/ui/components.js", "js/ui/chart.js", "js/metricsData.js", "js/metrics.js",
              "js/views/dialysisForm.js", "js/views/dialysisTrend.js", "js/views/dialysisFee.js", "js/views/summary.js", "js/views/feeEntry.js", "js/views/expense.js", "js/polish.js",
              # 引导条没有 render，是个纯辅助模块，必须留在共享作用域：
              # 走 IIFE 分支会被要求导出 render，而且 bp.js 也调不到它。
              "js/views/onboard.js",
              # ask 系列也走共享作用域：askContext 的 buildAskContext、aiTools 的校验函数
              # 都要被 ask.js 直接调用（构建时 import 会被剥掉，靠同一作用域见到彼此）；
              # ask.js 自己整段包了 IIFE 并挂 window.HA_ASK，不会被当成"视图模块"要求 render
              "js/askContext.js", "js/aiFill.js", "js/aiTools.js", "js/aiQuery.js",
              "js/aiMacro.js", "js/aiMemory.js", "js/aiReportCheck.js", "js/views/ask.js"]
    NS_KEYS = {"js/views/bp.js": "bpView", "js/views/dialysis.js": "dialysisView",
               "js/views/labs.js": "labsView", "js/views/me.js": "meView",
               "js/views/dailyMeds.js": "dailyMedsView"}
    js_chunks = ["window.__ha = {};"]
    all_js = ""
    for rel in MODULES:
        raw = read(rel)
        body, _ = strip_modules(raw, rel)
        all_js += body
        if rel in PUBLIC or rel == "js/main.js":
            # 公共模块与主入口留在共享作用域（main 需要看到 store/router/组件）
            js_chunks.append("/* ==== %s ==== */\n%s" % (rel, body))
        else:
            # 视图模块：独立作用域，末尾导出 render
            js_chunks.append(
                "/* ==== %s ==== */\n(function(){\n%s\nwindow.__ha.%s = { render: render };\n})();"
                % (rel, body, NS_KEYS[rel]))
    js_all = "\n".join(js_chunks)

    check_css_vars(css_all + print_css, all_js)

    # ★ 共享作用域同名检测：PUBLIC 模块的顶层声明若与视图模块(IIFE内)的
    #   函数声明同名，单文件里会互相覆盖（本地 ES Module 却正常）。
    #   P2 实测踩到：dialysisTrend 的 renderTrend 被 dialysis.js 的同名函数覆盖。
    def top_names(src):
        return set(re.findall(r'^(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)', src, flags=re.M))

    # ★ 2026-12-05：补上原实现的两个检测盲区。
    #   a) 共享模块之间互相同名 —— const/let/class 在同一作用域重复声明是 SyntaxError，
    #      整页白屏，而构建会顺利通过（function/var 则是静默覆盖，更难查）。
    #   b) main.js 与共享模块同名 —— main.js 也留在共享作用域里，同样会覆盖/报错。
    # 原实现只查「视图模块(IIFE) vs 共享模块」，上面两种都漏了。
    seen = {}
    shared_clash = []
    for rel in PUBLIC + ["js/main.js"]:
        for nm in top_names(strip_modules(read(rel), rel)[0]):
            if nm in seen:
                shared_clash.append("%s 的 %s 与 %s 同名（共享作用域）" % (rel, nm, seen[nm]))
            else:
                seen[nm] = rel
    if shared_clash:
        raise SystemExit("共享作用域同名冲突（单文件会覆盖，或直接 SyntaxError 白屏）：\n  "
                         + "\n  ".join(shared_clash))

    shared = set()
    for rel in PUBLIC:
        shared |= top_names(strip_modules(read(rel), rel)[0])
    clash = []
    for rel in MODULES:
        if rel in PUBLIC or rel == "js/main.js":
            continue
        body, _ = strip_modules(read(rel), rel)
        for nm in top_names(body):
            # render 是有意同名：每个视图 IIFE 内各自声明并挂到 window.__ha，互不影响
            if nm in shared and nm != "render":
                clash.append("%s 的 %s 与共享模块同名" % (rel, nm))
    if clash:
        raise SystemExit("共享作用域同名冲突（单文件会覆盖）：\n  " + "\n  ".join(clash))

    for probe in ["function boot", "gradeBp", "rangeGeometry", "paintTabBar", "emptyArchive"]:
        if probe not in js_all:
            raise SystemExit("内联后缺少关键探针：" + probe)

    # ★ 2026-12-05：三处 replace 都加断言。
    # 原来 str.replace 找不到目标就静默返回原文 —— 改了 index.html 的写法就会
    # 「构建成功但产物没有 CSS / 没有 JS」，而下面 179 行的外部引用检查抓不到
    # （因为外链确实被删干净了）。
    def must_replace(src, needle, repl, what):
        if needle not in src:
            raise SystemExit("index.html 里找不到 %s，替换会静默失败：%s" % (what, needle))
        return src.replace(needle, repl)

    html = must_replace(html, '<link rel="stylesheet" href="css/tokens.css">',
                        "<style>\n" + css_all + "\n</style>", "tokens.css 的 <link>")
    html = re.sub(r'<link rel="stylesheet" href="css/(base|components)\.css">\s*', '', html)
    html = must_replace(html, '<link rel="stylesheet" href="css/print.css" media="print">',
                        '<style media="print">\n' + print_css + '\n</style>', "print.css 的 <link>")
    # ★ 2026-12-10：单文件产物不带 PWA 引用。manifest / apple-touch-icon / sw.js 都不在
    #   产物旁边（docs/self-host.md 第八节只让传 index.html），留着就是每次打开两次 404，
    #   还会让 setupPWA 去注册一个不存在的 sw.js。PWA 只在多文件部署（app/ 目录）里成立。
    for needle, what in (('<link rel="manifest" href="health.webmanifest">', "manifest 的 <link>"),
                         ('<link rel="apple-touch-icon" href="icon-192.png">', "apple-touch-icon 的 <link>")):
        if needle not in html:
            raise SystemExit("index.html 里找不到 %s，替换会静默失败" % what)
        html = html.replace(needle, "")
    # 自检（趁 JS 还没内联）：HTML 骨架里 link/script/img 的 src/href 只允许 data: 或 # 开头。
    # 原来只查 (css|js|assets)/，manifest、图标、CDN 都漏网。入口脚本下一步就内联，放行。
    for m in re.finditer(r'<(?:link|script|img|iframe)\b[^>]*\b(?:src|href)\s*=\s*"([^"]*)"', html, flags=re.I):
        v = m.group(1)
        if v == "js/main.js":
            continue
        if not (v.startswith("data:") or v.startswith("#")):
            raise SystemExit("HTML 骨架里残留外部引用：%s" % v[:80])
    embed_js = ""
    if args.embed_data:
        data = json.loads(Path(args.embed_data).read_text(encoding="utf-8"))
        payload = json.dumps(data, ensure_ascii=False).replace("</", "<\\/")
        embed_js = "<script>window.__HA_EMBED__ = " + payload + ";</script>\n"
    html = must_replace(html, '<script type="module" src="js/main.js"></script>',
                        embed_js + '<script>\n(function(){\n"use strict";\n' + js_all + '\n})();\n</script>',
                        "main.js 的 <script>")

    if re.search(r'(src|href)="(css|js|assets)/', html):
        raise SystemExit("仍有外部引用未内联")
    if "</script" in js_all:
        raise SystemExit("JS 内含 </script>，需转义")

    out.parent.mkdir(parents=True, exist_ok=True)   # --out 指到子目录时也能写
    # ★ newline="\n"：默认会把 \n 翻成 os.linesep（Windows 上是 CRLF），
    #   产物在本地工作副本里反复变回 CRLF，git add 时又规范化回 LF。
    out.write_text(html, encoding="utf-8", newline="\n")
    print("单文件已生成：%s（%.1f KB）%s" % (out, out.stat().st_size / 1024, "［内嵌数据］" if args.embed_data else ""))


if __name__ == "__main__":
    main()
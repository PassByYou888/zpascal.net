# -*- coding: utf-8 -*-
"""Inject content-hub integration into staging site pages (idempotent)."""
import os, re, sys, json, html

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = os.path.join(ROOT, "wwwroot")
tax = json.load(open(os.path.join(W, "assets", "taxonomy.json"), encoding="utf-8"))
L1 = tax["l1"]
VER = "20261225a"


def read(p):
    return open(p, encoding="utf-8-sig").read()


def write(p, s):
    with open(p, "w", encoding="utf-8") as f:
        f.write(s)


def esc(s):
    return html.escape(str(s or ""), quote=True)


def add_hub_assets(s, prefix):
    css = f'<link rel="stylesheet" href="{prefix}assets/content-hub.css">'
    if "assets/content-hub.css" not in s:
        s = s.replace("</head>", f"  {css}\n</head>", 1)
    js = f'<script src="{prefix}assets/content-hub.js?v={VER}" defer></script>'
    if "assets/content-hub.js" not in s:
        s = s.replace("</body>", f"  {js}\n</body>", 1)
    return s


def insert_after_hero(s, block):
    m = re.search(r'<section[^>]*class="[^"]*(?:page-hero|detail-hero)[^"]*"', s)
    if not m:
        return s
    end = s.find("</section>", m.start())
    if end < 0:
        return s
    end += len("</section>")
    return s[:end] + "\n" + block + "\n" + s[end:]


def make_home_map():
    cards = []
    for i, a in enumerate(L1):
        leaves = []
        for b in a.get("children", []):
            for c in b.get("children", []):
                leaves.append((b["id"], c))
        leaves.sort(key=lambda x: -(x[1].get("count") or 0))
        leaf_links = "".join(
            f'<a href="topics.html?path={esc(a["id"] + "|" + b + "|" + c["id"])}" data-zh="{esc(c["name_zh"])}" data-en="{esc(c.get("name_en") or c["name_zh"])}">{esc(c["name_zh"])}</a>'
            for b, c in leaves[:3]
        )
        leaf_links += f'<a href="topics.html?l1={esc(a["id"])}" data-zh="全部 →" data-en="All →">全部 →</a>'
        cards.append(
            f'<div class="hub-home-card">'
            f'<div class="top"><span>{i+1:02d} / {esc(a["id"].upper())}</span><span data-zh="{a["count"]} 条" data-en="{a["count"]} items">{a["count"]} 条</span></div>'
            f'<h3><a href="topics.html?l1={esc(a["id"])}" data-zh="{esc(a["name_zh"])}" data-en="{esc(a.get("name_en") or a["name_zh"])}">{esc(a["name_zh"])}</a></h3>'
            f'<p data-zh="{esc(a.get("desc_zh") or "")}" data-en="{esc(a.get("desc_en") or a.get("desc_zh") or "")}">{esc(a.get("desc_zh") or "")}</p>'
            f'<div class="leaves">{leaf_links}</div></div>'
        )
    total = tax["counts"]["items"]
    return (
        '<section class="section section-paper-2 hub-home-section" id="content-map">\n'
        '  <div class="wrap">\n'
        '    <div class="section-head">\n'
        '      <div>\n'
        '        <div class="section-kicker">CONTENT MAP <b data-zh="内容地图 · 三级分类" data-en="Content map · 3 levels">内容地图 · 三级分类</b></div>\n'
        '        <h2 class="section-title" data-zh="数据越来越多，先按三级地图找准入口" data-en="More data than ever — start from the three-level map">数据越来越多，先按三级地图找准入口</h2>\n'
        '        <p class="section-desc" data-zh="全站内容已按「一级内容域 → 二级场景族 → 三级主题叶」整理：8 个内容域、23 个场景族、48 个主题叶，共归类 {total} 条内容。每一层都带阅读引导、推荐排序和最新动态；也可以直接让全站搜索理解你的问题。" data-en="Everything is organized as Domain → Scenario family → Leaf topic: 8 domains, 23 families, 48 leaf topics, {total} classified items. Each level comes with reading guidance, profile-ranked recommendations and recent updates — or just describe your problem to full-site search.">{total} 条内容按三级分类整理：8 个内容域、23 个场景族、48 个主题叶；每一层都有阅读引导、推荐排序和最新动态。</p>\n'
        '      </div>\n'
        '      <a class="section-link" href="topics.html" data-zh="打开完整内容地图" data-en="Open the full content map">打开完整内容地图 →</a>\n'
        '    </div>\n'
        '    <div class="hub-guide hub-home-guide">\n'
        '      <div class="hub-guide-kicker"><span data-zh="阅读引导" data-en="How to browse">阅读引导</span><span class="hub-profile-pill" data-zh="全站搜索支持自然语言与多意图" data-en="Search understands natural language & multiple intents">全站搜索支持自然语言与多意图</span></div>\n'
        '      <p data-zh="第一次来：① 先看下面 8 个内容域，选一个最接近你问题的方向；② 进入后选二级场景族；③ 落到三级主题叶，看推荐引擎按匿名画像排好的内容与最近动态。不想逐层点？直接搜索你的问题。" data-en="New here? ① Pick the domain closest to your problem below; ② choose a scenario family; ③ land on a leaf topic for profile-ranked picks and recent updates. Prefer not to click through? Just search your question.">第一次来：① 先看下面 8 个内容域，选一个最接近你问题的方向；② 进入后选二级场景族；③ 落到三级主题叶，看推荐引擎按匿名画像排好的内容与最近动态。不想逐层点？直接搜索你的问题。</p>\n'
        '      <div class="hub-guide-steps-lite"><span>1 · <span data-zh="选内容域" data-en="Pick a domain">选内容域</span></span><span>2 · <span data-zh="选场景族" data-en="Pick a family">选场景族</span></span><span>3 · <span data-zh="落到主题叶" data-en="Land on a leaf">落到主题叶</span></span><span>4 · <span data-zh="看推荐与动态" data-en="Browse picks & updates">看推荐与动态</span></span></div>\n'
        '    </div>\n'
        '    <div class="hub-home-grid">\n      ' + "\n      ".join(cards) + '\n    </div>\n'
        '    <div class="hub-home-cta">\n'
        '      <a class="btn btn-primary" href="topics.html" data-zh="按三级分类浏览" data-en="Browse by 3 levels">按三级分类浏览</a>\n'
        '      <a class="btn btn-ghost" href="search.html" data-zh="全站 NLP 搜索" data-en="Full-site NLP search">全站 NLP 搜索</a>\n'
        '      <a class="btn btn-ghost" href="updates.html#hub-feed-archive" data-zh="滚动动态归档" data-en="Rolling feed archive">滚动动态归档</a>\n'
        '    </div>\n'
        '  </div>\n'
        '</section>\n\n'
    ).replace("{total}", f"{total:,}")


# ---------------- index.html ----------------
p = os.path.join(W, "index.html")
s = read(p)
if 'class="hero-search"' in s:
    # hero search -> full-site NLP search
    s = re.sub(r'<form class="hero-search" action="[^"]*" method="get">', '<form class="hero-search" action="search.html" method="get">', s, count=1)
    s = s.replace('<input type="search" name="q" placeholder="搜索能力、场景或项目，例如：语音合成、视觉测量、流媒体" aria-label="搜索能力">',
                  '<input type="search" name="q" placeholder="搜索能力、方案、项目、截图或动态，例如：语音合成、视觉测量、Z-Chart" aria-label="全站搜索" data-hub-ph-zh="搜索能力、方案、项目、截图或动态，例如：语音合成、视觉测量、Z-Chart" data-hub-ph-en="Search capabilities, solutions, projects, screenshots or updates…">', 1)
    s = s.replace('<button type="submit">搜索能力</button>', '<button type="submit" data-zh="全站搜索" data-en="Search">全站搜索</button>', 1)
    s = s.replace('<a href="capabilities.html?q=语音合成">语音合成</a>', '<a href="search.html?q=语音合成">语音合成</a>')
    s = s.replace('<a href="capabilities.html?q=视觉测量">视觉测量</a>', '<a href="search.html?q=视觉测量">视觉测量</a>')
    s = s.replace('<a href="capabilities.html?q=图表">图表可视化</a>', '<a href="search.html?q=Z-Chart">图表可视化</a>')
    s = s.replace('<a href="capabilities.html?q=流媒体">流媒体</a>', '<a href="search.html?q=流媒体">流媒体</a>')
    s = s.replace('<a href="capabilities.html?domain=industry">工业方案</a>', '<a href="search.html?q=工业视觉">工业方案</a>')
    if 'href="topics.html"' not in s:
        s = s.replace('<a href="search.html?q=工业视觉">工业方案</a>', '<a href="search.html?q=工业视觉">工业方案</a>\n          <a href="topics.html" data-zh="内容地图" data-en="Content map">内容地图</a>', 1)
if 'id="content-map"' not in s:
    anchor = '  <section class="section section-white">\n    <div class="wrap">\n      <div class="section-head">\n        <div>\n          <div class="section-kicker">02 / FEATURED CAPABILITIES'
    assert anchor in s, "index capability section anchor not found"
    s = s.replace(anchor, make_home_map() + anchor, 1)
s = add_hub_assets(s, "")
write(p, s)
print("index.html updated", len(s))

# ---------------- other root pages ----------------
SKIP = {"index.html", "topics.html", "search.html"}
STRIP_PAGES = {"capabilities.html", "gallery.html", "solutions.html", "projects.html", "community.html", "platform.html", "models.html", "updates.html"}
for fn in sorted(os.listdir(W)):
    if not fn.endswith(".html") or fn in SKIP:
        continue
    fp = os.path.join(W, fn)
    s = read(fp)
    s = add_hub_assets(s, "")
    if fn in STRIP_PAGES and "data-hub-topics-strip" not in s:
        s = insert_after_hero(s, '<div class="hub-strip" data-hub-topics-strip></div>')
    if fn == "updates.html" and "data-hub-feed" not in s:
        archive = '''<section class="section section-white hub-updates-archive" id="hub-feed-archive">
  <div class="wrap">
    <div class="section-head">
      <div>
        <div class="section-kicker">FEED ARCHIVE <b data-zh="滚动动态归档" data-en="Rolling feed archive">滚动动态归档</b></div>
        <h2 class="section-title" data-zh="所有滚动动态，按三级分类治理并自动去重" data-en="Every rolling update, classified in 3 levels and deduplicated">所有滚动动态，按三级分类治理并自动去重</h2>
        <p class="section-desc" data-zh="运营日志、GitHub/Gitee 提交、Release、图库上传、社区与论坛的新消息都持续滚入这里；NLP 分类器把它们归入 8 个内容域，重复推送自动合并，可按类型、内容域或关键词筛选。" data-en="Ops logs, GitHub/Gitee commits, releases, gallery uploads, community and forum posts keep rolling in. The NLP classifier files them under 8 domains, merges duplicate pushes, and lets you filter by type, domain or keyword.">运营日志、GitHub/Gitee 提交、Release、图库上传、社区与论坛的新消息都持续滚入这里；NLP 分类器把它们归入 8 个内容域，重复推送自动合并，可按类型、内容域或关键词筛选。</p>
      </div>
      <a class="section-link" href="topics.html" data-zh="按主题叶看动态" data-en="Browse updates by topic">按主题叶看动态 →</a>
    </div>
    <div class="hub-panel hub-feed-archive-panel" data-hub-feed></div>
  </div>
</section>
'''
        assert "</main>" in s
        s = s.replace("</main>", archive + "</main>", 1)
    write(fp, s)
    print(fn, "updated", len(s))

# ---------------- capability/*.html ----------------
cap_dir = os.path.join(W, "capability")
if os.path.isdir(cap_dir):
    for fn in sorted(os.listdir(cap_dir)):
        if not fn.endswith(".html"):
            continue
        fp = os.path.join(cap_dir, fn)
        s = read(fp)
        s = add_hub_assets(s, "../")
        write(fp, s)
    print("capability pages updated:", len([f for f in os.listdir(cap_dir) if f.endswith('.html')]))

# ---------------- append small CSS bits ----------------
css_path = os.path.join(W, "assets", "content-hub.css")
css = read(css_path)
extra_css = '''
/* Homepage content-map CTA row */
.hub-home-cta { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
.hub-home-card h3 a { color: inherit; }
.hub-home-card h3 a:hover { color: var(--jade); }
.hub-home-section .hub-home-guide { margin-bottom: 16px; }
.hub-updates-archive .hub-panel { padding: 18px 20px; }
.hub-updates-archive .hub-toolbar { margin-bottom: 12px; }
'''
if ".hub-home-cta" not in css:
    css += extra_css
    write(css_path, css)
    print("css appended")
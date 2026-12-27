# -*- coding: utf-8 -*-
"""Generate topics.html / search.html for staging (idempotent)."""
import os, re, sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = os.path.join(ROOT, "wwwroot")


def read(name):
    return open(os.path.join(W, name), encoding="utf-8-sig").read()


def write(name, s):
    with open(os.path.join(W, name), "w", encoding="utf-8") as f:
        f.write(s)


index = read("index.html")
header = re.search(r'<header class="site-header">[\s\S]*?</header>', index).group(0).replace(' class="active" href="index.html"', ' href="index.html"')
footer = re.search(r'<footer class="site-footer">[\s\S]*?</footer>', index).group(0)


def head(title, desc, canonical):
    return f'''<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title}</title>
  <meta name="description" content="{desc}">
  <link rel="canonical" href="https://example.com/{canonical}">
  <meta name="theme-color" content="#0c1210" id="theme-color-meta">
  <script>(function(){{try{{var k="zstudio-theme",t=localStorage.getItem(k);if(t!=="dark"&&t!=="light"){{t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}}document.documentElement.setAttribute("data-theme",t);}}catch(e){{document.documentElement.setAttribute("data-theme","light");}}}})();(function(){{try{{var q=new URLSearchParams(location.search).get("lang"),l=q||localStorage.getItem("zstudio-lang")||"zh";if(l!=="en")l="zh";if(q==="zh"||q==="en")localStorage.setItem("zstudio-lang",l);document.documentElement.lang=l==="en"?"en":"zh-CN";document.documentElement.setAttribute("data-lang",l);}}catch(e){{document.documentElement.setAttribute("data-lang","zh");}}}})();</script>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Z-Studio">
  <meta property="og:title" content="{title}">
  <meta property="og:description" content="{desc}">
  <meta property="og:url" content="https://example.com/{canonical}">
  <meta property="og:image" content="https://example.com/assets/og-cover.jpg">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" href="assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="assets/site.css">
  <link rel="stylesheet" href="assets/content-hub.css">
</head>
<body>
{header}
'''

TOPICS_META_ZH = ('<span class="meta-pill"><b>8</b> 一级内容域</span>'
                  '<span class="meta-pill"><b>23</b> 二级场景族</span>'
                  '<span class="meta-pill"><b>48</b> 三级主题叶</span>'
                  '<span class="meta-pill">推荐引擎按画像排序</span>')
TOPICS_META_EN = ('<span class="meta-pill"><b>8</b> domains</span>'
                  '<span class="meta-pill"><b>23</b> scenario families</span>'
                  '<span class="meta-pill"><b>48</b> leaf topics</span>'
                  '<span class="meta-pill">Ranked by profile</span>')

TOPICS = head(
    "内容地图 · 三级分类 · Z-Studio",
    "Z-Studio 全站内容地图：8 个一级内容域、23 个二级场景族、48 个三级主题叶。按分类浏览所有能力、方案、开源项目、真实截图、更新动态与社区讨论。",
    "topics.html") + f'''
<main data-hub-page="topics">
  <section class="page-hero">
    <div class="wrap">
      <div class="breadcrumb"><a href="index.html">首页</a><i>/</i><span data-hub-crumb>内容地图</span></div>
      <span class="eyebrow">CONTENT MAP · 3-LEVEL TAXONOMY</span>
      <h1 data-hub-title>内容地图</h1>
      <p data-hub-sub>按“内容域 → 场景族 → 主题叶”三级查找。所有能力、方案、开源项目、真实截图、更新动态与论坛内容，都按同一套分类整理。</p>
      <div class="page-hero-meta" data-hub-i18n-html data-zh-html='{TOPICS_META_ZH}' data-en-html='{TOPICS_META_EN}'>
        {TOPICS_META_ZH}
      </div>
      <form class="hub-hero-search" action="search.html" method="get" role="search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input type="search" name="q" placeholder="直接描述你的问题，例如：语音合成、视觉质检、zchart" data-hub-ph-zh="直接描述你的问题，例如：语音合成、视觉质检、zchart" data-hub-ph-en="Describe your problem, e.g. TTS, visual inspection, zchart" aria-label="全站搜索">
        <button type="submit" data-hub-i18n data-zh="全站搜索" data-en="Search">全站搜索</button>
      </form>
      <div class="hub-hero-quick">
        <span data-hub-i18n data-zh="热门入口" data-en="Popular entry points">热门入口</span>
        <a href="search.html?q=语音合成" data-hub-i18n data-zh="语音合成" data-en="Speech synthesis">语音合成</a>
        <a href="search.html?q=视觉质检" data-hub-i18n data-zh="视觉质检" data-en="Visual inspection">视觉质检</a>
        <a href="search.html?q=LingoFuse">LingoFuse</a>
        <a href="search.html?q=Z-AgentHub">Z-AgentHub</a>
        <a href="search.html?q=截图" data-hub-i18n data-zh="真实截图" data-en="Screenshots">真实截图</a>
        <a href="search.html?q=安装包" data-hub-i18n data-zh="下载与安装" data-en="Downloads &amp; install">下载与安装</a>
      </div>
    </div>
  </section>
  <section class="section section-paper hub-section">
    <div class="wrap hub-layout">
      <aside class="hub-side" data-hub-side aria-label="三级分类导航">
        <div class="hub-state">加载分类…</div>
      </aside>
      <div class="hub-main" data-hub-main>
        <div class="hub-state">内容地图加载中…</div>
      </div>
    </div>
  </section>
</main>
''' + footer + '''
  <script src="assets/i18n-en.js" defer></script>
  <script src="assets/site.js?v=20261225c" defer></script>
  <script src="assets/content-hub.js?v=20261225a" defer></script>
</body>
</html>
'''

SEARCH = head(
    "全站搜索 · Z-Studio",
    "用自然语言搜索 Z-Studio 全站：能力、行业方案、开源项目、模块、真实截图、更新动态与社区论坛。自动识别意图，按三级分类与用户画像匹配结果。",
    "search.html") + '''
<main data-hub-page="search">
  <section class="page-hero">
    <div class="wrap">
      <div class="breadcrumb"><a href="index.html">首页</a><i>/</i><span data-hub-i18n data-zh="全站搜索" data-en="Search">全站搜索</span></div>
      <span class="eyebrow">NLP SEARCH · FULL-SITE DISCOVERY</span>
      <h1 data-hub-i18n data-zh="说出你要解决的问题" data-en="Describe the problem you want to solve">说出你要解决的问题</h1>
      <p data-hub-i18n data-zh="系统会识别你的意图、扩展到同义词，并同时检索能力、方案、项目、模块、真实截图、更新动态与社区讨论；结果按画像与相关性排序。" data-en="We detect your intent, expand synonyms, and search capabilities, solutions, projects, modules, screenshots, updates and community threads at once — ranked by your profile and relevance.">系统会识别你的意图、扩展到同义词，并同时检索能力、方案、项目、模块、真实截图、更新动态与社区讨论；结果按画像与相关性排序。</p>
      <form class="hub-hero-search" data-hub-search-form action="search.html" method="get" role="search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
        <input type="search" name="q" placeholder="例如：把录音转成文字、需要 Python 下载源、看 Z-Chart 截图…" data-hub-ph-zh="例如：把录音转成文字、需要 Python 下载源、看 Z-Chart 截图…" data-hub-ph-en="e.g. speech to text, Python download source, Z-Chart screenshots…" aria-label="全站搜索" autocomplete="off">
        <button type="submit" data-hub-i18n data-zh="搜索" data-en="Search">搜索</button>
      </form>
      <div class="hub-hero-quick">
        <span data-hub-i18n data-zh="热门搜索" data-en="Popular searches">热门搜索</span>
        <a href="search.html?q=语音合成" data-hub-i18n data-zh="语音合成" data-en="Speech synthesis">语音合成</a>
        <a href="search.html?q=语音识别" data-hub-i18n data-zh="语音识别" data-en="Speech recognition">语音识别</a>
        <a href="search.html?q=Z-Chart">Z-Chart</a>
        <a href="search.html?q=视觉质检" data-hub-i18n data-zh="视觉质检" data-en="Visual inspection">视觉质检</a>
        <a href="search.html?q=LingoFuse">LingoFuse</a>
        <a href="search.html?q=字幕" data-hub-i18n data-zh="字幕" data-en="Captions">字幕</a>
      </div>
    </div>
  </section>
  <section class="section section-paper hub-section">
    <div class="wrap hub-layout-single">
      <div class="hub-main">
        <div class="hub-toolbar">
          <div class="filter-chips" data-hub-search-kinds role="group" aria-label="按内容类型筛选"></div>
          <a class="hub-count" href="topics.html" data-hub-i18n data-zh="按三级分类浏览内容地图 →" data-en="Browse the 3-level content map →">按三级分类浏览内容地图 →</a>
        </div>
        <div class="hub-search-summary" data-hub-search-meta>全站搜索</div>
        <div class="hub-search-summary" data-hub-search-intents style="margin-top:-8px"></div>
        <div data-hub-search-results></div>
        <div class="hub-loadmore" data-hub-search-more></div>
      </div>
    </div>
  </section>
</main>
''' + footer + '''
  <script src="assets/i18n-en.js" defer></script>
  <script src="assets/site.js?v=20261225c" defer></script>
  <script src="assets/content-hub.js?v=20261225a" defer></script>
</body>
</html>
'''

# Reuse the already-integrated header/footer? header contains active index etc; fine.
write("topics.html", TOPICS)
write("search.html", SEARCH)
print("wrote topics.html", len(TOPICS), "search.html", len(SEARCH))
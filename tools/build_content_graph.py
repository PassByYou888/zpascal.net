# -*- coding: utf-8 -*-
"""Build unified content graph for example.com:
- assets/taxonomy.json      (three-level taxonomy tree + live counts + NLP keyword rules)
- assets/content-index.json (unified searchable/recommendable index across all content kinds)
- site-data/feed-archive.ndjson (durable rolling feed with taxonomy + NLP metadata)

Run from the repository root:
  python -X utf8 tools/build_content_graph.py --root .
"""
import argparse
import collections
import datetime as dt
import hashlib
import html
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from taxonomy_def import TAXONOMY, FALLBACK_BY_L1, DOMAIN_TO_L1, L1_PERSONAS, flatten

L1S, L2S, L3S, L3_PATHS = flatten()

# ---------------------------------------------------------------------------
# Explicit product/repo → L3 mapping (authoritative for static assets)
# ---------------------------------------------------------------------------
CAP_TO_L3 = {
    "zstudio-desktop": "desktop-workbench",
    "zinstaller": "delivery-installer",
    "zexpression": "logic-expression",
    "tts-studio": "tts-engines",
    "asr-sensevoice": "asr-local",
    "asr-whispercpp": "asr-local",
    "ctranslate2": "lang-translate",
    "zchinese": "lang-chinese",
    "ztts-kokoro": "tts-engines",
    "ztts-melotts": "tts-engines",
    "ztts-cosyvoice2": "tts-clone",
    "ztts-chatterbox": "tts-clone",
    "ztts-voxcpm2": "tts-engines",
    "ztts-spark-tts": "tts-clone",
    "ztts-gpt-sovits": "tts-clone",
    "ztts-indextts2": "tts-clone",
    "caption-studio": "caption-zh",
    "sam3-pascal": "segment-sam",
    "cvtool": "cv-units",
    "chart-overview": "viz-charts",
    "zdb2-suite": "apps-storage",
    "laya-earnedvalue": "apps-decision",
    "zcrawl-lf": "collect-crawl",
    "zscrapling-lf": "collect-crawl",
    "ztrafilatura-lf": "collect-extract",
    "zytdlp-lf": "collect-video",
    "zcolly-lf": "collect-crawl",
    "mediakit-streamlab": "stream-io",
    "h265-codec": "codec-h265",
    "h264-codec": "codec-h264",
    "miniaudio": "audio-engine",
    "ffmpeg-binding": "media-ffmpeg",
    "vision-gauge": "quality-measure",
    "spc-control": "quality-spc",
    "mqtt": "protocol-mqtt",
    "lingofuse": "crosslang-rpc",
}

# Distribution module names → L3
MODULE_TO_L3 = {
    "z-studio": "desktop-workbench",
    "tts-lf": "tts-engines",
    "zasr-sensevoice": "asr-local",
    "zasr-whispercpp": "asr-local",
    "ctranslate2-lf": "lang-translate",
    "zchinese": "lang-chinese",
    "zcaption-lf": "caption-zh",
    "sam3.pascal": "segment-sam",
    "z-cvtool": "cv-units",
    "z-chart": "viz-charts",
    "zdb2.0": "apps-storage",
    "layaforpascal": "apps-decision",
    "zanalysis": "quality-measure",
    "z-mediakit": "stream-io",
    "z-h265": "codec-h265",
    "z-h264": "codec-h264",
    "miniaudioportpascal": "audio-engine",
    "ffmpeg-9.0.2-forpascal": "media-ffmpeg",
    "z-mqtt": "protocol-mqtt",
    "zexpression": "logic-expression",
    "zinstaller2.0": "delivery-installer",
    "z-agenthub": "agents-client",
    "z-nlp": "lang-chinese",
    "z-raster": "media-raster",
    "zasr-fireredasr2": "asr-multilingual",
    "zasr-qwen3-asr": "asr-multilingual",
    "zasr-sherpa-onnx": "asr-multilingual",
    "zasr-vosk-api": "asr-multilingual",
    "zgameware": "apps-game",
    "znetv2": "protocol-network",
    "zvision": "cv-pipeline",
}

SOLUTION_TO_L3 = {
    "industrial-vision": "solution-industrial-vision",
    "voice-production": "solution-voice-production",
    "image-assets": "solution-image-assets",
    "media-streaming": "solution-media-streaming",
    "data-operations": "solution-data-operations",
    "desktop-delivery": "solution-desktop-delivery",
}

# Aliases (normalized, lowercase, strip PassByYou888/ and .git) → L3 leaf
ALIAS_TO_L3 = {}
for _src in (CAP_TO_L3, MODULE_TO_L3):
    for _k, _v in _src.items():
        ALIAS_TO_L3[re.sub(r"[^a-z0-9.]+", "", _k.lower())] = _v
for _k, _v in SOLUTION_TO_L3.items():
    ALIAS_TO_L3[re.sub(r"[^a-z0-9.]+", "", _k.lower())] = _v

# Extra aliases observed in repo names / titles / dynamic logs
_EXTRA_ALIASES = {
    "zstudio": "desktop-workbench", "zstudio-desktop": "desktop-workbench", "z-studio": "desktop-workbench",
    "tts-lf": "tts-engines", "tts": "tts-engines", "ztts": "tts-engines",
    "ztts-kokoro": "tts-engines", "ztts-melotts": "tts-engines", "ztts-voxcpm2": "tts-engines",
    "ztts-cosyvoice2": "tts-clone", "ztts-chatterbox": "tts-clone", "ztts-spark-tts": "tts-clone",
    "ztts-gpt-sovits": "tts-clone", "ztts-indextts2": "tts-clone",
    "zasr-sensevoice": "asr-local", "zasr-whispercpp": "asr-local", "whispercpp": "asr-local",
    "ctranslate2-lf": "lang-translate", "zchinese": "lang-chinese", "z-nlp": "lang-chinese",
    "zcaption-lf": "caption-zh", "zcaption": "caption-zh", "sam3.pascal": "segment-sam", "sam3": "segment-sam",
    "z-cvtool": "cv-units", "cvtool": "cv-units", "zvision": "cv-pipeline",
    "z-chart": "viz-charts", "zdb2.0": "apps-storage", "zdb2": "apps-storage",
    "layaforpascal": "apps-decision", "laya": "apps-decision", "zgameware": "apps-game",
    "zcrawl-lf": "collect-crawl", "zcolly-lf": "collect-crawl", "zscrapling-lf": "collect-crawl",
    "ztrafilatura-lf": "collect-extract", "zytdlp-lf": "collect-video",
    "z-mediakit": "stream-io", "z-mediakit": "stream-io", "z-raster": "media-raster",
    "ffmpeg-9.0.2-forpascal": "media-ffmpeg", "z-h264": "codec-h264", "z-h265": "codec-h265",
    "miniaudioportpascal": "audio-engine", "z-mqtt": "protocol-mqtt", "znetv2": "protocol-network",
    "zanalysis": "quality-measure", "zanalysis-spc": "quality-spc",
    "lingofuse": "crosslang-rpc", "lingofuse-tools": "crosslang-abi", "lingofusetools": "crosslang-abi",
    "z-agenthub": "agents-client", "zagenthub": "agents-client", "z-agenthub-core": "agents-client",
    "zexpression": "logic-expression", "zinstaller2.0": "delivery-installer", "zinstaller": "delivery-installer",
}
ALIAS_TO_L3.update({re.sub(r"[^a-z0-9.]+", "", k.lower()): v for k, v in _EXTRA_ALIASES.items()})

# Normalize keywords in taxonomy: precompute lists for speed
L3_RULES = []
for _l3id, (_l1, _l2, _node) in L3S.items():
    kws = []
    seen = set()
    for kw in _node.get("keywords", []):
        nk = kw.strip().lower()
        if nk and nk not in seen:
            seen.add(nk); kws.append(kw.strip())
    L3_RULES.append((_l3id, _l1, _l2, kws, _node))

L2_KEYWORDS = {k: v[1].get("keywords", []) for k, v in L2S.items()}
L1_KEYWORDS = {k: v.get("keywords", []) for k, v in L1S.items()}

# Generic words are down-weighted in the classifier so specific entities win.
GENERIC_KWS = {
    "更新", "发布", "版本", "动态", "推荐", "搜索", "数据", "网站", "社区", "平台", "论坛", "方案", "项目", "功能",
    "桌面", "语音", "图像", "视觉", "媒体", "工业", "系统", "网络", "服务", "引擎", "工作台", "应用", "工具", "文档",
    "教程", "指南", "体验", "支持", "开源", "发布", "安装包", "主题", "安装器", "打包", "发布", "安装向导", "流程",
    "业务", "决策", "网站", "站点", "运营", "分类", "导航", "引导", "入口", "怎么用", "经验", "交流", "活动",
    "update", "release", "publish", "new", "version", "site", "website", "platform", "community", "project",
    "demo", "data", "search", "recommend", "guide", "how to", "fix", "issue", "feedback", "sync", "push",
    "client", "agent", "codec", "audio", "video", "image", "vision", "voice", "speech", "translation",
    "segmentation", "caption", "chart", "visualization", "dashboard", "crawler", "scraping", "extraction",
    "streaming", "network", "protocol", "runtime", "expression", "workflow", "installer", "desktop",
    "github", "gitee", "git", "repo", "repository", "commit", "commits", "push", "sync", "mirror", "readme",
    "开源", "仓库", "提交", "推送", "同步", "双端同步", "镜像", "维护", "合规", "release page", "releases",
}

CJK_RE = re.compile(r"[\u4e00-\u9fff]+")
TOKEN_RE = re.compile(r"[a-z0-9][a-z0-9_.+#-]*|[\u4e00-\u9fff]{2,}")
STOP_EN = {
    "the", "and", "for", "with", "from", "that", "this", "into", "over", "after", "before", "under", "about",
    "are", "was", "were", "has", "have", "had", "not", "but", "can", "will", "all", "any", "its", "our",
    "you", "your", "via", "per", "one", "two", "new", "now", "using", "used", "based", "more", "than",
    "site", "page", "file", "files", "code", "test", "tests", "pass", "passed", "true", "false", "null",
    "http", "https", "com", "github", "gitee", "www", "html", "json", "png", "jpg", "md",
}
STOP_ZH = {"我们", "他们", "这个", "那个", "一个", "可以", "已经", "以及", "进行", "通过", "支持", "提供", "使用", "所有", "当前", "现在", "今天", "相关", "内容", "问题", "方式", "完成", "实现", "开始", "工作", "需要", "没有", "就是", "不是", "还是", "这些", "那些"}


def now_iso():
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).isoformat(timespec="seconds")


def clean_text(v):
    if v is None:
        return ""
    s = html.unescape(str(v))
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def norm_ascii(s):
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def repo_alias(v):
    if not v:
        return ""
    s = str(v).strip().lower()
    s = re.sub(r"^https?://(www\.)?(github\.com|gitee\.com)/", "", s)
    s = re.sub(r"\.git$", "", s)
    parts = [p for p in s.split("/") if p]
    name = parts[-1] if parts else s
    return norm_ascii(name)


def path_of(l3):
    return L3_PATHS[l3]


def hit_keyword(text_l, kw):
    """Case-insensitive keyword match with boundaries for Latin tokens."""
    if not kw:
        return False
    k = kw.strip().lower()
    if not k:
        return False
    if re.search(r"[\u4e00-\u9fff]", k):
        return k in text_l
    # Latin/number keyword
    esc = re.escape(k)
    if re.match(r"^[a-z0-9]", k) and re.match(r"^[a-z0-9]", k):
        return re.search(r"(?<![a-z0-9])" + esc + r"(?![a-z0-9])", text_l) is not None
    return k in text_l


def kw_weight(kw):
    k = kw.strip().lower()
    w = 0.55 + min(len(k), 16) * 0.055
    if k in GENERIC_KWS:
        w *= 0.32
    # Specific identifiers with digits / hyphens / mixed case are strong signals
    if re.search(r"[a-z]-[a-z0-9]|[0-9]|\.", k) and len(k) >= 4:
        w *= 1.35
    return w


def classify(text, kind="", domain="", caps=None, repo="", product="", hint_l2="", hint_l3="", allow_direct=True, title=""):
    """Return dict(path=(l1,l2,l3), l1, l2, l3, conf, signals, keywords, scores)."""
    caps = caps or []
    # 1) Direct authoritative mappings
    if allow_direct:
        for cap in caps:
            if cap in CAP_TO_L3:
                l3 = CAP_TO_L3[cap]; a, b, c = path_of(l3)
                return _result(a, b, c, 1.0, ["cap:" + cap], [cap], {l3: 10.0})
        ra = repo_alias(repo)
        if ra and ra in ALIAS_TO_L3:
            l3 = ALIAS_TO_L3[ra]; a, b, c = path_of(l3)
            return _result(a, b, c, 0.98, ["repo:" + ra], [ra], {l3: 9.5})
        if product:
            pa = norm_ascii(product)
            if pa in ALIAS_TO_L3:
                l3 = ALIAS_TO_L3[pa]; a, b, c = path_of(l3)
                return _result(a, b, c, 0.98, ["product:" + product], [product], {l3: 9.5})
            # try token subset of product (e.g. "zAnalysis · SPC" -> zanalysis + spc)
            pl = product.lower()
            if "spc" in pl and "zanalysis" in norm_ascii(pl):
                l3 = "quality-spc"; a, b, c = path_of(l3)
                return _result(a, b, c, 0.95, ["product:zAnalysis-SPC"], ["SPC"], {l3: 9.0})

    text_l = (text or "").lower()
    title_l = (title or "").lower()
    combined_l = (title_l + " " + text_l).strip()
    l3_scores = {}
    l3_signals = {}
    for l3id, l1id, l2id, kws, node in L3_RULES:
        s = 0.0
        hits = []
        for kw in kws:
            in_t = hit_keyword(title_l, kw)
            in_b = hit_keyword(text_l, kw)
            if in_t or in_b:
                w = kw_weight(kw)
                # Title matches are stronger than summary-only mentions
                mult = 2.15 if (in_t and in_b) else (1.75 if in_t else 0.75)
                s += w * mult
                hits.append(kw)
        if s > 0:
            l3_scores[l3id] = s
            l3_signals[l3id] = sorted(set(hits), key=lambda x: (-kw_weight(x), x))[:4]

    # L2 and L1 keyword bonuses (distributed to their L3 children)
    l2_bonus = {}
    for l2id, kws in L2_KEYWORDS.items():
        b = 0.0
        for kw in kws:
            in_t = hit_keyword(title_l, kw)
            in_b = hit_keyword(text_l, kw)
            if in_t or in_b:
                b += kw_weight(kw) * (0.78 if in_t else 0.36)
        l2_bonus[l2id] = min(b, 3.6)
    l1_bonus = {}
    for l1id, kws in L1_KEYWORDS.items():
        b = 0.0
        for kw in kws:
            in_t = hit_keyword(title_l, kw)
            in_b = hit_keyword(text_l, kw)
            if in_t or in_b:
                b += kw_weight(kw) * (0.3 if in_t else 0.13)
        l1_bonus[l1id] = min(b, 1.6)

    # Apply bonuses to all L3s so domain-level matches can surface
    for l3id, (l1id, l2id, node) in L3S.items():
        bonus = l2_bonus.get(l2id, 0.0) + l1_bonus.get(l1id, 0.0)
        if bonus > 0:
            l3_scores[l3id] = l3_scores.get(l3id, 0.0) + bonus

    # Kind / domain priors
    if domain and domain in DOMAIN_TO_L1:
        dl = DOMAIN_TO_L1[domain]
        for l3id, (l1id, l2id, node) in L3S.items():
            if l1id == dl:
                l3_scores[l3id] = l3_scores.get(l3id, 0.0) + 0.45
    if hint_l3 and hint_l3 in L3S:
        l3_scores[hint_l3] = l3_scores.get(hint_l3, 0.0) + 4.0
    elif hint_l2 and hint_l2 in L2S:
        for l3id, (l1id, l2id, node) in L3S.items():
            if l2id == hint_l2:
                l3_scores[l3id] = l3_scores.get(l3id, 0.0) + 1.8

    # Kind defaults for no-signal cases
    default_l3 = None
    if kind == "forum":
        default_l3 = "community-qa"
    elif kind in ("community",):
        default_l3 = "community-events"
    elif kind in ("update", "live"):
        default_l3 = "site-updates"
    elif kind == "image":
        if domain in DOMAIN_TO_L1:
            default_l3 = FALLBACK_BY_L1[DOMAIN_TO_L1[domain]][2]
        else:
            default_l3 = "desktop-workbench"
    else:
        default_l3 = "desktop-workbench"

    if not l3_scores or max(l3_scores.values()) < 0.35:
        l3 = default_l3
        l1, l2, _ = path_of(l3)
        return _result(l1, l2, l3, 0.35 if kind not in ("update", "live", "forum") else 0.3,
                       ["fallback:" + kind], _extract_keywords(text), {l3: l3_scores.get(l3, 0.0)})

    ranked = sorted(l3_scores.items(), key=lambda kv: (-kv[1], kv[0]))
    top_l3, top = ranked[0]
    second = ranked[1][1] if len(ranked) > 1 else 0.0
    # Generic-only guard: if winner is site-updates and any tech domain has comparable score, prefer tech
    if top_l3 == "site-updates":
        tech = [(k, v) for k, v in ranked if path_of(k)[0] != "platform"]
        if tech and tech[0][1] >= top * 0.78:
            top_l3, top = tech[0]
            second = max([v for k, v in ranked if k != top_l3] or [0.0])
    l1, l2, _ = path_of(top_l3)
    conf = max(0.32, min(0.99, top / (top + second + 0.5)))
    signals = l3_signals.get(top_l3) or _extract_keywords(text)[:4]
    # Make sure signals has at least one item
    if not signals:
        signals = [top_l3]
    return _result(l1, l2, top_l3, round(conf, 3), signals, _extract_keywords(text), dict(ranked[:5]))


def _result(l1, l2, l3, conf, signals, keywords, scores):
    return {
        "l1": l1, "l2": l2, "l3": l3, "path": [l1, l2, l3],
        "conf": conf, "signals": signals[:6], "keywords": keywords[:10], "scores": scores,
    }


def _extract_keywords(text, limit=10):
    if not text:
        return []
    t = text.lower()
    toks = []
    # English tokens
    for m in re.findall(r"[a-z][a-z0-9_.+#-]{1,30}", t):
        if m in STOP_EN or len(m) < 2:
            continue
        toks.append(m)
    # Chinese chunks: include full 2-6 character terms via n-grams (rough)
    for chunk in CJK_RE.findall(t):
        if len(chunk) < 2:
            continue
        if len(chunk) <= 6 and chunk not in STOP_ZH:
            toks.append(chunk)
        else:
            for n in (4, 3, 2):
                if len(chunk) >= n:
                    for i in range(0, len(chunk) - n + 1, max(1, n - 1)):
                        g = chunk[i:i + n]
                        if g not in STOP_ZH:
                            toks.append(g)
    counts = collections.Counter(toks)
    # Prefer product-like tokens (digits/hyphen/mixed)
    def score(kv):
        k, c = kv
        boost = 1.0
        if re.search(r"[0-9]", k) or "-" in k or "." in k:
            boost += 0.7
        if len(k) >= 4:
            boost += 0.25
        return c * boost
    return [k for k, _ in sorted(counts.items(), key=score, reverse=True)[:limit]]


def derive_path_for_known(kind, item):
    """Direct mapping for catalog/module/solution/project; returns classify() dict or None."""
    if kind == "capability":
        cid = item.get("id") or item.get("slug")
        if cid in CAP_TO_L3:
            a, b, c = path_of(CAP_TO_L3[cid])
            return _result(a, b, c, 1.0, ["cap:" + cid], [cid], {c: 10.0})
    elif kind == "module":
        mid = item.get("id") or (item.get("module") or {}).get("name") or item.get("title")
        na = norm_ascii(mid)
        if na in ALIAS_TO_L3:
            l3 = ALIAS_TO_L3[na]; a, b, c = path_of(l3)
            return _result(a, b, c, 1.0, ["module:" + str(mid)], [str(mid)], {c: 10.0})
    elif kind == "solution":
        sid = item.get("id") or item.get("slug")
        if sid in SOLUTION_TO_L3:
            l3 = SOLUTION_TO_L3[sid]; a, b, c = path_of(l3)
            return _result(a, b, c, 1.0, ["solution:" + sid], [sid], {c: 10.0})
    elif kind == "project":
        dp = item.get("detailPath") or ""
        m = re.search(r"capability/([a-z0-9-]+)\.html", dp)
        if m and m.group(1) in CAP_TO_L3:
            l3 = CAP_TO_L3[m.group(1)]; a, b, c = path_of(l3)
            return _result(a, b, c, 1.0, ["detail:" + m.group(1)], [m.group(1)], {c: 10.0})
    return None


def slug_id(s):
    s = str(s or "").strip().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s or hashlib.sha1(str(s).encode("utf-8")).hexdigest()[:10]


def detect_lang(text):
    if not text:
        return "zh"
    cjk = len(re.findall(r"[\u4e00-\u9fff]", text))
    lat = len(re.findall(r"[A-Za-z]", text))
    if cjk == 0 and lat > 0:
        return "en"
    if lat > cjk * 2.2 and cjk > 0:
        return "en"
    return "zh"


def text_blob(*parts):
    return " ".join(clean_text(p) for p in parts if p)


def iso_date(v, fallback=None):
    if not v:
        return fallback
    s = str(v).strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
        return s + "T00:00:00.000Z"
    return s if "T" in s else fallback


def epoch(v):
    try:
        return dt.datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp()
    except Exception:
        return 0.0


def build(root):
    W = os.path.join(root, "wwwroot")
    D = os.path.join(root, "zforum", "data", "site-data")
    OUT_W = os.path.join(W, "assets")
    os.makedirs(OUT_W, exist_ok=True)
    os.makedirs(D, exist_ok=True)

    def rj(path, fallback=None):
        try:
            return json.loads(open(path, encoding="utf-8-sig").read())
        except Exception as e:
            print("[warn] read fail", path, e)
            return fallback

    catalog = rj(os.path.join(W, "catalog.json"), {"items": []})
    solutions = rj(os.path.join(W, "solutions.json"), {"items": []})
    distribution = rj(os.path.join(W, "assets", "distribution.json"), {"items": []})
    gallery = rj(os.path.join(W, "assets", "gallery.json"), {"items": []})
    content = rj(os.path.join(D, "content.json"), {})
    projects = rj(os.path.join(D, "projects.json"), {"items": []})
    updates = rj(os.path.join(D, "updates.json"), {"items": []})
    live = rj(os.path.join(D, "live.json"), {"items": [], "community": []})
    forum = rj(os.path.join(root, "zforum", "data", "forum.json"), {"threads": [], "users": []})

    cat_items = catalog.get("items", [])
    sol_items = solutions.get("items", [])
    dist_items = distribution.get("items", [])
    gal_items = list(gallery.get("items", []))
    # Merge ops-pushed gallery overrides from content.json (gallery push / remove tombstones)
    try:
        _grem = set(content.get("galleryRemoved") or [])
        if _grem:
            gal_items = [g for g in gal_items if g.get("id") not in _grem]
        _gmap = {g.get("id"): i for i, g in enumerate(gal_items) if g.get("id")}
        for _og in (content.get("gallery") or []):
            if not isinstance(_og, dict) or _og.get("id") in _grem:
                continue
            _g = dict(_og)
            _g["src"] = _g.get("src") or _g.get("image") or _g.get("thumb") or ""
            _g["thumb"] = _g.get("thumb") or _g["src"]
            _ru = _g.get("repo_url") or ""
            if _ru and not _ru.startswith("http"):
                _ru = "https://github.com/" + _ru.lstrip("/")
            _g["repo_url"] = _ru
            if _g.get("id") in _gmap:
                gal_items[_gmap[_g["id"]]] = _g
            else:
                _gmap[_g.get("id")] = len(gal_items)
                gal_items.append(_g)
        print("[info] gallery items incl. ops overrides:", len(gal_items))
    except Exception as _e:
        print("[warn] content gallery merge failed", _e)
    proj_items = projects.get("items", [])
    upd_items = updates.get("items", [])
    live_items = live.get("items", [])
    comm_items = live.get("community", [])
    forum_threads = forum.get("threads", [])

    # Distribution lookup
    dist_cap = {x["id"]: x for x in dist_items if x.get("kind") == "capability"}
    dist_mod = {x["id"]: x for x in dist_items if x.get("kind") == "module"}
    dist_sol = {x["id"]: x for x in dist_items if x.get("kind") == "solution"}

    index = []

    def add_item(kind, ref_id, title, title_en, summary, summary_en, url, image, domain,
                 path_info, keywords=None, badges=None, repo=None, github=None, gitee=None,
                 date=None, importance=0.5, extra=None):
        l1, l2, l3 = path_info["path"]
        it = {
            "id": kind + ":" + str(ref_id),
            "kind": kind,
            "ref": str(ref_id),
            "title": clean_text(title),
            "title_en": clean_text(title_en),
            "summary": clean_text(summary)[:520],
            "summary_en": clean_text(summary_en)[:520],
            "url": url or "#",
            "image": image or "",
            "domain": domain or l1,
            "l1": l1, "l2": l2, "l3": l3,
            "path": "|".join([l1, l2, l3]),
            "tags": (path_info.get("signals") or [])[:4],
            "keywords": (keywords or path_info.get("keywords") or [])[:10],
            "conf": path_info.get("conf", 0.5),
            "repo": repo or "",
            "github": github or "",
            "gitee": gitee or "",
            "date": date or "",
            "importance": importance,
        }
        if badges:
            it["badges"] = badges
        if extra:
            it.update(extra)
        index.append(it)
        return it

    # 1) Capabilities -------------------------------------------------------
    for c in cat_items:
        cid = c.get("id") or c.get("slug")
        d = dist_cap.get(cid, {})
        path_info = derive_path_for_known("capability", c) or classify(
            text_blob(c.get("summary"), c.get("summary_en"), c.get("keywords")),
            title=text_blob(c.get("title"), c.get("title_en"), c.get("product")),
            kind="capability", domain=c.get("category", ""), product=c.get("product", ""), repo=c.get("repo", ""))
        kws = []
        for kw in (c.get("keywords") or []):
            if isinstance(kw, str):
                kws.append(kw)
        kws += [c.get("product", ""), c.get("category_name", "")] + path_info.get("keywords", [])
        image = c.get("image") or ""
        if not image and d.get("screenshots"):
            image = d["screenshots"][0].get("src", "")
        add_item("capability", cid, c.get("title") or c.get("product") or cid, c.get("title_en") or "",
                 c.get("summary") or c.get("subtitle") or "", c.get("summary_en") or "",
                 c.get("detail_path") or ("capability/%s.html" % cid), image, c.get("category", ""),
                 path_info, kws, badges=[c.get("category_name", ""), c.get("type", "")],
                 repo=c.get("repo_label") or c.get("product", ""), github=c.get("repo", ""), gitee=c.get("gitee", ""),
                 date=c.get("updated", ""), importance=0.86,
                 extra={"product": c.get("product", ""), "subtitle": c.get("subtitle", ""), "subtitle_en": c.get("subtitle_en", ""),
                        "dist_id": cid, "l1_name": L1S[path_info["path"][0]]["name_zh"]})

    # 2) Distribution modules -------------------------------------------------
    for m in dist_items:
        if m.get("kind") != "module":
            continue
        mid = m.get("id")
        path_info = derive_path_for_known("module", m) or classify(
            text_blob(m.get("summary"), m.get("summary_en"), (m.get("module") or {}).get("name")),
            title=text_blob(m.get("title"), m.get("title_en"), m.get("product")),
            kind="module", product=(m.get("module") or {}).get("name") or m.get("product") or m.get("title"),
            repo=m.get("github") or "")
        image = ""
        if m.get("screenshots"):
            image = m["screenshots"][0].get("src", "")
        kws = ((m.get("keywords") or []) if isinstance(m.get("keywords"), list) else []) + path_info.get("keywords", [])
        if m.get("module") and isinstance(m["module"], dict):
            kws.append(m["module"].get("name", ""))
        add_item("module", mid, m.get("title") or mid, m.get("title_en") or "",
                 m.get("summary") or "", m.get("summary_en") or "",
                 "dist.html?item=" + str(mid), image, m.get("category", ""), path_info, kws,
                 badges=["模块 / 库", m.get("type", "")], repo=m.get("repo_name") or mid,
                 github=m.get("github", ""), gitee=m.get("gitee", ""), date=m.get("updated", ""),
                 importance=0.62, extra={"product": m.get("title", ""), "dist_id": mid})

    # 3) Solutions ------------------------------------------------------------
    for s in sol_items:
        sid = s.get("id")
        d = dist_sol.get(sid, {})
        path_info = derive_path_for_known("solution", s) or classify(
            text_blob(s.get("description"), s.get("tagline")), title=text_blob(s.get("title"), s.get("tagline")), kind="solution")
        image = ""
        if d.get("screenshots"):
            image = d["screenshots"][0].get("src", "")
        stack = s.get("stack") or []
        cap_names = []
        repo0 = ""
        for cid in stack:
            ci = next((x for x in cat_items if x.get("id") == cid), None)
            if ci:
                cap_names.append(ci.get("product") or ci.get("title") or cid)
                if not repo0:
                    repo0 = ci.get("repo") or ""
        summary = s.get("description") or s.get("tagline") or ""
        add_item("solution", sid, s.get("title") or sid, s.get("title_en") or "", summary,
                 s.get("description_en") or s.get("tagline_en") or "",
                 "solutions.html#" + str(sid), image, "industry", path_info,
                 ["方案", "工作流"] + stack + path_info.get("keywords", []),
                 badges=["行业方案", " / ".join(cap_names[:3])], repo=repo0,
                 date=s.get("updated", ""), importance=0.88,
                 extra={"product": s.get("title", ""), "stack": stack, "outcomes": s.get("outcomes", []),
                        "outcomes_en": s.get("outcomes_en", [])})

    # 4) Projects -------------------------------------------------------------
    for p in proj_items:
        pid = p.get("id") or p.get("repo")
        path_info = derive_path_for_known("project", p) or classify(
            text_blob(p.get("title"), p.get("category")), title=text_blob(p.get("product")), kind="project", repo=p.get("repo") or "")
        gh = p.get("repo") or ""
        summary = p.get("title") or ""
        add_item("project", slug_id(pid), p.get("product") or pid, p.get("product") or "",
                 summary, "", p.get("detailPath") or gh or "projects.html", "", "",
                 path_info, path_info.get("keywords", []),
                 badges=["开源项目", p.get("category", "")], repo=p.get("product") or pid,
                 github=gh, gitee=p.get("gitee") or "", date=((p.get("github") or {}).get("pushedAt") or ""),
                 importance=0.64, extra={"product": p.get("product", ""), "ref_repo": pid,
                                         "stars": (p.get("github") or {}).get("stars", 0)})

    # 5) Gallery images -------------------------------------------------------
    gal_extra = []
    for g in gal_items:
        caps = g.get("caps") or []
        path_info = None
        for cap in caps:
            if cap in CAP_TO_L3:
                l3 = CAP_TO_L3[cap]; a, b, c = path_of(l3)
                path_info = _result(a, b, c, 1.0, ["cap:" + cap], [cap] if cap else [], {c: 10.0})
                break
        if path_info is None:
            path_info = classify(text_blob(g.get("repo"), " ".join(caps or [])), title=text_blob(g.get("title"), g.get("path")),
                                 kind="image", domain=g.get("domain", ""), caps=caps, repo=g.get("repo_url", ""), allow_direct=False)
        gid = g.get("id") or hashlib.sha1((g.get("src") or "").encode()).hexdigest()[:10]
        repo_url = g.get("repo_url") or ""
        add_item("image", gid, g.get("title") or g.get("path") or "Screenshot", "", "", "",
                 "gallery.html?shot=" + str(gid), g.get("src") or "", g.get("domain") or "",
                 path_info, path_info.get("keywords", []) or (caps or []),
                 badges=["真实截图", g.get("repo") or ""], repo=g.get("repo") or "",
                 github=repo_url, date="", importance=0.42,
                 extra={"width": g.get("w") or 0, "height": g.get("h") or 0,
                        "thumb": g.get("thumb") or g.get("src") or "", "cap": caps[0] if caps else "",
                        "ref_src": g.get("src") or "", "repo_slug": g.get("repo_slug") or ""})

    # 6) Updates ----------------------------------------------------------------
    seen_ids = set()
    for i, u in enumerate(upd_items):
        title = u.get("title") or ""
        summary = u.get("summary") or ""
        link = u.get("link") or ""
        tag = u.get("tag") or ""
        repo_hint = ""
        m = re.match(r"https?://(?:www\.)?github\.com/PassByYou888/([^/?#]+)", link)
        if m:
            repo_hint = m.group(1)
        path_info = classify(text_blob(summary, tag, repo_hint), title=title, kind="update", repo=repo_hint)
        if u.get("source") != "auto":
            path_info = _result("platform", "platform-site", "site-updates", 0.95, ["site:manual"], path_info.get("keywords", []), {})
        uid = "upd-" + hashlib.sha1((u.get("date", "") + "|" + title).encode("utf-8")).hexdigest()[:12]
        if uid in seen_ids:
            uid += "-" + str(i)
        seen_ids.add(uid)
        imp = 0.74 if tag in ("发布", "全面更新") else (0.86 if "上线" in title or "全面更新" in tag else 0.58)
        add_item("update", uid, title, u.get("title_en") or "", summary, u.get("summary_en") or "",
                 link if link else "updates.html", u.get("image") or "", "",
                 path_info, path_info.get("keywords", []) + ([tag] if tag else []),
                 badges=[tag or "更新", "站内发布" if u.get("source") != "auto" else "自动同步"],
                 repo=repo_hint, github=link if "github.com" in link else "", gitee=link if "gitee.com" in link else "",
                 date=iso_date(u.get("date"), now_iso()), importance=imp,
                 extra={"source": u.get("source") or "site", "feed_type": "update", "tag": tag})

    # 7) Live items -------------------------------------------------------------
    for i, it in enumerate(live_items):
        title = it.get("title") or it.get("summary") or it.get("text") or ""
        summary = it.get("summary") or it.get("text") or ""
        summary_en = it.get("summary_en") or it.get("text_en") or ""
        link = it.get("link") or ""
        typ = it.get("type") or "message"
        repo_hint = it.get("repo") or ""
        if not repo_hint and "github.com" in link:
            repo_hint = link
        path_info = classify(text_blob(summary, summary_en, it.get("tag"), it.get("repo"),
                                       it.get("cap"), it.get("domain"), repo_hint),
                             title=text_blob(title, it.get("title_en")),
                             kind="live", domain=it.get("domain") if it.get("domain") in DOMAIN_TO_L1 else "",
                             caps=[it.get("cap")] if it.get("cap") else [], repo=repo_hint)
        # image live item without recognized cap falls back to desktop-workbench
        imp = {"message": 0.7, "update": 0.68, "project": 0.5, "image": 0.36, "community": 0.66}.get(typ, 0.5)
        if typ == "update" and ("上线" in title or "发布" in title or "全面更新" in (it.get("tag") or "")):
            imp = 0.76
        if link:
            url = link
        elif typ == "image" and it.get("image"):
            url = "gallery.html?shot=" + str(it.get("id") or "")
        elif typ == "project":
            url = "projects.html"
        elif typ == "update":
            url = "updates.html"
        else:
            url = "community.html"
        add_item("live", it.get("id") or ("live-" + str(i)), title, it.get("title_en") or "",
                 summary, summary_en, url, it.get("image") or "", it.get("domain") if it.get("domain") in DOMAIN_TO_L1 else "",
                 path_info, path_info.get("keywords", []) + ([it.get("tag")] if it.get("tag") else []),
                 badges=[it.get("tag") or typ, it.get("author") or ""], repo=repo_hint,
                 github=link if "github.com" in link else "", gitee=it.get("gitee") or "",
                 date=iso_date(it.get("time"), now_iso()), importance=imp,
                 extra={"source": "live", "source_type": typ, "tag": it.get("tag") or "",
                        "author": it.get("author") or "", "feed_type": typ})

    # 8) Community notes + Forum threads ---------------------------------------
    for c in comm_items:
        path_info = classify(text_blob(c.get("text"), c.get("tag")), title=text_blob(c.get("title"), c.get("text")[:40]), kind="community")
        if re.search(r"社区论坛|邀请码|QQ \u7fa4|群友|社区", (c.get("title") or "") + " " + (c.get("text") or "")[:60]) and path_info["conf"] < 0.72:
            path_info = _result("platform", "platform-community", "community-events", 0.7, ["community"], path_info.get("keywords", []), {})
        add_item("community", c.get("id") or slug_id(c.get("text", "")[:30]),
                 c.get("title") or (clean_text(c.get("text"))[:42]), c.get("title_en") or "",
                 c.get("text") or "", c.get("text_en") or "", c.get("link") or "community.html", "",
                 "", path_info, path_info.get("keywords", []) + [c.get("tag") or "社区"],
                 badges=["社区动态", c.get("author") or ""], repo="", date=iso_date(c.get("time"), now_iso()),
                 importance=0.68, extra={"source": "community", "author": c.get("author") or "",
                                         "author_en": c.get("author_en") or "", "role": c.get("role") or "",
                                         "feed_type": "community", "tag": c.get("tag") or "社区"})

    user_map = {u.get("id"): (u.get("displayName") or u.get("username") or "user") for u in (forum.get("users") or []) if isinstance(u, dict)}
    for t in forum_threads:
        tid = t.get("id")
        body = ""
        posts = t.get("posts") or []
        if posts:
            body = " ".join(p.get("body") or "" for p in posts[:2])
        path_info = classify(text_blob(body, t.get("board")), title=t.get("title"), kind="forum")
        if re.search(r"讨论索引|新人报到|QQ \u7fa4|QQ \u7fa4|只读镜像|community", t.get("title") or "", re.I):
            path_info = _result("platform", "platform-community", "community-qa", 0.72, ["forum:guide"], path_info.get("keywords", []), {})
        elif path_info["conf"] < 0.45 or path_info["l3"] == "site-updates":
            path_info = _result("platform", "platform-community", "community-qa", 0.7,
                                ["forum"], path_info.get("keywords", []), {})
        board = t.get("board") or ""
        add_item("forum", tid, t.get("title") or ("Thread #%s" % tid), "", clean_text(body)[:300], "",
                 "/forum/t/%s" % tid, "", "", path_info, path_info.get("keywords", []) + [board],
                 badges=["论坛", board], repo="", date=iso_date(t.get("createdAt"), now_iso()),
                 importance=0.6, extra={"source": "forum", "author": user_map.get(t.get("authorId"), "member"),
                                         "feed_type": "forum", "tag": board or "论坛", "board": board})

    # -----------------------------------------------------------------------
    # Taxonomy JSON with computed counts
    # -----------------------------------------------------------------------
    def count_tree():
        by_l1 = collections.Counter(); by_l2 = collections.Counter(); by_l3 = collections.Counter()
        kinds_by_l3 = collections.defaultdict(collections.Counter)
        kinds_by_l1 = collections.defaultdict(collections.Counter)
        for it in index:
            by_l1[it["l1"]] += 1; by_l2[it["l2"]] += 1; by_l3[it["l3"]] += 1
            kinds_by_l3[it["l3"]][it["kind"]] += 1
            kinds_by_l1[it["l1"]][it["kind"]] += 1
        return by_l1, by_l2, by_l3, kinds_by_l3, kinds_by_l1

    by_l1, by_l2, by_l3, kinds_by_l3, kinds_by_l1 = count_tree()

    def build_tree():
        out = []
        for a in TAXONOMY:
            node_a = dict(a)
            ch_a = []
            for b in a["children"]:
                node_b = dict(b)
                ch_b = []
                for c in b["children"]:
                    node_c = dict(c)
                    node_c["count"] = by_l3.get(c["id"], 0)
                    node_c["counts_by_kind"] = dict(kinds_by_l3.get(c["id"], {}))
                    node_c["path"] = "|".join([a["id"], b["id"], c["id"]])
                    node_c["url"] = "topics.html?path=" + "%7C".join([a["id"], b["id"], c["id"]])
                    ch_b.append(node_c)
                node_b["children"] = ch_b
                node_b["count"] = by_l2.get(b["id"], 0)
                node_b["url"] = "topics.html?l1=" + a["id"] + "&l2=" + b["id"]
                ch_a.append(node_b)
            node_a["children"] = ch_a
            node_a["count"] = by_l1.get(a["id"], 0)
            node_a["counts_by_kind"] = dict(kinds_by_l1.get(a["id"], {}))
            node_a["url"] = "topics.html?l1=" + a["id"]
            out.append(node_a)
        return out

    persona_defs = [
        {"id": "explorer", "name_zh": "探索者", "name_en": "Explorer", "desc_zh": "第一次来到 Z-Studio，希望先看全景、热门能力与真实截图。", "desc_en": "New to Z-Studio: start with the big picture, popular capabilities and real screenshots."},
        {"id": "developer", "name_zh": "开发者", "name_en": "Developer", "desc_zh": "关注开源仓库、跨语言运行时、桌面工程与可复用的代码模块。", "desc_en": "Focus on open-source repos, cross-language runtimes, desktop engineering and reusable modules."},
        {"id": "industry", "name_zh": "行业用户", "name_en": "Industry user", "desc_zh": "关注可直接落地的行业方案、交付路径与业务结果。", "desc_en": "Focus on deployable industry solutions, delivery paths and business outcomes."},
        {"id": "creator", "name_zh": "内容创作者", "name_en": "Creator", "desc_zh": "关注配音、语音识别、图像素材、视频与流媒体工具。", "desc_en": "Focus on voiceover, speech recognition, visual assets, video and streaming tools."},
        {"id": "researcher", "name_zh": "研究者", "name_en": "Researcher", "desc_zh": "关注算法、模型能力、技术原理与评测数据。", "desc_en": "Focus on algorithms, model capabilities, technical principles and evaluation data."},
    ]
    taxonomy_json = {
        "version": 1,
        "updated": now_iso(),
        "generator": "build_content_graph.py",
        "name_zh": "Z-Studio 全站三级内容分类体系",
        "name_en": "Z-Studio Three-level Content Taxonomy",
        "summary_zh": "8 个一级内容域 / 23 个二级场景族 / 48 个三级主题叶；所有能力、方案、模块、项目、截图、动态、更新日志与论坛内容都归入三级路径。",
        "summary_en": "8 top-level domains / 23 scenario families / 48 leaf topics; every capability, solution, module, project, screenshot, update, live item and forum thread is classified into a three-level path.",
        "levels": [
            {"id": "l1", "name_zh": "内容域", "name_en": "Domain", "desc_zh": "先确定你面对的是哪一类问题。", "desc_en": "Start with the kind of problem you are solving."},
            {"id": "l2", "name_zh": "场景族", "name_en": "Scenario family", "desc_zh": "在同一领域内缩小到具体工作场景。", "desc_en": "Narrow to a concrete workflow within the domain."},
            {"id": "l3", "name_zh": "主题叶", "name_en": "Leaf topic", "desc_zh": "直接落到可用的能力、项目、方案、截图与动态。", "desc_en": "Land on usable capabilities, projects, solutions, screenshots and updates."},
        ],
        "personas": {
            "definitions": persona_defs,
            "l1_weights": L1_PERSONAS,
        },
        "aliases": ALIAS_TO_L3,
        "domain_map": DOMAIN_TO_L1,
        "fallback": FALLBACK_BY_L1,
        "generic_keywords": sorted(GENERIC_KWS),
        "counts": {
            "l1": len(TAXONOMY),
            "l2": sum(len(a["children"]) for a in TAXONOMY),
            "l3": sum(len(b["children"]) for a in TAXONOMY for b in a["children"]),
            "items": len(index),
            "by_kind": dict(collections.Counter(it["kind"] for it in index)),
        },
        "l1": build_tree(),
    }

    # -----------------------------------------------------------------------
    # Feed archive (durable rolling stream) — unify live/updates/community/forum
    # -----------------------------------------------------------------------
    feed = []

    def cluster_key(title):
        t = re.sub(r"[\s\W_]+", "", (title or "").lower(), flags=re.UNICODE)
        # strip leading dates / common noise
        return hashlib.sha1(t[:64].encode("utf-8")).hexdigest()[:14]

    def add_feed(source, typ, idv, title, title_en, summary, summary_en, time_s, url, image, repo,
                 tag, author, importance, path_info, extra=None):
        l1, l2, l3 = path_info["path"]
        ck = cluster_key(clean_text(title))
        rec = {
            "id": source + ":" + str(idv),
            "source": source,
            "type": typ,
            "time": iso_date(time_s, now_iso()) or now_iso(),
            "title": clean_text(title),
            "title_en": clean_text(title_en),
            "summary": clean_text(summary)[:700],
            "summary_en": clean_text(summary_en)[:700],
            "url": url or "",
            "image": image or "",
            "repo": repo or "",
            "tag": tag or "",
            "author": author or "",
            "l1": l1, "l2": l2, "l3": l3,
            "path": "|".join([l1, l2, l3]),
            "keywords": (path_info.get("keywords") or [])[:10],
            "signals": (path_info.get("signals") or [])[:4],
            "conf": path_info.get("conf", 0.5),
            "importance": importance,
            "cluster": ck,
            "lang": detect_lang(clean_text(title) + " " + clean_text(summary)),
        }
        if extra:
            rec.update(extra)
        feed.append(rec)

    for u in upd_items:
        title = u.get("title") or ""; summary = u.get("summary") or ""; link = u.get("link") or ""
        repo_hint = ""
        m = re.match(r"https?://(?:www\.)?github\.com/PassByYou888/([^/?#]+)", link)
        if m: repo_hint = m.group(1)
        path_info = classify(text_blob(summary, u.get("tag"), repo_hint), title=title, kind="update", repo=repo_hint)
        if u.get("source") != "auto":
            path_info = _result("platform", "platform-site", "site-updates", 0.95, ["site:manual"], path_info.get("keywords", []), {})
        typ = "release" if u.get("tag") == "发布" or "releases/tag" in link else ("site" if u.get("source") != "auto" else "update")
        imp = 0.78 if typ in ("release", "site") else 0.6
        uid = "upd-" + hashlib.sha1((u.get("date", "") + "|" + title).encode("utf-8")).hexdigest()[:12]
        add_feed("update", typ, uid, title, u.get("title_en") or "", summary, u.get("summary_en") or "",
                 (u.get("date") or "") + "T08:00:00.000Z" if re.match(r"^\d{4}-\d{2}-\d{2}$", u.get("date") or "") else u.get("date"),
                 link or "updates.html", "", repo_hint, u.get("tag") or "更新", "Z-Studio 运营", imp, path_info,
                 {"tag_en": u.get("tag_en") or ""})

    for it in live_items:
        typ0 = it.get("type") or "message"
        title = it.get("title") or it.get("summary") or it.get("text") or ""
        summary = it.get("summary") or it.get("text") or ""
        summary_en = it.get("summary_en") or it.get("text_en") or ""
        link = it.get("link") or ""
        repo_hint = it.get("repo") or (link if "github.com" in link else "")
        path_info = classify(text_blob(summary, summary_en, it.get("tag"), it.get("repo"), it.get("cap"), it.get("domain"), repo_hint),
                             title=text_blob(title, it.get("title_en")),
                             kind="live", domain=it.get("domain") if it.get("domain") in DOMAIN_TO_L1 else "",
                             caps=[it.get("cap")] if it.get("cap") else [], repo=repo_hint)
        imp = {"message": 0.72, "update": 0.68, "project": 0.48, "image": 0.38, "community": 0.66}.get(typ0, 0.5)
        if typ0 == "update" and ("上线" in title or "全面更新" in (it.get("tag") or "")): imp = 0.78
        url = link or ("gallery.html?shot=" + str(it.get("id") or "") if typ0 == "image" and it.get("image") else
                       ("projects.html" if typ0 == "project" else ("updates.html" if typ0 == "update" else "community.html")))
        add_feed("live", typ0, it.get("id") or cluster_key(title), title, it.get("title_en") or "", summary, summary_en,
                 it.get("time"), url, it.get("image") or "", repo_hint, it.get("tag") or "", it.get("author") or "Z-Studio",
                 imp, path_info, {"tag_en": it.get("tag_en") or "", "author_en": it.get("author_en") or "",
                                  "role": it.get("role") or "", "cap": it.get("cap") or ""})

    for c in comm_items:
        path_info = classify(text_blob(c.get("text"), c.get("tag")), title=text_blob(c.get("title"), c.get("text")[:40]), kind="community")
        if re.search(r"社区论坛|邀请码|QQ \u7fa4|群友|社区", (c.get("title") or "") + " " + (c.get("text") or "")[:60]) and path_info["conf"] < 0.72:
            path_info = _result("platform", "platform-community", "community-events", 0.7, ["community"], path_info.get("keywords", []), {})
        add_feed("community", "community", c.get("id") or cluster_key(c.get("text", "")), c.get("title") or clean_text(c.get("text"))[:48],
                 c.get("title_en") or "", c.get("text") or "", c.get("text_en") or "", c.get("time"),
                 c.get("link") or "community.html", "", "", c.get("tag") or "社区", c.get("author") or "社区",
                 0.68, path_info, {"author_en": c.get("author_en") or "", "role": c.get("role") or ""})

    for t in forum_threads:
        posts = t.get("posts") or []
        body = " ".join((p.get("body") or "") for p in posts[:2])
        path_info = classify(text_blob(body, t.get("board")), title=t.get("title"), kind="forum")
        if re.search(r"讨论索引|新人报到|QQ \u7fa4|只读镜像", t.get("title") or "", re.I):
            path_info = _result("platform", "platform-community", "community-qa", 0.72, ["forum:guide"], path_info.get("keywords", []), {})
        if path_info["l3"] == "site-updates" or path_info["conf"] < 0.45:
            path_info = _result("platform", "platform-community", "community-qa", 0.7, ["forum"], path_info.get("keywords", []), {})
        add_feed("forum", "forum", t.get("id"), t.get("title") or "Forum thread", "", body, "", t.get("createdAt"),
                 "/forum/t/%s" % t.get("id"), "", "", t.get("board") or "论坛",
                 user_map.get(t.get("authorId"), "member"), 0.6, path_info, {"thread_id": t.get("id"), "board": t.get("board") or ""})

    # Merge durable history from previous archive (if present) so rolling live data never loses older entries
    try:
        _arc_path = os.path.join(D, "feed-archive.ndjson")
        _prev = []
        if os.path.exists(_arc_path):
            for _line in open(_arc_path, encoding="utf-8"):
                _line = _line.strip()
                if _line:
                    try: _prev.append(json.loads(_line))
                    except Exception: pass
        _fresh_ids = {e.get("id") for e in feed}
        for _e in _prev:
            if _e.get("id") and _e.get("id") not in _fresh_ids:
                feed.append(_e); _fresh_ids.add(_e.get("id"))
        if _prev: print("[info] merged previous archive:", len(_prev), "-> total", len(feed))
    except Exception as _e:
        print("[warn] archive merge failed", _e)

    # sort feed newest first, compute dedupe/duplicate fields
    def sort_key(x):
        return (epoch(x.get("time")) or 0, 1 if x["source"] in ("update", "live") else 0)
    feed.sort(key=sort_key, reverse=True)
    seen_cluster = {}
    for e in feed:
        ck = e["cluster"]
        if ck in seen_cluster:
            e["duplicate_of"] = seen_cluster[ck]
            seen_cluster[ck] = e["id"] if False else seen_cluster[ck]
            # count duplicates on primary later
        else:
            seen_cluster[ck] = e["id"]
            e["duplicate_of"] = None
    # set dupe_count on primary entries
    dup_counts = collections.Counter(e["duplicate_of"] for e in feed if e.get("duplicate_of"))
    for e in feed:
        if not e.get("duplicate_of"):
            e["dupes"] = dup_counts.get(e["id"], 0)

    # Write outputs -----------------------------------------------------------
    taxonomy_path = os.path.join(OUT_W, "taxonomy.json")
    index_path = os.path.join(OUT_W, "content-index.json")
    with open(taxonomy_path, "w", encoding="utf-8") as f:
        json.dump(taxonomy_json, f, ensure_ascii=False, separators=(",", ":"))
    index_json = {
        "version": 1,
        "updated": now_iso(),
        "generator": "build_content_graph.py",
        "taxonomy_updated": taxonomy_json["updated"],
        "counts": taxonomy_json["counts"],
        "items": index,
    }
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index_json, f, ensure_ascii=False, separators=(",", ":"))
    archive_path = os.path.join(D, "feed-archive.ndjson")
    with open(archive_path, "w", encoding="utf-8") as f:
        for e in feed:
            f.write(json.dumps(e, ensure_ascii=False, separators=(",", ":")) + "\n")
    # Static public fallback archive under assets (safe subset: no visitor/internal data)
    public_feed = {k: v for k, v in [("version", 1), ("updated", now_iso()), ("generator", "build_content_graph.py"), ("items", feed)]}
    with open(os.path.join(OUT_W, "feed-archive.json"), "w", encoding="utf-8") as f:
        json.dump(public_feed, f, ensure_ascii=False, separators=(",", ":"))

    # Stats report
    print("== Content graph built ==")
    print("taxonomy:", taxonomy_path, os.path.getsize(taxonomy_path), "bytes")
    print("index:", index_path, os.path.getsize(index_path), "bytes; items=", len(index))
    print("archive:", archive_path, os.path.getsize(archive_path), "bytes; entries=", len(feed))
    print("by kind:", dict(collections.Counter(it["kind"] for it in index)))
    print("\nL1 distribution:")
    for a in taxonomy_json["l1"]:
        print("  %-9s %-16s total=%4d kinds=%s" % (a["id"], a["name_zh"], a["count"], dict(a["counts_by_kind"])))
        for b in a["children"]:
            print("    %-20s %-22s %4d  %s" % (b["id"], b["name_zh"], b["count"], ", ".join("%s:%d" % (c["id"], c["count"]) for c in b["children"])))
    print("\nFeed by type:", dict(collections.Counter(e["type"] for e in feed)))
    print("Feed L1:", dict(collections.Counter(e["l1"] for e in feed)))
    print("Feed L3 top:", collections.Counter(e["l3"] for e in feed).most_common(15))
    dups = sum(1 for e in feed if e.get("duplicate_of"))
    print("Feed duplicate entries:", dups)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    args = ap.parse_args()
    build(args.root)
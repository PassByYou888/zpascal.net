#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the Z-Studio one-click distribution database.

Sources (relative to the portable site root, resolved dynamically):
  site-engine/data/catalog.json
  site-engine/data/solutions.json
  site-engine/data/gallery-index.json
  zforum/data/site-data/content.json   (optional pushed gallery snapshot)
  --content-url URL                     (optional remote content.json)

Outputs:
  site-engine/data/distribution.json    (canonical data mirror)
  wwwroot/assets/distribution.json      (served by the static site)

The database consolidates capabilities, solutions and every Z-series repository
module into one shareable record per item: screenshots, exact GitHub / Gitee
repository URLs, Demo page and the Z-series module / library it comes from.
No fixed domain is embedded in the generated URLs.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import re
import sys
import urllib.request

# Gitee mirrors verified against the public passbyyou888 repository list.
GITEE_MISSING = {"Z-Studio", "zCaption-LF"}

RELATED_OVERRIDES = {
    "Z-AgentHub": ["Z-Studio", "Z-NLP", "Z-MQTT"],
    "Z-Raster": ["zVision", "chart-overview", "mediakit-streamlab", "h265-codec", "h264-codec"],
    "zVision": ["Z-Raster", "cvtool", "sam3-pascal", "h265-codec", "h264-codec"],
    "zGameWare": ["Z-Raster", "Z-Chart", "chart-overview"],
    "Z-NLP": ["zchinese", "ctranslate2", "asr-sensevoice"],
    "zNetV2": ["Z-MQTT", "ZDB2.0"],
    "zASR-FireRedASR2": ["zASR-Qwen3-ASR", "zASR-sherpa-onnx", "zASR-vosk-api", "asr-sensevoice", "asr-whispercpp"],
    "zASR-Qwen3-ASR": ["zASR-FireRedASR2", "zASR-sherpa-onnx", "zASR-vosk-api", "asr-sensevoice", "asr-whispercpp"],
    "zASR-sherpa-onnx": ["zASR-FireRedASR2", "zASR-Qwen3-ASR", "zASR-vosk-api", "asr-sensevoice", "asr-whispercpp"],
    "zASR-vosk-api": ["zASR-FireRedASR2", "zASR-Qwen3-ASR", "zASR-sherpa-onnx", "asr-sensevoice", "asr-whispercpp"],
}

DOMAIN_LABEL = {
    "voice": ("语音与语言", "Voice & Language"),
    "vision": ("视觉与图像", "Vision & Image"),
    "data": ("数据与图表", "Data & Charts"),
    "media": ("媒体与编解码", "Media & Codecs"),
    "industry": ("工业与行业", "Industry"),
    "systems": ("系统与网络", "Systems & Network"),
    "dev": ("开发与桌面", "Dev & Desktop"),
    "ai": ("AI 与智能体", "AI & Agents"),
}

TYPE_EN = {
    "本机工作台": "Local Workbench",
    "桌面应用": "Desktop App",
    "桌面工具": "Desktop Tool",
    "视觉套件": "Vision Suite",
    "算法库": "Algorithm Library",
    "渲染引擎": "Rendering Engine",
    "数据应用": "Data Application",
    "行业套件": "Industry Suite",
    "媒体库": "Media Library",
    "编解码库": "Codec Library",
    "音频库": "Audio Library",
    "绑定库": "Binding Library",
    "协议库": "Protocol Library",
    "开发库": "Developer Library",
    "工程套件": "Engineering Suite",
    "光栅与渲染库": "Raster & Rendering Library",
    "网络库": "Networking Library",
    "游戏引擎": "Game Engine & Multimedia Stack",
    "基础视觉库": "Vision Library",
    "自然语言处理库": "Natural Language Processing Library",
    "语音识别后端": "ASR Backend",
    "智能体枢纽": "Agent Hub",
}

STATUS_EN = {
    "开源可用": "Open source, ready to use",
    "本机版": "Local desktop edition",
    "Beta": "Beta",
}

PLATFORM_EN = {
    "多平台": "Multi-platform",
    "Pascal / 跨平台库": "Pascal / cross-platform library",
}

# Extra module-level metadata for repositories that are not a single catalog
# capability, or that back more than one capability.
REPO_MODULE_META = {
    "zAnalysis": {
        "category": "industry",
        "type": "行业套件",
        "headline": "Z 系行业算法套件：机器视觉测量与 SPC 过程控制",
        "headline_en": "Z-Series industry suite: machine vision measurement and SPC process control",
        "summary": "面向工业检测的行业算法套件，包含亚像素尺寸测量、目标计数、SPC 统计过程控制与质检数据看板等能力。",
        "summary_en": "An industry algorithm suite for manufacturing inspection, covering sub-pixel measurement, object counting, SPC process control and quality dashboards.",
    },
    "zNetV2": {
        "category": "systems",
        "type": "网络库",
        "headline": "单一 CrossSocket 接口，连接 Delphi / Lazarus 网络工程",
        "headline_en": "One CrossSocket interface for Delphi / Lazarus networking projects",
        "summary": "纯 Object Pascal 网络通信库，统一 CrossSocket-FPC 接口，覆盖网络传输、数据存储、文件系统与 112 个 Delphi / Lazarus 示例。",
        "summary_en": "A pure Object Pascal networking library built around one CrossSocket interface, with networking, storage, filesystem modules and 112 Delphi / Lazarus demos.",
    },
    "zGameWare": {
        "category": "data",
        "type": "游戏引擎",
        "headline": "纯 Object Pascal 游戏引擎与多媒体技术栈",
        "headline_en": "Pure Object Pascal game engine and multimedia stack",
        "summary": "以 GW.* 命名空间组织的纯 Object Pascal 游戏引擎与多媒体技术栈，包含 522 个单元与 445 台真实 Demo。",
        "summary_en": "A pure Object Pascal game engine and multimedia stack under the GW.* namespace, with 522 units and 445 real demos.",
    },
    "Z-Raster": {
        "category": "media",
        "type": "光栅与渲染库",
        "headline": "Z 系光栅引擎与渲染库：统一光栅、渲染、H.264 / H.265 与 FFmpeg",
        "headline_en": "Z-Series raster and rendering engine library with H.264 / H.265 and FFmpeg",
        "summary": "Z 系独立光栅与渲染引擎库，整合 DrawEngine、MemoryRaster、H.264 / H.265 编解码与 FFmpeg 9.0.2 预编译库，配套 19 台真实界面 Demo。",
        "summary_en": "The standalone Z-Series raster and rendering library, combining DrawEngine, MemoryRaster, H.264 / H.265 codecs and FFmpeg 9.0.2 bindings with 19 real demo applications.",
    },
    "zVision": {
        "category": "vision",
        "type": "基础视觉库",
        "headline": "纯视觉 Object Pascal 库：渲染、光栅、CVTool 与编解码实验台",
        "headline_en": "Pure vision Object Pascal library: rendering, raster, CVTool and codec labs",
        "summary": "面向视觉应用的纯 Object Pascal 基础库，整合 DrawEngine、MemoryRaster、AGG、CVTool、纯 Pascal H.264 / H.265 与 FFmpeg 9.0.2 绑定。",
        "summary_en": "A pure vision Object Pascal foundation combining DrawEngine, MemoryRaster, AGG, CVTool, pure Pascal H.264 / H.265 and FFmpeg 9.0.2 bindings.",
    },
    "Z-NLP": {
        "category": "voice",
        "type": "自然语言处理库",
        "headline": "纯 Object Pascal 中文 NLP 与 GBK 工具箱",
        "headline_en": "Pure Object Pascal Chinese NLP and GBK toolbox",
        "summary": "面向中文文本处理的纯 Object Pascal 工具箱，覆盖分词、分类、情感分析与 GBK 编码处理，配套 89 台 Demo 与真实界面截图。",
        "summary_en": "A pure Object Pascal toolbox for Chinese text processing, covering tokenisation, classification, sentiment analysis and GBK handling, with 89 demos and real UI screenshots.",
    },
    "zASR-FireRedASR2": {
        "category": "voice",
        "type": "语音识别后端",
        "headline": "FireRedASR2 的 Pascal 接入与多端转写体验",
        "headline_en": "Pascal integration for FireRedASR2 with CLI and desktop / mobile WebUI demos",
        "summary": "通过 LingoFuse 将 FireRedASR2 语音识别模型接入 Pascal 工程，提供 Pascal CLI、桌面 WebUI 与手机 WebUI 三套演示。",
        "summary_en": "LingoFuse integration that brings FireRedASR2 speech recognition into Pascal projects, with Pascal CLI, desktop WebUI and mobile WebUI demos.",
    },
    "zASR-Qwen3-ASR": {
        "category": "voice",
        "type": "语音识别后端",
        "headline": "Qwen3-ASR 的 Pascal 接入与多端转写体验",
        "headline_en": "Pascal integration for Qwen3-ASR with CLI and desktop / mobile WebUI demos",
        "summary": "通过 LingoFuse 将 Qwen3-ASR 语音识别能力接入 Pascal 工程，提供 Pascal CLI、桌面 WebUI 与手机 WebUI 演示。",
        "summary_en": "LingoFuse integration bringing Qwen3-ASR speech recognition into Pascal projects, with Pascal CLI, desktop WebUI and mobile WebUI demos.",
    },
    "zASR-sherpa-onnx": {
        "category": "voice",
        "type": "语音识别后端",
        "headline": "sherpa-onnx 的 Pascal 接入与多端转写体验",
        "headline_en": "Pascal integration for sherpa-onnx with CLI and desktop / mobile WebUI demos",
        "summary": "通过 LingoFuse 将 sherpa-onnx 离线语音识别接入 Pascal 工程，提供 CLI、桌面 WebUI 与手机 WebUI 演示。",
        "summary_en": "LingoFuse integration bringing offline sherpa-onnx speech recognition into Pascal projects, with CLI, desktop WebUI and mobile WebUI demos.",
    },
    "zASR-vosk-api": {
        "category": "voice",
        "type": "语音识别后端",
        "headline": "Vosk 的 Pascal 接入与多端转写体验",
        "headline_en": "Pascal integration for Vosk with CLI and desktop / mobile WebUI demos",
        "summary": "通过 LingoFuse 将 Vosk 离线语音识别接入 Pascal 工程，提供 CLI、桌面 WebUI 与手机 WebUI 演示。",
        "summary_en": "LingoFuse integration bringing Vosk offline speech recognition into Pascal projects, with CLI, desktop WebUI and mobile WebUI demos.",
    },
    "Z-AgentHub": {
        "category": "ai",
        "type": "智能体枢纽",
        "headline": "多语言 Agent 与 MCP 工具枢纽的桌面控制台",
        "headline_en": "Desktop console for the multi-language Agent and MCP tool hub",
        "summary": "Z-AgentHub 把多语言 Agent 客户端、MCP 工具提供者与任务轮询统一到一个深色桌面控制台中，支持服务状态、智能对话、日志与设置管理。",
        "summary_en": "Z-AgentHub brings multi-language agent clients, MCP tool providers and task polling into one dark desktop console with service status, chat, logs and settings.",
    },
    "Z-Studio": {
        "category": "dev",
        "type": "本机工作台",
        "headline": "把能力目录装进桌面，从浏览到启动一步完成",
        "headline_en": "Put the capability catalog on your desktop, from browsing to launch in one step",
        "summary": "Z-Studio 本机工作台：SQLite 数据库驱动的原生 Windows 桌面应用，统一索引仓库、Demo、模型、知识、站点项目与更新动态。",
        "summary_en": "Z-Studio is a SQLite-driven native Windows desktop workbench that indexes repositories, demos, models, knowledge, site projects and updates in one place.",
    },
}

PUSHED_TITLE_EN = {
    "Z-AgentHub 桌面控制台深色重做：概览页": "Z-AgentHub dark desktop console: Overview",
    "Z-AgentHub 深色桌面控制台：服务运行中": "Z-AgentHub dark desktop console: Service running",
    "Z-AgentHub 深色桌面控制台：智能对话": "Z-AgentHub dark desktop console: Smart chat",
    "Z-AgentHub 深色桌面控制台：服务日志": "Z-AgentHub dark desktop console: Service logs",
    "Z-AgentHub 深色桌面控制台：设置": "Z-AgentHub dark desktop console: Settings",
    "Z-Studio 2.2 主界面：搜索、筛选与能力详情": "Z-Studio 2.2 home: Search, filters and capability details",
    "Z-Studio 2.2 模型视图：本地可下载模型一览": "Z-Studio 2.2 model view: Locally downloadable models",
    "Z-Studio 2.2 详情页：Demo 说明、依赖与一键运行": "Z-Studio 2.2 details: Demo notes, dependencies and one-click run",
}

PUSHED_PRIORITY = {
    "image-my0u3n3r-06b31d": 0,
    "zagenthub-dark-running": 1,
    "zagenthub-dark-chat": 2,
    "zagenthub-dark-log": 3,
    "zagenthub-dark-settings": 4,
    "image-my0sjjg3-eecb43": 0,
    "image-my0sjp2j-70011a": 1,
    "image-my0sjoop-cf0929": 2,
}

CJK_RE = re.compile(r"[\u3400-\u9fff]")


def read_json(path: pathlib.Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path: pathlib.Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    path.write_text(text, encoding="utf-8")


def repo_from_url(url: str) -> str:
    if not url:
        return ""
    return url.rstrip("/").split("/")[-1]


def github_url(repo: str) -> str:
    return f"https://github.com/PassByYou888/{repo}"


def gitee_url(repo: str):
    if repo in GITEE_MISSING:
        return None
    return f"https://gitee.com/passbyyou888/{repo}"


def repo_links(repo: str, module_name: str = "") -> list:
    out = [{
        "kind": "github",
        "label": "GitHub 仓库",
        "label_en": "GitHub repository",
        "repo": f"PassByYou888/{repo}",
        "module": module_name or repo,
        "url": github_url(repo),
    }]
    gitee = gitee_url(repo)
    if gitee:
        out.append({
            "kind": "gitee",
            "label": "Gitee 仓库",
            "label_en": "Gitee repository",
            "repo": f"passbyyou888/{repo}",
            "module": module_name or repo,
            "url": gitee,
        })
    return out


def cat_shot(item: dict) -> dict:
    title = " · ".join(x for x in [item.get("product"), item.get("subtitle")] if x)
    title_en = " · ".join(x for x in [item.get("product"), item.get("subtitle_en") or item.get("title_en")] if x)
    return {
        "src": item.get("image", ""),
        "title": title or item.get("product", ""),
        "title_en": title_en or item.get("product", ""),
        "repo": repo_from_url(item.get("repo", "")),
        "kind": "cover",
    }


def gallery_shot(item: dict) -> dict:
    title = item.get("title") or "UI screenshot"
    title_en = "" if CJK_RE.search(title) else title
    return {
        "src": item.get("src", ""),
        "title": title,
        "title_en": title_en,
        "repo": item.get("repo", ""),
        "path": item.get("path", ""),
        "kind": "gallery",
    }


def pushed_shot(item: dict) -> dict:
    title = item.get("title") or "Pushed screenshot"
    return {
        "src": item.get("src", ""),
        "title": title,
        "title_en": PUSHED_TITLE_EN.get(title) or ("Z-Studio pushed screenshot" if CJK_RE.search(title) else title),
        "repo": item.get("repo", ""),
        "kind": "pushed",
    }


def unique_shots(seq):
    out, seen = [], set()
    for s in seq:
        src = s.get("src") or ""
        if not src or src in seen:
            continue
        seen.add(src)
        out.append(s)
    return out


def diverse_gallery(items: list, limit: int) -> list:
    """Deterministically spread picks across repository folders."""
    ranked = sorted(items, key=lambda x: hashlib.sha1(str(x.get("id", "")).encode("utf-8")).hexdigest())
    picked, seen_dirs, seen_ids = [], set(), set()
    for it in ranked:
        d = pathlib.PurePosixPath(it.get("path") or "").parent.as_posix()
        if d in seen_dirs:
            continue
        seen_dirs.add(d)
        seen_ids.add(it.get("id"))
        picked.append(it)
        if len(picked) >= limit:
            return picked
    for it in ranked:
        if it.get("id") in seen_ids:
            continue
        seen_ids.add(it.get("id"))
        picked.append(it)
        if len(picked) >= limit:
            break
    return picked


def build(root: pathlib.Path, content_url: str | None, content_file: pathlib.Path | None) -> dict:
    data_dir = root / "site-engine" / "data"
    catalog = read_json(data_dir / "catalog.json")
    solutions = read_json(data_dir / "solutions.json")
    gallery = read_json(data_dir / "gallery-index.json")
    caps = catalog.get("items", [])
    sols = solutions.get("items", [])
    gal_items = gallery.get("items", [])
    if not all(isinstance(x, list) for x in (caps, sols, gal_items)):
        raise SystemExit("unexpected JSON shape")

    content = {}
    if content_file and content_file.exists():
        content = read_json(content_file)
    elif content_url:
        with urllib.request.urlopen(content_url, timeout=30) as r:
            content = json.loads(r.read().decode("utf-8"))
    pushed_items = [it for it in (content.get("gallery") or []) if isinstance(it, dict) and it.get("src")]
    pushed_items.sort(key=lambda it: (PUSHED_PRIORITY.get(it.get("id", ""), 50), str(it.get("id", ""))))

    by_cap = {c.get("slug") or c.get("id"): c for c in caps}
    gallery_by_repo, gallery_by_cap = {}, {}
    for it in gal_items:
        gallery_by_repo.setdefault(it.get("repo") or "", []).append(it)
        for cap in (it.get("caps") or []):
            gallery_by_cap.setdefault(cap, []).append(it)
    pushed_by_repo = {}
    for it in pushed_items:
        pushed_by_repo.setdefault(it.get("repo") or "", []).append(it)

    def repo_gallery_shots(repo: str, limit: int = 8) -> list:
        return [gallery_shot(x) for x in diverse_gallery(gallery_by_repo.get(repo, []), limit)]

    def cap_screenshots(cap: dict, limit: int = 8) -> list:
        slug = cap.get("slug") or cap.get("id")
        repo = repo_from_url(cap.get("repo", ""))
        shots = [cat_shot(cap)]
        for it in pushed_by_repo.get(repo, []):
            shots.append(pushed_shot(it))
        cap_items = gallery_by_cap.get(slug, [])
        same_repo = [x for x in cap_items if (x.get("repo") or "") == repo]
        other_repo = [x for x in cap_items if (x.get("repo") or "") != repo]
        shots.extend(gallery_shot(x) for x in diverse_gallery(same_repo, 3))
        shots.extend(repo_gallery_shots(repo, limit))
        # Only when the owning repository has very few shots, borrow a couple of
        # closely related capability shots (never ahead of the owning repo).
        if len(unique_shots(shots)) < 4 and other_repo:
            shots.extend(gallery_shot(x) for x in diverse_gallery(other_repo, 2))
        return unique_shots(shots)[:limit]

    def module_screenshots(repo: str, linked_caps: list, limit: int = 8) -> list:
        shots = []
        for cap in linked_caps:
            shots.append(cat_shot(cap))
        for it in pushed_by_repo.get(repo, []):
            shots.append(pushed_shot(it))
        cap_specific = []
        for cap in linked_caps:
            cap_specific.extend(x for x in gallery_by_cap.get(cap.get("slug") or cap.get("id"), [])
                                if (x.get("repo") or "") == repo)
        shots.extend(gallery_shot(x) for x in diverse_gallery(cap_specific, 4))
        shots.extend(repo_gallery_shots(repo, limit))
        return unique_shots(shots)[:limit]

    def demo_for_cap(cap: dict) -> dict:
        return {
            "url": cap.get("detail_path") or f"capability/{cap.get('slug')}.html",
            "label": "在线 Demo 与界面展示",
            "label_en": "Online demo & UI showcase",
        }

    items = []
    items_by_id = {}
    module_repos = []

    # ---------- capabilities ----------
    for cap in caps:
        slug = cap.get("slug") or cap.get("id")
        repo = repo_from_url(cap.get("repo", ""))
        cat = cap.get("category") or ""
        cat_zh, cat_en = DOMAIN_LABEL.get(cat, (cap.get("category_name") or rec_label(cat), cat))
        type_zh = cap.get("type") or ""
        type_en = TYPE_EN.get(type_zh, type_zh)
        module = {
            "name": repo,
            "label": "Z 系模块 / 库",
            "label_en": "Z-Series module / library",
            "type": type_zh,
            "type_en": type_en,
            "repo_name": repo,
            "github": github_url(repo),
            "gitee": gitee_url(repo),
            "category": cat,
            "category_name": cat_zh,
            "category_name_en": cat_en,
        }
        entry = {
            "id": slug,
            "kind": "capability",
            "kind_label": "能力",
            "kind_label_en": "Capability",
            "slug": slug,
            "title": cap.get("product") or slug,
            "title_en": cap.get("product") or slug,
            "headline": cap.get("title") or "",
            "headline_en": cap.get("title_en") or cap.get("title") or "",
            "subtitle": cap.get("subtitle") or "",
            "subtitle_en": cap.get("subtitle_en") or "",
            "summary": cap.get("summary") or "",
            "summary_en": cap.get("summary_en") or cap.get("summary") or "",
            "category": cat,
            "category_name": cat_zh,
            "category_name_en": cap.get("category_name_en") or cat_en,
            "type": type_zh,
            "type_en": type_en,
            "product": repo,
            "platform": cap.get("platform") or "",
            "platform_en": PLATFORM_EN.get(cap.get("platform") or "", cap.get("platform") or ""),
            "status": cap.get("status") or "",
            "status_en": STATUS_EN.get(cap.get("status") or "", cap.get("status") or ""),
            "status_note": cap.get("status_note") or "",
            "problem": cap.get("problem") or "",
            "problem_en": cap.get("problem_en") or "",
            "scenarios": cap.get("scenarios") or [],
            "scenarios_en": cap.get("scenarios_en") or [],
            "highlights": cap.get("highlights") or [],
            "highlights_en": cap.get("highlights_en") or [],
            "deliverables": cap.get("deliverables") or [],
            "deliverables_en": cap.get("deliverables_en") or [],
            "input_output": cap.get("input_output") or "",
            "dependencies": cap.get("dependencies") or "",
            "repo_name": repo,
            "github": github_url(repo),
            "gitee": gitee_url(repo),
            "links": repo_links(repo, repo),
            "module": module,
            "page": cap.get("detail_path") or f"capability/{slug}.html",
            "demo": demo_for_cap(cap),
            "screenshots": cap_screenshots(cap),
            "keywords": [cap.get("product") or repo, repo, slug, cat_zh, cat_en, type_zh, type_en]
                        + [str(k) for k in (cap.get("keywords") or [])],
        }
        items.append(entry)
        items_by_id[slug] = entry
        if repo and repo not in module_repos:
            module_repos.append(repo)

    # ---------- solutions ----------
    for sol in sols:
        sid = sol.get("id")
        stack = [s for s in (sol.get("stack") or []) if s in by_cap]
        sol_modules = []
        sol_shots = []
        sol_links = []
        seen_link = set()
        for slug in stack:
            cap = by_cap[slug]
            repo = repo_from_url(cap.get("repo", ""))
            type_zh = cap.get("type") or ""
            g = gitee_url(repo)
            sol_modules.append({
                "id": slug,
                "name": repo,
                "title": cap.get("product") or slug,
                "title_en": cap.get("product") or slug,
                "headline": cap.get("title") or "",
                "headline_en": cap.get("title_en") or cap.get("title") or "",
                "type": type_zh,
                "type_en": TYPE_EN.get(type_zh, type_zh),
                "image": cap.get("image") or "",
                "summary": cap.get("summary") or "",
                "summary_en": cap.get("summary_en") or cap.get("summary") or "",
                "github": github_url(repo),
                "gitee": g,
                "repo_name": repo,
                "demo_url": f"dist.html?item={slug}",
                "detail_path": cap.get("detail_path") or f"capability/{slug}.html",
            })
            for ln in repo_links(repo, repo):
                key = (ln["kind"], ln["url"])
                if key not in seen_link:
                    seen_link.add(key)
                    sol_links.append(ln)
            sol_shots.extend(cap_screenshots(cap, 8))
        # Interleave: every module's cover first, then second-level shots.
        covers = unique_shots(sol_shots[:len(stack)] if all(s.get("kind") == "cover" for s in sol_shots[:len(stack)]) else [])
        # More robustly rebuild interleaved list from per-cap lists.
        per_cap = [cap_screenshots(by_cap[slug], 8) for slug in stack]
        interleaved = []
        for idx in range(8):
            for seq in per_cap:
                if idx < len(seq):
                    interleaved.append(seq[idx])
        entry = {
            "id": sid,
            "kind": "solution",
            "kind_label": "解决方案",
            "kind_label_en": "Solution",
            "slug": sid,
            "title": sol.get("title") or sid,
            "title_en": sol.get("title_en") or sol.get("title") or sid,
            "headline": sol.get("tagline") or "",
            "headline_en": sol.get("tagline_en") or sol.get("tagline") or "",
            "summary": sol.get("description") or "",
            "summary_en": sol.get("description_en") or sol.get("description") or "",
            "outcomes": sol.get("outcomes") or [],
            "outcomes_en": sol.get("outcomes_en") or [],
            "deliverables": sol.get("deliverables") or [],
            "deliverables_en": sol.get("deliverables_en") or [],
            "steps": sol.get("steps") or [],
            "note": sol.get("note") or "",
            "note_en": sol.get("note_en") or "",
            "category": "solution",
            "category_name": "解决方案",
            "category_name_en": "Solution",
            "type": "能力组合方案",
            "type_en": "Capability composition",
            "page": f"solutions.html#{sid}",
            "demo": {
                "url": f"solutions.html#{sid}",
                "label": "方案 Demo 与能力组合",
                "label_en": "Solution demo & capability stack",
            },
            "modules": sol_modules,
            "links": sol_links,
            "repo_name": "",
            "github": "",
            "gitee": None,
            "screenshots": unique_shots(interleaved)[:8],
            "keywords": [sol.get("title") or "", sol.get("title_en") or ""] + stack
                        + [m["name"] for m in sol_modules],
        }
        items.append(entry)
        items_by_id[sid] = entry

    # ---------- repository / module records ----------
    all_repos = list(module_repos)
    for repo in gallery_by_repo:
        if repo and repo not in all_repos:
            all_repos.append(repo)
    if "Z-AgentHub" in pushed_by_repo and "Z-AgentHub" not in all_repos:
        all_repos.append("Z-AgentHub")
    # Keep original catalog order first, then gallery extras sorted deterministically.
    extras = sorted(r for r in all_repos if r not in module_repos)
    all_repos = list(module_repos) + extras

    for repo in all_repos:
        linked = [c for c in caps if repo_from_url(c.get("repo", "")) == repo]
        meta = REPO_MODULE_META.get(repo)
        if meta:
            category = meta.get("category", "dev")
            type_zh = meta.get("type", "模块")
            headline = meta.get("headline", "")
            headline_en = meta.get("headline_en") or headline
            summary = meta.get("summary", "")
            summary_en = meta.get("summary_en") or summary
        elif linked:
            primary = linked[0]
            category = primary.get("category") or "dev"
            type_zh = primary.get("type") or "模块"
            headline = primary.get("title") or repo
            headline_en = primary.get("title_en") or headline
            summary = primary.get("summary") or ""
            summary_en = primary.get("summary_en") or summary
        else:
            category, type_zh = "dev", "模块"
            headline = headline_en = repo
            summary = summary_en = ""
        cat_zh, cat_en = DOMAIN_LABEL.get(category, (category, category))
        type_en = TYPE_EN.get(type_zh, type_zh)
        demo_url = None
        if linked:
            demo_url = linked[0].get("detail_path") or f"capability/{linked[0].get('slug')}.html"
            demo_label, demo_label_en = "查看能力 Demo 与界面展示", "Open capability demo & UI showcase"
        else:
            demo_url = f"gallery.html?repo={repo}"
            demo_label, demo_label_en = "图库 Demo 预览", "Gallery demo preview"
        caps_brief = [{
            "id": c.get("slug") or c.get("id"),
            "name": c.get("product") or repo,
            "title": c.get("title") or "",
            "title_en": c.get("title_en") or c.get("title") or "",
            "type": c.get("type") or "",
            "type_en": TYPE_EN.get(c.get("type") or "", c.get("type") or ""),
            "image": c.get("image") or "",
            "detail_path": c.get("detail_path") or f"capability/{c.get('slug')}.html",
        } for c in linked]
        module = {
            "name": repo,
            "label": "Z 系模块 / 库",
            "label_en": "Z-Series module / library",
            "type": type_zh,
            "type_en": type_en,
            "repo_name": repo,
            "github": github_url(repo),
            "gitee": gitee_url(repo),
            "category": category,
            "category_name": cat_zh,
            "category_name_en": cat_en,
        }
        entry = {
            "id": repo,
            "kind": "module",
            "kind_label": "Z 系模块 / 库",
            "kind_label_en": "Z-Series module / library",
            "slug": repo,
            "title": repo,
            "title_en": repo,
            "headline": headline,
            "headline_en": headline_en,
            "subtitle": type_zh,
            "subtitle_en": type_en,
            "summary": summary,
            "summary_en": summary_en,
            "category": category,
            "category_name": cat_zh,
            "category_name_en": cat_en,
            "type": type_zh,
            "type_en": type_en,
            "product": repo,
            "repo_name": repo,
            "github": github_url(repo),
            "gitee": gitee_url(repo),
            "links": repo_links(repo, repo),
            "module": module,
            "capabilities": caps_brief,
            "page": demo_url,
            "demo": {"url": demo_url, "label": demo_label, "label_en": demo_label_en},
            "screenshots": module_screenshots(repo, linked),
            "keywords": [repo, type_zh, type_en, cat_zh, cat_en] + [c["id"] for c in caps_brief],
        }
        items.append(entry)
        items_by_id[repo] = entry

    # ---------- relations ----------
    for it in items:
        related = []
        if it["kind"] == "capability":
            slug = it["id"]
            for sol in sols:
                if slug in (sol.get("stack") or []):
                    related.append(sol.get("id"))
            for other in caps:
                os_ = other.get("slug") or other.get("id")
                if os_ == slug:
                    continue
                if other.get("category") == it["category"]:
                    related.append(os_)
        elif it["kind"] == "solution":
            sol = next((s for s in sols if s.get("id") == it["id"]), {})
            related.extend([s for s in (sol.get("stack") or []) if s in by_cap])
        else:
            for c in it.get("capabilities") or []:
                if c["id"] in by_cap:
                    related.append(c["id"])
            for sol in sols:
                stack = sol.get("stack") or []
                if any(c["id"] in stack for c in (it.get("capabilities") or [])):
                    related.append(sol.get("id"))
        if not related and it["id"] in RELATED_OVERRIDES:
            related = list(RELATED_OVERRIDES[it["id"]])
        # dedupe, existing, no self
        seen, clean = set(), []
        for rid in related:
            if rid and rid != it["id"] and rid in items_by_id and rid not in seen:
                seen.add(rid)
                clean.append(rid)
        it["related"] = clean[:6]

    counts = {
        "capabilities": sum(1 for i in items if i["kind"] == "capability"),
        "solutions": sum(1 for i in items if i["kind"] == "solution"),
        "modules": sum(1 for i in items if i["kind"] == "module"),
        "total": len(items),
        "screenshots": sum(len(i.get("screenshots") or []) for i in items),
    }
    db = {
        "schema": "z-studio-distribution/1",
        "generated": "2026-12-24",
        "counts": counts,
        "gitee_missing": sorted(GITEE_MISSING),
        "items": items,
    }
    write_json(data_dir / "distribution.json", db)
    write_json(root / "wwwroot" / "assets" / "distribution.json", db)
    return db


def rec_label(cat: str) -> str:
    return DOMAIN_LABEL.get(cat, (cat, cat))[0]


def main():
    here = pathlib.Path(__file__).resolve()
    parser = argparse.ArgumentParser(description="Build Z-Studio one-click distribution database")
    parser.add_argument("--root", default=str(here.parents[2]), help="portable site root (contains wwwroot and site-engine)")
    parser.add_argument("--content-url", default="", help="optional URL of /api/site/content.json for pushed images")
    parser.add_argument("--content-file", default="", help="optional local content.json path")
    args = parser.parse_args()
    root = pathlib.Path(args.root).resolve()
    content_file = pathlib.Path(args.content_file) if args.content_file else (root / "zforum" / "data" / "site-data" / "content.json")
    db = build(root, args.content_url or None, content_file)
    print(json.dumps({"ok": True, "root": str(root), "counts": db["counts"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
'use strict';

/**
 * 动态站点数据层（zforum 内置）：
 * - data/site-data/{meta.json, projects.json, updates.json} 为唯一数据源
 * - /api/site/* 公开只读 JSON；/updates.html、/projects.html 由服务端按数据文件实时渲染
 * - POST /forum/api/ops/data 由 运维端 的 zops 推送数据（X-Ops-Token 鉴权），写完立即生效，不需重建静态页
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { aggregateLiveFeed } = require('./feed-aggregator');
const { normalizeCategoryList, mergeCategoryLists, deriveCategories } = require('./categories');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtDate(s) {
  if (!s) return '—';
  return String(s).slice(0, 10);
}

class SiteData {
  constructor(dir, opts) {
    this.dir = dir;
    this.webRoot = (opts && opts.webRoot) || '';
    this.feedHooks = null;
    this._projectSlugCache = null;
    this._projectSlugMtime = 0;
  }

  setFeedHook(hooks) {
    this.feedHooks = hooks || null;
  }

  file(name) {
    return path.join(this.dir, name);
  }

  readJson(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.file(name), 'utf8'));
    } catch (e) {
      return fallback;
    }
  }

  getBundle() {
    const meta = this.readJson('meta.json', null);
    const projects = this.readJson('projects.json', null);
    const updates = this.readJson('updates.json', null);
    return {
      available: !!(projects || updates),
      meta: meta || {},
      projects: projects || { generatedAt: null, counts: {}, items: [] },
      updates: updates || { generatedAt: null, updated: null, items: [] },
      live: this.getLive()
    };
  }

  defaultLive() {
    return { version: 1, updatedAt: null, community: [], items: [] };
  }

  getLive() {
    const raw = this.readJson('live.json', null);
    if (!raw || typeof raw !== 'object') return this.defaultLive();
    const norm = (x) => (x && x.link ? Object.assign({}, x, { link: this.normalizeLiveLink(x.link) }) : x);
    const items = (Array.isArray(raw.items) ? raw.items : []).map(norm);
    const community = (Array.isArray(raw.community) ? raw.community : []).map(norm);
    return {
      version: 1,
      updatedAt: raw.updatedAt || null,
      community: community,
      items: items,
      feed: aggregateLiveFeed(items)
    };
  }

  /* ====================================================================
     全站动态内容（content.json）：页面覆盖 / 能力目录 / 行业方案 / 项目 /
     图库推荐池 / 全站公告。所有修改由 /forum/api/ops/content 写入，
     /api/site/content.json 公开只读，前端 site.js 实时应用，无需重建静态页。
     ==================================================================== */
  defaultContent() {
    return {
      version: 2,
      updatedAt: null,
      updatedBy: null,
      pageOverrides: [],
      catalog: [],
      catalogRemoved: [],
      solutions: [],
      solutionsRemoved: [],
      projects: [],
      projectsRemoved: [],
      gallery: [],
      galleryRemoved: [],
      forum: []
    };
  }

  getContent() {
    const raw = this.readJson('content.json', null);
    const d = this.defaultContent();
    if (!raw || typeof raw !== 'object') return d;
    d.version = raw.version || 2;
    d.updatedAt = raw.updatedAt || null;
    d.updatedBy = raw.updatedBy || null;
    d.pageOverrides = Array.isArray(raw.pageOverrides) ? raw.pageOverrides : [];
    d.catalog = Array.isArray(raw.catalog) ? raw.catalog : [];
    d.catalogRemoved = Array.isArray(raw.catalogRemoved) ? raw.catalogRemoved : [];
    d.solutions = Array.isArray(raw.solutions) ? raw.solutions : [];
    d.solutionsRemoved = Array.isArray(raw.solutionsRemoved) ? raw.solutionsRemoved : [];
    d.projects = Array.isArray(raw.projects) ? raw.projects : [];
    d.projectsRemoved = Array.isArray(raw.projectsRemoved) ? raw.projectsRemoved : [];
    d.gallery = Array.isArray(raw.gallery) ? raw.gallery : [];
    d.galleryRemoved = Array.isArray(raw.galleryRemoved) ? raw.galleryRemoved : [];
    d.forum = Array.isArray(raw.forum) ? raw.forum : [];
    return d;
  }

  slugify(v, fallback) {
    const s = String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
    return s || fallback || ('item-' + Date.now().toString(36));
  }

  cleanArray(v, maxItems, maxLen) {
    if (!Array.isArray(v)) return [];
    return v.map((x) => this.cleanStr(x, maxLen || 500)).filter(Boolean).slice(0, maxItems || 30);
  }

  // 推送多类别：接收 categories / category（数组或逗号分隔字符串），规范化并去重。
  cleanCategories(raw, extra) {
    return mergeCategoryLists(raw, Array.isArray(extra) ? extra : (extra ? [extra] : []));
  }

  cleanHtml(v, max) {
    let s = this.cleanStr(v, max || 8000);
    s = s.replace(/<\s*(script|iframe|object|embed|style)[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
    s = s.replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/javascript\s*:/gi, '');
    return s;
  }

  cleanPagePath(v) {
    const s = this.cleanStr(v, 200);
    if (s === '*') return '*';
    if (!s || s.indexOf('..') !== -1 || /^[a-z]+:/i.test(s)) throw new Error('page must be "*" or a site path like /about.html');
    return s.charAt(0) === '/' ? s : '/' + s;
  }

  cleanMediaPath(v) {
    const s = this.cleanStr(v, 600);
    if (!s) return '';
    if (/^https:\/\/[^\s]+$/i.test(s)) return s;
    if (/^assets\/(?!.*\.\.)[A-Za-z0-9_\-./]+\.(?:png|jpg|jpeg|webp|gif|svg)$/i.test(s)) return s;
    return '';
  }

  cleanTargetList(v, maxLen, maxItems) {
    if (Array.isArray(v)) {
      return v.map((x) => {
        if (typeof x === 'string') return { text: this.cleanStr(x, maxLen || 500), text_en: '' };
        if (x && typeof x === 'object') return { text: this.cleanStr(x.text || x.zh || '', maxLen || 500), text_en: this.cleanStr(x.text_en || x.en || '', maxLen || 500) };
        return null;
      }).filter((x) => x && (x.text || x.text_en)).slice(0, maxItems || 20);
    }
    return this.cleanArray(v, maxItems || 20, maxLen || 500);
  }

  cleanPairList(v, maxItems, maxLen) {
    if (!Array.isArray(v)) return [];
    return v.map((x) => {
      if (typeof x === 'string') return this.cleanStr(x, maxLen || 500);
      if (x && typeof x === 'object') return { zh: this.cleanStr(x.zh || x.text || '', maxLen || 500), en: this.cleanStr(x.en || x.text_en || '', maxLen || 500) };
      return '';
    }).filter((x) => (typeof x === 'string' ? x : (x && (x.zh || x.en)))).slice(0, maxItems || 20);
  }

  cleanCatalogItem(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('catalog item required');
    const id = this.cleanStr(raw.id || raw.slug, 80).replace(/[^A-Za-z0-9_-]/g, '');
    const slug = this.slugify(raw.slug || id || raw.title_en || raw.title, 'cap');
    if (!slug) throw new Error('catalog item slug required');
    const item = {
      id: id || slug,
      slug,
      featured: !!raw.featured,
      order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 999,
      category: this.cleanStr(raw.category, 40),
      category_name: this.cleanStr(raw.category_name, 80),
      category_name_en: this.cleanStr(raw.category_name_en, 120),
      domain: this.cleanStr(raw.domain || raw.category, 40),
      type: this.cleanStr(raw.type, 60),
      type_en: this.cleanStr(raw.type_en, 90),
      product: this.cleanStr(raw.product, 80),
      title: this.cleanStr(raw.title, 240),
      title_en: this.cleanStr(raw.title_en, 300),
      subtitle: this.cleanStr(raw.subtitle, 300),
      subtitle_en: this.cleanStr(raw.subtitle_en, 400),
      summary: this.cleanStr(raw.summary, 2000),
      summary_en: this.cleanStr(raw.summary_en, 2400),
      problem: this.cleanStr(raw.problem, 1200),
      problem_en: this.cleanStr(raw.problem_en, 1500),
      scenarios: this.cleanTargetList(raw.scenarios, 500, 20),
      scenarios_en: this.cleanArray(raw.scenarios_en, 20, 500),
      input_output: this.cleanStr(raw.input_output, 800),
      input_output_en: this.cleanStr(raw.input_output_en, 1000),
      highlights: this.cleanTargetList(raw.highlights, 500, 20),
      highlights_en: this.cleanArray(raw.highlights_en, 20, 500),
      deliverables: this.cleanTargetList(raw.deliverables, 500, 20),
      deliverables_en: this.cleanArray(raw.deliverables_en, 20, 500),
      dependencies: this.cleanStr(raw.dependencies, 500),
      dependencies_en: this.cleanStr(raw.dependencies_en, 700),
      platform: this.cleanStr(raw.platform, 200),
      platform_en: this.cleanStr(raw.platform_en, 260),
      status: this.cleanStr(raw.status, 80),
      status_en: this.cleanStr(raw.status_en, 120),
      status_note: this.cleanStr(raw.status_note, 600),
      status_note_en: this.cleanStr(raw.status_note_en, 800),
      repo: this.cleanRepo(raw.repo),
      gitee: this.cleanRepo(raw.gitee),
      repo_label: this.cleanStr(raw.repo_label, 120),
      detail_path: '',
      image: this.cleanMediaPath(raw.image),
      image_alt: this.cleanStr(raw.image_alt, 240),
      image_alt_en: this.cleanStr(raw.image_alt_en, 300),
      keywords: this.cleanArray(raw.keywords, 30, 40),
      keywords_en: this.cleanArray(raw.keywords_en, 30, 60),
      time: new Date().toISOString()
    };
    let dp = this.cleanLink(raw.detail_path);
    if (!dp || !/^capability\/[A-Za-z0-9_-]+\.html$/.test(dp)) dp = 'capability/' + slug + '.html';
    item.detail_path = dp;
    if (!item.title && !item.title_en) throw new Error('catalog item title or title_en required');
    if (!item.title) item.title = item.title_en;
    if (!item.title_en) item.title_en = item.title;
    if (!item.product) item.product = item.title.slice(0, 60);
    if (!item.summary) item.summary = item.summary_en || item.subtitle || '';
    if (!item.summary_en) item.summary_en = item.summary;
    return item;
  }

  cleanSolutionItem(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('solution item required');
    const id = this.slugify(raw.id || raw.title_en || raw.title, 'solution');
    const item = {
      id,
      index: this.cleanStr(raw.index, 8),
      title: this.cleanStr(raw.title, 200),
      title_en: this.cleanStr(raw.title_en, 260),
      tagline: this.cleanStr(raw.tagline, 300),
      tagline_en: this.cleanStr(raw.tagline_en, 400),
      description: this.cleanStr(raw.description, 2000),
      description_en: this.cleanStr(raw.description_en, 2400),
      outcomes: this.cleanTargetList(raw.outcomes, 500, 12),
      outcomes_en: this.cleanArray(raw.outcomes_en, 12, 500),
      deliverables: this.cleanTargetList(raw.deliverables, 300, 12),
      deliverables_en: this.cleanArray(raw.deliverables_en, 12, 300),
      note: this.cleanStr(raw.note, 800),
      note_en: this.cleanStr(raw.note_en, 1000),
      stack: this.cleanArray(raw.stack, 12, 80),
      steps: [],
      time: new Date().toISOString()
    };
    if (Array.isArray(raw.steps)) {
      item.steps = raw.steps.slice(0, 8).map((s) => ({
        name: this.cleanStr(s && s.name, 80),
        name_en: this.cleanStr(s && s.name_en, 120),
        text: this.cleanStr(s && s.text, 500),
        text_en: this.cleanStr(s && s.text_en, 700)
      })).filter((s) => s.name || s.name_en || s.text || s.text_en);
    }
    if (!item.title && !item.title_en) throw new Error('solution title or title_en required');
    if (!item.title) item.title = item.title_en;
    if (!item.title_en) item.title_en = item.title;
    return item;
  }

  cleanProjectItem(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('project item required');
    const repo = this.cleanRepo(raw.repo || raw.repo_url || '');
    const base = this.cleanStr(raw.id || raw.product || raw.name || raw.repoLabel || repo.split('/').pop() || raw.title || '', 80);
    const id = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || ('project-' + Date.now().toString(36));
    const item = {
      id,
      product: this.cleanStr(raw.product || raw.name || raw.repoLabel || raw.title, 100),
      name: this.cleanStr(raw.name || raw.product || raw.repoLabel || raw.title, 100),
      title: this.cleanStr(raw.title || raw.summary || raw.product, 300),
      title_en: this.cleanStr(raw.title_en, 360),
      category: this.cleanStr(raw.category, 80),
      category_en: this.cleanStr(raw.category_en, 120),
      summary: this.cleanStr(raw.summary, 1000),
      summary_en: this.cleanStr(raw.summary_en, 1200),
      repo,
      gitee: this.cleanRepo(raw.gitee),
      repoLabel: this.cleanStr(raw.repoLabel || raw.repo_label, 120),
      status: this.cleanStr(raw.status || 'active', 40),
      status_en: this.cleanStr(raw.status_en, 60),
      detail_path: this.cleanLink(raw.detail_path || raw.detailPath || ''),
      order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 500,
      time: new Date().toISOString()
    };
    if (!item.product && !item.title) throw new Error('project product or title required');
    if (!item.product) item.product = item.title.slice(0, 60);
    if (!item.title_en) item.title_en = item.title;
    if (!item.title) item.title = item.title_en;
    return item;
  }

  cleanGalleryItem(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('gallery item required');
    const src = this.cleanMediaPath(raw.src || raw.image || raw.thumb || '');
    if (!src) throw new Error('gallery item requires src (assets/pushed/... or https image)');
    const id = this.cleanStr(raw.id, 48).replace(/[^A-Za-z0-9_-]/g, '') || ('img-' + crypto.randomBytes(5).toString('hex'));
    const caps = Array.isArray(raw.caps) ? this.cleanArray(raw.caps, 8, 80) : (raw.cap ? [this.cleanStr(raw.cap, 80)] : []);
    let categories = this.cleanCategories(raw.categories != null ? raw.categories : (raw.category != null ? raw.category : null), raw.domain ? [raw.domain] : []);
    const draft = {
      id,
      src,
      thumb: src,
      image: src,
      title: this.cleanStr(raw.title, 200) || '星栈开发平台 screenshot',
      title_en: this.cleanStr(raw.title_en, 240),
      repo: this.cleanStr(raw.repo || raw.repo_name || '', 80) || '星栈开发平台',
      repo_url: this.cleanRepo(raw.repo_url || raw.repo || ''),
      path: this.cleanStr(raw.path, 300),
      domain: categories[0] || this.cleanStr(raw.domain || raw.category, 40) || 'dev',
      categories,
      caps,
      w: Number.isFinite(Number(raw.w || raw.width)) ? Number(raw.w || raw.width) : 960,
      h: Number.isFinite(Number(raw.h || raw.height)) ? Number(raw.h || raw.height) : 600,
      source: this.cleanStr(raw.source || 'pushed', 20),
      time: new Date().toISOString()
    };
    draft.categories = deriveCategories(draft);
    draft.domain = draft.categories[0] || draft.domain;
    return draft;
  }

  upsertGalleryRecord(c, g) {
    const idx = c.gallery.findIndex((x) => x && x.id === g.id);
    if (idx >= 0) c.gallery[idx] = g; else c.gallery.unshift(g);
    if (c.gallery.length > 500) c.gallery.length = 500;
    c.galleryRemoved = (c.galleryRemoved || []).filter((x) => x !== g.id);
  }

  // 动态生成新能力详情页（只在文件不存在或 regenerate 时写入）
  ensureCapabilityPage(item, webRoot, regenerate) {
    if (!webRoot) return null;
    const rel = item.detail_path || ('capability/' + item.slug + '.html');
    if (!/^capability\/[A-Za-z0-9_-]+\.html$/.test(rel)) return null;
    const out = path.join(webRoot, rel);
    if (!regenerate && fs.existsSync(out)) return null;
    const e = esc;
    const z = (v) => e(v || '');
    const img = item.image ? `<img src="../${e(item.image)}" alt="${e(item.image_alt || item.title || item.product || '星栈开发平台')}" loading="lazy">` : '';
    const scenarios = (item.scenarios || []).map((s) => `<li data-zh="${z(s.text || s)}" data-en="${z(s.text_en || s.text || s)}">${e(s.text || s)}</li>`).join('');
    const highlights = (item.highlights || []).map((s) => `<span class="tag" data-zh="${z(s.text || s)}" data-en="${z(s.text_en || s.text || s)}">${e(s.text || s)}</span>`).join('');
    const deliverables = (item.deliverables || []).map((s) => `<li data-zh="${z(s.text || s)}" data-en="${z(s.text_en || s.text || s)}">${e(s.text || s)}</li>`).join('');
    const repoShort = (u) => String(u || '').replace(/^https?:\/\/(?:github|gitee)\.com\//i, '');
    const ghLine = item.repo ? `<a href="${e(item.repo)}" target="_blank" rel="noopener" style="word-break:break-all">GitHub · ${e(repoShort(item.repo))}</a>` : '—';
    const gtLine = item.gitee ? `<a href="${e(item.gitee)}" target="_blank" rel="noopener" style="word-break:break-all">Gitee · ${e(repoShort(item.gitee))}</a>` : '暂无 Gitee 镜像';
    const repoLine = item.repo ? `${ghLine}<br>${gtLine}` : gtLine;
    const body = `<!DOCTYPE html>
<html lang="zh-CN" data-lang="zh">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(item.title)} · 星栈开发平台</title>
<meta name="description" content="${e(item.summary || item.subtitle || '')}">
<link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../assets/site.css">
</head>
<body>
<main>
<section class="detail-hero"><div class="wrap">
<div class="breadcrumb"><a href="../index.html">首页</a><i>/</i><a href="../capabilities.html">能力目录</a><i>/</i><span ${item.category_name_en ? `data-zh="${z(item.category_name)}" data-en="${z(item.category_name_en)}"` : ''}>${e(item.category_name || item.domain || '')}</span></div>
<div class="detail-grid"><div>
<div class="product-line"><span ${item.category_name_en ? `data-zh="${z(item.category_name)}" data-en="${z(item.category_name_en)}"` : ''}>${e(item.category_name || '')}</span> · <span ${item.type_en ? `data-zh="${z(item.type)}" data-en="${z(item.type_en)}"` : ''}>${e(item.type || '能力')}</span> <span>${e(item.product || '')}</span></div>
<h1 data-zh="${z(item.title)}" data-en="${z(item.title_en || item.title)}">${e(item.title)}</h1>
<p class="detail-summary" data-zh="${z(item.summary || item.subtitle || '')}" data-en="${z(item.summary_en || item.subtitle_en || item.summary || '')}">${e(item.summary || item.subtitle || '')}</p>
<div class="detail-actions"><a class="btn btn-primary" href="${e(item.repo || '../capabilities.html')}" target="_blank" rel="noopener" data-repo-link>打开 GitHub 仓库</a>${item.gitee ? `<a class="btn btn-ghost" href="${e(item.gitee)}" target="_blank" rel="noopener" data-gitee-link>打开 Gitee 仓库</a>` : ''}<a class="btn btn-ghost" href="../capabilities.html" data-zh="返回能力目录" data-en="Back to Catalog">返回能力目录</a></div>
</div><div class="detail-media"><div class="shot-frame">${img || '<div class="rec-noimg"><b>Z</b><span>星栈开发平台</span></div>'}</div></div></div>
</div></section>
<section class="detail-section section-white"><div class="wrap detail-two"><div class="detail-block">
<div class="section-kicker">01 / OVERVIEW <b data-zh="能力概览" data-en="Overview">能力概览</b></div>
<h2 data-zh="解决什么问题" data-en="What it solves">解决什么问题</h2><p data-zh="${z(item.problem || item.summary || '')}" data-en="${z(item.problem_en || item.summary_en || item.summary || '')}">${e(item.problem || item.summary || '')}</p>
<h2 style="margin-top:34px" data-zh="典型场景" data-en="Typical scenarios">典型场景</h2><ul class="detail-list">${scenarios}</ul>
</div><div class="info-panel"><h3 data-zh="能力信息" data-en="Capability info">能力信息</h3>
<dl class="info-row"><dt data-zh="输入 → 输出" data-en="Input → Output">输入 → 输出</dt><dd data-zh="${z(item.input_output || '')}" data-en="${z(item.input_output_en || item.input_output || '')}">${e(item.input_output || '')}</dd></dl>
<dl class="info-row"><dt data-zh="运行平台" data-en="Platform">运行平台</dt><dd data-zh="${z(item.platform || '')}" data-en="${z(item.platform_en || item.platform || '')}">${e(item.platform || '')}</dd></dl>
<dl class="info-row"><dt data-zh="交付状态" data-en="Status">交付状态</dt><dd data-zh="${z(item.status_note || item.status || '')}" data-en="${z(item.status_note_en || item.status_en || item.status_note || item.status || '')}">${e(item.status_note || item.status || '')}</dd></dl>
<dl class="info-row"><dt>开源仓库</dt><dd>${repoLine}</dd></dl>
</div></div></section>
<section class="detail-section section-paper"><div class="wrap"><div class="detail-block"><div class="section-kicker">02 / HIGHLIGHTS <b data-zh="技术亮点" data-en="Highlights">技术亮点</b></div><div class="highlight-grid">${highlights}</div></div>
<div class="info-panel" style="margin-top:20px"><h3 data-zh="交付内容" data-en="Deliverables">交付内容</h3><ul class="detail-list">${deliverables}</ul></div></div></section>
</main>
<footer class="site-footer"><div class="wrap"><p>© 星栈开发平台 · example.com</p></div></footer>
<script src="../assets/i18n-en.js"></script><script src="../assets/site.js"></script>
</body></html>`;
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, body, 'utf8');
    return rel;
  }

  contentAction(payload, webRoot) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid payload');
    const action = String(payload.action || '').trim().toLowerCase();
    if (!action) throw new Error('action required');
    const c = this.getContent();
    const now = new Date().toISOString();
    let out = { action };

    if (action === 'page.upsert') {
      const page = this.cleanPagePath(payload.page);
      const selector = this.cleanStr(payload.selector, 320);
      if (!selector) throw new Error('selector required');
      const mode = String(payload.mode || 'text').toLowerCase();
      const modes = ['text', 'html', 'attr', 'append', 'prepend', 'hide', 'css'];
      if (modes.indexOf(mode) === -1) throw new Error('mode must be ' + modes.join('|'));
      let attr = '';
      if (mode === 'attr') {
        attr = String(payload.attr || '').trim();
        if (!/^[A-Za-z_:][-A-Za-z0-9_:.]*$/.test(attr) || /^on/i.test(attr)) throw new Error('invalid attr');
      }
      const isHtml = mode === 'html' || mode === 'append' || mode === 'prepend';
      const zh = isHtml ? this.cleanHtml(payload.zh != null ? payload.zh : payload.value_zh, 8000) : this.cleanStr(payload.zh != null ? payload.zh : payload.value_zh, 8000);
      const en = isHtml ? this.cleanHtml(payload.en != null ? payload.en : payload.value_en, 8000) : this.cleanStr(payload.en != null ? payload.en : payload.value_en, 8000);
      const key = (page + '|' + selector + '|' + mode + '|' + attr).toLowerCase();
      const id = this.cleanStr(payload.id, 80).replace(/[^A-Za-z0-9_-]/g, '') || ('pg-' + crypto.createHash('sha1').update(key).digest('hex').slice(0, 12));
      const rec = { id, page, selector, mode, attr, zh, en, note: this.cleanStr(payload.note, 200), time: now };
      const idx = c.pageOverrides.findIndex((x) => x && (x.id === id || (x.page === page && x.selector === selector && x.mode === mode && x.attr === attr)));
      if (idx >= 0) c.pageOverrides[idx] = rec; else c.pageOverrides.push(rec);
      if (c.pageOverrides.length > 300) c.pageOverrides.splice(0, c.pageOverrides.length - 300);
      out.id = id; out.page = page; out.selector = selector; out.mode = mode; out.total = c.pageOverrides.length;
    } else if (action === 'page.remove') {
      const id = this.cleanStr(payload.id, 80);
      const page = payload.page ? this.cleanPagePath(payload.page) : '';
      const selector = this.cleanStr(payload.selector, 320);
      const before = c.pageOverrides.length;
      c.pageOverrides = c.pageOverrides.filter((x) => {
        if (!x) return false;
        if (id && x.id === id) return false;
        if (selector && x.selector === selector && (!page || x.page === page)) return false;
        return true;
      });
      out.removed = before - c.pageOverrides.length; out.total = c.pageOverrides.length;
      if (!out.removed) throw new Error('page override not found');
    } else if (action === 'catalog.upsert') {
      const item = this.cleanCatalogItem(payload.item || payload);
      const idx = c.catalog.findIndex((x) => x && (x.id === item.id || x.slug === item.slug));
      if (idx >= 0) c.catalog[idx] = item; else c.catalog.push(item);
      c.catalogRemoved = c.catalogRemoved.filter((x) => x !== item.id && x !== item.slug);
      if (c.catalog.length > 200) c.catalog.length = 200;
      let gen = null;
      try { gen = this.ensureCapabilityPage(item, webRoot || path.resolve(__dirname, '..', '..', 'wwwroot'), !!payload.regenerate_page); } catch (e) { gen = null; }
      out.id = item.id; out.slug = item.slug; out.detail_path = item.detail_path; out.generated_page = gen; out.total = c.catalog.length;
    } else if (action === 'catalog.remove') {
      const id = this.cleanStr(payload.id || payload.slug, 80);
      if (!id) throw new Error('id or slug required');
      c.catalog = c.catalog.filter((x) => x && x.id !== id && x.slug !== id);
      if (c.catalogRemoved.indexOf(id) === -1) c.catalogRemoved.push(id);
      out.id = id; out.removed = true;
    } else if (action === 'solution.upsert') {
      const item = this.cleanSolutionItem(payload.item || payload);
      const idx = c.solutions.findIndex((x) => x && x.id === item.id);
      if (idx >= 0) c.solutions[idx] = item; else c.solutions.push(item);
      c.solutionsRemoved = c.solutionsRemoved.filter((x) => x !== item.id);
      if (c.solutions.length > 100) c.solutions.length = 100;
      out.id = item.id; out.total = c.solutions.length;
    } else if (action === 'solution.remove') {
      const id = this.slugify(payload.id || payload.slug, '');
      if (!id) throw new Error('solution id required');
      c.solutions = c.solutions.filter((x) => x && x.id !== id);
      if (c.solutionsRemoved.indexOf(id) === -1) c.solutionsRemoved.push(id);
      out.id = id; out.removed = true;
    } else if (action === 'project.upsert') {
      const item = this.cleanProjectItem(payload.item || payload);
      const idx = c.projects.findIndex((x) => x && (x.id === item.id || (x.repo && item.repo && x.repo === item.repo)));
      if (idx >= 0) c.projects[idx] = item; else c.projects.push(item);
      c.projectsRemoved = c.projectsRemoved.filter((x) => x !== item.id && x !== item.product && x !== item.repo);
      if (c.projects.length > 300) c.projects.length = 300;
      out.id = item.id; out.product = item.product; out.total = c.projects.length;
    } else if (action === 'project.remove') {
      const id = this.cleanStr(payload.id || payload.repo || payload.product, 120);
      if (!id) throw new Error('project id required');
      c.projects = c.projects.filter((x) => x && x.id !== id && x.product !== id && x.repo !== id);
      if (c.projectsRemoved.indexOf(id) === -1) c.projectsRemoved.push(id);
      out.id = id; out.removed = true;
    } else if (action === 'gallery.upsert') {
      const item = this.cleanGalleryItem(payload.item || payload);
      this.upsertGalleryRecord(c, item);
      out.id = item.id; out.src = item.src; out.total = c.gallery.length;
    } else if (action === 'gallery.remove') {
      const id = this.cleanStr(payload.id, 80);
      if (!id) throw new Error('gallery id required');
      c.gallery = c.gallery.filter((x) => x && x.id !== id);
      if (c.galleryRemoved.indexOf(id) === -1) c.galleryRemoved.push(id);
      out.id = id; out.removed = true;
    } else {
      throw new Error('unsupported action: ' + action);
    }
    c.updatedAt = now;
    c.updatedBy = this.cleanStr(payload.by || 'zops', 60);
    this.writeJsonAtomic('content.json', c);
    out.updatedAt = now;
    return out;
  }

  writeJsonAtomic(name, obj) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = this.file(name + '.tmp-' + process.pid + '-' + Date.now());
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, this.file(name));
  }

  cleanStr(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 500);
  }

  cleanLink(v) {
    const s = this.cleanStr(v, 600);
    if (!s) return '';
    if (/^(https?:\/\/|\/(?!\/)|[A-Za-z0-9_.#?=&%+\-\/]+$)/.test(s) && !/^javascript:/i.test(s) && !/^data:/i.test(s) && s.indexOf('..') === -1) return s;
    return '';
  }

  projectSlugSet() {
    const root = this.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    const file = path.join(root, 'assets', 'project-catalog.json');
    try {
      const st = fs.statSync(file);
      if (!this._projectSlugCache || st.mtimeMs !== this._projectSlugMtime) {
        const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
        const set = new Set();
        for (const p of (doc && doc.projects) || []) {
          if (p && p.key) set.add(String(p.key));
          if (p && p.slug) set.add(String(p.slug));
        }
        this._projectSlugCache = set;
        this._projectSlugMtime = st.mtimeMs;
      }
      return this._projectSlugCache;
    } catch (e) { return this._projectSlugCache; }
  }

  // Normalize historical /capability/<slug>.html links when the static page is absent.
  normalizeLiveLink(v, webRoot) {
    const s = this.cleanLink(v);
    if (!s) return '';
    const m = s.match(/^(https?:\/\/[^\/]+)?\/?capability\/([A-Za-z0-9_-]+)\.html(?:[?#].*)?$/i);
    if (!m) return s;
    const slug = m[2];
    const root = webRoot || this.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    try {
      if (fs.existsSync(path.join(root, 'capability', slug + '.html'))) return s;
    } catch (e) { /* fall through to project page */ }
    const slugs = this.projectSlugSet();
    if (slugs && slugs.has(slug)) return (m[1] || '') + '/project.html?id=' + encodeURIComponent(slug);
    return s;
  }

  cleanRepo(v) {
    const s = this.cleanStr(v, 400);
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        if (u.username || u.password) { u.username = ''; u.password = ''; }
        u.protocol = 'https:';
        return u.toString().replace(/\/$/, '');
      } catch (e) { return ''; }
    }
    return this.cleanLink(s);
  }

  parseImageUpload(payload) {
    let raw = '';
    if (typeof payload.image_base64 === 'string' && payload.image_base64.trim()) raw = payload.image_base64.trim();
    else if (typeof payload.image === 'string' && /^data:image\//i.test(payload.image)) raw = payload.image.trim();
    if (!raw) return null;
    let mime = '';
    let b64 = raw;
    const m = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i);
    if (m) { mime = m[1].toLowerCase(); b64 = m[2]; }
    else if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw new Error('invalid image base64');
    b64 = b64.replace(/\s+/g, '');
    let buf;
    try { buf = Buffer.from(b64, 'base64'); } catch (e) { throw new Error('invalid image base64'); }
    if (!buf || buf.length < 16) throw new Error('image too small');
    if (buf.length > 4 * 1024 * 1024) throw new Error('image too large (max 4MB)');
    let ext = '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ext = 'png';
    else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
    else if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') ext = 'webp';
    else if (buf.slice(0, 4).toString('ascii') === 'GIF8') ext = 'gif';
    else throw new Error('unsupported image type (png/jpg/webp/gif only)');
    if (mime === 'image/jpeg') mime = 'image/jpeg';
    return { buf, ext, mime: mime || ('image/' + ext) };
  }

  // Agent / ops push API: message | community | project | update | image
  push(payload, webRoot) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid payload');
    const type = String(payload.type || payload.kind || 'message').toLowerCase();
    if (['message', 'community', 'project', 'update', 'image'].indexOf(type) === -1) throw new Error('type must be message|community|project|update|image');
    const now = new Date();
    const stamp = now.toISOString();
    const live = this.getLive();
    let id = (this.cleanStr(payload.id, 40).replace(/[^A-Za-z0-9_-]/g, '') || (type + '-' + now.getTime().toString(36) + '-' + crypto.randomBytes(3).toString('hex')));
    // 显式 ID 撞车时自动追加序号，避免同一 ID 在 live/归档里覆盖或丢失新旧两条记录。
    const usedIds = new Set((live.items || []).map((x) => x && x.id).filter(Boolean));
    if (usedIds.has(id)) {
      const base = id.replace(/-\d+$/, '');
      let n = 2;
      while (usedIds.has(base + '-' + n)) n += 1;
      id = base + '-' + n;
    }
    const categories = this.cleanCategories(
      payload.categories != null ? payload.categories : (payload.category != null ? payload.category : null),
      payload.domain ? [payload.domain] : []
    );
    const item = {
      id,
      type,
      time: stamp,
      title: this.cleanStr(payload.title, 160),
      title_en: this.cleanStr(payload.title_en, 160),
      text: this.cleanStr(payload.text, 2000),
      text_en: this.cleanStr(payload.text_en, 2000),
      summary: this.cleanStr(payload.summary, 2000),
      summary_en: this.cleanStr(payload.summary_en, 2000),
      tag: this.cleanStr(payload.tag, 40) || (type === 'project' ? '项目' : type === 'image' ? '图库' : type === 'community' ? '社区' : '动态'),
      tag_en: this.cleanStr(payload.tag_en, 60),
      author: this.cleanStr(payload.author, 40) || '星栈开发平台',
      author_en: this.cleanStr(payload.author_en, 60),
      role: this.cleanStr(payload.role, 60),
      role_en: this.cleanStr(payload.role_en, 80),
      link: this.normalizeLiveLink(payload.link, webRoot),
      repo: this.cleanRepo(payload.repo),
      gitee: this.cleanRepo(payload.gitee),
      image: '',
      categories,
      domain: this.cleanStr(payload.domain, 40) || categories[0] || '',
      cap: this.cleanStr(payload.cap, 60)
    };
    item.categories = deriveCategories(item);
    item.domain = this.cleanStr(payload.domain, 40) || item.categories[0] || '';
    const uploaded = this.parseImageUpload(payload);
    if (uploaded) {
      const root = webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
      const dir = path.join(root, 'assets', 'pushed');
      fs.mkdirSync(dir, { recursive: true });
      const fileName = id + '.' + uploaded.ext;
      fs.writeFileSync(path.join(dir, fileName), uploaded.buf);
      item.image = 'assets/pushed/' + fileName;
    } else if (typeof payload.image === 'string' && /^(assets\/(?!.*\.\.)[A-Za-z0-9_\-./]+\.(?:png|jpg|jpeg|webp|gif)|https:\/\/[^\s]+)$/i.test(payload.image.trim())) {
      item.image = payload.image.trim();
    } else if (type === 'image') {
      throw new Error('image requires image_base64 (<=4MB png/jpg/webp/gif) or image url/assets path');
    }
    if (type === 'image' && !item.title) item.title = path.basename(item.image);
    if (!item.title && !item.text && !item.summary && !item.image && !item.link) throw new Error('title, text, summary, link or image is required');
    if (type === 'community' && !item.text && !item.title) throw new Error('community post requires text');

    live.items.unshift(item);
    if (live.items.length > 200) live.items.length = 200;
    if (type === 'community') {
      live.community.unshift({ id: item.id, time: item.time, author: item.author, author_en: item.author_en, role: item.role, role_en: item.role_en, text: item.text || item.title, text_en: item.text_en || item.title_en, title: item.title, title_en: item.title_en, tag: item.tag, tag_en: item.tag_en, categories: item.categories, link: item.link });
      if (live.community.length > 100) live.community.length = 100;
    }
    live.updatedAt = stamp;
    this.writeJsonAtomic('live.json', live);
    let gallery = null;
    if (type === 'image' && payload.gallery !== false) {
      try {
        const c = this.getContent();
        const repoName = this.cleanStr(payload.repo_name || payload.product || (item.repo ? path.basename(item.repo.replace(/\/$/, '')) : ''), 80) || '星栈开发平台';
        gallery = this.cleanGalleryItem({
          id: item.id,
          src: item.image,
          title: payload.image_title || item.title || item.text || '星栈开发平台 screenshot',
          title_en: payload.image_title_en || item.title_en || item.text_en || '',
          repo: repoName,
          repo_url: item.repo,
          domain: item.domain || 'dev',
          categories: item.categories || [],
          caps: item.cap ? [item.cap] : [],
          w: payload.width, h: payload.height,
          source: 'pushed'
        });
        this.upsertGalleryRecord(c, gallery);
        c.updatedAt = stamp;
        c.updatedBy = 'zops-push-image';
        this.writeJsonAtomic('content.json', c);
      } catch (e) { gallery = null; }
    }
    let auto = null;
    if (type === 'community') auto = { id: item.id, time: item.time, author: item.author, author_en: item.author_en, role: item.role, role_en: item.role_en, text: item.text || item.title, text_en: item.text_en || item.title_en, title: item.title, title_en: item.title_en, tag: item.tag, tag_en: item.tag_en, categories: item.categories, link: item.link };
    if (this.feedHooks && typeof this.feedHooks.onLive === 'function') {
      try { this.feedHooks.onLive(item); } catch (e) { /* feed archive hook must not break push */ }
    }
    return { type, id: item.id, time: stamp, item, gallery, communityCount: live.community.length, itemCount: live.items.length, auto };
  }

  saveBundle(payload) {
    if (!payload || typeof payload !== 'object') throw new Error('invalid payload');
    const projects = payload.projects;
    const updates = payload.updates;
    const meta = payload.meta || {};
    if (!projects || !Array.isArray(projects.items)) throw new Error('projects.items required');
    if (!updates || !Array.isArray(updates.items)) throw new Error('updates.items required');
    if (projects.items.length > 500 || updates.items.length > 500) throw new Error('too many items');
    const out = {
      meta: Object.assign({}, meta, { receivedAt: new Date().toISOString(), receivedFrom: 'zops-push' }),
      projects,
      updates
    };
    fs.mkdirSync(this.dir, { recursive: true });
    for (const [name, obj] of [['projects.json', out.projects], ['updates.json', out.updates], ['meta.json', out.meta]]) {
      const tmp = this.file(name + '.tmp');
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
      fs.renameSync(tmp, this.file(name));
    }
    if (this.feedHooks && typeof this.feedHooks.onUpdates === 'function') {
      try { this.feedHooks.onUpdates(out.updates.items || []); } catch (e) { /* ignore archive hook errors */ }
    }
    return { projects: out.projects.items.length, updates: out.updates.items.length, receivedAt: out.meta.receivedAt };
  }

  shell(title, desc, canonical, bodyHtml, extraScript) {
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/site.css">
<style>
.sd-toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:14px 0 22px}
.sd-toolbar input,.sd-toolbar select{padding:8px 10px;border:1px solid #cfd8d3;border-radius:8px;background:#fff;font-size:14px;color:#17201c}
.sd-chip{border:1px solid #cfd8d3;background:#fff;border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer;color:#17201c}
.sd-chip.active{background:#0c1210;color:#fff;border-color:#0c1210}
.sd-stat{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:16px 0 24px}
.sd-card{border:1px solid #dde5e0;border-radius:12px;padding:14px 16px;background:#fff}
.sd-card b{display:block;font-size:24px;color:#0c1210}
.sd-card span{font-size:12px;color:#5b6b63}
.sd-table{width:100%;border-collapse:collapse;font-size:14px;background:#fff}
.sd-table th,.sd-table td{border-bottom:1px solid #e3eae6;padding:10px 8px;text-align:left;vertical-align:top}
.sd-table th{font-size:12px;color:#5b6b63;font-weight:600;white-space:nowrap}
.sd-table td.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.sd-live{display:inline-block;font-size:12px;padding:3px 9px;border-radius:999px;background:#e7f5ee;color:#11643f;border:1px solid #b8e0cb}
.sd-muted{color:#5b6b63;font-size:12px}
.sd-empty{padding:36px;text-align:center;color:#5b6b63;border:1px dashed #cfd8d3;border-radius:12px}
@media(max-width:720px){.sd-table thead{display:none}.sd-table tr{display:block;border-bottom:1px solid #e3eae6;padding:8px 0}.sd-table td{display:block;border:0;padding:4px 8px}}
</style>
</head>
<body>
<header class="site-header"><div class="wrap header-inner">
<a class="brand" href="/index.html" aria-label="星栈开发平台 首页"><span class="brand-mark">Z</span><span class="brand-text"><strong>星栈开发平台</strong><span>软件开发与能力平台</span></span></a>
<nav class="main-nav" aria-label="主导航"><a href="/index.html">首页</a><a href="/capabilities.html">能力目录</a><a href="/solutions.html">行业方案</a><a href="/platform.html">平台技术</a><a class="active" href="/updates.html">动态</a><a href="/about.html">关于</a><a href="/forum/">论坛</a></nav>
</div></header>
${bodyHtml}
<footer class="site-footer"><div class="wrap"><p class="sd-muted">星栈开发平台 · 本页由 zforum 按数据文件实时渲染（自动运营，无需重建静态页）</p></div></footer>
<script>${extraScript || ''}</script>
</body>
</html>`;
  }

  renderUpdatesPage(b) {
    const updatedAt = b.meta.receivedAt || (b.updates && b.updates.generatedAt) || '';
    const items = (b.updates && b.updates.items) || [];
    const count = (b.projects && b.projects.counts) || {};
    const tags = Array.from(new Set(items.map((x) => x.tag).filter(Boolean)));
    const timeline = items.length
      ? items.map((x) => `<article class="timeline-item" data-tag="${esc(x.tag || '')}" data-text="${esc((x.title || '') + ' ' + (x.summary || ''))}">
  <div class="timeline-date">${esc(fmtDate(x.date))}</div>
  <div class="timeline-main"><span class="t-tag">${esc(x.tag || '动态')}</span><h3>${esc(x.title || '')}</h3><p>${esc(x.summary || '')}</p>${x.link ? `<a href="${esc(x.link)}">查看相关入口</a>` : ''}</div>
</article>`).join('\n')
      : '<div class="sd-empty">暂无更新数据。等待 运维端 的 <code>zops data refresh --push</code> 推送。</div>';
    const chips = ['全部'].concat(tags).map((t, i) => `<button type="button" class="sd-chip${i === 0 ? ' active' : ''}" data-tag="${esc(t === '全部' ? '' : t)}">${esc(t)}</button>`).join('');
    const body = `<main>
<section class="page-hero"><div class="wrap">
<div class="breadcrumb"><a href="/index.html">首页</a><i>/</i><span>更新动态</span></div>
<span class="eyebrow">LIVE UPDATES · AUTO REFRESH</span>
<h1>持续演进的真实项目</h1>
<p>本页实时读取运营数据（项目仓库状态与更新事件），数据一刷新页面即更新，不需要重新生成静态 HTML。</p>
<p><span class="sd-live">数据时间：${esc(updatedAt ? updatedAt.replace('T', ' ').slice(0, 19) + ' UTC' : '等待首次刷新')}</span> <span class="sd-muted">　项目 ${esc(count.total || (b.projects.items || []).length)} 个 · 动态 ${esc(items.length)} 条</span></p>
</div></section>
<section class="section section-paper"><div class="wrap">
<div class="sd-stat">
  <div class="sd-card"><b>${esc(count.total || (b.projects.items || []).length)}</b><span>已接入公开项目</span></div>
  <div class="sd-card"><b>${esc(count.githubStars != null ? count.githubStars : '—')}</b><span>GitHub 累计 Star</span></div>
  <div class="sd-card"><b>${esc(count.githubForks != null ? count.githubForks : '—')}</b><span>GitHub 累计 Fork</span></div>
  <div class="sd-card"><b>${esc(count.active30d != null ? count.active30d : '—')}</b><span>近 30 天有提交的项目</span></div>
</div>
<div class="sd-toolbar"><input id="sd-q" type="search" placeholder="搜索动态标题或摘要…" aria-label="搜索动态"><span>${chips}</span></div>
<div class="timeline" id="sd-timeline">${timeline}</div>
<p class="sd-muted">项目状态见 <a href="/projects.html">项目状态看板</a>；数据 JSON：<a href="/api/site/data">/api/site/data</a>（匿名只读聚合）。</p>
</div></section></main>`;
    const js = `(function(){
  var q=document.getElementById('sd-q'), tl=document.getElementById('sd-timeline');
  if(!tl) return;
  var cards=[].slice.call(tl.querySelectorAll('.timeline-item'));
  var tagFilter='';
  function apply(){
    var kw=(q&&q.value||'').trim().toLowerCase();
    cards.forEach(function(c){
      var okTag=!tagFilter || c.getAttribute('data-tag')===tagFilter;
      var okKw=!kw || (c.getAttribute('data-text')||'').toLowerCase().indexOf(kw)>=0;
      c.style.display=(okTag&&okKw)?'':'none';
    });
  }
  if(q) q.addEventListener('input',apply);
  [].forEach.call(document.querySelectorAll('.sd-chip'),function(btn){
    btn.addEventListener('click',function(){
      [].forEach.call(document.querySelectorAll('.sd-chip'),function(b){b.classList.remove('active');});
      btn.classList.add('active'); tagFilter=btn.getAttribute('data-tag')||''; apply();
    });
  });
})();`;
    return this.shell('更新动态 · 星栈开发平台', '星栈开发平台 更新动态：实时数据驱动的项目发布与进展（自动刷新）。', 'https://example.com/updates.html', body, js);
  }

  renderProjectsPage(b) {
    const updatedAt = b.meta.receivedAt || (b.projects && b.projects.generatedAt) || '';
    const items = (b.projects && b.projects.items) || [];
    const rows = items.length
      ? items.map((p) => {
          const g = p.github || {};
          const rel = g.latestRelease ? `${esc(g.latestRelease.tag || '')} <span class="sd-muted">${esc(fmtDate(g.latestRelease.publishedAt))}</span>` : '<span class="sd-muted">—</span>';
          const repo = (p.repo ? `<a href="${esc(p.repo)}" target="_blank" rel="noopener">GitHub · ${esc(p.repoLabel || p.repo.replace('https://github.com/', ''))}</a>` : '') + (p.gitee ? `<br><a href="${esc(p.gitee)}" target="_blank" rel="noopener">Gitee · ${esc(p.gitee.replace('https://gitee.com/', ''))}</a>` : (p.repo ? '<br><span class="sd-muted">暂无 Gitee 镜像</span>' : '<span class="sd-muted">—</span>'));
          return `<tr data-text="${esc((p.product || '') + ' ' + (p.title || '') + ' ' + (p.category || '') + ' ' + (p.repo || '') + ' ' + (p.gitee || ''))}">
  <td><strong>${esc(p.product || p.name || '')}</strong><div class="sd-muted">${esc(p.category || '')}</div></td>
  <td>${esc(p.title || '')}</td>
  <td>${repo}</td>
  <td class="num">${esc(g.stars != null ? g.stars : '—')}</td>
  <td class="num">${esc(g.forks != null ? g.forks : '—')}</td>
  <td>${esc(fmtDate(g.pushedAt))}</td>
  <td>${rel}</td>
  <td>${p.archived ? '归档' : (p.status || 'active')}</td>
</tr>`;
        }).join('\n')
      : '<tr><td colspan="8"><div class="sd-empty">暂无项目数据。等待 <code>zops data refresh --push</code>。</div></td></tr>';
    const body = `<main>
<section class="page-hero"><div class="wrap">
<div class="breadcrumb"><a href="/index.html">首页</a><i>/</i><span>项目状态看板</span></div>
<span class="eyebrow">PROJECT STATUS · LIVE</span>
<h1>项目状态看板</h1>
<p>列出 平台公开仓库的最新 Star / Fork / 最近提交 / 最新 Release。数据由 运维端 定时 <code>zops data refresh --push</code> 推送，页面实时渲染。</p>
<p><span class="sd-live">数据时间：${esc(updatedAt ? updatedAt.replace('T', ' ').slice(0, 19) + ' UTC' : '等待首次刷新')}</span></p>
</div></section>
<section class="section section-paper"><div class="wrap">
<div class="sd-toolbar"><input id="sd-q" type="search" placeholder="搜索项目 / 分类 / 仓库…" aria-label="搜索项目"></div>
<div style="overflow-x:auto"><table class="sd-table" id="sd-projects"><thead><tr><th>项目</th><th>定位</th><th>仓库</th><th>Stars</th><th>Forks</th><th>最近提交</th><th>最新 Release</th><th>状态</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="sd-muted"><a href="/updates.html">← 返回更新动态</a> · 数据 JSON：<a href="/api/site/projects.json">/api/site/projects.json</a></p>
</div></section></main>`;
    const js = `(function(){var q=document.getElementById('sd-q'),tb=document.querySelector('#sd-projects tbody');if(!q||!tb)return;var rows=[].slice.call(tb.querySelectorAll('tr'));q.addEventListener('input',function(){var kw=q.value.trim().toLowerCase();rows.forEach(function(r){var t=r.getAttribute('data-text');if(t==null)return;r.style.display=(!kw||t.toLowerCase().indexOf(kw)>=0)?'':'none';});});})();`;
    return this.shell('项目状态看板 · 星栈开发平台', '平台公开项目实时状态：Star、Fork、最近提交、最新 Release。', 'https://example.com/projects.html', body, js);
  }
}

module.exports = { SiteData };
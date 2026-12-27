(function () {
  'use strict';

  /* ======================================================================
     Language / i18n helpers
     ====================================================================== */
  var LANG = document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  function T(zh, en) { return LANG === 'en' ? en : zh; }
  function pickField(obj, base) {
    obj = obj || {};
    if (LANG === 'en') {
      var en = obj[base + '_en'];
      if (en) return String(en);
    }
    var zh = obj[base];
    if (LANG === 'en' && zh !== undefined && zh !== null) {
      var dict = window.ZSTUDIO_EN || {};
      var hit = dict[String(zh).replace(/\s+/g, ' ').trim()];
      if (hit) return String(hit);
    }
    if (zh !== undefined && zh !== null && String(zh).trim() !== '') return String(zh);
    if (obj[base + '_en']) return String(obj[base + '_en']);
    return '';
  }
  function normalize(value) { return (value || '').toString().trim().toLowerCase(); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function safeUrl(u) {
    if (!u) return '#';
    u = String(u);
    if (/^(https?:|mailto:|news:)/i.test(u)) return u;
    if (/^javascript:/i.test(u)) return '#';
    if (/^data:/i.test(u)) return '#';
    return u;
  }
  function fmtDate(value) {
    if (!value) return '—';
    var s = String(value);
    var m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : s;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDateTime(value) {
    if (!value) return '—';
    var d = parseDate(value);
    if (!d) return fmtDate(value);
    var c = new Date(d.getTime() + 8 * 3600000);
    return c.getUTCFullYear() + '-' + pad2(c.getUTCMonth() + 1) + '-' + pad2(c.getUTCDate()) + ' ' + pad2(c.getUTCHours()) + ':' + pad2(c.getUTCMinutes());
  }
  function parseDate(value) {
    if (!value) return null;
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  function timeAgo(value) {
    var d = parseDate(value);
    if (!d) return '—';
    var diff = Math.max(0, Date.now() - d.getTime());
    var mins = Math.floor(diff / 60000);
    if (mins < 60) return mins <= 1 ? T('刚刚', 'just now') : T(mins + ' 分钟前', mins + ' min ago');
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return T(hrs + ' 小时前', hrs + ' h ago');
    var days = Math.floor(hrs / 24);
    if (days < 30) return T(days + ' 天前', days + ' d ago');
    return fmtDate(value);
  }
  var BASE = /\/capability\//.test(window.location.pathname) ? '../' : '';
  function absPath(p) {
    if (!p) return '#';
    if (/^(https?:|mailto:|news:|#)/i.test(p)) return p;
    if (p.charAt(0) === '/') return p;
    return BASE + p;
  }
  function freshSeed() { return String(Date.now()) + Math.floor(Math.random() * 100000); }
  function rawObjId(v) {
    if (!v || typeof v !== 'object') return '';
    return String(v.id || v.slug || v || '');
  }

  /* ======================================================================
     Theme (dark / light)
     ====================================================================== */
  var THEME_KEY = 'zstudio-theme';
  function readStoredTheme() {
    try { var s = localStorage.getItem(THEME_KEY); if (s === 'dark' || s === 'light') return s; } catch (e) {}
    return null;
  }
  function getTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t === 'dark' || t === 'light') return t;
    var stored = readStoredTheme();
    if (stored) return stored;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function syncThemeUI(t) {
    var meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0c1210' : '#f3f0e8');
    var btn = document.querySelector('[data-theme-toggle]');
    if (btn) {
      var label = t === 'dark' ? T('切换到浅色主题', 'Switch to light theme') : T('切换到暗色主题', 'Switch to dark theme');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    }
  }
  function setTheme(t, persist) {
    t = t === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    if (persist) { try { localStorage.setItem(THEME_KEY, t); } catch (e) {} }
    syncThemeUI(t);
  }
  setTheme(getTheme(), false);
  var themeBtn = document.querySelector('[data-theme-toggle]');
  if (themeBtn) themeBtn.addEventListener('click', function () { setTheme(getTheme() === 'dark' ? 'light' : 'dark', true); });

  /* ======================================================================
     Header scroll & mobile nav & language toggle
     ====================================================================== */
  var header = document.querySelector('.site-header');
  function onScroll() { if (header) header.classList.toggle('scrolled', window.scrollY > 12); }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  var toggle = document.querySelector('.menu-toggle');
  var nav = document.querySelector('.main-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? T('关闭导航', 'Close menu') : T('打开导航', 'Open menu'));
    });
    nav.addEventListener('click', function (e) {
      if (e.target.tagName === 'A') {
        nav.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', T('打开导航', 'Open menu'));
      }
    });
  }

  function syncActiveNav() {
    var path = window.location.pathname || '/';
    if (path === '/index.html' || path === '/') path = '/index.html';
    else if (/\/forum(\/|$)/.test(path)) path = '/forum/';
    else if (/\/updates(\.html)?$/.test(path)) path = '/updates.html';
    else if (/\/profile(\.html)?$/.test(path)) path = '/profile.html';
    else if (/\/about(\.html)?$/.test(path) || /\/contact(\.html)?$/.test(path)) path = '/about.html';
    if (!nav) return;
    Array.prototype.forEach.call(nav.querySelectorAll('a'), function (a) {
      var href = (a.getAttribute('href') || '').replace(/^https?:\/\/[^/]+/, '');
      var on = href === path;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }
  syncActiveNav();
  var langBtn = document.querySelector('[data-lang-toggle]');
  if (langBtn) {
    if (LANG === 'en') langBtn.textContent = 'ZH';
    else langBtn.textContent = 'EN';
    langBtn.addEventListener('click', function () {
      var next = LANG === 'en' ? 'zh' : 'en';
      try { localStorage.setItem('zstudio-lang', next); } catch (e) {}
      var url = new URL(window.location.href);
      url.searchParams.set('lang', next);
      window.location.href = url.toString();
    });
  }

  /* ======================================================================
     Static i18n for pre-rendered HTML (dictionary: assets/i18n-en.js)
     ====================================================================== */
  function lookupDict(raw) {
    var dict = window.ZSTUDIO_EN || {};
    var trimmed = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!trimmed) return null;
    if (Object.prototype.hasOwnProperty.call(dict, trimmed)) return dict[trimmed];
    return null;
  }
  function translateValue(raw) {
    if (raw == null) return null;
    var s = String(raw);
    var hit = lookupDict(s);
    if (hit != null) return String(hit);
    if (/·\s*站长\s*$/.test(s)) return s.replace(/·\s*站长\s*$/, '· the site owner');
    var r, gx;
    if (r = s.match(/^(.+?) · (.+)$/)) { gx = lookupDict(r[2]); if (gx != null) return r[1] + ' · ' + gx; }
    if (r = s.match(/^Enlarge (.+)$/)) { gx = translateValue(r[1]); if (gx != null) return 'Enlarge ' + gx; }
    if (r = s.match(/^(.+) 发布 ([A-Za-z0-9._-]+)$/)) return r[1] + ' released ' + r[2];
    if (r = s.match(/^(.+) 最近有新提交$/)) return r[1] + ' has new commits';
    if (r = s.match(/^(.+) 仓库发布新版本 ([^，]+)，详见 Release 页面。$/)) return r[1] + ' repository released new version ' + r[2] + '; see the Release page.';
    if (r = s.match(/^仓库默认分支最近一次提交在 ([^（]+)（([\s\S]*)）。$/)) { var ci = translateValue(r[2]); if (ci == null) { var sm = r[2].match(/^([\s\S]+?)( - [A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/); if (sm) { var bi = translateValue(sm[1]); if (bi != null) ci = bi + sm[2]; } } if (ci == null) ci = r[2]; return 'Latest commit on the default branch on ' + r[1] + ' (' + ci + ').'; }
    if (r = s.match(/^(@\S+) · (管理员|成员) · 注册于 (.+) · 发帖 (\d+) 篇$/)) return r[1] + ' · ' + (r[2] === '管理员' ? 'Admin' : 'Member') + ' · Registered ' + r[3] + ' · ' + r[4] + ' posts';
    if (r = s.match(/^（新增 (\d+) 位成员 · (\d+) 个主题 · (\d+) 篇帖子 · 可用邀请码 (\d+) 个）$/)) return '(' + r[1] + ' new members · ' + r[2] + ' topics · ' + r[3] + ' posts · ' + r[4] + ' active invite codes)';
    if (r = s.match(/^M1种子 (SEED-\d+)$/)) return 'M1 Seed ' + r[1];
    if (r = s.match(/^（共 (\d+) 封 · 未读 (\d+) 封）$/)) return '(' + r[1] + ' messages · ' + r[2] + ' unread)';
    if (r = s.match(/^(.+) · (数据与采集|语音与语言|图像与视觉|媒体与流媒体|工业与行业方案|工业与行业|系统与网络|工程与桌面|平台与社区)$/)) { var dm = translateValue(r[2]); if (dm != null) return r[1] + ' · ' + dm; }
    if (r = s.match(/^以 (.+) 的身份回复$/)) { var rep = translateValue(r[1]) || r[1]; return 'Replying as ' + rep; }
    if (r = s.match(/^(.+) \| ([^\u3400-\u9fff]+)$/)) { var bh = translateValue(r[1]); if (bh != null) return bh; }
    if (r = s.match(/^(.+) — Z-Studio 社区论坛$/)) { var fd = translateValue(r[1]); if (fd != null) return fd + ' — Z-Studio Community Forum'; }
    if (r = s.match(/^BOARD · 新闻组 (.+)$/)) return 'BOARD · Newsgroup ' + r[1];
    if (r = s.match(/^(.+) · 共 (\d+) 个主题。$/)) { var bt = translateValue(r[1]); if (bt != null) return bt + ' · ' + r[2] + ' topic' + (r[2] === '1' ? '' : 's') + '.'; }
    if (r = s.match(/^(.+) · 主题列表$/)) { var tl = translateValue(r[1]); if (tl != null) return tl + ' · Topic list'; }
    if (r = s.match(/^Z-Studio 精选 · (.+)$/)) return 'Z-Studio featured · ' + r[1];
    if (r = s.match(/^(.+) 视频归档清单 Demo (\d+)$/)) return r[1] + ' Video Archive Manifest Demo ' + r[2];
    return null;
  }
  var I18N_SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, CODE: 1, PRE: 1, TEXTAREA: 1 };
  function skippableI18n(node) {
    var p = node && node.nodeType === 1 ? node : (node && node.parentNode);
    if (!p) return true;
    var el = p.nodeType === 1 ? p : p.parentNode;
    if (!el) return true;
    var tag = el.nodeName;
    if (I18N_SKIP[tag]) return true;
    if (el.closest) {
      if (el.closest('[data-no-i18n]')) return true;
      if (el.closest('[contenteditable="true"]')) return true;
    }
    return false;
  }
  function isForumPath() { return /^\/forum(\/|$)/.test(window.location.pathname); }
  function forumDynamic(raw) {
    var s = raw, r;
    if (r = s.match(/^(?:By|作者) (.+) · 发布于 (.+) · (\d+) 楼 · (\d+) 次浏览$/)) return 'By ' + r[1].replace(/官方/g, 'Official') + ' · Posted ' + r[2] + ' · #' + r[3] + ' · ' + r[4] + ' views';
    if (r = s.match(/^(\d+) 个板块 · (\d+) 个主题 · (\d+) 篇帖子 · (\d+) 位成员$/)) return r[1] + ' boards · ' + r[2] + ' topics · ' + r[3] + ' posts · ' + r[4] + ' members';
    if (r = s.match(/^(\d+) 主题$/)) return r[1] + ' topics';
    if (r = s.match(/^(\d+) 帖子$/)) return r[1] + ' posts';
    if (r = s.match(/^(\d+) 楼$/)) return '#' + r[1];
    if (r = s.match(/^(\d+) 次浏览$/)) return r[1] + ' views';
    if (r = s.match(/^(\d+) 人$/)) return r[1] + ' members';
    if (r = s.match(/^最近 (.+)$/)) return 'Latest ' + r[1].replace('官方', 'Official');
    if (r = s.match(/^作者 (.+)$/)) return 'By ' + r[1].replace('官方', 'Official');
    if (r = s.match(/^最后回复 (.+)$/)) return 'Last reply ' + r[1].replace('官方', 'Official');
    return null;
  }
  function translateTextNode(node) {
    if (!node || node.nodeType !== 3) return;
    if (skippableI18n(node)) return;
    var val = node.nodeValue || '';
    var m = val.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!m || !m[2]) return;
    var hit = translateValue(m[2]);
    if (hit != null) { var nv = m[1] + hit + m[3]; if (nv !== val) node.nodeValue = nv; return; }
    if (isForumPath()) {
      var dyn = forumDynamic(m[2]);
      if (dyn != null) { var nv2 = m[1] + dyn + m[3]; if (nv2 !== val) node.nodeValue = nv2; }
    }
  }
  function translateAttrs(el) {
    if (!el || el.nodeType !== 1) return;
    ['placeholder', 'aria-label', 'title', 'alt'].forEach(function (attr) {
      if (!el.hasAttribute(attr)) return;
      var v = el.getAttribute(attr);
      if (!v) return;
      var hit = translateValue(v);
      if (hit != null && hit !== v) el.setAttribute(attr, hit);
    });
  }
  function translateSubtree(root) {
    if (LANG !== 'en' || !root) return;
    var dict = window.ZSTUDIO_EN || {};
    if (!dict || !Object.keys(dict).length) return;
    if (root.nodeType === 3) { translateTextNode(root); return; }
    if (root.nodeType === 1) translateAttrs(root);
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: function (node) {
        if (node.nodeType === 1) return (node.nodeName === 'SCRIPT' || node.nodeName === 'STYLE' || node.nodeName === 'NOSCRIPT') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
        var p = node.parentNode;
        if (!p || I18N_SKIP[p.nodeName]) return NodeFilter.FILTER_REJECT;
        var anc = p.closest && p.closest('[data-no-i18n]');
        if (anc) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) {
      var cur = walker.currentNode;
      if (cur.nodeType === 3) translateTextNode(cur);
      else if (cur.nodeType === 1) translateAttrs(cur);
    }
  }
  function applyStaticI18n() {
    if (LANG !== 'en') return;
    var dict = window.ZSTUDIO_EN || {};
    if (!dict || !Object.keys(dict).length) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-en-html]'), function (node) {
      var en = node.getAttribute('data-en-html');
      if (en) node.innerHTML = en;
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-en-alt]'), function (node) {
      var ea = node.getAttribute('data-en-alt');
      if (ea) node.setAttribute('alt', ea);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-en]'), function (node) {
      var en = node.getAttribute('data-en');
      if (!en) return;
      if (node.children.length === 0 && node.textContent && node.textContent.trim() !== '') node.textContent = en;
      if (!node.children.length) {
        ['placeholder', 'title', 'aria-label'].forEach(function (a) {
          if (node.hasAttribute(a) && /[\u3400-\u4dbf\u4e00-\u9fff]/.test(node.getAttribute(a))) node.setAttribute(a, en);
        });
      }
    });
    translateSubtree(document.body);
    function translateHead() {
      if (document.title) {
        var dt = translateValue(document.title);
        if (dt == null && / · Z-Studio Community Forum$/.test(document.title)) {
          var eb = document.title.replace(/ · Z-Studio Community Forum$/, '');
          var ebt = translateValue(eb);
          if (ebt != null) dt = ebt + ' · Z-Studio Community Forum';
        }
        if (dt == null && / · Z-Studio 社区论坛$/.test(document.title)) {
          var base = document.title.replace(/ · Z-Studio 社区论坛$/, '');
          var bh = translateValue(base);
          if (bh != null) dt = bh + ' · Z-Studio Community Forum';
        }
        if (dt != null) document.title = dt;
      }
      Array.prototype.forEach.call(document.querySelectorAll('meta[name="description"], meta[property="og:title"], meta[property="og:description"]'), function (meta) {
        var v = meta.getAttribute('content');
        if (!v) return;
        var h = translateValue(v);
        if (h == null && / · Z-Studio Community Forum$/.test(v)) {
          var eb2 = v.replace(/ · Z-Studio Community Forum$/, '');
          var ebt2 = translateValue(eb2);
          if (ebt2 != null) h = ebt2 + ' · Z-Studio Community Forum';
        }
        if (h == null && / · Z-Studio 社区论坛$/.test(v)) {
          var base2 = v.replace(/ · Z-Studio 社区论坛$/, '');
          var b2 = translateValue(base2);
          if (b2 != null) h = b2 + ' · Z-Studio Community Forum';
        }
        if (h != null && h !== v) meta.setAttribute('content', h);
      });
    }
    translateHead();
    if (window.MutationObserver && !window.__zI18nObserver) {
      var pending = [];
      var flush = function () {
        var roots = pending.splice(0, pending.length);
        roots.forEach(function (r) { if (r && r.isConnected !== false) translateSubtree(r); });
      };
      var mo = new MutationObserver(function (recs) {
        recs.forEach(function (rec) {
          if (rec.type === 'childList') {
            rec.addedNodes.forEach(function (n) {
              if (n.nodeType === 1 ? !n.matches('[data-en], [data-en-html], [data-en-alt]') : n.nodeType === 3) pending.push(n);
              else if (n.nodeType === 1) pending.push(n);
            });
          } else if (rec.type === 'characterData') pending.push(rec.target);
          else if (rec.type === 'attributes') pending.push(rec.target);
        });
        if (pending.length && !mo._tm) mo._tm = setTimeout(function () { mo._tm = null; flush(); }, 60);
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'aria-label', 'title', 'alt'] });
      window.__zI18nObserver = mo;
    }
    [250, 800, 1800, 3200].forEach(function (ms) { setTimeout(translateHead, ms); });
  }

  /* ======================================================================
     Personas (must mirror zsite_engine.pas)
     ====================================================================== */
  var PROFILE_KEY = 'zstudio-profile';
  var PERSONA_ORDER = ['explorer', 'developer', 'industry', 'creator', 'researcher', 'voice', 'data', 'systems', 'gamedev', 'language', 'community'];
  var PERSONA_META = {
    explorer: {
      zh: { name: '技术探索者（默认）', short: '技术探索者', who: '初次访问者，希望快速了解真实可运行的能力与界面', focus: '跨语音、视觉、数据、媒体、平台与行业方案的均衡组合' },
      en: { name: 'Technical Explorer (default)', short: 'Explorer', who: 'a first-time visitor exploring runnable software capabilities and real interfaces', focus: 'a balanced mix of voice, vision, data, media, platform and industry solutions' }
    },
    developer: {
      zh: { name: '独立开发者', short: '独立开发者', who: '正在把 Z 系能力集成到桌面工具、服务与跨语言项目中的开发者', focus: '桌面工具、SQLite/数据、跨语言 API、自动化与可落地集成' },
      en: { name: 'Independent Developer', short: 'Developer', who: 'a developer integrating Z-series capabilities into desktop tools, services and cross-language projects', focus: 'desktop tools, SQLite/data, cross-language APIs, automation and practical integration' }
    },
    industry: {
      zh: { name: '工业技术负责人', short: '工业负责人', who: '正在评估可本地部署的视觉、质检、数据分析与交付方案的技术负责人', focus: '工业视觉、测量、质量控制、MQTT、本地数据与部署交付' },
      en: { name: 'Industry Technical Lead', short: 'Industry', who: 'a technical lead evaluating local, deployable vision, quality control and data solutions', focus: 'industrial vision, measurement, quality control, MQTT, local data and deployment' }
    },
    creator: {
      zh: { name: '内容与媒体创作者', short: '内容创作者', who: '正在搭建语音、字幕、音频与视频生产流程的创作者或媒体工程师', focus: 'TTS、ASR、字幕、流媒体、编解码与音视频生产' },
      en: { name: 'Content & Media Creator', short: 'Creator', who: 'a creator or media engineer building voice, subtitle, audio and video production workflows', focus: 'TTS, ASR, captions, streaming, codecs, audio and video production' }
    },
    researcher: {
      zh: { name: 'AI 研究者 / 学习者', short: 'AI 研究者', who: '正在探索本地模型、视觉、语音与跨语言桥接的学习者或研究者', focus: 'SAM3 视觉、语音识别、翻译、图表数据、表达式与 AI 智能体' },
      en: { name: 'AI Researcher & Learner', short: 'Researcher', who: 'an AI learner or researcher exploring local models, vision, speech and cross-language bridges', focus: 'SAM3 vision, speech recognition, translation, chart data, expressions and AI agents' }
    },
    voice: {
      zh: { name: '配音与语音应用玩家', short: '语音应用玩家', who: '寻找本地 TTS、声音克隆、配音与语音转写工具的个人创作者、主播或语音应用玩家', focus: 'TTS 引擎、声音克隆、多语种 ASR、字幕转写与本地配音工作流' },
      en: { name: 'Voice & Dubbing Enthusiast', short: 'Voice User', who: 'a creator, streamer or voice enthusiast looking for local TTS, voice cloning, dubbing and speech transcription tools', focus: 'TTS engines, voice cloning, multilingual ASR, captioning and local dubbing workflows' }
    },
    data: {
      zh: { name: '数据分析与可视化工程师', short: '数据可视化', who: '需要本地数据存储、统计学习、图表可视化、SPC 质量分析与数据采集的工程师', focus: 'Z-Chart 图表、ZDB2.0 存储、统计与决策引擎、SPC 质量分析、采集与清洗' },
      en: { name: 'Data & Visualization Engineer', short: 'Data & Viz', who: 'an engineer working with local storage, statistical learning, charting, SPC quality analysis and data collection', focus: 'Z-Chart, ZDB2.0 storage, statistics and decision engines, SPC quality analysis, collection and cleaning' }
    },
    systems: {
      zh: { name: '系统与网络工程师', short: '系统网络', who: '关注跨语言 RPC/IPC、MQTT 物联网、网络内核、加密隧道与本地服务编排的工程师', focus: '跨语言通信、Z-MQTT、网络与分布式内核、加密文件隧道、本地服务集成' },
      en: { name: 'Systems & Network Engineer', short: 'Systems', who: 'an engineer focused on cross-language RPC/IPC, MQTT IoT, network kernels, encrypted tunnels and local service orchestration', focus: 'cross-language messaging, Z-MQTT, network and distributed kernels, encrypted file tunnels and local service integration' }
    },
    gamedev: {
      zh: { name: '图形与游戏引擎开发者', short: '图形游戏', who: '从事 2D/3D 渲染、游戏引擎、图像编解码、视觉分析与沉浸式交互界面的开发者', focus: 'Z-Raster 渲染、LayaForPascal 游戏引擎、图像与视频编解码、视觉算法与真实界面演示' },
      en: { name: 'Graphics & Game Engine Developer', short: 'Graphics', who: 'a developer working on 2D/3D rendering, game engines, image codecs, vision analysis and immersive interfaces', focus: 'Z-Raster rendering, LayaForPascal game engine, image and video codecs, vision algorithms and real UI demos' }
    },
    language: {
      zh: { name: '语言与本地化工作者', short: '语言本地化', who: '处理中文分词、机器翻译、多模态描述、网页正文提取与多语种内容本地化的译者或语言工程师', focus: 'zChinese 中文处理、CTranslate2 翻译、多语种语音识别、正文抽取与多语言资料整理' },
      en: { name: 'Language & Localization Specialist', short: 'Language', who: 'a translator or language engineer handling Chinese NLP, machine translation, multimodal captions, article extraction and multilingual localization', focus: 'zChinese NLP, CTranslate2 translation, multilingual ASR, article extraction and multilingual content preparation' }
    },
    community: {
      zh: { name: '开源共建与社区贡献者', short: '社区共建', who: '希望提交项目、上传截图、参与论坛讨论并跟踪 Z 系仓库发布与社区动态的开源贡献者', focus: '社区论坛、项目提交与审核、推送历史、GitHub/Gitee/魔搭仓库动态、可复现的项目资料' },
      en: { name: 'Open-source & Community Contributor', short: 'Community', who: 'an open-source contributor who wants to submit projects, upload screenshots, join forum discussions and follow Z-series releases', focus: 'community forum, project submissions and review, push history, GitHub/Gitee/ModelScope activity and reproducible project assets' }
    }
  };
  // The Pascal recommendation engine only knows the original 5 profiles;
  // map newer website personas to their nearest engine profile for /api/recommend.
  var PERSONA_ENGINE = { voice: 'creator', data: 'developer', systems: 'developer', gamedev: 'researcher', language: 'researcher', community: 'explorer' };
  function engineProfileId(id) {
    id = id || currentProfile;
    return PERSONA_ENGINE[id] || normProfile(id);
  }
  function normProfile(id) { return PERSONA_META[id] ? id : 'explorer'; }
  function getStoredProfile() {
    try { return normProfile(localStorage.getItem(PROFILE_KEY) || 'explorer'); } catch (e) { return 'explorer'; }
  }
  var currentProfile = getStoredProfile();
  function setProfile(id) {
    if (id === 'auto') {
      if (visitorState) {
        visitorState.personaExplicit = null;
        visitorState.personaSource = 'auto';
        visitorState.persona = visitorState.autoPersona || 'explorer';
      }
      var autoId = normProfile((visitorState && visitorState.autoPersona) || currentProfile || 'explorer');
      currentProfile = autoId;
      try { localStorage.setItem(PROFILE_KEY, autoId); } catch (e) {}
      renderPersonaBars();
      refreshAllRecommendations();
      renderVisitorPanel();
      postVisitorPersona(null);
      return;
    }
    id = normProfile(id);
    if (id === currentProfile && (!visitorState || visitorState.personaExplicit === id)) return;
    if (visitorState) {
      visitorState.personaExplicit = id;
      visitorState.personaSource = 'explicit';
      visitorState.persona = id;
    }
    currentProfile = id;
    try { localStorage.setItem(PROFILE_KEY, id); } catch (e) {}
    renderPersonaBars();
    refreshAllRecommendations();
    renderVisitorPanel();
    postVisitorPersona(id);
  }
  function personaMeta(id, lang) {
    var key = lang || LANG;
    var m = PERSONA_META[id] || PERSONA_META.explorer;
    return m[key] || m.zh;
  }
  function personaNote(id) {
    var key = id || currentProfile;
    var m = personaMeta(key);
    if (visitorState) {
      if (visitorState.personaExplicit) {
        if (LANG === 'en') return 'Recommended by Z-Series engine Z.Learn.Recommend · Your knowledge profile: ' + m.name + ' (persona you chose) — you get: ' + m.focus;
        return '由 Z 系推荐引擎 Z.Learn.Recommend 实时推荐 · 你的知识画像：' + m.name + '（你手动选择） — 为你推荐：' + m.focus;
      }
      if ((visitorState.clicks || 0) === 0) {
        if (LANG === 'en') return 'Recommended by Z-Series engine Z.Learn.Recommend · Your knowledge profile starts as ' + m.name + ' (default; it learns from your clicks) — you get: ' + m.focus;
        return '由 Z 系推荐引擎 Z.Learn.Recommend 实时推荐 · 你的知识画像：' + m.name + '（初始默认，点击后自动学习） — 为你推荐：' + m.focus;
      }
      if (LANG === 'en') return 'Recommended by Z-Series engine Z.Learn.Recommend · Your knowledge profile: ' + m.name + ' (inferred from your clicks) — you get: ' + m.focus;
      return '由 Z 系推荐引擎 Z.Learn.Recommend 实时推荐 · 你的知识画像：' + m.name + '（按你的点击自动识别） — 为你推荐：' + m.focus;
    }
    if (LANG === 'en') {
      return 'Recommended by Z-Series engine Z.Learn.Recommend · Current persona: ' + m.name + ' — ' + m.who + '; you get: ' + m.focus;
    }
    return '由 Z 系推荐引擎 Z.Learn.Recommend 实时推荐 · 当前画像：' + m.name + ' — ' + m.who + '；为你推荐：' + m.focus;
  }

  /* ======================================================================
     Visitor identity (Cookie) + click tracking + knowledge profile UI
     ====================================================================== */
  var visitorState = null;
  var visitorQueue = [];
  var visitorFlushTimer = null;
  var visitorPanelOpen = false;
  var lastGalleryReportAt = 0;

  // 记录当前正在看的截图（供好友在首页/消息页看到互动状态）
  function reportGalleryView(it) {
    if (!it || !window.__zVisitorTracking) return;
    if (document.visibilityState === 'hidden') return;
    var now = Date.now();
    if (now - lastGalleryReportAt < 3500) return;
    lastGalleryReportAt = now;
    visitorQueue.push({
      type: 'view',
      path: window.location.pathname || '/',
      title: document.title || '',
      tag: 'img',
      id: '',
      href: String(it.src || it.repo_url || ''),
      section: 'gallery',
      text: galleryCaption(it),
      data: {
        'gallery-current-id': String(it.id || ''),
        'gallery-title': fixFieldTitle(it),
        'gallery-src': String(it.src || '').slice(0, 118)
      }
    });
    scheduleVisitorFlush(1500);
  }
  function fixFieldTitle(it) {
    try { return pickField(it, 'title') || ''; } catch (e) { return ''; }
  }

  function visitorShortLabel() { return visitorState && visitorState.shortId ? visitorState.shortId : '—'; }
  function personaSourceLabel() {
    if (!visitorState) return T('默认画像', 'Default');
    if (visitorState.personaExplicit) return T('你手动选择', 'Chosen by you');
    if ((visitorState.clicks || 0) === 0) return T('初始默认，点击后自动学习', 'Initial default; learns from clicks');
    return T('按你的点击自动识别', 'Inferred from your clicks');
  }
  function visitorStageLabel(stage) {
    var map = {
      new: ['新访客', 'New visitor'],
      exploring: ['正在探索', 'Exploring'],
      focused: ['关注中', 'Focused'],
      deep: ['深度探索', 'Deep dive']
    };
    var v = map[stage] || map.new;
    return T(v[0], v[1]);
  }
  function domainLabel(id) {
    var map = {
      voice: ['语音与语言', 'Voice & Language'], vision: ['视觉与图像', 'Vision & Image'], data: ['数据与采集', 'Data & Acquisition'],
      media: ['媒体与编解码', 'Media & Codecs'], industry: ['工业与行业', 'Industry'], systems: ['系统与网络', 'Systems & Network'], dev: ['开发与桌面', 'Dev & Desktop'], tools: ['工具与应用', 'Tools & Applications']
    };
    var v = map[id];
    return v ? T(v[0], v[1]) : String(id || '');
  }
  // 推送多类别：中文/英文显示名映射（与 zforum/lib/categories.js 保持一致）。
  var CATEGORY_LABEL_MAP = {
    tools: ['工具与应用', 'Tools & Applications'], vision: ['图形图像', 'Graphics & Vision'], codec: ['编码', 'Codecs'],
    media: ['音频多媒体', 'Audio & Media'], voice: ['语音', 'Speech'], language: ['自然语言', 'Natural Language'],
    agents: ['智能体', 'AI Agents'], inference: ['模型推理', 'Model Inference'],
    data: ['数据与数据科学', 'Data & Data Science'], systems: ['系统与网络', 'Systems & Networking'],
    dev: ['工程与桌面', 'Engineering & Desktop'], industry: ['工业与行业', 'Industry Solutions'], research: ['科研', 'Research'],
    mobile: ['移动端', 'Mobile'], web: ['Web 与前端', 'Web & Frontend'], platform: ['平台与社区', 'Platform & Community']
  };
  function categoryLabel(id) {
    var k = String(id == null ? '' : id).trim();
    var v = CATEGORY_LABEL_MAP[k.toLowerCase()];
    if (v) return T(v[0], v[1]);
    return k;
  }
  function itemCategories(it) {
    var out = [], seen = {};
    if (!it) return out;
    var raw = Array.isArray(it.categories) ? it.categories : (it.categories ? [it.categories] : []);
    if (!raw.length && it.domain) raw = [it.domain];
    raw.forEach(function (c) {
      var s = String(c == null ? '' : c).trim();
      if (!s || seen[s.toLowerCase()]) return;
      seen[s.toLowerCase()] = 1; out.push(s);
    });
    return out.slice(0, 6);
  }
  function bootstrapVisitor() {
    if (!/^https?:$/.test(window.location.protocol) || !window.fetch) return Promise.resolve(null);
    return fetch('/api/visitor/me', { headers: { 'Accept': 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (d) {
        if (!d || !d.ok || !d.visitor) return null;
        var v = d.visitor;
        var stored = null;
        try { stored = localStorage.getItem(PROFILE_KEY); } catch (e) {}
        applyVisitorView(v, true);
        // 老访客在本机 localStorage 里选过画像且服务器还没有记录时，保留他的选择
        if (!v.personaExplicit && (v.clicks || 0) === 0 && stored && PERSONA_META[stored] && stored !== 'explorer') {
          visitorState.personaExplicit = stored;
          visitorState.personaSource = 'explicit';
          visitorState.persona = stored;
          currentProfile = stored;
          try { localStorage.setItem(PROFILE_KEY, stored); } catch (e) {}
          postVisitorPersona(stored);
        }
        return v;
      })
      .catch(function () { return null; });
  }
  function applyVisitorView(v, isBootstrap) {
    if (!v) return;
    visitorState = v;
    var effective = v.personaExplicit ? v.personaExplicit : (v.persona || 'explorer');
    if (isBootstrap) {
      currentProfile = normProfile(effective);
      try { localStorage.setItem(PROFILE_KEY, currentProfile); } catch (e) {}
    }
  }
  function handleVisitorEventResult(d) {
    if (!d || !d.ok || !d.visitor) return;
    var prevProfile = currentProfile;
    visitorState = d.visitor;
    if (!d.visitor.personaExplicit && d.autoChanged && d.visitor.autoPersona) {
      currentProfile = normProfile(d.visitor.autoPersona);
      try { localStorage.setItem(PROFILE_KEY, currentProfile); } catch (e) {}
      if (currentProfile !== prevProfile) {
        renderPersonaBars();
        refreshAllRecommendations();
      }
    }
    renderVisitorPanel();
    updateShareStats();
  }
  function postVisitorPersona(id) {
    if (!window.fetch) return;
    var body = JSON.stringify(id ? { persona: id } : { auto: true });
    fetch('/api/visitor/persona', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: body })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok || !d.visitor) return;
        visitorState = d.visitor;
        renderVisitorPanel();
        renderPersonaBars();
      })
      .catch(function () {});
  }
  function resetVisitorProfile() {
    if (!window.fetch) return;
    fetch('/api/visitor/reset', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: '{}' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok || !d.visitor) return;
        visitorState = d.visitor;
        currentProfile = 'explorer';
        try { localStorage.setItem(PROFILE_KEY, currentProfile); } catch (e) {}
        renderPersonaBars();
        refreshAllRecommendations();
        renderVisitorPanel();
      })
      .catch(function () {});
  }
  function initVisitorUI() {
    if (document.querySelector('[data-z-visitor-ui]')) return;
    var root = el('div', 'zvis-root');
    root.setAttribute('data-z-visitor-ui', '1');
    root.setAttribute('data-no-i18n', '1');

    var quick = el('div', 'zvis-quick');
    var qMsg = el('a', 'zvis-quick-btn');
    qMsg.href = '/im.html';
    qMsg.setAttribute('data-zvis-quick', 'im');
    qMsg.setAttribute('title', T('站内消息与好友', 'Messages & friends'));
    qMsg.innerHTML = '<svg class="zvis-quick-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="m4 7 8 6 8-6"/></svg>';
    qMsg.appendChild(el('span', 'zvis-quick-text', T('消息', 'Messages')));
    var qBadge = el('span', 'zvis-quick-badge');
    qBadge.setAttribute('data-zvis-msg-badge', '');
    qBadge.setAttribute('aria-hidden', 'true');
    qMsg.appendChild(qBadge);
    quick.appendChild(qMsg);
    var qPush = el('a', 'zvis-quick-btn');
    qPush.href = '/im.html?push=1';
    qPush.setAttribute('data-zvis-quick', 'push');
    qPush.setAttribute('title', T('推送到 Z-Studio', 'Push to Z-Studio'));
    qPush.innerHTML = '<svg class="zvis-quick-ico" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M4 20h16"/></svg>';
    qPush.appendChild(el('span', 'zvis-quick-text', T('推送', 'Push')));
    quick.appendChild(qPush);
    qPush.addEventListener('click', function (e) {
      if (!/\/im(\.html)?$/i.test(location.pathname)) return;
      var opener = document.querySelector('[data-im-push]');
      if (opener && document.querySelector('[data-im-push-modal]')) {
        e.preventDefault();
        opener.click();
      }
    });
    root.appendChild(quick);

    var fab = el('button', 'zvis-fab');
    fab.type = 'button';
    fab.setAttribute('data-zvis-toggle', '1');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'zvis-panel');
    fab.setAttribute('aria-label', T('我的知识画像', 'My knowledge profile'));
    fab.setAttribute('title', T('我的知识画像', 'My knowledge profile'));
    fab.appendChild(el('span', 'zvis-fab-dot'));
    fab.appendChild(el('span', 'zvis-fab-text', T('我的知识画像', 'My knowledge profile')));
    root.appendChild(fab);

    var panel = el('aside', 'zvis-panel');
    panel.id = 'zvis-panel';
    panel.hidden = true;
    var head = el('div', 'zvis-head');
    var headMain = el('div', 'zvis-head-main');
    headMain.appendChild(el('strong', 'zvis-title', T('我的知识画像', 'My knowledge profile')));
    var sub = el('span', 'zvis-sub');
    sub.setAttribute('data-zvis-sub', '1');
    headMain.appendChild(sub);
    head.appendChild(headMain);
    var closeBtn = el('button', 'zvis-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-zvis-close', '1');
    closeBtn.setAttribute('aria-label', T('关闭', 'Close'));
    head.appendChild(closeBtn);
    panel.appendChild(head);

    var personaRow = el('div', 'zvis-persona-row');
    personaRow.appendChild(el('span', 'zvis-kicker', T('当前画像', 'Current profile')));
    var pName = el('b', 'zvis-persona-name');
    pName.setAttribute('data-zvis-persona', '1');
    personaRow.appendChild(pName);
    var pSrc = el('span', 'zvis-badge');
    pSrc.setAttribute('data-zvis-source', '1');
    personaRow.appendChild(pSrc);
    panel.appendChild(personaRow);

    var desc = el('p', 'zvis-desc');
    desc.setAttribute('data-zvis-desc', '1');
    panel.appendChild(desc);

    var stats = el('div', 'zvis-stats');
    [['visits', '访问', 'Visits'], ['pageviews', '浏览页面', 'Pages'], ['clicks', '记录点击', 'Clicks']].forEach(function (item) {
      var cell = el('div', 'zvis-stat');
      var b = el('b', '', '0');
      b.setAttribute('data-zvis-stat', item[0]);
      cell.appendChild(b);
      cell.appendChild(el('span', '', T(item[1], item[2])));
      stats.appendChild(cell);
    });
    panel.appendChild(stats);

    panel.appendChild(el('div', 'zvis-section-title', T('兴趣领域与关注能力', 'Interest domains & capabilities')));
    var interests = el('div', 'zvis-interests');
    interests.setAttribute('data-zvis-interests', '1');
    panel.appendChild(interests);

    panel.appendChild(el('div', 'zvis-section-title', T('最近点击', 'Recent clicks')));
    var recent = el('div', 'zvis-recent');
    recent.setAttribute('data-zvis-recent', '1');
    panel.appendChild(recent);

    panel.appendChild(el('div', 'zvis-engine', T('本页推荐由 Z 系推荐引擎 Z.Learn.Recommend 按你的知识画像实时生成。', 'Recommendations on this page are generated by Z.Learn.Recommend from your knowledge profile.')));

    var actions = el('div', 'zvis-actions');
    var autoBtn = el('button', 'zvis-btn zvis-btn-primary', T('按点击自动识别', 'Auto from clicks'));
    autoBtn.type = 'button';
    autoBtn.setAttribute('data-zvis-auto', '1');
    var resetBtn = el('button', 'zvis-btn', T('重置画像', 'Reset profile'));
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-zvis-reset', '1');
    actions.appendChild(autoBtn);
    actions.appendChild(resetBtn);
    panel.appendChild(actions);

    panel.appendChild(el('p', 'zvis-note', T('无需登录：网站用匿名 Cookie 记住你的访客身份和点击偏好；画像仅存匿名编号与兴趣统计，不保存姓名、手机号或原始 IP。', 'No login: an anonymous cookie remembers your guest ID and click preferences. The profile stores only an anonymous ID and interest counts — no name, phone or raw IP.')));
    root.appendChild(panel);
    document.body.appendChild(root);

    fab.addEventListener('click', function () {
      closeContactPanel();
      visitorPanelOpen = !visitorPanelOpen;
      panel.hidden = !visitorPanelOpen;
      fab.setAttribute('aria-expanded', visitorPanelOpen ? 'true' : 'false');
      if (visitorPanelOpen) renderVisitorPanel();
    });
    closeBtn.addEventListener('click', function () {
      visitorPanelOpen = false;
      panel.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
    });
    autoBtn.addEventListener('click', function () { setProfile('auto'); });
    resetBtn.addEventListener('click', function () { resetVisitorProfile(); });
    renderVisitorPanel();
  }
  function renderVisitorPanel() {
    var root = document.querySelector('[data-z-visitor-ui]');
    if (!root) return;
    var v = visitorState;
    var eff = normProfile((v && (v.personaExplicit || v.persona)) || currentProfile);
    var m = personaMeta(eff);
    var sub = root.querySelector('[data-zvis-sub]');
    if (sub) sub.textContent = v
      ? T('游客身份 #' + visitorShortLabel() + ' · Cookie 已记住你 · ' + visitorStageLabel(v.knowledge && v.knowledge.stage), 'Guest #' + visitorShortLabel() + ' · remembered by cookie · ' + visitorStageLabel(v.knowledge && v.knowledge.stage))
      : T('正在读取访客身份…', 'Reading visitor identity…');
    var pn = root.querySelector('[data-zvis-persona]');
    if (pn) pn.textContent = m.name;
    var ps = root.querySelector('[data-zvis-source]');
    if (ps) ps.textContent = personaSourceLabel();
    var desc = root.querySelector('[data-zvis-desc]');
    if (desc) desc.textContent = m.who + T('。推荐方向：', '. Recommendation focus: ') + m.focus;
    [['visits', v ? v.visits || 0 : 0], ['pageviews', v ? v.pageviews || 0 : 0], ['clicks', v ? v.clicks || 0 : 0]].forEach(function (pair) {
      var n = root.querySelector('[data-zvis-stat="' + pair[0] + '"]');
      if (n) n.textContent = String(pair[1]);
    });
    var inter = root.querySelector('[data-zvis-interests]');
    if (inter) {
      inter.innerHTML = '';
      var domains = (v && v.interests && v.interests.domains) || [];
      var caps = (v && v.interests && v.interests.capabilities) || [];
      if (!domains.length && !caps.length) {
        inter.appendChild(el('span', 'zvis-muted', T('还没有兴趣记录。浏览并点击你感兴趣的能力、方案或截图，知识画像会自动更新。', 'No interests yet. Browse and click capabilities, solutions or screenshots and your knowledge profile will learn automatically.')));
      } else {
        domains.slice(0, 4).forEach(function (x) {
          var label = domainLabel(x.key);
          if (label) inter.appendChild(el('span', 'zvis-chip', label + (x.count ? ' · ' + Math.round(x.count) : '')));
        });
        caps.slice(0, 4).forEach(function (x) {
          var label = x.label || x.key;
          if (label) inter.appendChild(el('span', 'zvis-chip zvis-chip-cap', label + (x.count ? ' · ' + Math.round(x.count) : '')));
        });
      }
    }
    var recent = root.querySelector('[data-zvis-recent]');
    if (recent) {
      recent.innerHTML = '';
      var list = (v && v.recent) || [];
      if (!list.length) recent.appendChild(el('span', 'zvis-muted', T('暂无点击记录', 'No clicks recorded yet')));
      else list.slice(0, 4).forEach(function (ev) {
        var row = el('div', 'zvis-recent-item');
        row.appendChild(el('span', 'zvis-recent-dot'));
        var txt = ev.text || ev.href || ev.path || '';
        row.appendChild(el('span', 'zvis-recent-text', String(txt).slice(0, 48)));
        recent.appendChild(row);
      });
    }
  }
  function describeClickEvent(e) {
    var raw = e.target;
    var t = raw && raw.nodeType === 1 ? raw : (raw && raw.parentElement);
    if (!t || !t.closest) return null;
    if (t.closest('[data-z-visitor-ui]')) return null;
    var a = t.closest('a[href]');
    var box = t.closest('.rec-card, .cap-card, [data-cap-card], .solution-block, .gallery-card, .teaser-thumb, .community-item, [data-project], [data-repo], button, [role="button"], .filter-chip');
    var node = a || box || t;
    var section = 'content';
    if (t.closest('.rec-card') || t.closest('[data-rec-shell]')) section = 'recommendation';
    else if (t.closest('[data-cap-card], .cap-card')) section = 'capability-card';
    else if (t.closest('[data-gallery-page]')) section = 'gallery';
    else if (t.closest('[data-gallery-teaser]')) section = 'gallery-teaser';
    else if (t.closest('[data-solutions-wrap], .solution-block')) section = 'solution';
    else if (t.closest('[data-live-ticker]')) section = 'ticker';
    else if (t.closest('[data-community-stream], .community-item')) section = 'community';
    else if (t.closest('header, .site-header, .main-nav, footer')) section = 'navigation';
    if (t.closest('[data-persona-bar], [data-gallery-persona-bar], [data-persona-pick]')) section = 'persona';
    if (t.closest('[data-theme-toggle], [data-lang-toggle]')) section = 'toggle';
    var data = {};
    function addData(elm) {
      if (!elm || !elm.attributes) return;
      for (var i = 0; i < elm.attributes.length; i++) {
        var at = elm.attributes[i];
        if (at.name.indexOf('data-') !== 0) continue;
        var k = at.name.slice(5);
        if (k === 'z-visitor-ui' || k === 'no-i18n' || k === 'i18n') continue;
        if (Object.keys(data).length >= 14) return;
        if (at.value && String(at.value).length <= 120) data[k] = String(at.value);
      }
    }
    addData(node);
    addData(t);
    var ancestor = t.closest('[data-cap-card], .rec-card, .solution-block, .gallery-card, [data-project], [data-repo], .teaser-thumb');
    if (ancestor && ancestor !== node) addData(ancestor);
    var curEl = t.closest('[data-gallery-current-id]');
    if (curEl) data['gallery-current-id'] = curEl.getAttribute('data-gallery-current-id') || '';
    var rawHref = a ? (a.getAttribute('href') || '') : '';
    var href = rawHref;
    if (href) {
      try {
        var u = new URL(href, window.location.href);
        href = (u.origin === window.location.origin) ? (u.pathname + u.search) : (u.host + u.pathname);
      } catch (err) { href = String(href).slice(0, 200); }
    }
    var txt = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
    if (!txt) {
      var cardHost = t.closest('.rec-card, .cap-card, [data-cap-card], .solution-block, .gallery-card, .teaser-thumb, .community-item, [data-project], [data-repo]');
      var cardTitle = cardHost ? cardHost.querySelector('h1, h2, h3, h4, .rec-body h3, .cap-title') : null;
      var ariaLabel = node.getAttribute ? (node.getAttribute('aria-label') || '') : '';
      txt = (ariaLabel || (cardTitle && cardTitle.textContent) || (data.product || '') || (data.slug || '') || '').replace(/\s+/g, ' ').trim();
    }
    txt = txt.slice(0, 120);
    var evType = 'click';
    var dlItem = '';
    if (/\/download\/ZStudio\.exe/i.test(href)) dlItem = 'zstudio';
    else if (/github\.com\/[^/]+\/Z-Chart\/releases\/download\/.*quickstart/i.test(href)) dlItem = 'zchart-quickstart';
    else if (/github\.com\/[^/]+\/Z-Chart\/releases\/download\/.*demos/i.test(href)) dlItem = 'zchart-demos';
    else if (/github\.com\/[^/]+\/Z-Chart\/releases\/download\/.*SHA256SUMS/i.test(href)) dlItem = 'zchart-sha256sums';
    if (dlItem) {
      evType = 'download_click';
      data.item = dlItem;
      if (!data.channel) data.channel = 'site';
    }
    var fsBtn = t.closest ? t.closest('[data-first-success]') : null;
    if (fsBtn) {
      evType = 'first_success';
      data.item = fsBtn.getAttribute('data-first-success') || data.item || 'first-success';
      if (!data.channel) data.channel = 'site';
    }
    return {
      type: evType,
      path: window.location.pathname || '/',
      title: document.title || '',
      tag: (node.tagName || '').toLowerCase(),
      id: node.id || '',
      href: href,
      section: section,
      text: txt,
      data: data
    };
  }
  function scheduleVisitorFlush(delay) {
    if (visitorFlushTimer) return;
    visitorFlushTimer = setTimeout(function () { visitorFlushTimer = null; visitorFlush(false); }, delay || 1200);
  }
  function visitorFlush(useBeacon) {
    if (visitorFlushTimer) { clearTimeout(visitorFlushTimer); visitorFlushTimer = null; }
    if (!visitorQueue.length) return;
    var batch = visitorQueue.splice(0, 30);
    var payload = JSON.stringify({ events: batch });
    if (useBeacon && navigator.sendBeacon) {
      try {
        if (navigator.sendBeacon('/api/visitor/event', new Blob([payload], { type: 'application/json' }))) return;
      } catch (e) { /* fall through to fetch */ }
    }
    if (!window.fetch) return;
    fetch('/api/visitor/event', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: payload })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { handleVisitorEventResult(d); })
      .catch(function () {});
    if (visitorQueue.length) scheduleVisitorFlush(500);
  }
  function initVisitorTracking() {
    if (window.__zVisitorTracking) return;
    window.__zVisitorTracking = true;
    document.addEventListener('click', function (e) {
      try {
        var ev = describeClickEvent(e);
        if (!ev) return;
        visitorQueue.push(ev);
        if (ev.type === 'first_success') {
          var fsBtn = e.target && e.target.closest ? e.target.closest('[data-first-success]') : null;
          if (fsBtn && !fsBtn.getAttribute('data-done')) {
            fsBtn.setAttribute('data-done', '1');
            fsBtn.textContent = T('已登记首次成功 ✓ 谢谢', 'First success recorded ✓ Thanks');
          }
          visitorFlush(false);
        }
        if (visitorQueue.length >= 8) visitorFlush(false);
        else if (ev.type === 'download_click') scheduleVisitorFlush(150);
        else scheduleVisitorFlush(1200);
      } catch (err) { /* ignore tracking errors */ }
    }, true);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') visitorFlush(true); });
    window.addEventListener('pagehide', function () { visitorFlush(true); });
    setInterval(function () { if (visitorQueue.length) visitorFlush(false); }, 4000);
  }
  function reasonText(item, profileId) {
    var codes = item.explain_codes || [item.reason || 'content'];
    var reasons = [];
    codes.forEach(function (c) {
      if (c.indexOf('profile:') === 0) return;
      var map = {
        domain_match: ['匹配你选择的领域', 'matches your selected domain'],
        category_match: ['来自你选择的类别', 'from your selected category'],
        query_match: ['命中搜索/兴趣关键词', 'matches your search or interest keywords'],
        context_related: ['与当前浏览内容相关', 'related to the current content'],
        content_similar: ['内容特征相似', 'similar content features'],
        popular: ['社区热度较高', 'popular in the catalog'],
        related: ['关联推荐', 'related recommendation'],
        operator_upload: ['运营新上架的真实截图', 'freshly published by the ops team'],
        model: ['模型推荐', 'model recommendation']
      };
      if (map[c]) reasons.push(T(map[c][0], map[c][1]));
    });
    if (!reasons.length) reasons.push(T('内容特征相似', 'similar content features'));
    var m = personaMeta(profileId || currentProfile);
    if (LANG === 'en') return 'Why: matched persona "' + m.short + '" · ' + reasons.join(' · ');
    return '推荐理由：与「' + m.short + '」画像匹配 · ' + reasons.join(' · ');
  }
  var KIND_LABEL = {
    capability: ['能力', 'Capability'], solution: ['行业方案', 'Solution'], project: ['真实项目', 'Project'],
    update: ['更新动态', 'Update'], image: ['真实截图', 'Screenshot']
  };
  function kindLabel(k) { var v = KIND_LABEL[k] || KIND_LABEL.capability; return T(v[0], v[1]); }
  function domainName(it) {
    var d = it.domain || it.category || '';
    var map = {
      voice: ['语音与语言', 'Voice & Language'], vision: ['视觉与图像', 'Vision & Image'], data: ['数据与采集', 'Data & Acquisition'],
      media: ['媒体与编解码', 'Media & Codecs'], industry: ['工业与行业', 'Industry'], systems: ['系统与网络', 'Systems & Network'],
      dev: ['开发与桌面', 'Dev & Desktop'], tools: ['工具与应用', 'Tools & Applications'], codec: ['编码', 'Codecs']
    };
    if (map[d]) return T(map[d][0], map[d][1]);
    return it.category_name || it.tag || d || '';
  }

  /* ======================================================================
     Dynamic site content (/api/site/content.json from zforum)
     - 页面覆盖：任意页面任意选择器的中英文文本 / HTML / 属性 / 追加
     - 能力目录、行业方案、项目状态、图库推荐池、全站公告的运营改动
     ====================================================================== */
  function emptyContent() {
    return { version: 2, pageOverrides: [], catalog: [], catalogRemoved: [], solutions: [], solutionsRemoved: [], projects: [], projectsRemoved: [], gallery: [], galleryRemoved: [] };
  }
  var contentPromise = null;
  var siteContent = null;
  function loadContent() {
    if (!contentPromise) {
      contentPromise = fetch('/api/site/content.json', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(function (c) { siteContent = Object.assign(emptyContent(), c || {}); return siteContent; })
        .catch(function () { siteContent = emptyContent(); return siteContent; });
    }
    return contentPromise;
  }
  function langVal(rec) {
    if (!rec) return '';
    if (LANG === 'en') return rec.en != null && rec.en !== '' ? String(rec.en) : String(rec.zh == null ? '' : rec.zh);
    return rec.zh != null && rec.zh !== '' ? String(rec.zh) : String(rec.en == null ? '' : rec.en);
  }
  function mergeProjectOverrides(bundle, c) {
    if (!bundle.projects) bundle.projects = { generatedAt: null, counts: {}, items: [] };
    var items = (bundle.projects.items || []).map(function (p) { return Object.assign({}, p); });
    var removed = c.projectsRemoved || [];
    if (removed.length) {
      items = items.filter(function (p) {
        return removed.indexOf(p.id) === -1 && removed.indexOf(p.product) === -1 && removed.indexOf(p.repo) === -1;
      });
    }
    (c.projects || []).forEach(function (pr) {
      var idx = -1;
      for (var i = 0; i < items.length; i++) {
        var p = items[i];
        if ((pr.id && p.id === pr.id) || (pr.repo && p.repo === pr.repo) || (pr.product && p.product === pr.product)) { idx = i; break; }
      }
      var merged = Object.assign({}, idx >= 0 ? items[idx] : {}, pr);
      merged.id = pr.id || merged.id;
      merged.product = pr.product || pr.name || merged.product || pr.title || '';
      merged.name = merged.product;
      merged.category = pickField(pr, 'category') || pr.category || merged.category || '';
      merged.title = pickField(pr, 'title') || pr.title || merged.title || '';
      merged.title_en = pr.title_en || pr.title || merged.title_en || '';
      merged.summary = pickField(pr, 'summary') || pr.summary || merged.summary || '';
      merged.repoLabel = pr.repoLabel || pr.repo_label || merged.repoLabel || '';
      merged.repo = pr.repo || merged.repo || '';
      merged.gitee = pr.gitee || merged.gitee || '';
      merged.status = pr.status || merged.status || 'active';
      merged.detailPath = pr.detail_path || pr.detailPath || merged.detailPath || '';
      merged.github = merged.github || {};
      merged.fromOps = true;
      if (idx >= 0) items[idx] = merged; else items.unshift(merged);
    });
    bundle.projects.items = items;
    bundle.projects.counts = bundle.projects.counts || {};
    bundle.projects.counts.total = items.length;
    return bundle;
  }
  function applyContentToBundle(bundle, c) {
    siteContent = c || emptyContent();
    return mergeProjectOverrides(bundle || {}, siteContent);
  }
  var bundlePromise = null;
  function loadBundle(force) {
    if (force) bundlePromise = null;
    if (!bundlePromise) {
      bundlePromise = Promise.all([
        fetch('/api/site/data', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }),
        loadContent()
      ]).then(function (pair) { return applyContentToBundle(pair[0], pair[1]); })
        .catch(function (err) { bundlePromise = null; throw err; });
    }
    return bundlePromise;
  }

  function pageMatches(rulePage) {
    if (!rulePage) return false;
    if (rulePage === '*') return true;
    var cur = window.location.pathname || '/';
    var norm = function (s) { return String(s || '/').replace(/^\/index\.html$/, '/').replace(/\/+$/, '') || '/'; };
    if (norm(rulePage) === norm(cur)) return true;
    if (rulePage.charAt(0) !== '/' && (BASE + rulePage) === cur) return true;
    return false;
  }
  function applyDataI18n() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-zh][data-en]'), function (node) {
      var v = LANG === 'en' ? node.getAttribute('data-en') : node.getAttribute('data-zh');
      if (v) node.textContent = v;
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-zh-alt][data-en-alt]'), function (node) {
      var v = LANG === 'en' ? node.getAttribute('data-en-alt') : node.getAttribute('data-zh-alt');
      if (v) node.setAttribute('alt', v);
    });
  }
  function applyPageOverrides(c) {
    if (!c || !Array.isArray(c.pageOverrides)) return;
    c.pageOverrides.forEach(function (rec) {
      if (!rec || !rec.selector || !pageMatches(rec.page)) return;
      var nodes;
      try { nodes = document.querySelectorAll(rec.selector); } catch (e) { return; }
      if (!nodes || !nodes.length) return;
      var targets = rec.all ? Array.prototype.slice.call(nodes) : [nodes[0]];
      var val = langVal(rec);
      targets.forEach(function (node) {
        if (!node) return;
        var mode = rec.mode || 'text';
        if (mode === 'text') node.textContent = val;
        else if (mode === 'html') node.innerHTML = val;
        else if (mode === 'attr' && rec.attr) node.setAttribute(rec.attr, val);
        else if (mode === 'append') node.insertAdjacentHTML('beforeend', val);
        else if (mode === 'prepend') node.insertAdjacentHTML('afterbegin', val);
        else if (mode === 'hide') { node.style.display = 'none'; node.setAttribute('hidden', ''); }
        else if (mode === 'css') node.style.cssText = (node.style.cssText ? node.style.cssText + ';' : '') + val;
      });
    });
    applyDataI18n();
  }
  function fillLiveStats(bundle) {
    var meta = bundle.meta || {};
    var counts = meta.counts || {};
    var updates = (bundle.updates && bundle.updates.items) || [];
    var projects = (bundle.projects && bundle.projects.items) || [];
    var live = bundle.live || {};
    var upsCounts = (bundle.updates && bundle.updates.counts) || meta.updatesCounts || {};
    var map = {
      projects: counts.total != null ? counts.total : projects.length,
      stars: counts.githubStars != null ? counts.githubStars : projects.reduce(function (s, p) { return s + ((p.github && p.github.stars) || 0); }, 0),
      forks: counts.githubForks != null ? counts.githubForks : projects.reduce(function (s, p) { return s + ((p.github && p.github.forks) || 0); }, 0),
      releases: counts.withRelease != null ? counts.withRelease : projects.filter(function (p) { return p.github && p.github.latestRelease; }).length,
      updates: (upsCounts.merged != null ? upsCounts.merged : updates.length) + ((live.items && live.items.length) || 0),
      site: (upsCounts.site != null ? upsCounts.site : updates.filter(function (u) { return !u.source; }).length) + ((live.items && live.items.length) || 0),
      auto: upsCounts.auto != null ? upsCounts.auto : updates.filter(function (u) { return u.source === 'auto'; }).length
    };
    Array.prototype.forEach.call(document.querySelectorAll('[data-live-stat]'), function (node) {
      var k = node.getAttribute('data-live-stat');
      if (map[k] != null) node.textContent = String(map[k]);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-live-generated]'), function (node) {
      var g = live.updatedAt || meta.generatedAt || meta.receivedAt;
      node.textContent = g ? String(g).replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/\+08:00$/, ' (UTC+8)') : '—';
    });
  }

  /* ======================================================================
     Updates page
     ====================================================================== */
  var updatesBox = document.querySelector('[data-live-updates]');
  if (updatesBox) {
    var updatesSearch = document.getElementById('live-updates-search');
    var updatesSummary = document.getElementById('live-updates-summary');
    var updatesEmpty = document.querySelector('[data-live-updates-empty]');
    var updatesPager = document.querySelector('[data-live-updates-pager]');
    var allUpdates = [];
    var activeTag = '';
    var UPDATES_PAGE_DEFAULT = 8;
    var UPDATES_PAGE_MAX = 50;
    var updatesPageSize = UPDATES_PAGE_DEFAULT;
    var updatesPage = 1;
    var updatesTags = document.createElement('div');
    updatesTags.className = 'filter-chips updates-tag-chips';
    updatesTags.setAttribute('data-updates-tags', '');
    updatesTags.setAttribute('role', 'group');
    updatesTags.setAttribute('aria-label', T('按分类筛选动态', 'Filter updates by topic'));
    if (updatesSearch && updatesSearch.parentNode && updatesSearch.parentNode.parentNode) {
      updatesSearch.parentNode.parentNode.insertBefore(updatesTags, updatesSearch.parentNode.nextSibling);
    }
    // 先用页面内静态快照立即可用（带翻页），随后由实时数据无缝替换
    var updatesStatic = Array.prototype.map.call(updatesBox.querySelectorAll('[data-update-item]'), function (node) {
      return {
        date: (node.querySelector('.timeline-date') || {}).textContent || '',
        tag: (node.querySelector('.t-tag') || {}).textContent || '',
        title: (node.querySelector('h3') || {}).textContent || '',
        summary: (node.querySelector('p') || {}).textContent || '',
        link: (node.querySelector('a') && node.querySelector('a').getAttribute('href')) || ''
      };
    });
    var updatesPageNumbers = function (cur, pages) {
      var out = [];
      if (pages <= 7) { for (var i = 1; i <= pages; i++) out.push(i); return out; }
      out.push(1);
      if (cur > 4) out.push(0);
      var start = Math.max(2, cur - 1), end = Math.min(pages - 1, cur + 1);
      for (var j = start; j <= end; j++) out.push(j);
      if (cur < pages - 3) out.push(0);
      out.push(pages);
      return out;
    };
    var scrollUpdatesTop = function () {
      try {
        var top = updatesBox.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop || 0) - 96;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      } catch (e) { /* older browsers: stay in place */ }
    };
    var renderUpdatesPager = function (total, pages) {
      if (!updatesPager) return;
      if (!total) {
        updatesPager.innerHTML = '';
        updatesPager.hidden = true;
        return;
      }
      updatesPager.hidden = false;
      updatesPager.innerHTML = '';
      var bar = el('div', 'up-pager');
      bar.setAttribute('role', 'navigation');
      bar.setAttribute('aria-label', T('动态列表分页', 'Updates pagination'));
      var info = el('span', 'up-pager-info');
      info.innerHTML = T('第 <b>' + updatesPage + '</b> / ' + pages + ' 页 · 共 <b>' + total + '</b> 条', 'Page <b>' + updatesPage + '</b> / ' + pages + ' · <b>' + total + '</b> items');
      bar.appendChild(info);
      var pagesWrap = el('div', 'up-pager-pages');
      var mkBtn = function (label, page, opts) {
        opts = opts || {};
        var b = el('button', 'up-pager-btn' + (opts.current ? ' is-current' : ''), label);
        b.type = 'button';
        if (opts.aria) b.setAttribute('aria-label', opts.aria);
        if (opts.disabled) b.disabled = true;
        if (opts.current) b.setAttribute('aria-current', 'page');
        if (!opts.disabled && !opts.current) {
          b.addEventListener('click', function () {
            updatesPage = page;
            renderUpdates(updatesSearch ? updatesSearch.value : '');
            scrollUpdatesTop();
          });
        }
        return b;
      };
      pagesWrap.appendChild(mkBtn(T('上一页', 'Prev'), updatesPage - 1, { disabled: updatesPage <= 1, aria: T('上一页', 'Previous page') }));
      updatesPageNumbers(updatesPage, pages).forEach(function (n) {
        if (!n) {
          var gap = el('span', 'up-pager-gap', '…');
          gap.setAttribute('aria-hidden', 'true');
          pagesWrap.appendChild(gap);
          return;
        }
        pagesWrap.appendChild(mkBtn(String(n), n, { current: n === updatesPage, aria: T('第 ' + n + ' 页', 'Page ' + n) }));
      });
      pagesWrap.appendChild(mkBtn(T('下一页', 'Next'), updatesPage + 1, { disabled: updatesPage >= pages, aria: T('下一页', 'Next page') }));
      bar.appendChild(pagesWrap);
      var sizeWrap = el('label', 'up-pager-size');
      sizeWrap.appendChild(document.createTextNode(T('每页', 'Per page')));
      var input = document.createElement('input');
      input.type = 'number';
      input.min = '1';
      input.max = String(UPDATES_PAGE_MAX);
      input.step = '1';
      input.value = String(updatesPageSize);
      input.setAttribute('inputmode', 'numeric');
      input.setAttribute('aria-label', T('每页显示条数', 'Items per page'));
      var applySize = function () {
        var n = parseInt(input.value, 10);
        if (!isFinite(n) || n < 1) n = UPDATES_PAGE_DEFAULT;
        if (n > UPDATES_PAGE_MAX) n = UPDATES_PAGE_MAX;
        if (n !== updatesPageSize) {
          updatesPageSize = n;
          updatesPage = 1;
          renderUpdates(updatesSearch ? updatesSearch.value : '');
        } else {
          input.value = String(updatesPageSize);
        }
      };
      input.addEventListener('change', applySize);
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); applySize(); input.blur(); }
      });
      sizeWrap.appendChild(input);
      sizeWrap.appendChild(document.createTextNode(T('条', 'items')));
      bar.appendChild(sizeWrap);
      updatesPager.appendChild(bar);
    };
    var renderUpdates = function (query) {
      var q = normalize(query);
      var matched = [];
      allUpdates.forEach(function (u) {
        var hay = normalize([u.date, u.tag, (u.cats || []).map(categoryLabel).join(' '), (u.cats || []).join(' '), u.title, u.summary].join(' '));
        if (activeTag && !matchesUpdateTag(u, activeTag)) return;
        if (q && hay.indexOf(q) === -1) return;
        matched.push(u);
      });
      var total = matched.length;
      var pages = Math.max(1, Math.ceil(total / updatesPageSize));
      if (updatesPage > pages) updatesPage = pages;
      if (updatesPage < 1) updatesPage = 1;
      var start = (updatesPage - 1) * updatesPageSize;
      var visible = matched.slice(start, start + updatesPageSize);
      updatesBox.innerHTML = '';
      visible.forEach(function (u) {
        var item = el('article', 'timeline-item' + (u.source === 'push' ? ' timeline-push' : ''));
        item.appendChild(el('div', 'timeline-date', u.date || ''));
        var main = el('div', 'timeline-main');
        var rowCats = (u.cats || []).slice(0, 6);
        if (rowCats.length) {
          rowCats.forEach(function (c) { main.appendChild(el('span', 't-tag', updateTagLabel(c))); });
        } else if (u.tag) {
          main.appendChild(el('span', 't-tag', updateTagLabel(u.tag)));
        }
        main.appendChild(el('h3', '', u.title || ''));
        main.appendChild(el('p', '', u.summary || ''));
        if (u.link && !isHomepageLink(u.link)) {
          var a = el('a', '', T('查看相关入口 →', 'View details →'));
          a.href = safeUrl(u.link);
          if (/^https?:/i.test(a.href)) { a.target = '_blank'; a.rel = 'noopener'; }
          main.appendChild(a);
        }
        item.appendChild(main);
        updatesBox.appendChild(item);
      });
      renderUpdatesPager(total, pages);
      if (updatesEmpty) updatesEmpty.hidden = total !== 0;
      if (updatesSummary) {
        var baseText;
        if (q) baseText = T('匹配 ' + total + ' / ' + allUpdates.length + ' 条动态', total + ' of ' + allUpdates.length + ' updates match');
        else if (activeTag) baseText = T('分类「' + updateTagLabel(activeTag) + '」：' + total + ' / ' + allUpdates.length + ' 条', 'Topic “' + updateTagLabel(activeTag) + '”: ' + total + ' / ' + allUpdates.length);
        else baseText = T('共 ' + allUpdates.length + ' 条动态，按时间倒序（北京时间）', allUpdates.length + ' updates, newest first (CST)');
        if (total > 0) baseText += T(' · 第 ' + updatesPage + ' / ' + pages + ' 页 · 每页 ' + updatesPageSize + ' 条', ' · page ' + updatesPage + ' / ' + pages + ' · ' + updatesPageSize + ' per page');
        updatesSummary.textContent = baseText;
      }
    };
    // 类别键归一：category id 与中英文显示名映射到同一个键，避免「视觉 / vision / 图像与视觉」重复成多个筛选芯片。
    // 旧动态标签常见中文别名也归到类别键，保证老「视觉 / 语音 / 工程工具」和新类别推送合并计数。
    var CATEGORY_ALIASES = {
      '视觉': 'vision', '图像与视觉': 'vision', '图形图像': 'vision',
      '工具': 'tools', '工具类': 'tools', '工具与应用': 'tools',
      '编码': 'codec', '语音': 'voice', '自然语言': 'language', '智能体': 'agents',
      '推理': 'inference', '推理运行时': 'inference', '模型推理': 'inference',
      '数据': 'data', '数据与采集': 'data', '系统与网络': 'systems',
      '工程工具': 'dev', '工程与桌面': 'dev', '工业与行业': 'industry',
      '媒体与流媒体': 'media', '音频多媒体': 'media', '科研': 'research',
      '移动端': 'mobile', '手机': 'mobile', 'Web 与前端': 'web', '前端': 'web', '网页': 'web',
      '平台与社区': 'platform', '社区': 'platform'
    };
    var categoryKeyOf = function (tag) {
      var s = String(tag == null ? '' : tag).trim();
      if (!s) return '';
      var low = s.toLowerCase();
      if (CATEGORY_LABEL_MAP[low]) return low;
      if (CATEGORY_ALIASES[s]) return CATEGORY_ALIASES[s];
      for (var k in CATEGORY_LABEL_MAP) {
        if (CATEGORY_LABEL_MAP[k][0] === s || CATEGORY_LABEL_MAP[k][1] === s) return k;
      }
      return s;
    };
    var matchesUpdateTag = function (u, tag) {
      if (!u || !tag) return false;
      if (categoryKeyOf(u.tag) === tag) return true;
      return (u.cats || []).some(function (c) { return categoryKeyOf(c) === tag; });
    };
    // 英文界面显示动态标签时翻译常见中文分类名；类别 id 在中文/英文界面都显示为对应语言标签。
    var updateTagLabel = function (tag) {
      var s = String(tag == null ? '' : tag).trim();
      if (!s) return s;
      var ck = categoryKeyOf(s);
      if (CATEGORY_LABEL_MAP[ck]) return categoryLabel(ck);
      if (LANG !== 'en') return s;
      var m = s.match(/^项目资产\s*(.*)$/);
      if (m) return 'Project asset' + (m[1] ? ' ' + m[1] : '');
      m = s.match(/^模型库\s*(.*)$/);
      if (m) return 'Model library' + (m[1] ? ' ' + m[1] : '');
      var map = { '发布': 'Release', '更新': 'Update', '项目更新': 'Project update', '项目动态': 'Project update', '运营推送': 'Push', '图库': 'Gallery', '图鉴': 'Gallery', '模型库': 'Model library', '项目资产': 'Project assets', '网站更新': 'Site update', '工程工具': 'Engineering & Desktop', '语音': 'Speech', '视觉': 'Graphics & Vision' };
      if (map[s]) return map[s];
      return s;
    };
    var renderUpdateTags = function () {
      var counts = {}, order = [];
      var addTag = function (raw) {
        var tag = categoryKeyOf(raw);
        if (!tag || !CATEGORY_LABEL_MAP[String(tag).toLowerCase()]) return;
        if (!counts[tag]) { counts[tag] = 0; order.push(tag); }
        counts[tag] += 1;
      };
      allUpdates.forEach(function (u) {
        var seen = {};
        var list = (u.cats && u.cats.length) ? u.cats.slice() : [];
        if (u.tag && list.indexOf(u.tag) < 0) list.push(u.tag);
        list.forEach(function (t) { var k = categoryKeyOf(t); if (k && !seen[k]) { seen[k] = 1; addTag(k); } });
      });
      var orderSorted = order.slice().sort(function (a, b) { return (counts[b] || 0) - (counts[a] || 0); });
      var top = orderSorted.slice(0, 24);
      if (activeTag && top.indexOf(activeTag) < 0) top.unshift(activeTag);
      var html = '<button type="button" class="filter-chip' + (activeTag ? '' : ' active') + '" data-update-tag="">' + T('全部', 'All') + ' <span>' + allUpdates.length + '</span></button>';
      html += top.map(function (tag) {
        return '<button type="button" class="filter-chip' + (activeTag === tag ? ' active' : '') + '" data-update-tag="' + tag.replace(/"/g, '&quot;') + '">' + updateTagLabel(tag) + ' <span>' + counts[tag] + '</span></button>';
      }).join('');
      updatesTags.innerHTML = html;
    };
    var applyUpdatesBundle = function (bundle) {
      fillLiveStats(bundle);
      var base = (bundle.updates && bundle.updates.items) || [];
      var liveRaw = bundle.live || {};
      var liveFeedGroups = Array.isArray(liveRaw.feed) ? liveRaw.feed : null;
      var liveItems = (liveFeedGroups || liveRaw.items || []).map(function (it) {
        var isGroup = !!liveFeedGroups;
        var title = isGroup ? (it.latest_title || it.id)
          : (pickField(it, 'title') || pickField(it, 'text') || pickField(it, 'summary') || it.id);
        var summary = isGroup ? (it.latest_summary || '')
          : (pickField(it, 'summary') || pickField(it, 'text') || pickField(it, 'title') || '');
        var ts = parseDate(isGroup ? it.latest_time : it.time);
        var link = liveEntryLink(it.link) || 'updates.html';
        var tag = isGroup ? (it.tag || it.repo || T('项目动态', 'Project update'))
          : (pickField(it, 'tag') || T('运营推送', 'Push'));
        var cardTitle = isGroup && it.count > 1 ? (title + T('（' + it.count + ' 条动态）', ' (' + it.count + ' updates)')) : title;
        var cats = itemCategories(it);
        return {
          date: fmtDateTime(isGroup ? it.latest_time : it.time), ts: ts ? ts.getTime() : 0,
          tag: tag, cats: cats, title: cardTitle, summary: summary, link: link, source: 'push',
          groupCount: isGroup ? it.count : undefined, members: isGroup ? it.members : undefined
        };
      });
      var baseItems = base.map(function (u) {
        var ts = parseDate(u.date);
        return {
          date: u.date || '', ts: ts ? ts.getTime() : 0,
          tag: pickField(u, 'tag') || u.tag || '', cats: Array.isArray(u.categories) ? u.categories : [], title: pickField(u, 'title') || u.title || '',
          summary: pickField(u, 'summary') || u.summary || '', link: u.link || '', source: ''
        };
      });
      allUpdates = liveItems.concat(baseItems).sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      if (activeTag && !allUpdates.some(function (u) { return matchesUpdateTag(u, activeTag); })) activeTag = '';
      // 静默刷新（每 60 秒 / 回到本页）不能把正在看的列表清空重画、把人甩回顶部：
      // 数据没变就什么都不做；确实有新动态才重画，并保持原来的滚动位置与当前页。
      var nextSig = allUpdates.map(function (u) {
        return [u.date, u.tag, (u.cats || []).join(','), u.title, u.summary, u.link, u.source].join('\u0001');
      }).join('\n');
      if (nextSig === updatesSig && updatesBox.querySelector('.timeline-item')) return;
      updatesSig = nextSig;
      var keepY = window.pageYOffset || document.documentElement.scrollTop || 0;
      renderUpdateTags();
      if (allUpdates.length) renderUpdates(updatesSearch ? updatesSearch.value : '');
      else {
        renderUpdatesPager(0, 1);
        if (updatesSummary) updatesSummary.textContent = T('实时数据暂无动态，显示静态快照', 'No live updates yet; showing static snapshot');
      }
      if (keepY) window.scrollTo(0, keepY);
    };
    var updatesSig = '';
    var updatesLoading = false;
    var refreshUpdates = function (force) {
      if (updatesLoading) return;
      updatesLoading = true;
      loadBundle(!!force).then(function (bundle) {
        applyUpdatesBundle(bundle);
        updatesLoading = false;
      }).catch(function () {
        updatesLoading = false;
        if (!allUpdates.length) {
          allUpdates = updatesStatic.slice();
          renderUpdateTags();
          renderUpdates(updatesSearch ? updatesSearch.value : '');
          if (updatesSummary) updatesSummary.textContent = T('实时数据服务暂不可用，显示静态快照（' + allUpdates.length + ' 条）', 'Live service unavailable; showing static snapshot (' + allUpdates.length + ')');
        }
      });
    };
    if (updatesStatic.length) {
      allUpdates = updatesStatic.slice();
      renderUpdateTags();
      renderUpdates(updatesSearch ? updatesSearch.value : '');
    }
    refreshUpdates(false);
    updatesTags.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-update-tag]');
      if (!b) return;
      activeTag = b.getAttribute('data-update-tag') || '';
      updatesPage = 1;
      renderUpdateTags();
      renderUpdates(updatesSearch ? updatesSearch.value : '');
    });
    if (updatesSearch) {
      var ut = null;
      updatesSearch.addEventListener('input', function () {
        clearTimeout(ut); ut = setTimeout(function () { updatesPage = 1; renderUpdates(updatesSearch.value); }, 120);
      });
    }
    // 新推送自动进入页面：定时与回到标签页时静默刷新，避免用户长时间开着旧页面看不到新进展
    window.setInterval(function () {
      if (document.visibilityState === 'visible') refreshUpdates(true);
    }, 60000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refreshUpdates(true);
    });
  }

  /* ======================================================================
     Projects page
     ====================================================================== */
  var projectsTable = document.querySelector('[data-live-projects]');
  if (projectsTable) {
    var projectsSearch = document.getElementById('live-projects-search');
    var projectsCat = document.getElementById('live-projects-category');
    var projectsSummary = document.getElementById('live-projects-summary');
    var allProjects = [];
    var renderProjects = function () {
      var q = normalize(projectsSearch ? projectsSearch.value : '');
      var cat = projectsCat ? projectsCat.value : '';
      var tbody = projectsTable.querySelector('tbody');
      tbody.innerHTML = '';
      var shown = 0;
      allProjects.forEach(function (p) {
        var hay = normalize([p.product, (p.products || []).join(' '), p.title, p.category, pickField(p, 'title'), pickField(p, 'category'), p.repoLabel, p.repo, p.gitee].join(' '));
        if (cat && p.category !== cat) return;
        if (q && hay.indexOf(q) === -1) return;
        shown += 1;
        var tr = el('tr');
        var tdName = el('td');
        tdName.appendChild(el('b', '', p.product || p.id || '—'));
        if (p.title) tdName.appendChild(el('small', '', pickField(p, 'title')));
        var repoBox = el('div', 'repo-links');
        if (p.repo) {
          var repoA = el('a', 'repo-link', 'GitHub');
          repoA.href = safeUrl(p.repo);
          repoA.target = '_blank'; repoA.rel = 'noopener';
          repoA.title = p.repoLabel || p.repo;
          repoBox.appendChild(repoA);
        }
        if (p.gitee) {
          var giteeA = el('a', 'repo-link', 'Gitee');
          giteeA.href = safeUrl(p.gitee);
          giteeA.target = '_blank'; giteeA.rel = 'noopener';
          giteeA.title = p.gitee;
          repoBox.appendChild(giteeA);
        } else if (p.repo) {
          repoBox.appendChild(el('span', 'repo-missing', T('暂无 Gitee 镜像', 'No Gitee mirror yet')));
        }
        tdName.appendChild(repoBox);
        tr.appendChild(tdName);
        tr.appendChild(el('td', '', pickField(p, 'category') || '—'));
        var tdPush = el('td');
        var gh = p.github || {};
        tdPush.appendChild(el('span', '', gh.pushedAt ? timeAgo(gh.pushedAt) : '—'));
        if (gh.pushedAt) tdPush.appendChild(el('small', '', fmtDate(gh.pushedAt)));
        tr.appendChild(tdPush);
        var rel = gh.latestRelease;
        tr.appendChild(el('td', '', rel && rel.tag ? rel.tag : '—'));
        tr.appendChild(el('td', 'num', gh.stars != null ? String(gh.stars) : '—'));
        var tdLink = el('td');
        var detail = el('a', '', T('查看能力 →', 'View capability →'));
        detail.href = absPath(p.detailPath || '#');
        tdLink.appendChild(detail);
        var projDistId = '';
        if (p.detailPath) projDistId = String(p.detailPath).split('/').pop().replace(/\.html$/i, '');
        else if (p.repo) projDistId = String(p.repo).replace(/\/$/, '').split('/').pop();
        if (projDistId) {
          var projDist = el('button', 'mini-dist-btn', T('一键分发', 'Distribute'));
          projDist.type = 'button';
          projDist.setAttribute('data-distribute', projDistId);
          tdLink.appendChild(projDist);
        }
        tr.appendChild(tdLink);
        tbody.appendChild(tr);
      });
      if (!shown) {
        var emptyRow = el('tr');
        var td = el('td');
        td.colSpan = 6;
        td.appendChild(el('div', 'live-empty', T('没有找到匹配的项目。', 'No matching projects.')));
        emptyRow.appendChild(td);
        tbody.appendChild(emptyRow);
      }
      if (projectsSummary) projectsSummary.textContent = T('显示 ' + shown + ' / ' + allProjects.length + ' 个项目', 'Showing ' + shown + ' of ' + allProjects.length + ' projects');
    };
    loadBundle().then(function (bundle) {
      fillLiveStats(bundle);
      allProjects = (bundle.projects && bundle.projects.items) || [];
      if (projectsCat) {
        var cats = [];
        allProjects.forEach(function (p) { if (p.category && cats.indexOf(p.category) === -1) cats.push(p.category); });
        cats.sort().forEach(function (c) { var opt = el('option', '', pickField({ category: c }, 'category')); opt.value = c; projectsCat.appendChild(opt); });
      }
      renderProjects();
    }).catch(function () {
      var tbody = projectsTable.querySelector('tbody');
      tbody.innerHTML = '';
      var tr = el('tr');
      var td = el('td');
      td.colSpan = 6;
      td.appendChild(el('div', 'live-empty', T('实时数据服务暂不可用，请稍后刷新重试。', 'Live service unavailable. Please retry later.')));
      tr.appendChild(td);
      tbody.appendChild(tr);
      if (projectsSummary) projectsSummary.textContent = T('数据服务不可用', 'Service unavailable');
    });
    if (projectsSearch) projectsSearch.addEventListener('input', function () { renderProjects(); });
    if (projectsCat) projectsCat.addEventListener('change', function () { renderProjects(); });
  }

  /* ======================================================================
     Z.Learn.Recommend UI: persona controls, cards, notes
     ====================================================================== */
  function renderPersonaBars() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-persona-bar], [data-gallery-persona-bar]'), function (bar) {
      bar.innerHTML = '';
      bar.appendChild(el('span', 'persona-bar-label', T('选择用户画像：', 'Persona:')));
      var autoActive = !visitorState || !visitorState.personaExplicit;
      var autoBtn = el('button', 'persona-chip persona-chip-auto' + (autoActive ? ' active' : ''), T('自动画像', 'Auto'));
      autoBtn.type = 'button';
      autoBtn.setAttribute('data-persona-auto', '1');
      autoBtn.setAttribute('aria-pressed', autoActive ? 'true' : 'false');
      autoBtn.title = T('按你在站内的点击自动识别知识画像', 'Infer your knowledge profile from your clicks on the site');
      autoBtn.addEventListener('click', function () { setProfile('auto'); });
      bar.appendChild(autoBtn);
      PERSONA_ORDER.forEach(function (id) {
        var m = personaMeta(id);
        var isActive = !autoActive && id === currentProfile;
        var btn = el('button', 'persona-chip' + (isActive ? ' active' : ''), m.short);
        btn.type = 'button';
        btn.setAttribute('data-persona-pick', id);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        btn.title = m.who + ' — ' + T('为你推荐：', 'You get: ') + m.focus;
        btn.addEventListener('click', function () { setProfile(id); });
        bar.appendChild(btn);
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-gallery-teaser-note], [data-gallery-rec-note]'), function (note) {
      note.textContent = personaNote(currentProfile);
    });
  }

  function recCard(item) {
    var kind = item.kind || 'capability';
    var profileId = currentProfile;
    var title = pickField(item, 'title') || item.product || item.id || '';
    var summary = pickField(item, 'summary') || pickField(item, 'text') || '';
    if (kind === 'image') {
      title = (item.repo ? item.repo + ' · ' : '') + (pickField(item, 'title') || item.id || '');
      summary = domainName(item) + (item.path ? ' · ' + item.path : '');
    }
    var link = item.detail_path || item.link || (kind === 'image' ? 'gallery.html' : '#');
    var href = absPath(link);
    var imgSrc = item.image || item.src || '';
    if (imgSrc) imgSrc = absPath(imgSrc);

    var art = el('article', 'rec-card rec-kind-' + kind);
    art.setAttribute('data-item-id', item.id || '');
    art.setAttribute('data-item-kind', kind);
    var recDomain = item.domain || item.category || '';
    if (recDomain) art.setAttribute('data-domain', recDomain);
    if (item.product) art.setAttribute('data-product', item.product);
    if (item.repo) art.setAttribute('data-repo', item.repo);
    if (item.slug) art.setAttribute('data-slug', item.slug);
    var linkThumb = el('a', 'rec-thumb');
    linkThumb.href = href;
    linkThumb.setAttribute('aria-label', title);
    if (imgSrc) {
      var im = el('img');
      im.src = imgSrc; im.alt = (item.repo ? item.repo + ' · ' : '') + (pickField(item, 'title') || item.product || title);
      im.loading = 'eager'; im.decoding = 'async';
      linkThumb.appendChild(im);
    } else {
      var holder = el('div', 'rec-noimg');
      holder.appendChild(el('b', '', kind === 'update' ? '↻' : (kind === 'project' ? '◆' : 'Z')));
      holder.appendChild(el('span', '', kind === 'update' ? (item.date || kindLabel(kind)) : kindLabel(kind)));
      linkThumb.appendChild(holder);
    }
    art.appendChild(linkThumb);

    var rb = el('div', 'rec-body');
    var meta = el('div', 'rec-meta');
    meta.appendChild(el('span', 'rec-engine-chip', T('Z 系推荐', 'Z Engine')));
    meta.appendChild(el('span', 'rec-kind-chip', kindLabel(kind)));
    var cat = item.tag || domainName(item);
    if (cat) meta.appendChild(el('span', 'rec-cat', cat));
    rb.appendChild(meta);

    var h3 = el('h3');
    var titleA = el('a', '', title);
    titleA.href = href;
    h3.appendChild(titleA);
    rb.appendChild(h3);
    if (summary) rb.appendChild(el('p', '', summary));
    rb.appendChild(el('div', 'rec-why', reasonText(item, profileId)));

    var foot = el('div', 'rec-foot');
    if (kind === 'project') foot.appendChild(el('span', '', item.product || item.repo || ''));
    else if (kind === 'solution') foot.appendChild(el('span', '', T('能力组合方案', 'Capability composition')));
    else if (kind === 'update') foot.appendChild(el('span', '', item.date || ''));
    else if (kind === 'image') foot.appendChild(el('span', '', item.repo || ''));
    else foot.appendChild(el('span', '', item.product || ''));
    var distId = '';
    if (kind === 'capability' || kind === 'solution') distId = item.slug || item.id || '';
    else if (kind === 'image') distId = item.repo || '';
    else if (kind === 'project') {
      if (item.slug) distId = item.slug;
      else if (item.detailPath) distId = String(item.detailPath).split('/').pop().replace(/\.html$/i, '');
      else if (item.repo) distId = String(item.repo).replace(/\/$/, '').split('/').pop();
    }
    if (distId) {
      var distBtn = el('button', 'rec-dist-btn', T('一键分发', 'Distribute'));
      distBtn.type = 'button';
      distBtn.setAttribute('data-distribute', distId);
      foot.appendChild(distBtn);
    }
    var goA = el('a', 'rec-go', T('查看 →', 'Explore →'));
    goA.href = href;
    foot.appendChild(goA);
    rb.appendChild(foot);
    art.appendChild(rb);
    return art;
  }

  function markCatalogPicks(items) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-cap-card] .cat-rec-badge'), function (n) { n.remove(); });
    items.slice(0, 4).forEach(function (it, idx) {
      if (!it || it.kind !== 'capability' || !it.slug) return;
      var card = document.querySelector('[data-cap-card] .cap-card a[href$="' + it.slug + '.html"]');
      if (!card) {
        Array.prototype.forEach.call(document.querySelectorAll('[data-cap-card]'), function (c) {
          var a = c.querySelector('a[href]');
          if (a && a.getAttribute('href').indexOf(it.slug + '.html') !== -1) card = a;
        });
      }
      var host = card ? (card.closest('.cap-card') || card) : null;
      if (!host) return;
      var body = host.querySelector('.cap-body') || host;
      var badge = el('span', 'cat-rec-badge', T('Z 系推荐 #' + (idx + 1), 'Z Pick #' + (idx + 1)));
      body.insertBefore(badge, body.firstChild);
    });
  }

  function reorderSolutions(items) {
    var wrap = document.querySelector('[data-solutions-wrap]');
    if (!wrap || !items || !items.length) return;
    var blocks = Array.prototype.slice.call(wrap.querySelectorAll('[data-solution-block], .solution-block'));
    var map = {};
    blocks.forEach(function (b) { map[b.id] = b; b.classList.remove('rec-picked'); var old = b.querySelector('.rec-picked-badge'); if (old) old.remove(); });
    var used = {};
    items.forEach(function (it, idx) {
      var b = map[it.id];
      if (!b) return;
      b.classList.add('rec-picked');
      if (idx < 3) {
        var badge = el('span', 'rec-picked-badge', T('Z 系推荐 #' + (idx + 1) + ' · 画像匹配', 'Z Pick #' + (idx + 1) + ' · persona match'));
        var head = b.querySelector('.sol-index');
        if (head) head.parentNode.insertBefore(badge, head); else b.insertBefore(badge, b.firstChild);
      }
      wrap.appendChild(b);
      used[it.id] = true;
    });
    blocks.forEach(function (b) { if (!used[b.id]) wrap.appendChild(b); });
  }

  function updateRecNote(box, profileId) {
    var shell = box.closest('[data-rec-shell]') || box.parentNode;
    if (!shell) return;
    var note = shell.querySelector('[data-rec-note]');
    if (note) note.textContent = personaNote(profileId || currentProfile);
  }

  function buildRecUrl(box) {
    var shell = box.closest('[data-rec-shell]');
    var params = new URLSearchParams();
    var kind = box.getAttribute('data-kind') || (shell && shell.getAttribute('data-kind')) || 'capability';
    if (kind === 'mixed') kind = 'all';
    params.set('kind', kind);
    params.set('limit', box.getAttribute('data-limit') || '4');
    params.set('profile', engineProfileId());
    var ctx = box.getAttribute('data-context'); if (ctx) params.set('context', ctx);
    var exc = box.getAttribute('data-exclude'); if (exc) params.set('exclude', exc);
    var domain = box.getAttribute('data-domain'); if (domain) params.set('domain', domain);
    var q = box.getAttribute('data-q'); if (q) params.set('q', q);
    return '/api/recommend?' + params.toString();
  }

  function mergePushedRecommendations(data, box) {
    return loadContent().then(function (c) {
      if (!c || !Array.isArray(c.gallery) || !c.gallery.length) return data;
      var kind = (data && data.kind) || box.getAttribute('data-kind') || 'capability';
      if (kind !== 'image' && kind !== 'all') return data;
      var removed = c.galleryRemoved || [];
      var domain = box.getAttribute('data-domain') || '';
      var q = normalize(box.getAttribute('data-q') || '');
      var pool = c.gallery.filter(function (g) {
        if (!g || !g.src || removed.indexOf(g.id) !== -1) return false;
        if (domain && g.domain !== domain && (g.caps || []).indexOf(domain) === -1) return false;
        if (q && normalize([g.title, g.title_en, g.repo, g.domain, (g.caps || []).join(' ')].join(' ')).indexOf(q) === -1) return false;
        return true;
      });
      if (!pool.length) return data;
      var existing = {};
      ((data && data.items) || []).forEach(function (x) { if (x.id) existing[x.id] = 1; if (x.src) existing[normalizeSrc(x.src)] = 1; });
      pool = pool.filter(function (g) { return !existing[g.id] && !existing[normalizeSrc(g.src)]; });
      if (!pool.length) return data;
      var limit = parseInt(box.getAttribute('data-limit') || '0', 10) || ((data.items || []).length) || 4;
      var pid = (data.persona && data.persona.id) || currentProfile;
      var picked = shuffleArray(pool).slice(0, Math.max(1, Math.min(pool.length, Math.ceil(limit / 2))));
      var pushedRecs = picked.map(function (g) {
        return {
          kind: 'image', id: g.id, src: g.src, thumb: g.thumb || g.src, image: g.src,
          title: g.title, title_en: g.title_en || g.title, repo: g.repo, repo_url: g.repo_url,
          domain: g.domain, caps: g.caps || [], category: g.domain,
          detail_path: (g.caps && g.caps[0]) ? ('gallery.html?cap=' + g.caps[0]) : 'gallery.html',
          score: 0.5, reason: 'operator_upload', explain_codes: ['profile:' + pid, 'operator_upload']
        };
      });
      var out = ((data && data.items) || []).slice(0, limit);
      if (limit <= 1) out = pushedRecs.slice(0, 1);
      else if (out.length >= 2) out[1] = pushedRecs[0];
      else out = out.concat(pushedRecs);
      for (var i = (limit >= 2 ? 1 : 0); i < pushedRecs.length && out.length < limit; i++) {
        if (out.indexOf(pushedRecs[i]) === -1) out.push(pushedRecs[i]);
      }
      data.items = out.slice(0, limit);
      return data;
    });
  }

  function fetchRecommend(box, explicitUrl) {
    if (!box) return Promise.resolve();
    var seq = (box._seq || 0) + 1;
    box._seq = seq;
    var url = explicitUrl || buildRecUrl(box);
    var shell = box.closest('[data-rec-shell]');
    var note = shell ? shell.querySelector('[data-rec-note]') : null;
    if (!box.querySelector('.rec-card')) {
      box.innerHTML = '';
      var loading = el('div', 'rec-state');
      loading.appendChild(el('span', 'rec-loading-dot'));
      loading.appendChild(document.createTextNode(T('Z 系推荐引擎正在计算…', 'Z Recommendation Engine is computing…')));
      box.appendChild(loading);
    }
    if (note) note.classList.add('is-loading');
    return fetch(url, { headers: { 'Accept': 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (data) {
        if (box._seq !== seq) return;
        return mergePushedRecommendations(data, box).then(function (merged) {
          if (box._seq !== seq) return;
          data = merged || {};
          var items = (data && data.items) || [];
          if (!items.length) throw new Error('empty');
          box.innerHTML = '';
          items.forEach(function (it) { box.appendChild(recCard(it)); });
          box.setAttribute('data-engine', data.engine || 'Z.Learn.Recommend');
          var pid = (data.persona && data.persona.id) || currentProfile;
          box.setAttribute('data-persona', pid);
          if (note) { note.textContent = personaNote(pid); note.classList.remove('is-loading'); }
          if (box.getAttribute('data-mode') === 'catalog') markCatalogPicks(items);
          var shellKind = (shell && shell.getAttribute('data-kind')) || box.getAttribute('data-kind');
          if (shellKind === 'solution') reorderSolutions(items);
        });
      })
      .catch(function () {
        if (box._seq !== seq) return;
        if (note) note.classList.remove('is-loading');
        if (!box.querySelector('.rec-card')) {
          box.innerHTML = '';
          box.appendChild(el('div', 'rec-state rec-error', T('推荐引擎暂时不可用，请稍后刷新重试。', 'Recommendation engine is temporarily unavailable. Please retry.')));
        }
      });
  }

  function renderAllFallbackRecs() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-recommend]'), function (box) {
      updateRecNote(box, currentProfile);
      if (box.getAttribute('data-mode') === 'catalog') return;
      fetchRecommend(box);
    });
    if (galleryHooks.page) galleryHooks.page();
    if (galleryHooks.teaser) galleryHooks.teaser();
  }
  function refreshAllRecommendations() {
    renderAllFallbackRecs();
    if (catalogRec && catalog) refreshCatalogRec(true);
  }
  var galleryHooks = { page: null, teaser: null };

  /* ======================================================================
     Catalog filter (capabilities page)
     ====================================================================== */
  var catalog = document.querySelector('[data-catalog]');
  var catalogRec = document.querySelector('[data-recommend][data-mode="catalog"]');
  var catalogState = { q: '', cat: 'all' };
  var recTimer = null;
  function refreshCatalogRec(immediate) {
    if (!catalogRec || !catalog) return;
    var run = function () {
      var params = new URLSearchParams();
      params.set('kind', 'capability');
      params.set('limit', catalogRec.getAttribute('data-limit') || '4');
      params.set('profile', engineProfileId());
      if (catalogState.q && catalogState.q.trim()) params.set('q', catalogState.q.trim());
      if (catalogState.cat && catalogState.cat !== 'all') params.set('domain', catalogState.cat);
      fetchRecommend(catalogRec, '/api/recommend?' + params.toString());
    };
    clearTimeout(recTimer);
    if (immediate) run(); else recTimer = setTimeout(run, 150);
  }

  if (catalog) {
    var cards = Array.prototype.slice.call(catalog.querySelectorAll('[data-cap-card]'));
    var chips = Array.prototype.slice.call(document.querySelectorAll('.filter-chip'));
    var searchInput = document.getElementById('catalog-search');
    var countEl = document.getElementById('results-count');
    var emptyEl = document.getElementById('empty-state');
    var clearEl = document.getElementById('results-clear');
    var applyCatalog = function (delay) {
      var q = normalize(catalogState.q);
      var shown = 0;
      cards.forEach(function (card) {
        var cat = card.getAttribute('data-category');
        var hay = normalize(card.getAttribute('data-search'));
        var matchCat = catalogState.cat === 'all' || cat === catalogState.cat;
        var matchQ = !q || hay.indexOf(q) !== -1;
        var visible = matchCat && matchQ;
        card.style.display = visible ? '' : 'none';
        card.setAttribute('aria-hidden', visible ? 'false' : 'true');
        if (visible) shown += 1;
      });
      if (countEl) countEl.textContent = String(shown);
      if (emptyEl) emptyEl.classList.toggle('show', shown === 0);
      chips.forEach(function (chip) {
        var active = chip.getAttribute('data-cat') === catalogState.cat;
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (clearEl) clearEl.style.display = (q || catalogState.cat !== 'all') ? '' : 'none';
      var params = new URLSearchParams();
      if (q) params.set('q', catalogState.q.trim());
      if (catalogState.cat !== 'all') params.set('domain', catalogState.cat);
      if (new URLSearchParams(window.location.search).get('lang')) params.set('lang', new URLSearchParams(window.location.search).get('lang'));
      var qs = params.toString();
      try { window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '')); } catch (err) {}
      refreshCatalogRec(delay === 0);
    };
    var buildCatalogCard = function (item) {
      var slug = item.slug || item.id;
      var href = absPath(item.detail_path || ('capability/' + slug + '.html'));
      var title = pickField(item, 'title') || slug;
      var cat = pickField(item, 'category_name') || item.category_name || item.domain || item.category || '';
      var type = pickField(item, 'type') || item.type || '';
      var prod = item.product || slug;
      var tags = (item.keywords || item.keywords_en || []).slice(0, 3);
      if (!tags.length) tags = [prod || type || slug];
      var art = el('article', 'cap-card');
      art.setAttribute('data-cap-card', '');
      art.setAttribute('data-category', item.domain || item.category || 'dev');
      art.setAttribute('data-search', [item.title, item.title_en, item.subtitle, item.subtitle_en, item.summary, item.summary_en, item.product, cat, item.category, item.domain, (item.keywords || []).join(' '), (item.keywords_en || []).join(' '), type].join(' '));
      var wrap = el('div', 'cap-thumb-wrap');
      var thumb = el('a', 'cap-thumb'); thumb.href = href; thumb.setAttribute('aria-label', prod);
      if (item.image) {
        var im = el('img'); im.src = absPath(item.image); im.alt = pickField(item, 'image_alt') || title; im.loading = 'lazy';
        im.setAttribute('data-gallery-img', ''); im.setAttribute('data-gallery-pool', slug);
        im.setAttribute('data-gallery-domain', item.domain || item.category || ''); im.setAttribute('data-gallery-default-src', item.image);
        thumb.appendChild(im);
      } else {
        var ph = el('div', 'rec-noimg'); ph.appendChild(el('b', '', 'Z')); ph.appendChild(el('span', '', prod));
        ph.style.minHeight = '180px'; thumb.appendChild(ph);
      }
      wrap.appendChild(thumb);
      if (item.image) {
        var sw = el('button', 'img-swap-btn', T('换一张', 'Swap')); sw.type = 'button';
        sw.setAttribute('data-gallery-swap', ''); sw.setAttribute('data-gallery-pool', slug);
        wrap.appendChild(sw);
      }
      art.appendChild(wrap);
      var body = el('div', 'cap-body');
      var meta = el('div', 'cap-meta', cat + (prod ? ' · ' + prod : ''));
      body.appendChild(meta);
      var h3 = el('h3'); var a = el('a', '', title); a.href = href; h3.appendChild(a); body.appendChild(h3);
      body.appendChild(el('p', '', pickField(item, 'summary') || pickField(item, 'subtitle') || ''));
      var tagBox = el('div', 'cap-tags');
      tags.forEach(function (t) { tagBox.appendChild(el('span', 'tag', t)); });
      body.appendChild(tagBox);
      var foot = el('div', 'cap-foot');
      foot.appendChild(el('span', 'product', prod));
      var capDist = el('button', 'cap-dist-btn', T('一键分发', 'Distribute')); capDist.type = 'button'; capDist.setAttribute('data-distribute', slug); foot.appendChild(capDist);
      var go = el('a', 'go', T('查看能力 →', 'View capability →')); go.href = href; foot.appendChild(go);
      body.appendChild(foot);
      art.appendChild(body);
      return art;
    };
    var updateCatalogCard = function (card, item) {
      var slug = item.slug || item.id;
      var href = absPath(item.detail_path || ('capability/' + slug + '.html'));
      var title = pickField(item, 'title') || slug;
      var cat = pickField(item, 'category_name') || item.category_name || item.domain || item.category || '';
      var prod = item.product || slug;
      card.setAttribute('data-category', item.domain || item.category || card.getAttribute('data-category') || 'dev');
      card.setAttribute('data-search', [item.title, item.title_en, item.subtitle, item.subtitle_en, item.summary, item.summary_en, item.product, cat, item.category, item.domain, (item.keywords || []).join(' '), (item.keywords_en || []).join(' '), pickField(item, 'type') || item.type].join(' '));
      var thumb = card.querySelector('.cap-thumb');
      if (thumb) thumb.href = href;
      var img = card.querySelector('.cap-thumb img');
      if (img && item.image) {
        img.src = absPath(item.image); img.setAttribute('data-gallery-default-src', item.image);
        img.setAttribute('data-gallery-pool', slug); img.setAttribute('data-gallery-domain', item.domain || item.category || '');
      }
      var meta = card.querySelector('.cap-meta'); if (meta) meta.textContent = cat + (prod ? ' · ' + prod : '');
      var h3a = card.querySelector('h3 a'); if (h3a) { h3a.textContent = title; h3a.href = href; }
      var p = card.querySelector('.cap-body p'); if (p) p.textContent = pickField(item, 'summary') || pickField(item, 'subtitle') || '';
      var tagBox = card.querySelector('.cap-tags');
      if (tagBox && (item.keywords || item.keywords_en)) {
        tagBox.innerHTML = '';
        (item.keywords || item.keywords_en || []).slice(0, 3).forEach(function (t) { tagBox.appendChild(el('span', 'tag', t)); });
      }
      var prodEl = card.querySelector('.cap-foot .product'); if (prodEl) prodEl.textContent = prod;
      var go = card.querySelector('.cap-foot .go'); if (go) { go.href = href; go.textContent = T('查看能力 →', 'View capability →'); }
      var distBtn = card.querySelector('.cap-dist-btn');
      if (!distBtn) {
        distBtn = el('button', 'cap-dist-btn', T('一键分发', 'Distribute'));
        distBtn.type = 'button';
        var footEl = card.querySelector('.cap-foot');
        if (footEl) footEl.insertBefore(distBtn, go || null);
      }
      if (distBtn) distBtn.setAttribute('data-distribute', slug);
    };
    var applyCatalogContent = function (c) {
      if (!c) return 0;
      var changed = 0;
      var removed = c.catalogRemoved || [];
      if (removed.length) {
        Array.prototype.forEach.call(catalog.querySelectorAll('[data-cap-card]'), function (node) {
          var a = node.querySelector('a[href]'); var href = a ? a.getAttribute('href') : '';
          for (var i = 0; i < removed.length; i++) {
            var rid = String(removed[i]);
            if (href && (href.indexOf('/' + rid + '.html') !== -1 || href.indexOf(rid + '.html') !== -1)) { node.remove(); changed += 1; break; }
          }
        });
      }
      (c.catalog || []).forEach(function (item) {
        if (!item) return;
        var slug = item.slug || item.id;
        var card = null;
        Array.prototype.forEach.call(catalog.querySelectorAll('[data-cap-card]'), function (node) {
          if (card) return;
          var a = node.querySelector('a[href]'); var href = a ? a.getAttribute('href') : '';
          if (href && (href.indexOf(slug + '.html') !== -1 || (item.detail_path && href.indexOf(item.detail_path) !== -1))) card = node;
        });
        if (card) updateCatalogCard(card, item);
        else {
          catalog.appendChild(buildCatalogCard(item));
          if (item.domain) {
            var chipBox = document.querySelector('.filter-chips');
            if (chipBox && !chipBox.querySelector('[data-cat="' + item.domain + '"]')) {
              var chip = el('button', 'filter-chip', pickField(item, 'category_name') || item.category_name || item.domain);
              chip.type = 'button'; chip.setAttribute('data-cat', item.domain);
              chip.addEventListener('click', function () { catalogState.cat = item.domain; applyCatalog(); });
              chipBox.appendChild(chip); chips.push(chip);
            }
          }
        }
        changed += 1;
      });
      if (changed) cards = Array.prototype.slice.call(catalog.querySelectorAll('[data-cap-card]'));
      return changed;
    };
    var initial = new URLSearchParams(window.location.search);
    catalogState.q = initial.get('q') || '';
    catalogState.cat = initial.get('domain') || 'all';
    if (!chips.some(function (c) { return c.getAttribute('data-cat') === catalogState.cat; })) catalogState.cat = 'all';
    if (searchInput) searchInput.value = catalogState.q;

    chips.forEach(function (chip) {
      chip.addEventListener('click', function () { catalogState.cat = chip.getAttribute('data-cat') || 'all'; applyCatalog(); });
    });
    if (searchInput) {
      var timer = null;
      searchInput.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { catalogState.q = searchInput.value; applyCatalog(); }, 90);
      });
      var toolForm = searchInput.closest('form');
      if (toolForm) toolForm.addEventListener('submit', function (e) { e.preventDefault(); catalogState.q = searchInput.value; applyCatalog(); });
    }
    if (clearEl) {
      clearEl.addEventListener('click', function () {
        catalogState.q = ''; catalogState.cat = 'all';
        if (searchInput) searchInput.value = '';
        applyCatalog();
      });
    }
    var randomCapBtn = document.getElementById('random-capability');
    if (randomCapBtn) {
      randomCapBtn.addEventListener('click', function () {
        var visibleCards = cards.filter(function (card) { return card.style.display !== 'none'; });
        if (!visibleCards.length) return;
        var pick = visibleCards[Math.floor(Math.random() * visibleCards.length)];
        var link = pick.querySelector('.cap-thumb');
        if (link) window.location.href = link.href;
      });
    }
    applyCatalog();
    loadContent().then(function (c) {
      if (c && ((c.catalog && c.catalog.length) || (c.catalogRemoved && c.catalogRemoved.length))) {
        if (applyCatalogContent(c)) applyCatalog();
      }
    });
  }

  /* ======================================================================
     Solutions page overrides (content.json solutions upsert/remove)
     ====================================================================== */
  function targetText(x) {
    if (x == null) return '';
    if (typeof x === 'string') return x;
    return (LANG === 'en' ? (x.en || x.text_en || x.text || x.zh) : (x.zh || x.text || x.en || x.text_en)) || '';
  }
  function buildSolutionBlock(item, idx) {
    var art = el('article', 'solution-block'); art.id = item.id;
    var left = el('div');
    left.appendChild(el('div', 'sol-index', 'SOLUTION / ' + (item.index || (idx + 1 < 10 ? '0' : '') + (idx + 1))));
    left.appendChild(el('h2', '', pickField(item, 'title') || item.id));
    left.appendChild(el('p', 'sol-tagline', pickField(item, 'tagline') || ''));
    left.appendChild(el('p', 'sol-desc', pickField(item, 'description') || ''));
    var ul = el('ul', 'sol-outcomes');
    (item.outcomes || item.outcomes_en || []).forEach(function (x) { var t = targetText(x); if (t) ul.appendChild(el('li', '', t)); });
    left.appendChild(ul);
    var panel = el('div', 'sol-panel');
    panel.appendChild(el('h3', '', T('能力组合', 'Capability stack')));
    var grid = el('div', 'sol-stack-grid');
    (item.stack || []).forEach(function (slug) {
      var a = el('a', 'sol-stack-item'); a.href = absPath('capability/' + slug + '.html');
      var im = el('img'); im.src = absPath('assets/favicon.svg'); im.alt = slug; im.loading = 'lazy'; a.appendChild(im);
      var sp = el('span'); sp.appendChild(el('b', '', slug)); sp.appendChild(el('span', '', T('能力', 'Capability'))); a.appendChild(sp);
      grid.appendChild(a);
    });
    panel.appendChild(grid);
    panel.appendChild(el('h3', '', T('推荐落地路径', 'Suggested path')));
    var steps = el('div', 'sol-steps');
    (item.steps || []).forEach(function (s, i) {
      var st = el('div', 'sol-step');
      st.appendChild(el('i', '', (i + 1 < 10 ? '0' : '') + (i + 1)));
      var d = el('div'); d.appendChild(el('b', '', pickField(s, 'name') || '')); d.appendChild(el('p', '', pickField(s, 'text') || '')); st.appendChild(d);
      steps.appendChild(st);
    });
    panel.appendChild(steps);
    panel.appendChild(el('h3', '', T('交付形态', 'Deliverables')));
    var dels = el('div', 'sol-deliverables');
    (item.deliverables || item.deliverables_en || []).forEach(function (x) { var t = targetText(x); if (t) dels.appendChild(el('span', '', t)); });
    panel.appendChild(dels);
    panel.appendChild(el('p', 'sol-note', pickField(item, 'note') || ''));
    art.appendChild(left); art.appendChild(panel);
    return art;
  }
  function updateSolutionBlock(block, item) {
    var h2 = block.querySelector('h2'); if (h2) h2.textContent = pickField(item, 'title') || item.id;
    var tag = block.querySelector('.sol-tagline'); if (tag) tag.textContent = pickField(item, 'tagline') || '';
    var desc = block.querySelector('.sol-desc'); if (desc) desc.textContent = pickField(item, 'description') || '';
    var ul = block.querySelector('.sol-outcomes'); if (ul) { ul.innerHTML = ''; (item.outcomes || item.outcomes_en || []).forEach(function (x) { var t = targetText(x); if (t) ul.appendChild(el('li', '', t)); }); }
    var note = block.querySelector('.sol-note'); if (note) note.textContent = pickField(item, 'note') || '';
    var dels = block.querySelector('.sol-deliverables'); if (dels) { dels.innerHTML = ''; (item.deliverables || item.deliverables_en || []).forEach(function (x) { var t = targetText(x); if (t) dels.appendChild(el('span', '', t)); }); }
    if (item.steps && item.steps.length) {
      var steps = block.querySelector('.sol-steps'); if (steps) { steps.innerHTML = ''; item.steps.forEach(function (s, i) { var st = el('div', 'sol-step'); st.appendChild(el('i', '', (i + 1 < 10 ? '0' : '') + (i + 1))); var d = el('div'); d.appendChild(el('b', '', pickField(s, 'name') || '')); d.appendChild(el('p', '', pickField(s, 'text') || '')); st.appendChild(d); steps.appendChild(st); }); }
    }
  }
  function applySolutionsContent(c) {
    var wrap = document.querySelector('[data-solutions-wrap]');
    if (!wrap || !c) return 0;
    var changed = 0;
    (c.solutionsRemoved || []).forEach(function (id) {
      var b = document.getElementById(id); if (b && wrap.contains(b)) { b.remove(); changed += 1; }
    });
    (c.solutions || []).forEach(function (item, idx) {
      if (!item || !item.id) return;
      var existing = document.getElementById(item.id);
      if (existing && wrap.contains(existing)) updateSolutionBlock(existing, item);
      else wrap.appendChild(buildSolutionBlock(item, idx));
      changed += 1;
    });
    return changed;
  }

  /* ======================================================================
     Gallery pool: Z.Recommend engine driven images
     ====================================================================== */
  var galleryPromise = null;
  function loadGallery() {
    if (!galleryPromise) {
      galleryPromise = Promise.all([
        fetch('/assets/gallery.json?v=20261226z23', { headers: { 'Accept': 'application/json' } }).then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }),
        loadContent()
      ]).then(function (pair) {
        var manifest = pair[0] || { items: [], curated: {} }, c = pair[1] || {};
        var items = (manifest.items || []).slice();
        var removed = c.galleryRemoved || [];
        if (removed.length) items = items.filter(function (it) { return removed.indexOf(it.id) === -1; });
        (c.gallery || []).forEach(function (g) {
          if (!g || !g.src || removed.indexOf(g.id) !== -1) return;
          var idx = -1;
          for (var i = 0; i < items.length; i++) {
            if (items[i].id === g.id || normalizeSrc(items[i].src) === normalizeSrc(g.src)) { idx = i; break; }
          }
          var it = Object.assign({}, idx >= 0 ? items[idx] : {}, g);
          it.src = it.src || g.src; it.thumb = g.thumb || it.src; it.image = g.image || it.src;
          it.caps = Array.isArray(g.caps) ? g.caps : (g.cap ? [g.cap] : (it.caps || []));
          it.domain = g.domain || it.domain || 'dev';
          it.title_en = g.title_en || it.title_en || it.title || '';
          if (idx >= 0) items[idx] = it; else items.unshift(it);
        });
        manifest.items = items;
        manifest.total = items.length;
        return manifest;
      }).catch(function (err) { galleryPromise = null; throw err; });
    }
    return galleryPromise;
  }
  function gallerySrc(p) {
    if (!p) return '';
    if (/^(https?:|data:)/i.test(p)) return p;
    if (p.charAt(0) === '/') return p;
    return '/' + String(p).replace(/^(\.\.\/|\.\/)+/, '');
  }
  function normalizeSrc(p) { return String(p || '').replace(/^\.\.\//, '').replace(/^\.\//, '').replace(/^\//, '').toLowerCase(); }
  function shuffleArray(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function pickDiverse(all, count) {
    var shuffled = shuffleArray(all), picked = [], repos = {};
    for (var i = 0; i < shuffled.length && picked.length < count; i++) {
      var it = shuffled[i], key = it.repo || '';
      if (!repos[key]) { repos[key] = true; picked.push(it); }
    }
    for (var k = 0; k < shuffled.length && picked.length < count; k++) {
      if (picked.indexOf(shuffled[k]) === -1) picked.push(shuffled[k]);
    }
    return picked;
  }
  function galleryCaption(it) {
    if (!it) return '';
    if (it.repo === 'Z-Studio 精选') return pickField(it, 'title') || T('Z-Studio 精选界面', 'Z-Studio curated UI');
    return (it.repo ? it.repo + ' · ' : '') + (pickField(it, 'title') || T('真实截图', 'Real screenshot'));
  }
  function buildGalleryPools(manifest) {
    var all = manifest.items || [], byCap = {}, byDomain = {};
    all.forEach(function (it) {
      (it.caps || []).forEach(function (c) { if (!byCap[c]) byCap[c] = []; byCap[c].push(it); });
      if (it.domain) { if (!byDomain[it.domain]) byDomain[it.domain] = []; byDomain[it.domain].push(it); }
    });
    var curated = manifest.curated || {}, cache = {};
    var FALLBACK_REPOS = {
      'asr-sensevoice': ['zASR-SenseVoice', 'zASR-WhisperCPP', 'zASR-Qwen3-ASR', 'zASR-SherpaOnnx', 'zASR-VoskAPI']
    };
    return {
      all: all,
      allowedFor: function (id) { return FALLBACK_REPOS[id] || []; },
      poolFor: function (id, domain) {
        var key = String(id) + '|' + String(domain || '');
        if (cache[key]) return cache[key];
        var out = [], seen = {};
        function add(it) { if (!it || !it.src || seen[it.src]) return; seen[it.src] = true; out.push(it); }
        if (id === '__global__') { all.forEach(add); cache[key] = out; return out; }
        (curated[id] || []).forEach(add);
        (byCap[id] || []).forEach(add);
        var directCount = out.length;
        if (domain && byDomain[domain] && directCount < 3) {
          var allowed = FALLBACK_REPOS[id];
          if (allowed && allowed.length) byDomain[domain].forEach(function (it) { if (allowed.indexOf(it.repo) !== -1) add(it); });
        }
        cache[key] = out;
        return out;
      }
    };
  }
  function randomPoolIndex(pool, excludeSrc) {
    if (!pool || !pool.length) return -1;
    var ex = normalizeSrc(excludeSrc);
    for (var t = 0; t < 12; t++) {
      var j = Math.floor(Math.random() * pool.length);
      if (pool.length === 1 || normalizeSrc(pool[j].src) !== ex) return j;
    }
    return Math.floor(Math.random() * pool.length);
  }
  function pushedGalleryPool(c, opts, domain) {
    var removed = (c && c.galleryRemoved) || [];
    var q = normalize((opts && opts.q) || '');
    return ((c && c.gallery) || []).filter(function (g) {
      if (!g || !g.src || removed.indexOf(g.id) !== -1) return false;
      if (opts && opts.cap && (g.caps || []).indexOf(opts.cap) === -1 && g.cap !== opts.cap) return false;
      if (opts && opts.repo && g.repo !== opts.repo) return false;
      if (domain && g.domain !== domain && (g.caps || []).indexOf(domain) === -1 && (g.categories || []).indexOf(domain) === -1) return false;
      if (q && normalize([g.title, g.title_en, g.repo, g.domain, (g.categories || []).join(' '), (g.caps || []).join(' ')].join(' ')).indexOf(q) === -1) return false;
      return true;
    });
  }
  function pushedToRec(g, pid) {
    return {
      kind: 'image', id: g.id, src: g.src, thumb: g.thumb || g.src, image: g.image || g.src,
      title: g.title, title_en: g.title_en || g.title, repo: g.repo, repo_url: g.repo_url,
      domain: g.domain, categories: g.categories || [], caps: g.caps || [], category: g.domain,
      detail_path: (g.caps && g.caps[0]) ? ('gallery.html?cap=' + g.caps[0]) : 'gallery.html',
      score: 0.5, reason: 'operator_upload', explain_codes: ['profile:' + pid, 'operator_upload']
    };
  }
  function mergePushedImageItems(items, opts) {
    return loadContent().then(function (c) {
      var pushed = pushedGalleryPool(c, opts, opts && opts.domain);
      if (!pushed.length) return items;
      var existing = {};
      (items || []).forEach(function (x) { if (x.id) existing[x.id] = 1; if (x.src) existing[normalizeSrc(x.src)] = 1; });
      pushed = pushed.filter(function (g) { return !existing[g.id] && !existing[normalizeSrc(g.src)]; });
      if (!pushed.length) return items;
      var pid = currentProfile;
      var limit = parseInt((opts && opts.limit) || '300', 10) || 300;
      var recs = pushed.slice(0, limit).map(function (g) { return pushedToRec(g, pid); });
      return recs.concat((items || []).slice(0, Math.max(0, limit - recs.length)));
    }).catch(function () { return items; });
  }
  function engineImageQuery(opts) {
    var params = new URLSearchParams();
    params.set('kind', 'image');
    params.set('profile', engineProfileId());
    Object.keys(opts || {}).forEach(function (k) { if (opts[k] !== '' && opts[k] != null) params.set(k, opts[k]); });
    return fetch('/api/recommend?' + params.toString(), { headers: { 'Accept': 'application/json' } })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (data) {
        if (!data || !Array.isArray(data.items)) throw new Error('bad response');
        return mergePushedImageItems(data.items, opts || {});
      });
  }
  function applyGalleryItem(img, it, opts) {
    if (!img || !it) return;
    opts = opts || {};
    img.src = gallerySrc(it.src);
    img.alt = (it.repo ? it.repo + ' · ' : '') + (pickField(it, 'title') || T('真实截图', 'Real screenshot')) + T(' 真实运行截图', ' real UI screenshot');
    img.removeAttribute('width'); img.removeAttribute('height');
    img.classList.remove('gallery-pop'); void img.offsetWidth; img.classList.add('gallery-pop');
    if (opts.sourceEl) {
      opts.sourceEl.textContent = galleryCaption(it);
      if (opts.sourceEl.tagName === 'A') {
        if (it.repo_url) {
          opts.sourceEl.setAttribute('href', it.repo_url); opts.sourceEl.setAttribute('target', '_blank'); opts.sourceEl.setAttribute('rel', 'noopener');
          opts.sourceEl.title = T('查看来源仓库 ', 'View source repo ') + (it.repo || '');
        } else {
          opts.sourceEl.removeAttribute('href'); opts.sourceEl.removeAttribute('target');
          opts.sourceEl.title = galleryCaption(it);
        }
      }
    }
    if (opts.floatTitle) opts.floatTitle.textContent = it.repo === 'Z-Studio 精选' ? T('Z-Studio 精选界面', 'Z-Studio curated UI') : (it.repo || T('Z-Studio 本机工作台', 'Z-Studio Desktop'));
    if (opts.floatSub) opts.floatSub.textContent = (pickField(it, 'title') || T('真实运行截图', 'Real UI screenshot')) + (it.repo_url ? T(' · 来自公开仓库', ' · public repository') : '');
    if (opts.topbarEl) opts.topbarEl.textContent = (it.repo && it.repo !== 'Z-Studio 精选' ? it.repo : 'Z-STUDIO') + ' · LIVE UI CAPTURE';
    if (opts.countEl && typeof opts.index === 'number' && typeof opts.total === 'number') opts.countEl.textContent = (opts.index + 1) + ' / ' + opts.total;
  }

  function setupGalleryRotators(manifest) {
    var pools = buildGalleryPools(manifest);
    var imgs = Array.prototype.slice.call(document.querySelectorAll('[data-gallery-img]'));
    if (!imgs.length) return;
    var rotators = [];

    imgs.forEach(function (img) {
      var id = img.getAttribute('data-gallery-pool') || '';
      var domain = img.getAttribute('data-gallery-domain') || '';
      var pool = pools.poolFor(id, domain);
      if (!pool || !pool.length) pool = [];
      var currentSrc = img.getAttribute('src') || '';
      var idx = randomPoolIndex(pool, currentSrc);
      var wrap = img.closest('.hero-shot-wrap') || img.closest('.detail-media') || img.closest('.shot-frame');
      var bar = wrap ? wrap.querySelector('.shot-gallery-bar') : null;
      var sourceEl = bar ? bar.querySelector('[data-gallery-source]') : null;
      var countEl = bar ? bar.querySelector('[data-gallery-count]') : null;
      var topbarEl = wrap ? wrap.querySelector('[data-gallery-topbar]') : null;
      var floatWrap = img.closest('.hero-shot-wrap');
      var floatTitle = floatWrap ? floatWrap.querySelector('[data-gallery-float-title]') : null;
      var floatSub = floatWrap ? floatWrap.querySelector('[data-gallery-float-sub]') : null;

      function show(nextIdx) {
        if (!pool.length) return;
        idx = (nextIdx + pool.length) % pool.length;
        var it = pool[idx];
        applyGalleryItem(img, it, { sourceEl: sourceEl, countEl: countEl, topbarEl: topbarEl, index: idx, total: pool.length, floatTitle: floatTitle, floatSub: floatSub });
        img.setAttribute('data-gallery-current', it.src);
        img.setAttribute('data-gallery-current-id', it.id || '');
        reportGalleryView(it);
      }
      function showEngineItem(it) {
        if (!it) return;
        pool.unshift(it); idx = 0;
        applyGalleryItem(img, it, { sourceEl: sourceEl, countEl: countEl, topbarEl: topbarEl, index: idx, total: pool.length, floatTitle: floatTitle, floatSub: floatSub });
        img.setAttribute('data-gallery-current', it.src);
        img.setAttribute('data-gallery-current-id', it.id || '');
        reportGalleryView(it);
      }
      function engineAllowed(it) {
        if (!it || !it.src) return false;
        if (!id || id === '__global__') return true;
        if ((it.caps || []).indexOf(id) !== -1 || it.cap === id) return true;
        var allowed = pools.allowedFor ? pools.allowedFor(id) : [];
        return !!(allowed && allowed.length && allowed.indexOf(it.repo) !== -1);
      }
      function engineSwap() {
        var curId = img.getAttribute('data-gallery-current-id') || '';
        var opts = { limit: 6, seed: freshSeed(), exclude: curId };
        var allowed = (id && id !== '__global__' && pools.allowedFor) ? pools.allowedFor(id) : [];
        if (id && id !== '__global__') opts.cap = id; else if (domain) opts.domain = domain;
        return engineImageQuery(opts).then(function (items) {
          var picked = (items || []).filter(engineAllowed)[0];
          if (picked) return picked;
          if (id && id !== '__global__' && domain && allowed && allowed.length) {
            return engineImageQuery({ limit: 6, seed: freshSeed(), domain: domain, exclude: curId }).then(function (more) { return (more || []).filter(engineAllowed)[0] || null; });
          }
          return null;
        }).then(function (it) {
          if (it) showEngineItem(it);
          else { var ni = randomPoolIndex(pool, pool[idx] ? pool[idx].src : ''); if (ni >= 0) show(ni); }
        }).catch(function () {
          var ni = randomPoolIndex(pool, pool[idx] ? pool[idx].src : '');
          if (ni >= 0) show(ni);
        });
      }
      if (pool.length) show(idx);
      var singleShot = pool.length <= 1;

      if (bar) {
        var prevBtn = bar.querySelector('[data-gallery-prev]');
        var nextBtn = bar.querySelector('[data-gallery-next]');
        var randBtn = bar.querySelector('[data-gallery-random]');
        if (prevBtn) prevBtn.addEventListener('click', function () { show(idx - 1); });
        if (nextBtn) nextBtn.addEventListener('click', function () { show(idx + 1); });
        if (randBtn) randBtn.addEventListener('click', function () { engineSwap(); });
        var btnBox = bar.querySelector('.shot-gallery-btns');
        if (btnBox && singleShot) btnBox.style.display = 'none';
      }
      var card = img.closest('.cap-card');
      var swapBtn = card ? card.querySelector('[data-gallery-swap]') : null;
      if (swapBtn) {
        if (singleShot) swapBtn.style.display = 'none';
        else swapBtn.addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation();
          swapBtn.textContent = T('推荐中…', 'Picking…');
          engineSwap().then(function () { swapBtn.textContent = T('换一张', 'Swap'); });
        });
      }
      rotators.push({ img: img, id: id, domain: domain, pool: pool, showEngineItem: showEngineItem, show: show });
    });

    // One batch request ranks the gallery with Z.Learn.Recommend for the active persona and seeds cards from it.
    engineImageQuery({ limit: 600, seed: freshSeed() }).then(function (items) {
      if (!items.length) return;
      var byCap = {}, byDomain = {};
      items.forEach(function (it) {
        (it.caps || []).forEach(function (c) { if (!byCap[c]) byCap[c] = it; });
        if (it.domain && !byDomain[it.domain]) byDomain[it.domain] = it;
      });
      var first = items[0];
      rotators.forEach(function (r) {
        var candidate = null;
        if (r.id === '__global__') candidate = first;
        else if (r.id && byCap[r.id]) candidate = byCap[r.id];
        else if (!r.id && r.domain && byDomain[r.domain]) candidate = byDomain[r.domain];
        if (candidate && normalizeSrc(candidate.src) !== normalizeSrc(r.img.getAttribute('data-gallery-current') || '')) r.showEngineItem(candidate);
      });
    }).catch(function () {});

    // On persona change, re-run the batch selection and let the hero/cards swap to engine picks.
    galleryHooks.rotators = function () {};
  }

  function setupGalleryTeaser(manifest) {
    var strip = document.querySelector('[data-gallery-teaser]');
    if (!strip) return;
    var all = manifest.items || [];
    if (!all.length) return;
    var note = document.querySelector('[data-gallery-teaser-note]');
    function paint(items) {
      strip.innerHTML = '';
      items.slice(0, 4).forEach(function (it) {
        var a = el('a', 'teaser-thumb');
        var link = it.detail_path ? absPath(it.detail_path) : 'gallery.html';
        a.href = link; a.title = (it.repo || '') + ' · ' + (pickField(it, 'title') || '');
        var im = el('img'); im.src = gallerySrc(it.src); im.alt = (it.repo || '') + ' · ' + (pickField(it, 'title') || '') + T(' 真实运行截图', ' real UI screenshot'); im.loading = 'lazy'; im.decoding = 'async';
        a.appendChild(im); a.appendChild(el('span', '', it.repo || 'Z-Studio'));
        strip.appendChild(a);
      });
    }
    function render() {
      if (note) note.textContent = personaNote(currentProfile);
      engineImageQuery({ limit: 4, seed: freshSeed() }).then(function (items) {
        if (items && items.length) { paint(items); if (note) { note.textContent = personaNote(currentProfile) + T(' · 已由推荐引擎选出 4 张', ' · 4 images selected by engine'); } }
        else paint(pickDiverse(all, 4));
      }).catch(function () { paint(pickDiverse(all, 4)); });
    }
    render();
    galleryHooks.teaser = render;
    var btn = document.querySelector('[data-gallery-teaser-refresh]');
    if (btn) btn.addEventListener('click', render);
  }

  function setupGalleryPage(manifest) {
    var grid = document.querySelector('[data-gallery-page]');
    if (!grid) return;
    var allItems = manifest.items || [];
    var qInput = document.getElementById('gallery-search');
    var repoSelect = document.getElementById('gallery-repo');
    var capSelect = document.getElementById('gallery-cap');
    var summary = document.getElementById('gallery-summary');
    var empty = document.getElementById('gallery-empty');
    var loadMore = document.getElementById('gallery-load-more');
    var randomBtn = document.getElementById('gallery-random');
    var chips = Array.prototype.slice.call(document.querySelectorAll('[data-gallery-domain]'));
    var lightbox = document.getElementById('gallery-lightbox');
    var glImg = document.getElementById('gl-img'), glTitle = document.getElementById('gl-title'), glMeta = document.getElementById('gl-meta'), glRepo = document.getElementById('gl-repo');
    var PAGE_SIZE = 36;
    var state = { q: '', repo: '', domain: 'all', cap: '', view: [], shown: 0, lbIdx: 0, seed: freshSeed(), reqSeq: 0 };
    var params = new URLSearchParams(window.location.search);
    state.q = params.get('q') || ''; state.repo = params.get('repo') || ''; state.domain = params.get('domain') || 'all'; state.cap = params.get('cap') || '';
    function ensureSelectValue(sel, value, label) {
      if (!sel || !value) return;
      if (!Array.prototype.some.call(sel.options, function (o) { return o.value === value; })) {
        var o = document.createElement('option'); o.value = value; o.textContent = label || value; sel.appendChild(o);
      }
    }
    if (repoSelect) {
      var repoSeen = {}; Array.prototype.forEach.call(repoSelect.options, function (o) { repoSeen[o.value] = 1; });
      allItems.forEach(function (it) { if (it.repo && !repoSeen[it.repo]) { repoSeen[it.repo] = 1; ensureSelectValue(repoSelect, it.repo, it.repo); } });
      ensureSelectValue(repoSelect, state.repo, state.repo);
      if (!Array.prototype.some.call(repoSelect.options, function (o) { return o.value === state.repo; })) state.repo = '';
      repoSelect.value = state.repo;
    }
    if (capSelect) {
      var capSeen = {}; Array.prototype.forEach.call(capSelect.options, function (o) { capSeen[o.value] = 1; });
      allItems.forEach(function (it) { (it.caps || []).forEach(function (c) { if (c && !capSeen[c]) { capSeen[c] = 1; ensureSelectValue(capSelect, c, c); } }); });
      ensureSelectValue(capSelect, state.cap, state.cap);
      if (!Array.prototype.some.call(capSelect.options, function (o) { return o.value === state.cap; })) state.cap = '';
      capSelect.value = state.cap;
    }
    if (qInput) qInput.value = state.q;
    if (state.domain === 'all') syncChips();

    function syncChips() {
      Array.prototype.forEach.call(document.querySelectorAll('.gallery-chips [data-gallery-domain]'), function (chip) {
        var active = chip.getAttribute('data-gallery-domain') === state.domain;
        chip.classList.toggle('active', active); chip.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    function updateUrl() {
      var p = new URLSearchParams();
      if (state.q.trim()) p.set('q', state.q.trim());
      if (state.repo) p.set('repo', state.repo);
      if (state.domain !== 'all') p.set('domain', state.domain);
      if (state.cap) p.set('cap', state.cap);
      var langp = new URLSearchParams(window.location.search).get('lang');
      if (langp) p.set('lang', langp);
      var qs = p.toString();
      try { window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : '')); } catch (e) {}
    }
    function openLightbox(viewIndex) {
      if (!lightbox || !state.view.length) return;
      state.lbIdx = (viewIndex + state.view.length) % state.view.length; updateLightbox(); lightbox.hidden = false; document.body.classList.add('lightbox-open');
    }
    function updateLightbox() {
      var it = state.view[state.lbIdx];
      if (!it || !glImg) return;
      glImg.src = gallerySrc(it.src);
      glImg.alt = (it.repo || '') + ' · ' + (pickField(it, 'title') || '') + T(' 真实运行截图', ' real UI screenshot');
      if (glTitle) glTitle.textContent = pickField(it, 'title') || '';
      if (glMeta) glMeta.textContent = [it.repo, it.path].filter(Boolean).join(' · ');
      if (glRepo) {
        if (it.repo_url) { glRepo.href = it.repo_url; glRepo.style.display = ''; } else { glRepo.style.display = 'none'; }
      }
    }
    function closeLightbox() { if (!lightbox) return; lightbox.hidden = true; document.body.classList.remove('lightbox-open'); }
    function makeCard(it, viewIndex) {
      var art = el('article', 'gallery-card');
      if (it.id) art.setAttribute('data-item-id', it.id);
      if (it.domain) art.setAttribute('data-domain', it.domain);
      if (it.repo) art.setAttribute('data-repo', it.repo);
      art.setAttribute('data-item-kind', 'image');
      var a = el('a', 'gallery-item');
      a.href = gallerySrc(it.src); a.setAttribute('data-gallery-lightbox', '');
      a.setAttribute('aria-label', T('放大查看 ', 'Enlarge ') + (it.repo || '') + ' · ' + (pickField(it, 'title') || ''));
      var im = el('img'); im.src = gallerySrc(it.src); im.alt = (it.repo || '') + ' · ' + (pickField(it, 'title') || '') + T(' 真实运行截图', ' real UI screenshot'); im.loading = 'lazy'; im.decoding = 'async';
      a.appendChild(im);
      a.addEventListener('click', function (e) { if (!lightbox) return; e.preventDefault(); openLightbox(viewIndex); });
      art.appendChild(a);
      var meta = el('div', 'gallery-meta');
      meta.appendChild(el('b', '', pickField(it, 'title') || ''));
      meta.appendChild(el('small', '', (it.repo || '') + ' · ' + (domainName(it))));
      if (it.repo) {
        var galDist = el('button', 'gallery-dist-btn', T('一键分发', 'Distribute'));
        galDist.type = 'button';
        galDist.setAttribute('data-distribute', it.repo);
        meta.appendChild(galDist);
      }
      art.appendChild(meta);
      return art;
    }
    function renderBatch() {
      var end = Math.min(state.shown + PAGE_SIZE, state.view.length);
      for (var i = state.shown; i < end; i++) grid.appendChild(makeCard(state.view[i], i));
      state.shown = end;
      if (loadMore) loadMore.hidden = state.shown >= state.view.length;
      if (summary) {
        var capped = (state.view.length >= 300 && allItems.length > 300);
        summary.textContent = T(
          '由 Z 系推荐引擎选出 ' + state.view.length + ' / ' + allItems.length + ' 张' + (capped ? '（按画像排序前 300 张，可用筛选缩小范围）' : '') + ' · 画像：' + personaMeta(currentProfile).name + ' · 已显示 ' + state.shown + ' 张',
          'Z Engine selected ' + state.view.length + ' of ' + allItems.length + ' shots' + (capped ? ' (top 300 ranked by persona; refine filters to narrow)' : '') + ' · Persona: ' + personaMeta(currentProfile).name + ' · showing ' + state.shown
        );
      }
    }
    function localFallbackFilter() {
      var q = normalize(state.q);
      var out = allItems.filter(function (it) {
        if (state.repo && it.repo !== state.repo) return false;
        if (state.domain !== 'all' && it.domain !== state.domain && (it.categories || []).indexOf(state.domain) < 0) return false;
        if (state.cap && (!it.caps || it.caps.indexOf(state.cap) === -1)) return false;
        if (q) {
          var hay = normalize([it.repo, it.title, it.title_en, it.path, it.domain, (it.categories || []).join(' '), (it.caps || []).join(' ')].join(' '));
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
      return shuffleArray(out);
    }
    function applyFilters() {
      syncChips(); updateUrl();
      var note = document.querySelector('[data-gallery-rec-note]');
      if (note) note.textContent = personaNote(currentProfile);
      var seq = ++state.reqSeq;
      var opts = { limit: 300, seed: state.seed };
      if (state.q.trim()) opts.q = state.q.trim();
      if (state.repo) opts.repo = state.repo;
      if (state.domain !== 'all') opts.domain = state.domain;
      if (state.cap) opts.cap = state.cap;
      if (summary) summary.textContent = T('Z 系推荐引擎正在按画像与筛选条件选图…', 'Z engine is selecting screenshots for your persona and filters…');
      engineImageQuery(opts).then(function (items) {
        if (seq !== state.reqSeq) return;
        state.view = items || [];
        finishApply();
      }).catch(function () {
        if (seq !== state.reqSeq) return;
        state.view = localFallbackFilter();
        finishApply();
      });
    }
    function finishApply() {
      state.shown = 0; grid.innerHTML = ''; if (loadMore) loadMore.hidden = true;
      if (!state.view.length) {
        if (empty) empty.classList.add('show');
        if (summary) summary.textContent = T('匹配 0 / ' + allItems.length + ' 张截图', '0 of ' + allItems.length + ' screenshots match');
        return;
      }
      if (empty) empty.classList.remove('show');
      renderBatch();
    }

    if (empty) empty.classList.remove('show');
    chips.forEach(function (chip) { chip.addEventListener('click', function () { state.domain = chip.getAttribute('data-gallery-domain') || 'all'; applyFilters(); }); });
    function addPushedCategoryChips() {
      var box = document.querySelector('.gallery-chips');
      if (!box) return;
      loadContent().then(function (c) {
        var seen = {};
        Array.prototype.forEach.call(box.querySelectorAll('[data-gallery-domain]'), function (el) { seen[el.getAttribute('data-gallery-domain')] = 1; });
        var cats = [], catCounts = {};
        ((c && c.gallery) || []).forEach(function (g) {
          var gcats = (g && Array.isArray(g.categories)) ? g.categories : [];
          gcats.forEach(function (cat) {
            if (!cat) return;
            catCounts[cat] = (catCounts[cat] || 0) + 1;
            if (!seen[cat] && cats.indexOf(cat) < 0) cats.push(cat);
          });
        });
        cats.forEach(function (cat) {
          var b = el('button', 'filter-chip');
          b.type = 'button'; b.setAttribute('data-gallery-domain', cat); b.setAttribute('aria-pressed', 'false');
          b.appendChild(document.createTextNode(categoryLabel(cat) + ' '));
          var cnt = el('span', '', String(catCounts[cat] || 0));
          b.appendChild(cnt);
          b.addEventListener('click', function () { state.domain = cat; state.cap = ''; if (capSelect) capSelect.value = ''; applyFilters(); });
          box.appendChild(b); seen[cat] = 1;
        });
        if (state.domain !== 'all' && !seen[state.domain]) state.domain = 'all';
        syncChips();
        if (cats.length && state.domain !== 'all') applyFilters();
      }).catch(function () {});
    }
    addPushedCategoryChips();
    if (repoSelect) repoSelect.addEventListener('change', function () { state.repo = repoSelect.value; applyFilters(); });
    if (capSelect) capSelect.addEventListener('change', function () { state.cap = capSelect.value; applyFilters(); });
    if (qInput) {
      var qt = null;
      qInput.addEventListener('input', function () { clearTimeout(qt); qt = setTimeout(function () { state.q = qInput.value; applyFilters(); }, 150); });
    }
    if (loadMore) loadMore.addEventListener('click', renderBatch);
    if (randomBtn) randomBtn.addEventListener('click', function () { state.seed = freshSeed(); applyFilters(); });
    if (lightbox) {
      var closeBtn = lightbox.querySelector('[data-gl-close]'), prevBtn = lightbox.querySelector('[data-gl-prev]'), nextBtn = lightbox.querySelector('[data-gl-next]');
      if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
      if (prevBtn) prevBtn.addEventListener('click', function () { state.lbIdx = (state.lbIdx - 1 + state.view.length) % state.view.length; updateLightbox(); });
      if (nextBtn) nextBtn.addEventListener('click', function () { state.lbIdx = (state.lbIdx + 1) % state.view.length; updateLightbox(); });
      lightbox.addEventListener('click', function (e) { if (e.target === lightbox) closeLightbox(); });
      document.addEventListener('keydown', function (e) {
        if (lightbox.hidden) return;
        if (e.key === 'Escape') closeLightbox();
        else if (e.key === 'ArrowLeft') { state.lbIdx = (state.lbIdx - 1 + state.view.length) % state.view.length; updateLightbox(); }
        else if (e.key === 'ArrowRight') { state.lbIdx = (state.lbIdx + 1) % state.view.length; updateLightbox(); }
      });
    }
    galleryHooks.page = applyFilters;
    applyFilters();
  }

  function initGallery() {
    if (!document.querySelector('[data-gallery-img], [data-gallery-teaser], [data-gallery-page]')) return;
    loadGallery().then(function (manifest) {
      setupGalleryRotators(manifest);
      setupGalleryTeaser(manifest);
      setupGalleryPage(manifest);
    }).catch(function () {
      var summary = document.getElementById('gallery-summary');
      if (summary) summary.textContent = T('图库清单加载失败，当前显示静态预览。', 'Gallery manifest failed to load; showing static preview.');
      Array.prototype.forEach.call(document.querySelectorAll('.img-swap-btn, .shot-gallery-bar, [data-gallery-teaser-refresh]'), function (node) { node.hidden = true; });
    });
  }

  /* ======================================================================
     Live stream: ticker / homepage pushed feed / community page
     ====================================================================== */
  var LIVE_KIND = {
    community: ['社区', 'Community'], message: ['消息', 'Message'], project: ['项目', 'Project'],
    update: ['动态', 'Update'], image: ['图库', 'Gallery']
  };
  function liveKindLabel(k) { var v = LIVE_KIND[k] || LIVE_KIND.message; return T(v[0], v[1]); }
  function liveSummaryText(it) {
    return pickField(it, 'text') || pickField(it, 'title') || pickField(it, 'summary') || it.image || '';
  }
  // A link that only lands on the homepage is useless as a "related entry" target:
  // tapping it just reloads the home page and loses the reader's place.
  function isHomepageLink(link) {
    if (!link) return true;
    var s = String(link).trim();
    if (!s) return true;
    s = s.replace(/^https?:\/\/(?:www\.)?zpascal\.net(?=\/|$)/i, '');
    s = s.replace(/^\/+/, '');
    if (s === '' || s === '#' || s.charAt(0) === '#') return true;
    return /^(?:index\.html)?(?:[?#].*)?$/i.test(s);
  }
  function liveEntryLink(link) {
    return isHomepageLink(link) ? '' : link;
  }
  // 纯文字且非项目推进的动态不提供点击；有图动态保留链接（无目标时点击查看原图）；项目推进保留项目/仓库链接
  function liveEntryAction(e) {
    if (!e) return '';
    var img = e.image ? gallerySrc(e.image) : '';
    var link = liveEntryLink(e.link);
    var kind = String(e.type || (e.raw && e.raw.type) || '').toLowerCase();
    if (img) return link || img;
    if (kind === 'project') return link;
    return '';
  }
  function combinedLiveEntries(live, useFeed) {
    live = live || {};
    var out = [], seen = {};
    function pushEntry(e) { if (!e || !e.key || seen[e.key]) return; seen[e.key] = true; out.push(e); }
    var TAG_EN = { '图库': 'Gallery', '推荐引擎': 'Recommendation Engine', '运营工具': 'Ops Tools', '项目更新': 'Project Update', '社区': 'Community', '消息': 'Message', '动态': 'Update', '能力上新': 'New Capability', '发布': 'Release' };
    var AUTHOR_EN = { '站长': 'the site owner', 'Z-Studio 运营': 'Z-Studio Ops', '自动化运营': 'Automation', 'Z-Studio 维护者': 'Z-Studio Maintainer' };
    function pickTag(it) { var t = pickField(it, 'tag'); if (LANG === 'en' && TAG_EN[t]) return TAG_EN[t]; return t || liveKindLabel(it.type); }
    function pickAuthor(it) { var a = pickField(it, 'author'); if (LANG === 'en' && AUTHOR_EN[a]) return AUTHOR_EN[a]; return a || 'Z-Studio'; }
    function pickRole(it) { var r = pickField(it, 'role'); if (LANG === 'en' && AUTHOR_EN[r]) return AUTHOR_EN[r]; return r || ''; }
    (live.community || []).forEach(function (c) {
      var text = pickField(c, 'text') || pickField(c, 'title');
      if (!text) return;
      pushEntry({ key: c.id || ('c-' + text.slice(0, 30)), type: 'community', tag: pickTag(c), cats: itemCategories(c), author: pickAuthor(c), role: pickRole(c), time: c.time || '', text: text, link: liveEntryLink(c.link), image: '', id: c.id, raw: c });
    });
    var feedGroups = (useFeed && Array.isArray(live.feed)) ? live.feed : null;
    (feedGroups || live.items || []).forEach(function (it) {
      var isGroup = !!feedGroups;
      var text = isGroup ? (it.latest_summary || it.latest_title || '') : liveSummaryText(it);
      if (!text) return;
      var title = isGroup ? (it.latest_title || '') : pickField(it, 'title');
      var time = isGroup ? it.latest_time : it.time;
      var id = isGroup ? it.latest_id : it.id;
      var tag = isGroup ? (it.tag || it.repo || '') : pickTag(it);
      var type = isGroup ? (it.latest_type || 'update') : (it.type || 'message');
      pushEntry({
        key: isGroup ? ('g-' + it.key) : (id || ('i-' + text.slice(0, 30))),
        type: type, tag: tag, cats: itemCategories(it), author: 'Z-Studio', role: '',
        time: time || '', title: title, text: text,
        link: liveEntryLink(it.link), image: it.image || '', id: id, raw: it
      });
    });
    out.sort(function (a, b) { var ta = parseDate(a.time), tb = parseDate(b.time); return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0); });
    return out;
  }
  function renderTicker(live) {
    var tracks = document.querySelectorAll('[data-live-ticker]');
    if (!tracks.length) return;
    var entries = combinedLiveEntries(live, true).slice(0, 10);
    if (!entries.length) return;
    tracks.forEach(function (track) {
      track.innerHTML = '';
      var row = el('div', 'live-ticker-row');
      entries.forEach(function (e) {
        var item = el('span', 'live-ticker-item');
        item.appendChild(el('b', '', (e.author && e.type === 'community' ? e.author + ' · ' : '') + e.tag));
        var tickerHref = liveEntryAction(e);
        var tickerText = (e.title ? e.title : '') + (e.title && e.text && e.text !== e.title ? ' — ' : '') + e.text;
        var a = el(tickerHref ? 'a' : 'span', '', tickerText);
        if (tickerHref) a.href = safeUrl(tickerHref);
        item.appendChild(a);
        row.appendChild(item);
      });
      track.appendChild(row);
      var clone = row.cloneNode(true);
      clone.setAttribute('aria-hidden', 'true');
      track.appendChild(clone);
    });
  }
  function liveFeedCard(e) {
    var href = liveEntryAction(e);
    var art = el('article', 'live-pushed-card' + (href ? ' has-link' : ''));
    if (e.image) {
      var aImg = el(href ? 'a' : 'span', 'live-pushed-thumb');
      if (href) aImg.href = safeUrl(href);
      var img = el('img'); img.src = gallerySrc(e.image); img.alt = e.title || e.text || ''; img.loading = 'lazy'; img.decoding = 'async';
      aImg.appendChild(img); art.appendChild(aImg);
    }
    var body = el('div', 'live-pushed-body');
    var meta = el('div', 'live-pushed-meta');
    meta.appendChild(el('span', 'live-tag', liveKindLabel(e.type)));
    if (e.cats && e.cats.length) {
      e.cats.forEach(function (c) { meta.appendChild(el('span', 'live-push-tag', categoryLabel(c))); });
    } else if (e.tag && e.tag !== liveKindLabel(e.type)) {
      meta.appendChild(el('span', 'live-push-tag', e.tag));
    }
    meta.appendChild(el('span', 'live-push-time', timeAgo(e.time)));
    body.appendChild(meta);
    if (e.title) body.appendChild(el('h3', '', e.title));
    var text = e.text || '';
    if (text && text !== e.title) body.appendChild(el('p', '', text));
    var foot = el('div', 'live-pushed-foot');
    foot.appendChild(el('span', '', (e.author || 'Z-Studio') + (e.role ? ' · ' + e.role : '')));
    if (href) { var a = el('a', '', T('查看 →', 'Open →')); a.href = safeUrl(href); foot.appendChild(a); }
    body.appendChild(foot);
    art.appendChild(body);
    return art;
  }
  function renderLiveFeed(live) {
    var box = document.querySelector('[data-live-feed]');
    if (!box) return;
    var entries = combinedLiveEntries(live, true).filter(function (e) { return e.type !== 'community' || e.raw; }).slice(0, 6);
    if (!entries.length) return;
    box.innerHTML = '';
    entries.forEach(function (e) { box.appendChild(liveFeedCard(e)); });
  }
  function renderCommunityStream(live) {
    var box = document.querySelector('[data-community-stream]');
    if (!box) return;
    var entries = combinedLiveEntries(live);
    var summary = document.querySelector('[data-community-summary]');
    var updated = document.querySelector('[data-community-updated]');
    if (updated) updated.textContent = (live && live.updatedAt) ? String(live.updatedAt).replace('T', ' ').replace(/\.\d+Z?$/, '') : '—';
    if (summary) summary.textContent = entries.length ? T('共 ' + entries.length + ' 条动态 · 实时内容流', entries.length + ' live items · real-time stream') : T('暂无社区动态', 'No community updates yet');
    box.innerHTML = '';
    if (!entries.length) {
      var emptyBox = el('div', 'live-empty');
      emptyBox.appendChild(el('span', 'rec-loading-dot'));
      emptyBox.appendChild(document.createTextNode(T('暂无社区动态。运营工具推送后会立即出现在这里。', 'No community updates yet. Pushed items will appear here immediately.')));
      box.appendChild(emptyBox);
      return;
    }
    entries.forEach(function (e) {
      var row = el('article', 'community-item' + (e.type === 'community' ? ' community-post' : '') + (e.image ? ' has-image' : ''));
      var avatar = el('div', 'community-avatar', (e.author || e.tag || 'Z').slice(0, 1).toUpperCase());
      row.appendChild(avatar);
      var main = el('div', 'community-body');
      var meta = el('div', 'community-meta');
      meta.appendChild(el('b', '', e.author || 'Z-Studio'));
      if (e.role) meta.appendChild(el('span', 'community-role', e.role));
      meta.appendChild(el('span', 'live-tag', e.tag || liveKindLabel(e.type)));
      meta.appendChild(el('time', 'community-time', timeAgo(e.time)));
      main.appendChild(meta);
      if (e.title) main.appendChild(el('h3', '', e.title));
      if (e.text) main.appendChild(el('p', '', e.text));
      var rowHref = liveEntryAction(e);
      if (e.image) {
        var imgA = el(rowHref ? 'a' : 'span', 'community-image');
        if (rowHref) imgA.href = safeUrl(rowHref);
        var ci = el('img'); ci.src = gallerySrc(e.image); ci.alt = e.title || e.text || ''; ci.loading = 'lazy';
        imgA.appendChild(ci); main.appendChild(imgA);
      }
      if (rowHref) {
        var a = el('a', 'community-link', T('查看详情 →', 'View details →')); a.href = safeUrl(rowHref); main.appendChild(a);
      }
      row.appendChild(main);
      box.appendChild(row);
    });
  }
  var liveSurfaceSig = '';
  function applyLiveSurface(live, force) {
    // 30 秒轮询：没有新内容时不重画，避免清空重建导致滚动位置/点击目标丢失
    var sig = '';
    try {
      sig = (live.items || []).slice(0, 30).map(function (x) {
        return [x.id, x.time, x.title, x.summary, x.text, x.link, x.image, (x.categories || []).join(',')].join('|');
      }).join('\n') + '##' + (live.community || []).slice(0, 12).map(function (x) {
        return [x.id, x.time, x.text, (x.categories || []).join(',')].join('|');
      }).join('\n');
    } catch (e) { sig = ''; }
    if (!force && sig && sig === liveSurfaceSig) return;
    liveSurfaceSig = sig;
    renderTicker(live); renderLiveFeed(live); renderCommunityStream(live);
  }
  function refreshLiveSurface(force) {
    var hasLiveUi = document.querySelector('[data-live-ticker], [data-live-feed], [data-community-stream]');
    if (!hasLiveUi) return;
    fetch('/api/site/live.json', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
      .then(function (live) {
        if (!live || live.ok === false) throw new Error('no live');
        applyLiveSurface(live, force);
      })
      .catch(function () {
        loadBundle().then(function (b) {
          var live = b.live || { items: [], community: [] };
          applyLiveSurface(live, force);
        }).catch(function () {});
      });
  }

  /* ======================================================================
     Z-Series computing credit and social share / referral loop (Z.Share)
     ====================================================================== */
  function isSharePanelOpen() {
    var panel = document.getElementById('zshare-panel');
    return !!(panel && !panel.hidden);
  }
  function closeSharePanel() {
    var panel = document.getElementById('zshare-panel');
    var fab = document.querySelector('[data-zshare-toggle]');
    if (panel) panel.hidden = true;
    if (fab) fab.setAttribute('aria-expanded', 'false');
  }
  function openSharePanel() {
    var panel = document.getElementById('zshare-panel');
    var fab = document.querySelector('[data-zshare-toggle]');
    if (!panel) return;
    if (visitorPanelOpen) {
      visitorPanelOpen = false;
      var vp = document.getElementById('zvis-panel');
      var vfab = document.querySelector('[data-zvis-toggle]');
      if (vp) vp.hidden = true;
      if (vfab) vfab.setAttribute('aria-expanded', 'false');
    }
    panel.hidden = false;
    if (fab) fab.setAttribute('aria-expanded', 'true');
    updateShareStats();
    updateShareContextBar();
    loadShareFriends();
  }
  function visitorShareRef() {
    var id = (visitorState && visitorState.id) ? String(visitorState.id) : '';
    return /^v_[a-f0-9]{24}$/.test(id) ? id : '';
  }
  function sharePageUrl() {
    var ref = visitorShareRef();
    try {
      var u = new URL(window.location.href);
      u.searchParams.delete('ref');
      u.hash = '';
      if (ref) u.searchParams.set('ref', ref);
      return u.toString();
    } catch (e) {
      var origin = window.location.origin || (window.location.protocol + '//' + window.location.host);
      return origin + window.location.pathname + (ref ? '?ref=' + encodeURIComponent(ref) : '');
    }
  }
  var shareOverride = null;
  function setShareContext(ctx) {
    if (!ctx || typeof ctx !== 'object') { shareOverride = null; return; }
    shareOverride = {
      title: ctx.title ? String(ctx.title) : '',
      text: ctx.text ? String(ctx.text) : '',
      url: ctx.url ? String(ctx.url) : ''
    };
  }
  function sharePageTitle() {
    if (shareOverride && shareOverride.title) return String(shareOverride.title);
    var title = (document.title || 'Z-Studio').replace(/\s+/g, ' ').trim();
    return title || 'Z-Studio';
  }
  function sharePageText() {
    if (shareOverride && shareOverride.text) return String(shareOverride.text);
    var md = document.querySelector('meta[name="description"]');
    if (md && md.getAttribute('content')) return String(md.getAttribute('content')).replace(/\s+/g, ' ').trim().slice(0, 180);
    return T('Z-Studio｜把复杂的软件能力，变成可交付的方案。真实能力、真实截图，Z 系推荐引擎按你的兴趣推荐。', 'Z-Studio — real software capabilities, real screenshots, recommended by the Z.Learn.Recommend engine.');
  }
  function withShareRef(raw) {
    if (!raw) return '';
    var ref = visitorShareRef();
    try {
      var u = new URL(String(raw), window.location.href);
      u.searchParams.delete('ref');
      if (ref) u.searchParams.set('ref', ref);
      return u.toString();
    } catch (e) { return String(raw); }
  }
  function sharePageUrl() {
    var ref = visitorShareRef();
    try {
      var u = new URL(window.location.href);
      u.searchParams.delete('ref');
      u.hash = '';
      if (ref) u.searchParams.set('ref', ref);
      return u.toString();
    } catch (e) {
      var origin = window.location.origin || (window.location.protocol + '//' + window.location.host);
      return origin + window.location.pathname + (ref ? '?ref=' + encodeURIComponent(ref) : '');
    }
  }
  function shareTargetUrl() {
    if (shareOverride && shareOverride.url) return withShareRef(shareOverride.url);
    return sharePageUrl();
  }
  function buildSharePayload(ctx) {
    var title = ctx && ctx.title ? String(ctx.title) : sharePageTitle();
    var text = ctx && ctx.text ? String(ctx.text) : sharePageText();
    var url = (ctx && ctx.url) ? withShareRef(ctx.url) : shareTargetUrl();
    var lines = [];
    if (title) lines.push(title);
    if (text && text !== title) lines.push(text);
    if (url) lines.push(url);
    return lines.join('\n');
  }
  function legacyCopyText(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }
  function copyTextValue(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopyText(text); });
    }
    return Promise.resolve(legacyCopyText(text));
  }
  function copyPayload(ctx) {
    var payload = buildSharePayload(ctx || null);
    return copyTextValue(payload).then(function (ok) {
      if (ok === false) legacyCopyText(payload);
      return payload;
    });
  }
  var shareToastTimer = null;
  function shareToast(msg) {
    var t = document.querySelector('[data-zshare-toast]');
    if (!t) {
      t = el('div', 'zshare-toast');
      t.setAttribute('data-zshare-toast', '1');
      t.setAttribute('data-no-i18n', '1');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(shareToastTimer);
    shareToastTimer = setTimeout(function () { t.classList.remove('on'); }, 2800);
  }

  /* ---------- 分享面板：按知识画像推荐同行，直接站内发送 ---------- */
  var shareFriendsState = { user: null, csrf: '', friends: [], requests: { incoming: [], outgoing: [] }, rec: [], me: null };
  var shareFriendsLoading = false;
  var SHARE_PERSONAS = {
    explorer: { zh: '技术探索者', en: 'Explorer' },
    developer: { zh: '独立开发者', en: 'Developer' },
    industry: { zh: '工业负责人', en: 'Industry' },
    creator: { zh: '内容创作者', en: 'Creator' },
    researcher: { zh: 'AI 研究者', en: 'Researcher' }
  };
  function sharePersonaLabel(p) {
    var m = SHARE_PERSONAS[p] || SHARE_PERSONAS.explorer;
    return T(m.zh, m.en);
  }
  function shareGetSession() {
    if (window.ZUser && window.ZUser.state && window.ZUser.state.loaded) {
      return Promise.resolve({ user: window.ZUser.state.user || null, csrf: window.ZUser.state.csrf || '' });
    }
    return fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { return { user: (d && d.user) || null, csrf: (d && d.csrf) || '' }; })
      .catch(function () { return { user: null, csrf: '' }; });
  }
  function shareApi(method, path, body) {
    return shareGetSession().then(function (s) {
      var opt = { method: method, credentials: 'same-origin', headers: {} };
      if (body != null) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
      if (s.csrf && method !== 'GET') opt.headers['X-CSRF-Token'] = s.csrf;
      return fetch(path, opt).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (data) {
          return { ok: r.ok && data && data.ok !== false, status: r.status, data: data || {} };
        });
      }).catch(function () { return { ok: false, status: 0, data: {} }; });
    });
  }
  function shareLoginPrompt() {
    if (window.ZUser && window.ZUser.open) { window.ZUser.open('login'); return; }
    window.location.href = absPath('im.html');
  }
  function shareSendTo(u, btn) {
    var payload = buildSharePayload();
    var clientId = 'zshare_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    if (btn) btn.disabled = true;
    shareApi('POST', '/api/im/messages', { to: Number(u.id), body: payload, clientId: clientId }).then(function (r) {
      if (!r.ok) {
        if (btn) btn.disabled = false;
        shareToast((r.data && r.data.error) || T('发送失败，请先登录后再试', 'Send failed. Please sign in and retry.'));
        return;
      }
      if (btn) { btn.textContent = T('已发送 ✓', 'Sent ✓'); btn.classList.add('is-sent'); btn.disabled = true; }
      shareToast(T('已把当前内容发送给 ' + (u.displayName || u.username), 'Sent to ' + (u.displayName || u.username)));
    });
  }
  function shareAcceptAndSend(u, btn) {
    if (btn) btn.disabled = true;
    shareApi('POST', '/api/im/friends/respond', { userId: Number(u.id), accept: true }).then(function (r) {
      if (!r.ok) {
        if (btn) btn.disabled = false;
        shareToast((r.data && r.data.error) || T('操作失败，请稍后再试', 'Something went wrong. Please try again.'));
        return;
      }
      u.relation = 'friends';
      renderShareFriends({});
      shareSendTo(u, null);
    });
  }
  function shareRequestFriend(u, btn) {
    if (btn) btn.disabled = true;
    shareApi('POST', '/api/im/friends/request', { userId: Number(u.id) }).then(function (r) {
      if (!r.ok) {
        if (btn) btn.disabled = false;
        shareToast((r.data && r.data.error) || T('操作失败，请稍后再试', 'Something went wrong. Please try again.'));
        return;
      }
      if (r.data && r.data.status === 'accepted') {
        u.relation = 'friends';
        shareToast(T('你们已成为好友，可以发送了。', 'You are now friends.'));
      } else {
        u.relation = 'outgoing';
        shareToast(T('好友请求已发送，对方通过后即可发送。', 'Friend request sent.'));
      }
      renderShareFriends({});
    });
  }
  function renderShareFriends(opts) {
    var box = document.querySelector('[data-zshare-friends]');
    if (!box) return;
    opts = opts || {};
    box.innerHTML = '';
    box.appendChild(el('div', 'zshare-friends-head', T('推荐同行 · 直接发给好友', 'Peers · send directly')));
    if (opts.loading && !shareFriendsState.friends.length && !shareFriendsState.rec.length) {
      box.appendChild(el('div', 'zshare-friends-tip', T('正在按知识画像推荐同行…', 'Finding peers by knowledge profile…')));
      return;
    }
    if (!shareFriendsState.user) {
      var tip = el('div', 'zshare-friends-tip', T('登录后可按知识画像推荐同行，并把当前内容直接发给好友。', 'Sign in to match peers by knowledge profile and send this content directly.'));
      box.appendChild(tip);
      var loginBtn = el('button', 'zshare-friend-btn primary', T('登录', 'Sign in'));
      loginBtn.type = 'button';
      loginBtn.addEventListener('click', shareLoginPrompt);
      box.appendChild(loginBtn);
      return;
    }
    var seen = {};
    var rows = [];
    (shareFriendsState.rec || []).forEach(function (u) {
      if (!u || seen[u.id]) return;
      seen[u.id] = 1;
      rows.push({ u: u, relation: u.relation || 'none', isFriend: u.relation === 'friends' });
    });
    (shareFriendsState.friends || []).forEach(function (f) {
      if (!f || seen[f.id]) return;
      seen[f.id] = 1;
      rows.push({ u: f, relation: 'friends', isFriend: true });
    });
    if (!rows.length) {
      box.appendChild(el('div', 'zshare-friends-tip', T('暂时没有可推荐的同行。邀请朋友注册后，这里会按知识画像推荐并可直接发送。', 'No peers yet. Invite friends and they will show up here by knowledge profile.')));
      return;
    }
    rows.slice(0, 10).forEach(function (item) {
      var u = item.u;
      var isFriend = item.isFriend || item.relation === 'friends';
      var row = el('div', 'zshare-friend-row');
      var ava = el('span', 'zshare-ava', String((u.displayName || u.username || '?')).trim().slice(0, 1).toUpperCase());
      ava.style.backgroundColor = u.color || '#176b56';
      row.appendChild(ava);
      var info = el('div', 'zshare-friend-info');
      info.appendChild(el('strong', '', u.displayName || u.username));
      var sub = '@' + u.username;
      if (isFriend) sub += ' · ' + T('好友', 'friend');
      else if (u.persona && u.persona_set !== false) sub += ' · ' + sharePersonaLabel(u.persona);
      if (u.reason === 'same_persona') sub += ' · ' + T('同画像', 'same profile');
      else if (u.reason === 'related_persona') sub += ' · ' + T('画像相近', 'close profile');
      info.appendChild(el('span', '', sub));
      row.appendChild(info);
      var btn;
      if (isFriend) {
        btn = el('button', 'zshare-friend-btn primary', T('发送', 'Send'));
        btn.type = 'button';
        btn.addEventListener('click', function () { shareSendTo(u, btn); });
      } else if (item.relation === 'incoming') {
        btn = el('button', 'zshare-friend-btn primary', T('通过并发送', 'Accept & send'));
        btn.type = 'button';
        btn.addEventListener('click', function () { shareAcceptAndSend(u, btn); });
      } else if (item.relation === 'outgoing') {
        btn = el('button', 'zshare-friend-btn', T('已申请', 'Sent'));
        btn.type = 'button'; btn.disabled = true;
      } else {
        btn = el('button', 'zshare-friend-btn', T('加好友', 'Add'));
        btn.type = 'button';
        btn.addEventListener('click', function () { shareRequestFriend(u, btn); });
      }
      row.appendChild(btn);
      box.appendChild(row);
    });
  }
  function loadShareFriends() {
    if (shareFriendsLoading) return;
    shareFriendsLoading = true;
    renderShareFriends({ loading: true });
    shareGetSession().then(function (s) {
      shareFriendsState.user = s.user;
      shareFriendsState.csrf = s.csrf;
      if (!s.user) {
        shareFriendsState.friends = []; shareFriendsState.rec = [];
        shareFriendsLoading = false;
        renderShareFriends({});
        return;
      }
      return Promise.all([
        shareApi('GET', '/api/im/bootstrap'),
        shareApi('GET', '/api/im/recommend?limit=6&_=' + Date.now())
      ]).then(function (res) {
        if (res[0] && res[0].ok) {
          shareFriendsState.friends = res[0].data.friends || [];
          shareFriendsState.requests = res[0].data.requests || { incoming: [], outgoing: [] };
        }
        if (res[1] && res[1].ok) {
          shareFriendsState.rec = res[1].data.items || [];
          shareFriendsState.me = res[1].data.me || null;
        }
        shareFriendsLoading = false;
        renderShareFriends({});
      });
    }).catch(function () {
      shareFriendsLoading = false;
      renderShareFriends({});
    });
  }
  function updateShareContextBar() {
    var bar = document.querySelector('[data-zshare-context]');
    if (!bar) return;
    var has = !!(shareOverride && (shareOverride.title || shareOverride.url));
    bar.hidden = !has;
    if (!has) { bar.innerHTML = ''; return; }
    bar.innerHTML = '';
    bar.appendChild(el('span', 'zshare-context-text', T('当前分享：', 'Sharing: ') + (shareOverride.title || shareOverride.url)));
    var reset = el('button', 'zshare-context-reset', T('改回本页', 'Whole page'));
    reset.type = 'button';
    reset.addEventListener('click', function () { shareOverride = null; updateShareContextBar(); updateShareStats(); });
    bar.appendChild(reset);
  }

  /* ---------- 全站信息条目：一键“分享给同行”复制文案+链接 ---------- */
  var SHARE_ITEM_SELECTOR = 'article.hub-card, article.gallery-card, article.cap-card, article.rec-card, article.solution-block, article.thread-row, article.post, article.timeline-item, article.community-item, .hub-feed-item, .hub-child-card, .dist-dir-card, .dist-module-card, .dist-repo-card, .dist-shot-card';
  function shareClean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  function shareText(host, sel) { var n = host.querySelector(sel); return n ? shareClean(n.textContent) : ''; }
  function shareAbs(raw) {
    if (!raw) return '';
    try { return new URL(raw, window.location.href).toString(); } catch (e) { return String(raw); }
  }
  function shareItemInfo(host) {
    var title = '', text = '', url = '', kind = '内容';
    var cls = host.classList || { contains: function () { return false; } };
    if (cls.contains('hub-card')) {
      kind = '项目';
      title = shareText(host, '.hub-card-body h3') || shareText(host, 'h3');
      text = shareText(host, '.hub-card-summary') || shareText(host, '.hub-card-reason');
      var go = host.querySelector('.hub-card-go');
      url = shareAbs(host.getAttribute('data-card-href') || (go && go.getAttribute('href')) || '');
    } else if (cls.contains('gallery-card')) {
      kind = '截图';
      var gb = host.querySelector('.gallery-meta b');
      title = (gb && (gb.getAttribute('title') || shareClean(gb.textContent))) || '';
      text = shareText(host, '.gallery-meta small');
      var ga = host.querySelector('a.gallery-item[href]') || host.querySelector('a[href]');
      url = shareAbs(ga && ga.getAttribute('href'));
    } else if (cls.contains('cap-card')) {
      kind = '能力';
      title = shareText(host, '.cap-body h3') || shareText(host, 'h3');
      text = shareText(host, '.cap-body p');
      var ca = host.querySelector('.cap-body h3 a[href]') || host.querySelector('a[href]');
      url = shareAbs(ca && ca.getAttribute('href'));
    } else if (cls.contains('rec-card')) {
      kind = '推荐';
      title = shareText(host, '.rec-body h3') || shareText(host, 'h3');
      text = shareText(host, '.rec-body p');
      var ra = host.querySelector('.rec-body h3 a[href]') || host.querySelector('a.rec-thumb[href]') || host.querySelector('a[href]');
      url = shareAbs(ra && ra.getAttribute('href'));
    } else if (cls.contains('solution-block')) {
      kind = '方案';
      title = shareText(host, 'h2');
      text = shareText(host, '.sol-tagline') || shareText(host, '.sol-desc');
      if (host.id) url = window.location.href.split('#')[0] + '#' + host.id;
    } else if (cls.contains('thread-row')) {
      kind = '帖子';
      var ta = host.querySelector('a.thread-title[href]') || host.querySelector('a[href]');
      title = shareClean(ta ? ta.textContent : shareText(host, '.thread-title'));
      text = shareText(host, '.thread-meta').slice(0, 120);
      url = shareAbs(ta && ta.getAttribute('href'));
    } else if (cls.contains('post')) {
      kind = '回帖';
      var th = document.querySelector('.thread-title, .thread-head h1, .post-title');
      title = shareClean(th ? th.textContent : '') || shareClean((document.title || '').split(/[-｜|]/)[0]) || T('论坛帖子', 'Forum post');
      text = shareText(host, '.post-body').slice(0, 140);
      if (host.id) url = window.location.href.split('#')[0] + '#' + host.id;
    } else if (cls.contains('timeline-item')) {
      kind = '动态';
      title = shareText(host, '.timeline-main h3') || shareText(host, 'h3');
      text = shareText(host, '.timeline-main p');
      var la = host.querySelector('.timeline-main a[href]');
      url = shareAbs(la && la.getAttribute('href')) || window.location.href;
    } else if (cls.contains('hub-feed-item')) {
      kind = '动态';
      var fa = host.querySelector('.hub-feed-title a[href]');
      title = shareClean(fa ? fa.textContent : shareText(host, '.hub-feed-title'));
      text = shareText(host, '.hub-feed-summary');
      url = shareAbs(fa && fa.getAttribute('href')) || window.location.href;
    } else if (cls.contains('community-item')) {
      kind = '社区';
      title = shareText(host, 'h3') || T('社区动态', 'Community update');
      text = shareText(host, '.community-body p');
      var cma = host.querySelector('.community-link[href]') || host.querySelector('.community-image[href]') || host.querySelector('a[href]');
      url = shareAbs(cma && cma.getAttribute('href')) || window.location.href;
    } else if (cls.contains('hub-child-card')) {
      kind = '主题';
      title = shareText(host, 'h3');
      text = shareText(host, 'p');
      var hca = host.querySelector('a[href]');
      url = shareAbs(hca && hca.getAttribute('href'));
    } else {
      title = shareText(host, 'h2, h3, h4') || '';
      text = shareText(host, 'p');
      var xa = host.querySelector('a[href]');
      url = shareAbs(xa && xa.getAttribute('href'));
    }
    title = title.slice(0, 120);
    text = text.slice(0, 180);
    if (!url) url = window.location.href;
    if (!title) return null;
    return { title: '【Z-Studio · ' + kind + '】' + title, text: text, url: url, kind: kind };
  }
  function shareBtnHost(host) {
    var cls = host.classList || { contains: function () { return false; } };
    if (cls.contains('hub-card')) return host.querySelector('.hub-card-foot') || host;
    if (cls.contains('gallery-card')) return host.querySelector('.gallery-meta') || host;
    if (cls.contains('cap-card')) return host.querySelector('.cap-foot') || host;
    if (cls.contains('rec-card')) return host.querySelector('.rec-body') || host;
    if (cls.contains('solution-block')) return host.querySelector('.sol-dist-row') || host;
    if (cls.contains('thread-row')) return host.querySelector('.thread-row-main') || host;
    if (cls.contains('post')) return host.querySelector('.post-head') || host;
    if (cls.contains('timeline-item')) return host.querySelector('.timeline-main') || host;
    if (cls.contains('community-item')) return host.querySelector('.community-body') || host;
    if (cls.contains('hub-feed-item')) return host.querySelector('.hub-feed-main') || host;
    return host;
  }
  function shareTimelineRow(wrap) {
    var kids = wrap.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].classList && kids[i].classList.contains('zshare-timeline-actions')) return kids[i];
    }
    var row = el('div', 'zshare-timeline-actions');
    var link = null;
    for (var j = 0; j < kids.length; j++) {
      if (kids[j].tagName === 'A' && kids[j].getAttribute('href')) { link = kids[j]; break; }
    }
    if (link) { wrap.insertBefore(row, link); row.appendChild(link); }
    else wrap.appendChild(row);
    return row;
  }
  function shareFeedFoot(wrap) {
    var foot = wrap.querySelector('.hub-feed-foot');
    if (foot) return foot;
    foot = el('div', 'hub-feed-foot');
    var meta = wrap.querySelector('.hub-feed-meta');
    if (meta) { wrap.insertBefore(foot, meta); foot.appendChild(meta); }
    else wrap.appendChild(foot);
    return foot;
  }
  function injectShareButton(host) {
    var info = shareItemInfo(host);
    if (!info) return;
    var wrap = shareBtnHost(host);
    var btn = el('button', 'zshare-item-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', T('分享给同行：一键复制文案和链接', 'Share with peers: copy text and link'));
    var ico = el('span', 'zshare-item-ico', '↗');
    var lab = el('span', 'zshare-item-label', T('分享给同行', 'Share'));
    btn.appendChild(ico);
    btn.appendChild(lab);
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      var info2 = shareItemInfo(host);
      if (!info2) return;
      setShareContext({ title: info2.title, text: info2.text, url: info2.url });
      updateShareContextBar();
      copyPayload({ title: info2.title, text: info2.text, url: info2.url }).then(function () {
        btn.classList.add('is-copied');
        lab.textContent = T('已复制 ✓', 'Copied ✓');
        setTimeout(function () {
          btn.classList.remove('is-copied');
          lab.textContent = T('分享给同行', 'Share');
        }, 2000);
        shareToast(T('已复制分享文案（含链接），可直接粘贴给同行', 'Share text with link copied — paste it anywhere'));
      });
    });
    var hostCls = host.classList || { contains: function () { return false; } };
    if (hostCls.contains('timeline-item')) shareTimelineRow(wrap).appendChild(btn);
    else if (hostCls.contains('hub-feed-item')) shareFeedFoot(wrap).appendChild(btn);
    else wrap.appendChild(btn);
  }
  function enhanceShareTargets() {
    var nodes = document.querySelectorAll(SHARE_ITEM_SELECTOR);
    for (var i = 0; i < nodes.length; i++) {
      var host = nodes[i];
      if (host.getAttribute('data-zshare-item') === '1') continue;
      if (host.closest && host.closest('[data-zshare-root]')) continue;
      host.setAttribute('data-zshare-item', '1');
      injectShareButton(host);
    }
  }

  // Public helpers used by the one-click distribution page and buttons.
  window.ZShare = {
    pageUrl: sharePageUrl,
    targetUrl: shareTargetUrl,
    visitorRef: visitorShareRef,
    copy: copyTextValue,
    payload: buildSharePayload,
    copyPayload: copyPayload,
    setContext: setShareContext
  };
  function updateShareStats() {
    var box = document.querySelector('[data-zshare-stat]');
    if (!box) return;
    var n = visitorState && visitorState.referrals ? Number(visitorState.referrals) : 0;
    box.textContent = n > 0
      ? T('你已带来 ' + n + ' 位新朋友，Z 系推荐会继续按他们的兴趣服务。', 'You have brought ' + n + ' new friend' + (n === 1 ? '' : 's') + ' — Z-Series recommendations will serve their interests.')
      : T('让需要的人，直接找到他要的东西。分享链接会带上你的匿名推荐码。', 'Help the right people find what they need. Share links carry your anonymous referral code.');
  }
  function initShareEnhancements() {
    enhanceShareTargets();
    if (window.MutationObserver) {
      var mo = new MutationObserver(function () {
        clearTimeout(mo._tm);
        mo._tm = setTimeout(enhanceShareTargets, 160);
      });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    setTimeout(enhanceShareTargets, 900);
    setTimeout(enhanceShareTargets, 2200);
  }

  /* ======================================================================
     Contact the site owner — floating message panel + direct contact channels
     ====================================================================== */
  var CONTACT_EMAIL = 'contact@example.com';
  function decodeContactEmail() {
    return CONTACT_EMAIL;
  }
  function fillContactEmailNodes() {
    var val = decodeContactEmail();
    Array.prototype.forEach.call(document.querySelectorAll('[data-zcontact-email]'), function (node) {
      if (node.textContent !== val) node.textContent = val;
    });
  }
  function isContactPanelOpen() {
    var panel = document.getElementById('zcontact-panel');
    return !!(panel && !panel.hidden);
  }
  function closeContactPanel() {
    var panel = document.getElementById('zcontact-panel');
    var fab = document.querySelector('[data-zcontact-toggle]');
    if (panel) panel.hidden = true;
    if (fab) fab.setAttribute('aria-expanded', 'false');
  }
  function openContactPanel() {
    var panel = document.getElementById('zcontact-panel');
    var fab = document.querySelector('[data-zcontact-toggle]');
    if (!panel) return;
    if (visitorPanelOpen) {
      visitorPanelOpen = false;
      var vp = document.getElementById('zvis-panel');
      var vfab = document.querySelector('[data-zvis-toggle]');
      if (vp) vp.hidden = true;
      if (vfab) vfab.setAttribute('aria-expanded', 'false');
    }
    panel.hidden = false;
    if (fab) fab.setAttribute('aria-expanded', 'true');
    fillContactEmailNodes();
    if (window.matchMedia && window.matchMedia('(min-width: 721px)').matches) {
      var ta = panel.querySelector('[data-zcontact-message]');
      if (ta) { try { ta.focus(); } catch (e) {} }
    }
  }
  function contactCopyValue(text, btn, okZh, okEn) {
    copyTextValue(text).then(function (ok) {
      if (ok === false) legacyCopyText(text);
      if (btn) {
        var old = btn.getAttribute('data-label') || btn.textContent;
        btn.setAttribute('data-label', old);
        btn.textContent = T('已复制 ✓', 'Copied ✓');
        btn.classList.add('is-copied');
        setTimeout(function () { btn.textContent = old; btn.classList.remove('is-copied'); }, 1800);
      }
      shareToast(T(okZh, okEn));
    });
  }
  function contactShowStatus(type, text) {
    var box = document.querySelector('[data-zcontact-status]');
    if (!box) return;
    box.className = 'zcontact-status ' + (type === 'ok' ? 'is-ok' : 'is-error');
    box.textContent = text;
  }
  function initContactUI() {
    fillContactEmailNodes();
    if (!document.querySelector('[data-zcontact-root]')) {
      var root = el('div', 'zcontact-root');
      root.setAttribute('data-zcontact-root', '1');
      root.setAttribute('data-no-i18n', '1');
      var fab = el('button', 'zcontact-fab');
      fab.type = 'button';
      fab.setAttribute('data-zcontact-toggle', '1');
      fab.setAttribute('aria-expanded', 'false');
      fab.setAttribute('aria-controls', 'zcontact-panel');
      fab.appendChild(el('span', 'zcontact-fab-ico', '\u2709'));
      var fabText = el('span', 'zcontact-fab-text');
      fabText.appendChild(el('span', '', T('联系站长', 'Contact the site owner')));
      fabText.appendChild(el('span', 'zcontact-fab-hint', T('（不一定会马上回复）', ' (may not reply right away)')));
      fab.appendChild(fabText);
      var dock = el('div', 'zcontact-dock');
      dock.appendChild(fab);
      var dockNote = el('div', 'zcontact-dock-note');
      dockNote.appendChild(el('b', '', T('本网站由无人自动化系统运营', 'This site is run by an autonomous unmanned system')));
      dockNote.appendChild(el('span', '', T('站长是缔造者 · 重大决策 / 合作再找他', 'the site owner is the creator · major decisions / partnerships')));
      dock.appendChild(dockNote);
      root.appendChild(dock);

      var panel = el('aside', 'zcontact-panel');
      panel.id = 'zcontact-panel';
      panel.hidden = true;
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-labelledby', 'zcontact-title');
      var head = el('div', 'zcontact-head');
      var headMain = el('div', 'zcontact-head-main');
      var titleEl = el('strong', 'zcontact-title');
      titleEl.id = 'zcontact-title';
      titleEl.appendChild(el('span', '', T('联系站长', 'Contact the site owner')));
      titleEl.appendChild(el('span', 'zcontact-title-hint', T('（不一定会马上回复）', ' (may not reply right away)')));
      headMain.appendChild(titleEl);
      headMain.appendChild(el('span', 'zcontact-sub', T('本网站由无人自动化系统运营，站长是缔造者；合作、重大决策、方向性建议再找他。', 'This site runs on an autonomous unmanned system. the site owner is the creator — reach him for partnerships, major decisions and directional suggestions.')));
      head.appendChild(headMain);
      var closeBtn = el('button', 'zcontact-close', '\u00d7');
      closeBtn.type = 'button';
      closeBtn.setAttribute('data-zcontact-close', '1');
      closeBtn.setAttribute('aria-label', T('关闭', 'Close'));
      head.appendChild(closeBtn);
      panel.appendChild(head);

      var mech = el('div', 'zcontact-mech');
      mech.appendChild(el('b', '', T('留言机制：', 'How it works: ')));
      mech.appendChild(el('span', '', T('站长不会主动逐条翻看这里。你提交后，后台无人 AI 会整理并给站长发站内消息；站长用手机看到后再决定是否处理。具体时间说不准，不一定会马上回复。', "the site owner does not actively read this inbox. After you submit, the site's autonomous AI organizes the message and sends him an in-site notification; he reads it on his phone and decides whether to follow up. Timing varies — you may not get an immediate reply.")));
      panel.appendChild(mech);

      var form = el('form', 'zcontact-form');
      form.setAttribute('data-zcontact-form', '1');
      form.setAttribute('novalidate', '1');
      var ta = el('textarea', '');
      ta.setAttribute('data-zcontact-message', '1');
      ta.setAttribute('maxlength', '5000');
      ta.setAttribute('placeholder', T('长话短说：说清来意 + 关键信息 + 希望站长怎么处理（建议 300 字以内）', 'Keep it short: your purpose + key details + what you hope the site owner can do (about 300 characters recommended)'));
      ta.setAttribute('aria-label', T('留言内容', 'Message'));
      form.appendChild(ta);
      form.appendChild(el('div', 'zcontact-hint', T('请长话短说，信息越具体越好；不用客套。', 'Please keep it short and specific — no formalities needed.')));
      var emailInput = el('input', '');
      emailInput.type = 'email';
      emailInput.setAttribute('data-zcontact-email-input', '1');
      emailInput.setAttribute('maxlength', '120');
      emailInput.setAttribute('autocomplete', 'email');
      emailInput.setAttribute('placeholder', T('邮箱（选填；站长决定回复时用）', 'Email (optional; if the site owner decides to reply)'));
      emailInput.setAttribute('aria-label', T('你的邮箱（选填）', 'Your email (optional)'));
      form.appendChild(emailInput);
      var hp = el('input', 'zcontact-hp');
      hp.type = 'text';
      hp.setAttribute('data-zcontact-website', '1');
      hp.setAttribute('tabindex', '-1');
      hp.setAttribute('autocomplete', 'off');
      hp.setAttribute('aria-hidden', 'true');
      form.appendChild(hp);
      var actions = el('div', 'zcontact-actions');
      var submitBtn = el('button', 'zcontact-submit', T('发送留言', 'Send message'));
      submitBtn.type = 'submit';
      submitBtn.setAttribute('data-zcontact-submit', '1');
      actions.appendChild(submitBtn);
      actions.appendChild(el('span', 'zcontact-tip', T('请长话短说 · 后台 AI 整理后通知站长', 'Keep it short · the site AI notifies the site owner')));
      form.appendChild(actions);
      var statusBox = el('div', 'zcontact-status');
      statusBox.setAttribute('data-zcontact-status', '1');
      statusBox.setAttribute('role', 'status');
      statusBox.setAttribute('aria-live', 'polite');
      form.appendChild(statusBox);
      panel.appendChild(form);

      var direct = el('div', 'zcontact-direct');
      direct.appendChild(el('div', 'zcontact-direct-title', T('直接联系站长（任选）', 'Direct contact (pick one)')));
      var mailRow = el('div', 'zcontact-row');
      mailRow.appendChild(el('span', 'zcontact-label', 'Email'));
      var mailVal = el('span', 'zcontact-val zcontact-email');
      mailVal.setAttribute('data-zcontact-email', '1');
      mailRow.appendChild(mailVal);
      var mailCopy = el('button', 'zcontact-mini', T('复制', 'Copy'));
      mailCopy.type = 'button';
      mailCopy.setAttribute('data-zcontact-copy-email', '1');
      mailRow.appendChild(mailCopy);
      var mailTo = el('button', 'zcontact-mini', T('写邮件', 'Write'));
      mailTo.type = 'button';
      mailTo.setAttribute('data-zcontact-mailto', '1');
      mailRow.appendChild(mailTo);
      direct.appendChild(mailRow);
      direct.appendChild(el('div', 'zcontact-alt', T('站长的微信 / 电话不公开：可在留言里留下你的微信 / 电话，方便站长决定回复时联系你。', "the site owner's WeChat / phone are not published: leave your WeChat / phone in the message so the site owner can reach you if they decide to reply.")));
      panel.appendChild(direct);
      root.appendChild(panel);
      document.body.appendChild(root);
      fillContactEmailNodes();

      fab.addEventListener('click', function () {
        if (isContactPanelOpen()) closeContactPanel(); else openContactPanel();
      });
      closeBtn.addEventListener('click', closeContactPanel);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var message = String(ta.value || '').trim();
        var email = String(emailInput.value || '').trim();
        var trap = String(hp.value || '').trim();
        if (message.length < 2) {
          contactShowStatus('error', T('请填写留言内容（至少 2 个字）。', 'Please write your message (at least 2 characters).'));
          try { ta.focus(); } catch (e) {}
          return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          contactShowStatus('error', T('邮箱格式不正确，请检查后再试。', 'Please enter a valid email address.'));
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = T('发送中…', 'Sending…');
        contactShowStatus('ok', T('正在发送…', 'Sending…'));
        fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            name: '网站访客',
            email: email,
            subject: T('联系站长 · 网站留言', 'Contact the site owner · Website message'),
            message: message,
            website: trap
          })
        }).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            return { status: res.status, data: data };
          });
        }).then(function (r) {
          submitBtn.disabled = false;
          submitBtn.textContent = T('发送留言', 'Send message');
          var d = r.data || {};
          if (r.status === 200 && d.ok) {
            var replyHint = email
              ? T('如站长决定回复，会通过你留下的邮箱联系你。', 'If the site owner decides to reply, he will contact you at the email you left.')
              : T('如需回复，请在留言里留下联系方式。', 'For a reply, leave your contact details in the message.');
            var okText = T(
              '留言已收到（编号 #' + (d.id || '-') + '）。后台无人 AI 会整理并给站长发站内消息；站长不会主动逐条翻看，也不一定会马上回复。',
              'Message received (#' + (d.id || '-') + '). The site AI will organize it and notify the site owner in-site; he does not actively read every message and may not reply right away.'
            ) + replyHint;
            contactShowStatus('ok', okText);
            shareToast(T('留言已提交，后台 AI 将通知站长', 'Message submitted — the site AI will notify the site owner'));
            ta.value = '';
            emailInput.value = '';
          } else if (r.status === 429 || d.error === 'rate_limited') {
            contactShowStatus('error', T('留言过于频繁，请稍后再试。', 'Too many messages. Please try again later.'));
          } else {
            contactShowStatus('error', (d.message ? String(d.message) + ' ' : '') + T('发送失败，请稍后重试。', 'Failed to send. Please try again later.'));
          }
        }).catch(function () {
          submitBtn.disabled = false;
          submitBtn.textContent = T('发送留言', 'Send message');
          contactShowStatus('error', T('网络异常，发送失败，请稍后重试。', 'Network error. Please try again later.'));
        });
      });
    }

    document.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;
      var openTrigger = target.closest('[data-zcontact-open]');
      if (openTrigger) {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        openContactPanel();
        return;
      }
      var mailCopyBtn = target.closest('[data-zcontact-copy-email]');
      if (mailCopyBtn) {
        ev.preventDefault();
        contactCopyValue(decodeContactEmail(), mailCopyBtn, '已复制站长邮箱', "Copied the site owner's email");
        return;
      }
      var mailToBtn = target.closest('[data-zcontact-mailto]');
      if (mailToBtn) {
        ev.preventDefault();
        window.location.href = 'mailto:' + decodeContactEmail();
        return;
      }
      var rootEl = document.querySelector('[data-zcontact-root]');
      if (rootEl && isContactPanelOpen() && !rootEl.contains(target)) {
        closeContactPanel();
      }
    });
    document.addEventListener('keydown', function (ev) {
      if ((ev.key === 'Escape' || ev.keyCode === 27) && isContactPanelOpen()) closeContactPanel();
    });
  }
  function initDistFooterLink() {
    if (document.querySelector('[data-dist-footer-link]')) return;
    var anchors = document.querySelectorAll('.footer-col a[href$="solutions.html"]');
    if (!anchors || !anchors.length) return;
    var link = el('a', '', T('一键分发目录', 'One-click distribution'));
    link.href = absPath('dist.html');
    link.setAttribute('data-dist-footer-link', '1');
    var first = anchors[0];
    first.parentNode.insertBefore(link, first.nextSibling);
  }
  function initPoweredCredit() {
    var footerWrap = document.querySelector('.site-footer .wrap');
    if (footerWrap && !footerWrap.querySelector('.zpowered-note')) {
      var note = el('div', 'zpowered-note');
      note.setAttribute('data-z-powered', 'footer');
      note.setAttribute('data-no-i18n', '1');
      note.appendChild(el('span', 'zpowered-mark', 'Z'));
      var copy = el('div', 'zpowered-copy');
      copy.appendChild(el('strong', '', T('全站计算由 Z 系驱动', 'All computations on this site are powered by the Z-Series')));
      copy.appendChild(el('span', '', T('推荐引擎 Z.Learn.Recommend、检索与排序、知识画像、图库配图选择与社交传播算法，均由 Z 系自研算法在本站提供，不依赖第三方推荐或广告算法。', 'Recommendations (Z.Learn.Recommend), retrieval & ranking, knowledge profiles, screenshot selection and social propagation are all Z-Series in-house algorithms — no third-party recommendation or ad algorithms.')));
      note.appendChild(copy);
      var link = el('a', 'zpowered-link', T('了解 Z 系技术体系 →', 'Explore the Z-Series stack →'));
      link.href = absPath('platform.html');
      note.appendChild(link);
      var bottom = footerWrap.querySelector('.footer-bottom');
      footerWrap.insertBefore(note, bottom || null);
    }
    var heroMetrics = document.querySelector('.hero-metrics');
    if (heroMetrics && heroMetrics.parentNode && !document.querySelector('.hero-zpowered')) {
      var line = el('div', 'hero-zpowered');
      line.setAttribute('data-z-powered', 'hero');
      line.setAttribute('data-no-i18n', '1');
      line.appendChild(el('span', 'hero-zpowered-dot'));
      line.appendChild(el('span', '', T('全站计算由 Z 系提供 · 推荐引擎 / 检索排序 / 知识画像 / 配图选择 / 社交传播', 'All site computation is powered by the Z-Series · recommendation engine / search & ranking / knowledge profiles / image selection / social propagation')));
      heroMetrics.parentNode.insertBefore(line, heroMetrics);
    }
  }

  /* ======================================================================
     Init
     ====================================================================== */
  /* Resolve static-site domain placeholders (host / origin) at runtime so the
     same HTML works on any domain without server-side placeholder rewriting. */
  function resolveSitePlaceholders() {
    var host = window.location.host || '';
    var origin = window.location.origin || ((window.location.protocol || 'https:') + '//' + host);
    var tokenPrefix = '__' + 'SITE_';
    var reHostToken = new RegExp('__' + 'SITE_HOST__', 'g');
    var reOriginToken = new RegExp('__' + 'SITE_ORIGIN__', 'g');
    function fix(str) {
      return str.indexOf(tokenPrefix) === -1 ? str : str.replace(reHostToken, host).replace(reOriginToken, origin);
    }
    if (document.body) {
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          var p = node.parentNode;
          if (!p || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'NOSCRIPT') return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (node) {
        var v = node.nodeValue || '';
        if (v.indexOf(tokenPrefix) !== -1) node.nodeValue = fix(v);
      });
    }
    Array.prototype.forEach.call(document.querySelectorAll('[href],[src],[content],[title],[aria-label],[alt],[placeholder]'), function (el) {
      ['href', 'src', 'content', 'title', 'aria-label', 'alt', 'placeholder'].forEach(function (attr) {
        var v = el.getAttribute(attr);
        if (v && v.indexOf(tokenPrefix) !== -1) el.setAttribute(attr, fix(v));
      });
    });
  }
  function startSite() {
    applyStaticI18n();
    applyDataI18n();
    resolveSitePlaceholders();
    var pageContentStarted = false;
    function startPageContent() {
      if (pageContentStarted) return;
      pageContentStarted = true;
      loadContent().then(function (c) {
        applyPageOverrides(c);
        applySolutionsContent(c);
        applyDataI18n();
        resolveSitePlaceholders();
      });
    }
    if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(startPageContent, 0);
    else document.addEventListener('DOMContentLoaded', startPageContent);
    renderPersonaBars();
    initVisitorUI();
    initVisitorTracking();
    initShareEnhancements();
    initContactUI();
    // Non-catalog recommendation blocks load now; catalog rec is triggered by applyCatalog().
    Array.prototype.forEach.call(document.querySelectorAll('[data-recommend]'), function (box) {
      if (box.getAttribute('data-mode') === 'catalog') return;
      fetchRecommend(box);
    });
    initGallery();
    refreshLiveSurface(true);
    Array.prototype.forEach.call(document.querySelectorAll('[data-community-refresh], [data-live-refresh]'), function (btn) {
      btn.addEventListener('click', function () { refreshLiveSurface(true); });
    });
    if (document.querySelector('[data-live-ticker], [data-live-feed], [data-community-stream]')) {
      setInterval(function () { refreshLiveSurface(false); }, 30000);
    }
  }
  // 先读取 Cookie 对应的访客身份/知识画像，再按同一画像渲染全站推荐位
  bootstrapVisitor().then(startSite, startSite);
})();

/* ==========================================================================
   Global header search (2026-12-27): project directory + forum + notices + updates
   ========================================================================== */
(function () {
  'use strict';
  var form = document.querySelector('[data-global-search]');
  if (!form) return;
  var input = form.querySelector('[data-global-search-input]');
  var panel = form.querySelector('[data-global-search-panel]');
  var toggle = form.querySelector('[data-global-search-toggle]');
  if (!input || !panel) return;
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function isEn() { return (document.documentElement.getAttribute('data-lang') || 'zh') === 'en'; }
  function L(zh, en) { return isEn() ? en : zh; }
  function resolveUrl(u) {
    u = String(u || '').trim();
    if (!u) return '';
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(u)) u = u.replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i, '/');
    if (/^(https?:)?\/\//i.test(u)) return u;
    if (/^[a-z0-9]+\.html([?#].*)?$/i.test(u) || /^(assets|forum)\//i.test(u)) return '/' + u;
    return u.charAt(0) === '/' ? u : '/' + u;
  }
  var KIND = {
    project: ['项目', 'Project'], demo: ['Demo', 'Demo'], capability: ['能力', 'Capability'], module: ['模块', 'Module'], solution: ['方案', 'Solution'],
    forum: ['论坛', 'Forum'], community: ['社区', 'Community'], announcement: ['通知', 'Notice'], update: ['更新', 'Update'], live: ['动态', 'Live'], image: ['图片', 'Image'], message: ['推送', 'Push'], release: ['发布', 'Release'], feed: ['动态', 'Feed']
  };
  function kindOf(k) { k = String(k || ''); return (KIND[k] || [k || '内容', k || 'Item'])[isEn() ? 1 : 0]; }
  function groupOf(k) {
    k = String(k || '');
    if (k === 'project' || k === 'demo' || k === 'capability' || k === 'module' || k === 'solution') return 0;
    if (k === 'forum' || k === 'community') return 1;
    if (k === 'announcement' || k === 'update' || k === 'live' || k === 'image' || k === 'message' || k === 'release' || k === 'feed') return 2;
    return 3;
  }
  var GROUP_NAMES = [
    ['项目与目录', 'Projects & directory'],
    ['论坛与社区', 'Forum & community'],
    ['通知与动态', 'Notices & updates'],
    ['其他内容', 'Other']
  ];
  function applyPh() {
    var ph = isEn() ? input.getAttribute('data-ph-en') : input.getAttribute('data-ph-zh');
    if (ph) input.placeholder = ph;
    var go = form.querySelector('.header-search-go');
    if (go) go.textContent = L('搜索', 'Search');
    input.setAttribute('aria-label', L('全站搜索：项目、论坛、通知', 'Site-wide search: projects, forum, notices'));
    if (toggle) toggle.setAttribute('aria-label', L('打开全站搜索', 'Open site-wide search'));
  }
  applyPh();
  var langBtn = document.querySelector('[data-lang-toggle]');
  if (langBtn) langBtn.addEventListener('click', function () { setTimeout(applyPh, 80); });

  var timer = null, seq = 0, open = false;
  function show() { panel.hidden = false; open = true; }
  function hide() { panel.hidden = true; open = false; }
  function renderLoading(q) {
    panel.innerHTML = '<div class="hs-state">' + esc(L('正在搜索「' + q + '」…', 'Searching “' + q + '”…')) + '</div>';
    show();
  }
  function renderResult(q, res) {
    var items = (res && res.items) || [];
    var total = res && res.total != null ? res.total : items.length;
    var h = '<div class="hs-head"><span>' + esc(L('搜索「' + q + '」', 'Search “' + q + '”')) + '</span><b>' + esc(L('共 ' + total + ' 条', total + ' matches')) + '</b></div>';
    if (!items.length) {
      h += '<div class="hs-state">' + esc(L('没有找到匹配内容。可以换个更短的关键词，或去全站搜索页查看全部结果。', 'No matches. Try a shorter keyword or open full-site search.')) + '</div>';
    } else {
      var buckets = [[], [], [], []];
      var seen = {};
      items.slice(0, 24).forEach(function (it) {
        var id = String(it.id || it.url || it.title || '');
        if (seen[id]) return; seen[id] = 1;
        buckets[groupOf(it.kind || it.source_type)].push(it);
      });
      var shown = 0;
      buckets.forEach(function (list, gi) {
        if (!list.length || shown >= 12) return;
        h += '<div class="hs-group-title">' + esc(L(GROUP_NAMES[gi][0], GROUP_NAMES[gi][1])) + '</div>';
        list.forEach(function (it) {
          if (shown >= 12) return;
          shown++;
          var url = resolveUrl(it.url || '');
          if (!url) return;
          var title = isEn() ? (it.title_en || it.title || '') : (it.title || it.title_en || '');
          var sub = isEn() ? (it.summary_en || it.summary || '') : (it.summary || it.summary_en || '');
          var img = it.image ? resolveUrl(it.image) : '';
          var icon = img ? '<img src="' + esc(img) + '" alt="" loading="lazy">' : esc(String(kindOf(it.kind)).slice(0, 1));
          h += '<a class="hs-item" href="' + esc(url) + '"><span class="hs-item-ico">' + icon + '</span><span class="hs-item-main"><b>' + esc(title) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span><span class="hs-item-kind">' + esc(kindOf(it.kind || it.source_type)) + '</span></a>';
        });
      });
    }
    h += '<div class="hs-foot"><a href="/search.html?q=' + encodeURIComponent(q) + '">' + esc(L('查看全部站内结果 →', 'Full-site results →')) + '</a><a href="/forum/search?q=' + encodeURIComponent(q) + '">' + esc(L('论坛内搜索', 'Search forum')) + '</a><a href="/topics.html">' + esc(L('浏览项目目录', 'Project directory')) + '</a></div>';
    panel.innerHTML = h;
    show();
  }
  function queryNow(q) {
    var my = ++seq;
    renderLoading(q);
    fetch('/api/discover/search?limit=24&diverse=0&q=' + encodeURIComponent(q), { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (res) { if (my === seq && open) renderResult(q, res); })
      .catch(function () { if (my === seq && open) panel.innerHTML = '<div class="hs-state">' + esc(L('搜索暂时不可用，请直接打开全站搜索页。', 'Search is temporarily unavailable; open the full-site search page.')) + '</div>'; });
  }
  input.addEventListener('input', function () {
    var q = String(input.value || '').trim();
    clearTimeout(timer);
    if (!q) { seq++; hide(); return; }
    timer = setTimeout(function () { if (String(input.value || '').trim() === q) queryNow(q); }, 170);
  });
  input.addEventListener('focus', function () { if (String(input.value || '').trim()) show(); });
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { hide(); input.blur(); }
  });
  form.addEventListener('submit', function () { hide(); });
  document.addEventListener('click', function (ev) {
    if (!form.contains(ev.target)) { hide(); form.classList.remove('is-open'); }
  });
  if (toggle) {
    toggle.addEventListener('click', function (ev) {
      ev.stopPropagation();
      form.classList.toggle('is-open');
      if (form.classList.contains('is-open')) { input.focus(); if (String(input.value || '').trim()) show(); }
      else hide();
    });
  }
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && open) { hide(); form.classList.remove('is-open'); }
  });
})();

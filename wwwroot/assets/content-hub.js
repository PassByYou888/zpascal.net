/* ==========================================================================
   content-hub.js — 全站内容图谱前端：
   - 内容地图 topics.html（8 L1 / 23 L2 / 48 L3，三级浏览 + 推荐 + 动态 + 引导）
   - 全站 NLP 搜索 search.html（意图识别、类型筛选、同义词扩展、加载更多）
   - 现有页面挂载：滚动动态归档 [data-hub-feed]、主题条 [data-hub-topics-strip]
   - 全站统一卡片、图片灯箱（放大/下载/上一张下一张）、复制链接、Toast
   ========================================================================== */
(function () {
  'use strict';

  var STATE_URL = null;
  var KIND_LABELS = {
    capability: ['能力', 'Capability'],
    module: ['模块 / 库', 'Module / Library'],
    solution: ['行业方案', 'Solution'],
    project: ['开源项目', 'Project'],
    demo: ['可运行 Demo', 'Runnable Demo'],
    image: ['真实截图', 'Screenshot'],
    update: ['更新动态', 'Update'],
    live: ['站内动态', 'Live'],
    community: ['社区动态', 'Community'],
    forum: ['论坛', 'Forum'],
    announcement: ['通知公告', 'Notice'],
    feed: ['动态', 'Feed']
  };

  function isEn() {
    return (document.documentElement.getAttribute('data-lang') || 'zh') === 'en';
  }
  function L(zh, en) {
    if (!isEn()) return zh;
    var d = window.ZSTUDIO_EN || {};
    var v = d[zh];
    if (en) return en;
    return (typeof v === 'string' && v && v !== zh) ? v : zh;
  }
  function dictEn(zh) {
    var d = window.ZSTUDIO_EN || {};
    var v = d[String(zh == null ? '' : zh).trim()];
    return (typeof v === 'string' && v && v !== zh) ? v : '';
  }
  var ROOT = (function () {
    try {
      var sc = document.querySelector('script[src*="content-hub.js"]');
      if (!sc) return '';
      var m = String(sc.getAttribute('src') || '').match(/^(.*?)assets\/content-hub\.js/);
      return m ? m[1] : '';
    } catch (e) { return ''; }
  })();
  function siteUrl(u) {
    u = String(u == null ? '' : u).trim();
    if (!u) return '';
    if (/^(https?:|\/\/|\/|#|mailto:|tel:|news:|data:|javascript:)/i.test(u)) return u;
    if (ROOT && u.indexOf(ROOT) === 0) return u;
    return ROOT + u;
  }
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    if (!s) return '';
    if (/^javascript:/i.test(s) || /^data:/i.test(s)) return '';
    if (/^(https?:\/\/|\/(?!\/)|[A-Za-z0-9_.#?=&%+\-\/]+$)/.test(s)) return s;
    return '';
  }
  function absUrl(u) {
    var s = siteUrl(safeUrl(u) || '#');
    try { return new URL(s, location.href).href; } catch (e) { return s; }
  }
  // 只指向首页的 url 不能当"相关入口"：点了只会回到首页，不算有用的链接。
  function isHomeHref(u) {
    var s = String(u == null ? '' : u).trim();
    if (!s) return true;
    s = s.replace(/^https?:\/\/(?:www\.)?zpascal\.net(?=\/|$)/i, '').replace(/^\/+/, '');
    if (s === '' || s === '#' || s.charAt(0) === '#') return true;
    return /^(?:index\.html)?(?:[?#].*)?$/i.test(s);
  }
  function kindLabel(kind) {
    var k = KIND_LABELS[kind] || [kind, kind];
    return isEn() ? k[1] : k[0];
  }
  function formatDate(v) {
    if (!v) return '';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v).slice(0, 10);
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function fmtNum(n) {
    var v = Number(n) || 0;
    try { return v.toLocaleString(isEn() ? 'en-US' : 'zh-CN'); } catch (e) { return String(v); }
  }
  function cleanText(s) {
    var _h = (typeof location !== 'undefined' && location.host) || '';
    var _o = (typeof location !== 'undefined' && location.origin) || '';
    return String(s == null ? '' : s).split('__SITE' + '_HOST__').join(_h).split('__SITE' + '_URL__').join(_o).split('__SITE' + '_ORIGIN__').join(_o);
  }
  function truncate(s, n) {
    s = cleanText(s).replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var toastEl = null, toastTimer = null;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'hub-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }

  function api(path, params) {
    var q = '';
    if (params) {
      var parts = [];
      Object.keys(params).forEach(function (k) {
        var v = params[k];
        if (v === undefined || v === null || v === '') return;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
      });
      if (parts.length) q = (path.indexOf('?') >= 0 ? '&' : '?') + parts.join('&');
    }
    return fetch(path + q, { headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + (t ? ': ' + t.slice(0, 120) : '')); });
        return r.json();
      });
  }

  function copyText(text) {
    if (window.ZShare && window.ZShare.copy) return window.ZShare.copy(text);
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) return navigator.clipboard.writeText(text);
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Promise.resolve(ok);
    } catch (e) { return Promise.resolve(false); }
  }
  function withRef(u) {
    var url = absUrl(u);
    try {
      var x = new URL(url);
      var ref = window.ZShare && window.ZShare.visitorRef ? window.ZShare.visitorRef() : '';
      if (ref && x.hostname === location.hostname && !x.searchParams.get('ref')) x.searchParams.set('ref', ref);
      return x.href;
    } catch (e) { return url; }
  }
  function copyCardLink(u, label) {
    var url = withRef(u);
    copyText(url).then(function (ok) {
      if (ok === false) toast(L('复制失败，请手动复制地址栏链接', 'Copy failed — please copy the address bar URL'));
      else toast(L('链接已复制：' + truncate(url, 72), 'Link copied: ' + truncate(url, 72)));
    });
  }

  /* ---------------------------------------------------------------- Header shortcuts */
  function initHeaderLinks() {
    var tools = qs('.header-tools');
    if (!tools || qs('.hub-head-search')) return;
    var search = document.createElement('a');
    search.className = 'hub-head-link hub-head-search';
    search.href = siteUrl('search.html');
    search.setAttribute('aria-label', L('全站搜索', 'Search the whole site'));
    search.title = L('全站搜索', 'Search the whole site');
    search.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
    var map = document.createElement('a');
    map.className = 'hub-head-link hub-head-map';
    map.href = siteUrl('topics.html');
    map.setAttribute('aria-label', L('内容地图', 'Content map'));
    map.title = L('内容地图', 'Content map');
    map.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/></svg>';
    tools.insertBefore(search, tools.firstChild);
    tools.insertBefore(map, search);
  }

  /* ---------------------------------------------------------------- Lightbox */
  var lb = { items: [], index: 0, el: null };
  function ensureLightbox() {
    if (lb.el) return lb.el;
    var d = document.createElement('div');
    d.id = 'hub-lightbox';
    d.className = 'hub-lightbox';
    d.hidden = true;
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-label', L('查看大图', 'Image viewer'));
    d.innerHTML = '<div class="hub-lb-inner">' +
      '<div class="hub-lb-top"><div><div class="hub-lb-title" data-lb-title></div><div class="hub-lb-sub" data-lb-sub></div></div>' +
      '<button type="button" class="hub-lb-close" data-lb-close aria-label="' + esc(L('关闭', 'Close')) + '">×</button></div>' +
      '<div class="hub-lb-stage"><button type="button" class="hub-lb-nav hub-lb-prev" data-lb-prev aria-label="' + esc(L('上一张', 'Previous')) + '">‹</button>' +
      '<img data-lb-img alt=""><button type="button" class="hub-lb-nav hub-lb-next" data-lb-next aria-label="' + esc(L('下一张', 'Next')) + '">›</button></div>' +
      '<div class="hub-lb-bar"><a data-lb-open target="_blank" rel="noopener">' + esc(L('打开原图', 'Open original')) + '</a>' +
      '<a data-lb-download download>' + esc(L('下载图片', 'Download image')) + '</a>' +
      '<a data-lb-detail target="_blank" rel="noopener" hidden>' + esc(L('查看详情', 'View details')) + '</a>' +
      '<span class="hub-lb-count" data-lb-count></span></div></div>';
    document.body.appendChild(d);
    d.addEventListener('click', function (ev) {
      if (ev.target === d || ev.target.closest('[data-lb-close]')) closeLightbox();
      else if (ev.target.closest('[data-lb-prev]')) stepLightbox(-1);
      else if (ev.target.closest('[data-lb-next]')) stepLightbox(1);
    });
    lb.el = d;
    return d;
  }
  function zoomList(trigger) {
    var all = qsa('[data-hub-zoom]').filter(function (el) { return el.offsetParent !== null && el.getAttribute('data-full'); });
    if (trigger && all.indexOf(trigger) < 0) all.unshift(trigger);
    return all;
  }
  function openLightbox(trigger) {
    if (!trigger) return;
    ensureLightbox();
    lb.items = zoomList(trigger);
    lb.index = Math.max(0, lb.items.indexOf(trigger));
    lb.el.hidden = false;
    document.body.style.overflow = 'hidden';
    renderLightbox();
  }
  function closeLightbox() {
    if (!lb.el) return;
    lb.el.hidden = true;
    document.body.style.overflow = '';
    var img = qs('[data-lb-img]', lb.el);
    if (img) img.removeAttribute('src');
  }
  function stepLightbox(delta) {
    if (!lb.items.length) return;
    lb.index = (lb.index + delta + lb.items.length) % lb.items.length;
    renderLightbox();
  }
  function renderLightbox() {
    var el = lb.items[lb.index];
    if (!el || !lb.el) return;
    var full = el.getAttribute('data-full') || '';
    var title = el.getAttribute('data-title') || el.getAttribute('alt') || '';
    var sub = el.getAttribute('data-sub') || '';
    var detail = el.getAttribute('data-detail') || '';
    var source = el.getAttribute('data-source') || '';
    var img = qs('[data-lb-img]', lb.el);
    img.src = full;
    img.alt = title;
    qs('[data-lb-title]', lb.el).textContent = title;
    qs('[data-lb-sub]', lb.el).textContent = sub;
    var open = qs('[data-lb-open]', lb.el);
    open.href = full;
    var dl = qs('[data-lb-download]', lb.el);
    dl.href = full;
    var fname = full.split('/').pop().split('?')[0] || 'zstudio-screenshot.jpg';
    dl.setAttribute('download', fname);
    var dt = qs('[data-lb-detail]', lb.el);
    var target = source || detail;
    if (target && target !== '#') {
      dt.hidden = false;
      dt.href = target;
      dt.textContent = source ? L('打开仓库 / 来源', 'Open repository / source') : L('查看详情', 'View details');
    } else dt.hidden = true;
    var prev = qs('[data-lb-prev]', lb.el), next = qs('[data-lb-next]', lb.el);
    var multi = lb.items.length > 1;
    prev.hidden = !multi; next.hidden = !multi;
    qs('[data-lb-count]', lb.el).textContent = multi ? (lb.index + 1) + ' / ' + lb.items.length : '';
  }
  document.addEventListener('keydown', function (ev) {
    if (!lb.el || lb.el.hidden) return;
    if (ev.key === 'Escape') closeLightbox();
    else if (ev.key === 'ArrowLeft') stepLightbox(-1);
    else if (ev.key === 'ArrowRight') stepLightbox(1);
  });

  /* Global click delegation for zoom / copy */
  document.addEventListener('click', function (ev) {
    var z = ev.target.closest && ev.target.closest('[data-hub-zoom]');
    var zb = z && ev.target.closest('a,button');
    if (z && (!zb || zb === z)) { ev.preventDefault(); openLightbox(z); return; }
    var c = ev.target.closest && ev.target.closest('[data-hub-copy]');
    if (c) { ev.preventDefault(); copyCardLink(c.getAttribute('data-hub-copy')); return; }
    var jump = ev.target.closest && ev.target.closest('.hub-card.is-clickable[data-card-href]');
    if (jump) {
      if (ev.target.closest('a,button,input,select,textarea,label,[role="button"]')) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || (typeof ev.button === 'number' && ev.button !== 0)) return;
      var dest = jump.getAttribute('data-card-href');
      if (dest && dest !== '#') { window.location.href = dest; return; }
    }
    var card = ev.target.closest && ev.target.closest('.hub-card');
    if (card && window.ZShare && window.ZShare.setContext) {
      var link = card.querySelector('h3 a[href]') || card.querySelector('.hub-card-go[href]') || card.querySelector('a[href]');
      var h3 = card.querySelector('h3');
      var cardUrl = card.getAttribute('data-card-href') || (link && link.href) || location.href;
      if (h3) window.ZShare.setContext({ title: h3.textContent.trim(), text: truncate((card.querySelector('.hub-card-summary') || {}).textContent || '', 140), url: cardUrl });
      else if (link) window.ZShare.setContext({ title: link.href, text: '', url: cardUrl });
    }
  });
  document.addEventListener('keydown', function (ev) {
    var z = ev.target.closest && ev.target.closest('[data-hub-zoom]');
    if (z && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openLightbox(z); return; }
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    var jc = ev.target.closest && ev.target.closest('.hub-card.is-clickable[data-card-href]');
    if (!jc || ev.target !== jc) return;
    var jdest = jc.getAttribute('data-card-href');
    if (!jdest || jdest === '#') return;
    ev.preventDefault();
    window.location.href = jdest;
  });

  /* ---------------------------------------------------------------- Cards / feed */
  function pickTitle(it) {
    if (isEn()) return it.title_en || dictEn(it.title || it.title_zh || '') || it.title || it.title_zh || '';
    return it.title || it.title_en || '';
  }
  function pickSummary(it, limit) {
    var s = isEn() ? (it.summary_en || dictEn(it.summary || '') || it.summary || '') : (it.summary || it.summary_en || '');
    return truncate(s, limit || 190);
  }
  function pathNames(it) {
    var l3 = isEn() ? (it.l3_name_en || dictEn(it.l3_name || '') || it.l3_name || it.l3) : (it.l3_name || it.l3);
    var l2 = isEn() ? (it.l2_name_en || dictEn(it.l2_name || '') || it.l2_name || it.l2) : (it.l2_name || it.l2);
    var l1 = isEn() ? (it.l1_name_en || dictEn(it.l1_name || '') || it.l1_name || it.l1) : (it.l1_name || it.l1);
    return { l1: l1 || '', l2: l2 || '', l3: l3 || '' };
  }
  function topicUrl(it) {
    return siteUrl('topics.html?path=' + encodeURIComponent([it.l1, it.l2, it.l3].join('|')));
  }
  function renderCard(it) {
    var kind = it.kind || 'live';
    var title = pickTitle(it);
    var summary = pickSummary(it, 200);
    var names = pathNames(it);
    var href = siteUrl(safeUrl(it.url) || '#');
    var img = siteUrl(safeUrl(it.thumb || it.image || ''));
    var full = siteUrl(safeUrl(it.image || it.thumb || ''));
    var hasMedia = !!(img && full);
    var isImage = kind === 'image';
    var detailHref = (href && href !== '#') ? href : '';
    var github = safeUrl(it.github || (/^https?:\/\//.test(it.repo || '') ? it.repo : ''));
    var gitee = safeUrl(it.gitee || '');
    var reason = it.reason ? (isEn() ? (it.reason.en || it.reason.zh) : (it.reason.zh || it.reason.en)) : '';
    var tags = [];
    (it.keywords || []).slice(0, 3).forEach(function (k) { if (k && String(k).length <= 18) tags.push(String(k)); });
    if (!tags.length && it.badges) it.badges.slice(0, 2).forEach(function (b) { if (b) tags.push(String(b)); });
    var source = github || '';
    var h = '<article class="hub-card' + (hasMedia ? '' : ' no-media' + (detailHref ? ' is-clickable' : '')) + '" data-kind="' + esc(kind) + '" data-id="' + esc(it.id || '') + '"' + (!hasMedia && detailHref ? ' data-card-href="' + esc(detailHref) + '" tabindex="0"' : '') + '>';
    if (hasMedia) {
      h += '<div class="hub-card-media" data-hub-zoom tabindex="0" role="button" aria-label="' + esc(L('点击放大图片', 'Click to enlarge image')) + '"' +
        ' data-full="' + esc(full) + '" data-title="' + esc(title) + '" data-sub="' + esc(names.l1 + ' / ' + names.l3) + '"' +
        ' data-detail="' + esc(absUrl(href)) + '" data-source="' + esc(source ? absUrl(source) : '') + '">' +
        '<img src="' + esc(img) + '" alt="' + esc(title) + '" loading="lazy" decoding="async">' +
        '<span class="hub-zoom-hint">' + esc(L('点击放大', 'Click to zoom')) + '</span></div>';
    }
    h += '<div class="hub-card-body">';
    h += '<div class="hub-card-meta"><span class="hub-kind-badge" data-kind="' + esc(kind) + '">' + esc(kindLabel(kind)) + '</span>';
    if (names.l3 && it.l1) h += '<a class="hub-path-chip" href="' + topicUrl(it) + '">' + esc(names.l3) + '</a>';
    h += '</div>';
    h += '<h3>' + (isImage ? esc(title) : '<a href="' + esc(href) + '">' + esc(title) + '</a>') + '</h3>';
    if (summary) h += '<p class="hub-card-summary">' + esc(summary) + '</p>';
    if (reason) h += '<div class="hub-card-reason">' + esc(reason) + '</div>';
    if (tags.length) h += '<div class="hub-card-tags">' + tags.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</div>';
    h += '<div class="hub-card-foot">';
    if (isImage) {
      h += '<a class="hub-card-go" href="' + esc(full || href) + '" target="_blank" rel="noopener">' + esc(L('打开原图', 'Open image')) + ' →</a>';
    } else {
      h += '<a class="hub-card-go" href="' + esc(href) + '">' + esc(L('查看详情', 'View details')) + ' →</a>';
    }
    if (github) h += '<a class="hub-mini-link" href="' + esc(github) + '" target="_blank" rel="noopener" title="GitHub">GitHub</a>';
    if (gitee && gitee !== github) h += '<a class="hub-mini-link" href="' + esc(gitee) + '" target="_blank" rel="noopener" title="Gitee">Gitee</a>';
    h += '<button type="button" class="hub-mini-link" data-hub-copy="' + esc(isImage ? absUrl(full || href) : absUrl(href)) + '">' + esc(L('复制链接', 'Copy link')) + '</button>';
    h += '</div></div></article>';
    return h;
  }
  function cardHasMedia(it) {
    var img = siteUrl(safeUrl(it.thumb || it.image || ''));
    var full = siteUrl(safeUrl(it.image || it.thumb || ''));
    return !!(img && full);
  }
  function renderCardRows(items) {
    var out = [], noimg = [];
    function flush() {
      if (!noimg.length) return;
      for (var i = 0; i < noimg.length; i += 2) {
        out.push('<div class="hub-cards-noimg-row">' + noimg.slice(i, i + 2).map(renderCard).join('') + '</div>');
      }
      noimg = [];
    }
    (items || []).forEach(function (it) {
      if (cardHasMedia(it)) { flush(); out.push(renderCard(it)); }
      else noimg.push(it);
    });
    flush();
    return out.join('');
  }
  function renderCardGrid(items) {
    return '<div class="hub-cards">' + renderCardRows(items) + '</div>';
  }
  function feedAssetHref(p) {
    p = String(p || '').trim();
    if (!p) return '';
    if (/^(https?:|data:)/i.test(p)) return p;
    return '/' + p.replace(/^(\.\.\/|\.\/)+/, '').replace(/^\/+/, '');
  }
  function feedActionHref(e) {
    var rawUrl = String((e && (e.url || e.link)) || '').trim();
    var raw = rawUrl ? safeUrl(rawUrl) : '';
    if (raw === '#') raw = '';
    var hasImage = !!(e && e.image && String(e.image).trim());
    var isProject = String((e && (e.type || e.source_type || e.kind_group)) || '').toLowerCase() === 'project';
    if (hasImage) {
      if (raw && !isHomeHref(raw)) return siteUrl(raw);
      return siteUrl(feedAssetHref(e.image));
    }
    if (isProject && raw && !isHomeHref(raw)) return siteUrl(raw);
    return '';
  }
  function renderFeedItem(e) {
    var title = isEn() ? (e.title_en || e.title) : (e.title || e.title_en);
    var summary = isEn() ? (e.summary_en || e.summary) : (e.summary || e.summary_en);
    var names = pathNames(e);
    var href = feedActionHref(e);
    var actionable = !!href;
    var tag = isEn() ? (e.tag_en || e.tag) : (e.tag || e.tag_en);
  if (isEn() && tag && /[\u4e00-\u9fff]/.test(tag)) tag = (window.ZSTUDIO_EN || {})[tag] || tag;
    var author = isEn() ? (e.author_en || e.author) : (e.author || e.author_en);
    var h = '<div class="hub-feed-item">';
    h += '<div class="hub-feed-date">' + esc(formatDate(e.time || e.date)) + '</div>';
    h += '<div class="hub-feed-main"><div class="hub-feed-title">';
    if (tag) h += '<span class="hub-kind-badge" data-kind="' + esc(e.type || e.kind || '') + '">' + esc(tag) + '</span>';
    if (href) h += '<a href="' + esc(href) + '">' + esc(title) + '</a>';
    else h += '<span>' + esc(title) + '</span>';
    if (e.dupes) h += '<span class="hub-feed-dupe">' + esc(L('已合并 ' + e.dupes + ' 条重复推送', e.dupes + ' duplicates merged')) + '</span>';
    h += '</div>';
    if (summary) h += '<p class="hub-feed-summary">' + esc(summary) + '</p>';
    h += '<div class="hub-feed-meta">';
    if (names.l3 && e.l1) {
      var pathText = esc(names.l1) + ' / ' + esc(names.l3);
      if (actionable) h += '<a class="hub-path-chip" href="' + siteUrl('topics.html?path=' + encodeURIComponent([e.l1, e.l2, e.l3].join('|'))) + '">' + pathText + '</a>';
      else h += '<span class="hub-path-chip hub-path-static">' + pathText + '</span>';
    }
    if (author) h += '<span>' + esc(author) + '</span>';
    if (e.repo) h += '<span>' + esc(String(e.repo).replace(/^https?:\/\/[^/]+\//, '')) + '</span>';
    h += '</div></div></div>';
    return h;
  }
  function renderState(title, text, extraHtml) {
    return '<div class="hub-state"><strong>' + esc(title) + '</strong>' + esc(text || '') + (extraHtml || '') + '</div>';
  }
  function skeletonCards(n) {
    var h = '<div class="hub-skeleton-grid">';
    for (var i = 0; i < (n || 6); i++) h += '<div class="hub-skeleton"></div>';
    return h + '</div>';
  }

  /* ---------------------------------------------------------------- Topics page */
  function initTopics() {
    var page = qs('[data-hub-page="topics"]');
    if (!page) return;
    var mainEl = qs('[data-hub-main]');
    var sideEl = qs('[data-hub-side]');
    var tax = null;
    var curPath = '';
    var token = 0;

    function readPath() {
      var sp = new URLSearchParams(location.search);
      var p = sp.get('path') || '';
      if (p) return p.split('|').filter(Boolean).join('|');
      return [sp.get('l1'), sp.get('l2'), sp.get('l3')].filter(Boolean).join('|');
    }
    function updateUrlFor(pathStr) {
      if (STATE_URL !== null) return;
      try {
        var u = new URL(location.href);
        u.searchParams.delete('path'); u.searchParams.delete('l1'); u.searchParams.delete('l2'); u.searchParams.delete('l3');
        if (pathStr) u.searchParams.set('path', pathStr);
        history.pushState({ path: pathStr }, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '') + u.hash);
      } catch (e) { /* ignore */ }
    }
    function setHero(title, subtitle, crumb) {
      var h1 = qs('[data-hub-title]'); if (h1) h1.textContent = title;
      var sub = qs('[data-hub-sub]'); if (sub) sub.textContent = subtitle || '';
      var cr = qs('[data-hub-crumb]'); if (cr) cr.textContent = crumb || L('内容地图', 'Content map');
      document.title = title + ' · ' + L('内容地图', 'Content Map') + ' · Z-Studio';
    }
    function go(pathStr) {
      curPath = pathStr || '';
      updateUrlFor(curPath);
      if (!curPath) { renderOverview(); return; }
      loadTopic(curPath);
    }

    function renderSide(activePath) {
      if (!sideEl || !tax) return;
      var parts = (activePath || '').split('|');
      var activeL1 = parts[0] || '', activeL2 = parts[1] || '', activeL3 = parts[2] || '';
      var total = (tax.counts && tax.counts.items) || 0;
      var h = '<div class="hub-side-title"><b>' + esc(L('三级内容地图', '3-level content map')) + '</b><span>' + esc(L('8 域 · 23 场景 · 48 主题', '8 domains · 23 families · 48 topics')) + '</span></div>';
      h += '<a class="hub-side-all' + (!activePath ? ' active' : '') + '" href="topics.html" data-hub-topic data-path="">' + esc(L('全部内容', 'All content')) + '<span class="hub-side-count">' + fmtNum(total) + '</span></a><div class="hub-side-tree">';
      (tax.l1 || []).forEach(function (a, idx) {
        h += '<div class="hub-side-l1">';
        h += '<a href="topics.html?l1=' + encodeURIComponent(a.id) + '" data-hub-topic data-path="' + esc(a.id) + '" class="' + (activeL1 === a.id ? 'active' : '') + '">' +
          '<span class="hub-side-num">' + (idx < 9 ? '0' : '') + (idx + 1) + '</span><span class="hub-side-name">' + esc(isEn() ? a.name_en : a.name_zh) + '</span><span class="hub-side-count">' + fmtNum(a.count || 0) + '</span></a>';
        if (activeL1 === a.id) {
          h += '<div class="hub-side-l2">';
          (a.children || []).forEach(function (b) {
            h += '<a href="topics.html?l1=' + encodeURIComponent(a.id) + '&l2=' + encodeURIComponent(b.id) + '" data-hub-topic data-path="' + esc(a.id + '|' + b.id) + '" class="' + (activeL2 === b.id ? 'active' : '') + '" title="' + esc(isEn() ? b.name_en : b.name_zh) + '">' +
              '<span>' + esc(isEn() ? b.name_en : b.name_zh) + '</span><span>' + fmtNum(b.count || 0) + '</span></a>';
            if (activeL2 === b.id) {
              h += '<div class="hub-side-l3">';
              (b.children || []).forEach(function (c) {
                h += '<a href="topics.html?path=' + encodeURIComponent([a.id, b.id, c.id].join('|')) + '" data-hub-topic data-path="' + esc(a.id + '|' + b.id + '|' + c.id) + '" class="' + (activeL3 === c.id ? 'active' : '') + '">' + esc(isEn() ? c.name_en : c.name_zh) + ' <span class="hub-side-count">' + fmtNum(c.count || 0) + '</span></a>';
              });
              h += '</div>';
            }
          });
          h += '</div>';
        }
        h += '</div>';
      });
      h += '</div><div class="hub-side-foot">' + esc(L('不知道从哪开始？直接用自然语言描述你的问题：', 'Not sure where to start? Describe your problem in plain language:')) +
        ' <a href="search.html" style="color:var(--jade);font-weight:700">' + esc(L('去全站搜索 →', 'Full-site search →')) + '</a></div>';
      sideEl.innerHTML = h;
    }

    function bindTopicClicks() {
      document.addEventListener('click', function (ev) {
        var a = ev.target.closest && ev.target.closest('[data-hub-topic]');
        if (!a) return;
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button === 1) return;
        ev.preventDefault();
        var p = a.getAttribute('data-path') || '';
        if (p === curPath && p) return;
        go(p);
        var sec = qs('.hub-section');
        if (sec && window.scrollY > sec.offsetTop) window.scrollTo({ top: sec.offsetTop - 80, behavior: 'smooth' });
      });
    }

    function renderOverview() {
      var t = ++token;
      curPath = '';
      var hm = qs('.page-hero-meta'); if (hm) hm.style.display = '';
      renderSide('');
      setHero(L('内容地图', 'Content Map'), L('按“内容域 → 场景族 → 主题叶”三级查找。所有能力、方案、开源项目、真实截图、更新动态与论坛内容，都按同一套分类整理。', 'Browse by Domain → Scenario family → Leaf topic. Every capability, solution, project, screenshot, update and forum thread is organized in one taxonomy.'), L('内容地图', 'Content map'));
      mainEl.innerHTML = '<div class="hub-guide"><div class="hub-guide-kicker"><span>' + esc(L('阅读引导', 'How to read this map')) + '</span></div>' +
        '<p>' + esc(L('第一次来：先看 8 个内容域，选一个最接近你问题的方向；进入后选二级场景，再落到三级主题叶。每个主题叶都由推荐引擎按你的匿名画像排序，并附上最近动态。', 'New here? Pick one of the 8 domains closest to your problem, choose a scenario family, then land on a leaf topic. Each leaf is ranked by the recommender using your anonymous profile, with recent updates attached.')) + '</p>' +
        '<div class="hub-guide-steps-lite"><span>1 · ' + esc(L('选内容域', 'Pick a domain')) + '</span><span>2 · ' + esc(L('选场景族', 'Pick a scenario family')) + '</span><span>3 · ' + esc(L('落到主题叶', 'Land on a leaf topic')) + '</span><span>4 · ' + esc(L('看推荐与动态', 'Browse picks & updates')) + '</span></div></div>' +
        '<div class="hub-stats">' +
        '<div class="hub-stat"><b>' + (tax.counts ? tax.counts.l1 : 8) + '</b><span>' + esc(L('一级内容域', 'Top-level domains')) + '</span></div>' +
        '<div class="hub-stat"><b>' + (tax.counts ? tax.counts.l2 : 23) + '</b><span>' + esc(L('二级场景族', 'Scenario families')) + '</span></div>' +
        '<div class="hub-stat"><b>' + (tax.counts ? tax.counts.l3 : 48) + '</b><span>' + esc(L('三级主题叶', 'Leaf topics')) + '</span></div>' +
        '<div class="hub-stat"><b>' + fmtNum(tax.counts ? tax.counts.items : 0) + '</b><span>' + esc(L('已归类内容条目', 'Classified items')) + '</span></div></div>' +
        '<div><div class="hub-block-head"><div><h2>' + esc(L('先选一个内容域', 'Start with a domain')) + '</h2><p>' + esc(L('每个内容域下有 2–4 个场景族；括号内是该域内容量。', 'Each domain contains 2–4 scenario families; the number is the item count.')) + '</p></div></div>' +
        '<div class="hub-l1-grid" id="hub-l1-grid">' +
        (tax.l1 || []).map(function (a, idx) {
          var leaves = [];
          (a.children || []).forEach(function (b) { (b.children || []).forEach(function (c) { leaves.push({ c: c, b: b }); }); });
          leaves.sort(function (x, y) { return (y.c.count || 0) - (x.c.count || 0); });
          var topLeaves = leaves.slice(0, 4);
          var h = '<article class="hub-l1-card"><div class="hub-l1-top"><span class="hub-l1-idx">' + (idx < 9 ? '0' : '') + (idx + 1) + '</span><span class="hub-l1-count">' + fmtNum(a.count || 0) + ' ' + esc(L('条', 'items')) + '</span></div>' +
            '<h3>' + esc(isEn() ? a.name_en : a.name_zh) + '</h3><div class="hub-l1-en">' + esc(isEn() ? a.name_zh : (a.name_en || '')) + '</div>' +
            '<p>' + esc(isEn() ? (a.desc_en || '') : (a.desc_zh || '')) + '</p>' +
            '<div class="hub-l1-leaves">' + topLeaves.map(function (x) { return '<a href="topics.html?path=' + encodeURIComponent([a.id, x.b.id, x.c.id].join('|')) + '" data-hub-topic data-path="' + esc(a.id + '|' + x.b.id + '|' + x.c.id) + '">' + esc(isEn() ? x.c.name_en : x.c.name_zh) + ' · ' + fmtNum(x.c.count || 0) + '</a>'; }).join('') + '</div>' +
            '<a class="hub-l1-go" href="topics.html?l1=' + encodeURIComponent(a.id) + '" data-hub-topic data-path="' + esc(a.id) + '">' + esc(L('进入「' + a.name_zh + '」', 'Enter ' + (a.name_en || a.name_zh))) + ' →</a></article>';
          return h;
        }).join('') + '</div></div>' +
        '<div class="hub-panel"><div class="hub-block-head"><div><h2>' + esc(L('全站最新动态', 'Latest across the site')) + '</h2><p>' + esc(L('滚动日志已按三级分类治理并去重；完整归档在动态页。', 'The rolling log is classified, deduplicated and archived on the Updates page.')) + '</p></div><a class="hub-more" href="updates.html">' + esc(L('查看全部动态归档 →', 'Open full feed archive →')) + '</a></div><div class="hub-feed" data-hub-overview-feed>' + skeletonCards(1) + '</div></div>';
      attachOverviewNav();
      api('/api/discover/feed', { limit: 8, dedupe: 1, group_same_day: 1 }).then(function (res) {
        if (t !== token) return;
        var box = qs('[data-hub-overview-feed]');
        if (!box) return;
        box.innerHTML = (res.items || []).map(renderFeedItem).join('') || renderState(L('暂无动态', 'No updates yet'), '');
      }).catch(function () {
        var box = qs('[data-hub-overview-feed]');
        if (box) box.innerHTML = renderState(L('动态加载失败', 'Failed to load feed'), '');
      });
    }
    function attachOverviewNav() {
      // click handler is delegated globally; nothing extra required
    }

    function loadTopic(pathStr) {
      var t = ++token;
      curPath = pathStr;
      renderSide(pathStr);
      mainEl.innerHTML = skeletonCards(6);
      api('/api/discover/topic', { path: pathStr, limit: 12 }).then(function (res) {
        if (t !== token) return;
        if (!res.ok) {
          mainEl.innerHTML = renderState(L('没有找到这个主题', 'Topic not found'), L('可能链接里的分类路径已经调整，回到内容地图重新选择即可。', 'The taxonomy path may have changed. Go back to the content map and pick again.'), '<div style="margin-top:14px"><a class="hub-retry" href="topics.html">' + esc(L('回到内容地图', 'Back to content map')) + '</a></div>');
          return;
        }
        renderTopic(res);
      }).catch(function (err) {
        if (t !== token) return;
        mainEl.innerHTML = renderState(L('内容加载失败', 'Failed to load content'), String(err && err.message || err), '<div style="margin-top:14px"><button type="button" class="hub-retry" data-hub-retry>' + esc(L('重试', 'Retry')) + '</button></div>');
        var retry = qs('[data-hub-retry]', mainEl);
        if (retry) retry.addEventListener('click', function () { loadTopic(pathStr); });
      });
    }

    function renderTopic(res) {
      var hm = qs('.page-hero-meta'); if (hm) hm.style.display = 'none';
      var node = res.node || {};
      var name = isEn() ? (node.name_en || node.name_zh) : (node.name_zh || node.name_en);
      var desc = isEn() ? (node.desc_en || node.desc_zh || '') : (node.desc_zh || node.desc_en || '');
      var crumbs = res.breadcrumb || [];
      var crumbText = crumbs.map(function (c) { return isEn() ? (c.name_en || c.name_zh) : c.name_zh; }).join(' / ');
      setHero(name, desc, crumbText || name);
      var profileName = isEn() ? (res.profile_name_en || res.profile_name || '') : (res.profile_name || '');
      var guide = res.guide ? (isEn() ? res.guide.en : res.guide.zh) : '';
      var counts = node.counts_by_kind || {};
      var countChips = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 6).map(function (k) {
        return '<span class="hub-guide-steps-lite" style="display:inline-flex"><span>' + esc(kindLabel(k)) + ' ' + fmtNum(counts[k]) + '</span></span>';
      }).join('');
      var h = '';
      h += '<div class="hub-crumbline"><a href="topics.html" data-hub-topic data-path="">' + esc(L('内容地图', 'Content map')) + '</a>';
      crumbs.forEach(function (c, i) {
        var p = crumbs.slice(0, i + 1).map(function (x) { return x.id; }).join('|');
        var nm = isEn() ? (c.name_en || c.name_zh) : c.name_zh;
        if (i === crumbs.length - 1) h += '<i>/</i><span>' + esc(nm) + '</span>';
        else h += '<i>/</i><a href="topics.html?path=' + encodeURIComponent(p) + '" data-hub-topic data-path="' + esc(p) + '">' + esc(nm) + '</a>';
      });
      h += '</div>';
      h += '<div class="hub-guide"><div class="hub-guide-kicker"><span>' + esc(res.level === 'l3' ? L('主题叶', 'Leaf topic') : res.level === 'l2' ? L('场景族', 'Scenario family') : L('内容域', 'Domain')) + '</span>' +
        (profileName ? '<span class="hub-profile-pill">' + esc(L('按「' + profileName + '」画像排序', 'Ranked for ' + profileName + ' profile')) + '</span>' : '') +
        '</div><p>' + esc(guide) + '</p>' + (countChips ? '<div class="hub-guide-steps-lite">' + countChips + '</div>' : '') + '</div>';

      if ((res.children || []).length) {
        h += '<div><div class="hub-block-head"><div><h2>' + esc(res.level === 'l1' ? L('二级：选一个场景族', 'Level 2: choose a scenario family') : L('三级：选一个主题叶', 'Level 3: choose a leaf topic')) + '</h2><p>' + esc(L('点进去会看到该主题的推荐内容、最新动态和同类主题。', 'Open one to see recommendations, recent updates and sibling topics.')) + '</p></div></div><div class="hub-child-grid">';
        res.children.forEach(function (c) {
          var cn = isEn() ? (c.name_en || c.name_zh) : c.name_zh;
          var cd = isEn() ? (c.desc_en || '') : (c.desc_zh || '');
          var cpath = res.level === 'l1' ? (node.id + '|' + c.id) : (res.path + '|' + c.id);
          h += '<div class="hub-child-card"><a class="hub-child-main" href="' + esc(siteUrl(c.url || 'topics.html')) + '" data-hub-topic data-path="' + esc(cpath) + '"><h3>' + esc(cn) + '<span class="count">' + fmtNum(c.count || 0) + '</span></h3>';
          if (cd) h += '<p>' + esc(cd) + '</p>';
          h += '</a>';
          if (c.leaves && c.leaves.length) h += '<div class="hub-leaf-chips">' + c.leaves.slice(0, 5).map(function (x) { return '<a href="' + esc(siteUrl(x.url || 'topics.html')) + '" data-hub-topic data-path="' + esc(res.path + '|' + c.id + '|' + x.id) + '">' + esc(isEn() ? x.name_en : x.name_zh) + '</a>'; }).join('') + '</div>';
          h += '</div>';
        });
        h += '</div></div>';
      }

      h += '<div><div class="hub-block-head"><div><h2>' + esc(L('推荐引擎为你选出的内容', 'Picked for you by the recommender')) + '</h2><p>' + esc(L('按当前匿名画像与主题匹配排序；点击图片可放大，点击卡片进入详情。', 'Ranked by your anonymous profile and topic match; click an image to zoom, or a card to open details.')) + '</p></div><a class="hub-more" href="search.html?l1=' + encodeURIComponent(node.id && res.level === 'l1' ? node.id : (crumbs[0] ? crumbs[0].id : '')) + '&l2=' + encodeURIComponent(res.level !== 'l1' && crumbs[1] ? crumbs[1].id : '') + '&l3=' + encodeURIComponent(res.level === 'l3' ? node.id : '') + '">' + esc(L('在全站搜索中筛选 →', 'Filter in full-site search →')) + '</a></div>';
      if ((res.cards || []).length) h += renderCardGrid(res.cards);
      else h += renderState(L('这个主题还没有内容', 'No items in this topic yet'), L('可以回到上一层，或试试全站搜索。', 'Go up one level or try full-site search.'));
      h += '</div>';

      if ((res.feed || []).length) {
        h += '<div class="hub-panel"><div class="hub-block-head"><div><h2>' + esc(L('本主题最新动态', 'Recent updates in this topic')) + '</h2><p>' + esc(L('来自运营动态、项目提交、Release 与社区讨论；已合并重复推送。', 'From ops posts, commits, releases and community threads; duplicate pushes are merged.')) + '</p></div><a class="hub-more" href="updates.html">' + esc(L('全部动态 →', 'All updates →')) + '</a></div><div class="hub-feed">' + res.feed.map(renderFeedItem).join('') + '</div></div>';
      }
      if ((res.siblings || []).length) {
        h += '<div><div class="hub-block-head"><div><h2>' + esc(L('同类主题', 'Sibling topics')) + '</h2></div></div><div class="hub-hot-topics">' + res.siblings.map(function (s) {
          var sn = isEn() ? (s.name_en || s.name_zh) : s.name_zh;
          return '<a href="' + esc(siteUrl(s.url || 'topics.html')) + '" data-hub-topic data-path="' + esc(s.id) + '">' + esc(sn) + ' <b>' + fmtNum(s.count || 0) + '</b></a>';
        }).join('') + '</div></div>';
      }
      mainEl.innerHTML = h;
    }

    bindTopicClicks();
    window.addEventListener('popstate', function () { STATE_URL = ''; curPath = readPath(); if (!curPath) { STATE_URL = null; renderOverview(); } else loadTopic(curPath); STATE_URL = null; });
    api('/api/discover/taxonomy').then(function (t) {
      tax = t;
      var p = readPath();
      if (p) loadTopic(p); else renderOverview();
    }).catch(function (err) {
      sideEl.innerHTML = '';
      mainEl.innerHTML = renderState(L('内容地图加载失败', 'Failed to load content map'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" onclick="location.reload()">' + esc(L('重新加载', 'Reload')) + '</button></div>');
    });
  }

  /* ---------------------------------------------------------------- Search page */
  function initSearch() {
    var page = qs('[data-hub-page="search"]');
    if (!page) return;
    var form = qs('[data-hub-search-form]', page);
    var input = form ? qs('input[name="q"]', form) : null;
    var metaEl = qs('[data-hub-search-meta]');
    var intentsEl = qs('[data-hub-search-intents]');
    var kindEl = qs('[data-hub-search-kinds]');
    var resultsEl = qs('[data-hub-search-results]');
    var moreEl = qs('[data-hub-search-more]');
    var tax = null;
    var state = { q: '', kind: 'all', l1: '', l2: '', l3: '', offset: 0, total: 0, loading: false, seq: 0 };

    var KINDS = [
      { id: 'all', zh: '全部', en: 'All' },
      { id: 'capability,module', zh: '能力与模块', en: 'Capabilities & modules' },
      { id: 'solution', zh: '行业方案', en: 'Solutions' },
      { id: 'project', zh: '开源项目', en: 'Projects' },
      { id: 'demo', zh: '可运行 Demo', en: 'Runnable Demos' },
      { id: 'image', zh: '真实截图', en: 'Screenshots' },
      { id: 'update,live,community,forum', zh: '动态与社区', en: 'Updates & community' },
      { id: 'announcement', zh: '通知公告', en: 'Notices' }
    ];
    var HOT = ['语音合成', '视觉质检', 'LingoFuse', 'Z-AgentHub', 'Z-Chart', 'SAM3', '流媒体', '安装包', '截图', '字幕'];
    var HOT_EN = ['TTS', 'visual inspection', 'LingoFuse', 'Z-AgentHub', 'Z-Chart', 'SAM3', 'streaming', 'installer', 'screenshots', 'caption'];

    function readState() {
      var sp = new URLSearchParams(location.search);
      state.q = sp.get('q') || '';
      state.kind = sp.get('kind') || 'all';
      state.l1 = sp.get('l1') || '';
      state.l2 = sp.get('l2') || '';
      state.l3 = sp.get('l3') || '';
      state.offset = 0;
      if (input) input.value = state.q;
      renderKinds();
    }
    function updateUrl(push) {
      var sp = new URLSearchParams();
      if (state.q) sp.set('q', state.q);
      if (state.kind && state.kind !== 'all') sp.set('kind', state.kind);
      ['l1', 'l2', 'l3'].forEach(function (k) { if (state[k]) sp.set(k, state[k]); });
      var qsStr = sp.toString();
      var url = location.pathname + (qsStr ? '?' + qsStr : '');
      if (push) history.pushState({ q: state.q }, '', url);
      STATE_URL = '';
    }
    function renderKinds() {
      if (!kindEl) return;
      kindEl.innerHTML = KINDS.map(function (k) {
        return '<button type="button" class="filter-chip' + (state.kind === k.id ? ' active' : '') + '" data-kind-chip="' + esc(k.id) + '" aria-pressed="' + (state.kind === k.id ? 'true' : 'false') + '">' + esc(isEn() ? k.en : k.zh) + '</button>';
      }).join('');
    }
    function setTitle(q) {
      document.title = (q ? q + ' · ' : '') + L('全站搜索', 'Full-site search') + ' · Z-Studio';
    }
    function runSearch(append) {
      if (!state.q && !state.l1 && !state.l2 && !state.l3) { renderExplore(); return; }
      var seq = ++state.seq;
      if (!append) { state.offset = 0; resultsEl.innerHTML = skeletonCards(6); if (moreEl) moreEl.innerHTML = ''; }
      else if (state.loading) return;
      state.loading = true;
      var params = { limit: 24, offset: state.offset, kind: state.kind || 'all', q: state.q };
      ['l1', 'l2', 'l3'].forEach(function (k) { if (state[k]) params[k] = state[k]; });
      api('/api/discover/search', params).then(function (res) {
        if (seq !== state.seq) return;
        state.loading = false;
        state.total = res.total || 0;
        var items = res.items || [];
        state.offset += items.length;
        renderSearchHead(res);
        if (!items.length && !append) {
          resultsEl.innerHTML = renderState(L('没有找到匹配内容', 'No matching content'), L('换个更短的关键词，或点上面的推荐主题；也可以去内容地图按领域 / 分支浏览。', 'Try a shorter keyword or a suggested topic above; you can also browse the content map by domain / branch.'));
        } else {
          var grid = qs('[data-hub-cards]', resultsEl);
          if (!grid) {
            resultsEl.innerHTML = '<div class="hub-cards" data-hub-cards></div>';
            grid = qs('[data-hub-cards]', resultsEl);
          }
          var wrap = document.createElement('div');
          wrap.innerHTML = renderCardRows(items);
          while (wrap.firstChild) grid.appendChild(wrap.firstChild);
        }
        renderMore();
      }).catch(function (err) {
        if (seq !== state.seq) return;
        state.loading = false;
        resultsEl.innerHTML = renderState(L('搜索失败', 'Search failed'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" data-hub-search-retry>' + esc(L('重试', 'Retry')) + '</button></div>');
        var b = qs('[data-hub-search-retry]', resultsEl);
        if (b) b.addEventListener('click', function () { runSearch(false); });
      });
    }
    function renderMore() {
      if (!moreEl) return;
      if (state.offset < state.total) {
        moreEl.innerHTML = '<button type="button" data-hub-more>' + esc(L('加载更多（已显示 ' + state.offset + ' / ' + state.total + '）', 'Load more (' + state.offset + ' / ' + state.total + ')')) + '</button>';
        var b = qs('[data-hub-more]', moreEl);
        if (b) b.addEventListener('click', function () { b.disabled = true; runSearch(true); });
      } else moreEl.innerHTML = '';
    }
    function renderSearchHead(res) {
      setTitle(state.q);
      var intentHtml = '';
      (res.intents || []).forEach(function (x) {
        if (!x || !x.name_zh) return;
        intentHtml += '<a class="hub-intent-chip" href="' + esc(siteUrl(x.url || 'topics.html')) + '">' + esc(L('识别意图', 'Intent')) + '：' + esc(isEn() ? x.name_en : x.name_zh) + ' <small>→</small></a>';
      });
      if (intentsEl) intentsEl.innerHTML = intentHtml;
      if (metaEl) {
        var label = state.q ? L('搜索“' + state.q + '”', 'Search “' + state.q + '”') : L('筛选结果', 'Filtered results');
        metaEl.innerHTML = '<span>' + esc(label) + '</span><span>·</span><span>' + esc(L('共 ', 'About ')) + '<b>' + fmtNum(res.total || 0) + '</b>' + esc(L(' 条匹配', ' matches')) + '</span>';
      }
    }
    function renderExplore() {
      state.seq++;
      setTitle('');
      if (intentsEl) intentsEl.innerHTML = '';
      if (metaEl) metaEl.innerHTML = '<span>' + esc(L('全站搜索', 'Full-site search')) + '</span><span>·</span><span>' + esc(L('用自然语言描述你需要的功能、项目、截图或动态', 'Describe the capability, project, screenshot or update you need')) + '</span>';
      var hot = isEn() ? HOT_EN : HOT;
      var h = '<div class="hub-guide"><div class="hub-guide-kicker"><span>' + esc(L('怎么搜更快', 'Search tips')) + '</span></div>' +
        '<p>' + esc(L('请使用页面顶部的全站搜索框输入场景或问题，例如“把录音转成文字”“需要 Python 依赖下载”“看 Z-Chart 的界面截图”“最新发布”；系统会识别意图并同时检索能力、方案、项目、截图、动态、论坛与通知公告。', 'Use the site-wide search box at the top to type a scenario or a question, e.g. “speech to text”, “Python dependency download”, “Z-Chart screenshots”, “latest releases”. The search detects intent and looks across capabilities, solutions, projects, screenshots, updates, forum threads and site notices.')) + '</p>' +
        '<div class="hub-suggestions"><span>' + esc(L('试试：', 'Try:')) + '</span>' + hot.map(function (t) { return '<button type="button" data-hot-q="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') + '</div></div>';
      if (tax) {
        var leaves = [];
        (tax.l1 || []).forEach(function (a) { (a.children || []).forEach(function (b) { (b.children || []).forEach(function (c) { leaves.push({ a: a, b: b, c: c }); }); }); });
        leaves.sort(function (x, y) { return (y.c.count || 0) - (x.c.count || 0); });
        h += '<div class="hub-panel"><div class="hub-block-head"><div><h2>' + esc(L('热门主题叶', 'Popular leaf topics')) + '</h2><p>' + esc(L('按已归类内容量排序；点进去按三级分类看。', 'Sorted by classified item count; open one to browse in the taxonomy.')) + '</p></div><a class="hub-more" href="topics.html">' + esc(L('打开内容地图 →', 'Open content map →')) + '</a></div><div class="hub-hot-topics">' +
          leaves.slice(0, 18).map(function (x) { return '<a href="topics.html?path=' + encodeURIComponent([x.a.id, x.b.id, x.c.id].join('|')) + '">' + esc(L(x.c.name_zh, x.c.name_en)) + ' <b>' + fmtNum(x.c.count || 0) + '</b></a>'; }).join('') + '</div></div>';
        h += '<div><div class="hub-block-head"><div><h2>' + esc(L('按内容域进入', 'Browse by domain')) + '</h2></div></div><div class="hub-l1-grid">' + (tax.l1 || []).map(function (a, idx) {
          return '<a class="hub-l1-card" href="topics.html?l1=' + encodeURIComponent(a.id) + '"><div class="hub-l1-top"><span class="hub-l1-idx">0' + (idx + 1) + '</span><span class="hub-l1-count">' + fmtNum(a.count || 0) + '</span></div><h3>' + esc(isEn() ? a.name_en : a.name_zh) + '</h3><p>' + esc(isEn() ? a.desc_en : a.desc_zh) + '</p></a>';
        }).join('') + '</div></div>';
      }
      if (resultsEl) resultsEl.innerHTML = h;
      if (moreEl) moreEl.innerHTML = '';
    }
    function submit(q) {
      state.q = String(q || '').trim();
      state.offset = 0;
      if (input) input.value = state.q;
      updateUrl(true);
      runSearch(false);
    }
    if (form) form.addEventListener('submit', function (ev) { ev.preventDefault(); submit(input ? input.value : ''); });
    if (kindEl) kindEl.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-kind-chip]');
      if (!b) return;
      state.kind = b.getAttribute('data-kind-chip') || 'all';
      renderKinds();
      updateUrl(true);
      runSearch(false);
    });
    page.addEventListener('click', function (ev) {
      var hot = ev.target.closest && ev.target.closest('[data-hot-q]');
      if (hot) { submit(hot.getAttribute('data-hot-q')); return; }
      var sw = ev.target.closest && ev.target.closest('[data-suggest-q]');
      if (sw) { submit(sw.getAttribute('data-suggest-q')); return; }
    });
    window.addEventListener('popstate', function () { STATE_URL = ''; readState(); runSearch(false); STATE_URL = null; });
    readState();
    if (state.q || state.l1 || state.l2 || state.l3) runSearch(false);
    else renderExplore();
    api('/api/discover/taxonomy').then(function (t) {
      tax = t;
      if (!state.q && !state.l1 && !state.l2 && !state.l3 && !resultsEl.querySelector('.hub-card')) renderExplore();
    }).catch(function () { /* explore still works without taxonomy */ });
  }

  /* ---------------------------------------------------------------- Updates rolling archive */
  function initFeedMount() {
    var mounts = qsa('[data-hub-feed]');
    mounts.forEach(function (mount) {
      var DEFAULT_SIZE = 8;
      var MAX_SIZE = 50;
      var state = { kind: 'all', l1: '', q: '', page: 1, pageSize: DEFAULT_SIZE, total: 0, hidden: 0, loading: false, seq: 0 };
      var CHIPS = [
        { id: 'all', zh: '全部', en: 'All' },
        { id: 'update', zh: '更新发布', en: 'Updates & releases' },
        { id: 'project', zh: '项目提交', en: 'Commits' },
        { id: 'message', zh: '运营动态', en: 'Ops posts' },
        { id: 'image', zh: '图库', en: 'Gallery' },
        { id: 'community,forum', zh: '社区 / 论坛', en: 'Community / forum' }
      ];
      mount.innerHTML = '<div class="hub-toolbar" data-feed-chips>' + CHIPS.map(function (c) { return '<button type="button" class="filter-chip' + (c.id === 'all' ? ' active' : '') + '" data-feed-chip="' + c.id + '">' + esc(isEn() ? c.en : c.zh) + '</button>'; }).join('') + '</div>' +
        '<div class="hub-toolbar">' +
        '<select class="hub-select" data-feed-l1><option value="">' + esc(L('全部内容域', 'All domains')) + '</option></select>' +
        '<span class="hub-count" data-feed-count></span></div><div class="hub-feed" data-feed-list>' + skeletonCards(1) + '</div><div class="up-pager-wrap" data-feed-more></div>';
      var chips = qs('[data-feed-chips]', mount);
      var l1Sel = qs('[data-feed-l1]', mount);
      var countEl = qs('[data-feed-count]', mount);
      var listEl = qs('[data-feed-list]', mount);
      var moreEl = qs('[data-feed-more]', mount);
      api('/api/discover/taxonomy').then(function (t) {
        (t.l1 || []).forEach(function (a) {
          var o = document.createElement('option'); o.value = a.id; o.textContent = L(a.name_zh, a.name_en) + ' (' + fmtNum(a.count || 0) + ')'; l1Sel.appendChild(o);
        });
      }).catch(function () {});
      function pageNumbers(cur, pages) {
        var out = [];
        if (pages <= 7) { for (var i = 1; i <= pages; i++) out.push(i); return out; }
        out.push(1);
        if (cur > 4) out.push(0);
        var start = Math.max(2, cur - 1), end = Math.min(pages - 1, cur + 1);
        for (var j = start; j <= end; j++) out.push(j);
        if (cur < pages - 3) out.push(0);
        out.push(pages);
        return out;
      }
      function scrollToMount() {
        try {
          var top = mount.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop || 0) - 110;
          window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        } catch (e) { /* older browsers: stay in place */ }
      }
      function renderPager() {
        var pages = Math.max(1, Math.ceil(state.total / state.pageSize));
        moreEl.innerHTML = '';
        if (!state.total) { moreEl.hidden = true; return; }
        moreEl.hidden = false;
        var bar = document.createElement('div');
        bar.className = 'up-pager';
        bar.setAttribute('role', 'navigation');
        bar.setAttribute('aria-label', L('滚动动态分页', 'Feed pagination'));
        var info = document.createElement('span');
        info.className = 'up-pager-info';
        info.innerHTML = L('第 <b>' + state.page + '</b> / ' + pages + ' 页 · 共 <b>' + fmtNum(state.total) + '</b> 条', 'Page <b>' + state.page + '</b> / ' + pages + ' · <b>' + fmtNum(state.total) + '</b> items');
        bar.appendChild(info);
        var pagesWrap = document.createElement('div');
        pagesWrap.className = 'up-pager-pages';
        function mkBtn(label, p, opts) {
          opts = opts || {};
          var b = document.createElement('button');
          b.type = 'button';
          b.className = 'up-pager-btn' + (opts.current ? ' is-current' : '');
          b.textContent = label;
          if (opts.aria) b.setAttribute('aria-label', opts.aria);
          if (opts.disabled) b.disabled = true;
          if (opts.current) b.setAttribute('aria-current', 'page');
          if (!opts.disabled && !opts.current) {
            b.addEventListener('click', function () { state.page = p; load(false, true); });
          }
          return b;
        }
        pagesWrap.appendChild(mkBtn(L('上一页', 'Prev'), state.page - 1, { disabled: state.page <= 1, aria: L('上一页', 'Previous page') }));
        pageNumbers(state.page, pages).forEach(function (n) {
          if (!n) {
            var gap = document.createElement('span');
            gap.className = 'up-pager-gap';
            gap.textContent = '…';
            gap.setAttribute('aria-hidden', 'true');
            pagesWrap.appendChild(gap);
            return;
          }
          pagesWrap.appendChild(mkBtn(String(n), n, { current: n === state.page, aria: L('第 ' + n + ' 页', 'Page ' + n) }));
        });
        pagesWrap.appendChild(mkBtn(L('下一页', 'Next'), state.page + 1, { disabled: state.page >= pages, aria: L('下一页', 'Next page') }));
        bar.appendChild(pagesWrap);
        var sizeWrap = document.createElement('label');
        sizeWrap.className = 'up-pager-size';
        sizeWrap.appendChild(document.createTextNode(L('每页', 'Per page')));
        var input = document.createElement('input');
        input.type = 'number';
        input.min = '1';
        input.max = String(MAX_SIZE);
        input.step = '1';
        input.value = String(state.pageSize);
        input.setAttribute('inputmode', 'numeric');
        input.setAttribute('aria-label', L('每页显示条数', 'Items per page'));
        function applySize() {
          var n = parseInt(input.value, 10);
          if (!isFinite(n) || n < 1) n = DEFAULT_SIZE;
          if (n > MAX_SIZE) n = MAX_SIZE;
          if (n !== state.pageSize) { state.pageSize = n; state.page = 1; load(false, true); }
          else input.value = String(state.pageSize);
        }
        input.addEventListener('change', applySize);
        input.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { ev.preventDefault(); applySize(); input.blur(); }
        });
        sizeWrap.appendChild(input);
        sizeWrap.appendChild(document.createTextNode(L('条', 'items')));
        bar.appendChild(sizeWrap);
        moreEl.appendChild(bar);
      }
      function load(resetPage, scroll) {
        if (resetPage) state.page = 1;
        var seq = ++state.seq;
        state.loading = true;
        listEl.innerHTML = skeletonCards(1);
        moreEl.innerHTML = '';
        moreEl.hidden = true;
        var offset = (state.page - 1) * state.pageSize;
        api('/api/discover/feed', { kind: state.kind, l1: state.l1, q: state.q, limit: state.pageSize, offset: offset, dedupe: 1 }).then(function (res) {
          if (seq !== state.seq) return;
          state.loading = false;
          state.total = res.total || 0;
          state.hidden = res.hidden_dupes || 0;
          var items = res.items || [];
          var pages = Math.max(1, Math.ceil(state.total / state.pageSize));
          if (state.total > 0 && state.page > pages) { state.page = pages; load(false, scroll); return; }
          countEl.innerHTML = L('共 <b>' + fmtNum(state.total) + '</b> 条去重后动态 · 已合并 <b>' + fmtNum(state.hidden) + '</b> 条重复推送 · 第 <b>' + state.page + '</b> / ' + pages + ' 页',
            '<b>' + fmtNum(state.total) + '</b> deduplicated entries · <b>' + fmtNum(state.hidden) + '</b> duplicates merged · page <b>' + state.page + '</b> / ' + pages);
          if (!items.length) {
            listEl.innerHTML = renderState(L('没有匹配的动态', 'No matching updates'), L('清除筛选或换个关键词试试。', 'Clear filters or try another keyword.'));
          } else {
            listEl.innerHTML = items.map(renderFeedItem).join('');
          }
          renderPager();
          if (scroll) scrollToMount();
        }).catch(function (err) {
          if (seq !== state.seq) return;
          state.loading = false;
          moreEl.innerHTML = '';
          moreEl.hidden = true;
          listEl.innerHTML = renderState(L('动态归档加载失败', 'Failed to load feed archive'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" data-feed-retry>' + esc(L('重试', 'Retry')) + '</button></div>');
          var b = qs('[data-feed-retry]', listEl);
          if (b) b.addEventListener('click', function () { load(false, false); });
        });
      }
      chips.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('[data-feed-chip]');
        if (!b) return;
        state.kind = b.getAttribute('data-feed-chip') || 'all';
        qsa('[data-feed-chip]', chips).forEach(function (x) { x.classList.toggle('active', x === b); });
        load(true, false);
      });
      l1Sel.addEventListener('change', function () { state.l1 = l1Sel.value; load(true, false); });
      load(true, false);
    });
  }

  /* ---------------------------------------------------------------- Topic strip on existing pages */
  function initTopicStrip() {
    var mounts = qsa('[data-hub-topics-strip]');
    if (!mounts.length) return;
    api('/api/discover/taxonomy').then(function (t) {
      mounts.forEach(function (m) {
        var h = '<div class="hub-strip-inner"><a class="hub-strip-cta" href="' + siteUrl('topics.html') + '">' + esc(L('按领域 / 分支浏览：内容地图 →', 'Browse by domain / branch: Content map →')) + '</a>';
        h += '<span>' + esc(L('10 大领域 · 45 分支 · 0 个项目（空白站点）', '10 domains · 45 branches · 0 projects (empty site)')) + '</span><div class="hub-strip-links">';
        (t.l1 || []).forEach(function (a) { h += '<a href="' + siteUrl('topics.html?l1=' + encodeURIComponent(a.id)) + '">' + esc(isEn() ? a.name_en : a.name_zh) + '<i>' + fmtNum(a.count || 0) + '</i></a>'; });
        h += '<a href="' + siteUrl('search.html') + '"><b>' + esc(L('全站搜索', 'Full-site search')) + ' →</b></a></div></div>';
        m.innerHTML = h;
      });
    }).catch(function () { /* strip is optional */ });
  }

  function initMisc() {
    // data-hub-i18n elements: <span data-hub-i18n data-zh="…" data-en="…">
    qsa('[data-hub-i18n]').forEach(function (n) {
      var v = n.getAttribute(isEn() ? 'data-en' : 'data-zh');
      if (v) n.textContent = v;
    });
    qsa('[data-hub-i18n-html]').forEach(function (n) {
      var v = n.getAttribute(isEn() ? 'data-en-html' : 'data-zh-html');
      if (v) n.innerHTML = v;
    });
    qsa('[data-hub-ph-zh][data-hub-ph-en]').forEach(function (n) {
      n.setAttribute('placeholder', n.getAttribute(isEn() ? 'data-hub-ph-en' : 'data-hub-ph-zh'));
    });
    // footer: add content map + search links into the "方案与平台" column (2nd footer column)
    var cols = qsa('.site-footer .footer-col');
    if (cols.length >= 2 && !qs('.site-footer[data-footer-v2]') && !qs('.hub-foot-map', cols[1])) {
      var box = cols[1];
      var a1 = document.createElement('a');
      a1.className = 'hub-foot-map';
      a1.href = siteUrl('topics.html');
      a1.textContent = L('内容地图（三级分类）', 'Content map (3 levels)');
      var a2 = document.createElement('a');
      a2.className = 'hub-foot-search';
      a2.href = siteUrl('search.html');
      a2.textContent = L('全站 NLP 搜索', 'Full-site NLP search');
      var first = box.querySelector('a');
      if (first) box.insertBefore(a2, first);
      if (first) box.insertBefore(a1, first); else { box.appendChild(a1); box.appendChild(a2); }
    }
  }
  window.ZHub = {
    api: api, esc: esc, L: L, isEn: isEn, siteUrl: siteUrl, safeUrl: safeUrl, absUrl: absUrl,
    cleanText: cleanText, truncate: truncate, pickTitle: pickTitle, pickSummary: pickSummary,
    pathNames: pathNames, kindLabel: kindLabel, formatDate: formatDate, fmtNum: fmtNum,
    renderCard: renderCard, renderCardRows: renderCardRows, renderCardGrid: renderCardGrid, renderFeedItem: renderFeedItem, renderState: renderState,
    toast: toast, copyCardLink: copyCardLink, openLightbox: openLightbox, topicUrl: topicUrl
  };
  function boot() {
    initMisc();
    initTopics();
    initSearch();
    initFeedMount();
    initTopicStrip();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
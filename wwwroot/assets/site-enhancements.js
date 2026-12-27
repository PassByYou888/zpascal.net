/* ==========================================================================
   Z-Studio site enhancements (2026-12-25)
   1) Full-screen lightbox for content images across the site
   2) Download centre / dependency matrix renderer (assets/downloads.json)
   Works under any domain and any deployment sub-directory. No hard-coded host.
   ========================================================================== */
(function () {
  'use strict';

  var SCRIPT = document.currentScript || (function () {
    var list = document.getElementsByTagName('script');
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i].src && list[i].src.indexOf('site-enhancements.js') !== -1) return list[i];
    }
    return null;
  })();
  var SITE_ROOT = SCRIPT ? new URL('../', SCRIPT.src).href : (location.origin + '/');
  var LANG = (document.documentElement.getAttribute('data-lang') === 'en') ? 'en' : 'zh';

  function T(zh, en) { return LANG === 'en' ? en : zh; }
  function esc(v) {
    return String(v === undefined || v === null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pick(v) {
    if (v === undefined || v === null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'object') {
      if (LANG === 'en') return v.en || v.zh || v.en_us || '';
      return v.zh || v.en || '';
    }
    return String(v);
  }
  function safeHttp(u) {
    u = String(u || '');
    if (/^https?:\/\//i.test(u)) return u;
    if (/^(download\/|assets\/|capability\/|[a-z0-9_-]+\.html)/i.test(u)) return new URL(u, SITE_ROOT).href;
    if (u.charAt(0) === '#') return u;
    return u;
  }
  function hostOf(u) {
    try { return new URL(u, location.href).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }
  function kindLabel(kind) {
    var map = {
      local: T('本站镜像', 'Local mirror'),
      github: 'GitHub',
      gitee: 'Gitee',
      mirror: T('国内镜像', 'China mirror'),
      official: T('官方', 'Official'),
      disabled: T('暂未提供', 'Not available')
    };
    return map[kind] || kind || T('链接', 'Link');
  }

  /* ------------------------------------------------------------------
     Download centre
     ------------------------------------------------------------------ */
  var DB_PROMISE = null;
  function loadDownloads() {
    if (!DB_PROMISE) {
      DB_PROMISE = fetch(SITE_ROOT + 'assets/downloads.json', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('downloads http ' + r.status); return r.json(); })
        .catch(function () {
          return fetch(SITE_ROOT + 'downloads.json', { cache: 'no-store' }).then(function (r) { return r.json(); });
        });
    }
    return DB_PROMISE;
  }

  function channelButton(c, primary) {
    var kind = c.kind || 'local';
    var label = pick(c.label) || kindLabel(kind);
    var meta = pick(c.meta);
    var url = c.url || '';
    if (kind === 'disabled' || !url) {
      return '<span class="dlc-channel is-disabled" aria-disabled="true">' +
        '<span class="dlc-ico dlc-ico-' + esc(kind) + '">—</span>' +
        '<span class="dlc-channel-body"><b>' + esc(label) + '</b>' +
        (meta ? '<small>' + esc(meta) + '</small>' : '') + '</span></span>';
    }
    var href = safeHttp(url);
    var isExternal = /^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0;
    var host = isExternal ? hostOf(href) : T('本站直连', 'This site');
    var ico = kind === 'local' ? '↓' : (kind === 'github' ? 'GH' : (kind === 'gitee' ? 'G' : '↗'));
    return '<a class="dlc-channel dlc-kind-' + esc(kind) + (primary || c.primary ? ' is-primary' : '') + '" href="' + esc(href) + '"' +
      (isExternal ? ' target="_blank" rel="noopener"' : '') + (kind === 'local' ? ' download' : '') + '>' +
      '<span class="dlc-ico dlc-ico-' + esc(kind) + '">' + ico + '</span>' +
      '<span class="dlc-channel-body"><b>' + esc(label) + '</b>' +
      (meta ? '<small>' + esc(meta) + '</small>' : '') +
      '<small class="dlc-host">' + esc(host) + '</small></span>' +
      '<span class="dlc-arrow" aria-hidden="true">↗</span></a>';
  }

  function packageCard(p) {
    var links = (p.links || []).map(function (l) {
      var kind = l.kind || 'local';
      var href = safeHttp(l.url || '');
      if (!href) return '';
      var external = /^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0;
      return '<a class="dlc-chip dlc-chip-' + esc(kind) + '" href="' + esc(href) + '"' +
        (external ? ' target="_blank" rel="noopener"' : '') + (kind === 'local' ? ' download' : '') + '>' +
        esc(pick(l.label) || kindLabel(kind)) + '</a>';
    }).join('');
    var metaBits = [];
    if (p.size) metaBits.push('<span class="dlc-pill">' + esc(p.size) + '</span>');
    if (p.sha256) metaBits.push('<span class="dlc-sha" title="SHA-256">SHA-256 ' + esc(String(p.sha256).slice(0, 16)) + '…</span>');
    return '<article class="dlc-package">' +
      '<div class="dlc-package-head"><h4>' + esc(pick(p.name)) + '</h4><div class="dlc-package-meta">' + metaBits.join('') + '</div></div>' +
      (p.desc ? '<p>' + esc(pick(p.desc)) + '</p>' : '') +
      '<div class="dlc-chips">' + links + '</div></article>';
  }

  function depCard(d) {
    var links = (d.links || []).map(function (l) {
      var kind = l.kind || 'official';
      var href = safeHttp(l.url || '');
      if (!href) return '';
      var external = /^https?:\/\//i.test(href) && href.indexOf(location.origin) !== 0;
      return '<a class="dlc-chip dlc-chip-' + esc(kind) + '" href="' + esc(href) + '"' +
        (external ? ' target="_blank" rel="noopener"' : '') + (kind === 'local' ? ' download' : '') + '>' +
        esc(pick(l.label) || kindLabel(kind)) + '</a>';
    }).join('');
    var cmd = '';
    if (d.command) {
      cmd = '<div class="dlc-cmd"><code>' + esc(d.command) + '</code>' +
        '<button type="button" class="dlc-copy" data-dlc-copy="' + esc(d.command) + '">' + esc(T('复制命令', 'Copy')) + '</button></div>';
    }
    return '<article class="dlc-dep" data-dep="' + esc(d.id) + '">' +
      '<div class="dlc-dep-head"><h4>' + esc(pick(d.name)) + '</h4></div>' +
      (d.desc ? '<p>' + esc(pick(d.desc)) + '</p>' : '') +
      (links ? '<div class="dlc-chips">' + links + '</div>' : '') + cmd + '</article>';
  }

  function renderDownloadCenter(node, project) {
    var cid = node.getAttribute('data-download-project') || '';
    if (!cid) {
      var m = location.pathname.match(/capability\/([^.\/]+)\.html$/);
      if (m) cid = m[1];
    }
    if (!cid || !project) return;
    var html = '<div class="dlc" data-dlc-project="' + esc(cid) + '">';
    var platform = pick(project.platform);
    var note = pick(project.note);
    html += '<div class="dlc-top">' +
      '<div><span class="dlc-kicker">' + esc(T('本站 / GitHub / Gitee 三通道 · 依赖与国内源一并提供', 'Local / GitHub / Gitee channels · dependencies and China mirrors included')) + '</span>' +
      '<h3>' + esc(pick(project.name) || cid) + ' ' + esc(T('下载与依赖', 'downloads & dependencies')) + '</h3></div>' +
      (platform ? '<span class="dlc-platform">' + esc(platform) + '</span>' : '') + '</div>';
    if (note) html += '<p class="dlc-note">' + esc(note) + '</p>';

    if (project.channels && project.channels.length) {
      html += '<div class="dlc-group"><h3 class="dlc-group-title"><span>01</span>' + esc(T('主包下载', 'Primary download')) + '</h3>' +
        '<div class="dlc-channels">' + project.channels.map(function (c, i) { return channelButton(c, i === 0); }).join('') + '</div></div>';
    }
    if (project.packages && project.packages.length) {
      html += '<div class="dlc-group"><h3 class="dlc-group-title"><span>02</span>' + esc(T('成品包 / 平台包 / Demo', 'Packages / platform builds / demos')) + '</h3>' +
        '<div class="dlc-packages">' + project.packages.map(packageCard).join('') + '</div></div>';
    }
    if (project.deps && project.deps.length) {
      html += '<div class="dlc-group"><h3 class="dlc-group-title"><span>03</span>' + esc(T('运行依赖与国内源', 'Runtime dependencies & China mirrors')) + '</h3>' +
        '<div class="dlc-deps">' + project.deps.map(depCard).join('') + '</div></div>';
    }
    html += '<p class="dlc-foot">' + esc(T('本站镜像直接由站点提供；GitHub / Gitee 通道为对应仓库的官方发布入口。缺少 Gitee 镜像的仓库已如实标注，不会指向空地址。', 'Local mirrors are served directly by this site; GitHub / Gitee links point to the official releases. Repositories without a Gitee mirror are labelled honestly and never linked to an empty URL.')) + '</p></div>';
    node.innerHTML = html;
  }

  function renderAllDownloadCenters() {
    var nodes = document.querySelectorAll('[data-download-matrix]');
    if (!nodes.length) return;
    nodes.forEach(function (n) { n.innerHTML = '<div class="dlc-loading">' + esc(T('正在载入下载中心…', 'Loading download centre…')) + '</div>'; });
    loadDownloads().then(function (db) {
      nodes.forEach(function (n) {
        var cid = n.getAttribute('data-download-project') || '';
        if (!cid) {
          var m = location.pathname.match(/capability\/([^.\/]+)\.html$/);
          if (m) cid = m[1];
        }
        if (db && db.projects && db.projects[cid]) renderDownloadCenter(n, db.projects[cid]);
        else n.innerHTML = '<div class="dlc-error">' + esc(T('未找到该项目的下载配置。', 'No download configuration found for this project.')) + '</div>';
      });
    }).catch(function () {
      nodes.forEach(function (n) {
        n.innerHTML = '<div class="dlc-error">' + esc(T('下载中心数据暂时不可用，请刷新重试。', 'Download data is temporarily unavailable — please refresh and try again.')) + '</div>';
      });
    });
  }

  // Copy command buttons (event delegation)
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-dlc-copy]') : null;
    if (!btn) return;
    e.preventDefault();
    var text = btn.getAttribute('data-dlc-copy') || '';
    function done(ok) {
      var old = btn.getAttribute('data-label') || btn.textContent;
      btn.setAttribute('data-label', old);
      btn.textContent = ok ? T('已复制 ✓', 'Copied ✓') : T('请手动复制', 'Copy manually');
      setTimeout(function () { btn.textContent = old; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }, false);

  function fallbackCopy(text, cb) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta); cb(!!ok);
    } catch (err) { cb(false); }
  }

  /* ------------------------------------------------------------------
     Global content-image lightbox
     ------------------------------------------------------------------ */
  var lb = null, lbImgs = [], lbIndex = 0, lbLastFocus = null, lbZoomed = false;

  function eligibleImage(img) {
    if (!img || img.nodeName !== 'IMG') return false;
    if (img.closest('[data-no-lightbox], .no-lightbox, .site-header, .site-footer, .zlb, #gallery-lightbox, #dist-lightbox, #dist-modal, .dist-lb, .rec-card, .cap-card, .gallery-card, .dist-card, .rec-persona-bar, .brand, .cta-band')) return false;
    if (img.closest('a[href]')) return false;
    if (img.closest('button')) return false;
    if (img.hasAttribute('data-no-lightbox')) return false;
    if (!img.getAttribute('src')) return false;
    if (img.hidden) return false;
    var rect = img.getBoundingClientRect();
    if (rect.width && rect.width < 120) return false;
    if (img.complete && img.naturalWidth && img.naturalWidth < 140) return false;
    return true;
  }

  function collectEligibleImages() {
    var scope = document.querySelector('main') || document.body;
    var all = Array.prototype.slice.call(scope.querySelectorAll('img'));
    return all.filter(eligibleImage);
  }

  function ensureLightbox() {
    if (lb) return lb;
    lb = document.createElement('div');
    lb.id = 'zimage-lightbox';
    lb.className = 'zlb';
    lb.hidden = true;
    lb.setAttribute('aria-hidden', 'true');
    lb.innerHTML = '<div class="zlb-backdrop" data-zlb-close="1"></div>' +
      '<div class="zlb-shell" role="dialog" aria-modal="true" aria-label="' + esc(T('图片全屏查看', 'Full-screen image viewer')) + '">' +
      '<div class="zlb-top">' +
      '<div class="zlb-meta"><span class="zlb-count" data-zlb-count></span><span class="zlb-caption" data-zlb-caption></span></div>' +
      '<div class="zlb-tools">' +
      '<button type="button" class="zlb-tool" data-zlb-zoom aria-label="' + esc(T('切换原始尺寸', 'Toggle zoom')) + '">' + esc(T('原始尺寸', 'Actual size')) + '</button>' +
      '<a class="zlb-tool" data-zlb-open target="_blank" rel="noopener">' + esc(T('新窗口打开', 'Open in new tab')) + '</a>' +
      '<button type="button" class="zlb-tool zlb-close" data-zlb-close="1" aria-label="' + esc(T('关闭', 'Close')) + '">×</button>' +
      '</div></div>' +
      '<div class="zlb-canvas" data-zlb-canvas><img class="zlb-img" data-zlb-img alt=""></div>' +
      '<button type="button" class="zlb-nav zlb-prev" data-zlb-step="-1" aria-label="' + esc(T('上一张', 'Previous image')) + '">‹</button>' +
      '<button type="button" class="zlb-nav zlb-next" data-zlb-step="1" aria-label="' + esc(T('下一张', 'Next image')) + '">›</button>' +
      '<div class="zlb-hint">' + esc(T('← / → 切换 · 点击图片或按 + 切换原始尺寸 · Esc 关闭', '← / → navigate · click image or + for actual size · Esc to close')) + '</div>' +
      '</div>';
    document.body.appendChild(lb);

    lb.addEventListener('click', function (e) {
      var t = e.target;
      if (!t) return;
      if (t.closest('[data-zlb-close]')) { closeLightbox(); return; }
      var step = t.closest('[data-zlb-step]');
      if (step) { e.preventDefault(); showImage(lbIndex + Number(step.getAttribute('data-zlb-step'))); return; }
      if (t.closest('[data-zlb-zoom]')) { e.preventDefault(); toggleZoom(); return; }
      if (t.closest('[data-zlb-img]')) { toggleZoom(); }
    }, false);
    document.addEventListener('keydown', function (e) {
      if (!lb || lb.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); showImage(lbIndex - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); showImage(lbIndex + 1); }
      else if (e.key === '+' || e.key === '=' || e.key === '0') { e.preventDefault(); toggleZoom(); }
    }, false);
    window.addEventListener('resize', function () {
      if (!lb || lb.hidden || !lbZoomed) return;
      // keep zoom layout fluid
    });
    return lb;
  }

  function captionFor(img) {
    var alt = img.getAttribute('alt') || '';
    if (alt) return alt;
    var fig = img.closest('figure');
    if (fig) {
      var cap = fig.querySelector('figcaption');
      if (cap && cap.textContent.trim()) return cap.textContent.trim();
    }
    return img.getAttribute('title') || T('内容图片', 'Content image');
  }

  function openLightbox(img) {
    ensureLightbox();
    lbImgs = collectEligibleImages();
    var idx = lbImgs.indexOf(img);
    if (idx < 0) { lbImgs = [img]; idx = 0; }
    lbLastFocus = document.activeElement;
    lb.hidden = false;
    lb.setAttribute('aria-hidden', 'false');
    document.body.classList.add('zlb-open');
    showImage(idx, true);
    var closeBtn = lb.querySelector('.zlb-close');
    if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); } }
  }

  function closeLightbox() {
    if (!lb) return;
    lb.hidden = true;
    lb.setAttribute('aria-hidden', 'true');
    lbZoomed = false;
    lb.classList.remove('is-zoomed');
    document.body.classList.remove('zlb-open');
    var imgEl = lb.querySelector('[data-zlb-img]');
    if (imgEl) imgEl.removeAttribute('src');
    if (lbLastFocus && lbLastFocus.focus) { try { lbLastFocus.focus({ preventScroll: true }); } catch (e) {} }
  }

  function showImage(index, resetZoom) {
    if (!lb || !lbImgs.length) return;
    lbIndex = (index + lbImgs.length) % lbImgs.length;
    var srcImg = lbImgs[lbIndex];
    var src = srcImg.currentSrc || srcImg.src;
    var imgEl = lb.querySelector('[data-zlb-img]');
    if (resetZoom !== false) { lbZoomed = false; lb.classList.remove('is-zoomed'); }
    imgEl.src = src;
    imgEl.alt = captionFor(srcImg);
    var cap = lb.querySelector('[data-zlb-caption]');
    if (cap) cap.textContent = captionFor(srcImg);
    var count = lb.querySelector('[data-zlb-count]');
    if (count) count.textContent = (lbImgs.length > 1) ? (lbIndex + 1) + ' / ' + lbImgs.length : '';
    var open = lb.querySelector('[data-zlb-open]');
    if (open) open.href = src;
    var prev = lb.querySelector('.zlb-prev'), next = lb.querySelector('.zlb-next');
    if (prev) prev.hidden = lbImgs.length <= 1;
    if (next) next.hidden = lbImgs.length <= 1;
    var zoomBtn = lb.querySelector('[data-zlb-zoom]');
    if (zoomBtn) zoomBtn.textContent = T('原始尺寸', 'Actual size');
  }

  function toggleZoom() {
    if (!lb) return;
    lbZoomed = !lbZoomed;
    lb.classList.toggle('is-zoomed', lbZoomed);
    var zoomBtn = lb.querySelector('[data-zlb-zoom]');
    if (zoomBtn) zoomBtn.textContent = lbZoomed ? T('适应窗口', 'Fit to window') : T('原始尺寸', 'Actual size');
    var canvas = lb.querySelector('[data-zlb-canvas]');
    if (canvas) {
      if (lbZoomed) {
        var imgEl = lb.querySelector('[data-zlb-img]');
        var cx = (canvas.clientWidth - (imgEl.clientWidth || 0)) / 2;
        var cy = (canvas.clientHeight - (imgEl.clientHeight || 0)) / 2;
        canvas.scrollLeft = Math.max(0, cx); canvas.scrollTop = Math.max(0, cy);
      } else {
        canvas.scrollLeft = 0; canvas.scrollTop = 0;
      }
    }
  }

  // Mark eligible images with cursor hint and handle clicks (bubble phase; ignores prevented clicks)
  function markEligible() {
    var imgs = collectEligibleImages();
    imgs.forEach(function (img) { img.classList.add('zlb-eligible'); });
  }
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented) return;
    var t = e.target;
    if (!t || t.nodeName !== 'IMG') return;
    if (!eligibleImage(t)) return;
    // Let gallery swap / other controls run first; if target is inside shot-frame it's still fine
    e.preventDefault();
    openLightbox(t);
  }, false);

  // Re-scan after dynamic content renders (gallery is excluded; shot-frame swaps update same img)
  var markTimer = null;
  function scheduleMark() {
    if (markTimer) clearTimeout(markTimer);
    markTimer = setTimeout(function () {
      try { markEligible(); } catch (e) {}
    }, 600);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleMark);
  else scheduleMark();
  window.addEventListener('load', scheduleMark);
  if (window.MutationObserver) {
    try {
      var mo = new MutationObserver(function (muts) {
        for (var i = 0; i < muts.length; i++) {
          if (muts[i].addedNodes && muts[i].addedNodes.length) { scheduleMark(); break; }
        }
      });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) {}
  }

  function init() {
    renderAllDownloadCenters();
    scheduleMark();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // Small public API for QA / automation
  window.ZSiteEnhancements = {
    root: SITE_ROOT,
    openLightbox: function (img) { openLightbox(img); },
    closeLightbox: closeLightbox,
    loadDownloads: loadDownloads,
    renderDownloadCenter: renderDownloadCenter
  };
})();
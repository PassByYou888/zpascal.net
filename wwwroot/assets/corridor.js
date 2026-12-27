(function () {
  'use strict';

  var grid = document.querySelector('[data-corridor-grid]');
  if (!grid) return;

  var PAGE_SIZE = 48;
  var lang = document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  function L(zh, en) { return lang === 'en' ? en : zh; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function absSrc(src) {
    var s = String(src || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || s.charAt(0) === '/') return s;
    return '/' + s.replace(/^\.\//, '');
  }
  function repoName(v) {
    var s = String(v || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) {
      s = s.replace(/[?#].*$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
      s = s.split('/').pop() || s;
    }
    return s;
  }
  function repoUrl(v) {
    var s = String(v || '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
  }
  function normalizeItem(raw, source) {
    if (!raw || typeof raw !== 'object') return null;
    var src = absSrc(raw.src || raw.image || raw.thumb);
    if (!src) return null;
    var title = lang === 'en'
      ? (raw.title_en || raw.title || '')
      : (raw.title || raw.title_en || '');
    var repo = repoName(raw.repo || raw.repo_name || raw.repo_url || 'Z-Studio') || 'Z-Studio';
    var url = repoUrl(raw.repo_url || raw.repoUrl || raw.url || raw.link);
    return {
      id: raw.id || src,
      src: src,
      thumb: absSrc(raw.thumb || raw.src || raw.image),
      title: String(title || repo || L('运行界面截图', 'Running UI screenshot')),
      repo: repo,
      repoUrl: url,
      path: raw.path || '',
      w: Number(raw.w || raw.width) || 960,
      h: Number(raw.h || raw.height) || 600,
      source: source || raw.source || ''
    };
  }

  var allItems = [];
  var totalPages = 1;
  var page = 1;
  var lbIdx = 0;
  var lbItems = [];
  var gridTop = document.querySelector('.corridor-topbar');
  var summary = document.querySelector('[data-corridor-summary]');
  var totalEl = document.querySelector('[data-corridor-total]');
  var pagesEl = document.querySelector('[data-corridor-pages]');
  var pagers = Array.prototype.slice.call(document.querySelectorAll('[data-corridor-pager]'));
  var lightbox = document.getElementById('gallery-lightbox');
  var glImg = document.getElementById('gl-img');
  var glTitle = document.getElementById('gl-title');
  var glMeta = document.getElementById('gl-meta');
  var glRepo = document.getElementById('gl-repo');

  function pageFromUrl() {
    try {
      var p = parseInt(new URLSearchParams(window.location.search).get('page') || '1', 10);
      return isFinite(p) && p > 0 ? p : 1;
    } catch (e) { return 1; }
  }
  function setPageUrl(n, push) {
    try {
      var url = new URL(window.location.href);
      if (n > 1) url.searchParams.set('page', String(n));
      else url.searchParams.delete('page');
      var next = url.pathname + (url.search ? url.search : '') + (url.hash || '');
      if (push && window.history && history.pushState) history.pushState({ corridorPage: n }, '', next);
    } catch (e) { /* location update is optional */ }
  }

  function pagerPages(current, total) {
    var out = [1, current - 1, current, current + 1, total].filter(function (n, i, arr) {
      return n >= 1 && n <= total && arr.indexOf(n) === i;
    }).sort(function (a, b) { return a - b; });
    var seq = [];
    out.forEach(function (n, i) {
      if (i && n - out[i - 1] > 1) seq.push('…');
      seq.push(n);
    });
    return seq;
  }

  function renderPager(el, current, total) {
    if (!el) return;
    var html = '';
    html += '<button class="corridor-pg-btn" type="button" data-corridor-goto="' + (current - 1) + '"' + (current <= 1 ? ' disabled' : '') + ' aria-label="' + esc(L('上一页', 'Previous page')) + '">‹ <span class="corridor-pg-text">' + esc(L('上一页', 'Prev')) + '</span></button>';
    pagerPages(current, total).forEach(function (n) {
      if (n === '…') {
        html += '<span class="corridor-pg-ellipsis" aria-hidden="true">…</span>';
      } else {
        html += '<button class="corridor-pg-btn' + (n === current ? ' active' : '') + '" type="button" data-corridor-goto="' + n + '"' + (n === current ? ' aria-current="page" disabled' : '') + ' aria-label="' + esc(L('第 ' + n + ' 页', 'Page ' + n)) + '">' + n + '</button>';
      }
    });
    html += '<button class="corridor-pg-btn" type="button" data-corridor-goto="' + (current + 1) + '"' + (current >= total ? ' disabled' : '') + ' aria-label="' + esc(L('下一页', 'Next page')) + '"><span class="corridor-pg-text">' + esc(L('下一页', 'Next')) + '</span> ›</button>';
    el.innerHTML = html;
  }

  function renderPagers() {
    pagers.forEach(function (el) { renderPager(el, page, totalPages); });
  }

  function renderGrid() {
    var start = (page - 1) * PAGE_SIZE;
    var items = allItems.slice(start, start + PAGE_SIZE);
    lbItems = items;
    if (!items.length) {
      grid.innerHTML = '<div class="corridor-state">' + esc(L('暂无可展示的运行界面截图。', 'No running UI screenshots available yet.')) + '</div>';
      return;
    }
    grid.innerHTML = items.map(function (it, idx) {
      var alt = it.repo + ' · ' + it.title + L(' 真实运行截图', ' real UI screenshot');
      var w = Math.max(1, Math.round(it.w || 960));
      var h = Math.max(1, Math.round(it.h || 600));
      return '<article class="gallery-card corridor-card">' +
        '<a class="gallery-item" href="' + esc(it.src) + '" data-corridor-open="' + idx + '" aria-label="' + esc(L('放大查看 ', 'Enlarge ') + alt) + '">' +
          '<img src="' + esc(it.thumb || it.src) + '" alt="' + esc(alt) + '" loading="lazy" decoding="async" width="' + w + '" height="' + h + '">' +
        '</a>' +
        '<div class="gallery-meta">' +
          '<b title="' + esc(it.title) + '">' + esc(it.title) + '</b>' +
          '<small>' + esc(it.repo) + '</small>' +
        '</div>' +
      '</article>';
    }).join('');
  }

  function updateMeta() {
    if (totalEl) totalEl.textContent = String(allItems.length);
    if (pagesEl) pagesEl.textContent = String(totalPages);
    if (summary) {
      summary.innerHTML = L(
        '第 <b>' + page + '</b> / <b>' + totalPages + '</b> 页 · 共 <b>' + allItems.length + '</b> 张截图 · 每页 ' + PAGE_SIZE + ' 张',
        'Page <b>' + page + '</b> / <b>' + totalPages + '</b> · <b>' + allItems.length + '</b> screenshots · ' + PAGE_SIZE + ' per page'
      );
    }
  }

  function render(updateHistory) {
    totalPages = Math.max(1, Math.ceil(allItems.length / PAGE_SIZE));
    page = Math.max(1, Math.min(totalPages, page));
    renderGrid();
    updateMeta();
    renderPagers();
    if (updateHistory) setPageUrl(page, true);
  }

  function goToPage(n, push) {
    var next = Math.max(1, Math.min(totalPages, n));
    if (next === page) return;
    page = next;
    render(false);
    setPageUrl(page, push !== false);
    if (gridTop && gridTop.scrollIntoView) {
      try { gridTop.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { gridTop.scrollIntoView(); }
    }
  }

  // ---------- Lightbox ----------
  function updateLightbox() {
    if (!lightbox || !lbItems.length) return;
    var it = lbItems[lbIdx % lbItems.length];
    if (!it) return;
    if (glImg) { glImg.src = it.src; glImg.alt = it.repo + ' · ' + it.title; }
    if (glTitle) glTitle.textContent = it.title;
    if (glMeta) glMeta.textContent = it.repo + (it.path ? ' · ' + it.path : '');
    if (glRepo) {
      if (it.repoUrl) {
        glRepo.href = it.repoUrl;
        glRepo.style.display = '';
        glRepo.textContent = L('查看来源仓库 ↗', 'Open source repository ↗');
      } else {
        glRepo.removeAttribute('href');
        glRepo.style.display = 'none';
      }
    }
  }
  function openLightbox(idx) {
    if (!lightbox) return;
    lbIdx = idx;
    updateLightbox();
    lightbox.hidden = false;
    document.body.classList.add('lightbox-open');
    var closeBtn = lightbox.querySelector('[data-gl-close]');
    if (closeBtn && closeBtn.focus) closeBtn.focus();
  }
  function closeLightbox() {
    if (!lightbox) return;
    lightbox.hidden = true;
    document.body.classList.remove('lightbox-open');
    if (glImg) glImg.src = '';
  }

  grid.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('[data-corridor-open]') : null;
    if (!a) return;
    e.preventDefault();
    openLightbox(parseInt(a.getAttribute('data-corridor-open'), 10) || 0);
  });
  pagers.forEach(function (el) {
    el.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-corridor-goto]') : null;
      if (!btn || btn.disabled) return;
      var n = parseInt(btn.getAttribute('data-corridor-goto'), 10);
      if (isFinite(n)) goToPage(n, true);
    });
  });
  if (lightbox) {
    var closeBtn = lightbox.querySelector('[data-gl-close]');
    var prevBtn = lightbox.querySelector('[data-gl-prev]');
    var nextBtn = lightbox.querySelector('[data-gl-next]');
    if (closeBtn) closeBtn.addEventListener('click', closeLightbox);
    if (prevBtn) prevBtn.addEventListener('click', function () {
      if (!lbItems.length) return;
      lbIdx = (lbIdx - 1 + lbItems.length) % lbItems.length;
      updateLightbox();
    });
    if (nextBtn) nextBtn.addEventListener('click', function () {
      if (!lbItems.length) return;
      lbIdx = (lbIdx + 1) % lbItems.length;
      updateLightbox();
    });
    lightbox.addEventListener('click', function (e) { if (e.target === lightbox) closeLightbox(); });
    document.addEventListener('keydown', function (e) {
      if (lightbox.hidden) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft' && lbItems.length) { lbIdx = (lbIdx - 1 + lbItems.length) % lbItems.length; updateLightbox(); }
      else if (e.key === 'ArrowRight' && lbItems.length) { lbIdx = (lbIdx + 1) % lbItems.length; updateLightbox(); }
    });
  }
  if (window.addEventListener) {
    window.addEventListener('popstate', function () {
      page = pageFromUrl();
      render(false);
    });
  }

  // ---------- Load all screenshots ----------
  function loadJson(url, optional) {
    return fetch(url, { headers: { 'Accept': 'application/json' }, cache: optional ? 'force-cache' : 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('http ' + r.status); return r.json(); });
  }

  if (summary) summary.textContent = L('正在载入全部运行界面截图…', 'Loading all running UI screenshots…');

  Promise.all([
    loadJson('/assets/gallery.json', true).catch(function () { return { items: [] }; }),
    loadJson('/api/site/content.json', false).catch(function () { return { gallery: [] }; })
  ]).then(function (res) {
    var manifest = res[0] || {};
    var content = res[1] || {};
    var seen = {};
    var merged = [];
    function add(raw, source) {
      var it = normalizeItem(raw, source);
      if (!it) return;
      var key = it.src;
      if (seen[key]) return;
      seen[key] = 1;
      merged.push(it);
    }
    (Array.isArray(manifest.items) ? manifest.items : []).forEach(function (it) { add(it, 'manifest'); });
    (Array.isArray(content.gallery) ? content.gallery : []).forEach(function (it) { add(it, 'pushed'); });
    merged.sort(function (a, b) {
      var r = String(a.repo).localeCompare(String(b.repo), 'en', { sensitivity: 'base', numeric: true });
      if (r) return r;
      var t = String(a.title).localeCompare(String(b.title), 'en', { sensitivity: 'base', numeric: true });
      if (t) return t;
      return String(a.src).localeCompare(String(b.src), 'en');
    });
    allItems = merged;
    page = pageFromUrl();
    var beforeRenderPage = page;
    render(false);
    if (beforeRenderPage > totalPages) setPageUrl(page, false);
  }).catch(function () {
    if (summary) summary.textContent = L('截图清单加载失败，请稍后刷新重试。', 'Failed to load screenshots. Please refresh and try again.');
    grid.innerHTML = '<div class="corridor-state">' + esc(L('截图清单加载失败，请稍后刷新重试。', 'Failed to load screenshots. Please refresh and try again.')) + '</div>';
  });
})();
/* ==========================================================================
   Z-Studio — one-click distribution (dist.html + global distribute buttons)
   - Reads assets/distribution.json
   - Capability / solution / Z-series module detail pages with copyable URL
   - Works on any domain and under any deployment directory (relative URLs)
   ========================================================================== */
(function () {
  'use strict';

  var LANG = document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
  var BASE = /\/capability\//.test(window.location.pathname) ? '../' : '';
  var DB = null;
  var DB_EXACT = null;
  var DB_MAP = null;
  var DB_PROMISE = null;
  var LIVE_PROMISE = null;
  var modalRoot = null;
  var lightboxRoot = null;
  var lightboxState = { shots: [], index: 0 };

  function T(zh, en) { return LANG === 'en' ? en : zh; }
  function resolveSiteTokens(value) {
    var str = String(value == null ? '' : value);
    if (str.indexOf('__SITE_') === -1) return str;
    var hostTok = '__SITE_' + 'HOST__';
    var originTok = '__SITE_' + 'ORIGIN__';
    var host = window.location.host || '';
    var origin = window.location.origin || (window.location.protocol + '//' + host);
    return str.split(hostTok).join(host).split(originTok).join(origin);
  }
  function esc(value) {
    return resolveSiteTokens(value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function safeUrl(url) {
    if (!url) return '#';
    url = String(url);
    if (/^(https?:|mailto:|news:|#)/i.test(url)) return url;
    if (/^javascript:|^data:/i.test(url)) return '#';
    return url;
  }
  function dictEn(zh) {
    var d = window.ZSTUDIO_EN || {};
    var v = d[String(zh == null ? '' : zh).trim()];
    return (typeof v === 'string' && v && v !== zh) ? v : '';
  }
  function pick(obj, base) {
    obj = obj || {};
    if (LANG === 'en' && obj[base + '_en']) return resolveSiteTokens(obj[base + '_en']);
    var zh = obj[base];
    if (zh !== undefined && zh !== null && String(zh) !== '') {
      if (LANG === 'en') { var tr = dictEn(String(zh)); if (tr) return resolveSiteTokens(tr); }
      return resolveSiteTokens(zh);
    }
    if (obj[base + '_en']) return resolveSiteTokens(obj[base + '_en']);
    return '';
  }
  function pickArr(obj, base, baseEn) {
    obj = obj || {};
    if (LANG === 'en') {
      var en = obj[baseEn || (base + '_en')];
      return Array.isArray(en) ? en : [];
    }
    return Array.isArray(obj[base]) ? obj[base] : [];
  }
  function kindLabel(item) {
    if (!item) return '';
    if (LANG === 'en') return item.kind_label_en || dictEn(item.kind_label || '') || item.kind_label || item.kind || '';
    return item.kind_label || item.kind || '';
  }
  function typeLabel(item) {
    if (!item) return '';
    return LANG === 'en' ? (item.type_en || dictEn(item.type || '') || item.type || '') : (item.type || '');
  }
  function shotTitle(s) {
    if (LANG === 'en') {
      if (s.title_en) return s.title_en;
      if (s.repo) return s.repo + (s.path ? ' · ' + s.path : '');
      return s.title || '';
    }
    return s.title || s.repo || '';
  }
  function shotMeta(s) {
    if (s.kind === 'cover') return T('官方界面封面', 'Official UI cover');
    return [s.repo, s.path].filter(Boolean).join(' · ') || s.repo || '';
  }
  function trText(zh, en) { return LANG === 'en' ? en : zh; }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function loadDB() {
    if (!DB_PROMISE) {
      DB_PROMISE = fetch(BASE + 'assets/distribution.json', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('distribution http ' + r.status); return r.json(); })
        .then(function (db) {
          DB = db || { items: [] };
          DB_EXACT = {};
          DB_MAP = {};
          (DB.items || []).forEach(function (it) {
            if (!it || !it.id) return;
            // Exact, case-sensitive ids win (e.g. capability slug "zchinese" vs
            // module repository id "zChinese"); the lowercase map is a fallback.
            DB_EXACT[String(it.id)] = it;
            DB_MAP[String(it.id).toLowerCase()] = DB_MAP[String(it.id).toLowerCase()] || it;
            if (it.repo_name) DB_MAP[String(it.repo_name).toLowerCase()] = DB_MAP[String(it.repo_name).toLowerCase()] || it;
          });
          return DB;
        });
    }
    return DB_PROMISE;
  }
  function resolveItem(id) {
    if (!DB || !id) return null;
    var raw = String(id).trim();
    if (!raw) return null;
    if (DB_EXACT && DB_EXACT[raw]) return DB_EXACT[raw];
    var noPrefix = raw.replace(/^(repo:|cap:|sol:|module:)/i, '');
    if (DB_EXACT && DB_EXACT[noPrefix]) return DB_EXACT[noPrefix];
    var stripped = noPrefix.toLowerCase();
    if (DB_MAP && DB_MAP[stripped]) return DB_MAP[stripped];
    var hit = null;
    (DB.items || []).some(function (it) {
      if (String(it.slug || '').toLowerCase() === stripped || String(it.repo_name || '').toLowerCase() === stripped) {
        hit = it; return true;
      }
      return false;
    });
    return hit;
  }
  function buildDistUrl(id) {
    var item = DB ? resolveItem(id) : null;
    var canonical = item ? item.id : String(id || '');
    var u;
    try { u = new URL(BASE + 'dist.html', window.location.href); }
    catch (e) { return BASE + 'dist.html?item=' + encodeURIComponent(canonical); }
    u.search = '';
    u.hash = '';
    u.searchParams.set('item', canonical);
    if (LANG === 'en') u.searchParams.set('lang', 'en');
    var ref = '';
    try { if (window.ZShare && window.ZShare.visitorRef) ref = window.ZShare.visitorRef(); } catch (err) {}
    if (ref) u.searchParams.set('ref', ref);
    return u.toString();
  }
  function loadLiveContent() {
    if (!LIVE_PROMISE) {
      LIVE_PROMISE = fetch(new URL('api/site/content.json', window.location.href).toString(), {
        headers: { 'Accept': 'application/json' }, cache: 'no-store'
      }).then(function (r) { if (!r.ok) throw new Error('live content http ' + r.status); return r.json(); })
        .catch(function () { return null; });
    }
    return LIVE_PROMISE;
  }
  function mergeLiveShots(item, live) {
    if (!item || !live || !Array.isArray(live.gallery)) return;
    var repos = [];
    if (item.repo_name) repos.push(item.repo_name);
    if (item.module && item.module.name) repos.push(item.module.name);
    (item.modules || []).forEach(function (m) { if (m.repo_name) repos.push(m.repo_name); });
    (item.capabilities || []).forEach(function (c) { var sub = resolveItem(c.id); if (sub && sub.repo_name) repos.push(sub.repo_name); });
    if (!repos.length) return;
    if (!Array.isArray(item.screenshots)) item.screenshots = [];
    var seen = {};
    item.screenshots.forEach(function (s) { if (s && s.src) seen[s.src] = 1; });
    live.gallery.forEach(function (g) {
      if (!g || !g.src || repos.indexOf(g.repo) === -1 || seen[g.src]) return;
      seen[g.src] = 1;
      item.screenshots.push({
        src: g.src,
        title: g.title || g.repo || 'Screenshot',
        title_en: g.title_en || '',
        repo: g.repo || item.repo_name || '',
        kind: 'pushed'
      });
    });
  }

  /* ----------------------------------------------------------------------
     Global distribution dialog (used by all one-click-distribute buttons)
     ---------------------------------------------------------------------- */
  function ensureModal() {
    if (modalRoot) return modalRoot;
    modalRoot = document.createElement('div');
    modalRoot.className = 'dist-modal';
    modalRoot.id = 'dist-modal';
    modalRoot.hidden = true;
    modalRoot.innerHTML = '<div class="dist-modal-backdrop" data-dist-modal-close="1"></div>' +
      '<div class="dist-modal-card" role="dialog" aria-modal="true" aria-labelledby="dist-modal-title">' +
      '<button class="dist-modal-x" type="button" aria-label="' + esc(T('关闭', 'Close')) + '" data-dist-modal-close="1">×</button>' +
      '<div class="dist-modal-kicker">' + esc(T('一键分发 · 复制地址即可发送', 'One-click distribution · copy & send')) + '</div>' +
      '<h2 id="dist-modal-title"></h2>' +
      '<p class="dist-modal-desc">' + esc(T('打开这个地址即可看到：真实项目截图、GitHub / Gitee 精确仓库地址、Demo 展示页，以及对应的 Z 系模块 / 库地址。', 'Open this URL to see real screenshots, exact GitHub / Gitee repository URLs, the demo page and the matching Z-Series module / library links.')) + '</p>' +
      '<div class="dist-modal-url-row"><input type="text" readonly class="dist-modal-url" aria-label="' + esc(T('分发地址', 'Distribution URL')) + '" data-dist-modal-url><button type="button" class="btn btn-primary btn-sm" data-dist-modal-copy="1">' + esc(T('再次复制', 'Copy again')) + '</button></div>' +
      '<p class="dist-modal-status" data-dist-modal-status aria-live="polite"></p>' +
      '<div class="dist-modal-actions">' +
      '<a class="btn btn-dark btn-sm" data-dist-modal-open target="_blank" rel="noopener">' + esc(T('打开分发页 ↗', 'Open distribution page ↗')) + '</a>' +
      '<a class="btn btn-ghost btn-sm" href="' + esc(BASE + 'dist.html') + '">' + esc(T('浏览全部分发目录', 'Browse all shareable items')) + '</a>' +
      '</div>' +
      '<p class="dist-modal-foot">' + esc(T('链接不绑定固定域名，可随站点一起搬迁；带上当前访客匿名推荐码。', 'Links are domain-agnostic and portable with the site; the current anonymous referral code is appended.')) + '</p>' +
      '</div>';
    document.body.appendChild(modalRoot);
    modalRoot.addEventListener('click', function (e) {
      var close = e.target.closest && e.target.closest('[data-dist-modal-close]');
      if (close) closeModal();
      var copyBtn = e.target.closest && e.target.closest('[data-dist-modal-copy]');
      if (copyBtn) {
        var url = modalRoot.querySelector('[data-dist-modal-url]').value;
        copyText(url).then(function (ok) {
          var status = modalRoot.querySelector('[data-dist-modal-status]');
          if (status) status.textContent = ok ? T('已复制 ✓ 直接粘贴即可发送', 'Copied ✓ paste and send') : T('复制失败，请手动选中上方地址复制', 'Copy failed — select the URL above and copy manually');
        });
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modalRoot && !modalRoot.hidden) closeModal();
    });
    return modalRoot;
  }
  function closeModal() {
    if (!modalRoot) return;
    modalRoot.hidden = true;
    document.body.classList.remove('dist-modal-open');
  }
  function openDistDialog(id) {
    var modal = ensureModal();
    var url = buildDistUrl(id);
    var title = resolveItem(id) ? pick(resolveItem(id), 'title') : String(id || '');
    var kind = resolveItem(id) ? kindLabel(resolveItem(id)) : '';
    modal.querySelector('#dist-modal-title').textContent = title + (kind ? ' · ' + kind : '');
    var input = modal.querySelector('[data-dist-modal-url]');
    input.value = url;
    var open = modal.querySelector('[data-dist-modal-open]');
    open.href = url;
    var status = modal.querySelector('[data-dist-modal-status]');
    status.textContent = T('正在复制地址…', 'Copying URL…');
    modal.hidden = false;
    document.body.classList.add('dist-modal-open');
    function applyCopied(ok) {
      status.textContent = ok ? T('地址已复制 ✓ 直接粘贴即可发送', 'URL copied ✓ paste and send') : T('自动复制未成功，请手动选中上方地址复制', 'Automatic copy did not succeed — select the URL above and copy manually');
    }
    copyText(url).then(applyCopied);
    // Buttons can be clicked on any page before the database has been fetched;
    // load it lazily so the dialog shows the proper title and canonical URL.
    if (!DB) {
      loadDB().then(function () {
        var item = resolveItem(id);
        if (!item) return;
        var canonical = buildDistUrl(item.id);
        modal.querySelector('#dist-modal-title').textContent = pick(item, 'title') + ' · ' + kindLabel(item);
        input.value = canonical;
        open.href = canonical;
        if (canonical !== url) copyText(canonical).then(applyCopied);
      }).catch(function () {});
    }
  }
  function setButtonCopied(btn, ok) {
    if (!btn) return;
    var original = btn.getAttribute('data-dist-original-label');
    if (!original) {
      original = btn.textContent;
      btn.setAttribute('data-dist-original-label', original);
    }
    btn.textContent = ok ? T('已复制 ✓', 'Copied ✓') : T('请手动复制', 'Copy manually');
    btn.classList.add('is-copied');
    clearTimeout(btn._distTimer);
    btn._distTimer = setTimeout(function () {
      btn.textContent = original;
      btn.classList.remove('is-copied');
    }, 2200);
  }

  /* ----------------------------------------------------------------------
     Shared markup helpers
     ---------------------------------------------------------------------- */
  function iconExternal() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>';
  }
  function iconCopy() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';
  }
  function shotByline(item, shots) {
    var n = (shots || []).length;
    if (item.kind === 'solution') return T(n + ' 张真实界面截图 · 覆盖 ' + item.modules.length + ' 个 Z 系模块', n + ' real UI screenshots · covering ' + item.modules.length + ' Z-Series modules');
    if (item.kind === 'module') return T(n + ' 张真实界面截图 · 来自 ' + item.id + ' 仓库', n + ' real UI screenshots · from the ' + item.id + ' repository');
    return T(n + ' 张真实界面截图 · 来自 ' + item.id + ' 与 ' + (item.module && item.module.name ? item.module.name : 'Z 系图库'), n + ' real UI screenshots · from the ' + item.id + ' page and Z-Series gallery');
  }
  function githubAndGiteeButtons(item) {
    var html = '';
    if (item.github) {
      html += '<a class="btn btn-dark dist-repo-btn" href="' + esc(safeUrl(item.github)) + '" target="_blank" rel="noopener">' +
        '<span class="dist-btn-mark">GH</span>' + T('GitHub 仓库', 'GitHub repo') + iconExternal() + '</a>';
    }
    if (item.gitee) {
      html += '<a class="btn btn-outline dist-repo-btn" href="' + esc(safeUrl(item.gitee)) + '" target="_blank" rel="noopener">' +
        '<span class="dist-btn-mark">GT</span>' + T('Gitee 仓库', 'Gitee repo') + iconExternal() + '</a>';
    } else {
      html += '<span class="dist-missing-link" title="' + esc(T('Gitee 上暂未建立该仓库镜像，GitHub 仓库可直接访问', 'This repository is not mirrored on Gitee yet; the GitHub repository is available')) + '">' +
        T('Gitee 镜像暂未建立', 'Gitee mirror not yet available') + '</span>';
    }
    return html;
  }
  function quickReposHtml(item) {
    var links = [];
    if (item.kind === 'solution') {
      (item.modules || []).forEach(function (m) {
        if (m.github) links.push({ label: 'GitHub · ' + m.name, url: m.github, kind: 'github' });
        if (m.gitee) links.push({ label: 'Gitee · ' + m.name, url: m.gitee, kind: 'gitee' });
      });
    } else {
      if (item.github) links.push({ label: 'GitHub · ' + (item.repo_name || item.module && item.module.name || item.id), url: item.github, kind: 'github' });
      if (item.gitee) links.push({ label: 'Gitee · ' + (item.repo_name || item.module && item.module.name || item.id), url: item.gitee, kind: 'gitee' });
    }
    if (!links.length) return '';
    var html = '<div class="dist-quick-repos"><span class="dist-quick-repos-label">' + esc(T('开源仓库直达', 'Repository direct links')) + '</span>';
    links.forEach(function (l) {
      html += '<a class="dist-quick-pill dist-quick-' + l.kind + '" href="' + esc(safeUrl(l.url)) + '" target="_blank" rel="noopener">' + esc(l.label) + ' ' + iconExternal() + '</a>';
    });
    html += '</div>';
    return html;
  }

  /* ----------------------------------------------------------------------
     Detail page rendering
     ---------------------------------------------------------------------- */
  function renderDetail(app, item, db) {
    var title = pick(item, 'title');
    var headline = pick(item, 'headline');
    var summary = pick(item, 'summary');
    var subtitle = pick(item, 'subtitle');
    var shots = (item.screenshots || []).filter(function (s) { return s && s.src; });
    var kind = item.kind;
    var moduleLine = '';
    if (kind === 'solution') {
      var repoCount = (item.links || []).filter(function (l) { return l.kind === 'github'; }).length;
      moduleLine = T((item.modules || []).length + ' 个 Z 系模块 / 库 · ' + repoCount + ' 个开源仓库', (item.modules || []).length + ' Z-Series modules / libraries · ' + repoCount + ' open-source repositories');
    } else if (item.module && item.module.name) {
      moduleLine = T('Z 系模块 / 库 · ' + item.module.name + ' · ' + typeLabel(item), 'Z-Series module / library · ' + item.module.name + ' · ' + typeLabel(item));
    }
    var url = buildDistUrl(item.id);
    var demo = item.demo || { url: item.page || '#', label: 'Demo', label_en: 'Demo' };
    var demoLabel = LANG === 'en' ? (demo.label_en || demo.label || 'Demo') : (demo.label || 'Demo');
    var metaChips = [];
    metaChips.push(typeLabel(item));
    metaChips.push(pick(item, 'category_name'));
    if (item.platform) metaChips.push(LANG === 'en' ? (item.platform_en || item.platform) : item.platform);
    if (item.status) metaChips.push(LANG === 'en' ? (item.status_en || item.status) : item.status);
    if (kind === 'module') metaChips.push(T((item.screenshots || []).length + ' 张截图', (item.screenshots || []).length + ' screenshots'));
    if (kind === 'capability') metaChips.push(T('能力目录条目', 'Capability catalog item'));
    metaChips = metaChips.filter(Boolean);

    var heroShot = shots[0] || null;
    var html = '';
    html += '<nav class="dist-breadcrumb" aria-label="breadcrumb"><a href="index.html">' + esc(T('首页', 'Home')) + '</a><span>/</span><a href="dist.html">' + esc(T('一键分发', 'One-click distribution')) + '</a><span>/</span><span>' + esc(kindLabel(item)) + '</span></nav>';
    html += '<section class="dist-hero">';
    html += '<div class="dist-hero-grid">';
    html += '<div class="dist-hero-copy">';
    html += '<div class="dist-kicker"><span class="dist-kind-badge dist-kind-' + esc(kind) + '">' + esc(kindLabel(item)) + '</span><span class="dist-module-badge">' + esc(moduleLine) + '</span></div>';
    html += '<h1>' + esc(title) + '</h1>';
    if (headline && headline !== title) html += '<p class="dist-headline">' + esc(headline) + '</p>';
    if (subtitle && subtitle !== headline) html += '<p class="dist-subline">' + esc(subtitle) + '</p>';
    html += '<p class="dist-summary">' + esc(summary) + '</p>';
    html += '<div class="dist-url-box"><div class="dist-url-box-head"><span>' + esc(T('本页分发地址', 'Shareable URL for this page')) + '</span><small>' + esc(T('复制即可发送', 'Copy and send')) + '</small></div>';
    html += '<div class="dist-url-input-row"><input type="text" readonly value="' + esc(url) + '" data-dist-url-input aria-label="' + esc(T('本页分发地址', 'Shareable URL')) + '"><button type="button" class="btn btn-primary dist-copy-main" data-dist-copy-current>' + iconCopy() + T('复制本页分发地址', 'Copy shareable URL') + '</button></div>';
    html += '<p class="dist-copy-status" data-dist-copy-status aria-live="polite">' + esc(T('打开后包含：项目截图、GitHub / Gitee 链接、Demo 展示与 Z 系模块地址。', 'Recipients get screenshots, exact GitHub / Gitee links, a demo link and Z-Series module links.')) + '</p></div>';
    html += '<div class="dist-actions"><a class="btn btn-ghost" href="' + esc(safeUrl(demo.url)) + '">' + esc(demoLabel) + ' ' + iconExternal() + '</a>';
    if (item.page && item.page !== demo.url) html += '<a class="btn btn-ghost" href="' + esc(safeUrl(item.page)) + '">' + esc(T('打开详情页', 'Open detail page')) + '</a>';
    html += '</div>';
    html += quickReposHtml(item);
    html += '<div class="dist-meta-row">';
    metaChips.forEach(function (chip) { html += '<span class="dist-meta-chip">' + esc(chip) + '</span>'; });
    html += '</div></div>';

    html += '<figure class="dist-hero-shot">';
    if (heroShot) {
      html += '<button type="button" class="dist-hero-shot-btn" data-dist-shot="0" aria-label="' + esc(T('放大查看首图', 'Enlarge cover screenshot')) + '"><img src="' + esc(safeUrl(heroShot.src)) + '" alt="' + esc(title + ' · ' + shotTitle(heroShot)) + '" width="1280" height="800" data-dist-hero-img></button>';
      html += '<figcaption><span>' + esc(shotTitle(heroShot)) + '</span><small>' + esc(shotMeta(heroShot)) + '</small></figcaption>';
    } else {
      html += '<div class="dist-hero-placeholder"><b>Z</b><span>' + esc(title) + '</span></div>';
    }
    html += '</figure></div></section>';

    html += '<div class="dist-body">';

    // capability / module narrative & repository block
    if (kind === 'capability' || kind === 'module') {
      var repoName = item.repo_name || (item.module && item.module.name) || item.id;
      var repotype = typeLabel(item);
      var aboutItems = [];
      var problem = pick(item, 'problem');
      if (problem) aboutItems.push('<div class="dist-info-card"><span class="dist-info-k">' + esc(T('要解决的问题', 'Problem')) + '</span><p>' + esc(problem) + '</p></div>');
      var highlights = pickArr(item, 'highlights', 'highlights_en');
      if (highlights.length) aboutItems.push('<div class="dist-info-card"><span class="dist-info-k">' + esc(T('能力亮点', 'Highlights')) + '</span><ul class="dist-check-list">' + highlights.map(function (h) { return '<li>' + esc(h) + '</li>'; }).join('') + '</ul></div>');
      var deliverables = pickArr(item, 'deliverables', 'deliverables_en');
      if (deliverables.length) aboutItems.push('<div class="dist-info-card"><span class="dist-info-k">' + esc(T('交付形态', 'Deliverables')) + '</span><div class="dist-chip-list">' + deliverables.map(function (d) { return '<span class="dist-chip">' + esc(d) + '</span>'; }).join('') + '</div></div>');
      var inputOutput = LANG === 'en' ? (item.input_output_en || '') : item.input_output;
      if (kind === 'capability' && inputOutput) aboutItems.push('<div class="dist-info-card dist-info-wide"><span class="dist-info-k">' + esc(T('输入与输出', 'Input & output')) + '</span><p>' + esc(inputOutput) + '</p></div>');
      if (aboutItems.length) {
        html += '<section class="dist-section"><div class="dist-section-head"><span class="dist-eyebrow">' + esc(T('能力说明', 'ABOUT THIS CAPABILITY')) + '</span><h2>' + esc(T('它能做什么，交付什么', 'What it does and what you get')) + '</h2></div><div class="dist-info-grid">' + aboutItems.join('') + '</div></section>';
      }

      html += '<section class="dist-section" id="dist-repos"><div class="dist-section-head"><span class="dist-eyebrow">' + esc(T('开源仓库与 Z 系模块', 'OPEN SOURCE & Z-SERIES MODULE')) + '</span><h2>' + esc(T('GitHub / Gitee 精确仓库与模块地址', 'Exact GitHub / Gitee repositories and module links')) + '</h2><p>' + esc(T('下面给出具体到项目仓库的地址（不是组织首页），以及与页面 Demo 的对应关系。', 'These are exact repository URLs (not organisation homepages), plus the matching demo page.')) + '</p></div>';
      html += '<article class="dist-repo-card"><div class="dist-repo-icon">Z</div><div class="dist-repo-main">';
      html += '<span class="dist-repo-role">' + esc(T('Z 系模块 / 库', 'Z-Series module / library')) + ' · ' + esc(repotype || T('模块', 'module')) + '</span>';
      html += '<h3>' + esc(repoName) + '</h3>';
      html += '<p>' + esc(summary) + '</p>';
      html += '<div class="dist-repo-actions">' + githubAndGiteeButtons(item);
      if (demo.url) html += '<a class="btn btn-ghost dist-repo-btn" href="' + esc(safeUrl(demo.url)) + '">' + esc(demoLabel) + ' ' + iconExternal() + '</a>';
      html += '</div>';
      if (kind === 'module' && item.capabilities && item.capabilities.length) {
        html += '<div class="dist-linked-caps"><span>' + esc(T('对应能力：', 'Mapped capabilities:')) + '</span>';
        item.capabilities.forEach(function (c) {
          html += '<a class="dist-cap-link" href="dist.html?item=' + encodeURIComponent(c.id) + '">' + esc(c.name) + ' · ' + esc(LANG === 'en' ? (c.title_en || c.title) : c.title) + '</a>';
        });
        html += '</div>';
      }
      var deps = LANG === 'en' ? (item.dependencies_en || '') : item.dependencies;
      if (deps) html += '<p class="dist-repo-deps"><b>' + esc(T('运行依赖', 'Dependencies')) + (LANG === 'en' ? ': ' : '：') + '</b>' + esc(deps) + '</p>';
      html += '</div></article></section>';
    }

    // solution narrative + modules
    if (kind === 'solution') {
      var outcomes = pickArr(item, 'outcomes');
      var deliverablesS = pickArr(item, 'deliverables');
      var steps = Array.isArray(item.steps) ? item.steps : [];
      html += '<section class="dist-section"><div class="dist-section-head"><span class="dist-eyebrow">' + esc(T('技术方案', 'SOLUTION BLUEPRINT')) + '</span><h2>' + esc(T('方案说明、交付结果与落地路径', 'Overview, outcomes and implementation path')) + '</h2></div>';
      html += '<div class="dist-solution-grid">';
      html += '<div class="dist-solution-col"><h3>' + esc(T('方案带来的结果', 'Outcomes')) + '</h3><ul class="dist-check-list">' + outcomes.map(function (o) { return '<li>' + esc(o) + '</li>'; }).join('') + '</ul>';
      if (deliverablesS.length) html += '<h3>' + esc(T('交付形态', 'Deliverables')) + '</h3><div class="dist-chip-list">' + deliverablesS.map(function (d) { return '<span class="dist-chip">' + esc(d) + '</span>'; }).join('') + '</div></div>';
      html += '<div class="dist-solution-col"><h3>' + esc(T('推荐落地路径', 'Recommended path')) + '</h3><ol class="dist-step-list">';
      steps.forEach(function (s, i) {
        var name = LANG === 'en' ? (s.name_en || s.name || '') : (s.name || '');
        var text = LANG === 'en' ? (s.text_en || s.text || '') : (s.text || '');
        html += '<li><span>' + esc(String(i + 1).padStart ? String(i + 1).padStart(2, '0') : ('0' + (i + 1))) + '</span><div><b>' + esc(name) + '</b><p>' + esc(text) + '</p></div></li>';
      });
      html += '</ol>';
      var note = pick(item, 'note');
      if (note) html += '<p class="dist-note">' + esc(note) + '</p>';
      html += '</div></div></section>';

      html += '<section class="dist-section" id="dist-modules"><div class="dist-section-head"><span class="dist-eyebrow">' + esc(T('方案涉及的 Z 系模块 / 库', 'Z-SERIES MODULES & LIBRARIES IN THIS SOLUTION')) + '</span><h2>' + esc(T('每个模块的真实截图、GitHub / Gitee 与 Demo', 'Real screenshots, GitHub / Gitee and demo for every module')) + '</h2></div>';
      html += '<div class="dist-modules-grid">';
      (item.modules || []).forEach(function (m) {
        var mTitle = LANG === 'en' ? (m.title_en || m.title || m.name) : (m.title || m.name);
        var mHead = LANG === 'en' ? (m.headline_en || m.headline) : (m.headline || '');
        var mSum = LANG === 'en' ? (m.summary_en || m.summary) : (m.summary || '');
        html += '<article class="dist-module-card"><a class="dist-module-thumb" href="dist.html?item=' + encodeURIComponent(m.id) + '">' +
          (m.image ? '<img src="' + esc(safeUrl(m.image)) + '" alt="' + esc(m.name) + '" loading="lazy">' : '<div class="dist-mini-placeholder">Z</div>') + '</a>' +
          '<div class="dist-module-body"><div class="dist-module-meta"><span class="dist-kind-badge dist-kind-capability">' + esc(T('能力', 'Capability')) + '</span><span>' + esc(LANG === 'en' ? (m.type_en || m.type) : m.type) + '</span></div>' +
          '<h3><a href="dist.html?item=' + encodeURIComponent(m.id) + '">' + esc(m.name) + '</a></h3>' +
          '<p class="dist-module-headline">' + esc(mHead) + '</p><p class="dist-module-summary">' + esc(mSum) + '</p>' +
          '<div class="dist-module-actions">' +
          (m.github ? '<a class="dist-mini-link" href="' + esc(safeUrl(m.github)) + '" target="_blank" rel="noopener">' + esc(T('GitHub 仓库 ↗', 'GitHub repo ↗')) + '</a>' : '') +
          (m.gitee ? '<a class="dist-mini-link" href="' + esc(safeUrl(m.gitee)) + '" target="_blank" rel="noopener">' + esc(T('Gitee 仓库 ↗', 'Gitee repo ↗')) + '</a>' : '<span class="dist-mini-muted">' + esc(T('Gitee 镜像暂未建立', 'Gitee mirror not yet available')) + '</span>') +
          '<a class="dist-mini-link" href="dist.html?item=' + encodeURIComponent(m.id) + '">' + esc(T('模块分发页 →', 'Module distribution page →')) + '</a>' +
          '</div></div></article>';
      });
      html += '</div></section>';
    }

    // screenshots
    html += '<section class="dist-section dist-shots-section" id="dist-shots"><div class="dist-section-head dist-section-head-row"><div><span class="dist-eyebrow">' + esc(T('真实项目截图', 'REAL PROJECT SCREENSHOTS')) + '</span><h2>' + esc(T('项目截图', 'Project screenshots')) + '</h2><p>' + esc(shotByline(item, shots)) + '</p></div>';
    if (item.repo_name) html += '<a class="btn btn-ghost btn-sm" href="gallery.html?repo=' + encodeURIComponent(item.repo_name) + '">' + esc(T('在图库中查看全部', 'View all in gallery')) + ' ' + iconExternal() + '</a>';
    html += '</div><div class="dist-shots-grid">';
    shots.forEach(function (s, idx) {
      html += '<figure class="dist-shot-card"><button type="button" class="dist-shot-btn" data-dist-shot="' + idx + '" aria-label="' + esc(T('放大查看：', 'Enlarge: ') + shotTitle(s)) + '">' +
        '<img src="' + esc(safeUrl(s.src)) + '" alt="' + esc(shotTitle(s)) + '" loading="lazy" decoding="async"></button>' +
        '<figcaption><b>' + esc(shotTitle(s)) + '</b><small>' + esc(shotMeta(s)) + '</small></figcaption></figure>';
    });
    html += '</div></section>';

    // related
    var relatedIds = Array.isArray(item.related) ? item.related : [];
    var related = [];
    relatedIds.forEach(function (rid) { var r = resolveItem(rid); if (r) related.push(r); });
    if (related.length) {
      html += '<section class="dist-section"><div class="dist-section-head"><span class="dist-eyebrow">' + esc(T('继续探索', 'KEEP EXPLORING')) + '</span><h2>' + esc(T('相关的 Z 系能力、模块与解决方案', 'Related Z-Series capabilities, modules and solutions')) + '</h2></div><div class="dist-related-grid">';
      related.forEach(function (r) {
        var rTitle = pick(r, 'title');
        var rHead = pick(r, 'headline');
        var rShot = (r.screenshots || [])[0];
        html += '<article class="dist-related-card"><a class="dist-related-thumb" href="dist.html?item=' + encodeURIComponent(r.id) + '">' +
          (rShot ? '<img src="' + esc(safeUrl(rShot.src)) + '" alt="' + esc(rTitle) + '" loading="lazy">' : '<div class="dist-mini-placeholder">Z</div>') + '</a>' +
          '<div class="dist-related-body"><span class="dist-kind-badge dist-kind-' + esc(r.kind) + '">' + esc(kindLabel(r)) + '</span>' +
          '<h3><a href="dist.html?item=' + encodeURIComponent(r.id) + '">' + esc(rTitle) + '</a></h3>' +
          '<p>' + esc(rHead) + '</p>' +
          '<div class="dist-related-actions"><a class="dist-mini-link" href="dist.html?item=' + encodeURIComponent(r.id) + '">' + esc(T('查看分发页 →', 'Open distribution page →')) + '</a>' +
          '<button type="button" class="dist-mini-copy" data-dist-copy-item="' + esc(r.id) + '">' + esc(T('复制地址', 'Copy URL')) + '</button></div></div></article>';
      });
      html += '</div></section>';
    }

    // bottom CTA
    html += '<section class="dist-cta-band"><div><span class="dist-eyebrow">' + esc(T('一键分发', 'ONE-CLICK DISTRIBUTION')) + '</span><h2>' + esc(T('把需要的项目，直接发给需要的人', 'Send the right project to the right person')) + '</h2><p>' + esc(T('复制本页地址，粘贴到聊天、邮件或文档里即可。打开后就是真实截图、GitHub / Gitee 仓库、Demo 与 Z 系模块地址。', 'Copy this page URL and paste it into chat, email or docs. Recipients get real screenshots, GitHub / Gitee repositories, a demo and Z-Series module links.')) + '</p></div><div class="dist-cta-band-actions"><button type="button" class="btn btn-primary" data-dist-copy-current>' + iconCopy() + T('复制本页分发地址', 'Copy shareable URL') + '</button><a class="btn btn-ghost" href="dist.html">' + esc(T('浏览全部分发目录 →', 'Browse all shareable items →')) + '</a></div></section>';
    html += '</div>';

    app.innerHTML = html;
    bindDetail(app, item, url, shots);
  }

  function bindDetail(app, item, url, shots) {
    document.body.setAttribute('data-dist-item', item.id);
    document.body.setAttribute('data-dist-kind', item.kind);
    var langSuffix = LANG === 'en' ? ' · English' : '';
    document.title = pick(item, 'title') + ' · ' + kindLabel(item) + T(' · 一键分发 · Z-Studio', ' · One-click distribution · Z-Studio') + langSuffix;
    var desc = document.querySelector('meta[name="description"]');
    if (desc) desc.setAttribute('content', pick(item, 'title') + ' · ' + (pick(item, 'summary') || '').slice(0, 150));
    var ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', document.title);
    var ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc) ogDesc.setAttribute('content', pick(item, 'summary') || '');
    var ogUrl = document.querySelector('meta[property="og:url"]');
    if (ogUrl) ogUrl.setAttribute('content', url);
    var ogImg = document.querySelector('meta[property="og:image"]');
    if (ogImg && shots && shots[0]) {
      try { ogImg.setAttribute('content', new URL(shots[0].src, window.location.href).toString()); } catch (e) {}
    }
    var canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      try {
        var c = new URL(window.location.href);
        c.search = '?item=' + encodeURIComponent(item.id) + (LANG === 'en' ? '&lang=en' : '');
        c.hash = '';
        canonical.setAttribute('href', c.toString());
      } catch (e) {}
    }
    if (window.ZShare && window.ZShare.setContext) {
      var shareTitle = pick(item, 'title') + ' · ' + kindLabel(item) + ' · Z-Studio';
      var shareText = LANG === 'en'
        ? 'One-click distribution from Z-Studio: ' + pick(item, 'title') + ' — real screenshots, exact GitHub / Gitee repositories, demo and Z-Series module links.'
        : '来自 Z-Studio 的一键分发：' + pick(item, 'title') + '，包含真实项目截图、GitHub / Gitee 仓库、Demo 与 Z 系模块地址。';
      window.ZShare.setContext({ title: shareTitle, text: shareText });
    }

    var inputs = app.querySelectorAll('[data-dist-url-input]');
    Array.prototype.forEach.call(inputs, function (inp) {
      inp.value = url;
      inp.addEventListener('focus', function () { try { inp.select(); } catch (e) {} });
    });
    var copyBtns = app.querySelectorAll('[data-dist-copy-current]');
    function doCopy(btn) {
      var currentUrl = buildDistUrl(item.id);
      copyText(currentUrl).then(function (ok) {
        var status = app.querySelector('[data-dist-copy-status]');
        if (status) {
          status.textContent = ok ? T('地址已复制 ✓ 直接粘贴即可发送；打开后包含项目截图、GitHub / Gitee 仓库、Demo 与 Z 系模块地址。', 'URL copied ✓ paste and send; it opens real screenshots, exact GitHub / Gitee repositories, demo and Z-Series module links.') : T('自动复制未成功，请选中上方的本页分发地址手动复制。', 'Automatic copy failed — select the shareable URL above and copy manually.');
          status.classList.toggle('is-error', !ok);
        }
        setButtonCopied(btn, ok);
      });
    }
    Array.prototype.forEach.call(copyBtns, function (btn) {
      btn.addEventListener('click', function () { doCopy(btn); });
    });

    // Screenshot lightbox
    Array.prototype.forEach.call(app.querySelectorAll('[data-dist-shot]'), function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        openLightbox(shots, Number(btn.getAttribute('data-dist-shot')) || 0);
      });
    });
    // Hide any broken screenshot gracefully (keeps layout clean if a future
    // pushed image is removed between data builds).
    Array.prototype.forEach.call(app.querySelectorAll('.dist-shot-card img, .dist-module-thumb img, .dist-related-thumb img'), function (img) {
      img.addEventListener('error', function () {
        var card = img.closest('.dist-shot-card, .dist-module-card, .dist-related-card');
        if (card) card.classList.add('is-broken-image');
      });
    });
  }

  /* ----------------------------------------------------------------------
     Screenshot lightbox
     ---------------------------------------------------------------------- */
  function ensureLightbox() {
    if (lightboxRoot) return lightboxRoot;
    lightboxRoot = document.createElement('div');
    lightboxRoot.className = 'dist-lightbox';
    lightboxRoot.id = 'dist-lightbox';
    lightboxRoot.hidden = true;
    lightboxRoot.innerHTML = '<button type="button" class="dist-lb-close" data-dist-lb-close="1" aria-label="' + esc(T('关闭', 'Close')) + '">×</button>' +
      '<button type="button" class="dist-lb-prev" data-dist-lb-prev="1" aria-label="' + esc(T('上一张', 'Previous')) + '">‹</button>' +
      '<button type="button" class="dist-lb-next" data-dist-lb-next="1" aria-label="' + esc(T('下一张', 'Next')) + '">›</button>' +
      '<figure class="dist-lb-stage"><img data-dist-lb-img alt=""><figcaption><b data-dist-lb-title></b><span data-dist-lb-meta></span></figcaption></figure>';
    document.body.appendChild(lightboxRoot);
    lightboxRoot.addEventListener('click', function (e) {
      if (e.target === lightboxRoot || (e.target.closest && e.target.closest('[data-dist-lb-close]'))) closeLightbox();
      else if (e.target.closest && e.target.closest('[data-dist-lb-prev]')) stepLightbox(-1);
      else if (e.target.closest && e.target.closest('[data-dist-lb-next]')) stepLightbox(1);
    });
    document.addEventListener('keydown', function (e) {
      if (!lightboxRoot || lightboxRoot.hidden) return;
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') stepLightbox(-1);
      else if (e.key === 'ArrowRight') stepLightbox(1);
    });
    return lightboxRoot;
  }
  function updateLightbox() {
    if (!lightboxRoot) return;
    var shots = lightboxState.shots || [];
    if (!shots.length) return;
    var s = shots[(lightboxState.index + shots.length) % shots.length];
    var img = lightboxRoot.querySelector('[data-dist-lb-img]');
    var titleEl = lightboxRoot.querySelector('[data-dist-lb-title]');
    var metaEl = lightboxRoot.querySelector('[data-dist-lb-meta]');
    img.src = s.src;
    img.alt = shotTitle(s);
    if (titleEl) titleEl.textContent = shotTitle(s);
    if (metaEl) metaEl.textContent = shotMeta(s) + (shots.length > 1 ? ' · ' + ((lightboxState.index % shots.length) + 1) + ' / ' + shots.length : '');
  }
  function openLightbox(shots, idx) {
    if (!shots || !shots.length) return;
    ensureLightbox();
    lightboxState.shots = shots;
    lightboxState.index = Math.max(0, Math.min(shots.length - 1, idx || 0));
    updateLightbox();
    lightboxRoot.hidden = false;
    document.body.classList.add('dist-lightbox-open');
  }
  function closeLightbox() {
    if (!lightboxRoot) return;
    lightboxRoot.hidden = true;
    document.body.classList.remove('dist-lightbox-open');
  }
  function stepLightbox(delta) {
    var shots = lightboxState.shots || [];
    if (!shots.length) return;
    lightboxState.index = (lightboxState.index + delta + shots.length) % shots.length;
    updateLightbox();
  }

  /* ----------------------------------------------------------------------
     Directory page (dist.html without ?item=)
     ---------------------------------------------------------------------- */
  function renderDirectory(app, db) {
    var items = db.items || [];
    var counts = db.counts || {};
    document.title = T('一键分发目录 · 复制一个地址，把项目发给需要的人 · Z-Studio', 'One-click Distribution · Copy one URL and send the right project · Z-Studio');
    var total = counts.total || items.length;
    var html = '';
    html += '<section class="dist-dir-hero"><div class="dist-dir-hero-copy"><span class="dist-eyebrow">' + esc(T('Z-STUDIO · 一键分发中心', 'Z-STUDIO · ONE-CLICK DISTRIBUTION HUB')) + '</span>';
    html += '<h1>' + esc(T('复制一个地址，把需要的项目直接发出去。', 'Copy one URL. Send the right project directly.')) + '</h1>';
    html += '<p class="dist-dir-lead">' + esc(T('每个分发地址都聚合了：真实项目截图、精确到仓库的 GitHub 与 Gitee 地址、Demo 展示页，以及它对应的 Z 系模块 / 库地址。用户粘贴链接就能看到全部，不需要再翻找。', 'Every shareable URL bundles real project screenshots, exact GitHub and Gitee repository URLs, a demo page and the matching Z-Series module / library links. Recipients paste the link and get everything in one place.')) + '</p>';
    html += '<div class="dist-dir-stats"><div><b>' + esc(String(counts.capabilities || 0)) + '</b><span>' + esc(T('项能力', 'capabilities')) + '</span></div><div><b>' + esc(String(counts.solutions || 0)) + '</b><span>' + esc(T('套解决方案', 'solutions')) + '</span></div><div><b>' + esc(String(counts.modules || 0)) + '</b><span>' + esc(T('个 Z 系模块 / 库', 'Z-Series modules / libraries')) + '</span></div><div><b>' + esc(String(counts.screenshots || 0)) + '</b><span>' + esc(T('张关联截图', 'linked screenshots')) + '</span></div></div>';
    html += '</div><div class="dist-dir-hero-note"><span class="dist-kind-badge dist-kind-module">' + esc(T('任意域名可用', 'Any domain')) + '</span><p>' + esc(T('分发链接使用相对路径生成，不绑定固定域名；站点搬家或更换域名后，旧地址结构仍然成立。', 'Distribution links are generated from relative paths with no fixed domain; the URL structure keeps working when the site moves or changes domain.')) + '</p></div></section>';
    html += '<section class="dist-dir-controls"><div class="dist-dir-search-wrap"><label class="sr-only" for="dist-search">' + esc(T('搜索能力、方案、模块或仓库', 'Search capabilities, solutions, modules or repositories')) + '</label><input id="dist-search" class="dist-dir-search" type="search" data-dist-search placeholder="' + esc(T('搜索能力、解决方案、Z 系模块 / 仓库名…', 'Search capabilities, solutions, Z-Series modules / repos…')) + '" autocomplete="off"><button type="button" class="dist-dir-search-clear" data-dist-search-clear aria-label="' + esc(T('清空搜索', 'Clear search')) + '">×</button></div>';
    html += '<div class="dist-dir-filters" role="group" aria-label="' + esc(T('按类型筛选', 'Filter by type')) + '"><button type="button" class="dist-filter-chip active" data-dist-filter="all">' + esc(T('全部 ', 'All ') + total) + '</button><button type="button" class="dist-filter-chip" data-dist-filter="capability">' + esc(T('能力 ', 'Capabilities ') + (counts.capabilities || 0)) + '</button><button type="button" class="dist-filter-chip" data-dist-filter="solution">' + esc(T('解决方案 ', 'Solutions ') + (counts.solutions || 0)) + '</button><button type="button" class="dist-filter-chip" data-dist-filter="module">' + esc(T('Z 系模块 / 库 ', 'Z-Series modules ') + (counts.modules || 0)) + '</button></div></section>';
    html += '<section class="dist-dir-results"><div class="dist-dir-summary" data-dist-summary aria-live="polite"></div><div class="dist-dir-grid" data-dist-grid></div><div class="dist-dir-empty" data-dist-empty hidden><b>' + esc(T('没有找到匹配的条目', 'No matching items')) + '</b><span>' + esc(T('换个关键词，或点击“全部”查看所有可分发内容。', 'Try another keyword or click All to view every shareable item.')) + '</span></div></section>';

    app.innerHTML = html;
    var grid = app.querySelector('[data-dist-grid]');
    var summary = app.querySelector('[data-dist-summary]');
    var empty = app.querySelector('[data-dist-empty]');
    var search = app.querySelector('[data-dist-search]');
    var clearBtn = app.querySelector('[data-dist-search-clear]');
    var chips = Array.prototype.slice.call(app.querySelectorAll('[data-dist-filter]'));
    var state = { kind: 'all', q: '' };
    var params = new URLSearchParams(window.location.search);
    if (params.get('kind') && ['all', 'capability', 'solution', 'module'].indexOf(params.get('kind')) !== -1) state.kind = params.get('kind');
    if (params.get('q')) state.q = params.get('q');
    if (search) search.value = state.q;

    function matches(it, q) {
      if (!q) return true;
      var parts = [it.id, it.title, it.title_en, it.headline, it.headline_en, it.summary, it.summary_en, it.repo_name, it.type, it.type_en, it.category_name, it.category_name_en, (it.keywords || []).join(' ')];
      (it.modules || []).forEach(function (m) { parts.push(m.name, m.title, m.title_en, m.headline, m.headline_en); });
      (it.capabilities || []).forEach(function (c) { parts.push(c.name, c.title, c.title_en); });
      var hay = parts.join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    }
    function card(it) {
      var title = pick(it, 'title');
      var head = pick(it, 'headline');
      var sum = pick(it, 'summary');
      var shot = (it.screenshots || [])[0];
      var type = typeLabel(it);
      var extra = '';
      if (it.kind === 'solution') {
        var repos = (it.links || []).filter(function (l) { return l.kind === 'github'; });
        var gitees = (it.links || []).filter(function (l) { return l.kind === 'gitee'; });
        extra = T((it.modules || []).length + ' 个模块 · ' + repos.length + ' GitHub · ' + gitees.length + ' Gitee', (it.modules || []).length + ' modules · ' + repos.length + ' GitHub · ' + gitees.length + ' Gitee');
      } else if (it.gitee) {
        extra = T('GitHub + Gitee 仓库可用', 'GitHub + Gitee repositories available');
      } else {
        extra = T('GitHub 仓库可用 · Gitee 镜像未建', 'GitHub available · Gitee mirror not yet built');
      }
      var kindCls = 'dist-kind-' + esc(it.kind);
      return '<article class="dist-dir-card" data-kind="' + esc(it.kind) + '">' +
        '<a class="dist-dir-thumb" href="dist.html?item=' + encodeURIComponent(it.id) + '" aria-label="' + esc(title) + '">' +
        (shot ? '<img src="' + esc(safeUrl(shot.src)) + '" alt="' + esc(title) + ' · ' + esc(shotTitle(shot)) + '" loading="lazy" decoding="async">' : '<div class="dist-mini-placeholder">Z</div>') +
        '<span class="dist-dir-thumb-kind ' + kindCls + '">' + esc(kindLabel(it)) + '</span></a>' +
        '<div class="dist-dir-card-body"><div class="dist-dir-meta"><span>' + esc(type || kindLabel(it)) + '</span><span>' + esc(extra) + '</span></div>' +
        '<h2><a href="dist.html?item=' + encodeURIComponent(it.id) + '">' + esc(title) + '</a></h2>' +
        '<p class="dist-dir-headline">' + esc(head) + '</p>' +
        '<p class="dist-dir-desc">' + esc(sum) + '</p>' +
        '<div class="dist-dir-actions"><button type="button" class="btn btn-primary btn-sm" data-dist-copy-item="' + esc(it.id) + '">' + iconCopy() + T('复制分发地址', 'Copy URL') + '</button>' +
        '<a class="btn btn-ghost btn-sm" href="dist.html?item=' + encodeURIComponent(it.id) + '">' + esc(T('打开分发页 →', 'Open page →')) + '</a></div></div></article>';
    }
    function renderCards() {
      var q = state.q.trim().toLowerCase();
      var list = items.filter(function (it) {
        if (state.kind !== 'all' && it.kind !== state.kind) return false;
        return matches(it, q);
      });
      grid.innerHTML = list.map(card).join('');
      if (summary) summary.textContent = T('显示 ' + list.length + ' / ' + total + ' 个可分发条目' + (q || state.kind !== 'all' ? '（已筛选）' : ''), 'Showing ' + list.length + ' of ' + total + ' shareable items' + (q || state.kind !== 'all' ? ' (filtered)' : ''));
      if (empty) empty.hidden = list.length > 0;
      chips.forEach(function (chip) {
        var on = chip.getAttribute('data-dist-filter') === state.kind;
        chip.classList.toggle('active', on);
        chip.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    function syncUrl() {
      try {
        var u = new URL(window.location.href);
        if (state.kind !== 'all') u.searchParams.set('kind', state.kind); else u.searchParams.delete('kind');
        if (state.q.trim()) u.searchParams.set('q', state.q.trim()); else u.searchParams.delete('q');
        window.history.replaceState(null, '', u.toString());
      } catch (e) {}
    }
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        state.kind = chip.getAttribute('data-dist-filter') || 'all';
        syncUrl(); renderCards();
      });
    });
    if (search) {
      var timer = null;
      search.addEventListener('input', function () {
        state.q = search.value || '';
        if (clearBtn) clearBtn.hidden = !state.q;
        clearTimeout(timer);
        timer = setTimeout(function () { syncUrl(); renderCards(); }, 120);
      });
    }
    if (clearBtn) {
      clearBtn.hidden = !state.q;
      clearBtn.addEventListener('click', function () { state.q = ''; if (search) search.value = ''; clearBtn.hidden = true; syncUrl(); renderCards(); if (search) search.focus(); });
    }
    renderCards();
  }

  function renderNotFound(app, id) {
    document.title = T('未找到分发条目 · Z-Studio', 'Distribution item not found · Z-Studio');
    app.innerHTML = '<section class="dist-dir-hero dist-notfound"><span class="dist-eyebrow">' + esc(T('一键分发', 'ONE-CLICK DISTRIBUTION')) + '</span><h1>' + esc(T('没有找到这个分发条目', 'Distribution item not found')) + '</h1><p class="dist-dir-lead">' + esc(T('地址中的条目 “{id}” 不在当前分发数据库里。你可以回到分发目录重新选择，或复制分发目录首页地址。', 'The item “{id}” is not in the current distribution database. Go back to the directory to choose another item, or copy the directory URL.')) + '</p><div class="dist-actions" style="margin-top:18px"><a class="btn btn-primary" href="dist.html">' + esc(T('打开一键分发目录 →', 'Open one-click distribution directory →')) + '</a></div></section>'.replace('{id}', esc(id || ''));
  }

  /* ----------------------------------------------------------------------
     Global delegated events + initialization
     ---------------------------------------------------------------------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var copyItem = t.closest('[data-dist-copy-item]');
    if (copyItem) {
      e.preventDefault();
      e.stopPropagation();
      var cid = copyItem.getAttribute('data-dist-copy-item');
      copyText(buildDistUrl(cid)).then(function (ok) {
        if (ok) setButtonCopied(copyItem, true);
        else { setButtonCopied(copyItem, false); openDistDialog(cid); }
      });
      return;
    }
    var distBtn = t.closest('[data-distribute]');
    if (distBtn) {
      e.preventDefault();
      e.stopPropagation();
      openDistDialog(distBtn.getAttribute('data-distribute'));
    }
  }, false);

  function initDistPage() {
    var app = document.querySelector('[data-dist-app]');
    if (!app) return;
    loadDB().then(function (db) {
      var params = new URLSearchParams(window.location.search);
      var id = params.get('item');
      if (!id) { renderDirectory(app, db); return; }
      var item = resolveItem(id);
      if (!item) { renderNotFound(app, id); return; }
      loadLiveContent().then(function (live) {
        mergeLiveShots(item, live);
        renderDetail(app, item, db);
      });
    }).catch(function (err) {
      app.innerHTML = '<section class="dist-dir-hero dist-notfound"><span class="dist-eyebrow">' + esc(T('一键分发', 'ONE-CLICK DISTRIBUTION')) + '</span><h1>' + esc(T('分发数据加载失败', 'Could not load distribution data')) + '</h1><p class="dist-dir-lead">' + esc(T('请检查网络后刷新重试；如果问题持续出现，可从能力目录或解决方案页重新进入。', 'Please check your connection and reload. If the issue persists, re-enter from the capability catalog or solutions page.')) + ' (' + esc(err && err.message ? err.message : 'error') + ')</p></section>';
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDistPage);
  else initDistPage();
  if (document.querySelector('[data-distribute], [data-dist-copy-item]')) {
    loadDB().catch(function () {});
  }

  // Expose a tiny API for QA and future ops tooling.
  window.ZDist = {
    load: loadDB,
    resolve: resolveItem,
    urlFor: buildDistUrl,
    open: openDistDialog
  };
})();
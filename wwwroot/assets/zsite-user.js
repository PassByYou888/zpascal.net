/*!
 * Z-Studio 全站用户系统前端（zsite-user.js）
 * - 页头账号入口：未登录「登录」弹窗，已登录头像 + 未读数 → /im.html
 * - 全站公告条：读取 /api/site/announcements.json
 * - 会话 API：/api/auth/me、/api/auth/login、/api/auth/register、/api/auth/logout
 */
(function () {
  'use strict';
  if (window.__zuserLoaded) return;
  window.__zuserLoaded = true;

  var state = { user: null, csrf: '', unread: { messages: 0, friend_requests: 0, total: 0 }, identityRaw: { qq: '', wechat: '' }, socialRaw: { github: '', productName: '', productUrl: '' }, loaded: false };
  var listeners = [];

  function lang() {
    try {
      return (document.documentElement.lang || '').toLowerCase().indexOf('en') === 0 || document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
    } catch (e) { return 'zh'; }
  }
  function T(zh, en) { return lang() === 'en' ? en : zh; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function nameOf(u) {
    if (!u) return '';
    var dn = String(u.displayName || '').trim();
    var un = String(u.username || '').trim();
    if (lang() === 'en' && dn && /[\u3400-\u9fff]/.test(dn) && un && !/[\u3400-\u9fff]/.test(un)) return un;
    return dn || un || T('用户', 'User');
  }
  function initialOf(u) {
    var s = String(nameOf(u) || '?').trim();
    return s ? s.slice(0, 1) : '?';
  }
  function colorOf(u) { return (u && u.color) || '#176b56'; }
  function avatar(u, cls) {
    var a = el('span', 'zuser-ava' + (cls ? ' ' + cls : ''), initialOf(u));
    a.style.backgroundColor = colorOf(u);
    return a;
  }
  function api(method, path, body, csrf) {
    var opt = { method: method, credentials: 'same-origin', headers: {} };
    if (body != null) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    if (csrf) opt.headers['X-CSRF-Token'] = csrf;
    return fetch(path, opt).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        return { ok: r.ok && data && data.ok !== false, status: r.status, data: data || {} };
      });
    }).catch(function () { return { ok: false, status: 0, data: { error: 'network' } }; });
  }

  function totalUnread(u) {
    if (!u) return 0;
    // 顶栏账号与底部「消息」按钮的红色提醒只统计未读站内消息；
    // 好友申请在消息页「好友」页签有单独角标，不混入消息数字，避免出现数字却无消息可看。
    return Math.max(0, Number(u.messages || 0));
  }
  function setUnread(next) {
    if (!next) return;
    state.unread = {
      messages: Math.max(0, Number(next.messages || 0)),
      friend_requests: Math.max(0, Number(next.friend_requests || 0))
    };
    renderAccount();
    dispatch('zuser:unread', { unread: state.unread });
  }
  function dispatch(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) { /* ignore */ }
  }
  function toast(msg) {
    var t = $('[data-zuser-toast]');
    if (!t) {
      t = el('div', 'zuser-toast');
      t.setAttribute('data-zuser-toast', '');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('on'); }, 2400);
  }

  /* ---------- 全站站内消息实时小提示（已登录且页面可见时，SSE 推送，2 秒自动消失） ---------- */
  var NOTICE_MS = 2000;
  var noticeTimer = null;
  function hideNotice() {
    clearTimeout(noticeTimer);
    noticeTimer = null;
    var old = $('[data-zuser-notice]');
    if (!old) return;
    old.classList.remove('on');
    clearTimeout(old._leave);
    old._leave = setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 240);
  }
  function showNotice(pv) {
    if (!pv || !state.user) return;
    if (document.hidden || document.visibilityState === 'hidden') return;
    hideNotice();
    var stale = $('[data-zuser-notice]');
    if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
    var box = el('div', 'zuser-notice');
    box.setAttribute('data-zuser-notice', '');
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.appendChild(el('span', 'zuser-notice-ico', '✉'));
    var main = el('div', 'zuser-notice-main');
    var name = String(pv.fromName || T('站内消息', 'Message'));
    main.appendChild(el('strong', '', T('收到来自「' + name + '」的新消息', 'New message from ' + name)));
    var body = String(pv.body || '').replace(/\s+/g, ' ').trim();
    if (body.length > 64) body = body.slice(0, 64) + '…';
    if (body) main.appendChild(el('span', 'zuser-notice-body', body));
    box.appendChild(main);
    var isContact = !!(pv.fromSystem && String(pv.fromName || '').indexOf('联系站长') >= 0);
    box.appendChild(el('span', 'zuser-notice-go', T(isContact ? '查看留言 →' : '查看 →', isContact ? 'View →' : 'View →')));
    box.addEventListener('click', function () {
      hideNotice();
      if (isContact) { window.location.href = '/profile.html#contact-owner'; return; }
      window.location.href = pv.from ? ('/im.html?peer=' + encodeURIComponent(pv.from)) : '/im.html';
    });
    document.body.appendChild(box);
    requestAnimationFrame(function () { box.classList.add('on'); });
    noticeTimer = setTimeout(hideNotice, NOTICE_MS);
  }
  var noticeLastId = 0;
  function rememberNoticeId(id) {
    id = Number(id) || 0;
    if (id > noticeLastId) noticeLastId = id;
  }
  function onNoticeStreamMessage(ev) {
    var d = {};
    try { d = JSON.parse(ev.data || '{}'); } catch (e) { return; }
    var m = d && d.message;
    if (!m || d.self || !state.user) return;
    if (Number(m.to) !== Number(state.user.id)) return;
    if (Number(m.from) === Number(state.user.id)) return;
    var mid = Number(m.id) || 0;
    if (mid && mid <= noticeLastId) return;
    rememberNoticeId(mid);
    state.unread.messages = Number(state.unread.messages || 0) + 1;
    renderAccount();
    dispatch('zuser:unread', { unread: state.unread });
    if (document.hidden || document.visibilityState === 'hidden') return;
    var from = d.fromUser || {};
    var nm = from.displayName || from.username || T('站内用户', 'Site user');
    var isContact = from.username === 'zcontact' || String(nm).indexOf('联系站长') >= 0;
    showNotice({ id: mid, from: m.from, fromName: nm, fromSystem: isContact, body: m.body || '', kind: m.kind || 'text' });
  }
  var noticeStream = null;
  var noticeRetry = null;
  var noticeRetryCount = 0;
  function isImPage() {
    try { return location.pathname === '/im.html' || location.pathname === '/im'; } catch (e) { return false; }
  }
  function closeNoticeStream() {
    if (noticeRetry) { clearTimeout(noticeRetry); noticeRetry = null; }
    noticeRetryCount = 0;
    if (noticeStream) {
      var es = noticeStream;
      noticeStream = null;
      try { es.close(); } catch (e) { /* ignore */ }
    }
  }
  function scheduleNoticeRetry() {
    if (noticeRetry || !state.user || isImPage()) return;
    noticeRetryCount = Math.min(noticeRetryCount + 1, 5);
    var delay = Math.min(30000, 2000 * Math.pow(2, noticeRetryCount - 1));
    noticeRetry = setTimeout(function () {
      noticeRetry = null;
      if (state.user && !isImPage()) openNoticeStream();
    }, delay);
  }
  function openNoticeStream() {
    if (!state.user || isImPage() || !window.EventSource || noticeStream) return;
    if (noticeRetry) { clearTimeout(noticeRetry); noticeRetry = null; }
    var es;
    try { es = new EventSource('/api/im/stream'); } catch (e) { scheduleNoticeRetry(); return; }
    noticeStream = es;
    es.addEventListener('open', function () { if (noticeStream === es) noticeRetryCount = 0; });
    es.addEventListener('hello', function (ev) {
      if (noticeStream !== es) return;
      try {
        var d = JSON.parse(ev.data || '{}');
        if (d && d.unread && state.user) {
          state.unread = {
            messages: Number(d.unread.messages || 0),
            friend_requests: Number(d.unread.friend_requests || 0)
          };
          renderAccount();
          dispatch('zuser:unread', { unread: state.unread });
        }
      } catch (e) { /* ignore */ }
    });
    es.addEventListener('message', onNoticeStreamMessage);
    es.addEventListener('error', function () {
      if (noticeStream !== es) return;
      try { es.close(); } catch (e) { /* ignore */ }
      noticeStream = null;
      scheduleNoticeRetry();
    });
  }
  function syncNoticeStream() {
    if (!state.user || isImPage() || !window.EventSource) { closeNoticeStream(); hideNotice(); return; }
    if (!noticeStream && !noticeRetry) openNoticeStream();
  }
  function identityBadge(idn, mini) {
    var id = idn || { status: 'unverified', label: '身份待补全', detail: '' };
    var s = el('span', 'zid-badge' + (mini ? ' zid-mini' : '') + ' zid-' + (id.status || 'unverified'));
    s.title = id.detail || '';
    s.appendChild(el('i', '', ''));
    s.appendChild(document.createTextNode(mini
      ? (id.status === 'verified' ? '已核验' : (id.status === 'submitted' ? '已提交' : '待补全'))
      : (id.label || '身份待补全')));
    return s;
  }
  function socialBadgeNodes(user, opts) {
    opts = opts || {};
    var out = [];
    if (!user) return out;
    var raw = user.socialRaw || {};
    var gh = user.github || raw.github || '';
    var ghUrl = user.githubUrl || (gh ? 'https://github.com/' + gh : '');
    if (gh) {
      var a = el('a', 'zsoc-badge zsoc-github' + (opts.mini ? ' zsoc-mini' : ''));
      a.href = ghUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = T('GitHub 账号：' + gh + '（查看开源仓库）', 'GitHub: ' + gh + ' (repositories)');
      a.appendChild(el('span', 'zsoc-ico', 'GH'));
      a.appendChild(el('span', '', opts.mini ? 'GitHub' : 'GitHub · ' + gh));
      out.push(a);
    }
    var prod = user.product || (raw.productName ? { name: raw.productName, url: raw.productUrl || '' } : null);
    if (prod && prod.name) {
      var inner = [];
      inner.push(el('span', 'zsoc-ico', '◆'));
      inner.push(el('span', '', (opts.mini ? T('在造：', 'Building: ') : T('正在开发 · ', 'Building · ')) + prod.name));
      if (prod.url) {
        var pa = el('a', 'zsoc-badge zsoc-product' + (opts.mini ? ' zsoc-mini' : ''));
        pa.href = prod.url;
        pa.target = '_blank';
        pa.rel = 'noopener noreferrer';
        pa.title = T('正在开发的产品：' + prod.name, 'Product in progress: ' + prod.name);
        inner.forEach(function (n) { pa.appendChild(n); });
        out.push(pa);
      } else {
        var ps = el('span', 'zsoc-badge zsoc-product' + (opts.mini ? ' zsoc-mini' : ''));
        ps.title = T('正在开发的产品：' + prod.name, 'Product in progress: ' + prod.name);
        inner.forEach(function (n) { ps.appendChild(n); });
        out.push(ps);
      }
    }
    return out;
  }
  function appendSocialBadges(container, user, opts) {
    var nodes = socialBadgeNodes(user, opts);
    nodes.forEach(function (n) { container.appendChild(n); });
    return nodes.length;
  }
  var RADAR_POINTS = [[0, -1], [0.866, -0.5], [0.866, 0.5], [0, 1], [-0.866, 0.5], [-0.866, -0.5]];
  function radarSvg(profile, opts) {
    opts = opts || {};
    var size = Number(opts.size) || 220;
    var showLabels = opts.labels !== false;
    var radar = (profile && profile.radar && profile.radar.length) ? profile.radar : [];
    if (!radar.length) return null;
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'zradar' + (showLabels ? '' : ' zradar-mini'));
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', (profile.name || '社区人物画像') + ' 六维画像');
    var pad = showLabels ? Math.max(30, size * 0.22) : Math.max(4, size * 0.09);
    var cx = size / 2, cy = size / 2, r = size / 2 - pad;
    var pts = radar.map(function (row, i) {
      var ang = (-90 + i * (360 / radar.length)) * Math.PI / 180;
      return { cos: Math.cos(ang), sin: Math.sin(ang), row: row, ang: ang };
    });
    function mk(tag, attrs) {
      var n = document.createElementNS(NS, tag);
      if (attrs) Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      return n;
    }
    function ringPoints(ratio) {
      return pts.map(function (p) { return (cx + p.cos * r * ratio).toFixed(1) + ',' + (cy + p.sin * r * ratio).toFixed(1); }).join(' ');
    }
    [1, 0.75, 0.5, 0.25].forEach(function (ratio) {
      svg.appendChild(mk('polygon', { points: ringPoints(ratio), 'class': 'zradar-grid' }));
    });
    pts.forEach(function (p) {
      svg.appendChild(mk('line', { x1: cx, y1: cy, x2: (cx + p.cos * r).toFixed(1), y2: (cy + p.sin * r).toFixed(1), 'class': 'zradar-axis' }));
    });
    var dataPts = pts.map(function (p) {
      var v = Math.max(0, Math.min(100, Number(p.row.value) || 0)) / 100;
      return (cx + p.cos * r * v).toFixed(1) + ',' + (cy + p.sin * r * v).toFixed(1);
    }).join(' ');
    svg.appendChild(mk('polygon', { points: dataPts, 'class': 'zradar-area' }));
    pts.forEach(function (p) {
      var v = Math.max(0, Math.min(100, Number(p.row.value) || 0)) / 100;
      svg.appendChild(mk('circle', { cx: (cx + p.cos * r * v).toFixed(1), cy: (cy + p.sin * r * v).toFixed(1), r: showLabels ? 2.6 : 1.8, 'class': 'zradar-dot' }));
      if (!showLabels) return;
      var lr = r + Math.max(12, size * 0.055);
      var lx = cx + p.cos * lr, ly = cy + p.sin * lr;
      var anchor = Math.abs(p.cos) < 0.25 ? 'middle' : (p.cos > 0 ? 'start' : 'end');
      var t = mk('text', { x: lx.toFixed(1), y: ly.toFixed(1), 'text-anchor': anchor, 'class': 'zradar-label' });
      var t1 = mk('tspan', { x: lx.toFixed(1), dy: (ly > cy ? '-2' : '4') });
      t1.textContent = p.row.label || p.row.key || '';
      t.appendChild(t1);
      var t2 = mk('tspan', { x: lx.toFixed(1), dy: '13', 'class': 'zradar-val' });
      t2.textContent = String(Math.round(Number(p.row.value) || 0));
      t.appendChild(t2);
      svg.appendChild(t);
    });
    return svg;
  }

  function refresh() {
    return api('GET', '/api/auth/me').then(function (r) {
      state.loaded = true;
      if (r.ok && r.data && r.data.user) {
        state.user = r.data.user;
        state.csrf = r.data.csrf || '';
        state.identityRaw = (r.data.user.identityRaw) || { qq: '', wechat: '' };
        state.socialRaw = (r.data.user.socialRaw) || { github: '', productName: '', productUrl: '' };
        state.unread = {
          messages: (r.data.unread && r.data.unread.messages) || 0,
          friend_requests: (r.data.unread && r.data.unread.friend_requests) || 0
        };
      } else {
        state.user = null;
        state.csrf = (r.data && r.data.csrf) || '';
        state.identityRaw = { qq: '', wechat: '' };
        state.socialRaw = { github: '', productName: '', productUrl: '' };
        state.unread = { messages: 0, friend_requests: 0 };
      }
      syncNoticeStream();
      renderAccount();
      syncIdentityBanner();
      dispatch('zuser:ready', { user: state.user, csrf: state.csrf, unread: state.unread });
      return state;
    });
  }

  function syncIdentityBanner() {
    var old = $('[data-zuser-idbar]');
    var need = !!(state.user && state.user.identity && state.user.identity.status === 'unverified');
    if (!need) { if (old) old.remove(); return; }
    if (old) return;
    var bar = el('div', 'zuser-idbar');
    bar.setAttribute('data-zuser-idbar', '');
    bar.setAttribute('role', 'status');
    var inner = el('div', 'zuser-idbar-inner');
    inner.appendChild(el('span', 'zuser-idbar-ico', '!')); 
    inner.appendChild(el('span', 'zuser-idbar-text', T('你的社区身份尚未补全：请填写 QQ 号或微信号，完成身份登记后才能发消息和加好友。', 'Complete your community identity: add a QQ or WeChat ID before messaging or adding friends.')));
    var b = el('button', 'zuser-idbar-btn', T('立即补全身份', 'Complete now'));
    b.type = 'button';
    b.addEventListener('click', function () { openIdentityModal(); });
    inner.appendChild(b);
    bar.appendChild(inner);
    var header = $('.site-header');
    if (header && header.parentNode) header.parentNode.insertBefore(bar, header.nextSibling);
    else document.body.insertBefore(bar, document.body.firstChild);
    function placeBar() {
      var top = 74;
      var ann = document.querySelector('.zann-bar');
      if (ann) {
        var cs = getComputedStyle(ann);
        var r = ann.getBoundingClientRect();
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.height > 0) top = Math.max(top, Math.round(r.bottom));
      }
      var hd = document.querySelector('.site-header');
      if (hd) { var hr = hd.getBoundingClientRect(); if (hr.height > 0) top = Math.max(top, Math.round(hr.bottom)); }
      bar.style.top = top + 'px';
    }
    placeBar();
    requestAnimationFrame(placeBar);
    setTimeout(placeBar, 250);
    setTimeout(placeBar, 1000);
    window.addEventListener('resize', placeBar);
    window.addEventListener('scroll', placeBar, { passive: true });
    try {
      var mo = new MutationObserver(placeBar);
      mo.observe(document.body, { childList: true });
    } catch (e) { /* ignore */ }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(placeBar).catch(function(){});
  }

  function ensureSlot() {
    var tools = $('.header-tools');
    if (!tools) return null;
    var slot = $('.zuser-slot', tools);
    if (slot) return slot;
    slot = el('div', 'zuser-slot');
    slot.setAttribute('data-zuser-slot', '');
    var anchor = $('.lang-toggle', tools) || $('.theme-toggle', tools);
    if (anchor && anchor.parentNode === tools) tools.insertBefore(slot, anchor);
    else tools.appendChild(slot);
    return slot;
  }

  function ensureNavLink() {
    var nav = $('#main-nav') || $('.main-nav');
    if (!nav) return;
    var link = nav.querySelector('a[href="/im.html"]');
    if (!link) {
      link = el('a', 'zuser-nav-link', T('消息', 'Messages'));
      link.href = '/im.html';
      nav.appendChild(link);
    }
    $all('a[data-zuser-push-link], a[href="/push.html"]', nav).forEach(function (a) { a.remove(); });
    if (location.pathname === '/im.html' || location.pathname === '/im') {
      $all('a', nav).forEach(function (a) { a.classList.remove('active'); });
      link.classList.add('active');
    }
  }

  function closeAccountMenu() {
    var wrap = $('.zuser-chip-wrap');
    if (wrap) {
      wrap.classList.remove('menu-open');
      var t = wrap.querySelector('.zuser-chip');
      if (t) t.setAttribute('aria-expanded', 'false');
    }
  }
  function logoutAccount() {
    return api('POST', '/api/auth/logout', {}, state.csrf).then(function (r) {
      if (!r.ok) {
        toast(T('退出登录失败，请稍后重试。', 'Sign out failed. Please try again.'));
        return false;
      }
      state.user = null;
      state.csrf = '';
      state.unread = { messages: 0, friend_requests: 0 };
      state.identityRaw = { qq: '', wechat: '' };
      state.socialRaw = { github: '', productName: '', productUrl: '' };
      closeNoticeStream();
      hideNotice();
      renderAccount();
      syncIdentityBanner();
      dispatch('zuser:logout', {});
      return true;
    });
  }
  function bindAccountMenuGlobal() {
    if (window.__zuserMenuBound) return;
    window.__zuserMenuBound = true;
    document.addEventListener('click', function (ev) {
      var wrap = $('.zuser-chip-wrap');
      if (wrap && wrap.classList.contains('menu-open') && !wrap.contains(ev.target)) closeAccountMenu();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closeAccountMenu();
    });
  }
  function renderAccount() {
    ensureNavLink();
    var slot = ensureSlot();
    if (!slot) return;
    bindAccountMenuGlobal();
    var wasOpen = !!slot.querySelector('.zuser-chip-wrap.menu-open');
    slot.innerHTML = '';
    if (state.user) {
      var wrap = el('span', 'zuser-chip-wrap');
      var a = el('button', 'zuser-chip');
      a.type = 'button';
      a.setAttribute('aria-haspopup', 'menu');
      a.setAttribute('aria-expanded', 'false');
      a.setAttribute('aria-label', T('账号菜单', 'Account menu'));
      a.appendChild(avatar(state.user));
      a.appendChild(el('span', 'zuser-chip-name', state.user.displayName || state.user.username));
      var badge = el('span', 'zuser-badge', '');
      badge.setAttribute('data-zuser-badge', '');
      a.appendChild(badge);
      if (wasOpen) { wrap.classList.add('menu-open'); a.setAttribute('aria-expanded', 'true'); }
      a.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var open = wrap.classList.toggle('menu-open');
        a.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      wrap.appendChild(a);

      var menu = el('div', 'zuser-menu');
      menu.setAttribute('role', 'menu');
      var head = el('div', 'zuser-menu-head');
      head.appendChild(avatar(state.user));
      var who = el('div', 'zuser-menu-id');
      who.appendChild(el('b', '', state.user.displayName || state.user.username || T('用户', 'User')));
      who.appendChild(el('span', '', '@' + (state.user.username || '')));
      head.appendChild(who);
      menu.appendChild(head);

      function menuLink(href, label, ico) {
        var link = el('a', 'zuser-menu-item');
        link.href = href;
        link.setAttribute('role', 'menuitem');
        link.appendChild(el('span', 'zuser-menu-ico', ico));
        link.appendChild(el('span', '', label));
        link.addEventListener('click', closeAccountMenu);
        return link;
      }
      var menuUnread = totalUnread(state.unread);
      var msgLink = menuLink('/im.html', T('消息与好友', 'Messages & friends'), '✉');
      if (menuUnread > 0) {
        msgLink.classList.add('has-unread');
        var menuCount = el('span', 'zuser-menu-count', menuUnread > 99 ? '99+' : String(menuUnread));
        menuCount.setAttribute('data-zuser-menu-count', '');
        menuCount.title = T('未读消息 ' + menuUnread + ' 条', 'Unread messages: ' + menuUnread);
        menuCount.setAttribute('aria-label', T('未读消息 ' + menuUnread + ' 条', 'Unread messages: ' + menuUnread));
        msgLink.appendChild(menuCount);
      }
      menu.appendChild(msgLink);
      menu.appendChild(menuLink('/profile.html', T('我的关注', 'My interests'), '★'));
      menu.appendChild(menuLink('/profile.html#mail-push', T('邮件推送设置', 'Push mail settings'), '✉'));
      if (state.user.id) menu.appendChild(menuLink('/forum/u/' + encodeURIComponent(state.user.id), T('我的论坛主页', 'Forum profile'), '◉'));
      menu.appendChild(el('div', 'zuser-menu-sep'));
      var sw = el('button', 'zuser-menu-item');
      sw.type = 'button';
      sw.setAttribute('role', 'menuitem');
      sw.appendChild(el('span', 'zuser-menu-ico', '⇄'));
      sw.appendChild(el('span', '', T('切换账号', 'Switch account')));
      sw.addEventListener('click', function () {
        closeAccountMenu();
        logoutAccount().then(function (ok) { if (ok) openModal('login'); });
      });
      menu.appendChild(sw);
      var out = el('button', 'zuser-menu-item danger');
      out.type = 'button';
      out.setAttribute('role', 'menuitem');
      out.appendChild(el('span', 'zuser-menu-ico', '⎋'));
      out.appendChild(el('span', '', T('退出登录', 'Sign out')));
      out.addEventListener('click', function () {
        closeAccountMenu();
        logoutAccount().then(function (ok) {
          if (!ok) return;
          var onIm = location.pathname === '/im.html' || location.pathname === '/im';
          if (onIm) window.location.href = '/im.html';
          else window.location.reload();
        });
      });
      menu.appendChild(out);
      wrap.appendChild(menu);
      slot.appendChild(wrap);
    } else {
      var btn = el('button', 'zuser-login', T('登录', 'Sign in'));
      btn.type = 'button';
      btn.setAttribute('data-zuser-login', '');
      btn.addEventListener('click', function () { openModal('login'); });
      slot.appendChild(btn);
    }
    var n = totalUnread(state.unread);
    $all('[data-zuser-badge]').forEach(function (b) {
      if (n > 0) { b.textContent = n > 99 ? '99+' : String(n); b.classList.add('on'); }
      else { b.textContent = ''; b.classList.remove('on'); }
    });
    $all('[data-zvis-msg-badge]').forEach(function (b) {
      var btn = b.parentElement;
      if (n > 0) { b.textContent = n > 99 ? '99+' : String(n); b.classList.add('on'); if (btn) { btn.classList.add('has-unread'); btn.setAttribute('title', T('站内消息与好友（' + n + ' 条未读）', 'Messages & friends (' + n + ' unread)')); btn.setAttribute('aria-label', T('站内消息与好友（' + n + ' 条未读）', 'Messages & friends (' + n + ' unread)')); } }
      else { b.textContent = ''; b.classList.remove('on'); if (btn) { btn.classList.remove('has-unread'); btn.setAttribute('title', T('站内消息与好友', 'Messages & friends')); btn.setAttribute('aria-label', T('站内消息与好友', 'Messages & friends')); } }
    });
  }

  /* ---------------- 登录 / 注册弹窗 ---------------- */
  var modal = null;
  function buildModal() {
    if (modal) return modal;
    modal = el('div', 'zuser-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-zuser-modal', '');
    var card = el('div', 'zuser-card');
    var head = el('div', 'zuser-card-head');
    head.appendChild(el('strong', '', T('登录 Z-Studio', 'Sign in to Z-Studio')));
    var close = el('button', 'zuser-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', T('关闭', 'Close'));
    close.addEventListener('click', closeModal);
    head.appendChild(close);
    card.appendChild(head);
    card.appendChild(el('p', 'zuser-sub', T('论坛账号全站通用：登录后发帖、加好友、即时聊天，7 天或 30 天内打开网站自动保持登录。', 'One account for the whole site: post, add friends and chat. Stay signed in for 7 or 30 days.')));

    var tabs = el('div', 'zuser-tabs');
    var tLogin = el('button', 'active', T('登录', 'Sign in')); tLogin.type = 'button'; tLogin.setAttribute('data-zuser-tab', 'login');
    var tReg = el('button', '', T('邀请码注册', 'Register')); tReg.type = 'button'; tReg.setAttribute('data-zuser-tab', 'register');
    tabs.appendChild(tLogin); tabs.appendChild(tReg);
    card.appendChild(tabs);

    var err = el('p', 'zuser-err'); err.setAttribute('data-zuser-err', '');
    card.appendChild(err);

    function field(label, name, type, attrs) {
      var lab = el('label', 'zuser-field');
      lab.appendChild(el('span', '', label));
      var input = document.createElement(type === 'select' ? 'select' : 'input');
      input.name = name;
      if (type !== 'select') input.type = type;
      if (attrs) Object.keys(attrs).forEach(function (k) { input.setAttribute(k, attrs[k]); });
      lab.appendChild(input);
      return lab;
    }

    // 登录
    var fLogin = el('form', 'zuser-form-pane active');
    fLogin.setAttribute('data-zuser-form', 'login');
    fLogin.setAttribute('novalidate', 'novalidate');
    fLogin.appendChild(field(T('用户名', 'Username'), 'username', 'text', { autocomplete: 'username', maxlength: '20', required: 'required', placeholder: T('论坛用户名', 'Forum username') }));
    fLogin.appendChild(field(T('密码', 'Password'), 'password', 'password', { autocomplete: 'current-password', maxlength: '72', required: 'required', placeholder: T('至少 8 位', 'At least 8 characters') }));
    var selL = field(T('保持登录', 'Keep me signed in'), 'rememberDays', 'select');
    var sl = selL.querySelector('select');
    var o30 = el('option', '', T('30 天内免登录（默认）', 'Stay signed in for 30 days (default)')); o30.value = '30';
    var o7 = el('option', '', T('7 天内免登录', 'Stay signed in for 7 days')); o7.value = '7';
    sl.appendChild(o30); sl.appendChild(o7);
    fLogin.appendChild(selL);
    var subL = el('button', 'zuser-submit', T('登录', 'Sign in')); subL.type = 'submit';
    fLogin.appendChild(subL);
    var footL = el('p', 'zuser-foot');
    footL.appendChild(document.createTextNode(T('还没有账号？', 'No account yet? ')));
    var toReg = el('a', '', T('使用邀请码注册', 'Register with an invite code'));
    toReg.href = '#register';
    toReg.addEventListener('click', function (ev) { ev.preventDefault(); switchTab('register'); });
    footL.appendChild(toReg);
    fLogin.appendChild(footL);
    card.appendChild(fLogin);

    // 注册
    var fReg = el('form', 'zuser-form-pane');
    fReg.setAttribute('data-zuser-form', 'register');
    fReg.setAttribute('novalidate', 'novalidate');
    fReg.appendChild(field(T('邀请码', 'Invite code'), 'inviteCode', 'text', { maxlength: '32', required: 'required', autocomplete: 'off', placeholder: 'ZS-XXXX-XXXX-XXXX' }));
    fReg.appendChild(field(T('用户名', 'Username'), 'username', 'text', { maxlength: '20', required: 'required', autocomplete: 'username', placeholder: T('3–20 位字母、数字、_ 或 -', '3-20 letters, digits, _ or -') }));
    fReg.appendChild(field(T('显示昵称（可选）', 'Display name (optional)'), 'displayName', 'text', { maxlength: '24', autocomplete: 'nickname', placeholder: T('留空则与用户名相同', 'Defaults to username') }));
    fReg.appendChild(field(T('邮箱（可选）', 'Email (optional)'), 'email', 'email', { maxlength: '120', autocomplete: 'email', placeholder: T('仅用于账号识别，不公开', 'For account recovery only; never public') }));
    var regIdBox = el('div', 'zuser-idbox');
    regIdBox.appendChild(el('strong', '', T('社区身份核验 *', 'Community identity check *')));
    regIdBox.appendChild(el('p', '', T('QQ 号与微信号至少填写一项。QQ 号用于绑定 QQ 群人物画像、完成身份核验；联系方式不会公开展示。', 'Add at least one: QQ or WeChat. Your QQ links to your QQ-group persona for verification; contacts are never shown publicly.')));
    regIdBox.appendChild(field(T('QQ 号（与微信至少填一项）', 'QQ number (or WeChat)'), 'qq', 'text', { maxlength: '12', inputmode: 'numeric', autocomplete: 'off', placeholder: T('5–12 位数字，用于绑定群画像', '5–12 digits, links QQ-group persona') }));
    regIdBox.appendChild(field(T('微信号（与 QQ 至少填一项）', 'WeChat ID (or QQ)'), 'wechat', 'text', { maxlength: '20', autocomplete: 'off', placeholder: T('字母开头 6–20 位，或绑定手机号', '6–20 chars starting with a letter, or phone') }));
    fReg.appendChild(regIdBox);
    fReg.appendChild(field(T('密码', 'Password'), 'password', 'password', { minlength: '8', maxlength: '72', required: 'required', autocomplete: 'new-password', placeholder: T('至少 8 位，建议字母 + 数字 + 符号', 'At least 8 characters') }));
    fReg.appendChild(field(T('确认密码', 'Confirm password'), 'password2', 'password', { minlength: '8', maxlength: '72', required: 'required', autocomplete: 'new-password', placeholder: T('再输入一次密码', 'Repeat password') }));
    var selR = field(T('保持登录', 'Keep me signed in'), 'rememberDays', 'select');
    var sr = selR.querySelector('select');
    var r30 = el('option', '', T('30 天内免登录（默认）', 'Stay signed in for 30 days (default)')); r30.value = '30';
    var r7 = el('option', '', T('7 天内免登录', 'Stay signed in for 7 days')); r7.value = '7';
    sr.appendChild(r30); sr.appendChild(r7);
    fReg.appendChild(selR);
    var subR = el('button', 'zuser-submit', T('使用邀请码注册', 'Register')); subR.type = 'submit';
    fReg.appendChild(subR);
    fReg.appendChild(el('p', 'zuser-hint', T('注册必须填写有效邀请码；邀请码由管理员在论坛发放。', 'Registration requires a valid invite code issued by the site admin.')));
    card.appendChild(fReg);

    modal.appendChild(card);
    modal.addEventListener('click', function (ev) { if (ev.target === modal) closeModal(); });
    document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && modal.classList.contains('open')) closeModal(); });

    $all('[data-zuser-tab]', modal).forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-zuser-tab')); });
    });

    function showErr(msg) {
      err.textContent = msg || '';
      err.classList.toggle('on', !!msg);
    }
    function submitForm(form, mode) {
      var fd = new FormData(form);
      var payload = {};
      fd.forEach(function (v, k) { payload[k] = String(v); });
      payload.rememberDays = payload.rememberDays === '7' ? 7 : 30;
      if (!payload.username || !payload.password) { showErr(T('请填写用户名和密码。', 'Please fill in username and password.')); return; }
      if (mode === 'register' && payload.password !== payload.password2) { showErr(T('两次输入的密码不一致。', 'Passwords do not match.')); return; }
      if (mode === 'register' && !String(payload.qq || '').trim() && !String(payload.wechat || '').trim()) { showErr(T('请至少填写 QQ 号或微信号其中一项，用于社区身份核验。', 'Add at least a QQ number or WeChat ID for community identity verification.')); return; }
      var btn = form.querySelector('.zuser-submit');
      btn.disabled = true; showErr('');
      api('POST', mode === 'login' ? '/api/auth/login' : '/api/auth/register', payload).then(function (r) {
        btn.disabled = false;
        if (!r.ok) { showErr((r.data && r.data.error) || T('操作失败，请稍后重试。', 'Something went wrong. Please try again.')); return; }
        state.user = r.data.user || null;
        state.identityRaw = (state.user && state.user.identityRaw) || { qq: '', wechat: '' };
        state.socialRaw = (state.user && state.user.socialRaw) || { github: '', productName: '', productUrl: '' };
        state.csrf = r.data.csrf || '';
        state.unread = r.data.unread || { messages: 0, friend_requests: 0 };
        renderAccount();
        closeModal();
        dispatch('zuser:login', { user: state.user });
        // 让推荐画像等依赖登录态的部分重新加载
        window.location.reload();
      });
    }
    fLogin.addEventListener('submit', function (ev) { ev.preventDefault(); submitForm(fLogin, 'login'); });
    fReg.addEventListener('submit', function (ev) { ev.preventDefault(); submitForm(fReg, 'register'); });

    function switchTab(name) {
      showErr('');
      $all('[data-zuser-tab]', modal).forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-zuser-tab') === name); });
      $all('[data-zuser-form]', modal).forEach(function (f) { f.classList.toggle('active', f.getAttribute('data-zuser-form') === name); });
      var first = $('.zuser-form-pane.active input', modal);
      if (first) try { first.focus(); } catch (e) { /* ignore */ }
    }
    modal._switchTab = switchTab;
    document.body.appendChild(modal);
    return modal;
  }
  function openModal(tab) {
    var m = buildModal();
    m.classList.add('open');
    if (m._switchTab) m._switchTab(tab === 'register' ? 'register' : 'login');
  }
  function closeModal() { if (modal) modal.classList.remove('open'); }

  /* ---------------- 社区身份补全 / 人物画像弹窗 ---------------- */
  var idModal = null;
  var personaModal = null;

  function closeIdentityModal() { if (idModal) idModal.classList.remove('open'); }
  function closePersonaModal() { if (personaModal) personaModal.classList.remove('open'); }

  function openIdentityModal() {
    if (!state.user) { openModal('login'); return; }
    closePersonaModal();
    if (!idModal) {
      idModal = el('div', 'zuser-modal zpersona-modal');
      idModal.setAttribute('role', 'dialog');
      idModal.setAttribute('aria-modal', 'true');
      idModal.setAttribute('data-zidentity-modal', '');
      var card = el('div', 'zuser-card zpersona-card');
      var head = el('div', 'zuser-card-head');
      head.appendChild(el('strong', '', T('社区身份核验', 'Community identity verification')));
      var x = el('button', 'zuser-close', '×'); x.type = 'button'; x.setAttribute('aria-label', T('关闭', 'Close'));
      x.addEventListener('click', closeIdentityModal);
      head.appendChild(x);
      card.appendChild(head);
      card.appendChild(el('p', 'zuser-sub', T('QQ 号与微信号至少填写一项。QQ 号用于绑定 QQ 群人物画像、完成社区身份核验；联系方式不会公开展示。', 'Add at least one: QQ or WeChat. Your QQ links to your QQ-group persona for verification; contacts are never public.')));
      var statusLine = el('p', 'zidentity-status', '');
      statusLine.setAttribute('data-zidentity-status', '');
      card.appendChild(statusLine);
      var form = el('form', 'zuser-form-pane active');
      form.setAttribute('novalidate', 'novalidate');
      form.setAttribute('data-zidentity-form', '');
      var err = el('p', 'zuser-err'); err.setAttribute('data-zidentity-err', '');
      form.appendChild(err);
      function idField(label, name, attrs) {
        var lab = el('label', 'zuser-field');
        lab.appendChild(el('span', '', label));
        var input = document.createElement('input');
        input.type = 'text'; input.name = name;
        if (attrs) Object.keys(attrs).forEach(function (k) { input.setAttribute(k, attrs[k]); });
        lab.appendChild(input);
        return lab;
      }
      form.appendChild(idField(T('QQ 号（与微信至少填一项）', 'QQ number (or WeChat)'), 'qq', { maxlength: '12', inputmode: 'numeric', autocomplete: 'off', placeholder: T('5–12 位数字，用于绑定 QQ 群画像', '5–12 digits, links QQ-group persona') }));
      form.appendChild(idField(T('微信号（与 QQ 至少填一项）', 'WeChat ID (or QQ)'), 'wechat', { maxlength: '20', autocomplete: 'off', placeholder: T('字母开头 6–20 位，或绑定手机号', '6–20 chars starting with a letter, or phone') }));
      form.appendChild(el('p', 'zuser-hint', T('修改 QQ 号后需要重新匹配 QQ 群画像；已绑定的画像会自动清除。', 'Changing QQ clears the bound QQ-group persona until re-matched.')));
      form.appendChild(el('p', 'zuser-hint zuser-social-hint', T('社交辨识标签（可选）：填写后会显示在你的主页、帖子和站内消息中，方便同行在社区里认出你。', 'Social badges (optional): shown on your profile, posts and messages so peers can recognize you.')));
      form.appendChild(idField(T('GitHub 账号', 'GitHub account'), 'github', { maxlength: '80', autocomplete: 'off', placeholder: T('用户名或主页链接，例如 octocat', 'username or profile URL, e.g. octocat') }));
      form.appendChild(idField(T('正在开发的产品', 'Product you are building'), 'productName', { maxlength: '40', autocomplete: 'off', placeholder: T('例如 Z-Studio', 'e.g. Z-Studio') }));
      form.appendChild(idField(T('产品链接（可选）', 'Product link (optional)'), 'productUrl', { maxlength: '240', autocomplete: 'off', placeholder: 'https://...' }));
      var save = el('button', 'zuser-submit', T('保存社区身份', 'Save identity')); save.type = 'submit';
      form.appendChild(save);
      card.appendChild(form);
      idModal.appendChild(card);
      idModal.addEventListener('click', function (ev) { if (ev.target === idModal) closeIdentityModal(); });
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var q = form.querySelector('[name="qq"]').value.trim();
        var w = form.querySelector('[name="wechat"]').value.trim();
        var gh = form.querySelector('[name="github"]').value.trim();
        var pn = form.querySelector('[name="productName"]').value.trim();
        var pu = form.querySelector('[name="productUrl"]').value.trim();
        err.textContent = ''; err.classList.remove('on');
        if (!q && !w) { err.textContent = T('请至少填写 QQ 号或微信号其中一项。', 'Add at least a QQ number or WeChat ID.'); err.classList.add('on'); return; }
        save.disabled = true;
        api('POST', '/api/auth/identity', { qq: q, wechat: w, github: gh, productName: pn, productUrl: pu }, state.csrf).then(function (r) {
          save.disabled = false;
          if (!r.ok) { err.textContent = (r.data && r.data.error) || T('保存失败，请稍后重试。', 'Failed to save. Please try again.'); err.classList.add('on'); return; }
          state.user = r.data.user || state.user;
          state.identityRaw = r.data.identityRaw || { qq: q, wechat: w };
          state.socialRaw = r.data.socialRaw || { github: gh, productName: pn, productUrl: pu };
          renderAccount();
          syncIdentityBanner();
          dispatch('zuser:identity', { user: state.user, identityRaw: state.identityRaw, socialRaw: state.socialRaw });
          toast(T('社区身份已保存。', 'Community identity saved.'));
          closeIdentityModal();
        });
      });
      idModal._refresh = function () {
        var u = state.user || {};
        var idn = u.identity || { status: 'unverified', label: '身份待补全', detail: '' };
        var sr = state.socialRaw || (state.user && state.user.socialRaw) || { github: '', productName: '', productUrl: '' };
        statusLine.innerHTML = '';
        statusLine.appendChild(identityBadge(idn));
        statusLine.appendChild(el('span', 'zidentity-detail', ' ' + (idn.detail || '')));
        form.querySelector('[name="qq"]').value = (state.identityRaw && state.identityRaw.qq) || '';
        form.querySelector('[name="wechat"]').value = (state.identityRaw && state.identityRaw.wechat) || '';
        form.querySelector('[name="github"]').value = sr.github || '';
        form.querySelector('[name="productName"]').value = sr.productName || '';
        form.querySelector('[name="productUrl"]').value = sr.productUrl || '';
      };
      document.body.appendChild(idModal);
    }
    idModal._refresh();
    idModal.classList.add('open');
    var first = idModal.querySelector('[name="qq"]');
    if (first) setTimeout(function () { try { first.focus(); } catch (e) { /* ignore */ } }, 60);
  }

  function appendStats(container, profile) {
    var stats = [];
    if (profile.messages) stats.push(T('群发言 ', 'Messages ') + profile.messages + T(' 条', ''));
    if (profile.activeDays) stats.push(T('活跃 ', 'Active ') + profile.activeDays + T(' 天', ' days'));
    if (profile.avgLen) stats.push(T('平均 ', 'Avg ') + profile.avgLen + T(' 字/条', ' chars/msg'));
    if (profile.groups && profile.groups.length) stats.push(T('常驻群：', 'Groups: ') + profile.groups.map(function (g) { return g.name + (g.count ? '（' + g.count + '）' : ''); }).join('、'));
    if (stats.length) container.appendChild(el('p', 'zpersona-stats', stats.join(' · ')));
  }

  function openPersonaModal(user) {
    if (!user) return;
    closeIdentityModal();
    closePersonaModal();
    $all('[data-zpersona-modal]').forEach(function (o) { o.remove(); });
    var person = user.personaProfile || null;
    var overlay = el('div', 'zuser-modal zpersona-modal');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('data-zpersona-modal', '');
    var card = el('div', 'zuser-card zpersona-card');
    var head = el('div', 'zuser-card-head zpersona-head');
    var who = el('div', 'zpersona-who');
    who.appendChild(avatar(user, 'sz-sm'));
    var nameWrap = el('div', 'zpersona-name');
    nameWrap.appendChild(el('strong', '', user.displayName || user.username));
    var sub = el('span', 'zpersona-sub', '@' + user.username);
    var idn = user.identity || { status: 'unverified', label: '身份待补全', detail: '' };
    sub.appendChild(document.createTextNode(' · '));
    sub.appendChild(identityBadge(idn, true));
    nameWrap.appendChild(sub);
    who.appendChild(nameWrap);
    head.appendChild(who);
    var x = el('button', 'zuser-close', '×'); x.type = 'button'; x.setAttribute('aria-label', T('关闭', 'Close'));
    x.addEventListener('click', closePersonaModal);
    head.appendChild(x);
    card.appendChild(head);
    var socNodes = socialBadgeNodes(user);
    if (socNodes.length) {
      var socRow = el('div', 'zsoc-row zsoc-modal-row');
      socNodes.forEach(function (n) { socRow.appendChild(n); });
      card.appendChild(socRow);
    }

    if (person) {
      var grid = el('div', 'zpersona-grid');
      var radarWrap = el('div', 'zpersona-radar');
      var svg = radarSvg(person, { size: 228, labels: true });
      if (svg) radarWrap.appendChild(svg);
      grid.appendChild(radarWrap);
      var info = el('div', 'zpersona-info');
      var title = el('div', 'zpersona-title');
      title.appendChild(el('b', '', person.name || T('社区人物画像', 'Community persona')));
      if (person.group) title.appendChild(el('span', 'zid-badge', person.group));
      if (person.score) title.appendChild(el('span', 'zpersona-score', T('匹配度 ', 'match ') + person.score + '%'));
      info.appendChild(title);
      if (person.description) info.appendChild(el('p', 'zpersona-desc', person.description));
      if (person.radar && person.radar.length) {
        var dims = el('ul', 'zpersona-dims');
        person.radar.forEach(function (d) {
          var li = el('li', '');
          li.appendChild(el('span', '', d.label || d.key));
          li.appendChild(el('b', '', String(Math.round(Number(d.value) || 0))));
          var bar = el('i', ''); bar.style.setProperty('--v', Math.max(0, Math.min(100, Number(d.value) || 0)) + '%');
          li.appendChild(bar);
          dims.appendChild(li);
        });
        info.appendChild(dims);
      }
      if (person.tags && person.tags.length) {
        var tags = el('div', 'zpersona-tags');
        person.tags.forEach(function (t) { tags.appendChild(el('span', '', t)); });
        info.appendChild(tags);
      }
      if (person.keywords && person.keywords.length) {
        var kw = el('div', 'zpersona-keywords');
        kw.appendChild(el('span', '', T('高频关键词', 'Keywords')));
        person.keywords.forEach(function (k) { kw.appendChild(el('em', '', k)); });
        info.appendChild(kw);
      }
      appendStats(info, person);
      if (person.summary) info.appendChild(el('p', 'zpersona-summary', person.summary));
      if (person.source) info.appendChild(el('p', 'zpersona-source', T('数据来源：', 'Source: ') + person.source + (person.boundAt ? ' · ' + T('绑定于 ', 'bound ') + String(person.boundAt).slice(0, 10) : '')));
      grid.appendChild(info);
      card.appendChild(grid);
    } else {
      var empty = el('div', 'zpersona-empty');
      empty.appendChild(el('b', '', T('尚未绑定 QQ 群人物画像', 'No QQ-group persona bound yet')));
      empty.appendChild(el('p', '', idn.hasQq
        ? T('已登记 QQ 号，等待画像工具从 QQ 群提取画像并绑定后，这里会显示六边形社区人物画像与身份核验标记。', 'QQ registered. Once the persona tool binds the QQ-group profile, the radar persona and verified badge will appear here.')
        : T('TA 尚未登记 QQ 号或微信号。登记 QQ 号并完成画像匹配后，可在此查看六边形社区人物画像。', 'This member has not registered a QQ or WeChat ID yet.')));
      empty.appendChild(el('p', 'zpersona-source', idn.detail || ''));
      card.appendChild(empty);
    }

    var foot = el('div', 'zpersona-foot');
    if (state.user && Number(state.user.id) !== Number(user.id)) {
      var msg = el('a', 'zuser-submit zpersona-cta', T('发站内消息', 'Message'));
      msg.href = '/im.html?peer=' + encodeURIComponent(user.id);
      foot.appendChild(msg);
    }
    if (user.id) {
      var pf = el('a', 'zpersona-link', T('查看论坛主页', 'Forum profile'));
      pf.href = '/forum/u/' + encodeURIComponent(user.id);
      foot.appendChild(pf);
    }
    var close = el('button', 'zpersona-link', T('关闭', 'Close')); close.type = 'button';
    close.addEventListener('click', closePersonaModal);
    foot.appendChild(close);
    card.appendChild(foot);
    overlay.appendChild(card);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) closePersonaModal(); });
    document.body.appendChild(overlay);
    personaModal = overlay;
    setTimeout(function () { overlay.classList.add('open'); }, 10);
    document.addEventListener('keydown', function esc(ev) {
      if (ev.key === 'Escape') { closePersonaModal(); document.removeEventListener('keydown', esc); }
    });
  }

  /* ---------------- 全站公告条 ---------------- */
  function setupAnnouncements() {
    if (!$('.header-tools')) return;
    fetch('/api/site/announcements.json', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (data) {
      var allItems = (data && Array.isArray(data.items)) ? data.items : [];
      // 顶部公告最多展示 2 条，避免多行长文案堆叠造成视觉杂乱。
      var items = allItems.slice(0, 2);
      if (!items.length) return;
      var ids = items.map(function (x) { return x.id; }).join(',');
      var dismissed = '';
      try { dismissed = sessionStorage.getItem('zann-dismissed') || ''; } catch (e) { dismissed = ''; }
      if (dismissed === ids) return;
      if (document.querySelector('.zann-bar')) return;
      var bar = el('div', 'zann-bar');
      bar.setAttribute('role', 'status');
      var inner = el('div', 'zann-inner');
      var list = el('div', 'zann-list');
      items.forEach(function (it) {
        var row = el('span', 'zann-item');
        row.setAttribute('data-level', it.level || 'info');
        row.appendChild(el('i', 'zann-dot'));
        var tip = (lang() === 'en' && it.text_en) ? it.text_en : it.text;
        row.title = tip || '';
        row.appendChild(el('span', 'zann-text', tip));
        if (it.href) {
          var a = el('a', 'zann-link', (lang() === 'en' && it.link_label_en) ? it.link_label_en : (it.link_label || T('查看', 'Open')));
          a.href = it.href;
          if (/^https?:/i.test(it.href)) { a.target = '_blank'; a.rel = 'noopener'; }
          row.appendChild(a);
        }
        list.appendChild(row);
      });
      inner.appendChild(list);
      var close = el('button', 'zann-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', T('关闭公告', 'Dismiss announcement'));
      close.addEventListener('click', function () {
        try { sessionStorage.setItem('zann-dismissed', ids); } catch (e) { /* ignore */ }
        bar.remove();
      });
      inner.appendChild(close);
      bar.appendChild(inner);
      var header = $('.site-header');
      if (header && header.parentNode) header.parentNode.insertBefore(bar, header);
      else document.body.insertBefore(bar, document.body.firstChild);
    }).catch(function () { /* 公告失败不影响页面 */ });
  }

  function init() {
    ensureNavLink();
    renderAccount();
    refresh();
    setupAnnouncements();
    setInterval(function () { if (!document.hidden) refresh(); }, 45000);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) hideNotice();
      else refresh();
    });
    window.addEventListener('pageshow', function (ev) { if (ev.persisted) refresh(); });
    window.addEventListener('pagehide', function () { hideNotice(); closeNoticeStream(); });
  }

  window.ZUser = {
    state: state,
    refresh: refresh,
    open: openModal,
    close: closeModal,
    openIdentity: openIdentityModal,
    openPersona: openPersonaModal,
    radarSvg: radarSvg,
    identityBadge: identityBadge,
    socialBadgeNodes: socialBadgeNodes,
    appendSocialBadges: appendSocialBadges,
    setUnread: setUnread,
    api: api,
    t: T,
    el: el,
    avatar: avatar,
    nameOf: nameOf,
    dispatch: dispatch,
    toast: toast,
    onReady: function (fn) {
      if (state.loaded) fn(state); else listeners.push(fn);
    }
  };
  window.addEventListener('zuser:ready', function (e) {
    listeners.splice(0).forEach(function (fn) { try { fn(e.detail); } catch (err) { /* ignore */ } });
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
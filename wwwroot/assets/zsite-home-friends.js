/*!
 * Z-Studio 首页「我的好友 · 互动状态」模块（zsite-home-friends.js）
 * - 仅登录后展示：好友在线状态、正在看的页面/截图（来自站内访客行为）、最近互动时间
 * - 每个好友可直接发消息；仅好友可发文件（文件中转保留 5 天，后端强制校验好友关系）
 */
(function () {
  'use strict';
  var ZU = window.ZUser;
  if (!ZU) return;
  var T = ZU.t, el = ZU.el;

  var S = {
    user: null,
    csrf: '',
    friends: [],
    onlineCount: 0,
    loaded: false,
    loading: false,
    error: '',
    mountedRoot: null,
    timer: null,
    uploading: {}
  };

  function $(sel, r) { return (r || document).querySelector(sel); }
  function toast(msg) {
    var t = $('.im-toast');
    if (!t) { t = el('div', 'im-toast'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }
  function relTime(ms) {
    if (!ms) return '';
    var diff = Date.now() - Number(ms);
    if (diff < 0) diff = 0;
    var m = Math.floor(diff / 60000);
    if (m < 1) return T('刚刚', 'just now');
    if (m < 60) return T(m + ' 分钟前', m + ' min ago');
    var h = Math.floor(m / 60);
    if (h < 24) return T(h + ' 小时前', h + ' h ago');
    var d = Math.floor(h / 24);
    if (d < 30) return T(d + ' 天前', d + ' d ago');
    return new Date(Number(ms)).toLocaleDateString();
  }
  function fmtSize(n) {
    n = Number(n || 0);
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  function pageName(p) {
    p = String(p || '');
    if (!p || p === '/') return T('首页', 'Home');
    var map = {
      '/index.html': ['首页', 'Home'],
      '/updates.html': ['Z 系进展', 'Updates'],
      '/profile.html': ['我的关注', 'My profile'],
      '/search.html': ['查找资源', 'Search'],
      '/topics.html': ['按方向浏览', 'Topics'],
      '/forum/': ['社区论坛', 'Forum'],
      '/im.html': ['消息与好友', 'Messages'],
      '/about.html': ['关于 Z-Studio', 'About'],
      '/contact.html': ['联系站长', 'Contact']
    };
    if (map[p]) return T(map[p][0], map[p][1]);
    return p;
  }
  function activityText(a) {
    if (!a) return T('暂时没有互动记录', 'No activity yet');
    var what = String(a.label || '').replace(/\s+/g, ' ').trim();
    if (a.kind === 'image') {
      if (what) return T((a.active ? '正在看截图：' : '最近看了截图：') + what, (a.active ? 'Viewing screenshot: ' : 'Recently viewed screenshot: ') + what);
      return T(a.active ? '正在看站内截图' : '最近看过站内截图', a.active ? 'Viewing a screenshot' : 'Recently viewed a screenshot');
    }
    if (what) return T((a.active ? '正在看：' : '最近浏览：') + what, (a.active ? 'Viewing: ' : 'Recently visited: ') + what);
    if (a.page) return T((a.active ? '正在看：' : '最近浏览：') + pageName(a.page), (a.active ? 'Viewing: ' : 'Recently visited: ') + pageName(a.page));
    return T('暂时没有互动记录', 'No activity yet');
  }

  function api(method, path, body) {
    return ZU.api(method, path, body, (method === 'GET') ? '' : S.csrf);
  }

  function ensureRoot() {
    var root = $('[data-home-friends]');
    if (!root) return null;
    if (root !== S.mountedRoot) {
      S.mountedRoot = root;
      render();
    }
    return root;
  }

  function load(force) {
    if (!S.user) return Promise.resolve();
    if (S.loading) return Promise.resolve();
    if (S.loaded && !force) return Promise.resolve();
    S.loading = true;
    S.error = '';
    render();
    return api('GET', '/api/im/friends/activity').then(function (r) {
      S.loading = false;
      S.loaded = true;
      if (!r.ok) {
        if (r.status === 401) { S.user = null; S.friends = []; }
        else S.error = (r.data && r.data.error) || T('加载好友状态失败。', 'Failed to load friend activity.');
      } else {
        S.friends = (r.data && r.data.friends) || [];
        S.onlineCount = Number((r.data && r.data.online_count) || 0);
      }
      render();
    }).catch(function () {
      S.loading = false;
      S.error = T('加载好友状态失败。', 'Failed to load friend activity.');
      render();
    });
  }

  function openFilePicker(friend) {
    if (!S.user) { ZU.open('login'); return; }
    var input = el('input');
    input.type = 'file';
    input.style.display = 'none';
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      document.body.removeChild(input);
      if (f) uploadFile(friend, f);
    });
    document.body.appendChild(input);
    input.click();
  }

  function uploadFile(friend, file) {
    if (S.uploading[friend.id]) return;
    if (file.size > 20 * 1024 * 1024) { toast(T('文件过大，单个文件最大 20 MB。', 'File too large; max 20 MB.')); return; }
    S.uploading[friend.id] = true;
    render();
    var url = '/api/im/files?to=' + encodeURIComponent(friend.id) + '&name=' + encodeURIComponent(file.name || 'file');
    fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-CSRF-Token': S.csrf
      },
      body: file
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || !d.ok) throw new Error((d && d.error) || T('发送文件失败。', 'Failed to send file.'));
        return d;
      });
    }).then(function (d) {
      delete S.uploading[friend.id];
      var name = (d.file && d.file.name) || file.name;
      toast(T('已把「' + name + '」发给 ' + (window.ZUser && ZUser.nameOf ? ZUser.nameOf(friend) : (friend.displayName || friend.username)) + '，文件中转保留 5 天。', 'Sent “' + name + '” to ' + (window.ZUser && ZUser.nameOf ? ZUser.nameOf(friend) : (friend.displayName || friend.username)) + '; kept for 5 days.'));
      S.friends.forEach(function (x) {
        if (Number(x.id) === Number(friend.id)) {
          x.lastMessage = d.message;
          x.unread = 0;
        }
      });
      render();
    }).catch(function (err) {
      delete S.uploading[friend.id];
      toast((err && err.message) || T('发送文件失败。', 'Failed to send file.'));
      render();
    });
  }

  function renderFriendCard(f) {
    var card = el('article', 'hfr-card');
    var top = el('div', 'hfr-top');
    var aw = el('span', 'im-ava-wrap');
    aw.appendChild(ZU.avatar(f, 'sz-sm'));
    aw.appendChild(el('i', 'im-online-dot' + (f.online ? ' on' : '')));
    top.appendChild(aw);
    var who = el('div', 'hfr-who');
    var nameRow = el('div', 'hfr-name-row');
    nameRow.appendChild(el('strong', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username))));
    nameRow.appendChild(el('span', 'hfr-status' + (f.online ? ' on' : ''), f.online ? T('在线', 'online') : T('离线', 'offline')));
    who.appendChild(nameRow);
    who.appendChild(el('span', 'hfr-handle', '@' + f.username));
    if (ZU.appendSocialBadges) {
      var socRow = el('div', 'zsoc-row zsoc-card-row');
      if (ZU.appendSocialBadges(socRow, f, { mini: true })) who.appendChild(socRow);
    }
    top.appendChild(who);
    card.appendChild(top);

    var a = f.activity || null;
    var act = el('div', 'hfr-activity' + (a && a.active ? ' on' : '') + (a && a.kind === 'image' ? ' image' : ''));
    act.appendChild(el('span', 'hfr-activity-kicker', T('互动状态', 'ACTIVITY')));
    var line = el('div', 'hfr-activity-line', activityText(a));
    act.appendChild(line);
    if (a) {
      var meta = el('div', 'hfr-activity-meta');
      var metaParts = [];
      if (a.page) metaParts.push(pageName(a.page));
      var when = a.at || a.lastSeen;
      if (when) metaParts.push(relTime(when));
      meta.appendChild(el('span', '', metaParts.join(' · ')));
      if (a.page && a.page !== '/') {
        var go = el('a', 'hfr-view-page', T('看这个页面', 'Open page'));
        go.href = a.page;
        meta.appendChild(go);
      }
      act.appendChild(meta);
    } else {
      act.appendChild(el('div', 'hfr-activity-meta', T('加为好友后，互动状态会实时显示在这里', 'Friend activity will show here')));
    }
    card.appendChild(act);

    var acts = el('div', 'hfr-actions');
    var msg = el('a', 'hfr-btn primary', T('发消息', 'Message'));
    msg.href = '/im.html?peer=' + encodeURIComponent(f.id);
    acts.appendChild(msg);
    var busy = !!S.uploading[f.id];
    var fileBtn = el('button', 'hfr-btn', busy ? T('上传中…', 'Uploading…') : T('发文件', 'Send file'));
    fileBtn.type = 'button';
    fileBtn.disabled = busy;
    fileBtn.title = T('仅好友可互发文件，文件中转保存 5 天后自动清理', 'Friends only; files kept in relay for 5 days');
    fileBtn.addEventListener('click', function () { openFilePicker(f); });
    acts.appendChild(fileBtn);
    card.appendChild(acts);
    return card;
  }

  function render() {
    var root = S.mountedRoot || $('[data-home-friends]');
    if (!root) return;
    S.mountedRoot = root;
    root.innerHTML = '';

    var panel = el('div', 'home-friends-panel');
    var head = el('div', 'hub-block-head hfr-head');
    var headMain = el('div');
    headMain.appendChild(el('span', 'hfr-kicker', T('好友动态 · 社交推荐引擎', 'FRIENDS · SOCIAL SIGNALS')));
    headMain.appendChild(el('h2', '', T('我的好友 · 正在做什么', 'My friends · what they are doing')));
    var sub = el('p', '');
    if (S.user && S.loaded) {
      sub.textContent = T('当前在线 ' + S.onlineCount + ' 人 · 加好友后可看到对方正在看的页面和截图，并直接发消息或发文件（文件中转保留 5 天）', S.onlineCount + ' online now · Add friends to see what they are viewing and send messages or files (files kept 5 days)');
    } else {
      sub.textContent = T('加好友后可以看到对方正在看的页面与截图；给站内任何注册用户都能发消息，文件仅好友可发（中转保留 5 天）。', 'Friends can see what you are viewing; you can message any registered user, and send files to friends (kept 5 days).');
    }
    headMain.appendChild(sub);
    head.appendChild(headMain);
    if (S.user) {
      var links = el('div', 'hfr-head-actions');
      var all = el('a', 'hub-more', T('消息与好友 →', 'Messages →'));
      all.href = '/im.html';
      links.appendChild(all);
      var send = el('a', 'hub-more', T('发送消息 →', 'New message →'));
      send.href = '/im.html?compose=1';
      links.appendChild(send);
      var push = el('a', 'hub-more hfr-push-link', T('推送到 Z-Studio →', 'Push to Z-Studio →'));
      push.href = '/im.html?push=1';
      push.setAttribute('data-home-push', '');
      links.appendChild(push);
      head.appendChild(links);
    }
    panel.appendChild(head);

    if (!S.user) {
      var guest = el('div', 'hfr-empty');
      guest.appendChild(el('p', '', T('登录后这里会显示你的好友、在线状态和他们正在看的页面/截图。每次点击、浏览截图都会记录为互动状态，推荐引擎会按知识画像把同行聚在一起。', 'Sign in to see your friends, who is online and what they are viewing. Activity is recorded as you browse, and the engine connects peers by knowledge profile.')));
      var lb = el('button', 'hfr-btn primary', T('登录查看好友', 'Sign in'));
      lb.type = 'button';
      lb.addEventListener('click', function () { ZU.open('login'); });
      guest.appendChild(lb);
      panel.appendChild(guest);
    } else if (S.loading && !S.loaded) {
      panel.appendChild(el('div', 'hfr-empty', T('正在读取好友的互动状态…', 'Loading friend activity…')));
    } else if (S.error) {
      var err = el('div', 'hfr-empty');
      err.appendChild(el('p', '', S.error));
      var retry = el('button', 'hfr-btn', T('重试', 'Retry'));
      retry.type = 'button';
      retry.addEventListener('click', function () { S.loaded = false; load(true); });
      err.appendChild(retry);
      panel.appendChild(err);
    } else if (!S.friends.length) {
      var empty = el('div', 'hfr-empty');
      empty.appendChild(el('p', '', T('还没有好友。到「消息与好友 → 加好友」里按昵称或账号搜索，或从同行广场按知识画像加好友；通过后就能在这里看到对方正在做什么。', 'No friends yet. Find peers under Messages & Friends or the peer plaza, add them, and their activity will show here.')));
      var go = el('a', 'hfr-btn primary', T('去找同行', 'Find peers'));
      go.href = '/im.html?tab=find';
      empty.appendChild(go);
      panel.appendChild(empty);
    } else {
      var grid = el('div', 'hfr-grid');
      S.friends.forEach(function (f) { grid.appendChild(renderFriendCard(f)); });
      panel.appendChild(grid);
      panel.appendChild(el('p', 'hfr-foot', T('互动状态来自站内浏览与点击记录，仅好友可见；文件只允许好友之间发送，超过 5 天自动清理。', 'Activity comes from on-site browsing and clicks and is visible to friends only. Files can be sent between friends and are deleted after 5 days.')));
    }
    root.appendChild(panel);
  }

  function startTimer() {
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () {
      if (!document.hidden && S.user) load(true);
    }, 20000);
  }

  function init() {
    if (!window.__zhomeFriends) window.__zhomeFriends = true;
    ensureRoot();
    ZU.onReady(function (st) {
      var u = st && st.user ? st.user : null;
      S.user = u;
      S.csrf = (st && st.csrf) || ZU.state.csrf || '';
      if (u) { S.loaded = false; load(true); startTimer(); }
      else { S.friends = []; S.loaded = false; render(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && S.user) { ensureRoot(); load(true); }
    });
    try {
      var mo = new MutationObserver(function () { ensureRoot(); });
      mo.observe(document.body, { childList: true, subtree: true });
    } catch (e) { /* ignore */ }
    setInterval(ensureRoot, 1500);
  }

  window.ZHomeFriends = { refresh: function () { return load(true); }, state: S };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
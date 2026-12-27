/*!
 * Z-Studio 站内即时通讯 IM 页面逻辑（zsite-im.js）
 * 传输：REST（JSON）+ SSE（/api/im/stream，EventSource 自动重连）；SSE 断开时自动退回轮询。
 */
(function () {
  'use strict';
  var ZU = window.ZUser;
  if (!ZU) return;
  var T = ZU.t, el = ZU.el;

  var S = {
    me: null,
    csrf: '',
    friends: [],
    conversations: [],
    prefs: { emailNotify: true, hasEmail: false },
    activePeerUser: null,
    requests: { incoming: [], outgoing: [] },
    unread: { messages: 0, byPeer: {}, friend_requests: 0 },
    activePeer: 0,
    messages: {},        // peerId -> array
    hasMore: {},
    es: null,
    esOk: false,
    tab: 'chats',
    online: {},
    chatFilter: '',
    userResults: [],
    friendAddQuery: '',
    friendAddResults: [],
    friendAddSearching: false,
    booted: false,
    composing: false,
    composeQuery: '',
    composeUsers: [],
    composeSearching: false,
    deepApplied: false,
    findQuery: '',
    findRec: { items: [], me: null, loading: false, loaded: false, refreshing: false },
    composeRec: { items: [], me: null, loading: false, loaded: false, refreshing: false },
    onlineList: { open: false, page: 1, limit: 10, total: 0, total_pages: 1, items: [], loading: false, loaded: false, stats: null, seq: 0 },
    onlineCountTimer: null
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function api(method, path, body) {
    return ZU.api(method, path, body, (method === 'GET') ? '' : S.csrf).then(function (r) {
      if (r && r.status === 403 && r.data && r.data.code === 'identity_required') {
        toast(r.data.error || T('请先补全社区身份。', 'Complete your community identity first.'));
        if (ZU.openIdentity) ZU.openIdentity();
      }
      return r;
    });
  }
  function toast(msg) {
    var t = $('[data-im-toast]');
    if (!t) { t = el('div', 'im-toast'); t.setAttribute('data-im-toast', ''); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function fmtDay(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtRowTime(iso) {
    if (!iso) return '';
    var d = new Date(iso), now = new Date();
    if (isNaN(d.getTime())) return '';
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    return pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtFileSize(n) {
    n = Number(n || 0);
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  var REC_PERSONAS = {
    explorer: { zh: '技术探索者', en: 'Explorer' },
    developer: { zh: '独立开发者', en: 'Developer' },
    industry: { zh: '工业负责人', en: 'Industry' },
    creator: { zh: '内容创作者', en: 'Creator' },
    researcher: { zh: 'AI 研究者', en: 'Researcher' }
  };
  function recPersonaLabel(p) {
    var m = REC_PERSONAS[p] || REC_PERSONAS.explorer;
    return T(m.zh, m.en);
  }
  function recReason(u) {
    var label = recPersonaLabel(u.persona);
    if (u.persona_set === false) return T('同站同行，资料画像尚未设置', 'Peer on the site; profile not set yet');
    if (u.reason === 'same_persona') return T('和你一样是「' + label + '」知识画像', 'Same knowledge profile: ' + label);
    if (u.reason === 'related_persona') return T('与你的画像相近：' + label, 'Related profile: ' + label);
    return T('推荐引擎为你挑选的同行 · ' + label, 'Picked for you · ' + label);
  }
  function findFriend(id) {
    for (var i = 0; i < S.friends.length; i++) if (Number(S.friends[i].id) === Number(id)) return S.friends[i];
    return null;
  }
  function findConversation(id) {
    for (var i = 0; i < S.conversations.length; i++) if (Number(S.conversations[i].id) === Number(id)) return S.conversations[i];
    return null;
  }
  function findPeer(id) {
    return findFriend(id) || findConversation(id) || null;
  }
  function findAnyUser(id) {
    id = Number(id);
    var f = findFriend(id) || findConversation(id);
    if (f) return f;
    if (S.activePeerUser && Number(S.activePeerUser.id) === id) return S.activePeerUser;
    var pools = [S.userResults || [], S.composeUsers || [], (S.findRec && S.findRec.items) || [], (S.composeRec && S.composeRec.items) || []];
    for (var p = 0; p < pools.length; p++) {
      for (var i = 0; i < pools[p].length; i++) if (Number(pools[p][i].id) === id) return pools[p][i];
    }
    return null;
  }
  function isFriend(id) { return !!findFriend(id); }
  function totalUnread() {
    var n = 0;
    var seen = {};
    S.conversations.forEach(function (c) { seen[c.id] = true; n += Number(c.unread || 0); });
    S.friends.forEach(function (f) { if (!seen[f.id]) n += Number(f.unread || 0); });
    return n;
  }
  function activityShort(a) {
    if (!a) return '';
    var what = String(a.label || '').replace(/\s+/g, ' ').trim();
    if (a.kind === 'image') return what ? T((a.active ? '正在看截图：' : '最近看了截图：') + what, (a.active ? 'Viewing screenshot: ' : 'Recently viewed: ') + what) : T('正在看站内截图', 'Viewing a screenshot');
    if (what) return T((a.active ? '正在看：' : '最近浏览：') + what, (a.active ? 'Viewing: ' : 'Recently visited: ') + what);
    return a.page ? T('正在看：' + a.page, 'Viewing: ' + a.page) : '';
  }
  function personaChip(u, compact) {
    if (!u) return null;
    var p = u.personaProfile || null;
    var idn = u.identity || null;
    if (!p && (!idn || idn.status !== 'verified')) return null;
    var btn = el('button', 'im-pchip' + (p ? ' has-persona' : '') + (compact ? ' compact' : ''));
    btn.type = 'button';
    if (p) {
      var svg = ZU.radarSvg ? ZU.radarSvg(p, { size: 18, labels: false }) : null;
      if (svg) btn.appendChild(svg);
      if (!compact) btn.appendChild(el('span', 'im-pchip-name', p.name || T('社区画像', 'Persona')));
    } else {
      btn.appendChild(el('i', 'im-pchip-dot'));
      if (!compact) btn.appendChild(el('span', 'im-pchip-name', T('已核验', 'Verified')));
    }
    btn.title = p ? T('查看社区人物画像：', 'View community persona: ') + (p.name || '') : T('社区身份已核验', 'Community identity verified');
    btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('click', function (ev) { ev.stopPropagation(); if (ZU.openPersona) ZU.openPersona(u); });
    return btn;
  }
  function identityState(u) {
    return (u && u.identity) || { status: 'unverified', label: '身份待补全', detail: '' };
  }
  function openPersonaFor(u) { if (u && ZU.openPersona) ZU.openPersona(u); }
  function appendSocRow(container, u, cls) {
    if (!container || !u || !ZU.appendSocialBadges) return;
    var row = el('span', 'zsoc-row ' + (cls || 'zsoc-im-row'));
    if (ZU.appendSocialBadges(row, u, { mini: true })) container.appendChild(row);
  }

  function syncBadges() {
    var msgN = totalUnread();
    var reqN = (S.requests.incoming || []).length;
    ZU.setUnread({ messages: msgN, friend_requests: reqN });
    var bChat = $('[data-im-badge="chats"]');
    if (bChat) { bChat.textContent = msgN > 99 ? '99+' : String(msgN); bChat.classList.toggle('on', msgN > 0); }
    var bFri = $('[data-im-badge="friends"]');
    if (bFri) { bFri.textContent = String(reqN); bFri.classList.toggle('on', reqN > 0); }
  }

  /* ---------------- 进入 / 未登录 ---------------- */
  function showGuest() {
    stopOnlineCountTimer();
    if (S.onlineList.open) closeOnlineModal();
    var g = $('[data-im-guest]'), app = $('[data-im-app]');
    if (g) g.hidden = false;
    if (app) app.hidden = true;
    var det = $('.im-token-details'); if (det) det.hidden = true;
  }

  function enterApp(st) {
    S.me = st.user; S.csrf = st.csrf || '';
    S.unread = { messages: st.unread ? st.unread.messages : 0, friend_requests: st.unread ? st.unread.friend_requests : 0, byPeer: (st.unread && st.unread.byPeer) || {} };
    api('GET', '/api/im/bootstrap').then(function (r) {
      if (!r.ok) {
        if (r.status === 401) { showGuest(); return; }
        toast((r.data && r.data.error) || T('加载失败，请刷新重试。', 'Failed to load. Please refresh.'));
        return;
      }
      S.friends = r.data.friends || [];
      S.conversations = r.data.conversations || [];
      S.prefs = r.data.prefs || { emailNotify: true, hasEmail: false };
      S.requests = r.data.requests || { incoming: [], outgoing: [] };
      S.unread = r.data.unread || S.unread;
      S.friends.forEach(function (f) { if (f.online) S.online[f.id] = true; });
      S.conversations.forEach(function (c) { if (c.online) S.online[c.id] = true; });
      S.booted = true;
      var g = $('[data-im-guest]'), app = $('[data-im-app]');
      if (g) g.hidden = true;
      if (app) app.hidden = false;
      renderMe();
      renderPrefs();
      renderAll();
      if (!S.findRec.loaded && !S.findRec.loading) loadRecommend('find');
      if (!S.composeRec.loaded && !S.composeRec.loading) loadRecommend('compose');
      connectStream();
      loadTokens();
      loadOnlineCount();
      ensureOnlineCountTimer();
      applyDeepLink();
    });
  }

  function renderMe() {
    var me = S.me; if (!me) return;
    var box = $('[data-im-me]'); if (!box) return;
    box.innerHTML = '';
    box.appendChild(ZU.avatar(me, 'sz-lg'));
    var info = el('div', 'im-me-info');
    info.appendChild(el('b', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(me) : (me.displayName || me.username))));
    info.appendChild(el('span', '', '@' + me.username + (me.online ? ' · ' + T('在线', 'online') : '')));
    var idn = identityState(me);
    var idRow = el('span', 'im-me-idrow');
    idRow.appendChild(ZU.identityBadge ? ZU.identityBadge(idn, true) : el('span', '', idn.label || ''));
    if (ZU.appendSocialBadges) ZU.appendSocialBadges(idRow, me, { mini: true });
    if (me.personaProfile) {
      var pc = personaChip(me, false);
      if (pc) idRow.appendChild(pc);
    }
    if (idn.status === 'unverified' || idn.status === 'submitted') {
      var idBtn = el('button', 'im-id-edit', idn.status === 'unverified' ? T('补全身份', 'Complete') : T('修改', 'Edit'));
      idBtn.type = 'button';
      idBtn.addEventListener('click', function () { if (ZU.openIdentity) ZU.openIdentity(); });
      idRow.appendChild(idBtn);
    }
    info.appendChild(idRow);
    box.appendChild(info);
    var actions = el('div', 'im-me-actions');
    var out = el('button', 'im-icon-btn', '⎋');
    out.type = 'button';
    out.title = T('退出登录', 'Sign out');
    out.setAttribute('aria-label', T('退出登录', 'Sign out'));
    out.addEventListener('click', function () { logout(); });
    actions.appendChild(out);
    box.appendChild(actions);
  }

  function renderPrefs() {
    var box = $('[data-im-pref]'); if (!box) return;
    box.hidden = false;
    var cb = $('[data-im-email-toggle]'), note = $('[data-im-email-note]');
    var prefs = S.prefs || { emailNotify: true, hasEmail: false };
    if (cb) cb.checked = prefs.emailNotify !== false;
    if (note) {
      if (!prefs.hasEmail) note.textContent = T('账号尚未填写邮箱：请到论坛「我的主页」填写后，才能收到邮件提醒', 'No email yet: add one in Forum → My Profile to receive email alerts');
      else if (prefs.emailNotify !== false) note.textContent = T('有人给我发站内消息时发邮件提醒（每 5 分钟最多一封）', 'Email me when someone messages me (at most once per 5 min)');
      else note.textContent = T('邮件提醒已关闭', 'Email alerts are off');
    }
  }
  function savePrefs(enabled) {
    api('POST', '/api/im/prefs', { emailNotify: !!enabled }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || T('保存失败', 'Failed to save')); renderPrefs(); return; }
      S.prefs.emailNotify = r.data.emailNotify !== false;
      S.prefs.hasEmail = !!r.data.hasEmail;
      renderPrefs();
      toast(S.prefs.emailNotify ? T('已开启邮件通知', 'Email notifications on') : T('已关闭邮件通知', 'Email notifications off'));
    });
  }

  function logout() {
    api('POST', '/api/auth/logout', {}).then(function () { window.location.reload(); });
  }

  /* ---------------- 标签切换 ---------------- */
  function switchTab(name) {
    S.composing = false;
    var cpTab = $('[data-im-compose]'); if (cpTab) cpTab.hidden = true;
    var appTab = $('[data-im-app]'); if (appTab) appTab.classList.remove('compose-open');
    S.tab = name;
    $all('[data-im-tab]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-im-tab') === name); });
    $all('[data-im-pane]').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-im-pane') === name); });
    if (name === 'find') {
      var uq = $('[data-im-user-search]');
      S.findQuery = uq ? uq.value : '';
      searchUsers(S.findQuery);
      if (!S.findRec.loaded && !S.findRec.loading) loadRecommend('find');
    }
  }

  function renderAll() {
    renderChats();
    renderFriends();
    renderRequests();
    renderFind();
    renderFriendAdd();
    syncBadges();
    if (S.composing) renderCompose();
    updateChatHead();
  }

  /* ---------------- 消息列表 ---------------- */
  function previewText(f) {
    if (!f.lastMessage) return T('还没有消息，打个招呼吧', 'No messages yet. Say hi!');
    var lm = f.lastMessage;
    var prefix = Number(lm.from) === Number(S.me.id) ? T('我：', 'Me: ') : '';
    if (lm.kind === 'file' || lm.file) {
      var fname = (lm.file && lm.file.name) || String(lm.body || '').replace(/^\[文件\]\s*/, '');
      return prefix + T('[文件] ', '[File] ') + fname;
    }
    return prefix + String(lm.body || '').replace(/\s+/g, ' ');
  }
  function sortedFriends() {
    return S.friends.slice().sort(function (a, b) {
      var ta = a.lastMessage ? a.lastMessage.at : (a.since || '');
      var tb = b.lastMessage ? b.lastMessage.at : (b.since || '');
      return String(tb).localeCompare(String(ta));
    });
  }
  function sortedConversations() {
    var list = S.conversations.length ? S.conversations.slice() : sortedFriends();
    return list.sort(function (a, b) {
      var ta = a.lastMessage ? a.lastMessage.at : (a.since || '');
      var tb = b.lastMessage ? b.lastMessage.at : (b.since || '');
      return String(tb).localeCompare(String(ta));
    });
  }
  function renderChats() {
    var box = $('[data-im-chat-list]'); if (!box) return;
    box.innerHTML = '';
    var q = (S.chatFilter || '').trim().toLowerCase();
    var list = sortedConversations().filter(function (f) {
      if (!q) return true;
      return String(f.displayName || '').toLowerCase().indexOf(q) >= 0 || String(f.username || '').toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) {
      box.appendChild(el('div', 'im-empty-tip', T('还没有会话。在「好友」或「加好友」里搜昵称、账号加好友，也可以给站内任何注册用户发消息。', 'No conversations yet. Search by nickname or account in Friends or Find to add someone, or message any registered user.')));
      return;
    }
    list.forEach(function (f) {
      var row = el('button', 'im-row' + (Number(f.id) === Number(S.activePeer) ? ' active' : ''));
      row.type = 'button';
      row.setAttribute('data-im-peer', String(f.id));
      var aw = el('span', 'im-ava-wrap');
      aw.appendChild(ZU.avatar(f, 'sz-sm'));
      var dot = el('i', 'im-online-dot' + (f.online ? ' on' : ''));
      aw.appendChild(dot);
      row.appendChild(aw);
      var main = el('span', 'im-row-main');
      var top = el('span', 'im-row-top');
      top.appendChild(el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username))));
      if (f.is_self) top.appendChild(el('span', 'im-online-self', T('我自己', 'Me')));
      var pcChat = personaChip(f);
      if (pcChat) top.appendChild(pcChat);
      if (f.relation !== 'friends') top.appendChild(el('span', 'im-peer-tag', T('站内用户', 'Site user')));
      top.appendChild(el('span', 'im-row-time', fmtRowTime(f.lastMessage ? f.lastMessage.at : f.since)));
      main.appendChild(top);
      main.appendChild(el('span', 'im-row-sub', previewText(f)));
      appendSocRow(main, f);
      row.appendChild(main);
      if (Number(f.unread || 0) > 0) row.appendChild(el('span', 'im-unread', f.unread > 99 ? '99+' : String(f.unread)));
      row.addEventListener('click', function () { openChat(f.id); });
      box.appendChild(row);
    });
  }

  /* ---------------- 好友列表 ---------------- */
  function renderFriends() {
    var box = $('[data-im-friend-list]'); if (!box) return;
    box.innerHTML = '';
    if (!S.friends.length) {
      var tip = el('div', 'im-empty-tip', T('还没有好友。在「好友」页上方搜索框或「加好友」页输入昵称、账号（用户名）加好友；也可以加自己为好友。', 'No friends yet. Search by nickname or account (username) here or in Find to add friends; you can also add yourself.'));
      box.appendChild(tip);
      return;
    }
    sortedFriends().forEach(function (f) {
      var row = el('div', 'im-row');
      var aw = el('span', 'im-ava-wrap');
      aw.appendChild(ZU.avatar(f, 'sz-sm'));
      aw.appendChild(el('i', 'im-online-dot' + (f.online ? ' on' : '')));
      row.appendChild(aw);
      var main = el('span', 'im-row-main');
      var top = el('span', 'im-row-top');
      top.appendChild(el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username))));
      if (f.is_self) top.appendChild(el('span', 'im-online-self', T('我', 'Me')));
      var pcFri = personaChip(f);
      if (pcFri) top.appendChild(pcFri);
      if (!f.is_self) top.appendChild(el('span', 'im-row-time', f.online ? T('在线', 'online') : T('离线', 'offline')));
      main.appendChild(top);
      var actTxt = activityShort(f.activity);
      main.appendChild(el('span', 'im-row-sub', actTxt || ('@' + f.username + (f.bio ? ' · ' + f.bio : ''))));
      appendSocRow(main, f);
      row.appendChild(main);
      var chatBtn = el('button', 'im-btn sm', T('发消息', 'Chat'));
      chatBtn.type = 'button';
      chatBtn.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(f.id); });
      var delBtn = el('button', 'im-btn sm danger', T('删除', 'Remove'));
      delBtn.type = 'button';
      delBtn.addEventListener('click', function (ev) { ev.stopPropagation(); removeFriend(f); });
      var rowActs = el('span', 'im-row-actions');
      rowActs.appendChild(chatBtn);
      rowActs.appendChild(delBtn);
      row.classList.add('has-actions');
      row.appendChild(rowActs);
      row.addEventListener('click', function () { openChat(f.id); });
      box.appendChild(row);
    });
  }

  function renderRequests() {
    var box = $('[data-im-requests]'); if (!box) return;
    box.innerHTML = '';
    var inc = S.requests.incoming || [], out = S.requests.outgoing || [];
    if (!inc.length && !out.length) return;
    box.appendChild(el('div', 'im-section-label', T('好友请求', 'Friend requests')));
    inc.forEach(function (u) {
      var card = el('div', 'im-req-card');
      card.appendChild(ZU.avatar(u, 'sz-sm'));
      var main = el('div', 'im-row-main');
      main.appendChild(el('div', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
      main.appendChild(el('div', 'im-row-sub', '@' + u.username + (u.note ? ' · ' + u.note : '')));
      appendSocRow(main, u);
      card.appendChild(main);
      var acts = el('div', 'im-req-actions');
      var ok = el('button', 'im-btn sm primary', T('接受', 'Accept')); ok.type = 'button';
      ok.addEventListener('click', function () { respond(u.id, true); });
      var no = el('button', 'im-btn sm', T('拒绝', 'Decline')); no.type = 'button';
      no.addEventListener('click', function () { respond(u.id, false); });
      acts.appendChild(ok); acts.appendChild(no);
      card.appendChild(acts);
      box.appendChild(card);
    });
    out.forEach(function (u) {
      var card = el('div', 'im-req-card');
      card.appendChild(ZU.avatar(u, 'sz-sm'));
      var main = el('div', 'im-row-main');
      main.appendChild(el('div', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
      main.appendChild(el('div', 'im-row-sub', '@' + u.username + ' · ' + T('等待对方通过', 'Waiting for acceptance')));
      appendSocRow(main, u);
      card.appendChild(main);
      box.appendChild(card);
    });
  }

  function respond(userId, accept) {
    api('POST', '/api/im/friends/respond', { userId: Number(userId), accept: !!accept }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || T('操作失败', 'Failed')); return; }
      toast(accept ? T('已添加为好友，可以开始聊天了。', 'Friend added. Say hi!') : T('已拒绝好友请求。', 'Request declined.'));
      setUserRelationInPools(userId, accept ? 'friends' : 'none', false);
      return reloadBootstrap();
    });
  }

  function removeFriend(f) {
    if (!window.confirm(T('确定删除好友「' + (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)) + '」吗？', 'Remove ' + (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)) + ' from friends?'))) return;
    api('POST', '/api/im/friends/remove', { userId: f.id }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || T('操作失败', 'Failed')); return; }
      if (Number(S.activePeer) === Number(f.id)) closeChat();
      setUserRelationInPools(f.id, 'none', !!f.is_self);
      toast(T('已删除好友。', 'Friend removed.'));
      return reloadBootstrap();
    });
  }

  function reloadBootstrap() {
    return api('GET', '/api/im/bootstrap').then(function (r) {
      if (!r.ok) return;
      if (r.data.user) S.me = r.data.user;
      S.friends = r.data.friends || [];
      S.conversations = r.data.conversations || [];
      S.prefs = r.data.prefs || S.prefs || { emailNotify: true, hasEmail: false };
      S.requests = r.data.requests || { incoming: [], outgoing: [] };
      S.unread = r.data.unread || S.unread;
      S.friends.forEach(function (f) { if (f.online) S.online[f.id] = true; });
      S.conversations.forEach(function (c) { if (c.online) S.online[c.id] = true; });
      if (S.activePeer) S.activePeerUser = findAnyUser(S.activePeer) || S.activePeerUser;
      syncRecRelations();
      renderMe();
      renderPrefs();
      renderAll();
    });
  }

  /* ---------------- 找人 / 按昵称或账号加好友 ---------------- */
  function buildSearchUserRow(u) {
    var row = el('div', 'im-row');
    var aw = el('span', 'im-ava-wrap');
    aw.appendChild(ZU.avatar(u, 'sz-sm'));
    aw.appendChild(el('i', 'im-online-dot' + (u.online ? ' on' : '')));
    row.appendChild(aw);
    var main = el('span', 'im-row-main');
    var top = el('span', 'im-row-top');
    top.appendChild(el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
    if (u.is_self) top.appendChild(el('span', 'im-online-self', T('我自己', 'Me')));
    var pcFind = personaChip(u);
    if (pcFind) top.appendChild(pcFind);
    main.appendChild(top);
    main.appendChild(el('span', 'im-row-sub', '@' + u.username + (u.persona ? ' · ' + recPersonaLabel(u.persona) : '') + (u.bio ? ' · ' + u.bio : '')));
    appendSocRow(main, u);
    row.appendChild(main);
    var acts = el('span', 'im-row-actions');
    if (u.relation === 'friends') {
      var b1 = el('button', 'im-btn sm primary', T('发消息', 'Chat')); b1.type = 'button';
      b1.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); });
      acts.appendChild(b1);
    } else if (u.is_self) {
      var bSelf = el('button', 'im-btn sm primary', T('加自己为好友', 'Add myself')); bSelf.type = 'button';
      bSelf.addEventListener('click', function (ev) { ev.stopPropagation(); requestFriend(u); });
      acts.appendChild(bSelf);
    } else {
      var bMsg = el('button', 'im-btn sm', T('发消息', 'Message')); bMsg.type = 'button';
      bMsg.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); });
      acts.appendChild(bMsg);
      if (u.relation === 'outgoing') {
        var b2 = el('button', 'im-btn sm', T('已申请', 'Sent')); b2.type = 'button'; b2.disabled = true;
        acts.appendChild(b2);
      } else if (u.relation === 'incoming') {
        var b3 = el('button', 'im-btn sm primary', T('接受', 'Accept')); b3.type = 'button';
        b3.addEventListener('click', function (ev) { ev.stopPropagation(); respond(u.id, true); });
        acts.appendChild(b3);
      } else {
        var b4 = el('button', 'im-btn sm primary', T('加好友', 'Add friend')); b4.type = 'button';
        b4.addEventListener('click', function (ev) { ev.stopPropagation(); requestFriend(u); });
        acts.appendChild(b4);
      }
    }
    if (acts.children.length) { row.classList.add('has-actions'); row.appendChild(acts); }
    return row;
  }

  function renderFind() {
    var box = $('[data-im-user-results]'); if (!box) return;
    var recBox = $('[data-im-find-rec]');
    var q = String(S.findQuery || '').trim();
    if (recBox) recBox.hidden = !!q;
    box.innerHTML = '';
    if (!q) return;
    if (!S.userResults.length) {
      box.appendChild(el('div', 'im-empty-tip', T('没有找到用户。可以搜昵称或账号（用户名）。', 'No users found. Try a nickname or account (username).')));
      return;
    }
    S.userResults.forEach(function (u) { box.appendChild(buildSearchUserRow(u)); });
  }

  function renderFriendAdd() {
    var box = $('[data-im-friend-search-results]'); if (!box) return;
    var q = String(S.friendAddQuery || '').trim();
    box.innerHTML = '';
    if (!q) return;
    if (S.friendAddSearching && !S.friendAddResults.length) {
      box.appendChild(el('div', 'im-empty-tip', T('正在搜索…', 'Searching…')));
      return;
    }
    if (!S.friendAddResults.length) {
      box.appendChild(el('div', 'im-empty-tip', T('没有找到用户。可以按昵称或账号（用户名）搜索。', 'No users found. Search by nickname or account (username).')));
      return;
    }
    box.appendChild(el('div', 'im-section-label', T('搜索结果 · 可直接加好友', 'Search results · add friend')));
    S.friendAddResults.forEach(function (u) { box.appendChild(buildSearchUserRow(u)); });
  }

  function setUserRelationInPools(userId, relation, isSelf) {
    userId = Number(userId);
    [S.userResults || [], S.friendAddResults || [], S.composeUsers || [], (S.findRec && S.findRec.items) || [], (S.composeRec && S.composeRec.items) || []].forEach(function (pool) {
      pool.forEach(function (x) {
        if (Number(x.id) === userId) x.relation = x.is_self || isSelf ? (relation === 'friends' ? 'friends' : 'self') : relation;
      });
    });
    renderFind();
    renderFriendAdd();
    renderRec('find');
    if (S.composing) renderCompose();
    if (S.onlineList.open) renderOnlineModal();
  }

  var searchTimer = null;
  function searchUsers(q) {
    if (!String(q || '').trim()) { S.userResults = []; renderFind(); return; }
    api('GET', '/api/im/users/search?q=' + encodeURIComponent(q || '')).then(function (r) {
      if (!r.ok) return;
      S.userResults = r.data.users || [];
      renderFind();
    });
  }
  var friendAddTimer = null;
  function searchFriendAddUsers(q) {
    q = String(q || '').trim();
    if (!q) { S.friendAddResults = []; S.friendAddSearching = false; renderFriendAdd(); return; }
    api('GET', '/api/im/users/search?q=' + encodeURIComponent(q)).then(function (r) {
      if (String(S.friendAddQuery || '').trim() !== q) return;
      S.friendAddSearching = false;
      S.friendAddResults = r.ok ? (r.data.users || []) : [];
      renderFriendAdd();
    });
  }
  function requestFriend(u) {
    api('POST', '/api/im/friends/request', { userId: u.id }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || T('发送失败', 'Failed to send')); return; }
      if (r.data.status === 'accepted') {
        var selfAdd = !!(r.data.self || u.is_self);
        toast(selfAdd
          ? T('已添加自己为好友，可以在好友列表和消息列表里找到自己。', 'Added yourself as a friend. You can find yourself in Friends and Chats.')
          : T('对方已发来请求，已直接成为好友。', 'You are now friends.'));
        setUserRelationInPools(u.id, 'friends', selfAdd);
        return reloadBootstrap().then(function () { if (S.onlineList.open) renderOnlineModal(); });
      }
      toast(T('好友请求已发送，等待对方通过。', 'Friend request sent.'));
      u.relation = 'outgoing';
      setUserRelationInPools(u.id, 'outgoing', false);
      renderFind();
      renderCompose();
      renderRec('find');
      if (S.onlineList.open) renderOnlineModal();
    });
  }

  /* ---------------- 同行推荐（知识画像推荐引擎） ---------------- */
  function syncRecRelations() {
    ['find', 'compose'].forEach(function (which) {
      var rec = S[which + 'Rec'];
      if (!rec || !rec.items) return;
      rec.items.forEach(function (u) {
        if (findFriend(u.id)) { u.relation = 'friends'; return; }
        var inc = S.requests.incoming || [], out = S.requests.outgoing || [];
        for (var i = 0; i < inc.length; i++) if (Number(inc[i].id) === Number(u.id)) { u.relation = 'incoming'; return; }
        for (var j = 0; j < out.length; j++) if (Number(out[j].id) === Number(u.id)) { u.relation = 'outgoing'; return; }
        if (u.relation === 'friends') u.relation = 'none';
      });
    });
  }
  function loadRecommend(which, rotate) {
    var rec = S[which + 'Rec'];
    if (!rec) return;
    rec.loading = true;
    if (rotate) rec.refreshing = true;
    if (which === 'find') renderRec('find'); else renderCompose();
    api('GET', '/api/im/recommend?limit=6&_=' + Date.now()).then(function (r) {
      rec.loading = false;
      rec.refreshing = false;
      rec.loaded = true;
      if (r.ok) {
        rec.items = (r.data && r.data.items) || [];
        rec.me = (r.data && r.data.me) || null;
      }
      syncRecRelations();
      if (which === 'find') renderRec('find'); else renderCompose();
    });
  }
  function buildRecRow(u) {
    var row = el('div', 'im-row im-rec-row');
    var aw = el('span', 'im-ava-wrap');
    aw.appendChild(ZU.avatar(u, 'sz-sm'));
    aw.appendChild(el('i', 'im-online-dot' + (u.online ? ' on' : '')));
    row.appendChild(aw);
    var main = el('span', 'im-row-main');
    var top = el('span', 'im-row-top');
    top.appendChild(el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
    var pcRec = personaChip(u);
    if (pcRec) top.appendChild(pcRec);
    top.appendChild(el('span', 'im-rec-tag', u.persona_set === false ? T('未设画像', 'No profile') : recPersonaLabel(u.persona)));
    if (u.online) top.appendChild(el('span', 'im-rec-online', T('在线', 'online')));
    main.appendChild(top);
    main.appendChild(el('span', 'im-row-sub', recReason(u)));
    appendSocRow(main, u);
    row.appendChild(main);
    var acts = el('span', 'im-row-actions');
    if (u.relation === 'friends') {
      var b1 = el('button', 'im-btn sm primary', T('发消息', 'Message')); b1.type = 'button';
      b1.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); focusComposer(); });
      acts.appendChild(b1);
    } else {
      var bMsg = el('button', 'im-btn sm', T('发消息', 'Message')); bMsg.type = 'button';
      bMsg.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); focusComposer(); });
      acts.appendChild(bMsg);
      if (u.relation === 'incoming') {
        var b2 = el('button', 'im-btn sm primary', T('接受', 'Accept')); b2.type = 'button';
        b2.addEventListener('click', function (ev) { ev.stopPropagation(); acceptAndChat(u.id); });
        acts.appendChild(b2);
      } else if (u.relation === 'outgoing') {
        var b3 = el('button', 'im-btn sm', T('已申请', 'Sent')); b3.type = 'button'; b3.disabled = true;
        acts.appendChild(b3);
      } else {
        var b4 = el('button', 'im-btn sm primary', T('加好友', 'Add friend')); b4.type = 'button';
        b4.addEventListener('click', function (ev) { ev.stopPropagation(); requestFriend(u); });
        acts.appendChild(b4);
      }
    }
    if (acts.children.length) { row.classList.add('has-actions'); row.appendChild(acts); }
    return row;
  }
  function renderRecInto(container, rec, label) {
    if (!container) return;
    container.innerHTML = '';
    var head = el('div', 'im-rec-head');
    head.appendChild(el('div', 'im-section-label', label || T('为你推荐同行 · 按知识画像', 'Recommended peers · by knowledge profile')));
    var sh = el('button', 'im-rec-shuffle', rec.refreshing ? T('换一批中…', 'Shuffling…') : T('换一批', 'Shuffle'));
    sh.type = 'button';
    sh.setAttribute('data-im-rec-shuffle', '');
    sh.disabled = !!rec.loading;
    head.appendChild(sh);
    container.appendChild(head);
    if (!rec.loaded) {
      container.appendChild(el('div', 'im-empty-tip', rec.loading ? T('正在按知识画像寻找同行…', 'Finding peers for your knowledge profile…') : T('正在加载推荐…', 'Loading recommendations…')));
      return;
    }
    if (!rec.items || !rec.items.length) {
      container.appendChild(el('div', 'im-empty-tip', T('暂时没有可推荐的同行。', 'No peer recommendations yet.')));
      return;
    }
    container.appendChild(el('div', 'im-rec-note', T('你的知识画像：' + recPersonaLabel(rec.me && rec.me.persona) + ' · 推荐引擎把同画像的人排在前面，每次「换一批」会重新随机推送。', 'Your profile: ' + recPersonaLabel(rec.me && rec.me.persona) + ' · same-profile peers first, shuffled each time.')));
    rec.items.forEach(function (u) { container.appendChild(buildRecRow(u)); });
  }
  function renderRec(which) {
    if (which === 'find') renderRecInto($('[data-im-find-rec]'), S.findRec);
    else renderRecInto($('[data-im-compose-rec]'), S.composeRec);
  }

  /* ---------------- 发送消息页面（?compose=1） ---------------- */
  function focusComposer() {
    setTimeout(function () { var inp = $('[data-im-input]'); if (inp) { try { inp.focus(); } catch (e) { /* ignore */ } } }, 140);
  }
  function composeFilteredFriends() {
    var q = String(S.composeQuery || '').trim().toLowerCase();
    return sortedFriends().filter(function (f) {
      if (!q) return true;
      return String(f.displayName || '').toLowerCase().indexOf(q) >= 0 || String(f.username || '').toLowerCase().indexOf(q) >= 0;
    });
  }
  function acceptAndChat(uid) {
    api('POST', '/api/im/friends/respond', { userId: Number(uid), accept: true }).then(function (r) {
      if (!r.ok) { toast((r.data && r.data.error) || T('操作失败', 'Failed')); return; }
      toast(T('已添加为好友，可以开始聊天了。', 'Friend added. Say hi!'));
      reloadBootstrap().then(function () { if (findFriend(uid)) { openChat(uid); focusComposer(); } });
    });
  }
  function renderCompose() {
    var boxF = $('[data-im-compose-friends]'); if (!boxF) return;
    boxF.innerHTML = '';
    var lab = $('[data-im-compose-label]');
    var q = String(S.composeQuery || '').trim();
    var list = composeFilteredFriends();
    if (lab) lab.textContent = q ? T('搜索到的用户', 'Search results') : T('我的好友', 'My friends');
    if (!list.length) {
      boxF.appendChild(el('div', 'im-empty-tip', S.friends.length
        ? T('没有匹配的用户。', 'No users match.')
        : T('还没有好友。可以直接搜索站内任何用户发消息；加好友后可看互动状态并互发文件。', 'No friends yet. Search any site user to message them; add friends to see activity and share files.')));
    } else {
      list.forEach(function (f) {
        var row = el('div', 'im-row im-compose-row');
        var aw = el('span', 'im-ava-wrap');
        aw.appendChild(ZU.avatar(f, 'sz-sm'));
        aw.appendChild(el('i', 'im-online-dot' + (f.online ? ' on' : '')));
        row.appendChild(aw);
        var main = el('span', 'im-row-main');
        var nameRow = el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)));
        if (f.is_self) nameRow.appendChild(el('span', 'im-online-self', T('我自己', 'Me')));
        var pcCf = personaChip(f);
        if (pcCf) nameRow.appendChild(pcCf);
        main.appendChild(nameRow);
        main.appendChild(el('span', 'im-row-sub', '@' + f.username + (f.online ? ' · ' + T('在线', 'online') : ' · ' + T('离线', 'offline'))));
        appendSocRow(main, f);
        row.appendChild(main);
        var b = el('button', 'im-btn sm primary', T('发消息', 'Message'));
        b.type = 'button';
        b.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(f.id); focusComposer(); });
        row.appendChild(b);
        row.addEventListener('click', function () { openChat(f.id); focusComposer(); });
        boxF.appendChild(row);
      });
    }
    var wrapU = $('[data-im-compose-users-wrap]'), boxU = $('[data-im-compose-users]');
    if (wrapU && boxU) {
      boxU.innerHTML = '';
      if (!q) { wrapU.hidden = true; }
      else {
        wrapU.hidden = false;
        if (!S.composeUsers.length) {
          boxU.appendChild(el('div', 'im-empty-tip', S.composeSearching ? T('正在搜索…', 'Searching…') : T('没有找到匹配的用户。', 'No matching users found.')));
        } else {
          S.composeUsers.forEach(function (u) {
            var row = el('div', 'im-row im-compose-row');
            var aw = el('span', 'im-ava-wrap');
            aw.appendChild(ZU.avatar(u, 'sz-sm'));
            aw.appendChild(el('i', 'im-online-dot' + (u.online ? ' on' : '')));
            row.appendChild(aw);
            var main = el('span', 'im-row-main');
            var nameRowU = el('span', 'im-row-name', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username)));
            if (u.is_self) nameRowU.appendChild(el('span', 'im-online-self', T('我自己', 'Me')));
            var pcCu = personaChip(u);
            if (pcCu) nameRowU.appendChild(pcCu);
            main.appendChild(nameRowU);
            main.appendChild(el('span', 'im-row-sub', '@' + u.username + (u.bio ? ' · ' + u.bio : '')));
            appendSocRow(main, u);
            row.appendChild(main);
            var actsU = el('span', 'im-row-actions');
            if (u.relation === 'friends') {
              var bMsgF = el('button', 'im-btn sm primary', T('发消息', 'Message')); bMsgF.type = 'button';
              bMsgF.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); focusComposer(); });
              actsU.appendChild(bMsgF);
              row.addEventListener('click', function () { openChat(u.id); focusComposer(); });
            } else if (u.is_self) {
              var bSelfU = el('button', 'im-btn sm primary', T('加自己为好友', 'Add myself')); bSelfU.type = 'button';
              bSelfU.addEventListener('click', function (ev) { ev.stopPropagation(); requestFriend(u); });
              actsU.appendChild(bSelfU);
            } else {
              var bMsg = el('button', 'im-btn sm', T('发消息', 'Message')); bMsg.type = 'button';
              bMsg.addEventListener('click', function (ev) { ev.stopPropagation(); openChat(u.id); focusComposer(); });
              actsU.appendChild(bMsg);
              row.addEventListener('click', function () { openChat(u.id); focusComposer(); });
              if (u.relation === 'outgoing') {
                var b2 = el('button', 'im-btn sm', T('已申请', 'Sent')); b2.type = 'button'; b2.disabled = true; actsU.appendChild(b2);
              } else if (u.relation === 'incoming') {
                var b3 = el('button', 'im-btn sm primary', T('接受', 'Accept')); b3.type = 'button';
                b3.addEventListener('click', function (ev) { ev.stopPropagation(); acceptAndChat(u.id); });
                actsU.appendChild(b3);
              } else {
                var b4 = el('button', 'im-btn sm primary', T('加好友', 'Add friend')); b4.type = 'button';
                b4.addEventListener('click', function (ev) { ev.stopPropagation(); requestFriend(u); });
                actsU.appendChild(b4);
              }
            }
            row.classList.add('has-actions');
            row.appendChild(actsU);
            boxU.appendChild(row);
          });
        }
      }
    }
    renderRec('compose');
  }
  var composeSearchTimer = null;
  function searchComposeUsers(q) {
    api('GET', '/api/im/users/search?q=' + encodeURIComponent(q || '')).then(function (r) {
      if (String(S.composeQuery || '').trim() !== String(q || '').trim()) return;
      S.composeSearching = false;
      S.composeUsers = r.ok ? (r.data.users || []) : [];
      renderCompose();
    });
  }
  function openCompose() {
    var app = $('[data-im-app]'); if (!app) return;
    S.composing = true;
    S.activePeer = 0;
    S.composeQuery = '';
    S.composeUsers = [];
    S.composeSearching = false;
    app.classList.remove('chat-open');
    app.classList.add('compose-open');
    var cp = $('[data-im-compose]'); if (cp) cp.hidden = false;
    var input = $('[data-im-compose-search]'); if (input) input.value = '';
    renderCompose();
    if (!S.composeRec.loaded && !S.composeRec.loading) loadRecommend('compose');
    updateChatHead();
    setTimeout(function () { try { if (input && window.innerWidth > 760) input.focus(); } catch (e) { /* ignore */ } }, 80);
  }
  function closeCompose() {
    S.composing = false;
    S.composeQuery = '';
    S.composeUsers = [];
    S.composeSearching = false;
    var cp = $('[data-im-compose]'); if (cp) cp.hidden = true;
    var app = $('[data-im-app]'); if (app) app.classList.remove('compose-open');
    updateChatHead();
  }
  function getQuery() {
    try { return new URLSearchParams(location.search || ''); } catch (e) { return { get: function () { return null; } }; }
  }
  function applyDeepLink() {
    if (S.deepApplied) return;
    S.deepApplied = true;
    var q = getQuery();
    var peer = Number(q.get('peer') || 0);
    if (peer) { openChat(peer); focusComposer(); return; }
    if (q.get('tab') === 'find') { switchTab('find'); return; }
    if (q.get('compose') === '1' || q.get('tab') === 'send') { openCompose(); return; }
    if (S.conversations && S.conversations.length) {
      var firstUnread = null;
      for (var i = 0; i < S.conversations.length; i++) { if (Number(S.conversations[i].unread || 0) > 0) { firstUnread = S.conversations[i]; break; } }
      if (firstUnread && Number(firstUnread.id)) openChat(firstUnread.id);
    }
  }

  /* ---------------- 聊天窗口 ---------------- */
  function openChat(peerId) {
    peerId = Number(peerId);
    var f = findAnyUser(peerId);
    if (!f) f = { id: peerId, displayName: T('站内用户', 'Site user'), username: '' };
    S.activePeerUser = f;
    S.composing = false;
    var cp0 = $('[data-im-compose]'); if (cp0) cp0.hidden = true;
    S.activePeer = peerId;
    var app = $('[data-im-app]');
    if (app) { app.classList.remove('compose-open'); app.classList.add('chat-open'); }
    switchTab('chats');
    renderChats();
    updateChatHead();
    var msgsBox = $('[data-im-msgs]');
    if (msgsBox) msgsBox.innerHTML = '<div class="im-empty-tip">' + T('正在加载消息…', 'Loading messages…') + '</div>';
    api('GET', '/api/im/messages?peer=' + peerId + '&limit=100').then(function (r) {
      if (!r.ok) {
        if (msgsBox) msgsBox.innerHTML = '<div class="im-empty-tip">' + T('消息加载失败。', 'Failed to load messages.') + '</div>';
        return;
      }
      if (r.data.peer) {
        var peer = Object.assign({}, r.data.peer);
        if (r.data.relation) peer.relation = r.data.relation;
        S.activePeerUser = Object.assign({}, S.activePeerUser || {}, peer);
        if (Number(S.activePeer) === peerId) updateChatHead();
      }
      S.messages[peerId] = r.data.messages || [];
      renderMessages(peerId);
      var list = S.messages[peerId];
      var last = list.length ? list[list.length - 1].id : 0;
      markRead(peerId, last);
    });
  }

  function closeChat() {
    S.composing = false;
    var cpC = $('[data-im-compose]'); if (cpC) cpC.hidden = true;
    var appC = $('[data-im-app]'); if (appC) appC.classList.remove('compose-open');
    S.activePeer = 0;
    var app = $('[data-im-app]');
    if (app) app.classList.remove('chat-open');
    renderChats();
    updateChatHead();
    var msgsBox = $('[data-im-msgs]');
    if (msgsBox) msgsBox.innerHTML = '';
  }

  function updateChatHead() {
    var f = S.activePeer ? (findAnyUser(S.activePeer) || S.activePeerUser) : null;
    var head = $('[data-im-chat-head]'), empty = $('[data-im-chat-empty]'), form = $('[data-im-composer]'), msgs = $('[data-im-msgs]');
    if (!head || !empty || !form) return;
    if (S.composing) {
      head.hidden = true; form.hidden = true; if (msgs) msgs.hidden = true; empty.hidden = true;
      var cpHead = $('[data-im-compose]'); if (cpHead) cpHead.hidden = false;
      return;
    }
    if (!f) {
      head.hidden = true; form.hidden = true; if (msgs) msgs.hidden = true;
      empty.hidden = false;
      empty.innerHTML = '';
      empty.appendChild(el('b', '', T('选择一位用户开始聊天', 'Pick someone to start chatting')));
      empty.appendChild(el('span', '', T('可以给站内任何注册用户发消息；加好友后可查看对方互动状态并互发文件（文件中转保留 5 天）。', 'You can message any registered user; add friends to see their activity and share files (kept 5 days).')));
      return;
    }
    empty.hidden = true; head.hidden = false; form.hidden = false; if (msgs) msgs.hidden = false;
    head.innerHTML = '';
    var back = el('button', 'im-icon-btn im-back', '←'); back.type = 'button'; back.setAttribute('aria-label', T('返回列表', 'Back'));
    back.addEventListener('click', closeChat);
    head.appendChild(back);
    var aw = el('span', 'im-ava-wrap');
    aw.appendChild(ZU.avatar(f, 'sz-sm'));
    aw.appendChild(el('i', 'im-online-dot' + (f.online ? ' on' : '')));
    aw.style.cursor = 'pointer';
    aw.title = T('查看社区人物画像', 'View community persona');
    aw.addEventListener('click', function () { openPersonaFor(f); });
    head.appendChild(aw);
    var info = el('div', 'im-chat-head-info');
    var headName = el('span', 'im-chat-head-name');
    var headB = el('b', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)));
    headB.style.cursor = 'pointer';
    headB.addEventListener('click', function () { openPersonaFor(f); });
    headName.appendChild(headB);
    var headChip = personaChip(f);
    if (headChip) headName.appendChild(headChip);
    appendSocRow(headName, f, 'zsoc-head-row');
    info.appendChild(headName);
    var fr = isFriend(S.activePeer);
    var isSelfPeer = !!(S.me && Number(S.activePeer) === Number(S.me.id));
    var relTxt = isSelfPeer ? T('我自己 · 给自己的消息和文件会保存在这里', 'Me · messages and files to yourself are saved here') : (fr ? T('好友', 'friend') : T('站内用户 · 加好友后可看互动状态并互发文件', 'site user · add friend for activity and files'));
    var idnPeer = identityState(f);
    var idnTxt = idnPeer.status === 'verified' ? ' · ' + T('身份已核验', 'identity verified') : (idnPeer.status === 'unverified' ? ' · ' + T('身份待补全', 'identity pending') : '');
    info.appendChild(el('span', '', '@' + f.username + ' · ' + relTxt + idnTxt + ' · ' + (f.online ? T('在线', 'online') : T('离线，消息会保留', 'offline, messages are kept'))));
    head.appendChild(info);
    var fbtn = $('[data-im-file-btn]');
    if (fbtn) fbtn.title = fr ? T('给好友发文件（文件中转保留 5 天）', 'Send file to friend (kept 5 days)') : T('加好友后才能发文件', 'Add friend to send files');
  }

  function msgStatus(m) {
    if (!m.readAt) return T('已送达', 'Delivered');
    return T('已读', 'Read');
  }

  function buildMessageBody(m) {
    if (m && (m.kind === 'file' || m.file) && m.file) {
      var box = el('div', 'im-file-bubble');
      box.appendChild(el('span', 'im-file-ico', '📎'));
      var info = el('div', 'im-file-info');
      info.appendChild(el('div', 'im-file-name', m.file.name || T('文件', 'File')));
      var exp = m.file.expiresAt ? new Date(m.file.expiresAt) : null;
      var valid = exp && !isNaN(exp.getTime()) && exp.getTime() > Date.now();
      var sub = fmtFileSize(m.file.size) + (exp && !isNaN(exp.getTime()) ? ' · ' + (valid ? T('保留至 ', 'kept until ') : T('已过期 ', 'expired ')) + fmtRowTime(m.file.expiresAt) : '');
      info.appendChild(el('div', 'im-file-meta', sub));
      box.appendChild(info);
      if (valid) {
        var a = el('a', 'im-file-dl', T('下载', 'Download'));
        a.href = '/api/im/files/' + encodeURIComponent(m.file.id);
        a.setAttribute('download', m.file.name || '');
        box.appendChild(a);
      } else {
        box.appendChild(el('span', 'im-file-dl disabled', T('已过期', 'Expired')));
      }
      return box;
    }
    return el('div', 'im-bubble', m.body);
  }

  function renderMessages(peerId) {
    var box = $('[data-im-msgs]'); if (!box) return;
    var list = S.messages[peerId] || [];
    box.innerHTML = '';
    if (!list.length) {
      box.appendChild(el('div', 'im-empty-tip', T('还没有消息，发送第一条消息吧。', 'No messages yet. Send the first one.')));
      return;
    }
    var peer = findAnyUser(peerId);
    var lastDay = '';
    list.forEach(function (m) {
      var day = fmtDay(m.at);
      if (day && day !== lastDay) { box.appendChild(el('div', 'im-day', day)); lastDay = day; }
      var mine = Number(m.from) === Number(S.me.id);
      var row = el('div', 'im-msg' + (mine ? ' me' : ''));
      if (!mine && peer) row.appendChild(ZU.avatar(peer, 'sz-sm'));
      var wrap = el('div', 'im-msg-body');
      wrap.appendChild(buildMessageBody(m));
      var meta = el('div', 'im-msg-meta', fmtTime(m.at) + (mine ? ' · ' + (m._pending ? T('发送中…', 'Sending…') : (m._failed ? T('发送失败', 'Failed') : (m.readAt ? T('已读', 'Read') : T('已送达', 'Delivered')))) : ''));
      wrap.appendChild(meta);
      row.appendChild(wrap);
      box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  }

  function appendMessage(msg) {
    var peerId = Number(msg.from) === Number(S.me.id) ? Number(msg.to) : Number(msg.from);
    if (!S.messages[peerId]) S.messages[peerId] = [];
    var list = S.messages[peerId];
    // 去重：按 id 与 clientId
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === msg.id) return false;
      if (msg.clientId && list[i].clientId === msg.clientId) {
        list[i] = Object.assign({}, list[i], msg, { _pending: false });
        return true;
      }
    }
    list.push(msg);
    if (list.length > 300) list.splice(0, list.length - 300);
    return true;
  }

  function markRead(peerId, lastId) {
    if (!peerId) return;
    var f = findFriend(peerId), c = findConversation(peerId);
    if ((f && Number(f.unread || 0) > 0) || (c && Number(c.unread || 0) > 0)) {
      if (f) f.unread = 0;
      if (c) c.unread = 0;
      if (S.unread && S.unread.byPeer) S.unread.byPeer[peerId] = 0;
      renderChats(); syncBadges();
    }
    api('POST', '/api/im/read', { peer: Number(peerId), lastId: Number(lastId) || 0 }).then(function () { /* server broadcasts read receipt */ });
  }

  function upsertConversation(peer, msg) {
    if (!peer || !peer.id) return null;
    var c = findConversation(peer.id);
    var rel = findFriend(peer.id) ? 'friends' : (peer.relation || (c && c.relation) || 'none');
    if (!c) {
      var copy = {};
      Object.keys(peer).forEach(function (k) { copy[k] = peer[k]; });
      copy.relation = rel;
      copy.unread = Number(peer.unread || 0);
      copy.since = peer.since || new Date().toISOString();
      S.conversations.unshift(copy);
      c = copy;
    } else {
      var keepUnread = c.unread;
      Object.keys(peer).forEach(function (k) { if (k !== 'unread') c[k] = peer[k]; });
      c.relation = rel;
      if (keepUnread != null) c.unread = keepUnread;
    }
    if (msg) c.lastMessage = { id: msg.id, from: msg.from, to: msg.to, body: msg.body, at: msg.at, kind: msg.kind || 'text', file: msg.file || null };
    return c;
  }

  function updatePeerFromMessage(msg) {
    var mine = Number(msg.from) === Number(S.me.id);
    var peerId = mine ? Number(msg.to) : Number(msg.from);
    var peer = findPeer(peerId) || (S.activePeerUser && Number(S.activePeerUser.id) === peerId ? S.activePeerUser : null);
    if (!peer && msg.fromUser && Number(msg.fromUser.id) === peerId) peer = msg.fromUser;
    if (!peer) { reloadBootstrap(); return; }
    var f = findFriend(peerId);
    if (f) f.lastMessage = { id: msg.id, body: msg.body, at: msg.at, from: msg.from, kind: msg.kind || 'text', file: msg.file || null };
    var c = upsertConversation(peer, msg);
    if (!mine) {
      if (Number(S.activePeer) === peerId && !document.hidden) {
        // 当前会话可见：立即回执已读，不增加未读
      } else {
        if (f) f.unread = Number(f.unread || 0) + 1;
        if (c) c.unread = Number(c.unread || 0) + 1;
      }
    }
    renderChats(); syncBadges();
  }

  function sendFile(file) {
    if (!file || !S.activePeer) return;
    var to = Number(S.activePeer);
    if (!isFriend(to)) { toast(T('只能给好友发送文件，请先加好友。', 'Add friend first to send files.')); return; }
    if (file.size > 20 * 1024 * 1024) { toast(T('文件过大，单个文件最大 20 MB。', 'File too large; max 20 MB.')); return; }
    var fbtn = $('[data-im-file-btn]'); if (fbtn) fbtn.disabled = true;
    toast(T('正在上传「' + file.name + '」…', 'Uploading “' + file.name + '”…'));
    fetch('/api/im/files?to=' + encodeURIComponent(to) + '&name=' + encodeURIComponent(file.name || 'file'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-CSRF-Token': S.csrf },
      body: file
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok || !d.ok) throw new Error((d && d.error) || T('发送文件失败。', 'Failed to send file.'));
        return d;
      });
    }).then(function (d) {
      if (fbtn) fbtn.disabled = false;
      appendMessage(Object.assign({}, d.message, { _pending: false }));
      updatePeerFromMessage(d.message);
      if (Number(S.activePeer) === to) renderMessages(to);
      toast(T('文件已发送给 ' + ((S.activePeerUser && (S.activePeerUser.displayName || S.activePeerUser.username)) || '好友') + '，中转保留 5 天。', 'File sent; kept in relay for 5 days.'));
    }).catch(function (err) {
      if (fbtn) fbtn.disabled = false;
      toast((err && err.message) || T('发送文件失败。', 'Failed to send file.'));
    });
  }

  function send() {
    var input = $('[data-im-input]');
    if (!input || !S.activePeer) return;
    var text = String(input.value || '').replace(/\s+$/, '');
    if (!text.trim()) return;
    var to = Number(S.activePeer);
    var cid = 'c' + Date.now() + Math.floor(Math.random() * 100000);
    var temp = { id: 'tmp-' + cid, from: S.me.id, to: to, body: text, at: new Date().toISOString(), readAt: null, kind: 'text', clientId: cid, _pending: true };
    if (!S.messages[to]) S.messages[to] = [];
    S.messages[to].push(temp);
    input.value = '';
    autoGrow(input);
    renderMessages(to);
    updatePeerFromMessage(temp);
    var btn = $('[data-im-send]'); if (btn) btn.disabled = true;
    api('POST', '/api/im/messages', { to: to, body: text, clientId: cid }).then(function (r) {
      if (btn) btn.disabled = false;
      var list = S.messages[to] || [];
      if (!r.ok) {
        for (var i = 0; i < list.length; i++) if (list[i].clientId === cid) list[i]._failed = true;
        renderMessages(to);
        toast((r.data && r.data.error) || T('发送失败，请重试。', 'Failed to send.'));
        return;
      }
      appendMessage(Object.assign({}, r.data.message, { _pending: false }));
      // 如果当前还停留在这个会话则重绘
      if (Number(S.activePeer) === to) renderMessages(to);
      updatePeerFromMessage(r.data.message);
    });
  }

  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(132, ta.scrollHeight) + 'px';
  }

  /* ---------------- SSE 实时通道 ---------------- */
  var pollTimer = null;
  function connectStream() {
    if (!window.EventSource) { startPolling(); return; }
    if (S.es) { try { S.es.close(); } catch (e) { /* ignore */ } }
    var es;
    try { es = new EventSource('/api/im/stream'); } catch (e) { startPolling(); return; }
    S.es = es;
    es.addEventListener('open', function () { S.esOk = true; stopPolling(); });
    es.addEventListener('hello', function (ev) {
      S.esOk = true;
      try {
        var d = JSON.parse(ev.data);
        var online = {};
        (d.online_friends || []).forEach(function (id) { online[id] = true; });
        S.friends.forEach(function (f) { f.online = !!online[f.id] || Number(f.id) === Number(S.me.id); });
        S.conversations.forEach(function (c) { c.online = !!online[c.id] || Number(c.id) === Number(S.me.id); });
        if (d.unread) {
          if (d.unread.byPeer) {
            S.friends.forEach(function (f) { if (d.unread.byPeer[f.id] != null && Number(S.activePeer) !== Number(f.id)) f.unread = d.unread.byPeer[f.id]; });
            S.conversations.forEach(function (c) { if (d.unread.byPeer[c.id] != null && Number(S.activePeer) !== Number(c.id)) c.unread = d.unread.byPeer[c.id]; });
          }
        }
        renderAll();
      } catch (e) { /* ignore */ }
    });
    es.addEventListener('message', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      var m = d.message; if (!m) return;
      if (d.fromUser && !findPeer(d.fromUser.id)) upsertConversation(d.fromUser, null);
      var added = appendMessage(m);
      var peerId = Number(m.from) === Number(S.me.id) ? Number(m.to) : Number(m.from);
      var peer = findAnyUser(peerId) || (m.fromUser && Number(m.fromUser.id) === peerId ? m.fromUser : null);
      if (Number(m.from) !== Number(S.me.id)) {
        if (Number(S.activePeer) === peerId && !document.hidden) {
          // 当前会话可见：立即回执已读
          setTimeout(function () { markRead(peerId, m.id); }, 60);
        } else if (added) {
          var nm = peer ? (window.ZUser && ZUser.nameOf ? ZUser.nameOf(peer) : (peer.displayName || peer.username)) : T('站内用户', 'A user');
          toast(T('收到 ' + nm + ' 的新消息', 'New message from ' + nm));
        }
      }
      updatePeerFromMessage(m);
      updateChatHead();
      if (Number(S.activePeer) === peerId && added) renderMessages(peerId);
    });
    es.addEventListener('friend_request', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d && d.from) {
        if (!(S.requests.incoming || []).some(function (x) { return Number(x.id) === Number(d.from.id); })) {
          S.requests.incoming.unshift(d.from);
        }
        toast(T((d.from.displayName || d.from.username) + ' 请求添加你为好友', (d.from.displayName || d.from.username) + ' sent you a friend request'));
        renderRequests(); syncBadges();
      }
      reloadBootstrap();
    });
    es.addEventListener('friend_accept', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d && d.friend) toast(T('你和 ' + (d.friend.displayName || d.friend.username) + ' 已成为好友，可以开始聊天了。', 'You and ' + (d.friend.displayName || d.friend.username) + ' are now friends.'));
      reloadBootstrap();
    });
    es.addEventListener('friend_removed', function () { reloadBootstrap(); });
    es.addEventListener('read', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (!d || !d.by) return;
      var peerId = Number(d.by), list = S.messages[peerId] || [];
      list.forEach(function (m) { if (Number(m.from) === Number(S.me.id) && Number(m.id) <= Number(d.lastId || 0) && !m.readAt) m.readAt = d.at || new Date().toISOString(); });
      if (Number(S.activePeer) === peerId) renderMessages(peerId);
    });
    es.addEventListener('presence', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (!d || !d.userId) return;
      var f = findFriend(d.userId), c = findConversation(d.userId);
      if (f) f.online = !!d.online;
      if (c) c.online = !!d.online;
      S.online[d.userId] = !!d.online;
      renderChats(); renderFriends(); updateChatHead();
    });
    es.addEventListener('error', function () {
      S.esOk = false;
      startPolling();
    });
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (document.hidden || S.esOk) return;
      pollOnce();
    }, 6000);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function pollOnce() {
    api('GET', '/api/im/bootstrap').then(function (r) {
      if (!r.ok) return;
      S.friends = r.data.friends || [];
      S.conversations = r.data.conversations || [];
      S.prefs = r.data.prefs || S.prefs;
      S.requests = r.data.requests || S.requests;
      S.unread = r.data.unread || S.unread;
      if (S.activePeer) S.activePeerUser = findAnyUser(S.activePeer) || S.activePeerUser;
      renderPrefs();
      renderAll();
      if (S.activePeer && S.tab === 'chats') {
        api('GET', '/api/im/messages?peer=' + S.activePeer + '&limit=100').then(function (rr) {
          if (rr.ok) { S.messages[S.activePeer] = rr.data.messages || []; renderMessages(S.activePeer); }
        });
      }
    });
  }

  /* ---------------- 当前在线（消息页内弹窗 + 分页） ---------------- */
  function updateOnlineCount(n) {
    var elc = $('[data-im-online-count]'); if (!elc) return;
    var v = Number(n);
    elc.textContent = Number.isFinite(v) ? String(v) : '…';
  }
  function loadOnlineCount() {
    return api('GET', '/api/social/online?_=' + Date.now()).then(function (r) {
      if (!r.ok || !r.data) return;
      var o = r.data.online || r.data;
      updateOnlineCount(o.users != null ? o.users : o.total);
    });
  }
  function ensureOnlineCountTimer() {
    if (S.onlineCountTimer) return;
    S.onlineCountTimer = setInterval(function () { if (!document.hidden && S.me) loadOnlineCount(); }, 30000);
  }
  function stopOnlineCountTimer() { if (S.onlineCountTimer) { clearInterval(S.onlineCountTimer); S.onlineCountTimer = null; } }
  function onlineModalEl() { return $('[data-im-online-modal]'); }
  function openOnlineModal() {
    var m = onlineModalEl(); if (!m) return;
    S.onlineList.open = true;
    S.onlineList.loaded = false;
    S.onlineList.error = '';
    S.onlineList.page = 1;
    m.hidden = false;
    document.body.classList.add('im-modal-open');
    var closeBtn = $('[data-im-online-close]', m);
    if (closeBtn) setTimeout(function () { try { closeBtn.focus(); } catch (e) { /* ignore */ } }, 30);
    loadOnlinePage(1);
  }
  function closeOnlineModal() {
    var m = onlineModalEl(); if (!m) return;
    S.onlineList.open = false;
    m.hidden = true;
    document.body.classList.remove('im-modal-open');
    var trigger = $('[data-im-online-open]');
    if (trigger) { try { trigger.focus(); } catch (e) { /* ignore */ } }
  }
  function loadOnlinePage(page) {
    var m = onlineModalEl(); if (!m || !S.onlineList.open) return;
    var pg = Number(page || 1);
    if (!isFinite(pg) || pg < 1) pg = 1;
    S.onlineList.page = pg;
    S.onlineList.loading = true;
    var mySeq = ++S.onlineList.seq;
    renderOnlineModal();
    api('GET', '/api/im/online?page=' + encodeURIComponent(pg) + '&limit=' + encodeURIComponent(S.onlineList.limit) + '&_=' + Date.now()).then(function (r) {
      if (mySeq !== S.onlineList.seq) return;
      S.onlineList.loading = false;
      if (r.status === 401) { closeOnlineModal(); showGuest(); return; }
      if (!r.ok || !r.data) {
        S.onlineList.error = (r.data && r.data.error) || T('在线用户加载失败，请重试。', 'Failed to load online users. Please retry.');
        renderOnlineModal();
        return;
      }
      S.onlineList.error = '';
      S.onlineList.loaded = true;
      S.onlineList.page = Number(r.data.page || 1);
      S.onlineList.total = Number(r.data.total || 0);
      S.onlineList.total_pages = Math.max(1, Number(r.data.total_pages || 1));
      S.onlineList.items = Array.isArray(r.data.items) ? r.data.items : [];
      S.onlineList.stats = r.data.online || null;
      if (r.data.online && r.data.online.users != null) updateOnlineCount(r.data.online.users);
      else updateOnlineCount(S.onlineList.total);
      renderOnlineModal();
    });
  }
  function pagerNumbers(cur, total) {
    var out = [];
    if (total <= 7) { for (var i = 1; i <= total; i++) out.push(i); return out; }
    out.push(1);
    if (cur > 4) out.push('…');
    var start = Math.max(2, cur - 1), end = Math.min(total - 1, cur + 1);
    for (var j = start; j <= end; j++) out.push(j);
    if (cur < total - 3) out.push('…');
    out.push(total);
    return out;
  }
  function onlineRow(u) {
    var row = el('article', 'im-online-row');
    var aw = el('span', 'im-ava-wrap');
    aw.appendChild(ZU.avatar(u, 'sz-sm'));
    aw.appendChild(el('i', 'im-online-dot on'));
    row.appendChild(aw);
    var main = el('div', 'im-online-main');
    var nameRow = el('div', 'im-online-name');
    nameRow.appendChild(el('b', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
    if (u.is_self) nameRow.appendChild(el('span', 'im-online-self', T('我', 'You')));
    if (u.relation === 'friends') nameRow.appendChild(el('span', 'im-online-rel friends', T('已是好友', 'Friend')));
    var pc = personaChip(u);
    if (pc) nameRow.appendChild(pc);
    main.appendChild(nameRow);
    var metaBits = ['@' + u.username];
    if (u.personaProfile && u.personaProfile.name) metaBits.push(u.personaProfile.name);
    else if (u.identity && u.identity.label) metaBits.push(u.identity.label);
    if (u.bio) metaBits.push(u.bio);
    main.appendChild(el('div', 'im-online-meta', metaBits.join(' · ')));
    appendSocRow(main, u, 'zsoc-online-row');
    row.appendChild(main);
    if (!u.is_self) {
      var actions = el('div', 'im-online-actions');
      var bMsg = el('button', 'im-btn sm' + (u.relation === 'friends' ? ' primary' : ''), T('发消息', 'Message'));
      bMsg.type = 'button';
      bMsg.addEventListener('click', function () { closeOnlineModal(); openChat(u.id); focusComposer(); });
      actions.appendChild(bMsg);
      if (u.relation === 'friends') {
        // friend: message only
      } else if (u.relation === 'incoming') {
        var bAccept = el('button', 'im-btn sm primary', T('接受', 'Accept')); bAccept.type = 'button';
        bAccept.addEventListener('click', function () { closeOnlineModal(); acceptAndChat(u.id); });
        actions.appendChild(bAccept);
      } else if (u.relation === 'outgoing') {
        var bSent = el('button', 'im-btn sm', T('已申请', 'Sent')); bSent.type = 'button'; bSent.disabled = true;
        actions.appendChild(bSent);
      } else {
        var bAdd = el('button', 'im-btn sm primary', T('加好友', 'Add friend')); bAdd.type = 'button';
        bAdd.addEventListener('click', function () { requestFriend(u); });
        actions.appendChild(bAdd);
      }
      row.appendChild(actions);
    }
    return row;
  }
  function renderOnlineModal() {
    var m = onlineModalEl(); if (!m) return;
    var sub = $('[data-im-online-sub]', m);
    var box = $('[data-im-online-list]', m);
    var info = $('[data-im-online-pageinfo]', m);
    var pager = $('[data-im-online-pager]', m);
    var st = S.onlineList;
    if (sub) {
      var stats = st.stats || {};
      var uCount = stats.users != null ? stats.users : st.total;
      var visitors = stats.visitors != null ? stats.visitors : 0;
      sub.textContent = T('当前站点有 ', 'On site now: ') + uCount + T(' 位注册用户在线', ' signed-in users online') + (visitors ? T('，另有 ' + visitors + ' 位访客正在浏览', ', plus ' + visitors + ' visitors browsing') : '') + T('。列表按最近活跃排序，每 ' + st.limit + ' 人一页。', '. Sorted by recent activity, ' + st.limit + ' per page.');
    }
    if (info) info.textContent = T('第 ' + st.page + ' / ' + Math.max(1, st.total_pages || 1) + ' 页 · 共 ' + st.total + ' 人在线', 'Page ' + st.page + ' / ' + Math.max(1, st.total_pages || 1) + ' · ' + st.total + ' online');
    if (box) {
      if (st.loading && !st.loaded) {
        box.innerHTML = '';
        box.appendChild(el('div', 'im-online-loading', T('正在读取当前在线用户…', 'Loading online users…')));
      } else if (st.error) {
        box.innerHTML = '';
        var err = el('div', 'im-online-empty', st.error);
        var retry = el('button', 'im-btn sm primary', T('重试', 'Retry'));
        retry.type = 'button';
        retry.addEventListener('click', function () { loadOnlinePage(st.page); });
        err.appendChild(el('br')); err.appendChild(retry);
        box.appendChild(err);
      } else if (!st.items.length) {
        box.innerHTML = '';
        box.appendChild(el('div', 'im-online-empty', T('现在还没有其他注册用户在线。打开站点其他页面会保持在线状态，稍后刷新看看。', 'No other signed-in users online right now. Keep a site tab open to stay online; refresh again shortly.')));
      } else {
        box.innerHTML = '';
        st.items.forEach(function (u) { box.appendChild(onlineRow(u)); });
      }
    }
    if (pager) {
      pager.innerHTML = '';
      var totalPages = Math.max(1, st.total_pages || 1);
      var prev = el('button', 'im-online-prev', '‹ ' + T('上一页', 'Prev'));
      prev.type = 'button'; prev.disabled = st.loading || st.page <= 1;
      prev.setAttribute('data-im-online-prev', '');
      prev.addEventListener('click', function () { if (st.page > 1) loadOnlinePage(st.page - 1); });
      pager.appendChild(prev);
      pagerNumbers(st.page, totalPages).forEach(function (n) {
        if (n === '…') { pager.appendChild(el('span', 'im-online-ellipsis', '…')); return; }
        var b = el('button', 'im-online-page' + (Number(n) === Number(st.page) ? ' active' : ''), String(n));
        b.type = 'button'; b.disabled = st.loading; b.setAttribute('data-im-online-page', String(n));
        if (Number(n) === Number(st.page)) b.setAttribute('aria-current', 'page');
        b.addEventListener('click', function () { if (Number(n) !== Number(st.page)) loadOnlinePage(Number(n)); });
        pager.appendChild(b);
      });
      var next = el('button', 'im-online-next', T('下一页', 'Next') + ' ›');
      next.type = 'button'; next.disabled = st.loading || st.page >= totalPages;
      next.setAttribute('data-im-online-next', '');
      next.addEventListener('click', function () { if (st.page < totalPages) loadOnlinePage(st.page + 1); });
      pager.appendChild(next);
    }
  }

  /* ---------------- 应用令牌（供 ZStudio 下一阶段接入） ---------------- */
  function loadTokens() {
    var wrap = $('[data-im-tokens]'); if (!wrap) return;
    api('GET', '/api/auth/tokens').then(function (r) {
      if (!r.ok) return;
      wrap.innerHTML = '';
      var list = r.data.tokens || [];
      if (!list.length) { wrap.appendChild(el('div', 'im-empty-tip', T('还没有应用令牌。', 'No app tokens yet.'))); return; }
      list.forEach(function (t) {
        var row = el('div', 'im-token-row');
        var label = el('span', 'im-row-sub', t.label + ' · ' + t.prefix + '… · ' + fmtTime(t.createdAt) + (t.lastUsedAt ? ' · ' + T('最近使用 ', 'last used ') + fmtTime(t.lastUsedAt) : ''));
        row.appendChild(label);
        var rev = el('button', 'im-btn sm danger', T('吊销', 'Revoke')); rev.type = 'button';
        rev.addEventListener('click', function () {
          api('POST', '/api/auth/tokens/' + encodeURIComponent(t.id), {}).then(function (rr) { if (rr.ok) loadTokens(); });
        });
        row.appendChild(rev);
        wrap.appendChild(row);
      });
    });
  }
  function bindTokenBox() {
    var btn = $('[data-im-token-create]'); if (!btn) return;
    btn.addEventListener('click', function () {
      var input = $('[data-im-token-label]');
      var label = (input && input.value || '').trim() || T('ZStudio 客户端', 'ZStudio client');
      btn.disabled = true;
      api('POST', '/api/auth/tokens', { label: label }).then(function (r) {
        btn.disabled = false;
        if (!r.ok) { toast((r.data && r.data.error) || T('生成失败', 'Failed')); return; }
        var out = $('[data-im-token-out]');
        if (out) { out.hidden = false; out.textContent = r.data.token; }
        if (input) input.value = '';
        loadTokens();
      });
    });
    var copy = $('[data-im-token-copy]'); if (copy) copy.addEventListener('click', function () {
      var out = $('[data-im-token-out]');
      if (!out || out.hidden || !out.textContent) return;
      try { navigator.clipboard.writeText(out.textContent).then(function () { toast(T('令牌已复制', 'Token copied')); }); } catch (e) { /* ignore */ }
    });
  }

  /* ---------------- 绑定事件 ---------------- */
  function bind() {
    $all('[data-im-tab]').forEach(function (b) { b.addEventListener('click', function () { switchTab(b.getAttribute('data-im-tab')); }); });
    var cs = $('[data-im-chat-search]');
    if (cs) cs.addEventListener('input', function () { S.chatFilter = cs.value; renderChats(); });
    var us = $('[data-im-user-search]');
    if (us) us.addEventListener('input', function () {
      S.findQuery = us.value || '';
      clearTimeout(searchTimer);
      if (!S.findQuery.trim()) { S.userResults = []; renderFind(); return; }
      searchTimer = setTimeout(function () { searchUsers(us.value); }, 260);
    });
    var friendSearch = $('[data-im-friend-search]');
    if (friendSearch) friendSearch.addEventListener('input', function () {
      S.friendAddQuery = friendSearch.value || '';
      clearTimeout(friendAddTimer);
      var q = String(S.friendAddQuery || '').trim();
      if (!q) { S.friendAddResults = []; S.friendAddSearching = false; renderFriendAdd(); return; }
      S.friendAddSearching = true;
      S.friendAddResults = [];
      renderFriendAdd();
      friendAddTimer = setTimeout(function () { searchFriendAddUsers(q); }, 260);
    });
    var findRecBox = $('[data-im-find-rec]');
    if (findRecBox) findRecBox.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-im-rec-shuffle]');
      if (!b) return; ev.preventDefault(); loadRecommend('find', true);
    });
    var compRecBox = $('[data-im-compose-rec]');
    if (compRecBox) compRecBox.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-im-rec-shuffle]');
      if (!b) return; ev.preventDefault(); loadRecommend('compose', true);
    });
    var form = $('[data-im-composer]');
    if (form) form.addEventListener('submit', function (ev) { ev.preventDefault(); send(); });
    var input = $('[data-im-input]');
    if (input) {
      input.addEventListener('input', function () { autoGrow(input); });
      input.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); send(); }
      });
    }
    var cpBack = $('[data-im-compose-back]');
    if (cpBack) cpBack.addEventListener('click', function () { closeCompose(); });
    var cpSearch = $('[data-im-compose-search]');
    if (cpSearch) cpSearch.addEventListener('input', function () {
      S.composeQuery = cpSearch.value;
      clearTimeout(composeSearchTimer);
      var q = String(S.composeQuery || '').trim();
      if (!q) { S.composeSearching = false; S.composeUsers = []; renderCompose(); return; }
      S.composeSearching = true; S.composeUsers = []; renderCompose();
      composeSearchTimer = setTimeout(function () { searchComposeUsers(q); }, 240);
    });
    var guestLogin = $('[data-im-guest-login]'); if (guestLogin) guestLogin.addEventListener('click', function () { ZU.open('login'); });
    var guestReg = $('[data-im-guest-register]'); if (guestReg) guestReg.addEventListener('click', function () { ZU.open('register'); });
    var emailToggle = $('[data-im-email-toggle]');
    if (emailToggle) emailToggle.addEventListener('change', function () { savePrefs(emailToggle.checked); });
    var fileBtn = $('[data-im-file-btn]'), fileInput = $('[data-im-file-input]');
    if (fileBtn && fileInput) {
      fileBtn.addEventListener('click', function () {
        if (!S.activePeer) return;
        if (!isFriend(S.activePeer)) { toast(T('只能给好友发送文件，请先加好友。', 'Add friend first to send files.')); return; }
        fileInput.click();
      });
      fileInput.addEventListener('change', function () {
        var file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) sendFile(file);
      });
    }
    bindTokenBox();
    var onlineOpen = $('[data-im-online-open]');
    if (onlineOpen) onlineOpen.addEventListener('click', openOnlineModal);
    var onlineModal = onlineModalEl();
    if (onlineModal) {
      onlineModal.addEventListener('click', function (ev) { if (ev.target === onlineModal) closeOnlineModal(); });
    }
    var onlineClose = $('[data-im-online-close]');
    if (onlineClose) onlineClose.addEventListener('click', closeOnlineModal);
    var onlineRefresh = $('[data-im-online-refresh]');
    if (onlineRefresh) onlineRefresh.addEventListener('click', function () { loadOnlineCount(); loadOnlinePage(S.onlineList.page || 1); });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && S.onlineList.open) closeOnlineModal();
    });
    window.addEventListener('zuser:identity', function (ev) {
      if (ev.detail && ev.detail.user) {
        S.me = ev.detail.user;
        renderMe();
      }
      reloadBootstrap();
    });
    window.addEventListener('zuser:unread', function (ev) {
      if (ev.detail && ev.detail.unread) {
        // 只同步头部未读，不覆盖本地好友未读明细
      }
    });
  }

  function start() {
    bind();
    ZU.onReady(function (st) {
      if (st && st.user) enterApp(st); else showGuest();
    });
    // 兜底：若 zuser 脚本加载稍慢，2.5 秒后仍未就绪则主动刷新一次
    setTimeout(function () { if (!ZU.state.loaded) ZU.refresh(); }, 2500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
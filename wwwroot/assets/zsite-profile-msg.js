/*!
 * Z-Studio 知识画像页：消息提示条 + 在线人数 + 同行广场（zsite-profile-msg.js）
 * - 消息：SSE（/api/im/stream，失败退回轮询 /api/im/bootstrap）实时未读 + 右上角新消息提示
 * - 在线：/api/social/online 实时在线人数，显示在消息条提示与发送按钮之间
 * - 同行广场：/api/im/recommend 由推荐引擎按知识画像推荐相近的同行，可加好友/接受并聊天/换一批
 */
(function () {
  'use strict';
  var ZU = window.ZUser;
  if (!ZU) return;
  var T = ZU.t, el = ZU.el;
  var root = null, recRoot = null, idRoot = null;
  var S = {
    user: null, unread: 0, latest: null, friends: {}, es: null, poll: null, connected: false,
    online: { total: 0, users: 0, visitors: 0 }, onlineLoaded: false,
    rec: { items: [], me: null, loading: false, loaded: false, refreshing: false }
  };
  var PERSONA_NAMES = {
    explorer: { zh: '技术探索者', en: 'Explorer' },
    developer: { zh: '独立开发者', en: 'Developer' },
    industry: { zh: '工业负责人', en: 'Industry' },
    creator: { zh: '内容创作者', en: 'Creator' },
    researcher: { zh: 'AI 研究者', en: 'Researcher' }
  };

  function $(sel, r) { return (r || document).querySelector(sel); }
  function chatUrl(peerId) { return peerId ? ('/im.html?peer=' + encodeURIComponent(peerId)) : '/im.html'; }
  var SEND_URL = '/im.html?compose=1';

  function personaLabel(p) {
    var m = PERSONA_NAMES[p] || PERSONA_NAMES.explorer;
    return T(m.zh, m.en);
  }
  function localProfile() {
    try { return localStorage.getItem('zstudio-profile') || ''; } catch (e) { return ''; }
  }
  function iconSvg() {
    return '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>';
  }
  function sendSvg() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/></svg>';
  }
  function pushSvg() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>';
  }

  function notice(msg) {
    var t = $('.im-toast');
    if (!t) { t = el('div', 'im-toast'); document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('on'); }, 2400);
  }

  /* ---------------- 消息提示条 ---------------- */
  function render(pulse) {
    if (!root) return;
    root.innerHTML = '';
    var logged = !!S.user;
    var unread = logged ? Number(S.unread || 0) : 0;
    var card = el('div', 'pmsg-card' + (pulse ? ' pmsg-pulse' : ''));
    card.setAttribute('data-state', !logged ? 'guest' : (unread > 0 ? 'unread' : 'idle'));

    var hint = el('button', 'pmsg-hint');
    hint.type = 'button';
    hint.setAttribute('data-pmsg-hint', '');
    var ico = el('span', 'pmsg-ico');
    ico.innerHTML = iconSvg();
    hint.appendChild(ico);

    var text = el('span', 'pmsg-text');
    var title, sub;
    if (!logged) {
      title = T('站内消息', 'Messages');
      sub = T('登录后接收消息提醒，给站内任何用户发送消息', 'Sign in to get message alerts and message anyone on the site');
    } else if (unread > 0) {
      title = T('收到 ' + (unread > 99 ? '99+' : unread) + ' 条未读消息', unread > 99 ? '99+ unread messages' : ('You have ' + unread + ' unread message' + (unread > 1 ? 's' : '')));
      sub = S.latest
        ? T('最近来自 ' + S.latest.name + '：' + S.latest.body, 'Latest from ' + S.latest.name + ': ' + S.latest.body)
        : T('点击查看未读消息', 'Click to view messages');
    } else {
      title = T('站内消息', 'Messages');
      sub = T('暂无新消息；有人发来消息时会在这里提示', 'No new messages. New messages will show up here.');
    }
    text.appendChild(el('strong', '', title));
    var subEl = el('span', '', sub);
    subEl.setAttribute('data-pmsg-sub', '');
    text.appendChild(subEl);
    hint.appendChild(text);
    if (logged && unread > 0) {
      hint.appendChild(el('span', 'pmsg-count', unread > 99 ? '99+' : String(unread)));
    }
    hint.addEventListener('click', function () {
      if (!S.user) { ZU.open('login'); return; }
      window.location.href = chatUrl(unread > 0 && S.latest ? S.latest.from : 0);
    });
    card.appendChild(hint);

    var online = el('span', 'pmsg-online');
    online.title = T('当前在线人数', 'People online now');
    online.appendChild(el('i', 'pmsg-online-dot'));
    var onb = el('b', '', S.onlineLoaded ? String(S.online.total || 0) : '…');
    onb.setAttribute('data-pmsg-online', '');
    online.appendChild(onb);
    online.appendChild(document.createTextNode(T(' 人在线', ' online')));
    card.appendChild(online);

    var send = el('a', 'pmsg-send');
    send.href = SEND_URL;
    send.setAttribute('data-pmsg-send', '');
    send.innerHTML = sendSvg();
    send.appendChild(document.createTextNode(T('发送消息', 'Send')));
    card.appendChild(send);

    if (logged) {
      var push = el('a', 'pmsg-send pmsg-push');
      push.href = '/im.html?push=1';
      push.setAttribute('data-pmsg-push', '');
      push.title = T('把图文内容推送到 Z-Studio', 'Push content to Z-Studio');
      push.innerHTML = pushSvg();
      push.appendChild(document.createTextNode(T('推送内容', 'Push')));
      card.appendChild(push);
    }

    root.appendChild(card);
  }

  /* ---------------- 在线人数 ---------------- */
  function loadOnline() {
    return fetch('/api/social/online', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d && d.ok && d.online) {
          S.online = { total: Number(d.online.total || 0), users: Number(d.online.users || 0), visitors: Number(d.online.visitors || 0) };
          S.onlineLoaded = true;
          paintOnline();
        }
      }).catch(function () { /* ignore */ });
  }
  function paintOnline() {
    var txt = S.onlineLoaded ? String(S.online.total || 0) : '…';
    var list = document.querySelectorAll('[data-pmsg-online], [data-psoc-online]');
    for (var i = 0; i < list.length; i++) list[i].textContent = txt;
  }

  /* ---------------- 站内消息（SSE） ---------------- */
  function applyBootstrap(d) {
    d = d || {};
    var friends = d.friends || [];
    S.friends = {};
    var byPeer = (d.unread && d.unread.byPeer) || {};
    var total = 0, latest = null;
    friends.forEach(function (f) {
      S.friends[f.id] = f;
      var n = Number(f.unread || 0);
      if (!n && byPeer[f.id]) n = Number(byPeer[f.id]) || 0;
      if (n > 0) {
        total += n;
        var at = (f.lastMessage && f.lastMessage.at) || '';
        if (!latest || String(at) > String(latest.at)) {
          latest = {
            from: Number(f.id),
            name: (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)),
            body: String((f.lastMessage && f.lastMessage.body) || '').replace(/\s+/g, ' ').slice(0, 60),
            count: n,
            at: at
          };
        }
      }
    });
    if (!latest) {
      var keys = Object.keys(byPeer);
      for (var i = 0; i < keys.length; i++) {
        if (Number(byPeer[keys[i]] || 0) > 0) {
          latest = { from: Number(keys[i]), name: T('站内用户', 'A user'), body: '', count: Number(byPeer[keys[i]]), at: '' };
          break;
        }
      }
    }
    var sum = d.unread && Number(d.unread.messages || 0);
    if (typeof sum === 'number' && sum > total) total = sum;
    S.unread = total;
    S.latest = latest;
    render(false);
  }

  function loadBootstrap() {
    return ZU.api('GET', '/api/im/bootstrap').then(function (r) {
      if (r && r.ok) applyBootstrap(r.data || {});
      return r;
    });
  }
  function stopPolling() { if (S.poll) { clearInterval(S.poll); S.poll = null; } }
  function startPolling() {
    if (S.poll || !S.user) return;
    S.poll = setInterval(function () { if (!document.hidden && S.user) loadBootstrap(); }, 12000);
  }
  function disconnect() {
    if (S.es) { try { S.es.close(); } catch (e) { /* ignore */ } S.es = null; }
    stopPolling();
    S.connected = false;
  }

  function showToast(name, body, fromId) {
    var old = $('.pmsg-toast');
    if (old) old.remove();
    var t = el('div', 'pmsg-toast');
    t.setAttribute('role', 'status');
    t.appendChild(el('span', 'pmsg-toast-dot'));
    var main = el('div', 'pmsg-toast-main');
    main.appendChild(el('strong', '', T('收到 ' + name + ' 的新消息', 'New message from ' + name)));
    main.appendChild(el('span', '', String(body || '').replace(/\s+/g, ' ').slice(0, 80)));
    t.appendChild(main);
    var go = el('a', 'pmsg-toast-go', T('查看', 'Open'));
    go.href = chatUrl(fromId);
    t.appendChild(go);
    var x = el('button', 'pmsg-toast-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', T('关闭提示', 'Dismiss'));
    x.addEventListener('click', function () { t.classList.remove('on'); setTimeout(function () { if (t.parentNode) t.remove(); }, 220); });
    t.appendChild(x);
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('on'); }, 20);
    t._tm = setTimeout(function () {
      t.classList.remove('on');
      setTimeout(function () { if (t.parentNode) t.remove(); }, 240);
    }, 6500);
  }

  function connect() {
    disconnect();
    if (!S.user) return;
    if (!window.EventSource) { startPolling(); loadBootstrap(); return; }
    var es;
    try { es = new EventSource('/api/im/stream'); } catch (e) { startPolling(); loadBootstrap(); return; }
    S.es = es;
    es.addEventListener('hello', function () { S.connected = true; stopPolling(); loadBootstrap(); });
    es.addEventListener('message', function (ev) {
      var d = {}; try { d = JSON.parse(ev.data); } catch (e) { return; }
      var m = d && d.message;
      if (!m) return;
      if (S.user && Number(m.from) === Number(S.user.id)) return;
      var fromId = Number(m.from);
      var f = S.friends[fromId];
      var fu = d && d.fromUser && Number(d.fromUser.id) === fromId ? d.fromUser : null;
      if (!f && fu) { S.friends[fromId] = fu; f = fu; }
      var name = f ? (window.ZUser && ZUser.nameOf ? ZUser.nameOf(f) : (f.displayName || f.username)) : T('站内用户', 'A user');
      var body = String(m.body || '');
      if (S.latest && S.latest.from === fromId) S.latest.count = Number(S.latest.count || 0) + 1;
      else S.latest = { from: fromId, name: name, body: body.replace(/\s+/g, ' ').slice(0, 60), count: 1, at: m.at || '' };
      S.latest.name = name;
      S.latest.body = body.replace(/\s+/g, ' ').slice(0, 60);
      S.latest.at = m.at || S.latest.at || '';
      S.unread = Number(S.unread || 0) + 1;
      render(true);
      showToast(name, body, fromId);
      try {
        ZU.setUnread({ messages: S.unread, friend_requests: (ZU.state.unread && ZU.state.unread.friend_requests) || 0 });
      } catch (e) { /* ignore */ }
    });
    es.addEventListener('read', function () { loadBootstrap(); });
    es.addEventListener('error', function () { S.connected = false; startPolling(); });
    loadBootstrap();
  }

  /* ---------------- 社区身份与人物画像（我的） ---------------- */
  function renderIdentity() {
    if (!idRoot) return;
    idRoot.innerHTML = '';
    var panel = el('section', 'pid-panel');
    panel.setAttribute('data-pid-panel', '');
    var head = el('div', 'pid-head');
    head.appendChild(el('span', 'pid-kicker', T('社区身份 · 人物画像', 'COMMUNITY IDENTITY · PERSONA')));
    head.appendChild(el('h2', 'pid-title', T('登记社区身份，绑定你的 QQ 群人物画像', 'Register your community identity and link your QQ-group persona')));
    panel.appendChild(head);
    if (!S.user) {
      var guest = el('div', 'pid-guest');
      guest.appendChild(el('p', '', T('登录后可登记 QQ 号或微信号，绑定 QQ 群人物画像完成社区身份核验；其他社区成员也能看到你的六边形人物画像。', 'Sign in to register a QQ or WeChat ID, link your QQ-group persona for verification, and show your hexagonal community persona to others.')));
      var acts = el('div', 'pid-actions');
      var lb = el('button', 'psoc-btn primary', T('登录', 'Sign in')); lb.type = 'button';
      lb.addEventListener('click', function () { ZU.open('login'); });
      acts.appendChild(lb);
      guest.appendChild(acts);
      panel.appendChild(guest);
      idRoot.appendChild(panel);
      return;
    }
    var u = S.user;
    var idn = u.identity || { status: 'unverified', label: '身份待补全', detail: '', hasQq: false, hasWechat: false, personaBound: false };
    var grid = el('div', 'pid-grid');
    var left = el('div', 'pid-me');
    var who = el('div', 'pid-who');
    var ava = ZU.avatar(u, 'sz-sm');
    ava.classList.add('pid-ava');
    who.appendChild(ava);
    var whoMeta = el('div', 'pid-who-meta');
    whoMeta.appendChild(el('strong', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(u) : (u.displayName || u.username))));
    whoMeta.appendChild(el('span', 'pid-username', '@' + u.username));
    who.appendChild(whoMeta);
    left.appendChild(who);
    var badges = el('div', 'pid-badges');
    badges.appendChild(ZU.identityBadge ? ZU.identityBadge(idn) : el('span', 'zid-badge', idn.label || ''));
    if (idn.hasQq && idn.qqMasked) badges.appendChild(el('span', 'pid-contact', 'QQ ' + idn.qqMasked));
    if (idn.hasWechat) badges.appendChild(el('span', 'pid-contact', T('微信已登记', 'WeChat registered')));
    if (ZU.appendSocialBadges) ZU.appendSocialBadges(badges, u);
    left.appendChild(badges);
    left.appendChild(el('p', 'pid-detail', idn.detail || ''));
    var actsL = el('div', 'pid-actions');
    var edit = el('button', 'psoc-btn primary', idn.status === 'unverified' ? T('立即补全身份', 'Complete identity') : T('修改身份信息', 'Edit identity'));
    edit.type = 'button';
    edit.setAttribute('data-pid-edit', '');
    edit.addEventListener('click', function () { if (ZU.openIdentity) ZU.openIdentity(); });
    actsL.appendChild(edit);
    if (u.id) {
      var pub = el('a', 'psoc-btn', T('我的社区主页', 'My community profile'));
      pub.href = '/forum/u/' + encodeURIComponent(u.id);
      actsL.appendChild(pub);
    }
    var send = el('a', 'psoc-btn', T('发送消息', 'Send message'));
    send.href = SEND_URL;
    actsL.appendChild(send);
    left.appendChild(actsL);
    left.appendChild(el('p', 'pid-note', T('QQ 号仅用于绑定 QQ 群人物画像，完成身份核验后显示「身份已核验」；QQ 号和微信号不会公开展示。', 'QQ links your QQ-group persona for verification; QQ/WeChat IDs are never shown publicly.')));
    grid.appendChild(left);

    var right = el('div', 'pid-persona');
    var persona = u.personaProfile || null;
    if (persona) {
      var radarWrap = el('div', 'pid-radar');
      var svg = ZU.radarSvg ? ZU.radarSvg(persona, { size: 190, labels: true }) : null;
      if (svg) radarWrap.appendChild(svg);
      right.appendChild(radarWrap);
      var pinfo = el('div', 'pid-pinfo');
      var prow = el('div', 'pid-prow');
      prow.appendChild(el('b', '', persona.name || T('社区人物画像', 'Community persona')));
      if (persona.score) prow.appendChild(el('span', 'zpersona-score', T('匹配度 ', 'match ') + persona.score + '%'));
      pinfo.appendChild(prow);
      if (persona.description || persona.summary) pinfo.appendChild(el('p', 'pid-pdesc', persona.description || persona.summary));
      if (persona.tags && persona.tags.length) {
        var tags = el('div', 'zpersona-tags');
        persona.tags.slice(0, 6).forEach(function (t) { tags.appendChild(el('span', '', t)); });
        pinfo.appendChild(tags);
      }
      var more = el('button', 'pid-persona-more', T('查看完整人物画像', 'View full persona'));
      more.type = 'button';
      more.addEventListener('click', function () { if (ZU.openPersona) ZU.openPersona(u); });
      pinfo.appendChild(more);
      right.appendChild(pinfo);
    } else {
      var empty = el('div', 'pid-pempty');
      empty.appendChild(el('b', '', T('尚未绑定 QQ 群人物画像', 'No QQ-group persona bound yet')));
      empty.appendChild(el('p', '', idn.hasQq
        ? T('已登记 QQ 号。画像工具从 QQ 群提取人物画像并绑定后，这里会显示六边形社区人物画像与「身份已核验」标记。', 'QQ registered. When the persona tool binds your QQ-group profile, your hexagonal persona and verified badge appear here.')
        : T('填写 QQ 号后，外部画像工具会从 QQ 群提取人物画像并绑定到你的账号，作为社区身份核验依据。', 'Add your QQ number; the persona tool will bind your QQ-group persona as community identity verification.')));
      right.appendChild(empty);
    }
    grid.appendChild(right);
    panel.appendChild(grid);
    idRoot.appendChild(panel);
  }

  function peerPersonaChip(it) {
    var p = it && it.personaProfile;
    var idn = (it && it.identity) || {};
    if (!p && idn.status !== 'verified') return null;
    var b = el('button', 'im-pchip' + (p ? ' has-persona' : ''));
    b.type = 'button';
    if (p) {
      var svg = ZU.radarSvg ? ZU.radarSvg(p, { size: 16, labels: false }) : null;
      if (svg) b.appendChild(svg);
      b.appendChild(el('span', 'im-pchip-name', p.name || T('人物画像', 'Persona')));
    } else {
      b.appendChild(el('i', 'im-pchip-dot'));
      b.appendChild(el('span', 'im-pchip-name', T('已核验', 'Verified')));
    }
    b.title = p ? T('查看社区人物画像：', 'View community persona: ') + p.name : T('社区身份已核验', 'Community identity verified');
    b.addEventListener('click', function (ev) { ev.stopPropagation(); if (ZU.openPersona) ZU.openPersona(it); });
    return b;
  }

  /* ---------------- 同行广场（知识画像社交推荐） ---------------- */
  function loadRecommend(rotate) {
    if (!S.user) { renderSocial(); return; }
    S.rec.loading = true;
    if (rotate) S.rec.refreshing = true;
    renderSocial();
    var p = localProfile();
    ZU.api('GET', '/api/im/recommend?limit=6&profile=' + encodeURIComponent(p) + '&_=' + Date.now()).then(function (r) {
      S.rec.loading = false;
      S.rec.refreshing = false;
      S.rec.loaded = true;
      if (r && r.ok) {
        S.rec.items = (r.data && r.data.items) || [];
        S.rec.me = (r.data && r.data.me) || null;
      }
      renderSocial();
    });
  }

  function addPeer(it, btn) {
    if (btn) btn.disabled = true;
    ZU.api('POST', '/api/im/friends/request', { userId: Number(it.id), note: '' }, ZU.state.csrf).then(function (r) {
      if (btn) btn.disabled = false;
      if (!r.ok) { notice((r.data && r.data.error) || T('操作失败，请稍后重试。', 'Something went wrong. Please try again.')); return; }
      if (r.data && r.data.status === 'accepted') {
        it.relation = 'friends';
        notice(T('你们已成为好友，可以开始聊天了。', 'You are now friends. Say hi!'));
      } else {
        it.relation = 'outgoing';
        notice(T('好友请求已发送，等待对方通过。', 'Friend request sent.'));
      }
      renderSocial();
    });
  }
  function acceptPeer(it, btn) {
    if (btn) btn.disabled = true;
    ZU.api('POST', '/api/im/friends/respond', { userId: Number(it.id), accept: true }, ZU.state.csrf).then(function (r) {
      if (btn) btn.disabled = false;
      if (!r.ok) { notice((r.data && r.data.error) || T('操作失败，请稍后重试。', 'Something went wrong. Please try again.')); return; }
      it.relation = 'friends';
      renderSocial();
      window.location.href = chatUrl(it.id);
    });
  }
  function reasonText(it) {
    var label = personaLabel(it.persona);
    if (it.persona_set === false) return T('同站同行，资料画像尚未设置', 'Peer on the site; profile not set yet');
    if (it.reason === 'same_persona') return T('和你一样是「' + label + '」知识画像', 'Same knowledge profile: ' + label);
    if (it.reason === 'related_persona') return T('与你的画像相近：' + label, 'Related profile: ' + label);
    return T('推荐引擎为你挑选的同行 · ' + label, 'Picked for you · ' + label);
  }

  function renderSocial() {
    if (!recRoot) return;
    recRoot.innerHTML = '';
    var panel = el('section', 'psoc-panel');
    panel.setAttribute('aria-label', T('同行广场', 'Peer recommendations'));

    var head = el('div', 'psoc-head');
    var left = el('div', 'psoc-head-main');
    left.appendChild(el('span', 'psoc-kicker', T('同行广场 · 知识画像社交推荐', 'PEERS · KNOWLEDGE-PROFILE MATCHING')));
    left.appendChild(el('h2', 'psoc-title', T('把知识画像相近的人聚在一起', 'Connect people with similar knowledge profiles')));
    var sub = el('p', 'psoc-sub');
    sub.appendChild(document.createTextNode(T('当前在线 ', 'Online now ')));
    var onb = el('b', '', S.onlineLoaded ? String(S.online.total || 0) : '…');
    onb.setAttribute('data-psoc-online', '');
    sub.appendChild(onb);
    sub.appendChild(document.createTextNode(T(' 人 · 由推荐引擎按你的知识画像实时推荐同行', ' · peers recommended live by the engine from your knowledge profile')));
    left.appendChild(sub);
    head.appendChild(left);
    if (S.user) {
      var acts = el('div', 'psoc-actions');
      var rf = el('button', 'psoc-refresh', S.rec.refreshing ? T('换一批中…', 'Shuffling…') : T('换一批', 'Shuffle'));
      rf.type = 'button';
      rf.disabled = !!S.rec.loading;
      rf.addEventListener('click', function () { loadRecommend(true); });
      acts.appendChild(rf);
      head.appendChild(acts);
    }
    panel.appendChild(head);

    if (!S.user) {
      var guest = el('div', 'psoc-guest');
      guest.appendChild(el('p', '', T('登录后查看与你知识画像相近的同行，直接加好友、发消息。每个人都有自己的知识画像，推荐引擎会把画像相近的人排在一起。', 'Sign in to meet peers with similar knowledge profiles, add friends and start chatting.')));
      var lb = el('button', 'psoc-btn primary', T('登录', 'Sign in'));
      lb.type = 'button';
      lb.addEventListener('click', function () { ZU.open('login'); });
      guest.appendChild(lb);
      panel.appendChild(guest);
    } else if (!S.rec.loaded) {
      panel.appendChild(el('div', 'psoc-empty', T('正在按你的知识画像寻找同行…', 'Finding peers with a similar knowledge profile…')));
    } else if (!S.rec.items.length) {
      panel.appendChild(el('div', 'psoc-empty', T('目前还没有其他同行。邀请朋友注册后，这里会按知识画像为你推荐。', 'No other peers yet. Invite friends and they will show up here by knowledge profile.')));
    } else {
      var note = el('p', 'psoc-myline');
      note.textContent = T('你的当前知识画像：' + personaLabel(S.rec.me && S.rec.me.persona) + '。推荐引擎优先把同画像的人排在前面，没有同画像时按相近画像随机推送。', 'Your knowledge profile: ' + personaLabel(S.rec.me && S.rec.me.persona) + '. Same-profile peers come first; otherwise close profiles are pushed randomly.');
      panel.appendChild(note);
      var grid = el('div', 'psoc-grid');
      S.rec.items.forEach(function (it) {
        var card = el('article', 'psoc-card');
        var avaWrap = el('span', 'im-ava-wrap');
        avaWrap.appendChild(ZU.avatar(it, 'sz-sm'));
        avaWrap.appendChild(el('i', 'im-online-dot' + (it.online ? ' on' : '')));
        card.appendChild(avaWrap);
        var main = el('div', 'psoc-main');
        var top = el('div', 'psoc-name-row');
        top.appendChild(el('strong', '', (window.ZUser && ZUser.nameOf ? ZUser.nameOf(it) : (it.displayName || it.username))));
        var pchip = peerPersonaChip(it);
        if (pchip) top.appendChild(pchip);
        top.appendChild(el('span', 'psoc-tag', it.persona_set === false ? T('未设画像', 'No profile') : personaLabel(it.persona)));
        if (it.online) top.appendChild(el('span', 'psoc-online-label', T('在线', 'online')));
        main.appendChild(top);
        main.appendChild(el('div', 'psoc-reason', reasonText(it)));
        main.appendChild(el('div', 'psoc-meta', '@' + it.username + (it.match && it.persona_set !== false ? ' · ' + T('画像匹配 ', 'match ') + it.match + '%' : '')));
        if (ZU.appendSocialBadges) {
          var socRow = el('div', 'zsoc-row zsoc-card-row');
          if (ZU.appendSocialBadges(socRow, it)) main.appendChild(socRow);
        }
        card.appendChild(main);
        if (it.relation === 'friends') {
          var a = el('a', 'psoc-btn primary', T('发消息', 'Message'));
          a.href = chatUrl(it.id);
          card.appendChild(a);
        } else if (it.relation === 'incoming') {
          var ab = el('button', 'psoc-btn primary', T('接受并聊天', 'Accept'));
          ab.type = 'button';
          ab.addEventListener('click', function () { acceptPeer(it, ab); });
          card.appendChild(ab);
        } else if (it.relation === 'outgoing') {
          var ob = el('button', 'psoc-btn', T('已申请', 'Sent'));
          ob.type = 'button'; ob.disabled = true;
          card.appendChild(ob);
        } else {
          var nb = el('button', 'psoc-btn primary', T('加好友', 'Add friend'));
          nb.type = 'button';
          nb.addEventListener('click', function () { addPeer(it, nb); });
          card.appendChild(nb);
        }
        grid.appendChild(card);
      });
      panel.appendChild(grid);
    }
    panel.appendChild(el('p', 'psoc-foot', T('知识画像来自你选择或系统按浏览行为推断的关注方向；推荐结果仅用于站内同行发现，不采集真实身份。', 'Knowledge profiles come from your chosen or inferred interests; results are only for on-site peer discovery.')));
    recRoot.appendChild(panel);
  }

  /* ---------------- 初始化 ---------------- */
  function init() {
    root = $('[data-profile-msgbar]');
    recRoot = $('[data-profile-social]');
    idRoot = $('[data-profile-identity]');
    if (!root && !recRoot && !idRoot) return;
    S.user = ZU.state.user || null;
    render(false);
    renderIdentity();
    renderSocial();
    loadOnline();
    ZU.onReady(function (st) {
      var u = st && st.user ? st.user : null;
      S.user = u;
      renderIdentity();
      if (u) {
        if (!S.es && !S.poll) connect(); else loadBootstrap();
        loadRecommend(false);
      } else {
        disconnect();
        S.unread = 0; S.latest = null;
        S.rec.items = []; S.rec.loaded = false;
        render(false);
        renderIdentity();
        renderSocial();
      }
    });
    window.addEventListener('zuser:identity', function (ev) {
      if (ev.detail && ev.detail.user) S.user = ev.detail.user;
      renderIdentity();
      renderSocial();
    });
    window.addEventListener('zuser:unread', function (ev) {
      if (!S.user) return;
      var u = ev.detail && ev.detail.unread;
      if (!u) return;
      if (Number(u.messages || 0) !== S.unread) loadBootstrap();
    });
    window.addEventListener('zprofile:changed', function () { loadRecommend(true); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        loadOnline();
        if (S.user && !S.es) loadBootstrap();
      }
    });
    setInterval(function () { if (!document.hidden) loadOnline(); }, 30000);
    setInterval(function () {
      if (!document.hidden && S.user && !S.es) loadBootstrap();
    }, 45000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
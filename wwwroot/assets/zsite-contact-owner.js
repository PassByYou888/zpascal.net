/*!
 * 星栈开发平台 个人中心：联系管理员 · 接收账号自助设置 + 永久留言历史（zsite-contact-owner.js）
 * - 站点管理员可把当前账号设为 / 解除「联系管理员」接收账号
 * - 接收账号与站点管理员可回读全部留言历史（只增不删，服务端真分页）
 * - 接口：GET /api/auth/contact-owner、POST /api/auth/contact-owner/claim|release、GET /api/auth/contact-history
 */
(function () {
  'use strict';
  var ZU = window.ZUser;
  if (!ZU) return;
  var T = ZU.t, el = ZU.el;
  var mount = null;
  var PAGE_SIZE = 5;
  var S = { info: null, history: null, page: 1, loadedUid: 0, busy: false, error: '' };

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtWhen(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function pill(text, cls) {
    return el('span', 'zco-pill' + (cls ? ' ' + cls : ''), text);
  }
  function statusPill(status) {
    if (status === 'new') return pill(T('新留言', 'New'), 'new');
    if (status === 'replied') return pill(T('已回复', 'Replied'), 'ok');
    if (status === 'archived') return pill(T('已归档', 'Archived'), '');
    return pill(T('已读', 'Read'), '');
  }
  function btn(label, cls, onClick) {
    var b = el('button', 'psoc-btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function say(text) { if (ZU.toast) ZU.toast(text); }

  function loadInfo() {
    if (!mount) return;
    var user = ZU.state.user;
    if (!user) { S.info = null; S.history = null; mount.innerHTML = ''; return; }
    S.error = '';
    ZU.api('GET', '/api/auth/contact-owner').then(function (r) {
      if (!r.ok) {
        S.error = (r.data && (r.data.message || r.data.error)) || T('读取接收账号设置失败。', 'Failed to load receiver settings.');
        render();
        return;
      }
      S.info = r.data || {};
      if (S.info.canViewHistory) loadHistory(1);
      else { S.history = null; render(); }
    });
  }

  function loadHistory(page) {
    ZU.api('GET', '/api/auth/contact-history?page=' + page + '&limit=' + PAGE_SIZE).then(function (r) {
      if (r.ok) {
        S.history = r.data || null;
        S.page = (r.data && r.data.page) || 1;
      } else {
        S.history = null;
      }
      render();
    });
  }

  function onClaim() {
    if (S.busy) return;
    S.busy = true;
    ZU.api('POST', '/api/auth/contact-owner/claim', {}, ZU.state.csrf).then(function (r) {
      S.busy = false;
      if (!r.ok) {
        say((r.data && (r.data.message || r.data.error)) || T('设置失败，请稍后再试。', 'Failed, please retry.'));
        return;
      }
      say(T('已把当前账号设为「联系管理员」接收账号', 'This account is now the receiver'));
      loadInfo();
    });
  }

  function onRelease() {
    if (S.busy) return;
    if (!window.confirm(T('确认解除「联系管理员」接收账号绑定？解除后新留言仍会进入永久留言历史，但不再推送到账号站内消息。', 'Unbind this account from receiving Contact the site owner messages? New messages will stay archived but no longer be pushed to the account.'))) return;
    S.busy = true;
    ZU.api('POST', '/api/auth/contact-owner/release', {}, ZU.state.csrf).then(function (r) {
      S.busy = false;
      if (!r.ok) {
        say((r.data && (r.data.message || r.data.error)) || T('解除失败，请稍后再试。', 'Failed, please retry.'));
        return;
      }
      say(T('已解除绑定', 'Unbound'));
      loadInfo();
    });
  }

  function renderHistory(info) {
    var wrap = el('div', 'zco-history');
    var hd = el('div', 'zco-history-head');
    var h = S.history;
    hd.appendChild(el('h3', 'zco-history-title', T('联系管理员 · 留言历史', 'Contact the site owner · Message history')));
    hd.appendChild(el('span', 'zco-history-meta', h
      ? T('共 ' + h.total + ' 条 · 永久保存 · 只增不删', h.total + (h.total === 1 ? ' message' : ' messages') + ' · permanently archived')
      : T('永久保存 · 只增不删', 'Permanently archived')));
    wrap.appendChild(hd);
    wrap.appendChild(el('p', 'zco-note zco-history-note', T('这里按时间倒序完整保存每一条「联系管理员」留言，管理员可以随时回来翻看；历史只增不删，没有删除入口。', 'Every Contact the site owner message is kept here in full, newest first, with no delete control.')));
    if (!h) {
      wrap.appendChild(el('div', 'zco-empty', T('正在读取留言历史…', 'Loading message history…')));
      return wrap;
    }
    if (!h.items || !h.items.length) {
      wrap.appendChild(el('div', 'zco-empty', T('还没有留言。访客通过「联系管理员」提交的留言会永久保存在这里。', 'No messages yet. Messages submitted through Contact the site owner will be archived here.')));
      return wrap;
    }
    var list = el('div', 'zco-list');
    h.items.forEach(function (m) {
      var card = el('article', 'zco-item');
      var top = el('div', 'zco-item-top');
      top.appendChild(el('span', 'zco-id', '#' + m.id));
      top.appendChild(statusPill(m.status));
      if (!m.delivered) top.appendChild(pill(T('未绑定期间仅存档', 'Archived only'), ''));
      top.appendChild(el('span', '', fmtWhen(m.at)));
      top.appendChild(el('span', '', (m.name || T('访客', 'Visitor')) + (m.email ? ' · ' + m.email : T(' · 未留邮箱', ' · no email'))));
      card.appendChild(top);
      card.appendChild(el('h4', 'zco-subject', m.subject || T('（无主题）', '(no subject)')));
      card.appendChild(el('p', 'zco-body', m.message || ''));
      if (m.replyBody) {
        var reply = el('div', 'zco-reply');
        reply.appendChild(el('b', '', T('已回复内容（' + fmtWhen(m.repliedAt) + '）', 'Reply sent (' + fmtWhen(m.repliedAt) + ')')));
        reply.appendChild(el('p', 'zco-body', m.replyBody));
        card.appendChild(reply);
      }
      var foot = el('div', 'zco-foot');
      if (info && info.relayUserId && m.delivered) {
        var chat = el('a', '', T('打开站内消息会话 →', 'Open in-site conversation →'));
        chat.href = '/im.html?peer=' + encodeURIComponent(info.relayUserId);
        foot.appendChild(chat);
      }
      if (m.email) foot.appendChild(el('span', '', T('回复邮箱：', 'Reply email: ') + m.email));
      if (foot.childNodes.length) card.appendChild(foot);
      list.appendChild(card);
    });
    wrap.appendChild(list);

    if (h.totalPages > 1) {
      var pager = el('div', 'zco-pager');
      var prev = btn(T('‹ 上一页', '‹ Prev'), '', function () { if (S.page > 1) loadHistory(S.page - 1); });
      prev.disabled = S.page <= 1;
      pager.appendChild(prev);
      pager.appendChild(el('span', 'zco-page-info', T('第 ' + h.page + ' / ' + h.totalPages + ' 页', 'Page ' + h.page + ' / ' + h.totalPages)));
      var next = btn(T('下一页 ›', 'Next ›'), '', function () { if (S.page < h.totalPages) loadHistory(S.page + 1); });
      next.disabled = S.page >= h.totalPages;
      pager.appendChild(next);
      wrap.appendChild(pager);
    }
    return wrap;
  }

  function render() {
    if (!mount) return;
    var user = ZU.state.user;
    mount.innerHTML = '';
    if (!user) return;

    var panel = el('section', 'pid-panel zco-panel');
    panel.id = 'contact-owner';
    var head = el('div', 'pid-head');
    head.appendChild(el('span', 'pid-kicker', T('联系管理员 · 接收账号与留言历史', 'CONTACT SITE OWNER · RECEIVER & HISTORY')));
    head.appendChild(el('h2', 'pid-title', T('联系管理员：设置接收账号', 'Contact the site owner: receiving account')));
    panel.appendChild(head);

    if (S.error) {
      var errBox = el('div', 'zco-status');
      var em = el('div', 'zco-status-main');
      em.appendChild(el('p', 'zco-note', S.error));
      errBox.appendChild(em);
      errBox.appendChild(btn(T('重试', 'Retry'), '', function () { loadInfo(); }));
      panel.appendChild(errBox);
      mount.appendChild(panel);
      return;
    }
    if (!S.info) {
      panel.appendChild(el('div', 'zco-empty', T('正在读取设置…', 'Loading settings…')));
      mount.appendChild(panel);
      return;
    }

    var info = S.info;
    var owner = info.owner;
    var self = info.self || {};
    var isSelf = !!(owner && owner.isSelf);
    var status = el('div', 'zco-status');
    var main = el('div', 'zco-status-main');
    var stateLine = el('div', 'zco-state');
    stateLine.appendChild(el('span', 'zco-dot' + (owner ? '' : ' off')));
    if (isSelf) stateLine.appendChild(document.createTextNode(T('当前账号已设为「联系管理员」接收账号', 'This account is the Contact the site owner receiver')));
    else if (owner) stateLine.appendChild(document.createTextNode(T('当前接收账号：' + owner.displayName + '（非本账号）', 'Current receiver: ' + owner.displayName + ' (not this account)')));
    else stateLine.appendChild(document.createTextNode(T('尚未设置「联系管理员」接收账号', 'No Contact the site owner receiver is set yet')));
    main.appendChild(stateLine);

    var note;
    if (isSelf) {
      note = T('访客在「联系管理员」提交的每条留言，都会以站内消息发到本账号并在全站弹出通知，同时永久保存在下方「留言历史」里；只增不删，可随时回读。',
        'Every message submitted through Contact the site owner is delivered to this account as an in-site message with a site-wide popup, and is permanently kept in the history below.');
    } else if (owner) {
      note = T('如需更换，可由当前接收账号或站点管理员解除后在后台重新设置。',
        'To change it, the current receiver or a site admin can unbind it in the admin console.');
    } else if (self.eligible) {
      note = T('你当前登录的是站点管理员账号，点右侧按钮即可把本账号设为「联系管理员」的接收账号；之后访客留言会直接进入本账号站内消息并弹出通知。也可以到运营后台 /admin 的「联系管理员」里设置。',
        'This account is a site admin. Click the button to make it the Contact the site owner receiver; new messages will then pop up in-site.');
    } else {
      note = T('仅限站点管理员设置。可由管理员在运营后台 /admin 的「联系管理员」里设置。',
        'Only a site admin can set this in the admin console /admin.');
    }
    main.appendChild(el('p', 'zco-note', note));
    status.appendChild(main);

    var acts = el('div', 'zco-actions');
    if (self.eligible && !isSelf) {
      acts.appendChild(btn(owner ? T('改绑到当前账号', 'Rebind to this account') : T('将当前账号设为接收账号', 'Set this account as receiver'), 'primary', onClaim));
    }
    if (info.canRelease) acts.appendChild(btn(T('解除绑定', 'Unbind'), '', onRelease));
    status.appendChild(acts);
    panel.appendChild(status);

    if (info.canViewHistory) panel.appendChild(renderHistory(info));
    mount.appendChild(panel);
    if (location.hash === '#contact-owner' && !S.scrolled) {
      S.scrolled = true;
      try { panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* ignore */ }
    }
  }

  function init() {
    mount = document.querySelector('[data-contact-owner]');
    if (!mount) return;
    ZU.onReady(function (st) {
      var u = st && st.user;
      if (u) { S.loadedUid = u.id; loadInfo(); }
      else { S.loadedUid = 0; mount.innerHTML = ''; }
    });
    window.addEventListener('zuser:ready', function (ev) {
      var u = ev.detail && ev.detail.user;
      if (!u) { S.loadedUid = 0; S.info = null; S.history = null; S.page = 1; mount.innerHTML = ''; return; }
      if (u.id !== S.loadedUid) { S.loadedUid = u.id; loadInfo(); }
    });
    window.addEventListener('zuser:identity', function () {
      if (ZU.state.user) loadInfo();
    });
  }
  init();
})();
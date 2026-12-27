'use strict';

/**
 * Z-Studio 全站社交与即时通讯存储（好友关系 + 站内私信 IM + SSE 实时推送 + 应用令牌）。
 * 账号沿用论坛用户（store.js），本模块只保存社交关系与消息，落盘到 data/social.json。
 * 实时通道采用 SSE（HTTP/1.1 Server-Sent Events）：零第三方依赖、可穿透 CDN/反代、移动端浏览器原生支持；
 * 写入走普通 JSON POST，失败时前端可退回轮询 /api/im/bootstrap。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BODY = 4000;
const MAX_MESSAGES = 50000;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const FILE_TTL_MS = 5 * 24 * 3600 * 1000;
const MAX_FILES_PER_USER = 60;
const ONLINE_WINDOW_MS = 70 * 1000;
const HEARTBEAT_MS = 20000;
const PERSONAS = ['explorer', 'developer', 'industry', 'creator', 'researcher', 'voice', 'data', 'systems', 'gamedev', 'language', 'community'];
const PERSONA_AFFINITY = {
  explorer: { explorer: 1, developer: 0.5, industry: 0.45, creator: 0.45, researcher: 0.5 },
  developer: { explorer: 0.5, developer: 1, industry: 0.5, creator: 0.55, researcher: 0.8 },
  industry: { explorer: 0.45, developer: 0.5, industry: 1, creator: 0.5, researcher: 0.6 },
  creator: { explorer: 0.45, developer: 0.55, industry: 0.5, creator: 1, researcher: 0.55 },
  researcher: { explorer: 0.5, developer: 0.8, industry: 0.6, creator: 0.55, researcher: 1 }
};
function normPersona(v, fallback) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  return PERSONAS.indexOf(s) >= 0 ? s : fallback;
}

function nowIso() { return new Date().toISOString(); }
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}
function normSearch(v) {
  let s = String(v == null ? '' : v);
  try { s = s.normalize('NFKC'); } catch (e) { /* ignore */ }
  return s.toLowerCase().replace(/^@+/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}
function searchScore(u, kw) {
  if (!kw) return 10;
  const idstr = String(u.id || '');
  const fields = [u.username, u.displayName, u.nickname, u.nick, u.name].map(normSearch).filter(Boolean);
  if (!fields.length && !idstr) return -1;
  if (/^\d+$/.test(kw) && idstr === kw) return 0;
  for (const f of fields) if (f === kw) return 0;
  for (const f of fields) if (f.indexOf(kw) === 0) return 1;
  for (const f of fields) if (f.indexOf(kw) >= 0) return 2;
  return -1;
}
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function emptyData() {
  return { version: 1, seq: 1, friends: [], messages: [], reads: {}, profiles: {}, tokens: [], revokedSessions: [], files: [] };
}

class SocialIM {
  constructor(cfg, store) {
    this.cfg = cfg;
    this.store = store;
    this.file = path.join(cfg.dataDir, 'social.json');
    this.data = this.load();
    this.clients = new Map(); // userId -> Set(res)
    this.presence = new Map(); // userId -> lastSeen ms
    this._lastPresenceBroadcast = new Map();
    this.cleanupRelayFiles();
    this._hb = setInterval(() => this.heartbeat(), HEARTBEAT_MS);
    if (this._hb.unref) this._hb.unref();
    this._fileCleanup = setInterval(() => this.cleanupRelayFiles(), 30 * 60 * 1000);
    if (this._fileCleanup.unref) this._fileCleanup.unref();
  }

  // ---------- 持久化 ----------
  load() {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        const d = Object.assign(emptyData(), parsed || {});
        d.friends = Array.isArray(d.friends) ? d.friends : [];
        d.messages = Array.isArray(d.messages) ? d.messages : [];
        d.tokens = Array.isArray(d.tokens) ? d.tokens : [];
        d.revokedSessions = Array.isArray(d.revokedSessions) ? d.revokedSessions : [];
        d.files = Array.isArray(d.files) ? d.files : [];
        d.reads = d.reads && typeof d.reads === 'object' ? d.reads : {};
        d.profiles = d.profiles && typeof d.profiles === 'object' ? d.profiles : {};
        if (!Number.isFinite(d.seq)) d.seq = 1;
        return d;
      }
    } catch (e) { /* 损坏时重建，不阻断服务 */ }
    return emptyData();
  }

  save() {
    try {
      const tmp = this.file + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) { /* 磁盘异常不打断请求 */ }
  }

  // ---------- 用户与资料 ----------
  getUser(id) { return this.store.getUser(id) || null; }

  profile(userId, create) {
    let p = this.data.profiles[userId];
    if (!p && create) {
      p = { bio: '', color: this.colorFor(userId), updatedAt: nowIso() };
      this.data.profiles[userId] = p;
    }
    return p || null;
  }

  colorFor(userId) {
    const palette = ['#176b56', '#2f6f9f', '#8a5a2b', '#6a4c93', '#a23b52', '#3f7d3a', '#1f7a8c', '#7a5c1e'];
    return palette[Math.abs(Number(userId) || 0) % palette.length];
  }

  publicUser(user) {
    if (!user) return null;
    const p = this.profile(user.id, false);
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName || user.username,
      role: user.role,
      createdAt: user.createdAt,
      bio: p ? p.bio : '',
      color: (p && p.color) || this.colorFor(user.id),
      online: this.isOnline(user.id),
      identity: this.store.identitySummary(user),
      personaProfile: this.store.publicPersona(user),
      github: user.github || '',
      githubUrl: user.github ? 'https://github.com/' + user.github : '',
      product: user.productName ? { name: user.productName, url: user.productUrl || '' } : null
    };
  }

  updateProfile(userId, patch) {
    const p = this.profile(userId, true);
    if (patch && patch.bio != null) p.bio = cleanText(patch.bio, 200);
    if (patch && patch.color && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))) p.color = String(patch.color);
    if (patch && patch.persona && /^[a-z0-9_-]{1,24}$/i.test(String(patch.persona))) p.persona = String(patch.persona);
    p.updatedAt = nowIso();
    this.save();
    return p;
  }

  // ---------- 好友关系 ----------
  pairKey(a, b) { return a < b ? a + ':' + b : b + ':' + a; }

  findFriendRecord(a, b) {
    const key = this.pairKey(a, b);
    return this.data.friends.find((f) => f.key === key) || null;
  }

  relation(a, b) {
    if (!a || !b) return 'none';
    if (a === b) {
      const f = this.findFriendRecord(a, b);
      return f && f.status === 'accepted' ? 'friends' : 'self';
    }
    const f = this.findFriendRecord(a, b);
    if (!f) return 'none';
    if (f.status === 'accepted') return 'friends';
    return f.by === a ? 'outgoing' : 'incoming';
  }

  listFriends(userId) {
    const out = [];
    for (const f of this.data.friends) {
      if (f.status !== 'accepted') continue;
      const peerId = f.a === userId ? f.b : (f.b === userId ? f.a : 0);
      if (!peerId) continue;
      const u = this.getUser(peerId);
      if (!u) continue;
      const last = this.lastMessageBetween(userId, peerId);
      out.push(Object.assign(this.publicUser(u), {
        since: f.acceptedAt || f.createdAt,
        lastMessage: last ? this.messageView(last) : null,
        unread: this.unreadWith(userId, peerId),
        is_self: Number(peerId) === Number(userId)
      }));
    }
    out.sort((x, y) => {
      const tx = x.lastMessage ? x.lastMessage.at : x.since;
      const ty = y.lastMessage ? y.lastMessage.at : y.since;
      return String(ty || '').localeCompare(String(tx || ''));
    });
    return out;
  }

  listRequests(userId) {
    const incoming = [], outgoing = [];
    for (const f of this.data.friends) {
      if (f.status !== 'pending') continue;
      if (f.by === userId) {
        const u = this.getUser(f.a === userId ? f.b : f.a);
        if (u) outgoing.push(Object.assign(this.publicUser(u), { note: f.note || '', requestedAt: f.createdAt }));
      } else if (f.a === userId || f.b === userId) {
        const u = this.getUser(f.by);
        if (u) incoming.push(Object.assign(this.publicUser(u), { note: f.note || '', requestedAt: f.createdAt }));
      }
    }
    return { incoming, outgoing };
  }

  requestFriend(fromId, toId, note) {
    if (!fromId || !toId) return { ok: false, error: '用户不存在。' };
    const target = this.getUser(toId);
    if (!target) return { ok: false, error: '用户不存在。' };
    // 允许把自己添加为好友（自我好友）：立即生效，不再进入“等待对方通过”
    if (Number(fromId) === Number(toId)) {
      const existingSelf = this.findFriendRecord(fromId, toId);
      if (existingSelf && existingSelf.status === 'accepted') return { ok: false, error: '已经添加自己为好友了。' };
      if (existingSelf) this.data.friends = this.data.friends.filter((f) => f !== existingSelf);
      const now = nowIso();
      this.data.friends.push({
        key: this.pairKey(fromId, toId),
        a: fromId,
        b: toId,
        by: fromId,
        status: 'accepted',
        self: true,
        note: cleanText(note || '', 120),
        createdAt: now,
        acceptedAt: now
      });
      this.save();
      return { ok: true, status: 'accepted', self: true };
    }
    const rel = this.relation(fromId, toId);
    if (rel === 'friends') return { ok: false, error: '你们已经是好友了。' };
    if (rel === 'outgoing') return { ok: false, error: '好友请求已发送，等待对方通过。' };
    if (rel === 'incoming') {
      // 对方已经发来请求，直接视为通过
      return this.respondFriend(fromId, toId, true);
    }
    const rec = {
      key: this.pairKey(fromId, toId),
      a: Math.min(fromId, toId),
      b: Math.max(fromId, toId),
      by: fromId,
      status: 'pending',
      note: cleanText(note || '', 120),
      createdAt: nowIso()
    };
    this.data.friends.push(rec);
    this.save();
    this.broadcast(toId, 'friend_request', { from: this.publicUser(this.getUser(fromId)), note: rec.note, at: rec.createdAt });
    return { ok: true, status: 'pending' };
  }

  respondFriend(userId, otherId, accept) {
    const rec = this.findFriendRecord(userId, otherId);
    if (!rec || rec.status !== 'pending') return { ok: false, error: '没有待处理的好友请求。' };
    if (rec.by === userId) return { ok: false, error: '不能处理自己发出的请求。' };
    if (!accept) {
      this.data.friends = this.data.friends.filter((f) => f !== rec);
      this.save();
      this.broadcast(otherId, 'friend_removed', { by: userId });
      return { ok: true, status: 'rejected' };
    }
    rec.status = 'accepted';
    rec.acceptedAt = nowIso();
    this.save();
    const me = this.publicUser(this.getUser(userId));
    const other = this.publicUser(this.getUser(otherId));
    this.broadcast(otherId, 'friend_accept', { friend: me, at: rec.acceptedAt });
    this.broadcast(userId, 'friend_accept', { friend: other, at: rec.acceptedAt });
    return { ok: true, status: 'accepted' };
  }

  removeFriend(userId, otherId) {
    const rec = this.findFriendRecord(userId, otherId);
    if (!rec || rec.status !== 'accepted') return { ok: false, error: '对方不是你的好友。' };
    this.data.friends = this.data.friends.filter((f) => f !== rec);
    this.save();
    this.broadcast(otherId, 'friend_removed', { by: userId });
    return { ok: true };
  }

  searchUsers(userId, q) {
    // 支持按昵称（displayName / nickname）或账号（username / 用户编号）搜索；结果包含自己，便于添加自己为好友
    const kw = normSearch(q);
    const all = this.store.data.users || [];
    const seen = new Set();
    const ranked = [];
    for (const u of all) {
      if (!u || u.system || u.banned) continue;
      const key = String(u.id);
      if (seen.has(key)) continue;
      const score = searchScore(u, kw);
      if (score < 0) continue;
      seen.add(key);
      ranked.push({
        score,
        user: Object.assign(this.publicUser(u), {
          relation: this.relation(userId, u.id),
          is_self: Number(u.id) === Number(userId)
        })
      });
    }
    ranked.sort((a, b) => a.score - b.score || (Number(b.user.is_self) - Number(a.user.is_self)) || Number(a.user.id) - Number(b.user.id));
    return ranked.slice(0, 30).map((x) => x.user);
  }

  // ---------- 会话列表（好友 + 所有有过消息往来的站内用户） ----------
  messageView(m) {
    if (!m) return null;
    return {
      id: m.id, from: m.from, to: m.to, body: m.body, at: m.at, readAt: m.readAt || null,
      clientId: m.clientId, kind: m.kind || 'text', file: m.file || null
    };
  }

  listConversations(userId) {
    const map = new Map();
    const msgs = this.data.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      const other = m.from === userId ? m.to : (m.to === userId ? m.from : 0);
      if (!other) continue;
      let item = map.get(other);
      if (!item) {
        item = { lastMessage: this.messageView(m), unread: 0 };
        map.set(other, item);
      }
      if (m.to === userId && !m.readAt) item.unread += 1;
    }
    for (const f of (this.data.friends || [])) {
      if (f.status !== 'accepted') continue;
      const other = f.a === userId ? f.b : (f.b === userId ? f.a : 0);
      if (!other || map.has(other)) continue;
      map.set(other, { lastMessage: null, unread: 0, since: f.acceptedAt || f.createdAt });
    }
    const out = [];
    for (const [peerId, info] of map) {
      const u = this.getUser(peerId);
      if (!u) continue;
      out.push(Object.assign(this.publicUser(u), {
        relation: this.relation(userId, peerId),
        is_self: Number(peerId) === Number(userId),
        since: info.since || null,
        lastMessage: info.lastMessage,
        unread: info.unread || 0
      }));
    }
    out.sort((x, y) => {
      const tx = x.lastMessage ? x.lastMessage.at : x.since;
      const ty = y.lastMessage ? y.lastMessage.at : y.since;
      return String(ty || '').localeCompare(String(tx || ''));
    });
    return out;
  }

  // ---------- 消息 ----------
  areFriends(a, b) { return this.relation(a, b) === 'friends'; }

  lastMessageBetween(a, b) {
    const msgs = this.data.messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if ((m.from === a && m.to === b) || (m.from === b && m.to === a)) return m;
    }
    return null;
  }

  unreadWith(userId, peerId) {
    let n = 0;
    const msgs = this.data.messages;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.from === peerId && m.to === userId && !m.readAt) n += 1;
    }
    return n;
  }

  unreadSummary(userId) {
    let total = 0;
    const byPeer = {};
    for (const m of this.data.messages) {
      if (m.to === userId && !m.readAt) {
        total += 1;
        byPeer[m.from] = (byPeer[m.from] || 0) + 1;
      }
    }
    const req = this.listRequests(userId);
    return { messages: total, byPeer, friend_requests: req.incoming.length };
  }

  /** 最新一条未读站内消息的摘要（供全站账号入口做“弹出消息通知”，不含敏感内容全文） */
  latestUnread(userId) {
    const msgs = this.data.messages || [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.to === userId && !m.readAt) {
        const u = this.getUser(m.from);
        return {
          id: m.id,
          from: m.from,
          fromName: (u && (u.displayName || u.username)) || '站内消息',
          fromSystem: !!(u && u.system),
          body: String(m.body || '').slice(0, 140),
          at: m.at || ''
        };
      }
    }
    return null;
  }

  listMessages(userId, peerId, opts) {
    const o = opts || {};
    const limit = Math.max(1, Math.min(200, Number(o.limit) || 50));
    const sinceId = Number(o.sinceId) || 0;
    const beforeId = Number(o.beforeId) || 0;
    const all = [];
    for (const m of this.data.messages) {
      if (!((m.from === userId && m.to === peerId) || (m.from === peerId && m.to === userId))) continue;
      if (sinceId && m.id <= sinceId) continue;
      if (beforeId && m.id >= beforeId) continue;
      all.push(m);
    }
    const slice = all.slice(-limit);
    return slice.map((m) => this.messageView(m));
  }

  sendMessage(fromId, toId, body, clientId, extra) {
    if (!fromId || !toId) return { ok: false, error: 'invalid_peer' };
    const selfMsg = Number(fromId) === Number(toId);
    if (selfMsg && !this.areFriends(fromId, toId)) return { ok: false, error: '请先把自己添加为好友，再给自己发消息。' };
    const target = this.getUser(toId);
    if (!target) return { ok: false, error: '对方账号不存在。' };
    const ex = extra && typeof extra === 'object' ? extra : {};
    const file = ex.file && ex.file.id ? {
      id: ex.file.id, name: ex.file.name, size: ex.file.size, mime: ex.file.mime, expiresAt: ex.file.expiresAt
    } : null;
    const text = cleanText(body, MAX_BODY);
    if (!text && !file) return { ok: false, error: '消息内容不能为空。' };
    const at = nowIso();
    const msg = {
      id: this.data.seq++,
      from: fromId,
      to: toId,
      body: text || (file ? ('[文件] ' + file.name) : ''),
      at: at,
      readAt: selfMsg ? at : null,
      kind: file ? 'file' : 'text',
      file: file,
      clientId: clientId ? String(clientId).slice(0, 64) : undefined
    };
    this.data.messages.push(msg);
    if (this.data.messages.length > MAX_MESSAGES) {
      this.data.messages.splice(0, this.data.messages.length - MAX_MESSAGES);
    }
    this.save();
    const payload = this.messageView(msg);
    const fromUser = this.publicUser(this.getUser(fromId));
    if (selfMsg) {
      this.broadcast(fromId, 'message', { message: payload, fromUser: fromUser, self: true });
    } else {
      this.broadcast(toId, 'message', { message: payload, fromUser });
      this.broadcast(fromId, 'message', { message: payload, self: true });
    }
    return { ok: true, message: payload };
  }

  // ---------- 文件中转（仅好友可发；默认 5 天后自动清理） ----------
  relayDir() {
    const dir = path.join(this.cfg.dataDir, 'file-relay');
    try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ignore */ }
    return dir;
  }

  cleanupRelayFiles() {
    const files = this.data && Array.isArray(this.data.files) ? this.data.files : null;
    if (!files) return false;
    const now = Date.now();
    const dir = this.relayDir();
    const keep = [];
    let changed = false;
    for (const f of files) {
      if (!f || !f.expiresAt || f.expiresAt <= now) {
        changed = true;
        try { fs.unlinkSync(path.join(dir, String(f && f.id || '') + '.bin')); } catch (e) { /* ignore */ }
      } else {
        keep.push(f);
      }
    }
    if (changed) {
      this.data.files = keep;
      this.save();
    }
    return changed;
  }

  sendFile(fromId, toId, name, mime, buf, clientId) {
    if (!fromId || !toId) return { ok: false, error: 'invalid_peer' };
    if (!this.getUser(toId)) return { ok: false, error: '对方账号不存在。' };
    if (!this.areFriends(fromId, toId)) return { ok: false, error: '只能给好友发送文件，请先加好友。' };
    if (!buf || !buf.length) return { ok: false, error: '文件内容为空。' };
    if (buf.length > MAX_FILE_BYTES) return { ok: false, error: '文件过大，单个文件最大 20 MB。' };
    this.cleanupRelayFiles();
    const mine = (this.data.files || []).filter((f) => f.from === fromId);
    if (mine.length >= MAX_FILES_PER_USER) return { ok: false, error: '中转文件数量已达上限，请等待旧文件过期。' };
    const safeName = cleanText(String(name || 'file').replace(/[\\/:*?"<>|]/g, '_'), 120) || 'file';
    const id = 'f_' + crypto.randomBytes(9).toString('hex');
    const now = Date.now();
    const expiresAt = now + FILE_TTL_MS;
    const rec = {
      id,
      from: fromId,
      to: toId,
      name: safeName,
      size: buf.length,
      mime: cleanText(mime || 'application/octet-stream', 80) || 'application/octet-stream',
      at: nowIso(),
      expiresAt,
      expiresAtIso: new Date(expiresAt).toISOString()
    };
    try {
      fs.writeFileSync(path.join(this.relayDir(), id + '.bin'), buf);
    } catch (e) {
      return { ok: false, error: '文件保存失败，请稍后重试。' };
    }
    this.data.files.push(rec);
    const r = this.sendMessage(fromId, toId, '[文件] ' + safeName, clientId, {
      kind: 'file',
      file: { id: rec.id, name: rec.name, size: rec.size, mime: rec.mime, expiresAt: rec.expiresAtIso }
    });
    if (!r.ok) {
      this.data.files = this.data.files.filter((f) => f.id !== id);
      try { fs.unlinkSync(path.join(this.relayDir(), id + '.bin')); } catch (e) { /* ignore */ }
      return r;
    }
    this.data.files[this.data.files.length - 1].messageId = r.message.id;
    this.save();
    return { ok: true, message: r.message, file: { id: rec.id, name: rec.name, size: rec.size, mime: rec.mime, expiresAt: rec.expiresAtIso, expiresAtMs: rec.expiresAt } };
  }

  getRelayFile(userId, fileId) {
    this.cleanupRelayFiles();
    const rec = (this.data.files || []).find((f) => f.id === fileId);
    if (!rec) return { ok: false, status: 404, error: 'file_not_found' };
    if (rec.from !== userId && rec.to !== userId) return { ok: false, status: 403, error: 'forbidden' };
    if (rec.expiresAt <= Date.now()) return { ok: false, status: 410, error: 'file_expired' };
    const filePath = path.join(this.relayDir(), rec.id + '.bin');
    if (!fs.existsSync(filePath)) return { ok: false, status: 410, error: 'file_expired' };
    return { ok: true, file: rec, path: filePath };
  }

  markRead(userId, peerId, lastId) {
    let maxId = Number(lastId) || 0;
    let changed = 0;
    const now = nowIso();
    for (const m of this.data.messages) {
      if (m.from === peerId && m.to === userId && !m.readAt && (!maxId || m.id <= maxId)) {
        m.readAt = now;
        changed += 1;
        if (m.id > maxId) maxId = m.id;
      }
    }
    if (!this.data.reads[userId]) this.data.reads[userId] = {};
    if (maxId) this.data.reads[userId][peerId] = Math.max(Number(this.data.reads[userId][peerId]) || 0, maxId);
    if (changed) {
      this.save();
      this.broadcast(peerId, 'read', { by: userId, lastId: maxId, at: now });
    }
    return { ok: true, changed, lastId: maxId };
  }

  // ---------- 会话吊销（退出登录后旧 Cookie 立即失效，其他设备不受影响） ----------
  isSessionRevoked(jti) {
    if (!jti) return false;
    const now = Date.now();
    const list = this.data.revokedSessions || [];
    for (const r of list) if (r.jti === jti && (!r.exp || r.exp > now)) return true;
    return false;
  }

  revokeSession(jti, exp) {
    if (!jti) return;
    const now = Date.now();
    this.data.revokedSessions = (this.data.revokedSessions || []).filter((r) => r.exp && r.exp > now);
    if (!this.data.revokedSessions.some((r) => r.jti === jti)) this.data.revokedSessions.push({ jti, exp: exp || now + 30 * 86400000 });
    if (this.data.revokedSessions.length > 5000) this.data.revokedSessions.splice(0, this.data.revokedSessions.length - 5000);
    this.save();
  }

  // ---------- 应用令牌（预留给 ZStudio 等客户端以用户身份收发消息） ----------
  createToken(userId, label) {
    const raw = 'zsim_' + crypto.randomBytes(24).toString('hex');
    const rec = {
      id: crypto.randomBytes(6).toString('hex'),
      userId,
      label: cleanText(label || 'ZStudio 客户端', 60),
      hash: sha256(raw),
      prefix: raw.slice(0, 12),
      createdAt: nowIso(),
      lastUsedAt: null
    };
    this.data.tokens.push(rec);
    if (this.data.tokens.length > 200) this.data.tokens.splice(0, this.data.tokens.length - 200);
    this.save();
    return { token: raw, id: rec.id, label: rec.label, prefix: rec.prefix, createdAt: rec.createdAt };
  }

  listTokens(userId) {
    return this.data.tokens.filter((t) => t.userId === userId).map((t) => ({
      id: t.id, label: t.label, prefix: t.prefix, createdAt: t.createdAt, lastUsedAt: t.lastUsedAt || null
    }));
  }

  revokeToken(userId, id) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((t) => !(t.userId === userId && t.id === id));
    if (this.data.tokens.length !== before) { this.save(); return true; }
    return false;
  }

  authToken(raw) {
    if (!raw) return null;
    const h = sha256(String(raw).trim());
    const rec = this.data.tokens.find((t) => t.hash === h);
    if (!rec) return null;
    const now = Date.now();
    if (!rec._seenMs || now - rec._seenMs > 60000) {
      rec._seenMs = now;
      rec.lastUsedAt = nowIso();
    }
    const u = this.getUser(rec.userId);
    return u && !u.banned ? u : null;
  }

  // ---------- 社交推荐引擎（按知识画像把相近的人聚在一起） ----------
  recommendPeers(userId, opts) {
    opts = opts || {};
    const limit = Math.max(1, Math.min(24, Number(opts.limit) || 6));
    const personaMap = opts.personas || {};
    const prof = this.profile(userId, false) || {};
    const myPersona = normPersona(opts.profile || prof.persona || (personaMap[userId] && personaMap[userId].persona), 'explorer');
    const table = PERSONA_AFFINITY[myPersona] || PERSONA_AFFINITY.explorer;
    const out = [];
    for (const u of (this.store.data.users || [])) {
      if (!u || u.id === userId || u.system || u.banned) continue;
      const up = this.profile(u.id, false) || {};
      const vp = personaMap[u.id] && personaMap[u.id].persona;
      const persona = normPersona(up.persona, normPersona(vp, 'explorer'));
      const rel = this.relation(userId, u.id);
      const sim = table[persona] != null ? table[persona] : 0.4;
      let score = sim * 100;
      if (persona === myPersona) score += 8;
      if (rel === 'none') score += 6;
      else if (rel === 'incoming') score += 11;
      else if (rel === 'outgoing') score += 1;
      else if (rel === 'friends') score -= 10;
      const base = this.publicUser(u);
      if (base.online) score += 5;
      if (up.bio) score += 2;
      score += Math.random() * 8; // 随机推送：每次“换一批”入选与顺序会有变化
      const same = persona === myPersona;
      const hasPersona = !!(up.persona || vp);
      out.push(Object.assign(base, {
        persona,
        persona_set: hasPersona,
        relation: rel,
        match: hasPersona ? Math.round(sim * 100) : 0,
        reason: !hasPersona ? 'discover' : (same ? 'same_persona' : (sim >= 0.7 ? 'related_persona' : 'discover')),
        _score: Math.round(score * 100) / 100
      }));
    }
    out.sort((a, b) => b._score - a._score || a.id - b.id);
    const items = out.slice(0, limit).map((x) => { const c = Object.assign({}, x); delete c._score; return c; });
    return { me: { persona: myPersona }, total_candidates: out.length, items };
  }

  onlineUserCount() {
    let n = 0;
    for (const u of (this.store.data.users || [])) if (u && !u.system && !u.banned && this.isOnline(u.id)) n += 1;
    return n;
  }

  onlineUsers(page, limit) {
    const now = Date.now();
    const rows = [];
    for (const u of (this.store.data.users || [])) {
      if (!u || u.system || !this.isOnline(u.id)) continue;
      const conn = this.clientCount(u.id);
      const last = Math.max(this.presence.get(u.id) || 0, conn > 0 ? now : 0);
      rows.push({ user: u, lastSeen: last, connections: conn });
    }
    rows.sort((a, b) => b.lastSeen - a.lastSeen || Number(a.user.id) - Number(b.user.id));
    const total = rows.length;
    let lim = parseInt(limit, 10);
    if (!Number.isFinite(lim) || lim < 1) lim = 10;
    lim = Math.min(lim, 50);
    const totalPages = Math.max(1, Math.ceil(total / lim));
    let pg = parseInt(page, 10);
    if (!Number.isFinite(pg) || pg < 1) pg = 1;
    if (pg > totalPages) pg = totalPages;
    const start = (pg - 1) * lim;
    return { total, page: pg, limit: lim, totalPages, items: rows.slice(start, start + lim) };
  }

  // ---------- SSE 实时通道 ----------
  clientCount(userId) {
    const set = this.clients.get(userId);
    return set ? set.size : 0;
  }

  isOnline(userId) {
    if (this.clientCount(userId) > 0) return true;
    const last = this.presence.get(userId) || 0;
    return Date.now() - last < ONLINE_WINDOW_MS;
  }

  touchPresence(userId) {
    const was = this.isOnline(userId);
    this.presence.set(userId, Date.now());
    if (!was) this.broadcastPresence(userId);
  }

  broadcast(userId, event, data) {
    const set = this.clients.get(userId);
    if (!set || !set.size) return;
    const frame = 'event: ' + event + '\ndata: ' + JSON.stringify(data || {}) + '\n\n';
    for (const res of Array.from(set)) {
      try { res.write(frame); } catch (e) { set.delete(res); }
    }
  }

  onlineFriendIds(userId) {
    return this.listFriends(userId).filter((f) => f.online).map((f) => f.id);
  }

  broadcastPresence(userId) {
    const now = Date.now();
    const last = this._lastPresenceBroadcast.get(userId) || 0;
    if (now - last < 3000) return;
    this._lastPresenceBroadcast.set(userId, now);
    const friends = this.listFriends(userId);
    const payload = { userId, online: this.isOnline(userId), at: nowIso() };
    for (const f of friends) this.broadcast(f.id, 'presence', payload);
  }

  subscribe(user, req, res) {
    const userId = user.id;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    try { req.socket.setTimeout(0); req.socket.setNoDelay(true); req.socket.setKeepAlive(true); } catch (e) { /* ignore */ }
    if (!this.clients.has(userId)) this.clients.set(userId, new Set());
    const set = this.clients.get(userId);
    // 同一用户最多保留 6 条实时连接，超出时挤掉最早的连接
    if (set.size >= 6) { const first = set.values().next().value; try { first.end(); } catch (e) { /* ignore */ } set.delete(first); }
    set.add(res);
    this.touchPresence(userId);
    const hello = {
      user: this.publicUser(user),
      online_friends: this.onlineFriendIds(userId),
      unread: this.unreadSummary(userId),
      heartbeat_ms: HEARTBEAT_MS,
      at: nowIso()
    };
    try {
      res.write('retry: 3000\n\n');
      res.write('event: hello\ndata: ' + JSON.stringify(hello) + '\n\n');
    } catch (e) { /* ignore */ }
    const cleanup = () => {
      const s = this.clients.get(userId);
      if (s) s.delete(res);
      this.presence.set(userId, Date.now());
      if (!s || !s.size) {
        this.clients.delete(userId);
        // 延迟宣告离线，避免刷新页面时状态抖动
        const timer = setTimeout(() => { if (!this.isOnline(userId)) this.broadcastPresence(userId); }, ONLINE_WINDOW_MS + 200);
        if (timer.unref) timer.unref();
      }
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('error', cleanup);
  }

  heartbeat() {
    const frame = ': ping ' + Date.now() + '\n\n';
    for (const [userId, set] of this.clients) {
      for (const res of Array.from(set)) {
        try { res.write(frame); } catch (e) { set.delete(res); }
      }
      if (!set.size) this.clients.delete(userId);
    }
    // 在线状态兜底刷新
    for (const uid of Array.from(this.clients.keys())) this.touchPresence(uid);
  }

  close() {
    clearInterval(this._hb);
    if (this._fileCleanup) clearInterval(this._fileCleanup);
    for (const set of this.clients.values()) {
      for (const res of set) { try { res.end(); } catch (e) { /* ignore */ } }
    }
    this.clients.clear();
  }
}

module.exports = { SocialIM, MAX_BODY, ONLINE_WINDOW_MS, MAX_FILE_BYTES, FILE_TTL_MS };
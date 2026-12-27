'use strict';

/**
 * 星栈开发平台 人类运营后台（/admin）
 * - 独立口令登录（scrypt 哈希存 data/admin-console.json），12 小时签名会话
 * - /admin/api/*：概览、内容管理、文章/论坛、推送、图库、邀请码、用户、流量、审计、改密
 * - 所有写操作要求会话 CSRF 头 X-Admin-CSRF，并写入 data/admin-audit.jsonl
 * - 复用 ZForum Store / SiteData，与 zops 运营工具链写同一份数据
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { summarizeAccess } = require('./opsstats');
const { BOARD_MAP } = require('./config');

const ADMIN_CSP =
  "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; connect-src 'self'";
const SESSION_MS = 12 * 3600 * 1000;
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx < 0) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && !(k in out)) {
      try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    }
  });
  return out;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a == null ? '' : a), 'utf8');
  const bb = Buffer.from(String(b == null ? '' : b), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function clientIp(req) {
  const ra = (req.socket && req.socket.remoteAddress) || 'unknown';
  return String(ra).replace(/^::ffff:/, '');
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        const err = new Error('请求体过大');
        err.status = 413;
        reject(err);
        try { req.destroy(); } catch (e) { /* ignore */ }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', (e) => { if (!done) { done = true; reject(e); } });
  });
}

async function readJsonBody(req, limit) {
  const raw = await readBody(req, limit || 10 * 1024 * 1024);
  if (!raw || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('JSON 必须为对象');
    return v;
  } catch (e) {
    const err = new Error(e.message === 'JSON 必须为对象' ? e.message : 'JSON 格式错误');
    err.status = 400;
    throw err;
  }
}

function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max || 20000);
}

function randomAdminCode() {
  const bytes = crypto.randomBytes(12);
  const groups = [];
  for (let g = 0; g < 3; g += 1) {
    let s = '';
    for (let i = 0; i < 4; i += 1) s += CODE_ALPHABET[bytes[g * 4 + i] % CODE_ALPHABET.length];
    groups.push(s);
  }
  return 'ZP-' + groups.join('-');
}

class AdminConsole {
  constructor(app) {
    this.app = app;
    this.store = app.store;
    this.cfg = app.cfg;
    this.siteData = app.siteData;
    this.dataDir = this.cfg.dataDir;
    this.consoleFile = path.join(this.dataDir, 'admin-console.json');
    this.auditFile = path.join(this.dataDir, 'admin-audit.jsonl');
    this.galleryCache = null;
    this._ensurePassword();
  }

  /* ---------------- 口令与配置 ---------------- */
  _hash(code, salt) {
    return crypto.scryptSync(String(code), String(salt), 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  }

  _readConsoleConfig() {
    try {
      const d = JSON.parse(fs.readFileSync(this.consoleFile, 'utf8'));
      if (d && d.salt && d.hash) return d;
    } catch (e) { /* ignore */ }
    return null;
  }

  _ensurePassword() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    let cfg = this._readConsoleConfig();
    if (cfg) return;
    const code = String(process.env.ZF_ADMIN_CODE || '').trim() || randomAdminCode();
    const salt = crypto.randomBytes(16).toString('hex');
    cfg = {
      version: 1,
      salt,
      hash: this._hash(code, salt),
      updatedAt: new Date().toISOString(),
      updatedBy: 'init'
    };
    fs.writeFileSync(this.consoleFile, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
    try {
      fs.writeFileSync(path.join(this.dataDir, 'admin-console-initial.txt'), code + '\n', { encoding: 'utf8', mode: 0o600 });
      console.log('[admin] console password initialized; plaintext saved at ' + path.join(this.dataDir, 'admin-console-initial.txt'));
    } catch (e) { /* ignore */ }
  }

  verifyCode(code) {
    const cfg = this._readConsoleConfig();
    if (!cfg || !code) return false;
    const s = String(code);
    if (s.length < 4 || s.length > 200) return false;
    const cand = Buffer.from(this._hash(s, cfg.salt), 'hex');
    const exp = Buffer.from(cfg.hash, 'hex');
    return cand.length === exp.length && crypto.timingSafeEqual(cand, exp);
  }

  setCode(next, by) {
    const code = String(next || '').trim();
    if (code.length < 10 || code.length > 200) return { ok: false, error: '新口令长度需为 10–200 位。' };
    const salt = crypto.randomBytes(16).toString('hex');
    const cfg = { version: 1, salt, hash: this._hash(code, salt), updatedAt: new Date().toISOString(), updatedBy: by || 'admin' };
    const tmp = this.consoleFile + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.consoleFile);
    try { fs.unlinkSync(path.join(this.dataDir, 'admin-console-initial.txt')); } catch (e) { /* ignore */ }
    return { ok: true };
  }

  /* ---------------- 会话 ---------------- */
  _sign(payload) {
    return crypto.createHmac('sha256', this.store.secret).update('admin-session:' + payload).digest('base64url');
  }

  _cookieAttrs(req, maxAge) {
    return '; Path=/admin; HttpOnly; SameSite=Strict' + (req.isTls ? '; Secure' : '') + (maxAge != null ? '; Max-Age=' + maxAge : '');
  }

  _issueSession(req, res) {
    const data = { sub: 'admin', exp: Date.now() + SESSION_MS, csrf: crypto.randomBytes(16).toString('hex') };
    const payload = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
    const token = payload + '.' + this._sign(payload);
    res.setHeader('Set-Cookie', 'zf_adm=' + token + this._cookieAttrs(req, Math.floor(SESSION_MS / 1000)));
    return data;
  }

  _clearSession(req, res) {
    res.setHeader('Set-Cookie', 'zf_adm=;' + this._cookieAttrs(req, 0));
  }

  readSession(req) {
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies.zf_adm;
    if (!raw || raw.indexOf('.') < 0) return null;
    const idx = raw.lastIndexOf('.');
    const payload = raw.slice(0, idx);
    const sig = raw.slice(idx + 1);
    if (!safeEqual(sig, this._sign(payload))) return null;
    let data;
    try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (e) { return null; }
    if (!data || data.sub !== 'admin' || !data.exp || Date.now() > data.exp) return null;
    return data;
  }

  /* ---------------- 审计 ---------------- */
  audit(action, summary, meta) {
    try {
      const rec = {
        t: new Date().toISOString(),
        action: String(action || ''),
        summary: cleanText(summary, 500),
        meta: meta && typeof meta === 'object' ? meta : undefined
      };
      fs.appendFileSync(this.auditFile, JSON.stringify(rec) + '\n', 'utf8');
      try {
        const st = fs.statSync(this.auditFile);
        if (st.size > 4 * 1024 * 1024) {
          const lines = fs.readFileSync(this.auditFile, 'utf8').trim().split('\n');
          fs.writeFileSync(this.auditFile, lines.slice(-1000).join('\n') + '\n', 'utf8');
        }
      } catch (e) { /* ignore */ }
    } catch (e) { /* 审计失败不影响主业务 */ }
  }

  readAudit(limit) {
    const n = Math.max(1, Math.min(500, parseInt(limit, 10) || 100));
    try {
      const lines = fs.readFileSync(this.auditFile, 'utf8').trim().split('\n').filter(Boolean);
      const out = [];
      for (let i = lines.length - 1; i >= 0 && out.length < n; i -= 1) {
        try { out.push(JSON.parse(lines[i])); } catch (e) { /* skip */ }
      }
      return out;
    } catch (e) {
      return [];
    }
  }

  /* ---------------- 基础响应 / 资源 ---------------- */
  _json(res, req, status, obj) {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  _redirect(res, location) {
    res.writeHead(302, { Location: location, 'Content-Length': 0, 'Cache-Control': 'no-store' });
    res.end();
  }

  _serveAsset(req, res, name) {
    const allowed = { 'admin.css': 'text/css; charset=utf-8', 'admin.js': 'text/javascript; charset=utf-8' };
    const mime = allowed[name];
    if (!mime) return this.app.sendText(res, req, 404, 'Not Found');
    const file = path.join(this.cfg.appDir, 'assets', name);
    let stat;
    try { stat = fs.statSync(file); } catch (e) { return this.app.sendText(res, req, 404, 'Not Found'); }
    let data = fs.readFileSync(file);
    const headers = {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff'
    };
    if (data.length >= 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      data = zlib.gzipSync(data, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    headers['Content-Length'] = data.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  _serveHtml(req, res) {
    const file = path.join(this.cfg.appDir, 'assets', 'admin.html');
    let html;
    try { html = fs.readFileSync(file, 'utf8'); } catch (e) { return this.app.sendText(res, req, 500, 'admin.html missing'); }
    return this.app.sendHtml(req, res, 200, html, { 'Content-Security-Policy': ADMIN_CSP });
  }

  /* ---------------- 数据读取辅助 ---------------- */
  _readJsonFile(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
  }

  _getBaseCatalog() {
    const d = this._readJsonFile(path.join(this.cfg.webRoot, 'catalog.json'), { items: [] });
    return Array.isArray(d.items) ? d.items : [];
  }

  _getBaseSolutions() {
    const d = this._readJsonFile(path.join(this.cfg.webRoot, 'solutions.json'), { items: [] });
    return Array.isArray(d.items) ? d.items : [];
  }

  _getGalleryBase() {
    const file = path.join(this.cfg.webRoot, 'assets', 'gallery.json');
    try {
      const st = fs.statSync(file);
      if (this.galleryCache && this.galleryCache.mtimeMs === st.mtimeMs) return this.galleryCache.data;
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      const data = { total: Number(d.total) || (Array.isArray(d.items) ? d.items.length : 0), items: Array.isArray(d.items) ? d.items : [] };
      this.galleryCache = { mtimeMs: st.mtimeMs, data };
      return data;
    } catch (e) {
      return { total: 0, items: [] };
    }
  }

  _getAdminUser() {
    return (this.store.data.users || []).find((u) => u && u.role === 'admin') || null;
  }

  _userName(id) {
    const u = this.store.getUser(id);
    return u ? (u.displayName || u.username) : ('用户#' + id);
  }

  _engineHealth() {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      try {
        const pr = http.get({ host: '127.0.0.1', port: Number(this.cfg.enginePort || process.env.ZSITE_ENGINE_PORT || 18090), path: '/health', timeout: 1800, agent: false }, (up) => {
          const chunks = [];
          up.on('data', (c) => chunks.push(c));
          up.on('end', () => {
            try { finish(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { finish(null); }
          });
        });
        pr.on('timeout', () => { pr.destroy(); finish(null); });
        pr.on('error', () => finish(null));
      } catch (e) { finish(null); }
    });
  }

  _mergeList(base, overrides, removed) {
    const rm = new Set((removed || []).map((x) => String(x)));
    const ov = Array.isArray(overrides) ? overrides.filter(Boolean) : [];
    const out = [];
    const seen = new Set();
    const matchOv = (b) => ov.find((o) => o.id === b.id || (o.slug && b.slug && o.slug === b.slug) || (o.id && b.slug && o.id === b.slug));
    for (const b of (base || [])) {
      if (rm.has(String(b.id)) || (b.slug && rm.has(String(b.slug)))) continue;
      const o = matchOv(b);
      if (o) {
        out.push(Object.assign({}, o, { _source: 'override' }));
        seen.add(o.id); if (o.slug) seen.add(o.slug);
      } else {
        out.push(Object.assign({}, b, { _source: 'base' }));
      }
    }
    for (const o of ov) {
      if (!o || seen.has(o.id) || (o.slug && seen.has(o.slug))) continue;
      if (rm.has(String(o.id))) continue;
      out.push(Object.assign({}, o, { _source: 'override' }));
    }
    return out;
  }

  _traffic(days) {
    let access;
    try { access = summarizeAccess(path.join(this.cfg.logDir, 'access.log'), { days: days || 14 }); } catch (e) {
      access = { ok: false, today: { date: '', pv: 0, uv: 0, forumPv: 0, sitePv: 0 }, totals7d: { days: 0, pv: 0, uv: 0 }, totals: { pageViews: 0, visitors: 0, requests: 0 }, days: [], topPages: [], referers: [] };
    }
    try {
      const tr = this.app && this.app.traffic ? this.app.traffic.summary(days || 14) : null;
      if (!tr) return access;
      return Object.assign({}, access, {
        ok: true,
        source: tr.source,
        today: tr.today,
        totals7d: tr.totals7d,
        totals: Object.assign({}, access.totals, {
          pageViews: tr.totals.pageViews,
          visitors: tr.totals.visitors,
          forumPageViews: tr.totals.forumPageViews,
          sitePageViews: tr.totals.sitePageViews,
          events: tr.totals.events,
          downloads: tr.totals.downloads
        }),
        days: tr.days,
        topPages: tr.topPages,
        referers: tr.referers,
        events: tr.events,
        downloads: tr.downloads,
        utm: tr.utm,
        persistence: tr.persistence
      });
    } catch (e) { return access; }
  }

  /* ---------------- 路由入口 ---------------- */
  async handle(req, res, url, pathname) {
    try {
      if (pathname === '/admin') return this._redirect(res, '/admin/' + url.search);
      if (!req.isTls && this.cfg.enableHttps && String(process.env.ZF_ADMIN_ALLOW_HTTP || '') !== '1') {
        const host = String(req.headers.host || 'example.com').replace(/[^A-Za-z0-9.:\-]/g, '');
        return this._redirect(res, 'https://' + host + (req.url || '/admin/'));
      }
      const method = req.method.toUpperCase();
      const isGet = method === 'GET' || method === 'HEAD';
      if (isGet && (pathname === '/admin/' || pathname === '/admin/index.html')) {
        return this._serveHtml(req, res);
      }
      if (isGet && pathname.indexOf('/admin/assets/') === 0) {
        return this._serveAsset(req, res, pathname.slice('/admin/assets/'.length));
      }
      if (pathname.indexOf('/admin/api/') === 0) {
        return await this.handleApi(req, res, url, pathname.slice('/admin/api'.length));
      }
      return this._json(res, req, 404, { ok: false, error: 'not_found' });
    } catch (err) {
      console.error('[admin] error:', err && err.stack ? err.stack : err);
      if (!res.headersSent) {
        const status = err && err.status ? err.status : 500;
        return this._json(res, req, status, { ok: false, error: (err && err.message) || '服务器错误' });
      }
      try { res.end(); } catch (e) { /* ignore */ }
    }
  }

  async handleApi(req, res, url, sub) {
    const method = req.method.toUpperCase();
    const isGet = method === 'GET' || method === 'HEAD';

    // 登录（无需会话；按 IP 限流）
    if (sub === '/login' && method === 'POST') {
      let body;
      try { body = await readJsonBody(req, 16 * 1024); } catch (e) { return this._json(res, req, e.status || 400, { ok: false, error: e.message }); }
      const ip = clientIp(req);
      if (this.app.checkRate('admin-login:' + ip, 10, 600000)) {
        // allowed
      } else {
        return this._json(res, req, 429, { ok: false, error: '尝试过于频繁，请 10 分钟后再试。' });
      }
      const code = String(body.code || '').trim();
      if (!this.verifyCode(code)) {
        this.audit('login.fail', '口令错误', { ip });
        return this._json(res, req, 401, { ok: false, error: '管理口令不正确。' });
      }
      const sess = this._issueSession(req, res);
      this.audit('login', '管理员登录成功', { ip });
      return this._json(res, req, 200, { ok: true, csrf: sess.csrf, expiresAt: new Date(sess.exp).toISOString() });
    }

    if (sub === '/session' && isGet) {
      const sess = this.readSession(req);
      return this._json(res, req, 200, sess ? { ok: true, authenticated: true, csrf: sess.csrf, expiresAt: new Date(sess.exp).toISOString() } : { ok: true, authenticated: false });
    }

    const sess = this.readSession(req);
    if (!sess) return this._json(res, req, 401, { ok: false, error: '未登录或会话已过期。' });

    if (sub === '/logout' && method === 'POST') {
      const csrf = String(req.headers['x-admin-csrf'] || '');
      if (!safeEqual(csrf, sess.csrf)) return this._json(res, req, 403, { ok: false, error: 'CSRF 校验失败。' });
      this._clearSession(req, res);
      this.audit('logout', '管理员退出登录', { ip: clientIp(req) });
      return this._json(res, req, 200, { ok: true });
    }

    let body = {};
    if (!isGet) {
      if (method !== 'POST') return this._json(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const csrf = String(req.headers['x-admin-csrf'] || '');
      if (!safeEqual(csrf, sess.csrf)) return this._json(res, req, 403, { ok: false, error: 'CSRF 校验失败，请刷新后台后重试。' });
      try { body = await readJsonBody(req, 12 * 1024 * 1024); } catch (e) { return this._json(res, req, e.status || 400, { ok: false, error: e.message }); }
    }

    try {
      if (sub === '/overview' && isGet) return this._json(res, req, 200, await this.apiOverview());
      if (sub === '/content') {
        if (isGet) return this._json(res, req, 200, this.apiContentGet());
        return this._json(res, req, 200, this.apiContentPost(body));
      }
      if (sub === '/forum') {
        if (isGet) return this._json(res, req, 200, this.apiForumList(url));
        return this._json(res, req, 200, this.apiForumPost(body));
      }
      if (sub === '/forum/thread' && isGet) return this._json(res, req, 200, this.apiForumThread(url));
      if (sub === '/push' && method === 'POST') return this._json(res, req, 200, this.apiPush(body));
      if (sub === '/live') {
        if (isGet) return this._json(res, req, 200, { ok: true, live: this.siteData.getLive() });
        return this._json(res, req, 200, this.apiLivePost(body));
      }
      if (sub === '/gallery') {
        if (isGet) return this._json(res, req, 200, this.apiGalleryGet(url));
        return this._json(res, req, 200, this.apiGalleryPost(body));
      }
      if (sub === '/invites') {
        if (isGet) return this._json(res, req, 200, this.apiInvitesGet());
        return this._json(res, req, 200, this.apiInvitesPost(body));
      }
      if (sub === '/users') {
        if (isGet) return this._json(res, req, 200, this.apiUsersGet());
        return this._json(res, req, 200, this.apiUsersPost(body));
      }
      if (sub === '/contact') {
        if (isGet) return this._json(res, req, 200, this.apiContactGet(url));
        return this._json(res, req, 200, await this.apiContactPost(body));
      }
      if (sub === '/analytics' && isGet) {
        const rawEngine = await this._engineHealth();
        const engine = rawEngine ? Object.assign({ online: true }, rawEngine) : { online: false };
        return this._json(res, req, 200, { ok: true, traffic: this._traffic(14), engine: engine });
      }
      if (sub === '/audit' && isGet) return this._json(res, req, 200, { ok: true, items: this.readAudit(url.searchParams.get('limit') || 120) });
      if (sub === '/password' && method === 'POST') {
        const cur = String(body.current || '');
        const next = String(body.next || '');
        if (!this.verifyCode(cur)) return this._json(res, req, 400, { ok: false, error: '当前口令不正确。' });
        if (String(body.confirm || next) !== next) return this._json(res, req, 400, { ok: false, error: '两次输入的新口令不一致。' });
        const r = this.setCode(next, 'admin-console');
        if (!r.ok) return this._json(res, req, 400, { ok: false, error: r.error });
        this.audit('password.change', '运营后台管理口令已修改', { ip: clientIp(req) });
        return this._json(res, req, 200, { ok: true, changed: true, message: '口令已更新，下次登录请使用新口令。' });
      }
      return this._json(res, req, 404, { ok: false, error: 'unknown_endpoint' });
    } catch (err) {
      const status = err && err.status ? err.status : 400;
      return this._json(res, req, status, { ok: false, error: (err && err.message) || '操作失败' });
    }
  }

  /* ---------------- 概览 ---------------- */
  async apiOverview() {
    const stats = this.store.stats();
    const bundle = this.siteData.getBundle();
    const content = this.siteData.getContent();
    const live = this.siteData.getLive();
    const traffic = this._traffic(14);
    const engine = await this._engineHealth();
    const galleryBase = this._getGalleryBase();
    const latestThreads = this.store.latestThreads(6).map((t) => ({
      id: t.id, board: t.board, title: t.title, author: this._userName(t.authorId),
      updatedAt: t.updatedAt, posts: t.posts.length, pinned: !!t.pinned, locked: !!t.locked
    }));
    return {
      ok: true,
      time: new Date().toISOString(),
      stats: Object.assign({}, stats, { boards: this.store.boardStats() }),
      content: {
        projects: (bundle.projects && bundle.projects.items ? bundle.projects.items.length : 0),
        updates: (bundle.updates && bundle.updates.items ? bundle.updates.items.length : 0),
        liveItems: live.items.length,
        community: live.community.length,
        pageOverrides: content.pageOverrides.length,
        catalogOverrides: content.catalog.length,
        solutionOverrides: content.solutions.length,
        projectOverrides: content.projects.length,
        galleryOverrides: content.gallery.length,
        galleryRemoved: content.galleryRemoved.length,
        galleryTotal: galleryBase.total,
        contentUpdatedAt: content.updatedAt,
        liveUpdatedAt: live.updatedAt
      },
      traffic: {
        source: traffic.source || 'access.log',
        today: traffic.today,
        totals7d: traffic.totals7d,
        totals: traffic.totals,
        days: (traffic.days || []).slice(-7),
        topPages: (traffic.topPages || []).slice(0, 6),
        referers: (traffic.referers || []).slice(0, 6),
        events: traffic.events || null,
        downloads: traffic.downloads || null,
        utm: traffic.utm || null,
        persistence: traffic.persistence || null
      },
      engine: engine ? { online: true, version: engine.version, catalog_items: engine.catalog_items, gallery_items: engine.gallery_items, personas: engine.personas } : { online: false },
      latestThreads,
      recentAudit: this.readAudit(10)
    };
  }

  /* ---------------- 动态内容 ---------------- */
  apiContentGet() {
    const content = this.siteData.getContent();
    const bundle = this.siteData.getBundle();
    const baseCatalog = this._getBaseCatalog();
    const baseSolutions = this._getBaseSolutions();
    const baseProjects = (bundle.projects && Array.isArray(bundle.projects.items)) ? bundle.projects.items : [];
    const galleryBase = this._getGalleryBase();
    return {
      ok: true,
      content,
      effective: {
        catalog: this._mergeList(baseCatalog, content.catalog, content.catalogRemoved),
        solutions: this._mergeList(baseSolutions, content.solutions, content.solutionsRemoved),
        projects: this._mergeList(baseProjects, content.projects, content.projectsRemoved)
      },
      baseCounts: { catalog: baseCatalog.length, solutions: baseSolutions.length, projects: baseProjects.length },
      gallery: { total: galleryBase.total, pushed: content.gallery.length, removed: content.galleryRemoved.length },
      updatedAt: content.updatedAt
    };
  }

  apiContentPost(body) {
    const action = String(body.action || '').trim().toLowerCase();
    const allowed = ['page.upsert', 'page.remove', 'catalog.upsert', 'catalog.remove', 'solution.upsert', 'solution.remove', 'project.upsert', 'project.remove', 'gallery.upsert', 'gallery.remove'];
    if (allowed.indexOf(action) === -1) throw new Error('不支持的内容操作：' + action);
    const payload = Object.assign({}, body, { by: 'admin' });
    const r = this.siteData.contentAction(payload, this.cfg.webRoot);
    const labels = {
      'page.upsert': '更新页面覆盖', 'page.remove': '删除页面覆盖',
      'catalog.upsert': '更新能力条目', 'catalog.remove': '删除能力条目',
      'solution.upsert': '更新行业方案', 'solution.remove': '删除行业方案',
      'project.upsert': '更新项目条目', 'project.remove': '删除项目条目',
      'gallery.upsert': '更新图库条目', 'gallery.remove': '删除图库条目'
    };
    const target = r.id || r.slug || body.id || body.page || body.selector || '';
    this.audit(action, (labels[action] || action) + (target ? '：' + target : ''), { result: r });
    return { ok: true, result: r };
  }

  /* ---------------- 论坛 / 文章 ---------------- */
  apiForumList(url) {
    const board = String(url.searchParams.get('board') || '');
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
    const perPage = Math.max(5, Math.min(100, parseInt(url.searchParams.get('perPage'), 10) || 20));
    let list = this.store.data.threads.slice().sort((a, b) => {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      if (a.updatedAt === b.updatedAt) return b.id - a.id;
      return a.updatedAt < b.updatedAt ? 1 : -1;
    });
    if (board && BOARD_MAP[board]) list = list.filter((t) => t.board === board);
    if (q) {
      list = list.filter((t) => {
        if (String(t.title || '').toLowerCase().indexOf(q) >= 0) return true;
        return (t.posts || []).some((p) => String(p.body || '').toLowerCase().indexOf(q) >= 0);
      });
    }
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const p = Math.min(page, pages);
    const items = list.slice((p - 1) * perPage, p * perPage).map((t) => ({
      id: t.id, board: t.board, boardName: BOARD_MAP[t.board] ? BOARD_MAP[t.board].name : t.board,
      title: t.title, author: this._userName(t.authorId), authorId: t.authorId,
      createdAt: t.createdAt, updatedAt: t.updatedAt, pinned: !!t.pinned, locked: !!t.locked,
      views: t.views || 0, posts: (t.posts || []).length,
      excerpt: String((t.posts && t.posts[0] && t.posts[0].body) || '').replace(/\s+/g, ' ').slice(0, 140),
      url: '/forum/t/' + t.id
    }));
    return { ok: true, items, total, page: p, pages, perPage, boards: this.cfg.boards };
  }

  apiForumThread(url) {
    const id = parseInt(url.searchParams.get('id'), 10);
    const t = this.store.getThread(id);
    if (!t) throw new Error('主题不存在。');
    const board = BOARD_MAP[t.board] || { id: t.board, name: t.board };
    return {
      ok: true,
      thread: {
        id: t.id, board: t.board, boardName: board.name, title: t.title,
        author: this._userName(t.authorId), authorId: t.authorId,
        createdAt: t.createdAt, updatedAt: t.updatedAt, pinned: !!t.pinned, locked: !!t.locked,
        views: t.views || 0, url: '/forum/t/' + t.id,
        posts: (t.posts || []).map((p, i) => ({
          id: p.id, floor: i + 1, author: this._userName(p.authorId), authorId: p.authorId,
          createdAt: p.createdAt, editedAt: p.editedAt || null, body: p.body || '', isFirst: i === 0
        }))
      },
      boards: this.cfg.boards
    };
  }

  apiForumPost(body) {
    const action = String(body.action || '').trim();
    const admin = this._getAdminUser();
    if (!admin) throw new Error('论坛管理员账号不存在。');
    const id = parseInt(body.id || body.threadId || body.thread_id, 10);
    if (action === 'thread.create') {
      const r = this.store.createThread({ board: body.board, title: body.title, body: body.body, authorId: admin.id });
      if (!r.ok) throw new Error(r.error);
      if (body.pinned) this.store.setThreadFlag(r.thread.id, 'pinned', true);
      if (body.locked) this.store.setThreadFlag(r.thread.id, 'locked', true);
      this.audit('forum.thread.create', '发布主题《' + r.thread.title + '》', { id: r.thread.id, board: r.thread.board });
      return { ok: true, thread: { id: r.thread.id, title: r.thread.title, url: '/forum/t/' + r.thread.id } };
    }
    if (action === 'thread.update') {
      const patch = {};
      if (body.title !== undefined) patch.title = body.title;
      if (body.board !== undefined) patch.board = body.board;
      if (body.body !== undefined) patch.body = body.body;
      const r = this.store.editThread(id, patch);
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.thread.update', '编辑主题《' + r.thread.title + '》', { id });
      return { ok: true, thread: { id: r.thread.id, title: r.thread.title } };
    }
    if (action === 'thread.delete') {
      const t = this.store.getThread(id);
      if (!t) throw new Error('主题不存在。');
      const title = t.title;
      const r = this.store.deleteThread(id);
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.thread.delete', '删除主题《' + title + '》', { id });
      return { ok: true, deleted: id };
    }
    if (action === 'thread.flag') {
      const field = String(body.field || '');
      const value = body.value === true || body.value === 1 || body.value === '1' || body.value === 'true';
      const r = this.store.setThreadFlag(id, field, value);
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.thread.flag', (field === 'pinned' ? '置顶' : '锁定') + '主题：' + (value ? '开' : '关') + ' #' + id, { id, field, value });
      return { ok: true, thread: { id: r.thread.id, pinned: !!r.thread.pinned, locked: !!r.thread.locked } };
    }
    if (action === 'reply.create') {
      const r = this.store.addReply({ threadId: id, authorId: admin.id, body: body.body });
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.reply.create', '回复主题 #' + id, { threadId: id, postId: r.post.id });
      return { ok: true, postId: r.post.id };
    }
    if (action === 'reply.update') {
      const postId = parseInt(body.postId, 10);
      const r = this.store.editPost(id, postId, body.body);
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.reply.update', '编辑回复 #' + postId + '（主题 #' + id + '）', { threadId: id, postId });
      return { ok: true };
    }
    if (action === 'reply.delete') {
      const postId = parseInt(body.postId, 10);
      const r = this.store.deletePost(id, postId);
      if (!r.ok) throw new Error(r.error);
      this.audit('forum.reply.delete', '删除回复 #' + postId + '（主题 #' + id + '）', { threadId: id, postId });
      return { ok: true, deleted: postId };
    }
    throw new Error('不支持的论坛操作：' + action);
  }

  /* ---------------- 推送 / 动态流 ---------------- */
  apiPush(body) {
    const type = String(body.type || 'message').toLowerCase();
    const r = this.siteData.push(body, this.cfg.webRoot);
    this.audit('push.' + type, '推送' + type + '：' + (r.item && (r.item.title || r.item.text || r.item.id) || r.id || '').slice(0, 80), { id: r.id, type });
    return { ok: true, result: r };
  }

  apiLivePost(body) {
    const action = String(body.action || '').trim();
    const live = this.siteData.getLive();
    if (action === 'remove') {
      const id = String(body.id || '').trim();
      if (!id) throw new Error('缺少动态 ID。');
      const before = live.items.length;
      live.items = live.items.filter((x) => x && x.id !== id);
      live.community = (live.community || []).filter((x) => x && x.id !== id);
      if (live.items.length === before && !(live.community || []).some((x) => x && x.id === id)) {
        // 即使只在 community 中，也允许删掉后保存
      }
      live.updatedAt = new Date().toISOString();
      this.siteData.writeJsonAtomic('live.json', live);
      this.audit('live.remove', '删除动态 #' + id, { id });
      return { ok: true, removed: id, items: live.items.length, community: live.community.length };
    }
    throw new Error('不支持的动态操作：' + action);
  }

  /* ---------------- 图库 ---------------- */
  _galleryMerged() {
    const content = this.siteData.getContent();
    const base = this._getGalleryBase();
    const removed = new Set((content.galleryRemoved || []).map(String));
    const pushed = (content.gallery || []).filter(Boolean).map((g) => Object.assign({}, g, { _source: 'pushed' }));
    const seen = new Set(pushed.map((x) => x.id));
    const baseMapped = base.items.map((g) => Object.assign({}, g, { _source: 'base' }));
    const all = pushed.concat(baseMapped.filter((b) => !seen.has(b.id)));
    return { all, removed, baseTotal: base.total, baseItems: base.items, pushedCount: pushed.length, removedCount: removed.size };
  }

  apiGalleryGet(url) {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const repo = String(url.searchParams.get('repo') || '').trim();
    const domain = String(url.searchParams.get('domain') || '').trim();
    const show = String(url.searchParams.get('show') || 'visible');
    const page = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
    const pageSize = Math.max(12, Math.min(96, parseInt(url.searchParams.get('pageSize'), 10) || 24));
    const merged = this._galleryMerged();
    const repoCounts = {};
    for (const g of merged.all) {
      const r = g.repo || '星栈开发平台';
      repoCounts[r] = (repoCounts[r] || 0) + 1;
    }
    const repos = Object.keys(repoCounts).map((k) => ({ repo: k, count: repoCounts[k] })).sort((a, b) => b.count - a.count);
    let list = merged.all;
    if (show !== 'all') {
      if (show === 'hidden') list = list.filter((g) => merged.removed.has(String(g.id)));
      else if (show === 'pushed') list = list.filter((g) => g._source === 'pushed');
      else list = list.filter((g) => !merged.removed.has(String(g.id)));
    }
    if (repo) list = list.filter((g) => String(g.repo || '星栈开发平台') === repo);
    if (domain) list = list.filter((g) => String(g.domain || 'dev') === domain);
    if (q) {
      list = list.filter((g) => {
        const hay = [g.id, g.title, g.title_en, g.repo, g.path, (g.caps || []).join(' ')].join(' ').toLowerCase();
        return hay.indexOf(q) >= 0;
      });
    }
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, pages);
    const items = list.slice((p - 1) * pageSize, p * pageSize).map((g) => Object.assign({}, g, {
      hidden: merged.removed.has(String(g.id)),
      canRestore: merged.removed.has(String(g.id)) && merged.baseItems.some((b) => b.id === g.id)
    }));
    return {
      ok: true, items, total, page: p, pages, pageSize,
      stats: { baseTotal: merged.baseTotal, pushed: merged.pushedCount, removed: merged.removedCount, visible: merged.all.length - merged.removed.size },
      repos: repos.slice(0, 120)
    };
  }

  apiGalleryPost(body) {
    const action = String(body.action || '').trim();
    if (action === 'remove') {
      const id = String(body.id || '').trim();
      if (!id) throw new Error('缺少图片 ID。');
      const r = this.siteData.contentAction({ action: 'gallery.remove', id, by: 'admin' }, this.cfg.webRoot);
      this.audit('gallery.remove', '移除图库图片 #' + id, { id });
      return { ok: true, result: r };
    }
    if (action === 'restore') {
      const id = String(body.id || '').trim();
      const base = this._getGalleryBase().items.find((g) => g.id === id);
      if (!base) throw new Error('只支持恢复基础图库中的图片；已上传图片被删后需重新上传。');
      const clean = {
        id: base.id, src: base.src, title: base.title, title_en: base.title_en || '',
        repo: base.repo, repo_url: base.repo_url || '', path: base.path || '',
        domain: base.domain || 'dev', caps: base.caps || [], w: base.w, h: base.h,
        source: base.source || 'gallery'
      };
      const r = this.siteData.contentAction({ action: 'gallery.upsert', item: clean, by: 'admin' }, this.cfg.webRoot);
      this.audit('gallery.restore', '恢复图库图片 #' + id, { id });
      return { ok: true, result: r };
    }
    throw new Error('不支持的图库操作：' + action);
  }

  /* ---------------- 邀请码 ---------------- */
  _inviteView(i) {
    return {
      code: i.code, status: this.store.inviteStatus(i), uses: i.uses, maxUses: i.maxUses,
      note: i.note || '', createdAt: i.createdAt, createdBy: i.createdBy || '',
      expiresAt: i.expiresAt || null, revoked: !!i.revoked
    };
  }

  apiInvitesGet() {
    const list = this.store.listInvites().map((i) => this._inviteView(i));
    return { ok: true, invites: list, active: list.filter((x) => x.status === 'active').length, total: list.length };
  }

  apiInvitesPost(body) {
    const action = String(body.action || '').trim().toLowerCase();
    if (action === 'create') {
      const admin = this._getAdminUser();
      const list = this.store.createInvites({
        count: body.count, maxUses: body.maxUses != null ? body.maxUses : body.uses,
        expiresDays: body.expiresDays != null ? body.expiresDays : body.days,
        note: body.note || '', createdBy: 'admin-console'
      });
      this.audit('invite.create', '生成 ' + list.length + ' 个邀请码' + (body.note ? '（' + cleanText(body.note, 40) + '）' : ''), { count: list.length });
      return { ok: true, invites: list.map((i) => this._inviteView(i)) };
    }
    if (action === 'revoke') {
      const code = String(body.code || '').trim();
      if (!code) throw new Error('缺少邀请码。');
      const r = this.store.revokeInvite(code);
      if (!r.ok) throw new Error(r.error);
      this.audit('invite.revoke', '吊销邀请码 ' + this.store.normalizeInviteCode(code), { code: this.store.normalizeInviteCode(code) });
      return { ok: true, code: this.store.normalizeInviteCode(code) };
    }
    throw new Error('不支持的邀请码操作：' + action);
  }

  /* ---------------- 用户 ---------------- */
  apiUsersGet() {
    const owner = this.app && this.app.getContactOwner ? this.app.getContactOwner() : null;
    const items = (this.store.data.users || []).map((u) => ({
      id: u.id, username: u.username, displayName: u.displayName || u.username, email: u.email || '',
      role: u.role || 'member', system: !!u.system,
      banned: !!u.banned, bannedAt: u.bannedAt || null, bannedReason: u.bannedReason || '', bannedBy: u.bannedBy || '',
      createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null,
      hasQq: !!u.qq, hasWechat: !!u.wechat,
      contactOwner: !!(owner && owner.userId === u.id),
      posts: this.store.userPostCount(u.id),
      threads: this.store.data.threads.filter((t) => t.authorId === u.id).length
    })).sort((a, b) => (a.id - b.id));
    const currentAdmin = this._getAdminUser();
    const currentAdminId = currentAdmin ? currentAdmin.id : null;
    return {
      ok: true, currentAdminId,
      items: items.map((x) => Object.assign({}, x, { isCurrentAdmin: currentAdminId === x.id })),
      total: items.length, banned: items.filter((x) => x.banned).length
    };
  }

  apiUsersPost(body) {
    const action = String(body.action || '').trim();
    if (action === 'create') {
      const r = this.store.createUser({
        username: body.username, displayName: body.displayName, email: body.email,
        password: body.password, role: body.role === 'admin' ? 'admin' : 'member',
        qq: body.qq, wechat: body.wechat, github: body.github
      });
      if (!r.ok) throw new Error(r.error);
      this.audit('user.create', '创建用户 ' + r.user.username + '（' + r.user.role + '）', { id: r.user.id });
      return { ok: true, user: { id: r.user.id, username: r.user.username, role: r.user.role } };
    }
    if (action === 'password') {
      const id = parseInt(body.id, 10);
      const r = this.store.updateUserPassword(id, String(body.password || ''));
      if (!r.ok) throw new Error(r.error);
      const u = this.store.getUser(id);
      this.audit('user.password', '重置用户密码：' + (u ? u.username : ('#' + id)), { id });
      return { ok: true };
    }
    if (action === 'role') {
      const id = parseInt(body.id, 10);
      const target = this.store.getUser(id);
      if (!target) throw new Error('用户不存在。');
      const r = this.store.updateUserRole(id, body.role);
      if (!r.ok) throw new Error(r.error);
      this.audit('user.role', '调整用户角色：' + target.username + ' → ' + r.user.role, { id, role: r.user.role });
      return { ok: true, role: r.user.role };
    }
    if (action === 'ban' || action === 'unban') {
      const id = parseInt(body.id, 10);
      const target = this.store.getUser(id);
      if (!target) throw new Error('用户不存在。');
      const isBan = action === 'ban';
      const currentAdmin = this._getAdminUser();
      if (isBan && currentAdmin && currentAdmin.id === target.id) throw new Error('不能封禁当前管理员自己的账号。');
      const reason = String(body.reason || '').trim().slice(0, 200);
      const r = this.store.setUserBanned(id, isBan, { by: 'admin-console', reason });
      if (!r.ok) throw new Error(r.error);
      this.audit(isBan ? 'user.ban' : 'user.unban', (isBan ? '封禁用户：' : '解封用户：') + target.username + (isBan && reason ? '（' + reason + '）' : ''), { id, reason });
      return { ok: true, banned: !!r.user.banned };
    }
    if (action === 'clear_email') {
      const id = parseInt(body.id, 10);
      const target = this.store.getUser(id);
      if (!target) throw new Error('用户不存在。');
      const old = target.email || '';
      if (!old) throw new Error('该用户没有登记邮箱。');
      const r = this.store.updateUserEmail(id, '');
      if (!r.ok) throw new Error(r.error);
      this.audit('user.clear_email', '清空用户邮箱：' + target.username + '（原邮箱 ' + old + '，释放占用）', { id });
      return { ok: true };
    }
    if (action === 'delete') {
      const id = parseInt(body.id, 10);
      const target = this.store.getUser(id);
      if (!target) throw new Error('用户不存在。');
      const currentAdmin = this._getAdminUser();
      if (currentAdmin && currentAdmin.id === target.id) throw new Error('不能删除当前管理员自己的账号。');
      const r = this.store.deleteUser(id);
      if (!r.ok) throw new Error(r.error);
      let unboundContact = false;
      try {
        const owner = this.app && this.app.getContactOwner ? this.app.getContactOwner() : null;
        if (owner && owner.userId === id && this.app.saveContactOwner) { this.app.saveContactOwner(null, ''); unboundContact = true; }
      } catch (e) { /* 解除联系管理员绑定失败不影响删除 */ }
      this.audit('user.delete', '永久删除用户：' + target.username + '（#' + id + (target.email ? '，' + target.email : '') + '）；释放用户名/邮箱/QQ/微信；保留历史帖子 ' + r.removed.threads + ' 主题 / ' + r.removed.posts + ' 回复', { id, username: target.username, email: target.email || '', removed: r.removed, unboundContact });
      return { ok: true, removed: r.removed, unboundContact };
    }
    throw new Error('不支持的用户操作：' + action);
  }

  /* ---------------- 联系管理员：接收账号绑定 + 永久留言历史 ---------------- */
  apiContactGet(url) {
    const app = this.app;
    const owner = app.getContactOwner ? app.getContactOwner() : null;
    const accounts = (this.store.data.users || []).filter((u) => u && !u.system).map((u) => {
      const qq = String(u.qq || '');
      return {
        id: u.id, username: u.username, displayName: u.displayName || u.username, role: u.role || 'member',
        hasQq: !!qq, qqMasked: qq ? (qq.slice(0, 2) + '****' + qq.slice(-2)) : '',
        createdAt: u.createdAt || null, isOwner: !!(owner && owner.userId === u.id)
      };
    }).sort((a, b) => a.id - b.id);
    const hist = app.listContactHistory
      ? app.listContactHistory({ page: url.searchParams.get('page'), limit: url.searchParams.get('limit') || 10 })
      : { page: 1, limit: 10, total: 0, totalPages: 1, items: [] };
    const channels = app.notifyChannelsStatus ? app.notifyChannelsStatus() : null;
    return { ok: true, owner, accounts, history: hist, channels };
  }

  async apiContactPost(body) {
    const app = this.app;
    const action = String(body.action || '').trim();
    if (action === 'bind') {
      let target = null;
      if (body.userId) target = this.store.getUser(parseInt(body.userId, 10));
      else if (body.username) target = this.store.getUserByUsername(String(body.username).trim());
      if (!target || target.system) throw new Error('账号不存在（或为系统账号，不能绑定）。');
      const doc = app.saveContactOwner(target, 'admin-console');
      if (!doc) throw new Error('写入绑定失败。');
      this.audit('contact.bind', '联系管理员接收账号绑定：' + target.username + '（#' + target.id + '）', { userId: target.id });
      return { ok: true, owner: app.getContactOwner() };
    }
    if (action === 'unbind') {
      const doc = app.saveContactOwner(null, '');
      if (!doc) throw new Error('解除绑定失败。');
      this.audit('contact.unbind', '联系管理员接收账号已解除绑定', {});
      return { ok: true, owner: null };
    }
    if (action === 'test') {
      const owner = app.getContactOwner();
      if (!owner) throw new Error('尚未绑定接收账号。');
      const r = app.sendContactTest(owner);
      if (!r || !r.ok) throw new Error('发送测试消息失败。');
      this.audit('contact.test', '发送联系管理员站内消息测试 → ' + owner.username, { messageId: r.messageId });
      return { ok: true, messageId: r.messageId };
    }
    if (action === 'test_mail') {
      if (!app.isMailReady || !app.isMailReady()) throw new Error('SMTP 尚未配置，请先在服务器 data/mail-config.json 填写邮箱 SMTP 参数（如 SMTP 服务商提供的服务器、端口与授权码）。');
      const m = app.sendNotifyTestMail();
      if (!m) throw new Error('测试邮件入队失败。');
      this.audit('contact.notify.mail', '发送邮件通知通道测试 → ' + (m.to || ''), { mailId: m.id });
      return { ok: true, mail: m, channels: app.notifyChannelsStatus() };
    }
    if (action === 'mail_retry') {
      const status = await app.mailer.flushQueue();
      this.audit('contact.notify.mail_retry', '手动重试邮件队列', { counts: status && status.counts });
      return { ok: true, status, channels: app.notifyChannelsStatus() };
    }
    if (action === 'test_sms') {
      const r = await app.sms.sendTest();
      this.audit('contact.notify.sms', '发送短信通知通道测试 → ' + (r.phoneMasked || ''), { ok: r.ok, code: r.code });
      if (!r.ok) throw new Error(r.skipped ? '短信通道尚未配置：请先在服务器 data/sms-config.json 填写短信宝用户名、密码/ApiKey 与管理员手机号。' : ('短信发送失败：' + (r.message || r.code || '未知错误')));
      return { ok: true, sms: r, channels: app.notifyChannelsStatus() };
    }
    if (action === 'save_mail_config') {
      const r = app.saveMailConfig ? app.saveMailConfig(body.config || body) : { ok: false, error: 'not_supported' };
      if (!r || !r.ok) throw new Error((r && r.error) || '保存 SMTP 配置失败。');
      const c = r.config || {};
      this.audit('mail.config', '保存邮件通知通道配置：' + (c.host || '') + ':' + (c.port || '') + ' · ' + (c.fromEmail || '') + (c.enabled ? '（启用）' : '（停用）'), { host: c.host, port: c.port, user: c.user, enabled: c.enabled, passChanged: !!(body.config && body.config.pass) });
      return { ok: true, config: c, channels: app.notifyChannelsStatus() };
    }
    throw new Error('不支持的联系管理员操作：' + action);
  }
}

module.exports = { AdminConsole };
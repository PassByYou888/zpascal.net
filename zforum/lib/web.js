'use strict';

/**
 * zforum Web 层：无框架的 HTTP 应用。
 * - /forum/*  论坛（SSR 页面 + 表单 POST）
 * - 其他路径  直接托管 example.com 静态站点（原 IIS wwwroot 内容）
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const views = require('./views');
const { escapeHtml, plainSummary } = require('./markdown');
const { BOARD_MAP, LIMITS } = require('./config');
const { summarizeAccess } = require('./opsstats');
const { TrafficStore } = require('./traffic');
const { SiteData } = require('./sitedata');
const { ZStudioData } = require('./zstudio-data');
const { ContentHub } = require('./content-hub');
const { ContentAutopilot, BUNDLE_TYPES } = require('./content-autopilot');
const { ContentSubmissions } = require('./content-submissions');
const { ProjectCatalog, filterCatalog, resolveCatalogProject, buildAliasMap } = require('./project-catalog');
const { FeedBuilder } = require('./feeds');
const { SearchSubmitter } = require('./search-submitter');
const { AdminConsole } = require('./admin');
const { VisitorStore, COOKIE_NAME: VISITOR_COOKIE, COOKIE_MAX_AGE: VISITOR_COOKIE_MAX_AGE, PERSONAS: VISITOR_PERSONAS } = require('./visitors');
const { ShareStore } = require('./share');
const { HumanGuard, AdaptiveClickGuard, normalizeIp, shouldCountClick, retryPathFor, renderProtectPage } = require('./rate-limit');
const { SocialIM, MAX_FILE_BYTES } = require('./social');
const { agreementInfo, hasAcceptedAgreement } = require('./push-policy');
const { Mailer } = require('./mail');
const { PushMailer } = require('./push-mailer');
const { Smser } = require('./sms');
const mailTemplates = require('./mail_templates');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};

const FORUM_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

function parseCookies(header) {
  const out = {};
  String(header || '')
    .split(';')
    .forEach((part) => {
      const idx = part.indexOf('=');
      if (idx < 0) return;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && !(k in out)) {
        try {
          out[k] = decodeURIComponent(v);
        } catch (e) {
          out[k] = v;
        }
      }
    });
  return out;
}

function clientIp(req) {
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        const err = new Error('payload too large');
        err.code = 'TOO_LARGE';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (e) => reject(e));
  });
}

function readBinBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        const err = new Error('payload too large');
        err.code = 'TOO_LARGE';
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (e) => {
      if (done) return;
      done = true;
      reject(e);
    });
  });
}

class WebApp {
  constructor(store, cfg) {
    this.store = store;
    this.cfg = cfg;
    this.siteData = new SiteData(cfg.siteDataDir || path.join(cfg.dataDir, 'site-data'), { webRoot: cfg.webRoot });
    this.zstudioData = new ZStudioData({
      dataDir: path.join(this.siteData.dir, 'zstudio'),
      webRoot: cfg.webRoot,
      siteData: this.siteData
    });
    this.contentHub = new ContentHub({
      webRoot: cfg.webRoot,
      dataDir: this.siteData.dir,
      siteData: this.siteData
    });
    this.autopilot = new ContentAutopilot({
      webRoot: cfg.webRoot,
      dataDir: this.siteData.dir,
      siteData: this.siteData,
      hub: this.contentHub
    });
    this.contentHub.autopilot = this.autopilot;
    this.projectCatalog = new ProjectCatalog({ dataDir: this.siteData.dir, webRoot: cfg.webRoot });
    // S2：别名解析钩子——旧 slug / 别名先经 catalog 解析到 canonical，再回注册表取主项目档案；未命中返回 null。
    this.autopilot.aliasLookup = (key) => {
      if (!key) return null;
      try {
        const cat = this.projectCatalog.build();
        const hit = resolveCatalogProject(cat, key);
        if (!hit) return null;
        const reg = this.autopilot.registry();
        return this.autopilot._findProject(reg, hit.slug) || this.autopilot._findProject(reg, hit.key) || null;
      } catch (e) { return null; }
    };
    try { this.autopilot.ensureInitialized(); } catch (e) { /* auto init must not block startup */ }
    this.submissions = new ContentSubmissions({
      webRoot: cfg.webRoot,
      dataDir: this.siteData.dir,
      taxonomy: this.contentHub.tax,
      origin: 'https://example.com'
    });
    this.zstudioData.submissions = this.submissions;
    this.feeds = new FeedBuilder({
      webRoot: cfg.webRoot,
      siteData: this.siteData,
      submissions: this.submissions,
      origin: 'https://example.com'
    });
    try { this.feeds.writeSnapshots('https://example.com'); } catch (e) { /* stale static snapshot must not block startup */ }
    this.searchSubmitter = new SearchSubmitter({
      webRoot: cfg.webRoot,
      dataDir: cfg.dataDir,
      origin: 'https://example.com'
    });
    if (typeof this.siteData.setFeedHook === 'function') {
      this.siteData.setFeedHook({
        onLive: (item) => {
          this.contentHub.ingestLive(item);
          this.refreshFeeds();
          try { this.searchSubmitter.notifySiteUpdate('site-live'); } catch (e) { /* ignore */ }
          if (this.pushMailer) this.pushMailer.onPush(item);
        },
        onUpdates: (items) => {
          this.contentHub.ingestUpdates(items);
          this.refreshFeeds();
          try { this.searchSubmitter.notifySiteUpdate('site-updates'); } catch (e) { /* ignore */ }
        }
      });
    }
    this.visitors = new VisitorStore(cfg);
    this.traffic = new TrafficStore(cfg);
    this.shares = new ShareStore(cfg);
    // 全站访问保护：轻量真人校验（PoW 通行证）+ 分级点击限流，防脚本批量抓取/高频轰炸而不误伤真人
    this.humanGuard = new HumanGuard(this.store.secret || 'zforum-human-v1');
    this.clickGuard = new AdaptiveClickGuard();
    this.mailer = new Mailer(cfg);
    this.pushMailer = new PushMailer(cfg, { store, mailer: this.mailer, origin: 'https://example.com' });
    this.sms = new Smser(cfg);
    this.social = new SocialIM(cfg, store);
    this.admin = new AdminConsole(this);
    this._imMailAt = new Map();
    this.flash = new Map();
    this.rate = new Map();
    this.gzCache = new Map();
    this._viewsDirty = false;
    this._timer = setInterval(() => {
      if (this._viewsDirty) {
        this._viewsDirty = false;
        try {
          this.store.save();
        } catch (e) {
          console.error('[web] flush views failed:', e.message);
        }
      }
      if (this.flash.size > 2000) this.flash.clear();
      const now = Date.now();
      for (const [k, v] of this.rate) if (now > v.reset) this.rate.delete(k);
    }, 30000);
    if (this._timer.unref) this._timer.unref();
  }

  refreshFeeds() {
    try { if (this.feeds) this.feeds.writeSnapshots('https://example.com'); } catch (e) { /* feed snapshots are best-effort */ }
  }

  // ---------- 基础工具 ----------
  addCookie(res, cookieStr) {
    const prev = res.getHeader('Set-Cookie');
    if (!prev) res.setHeader('Set-Cookie', [cookieStr]);
    else if (Array.isArray(prev)) prev.push(cookieStr);
    else res.setHeader('Set-Cookie', [prev, cookieStr]);
  }

  requestProto(req) {
    const raw = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim().toLowerCase();
    if (raw === 'https' || raw === 'http') return raw;
    return this.isSecure(req) || (req.socket && req.socket.encrypted) ? 'https' : 'http';
  }

  // ---------- 匿名访客身份 / 知识画像 ----------
  ensureVisitor(req, res) {
    if (req._zfVisitor) return req._zfVisitor;
    const rawId = req.cookies && req.cookies[VISITOR_COOKIE];
    let v = this.visitors.get(rawId);
    if (!v) v = this.visitors.ensure(rawId);
    req._zfVisitor = v;
    if (req.cookies) req.cookies[VISITOR_COOKIE] = v.id;
    if (!req._zfVisitorCookieSet) {
      const secure = this.requestProto(req) === 'https' ? '; Secure' : '';
      this.addCookie(res, VISITOR_COOKIE + '=' + v.id + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + VISITOR_COOKIE_MAX_AGE + secure);
      req._zfVisitorCookieSet = true;
    }
    if (!req._zfRefHandled) {
      req._zfRefHandled = true;
      const m = /[?&]ref=([^&#]+)/.exec(req.url || '');
      if (m) {
        let refId = '';
        try { refId = decodeURIComponent(m[1]); } catch (e) { refId = ''; }
        this.visitors.attributeRef(v, refId);
      }
    }
    return v;
  }

  trackVisitorPage(req, res, pathname, count) {
    try {
      const v = this.ensureVisitor(req, res);
      try {
        const sess = this.readSession(req);
        if (v && sess && sess.user && v.userId !== sess.user.id) {
          v.userId = sess.user.id;
          this.visitors.scheduleFlush();
        }
      } catch (e0) { /* binding is best-effort */ }
      if (count && v) {
        this.visitors.trackPage(v, pathname);
        try {
          this.traffic.recordPage(v.id, pathname, {
            ua: req.headers && req.headers['user-agent'],
            ref: req.headers && req.headers.referer,
            url: req.url,
            now: Date.now()
          });
        } catch (e2) {
          console.error('[traffic] page record failed:', e2 && e2.message ? e2.message : e2);
        }
      }
    } catch (e) {
      console.error('[visitor] page track failed:', e && e.message ? e.message : e);
    }
  }

  isForumDocumentPath(pathname) {
    const sub = pathname.slice('/forum'.length) || '/';
    if (sub.indexOf('/api/') === 0 || sub.indexOf('/assets/') === 0) return false;
    if (sub === '/health' || sub === '/stats' || sub === '/feed.xml' || sub === '/nntp') return false;
    return true;
  }

  // ---------- 星栈开发平台 一键传播：截图与分享落地页数据 ----------
  async handleShareApi(req, res, pathname, method) {
    const isGet = method === 'GET' || method === 'HEAD';
    if (pathname === '/api/share/create') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      if (!this.checkRate('share:create:' + clientIp(req), 40, 600000)) {
        return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited', message: '分享创建过于频繁，请稍后再试' });
      }
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/json')) return this.sendJson(res, req, 415, { ok: false, error: 'json_required', message: '需要 JSON 请求体' });
      let raw;
      try {
        raw = await readBody(req, 8 * 1024 * 1024);
      } catch (e) {
        return this.sendJson(res, req, 413, { ok: false, error: 'payload_too_large', message: '截图过大（上限 4 MB）' });
      }
      let payload;
      try { payload = raw ? JSON.parse(raw) : {}; } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: 'bad_json', message: 'JSON 格式错误' });
      }
      try {
        const item = this.shares.create(payload);
        try {
          this.traffic.recordEvent('share_create', { item: item.kind || 'share', id: item.id }, {
            visitorId: (req.cookies && req.cookies[VISITOR_COOKIE]) || '',
            ua: req.headers && req.headers['user-agent'],
            now: Date.now()
          });
        } catch (e2) { /* traffic is best-effort */ }
        return this.sendJson(res, req, 200, {
          ok: true,
          id: item.id,
          pageUrl: item.pageUrl,
          imageUrl: item.imageUrl,
          createdAt: item.createdAt
        }, { 'Access-Control-Allow-Origin': '*' });
      } catch (e) {
        const msg = String(e && e.message ? e.message : e);
        const tooLarge = msg === 'image_too_large';
        const friendly = tooLarge ? '截图过大（上限 4 MB）'
          : msg === 'image_must_be_png' ? '截图必须是 PNG 图片'
          : msg === 'title_required' ? '缺少分享标题'
          : '分享创建失败';
        return this.sendJson(res, req, tooLarge ? 413 : 400, { ok: false, error: msg, message: friendly });
      }
    }
    let m = /^\/api\/share\/item\/([a-f0-9]{16})$/.exec(pathname);
    if (m && isGet) {
      const item = this.shares.get(m[1]);
      if (!item) return this.sendJson(res, req, 404, { ok: false, error: 'not_found', message: '分享不存在或已过期' });
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Access-Control-Allow-Origin', '*');
      try {
        const v = this.ensureVisitor(req, res);
        this.traffic.recordEvent('share_visit', { item: item.kind || 'share', id: m[1] }, {
          visitorId: v && v.id ? v.id : '',
          ua: req.headers && req.headers['user-agent'],
          ref: req.headers && req.headers.referer,
          dedupeKey: 'share:' + m[1] + ':' + (v && v.id ? v.id : 'anon'),
          now: Date.now()
        });
      } catch (e2) { /* traffic is best-effort */ }
      return this.sendJson(res, req, 200, Object.assign({ ok: true }, item));
    }
    m = /^\/api\/share\/image\/([a-f0-9]{16})\.png$/.exec(pathname);
    if (m && isGet) {
      const item = this.shares.get(m[1]);
      if (!item || !item.hasImage) return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
      let buf;
      try {
        buf = fs.readFileSync(this.shares.imagePath(m[1]));
      } catch (e) {
        return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
      }
      res.writeHead(200, Object.assign({}, SECURITY_HEADERS, {
        'Content-Type': 'image/png',
        'Content-Length': buf.length,
        'Cache-Control': 'public, max-age=86400'
      }));
      return res.end(method === 'HEAD' ? undefined : buf);
    }
    return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
  }

  async handleVisitorApi(req, res, pathname, method) {
    const isGet = method === 'GET' || method === 'HEAD';
    if (pathname === '/api/visitor/me') {
      if (!isGet) return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const v = this.ensureVisitor(req, res);
      const sess = this.readSession(req);
      res.setHeader('Cache-Control', 'no-store');
      return this.sendJson(res, req, 200, {
        ok: true, visitor: this.visitors.publicView(v),
        account: sess && sess.user ? { id: sess.user.id, username: sess.user.username, displayName: sess.user.displayName || sess.user.username } : null
      });
    }
    if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
    if (!this.checkRate('visitor:' + clientIp(req), 600, 10000)) return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited' });
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) return this.sendJson(res, req, 415, { ok: false, error: 'json_required' });
    let raw;
    try {
      raw = await readBody(req, pathname === '/api/visitor/event' ? 256 * 1024 : 16 * 1024);
    } catch (e) {
      return this.sendJson(res, req, 413, { ok: false, error: 'payload_too_large' });
    }
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch (e) { return this.sendJson(res, req, 400, { ok: false, error: 'bad_json' }); }
    const v = this.ensureVisitor(req, res);
    if (pathname === '/api/visitor/event') {
      const events = Array.isArray(payload.events) ? payload.events : [payload];
      if (events.length > 40) events.length = 40;
      const r = this.visitors.recordEvents(v, events);
      try {
        for (const raw of events) {
          if (!raw || typeof raw !== 'object') continue;
          const tp = String(raw.type || '').toLowerCase();
          if (tp === 'download_click' || tp === 'first_success') {
            this.traffic.recordEvent(tp, raw.data || {}, {
              visitorId: v && v.id ? v.id : '',
              ua: req.headers && req.headers['user-agent'],
              ref: req.headers && req.headers.referer,
              now: Date.now()
            });
          }
        }
      } catch (e2) { /* traffic is best-effort */ }
      return this.sendJson(res, req, 200, { ok: true, autoChanged: r.autoChanged, accepted: r.accepted || 0, visitor: r.visitor });
    }
    if (pathname === '/api/visitor/persona') {
      const auto = payload.auto === true || payload.persona == null || payload.persona === '' || payload.persona === 'auto';
      const p = auto ? null : String(payload.persona || '').toLowerCase();
      if (p && VISITOR_PERSONAS.indexOf(p) < 0) return this.sendJson(res, req, 400, { ok: false, error: 'unknown_persona' });
      const view = this.visitors.setPersona(v, p);
      try {
        const sess = this.readSession(req);
        if (sess && sess.user) this.social.updateProfile(sess.user.id, { persona: p || 'auto' });
      } catch (e) { /* 画像同步到账号为增强项，不阻断访客接口 */ }
      return this.sendJson(res, req, 200, { ok: true, visitor: view });
    }
    if (pathname === '/api/visitor/reset') {
      return this.sendJson(res, req, 200, { ok: true, visitor: this.visitors.reset(v) });
    }
    return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
  }

  // ---------- 全站用户系统（论坛账号）+ 好友 + 即时通讯 IM ----------
  async readJsonPayload(req, limit) {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (ct.indexOf('application/json') < 0) return { ok: false, status: 415, error: 'json_required' };
    let raw;
    try {
      raw = await readBody(req, limit);
    } catch (e) {
      return { ok: false, status: 413, error: 'payload_too_large' };
    }
    try {
      const payload = raw ? JSON.parse(raw) : {};
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, status: 400, error: 'bad_json' };
      return { ok: true, payload };
    } catch (e) {
      return { ok: false, status: 400, error: 'bad_json' };
    }
  }

  sameOrigin(req) {
    const origin = String(req.headers.origin || '').trim();
    if (!origin) return true;
    try {
      const oh = new URL(origin).host.toLowerCase();
      const fh = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
      return !fh || oh === fh;
    } catch (e) { return false; }
  }

  authContext(req) {
    const session = this.readSession(req);
    if (session && session.user) return { user: session.user, session, csrf: session.csrf || '', via: 'session' };
    let raw = '';
    const h = String(req.headers.authorization || '');
    const m = /^Bearer\s+(.+)$/i.exec(h);
    if (m) raw = m[1].trim();
    if (!raw && req._imToken) raw = req._imToken;
    if (raw) {
      const u = this.social.authToken(raw);
      if (u && !u.banned) return { user: u, session: null, csrf: '', via: 'token' };
    }
    return null;
  }

  publicAccount(user) {
    const base = this.social.publicUser(user);
    if (!base) return null;
    const p = this.social.profile(user.id, false);
    base.persona = p && p.persona ? p.persona : '';
    base.identity = this.store.identitySummary(user);
    base.personaProfile = this.store.publicPersona(user);
    return base;
  }

  selfAccount(user) {
    const base = this.publicAccount(user);
    if (!base) return null;
    base.identityRaw = { qq: user.qq || '', wechat: user.wechat || '' };
    base.socialRaw = { github: user.github || '', productName: user.productName || '', productUrl: user.productUrl || '' };
    base.pushAgreement = agreementInfo(user);
    base.email = user.email || '';
    base.pushMail = this.pushMailer ? this.pushMailer.settingsForUser(user) : { enabled: false, scope: 'selected', projects: [], updatedAt: '', email: user.email || '', hasEmail: !!user.email };
    return base;
  }

  identityGate(user) {
    const id = this.store.identitySummary(user);
    if (id.status === 'unverified') return '社区身份尚未补全：请先填写 QQ 号或微信号，再使用好友与站内消息功能。';
    return '';
  }

  submissionGate(user) {
    // 新策略：所有注册登录用户默认都可以推送，但必须先同意《推送许可协议》，提交后由 平台 COO 每小时审核
    if (!user || !user.id) return '请先登录后再推送。';
    return '';
  }

  pushAgreementGate(user) {
    if (hasAcceptedAgreement(user)) return null;
    return {
      ok: false,
      error: 'push_agreement_required',
      code: 'push_agreement_required',
      message: '推送前必须先阅读并同意《推送许可协议》。',
      pushAgreement: agreementInfo(user)
    };
  }

  visitorPersonaMap() {
    const map = {};
    try {
      const all = (this.visitors.data && this.visitors.data.visitors) || {};
      for (const id of Object.keys(all)) {
        const v = all[id];
        if (!v || !v.userId) continue;
        const p = (v.personaExplicit && VISITOR_PERSONAS.indexOf(v.personaExplicit) >= 0)
          ? v.personaExplicit
          : ((v.autoPersona && VISITOR_PERSONAS.indexOf(v.autoPersona) >= 0) ? v.autoPersona : '');
        if (!p) continue;
        const prev = map[v.userId];
        if (!prev || (v.lastSeen || 0) > prev.lastSeen) map[v.userId] = { persona: p, explicit: !!v.personaExplicit, lastSeen: v.lastSeen || 0 };
      }
    } catch (e) { /* 画像映射失败不阻断 */ }
    return map;
  }

  visitorActivityForUser(uid) {
    const all = (this.visitors.data && this.visitors.data.visitors) || {};
    let best = null;
    for (const id of Object.keys(all)) {
      const v = all[id];
      if (!v || Number(v.userId) !== Number(uid)) continue;
      if (!best || (v.lastSeen || 0) > (best.lastSeen || 0)) best = v;
    }
    if (!best) return null;
    const recent = Array.isArray(best.recent) ? best.recent : [];
    let ev = null;
    for (let i = recent.length - 1; i >= 0; i--) {
      if (recent[i]) { ev = recent[i]; break; }
    }
    let kind = 'page';
    let label = '';
    let href = '';
    let path = best.lastPath || '';
    let image = null;
    if (ev) {
      const d = ev.data || {};
      const section = String(ev.section || '');
      const gid = d['gallery-current-id'] || d['gallery-id'] || '';
      const src = d['gallery-src'] || d['src'] || '';
      const isImg = section === 'gallery' || section === 'gallery-teaser' || !!gid || !!src;
      if (isImg) {
        kind = 'image';
        image = { id: String(gid || '').slice(0, 80), src: String(src || '').slice(0, 120) };
        label = ev.text || d['gallery-title'] || d.alt || ev.title || '浏览截图';
      } else {
        label = ev.text || ev.title || ev.href || path || '';
      }
      if (ev.path) path = ev.path;
      if (ev.href) href = ev.href;
    }
    const online = this.social.isOnline(uid);
    return {
      online,
      active: online && best.lastSeen && (Date.now() - best.lastSeen < 5 * 60 * 1000),
      lastSeen: best.lastSeen || 0,
      page: String(path || '/').slice(0, 160),
      title: String((ev && ev.title) || '').slice(0, 120),
      kind,
      label: String(label || '').slice(0, 120),
      href: String(href || '').slice(0, 200),
      image,
      at: Number((ev && ev.t) || best.lastSeen || 0)
    };
  }

  friendsWithActivity(userId) {
    const list = this.social.listFriends(userId);
    for (const f of list) f.activity = this.visitorActivityForUser(f.id);
    list.sort((a, b) => {
      if (!!a.online !== !!b.online) return a.online ? -1 : 1;
      const ta = (a.activity && a.activity.at) || (a.activity && a.activity.lastSeen) || 0;
      const tb = (b.activity && b.activity.at) || (b.activity && b.activity.lastSeen) || 0;
      if (ta !== tb) return tb - ta;
      return Number(a.id) - Number(b.id);
    });
    return list;
  }

  notifyImMail(req, sender, target, message) {
    try {
      if (!sender || !target || !message || message.from === message.to) return false;
      if (!target.email || target.notifyPm === false) return false;
      const key = target.id + ':' + sender.id;
      const now = Date.now();
      const last = this._imMailAt.get(key) || 0;
      if (now - last < 5 * 60 * 1000) return false;
      const tpl = mailTemplates.imNotification({
        origin: this.publicOrigin(req), message, sender, recipient: target
      });
      const queued = this.enqueueMail(req, tpl, {
        to: target.email, kind: 'im', meta: { messageId: message.id, userId: target.id, fromId: sender.id }
      });
      if (queued) {
        this._imMailAt.set(key, now);
        if (this._imMailAt.size > 2000) {
          const cutoff = now - 30 * 60 * 1000;
          for (const [k, v] of this._imMailAt) if (v < cutoff) this._imMailAt.delete(k);
        }
        return true;
      }
      return false;
    } catch (e) {
      console.error('[mail] im notify failed:', e && e.message ? e.message : e);
      return false;
    }
  }

  socialOnlineStats() {
    const now = Date.now();
    const windowMs = 5 * 60 * 1000;
    let anonVisitors = 0;
    try {
      const all = (this.visitors.data && this.visitors.data.visitors) || {};
      for (const id of Object.keys(all)) {
        const v = all[id];
        if (!v || v.userId) continue; // 已登录访客由账号在线数计入，避免重复
        if (now - (v.lastSeen || 0) <= windowMs) anonVisitors += 1;
      }
    } catch (e) { /* ignore */ }
    const users = this.social.onlineUserCount();
    return { users, visitors: anonVisitors, total: users + anonVisitors, window_seconds: 300 };
  }

  bindVisitorUser(req, res, user) {
    try {
      const v = this.ensureVisitor(req, res);
      if (!v) return;
      let changed = false;
      if (v.userId !== user.id) { v.userId = user.id; changed = true; }
      const p = this.social.profile(user.id, false);
      if (p && p.persona && VISITOR_PERSONAS.indexOf(p.persona) >= 0 && this.visitors.isAuto(v)) {
        try { this.visitors.setPersona(v, p.persona); changed = true; } catch (e1) { /* ignore */ }
      }
      if (changed) this.visitors.scheduleFlush();
    } catch (e) { /* binding must not break login */ }
  }

  newSessionCsrf(req) {
    try {
      return JSON.parse(Buffer.from(req._newSession.payload, 'base64url').toString('utf8')).csrf || '';
    } catch (e) { return ''; }
  }

  async handleAuthApi(req, res, url, pathname, method) {
    const isGet = method === 'GET' || method === 'HEAD';
    res.setHeader('Cache-Control', 'no-store');
    if (!this.checkRate('authapi:' + clientIp(req), 600, 600000)) return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited' });
    if (pathname === '/api/auth/me') {
      if (!isGet) return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const auth = this.authContext(req);
      if (!auth) {
        const v = this.ensureVisitor(req, res);
        return this.sendJson(res, req, 200, {
          ok: true, user: null, csrf: this.anonCsrf(req, res),
          visitor: { persona: this.visitors.effectivePersona(v), auto: this.visitors.isAuto(v) }
        });
      }
      this.bindVisitorUser(req, res, auth.user);
      if (auth.via === 'session') this.social.touchPresence(auth.user.id);
      return this.sendJson(res, req, 200, {
        ok: true,
        user: this.selfAccount(auth.user),
        csrf: auth.csrf,
        via: auth.via,
        unread: this.social.unreadSummary(auth.user.id),
        unreadPreview: this.social.latestUnread ? this.social.latestUnread(auth.user.id) : null,
        online_friends: this.social.onlineFriendIds(auth.user.id).length
      });
    }
    if (pathname === '/api/auth/push-mail' && isGet) {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      return this.sendJson(res, req, 200, {
        ok: true,
        settings: this.pushMailer.settingsForUser(auth.user),
        projects: this.pushMailer.projectsList(),
        mailer: { concurrency: this.mailer.getConfig().concurrency || 4, smtpConfigured: this.mailer.isSmtpConfigured() }
      });
    }
    if (pathname === '/api/auth/tokens') {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      if (isGet) return this.sendJson(res, req, 200, { ok: true, tokens: this.social.listTokens(auth.user.id) });
    if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
      const body = await this.readJsonPayload(req, 8 * 1024);
      if (!body.ok) return this.sendJson(res, req, body.status, { ok: false, error: body.error });
      const t = this.social.createToken(auth.user.id, body.payload.label);
      return this.sendJson(res, req, 200, { ok: true, token: t.token, id: t.id, label: t.label, prefix: t.prefix, createdAt: t.createdAt });
    }
    if (pathname.indexOf('/api/auth/tokens/') === 0) {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      if (method !== 'POST' && method !== 'DELETE') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
      const id = pathname.slice('/api/auth/tokens/'.length);
      const ok = this.social.revokeToken(auth.user.id, id);
      return this.sendJson(res, req, ok ? 200 : 404, { ok, error: ok ? undefined : 'not_found' });
    }
    // ---------- 联系管理员：个人中心自助设置接收账号 / 回读永久留言历史 ----------
    if (pathname === '/api/auth/contact-owner' && isGet) {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      const owner = this.getContactOwner();
      const elig = this.contactOwnerEligibility(auth.user);
      const isSelf = !!(owner && owner.userId === auth.user.id);
      const isAdmin = auth.user.role === 'admin';
      const canViewHistory = !!(isSelf || isAdmin);
      let relayUserId = null;
      try { const relay = this.contactRelayUser(); relayUserId = relay ? relay.id : null; } catch (e) { relayUserId = null; }
      return this.sendJson(res, req, 200, {
        ok: true,
        owner: owner ? { displayName: owner.displayName, boundAt: owner.boundAt, isSelf: isSelf } : null,
        self: { eligible: elig.eligible, reason: elig.reason },
        canRelease: !!(owner && (isSelf || isAdmin)),
        canViewHistory: canViewHistory,
        historyTotal: canViewHistory ? this.syncContactHistory().length : 0,
        relayUserId: relayUserId
      });
    }
    if (pathname === '/api/auth/contact-history' && isGet) {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      const owner = this.getContactOwner();
      const allowed = auth.user.role === 'admin' || !!(owner && owner.userId === auth.user.id);
      if (!allowed) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden', message: '仅「联系管理员」接收账号或站点管理员可查看留言历史。' });
      const list = this.listContactHistory({ page: url.searchParams.get('page'), limit: url.searchParams.get('limit') });
      return this.sendJson(res, req, 200, Object.assign({ ok: true, readonly: true }, list));
    }
    if (pathname === '/api/auth/push-agreement' && isGet) {
      const auth = this.authContext(req);
      if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      return this.sendJson(res, req, 200, { ok: true, pushAgreement: agreementInfo(auth.user) });
    }
    if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
    if (!this.sameOrigin(req)) return this.sendJson(res, req, 403, { ok: false, error: 'bad_origin' });
    const body = await this.readJsonPayload(req, 32 * 1024);
    if (!body.ok) return this.sendJson(res, req, body.status, { ok: false, error: body.error });
    const p = body.payload;
    const ip = clientIp(req);
    const rememberDays = Number(p.rememberDays) === 7 ? 7 : 30;

    if (pathname === '/api/auth/login') {
      if (!this.checkRate('api-login:' + ip, 30, 600000)) return this.sendJson(res, req, 429, { ok: false, error: '登录尝试过于频繁，请稍后再试。' });
      const username = String(p.username || '').trim();
      const password = String(p.password || '');
      const user = this.store.getUserByUsername(username);
      if (!user || user.system || !this.store.verifyPassword(user, password)) return this.sendJson(res, req, 401, { ok: false, error: '用户名或密码不正确。' });
      if (user.banned) return this.sendJson(res, req, 403, { ok: false, error: '该账号已被封禁，请联系管理员。' });
      this.store.touchLogin(user.id);
      const days = this.setSession(req, res, user.id, rememberDays);
      this.bindVisitorUser(req, res, user);
      return this.sendJson(res, req, 200, { ok: true, user: this.selfAccount(user), csrf: this.newSessionCsrf(req), rememberDays: days, unread: this.social.unreadSummary(user.id) });
    }

    if (pathname === '/api/auth/register') {
      if (!this.checkRate('api-register:' + ip, 10, 3600000)) return this.sendJson(res, req, 429, { ok: false, error: '注册请求过于频繁，请稍后再试。' });
      const inviteCode = String(p.inviteCode || '').trim().toUpperCase();
      if (!inviteCode) return this.sendJson(res, req, 400, { ok: false, error: '注册必须填写邀请码；没有邀请码不能注册。' });
      const inv = this.store.findInvite(inviteCode);
      const st = this.store.inviteStatus(inv);
      if (!inv || st !== 'active') return this.sendJson(res, req, 400, { ok: false, error: '邀请码无效、已使用或已过期，请向管理员获取新的邀请码。' });
      if (String(p.password || '') !== String(p.password2 || '')) return this.sendJson(res, req, 400, { ok: false, error: '两次输入的密码不一致。' });
      const created = this.store.createUser({
        username: String(p.username || '').trim(),
        displayName: String(p.displayName || '').trim(),
        email: String(p.email || '').trim(),
        password: String(p.password || ''),
        role: 'member',
        qq: p.qq,
        wechat: p.wechat,
        github: p.github,
        productName: p.productName,
        productUrl: p.productUrl
      }, { deferSave: true });
      if (!created.ok) return this.sendJson(res, req, 400, { ok: false, error: created.error });
      inv.uses += 1;
      inv.usedBy = inv.usedBy || [];
      inv.usedBy.push(created.user.id);
      inv.usedAt = new Date().toISOString();
      this.store.save();
      const days = this.setSession(req, res, created.user.id, rememberDays);
      this.bindVisitorUser(req, res, created.user);
      return this.sendJson(res, req, 200, { ok: true, user: this.selfAccount(created.user), csrf: this.newSessionCsrf(req), rememberDays: days, unread: this.social.unreadSummary(created.user.id) });
    }

    const auth = this.authContext(req);
    if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
    if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });

    if (pathname === '/api/auth/push-mail') {
      const src = (p && typeof p === 'object') ? p : {};
      const enabled = src.enabled === true;
      const scope = src.scope === 'all' ? 'all' : 'selected';
      const projects = this.pushMailer.normalizeProjectKeys(Array.isArray(src.projects) ? src.projects : (Array.isArray(src.pushMailProjects) ? src.pushMailProjects : []));
      if (enabled && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(auth.user.email || '').trim())) {
        return this.sendJson(res, req, 400, { ok: false, error: 'email_required', message: '请先在「我的主页 → 邮箱设置」绑定并验证邮箱，再开启邮件推送。' });
      }
      if (enabled && scope === 'selected' && !projects.length) {
        return this.sendJson(res, req, 400, { ok: false, error: 'projects_required', message: '请至少选择一个要接收推送的项目，或把接收范围切换为「全站所有推送」。' });
      }
      const r = this.store.updateUserPushMail(auth.user.id, { pushMailEnabled: enabled, pushMailScope: scope, pushMailProjects: projects });
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error || 'save_failed' });
      return this.sendJson(res, req, 200, {
        ok: true,
        settings: this.pushMailer.settingsForUser(r.user),
        user: this.selfAccount(r.user),
        message: enabled ? (scope === 'all' ? '已开启：全站所有推送都会转发到你的邮箱。' : '已开启：只转发所选项目的推送。') : '已关闭站点推送邮件。'
      });
    }
    if (pathname === '/api/auth/push-agreement') {
      if (p.accepted !== true) {
        return this.sendJson(res, req, 400, { ok: false, error: 'agreement_not_accepted', message: '请先勾选同意《推送许可协议》后再继续。' });
      }
      const r = this.store.recordPushAgreement(auth.user.id, p.version || '');
      if (!r.ok) {
        const mismatch = r.error === 'policy_version_mismatch';
        return this.sendJson(res, req, mismatch ? 409 : 400, {
          ok: false,
          error: r.error,
          message: mismatch ? '《推送许可协议》已更新，请刷新页面后重新阅读并同意。' : '记录协议同意状态失败，请稍后重试。',
          pushAgreement: agreementInfo(auth.user)
        });
      }
      return this.sendJson(res, req, 200, {
        ok: true,
        pushAgreement: agreementInfo(r.user),
        message: '已记录你的同意，可以开始推送。'
      });
    }
    if (pathname === '/api/auth/logout') {
      if (auth.session) {
        try { this.social.revokeSession(auth.session.jti, auth.session.exp); } catch (e) { /* ignore */ }
      }
      this.clearSession(req, res);
      return this.sendJson(res, req, 200, { ok: true });
    }
    if (pathname === '/api/auth/identity') {
      const patch = { qq: p.qq, wechat: p.wechat };
      ['github', 'productName', 'productUrl'].forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(p, k)) patch[k] = p[k];
      });
      const r = this.store.updateUserIdentity(auth.user.id, patch);
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      return this.sendJson(res, req, 200, {
        ok: true,
        user: this.selfAccount(r.user),
        identityRaw: { qq: r.user.qq || '', wechat: r.user.wechat || '' },
        socialRaw: { github: r.user.github || '', productName: r.user.productName || '', productUrl: r.user.productUrl || '' }
      });
    }
    if (pathname === '/api/auth/profile') {
      const prof = this.social.updateProfile(auth.user.id, { bio: p.bio, color: p.color, persona: p.persona });
      return this.sendJson(res, req, 200, { ok: true, user: this.selfAccount(auth.user), profile: { bio: prof.bio, color: prof.color, persona: prof.persona || '' } });
    }
    // 联系管理员：站点管理员在个人中心一键把自己设为接收账号 / 解除绑定
    if (pathname === '/api/auth/contact-owner/claim') {
      const elig = this.contactOwnerEligibility(auth.user);
      if (!elig.eligible) {
        return this.sendJson(res, req, 403, {
          ok: false, error: 'not_eligible',
          message: '仅限站点管理员设置。'
        });
      }
      const doc = this.saveContactOwner(auth.user, 'self:admin');
      if (!doc) return this.sendJson(res, req, 500, { ok: false, error: 'write_failed' });
      return this.sendJson(res, req, 200, { ok: true, owner: this.getContactOwner(), boundBy: (doc.owner && doc.owner.boundBy) || '' });
    }
    if (pathname === '/api/auth/contact-owner/release') {
      const owner = this.getContactOwner();
      if (!owner) return this.sendJson(res, req, 200, { ok: true, owner: null });
      if (owner.userId !== auth.user.id && auth.user.role !== 'admin') {
        return this.sendJson(res, req, 403, { ok: false, error: 'forbidden', message: '只有当前绑定的接收账号或站点管理员可以解除绑定。' });
      }
      const doc = this.saveContactOwner(null, '');
      if (!doc) return this.sendJson(res, req, 500, { ok: false, error: 'write_failed' });
      return this.sendJson(res, req, 200, { ok: true, owner: null });
    }
    return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
  }

  async handleImApi(req, res, url, pathname, method) {
    const isGet = method === 'GET' || method === 'HEAD';
    res.setHeader('Cache-Control', 'no-store');
    let auth = this.authContext(req);
    if (!auth) {
      const qt = url.searchParams.get('access_token') || '';
      if (qt) {
        const u = this.social.authToken(qt);
        if (u) auth = { user: u, session: null, csrf: '', via: 'token' };
      }
    }
    if (!auth) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
    const user = auth.user;
    if (method === 'POST' && auth.via === 'session') {
      if (!this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
    }
    const soc = this.social;
    soc.touchPresence(user.id);

    if (pathname === '/api/im/stream') {
      if (!isGet) return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      return soc.subscribe(user, req, res);
    }

    if (isGet && pathname === '/api/im/bootstrap') {
      return this.sendJson(res, req, 200, {
        ok: true,
        user: this.selfAccount(user),
        friends: this.friendsWithActivity(user.id),
        conversations: soc.listConversations(user.id),
        requests: soc.listRequests(user.id),
        unread: soc.unreadSummary(user.id),
        prefs: { emailNotify: user.notifyPm !== false, hasEmail: !!user.email },
        server_time: new Date().toISOString()
      });
    }
    if (isGet && pathname === '/api/im/friends') {
      return this.sendJson(res, req, 200, { ok: true, friends: this.friendsWithActivity(user.id), unread: soc.unreadSummary(user.id) });
    }
    if (isGet && pathname === '/api/im/friends/activity') {
      return this.sendJson(res, req, 200, {
        ok: true,
        friends: this.friendsWithActivity(user.id),
        online_count: soc.onlineUserCount(),
        server_time: new Date().toISOString()
      });
    }
    if (isGet && pathname === '/api/im/online') {
      const out = soc.onlineUsers(url.searchParams.get('page') || 1, url.searchParams.get('limit') || 10);
      return this.sendJson(res, req, 200, {
        ok: true,
        page: out.page,
        limit: out.limit,
        total: out.total,
        total_pages: out.totalPages,
        online: this.socialOnlineStats(),
        updated_at: new Date().toISOString(),
        items: out.items.map((x) => Object.assign(this.publicAccount(x.user), {
          online: true,
          is_self: Number(x.user.id) === Number(user.id),
          relation: soc.relation(user.id, x.user.id),
          last_seen_at: x.lastSeen ? new Date(x.lastSeen).toISOString() : ''
        }))
      });
    }
    if (isGet && pathname === '/api/im/requests') {
      return this.sendJson(res, req, 200, Object.assign({ ok: true }, soc.listRequests(user.id)));
    }
    if (isGet && pathname === '/api/im/prefs') {
      return this.sendJson(res, req, 200, { ok: true, emailNotify: user.notifyPm !== false, hasEmail: !!user.email, email: user.email || '' });
    }
    if (isGet && pathname === '/api/im/users/search') {
      return this.sendJson(res, req, 200, { ok: true, users: soc.searchUsers(user.id, url.searchParams.get('q') || '') });
    }
    if (isGet && pathname === '/api/im/recommend') {
      const out = soc.recommendPeers(user.id, {
        limit: url.searchParams.get('limit') || 6,
        profile: url.searchParams.get('profile') || '',
        personas: this.visitorPersonaMap()
      });
      return this.sendJson(res, req, 200, Object.assign({ ok: true }, out));
    }
    if (isGet && pathname === '/api/im/messages') {
      const peerId = Number(url.searchParams.get('peer') || 0);
      const peer = soc.getUser(peerId);
      if (!peer) return this.sendJson(res, req, 404, { ok: false, error: 'peer_not_found' });
      const messages = soc.listMessages(user.id, peerId, {
        sinceId: url.searchParams.get('since') || 0,
        beforeId: url.searchParams.get('before') || 0,
        limit: url.searchParams.get('limit') || 50
      });
      return this.sendJson(res, req, 200, {
        ok: true, peer: this.publicAccount(peer), relation: soc.relation(user.id, peerId), messages
      });
    }
    if (isGet && pathname.indexOf('/api/im/files/') === 0) {
      const fid = decodeURIComponent(pathname.slice('/api/im/files/'.length) || '');
      if (!/^f_[a-z0-9]{6,32}$/.test(fid)) return this.sendJson(res, req, 400, { ok: false, error: 'bad_file_id' });
      const got = soc.getRelayFile(user.id, fid);
      if (!got.ok) return this.sendJson(res, req, got.status || 404, { ok: false, error: got.error || 'file_not_found' });
      let buf;
      try { buf = fs.readFileSync(got.path); } catch (e) { return this.sendJson(res, req, 410, { ok: false, error: 'file_expired' }); }
      const fname = String(got.file.name || 'file').replace(/[\r\n"\\]/g, '_');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Content-Disposition': 'attachment; filename="' + fname.replace(/[^\x20-\x7e]/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(fname),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.end(buf);
    }
    if (method === 'POST' && pathname === '/api/im/files') {
      const gate = this.identityGate(user);
      if (gate) return this.sendJson(res, req, 403, { ok: false, error: gate, code: 'identity_required' });
      const toId = Number(url.searchParams.get('to') || 0);
      const target = soc.getUser(toId);
      if (!target) return this.sendJson(res, req, 404, { ok: false, error: '对方账号不存在。' });
      if (!soc.areFriends(user.id, toId)) return this.sendJson(res, req, 403, { ok: false, error: '只能给好友发送文件，请先加好友。' });
      const declared = Number(req.headers['content-length'] || 0);
      if (declared > MAX_FILE_BYTES) return this.sendJson(res, req, 413, { ok: false, error: '文件过大，单个文件最大 20 MB。' });
      let buf;
      try {
        buf = await readBinBody(req, MAX_FILE_BYTES);
      } catch (e) {
        if (e && e.code === 'TOO_LARGE') return this.sendJson(res, req, 413, { ok: false, error: '文件过大，单个文件最大 20 MB。' });
        return this.sendJson(res, req, 400, { ok: false, error: '上传失败，请重试。' });
      }
      const name = url.searchParams.get('name') || 'file';
      const mime = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].slice(0, 80);
      const r = soc.sendFile(user.id, toId, name, mime, buf, url.searchParams.get('clientId') || '');
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      this.notifyImMail(req, user, target, r.message);
      return this.sendJson(res, req, 200, { ok: true, message: r.message, file: r.file });
    }
    if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
    const body = await this.readJsonPayload(req, 32 * 1024);
    if (!body.ok) return this.sendJson(res, req, body.status, { ok: false, error: body.error });
    const p = body.payload;

    if (pathname === '/api/im/messages') {
      const gate = this.identityGate(user);
      if (gate) return this.sendJson(res, req, 403, { ok: false, error: gate, code: 'identity_required' });
      if (!this.checkRate('im-send:' + user.id, 90, 60000)) return this.sendJson(res, req, 429, { ok: false, error: '发送太快了，请稍后再试。' });
      const toId = Number(p.to || 0);
      const target = soc.getUser(toId);
      if (!target) return this.sendJson(res, req, 404, { ok: false, error: '对方账号不存在。' });
      const r = soc.sendMessage(user.id, toId, p.body, p.clientId);
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      this.notifyImMail(req, user, target, r.message);
      return this.sendJson(res, req, 200, { ok: true, message: r.message, relation: soc.relation(user.id, toId) });
    }
    if (pathname === '/api/im/prefs') {
      const enabled = p.emailNotify === true || p.emailNotify === 1 || p.emailNotify === '1' || p.emailNotify === 'true';
      const r = this.store.updateUserNotify(user.id, { notifyReply: user.notifyReply !== false, notifyPm: enabled });
      if (!r || r.ok === false) return this.sendJson(res, req, 400, { ok: false, error: (r && r.error) || '保存失败。' });
      return this.sendJson(res, req, 200, { ok: true, emailNotify: r.user.notifyPm !== false, hasEmail: !!r.user.email });
    }
    if (pathname === '/api/im/read') {
      const peerId = Number(p.peer || 0);
      const r = soc.markRead(user.id, peerId, p.lastId);
      return this.sendJson(res, req, 200, { ok: true, unread: soc.unreadSummary(user.id), lastId: r.lastId });
    }
    if (pathname === '/api/im/friends/request') {
      const gate = this.identityGate(user);
      if (gate) return this.sendJson(res, req, 403, { ok: false, error: gate, code: 'identity_required' });
      let target = null;
      if (p.userId) target = soc.getUser(Number(p.userId));
      else if (p.username) target = this.store.getUserByUsername(String(p.username).trim());
      if (!target) return this.sendJson(res, req, 404, { ok: false, error: '用户不存在。' });
      if (!this.checkRate('im-freq:' + user.id + ':' + target.id, 6, 600000)) return this.sendJson(res, req, 429, { ok: false, error: '好友请求过于频繁，请稍后再试。' });
      const r = soc.requestFriend(user.id, target.id, p.note);
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      return this.sendJson(res, req, 200, { ok: true, status: r.status, self: !!r.self, peer: this.publicAccount(target) });
    }
    if (pathname === '/api/im/friends/respond') {
      const otherId = Number(p.userId || 0);
      const accept = p.accept === true || p.accept === 1 || p.action === 'accept';
      const r = soc.respondFriend(user.id, otherId, accept);
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      return this.sendJson(res, req, 200, { ok: true, status: r.status, friends: this.friendsWithActivity(user.id), requests: soc.listRequests(user.id) });
    }
    if (pathname === '/api/im/friends/remove') {
      const r = soc.removeFriend(user.id, Number(p.userId || 0));
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      return this.sendJson(res, req, 200, { ok: true, friends: this.friendsWithActivity(user.id) });
    }
    return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
  }

  // ---------- 全站公告 ----------
  announcementsFile() { return path.join(this.siteData.dir, 'announcements.json'); }

  loadAnnouncementItems() {
    try {
      const f = this.announcementsFile();
      if (!fs.existsSync(f)) return [];
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      return Array.isArray(parsed.items) ? parsed.items : [];
    } catch (e) { return []; }
  }

  saveAnnouncementItems(items) {
    const f = this.announcementsFile();
    const doc = { version: 1, updatedAt: new Date().toISOString(), items: items.slice(0, 30) };
    const tmp = f + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf8');
    fs.renameSync(tmp, f);
    return doc;
  }

  activeAnnouncements() {
    const now = Date.now();
    return this.loadAnnouncementItems().filter((it) => {
      if (!it || !String(it.text || '').trim()) return false;
      const s = it.startAt ? Date.parse(it.startAt) : 0;
      const e = it.endAt ? Date.parse(it.endAt) : 0;
      if (s && now < s) return false;
      if (e && now > e) return false;
      return true;
    }).sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0)).slice(0, 3);
  }

  handleOpsAnnouncement(req, res, payload) {
    const action = String(payload.action || 'list').trim().toLowerCase();
    if (action === 'list') return { ok: true, items: this.loadAnnouncementItems() };
    if (action === 'set' || action === 'replace') {
      const items = (Array.isArray(payload.items) ? payload.items : []).map((x) => ({
        id: String(x.id || crypto.randomBytes(4).toString('hex')).slice(0, 24),
        text: String(x.text || '').trim().slice(0, 300),
        text_en: String(x.text_en || x.textEn || '').trim().slice(0, 400),
        href: String(x.href || x.link || '/updates.html').trim().slice(0, 300),
        link_label: String(x.link_label || x.linkLabel || '查看').trim().slice(0, 40),
        link_label_en: String(x.link_label_en || x.linkLabelEn || '').trim().slice(0, 60),
        level: ['info', 'new', 'warn'].indexOf(x.level) >= 0 ? x.level : 'info',
        priority: Number(x.priority) || 0,
        startAt: x.startAt || null,
        endAt: x.endAt || null,
        createdAt: x.createdAt || new Date().toISOString()
      }));
      const doc = this.saveAnnouncementItems(items);
      return { ok: true, items: doc.items, updatedAt: doc.updatedAt };
    }
    if (action === 'add') {
      const items = this.loadAnnouncementItems();
      const x = payload.item || payload;
      const item = {
        id: String(x.id || crypto.randomBytes(4).toString('hex')).slice(0, 24),
        text: String(x.text || '').trim().slice(0, 300),
        text_en: String(x.text_en || x.textEn || '').trim().slice(0, 400),
        href: String(x.href || x.link || '/updates.html').trim().slice(0, 300),
        link_label: String(x.link_label || '查看').trim().slice(0, 40),
        link_label_en: String(x.link_label_en || '').trim().slice(0, 60),
        level: ['info', 'new', 'warn'].indexOf(x.level) >= 0 ? x.level : 'info',
        priority: Number(x.priority) || 0,
        startAt: x.startAt || null,
        endAt: x.endAt || null,
        createdAt: new Date().toISOString()
      };
      if (!item.text) return { ok: false, error: 'text_required' };
      items.unshift(item);
      const doc = this.saveAnnouncementItems(items);
      return { ok: true, item, items: doc.items };
    }
    if (action === 'remove') {
      const id = String(payload.id || '');
      const items = this.loadAnnouncementItems().filter((x) => x.id !== id);
      const doc = this.saveAnnouncementItems(items);
      return { ok: true, items: doc.items };
    }
    return { ok: false, error: 'unknown_announcement_action' };
  }

  close() {
    if (this._timer) clearInterval(this._timer);
    try { this.humanGuard.close(); } catch (e) { /* ignore */ }
    try { this.clickGuard.close(); } catch (e) { /* ignore */ }
    try { this.social.close(); } catch (e) { /* ignore */ }
    try { this.mailer.close(); } catch (e) { /* ignore */ }
    try { this.visitors.flush(); } catch (e) { /* ignore */ }
    try { this.traffic.close(); } catch (e) { /* ignore */ }
  }

  /** 当前请求对应的公网 Origin；域名切换无需改代码 */
  publicOrigin(req) {
    const envOrigin = String(process.env.ZF_PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^\s/]+$/i.test(envOrigin)) return envOrigin;
    const proto = this.requestProto(req);
    const forwarded = String((req.headers && req.headers['x-forwarded-host']) || '').split(',')[0].trim();
    let host = forwarded || String((req.headers && req.headers.host) || 'localhost').trim();
    if (!/^[A-Za-z0-9.\-:[\]]+$/.test(host)) host = 'localhost';
    return proto + '://' + host;
  }

  publicHost(req) {
    try { return new URL(this.publicOrigin(req)).host; } catch (e) { return String((req.headers && req.headers.host) || 'localhost'); }
  }

  isMailReady() {
    return this.mailer.isSmtpConfigured();
  }

  mailMasterAddress(req) {
    return this.mailer.masterAddress(this.publicHost(req));
  }

  // ---------- 联系管理员 → 管理员账号绑定（站内消息通知） ----------
  contactOwnerFile() { return path.join(this.siteData.dir, 'contact-owner.json'); }

  getContactOwner() {
    try {
      const f = this.contactOwnerFile();
      if (!fs.existsSync(f)) return null;
      const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
      const o = doc && doc.owner;
      if (!o || !o.userId) return null;
      const u = this.store.getUser(Number(o.userId));
      if (!u || u.system) return null;
      return { userId: u.id, username: u.username, displayName: u.displayName || u.username, boundAt: o.boundAt || '', boundBy: o.boundBy || '' };
    } catch (e) { return null; }
  }

  saveContactOwner(user, boundBy) {
    try {
      const f = this.contactOwnerFile();
      const now = new Date().toISOString();
      const doc = {
        version: 1,
        updatedAt: now,
        owner: user ? { userId: user.id, username: user.username, displayName: user.displayName || user.username, boundAt: now, boundBy: String(boundBy || '') } : null
      };
      const tmp = f + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf8');
      fs.renameSync(tmp, f);
      return doc;
    } catch (e) { return null; }
  }

  contactRelayUser() {
    try {
      return this.store.ensureSystemUser({ username: 'zcontact', displayName: '联系管理员留言', kind: 'contact-relay' });
    } catch (e) { return null; }
  }

  formatContactInboxMessage(item) {
    const pad = (n) => String(n).padStart(2, '0');
    let when = '';
    try {
      const d = new Date(Date.parse(item.createdAt) + 8 * 3600 * 1000);
      when = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
    } catch (e) { when = String(item.createdAt || ''); }
    let text = String(item.message || '');
    const max = 3000;
    if (text.length > max) text = text.slice(0, max) + '\n……（内容较长已截断，完整留言见后台信箱：/forum/admin/mailbox?id=' + item.id + '）';
    const lines = [];
    lines.push('【联系管理员 · 新留言 #' + item.id + '】');
    lines.push('来自：' + (item.name || '访客') + (item.email ? '（' + item.email + '）' : '（未留邮箱）'));
    lines.push('主题：' + (item.subject || ''));
    lines.push('内容：' + text);
    lines.push('时间：' + when + '（北京时间）');
    lines.push('查看与回复：/forum/admin/mailbox?id=' + item.id + '（也可在联系页留的邮箱收回复）');
    return lines.join('\n');
  }

  /** 把一条“联系管理员”留言投递到已绑定管理员账号的站内消息（IM）→ 账号页头出现未读并弹出通知 */
  deliverContactInbox(item) {
    try {
      const owner = this.getContactOwner();
      if (!owner) return false;
      const target = this.store.getUser(owner.userId);
      if (!target || target.system) return false;
      const sys = this.contactRelayUser();
      if (!sys || sys.id === target.id) return false;
      const r = this.social.sendMessage(sys.id, target.id, this.formatContactInboxMessage(item), '', {});
      return !!(r && r.ok);
    } catch (e) {
      console.error('[contact] in-site notify failed:', e && e.message ? e.message : e);
      return false;
    }
  }

  // ---------- 联系管理员 · 永久留言历史（只增不删）与自助绑定 ----------
  contactHistoryFile() { return path.join(this.siteData.dir, 'contact-history.json'); }

  _historyRecordFromMailbox(m) {
    return {
      id: m.id,
      at: m.createdAt || '',
      name: m.name || '访客',
      email: m.email || '',
      subject: m.subject || '',
      message: m.message || '',
      delivered: false,
      deliveredAt: null
    };
  }

  _readContactHistoryDoc() {
    try {
      const f = this.contactHistoryFile();
      if (!fs.existsSync(f)) return { version: 1, updatedAt: '', items: [] };
      const doc = JSON.parse(fs.readFileSync(f, 'utf8'));
      return { version: 1, updatedAt: doc.updatedAt || '', items: Array.isArray(doc.items) ? doc.items : [] };
    } catch (e) { return { version: 1, updatedAt: '', items: [] }; }
  }

  _writeContactHistoryDoc(doc) {
    try {
      const f = this.contactHistoryFile();
      doc.version = 1;
      doc.updatedAt = new Date().toISOString();
      const tmp = f + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf8');
      fs.renameSync(tmp, f);
      return true;
    } catch (e) {
      console.error('[contact] history write failed:', e && e.message ? e.message : e);
      return false;
    }
  }

  /** 取得完整留言档案：contact-history.json 为主、并用当前信箱补齐（首次自动回填旧留言）；只增不删 */
  syncContactHistory() {
    const doc = this._readContactHistoryDoc();
    const seen = new Set();
    const items = [];
    (doc.items || []).forEach((it) => {
      const id = parseInt(it && it.id, 10);
      if (!id || seen.has(id)) return;
      seen.add(id);
      items.push(Object.assign({}, it, { id: id }));
    });
    let changed = false;
    (this.store.data.mailbox || []).forEach((m) => {
      const id = parseInt(m && m.id, 10);
      if (!id || seen.has(id)) return;
      seen.add(id);
      items.push(this._historyRecordFromMailbox(m));
      changed = true;
    });
    items.sort((a, b) => a.id - b.id);
    if (changed) { doc.items = items; this._writeContactHistoryDoc(doc); }
    return items;
  }

  /** 新留言落档（永久保存，无删除接口） */
  appendContactHistory(item, delivered) {
    try {
      const doc = this._readContactHistoryDoc();
      const id = parseInt(item && item.id, 10);
      if (!id) return false;
      if (!Array.isArray(doc.items)) doc.items = [];
      let rec = doc.items.find((x) => parseInt(x && x.id, 10) === id);
      if (!rec) {
        rec = this._historyRecordFromMailbox(item);
        doc.items.push(rec);
      }
      rec.delivered = !!delivered;
      if (delivered) rec.deliveredAt = new Date().toISOString();
      doc.items.sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10));
      return this._writeContactHistoryDoc(doc);
    } catch (e) {
      console.error('[contact] history append failed:', e && e.message ? e.message : e);
      return false;
    }
  }

  /** 联系管理员接收账号资格：站点管理员 */
  contactOwnerEligibility(user) {
    if (!user || user.system) return { eligible: false, reason: 'guest' };
    if (user.role === 'admin') return { eligible: true, reason: 'admin' };
    return { eligible: false, reason: 'need_admin' };
  }

  /** 留言历史分页视图（合并信箱当前状态；档案本身没有删除操作） */
  listContactHistory(opts) {
    const o = opts || {};
    const pageSize = Math.max(1, Math.min(20, parseInt(o.limit, 10) || 10));
    const items = this.syncContactHistory().slice().sort((a, b) => b.id - a.id);
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    let page = parseInt(o.page, 10) || 1;
    page = Math.max(1, Math.min(totalPages, page));
    const start = (page - 1) * pageSize;
    const mbMap = new Map((this.store.data.mailbox || []).map((m) => [m.id, m]));
    const rows = items.slice(start, start + pageSize).map((it) => {
      const m = mbMap.get(it.id);
      return {
        id: it.id,
        at: it.at || (m && m.createdAt) || '',
        name: it.name || '',
        email: it.email || '',
        subject: it.subject || '',
        message: it.message || '',
        delivered: !!it.delivered,
        deliveredAt: it.deliveredAt || null,
        status: m ? (m.status || 'new') : 'archived',
        inMailbox: !!m,
        repliedAt: m && m.repliedAt ? m.repliedAt : null,
        replyBody: m && m.replyBody ? m.replyBody : ''
      };
    });
    return { page, limit: pageSize, total, totalPages, items: rows };
  }

  /** 发送一条“联系管理员”站内消息测试（运营后台 / ops 共用） */
  sendContactTest(owner, text) {
    const target = owner && this.store.getUser(Number(owner.userId));
    const sys = this.contactRelayUser();
    if (!target || target.system || !sys || sys.id === target.id) return { ok: false, error: 'relay_unavailable' };
    const r = this.social.sendMessage(sys.id, target.id, String(text || '【联系管理员 · 测试】站内消息通知通道测试：绑定账号可正常接收「联系管理员」留言通知，留言也会永久保存在「联系管理员 · 留言历史」中。'), '', {});
    if (!r || !r.ok) return { ok: false, error: 'send_failed' };
    return { ok: true, messageId: r.message && r.message.id };
  }

  /** 联系管理员短信通知：新留言到达时给管理员手机发一条短信（配置见 data/sms-config.json） */
  buildContactSmsText(item) {
    const c = this.sms.getConfig();
    const tpl = c.contactTemplate || '【ZStudio】收到联系管理员新留言，来自{name}，主题：{subject}，请登录 example.com 查看。';
    const short = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
    return tpl
      .replace(/\{id\}/g, String(item.id || ''))
      .replace(/\{name\}/g, short(item.name || '匿名访客', 16))
      .replace(/\{email\}/g, short(item.email || '', 32))
      .replace(/\{subject\}/g, short(item.subject || '（无主题）', 28))
      .replace(/\{site\}/g, 'example.com');
  }

  notifyContactSms(item) {
    let text = '';
    try { text = this.buildContactSmsText(item); } catch (e) { text = ''; }
    return this.sms.send(text, { kind: 'contact_owner', meta: { mailboxId: item && item.id } });
  }

  /** 通知通道状态（运营后台 / ops 共用）：邮件 SMTP + 短信 */
  notifyChannelsStatus() {
    const m = this.mailer.status();
    const cfgPub = this.getMailConfigPublic();
    const s = this.sms.status();
    return {
      mail: Object.assign({
        smtpConfigured: !!m.smtpConfigured, host: m.host || '', port: m.port, secure: !!m.secure,
        from: m.from || m.fromEmail || '', masterEmail: m.masterEmail || this.mailer.masterAddress('example.com'),
        counts: m.counts || {}, recent: (m.recent || []).slice(0, 5)
      }, cfgPub),
      sms: s
    };
  }

  /** 邮件 SMTP 配置的公开视图（不含密码）；供运营后台「通知通道」表单回显 */
  getMailConfigPublic() {
    const cfg = this.mailer.getConfig();
    return {
      enabled: !!cfg.enabled,
      host: cfg.host || '',
      port: cfg.port,
      secure: !!cfg.secure,
      starttls: !!cfg.starttls,
      user: cfg.user || '',
      hasPass: !!cfg.pass,
      fromName: cfg.fromName || '',
      fromEmail: cfg.fromEmail || '',
      masterEmail: cfg.masterEmail || this.mailer.masterAddress('example.com'),
      configFile: this.mailer.configFile,
      smtpConfigured: this.mailer.isSmtpConfigured(cfg)
    };
  }

  /** 运营后台保存 SMTP 配置（mail-config.json）；pass 留空表示保持原授权码不变 */
  saveMailConfig(input) {
    const b = input || {};
    const file = this.mailer.configFile;
    let cur = {};
    try {
      if (fs.existsSync(file)) cur = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) || {};
    } catch (e) { cur = {}; }
    const next = Object.assign({}, cur);
    const str = (v) => String(v == null ? '' : v).trim();
    if (b.host !== undefined) next.host = str(b.host);
    if (b.port !== undefined) next.port = parseInt(b.port, 10) || 465;
    if (b.secure !== undefined) next.secure = !!b.secure;
    if (b.starttls !== undefined) next.starttls = !!b.starttls;
    if (b.user !== undefined) next.user = str(b.user);
    if (b.fromName !== undefined) next.fromName = str(b.fromName) || '星栈开发平台 社区';
    if (b.fromEmail !== undefined) next.fromEmail = str(b.fromEmail);
    if (b.masterEmail !== undefined) next.masterEmail = str(b.masterEmail);
    if (b.enabled !== undefined) next.enabled = !!b.enabled;
    if (b.pass !== undefined && str(b.pass) !== '') next.pass = str(b.pass);
    const reMail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!next.host) return { ok: false, error: 'SMTP 主机不能为空。' };
    if (!reMail.test(String(next.fromEmail || ''))) return { ok: false, error: '发件邮箱格式不正确。' };
    if (next.masterEmail && !reMail.test(String(next.masterEmail))) return { ok: false, error: '管理员收件邮箱格式不正确。' };
    if (next.enabled !== false && !next.pass) return { ok: false, error: '请填写 SMTP 密码。' };
    try {
      const tmp = file + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (e) {
      return { ok: false, error: '写入 mail-config.json 失败：' + String(e && e.message || e) };
    }
    if (next.enabled !== false) {
      setTimeout(() => { try { this.mailer.flushQueue().catch(() => {}); } catch (e) { /* ignore */ } }, 80);
    }
    return { ok: true, config: this.getMailConfigPublic() };
  }

  /** 运营后台「发送测试邮件」（发给管理员收件地址；未配置 SMTP 时入队等待） */
  sendNotifyTestMail() {
    const tpl = mailTemplates.testEmail({ origin: 'https://example.com' });
    const to = this.mailer.masterAddress('example.com');
    const queued = this.mailer.enqueue({ to, subject: tpl.subject, text: tpl.text, html: tpl.html, kind: 'test', meta: {} });
    return queued || null;
  }

  enqueueMail(req, tpl, opts) {
    try {
      const cfg = this.mailer.getConfig();
      let base = cfg.fromEmail || String(cfg.from || '').trim();
      if (!base || !/@/.test(base)) base = 'noreply@' + this.publicHost(req);
      const payload = {
        to: opts.to,
        replyTo: opts.replyTo || '',
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        kind: opts.kind || 'general',
        meta: opts.meta || {}
      };
      if (!payload.to) return null;
      return this.mailer.enqueue(payload);
    } catch (e) {
      console.error('[mail] enqueue failed:', e && e.message ? e.message : e);
      return null;
    }
  }

  sign(data) {
    return crypto.createHmac('sha256', this.store.secret).update(data).digest('base64url');
  }

  isSecure(req) {
    return !!req.isTls;
  }

  cookieAttrs(req, pathAttr, maxAge) {
    return '; Path=' + pathAttr + '; HttpOnly; SameSite=Lax' + (this.isSecure(req) ? '; Secure' : '') + (maxAge != null ? '; Max-Age=' + maxAge : '');
  }

  readSession(req) {
    const raw = req.cookies && req.cookies.zf_sess;
    if (!raw || raw.indexOf('.') < 0) return null;
    const idx = raw.lastIndexOf('.');
    const payload = raw.slice(0, idx);
    const sig = raw.slice(idx + 1);
    if (!safeEqual(sig, this.sign(payload))) return null;
    let data;
    try {
      data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch (e) {
      return null;
    }
    if (!data || !data.uid || !data.exp || Date.now() > data.exp) return null;
    const jti = crypto.createHash('sha256').update(payload).digest('hex').slice(0, 24);
    if (this.social && typeof this.social.isSessionRevoked === 'function' && this.social.isSessionRevoked(jti)) return null;
    const user = this.store.getUser(data.uid);
    if (!user || user.banned) return null;
    if ((data.pv || 0) !== (user.sessionEpoch || 0)) return null;
    return { user, csrf: data.csrf || '', uid: data.uid, jti, exp: data.exp };
  }

  setSession(req, res, userId, rememberDays) {
    const user = this.store.getUser(userId);
    const days = Number(rememberDays) === 7 ? 7 : 30;
    const payload = Buffer.from(
      JSON.stringify({ uid: userId, exp: Date.now() + days * 86400000, csrf: crypto.randomBytes(16).toString('hex'), pv: (user && user.sessionEpoch) || 0 }),
      'utf8'
    ).toString('base64url');
    const value = payload + '.' + this.sign(payload);
    // 让本次请求内也能看到新会话的 csrf（POST 后直接渲染页面时使用）
    req._newSession = { payload, value };
    this.addCookie(res, 'zf_sess=' + value + this.cookieAttrs(req, '/', days * 86400));
    return days;
  }

  clearSession(req, res) {
    this.addCookie(res, 'zf_sess=; Path=/; HttpOnly; SameSite=Lax' + (this.isSecure(req) ? '; Secure' : '') + '; Max-Age=0');
  }

  anonCsrf(req, res) {
    const existing = req.cookies && req.cookies.zf_csrf;
    let token = '';
    if (existing && existing.indexOf('.') > 0) {
      const i = existing.indexOf('.');
      const t = existing.slice(0, i);
      if (safeEqual(existing.slice(i + 1), this.sign('csrf:' + t))) token = t;
    }
    if (!token) token = crypto.randomBytes(16).toString('hex');
    const value = token + '.' + this.sign('csrf:' + token);
    req.cookies.zf_csrf = value;
    // 统一 Path=/：/api/auth/me 与 /forum 页面共用同一个匿名 CSRF，避免全站用户栏刷新时把 /forum 表单令牌覆盖
    this.addCookie(res, 'zf_csrf=' + value + this.cookieAttrs(req, '/', 86400));
    return token;
  }

  currentCsrf(req, res, session) {
    if (session) return session.csrf;
    if (req._newSession) {
      try {
        return JSON.parse(Buffer.from(req._newSession.payload, 'base64url').toString('utf8')).csrf;
      } catch (e) { /* fallthrough */ }
    }
    return this.anonCsrf(req, res);
  }

  verifyCsrf(req, session, token) {
    if (!token) return false;
    if (session && safeEqual(token, session.csrf)) return true;
    const c = req.cookies && req.cookies.zf_csrf;
    if (!c || c.indexOf('.') < 0) return false;
    const i = c.indexOf('.');
    const cookieToken = c.slice(0, i);
    return safeEqual(c.slice(i + 1), this.sign('csrf:' + cookieToken)) && safeEqual(token, cookieToken);
  }

  setFlash(req, res, type, text) {
    const id = crypto.randomBytes(8).toString('hex');
    this.flash.set(id, { type, text, exp: Date.now() + 300000 });
    this.addCookie(res, 'zf_flash=' + id + this.cookieAttrs(req, '/forum', 300));
  }

  takeFlash(req, res) {
    const id = req.cookies && req.cookies.zf_flash;
    if (!id) return null;
    this.addCookie(res, 'zf_flash=; Path=/forum; HttpOnly; SameSite=Lax' + (this.isSecure(req) ? '; Secure' : '') + '; Max-Age=0');
    const item = this.flash.get(id);
    this.flash.delete(id);
    if (!item || Date.now() > item.exp) return null;
    return { type: item.type, text: item.text };
  }

  checkRate(key, max, windowMs) {
    const now = Date.now();
    let e = this.rate.get(key);
    if (!e || now > e.reset) {
      e = { count: 0, reset: now + windowMs };
      this.rate.set(key, e);
    }
    e.count += 1;
    return e.count <= max;
  }

  redirect(res, location, status = 302) {
    const safeLoc = String(location).replace(/[\r\n]/g, '');
    res.writeHead(status, {
      Location: safeLoc,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': 0,
      'Cache-Control': 'no-store'
    });
    res.end();
  }

  // 返回全站访问保护页（429）：无外链、支持中英文与明暗主题，提示真人校验与防高频轰炸
  sendClickProtect(req, res, verdict) {
    const retry = Math.max(1, Math.ceil((verdict && verdict.retryAfterSec) || 1));
    const body = Buffer.from(renderProtectPage(retryPathFor(req), { waitMs: (verdict && verdict.retryAfterMs) || 1500 }), 'utf8');
    res.writeHead(429, Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Retry-After': String(retry),
      'X-Site-Guard': 'human-adaptive',
      'X-Site-Guard-Lane': String((verdict && verdict.lane) || 'anon'),
      'X-Site-Guard-Reason': String((verdict && verdict.reason) || 'rate_limited'),
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
    }));
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  // 全站真人校验 API：挑战 → 浏览器完成轻量 SHA-256 PoW → 签发 HttpOnly 通行证 Cookie
  async handleHumanApi(req, res, url, pathname, method) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = normalizeIp(req);
    if (pathname === '/api/human/status') {
      if (method !== 'GET' && method !== 'HEAD') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const tok = this.humanGuard.verifyToken(req.cookies && req.cookies.zf_hp, req.headers['user-agent'] || '');
      return this.sendJson(res, req, 200, { ok: true, human: !!tok, exp: tok ? tok.exp : 0 });
    }
    if (pathname === '/api/human/challenge') {
      if (method !== 'GET' && method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      if (!this.checkRate('human-chal:' + ip, 120, 600000)) return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited' });
      return this.sendJson(res, req, 200, Object.assign({ ok: true }, this.humanGuard.issueChallenge()));
    }
    if (pathname === '/api/human/verify') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      if (!this.sameOrigin(req)) return this.sendJson(res, req, 403, { ok: false, error: 'bad_origin' });
      if (!this.checkRate('human-verify:' + ip, 120, 600000)) return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited' });
      const body = await this.readJsonPayload(req, 4 * 1024);
      if (!body.ok) return this.sendJson(res, req, body.status, { ok: false, error: body.error });
      const p = body.payload || {};
      const r = this.humanGuard.verifyChallenge(p.challenge, p.solution, req.headers['user-agent'] || '');
      if (!r) return this.sendJson(res, req, 400, { ok: false, error: 'human_check_failed' });
      this.addCookie(res, 'zf_hp=' + r.token + this.cookieAttrs(req, '/', r.maxAgeSec));
      return this.sendJson(res, req, 200, { ok: true, human: true, exp: r.exp });
    }
    return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
  }

  sendText(res, req, status, text, extra) {
    const buf = Buffer.from(String(text), 'utf8');
    res.writeHead(status, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' }, extra || {}));
    res.end(req && req.method === 'HEAD' ? undefined : buf);
  }

  sendJson(res, req, status, obj, extra) {
    const _o = this.publicOrigin(req), _h = this.publicHost(req);
    const _body = JSON.stringify(obj).split('__SITE_ORIGIN__').join(_o).split('__SITE_HOST__').join(_h).split('__SITE_URL__').join(_o);
    const buf = Buffer.from(_body, 'utf8');
    res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store' }, extra || {}));
    res.end(req && req.method === 'HEAD' ? undefined : buf);
  }

  sendHtml(req, res, status, html, extraHeaders) {
    const _o = this.publicOrigin(req), _h = this.publicHost(req);
    html = String(html).split('__SITE_ORIGIN__').join(_o).split('__SITE_HOST__').join(_h).split('__SITE_URL__').join(_o);
    let buf = Buffer.from(String(html), 'utf8');
    const headers = Object.assign({}, SECURITY_HEADERS, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': FORUM_CSP }, extraHeaders || {});
    if (buf.length >= 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      buf = zlib.gzipSync(buf, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    headers['Content-Length'] = buf.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  // 反向代理到本机 平台 Pascal 引擎（zsite_engine.exe），失败返回 false 由调用方兜底
  proxyEngine(req, res, pathname, search) {
    const port = Number(this.cfg.enginePort || process.env.ZSITE_ENGINE_PORT || 18090);
    const fullPath = pathname + (search || '');
    const tryOnce = (attempt) => new Promise((resolve) => {
      let settled = false;
      let wrote = false;
      const finish = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      const retryOrFail = () => {
        if (settled) return;
        if (wrote) { finish(false); return; }
        if (attempt < 2) {
          setTimeout(() => { tryOnce(attempt + 1).then(finish); }, 40 * (attempt + 1));
        } else {
          finish(false);
        }
      };
      let pr;
      try {
        pr = http.request({
          host: '127.0.0.1',
          port,
          path: fullPath,
          method: req.method,
          headers: { 'Accept': 'application/json', 'Accept-Encoding': 'identity' },
          agent: false,
          timeout: 8000
        }, (up) => {
          const chunks = [];
          up.on('data', (c) => chunks.push(c));
          up.on('end', () => {
            if (settled) return;
            if (!up.complete) { retryOrFail(); return; }
            const buf = Buffer.concat(chunks);
            const headers = {
              'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8',
              'Content-Length': buf.length,
              'Cache-Control': 'no-cache'
            };
            if (up.headers['x-zsite-engine']) headers['X-Zsite-Engine'] = up.headers['x-zsite-engine'];
            try {
              res.writeHead(up.statusCode || 502, headers);
              res.end(req.method === 'HEAD' ? undefined : buf);
              wrote = true;
              finish(true);
            } catch (e) {
              finish(false);
            }
          });
          up.on('aborted', retryOrFail);
          up.on('error', retryOrFail);
        });
      } catch (e) {
        finish(false);
        return;
      }
      pr.on('timeout', () => { pr.destroy(new Error('engine timeout')); });
      pr.on('error', retryOrFail);
      pr.end();
    });
    return tryOnce(0);
  }

  // ---------- 用户推送 / 投稿（星栈开发平台 数据中台入口） ----------
  async handleSubmissionsApi(req, res, url, pathname, method) {
    const sub = pathname.slice('/api/zstudio/submissions'.length).replace(/\/+$/, '') || '';
    const origin = this.publicOrigin(req) || 'https://example.com';
    if (method === 'GET' || method === 'HEAD') {
      if (sub === '' || sub === '.json') {
        const data = this.submissions.list({
          limit: url.searchParams.get('limit') || 20,
          offset: url.searchParams.get('offset') || 0,
          l1: url.searchParams.get('l1') || '',
          l2: url.searchParams.get('l2') || '',
          l3: url.searchParams.get('l3') || '',
          status: 'published'
        });
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, {
          ok: true,
          total: data.total,
          limit: data.limit,
          offset: data.offset,
          items: data.items.map((s) => this.submissions.publicView(s)),
          stats: this.submissions.stats()
        });
      }
      if (sub === '/stats') {
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, { ok: true, stats: this.submissions.stats() });
      }
      if (sub === '/mine') {
        const auth = this.authContext(req);
        if (!auth || !auth.user) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
        const data = this.submissions.list({ limit: url.searchParams.get('limit') || 20, offset: url.searchParams.get('offset') || 0, authorId: auth.user.id, status: 'all' });
        res.setHeader('Cache-Control', 'no-store');
        return this.sendJson(res, req, 200, {
          ok: true, total: data.total, limit: data.limit, offset: data.offset,
          items: data.items.map((s) => this.submissions.publicView(s))
        });
      }
      const fm = /^\/([A-Za-z0-9_-]{4,80})\/files\/([A-Za-z0-9_-]{2,48})$/.exec(sub);
      if (fm) {
        const s = this.submissions.get(fm[1]);
        if (!s) return this.sendJson(res, req, 404, { ok: false, error: 'submission_not_found' });
        const published = (s.status || 'published') === 'published';
        if (!published) {
          const auth = this.authContext(req);
          const owner = !!(auth && auth.user && s.author && Number(auth.user.id) === Number(s.author.id));
          const admin = !!(auth && auth.user && auth.user.role === 'admin');
          if (!owner && !admin) return this.sendJson(res, req, 404, { ok: false, error: 'submission_not_found' });
        }
        const got = this.submissions.getFile(s, fm[2]);
        if (!got || !got.ok) return this.sendJson(res, req, 404, { ok: false, error: 'file_not_found' });
        const fname = String(got.file.name || 'file').replace(/[\r\n"\\]/g, '_');
        res.writeHead(200, Object.assign({}, SECURITY_HEADERS, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': got.buf.length,
          'Content-Disposition': 'attachment; filename="' + fname.replace(/[^\x20-\x7e]/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(fname),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        }));
        return res.end(got.buf);
      }
      const m = /^\/([A-Za-z0-9_-]{4,80})$/.exec(sub);
      if (m) {
        const s = this.submissions.get(m[1]);
        if (!s || (s.status || 'published') !== 'published') return this.sendJson(res, req, 404, { ok: false, error: 'submission_not_found' });
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, { ok: true, item: this.submissions.publicView(s) });
      }
      return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
    }
    if (method === 'POST' && (sub === '' || sub === '/')) {
      const auth = this.authContext(req);
      if (!auth || !auth.user) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      if (!this.sameOrigin(req)) return this.sendJson(res, req, 403, { ok: false, error: 'bad_origin' });
      if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) {
        return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
      }
      const subGate = this.submissionGate(auth.user);
      if (subGate) return this.sendJson(res, req, 403, { ok: false, error: subGate, code: 'login_required' });
      const agreementGate = this.pushAgreementGate(auth.user);
      if (agreementGate) return this.sendJson(res, req, 403, agreementGate);
      if (!this.checkRate('zsub:min:' + auth.user.id, 6, 600000)) {
        return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited', message: '投稿太频繁，请稍后再试。' });
      }
      if (!this.checkRate('zsub:day:' + auth.user.id, 30, 86400000)) {
        return this.sendJson(res, req, 429, { ok: false, error: 'daily_limit', message: '今日投稿已达上限（30 条）。' });
      }
      let raw;
      try {
        raw = await readBody(req, 48 * 1024 * 1024);
      } catch (e) {
        if (e && e.code === 'TOO_LARGE') return this.sendJson(res, req, 413, { ok: false, error: 'payload_too_large' });
        return this.sendJson(res, req, 400, { ok: false, error: 'bad_request' });
      }
      let payload;
      try { payload = JSON.parse(raw || '{}'); } catch (e) { return this.sendJson(res, req, 400, { ok: false, error: 'bad_json' }); }
      let created;
      try {
        created = this.submissions.create(auth.user, payload);
      } catch (e) {
        const code = String((e && e.code) || 'create_failed');
        const status = /too_large|payload_too_large/i.test(code) ? 413 : 400;
        return this.sendJson(res, req, status, { ok: false, error: code, index: e && e.index });
      }
      // 先审后发：投稿创建后进入 pending（待 平台 COO 审核），审核通过后才写入站内动态、RSS 与搜索引擎
      const view = this.submissions.publicView(created);
      return this.sendJson(res, req, 201, {
        ok: true,
        pending_review: true,
        message: '已提交，进入等待审核。审核由 AI 团队负责运营，平台 COO 每小时定时审核一次；你无需在页面等待，可以先去做自己的事，审核结果会通过站内消息通知你。审核通过后才会展示在站点、站内动态与 RSS 上。',
        submission: view,
        classification: {
          l1: view.l1, l2: view.l2, l3: view.l3,
          l1_name: view.l1_name, l1_name_en: view.l1_name_en,
          l2_name: view.l2_name, l2_name_en: view.l2_name_en,
          l3_name: view.l3_name, l3_name_en: view.l3_name_en,
          conf: view.conf, signals: view.signals, keywords: view.keywords,
          user_selected: view.user_selected, auto: view.auto
        },
        zstudio: { pending_review: true }
      });
    }
    if ((method === 'PUT' || method === 'PATCH') && /^\/[A-Za-z0-9_-]{4,80}$/.test(sub)) {
      const id = sub.slice(1);
      const auth = this.authContext(req);
      if (!auth || !auth.user) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      if (!this.sameOrigin(req)) return this.sendJson(res, req, 403, { ok: false, error: 'bad_origin' });
      if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) {
        return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
      }
      const subGate = this.submissionGate(auth.user);
      if (subGate) return this.sendJson(res, req, 403, { ok: false, error: subGate, code: 'login_required' });
      const agreementGate = this.pushAgreementGate(auth.user);
      if (agreementGate) return this.sendJson(res, req, 403, agreementGate);
      if (!this.checkRate('zsub:edit:' + auth.user.id, 40, 600000)) {
        return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited', message: '修改太频繁，请稍后再试。' });
      }
      let raw;
      try { raw = await readBody(req, 48 * 1024 * 1024); } catch (e) {
        if (e && e.code === 'TOO_LARGE') return this.sendJson(res, req, 413, { ok: false, error: 'payload_too_large' });
        return this.sendJson(res, req, 400, { ok: false, error: 'bad_request' });
      }
      let payload;
      try { payload = JSON.parse(raw || '{}'); } catch (e) { return this.sendJson(res, req, 400, { ok: false, error: 'bad_json' }); }
      let updated;
      try {
        updated = this.submissions.update(id, auth.user, payload);
      } catch (e) {
        const code = String((e && e.code) || 'update_failed');
        const status = code === 'submission_not_found' ? 404 : (code === 'forbidden' ? 403 : (/too_large|payload_too_large/i.test(code) ? 413 : 400));
        return this.sendJson(res, req, status, { ok: false, error: code, index: e && e.index });
      }
      let pendingReview = false;
      let distribution = null;
      if (auth.user.role !== 'admin') {
        const rr = this.submissions.setReview(id, 'pending', { by: 'author-edit', note: '作者修改后重新进入待审核' });
        if (rr.ok) updated = rr.submission;
        pendingReview = true;
        try { this.contentHub.removeSubmission(id); } catch (e) { /* archive is best effort */ }
        this.refreshFeeds();
      } else {
        try { this.contentHub.updateSubmission(updated); } catch (e) { /* archive is best effort */ }
        this.refreshFeeds();
        try {
          const r = this.searchSubmitter.submitSubmission(updated, origin);
          distribution = { queued: r.queued ? r.queued.queued : 0, sitemap: r.sitemap || null, urls: (r.urls || []).length };
        } catch (e) { distribution = { error: String(e && e.message || e) }; }
      }
      const view = this.submissions.publicView(updated);
      return this.sendJson(res, req, 200, {
        ok: true,
        pending_review: pendingReview,
        message: pendingReview ? '修改已保存，重新进入待审核；平台 COO 审核通过后会更新展示。' : '修改已保存并同步。',
        submission: view,
        classification: {
          l1: view.l1, l2: view.l2, l3: view.l3,
          l1_name: view.l1_name, l1_name_en: view.l1_name_en,
          l2_name: view.l2_name, l2_name_en: view.l2_name_en,
          l3_name: view.l3_name, l3_name_en: view.l3_name_en,
          conf: view.conf, signals: view.signals, keywords: view.keywords,
          user_selected: view.user_selected, auto: view.auto
        },
        zstudio: { pending_review: pendingReview },
        distribution
      });
    }
    if (method === 'DELETE' && /^\/[A-Za-z0-9_-]{4,80}$/.test(sub)) {
      const id = sub.slice(1);
      const auth = this.authContext(req);
      if (!auth || !auth.user) return this.sendJson(res, req, 401, { ok: false, error: 'login_required' });
      if (!this.sameOrigin(req)) return this.sendJson(res, req, 403, { ok: false, error: 'bad_origin' });
      if (auth.via === 'session' && !this.verifyCsrf(req, auth.session, String(req.headers['x-csrf-token'] || ''))) {
        return this.sendJson(res, req, 403, { ok: false, error: 'bad_csrf' });
      }
      if (!this.checkRate('zsub:del:' + auth.user.id, 20, 600000)) {
        return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited', message: '删除太频繁，请稍后再试。' });
      }
      let result;
      try { result = this.submissions.remove(id, auth.user); } catch (e) { result = { ok: false, error: 'delete_failed' }; }
      if (!result.ok) {
        const status = result.error === 'submission_not_found' ? 404 : (result.error === 'forbidden' ? 403 : 400);
        return this.sendJson(res, req, status, { ok: false, error: result.error || 'delete_failed' });
      }
      try { this.contentHub.removeSubmission(id); } catch (e) { /* archive is best effort */ }
      this.refreshFeeds();
      let distribution = null;
      try { distribution = this.searchSubmitter.removeSubmission(result.submission, origin); } catch (e) { distribution = { error: String(e && e.message || e) }; }
      return this.sendJson(res, req, 200, { ok: true, deleted: id, distribution });
    }
    return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
  }

  // ---------- 入口 ----------
  async handle(req, res) {
    try {
      this.store.maybeReload();
      req.cookies = parseCookies(req.headers.cookie);
      let url;
      try {
        url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
      } catch (e) {
        return this.sendText(res, req, 400, 'Bad Request');
      }
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch (e) {
        return this.sendText(res, req, 400, 'Bad Request');
      }
      const method0 = req.method.toUpperCase();
      // ---------- 全站访问保护：轻量真人校验 + 分级限流（防脚本抓取/高频轰炸，真人正常点击不误伤） ----------
      if (shouldCountClick(method0, pathname)) {
        const guardIp = normalizeIp(req);
        const human = this.humanGuard.verifyToken(req.cookies && req.cookies.zf_hp, req.headers['user-agent'] || '');
        const verdict = this.clickGuard.hit({ ip: guardIp, humanId: human ? human.id : '' });
        if (!verdict.allowed) return this.sendClickProtect(req, res, verdict);
        // 网站自身的 3xx 跳转（登录后跳转、补斜杠、HTTPS 跳转）不消耗点击额度
        res.once('finish', () => {
          try {
            if (res.statusCode >= 300 && res.statusCode < 400) this.clickGuard.refund(verdict);
          } catch (e) { /* ignore */ }
        });
      }
      if (pathname === '/forum') {
        return this.redirect(res, '/forum/' + url.search, 301);
      }
      // 常见入口与站点图标的短路径，避免 404 与重复请求
      if (pathname === '/favicon.ico') return this.redirect(res, '/assets/favicon.svg', 302);
      if (pathname === '/contact') return this.redirect(res, '/contact.html', 301);
      if (pathname === '/login') return this.redirect(res, '/forum/login', 302);
      if (pathname === '/register') return this.redirect(res, '/forum/register', 302);
      // ---------- 平台引擎反向代理（推荐 / 搜索 / 站点动态数据） ----------
      if ((method0 === 'GET' || method0 === 'HEAD') && (pathname === '/feed.xml' || pathname === '/atom.xml' || pathname === '/rss.xml' || pathname === '/feed.json')) {
        return this.feeds.serve(req, res, pathname, this.publicOrigin(req));
      }
      if (pathname.indexOf('/api/zstudio/submissions') === 0) {
        return await this.handleSubmissionsApi(req, res, url, pathname, method0);
      }
      if (pathname.indexOf('/api/share/') === 0) {
        return await this.handleShareApi(req, res, pathname, method0);
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/social/online') {
        res.setHeader('Cache-Control', 'no-store');
        return this.sendJson(res, req, 200, { ok: true, online: this.socialOnlineStats(), updated_at: new Date().toISOString() });
      }
      if (pathname.indexOf('/api/human/') === 0) {
        return await this.handleHumanApi(req, res, url, pathname, method0);
      }
      if (pathname.indexOf('/api/auth/') === 0) {
        return await this.handleAuthApi(req, res, url, pathname, method0);
      }
      if (pathname.indexOf('/api/im/') === 0) {
        return await this.handleImApi(req, res, url, pathname, method0);
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/site/announcements.json') {
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, { ok: true, items: this.activeAnnouncements() });
      }
      if (pathname === '/api/visitor/me' || pathname === '/api/visitor/event' || pathname === '/api/visitor/persona' || pathname === '/api/visitor/reset') {
        return await this.handleVisitorApi(req, res, pathname, method0);
      }
      if (pathname === '/api/contact' && method0 === 'POST') {
        return await this.handleContactApi(req, res);
      }
      if (pathname === '/admin' || pathname.indexOf('/admin/') === 0) {
        return await this.admin.handle(req, res, url, pathname);
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname.indexOf('/api/discover/') === 0) {
        return this.handleDiscoverApi(req, res, url, pathname);
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/zstudio/status') {
        res.setHeader('Cache-Control', 'no-cache');
        const st = this.zstudioData.statusPayload();
        let dist = null;
        try { dist = this.searchSubmitter ? this.searchSubmitter.status() : null; } catch (e) { dist = null; }
        return this.sendJson(res, req, 200, Object.assign({ generated_at: new Date().toISOString(), distribution: dist }, st));
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/zstudio/bootstrap.json') {
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, this.zstudioData.buildBootstrap());
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/site/content.json') {
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, this.siteData.getContent());
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && pathname === '/api/recommend') {
        try {
          const vid = req.cookies && req.cookies[VISITOR_COOKIE];
          const v = vid ? this.visitors.get(vid) : null;
          if (v) {
            const p = url.searchParams.get('profile');
            if (!p || p === 'auto' || p === 'visitor') {
              url.searchParams.set('profile', this.visitors.effectivePersona(v));
              url.searchParams.set('profile_source', this.visitors.isAuto(v) ? 'auto' : 'explicit');
            }
          }
        } catch (e) { /* ignore */ }
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && (pathname === '/api/site/live.json' || pathname === '/api/site/community.json')) {
        // Round3: serve live bundle from Node so the aggregated `feed` (same repo + Beijing day) is present.
        res.setHeader('Cache-Control', 'no-cache');
        return this.sendJson(res, req, 200, this.siteData.getLive());
      }
      if ((method0 === 'GET' || method0 === 'HEAD') && (pathname === '/api/recommend' || pathname === '/api/search' || pathname === '/api/personas' || pathname.indexOf('/api/site/') === 0)) {
        const proxied = await this.proxyEngine(req, res, pathname, url.search);
        if (proxied) return;
        if (pathname.indexOf('/api/site/') === 0) {
          const b = this.siteData.getBundle();
          const map = {
            '/api/site/data': b,
            '/api/site/meta.json': b.meta,
            '/api/site/projects.json': b.projects,
            '/api/site/updates.json': b.updates,
            '/api/site/live.json': b.live,
            '/api/site/community.json': b.live
          };
          if (map[pathname]) {
            res.setHeader('Cache-Control', 'no-cache');
            return this.sendJson(res, req, 200, map[pathname]);
          }
          return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
        }
        return this.sendJson(res, req, 502, { ok: false, error: 'zsite_engine_unavailable' });
      }
      if (pathname === '/forum/' || pathname.indexOf('/forum/') === 0) {
        if ((method0 === 'GET' || method0 === 'HEAD') && this.isForumDocumentPath(pathname)) {
          this.trackVisitorPage(req, res, pathname, method0 === 'GET');
        }
        return await this.handleForum(req, res, url, pathname);
      }
      return this.serveStatic(req, res, pathname);
    } catch (err) {
      console.error('[web] unhandled error:', err && err.stack ? err.stack : err);
      try {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 Internal Server Error');
      } catch (e) { /* ignore */ }
    }
  }

  // ---------- 内容图谱与发现 API（三级分类 / NLP 搜索 / 推荐 / 动态归档） ----------
  handleDiscoverApi(req, res, url, pathname) {
    const sp = url.searchParams;
    const get = (k) => sp.get(k) || '';
    const hub = this.contentHub;
    res.setHeader('Cache-Control', 'no-cache');
    let profile = get('profile');
    try {
      if (!profile || profile === 'auto' || profile === 'visitor') {
        const vid = req.cookies && req.cookies[VISITOR_COOKIE];
        const v = vid ? this.visitors.get(vid) : null;
        if (v) profile = this.visitors.effectivePersona(v);
      }
    } catch (e) { /* ignore */ }
    try {
      switch (pathname) {
        case '/api/discover/taxonomy':
          return this.sendJson(res, req, 200, hub.taxonomyPayload());
        case '/api/discover/graph':
          return this.sendJson(res, req, 200, hub.graph());
        case '/api/discover/catalog': {
          // v2 开源项目分类目录：领域 → 分支 → 项目（含 Demo / 应用），实时读取注册表并按规则自动归类新项目
          const base = this.projectCatalog.build();
          const out = filterCatalog(base, { domain: get('domain') || get('l1'), branch: get('branch') || get('l2'), q: get('q') });
          return this.sendJson(res, req, 200, out);
        }
        case '/api/discover/catalog/project': {
          const key = String(get('key') || get('slug') || get('id') || '').trim().toLowerCase();
          const base = this.projectCatalog.build();
          const hit = (base.projects || []).find((p) => String(p.key).toLowerCase() === key || String(p.slug).toLowerCase() === key || (p.aliases || []).map((x) => String(x).toLowerCase()).indexOf(key) >= 0);
          const domainId = hit ? hit.domain : '';
          const strip = (d) => ({
            id: d.id, name: d.name, name_en: d.name_en, desc: d.desc, desc_en: d.desc_en,
            branches: (d.branches || []).map((b) => ({ id: b.id, cat: b.cat, name: b.name, name_en: b.name_en, desc: b.desc, desc_en: b.desc_en, project_keys: b.project_keys }))
          });
          const out = {
            ok: !!hit, project: hit || null,
            domains: (base.domains || []).map(strip).map((d) => Object.assign(d, { branches: d.branches.filter((b) => b.cat.split('/')[0] === d.id) })),
            taxonomy: base.taxonomy
          };
          return this.sendJson(res, req, hit ? 200 : 404, out);
        }
        case '/api/discover/feed': {
          const out = hub.getFeed({
            l1: get('l1'), l2: get('l2'), l3: get('l3'), kind: get('kind') || 'all',
            category: get('category'), categories: get('categories'),
            q: get('q'), limit: get('limit') || 40, offset: get('offset') || 0,
            dedupe: sp.has('dedupe') ? get('dedupe') : '1',
            include_dupes: get('include_dupes'), sort: get('sort') || 'time',
            source: get('source'), group_same_day: get('group_same_day'),
            project: get('project')
          });
          return this.sendJson(res, req, 200, out);
        }
        case '/api/discover/query': {
          const out = hub.query({
            l1: get('l1'), l2: get('l2'), l3: get('l3'), kind: get('kind') || 'all',
            category: get('category'), categories: get('categories'),
            q: get('q'), limit: get('limit') || 18, offset: get('offset') || 0,
            sort: get('sort') || '', diverse: sp.has('diverse') ? get('diverse') : '1',
            image_ratio: get('image_ratio')
          });
          return this.sendJson(res, req, 200, out);
        }
        case '/api/discover/search': {
          const out = hub.search({
            q: get('q'), kind: get('kind') || 'all', l1: get('l1'), l2: get('l2'), l3: get('l3'),
            category: get('category'), categories: get('categories'),
            limit: get('limit') || 24, offset: get('offset') || 0,
            diverse: sp.has('diverse') ? get('diverse') : '1'
          });
          // 站内通知公告（announcements.json）也纳入全站搜索，排在结果最前。
          const qRaw = String(get('q') || '').trim();
          if (qRaw) {
            const ql = qRaw.toLowerCase();
            const kindParam = String(get('kind') || 'all');
            const kinds = kindParam === 'all' ? null : kindParam.split(',').map((x) => x.trim());
            const allowAnn = !kinds || kinds.indexOf('announcement') >= 0 || kinds.indexOf('update') >= 0 || kinds.indexOf('live') >= 0;
            if (allowAnn) {
              const anns = this.loadAnnouncementItems().filter((it) => {
                const hay = [it.text, it.text_en, it.link_label, it.link_label_en, it.href, it.id].join(' ').toLowerCase();
                return ql.split(/\s+/).filter(Boolean).some((t) => hay.indexOf(t) >= 0);
              }).map((it) => ({
                id: 'announcement:' + (it.id || (it.createdAt || '')),
                kind: 'announcement', ref: it.id || '', title: it.text || '', title_en: it.text_en || it.text || '',
                summary: it.link_label || '', summary_en: it.link_label_en || it.link_label || '',
                url: it.href || '/updates.html', link: it.href || '/updates.html', image: '',
                date: it.createdAt || '', importance: 0.95, source: 'announcement', source_type: 'announcement',
                tag: '通知公告', tag_en: 'Notice', badges: ['通知公告'], keywords: ['通知公告', '公告'],
                l1: 'platform', l2: 'platform-site', l3: 'site-updates'
              }));
              if (anns.length) {
                const offset = Math.max(0, Number(get('offset') || 0) || 0);
                const merged = (offset === 0 ? anns : []).concat(out.items || []);
                out.items = merged.slice(0, out.limit || 24);
                out.total = (out.total || 0) + anns.length;
                out.count = out.items.length;
                out.hasMore = (offset + out.items.length) < out.total;
              }
            }
          }
          return this.sendJson(res, req, 200, out);
        }
        case '/api/discover/recommend': {
          const out = hub.recommend({
            kind: get('kind') || 'all', limit: get('limit') || 12, q: get('q'),
            category: get('category'), categories: get('categories'),
            domain: get('domain'), l1: get('l1'), l2: get('l2'), l3: get('l3'),
            profile: profile || 'explorer', exclude: get('exclude'), context: get('context')
          });
          if (profile) { out.profile_source = (get('profile') && get('profile') !== 'auto' && get('profile') !== 'visitor') ? 'explicit' : 'auto'; }
          return this.sendJson(res, req, 200, out);
        }
        case '/api/discover/topic': {
          const out = hub.topic({
            path: get('path'), l1: get('l1'), l2: get('l2'), l3: get('l3'),
            kind: get('kind') || 'all', limit: get('limit') || 18, sort: get('sort') || 'important',
            profile: profile || 'explorer'
          });
          return this.sendJson(res, req, out.ok === false ? 404 : 200, out);
        }
        case '/api/discover/classify': {
          const title = get('title') || get('q');
          const text = get('text') || title;
          const cls = hub.tax.classify({
            title, text, kind: get('kind') || '', domain: get('domain') || '',
            repo: get('repo') || '', caps: get('caps') ? get('caps').split(',') : [], capPath: hub._capPath
          });
          return this.sendJson(res, req, 200, Object.assign({ ok: true }, hub.tax.enrich(cls)));
        }
        case '/api/discover/status': {
          const st = this.autopilot.status();
          const items = hub.allItems();
          const byKind = {};
          for (const it of items) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
          st.index = { base_total: (hub.ensureIndex().items || []).length, total: items.length, counts: byKind };
          const cat = this.projectCatalog.build();
          st.catalog = cat.counts;
          // S2：显式分项口径（catalog canonical 去重后），不再只给一个模糊 projects 数。
          st.registry_entries = st.registry_entries != null ? st.registry_entries : Object.keys(this.autopilot.registry().projects || {}).length;
          st.canonical_catalog = cat.counts.projects;
          st.site_pages = cat.counts.with_site_page;
          st.inventory_only = cat.counts.inventory_only;
          st.canonical = { projects: cat.counts.projects, with_site_page: cat.counts.with_site_page, inventory_only: cat.counts.inventory_only };
          st.archive_total = hub._ensureArchive().size;
          st.profile = profile || 'explorer';
          return this.sendJson(res, req, 200, st);
        }
        case '/api/discover/project': {
          const rawId = get('id') || get('slug') || get('q');
          const cat = this.projectCatalog.build();
          const hit = resolveCatalogProject(cat, rawId);
          if (hit) {
            const out = this.autopilot.project(hit.slug);
            if (out.ok) {
              out.catalog = { key: hit.key, slug: hit.slug, aliases: hit.aliases || [], has_page: !!hit.has_page, source: hit.source || '', domain: hit.domain || '', branch: hit.branch || '', categories: hit.categories || [], title: hit.title || '', domain_name: (((cat.domains || []).find((d) => d.id === hit.domain) || {}).name || ''), domain_name_en: (((cat.domains || []).find((d) => d.id === hit.domain) || {}).name_en || ''), branch_name: (((((cat.domains || []).find((d) => d.id === hit.domain) || {}).branches || []).find((b) => b.id === hit.branch) || {}).name || ''), branch_name_en: (((((cat.domains || []).find((d) => d.id === hit.domain) || {}).branches || []).find((b) => b.id === hit.branch) || {}).name_en || '') };
              if (out.project) out.project.aliases = hit.aliases || out.project.aliases || [];
              return this.sendJson(res, req, 200, out);
            }
            // inventory-only / 注册表缺失：用 catalog 条目兜底返回，不丢外链项目
            return this.sendJson(res, req, 200, {
              ok: true, engine: 'project-catalog',
              project: {
                id: hit.slug, slug: hit.slug, title: hit.title, title_en: hit.title_en || hit.title,
                product: hit.product, summary: hit.summary, summary_en: hit.summary_en,
                repo: hit.repo || '', gitee: hit.gitee || '', site: hit.site || '',
                version: hit.version || '', license: hit.license || '', platform: hit.platform || '',
                image: hit.image || '', aliases: hit.aliases || [], has_page: !!hit.has_page,
                l1: hit.domain, l2: hit.branch, l3: hit.key, path: (hit.categories || []).join('|'),
                stats: hit.stats || {}, url: hit.detail_url
              },
              related: cat.projects.filter((x) => x.key !== hit.key && x.domain === hit.domain).slice(0, 6).map((x) => ({ slug: x.slug, title: x.title, title_en: x.title_en, summary: x.summary, image: x.image || '', l1: x.domain, l2: x.branch, l3: x.key, stats: x.stats, url: x.detail_url })),
              catalog: { key: hit.key, slug: hit.slug, aliases: hit.aliases || [], has_page: !!hit.has_page, source: hit.source || '', domain: hit.domain || '', branch: hit.branch || '', categories: hit.categories || [], title: hit.title || '', domain_name: (((cat.domains || []).find((d) => d.id === hit.domain) || {}).name || ''), domain_name_en: (((cat.domains || []).find((d) => d.id === hit.domain) || {}).name_en || ''), branch_name: (((((cat.domains || []).find((d) => d.id === hit.domain) || {}).branches || []).find((b) => b.id === hit.branch) || {}).name || ''), branch_name_en: (((((cat.domains || []).find((d) => d.id === hit.domain) || {}).branches || []).find((b) => b.id === hit.branch) || {}).name_en || '') }
            });
          }
          const out = this.autopilot.project(rawId);
          return this.sendJson(res, req, out.ok ? 200 : 404, out);
        }
        case '/api/discover/projects': {
          // S2：以 catalog canonical 为准投影（同 repo 已按 catalog 分组合并），不再把注册表重复条目逐条返回。
          const cat = this.projectCatalog.build();
          let items = cat.projects.map((p) => ({
            slug: p.slug, id: p.slug, title: p.title, title_en: p.title_en || p.title,
            summary: p.summary || '', summary_en: p.summary_en || '',
            product: p.product || '', version: p.version || '',
            repo: p.repo || '', gitee: p.gitee || '',
            image: p.image || '',
            l1: p.domain || '', l2: p.branch || '', l3: p.key, path: (p.categories || []).join('|'),
            manual: !!p.manual, source: p.source || 'catalog',
            aliases: p.aliases || [], has_page: !!p.has_page,
            stats: p.stats || { packages: 0, demos: 0, dependencies: 0, images: 0, channels: 0 },
            updated_at: p.updated_at || '', pushed_at: p.pushed_at || '',
            url: p.detail_url
          }));
          const q = get('q');
          if (q) {
            const ql = q.toLowerCase();
            items = items.filter((x) => (x.title + ' ' + x.title_en + ' ' + x.summary + ' ' + x.product + ' ' + x.slug + ' ' + (x.aliases || []).join(' ')).toLowerCase().indexOf(ql) >= 0);
          }
          const l1 = get('l1') || get('domain');
          if (l1) items = items.filter((x) => x.l1 === l1);
          if (get('manual') === '1') items = items.filter((x) => x.manual);
          const sort = String(get('sort') || 'updated');
          if (sort === 'name') items.sort((a, b) => String(a.title).localeCompare(String(b.title)));
          else if (sort === 'demos') items.sort((a, b) => ((b.stats.demos || 0) - (a.stats.demos || 0)));
          else if (sort === 'downloads') items.sort((a, b) => ((b.stats.packages || 0) + (b.stats.channels || 0) - ((a.stats.packages || 0) + (a.stats.channels || 0))));
          else items.sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0));
          const limit = Math.min(200, Math.max(1, parseInt(get('limit') || 12, 10) || 12));
          const total = items.length;
          return this.sendJson(res, req, 200, {
            ok: true, engine: 'project-catalog', total, count: Math.min(limit, total),
            items: items.slice(0, limit),
            registry_entries: Object.keys(this.autopilot.registry().projects || {}).length,
            canonical_catalog: cat.counts.projects,
            site_pages: cat.counts.with_site_page,
            inventory_only: cat.counts.inventory_only,
            updated: cat.generated_at
          });
        }
        default:
          return this.sendJson(res, req, 404, { ok: false, error: 'unknown_discover_endpoint' });
      }
    } catch (e) {
      return this.sendJson(res, req, 500, { ok: false, error: 'discover_error', message: String(e && e.message || e) });
    }
  }

  sendForumError(req, res, ctx, code, title, message) {
    this.sendHtml(req, res, code, views.errorPage(ctx, { code, title, message }));
  }

  async handleForum(req, res, url, pathname) {
    const method = req.method.toUpperCase();
    const sub = pathname.slice('/forum'.length) || '/';
    const isGet = method === 'GET' || method === 'HEAD';

    // 论坛自身静态资源
    if (sub === '/assets/forum.css' || sub === '/assets/forum.js') {
      return this.serveAppAsset(req, res, sub.slice('/assets/'.length));
    }

    // 星栈开发平台 网站侧动态运行数据：数据集 / 下载规则 / 演示截图上传（X-Ops-Token 鉴权）
    if (sub === '/api/ops/zstudio') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 96 * 1024 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || 'status').trim().toLowerCase();
        if (action === 'status') return this.sendJson(res, req, 200, Object.assign({ action }, this.zstudioData.statusPayload()));
        if (action === 'dataset') {
          const r = this.zstudioData.saveDataset(payload.dataset || payload);
          return this.sendJson(res, req, 200, Object.assign({ ok: true, action }, r));
        }
        if (action === 'rules') {
          const r = this.zstudioData.saveRules(payload.rules || payload);
          return this.sendJson(res, req, 200, Object.assign({ ok: true, action }, r));
        }
        if (action === 'image') {
          const r = this.zstudioData.saveImage(payload);
          return this.sendJson(res, req, 200, Object.assign({ ok: true, action }, r));
        }
        if (action === 'image_batch') {
          const r = this.zstudioData.saveImages(payload.images || []);
          return this.sendJson(res, req, 200, Object.assign({ ok: true, action }, r));
        }
        throw new Error('unknown zstudio action');
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 社区身份与 QQ 群人物画像绑定（运维端 画像工具用 X-Ops-Token 鉴权）
    if (sub === '/api/ops/persona') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 256 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || 'lookup').trim().toLowerCase();
        if (action === 'accounts') {
          return this.sendJson(res, req, 200, { ok: true, accounts: this.store.listIdentityAccounts() });
        }
        if (action === 'lookup') {
          const user = this.store.getUserByQq(String(payload.qq || '').trim());
          if (!user) return this.sendJson(res, req, 404, { ok: false, error: 'no_account' });
          return this.sendJson(res, req, 200, {
            ok: true,
            account: { id: user.id, username: user.username, displayName: user.displayName || user.username, qq: user.qq, wechat: user.wechat || '' },
            identity: this.store.identitySummary(user),
            personaProfile: this.store.publicPersona(user)
          });
        }
        if (action === 'bind') {
          const r = this.store.bindPersonaByQq(payload.qq, payload.profile || payload.persona || payload);
          if (!r.ok) return this.sendJson(res, req, r.code === 'no_account' ? 404 : 400, { ok: false, error: r.error, code: r.code || 'bad_request' });
          return this.sendJson(res, req, 200, {
            ok: true,
            account: { id: r.user.id, username: r.user.username, displayName: r.user.displayName || r.user.username },
            identity: this.store.identitySummary(r.user),
            personaProfile: r.persona
          });
        }
        return this.sendJson(res, req, 400, { ok: false, error: 'unknown_persona_action' });
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 全站公告：list / set / add / remove（X-Ops-Token 鉴权）
    if (sub === '/api/ops/announcement') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 256 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const r = this.handleOpsAnnouncement(req, res, payload);
        return this.sendJson(res, req, r.ok ? 200 : 400, r);
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 运营数据推送（运维端 zops 用 X-Ops-Token 鉴权；JSON 请求体，不走表单 CSRF）
    if (sub === '/api/ops/data') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 2 * 1024 * 1024);
        const payload = JSON.parse(raw);
        const r = this.siteData.saveBundle(payload);
        return this.sendJson(res, req, 200, Object.assign({ ok: true }, r));
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 自动内容中台：初始化现有项目/Demo/依赖/图库数据（X-Ops-Token 鉴权）
    if (sub === '/api/ops/init') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 2 * 1024 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const r = this.autopilot.initialize({ trigger: payload.trigger || 'ops-init' });
        return this.sendJson(res, req, 200, { ok: true, initialized: true, initializedAt: r.registry.initializedAt, stats: r.stats, lastInit: r.lastInit, duration_ms: r.duration_ms });
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 自动内容中台：上传图片 / 项目包 / Demo 可执行文件（X-Ops-Token 鉴权；最大 96MB JSON）
    if (sub === '/api/ops/asset') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 96 * 1024 * 1024);
        const payload = JSON.parse(raw);
        const r = this.autopilot.saveAsset(payload, { trigger: 'zops-asset' });
        return this.sendJson(res, req, 200, r);
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 运营推送：消息 / 社区动态 / 项目更新 / 图片 / 项目资产包 bundle（X-Ops-Token 鉴权；最大 24MB JSON）
    if (sub === '/api/ops/push') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 24 * 1024 * 1024);
        const payload = JSON.parse(raw);
        const ptype = String((payload && (payload.type || payload.kind)) || '').toLowerCase();
        let r;
        if (BUNDLE_TYPES.indexOf(ptype) >= 0) {
          r = this.autopilot.ingestBundle(payload, { trigger: 'zops-bundle', feed: payload.feed !== false });
        } else {
          r = this.siteData.push(payload, this.cfg.webRoot);
        }
        return this.sendJson(res, req, 200, Object.assign({ ok: true }, r));
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 全站动态内容：页面覆盖 / 能力目录 / 行业方案 / 项目 / 图库推荐池 / 论坛发帖
    if (sub === '/api/ops/content') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 8 * 1024 * 1024);
        const payload = JSON.parse(raw);
        const action = String(payload.action || '').trim().toLowerCase();
        if (action === 'forum.thread' || action === 'forum.reply') {
          const admin = (this.store.data.users || []).find((u) => u && u.role === 'admin');
          if (!admin) throw new Error('admin user not found');
          const joinBody = (zh, en) => {
            const a = String(zh == null ? '' : zh).trim();
            const b = String(en == null ? '' : en).trim();
            if (a && b && a !== b) return a + '\n\n---\n\n' + b;
            return a || b;
          };
          if (action === 'forum.thread') {
            const tz = String(payload.title || '').trim();
            const te = String(payload.title_en || '').trim();
            let title = tz || te;
            if (tz && te && tz !== te && (tz + ' | ' + te).length <= 80) title = tz + ' | ' + te;
            const body = joinBody(payload.body || payload.text || '', payload.body_en || payload.text_en || '');
            const r = this.store.createThread({ board: payload.board || 'announce', title, body, authorId: admin.id });
            if (!r.ok) throw new Error(r.error || 'create thread failed');
            return this.sendJson(res, req, 200, { ok: true, action, thread_id: r.thread.id, post_id: r.post.id, title: r.thread.title, url: '/forum/t/' + r.thread.id, board: r.thread.board });
          }
          const threadId = parseInt(payload.thread_id || payload.threadId || 0, 10);
          const body = joinBody(payload.body || payload.text || '', payload.body_en || payload.text_en || '');
          const r = this.store.addReply({ threadId, authorId: admin.id, body });
          if (!r.ok) throw new Error(r.error || 'reply failed');
          return this.sendJson(res, req, 200, { ok: true, action, thread_id: threadId, post_id: r.post.id, url: '/forum/t/' + threadId + '#p-' + r.post.id });
        }
        const r = this.siteData.contentAction(payload, this.cfg.webRoot);
        return this.sendJson(res, req, 200, Object.assign({ ok: true }, r));
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 运营邀请码管理：论坛注册邀请码（生成 / 列表 / 吊销，X-Ops-Token 鉴权）
    if (sub === '/api/ops/invites') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 64 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || '').trim().toLowerCase();
        const view = (i) => ({
          code: i.code, status: this.store.inviteStatus(i), uses: i.uses, maxUses: i.maxUses,
          note: i.note || '', createdAt: i.createdAt, createdBy: i.createdBy || '',
          expiresAt: i.expiresAt || null, revoked: !!i.revoked
        });
        if (action === 'invite.create') {
          const admin = (this.store.data.users || []).find((u) => u && u.role === 'admin');
          const list = this.store.createInvites({
            count: payload.count != null ? payload.count : 1,
            maxUses: payload.maxUses != null ? payload.maxUses : (payload.uses != null ? payload.uses : 1),
            expiresDays: payload.expiresDays != null ? payload.expiresDays : (payload.days != null ? payload.days : 30),
            note: payload.note || '',
            createdBy: payload.createdBy || (admin ? admin.username : 'ops')
          });
          return this.sendJson(res, req, 200, { ok: true, action, count: list.length, invites: list.map(view) });
        }
        if (action === 'invite.list') {
          const list = this.store.listInvites().map(view);
          return this.sendJson(res, req, 200, { ok: true, action, active: list.filter((x) => x.status === 'active').length, total: list.length, invites: list });
        }
        if (action === 'invite.revoke') {
          const code = String(payload.code || '').trim();
          if (!code) throw new Error('code required');
          const r = this.store.revokeInvite(code);
          if (!r.ok) throw new Error(r.error || 'revoke failed');
          return this.sendJson(res, req, 200, { ok: true, action, code: this.store.normalizeInviteCode(code) });
        }
        throw new Error('unknown invite action');
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 平台 COO 推送内容审核（X-Ops-Token 鉴权，先审后发）
    if (sub === '/api/ops/review') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 64 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || 'list').trim().toLowerCase();
        return await this.handleOpsReview(req, res, action, payload);
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 平台 COO 作者推送权限审核与站内通知（X-Ops-Token 鉴权）
    if (sub === '/api/ops/author') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 64 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || 'list').trim().toLowerCase();
        return await this.handleOpsAuthor(req, res, action, payload);
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    // 运营邮件与联系管理员留言接口（X-Ops-Token 鉴权）
    if (sub === '/api/ops/mail') {
      if (method !== 'POST') return this.sendJson(res, req, 405, { ok: false, error: 'method_not_allowed' });
      const expect = String(this.cfg.opsToken || '');
      const got = String(req.headers['x-ops-token'] || '');
      if (!expect || !safeEqual(got, expect)) return this.sendJson(res, req, 403, { ok: false, error: 'forbidden' });
      try {
        const raw = await readBody(req, 64 * 1024);
        const payload = raw ? JSON.parse(raw) : {};
        const action = String(payload.action || 'status').trim().toLowerCase();
        return await this.handleOpsMail(req, res, action, payload);
      } catch (e) {
        return this.sendJson(res, req, 400, { ok: false, error: String(e && e.message || e) });
      }
    }

    let session = this.readSession(req);
    let body = {};
    if (method === 'POST') {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/x-www-form-urlencoded')) {
        return this.sendText(res, req, 415, 'Unsupported Media Type');
      }
      let raw;
      try {
        raw = await readBody(req, LIMITS.bodyBytesMax);
      } catch (e) {
        if (e.code === 'TOO_LARGE') {
          if (!res.headersSent && res.writable) this.sendText(res, req, 413, 'Payload Too Large');
          return;
        }
        throw e;
      }
      const params = new URLSearchParams(raw);
      for (const [k, v] of params) body[k] = v;
      if (!this.verifyCsrf(req, session, body._csrf)) {
        const ctx0 = { cfg: this.cfg, store: this.store, user: session ? session.user : null, csrf: session ? session.csrf : '', flash: null };
        return this.sendForumError(req, res, ctx0, 403, '表单校验失败', '页面可能已过期，请返回上一页刷新后重试。');
      }
    } else if (method !== 'GET' && method !== 'HEAD') {
      return this.sendText(res, req, 405, 'Method Not Allowed', { Allow: 'GET, HEAD, POST' });
    }

    const flash = this.takeFlash(req, res);
    const origin = this.publicOrigin(req);
    const ctx = {
      cfg: this.cfg,
      store: this.store,
      user: session ? session.user : null,
      csrf: this.currentCsrf(req, res, session),
      flash,
      origin,
      path: sub,
      unreadPm: session && session.user ? this.store.unreadMessageCount(session.user.id) : 0,
      mailboxNew: session && session.user && session.user.role === 'admin' ? this.store.mailboxNewCount() : 0
    };
    const page = (html, status = 200) => this.sendHtml(req, res, status, html);
    const ip = clientIp(req);
    const loginRedirect = (next) => this.redirect(res, '/forum/login?next=' + encodeURIComponent(next || '/forum/'));

    // ---------- 资源 ----------
    if (sub === '/stats' && isGet) {
      // 运营流量统计：只输出匿名聚合数据（PV/UV/热门页面/来源），不暴露原始日志或 IP
      const stats = summarizeAccess(path.join(this.cfg.logDir, 'access.log'), { days: 14 });
      stats.visitors = this.visitors.summary();
      try {
        const tr = this.traffic.summary(14);
        stats.traffic = tr;
        stats.source = tr.source;
        stats.today = tr.today;
        stats.totals7d = tr.totals7d;
        stats.days = tr.days;
        stats.topPages = tr.topPages;
        stats.referers = tr.referers;
        stats.totals = Object.assign({}, stats.totals, {
          pageViews: tr.totals.pageViews,
          visitors: tr.totals.visitors,
          forumPageViews: tr.totals.forumPageViews,
          sitePageViews: tr.totals.sitePageViews,
          events: tr.totals.events
        });
      } catch (e2) { /* keep access-log view as fallback */ }
      return this.sendJson(res, req, 200, stats);
    }
    if (sub === '/health' && isGet) {
      return this.sendJson(res, req, 200, Object.assign({ ok: true, service: 'zforum', time: new Date().toISOString(), nntpPort: this.cfg.nntpPort }, this.store.stats()));
    }
    if (sub === '/feed.xml' && isGet) {
      const xml = views.rssFeed(ctx, this.store.latestThreads(30));
      const buf = Buffer.from(xml, 'utf8');
      res.writeHead(200, Object.assign({}, SECURITY_HEADERS, { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=300' }));
      return res.end(method === 'HEAD' ? undefined : buf);
    }

    // ---------- 首页 ----------
    if (sub === '/' && isGet) {
      const stats = this.store.stats();
      const boards = this.store.boardStats();
      return page(views.homePage(ctx, { stats: { boards, stats }, latest: this.store.latestThreads(8) }));
    }

    // ---------- 板块 ----------
    let m = /^\/board\/([a-z0-9_-]+)$/.exec(sub);
    if (m && isGet) {
      const board = BOARD_MAP[m[1]];
      if (!board) return this.sendForumError(req, res, ctx, 404, '板块不存在', '你访问的板块不存在，请返回论坛首页。');
      const list = this.store.listThreads({ board: board.id, page: url.searchParams.get('page'), perPage: LIMITS.threadsPerPage });
      return page(views.boardPage(ctx, { board, threads: list.items, total: list.total, page: list.page, pages: list.pages }));
    }

    // ---------- 主题 ----------
    m = /^\/t\/(\d+)$/.exec(sub);
    if (m) {
      const id = parseInt(m[1], 10);
      const thread = this.store.getThread(id);
      if (!thread) return this.sendForumError(req, res, ctx, 404, '主题不存在', '该主题可能已被移除，或链接有误。');
      if (method === 'POST') return this.sendText(res, req, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      if (thread.board && !BOARD_MAP[thread.board]) return this.sendForumError(req, res, ctx, 404, '板块不存在', '该主题所属板块不存在。');
      thread.views = (thread.views || 0) + 1;
      this._viewsDirty = true;
      const perPage = LIMITS.postsPerPage;
      const totalPosts = thread.posts.length;
      const pages = Math.max(1, Math.ceil(totalPosts / perPage));
      const p = Math.max(1, Math.min(pages, parseInt(url.searchParams.get('page'), 10) || 1));
      const posts = thread.posts.slice((p - 1) * perPage, p * perPage);
      return page(views.threadPage(ctx, { thread, board: BOARD_MAP[thread.board], posts, totalPosts, page: p, pages }));
    }

    // ---------- 发布新主题 ----------
    if (sub === '/new') {
      if (!ctx.user) return loginRedirect('/forum/new' + (url.searchParams.get('board') ? '?board=' + url.searchParams.get('board') : ''));
      if (isGet) {
        return page(views.newThreadPage(ctx, { boards: this.cfg.boards, selected: url.searchParams.get('board') || 'general', title: '', body: '' }));
      }
      const r = this.store.createThread({ board: body.board, title: body.title, body: body.body, authorId: ctx.user.id });
      if (!r.ok) {
        ctx.flash = { type: 'error', text: r.error };
        return this.sendHtml(req, res, 400, views.newThreadPage(ctx, { boards: this.cfg.boards, selected: body.board, title: body.title || '', body: body.body || '' }));
      }
      this.setFlash(req, res, 'ok', '主题已发布。');
      return this.redirect(res, '/forum/t/' + r.thread.id);
    }

    // ---------- 回复 ----------
    m = /^\/t\/(\d+)\/reply$/.exec(sub);
    if (m && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/t/' + m[1]);
      const id = parseInt(m[1], 10);
      if (!this.checkRate('reply:' + ip + ':' + ctx.user.id, 30, 600000)) {
        this.setFlash(req, res, 'error', '回复过于频繁，请稍后再试。');
        return this.redirect(res, '/forum/t/' + id);
      }
      const r = this.store.addReply({ threadId: id, authorId: ctx.user.id, body: body.body });
      if (!r.ok) {
        this.setFlash(req, res, 'error', r.error);
        return this.redirect(res, '/forum/t/' + id);
      }
      const floor = r.thread.posts.length;
      const pg = Math.max(1, Math.ceil(floor / LIMITS.postsPerPage));
      try {
        const owner = this.store.getUser(r.thread.authorId);
        if (owner && owner.id !== ctx.user.id && owner.email && owner.notifyReply !== false) {
          const tpl = mailTemplates.replyNotification({
            origin, thread: r.thread, post: r.post, author: ctx.user, recipient: owner
          });
          this.enqueueMail(req, tpl, { to: owner.email, kind: 'reply', meta: { threadId: r.thread.id, postId: r.post.id, userId: owner.id } });
        }
      } catch (e) { console.error('[mail] reply notify failed:', e && e.message ? e.message : e); }
      this.setFlash(req, res, 'ok', '回复已发布。');
      return this.redirect(res, '/forum/t/' + id + '?page=' + pg + '#p-' + r.post.id);
    }

    // ---------- 搜索 ----------
    if (sub === '/search' && isGet) {
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
      let board = String(url.searchParams.get('board') || '');
      if (board && !BOARD_MAP[board]) board = '';
      const search = this.store.search(q, board || null);
      return page(views.searchPage(ctx, { q, board, search }));
    }

    // ---------- 忘记密码 / 重置密码 ----------
    if (sub === '/forgot') {
      if (isGet) return page(views.forgotPage(ctx, { account: '' }));
      const account = String(body.account || '').trim();
      if (!this.checkRate('forgot:' + ip, 10, 900000)) {
        ctx.flash = { type: 'error', text: '请求过于频繁，请 15 分钟后再试。' };
        return this.sendHtml(req, res, 429, views.forgotPage(ctx, { account }));
      }
      const mailReady = this.isMailReady();
      if (!mailReady) {
        ctx.flash = { type: 'error', text: '邮件服务尚未配置，暂时无法发送密码重置邮件。请通过「联系管理员」给管理员留言协助重置密码。' };
        return this.sendHtml(req, res, 503, views.forgotPage(ctx, { account }));
      }
      const user = this.store.getUserByUsername(account) || (this.store.findUsersByEmail(account)[0] || null);
      if (user && user.email) {
        const reset = this.store.createPasswordReset(user.id, 30 * 60 * 1000);
        if (reset.ok) {
          const resetUrl = origin + '/forum/reset?token=' + encodeURIComponent(reset.token);
          const tpl = mailTemplates.passwordReset({ user, resetUrl, expiresMinutes: 30 });
          this.enqueueMail(req, tpl, { to: user.email, kind: 'password_reset', meta: { userId: user.id } });
        }
      }
      ctx.flash = { type: 'ok', text: '如果该用户名/邮箱对应一个绑定了邮箱的账号，我们已向该邮箱发送了重置链接（30 分钟内有效，仅可使用一次）。' };
      return this.redirect(res, '/forum/forgot');
    }
    if (sub === '/reset') {
      const token = String(body.token || url.searchParams.get('token') || '').trim();
      if (isGet) {
        const found = this.store.findPasswordReset(token);
        return page(views.resetPage(ctx, { token, valid: !!found, username: found ? (found.user.displayName || found.user.username) : '' }), found ? 200 : 400);
      }
      if (!this.checkRate('reset:' + ip, 10, 900000)) {
        ctx.flash = { type: 'error', text: '请求过于频繁，请稍后再试。' };
        return this.redirect(res, '/forum/forgot');
      }
      if (body.password !== body.password2) {
        const found = this.store.findPasswordReset(token);
        ctx.flash = { type: 'error', text: '两次输入的新密码不一致。' };
        return this.sendHtml(req, res, 400, views.resetPage(ctx, { token, valid: !!found, username: found ? (found.user.displayName || found.user.username) : '' }));
      }
      const r = this.store.consumePasswordReset(token, String(body.password || ''));
      if (!r.ok) {
        const found = this.store.findPasswordReset(token);
        ctx.flash = { type: 'error', text: r.error };
        return this.sendHtml(req, res, 400, views.resetPage(ctx, { token, valid: !!found, username: found ? (found.user.displayName || found.user.username) : '' }));
      }
      if (session) this.clearSession(req, res);
      this.setFlash(req, res, 'ok', '密码已重置，请使用新密码登录。');
      return this.redirect(res, '/forum/login');
    }

    // ---------- 注册（必须邀请码） ----------
    if (sub === '/register') {
      if (ctx.user) return this.redirect(res, '/forum/');
      const prefillInvite = String((url && url.searchParams.get('invite')) || '').trim().toUpperCase().slice(0, 32);
      const values = { inviteCode: prefillInvite, username: '', displayName: '', email: '', qq: '', wechat: '', github: '', productName: '', productUrl: '' };
      if (isGet) return page(views.registerPage(ctx, { values }));
      if (!this.checkRate('register:' + ip, 10, 3600000)) {
        ctx.flash = { type: 'error', text: '注册请求过于频繁，请稍后再试。' };
        return this.sendHtml(req, res, 429, views.registerPage(ctx, { values }));
      }
      Object.assign(values, {
        inviteCode: String(body.inviteCode || '').trim().toUpperCase(),
        username: String(body.username || '').trim(),
        displayName: String(body.displayName || '').trim(),
        email: String(body.email || '').trim(),
        qq: String(body.qq || '').trim(),
        wechat: String(body.wechat || '').trim(),
        github: String(body.github || '').trim(),
        productName: String(body.productName || '').trim(),
        productUrl: String(body.productUrl || '').trim()
      });
      const fail = (msg, status = 400) => {
        ctx.flash = { type: 'error', text: msg };
        return this.sendHtml(req, res, status, views.registerPage(ctx, { values }));
      };
      if (!values.inviteCode) return fail('注册必须填写邀请码；没有邀请码不能注册。');
      const inv = this.store.findInvite(values.inviteCode);
      const st = this.store.inviteStatus(inv);
      if (!inv || st !== 'active') return fail('邀请码无效、已使用或已过期，请向管理员获取新的邀请码。');
      if (body.password !== body.password2) return fail('两次输入的密码不一致。');
      const created = this.store.createUser(
        { username: values.username, displayName: values.displayName, email: values.email, password: String(body.password || ''), role: 'member', qq: values.qq, wechat: values.wechat, github: values.github, productName: values.productName, productUrl: values.productUrl },
        { deferSave: true }
      );
      if (!created.ok) return fail(created.error);
      inv.uses += 1;
      inv.usedBy = inv.usedBy || [];
      inv.usedBy.push(created.user.id);
      inv.usedAt = new Date().toISOString();
      this.store.save();
      this.setSession(req, res, created.user.id, body.rememberDays);
      this.bindVisitorUser(req, res, created.user);
      this.setFlash(req, res, 'ok', '注册成功，欢迎加入 星栈开发平台 社区论坛！账号已全站通用，你现在可以发帖、加好友和即时聊天了。');
      return this.redirect(res, '/forum/');
    }

    // ---------- 登录 / 退出 ----------
    if (sub === '/login') {
      if (ctx.user) return this.redirect(res, '/forum/');
      const next = this.sanitizeNext(body.next || url.searchParams.get('next') || '');
      if (isGet) return page(views.loginPage(ctx, { next, username: '' }));
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      if (!this.checkRate('login:' + ip, 30, 600000)) {
        ctx.flash = { type: 'error', text: '登录尝试过于频繁，请 10 分钟后再试。' };
        return this.sendHtml(req, res, 429, views.loginPage(ctx, { next, username }));
      }
      const user = this.store.getUserByUsername(username);
      if (!user || user.system || !this.store.verifyPassword(user, password)) {
        ctx.flash = { type: 'error', text: '用户名或密码不正确。' };
        return this.sendHtml(req, res, 401, views.loginPage(ctx, { next, username }));
      }
      if (user.banned) {
        ctx.flash = { type: 'error', text: '该账号已被封禁，请联系管理员。' + (user.bannedReason ? '原因：' + user.bannedReason : '') };
        return this.sendHtml(req, res, 403, views.loginPage(ctx, { next, username }));
      }
      this.store.touchLogin(user.id);
      this.setSession(req, res, user.id, body.rememberDays);
      this.bindVisitorUser(req, res, user);
      return this.redirect(res, next || '/forum/');
    }
    if (sub === '/logout' && method === 'POST') {
      const sessOut = this.readSession(req);
      if (sessOut) { try { this.social.revokeSession(sessOut.jti, sessOut.exp); } catch (e) { /* ignore */ } }
      this.clearSession(req, res);
      this.setFlash(req, res, 'ok', '已退出登录。');
      return this.redirect(res, '/forum/');
    }

    // ---------- 我的主页 ----------
    if (sub === '/me' && isGet) {
      if (!ctx.user) return loginRedirect('/forum/me');
      const recent = [];
      for (const t of this.store.data.threads) {
        for (const p of t.posts) {
          if (p.authorId === ctx.user.id) recent.push({ threadId: t.id, postId: p.id, title: t.title, createdAt: p.createdAt });
        }
      }
      recent.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return page(views.mePage(ctx, {
        recent: recent.slice(0, 12),
        postCount: recent.length,
        identity: this.store.identitySummary(ctx.user),
        identityRaw: { qq: ctx.user.qq || '', wechat: ctx.user.wechat || '' },
        socialRaw: { github: ctx.user.github || '', productName: ctx.user.productName || '', productUrl: ctx.user.productUrl || '' },
        social: this.store.socialSummary(ctx.user),
        personaProfile: this.store.publicPersona(ctx.user)
      }));
    }
    if (sub === '/me/identity' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/me');
      const idPatch = { qq: body.qq, wechat: body.wechat };
      ['github', 'productName', 'productUrl'].forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(body, k)) idPatch[k] = body[k];
      });
      const r = this.store.updateUserIdentity(ctx.user.id, idPatch);
      if (!r.ok) {
        this.setFlash(req, res, 'error', r.error);
        return this.redirect(res, '/forum/me#identity');
      }
      this.setFlash(req, res, 'ok', '社区身份已保存。' + (this.store.identitySummary(r.user).status === 'verified' ? 'QQ 群画像已绑定，身份核验完成。' : '填写 QQ 号后，画像工具会自动匹配 QQ 群画像完成核验。'));
      return this.redirect(res, '/forum/me#identity');
    }
    if (sub.indexOf('/u/') === 0 && isGet) {
      const uid = Number(sub.slice('/u/'.length));
      const target = Number.isInteger(uid) && uid > 0 ? this.store.getUser(uid) : null;
      if (!target) return page(views.errorPage(ctx, { code: 404, title: '用户不存在', message: '这个社区用户不存在或已离开。' }));
      const recent = [];
      for (const t of this.store.data.threads) {
        if (t.board === 'announce') continue;
        for (const p of t.posts) {
          if (p.authorId === target.id) recent.push({ threadId: t.id, postId: p.id, title: t.title, createdAt: p.createdAt });
        }
      }
      recent.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      return page(views.userPage(ctx, {
        user: target,
        identity: this.store.identitySummary(target),
        social: this.store.socialSummary(target),
        personaProfile: this.store.publicPersona(target),
        recent: recent.slice(0, 10),
        postCount: recent.length,
        self: !!(ctx.user && ctx.user.id === target.id)
      }));
    }
    if (sub === '/me/password' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/me');
      const oldPw = String(body.oldPassword || '');
      const newPw = String(body.newPassword || '');
      if (!this.store.verifyPassword(ctx.user, oldPw)) {
        this.setFlash(req, res, 'error', '当前密码不正确。');
        return this.redirect(res, '/forum/me');
      }
      if (newPw !== String(body.newPassword2 || '')) {
        this.setFlash(req, res, 'error', '两次输入的新密码不一致。');
        return this.redirect(res, '/forum/me');
      }
      const r = this.store.updateUserPassword(ctx.user.id, newPw);
      if (!r.ok) {
        this.setFlash(req, res, 'error', r.error);
        return this.redirect(res, '/forum/me');
      }
      this.clearSession(req, res);
      this.setFlash(req, res, 'ok', '密码已更新，请用新密码重新登录。');
      return this.redirect(res, '/forum/login');
    }

    // ---------- 站内私信 ----------
    if (sub === '/messages' && isGet) {
      if (!ctx.user) return loginRedirect('/forum/messages');
      const box = url.searchParams.get('box') === 'sent' ? 'sent' : 'inbox';
      const list = this.store.listMessagesForUser(ctx.user.id, box, url.searchParams.get('page'), 15);
      return page(views.messagesPage(ctx, { box, list }));
    }
    if (sub === '/messages/new') {
      if (!ctx.user) return loginRedirect('/forum/messages/new');
      const toName = String(body.to || url.searchParams.get('to') || '').trim();
      const subject = String(body.subject || url.searchParams.get('subject') || '').trim();
      const defaultTo = toName ? this.store.getUserByUsername(toName) : null;
      if (isGet) {
        return page(views.messageNewPage(ctx, {
          to: toName, subject, bodyText: '',
          recipient: defaultTo ? this.store.publicUser(defaultTo) : null
        }));
      }
      if (!this.checkRate('pm:' + ip + ':' + ctx.user.id, 20, 600000)) {
        ctx.flash = { type: 'error', text: '发送私信过于频繁，请稍后再试。' };
        return this.sendHtml(req, res, 429, views.messageNewPage(ctx, { to: toName, subject, bodyText: body.body || '', recipient: defaultTo ? this.store.publicUser(defaultTo) : null }));
      }
      const target = this.store.getUserByUsername(body.to);
      const r = this.store.createPrivateMessage({
        fromId: ctx.user.id,
        toId: target ? target.id : 0,
        subject: body.subject,
        body: body.body
      });
      if (!r.ok) {
        ctx.flash = { type: 'error', text: r.error };
        return this.sendHtml(req, res, 400, views.messageNewPage(ctx, { to: toName, subject: body.subject || '', bodyText: body.body || '', recipient: target ? this.store.publicUser(target) : null }));
      }
      try {
        if (target && target.email && target.notifyPm !== false) {
          const tpl = mailTemplates.pmNotification({ origin, message: r.message, sender: ctx.user, recipient: target });
          this.enqueueMail(req, tpl, { to: target.email, kind: 'pm', meta: { messageId: r.message.id, userId: target.id } });
        }
      } catch (e) { console.error('[mail] pm notify failed:', e && e.message ? e.message : e); }
      this.setFlash(req, res, 'ok', '私信已发送。');
      return this.redirect(res, '/forum/messages/' + r.message.id);
    }
    m = /^\/messages\/(\d+)$/.exec(sub);
    if (m && isGet) {
      if (!ctx.user) return loginRedirect('/forum/messages/' + m[1]);
      const msg = this.store.markMessageRead(parseInt(m[1], 10), ctx.user.id);
      if (!msg) return this.sendForumError(req, res, ctx, 404, '私信不存在', '该私信不存在，或已被对方删除。');
      const fromUser = this.store.publicUser(this.store.getUser(msg.fromId));
      const toUser = this.store.publicUser(this.store.getUser(msg.toId));
      return page(views.messagePage(ctx, { message: msg, fromUser, toUser }));
    }
    m = /^\/messages\/(\d+)\/delete$/.exec(sub);
    if (m && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/messages');
      this.store.deleteMessageForUser(parseInt(m[1], 10), ctx.user.id);
      this.setFlash(req, res, 'ok', '私信已从你的列表移除。');
      return this.redirect(res, '/forum/messages');
    }

    // ---------- 我的主页：邮箱与邮件通知偏好 ----------
    if (sub === '/me/email' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/me');
      if (!this.store.verifyPassword(ctx.user, String(body.currentPassword || ''))) {
        this.setFlash(req, res, 'error', '当前密码不正确，邮箱未修改。');
        return this.redirect(res, '/forum/me#email');
      }
      const r = this.store.updateUserEmail(ctx.user.id, body.email || '');
      this.setFlash(req, res, r.ok ? 'ok' : 'error', r.ok ? (String(body.email || '').trim() ? '联系邮箱已更新。' : '已清除联系邮箱。') : r.error);
      return this.redirect(res, '/forum/me#email');
    }
    if (sub === '/me/notify' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/me');
      this.store.updateUserNotify(ctx.user.id, { notifyReply: body.notifyReply === '1', notifyPm: body.notifyPm === '1' });
      this.setFlash(req, res, 'ok', '邮件通知偏好已保存。');
      return this.redirect(res, '/forum/me#notify');
    }

    // ---------- 管理员：邀请码管理 ----------
    if (sub === '/admin/invites' && isGet) {
      if (!ctx.user) return loginRedirect('/forum/admin/invites');
      if (ctx.user.role !== 'admin') return this.sendForumError(req, res, ctx, 403, '没有权限', '该页面仅论坛管理员可访问。');
      return page(views.adminInvitesPage(ctx, { invites: this.store.listInvites(), stats: this.store.stats() }));
    }
    if (sub === '/admin/invites/create' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/admin/invites');
      if (ctx.user.role !== 'admin') return this.sendForumError(req, res, ctx, 403, '没有权限', '该操作仅论坛管理员可执行。');
      const created = this.store.createInvites({
        count: body.count,
        maxUses: body.maxUses,
        expiresDays: body.expiresDays,
        note: body.note,
        createdBy: ctx.user.username
      });
      this.setFlash(req, res, 'ok', '已生成 ' + created.length + ' 个邀请码（每个可用 ' + created[0].maxUses + ' 次，有效期至 ' + views.fmtDate(created[0].expiresAt) + '）：\n' + created.map((c) => c.code).join('\n'));
      return this.redirect(res, '/forum/admin/invites');
    }
    if (sub === '/admin/invites/revoke' && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/admin/invites');
      if (ctx.user.role !== 'admin') return this.sendForumError(req, res, ctx, 403, '没有权限', '该操作仅论坛管理员可执行。');
      const r = this.store.revokeInvite(body.code);
      this.setFlash(req, res, r.ok ? 'ok' : 'error', r.ok ? '邀请码 ' + this.store.normalizeInviteCode(body.code) + ' 已吊销。' : r.error);
      return this.redirect(res, '/forum/admin/invites');
    }
    m = /^\/admin\/t\/(\d+)\/flag$/.exec(sub);
    if (m && method === 'POST') {
      if (!ctx.user) return loginRedirect('/forum/t/' + m[1]);
      if (ctx.user.role !== 'admin') return this.sendForumError(req, res, ctx, 403, '没有权限', '该操作仅论坛管理员可执行。');
      const r = this.store.setThreadFlag(parseInt(m[1], 10), body.field, body.value === '1');
      this.setFlash(req, res, r.ok ? 'ok' : 'error', r.ok ? '主题设置已更新。' : r.error);
      return this.redirect(res, '/forum/t/' + m[1]);
    }

    // ---------- 管理员：管理员留言与发信 ----------
    if (sub === '/admin/mailbox' || sub.indexOf('/admin/mailbox/') === 0) {
      if (!ctx.user) return loginRedirect('/forum/admin/mailbox');
      if (ctx.user.role !== 'admin') return this.sendForumError(req, res, ctx, 403, '没有权限', '管理员留言后台仅论坛管理员可访问。');
      if (sub === '/admin/mailbox' && isGet) {
        const selectedId = parseInt(url.searchParams.get('id'), 10) || 0;
        let selected = null;
        if (selectedId) {
          selected = this.store.markMailboxRead(selectedId);
          ctx.mailboxNew = this.store.mailboxNewCount();
        }
        return page(views.adminMailboxPage(ctx, {
          items: this.store.listMailboxMessages(200),
          selected,
          mailStatus: this.mailer.status(),
          smtpConfigured: this.isMailReady(),
          masterEmail: this.mailMasterAddress(req),
          contactOwner: this.getContactOwner(),
          accounts: (this.store.data.users || []).filter((u) => u && !u.system).map((u) => ({ id: u.id, username: u.username, displayName: u.displayName || u.username, role: u.role, hasQq: !!u.qq, createdAt: u.createdAt }))
        }));
      }
      if (sub === '/admin/mailbox/owner' && method === 'POST') {
        const target = this.store.getUserByUsername(String(body.username || '').trim());
        if (!target || target.system) {
          this.setFlash(req, res, 'error', '未找到该账号（系统账号不可绑定）。请填写正确的用户名。');
          return this.redirect(res, '/forum/admin/mailbox#contact-owner');
        }
        const doc = this.saveContactOwner(target, 'admin:' + (ctx.user.username || 'admin'));
        this.setFlash(req, res, doc ? 'ok' : 'error', doc ? ('已绑定：联系管理员 → 账号「' + (target.displayName || target.username) + '」，之后的新留言会直接发到该账号的站内消息。') : '写入绑定配置失败，请检查 data/site-data 目录权限。');
        return this.redirect(res, '/forum/admin/mailbox#contact-owner');
      }
      if (sub === '/admin/mailbox/owner/unbind' && method === 'POST') {
        const doc = this.saveContactOwner(null, '');
        this.setFlash(req, res, doc ? 'ok' : 'error', doc ? '已解除管理员账号绑定。留言仍会保存在本页信箱并走原有邮件通知。' : '解除绑定失败。');
        return this.redirect(res, '/forum/admin/mailbox#contact-owner');
      }
      if (sub === '/admin/mailbox/owner/test' && method === 'POST') {
        const owner = this.getContactOwner();
        const target = owner ? this.store.getUser(owner.userId) : null;
        const sys = this.contactRelayUser();
        if (!target || !sys) {
          this.setFlash(req, res, 'error', '尚未绑定管理员账号，无法发送站内消息测试。');
          return this.redirect(res, '/forum/admin/mailbox#contact-owner');
        }
        const r = this.social.sendMessage(sys.id, target.id, '【联系管理员 · 测试】站内消息通知通道测试：绑定账号可正常接收「联系管理员」留言通知。', '', {});
        this.setFlash(req, res, r && r.ok ? 'ok' : 'error', r && r.ok ? ('已向「' + (target.displayName || target.username) + '」的站内消息发送一条测试通知。') : '发送失败。');
        return this.redirect(res, '/forum/admin/mailbox#contact-owner');
      }
      m = /^\/admin\/mailbox\/(\d+)\/(read|delete|reply)$/.exec(sub);
      if (m && method === 'POST') {
        const id = parseInt(m[1], 10);
        const act = m[2];
        if (act === 'read') {
          this.store.markMailboxRead(id);
          this.setFlash(req, res, 'ok', '已标记为已读。');
          return this.redirect(res, '/forum/admin/mailbox?id=' + id);
        }
        if (act === 'delete') {
          this.store.deleteMailboxMessage(id);
          this.setFlash(req, res, 'ok', '来信已删除。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        const item = this.store.getMailboxMessage(id);
        if (!item) {
          this.setFlash(req, res, 'error', '来信不存在。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        if (!item.email) {
          this.setFlash(req, res, 'error', '这封来信没有留下邮箱，无法邮件回复。');
          return this.redirect(res, '/forum/admin/mailbox?id=' + id);
        }
        if (!this.isMailReady()) {
          this.setFlash(req, res, 'error', 'SMTP 尚未配置，无法发送回复邮件。请先配置 data/mail-config.json。');
          return this.redirect(res, '/forum/admin/mailbox?id=' + id);
        }
        const replyBody = String(body.body || '').trim();
        if (!replyBody) {
          this.setFlash(req, res, 'error', '请填写回复内容。');
          return this.redirect(res, '/forum/admin/mailbox?id=' + id);
        }
        const tpl = mailTemplates.masterReply({ name: item.name, subject: item.subject, body: replyBody, original: item, origin });
        const queued = this.enqueueMail(req, tpl, { to: item.email, kind: 'master_reply', meta: { mailboxId: item.id } });
        if (!queued) {
          this.setFlash(req, res, 'error', '发件人地址未配置，无法发送回复邮件。');
          return this.redirect(res, '/forum/admin/mailbox?id=' + id);
        }
        this.store.markMailboxReplied(id, replyBody);
        this.setFlash(req, res, 'ok', '回复邮件已进入发送队列。');
        return this.redirect(res, '/forum/admin/mailbox?id=' + id);
      }
      if (sub === '/admin/mailbox/send' && method === 'POST') {
        const to = String(body.to || '').trim();
        const subject = String(body.subject || '').trim();
        const text = String(body.body || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
          this.setFlash(req, res, 'error', '收件人邮箱格式不正确。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        if (!subject || !text) {
          this.setFlash(req, res, 'error', '请填写邮件主题和正文。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        if (!this.isMailReady()) {
          this.setFlash(req, res, 'error', 'SMTP 尚未配置，无法发送邮件。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        const tpl = mailTemplates.masterReply({ name: '朋友', subject, body: text, original: { subject: '联系管理员', message: '（管理员主动发送）' }, origin });
        const queued = this.enqueueMail(req, tpl, { to, kind: 'master_send' });
        this.setFlash(req, res, queued ? 'ok' : 'error', queued ? '邮件已进入发送队列。' : '发件人地址未配置，无法发送邮件。');
        return this.redirect(res, '/forum/admin/mailbox');
      }
      if (sub === '/admin/mailbox/test' && method === 'POST') {
        const to = String(body.to || '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
          this.setFlash(req, res, 'error', '收件人邮箱格式不正确。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        if (!this.isMailReady()) {
          this.setFlash(req, res, 'error', 'SMTP 尚未配置，无法发送测试邮件。');
          return this.redirect(res, '/forum/admin/mailbox');
        }
        const tpl = mailTemplates.testEmail({ origin });
        const queued = this.enqueueMail(req, tpl, { to, kind: 'test' });
        this.setFlash(req, res, queued ? 'ok' : 'error', queued ? '测试邮件已进入发送队列。' : '发件人地址未配置，无法发送测试邮件。');
        return this.redirect(res, '/forum/admin/mailbox');
      }
      if (sub === '/admin/mailbox/retry' && method === 'POST') {
        const r = await this.mailer.processQueue();
        this.setFlash(req, res, 'ok', '已触发队列重试：成功 ' + (r.sent || 0) + ' 封，失败 ' + (r.failed || 0) + ' 封，待发送 ' + (r.pending || 0) + ' 封。');
        return this.redirect(res, '/forum/admin/mailbox');
      }
    }

    // ---------- NNTP 说明 ----------
    if (sub === '/nntp' && isGet) {
      return page(views.nntpPage(ctx));
    }

    return this.sendForumError(req, res, ctx, 404, '页面不存在', '你访问的页面不存在。可以返回论坛首页，或搜索感兴趣的帖子。');
  }

  /** 联系管理员公开留言接口：POST /api/contact（JSON） */
  async handleContactApi(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = clientIp(req);
    if (!this.checkRate('contact:' + ip, 12, 3600000)) {
      return this.sendJson(res, req, 429, { ok: false, error: 'rate_limited', message: '来信过于频繁，请稍后再试。' });
    }
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.startsWith('application/json')) {
      return this.sendJson(res, req, 415, { ok: false, error: 'json_required', message: '请求格式不正确。' });
    }
    let raw;
    try {
      raw = await readBody(req, 32 * 1024);
    } catch (e) {
      return this.sendJson(res, req, 413, { ok: false, error: 'payload_too_large', message: '来信内容过长。' });
    }
    let payload = {};
    try { payload = raw ? JSON.parse(raw) : {}; } catch (e) {
      return this.sendJson(res, req, 400, { ok: false, error: 'bad_json', message: '请求格式不正确。' });
    }
    // 蜜罐字段：机器人填写则静默丢弃，不写入信箱
    if (String(payload.website || '').trim()) {
      return this.sendJson(res, req, 200, { ok: true, id: null, mailConfigured: this.isMailReady() });
    }
    const ipHash = crypto.createHash('sha256').update(String(ip) + '|' + String(this.store.secret || '')).digest('hex').slice(0, 16);
    const created = this.store.addMailboxMessage({
      name: payload.name,
      email: payload.email,
      subject: payload.subject,
      message: payload.message,
      ipHash
    });
    if (!created.ok) {
      return this.sendJson(res, req, 400, { ok: false, error: 'invalid_input', message: created.error });
    }
    const item = created.item;
    const origin = this.publicOrigin(req);
    const mailConfigured = this.isMailReady();
    let notified = false;
    let receipt = false;
    try {
      const masterTpl = mailTemplates.masterContact({ item, origin });
      const masterTo = this.mailMasterAddress(req);
      if (masterTo) notified = !!this.enqueueMail(req, masterTpl, { to: masterTo, replyTo: item.email || '', kind: 'contact_master', meta: { mailboxId: item.id } });
      if (item.email) {
        const receiptTpl = mailTemplates.contactReceipt({ item, origin });
        receipt = !!this.enqueueMail(req, receiptTpl, { to: item.email, kind: 'contact_receipt', meta: { mailboxId: item.id } });
      }
    } catch (e) {
      console.error('[mail] contact notify failed:', e && e.message ? e.message : e);
    }
    // 已绑定管理员账号时：把留言直接投递到该账号的站内消息（IM）→ 账号内未读提示 + 弹出通知
    let inbox = false;
    try { inbox = this.deliverContactInbox(item); } catch (e) { inbox = false; }
    // 永久留言档案（只增不删）：无论是否绑定/是否删除信箱，这条留言都永久留在联系管理员历史里
    try { this.appendContactHistory(item, inbox); } catch (e) { /* 落档失败不影响留言提交 */ }
    // 短信通知：配置了短信通道时给管理员手机发一条通知短信（异步，不阻塞留言返回）
    try { this.notifyContactSms(item).catch(() => {}); } catch (e) { /* 短信失败不影响留言提交 */ }
    return this.sendJson(res, req, 200, {
      ok: true,
      id: item.id,
      mailConfigured,
      notified: notified && mailConfigured,
      receipt: receipt && mailConfigured && !!item.email,
      inbox: inbox,
      smsConfigured: this.sms.isConfigured()
    });
  }

  /** 平台 COO 推送内容审核接口：/forum/api/ops/review（X-Ops-Token，先审后发） */
  async handleOpsReview(req, res, action, payload) {
    const logFile = path.join(this.cfg.dataDir, 'coo-submission-review.jsonl');
    const appendLog = (entry) => {
      try { fs.appendFileSync(logFile, JSON.stringify(Object.assign({ at: new Date().toISOString() }, entry)) + '\n', 'utf8'); } catch (e) { /* 日志失败不影响主流程 */ }
    };
    let origin = this.publicOrigin(req) || 'https://example.com';
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) origin = 'https://example.com';
    const fullView = (sub) => {
      const v = this.submissions.publicView(sub);
      if (!v) return null;
      return Object.assign({}, v, {
        text: String(sub.text || ''),
        status: sub.status || 'pending',
        reviewed_at: sub.reviewed_at || null,
        reviewed_by: sub.reviewed_by || '',
        review_note: sub.review_note || '',
        review_checks: sub.review_checks || null,
        updated_at: sub.updated_at || sub.created_at,
        push_agreement_version: sub.push_agreement_version || '',
        push_agreement_at: sub.push_agreement_at || null,
        images: (sub.images || []).map((im) => Object.assign({}, im, { url_abs: /^https?:/i.test(im.url) ? im.url : origin + im.url })),
        files: (sub.files || []).map((f) => Object.assign({}, v.files && v.files.find((x) => x.id === f.key) || {}, {
          name: f.name || 'file',
          bytes: Number(f.bytes) || 0,
          mime: f.mime || '',
          local_path: f.file ? path.join(this.submissions.fileDir, path.basename(String(f.file))) : '',
          url_abs: origin + '/api/zstudio/submissions/' + encodeURIComponent(sub.id) + '/files/' + encodeURIComponent(f.key)
        }))
      });
    };
    const findSub = (p) => {
      const id = String((p && (p.id || p.submissionId)) || '').trim();
      return id ? this.submissions.get(id) : null;
    };
    if (action === 'list') {
      const status = String(payload.status || 'pending');
      const limit = Math.max(1, Math.min(Number(payload.limit) || 50, 100));
      const offset = Math.max(0, Number(payload.offset) || 0);
      const data = this.submissions.list({ status, limit, offset });
      const st = this.submissions.stats();
      const pendingTotal = this.submissions.list({ status: 'pending', limit: 1, offset: 0 }).total;
      const rejectedTotal = this.submissions.list({ status: 'rejected', limit: 1, offset: 0 }).total;
      return this.sendJson(res, req, 200, { ok: true, action, status, total: data.total, pending_total: pendingTotal, published_total: st.published, rejected_total: rejectedTotal, items: data.items.map(fullView), generated_at: new Date().toISOString() });
    }
    if (action === 'get') {
      const sub = findSub(payload);
      if (!sub) return this.sendJson(res, req, 404, { ok: false, error: 'submission_not_found' });
      return this.sendJson(res, req, 200, { ok: true, action, item: fullView(sub) });
    }
    if (action === 'approve' || action === 'reject') {
      const sub = findSub(payload);
      if (!sub) return this.sendJson(res, req, 404, { ok: false, error: 'submission_not_found' });
      const note = String(payload.note || payload.reason || '').slice(0, 500);
      const by = String(payload.by || 'zcoo').slice(0, 60);
      const nextStatus = action === 'approve' ? 'published' : 'rejected';
      const checks = (payload.checks && typeof payload.checks === 'object') ? payload.checks : null;
      const r = this.submissions.setReview(sub.id, nextStatus, { by, note, checks });
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      const updated = r.submission;
      let distribution = null;
      if (nextStatus === 'published') {
        try { this.contentHub.ingestSubmission(updated); } catch (e) { /* archive is best effort */ }
        this.refreshFeeds();
        try {
          const d = this.searchSubmitter.submitSubmission(updated, origin);
          distribution = { queued: d.queued ? d.queued.queued : 0, sitemap: d.sitemap || null, urls: (d.urls || []).length };
        } catch (e) { distribution = { error: String(e && e.message || e) }; }
      } else {
        try { this.contentHub.removeSubmission(updated.id); } catch (e) { /* archive is best effort */ }
        this.refreshFeeds();
      }
      appendLog({ type: action, id: updated.id, title: updated.title, authorId: updated.author && updated.author.id, username: updated.author && updated.author.username, note, by, checks });
      let notified = false;
      let messageId = null;
      if (payload.notify !== false && updated.author && updated.author.id) {
        try {
          const sys = this.store.ensureSystemUser({ username: 'zcoo', displayName: '平台 COO', kind: 'coo' });
          const name = (updated.author && (updated.author.displayName || updated.author.username)) || '朋友';
          const url = origin + (updated.url || ('/submission.html?id=' + encodeURIComponent(updated.id)));
          const text = nextStatus === 'published'
            ? '【平台 COO · 推送审核通过】\n你好，' + name + '：\n\n你推送的《' + updated.title + '》已通过 平台 COO 审核，现已上线展示在 example.com：\n' + url + '\n\n—— 平台 COO（自动审核，本消息由系统发送，无需回复）'
            : '【平台 COO · 推送未通过审核】\n你好，' + name + '：\n\n你推送的《' + updated.title + '》未通过审核，原因：' + (note || '内容与审核要求不符') + '\n\n审核要求：内容属实、项目公开开源（GitHub/Gitee 等仓库可核实），并且使用 平台任何分支/子项目或为独立开源仓库。可以修改后重新推送。\n—— 平台 COO（自动审核，本消息由系统发送，无需回复）';
          const msg = this.social.sendMessage(sys.id, updated.author.id, text, '', {});
          if (msg && msg.ok) { notified = true; messageId = msg.message.id; }
        } catch (e) { /* notify best effort */ }
      }
      return this.sendJson(res, req, 200, { ok: true, action, status: nextStatus, item: fullView(updated), distribution, notified, messageId });
    }
    if (action === 'log') {
      let lines = [];
      try { lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).slice(-Number(payload.limit || 50)); } catch (e) {}
      return this.sendJson(res, req, 200, { ok: true, action, entries: lines.map((l) => { try { return JSON.parse(l); } catch (e) { return { raw: l }; } }) });
    }
    return this.sendJson(res, req, 400, { ok: false, error: 'unknown_review_action' });
  }

  /** 平台 COO 作者审核接口：/forum/api/ops/author（X-Ops-Token） */
  async handleOpsAuthor(req, res, action, payload) {
    const logFile = path.join(this.cfg.dataDir, 'coo-author-review.jsonl');
    const appendLog = (entry) => {
      try { fs.appendFileSync(logFile, JSON.stringify(Object.assign({ at: new Date().toISOString() }, entry)) + '\n', 'utf8'); } catch (e) { /* 日志失败不影响主流程 */ }
    };
    const userView = (u) => {
      const id = this.store.identitySummary(u);
      let threads = 0, posts = 0, subs = 0;
      try { threads = (this.store.data.threads || []).filter((t) => t && t.authorId === u.id).length; } catch (e) {}
      try { posts = this.store.userPostCount ? this.store.userPostCount(u.id) : 0; } catch (e) {}
      try { const r = this.submissions.list({ limit: 1, authorId: u.id, status: null }); subs = Number(r.total || 0); } catch (e) {}
      let online = false;
      try { online = !!this.social.isOnline(u.id); } catch (e) {}
      return {
        id: u.id, username: u.username, displayName: u.displayName || u.username, role: u.role || 'member',
        system: !!u.system, systemKind: u.systemKind || '',
        createdAt: u.createdAt || null, lastLoginAt: u.lastLoginAt || null,
        hasQq: !!u.qq, hasWechat: !!u.wechat, qqMasked: id.qqMasked || '',
        github: u.github || '', productName: u.productName || '', productUrl: u.productUrl || '',
        identity: { status: id.status, label: id.label, detail: id.detail, personaBound: !!id.personaBound, pushAuthor: !!id.pushAuthor, pushAllowed: !!id.pushAllowed },
        pushAuthor: !!u.pushAuthor, pushAuthorAt: u.pushAuthorAt || null, pushAuthorBy: u.pushAuthorBy || '',
        pushAuthorNote: u.pushAuthorNote || '', pushAuthorNoticeAt: u.pushAuthorNoticeAt || null,
        threads, posts, submissions: subs, online
      };
    };
    const findUser = (p) => {
      if (p && p.userId) return this.store.getUser(Number(p.userId));
      if (p && p.username) return this.store.getUserByUsername(String(p.username).trim());
      return null;
    };
    if (action === 'list') {
      const all = (this.store.data.users || []).filter((u) => u && !u.system);
      const users = all.map(userView).sort((a, b) => a.id - b.id);
      const pending = users.filter((u) => !u.pushAuthor);
      return this.sendJson(res, req, 200, { ok: true, action, total: users.length, approved: users.length - pending.length, pending: pending.length, users, pending_users: pending, generated_at: new Date().toISOString() });
    }
    if (action === 'grant') {
      const u = findUser(payload);
      if (!u || u.system) return this.sendJson(res, req, 404, { ok: false, error: 'user_not_found' });
      const r = this.store.grantPushAuthor(u.id, { by: payload.by || 'zcoo', note: payload.note || '' });
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      appendLog({ type: 'grant', userId: u.id, username: u.username, note: String(payload.note || '').slice(0, 240), by: String(payload.by || 'zcoo') });
      return this.sendJson(res, req, 200, { ok: true, action, user: userView(r.user) });
    }
    if (action === 'revoke') {
      const u = findUser(payload);
      if (!u || u.system) return this.sendJson(res, req, 404, { ok: false, error: 'user_not_found' });
      const r = this.store.revokePushAuthor(u.id, { note: payload.note || '' });
      if (!r.ok) return this.sendJson(res, req, 400, { ok: false, error: r.error });
      appendLog({ type: 'revoke', userId: u.id, username: u.username, note: String(payload.note || '').slice(0, 240) });
      return this.sendJson(res, req, 200, { ok: true, action, user: userView(r.user) });
    }
    if (action === 'notify') {
      const u = findUser(payload);
      if (!u || u.system) return this.sendJson(res, req, 404, { ok: false, error: 'user_not_found' });
      const text = String(payload.text || '').trim();
      if (!text) return this.sendJson(res, req, 400, { ok: false, error: 'text_required' });
      if (text.length > 4000) return this.sendJson(res, req, 400, { ok: false, error: 'text_too_long' });
      const sys = this.store.ensureSystemUser({ username: 'zcoo', displayName: '平台 COO', kind: 'coo' });
      const r = this.social.sendMessage(sys.id, u.id, text, '', {});
      if (!r || !r.ok) return this.sendJson(res, req, 500, { ok: false, error: (r && r.error) || 'send_failed' });
      this.store.markPushAuthorNoticed(u.id, r.message.id);
      appendLog({ type: 'notify', userId: u.id, username: u.username, messageId: r.message.id });
      return this.sendJson(res, req, 200, { ok: true, action, userId: u.id, messageId: r.message.id, from: { id: sys.id, username: sys.username, displayName: sys.displayName } });
    }
    if (action === 'log') {
      let lines = [];
      try { lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).slice(-Number(payload.limit || 50)); } catch (e) {}
      return this.sendJson(res, req, 200, { ok: true, action, entries: lines.map((l) => { try { return JSON.parse(l); } catch (e) { return { raw: l }; } }) });
    }
    return this.sendJson(res, req, 400, { ok: false, error: 'unknown_author_action' });
  }

  /** 运营邮件/信箱接口：/forum/api/ops/mail（X-Ops-Token） */
  async handleOpsMail(req, res, action, payload) {
    const origin = this.publicOrigin(req);
    const viewItem = (m) => ({
      id: m.id, name: m.name, email: m.email, subject: m.subject, message: m.message,
      createdAt: m.createdAt, status: m.status, repliedAt: m.repliedAt || null, replyBody: m.replyBody || ''
    });
    if (action === 'owner_status') {
      return this.sendJson(res, req, 200, { ok: true, action, owner: this.getContactOwner() });
    }
    if (action === 'bind_owner') {
      let target = null;
      if (payload.username) target = this.store.getUserByUsername(String(payload.username).trim());
      else if (payload.userId) target = this.store.getUser(Number(payload.userId));
      if (!target || target.system) return this.sendJson(res, req, 404, { ok: false, error: 'user_not_found' });
      const doc = this.saveContactOwner(target, payload.boundBy ? String(payload.boundBy) : 'ops');
      if (!doc) return this.sendJson(res, req, 500, { ok: false, error: 'write_failed' });
      return this.sendJson(res, req, 200, { ok: true, action, owner: this.getContactOwner() });
    }
    if (action === 'unbind_owner') {
      const doc = this.saveContactOwner(null, '');
      if (!doc) return this.sendJson(res, req, 500, { ok: false, error: 'write_failed' });
      return this.sendJson(res, req, 200, { ok: true, action, owner: null });
    }
    if (action === 'test_inbox') {
      const owner = this.getContactOwner();
      if (!owner) return this.sendJson(res, req, 400, { ok: false, error: 'owner_not_bound' });
      const target = this.store.getUser(owner.userId);
      const sys = this.contactRelayUser();
      if (!target || !sys) return this.sendJson(res, req, 500, { ok: false, error: 'relay_unavailable' });
      const r = this.social.sendMessage(sys.id, target.id, String(payload.text || '【联系管理员 · 测试】站内消息通知通道测试：绑定账号可正常接收「联系管理员」留言通知。'), '', {});
      if (!r || !r.ok) return this.sendJson(res, req, 500, { ok: false, error: 'send_failed' });
      return this.sendJson(res, req, 200, { ok: true, action, owner, messageId: r.message.id });
    }
    if (action === 'status') {
      const st = this.mailer.status();
      return this.sendJson(res, req, 200, {
        ok: true, action, smtpConfigured: st.smtpConfigured, masterEmail: this.mailMasterAddress(req),
        mailboxNew: this.store.mailboxNewCount(), mailboxTotal: this.store.data.mailbox.length, mail: st
      });
    }
    if (action === 'list') {
      const items = this.store.listMailboxMessages(payload.limit || 100).map(viewItem);
      return this.sendJson(res, req, 200, { ok: true, action, total: this.store.data.mailbox.length, newCount: this.store.mailboxNewCount(), items });
    }
    if (action === 'get') {
      const item = this.store.getMailboxMessage(payload.id);
      if (!item) return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
      return this.sendJson(res, req, 200, { ok: true, action, item: viewItem(item) });
    }
    if (action === 'mark') {
      const item = this.store.getMailboxMessage(payload.id);
      if (!item) return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
      const status = String(payload.status || 'read').toLowerCase();
      if (status === 'new') { item.status = 'new'; this.store.save(); }
      else if (status === 'read') this.store.markMailboxRead(item.id);
      else if (status === 'replied') this.store.markMailboxReplied(item.id, item.replyBody || '');
      else return this.sendJson(res, req, 400, { ok: false, error: 'invalid_status' });
      return this.sendJson(res, req, 200, { ok: true, action, item: viewItem(this.store.getMailboxMessage(item.id)) });
    }
    if (action === 'delete') {
      const ok = this.store.deleteMailboxMessage(payload.id);
      return this.sendJson(res, req, ok ? 200 : 404, { ok, action });
    }
    if (action === 'reply') {
      const item = this.store.getMailboxMessage(payload.id);
      if (!item) return this.sendJson(res, req, 404, { ok: false, error: 'not_found' });
      if (!item.email) return this.sendJson(res, req, 400, { ok: false, error: 'no_email' });
      const body = String(payload.body || '').trim();
      if (!body) return this.sendJson(res, req, 400, { ok: false, error: 'body_required' });
      if (!this.isMailReady()) return this.sendJson(res, req, 503, { ok: false, error: 'smtp_not_configured' });
      const tpl = mailTemplates.masterReply({ name: item.name, subject: item.subject, body, original: item, origin });
      const queued = this.enqueueMail(req, tpl, { to: item.email, kind: 'master_reply', meta: { mailboxId: item.id } });
      if (!queued) return this.sendJson(res, req, 503, { ok: false, error: 'from_not_configured' });
      this.store.markMailboxReplied(item.id, body);
      return this.sendJson(res, req, 200, { ok: true, action, mail: queued, item: viewItem(this.store.getMailboxMessage(item.id)) });
    }
    if (action === 'send') {
      const to = String(payload.to || '').trim();
      const subject = String(payload.subject || '').trim();
      const body = String(payload.body || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return this.sendJson(res, req, 400, { ok: false, error: 'invalid_to' });
      if (!subject || !body) return this.sendJson(res, req, 400, { ok: false, error: 'subject_and_body_required' });
      if (!this.isMailReady()) return this.sendJson(res, req, 503, { ok: false, error: 'smtp_not_configured' });
      const tpl = mailTemplates.masterReply({ name: '朋友', subject, body, original: { subject: '联系管理员', message: '（管理员主动发送）' }, origin });
      const queued = this.enqueueMail(req, tpl, { to, kind: 'master_send' });
      if (!queued) return this.sendJson(res, req, 503, { ok: false, error: 'from_not_configured' });
      return this.sendJson(res, req, 200, { ok: true, action, mail: queued });
    }
    if (action === 'test') {
      const to = String(payload.to || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return this.sendJson(res, req, 400, { ok: false, error: 'invalid_to' });
      if (!this.isMailReady()) return this.sendJson(res, req, 503, { ok: false, error: 'smtp_not_configured' });
      const tpl = mailTemplates.testEmail({ origin });
      const queued = this.enqueueMail(req, tpl, { to, kind: 'test' });
      if (!queued) return this.sendJson(res, req, 503, { ok: false, error: 'from_not_configured' });
      return this.sendJson(res, req, 200, { ok: true, action, mail: queued });
    }
    if (action === 'retry') {
      const status = await this.mailer.flushQueue();
      return this.sendJson(res, req, 200, { ok: true, action, status });
    }
    if (action === 'sms_status') {
      return this.sendJson(res, req, 200, { ok: true, action, sms: this.sms.status(), channels: this.notifyChannelsStatus() });
    }
    if (action === 'sms_test') {
      const r = await this.sms.sendTest(payload.text ? String(payload.text) : '');
      return this.sendJson(res, req, r.ok ? 200 : (r.skipped ? 503 : 502), Object.assign({ ok: !!r.ok, action, result: r }, r));
    }
    return this.sendJson(res, req, 400, { ok: false, error: 'unknown_action' });
  }

  sanitizeNext(next) {
    const s = String(next || '');
    if (s === '/forum' || s === '/forum/' || (s.indexOf('/forum/') === 0 && s.indexOf('//') !== 0 && !/[\r\n\\]/.test(s))) return s;
    return '';
  }

  serveAppAsset(req, res, name) {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return this.sendText(res, req, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    if (name !== 'forum.css' && name !== 'forum.js') return this.sendText(res, req, 404, 'Not Found');
    const file = path.join(this.cfg.appDir, 'assets', name);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch (e) {
      return this.sendText(res, req, 404, 'Not Found');
    }
    const etag = '"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
    const headers = Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': name === 'forum.css' ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      ETag: etag,
      'Last-Modified': stat.mtime.toUTCString()
    });
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    let data = fs.readFileSync(file);
    if (data.length >= 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      data = zlib.gzipSync(data, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    headers['Content-Length'] = data.length;
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : data);
  }

  // ---------- 静态站点托管 ----------
  notFoundStatic(req, res) {
    let body = null;
    const origin = this.publicOrigin(req);
    const host = this.publicHost(req);
    try {
      body = Buffer.from(fs.readFileSync(path.join(this.cfg.webRoot, '404.html'), 'utf8').split('__SITE_ORIGIN__').join(origin).split('__SITE_HOST__').join(host), 'utf8');
    } catch (e) {
      body = Buffer.from('<!DOCTYPE html><meta charset="utf-8"><title>404</title><h1>404</h1><p>页面不存在</p>', 'utf8');
    }
    const headers = Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-cache'
    });
    res.writeHead(404, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  serveStatic(req, res, pathname) {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return this.sendText(res, req, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    }
    if (pathname.indexOf('\0') >= 0) return this.sendText(res, req, 400, 'Bad Request');
    const webRoot = path.resolve(this.cfg.webRoot);
    let rel = pathname;
    if (rel.endsWith('/')) rel += 'index.html';
    const filePath = path.resolve(webRoot, '.' + rel);
    const relFromRoot = path.relative(webRoot, filePath);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) return this.notFoundStatic(req, res);
    if (/(^|[\\/])\./.test(relFromRoot) || /(^|[\\/])web\.config$/i.test(relFromRoot)) return this.notFoundStatic(req, res);

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch (e) {
      return this.notFoundStatic(req, res);
    }
    let finalPath = filePath;
    if (stat.isDirectory()) {
      finalPath = path.join(filePath, 'index.html');
      try {
        stat = fs.statSync(finalPath);
      } catch (e) {
        return this.notFoundStatic(req, res);
      }
    }
    if (!stat.isFile()) return this.notFoundStatic(req, res);

    const ext = path.extname(finalPath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const etag = 'W/"' + stat.size.toString(16) + '-' + Math.floor(stat.mtimeMs).toString(16) + '"';
    const lastModified = stat.mtime.toUTCString();
    const isHtml = ext === '.html';
    const isTokenText = /\.(?:html?|css|js|mjs|json|xml|txt|svg|webmanifest)$/i.test(finalPath);
    const origin = this.publicOrigin(req);
    const host = this.publicHost(req);
    const renderTokens = (buf) => Buffer.from(buf.toString('utf8').split('__SITE_ORIGIN__').join(origin).split('__SITE_HOST__').join(host), 'utf8');
    if (isHtml) this.trackVisitorPage(req, res, pathname, method === 'GET');
    const headers = Object.assign({}, SECURITY_HEADERS, {
      'Content-Type': mime,
      'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
      ETag: etag,
      'Last-Modified': lastModified,
      'Accept-Ranges': 'none'
    });

    const inm = req.headers['if-none-match'];
    const ims = req.headers['if-modified-since'];
    if ((inm && inm === etag) || (!inm && ims && Date.parse(ims) >= Math.floor(stat.mtimeMs / 1000) * 1000)) {
      res.writeHead(304, headers);
      return res.end();
    }

    const compressible = /^(text\/|application\/(json|javascript|xml|rss\+xml)|image\/svg)/.test(mime) && stat.size >= 1024;
    if (compressible && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      const key = finalPath + '|' + stat.mtimeMs + '|' + stat.size + (isTokenText ? '|' + origin + '|' + host : '');
      let gz = this.gzCache.get(key);
      if (!gz) {
        try {
          let raw = fs.readFileSync(finalPath);
          if (isTokenText) raw = renderTokens(raw);
          gz = zlib.gzipSync(raw, { level: 6 });
          if (this.gzCache.size > 300) this.gzCache.clear();
          this.gzCache.set(key, gz);
        } catch (e) {
          gz = null;
        }
      }
      if (gz) {
        headers['Content-Encoding'] = 'gzip';
        headers['Vary'] = 'Accept-Encoding';
        headers['Content-Length'] = gz.length;
        res.writeHead(200, headers);
        return res.end(method === 'HEAD' ? undefined : gz);
      }
    }

    if (isTokenText) {
      let raw;
      try {
        raw = renderTokens(fs.readFileSync(finalPath));
      } catch (e) {
        return this.notFoundStatic(req, res);
      }
      headers['Content-Length'] = raw.length;
      if (!isHtml) headers['Cache-Control'] = 'no-cache';
      res.writeHead(200, headers);
      return res.end(method === 'HEAD' ? undefined : raw);
    }

    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    if (method === 'HEAD') return res.end();
    const stream = fs.createReadStream(finalPath);
    stream.on('error', () => {
      try {
        res.destroy();
      } catch (e) { /* ignore */ }
    });
    stream.pipe(res);
  }
}

module.exports = { WebApp };
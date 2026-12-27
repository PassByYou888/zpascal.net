'use strict';

/**
 * ZForum 邮件发送：零依赖 SMTP 客户端 + 可审计发件队列。
 *
 * 配置优先级：环境变量 > data/mail-config.json > 默认值。
 * 没有配置 SMTP 时，邮件会以 waiting_smtp 状态安全保存在 data/mail-queue.json，
 * 并在 data/mail-outbox/ 留一份 .eml；配置好 SMTP 后点“立即重试/发送队列”即可补发。
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const tls = require('tls');
const os = require('os');
const crypto = require('crypto');

function envBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

function nowIso() { return new Date().toISOString(); }

function sanitizeHeader(value) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function encodeWord(value) {
  const s = sanitizeHeader(value);
  if (!s) return '';
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  // RFC 2047: each encoded-word must be <= 75 chars and cannot split a UTF-8 character.
  // Some clients (notably QQ Mail) show a single overlong encoded-word as raw garbage.
  const prefix = '=?UTF-8?B?';
  const suffix = '?=';
  const maxBytes = Math.floor((75 - prefix.length - suffix.length) / 4) * 3;
  const words = [];
  let chunk = '';
  let bytes = 0;
  for (const ch of Array.from(s)) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (bytes + b > maxBytes && chunk) {
      words.push(prefix + Buffer.from(chunk, 'utf8').toString('base64') + suffix);
      chunk = '';
      bytes = 0;
    }
    chunk += ch;
    bytes += b;
  }
  if (chunk) words.push(prefix + Buffer.from(chunk, 'utf8').toString('base64') + suffix);
  return words.join('\r\n ');
}

function base64Lines(value) {
  const b64 = Buffer.from(String(value == null ? '' : value), 'utf8').toString('base64');
  return b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

function extractEmail(value) {
  const s = sanitizeHeader(value);
  const m = /<([^>]+)>/.exec(s);
  return (m ? m[1] : s).trim();
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ignore */ }
}

function normalizeMime(text) {
  return String(text || '').replace(/\r\n|\r|\n/g, '\r\n');
}

function buildMime(item, cfg) {
  const fromEmail = cfg.fromEmail || extractEmail(cfg.from) || ('noreply@' + (cfg.helo || 'localhost'));
  const fromName = cfg.fromName || '';
  const fromHeader = fromName ? encodeWord(fromName) + ' <' + fromEmail + '>' : fromEmail;
  const to = sanitizeHeader(item.to);
  const replyTo = sanitizeHeader(item.replyTo || cfg.replyTo || '');
  const boundary = 'zforum-' + crypto.randomBytes(12).toString('hex');
  const domain = fromEmail.split('@')[1] || 'localhost';
  const msgId = '<' + crypto.randomBytes(10).toString('hex') + '@' + domain + '>';
  const headers = [
    'From: ' + fromHeader,
    'To: ' + to,
    'Subject: ' + encodeWord(item.subject || '(无主题)'),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: ' + msgId,
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="' + boundary + '"'
  ];
  if (replyTo) headers.push('Reply-To: ' + replyTo);
  headers.push('X-Mailer: ZForum Mailer');
  if (item.kind) headers.push('X-ZForum-Kind: ' + sanitizeHeader(item.kind));

  const textPart = item.text || '';
  const htmlPart = item.html || ('<pre style="white-space:pre-wrap;font-family:system-ui,sans-serif">' + escapeHtml(textPart) + '</pre>');
  return [
    headers.join('\r\n'),
    '',
    '--' + boundary,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(textPart),
    '--' + boundary,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(htmlPart),
    '--' + boundary + '--',
    ''
  ].join('\r\n');
}

function dotStuff(message) {
  return normalizeMime(message).replace(/(^|\r\n)\./g, '$1..');
}

class SmtpSession {
  constructor(socket, opts) {
    this.socket = socket;
    this.timeoutMs = opts.timeoutMs || 20000;
    this.buf = '';
    this.lines = [];
    this.queue = [];
    this.waiter = null;
    this.closed = false;
    this._bind(socket);
  }

  _bind(socket) {
    this.socket = socket;
    socket.setTimeout(this.timeoutMs, () => this._fail(new Error('SMTP 连接超时')));
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (err) => this._fail(err));
    socket.on('close', () => { if (!this.closed) this._fail(new Error('SMTP 连接已关闭')); });
  }

  _onData(chunk) {
    this.buf += chunk.toString('utf8');
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      let line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      const m = /^(\d{3})([ -])(.*)$/.exec(line);
      if (!m) continue;
      this.lines.push({ code: parseInt(m[1], 10), text: m[3] });
      if (m[2] === ' ') {
        const resp = {
          code: parseInt(m[1], 10),
          lines: this.lines.slice(),
          text: this.lines.map((x) => x.text).join('\n')
        };
        this.lines = [];
        if (this.waiter) {
          const w = this.waiter; this.waiter = null; w.resolve(resp);
        } else {
          this.queue.push(resp);
        }
      }
    }
  }

  readResponse() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.closed) return Promise.reject(new Error('SMTP 连接已关闭'));
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; });
  }

  writeRaw(data) {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('SMTP 连接已关闭'));
      this.socket.write(data, 'utf8', (err) => (err ? reject(err) : resolve()));
    });
  }

  sendCommand(line) {
    return this.writeRaw(line + '\r\n');
  }

  async command(line, allowed, label) {
    await this.sendCommand(line);
    const resp = await this.readResponse();
    if (allowed && !allowed.includes(resp.code)) {
      throw new Error((label || line.split(' ')[0]) + ' failed: ' + resp.code + ' ' + resp.text.slice(0, 180));
    }
    return resp;
  }

  async upgradeTls(host, rejectUnauthorized) {
    this.socket.removeAllListeners('data');
    this.socket.removeAllListeners('error');
    this.socket.removeAllListeners('close');
    this.socket.removeAllListeners('timeout');
    const raw = this.socket;
    const tlsSocket = tls.connect({
      socket: raw,
      servername: host,
      rejectUnauthorized: rejectUnauthorized !== false
    });
    await new Promise((resolve, reject) => {
      const onErr = (err) => { tlsSocket.removeListener('secureConnect', onOk); reject(err); };
      const onOk = () => { tlsSocket.removeListener('error', onErr); resolve(); };
      tlsSocket.once('error', onErr);
      tlsSocket.once('secureConnect', onOk);
    });
    this._bind(tlsSocket);
  }

  close() {
    this.closed = true;
    try { this.socket.end(); } catch (e) { /* ignore */ }
    try { this.socket.destroy(); } catch (e) { /* ignore */ }
  }

  _fail(err) {
    if (this.closed) return;
    this.closed = true;
    if (this.waiter) {
      const w = this.waiter; this.waiter = null; w.reject(err);
    }
    try { this.socket.destroy(); } catch (e) { /* ignore */ }
  }
}

function connectSocket(cfg, timeoutMs) {
  return new Promise((resolve, reject) => {
    const host = cfg.host;
    const port = parseInt(cfg.port, 10) || (cfg.secure ? 465 : 587);
    let socket;
    try {
      if (cfg.secure) {
        socket = tls.connect({
          host, port, servername: host,
          rejectUnauthorized: cfg.rejectUnauthorized !== false
        });
      } else {
        socket = net.connect({ host, port });
      }
    } catch (e) { return reject(e); }
    const event = cfg.secure ? 'secureConnect' : 'connect';
    const timer = setTimeout(() => {
      try { socket.destroy(); } catch (e) { /* ignore */ }
      reject(new Error('SMTP connect timeout'));
    }, timeoutMs);
    const onError = (err) => { clearTimeout(timer); reject(err); };
    socket.once('error', onError);
    socket.once(event, () => {
      clearTimeout(timer);
      socket.removeListener('error', onError);
      resolve(socket);
    });
  });
}

async function smtpSend(cfg, item) {
  const timeoutMs = Math.max(5000, parseInt(cfg.timeoutMs, 10) || 20000);
  const socket = await connectSocket(cfg, timeoutMs);
  const session = new SmtpSession(socket, { timeoutMs });
  try {
    const greeting = await session.readResponse();
    if (greeting.code !== 220) throw new Error('SMTP greeting failed: ' + greeting.code);
    const helo = sanitizeHeader(cfg.helo || 'zforum.' + (os.hostname() || 'localhost')).replace(/[^A-Za-z0-9.\-\[\]:]/g, '');
    let ehlo = await session.command('EHLO ' + helo, [250], 'EHLO');
    let caps = ehlo.lines.map((l) => l.text.toUpperCase()).join('\n');
    if (!cfg.secure && cfg.starttls !== false && caps.includes('STARTTLS')) {
      await session.command('STARTTLS', [220], 'STARTTLS');
      await session.upgradeTls(cfg.host, cfg.rejectUnauthorized);
      ehlo = await session.command('EHLO ' + helo, [250], 'EHLO(TLS)');
      caps = ehlo.lines.map((l) => l.text.toUpperCase()).join('\n');
    } else if (!cfg.secure && cfg.starttls === true) {
      throw new Error('SMTP 服务器不支持 STARTTLS，但配置要求必须加密');
    }
    if (cfg.user) {
      let authed = false;
      if (caps.includes('PLAIN') || !caps.includes('LOGIN')) {
        const token = Buffer.from('\0' + cfg.user + '\0' + (cfg.pass || ''), 'utf8').toString('base64');
        const r = await session.command('AUTH PLAIN ' + token, null, 'AUTH PLAIN');
        if (r.code === 235) authed = true;
        else if (!caps.includes('LOGIN')) throw new Error('SMTP auth failed: ' + r.code + ' ' + r.text.slice(0, 120));
      }
      if (!authed && caps.includes('LOGIN')) {
        await session.command('AUTH LOGIN', [334], 'AUTH LOGIN');
        await session.command(Buffer.from(cfg.user, 'utf8').toString('base64'), [334], 'AUTH user');
        await session.command(Buffer.from(cfg.pass || '', 'utf8').toString('base64'), [235], 'AUTH pass');
        authed = true;
      }
      if (!authed) throw new Error('SMTP 认证失败');
    }
    const fromEmail = cfg.fromEmail || extractEmail(cfg.from);
    if (!fromEmail) throw new Error('邮件发件人未配置');
    await session.command('MAIL FROM:<' + fromEmail + '>', [250], 'MAIL FROM');
    await session.command('RCPT TO:<' + extractEmail(item.to) + '>', [250, 251], 'RCPT TO');
    await session.command('DATA', [354], 'DATA');
    const mime = buildMime(item, cfg);
    await session.writeRaw(dotStuff(mime) + '\r\n.\r\n');
    const done = await session.readResponse();
    if (done.code !== 250) throw new Error('SMTP DATA failed: ' + done.code + ' ' + done.text.slice(0, 160));
    try { await session.command('QUIT', [221], 'QUIT'); } catch (e) { /* ignore quit errors */ }
  } finally {
    session.close();
  }
}

class Mailer {
  constructor(cfg) {
    this.cfg = cfg;
    this.queueFile = cfg.mailQueueFile || path.join(cfg.dataDir, 'mail-queue.json');
    this.outboxDir = cfg.mailOutboxDir || path.join(cfg.dataDir, 'mail-outbox');
    this.configFile = cfg.mailConfigFile || path.join(cfg.dataDir, 'mail-config.json');
    this.items = [];
    this._processing = null;
    this._rerun = false;
    this._saveTimer = null;
    this.load();
    ensureDir(this.outboxDir);
    this._timer = setInterval(() => { this.processQueue().catch(() => {}); }, 60000);
    if (this._timer.unref) this._timer.unref();
  }

  load() {
    try {
      if (fs.existsSync(this.queueFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.queueFile, 'utf8'));
        this.items = Array.isArray(parsed.items) ? parsed.items : [];
      }
    } catch (e) {
      this.items = [];
    }
    if (!this.items.length && fs.existsSync(this.queueFile)) {
      // 文件可能损坏：先备份再使用空队列，避免静默覆盖
      try { fs.copyFileSync(this.queueFile, this.queueFile + '.broken-' + Date.now()); } catch (e) { /* ignore */ }
    }
  }

  _queueLimit() {
    const n = parseInt(this.cfg.mailQueueMax || process.env.ZF_MAIL_QUEUE_MAX || '5000', 10);
    return Number.isFinite(n) && n >= 100 ? Math.min(n, 50000) : 5000;
  }

  _trimQueue() {
    const limit = this._queueLimit();
    if (this.items.length <= limit) return;
    const overflow = this.items.length - limit;
    let removed = 0;
    const keep = [];
    for (const it of this.items) {
      if (removed < overflow && (it.status === 'sent' || it.status === 'failed')) { removed += 1; continue; }
      keep.push(it);
    }
    this.items = keep.length > limit ? keep.slice(-limit) : keep;
  }

  save() {
    ensureDir(path.dirname(this.queueFile));
    this._trimQueue();
    const tmp = this.queueFile + '.tmp-' + process.pid;
    const payload = {
      version: 1,
      updatedAt: nowIso(),
      items: this.items
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 1), 'utf8');
    fs.renameSync(tmp, this.queueFile);
  }

  getConfig() {
    let fileCfg = {};
    try {
      if (fs.existsSync(this.configFile)) {
        fileCfg = JSON.parse(fs.readFileSync(this.configFile, 'utf8').replace(/^\uFEFF/, '')) || {};
      }
    } catch (e) {
      fileCfg = { _parseError: String(e && e.message || e) };
    }
    const env = process.env;
    const pick = (envKey, fileKey, fallback) => {
      if (env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
      if (fileCfg[fileKey] !== undefined && fileCfg[fileKey] !== '') return fileCfg[fileKey];
      return fallback;
    };
    const secureDefault = fileCfg.port === 465 || (!fileCfg.port && fileCfg.secure !== false);
    const secure = envBool(env.ZF_SMTP_SECURE, envBool(fileCfg.secure, !!secureDefault));
    let mode = String(pick('ZF_MAIL_MODE', 'mode', '')).trim().toLowerCase();
    if (!mode) mode = (fileCfg.enabled === false) ? 'outbox' : (pick('ZF_SMTP_HOST', 'host', '') ? 'smtp' : 'outbox');
    const cfg = {
      mode,
      enabled: fileCfg.enabled !== false,
      host: String(pick('ZF_SMTP_HOST', 'host', '')).trim(),
      port: parseInt(pick('ZF_SMTP_PORT', 'port', secure ? 465 : 587), 10) || (secure ? 465 : 587),
      secure,
      starttls: envBool(env.ZF_SMTP_STARTTLS, envBool(fileCfg.starttls, !secure)),
      rejectUnauthorized: envBool(env.ZF_SMTP_REJECT_UNAUTHORIZED, fileCfg.rejectUnauthorized !== false),
      user: String(pick('ZF_SMTP_USER', 'user', '')).trim(),
      pass: String(pick('ZF_SMTP_PASS', 'pass', '')),
      from: String(pick('ZF_MAIL_FROM', 'from', '')).trim(),
      fromEmail: String(pick('ZF_MAIL_FROM_EMAIL', 'fromEmail', '')).trim(),
      fromName: String(pick('ZF_MAIL_FROM_NAME', 'fromName', '星栈开发平台 社区')).trim(),
      replyTo: String(pick('ZF_MAIL_REPLY_TO', 'replyTo', '')).trim(),
      masterEmail: String(pick('ZF_MASTER_EMAIL', 'masterEmail', '')).trim(),
      helo: String(pick('ZF_SMTP_HELO', 'helo', '')).trim(),
      timeoutMs: parseInt(pick('ZF_SMTP_TIMEOUT_MS', 'timeoutMs', 20000), 10) || 20000,
      concurrency: Math.min(32, Math.max(1, parseInt(pick('ZF_MAIL_CONCURRENCY', 'concurrency', '4'), 10) || 4)),
      _parseError: fileCfg._parseError || ''
    };
    if (!cfg.fromEmail && cfg.from) cfg.fromEmail = extractEmail(cfg.from);
    return cfg;
  }

  isSmtpConfigured(cfg) {
    const c = cfg || this.getConfig();
    return c.enabled && c.mode !== 'outbox' && !!c.host && !!(c.fromEmail || extractEmail(c.from));
  }

  masterAddress(host, cfg) {
    const c = cfg || this.getConfig();
    return c.masterEmail || c.replyTo || c.fromEmail || extractEmail(c.from) || ('webmaster@' + (host || 'localhost'));
  }

  _makeItem(payload) {
    const id = 'mail-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
    return {
      id,
      to: sanitizeHeader(payload.to),
      replyTo: sanitizeHeader(payload.replyTo || ''),
      subject: sanitizeHeader(payload.subject || '(无主题)').slice(0, 180),
      text: String(payload.text == null ? '' : payload.text).slice(0, 20000),
      html: String(payload.html == null ? '' : payload.html).slice(0, 120000),
      kind: sanitizeHeader(payload.kind || 'general').slice(0, 40),
      meta: payload.meta || {},
      createdAt: nowIso(),
      status: 'queued',
      attempts: 0,
      lastError: '',
      nextAttemptAt: '',
      sentAt: ''
    };
  }

  enqueue(payload) {
    const item = this._makeItem(payload);
    this.items.push(item);
    this._trimQueue();
    this.save();
    this._writeEml(item);
    setImmediate(() => { this.processQueue().catch(() => {}); });
    return this.view(item);
  }

  // 批量入队：只写一次队列文件、只调度一次队列处理，供站点推送邮件等大批量扇出场景使用
  enqueueBatch(payloads) {
    const list = Array.isArray(payloads) ? payloads : [];
    if (!list.length) return [];
    const items = list.map((p) => this._makeItem(p));
    for (const item of items) this.items.push(item);
    this._trimQueue();
    this.save();
    for (const item of items) this._writeEml(item, { skipCleanup: true });
    this._cleanupOutbox();
    setImmediate(() => { this.processQueue().catch(() => {}); });
    return items.map((it) => this.view(it));
  }

  _writeEml(item, opts) {
    try {
      ensureDir(this.outboxDir);
      const cfg = this.getConfig();
      const mime = buildMime(item, cfg);
      const file = path.join(this.outboxDir, item.id + '.eml');
      fs.writeFileSync(file, mime, 'utf8');
      if (!(opts && opts.skipCleanup)) this._cleanupOutbox();
    } catch (e) { /* 留存 .eml 失败不影响队列 */ }
  }

  _cleanupOutbox() {
    try {
      const files = fs.readdirSync(this.outboxDir).filter((f) => f.endsWith('.eml')).map((f) => {
        const full = path.join(this.outboxDir, f);
        try { return { full, mtime: fs.statSync(full).mtimeMs }; } catch (e) { return null; }
      }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
      for (const old of files.slice(150)) { try { fs.unlinkSync(old.full); } catch (e) { /* ignore */ } }
    } catch (e) { /* ignore cleanup errors */ }
  }

  async processQueue() {
    if (this._processing) { this._rerun = true; return this._processing; }
    this._processing = (async () => {
      for (;;) {
        this._rerun = false;
        const cfg = this.getConfig();
        if (!this.isSmtpConfigured(cfg)) {
          let changed = false;
          for (const item of this.items) {
            if (item.status === 'sent' || item.status === 'failed') continue;
            if (item.status !== 'waiting_smtp') { item.status = 'waiting_smtp'; item.lastError = ''; changed = true; }
          }
          if (changed) this.save();
          break;
        }
        const now = Date.now();
        const batch = this.items.filter((item) => item.status !== 'sent' && !(item.nextAttemptAt && Date.parse(item.nextAttemptAt) > now));
        if (!batch.length) break;
        let cursor = 0;
        let processed = 0;
        let changed = false;
        const concurrency = Math.min(Math.max(1, cfg.concurrency || 4), batch.length);
        const workers = [];
        for (let w = 0; w < concurrency; w += 1) {
          workers.push((async () => {
            for (;;) {
              const idx = cursor;
              cursor += 1;
              if (idx >= batch.length) return;
              const item = batch[idx];
              if (item.status === 'waiting_smtp') item.status = 'queued';
              item.attempts = (item.attempts || 0) + 1;
              try {
                await smtpSend(cfg, item);
                item.status = 'sent';
                item.sentAt = nowIso();
                item.lastError = '';
                item.nextAttemptAt = '';
                if (item.kind === 'password_reset') {
                  item.text = '[已发送；密码重置令牌内容已隐藏]';
                  item.html = '';
                } else if (item.kind === 'site_push') {
                  item.text = '[站点推送邮件已发送]';
                  item.html = '';
                }
                changed = true;
              } catch (e) {
                const msg = String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 300);
                item.lastError = msg;
                if (item.attempts >= 5) {
                  item.status = 'failed';
                  item.nextAttemptAt = '';
                } else {
                  item.status = 'queued';
                  const delay = Math.min(3600000, 30000 * Math.pow(2, item.attempts - 1));
                  item.nextAttemptAt = new Date(Date.now() + delay).toISOString();
                }
                changed = true;
              }
              processed += 1;
              if (changed && processed % 10 === 0) this.save();
            }
          })());
        }
        await Promise.all(workers);
        if (changed) this.save();
        if (!this._rerun) break;
      }
      return this.status();
    })().finally(() => { this._processing = null; });
    return this._processing;
  }

  async flushQueue() {
    for (const item of this.items) {
      if (item.status === 'failed' || item.status === 'queued' || item.status === 'waiting_smtp') {
        item.nextAttemptAt = '';
      }
    }
    return this.processQueue();
  }

  view(item) {
    return {
      id: item.id, to: item.to, subject: item.subject, kind: item.kind,
      status: item.status, attempts: item.attempts, lastError: item.lastError || '',
      createdAt: item.createdAt, sentAt: item.sentAt || '', nextAttemptAt: item.nextAttemptAt || ''
    };
  }

  status() {
    const cfg = this.getConfig();
    const counts = { queued: 0, waiting_smtp: 0, sent: 0, failed: 0 };
    for (const it of this.items) counts[it.status] = (counts[it.status] || 0) + 1;
    return {
      smtpConfigured: this.isSmtpConfigured(cfg),
      mode: cfg.mode,
      host: cfg.host || '',
      port: cfg.port,
      secure: !!cfg.secure,
      starttls: !!cfg.starttls,
      authConfigured: !!cfg.user,
      from: cfg.from || cfg.fromEmail || '',
      fromEmail: cfg.fromEmail || extractEmail(cfg.from),
      masterEmail: cfg.masterEmail || '',
      concurrency: cfg.concurrency || 4,
      configFile: this.configFile,
      parseError: cfg._parseError || '',
      counts,
      recent: this.items.slice(-20).reverse().map((it) => this.view(it))
    };
  }

  close() {
    if (this._timer) clearInterval(this._timer);
    try { this.save(); } catch (e) { /* ignore */ }
  }
}

module.exports = { Mailer, smtpSend, buildMime, extractEmail, escapeHtml, sanitizeHeader };
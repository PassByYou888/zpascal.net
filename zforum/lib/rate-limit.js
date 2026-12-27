'use strict';

/**
 * example.com 全站访问保护（人机识别 + 分级限流）
 *
 * 设计目标：保护“真人正常点击”，重点拦截脚本批量抓取 / 高频轰炸爬虫。
 * - 真人校验：浏览器加载全站脚本 /assets/zsite-human.js，完成一次轻量 SHA-256 工作量证明（PoW）
 *   后拿到 HttpOnly 签名 Cookie `zf_hp`（12 小时有效，不绑定 IP，多人共用 NAT 不会互相误伤）；
 * - 真人通道：持有效 `zf_hp` 的浏览器按“通行证”限流，短时突发 12 次页面点击、持续补充 1 次/秒，
 *   正常连续点链接、翻页、后退不会触发保护页；
 * - 无通行证通道：未执行 JS 的脚本/爬虫每 IP 仅 2 次突发、0.5 次/秒补充，很快进入保护页；
 * - 每 IP 兜底熔断：同一 IP 所有通行证合计突发 30 次、持续补充 2 次/秒，防同一 IP 大量伪造令牌轰炸；
 * - 计数范围：页面文档导航（GET）与页面表单提交（POST 等），静态资源、/api/* 后台接口/轮询/SSE、
 *   管理运维接口、下载上传文件均不计入；
 * - 服务器自身 3xx 跳转（登录后跳转、补斜杠、登录页重定向等）不消耗额度；
 * - 超限返回 429 独立保护页（无外链、中英文自动切换、明暗主题、手机适配）。
 */

const crypto = require('crypto');

const DEFAULT_WINDOW_MS = 1000;

function normalizeIp(req) {
  let ip = (req && req.socket && req.socket.remoteAddress) || 'unknown';
  ip = String(ip || 'unknown');
  if (ip.indexOf('::ffff:') === 0) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  return ip || 'unknown';
}

/** 令牌桶：capacity 突发容量，refillPerSec 每秒补充令牌数。 */
class TokenBucketLimiter {
  constructor(opts) {
    opts = opts || {};
    this.capacity = Number(opts.capacity) > 0 ? Number(opts.capacity) : 12;
    this.refillPerSec = Number(opts.refillPerSec) > 0 ? Number(opts.refillPerSec) : 1;
    this.maxEntries = Math.max(1000, parseInt(opts.maxEntries, 10) || 100000);
    this.buckets = new Map(); // key -> { tokens, at }
    this._timer = setInterval(() => this.prune(), 60000);
    if (this._timer.unref) this._timer.unref();
  }

  _refill(b, t) {
    if (t > b.at) {
      b.tokens = Math.min(this.capacity, b.tokens + ((t - b.at) / 1000) * this.refillPerSec);
      b.at = t;
    }
  }

  take(key, now) {
    const k = String(key || 'unknown');
    const t = typeof now === 'number' ? now : Date.now();
    let b = this.buckets.get(k);
    if (!b) {
      if (this.buckets.size >= this.maxEntries) this.prune(t);
      b = { tokens: this.capacity, at: t };
      this.buckets.set(k, b);
    }
    this._refill(b, t);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, remaining: b.tokens, retryAfterMs: 0 };
    }
    const need = 1 - b.tokens;
    const retryAfterMs = Math.max(1, Math.ceil((need / this.refillPerSec) * 1000));
    return { allowed: false, remaining: b.tokens, retryAfterMs };
  }

  /** 退回 1 枚令牌（用于服务器自身 3xx 跳转 / 回滚已扣的通道令牌）。 */
  refund(key, now) {
    const k = String(key || 'unknown');
    const t = typeof now === 'number' ? now : Date.now();
    const b = this.buckets.get(k);
    if (!b) return;
    this._refill(b, t);
    b.tokens = Math.min(this.capacity, b.tokens + 1);
  }

  prune(now) {
    const t = typeof now === 'number' ? now : Date.now();
    for (const [k, b] of this.buckets) {
      this._refill(b, t);
      // 已回满的桶与“不存在”等价，可直接释放内存
      if (b.tokens >= this.capacity - 0.001) this.buckets.delete(k);
    }
    if (this.buckets.size >= this.maxEntries) {
      const extra = this.buckets.size - Math.floor(this.maxEntries * 0.8);
      let i = 0;
      for (const k of this.buckets.keys()) {
        if (i++ >= extra) break;
        this.buckets.delete(k);
      }
    }
  }

  close() {
    if (this._timer) clearInterval(this._timer);
  }
}

/** 人机通行证：签名挑战（SHA-256 PoW）+ 签名 HttpOnly Cookie，不保存服务器会话。 */
class HumanGuard {
  constructor(secret, opts) {
    opts = opts || {};
    this.secret = String(secret || '') || crypto.randomBytes(32).toString('hex');
    this.ttlMs = parseInt(opts.ttlMs, 10) || 12 * 3600 * 1000;
    this.challengeTtlMs = parseInt(opts.challengeTtlMs, 10) || 120000;
    this.difficulty = Math.min(5, Math.max(2, parseInt(opts.difficulty, 10) || 3));
    this.used = new Map(); // nonce -> exp（防同一挑战重放）
    this.maxUsed = 50000;
    this._timer = setInterval(() => this.prune(), 60000);
    if (this._timer.unref) this._timer.unref();
  }

  _mac(scope, data) {
    return crypto.createHmac('sha256', this.secret).update(scope + ':' + data).digest('base64url');
  }

  _same(a, b) {
    const ba = Buffer.from(String(a || ''), 'utf8');
    const bb = Buffer.from(String(b || ''), 'utf8');
    if (ba.length !== bb.length) return false;
    try { return crypto.timingSafeEqual(ba, bb); } catch (e) { return false; }
  }

  _uaHash(ua) {
    return crypto.createHash('sha256').update('ua:' + String(ua || '').slice(0, 300)).digest('hex').slice(0, 12);
  }

  /** 发放一次性挑战（无需服务器存储，签名+过期时间+nonce 已使用表）。 */
  issueChallenge(now) {
    const t = typeof now === 'number' ? now : Date.now();
    const payload = {
      v: 1,
      n: crypto.randomBytes(12).toString('hex'),
      d: this.difficulty,
      e: t + this.challengeTtlMs
    };
    const enc = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return {
      challenge: enc + '.' + this._mac('hchal', enc),
      difficulty: payload.d,
      expires: payload.e
    };
  }

  /** 校验挑战答案，通过则签发新的 12 小时通行证（返回 token / exp）。 */
  verifyChallenge(challenge, solution, ua, now) {
    const t = typeof now === 'number' ? now : Date.now();
    if (typeof challenge !== 'string' || challenge.length < 12 || challenge.length > 1024) return null;
    const dot = challenge.lastIndexOf('.');
    if (dot <= 0) return null;
    const enc = challenge.slice(0, dot);
    const sig = challenge.slice(dot + 1);
    if (!this._same(sig, this._mac('hchal', enc))) return null;
    let p;
    try { p = JSON.parse(Buffer.from(enc, 'base64url').toString('utf8')); } catch (e) { return null; }
    if (!p || p.v !== 1 || !/^[a-f0-9]{16,64}$/.test(String(p.n || ''))) return null;
    if (!(Number(p.e) > t) || Number(p.e) > t + this.challengeTtlMs + 5000) return null;
    const d = Number(p.d);
    if (!Number.isInteger(d) || d < 1 || d > 5) return null;
    if (this.used.has(p.n)) return null;
    const solStr = String(solution == null ? '' : solution);
    if (!/^\d{1,9}$/.test(solStr)) return null;
    const sol = Number(solStr);
    const digest = crypto.createHash('sha256').update(challenge + ':' + sol, 'utf8').digest('hex');
    if (!digest.startsWith('0'.repeat(d))) return null;
    // 标记 nonce 已用（同一挑战只能领取一次通行证）
    if (this.used.size >= this.maxUsed) this.prune();
    this.used.set(p.n, Number(p.e) || (t + this.challengeTtlMs));
    return this.issueToken(ua, t);
  }

  issueToken(ua, now) {
    const t = typeof now === 'number' ? now : Date.now();
    const payload = {
      v: 1,
      id: crypto.randomBytes(12).toString('hex'),
      iat: t,
      exp: t + this.ttlMs,
      u: this._uaHash(ua)
    };
    const enc = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return {
      token: enc + '.' + this._mac('human', enc),
      id: payload.id,
      exp: payload.exp,
      maxAgeSec: Math.floor(this.ttlMs / 1000)
    };
  }

  /** 校验 HttpOnly 通行证 Cookie；返回 { id, exp } 或 null。 */
  verifyToken(token, ua, now) {
    const t = typeof now === 'number' ? now : Date.now();
    if (typeof token !== 'string' || token.length < 12 || token.length > 1024) return null;
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return null;
    const enc = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    if (!this._same(sig, this._mac('human', enc))) return null;
    let p;
    try { p = JSON.parse(Buffer.from(enc, 'base64url').toString('utf8')); } catch (e) { return null; }
    if (!p || p.v !== 1 || !/^[a-f0-9]{16,64}$/.test(String(p.id || ''))) return null;
    if (!(Number(p.exp) > t)) return null;
    if (!this._same(String(p.u || ''), this._uaHash(ua))) return null;
    return { id: p.id, iat: Number(p.iat) || 0, exp: Number(p.exp) || 0 };
  }

  prune(now) {
    const t = typeof now === 'number' ? now : Date.now();
    for (const [n, exp] of this.used) {
      if (!(exp > t)) this.used.delete(n);
    }
    if (this.used.size >= this.maxUsed) {
      const extra = this.used.size - Math.floor(this.maxUsed * 0.8);
      let i = 0;
      for (const n of this.used.keys()) {
        if (i++ >= extra) break;
        this.used.delete(n);
      }
    }
  }

  close() {
    if (this._timer) clearInterval(this._timer);
  }
}

/** 分级点击保护：真人通行证通道 + 无通行证通道 + 每 IP 兜底熔断。 */
class AdaptiveClickGuard {
  constructor(opts) {
    opts = opts || {};
    this.humanBuckets = new TokenBucketLimiter({
      capacity: Number(opts.humanCapacity) || 12,
      refillPerSec: Number(opts.humanRefillPerSec) || 1
    });
    this.anonBuckets = new TokenBucketLimiter({
      capacity: Number(opts.anonCapacity) || 2,
      refillPerSec: Number(opts.anonRefillPerSec) || 0.5
    });
    this.ipBuckets = new TokenBucketLimiter({
      capacity: Number(opts.ipCapacity) || 30,
      refillPerSec: Number(opts.ipRefillPerSec) || 2
    });
  }

  hit(info, now) {
    info = info || {};
    const t = typeof now === 'number' ? now : Date.now();
    const ip = String(info.ip || 'unknown');
    const humanId = info.humanId ? String(info.humanId) : '';
    const isHuman = !!humanId;
    const laneKind = isHuman ? 'human' : 'anon';
    const laneKey = isHuman ? ('h:' + humanId) : ('a:' + ip);
    const laneBucket = isHuman ? this.humanBuckets : this.anonBuckets;
    const laneRes = laneBucket.take(laneKey, t);
    if (!laneRes.allowed) {
      return this._deny(isHuman ? 'human' : 'anon', isHuman ? 'human_burst' : 'human_check', laneRes.retryAfterMs);
    }
    const ipKey = 'i:' + ip;
    const ipRes = this.ipBuckets.take(ipKey, t);
    if (!ipRes.allowed) {
      laneBucket.refund(laneKey, t);
      return this._deny('ip', 'ip_flood', ipRes.retryAfterMs);
    }
    return {
      allowed: true,
      lane: laneKind,
      reason: 'ok',
      laneKind,
      laneKey,
      ipKey,
      retryAfterMs: 0,
      retryAfterSec: 0
    };
  }

  _deny(lane, reason, retryAfterMs) {
    const ms = Math.max(200, Math.round(Number(retryAfterMs) || 1000));
    return {
      allowed: false,
      lane,
      reason,
      retryAfterMs: ms,
      retryAfterSec: Math.max(1, Math.ceil(ms / 1000))
    };
  }

  /** 服务器自身 3xx 跳转：把本次消耗的通道令牌与 IP 兜底令牌都退回。 */
  refund(verdict) {
    if (!verdict || !verdict.allowed) return;
    if (verdict.laneKind === 'human') this.humanBuckets.refund(verdict.laneKey);
    else this.anonBuckets.refund(verdict.laneKey);
    if (verdict.ipKey) this.ipBuckets.refund(verdict.ipKey);
  }

  close() {
    this.humanBuckets.close();
    this.anonBuckets.close();
    this.ipBuckets.close();
  }
}

const ASSET_EXT_RE = /\.(?:css|js|mjs|cjs|map|png|jpg|jpeg|gif|webp|svg|ico|avif|bmp|woff|woff2|ttf|otf|eot|mp4|webm|mov|mp3|wav|ogg|flac|zip|7z|rar|gz|tgz|tar|bz2|xz|exe|msi|msix|apk|dmg|pkg|deb|rpm|pdf|json|xml|txt|webmanifest|wasm|bin|sha256|sha512|asc|sig)$/i;

function isAssetPath(pathname) {
  const p = String(pathname || '/');
  if (p === '/favicon.ico' || p === '/robots.txt' || p === '/sitemap.xml' || p === '/llms.txt') return true;
  if (p.indexOf('/.well-known/') === 0) return true;
  if (/^\/(?:forum\/|admin\/)?assets\//i.test(p)) return true;
  if (/^(?:\/forum)?\/downloads?\//i.test(p)) return true;
  if (/^\/(?:uploads?|files?|avatars?)\//i.test(p)) return true;
  if (ASSET_EXT_RE.test(p)) return true;
  return false;
}

function shouldCountClick(method, pathname) {
  const m = String(method || 'GET').toUpperCase();
  const p = String(pathname || '/');
  if (m === 'OPTIONS' || m === 'HEAD') return false;
  // 后台接口、人机校验接口、自动轮询、SSE、运维/搜索/订阅接口：不占用“点击”额度
  if (p.indexOf('/api/') === 0 || p.indexOf('/forum/api/') === 0 || p.indexOf('/admin/api/') === 0) return false;
  // 静态资源、下载、文件、站点验证等
  if (isAssetPath(p)) return false;
  // 健康检查/公开统计/登录注册页的 GET（运维监测与 zops snapshot）：不占用页面点击额度；POST 仍计入
  if (m === 'GET' && (p === '/forum/health' || p === '/forum/stats' || p === '/forum/login' || p === '/forum/register')) return false;
  // 页面文档导航（含 .html / 目录 / 论坛页面）以及页面表单提交
  return true;
}

function retryPathFor(req) {
  const m = String((req && req.method) || 'GET').toUpperCase();
  if (m === 'GET' || m === 'HEAD') {
    const raw = String((req && req.url) || '/');
    return raw.charAt(0) === '/' ? raw : '/';
  }
  const ref = String((req && req.headers && req.headers.referer) || '');
  if (ref) {
    try {
      const u = new URL(ref);
      if (u.host === (req.headers.host || u.host)) return u.pathname + u.search;
    } catch (e) { /* ignore */ }
  }
  return '/';
}

function renderProtectPage(retryPath, opts) {
  opts = opts || {};
  const safeRetry = String(retryPath || '/').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rawWait = Number(opts.waitMs);
  const waitMs = Math.min(5000, Math.max(800, Number.isFinite(rawWait) ? Math.round(rawWait) : 1500));
  const waitSec = Math.max(1, Math.ceil(waitMs / 1000));
  return `<!doctype html>
<html lang="zh-CN" data-theme="light" data-lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>访问太快了 · example.com</title>
<script>
(function(){
  try {
    var t = localStorage.getItem('zstudio-theme');
    if (t !== 'dark' && t !== 'light') t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
  try {
    var q = new URLSearchParams(location.search).get('lang');
    var saved = null;
    try { saved = localStorage.getItem('zstudio-lang'); } catch (e0) {}
    var l = null;
    if (q === 'zh' || q === 'en') l = q;
    else if (saved === 'zh' || saved === 'en') l = saved;
    else {
      var p = '';
      try { p = (navigator.languages && navigator.languages.length && navigator.languages[0]) || navigator.language || ''; } catch (e2) {}
      p = String(p || '').toLowerCase().replace(/_/g, '-');
      var isZh = p === 'zh' || p === 'zh-cn' || p === 'zh-hans' || p.indexOf('zh-hans-') === 0 || p === 'zh-sg' || p === 'zh-my';
      l = isZh ? 'zh' : 'en';
    }
    document.documentElement.setAttribute('data-lang', l);
    if (l === 'en') {
      document.documentElement.setAttribute('lang', 'en');
      document.title = 'Slow down · example.com';
    }
  } catch (e3) {}
})();
</script>
<style>
:root { color-scheme: light; --bg:#f0ede4; --bg2:#e4f1de; --card:#fffdf8; --text:#14201b; --muted:#56645d; --line:rgba(12,18,16,.12); --soft:rgba(12,18,16,.045); --accent:#c9f25d; --jade:#176b56; --jade-soft:rgba(23,107,86,.1); --ring:#176b56; --shadow:0 28px 70px rgba(12,18,16,.14); --btn-text:#0c1210; }
html[data-theme="dark"] { color-scheme: dark; --bg:#0c1310; --bg2:#12201a; --card:#14201d; --text:#eef3ef; --muted:#a3b0a9; --line:rgba(255,255,255,.14); --soft:rgba(255,255,255,.055); --accent:#c9f25d; --jade:#6ad3ad; --jade-soft:rgba(106,211,173,.12); --ring:#6ad3ad; --shadow:0 30px 80px rgba(0,0,0,.45); --btn-text:#0c1210; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
html[data-lang="zh"] .rl-en { display: none !important; }
html[data-lang="en"] .rl-zh { display: none !important; }
body { min-height: 100vh; min-height: 100dvh; font-family: "Segoe UI Variable","Segoe UI","Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif; color: var(--text); background: radial-gradient(1100px 620px at 12% -8%, var(--bg2), transparent 62%), radial-gradient(900px 620px at 100% 108%, var(--jade-soft), transparent 62%), var(--bg); display: flex; align-items: center; justify-content: center; padding: 28px 18px; line-height: 1.6; -webkit-font-smoothing: antialiased; }
.rl-shell { width: 100%; max-width: 660px; }
.rl-card { background: var(--card); border: 1px solid var(--line); border-radius: 26px; box-shadow: var(--shadow); padding: 30px 32px 26px; position: relative; overflow: hidden; }
.rl-card::before { content: ""; position: absolute; inset: 0 0 auto 0; height: 5px; background: linear-gradient(90deg, var(--accent), var(--jade)); }
.rl-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 26px; }
.rl-brand { display: inline-flex; align-items: center; gap: 10px; font-weight: 800; letter-spacing: -.02em; font-size: 15px; color: var(--text); }
.rl-mark { width: 30px; height: 30px; border-radius: 9px; background: var(--accent); color: #0c1210; display: inline-flex; align-items: center; justify-content: center; font-weight: 900; font-size: 17px; box-shadow: inset 0 0 0 1px rgba(12,18,16,.12); }
.rl-brand small { font-weight: 600; color: var(--muted); font-size: 12px; letter-spacing: .02em; }
.rl-status { font-family: "Cascadia Mono","SFMono-Regular",Consolas,monospace; font-size: 11px; font-weight: 700; letter-spacing: .08em; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--line); background: var(--soft); color: var(--muted); white-space: nowrap; }
.rl-hero { display: flex; align-items: center; gap: 24px; }
.rl-dial { flex: 0 0 auto; width: 112px; height: 112px; border-radius: 50%; border: 7px solid var(--jade-soft); position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; background: radial-gradient(circle at 50% 42%, var(--soft), transparent 68%); }
.rl-dial::before { content: ""; position: absolute; inset: -7px; border-radius: 50%; border: 7px solid transparent; border-top-color: var(--ring); border-right-color: var(--ring); transform: rotate(18deg); }
.rl-dial svg { width: 42px; height: 42px; color: var(--jade); display: block; }
.rl-dial span { margin-top: 4px; font-size: 8.5px; letter-spacing: .1em; font-weight: 800; color: var(--muted); text-transform: uppercase; }
.rl-copy { min-width: 0; }
.rl-kicker { margin: 0 0 6px; font-size: 12px; font-weight: 800; letter-spacing: .12em; color: var(--jade); text-transform: uppercase; }
h1 { margin: 0 0 10px; font-size: clamp(25px, 5vw, 32px); line-height: 1.2; letter-spacing: -.035em; font-weight: 850; color: var(--text); }
.rl-lead { margin: 0; color: var(--muted); font-size: 14.5px; line-height: 1.75; }
.rl-note { margin: 22px 0 0; padding: 16px 18px; border-radius: 16px; border: 1px solid var(--line); background: var(--soft); display: grid; gap: 11px; }
.rl-note-row { display: flex; gap: 11px; align-items: flex-start; font-size: 13.5px; color: var(--text); line-height: 1.55; }
.rl-dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--jade); margin-top: 6px; box-shadow: 0 0 0 3px var(--jade-soft); }
.rl-note-row b { font-weight: 750; }
.rl-note-row span { color: var(--muted); }
.rl-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 24px; }
.rl-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px; border-radius: 13px; text-decoration: none; font-family: inherit; font-size: 14px; font-weight: 800; letter-spacing: -.01em; border: 1px solid transparent; cursor: pointer; transition: transform .15s ease, opacity .15s ease, background .15s ease; }
.rl-btn:active { transform: translateY(1px); }
.rl-btn.primary { background: var(--accent); color: var(--btn-text); box-shadow: 0 6px 18px rgba(23,107,86,.18); }
.rl-btn.ghost { border-color: var(--line); color: var(--text); background: transparent; }
.rl-btn[disabled] { opacity: .6; cursor: wait; pointer-events: none; }
.rl-foot { margin: 16px 4px 0; text-align: center; font-size: 11.5px; color: var(--muted); letter-spacing: .02em; }
.rl-foot code { font-family: "Cascadia Mono","SFMono-Regular",Consolas,monospace; font-size: 11px; color: var(--jade); opacity: .95; }
@media (max-width: 520px) {
  body { padding: 16px 12px; align-items: flex-start; padding-top: 24px; }
  .rl-card { padding: 22px 20px 20px; border-radius: 22px; }
  .rl-top { margin-bottom: 22px; }
  .rl-brand small { display: none; }
  .rl-hero { flex-direction: column; align-items: flex-start; gap: 16px; }
  .rl-dial { width: 86px; height: 86px; border-width: 6px; }
  .rl-dial svg { width: 32px; height: 32px; }
  .rl-dial span { font-size: 8px; letter-spacing: .06em; }
  .rl-lead { font-size: 14px; }
  .rl-note { padding: 13px 14px; }
  .rl-actions { display: grid; grid-template-columns: 1fr; }
  .rl-btn { width: 100%; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
</head>
<body>
<main class="rl-shell">
  <section class="rl-card" aria-labelledby="rl-title">
    <div class="rl-top">
      <div class="rl-brand"><span class="rl-mark" aria-hidden="true">Z</span><span>example.com<small> · Z-Studio</small></span></div>
      <span class="rl-status">429 · HUMAN GUARD</span>
    </div>

    <div class="rl-zh">
      <div class="rl-hero">
        <div class="rl-dial" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-2.8 8.2-7 10-4.2-1.8-7-5.6-7-10V6l7-3z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg><span>GUARD</span></div>
        <div class="rl-copy">
          <p class="rl-kicker">网站自我保护</p>
          <h1 id="rl-title">访问太快了，请稍等片刻</h1>
          <p class="rl-lead">example.com 是一个聚焦高科技前沿的开源公益性网站，计算资源有限，不支持高频点击或批量抓取。系统检测到当前访问频率异常，已触发网站自我保护机制。</p>
        </div>
      </div>
      <div class="rl-note">
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>真人正常浏览不受影响</b> <span>—— 浏览器会自动完成轻量真人校验，之后连续点击链接、翻页都不会被误拦。</span></div></div>
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>高频轰炸与爬虫会被拦住</b> <span>—— 短时间内猛点、脚本批量抓取或爬虫轰炸，会被自动限制并返回本页。</span></div></div>
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>稍等片刻即可恢复</b> <span>—— 这不是封禁。停止连续点击，等待几秒后点「重新访问」；持续高频会继续被拦截。</span></div></div>
      </div>
      <div class="rl-actions">
        <a class="rl-btn primary" id="rl-retry-zh" href="${safeRetry}" disabled>请稍候 ${waitSec} 秒…</a>
        <a class="rl-btn ghost" href="/">返回首页</a>
      </div>
    </div>

    <div class="rl-en">
      <div class="rl-hero">
        <div class="rl-dial" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.4-2.8 8.2-7 10-4.2-1.8-7-5.6-7-10V6l7-3z"/><path d="M9 12l2.2 2.2L15.5 10"/></svg><span>GUARD</span></div>
        <div class="rl-copy">
          <p class="rl-kicker">Self-protection</p>
          <h1 id="rl-title-en">Slow down — please wait a moment</h1>
          <p class="rl-lead">example.com is an open-source, public-interest site focused on frontier technology. Computing resources are limited, so high-frequency clicking and bulk scraping are not supported. This request was unusually rapid, so the site's self-protection is active.</p>
        </div>
      </div>
      <div class="rl-note">
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>Real visitors browse normally</b> <span>— your browser completes a lightweight human check automatically, so normal link clicks and page changes are not blocked.</span></div></div>
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>Flooding bots are blocked</b> <span>— rapid bursts, scripted crawlers and bulk scraping are automatically limited and receive this page.</span></div></div>
        <div class="rl-note-row"><span class="rl-dot" aria-hidden="true"></span><div><b>Try again shortly</b> <span>— this is not a ban. Stop clicking rapidly, wait a few seconds and press Retry; sustained flooding stays blocked.</span></div></div>
      </div>
      <div class="rl-actions">
        <a class="rl-btn primary" id="rl-retry-en" href="${safeRetry}" disabled>Please wait ${waitSec}s…</a>
        <a class="rl-btn ghost" href="/">Back to home</a>
      </div>
    </div>

    <p class="rl-foot"><span class="rl-zh">本页面由 <code>example.com</code> 自动返回 · 高科技前沿 · 开源公益 · 有限算力 · 自我保护</span><span class="rl-en">Returned automatically by <code>example.com</code> · frontier technology · open-source public interest · limited resources · self-protection</span></p>
  </section>
</main>
<script>
(function(){
  var btns = [document.getElementById('rl-retry-zh'), document.getElementById('rl-retry-en')];
  var zh = document.documentElement.getAttribute('data-lang') !== 'en';
  var delay = ${waitMs};
  setTimeout(function(){
    btns.forEach(function(b){
      if (!b) return;
      b.removeAttribute('disabled');
      b.textContent = zh ? '重新访问' : 'Retry now';
    });
  }, delay);
})();
</script>
</body>
</html>`;
}

module.exports = {
  DEFAULT_WINDOW_MS,
  normalizeIp,
  TokenBucketLimiter,
  HumanGuard,
  AdaptiveClickGuard,
  isAssetPath,
  shouldCountClick,
  retryPathFor,
  renderProtectPage
};
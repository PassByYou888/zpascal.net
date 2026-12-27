'use strict';

/**
 * search-submitter.js — 网站最新状态的自动化搜索引擎提交。
 *
 * 能力：
 *   - IndexNow（api.indexnow.org + www.bing.com/indexnow）：用户投稿或站点更新后异步提交最新 URL；
 *   - 百度普通收录 API（受每日配额限制，默认 10 条/日，仅用于用户投稿等新增内容页）；
 *   - 同步更新 sitemap.xml 的 lastmod / 新增用户投稿独立页 URL；
 *   - 持久化队列（失败重试最多 5 次）、每日百度配额、JSONL 提交日志，可在 /api/zstudio/status 查看脱敏状态。
 *
 * 凭据只在 zforum/data/search-submit.config.json 中读取，绝不写入公开目录或日志。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function nowIso() { return new Date().toISOString(); }
function todayCst() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
function escXml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), 'utf8');
  fs.renameSync(tmp, file);
}
function appendLog(file, row) {
  try { fs.appendFileSync(file, JSON.stringify(row) + '\n', 'utf8'); } catch (e) { /* ignore */ }
}

class SearchSubmitter {
  constructor(opts) {
    opts = opts || {};
    this.webRoot = opts.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.dataDir = opts.dataDir || path.join(this.webRoot, '..', 'forum', 'data');
    this.origin = String(opts.origin || 'https://example.com').replace(/\/+$/, '');
    this.configFile = path.join(this.dataDir, 'search-submit.config.json');
    this.stateFile = path.join(this.dataDir, 'search-submit.state.json');
    this.logFile = path.join(this.dataDir, 'search-submit-log.jsonl');
    this.sitemapFile = path.join(this.webRoot, 'sitemap.xml');
    this.config = readJson(this.configFile, {}) || {};
    this._flushing = null;
    this._timer = null;
    this.state = this._loadState();
    try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (e) { /* ignore */ }
    if (opts.autoTimer !== false) {
      this._timer = setInterval(() => { this.flush().catch(() => {}); }, 5 * 60 * 1000);
      if (this._timer.unref) this._timer.unref();
      const boot = setTimeout(() => { this.flush().catch(() => {}); }, 6000);
      if (boot.unref) boot.unref();
    }
  }

  _cfg() {
    const cfg = this.config || {};
    const idx = cfg.indexnow || {};
    const bd = cfg.baidu || {};
    return {
      origin: String(cfg.origin || this.origin).replace(/\/+$/, ''),
      indexnow: {
        enabled: idx.enabled !== false && !!idx.key,
        key: String(idx.key || process.env.ZPASCAL_INDEXNOW_KEY || ''),
        keyLocation: String(idx.key_location || idx.keyLocation || ''),
        endpoints: Array.isArray(idx.endpoints) && idx.endpoints.length ? idx.endpoints.slice(0, 4) : ['https://api.indexnow.org/indexnow', 'https://www.bing.com/indexnow']
      },
      baidu: {
        enabled: bd.enabled !== false && !!bd.token,
        token: String(bd.token || process.env.ZPASCAL_BAIDU_TOKEN || ''),
        site: String(bd.site || cfg.origin || this.origin).replace(/^https?:\/\//i, '').replace(/\/.*$/, ''),
        quota: Math.max(0, parseInt(bd.daily_quota, 10) || 10)
      }
    };
  }

  _loadState() {
    const st = readJson(this.stateFile, null);
    const base = {
      version: 1,
      pending: [],
      last_results: [],
      last_submitted_at: null,
      stats: { runs: 0, indexnow_ok: 0, indexnow_fail: 0, baidu_ok: 0, baidu_fail: 0 },
      baidu: { day: todayCst(), used: 0, sent: [] }
    };
    if (!st || typeof st !== 'object') return base;
    const out = Object.assign(base, st);
    out.pending = Array.isArray(out.pending) ? out.pending : [];
    out.last_results = Array.isArray(out.last_results) ? out.last_results : [];
    out.stats = Object.assign(base.stats, out.stats || {});
    out.baidu = Object.assign(base.baidu, out.baidu || {});
    if (!Array.isArray(out.baidu.sent)) out.baidu.sent = [];
    if (out.baidu.day !== todayCst()) out.baidu = { day: todayCst(), used: 0, sent: [] };
    return out;
  }

  _saveState() {
    try { writeJsonAtomic(this.stateFile, this.state); } catch (e) { /* state persistence must not break API */ }
  }

  _pushResult(row) {
    this.state.last_results.unshift(row);
    if (this.state.last_results.length > 30) this.state.last_results.length = 30;
    appendLog(this.logFile, row);
  }

  _normalize(urls, origin) {
    const base = String(origin || this._cfg().origin || this.origin).replace(/\/+$/, '');
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(urls) ? urls : [urls])) {
      let u = String(raw || '').trim();
      if (!u) continue;
      if (u.charAt(0) === '/') u = base + u;
      else if (!/^https?:\/\//i.test(u)) u = base + '/' + u.replace(/^\.?\//, '');
      try {
        const p = new URL(u);
        if (!/^https?:$/.test(p.protocol)) continue;
        p.hash = '';
        u = p.toString();
      } catch (e) { continue; }
      if (!seen.has(u)) { seen.add(u); out.push(u); }
    }
    return out;
  }

  /**
   * Submit URLs to the queue. IndexNow runs for every call; Baidu only when opts.baidu === true.
   * Returns immediately; use flush() when caller/tests need to await delivery.
   */
  submit(urls, opts) {
    opts = opts || {};
    const origin = opts.origin || this._cfg().origin || this.origin;
    const list = this._normalize(urls, origin);
    if (!list.length) return { queued: 0, pending: this.state.pending.length };
    const reason = String(opts.reason || 'manual').slice(0, 60);
    const wantBaidu = !!opts.baidu;
    const now = nowIso();
    let queued = 0;
    for (const url of list) {
      let item = this.state.pending.find((p) => p && p.url === url);
      if (item) {
        item.baidu = !!(item.baidu || wantBaidu);
        if (reason) item.reason = reason;
        if (opts.priority) item.priority = true;
      } else {
        item = { url, reason, baidu: wantBaidu, priority: !!opts.priority, at: now, attempts: 0, indexnow_done: false, baidu_done: false };
        this.state.pending.push(item);
        queued += 1;
      }
    }
    // Keep queue bounded
    if (this.state.pending.length > 240) {
      this.state.pending.sort((a, b) => String(b.priority).localeCompare(String(a.priority)) || String(a.at).localeCompare(String(b.at)));
      this.state.pending.length = 240;
    }
    this._saveState();
    if (opts.wait) return this.flush().then(() => ({ queued, pending: this.state.pending.length }));
    setTimeout(() => { this.flush().catch(() => {}); }, 25);
    return { queued, pending: this.state.pending.length };
  }

  async _sendIndexNow(urls, cfg) {
    const idx = cfg.indexnow;
    if (!idx.enabled) return { ok: false, skipped: true, detail: 'indexnow_disabled' };
    let host = 'example.com';
    try { host = new URL(cfg.origin).host; } catch (e) { /* default */ }
    const keyLocation = idx.keyLocation || (cfg.origin + '/' + idx.key + '.txt');
    const body = JSON.stringify({ host, key: idx.key, keyLocation, urlList: urls });
    const rows = [];
    let anyOk = false;
    for (const endpoint of idx.endpoints) {
      let row = { time: nowIso(), action: 'indexnow', engine: 'indexnow', endpoint, urls: urls.slice(), ok: false, status: 0 };
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body,
          signal: AbortSignal.timeout(12000)
        });
        let text = '';
        try { text = (await resp.text()).slice(0, 300); } catch (e) { /* ignore */ }
        row.status = resp.status;
        row.ok = resp.status === 200 || resp.status === 202 || resp.status === 204;
        if (!row.ok) row.detail = text;
      } catch (e) {
        row.error = String(e && e.message || e).slice(0, 200);
      }
      if (row.ok) anyOk = true;
      this._pushResult(row);
      rows.push(row);
    }
    return { ok: anyOk, rows };
  }

  async _sendBaidu(urls, cfg) {
    const bd = cfg.baidu;
    if (!bd.enabled) return { ok: false, skipped: true, detail: 'baidu_disabled', success: 0 };
    const url = 'http://data.zz.baidu.com/urls?site=' + encodeURIComponent(bd.site) + '&token=' + encodeURIComponent(bd.token);
    let row = { time: nowIso(), action: 'baidu', engine: 'baidu', urls: urls.slice(), ok: false, status: 0, success: 0 };
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: urls.join('\n'),
        signal: AbortSignal.timeout(12000)
      });
      row.status = resp.status;
      let raw = '';
      try { raw = await resp.text(); } catch (e) { raw = ''; }
      let data = null;
      try { data = JSON.parse(raw); } catch (e) { data = null; }
      if (data && data.message) row.detail = String(data.message).slice(0, 160);
      if (data && data.error) row.detail = (row.detail ? row.detail + ' | ' : '') + String(data.error).slice(0, 160);
      if (!data && raw) row.detail = raw.slice(0, 160);
      if (resp.ok && data) {
        row.success = Math.max(0, parseInt(data.success, 10) || 0);
        row.remain = parseInt(data.remain, 10);
        row.ok = row.success > 0;
      } else {
        if (!row.detail) row.detail = 'http_' + resp.status;
        if (/quota/i.test(row.detail) && row.status === 400) row.rate_limited = true;
      }
    } catch (e) {
      row.error = String(e && e.message || e).slice(0, 200);
    }
    this._pushResult(row);
    return row;
  }

  async flush() {
    if (this._flushing) return this._flushing;
    const self = this;
    this._flushing = (async function () {
      const cfg = self._cfg();
      const now = todayCst();
      if (self.state.baidu.day !== now) self.state.baidu = { day: now, used: 0, sent: [] };
      let changed = false;
      self.state.stats.runs += 1;

      // 1) IndexNow for all URLs not yet delivered
      const needIdx = self.state.pending.filter((p) => p && !p.indexnow_done);
      if (needIdx.length && cfg.indexnow.enabled) {
        const urls = Array.from(new Set(needIdx.map((p) => p.url))).slice(0, 100);
        const res = await self._sendIndexNow(urls, cfg);
        if (res.ok) {
          const done = new Set(urls);
          for (const p of self.state.pending) {
            if (p && done.has(p.url)) { p.indexnow_done = true; p.indexnow_at = nowIso(); }
          }
          self.state.stats.indexnow_ok += 1;
          self.state.last_submitted_at = nowIso();
          changed = true;
        } else {
          self.state.stats.indexnow_fail += 1;
          for (const p of self.state.pending) {
            if (p && urls.indexOf(p.url) >= 0) p.attempts = (p.attempts || 0) + 1;
          }
          changed = true;
        }
      } else if (needIdx.length && !cfg.indexnow.enabled) {
        for (const p of needIdx) p.indexnow_done = true;
        changed = true;
      }

      // 2) Baidu for URL items explicitly requesting it
      if (cfg.baidu.enabled) {
        const sentSet = new Set(self.state.baidu.sent || []);
        const left = Math.max(0, cfg.baidu.quota - (Number(self.state.baidu.used) || 0));
        if (left > 0) {
          const need = self.state.pending.filter((p) => p && p.baidu && !p.baidu_done && p.indexnow_done && !sentSet.has(p.url));
          const urls = Array.from(new Set(need.map((p) => p.url))).slice(0, Math.min(left, 10));
          if (urls.length) {
            const row = await self._sendBaidu(urls, cfg);
            if (row.ok && row.success > 0) {
              const accepted = urls.slice(0, row.success);
              const acc = new Set(accepted);
              for (const p of self.state.pending) {
                if (p && acc.has(p.url)) p.baidu_done = true;
              }
              self.state.baidu.used = Math.min(cfg.baidu.quota, (Number(self.state.baidu.used) || 0) + row.success);
              self.state.baidu.sent = Array.from(new Set((self.state.baidu.sent || []).concat(accepted))).slice(-200);
              self.state.stats.baidu_ok += 1;
              if (!self.state.last_submitted_at) self.state.last_submitted_at = nowIso();
            } else {
              self.state.stats.baidu_fail += 1;
              if (row.rate_limited) {
                // 当日配额已用尽：保留 pending 不标记完成，次日自动续提
                self.state.baidu.used = cfg.baidu.quota;
              } else if ([400, 401, 403].indexOf(Number(row.status)) >= 0) {
                // 参数/鉴权错误（非配额、非网络抖动）不再让队列无限重试：标记这些 URL 的百度提交结束
                for (const p of self.state.pending) {
                  if (p && p.baidu && urls.indexOf(p.url) >= 0) p.baidu_done = true;
                }
              }
            }
            changed = true;
          }
        }
      } else {
        for (const p of self.state.pending) { if (p && p.baidu && !p.baidu_done) { p.baidu_done = true; changed = true; } }
      }

      // 3) Drop completed / exhausted items
      const before = self.state.pending.length;
      self.state.pending = self.state.pending.filter((p) => {
        if (!p) return false;
        if ((p.attempts || 0) >= 5) return false;
        if (!p.indexnow_done) return true;
        if (!p.baidu || p.baidu_done) return false;
        return true; // waiting for Baidu quota next day
      });
      if (self.state.pending.length > 80) {
        // 百度配额耗尽时最多留 80 条等待，避免队列无限增长
        self.state.pending.sort((a, b) => String(b.at).localeCompare(String(a.at)));
        self.state.pending.length = 80;
      }
      if (self.state.pending.length !== before) changed = true;
      if (changed) self._saveState();
      return { pending: self.state.pending.length };
    })();
    try { return await this._flushing; } finally { this._flushing = null; }
  }

  updateSitemap(urls, lastmod) {
    const list = this._normalize(urls, this._cfg().origin);
    const htmlUrls = list.filter((u) => !/\.(xml|json|txt)(?:$|\?)/i.test(u));
    if (!htmlUrls.length) return { updated: 0, added: 0 };
    const date = lastmod || todayCst();
    let xml = '';
    try { xml = fs.readFileSync(this.sitemapFile, 'utf8'); } catch (e) { xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n'; }
    const blocks = [];
    const locs = new Map();
    const re = /<url>[\s\S]*?<\/url>/g;
    let m;
    while ((m = re.exec(xml)) !== null) {
      const block = m[0];
      const lm = /<loc>([\s\S]*?)<\/loc>/.exec(block);
      if (!lm) continue;
      const loc = lm[1].trim().replace(/&amp;/g, '&');
      locs.set(loc, blocks.length);
      blocks.push(block);
    }
    let added = 0;
    let updated = 0;
    for (const url of htmlUrls) {
      if (locs.has(url)) {
        const i = locs.get(url);
        let nb = blocks[i];
        if (/<lastmod>[\s\S]*?<\/lastmod>/.test(nb)) nb = nb.replace(/<lastmod>[\s\S]*?<\/lastmod>/, '<lastmod>' + date + '</lastmod>');
        else nb = nb.replace(/<\/loc>/, '</loc>\n    <lastmod>' + date + '</lastmod>');
        blocks[i] = nb;
        updated += 1;
      } else {
        blocks.push('  <url>\n    <loc>' + escXml(url) + '</loc>\n    <lastmod>' + date + '</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.6</priority>\n  </url>');
        locs.set(url, blocks.length - 1);
        added += 1;
      }
    }
    if (blocks.length > 1200) blocks.length = 1200;
    const out = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + blocks.join('\n') + '\n</urlset>\n';
    const tmp = this.sitemapFile + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, out, 'utf8');
    fs.renameSync(tmp, this.sitemapFile);
    return { updated, added };
  }

  /** Called right after a user submission is persisted. Synchronous sitemap update + queued IndexNow/Baidu. */
  submitSubmission(sub, origin) {
    const o = String(origin || this._cfg().origin || this.origin).replace(/\/+$/, '');
    const subUrl = o + (sub && sub.url ? sub.url : ('/submission.html?id=' + encodeURIComponent(sub && sub.id || '')));
    let sitemap = null;
    try {
      sitemap = this.updateSitemap([
        subUrl,
        o + '/',
        o + '/index.html',
        o + '/community.html',
        o + '/updates.html',
        o + '/push.html',
        o + '/feeds.html'
      ]);
    } catch (e) { sitemap = { error: String(e && e.message || e) }; }
    const urls = [subUrl, o + '/community.html', o + '/updates.html', o + '/index.html', o + '/rss.xml', o + '/feed.xml'];
    const queued = this.submit(urls, { reason: 'user-submission', baidu: true, origin: o, priority: true });
    return { queued, sitemap, urls };
  }

  /** Remove a deleted submission's URL from sitemap.xml and pending search queue. */
  removeSubmission(sub, origin) {
    const o = String(origin || this._cfg().origin || this.origin).replace(/\/+$/, '');
    const subUrl = o + (sub && sub.url ? sub.url : ('/submission.html?id=' + encodeURIComponent(sub && sub.id || '')));
    let sitemap = { removed: 0 };
    try {
      let xml = fs.readFileSync(this.sitemapFile, 'utf8');
      let removed = 0;
      xml = xml.replace(/\s*<url>[\s\S]*?<\/url>/g, (block) => {
        const lm = /<loc>([\s\S]*?)<\/loc>/.exec(block);
        if (!lm) return block;
        const loc = lm[1].trim().replace(/&amp;/g, '&');
        if (loc === subUrl) { removed += 1; return ''; }
        return block;
      });
      if (removed) {
        const out = xml.replace(/<\/urlset>\s*$/, '') + (xml.indexOf('</urlset>') >= 0 ? '</urlset>\n' : '');
        const tmp = this.sitemapFile + '.tmp-' + process.pid + '-' + Date.now();
        fs.writeFileSync(tmp, out, 'utf8');
        fs.renameSync(tmp, this.sitemapFile);
      }
      sitemap = { removed };
    } catch (e) { sitemap = { removed: 0, error: String(e && e.message || e) }; }
    let queuedRemoved = 0;
    try {
      const before = this.state.pending.length;
      this.state.pending = this.state.pending.filter((p) => !p || String(p.url || '') !== subUrl);
      queuedRemoved = before - this.state.pending.length;
      if (queuedRemoved) this._saveState();
    } catch (e) { /* queue cleanup is best effort */ }
    return { sitemap, queued_removed: queuedRemoved };
  }

  /** Called when site data (zops push / content update) changes. IndexNow only, no Baidu quota wasted. */
  notifySiteUpdate(reason, origin) {
    const o = String(origin || this._cfg().origin || this.origin).replace(/\/+$/, '');
    try {
      this.updateSitemap([o + '/', o + '/index.html', o + '/community.html', o + '/updates.html'], todayCst());
    } catch (e) { /* ignore */ }
    const urls = [o + '/index.html', o + '/updates.html', o + '/community.html', o + '/feed.xml', o + '/rss.xml', o + '/feed.json'];
    return this.submit(urls, { reason: reason || 'site-update', baidu: false, origin: o });
  }

  status() {
    const cfg = this._cfg();
    const b = this.state.baidu || { day: todayCst(), used: 0 };
    const used = b.day === todayCst() ? (Number(b.used) || 0) : 0;
    return {
      enabled: { indexnow: !!cfg.indexnow.enabled, baidu: !!cfg.baidu.enabled },
      endpoints: cfg.indexnow.endpoints,
      baidu: { enabled: !!cfg.baidu.enabled, site: cfg.baidu.site.replace(/\/$/, ''), daily_quota: cfg.baidu.quota, used, remain: Math.max(0, cfg.baidu.quota - used), day: todayCst() },
      pending: this.state.pending.length,
      pending_sample: this.state.pending.slice(0, 5).map((p) => ({ url: p.url, reason: p.reason, indexnow_done: !!p.indexnow_done, baidu: !!p.baidu, baidu_done: !!p.baidu_done, attempts: p.attempts || 0 })),
      last_submitted_at: this.state.last_submitted_at,
      stats: this.state.stats,
      last_results: this.state.last_results.slice(0, 8).map((r) => ({
        time: r.time, engine: r.engine, action: r.action, endpoint_host: (() => { try { return r.endpoint ? new URL(r.endpoint).host : ''; } catch (e) { return ''; } })(),
        ok: !!r.ok, status: r.status || 0, urls: (r.urls || []).length, success: r.success || 0, remain: r.remain, detail: r.detail || r.error || ''
      }))
    };
  }
}

module.exports = { SearchSubmitter, todayCst };
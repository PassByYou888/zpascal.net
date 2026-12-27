'use strict';

/**
 * 运营流量与转化事件持久化（B1-03）
 *
 * - 数据文件：dataDir/traffic-daily.json（按北京时间 UTC+8 切日，保留 90 天）
 * - 每日 PV / UV / 论坛与站点拆分 / 热门页面 / 外部来源，重启或 access.log 轮转后不归零
 * - UV 只保存匿名访客 ID 的当日 salted SHA-256 前 16 位，不保存原始 IP、Cookie 或 PII
 * - 转化事件白名单：download_click / share_create / share_visit / utm_visit / first_success
 * - 首次创建时若存在 access.log，会用 summarizeAccess 做一次 14 天基线导入（legacy），此后以本文件为准
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isBotUa, summarizeAccess, dayKey } = require('./opsstats');

const RETENTION_DAYS = 90;
const MAX_VISITORS_PER_DAY = 20000;
const MAX_SEEN_PER_DAY = 8000;
const MAX_UTM_PER_DAY = 500;
const EVENTS = ['download_click', 'share_create', 'share_visit', 'utm_visit', 'first_success'];

function cleanStr(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 80);
}

function cleanKey(v, max) {
  return cleanStr(v, max || 60).toLowerCase().replace(/[^a-z0-9._/\-]+/g, '-').replace(/^-+|-+$/g, '');
}

function hashToken(parts) {
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
}

function emptyDay(date) {
  return {
    date,
    pv: 0,
    uvBase: 0,
    forumPv: 0,
    sitePv: 0,
    visitors: [],
    pages: {},
    refs: {},
    events: {},
    downloads: {},
    utm: {},
    seen: {}
  };
}

function normalizeEventName(name) {
  const n = cleanKey(name, 30);
  if (n === 'download' || n === 'download-click') return 'download_click';
  if (n === 'share' || n === 'share-create') return 'share_create';
  if (n === 'share_return' || n === 'share-visit' || n === 'share-referral') return 'share_visit';
  if (n === 'utm' || n === 'utm-visit') return 'utm_visit';
  if (n === 'first-success' || n === 'firstsuccess') return 'first_success';
  return EVENTS.indexOf(n) >= 0 ? n : '';
}

function parseUtm(rawUrl) {
  const out = {};
  if (!rawUrl) return out;
  try {
    const u = new URL(String(rawUrl), 'https://example.com');
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
      const v = cleanStr(u.searchParams.get(k) || '', 60);
      if (v) out[k.slice(4)] = v;
    }
  } catch (e) { /* ignore */ }
  return out;
}

class TrafficStore {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.file = path.join(this.cfg.dataDir || process.cwd(), 'traffic-daily.json');
    this._timer = null;
    this._dirty = false;
    this._visitorSets = {};
    this.data = this.load();
    if (!this.data.bootstrappedAt) this.bootstrapFromAccess();
  }

  load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d && typeof d === 'object' && d.days && typeof d.days === 'object') {
        d.version = 1;
        d.legacy = d.legacy || { topPages: {}, referers: {} };
        return d;
      }
    } catch (e) { /* new store */ }
    return {
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: null,
      bootstrappedAt: null,
      legacy: { topPages: {}, referers: {} },
      days: {}
    };
  }

  bootstrapFromAccess() {
    const logFile = path.join(this.cfg.logDir || path.join(this.cfg.appDir || process.cwd(), 'logs'), 'access.log');
    let seeded = 0;
    try {
      if (fs.existsSync(logFile)) {
        const s = summarizeAccess(logFile, { days: 14 });
        for (const d of (s.days || [])) {
          if (!d || !d.date || !(d.pv > 0)) continue;
          const day = this._day(d.date);
          day.pv = d.pv || 0;
          day.uvBase = d.uv || 0;
          day.forumPv = d.forumPv || 0;
          day.sitePv = d.sitePv || 0;
          seeded += 1;
        }
        for (const p of (s.topPages || [])) {
          if (p && p.path) this.data.legacy.topPages[p.path] = (this.data.legacy.topPages[p.path] || 0) + (p.pv || 0);
        }
        for (const r of (s.referers || [])) {
          if (r && r.host) this.data.legacy.referers[r.host] = (this.data.legacy.referers[r.host] || 0) + (r.hits || 0);
        }
      }
    } catch (e) { /* bootstrap is best-effort */ }
    this.data.bootstrappedAt = new Date().toISOString();
    this.data.bootstrapSeededDays = seeded;
    this._dirty = true;
    this.flush();
  }

  _day(key) {
    let d = this.data.days[key];
    if (!d) {
      d = emptyDay(key);
      this.data.days[key] = d;
    }
    d.visitors = Array.isArray(d.visitors) ? d.visitors : [];
    d.pages = d.pages && typeof d.pages === 'object' ? d.pages : {};
    d.refs = d.refs && typeof d.refs === 'object' ? d.refs : {};
    d.events = d.events && typeof d.events === 'object' ? d.events : {};
    d.downloads = d.downloads && typeof d.downloads === 'object' ? d.downloads : {};
    d.utm = d.utm && typeof d.utm === 'object' ? d.utm : {};
    d.seen = d.seen && typeof d.seen === 'object' ? d.seen : {};
    return d;
  }

  _visitorSet(key, day) {
    if (!this._visitorSets[key]) this._visitorSets[key] = new Set(day.visitors || []);
    return this._visitorSets[key];
  }

  _seen(day, key) {
    if (Object.keys(day.seen).length >= MAX_SEEN_PER_DAY) return false;
    if (day.seen[key]) return false;
    day.seen[key] = 1;
    return true;
  }

  _prune(now) {
    const keep = new Set();
    for (let i = 0; i < RETENTION_DAYS; i++) keep.add(dayKey(now - i * 86400 * 1000));
    for (const k of Object.keys(this.data.days)) {
      if (!keep.has(k)) {
        delete this.data.days[k];
        delete this._visitorSets[k];
      }
    }
  }

  scheduleFlush() {
    if (this._timer) return;
    this._dirty = true;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, 600);
    if (this._timer.unref) this._timer.unref();
  }

  flush() {
    this._dirty = false;
    try {
      this._prune(Date.now());
      this.data.updatedAt = new Date().toISOString();
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      try { fs.renameSync(tmp, this.file); } catch (e) {
        fs.writeFileSync(this.file, JSON.stringify(this.data), 'utf8');
        try { fs.unlinkSync(tmp); } catch (e2) { /* ignore */ }
      }
    } catch (e) {
      this._dirty = true;
      console.error('[traffic] flush failed:', e && e.message ? e.message : e);
    }
  }

  close() {
    if (this._timer) { clearTimeout(this._timer); this._timer = null; }
    if (this._dirty) this.flush();
  }

  recordPage(visitorId, pathname, opts) {
    const o = opts || {};
    const now = o.now || Date.now();
    if (isBotUa(o.ua || '')) return false;
    const dk = dayKey(now);
    const d = this._day(dk);
    const p = cleanStr(pathname || '/', 200) || '/';
    d.pv += 1;
    if (p === '/forum' || p.indexOf('/forum/') === 0) d.forumPv += 1; else d.sitePv += 1;
    if (Object.keys(d.pages).length < 2000 || d.pages[p] != null) d.pages[p] = (d.pages[p] || 0) + 1;
    if (visitorId && d.visitors.length < MAX_VISITORS_PER_DAY) {
      const tok = hashToken([dk, visitorId]);
      const set = this._visitorSet(dk, d);
      if (!set.has(tok)) {
        set.add(tok);
        d.visitors.push(tok);
      }
    }
    if (o.ref) {
      try {
        const h = new URL(String(o.ref)).hostname.replace(/^www\./, '').toLowerCase();
        if (h && h.indexOf('example.com') < 0 && h.indexOf('127.0.0.1') < 0 && h !== 'localhost') {
          if (Object.keys(d.refs).length < 1000 || d.refs[h] != null) d.refs[h] = (d.refs[h] || 0) + 1;
        }
      } catch (e) { /* ignore */ }
    }
    const utm = parseUtm(o.url);
    if (utm.source || utm.medium || utm.campaign) {
      const key = [utm.source || '-', utm.medium || '-', utm.campaign || '-'].join('|');
      const dedupe = hashToken(['utm', dk, visitorId || '', key]);
      if (d.utm[key] == null && Object.keys(d.utm).length >= MAX_UTM_PER_DAY) {
        // 超过每日 UTM 组合上限时只保留聚合在 events 里
      } else if (this._seen(d, dedupe)) {
        d.utm[key] = (d.utm[key] || 0) + 1;
        d.events.utm_visit = (d.events.utm_visit || 0) + 1;
      }
    }
    this.scheduleFlush();
    return true;
  }

  recordEvent(name, data, opts) {
    const ev = normalizeEventName(name);
    if (!ev) return false;
    const o = opts || {};
    const now = o.now || Date.now();
    if (isBotUa(o.ua || '')) return false;
    const dk = dayKey(now);
    const d = this._day(dk);
    if (o.dedupeKey) {
      const dedupe = hashToken(['ev', dk, ev, o.dedupeKey]);
      if (!this._seen(d, dedupe)) return false;
    }
    d.events[ev] = (d.events[ev] || 0) + 1;
    if (ev === 'download_click') {
      const item = cleanKey((data && (data.item || data.kind)) || 'unknown', 40) || 'unknown';
      d.downloads[item] = (d.downloads[item] || 0) + 1;
    }
    this.scheduleFlush();
    return true;
  }

  _sumEventDays(keys) {
    const events = {};
    const downloads = {};
    const utm = {};
    for (const k of keys) {
      const d = this.data.days[k];
      if (!d) continue;
      for (const n of Object.keys(d.events || {})) events[n] = (events[n] || 0) + (d.events[n] || 0);
      for (const n of Object.keys(d.downloads || {})) downloads[n] = (downloads[n] || 0) + (d.downloads[n] || 0);
      for (const n of Object.keys(d.utm || {})) utm[n] = (utm[n] || 0) + (d.utm[n] || 0);
    }
    return { events, downloads, utm };
  }

  summary(days, now) {
    const winDays = Math.min(Math.max(parseInt(days, 10) || 14, 1), 90);
    const ts = now || Date.now();
    const todayKey = dayKey(ts);
    const dayKeys = [];
    for (let i = winDays - 1; i >= 0; i--) dayKeys.push(dayKey(ts - i * 86400 * 1000));

    const pageCount = Object.assign({}, (this.data.legacy && this.data.legacy.topPages) || {});
    const refCount = Object.assign({}, (this.data.legacy && this.data.legacy.referers) || {});
    const rows = [];
    let totalPv = 0;
    let totalUv = 0;
    let totalForumPv = 0;
    let totalSitePv = 0;
    const totalsEvents = {};
    const totalsDownloads = {};
    const totalsUtm = {};

    for (const k of dayKeys) {
      const d = this._day(k);
      const uv = (d.uvBase || 0) + d.visitors.length;
      rows.push({
        date: k,
        pv: d.pv || 0,
        uv,
        forumPv: d.forumPv || 0,
        sitePv: d.sitePv || 0,
        events: Object.assign({}, d.events || {})
      });
      totalPv += d.pv || 0;
      totalUv += uv;
      totalForumPv += d.forumPv || 0;
      totalSitePv += d.sitePv || 0;
      for (const n of Object.keys(d.pages || {})) pageCount[n] = (pageCount[n] || 0) + d.pages[n];
      for (const n of Object.keys(d.refs || {})) refCount[n] = (refCount[n] || 0) + d.refs[n];
      for (const n of Object.keys(d.events || {})) totalsEvents[n] = (totalsEvents[n] || 0) + d.events[n];
      for (const n of Object.keys(d.downloads || {})) totalsDownloads[n] = (totalsDownloads[n] || 0) + d.downloads[n];
      for (const n of Object.keys(d.utm || {})) totalsUtm[n] = (totalsUtm[n] || 0) + d.utm[n];
    }

    const last7 = dayKeys.slice(Math.max(0, dayKeys.length - 7));
    let pv7 = 0; let uv7 = 0; let forum7 = 0; let site7 = 0;
    for (const row of rows) {
      if (last7.indexOf(row.date) < 0) continue;
      pv7 += row.pv; uv7 += row.uv; forum7 += row.forumPv; site7 += row.sitePv;
    }
    const s7 = this._sumEventDays(last7);
    const tday = this._day(todayKey);
    const topPages = Object.keys(pageCount)
      .map((p) => ({ path: p, pv: pageCount[p] }))
      .sort((a, b) => b.pv - a.pv || (a.path < b.path ? -1 : 1))
      .slice(0, 12);
    const referers = Object.keys(refCount)
      .map((h) => ({ host: h, hits: refCount[h] }))
      .sort((a, b) => b.hits - a.hits || (a.host < b.host ? -1 : 1))
      .slice(0, 10);
    const utmList = Object.keys(totalsUtm)
      .map((key) => {
        const parts = key.split('|');
        return { key, source: parts[0] || '', medium: parts[1] || '', campaign: parts[2] || '', hits: totalsUtm[key] };
      })
      .sort((a, b) => b.hits - a.hits || (a.key < b.key ? -1 : 1))
      .slice(0, 10);

    return {
      ok: true,
      service: 'zforum-traffic',
      generatedAt: new Date(ts).toISOString(),
      timezone: 'Asia/Shanghai (UTC+8)',
      windowDays: winDays,
      source: 'traffic-daily.json',
      today: {
        date: todayKey,
        pv: tday.pv || 0,
        uv: (tday.uvBase || 0) + tday.visitors.length,
        forumPv: tday.forumPv || 0,
        sitePv: tday.sitePv || 0,
        events: Object.assign({}, tday.events || {})
      },
      totals7d: { days: last7.length, pv: pv7, uv: uv7, forumPv: forum7, sitePv: site7, events: s7.events },
      totals: {
        pageViews: totalPv,
        visitors: totalUv,
        forumPageViews: totalForumPv,
        sitePageViews: totalSitePv,
        events: totalsEvents,
        downloads: totalsDownloads
      },
      days: rows,
      topPages,
      referers,
      events: {
        names: EVENTS.slice(),
        today: Object.assign({}, tday.events || {}),
        totals7d: s7.events,
        window: totalsEvents
      },
      downloads: { totals7d: s7.downloads, window: totalsDownloads },
      utm: { visits7d: s7.events.utm_visit || 0, top: utmList },
      persistence: {
        file: 'traffic-daily.json',
        updatedAt: this.data.updatedAt || null,
        bootstrappedAt: this.data.bootstrappedAt || null,
        bootstrapSeededDays: this.data.bootstrapSeededDays || 0,
        retentionDays: RETENTION_DAYS
      }
    };
  }
}

TrafficStore.EVENTS = EVENTS;
TrafficStore.parseUtm = parseUtm;

module.exports = { TrafficStore, parseUtm, normalizeEventName };
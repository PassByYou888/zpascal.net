'use strict';

/**
 * content-hub.js — 全站内容图谱与发现层：
 *  - 统一索引 content-index.json（能力/模块/方案/项目/图库/更新/动态/社区/论坛）
 *  - 三级分类树 taxonomy.json（8 L1 / 23 L2 / 48 L3）
 *  - 持久滚动动态归档 feed-archive.ndjson（突破 live.json 200 条上限，含去重/聚类/画像）
 *  - 提供 /api/discover/*：taxonomy / query / search / recommend / feed / topic / graph
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Taxonomy, normAscii, repoAlias, cleanText, extractKeywords, hitKeyword, STOP_QUERY } = require('./content-taxonomy');
const { aggregateArchiveFeed } = require('./feed-aggregator');
const { normalizeCategoryList, deriveCategories } = require('./categories');

const KIND_LABEL = {
  capability: ['能力', 'Capability'],
  module: ['模块 / 库', 'Module / Library'],
  solution: ['行业方案', 'Solution'],
  project: ['开源项目', 'Project'],
  demo: ['可运行 Demo', 'Runnable Demo'],
  package: ['项目资产包', 'Project Package'],
  image: ['真实截图', 'Screenshot'],
  update: ['更新动态', 'Update'],
  live: ['站内动态', 'Live'],
  community: ['社区动态', 'Community'],
  forum: ['论坛', 'Forum']
};

const PERSONA_FALLBACK = {
  explorer: { id: 'explorer', name_zh: '技术探索者', name_en: 'Technical Explorer' },
  developer: { id: 'developer', name_zh: '独立开发者', name_en: 'Independent Developer' },
  industry: { id: 'industry', name_zh: '工业技术负责人', name_en: 'Industry Technical Lead' },
  creator: { id: 'creator', name_zh: '内容与媒体创作者', name_en: 'Content & Media Creator' },
  researcher: { id: 'researcher', name_zh: 'AI 研究者 / 学习者', name_en: 'AI Researcher & Learner' },
  voice: { id: 'voice', name_zh: '配音与语音应用玩家', name_en: 'Voice & Dubbing Enthusiast' },
  data: { id: 'data', name_zh: '数据分析与可视化工程师', name_en: 'Data & Visualization Engineer' },
  systems: { id: 'systems', name_zh: '系统与网络工程师', name_en: 'Systems & Network Engineer' },
  gamedev: { id: 'gamedev', name_zh: '图形与游戏引擎开发者', name_en: 'Graphics & Game Engine Developer' },
  language: { id: 'language', name_zh: '语言与本地化工作者', name_en: 'Language & Localization Specialist' },
  community: { id: 'community', name_zh: '开源共建与社区贡献者', name_en: 'Open-source & Community Contributor' }
};

function sha1(s) {
  return crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
}

function epoch(v) {
  const t = Date.parse(v || '');
  return isNaN(t) ? 0 : t;
}

function isoDate(v, fallback) {
  if (!v) return fallback || new Date().toISOString();
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T00:00:00+08:00';
  return s;
}

function detectLang(text) {
  if (!text) return 'zh';
  const cjk = (String(text).match(/[\u4e00-\u9fff]/g) || []).length;
  const lat = (String(text).match(/[A-Za-z]/g) || []).length;
  if (cjk === 0 && lat > 0) return 'en';
  if (lat > cjk * 2.2 && cjk > 0) return 'en';
  return 'zh';
}

function clusterKey(title) {
  const t = String(title || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 64);
  return crypto.createHash('sha1').update(t, 'utf8').digest('hex').slice(0, 14);
}

function uniq(arr) {
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    if (x == null) continue;
    const k = String(x);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(x);
  }
  return out;
}

function intParam(v, def, min, max) {
  let n = parseInt(v, 10);
  if (isNaN(n)) n = def;
  if (min != null && n < min) n = min;
  if (max != null && n > max) n = max;
  return n;
}

class ContentHub {
  constructor(opts) {
    const o = opts || {};
    this.webRoot = o.webRoot;
    this.dataDir = o.dataDir || path.join(o.webRoot || '.', 'site-data');
    this.siteData = o.siteData || null;
    this.autopilot = o.autopilot || null;
    this.tax = o.taxonomy || new Taxonomy(this.webRoot);
    this.indexPath = path.join(this.webRoot, 'assets', 'content-index.json');
    this.archivePath = path.join(this.dataDir, 'feed-archive.ndjson');
    this.feedJsonPath = path.join(this.webRoot, 'assets', 'feed-archive.json');
    this._index = null;
    this._indexMtime = 0;
    this._indexMap = null;
    this._capPath = {};
    this._archiveMap = new Map();
    this._archiveMtime = 0;
    this._syncing = false;
    this._taxViewCache = null;
    this._taxViewKey = '';
  }

  // ------------------------------------------------------------------ index
  ensureIndex() {
    let st;
    try { st = fs.statSync(this.indexPath); } catch (e) { return this._index || { items: [], counts: {} }; }
    if (this._index && st.mtimeMs === this._indexMtime) return this._index;
    let data;
    try { data = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')); } catch (e) { return this._index || { items: [], counts: {} }; }
    this._index = data;
    this._indexMtime = st.mtimeMs;
    this._indexMap = new Map();
    this._capPath = {};
    for (const it of (data.items || [])) {
      this._indexMap.set(it.id, it);
      if (it.kind === 'capability') this._capPath[it.ref] = { l1: it.l1, l2: it.l2, l3: it.l3 };
    }
    return this._index;
  }

  _items() {
    return (this.ensureIndex().items || []);
  }

  // ----------------------------------------------------------- feed archive
  _loadArchiveFile() {
    let entries = null;
    try {
      const st = fs.statSync(this.archivePath);
      if (st.isFile()) {
        const raw = fs.readFileSync(this.archivePath, 'utf8');
        entries = [];
        for (const line of raw.split(/\r?\n/)) {
          const s = line.trim();
          if (!s) continue;
          try {
            const e = JSON.parse(s);
            // Legacy date-only updates were stored as 08:00Z; treat them as local-day start so fresh live pushes sort above them.
            if (e && e.source === 'update' && typeof e.time === 'string' && /T08:00:00\.000Z$/.test(e.time)) {
              e.time = e.time.slice(0, 10) + 'T00:00:00+08:00';
            }
            if (e) {
              const oldCats = normalizeCategoryList(e.categories || []);
              if (!oldCats.length) e.categories = deriveCategories(e);
              else e.categories = oldCats;
            }
            entries.push(e);
          } catch (e) { /* skip bad line */ }
        }
        this._archiveMtime = st.mtimeMs;
      }
    } catch (e) { entries = null; }
    if (!entries) {
      try {
        const j = JSON.parse(fs.readFileSync(this.feedJsonPath, 'utf8'));
        entries = Array.isArray(j.items) ? j.items : [];
      } catch (e) { entries = []; }
    }
    this._archiveMap = new Map();
    for (const e of entries) if (e && e.id) this._archiveMap.set(e.id, e);
  }

  _ensureArchive() {
    if (this._archiveMap.size === 0 && this._archiveMtime === 0) {
      this._loadArchiveFile();
    } else {
      // Pick up external edits to feed-archive.ndjson (ops data_refresh / manual fixes) without a restart.
      try {
        const st = fs.statSync(this.archivePath);
        if (st.mtimeMs !== this._archiveMtime) this._loadArchiveFile();
      } catch (e) { /* file temporarily unavailable: keep the in-memory copy */ }
    }
    return this._archiveMap;
  }

  _archiveList() {
    const arr = Array.from(this._ensureArchive().values());
    arr.sort((a, b) => (epoch(b.time) - epoch(a.time)) || ((b.importance || 0) - (a.importance || 0)));
    return arr;
  }

  _appendArchive(entries) {
    if (!entries || !entries.length) return 0;
    const map = this._ensureArchive();
    const fresh = [];
    for (const e of entries) {
      if (!e || !e.id) continue;
      if (!map.has(e.id)) fresh.push(e);
    }
    if (!fresh.length) return 0;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      let prefix = '';
      try {
        const st = fs.statSync(this.archivePath);
        if (st.size > 0) {
          const fd = fs.openSync(this.archivePath, 'r');
          const buf = Buffer.alloc(1);
          fs.readSync(fd, buf, 0, 1, st.size - 1);
          fs.closeSync(fd);
          if (buf[0] !== 0x0a) prefix = '\n';
        }
      } catch (e) { prefix = ''; }
      const text = prefix + fresh.map((e) => JSON.stringify(e)).join('\n') + '\n';
      fs.appendFileSync(this.archivePath, text, 'utf8');
      for (const e of fresh) map.set(e.id, e);
      try { this._archiveMtime = fs.statSync(this.archivePath).mtimeMs; } catch (e2) { /* ignore */ }
    } catch (e) {
      // still expose in memory even if disk write fails
      for (const e of fresh) map.set(e.id, e);
    }
    return fresh.length;
  }

  // ------------------------------------------------ dynamic item normalizers
  _entryBase(l1, l2, l3, conf, signals, keywords, textForKw) {
    return {
      l1, l2, l3, path: l1 + '|' + l2 + '|' + l3,
      signals: (signals || []).slice(0, 4), conf,
      keywords: (keywords && keywords.length ? keywords : extractKeywords(textForKw || '', 10)).slice(0, 10)
    };
  }

  classifyDynamic(title, text, kind, extra) {
    extra = extra || {};
    const cls = this.tax.classify({
      title: title || '', text: text || '', kind: kind || 'live',
      domain: extra.domain || '', repo: extra.repo || '',
      caps: extra.caps || [], capPath: this._capPath
    });
    return cls;
  }

  entryFromLive(it) {
    const typ = it.type || 'message';
    const title = it.title || it.summary || it.text || '';
    const summary = it.summary || it.text || '';
    const summaryEn = it.summary_en || it.text_en || '';
    const link = it.link || '';
    const repo = it.repo || (link.indexOf('github.com') >= 0 || link.indexOf('gitee.com') >= 0 ? link : '');
    const caps = it.cap ? [it.cap] : [];
    const cls = this.classifyDynamic(
      cleanText([title, it.title_en || ''].join(' ')),
      [summary, summaryEn, it.tag || '', it.repo || '', it.cap || '', it.domain || '', repo].join(' '),
      'live', { domain: it.domain || '', repo, caps }
    );
    const categories = deriveCategories(Object.assign({}, it, {
      l1: cls.l1, l2: cls.l2, l3: cls.l3, repo, title, summary, summary_en: summaryEn
    }));
    let imp = ({ message: 0.72, update: 0.68, project: 0.48, image: 0.38, community: 0.66 })[typ] || 0.5;
    if (typ === 'update' && (String(title).indexOf('上线') >= 0 || String(it.tag || '').indexOf('全面更新') >= 0)) imp = 0.78;
    let url = link;
    if (!url) {
      if (typ === 'image' && it.image) url = 'gallery.html?shot=' + encodeURIComponent(it.id || '');
      else if (typ === 'project') url = 'projects.html';
      else if (typ === 'update') url = 'updates.html';
      else url = 'community.html';
    }
    const base = this._entryBase(cls.l1, cls.l2, cls.l3, cls.conf, cls.signals, cls.keywords, title + ' ' + summary);
    return Object.assign({
      id: 'live:' + (it.id || clusterKey(title)),
      source: 'live', type: typ, source_type: typ,
      time: isoDate(it.time, new Date().toISOString()),
      title: cleanText(title), title_en: cleanText(it.title_en || ''),
      summary: cleanText(summary).slice(0, 700), summary_en: cleanText(summaryEn).slice(0, 700),
      url, image: it.image || '', repo: repo || '', tag: it.tag || '', tag_en: it.tag_en || '',
      author: it.author || 'Z-Studio', author_en: it.author_en || '', role: it.role || '',
      categories,
      importance: imp, cluster: clusterKey(title), lang: detectLang(cleanText(title) + ' ' + cleanText(summary))
    }, base);
  }

  entryFromUpdate(u, index) {
    const title = u.title || '';
    const summary = u.summary || '';
    const link = u.link || '';
    let repo = '';
    const m = /^https?:\/\/(?:www\.)?(?:github\.com|gitee\.com)\/[^/?#]+\/([^/?#]+)/i.exec(link);
    if (m) repo = m[1];
    let cls = this.classifyDynamic(title, [summary, u.tag || '', repo].join(' '), 'update', { repo });
    if (u.source !== 'auto') {
      cls = { l1: 'platform', l2: 'platform-site', l3: 'site-updates', conf: 0.95, signals: ['site:manual'], keywords: cls.keywords || [] };
    }
    const categories = deriveCategories(Object.assign({}, u, {
      l1: cls.l1, l2: cls.l2, l3: cls.l3, repo, title, summary
    }));
    const typ = (u.tag === '发布' || link.indexOf('releases/tag') >= 0) ? 'release' : (u.source !== 'auto' ? 'site' : 'update');
    const imp = (typ === 'release' || typ === 'site') ? 0.78 : 0.6;
    const uid = 'upd-' + sha1((u.date || '') + '|' + title).slice(0, 12);
    const base = this._entryBase(cls.l1, cls.l2, cls.l3, cls.conf, cls.signals, cls.keywords, title + ' ' + summary);
    return Object.assign({
      id: 'update:' + uid,
      source: 'update', type: typ, source_type: 'update',
      time: isoDate(u.date, new Date().toISOString()),
      title: cleanText(title), title_en: cleanText(u.title_en || ''),
      summary: cleanText(summary).slice(0, 700), summary_en: cleanText(u.summary_en || '').slice(0, 700),
      url: link || 'updates.html', image: '', repo,
      tag: u.tag || '更新', tag_en: u.tag_en || '', author: 'Z-Studio 运营', author_en: 'Z-Studio Ops', role: '',
      categories,
      importance: imp, cluster: clusterKey(title), lang: detectLang(cleanText(title) + ' ' + cleanText(summary))
    }, base);
  }

  entryFromCommunity(c) {
    const title = c.title || cleanText(c.text || '').slice(0, 48);
    const body = c.text || '';
    const cls = this.classifyDynamic(title + ' ' + cleanText(body).slice(0, 40), [body, c.tag || ''].join(' '), 'community', {});
    if (/社区论坛|邀请码|QQ \u7fa4|群友|社区/.test(title + ' ' + String(body).slice(0, 60)) && cls.conf < 0.72) {
      cls.l1 = 'platform'; cls.l2 = 'platform-community'; cls.l3 = 'community-events'; cls.conf = 0.7; cls.signals = ['community'];
    }
    const categories = deriveCategories(Object.assign({}, c, {
      l1: cls.l1, l2: cls.l2, l3: cls.l3, title, summary: body
    }));
    const base = this._entryBase(cls.l1, cls.l2, cls.l3, cls.conf, cls.signals, cls.keywords, title + ' ' + body);
    return Object.assign({
      id: 'community:' + (c.id || clusterKey(body)),
      source: 'community', type: 'community', source_type: 'community',
      time: isoDate(c.time, new Date().toISOString()),
      title: cleanText(title), title_en: cleanText(c.title_en || ''),
      summary: cleanText(body).slice(0, 700), summary_en: cleanText(c.text_en || '').slice(0, 700),
      url: c.link || 'community.html', image: '', repo: '',
      tag: c.tag || '社区', tag_en: c.tag_en || '', author: c.author || '社区', author_en: c.author_en || '', role: c.role || '',
      categories,
      importance: 0.68, cluster: clusterKey(title), lang: detectLang(cleanText(title) + ' ' + cleanText(body))
    }, base);
  }

  /** Called by SiteData hooks after live push / updates bundle write. */
  ingestLive(item) {
    if (!item || !item.id) return null;
    try {
      this.ensureIndex();
      const e = this.entryFromLive(item);
      this._appendArchive([e]);
      return e;
    } catch (err) { return null; }
  }

  ingestUpdates(updates) {
    if (!Array.isArray(updates)) return 0;
    try {
      this.ensureIndex();
      const entries = updates.map((u) => this.entryFromUpdate(u));
      return this._appendArchive(entries);
    } catch (err) { return 0; }
  }

  /** 用户投稿（/push.html → /api/zstudio/submissions）纳入站内动态档案与推荐/搜索数据。 */
  entryFromSubmission(s) {
    const title = s.title || cleanText(s.text || '').slice(0, 60) || '用户投稿';
    const body = s.text || '';
    const l1 = String(s.l1 || 'platform');
    const l2 = String(s.l2 || 'platform-community');
    const l3 = String(s.l3 || 'community-qa');
    const base = this._entryBase(l1, l2, l3, Number(s.conf) || 0.5, s.signals || [], s.keywords || [], title + ' ' + body);
    const img = Array.isArray(s.images) && s.images.length ? (s.images[0].url || '') : '';
    const author = (s.author && (s.author.displayName || s.author.username)) || '社区用户';
    const catName = s.l3_name || l3;
    return Object.assign({
      id: 'submission:' + (s.id || clusterKey(title)),
      source: 'submission', type: 'community', source_type: 'submission',
      time: isoDate(s.created_at, new Date().toISOString()),
      title: cleanText(title), title_en: '',
      summary: cleanText(body).slice(0, 700), summary_en: '',
      url: s.url || ('submission.html?id=' + encodeURIComponent(s.id || '')),
      image: img, repo: '', tag: catName, tag_en: s.l3_name_en || '',
      author: cleanText(author), author_en: '', role: '社区投稿', role_en: 'Community contribution',
      categories: deriveCategories({ l1, l2, l3, title, summary: body, tag: catName, url: s.url || '' }),
      importance: 0.62, cluster: clusterKey(title), lang: detectLang(cleanText(title) + ' ' + cleanText(body))
    }, base);
  }

  ingestSubmission(s) {
    return this.updateSubmission(s);
  }

  _writeArchiveMap() {
    const entries = Array.from(this._ensureArchive().values())
      .sort((a, b) => (epoch(b.time) - epoch(a.time)) || ((b.importance || 0) - (a.importance || 0)));
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.archivePath + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), 'utf8');
    fs.renameSync(tmp, this.archivePath);
    try { this._archiveMtime = fs.statSync(this.archivePath).mtimeMs; } catch (e) { /* ignore */ }
  }

  updateSubmission(s) {
    if (!s || !s.id) return null;
    try {
      this.ensureIndex();
      const e = this.entryFromSubmission(s);
      const map = this._ensureArchive();
      map.set('submission:' + s.id, e);
      this._writeArchiveMap();
      return e;
    } catch (err) { return null; }
  }

  removeSubmission(id) {
    if (!id) return false;
    try {
      const map = this._ensureArchive();
      const key = 'submission:' + String(id);
      if (!map.has(key)) return false;
      map.delete(key);
      this._writeArchiveMap();
      return true;
    } catch (err) { return false; }
  }

  /** Ensure current live/updates/community data are represented in durable archive. */
  syncArchive() {
    const map = this._ensureArchive();
    if (this._syncing) return this._archiveList();
    this._syncing = true;
    try {
      this.ensureIndex();
      const fresh = [];
      const live = this.siteData ? this.siteData.getLive() : null;
      if (live) {
        for (const it of (live.items || [])) {
          const e = this.entryFromLive(it);
          if (!map.has(e.id)) fresh.push(e);
        }
        for (const c of (live.community || [])) {
          const e = this.entryFromCommunity(c);
          if (!map.has(e.id)) fresh.push(e);
        }
      }
      const upd = this.siteData ? this.siteData.readJson('updates.json', null) : null;
      if (upd && Array.isArray(upd.items)) {
        for (const u of upd.items) {
          const e = this.entryFromUpdate(u);
          if (!map.has(e.id)) fresh.push(e);
        }
      }
      if (fresh.length) this._appendArchive(fresh);
    } catch (e) { /* ignore sync errors */ }
    this._syncing = false;
    return this._archiveList();
  }

  // --------------------------------------------------------- dynamic pseudo items
  _dynamicItems() {
    const idx = this.ensureIndex();
    const known = this._indexMap || new Map();
    const out = [];
    for (const e of this.syncArchive()) {
      if (known.has(e.id)) continue;
      let kind = 'live';
      if (e.type === 'update' || e.type === 'release' || e.type === 'site') kind = 'update';
      else if (e.type === 'community') kind = 'community';
      else if (e.type === 'forum') kind = 'forum';
      out.push({
        id: e.id, kind, ref: e.id.split(':').slice(1).join(':'),
        title: e.title, title_en: e.title_en, summary: e.summary, summary_en: e.summary_en,
        url: e.url, image: e.image || '', domain: e.l1,
        l1: e.l1, l2: e.l2, l3: e.l3, path: e.path,
        tags: e.signals || [], keywords: e.keywords || [], conf: e.conf,
        repo: e.repo || '', github: e.repo && /github\.com/.test(e.repo) ? e.repo : '', gitee: '',
        date: e.time, importance: e.importance || 0.5,
        badges: [e.tag || kind, e.author || ''], source: 'dynamic', dynamic: true,
        source_type: e.type, tag: e.tag || '', author: e.author || ''
      });
    }
    return out;
  }

  allItems() {
    let base = this._items();
    if (this.autopilot) {
      base = base.map((it) => this.autopilot.overlayBaseItem(it));
      try { base = base.concat(this.autopilot.extraItems()); } catch (e) { /* autopilot overlay must not break hub */ }
    }
    return base.concat(this._dynamicItems());
  }

  /** Recompute three-level taxonomy counts from the current live item set (base + auto + rolling feed). */
  _taxView() {
    const d = this.tax.data();
    if (!d) return null;
    const items = this.allItems();
    let apVer = '';
    if (this.autopilot) { try { apVer = this.autopilot._version + '|' + (this.autopilot.registry().updated || ''); } catch (e) { apVer = ''; } }
    const key = items.length + '|' + apVer + '|' + (this._ensureArchive().size) + '|' + (d.updated || '');
    if (this._taxViewCache && this._taxViewKey === key) return this._taxViewCache;
    const clone = JSON.parse(JSON.stringify(d));
    const flat = new Map();
    const counts = { items: items.length, by_kind: {}, l1: 0, l2: 0, l3: 0 };
    clone.l1 = clone.l1 || [];
    for (const a of clone.l1) {
      a.count = 0; a.counts_by_kind = {};
      flat.set(a.id, { level: 'l1', id: a.id, node: a, parent: null });
      counts.l1++;
      for (const b of (a.children || [])) {
        b.count = 0; b.counts_by_kind = {};
        flat.set(b.id, { level: 'l2', id: b.id, node: b, parent: a.id, l1: a.id });
        counts.l2++;
        for (const c of (b.children || [])) {
          c.count = 0; c.counts_by_kind = {};
          flat.set(c.id, { level: 'l3', id: c.id, node: c, parent: b.id, l1: a.id, l2: b.id });
          counts.l3++;
        }
      }
    }
    for (const it of items) {
      if (!it) continue;
      const kind = it.kind || 'live';
      counts.by_kind[kind] = (counts.by_kind[kind] || 0) + 1;
      const a = flat.get(it.l1); const b = flat.get(it.l2); const c = flat.get(it.l3);
      for (const [node, level] of [[a, 'l1'], [b, 'l2'], [c, 'l3']]) {
        if (!node) continue;
        node.node.count = (node.node.count || 0) + 1;
        node.node.counts_by_kind = node.node.counts_by_kind || {};
        node.node.counts_by_kind[kind] = (node.node.counts_by_kind[kind] || 0) + 1;
      }
    }
    // Recompute totals from l1 nodes for consistency
    clone.counts = counts;
    this._taxViewCache = { data: clone, flat };
    this._taxViewKey = key;
    return this._taxViewCache;
  }

  // ------------------------------------------------------------- helpers
  _normalizeFilters(o) {
    const f = {};
    if (o.l1) f.l1 = String(o.l1);
    if (o.l2) f.l2 = String(o.l2);
    if (o.l3) f.l3 = String(o.l3);
    const cats = normalizeCategoryList(o.category != null ? o.category : o.categories);
    if (cats.length) f.cats = cats;
    if (o.kind && o.kind !== 'all') {
      f.kinds = new Set(String(o.kind).split(',').map((s) => s.trim()).filter(Boolean));
    }
    if (o.kind && f.kinds && f.kinds.has('content')) {
      ['capability', 'module', 'solution', 'project', 'demo'].forEach((k) => f.kinds.add(k));
    }
    return f;
  }

  _passes(it, f) {
    if (f.l1 && it.l1 !== f.l1) return false;
    if (f.l2 && it.l2 !== f.l2) return false;
    if (f.l3 && it.l3 !== f.l3) return false;
    if (f.cats) {
      const own = normalizeCategoryList([].concat(Array.isArray(it.categories) ? it.categories : [], it.domain || ''))
        .concat(it.tag ? [it.tag] : []).map((x) => String(x).toLowerCase());
      if (!f.cats.some((c) => own.indexOf(String(c).toLowerCase()) >= 0)) return false;
    }
    if (f.kinds) {
      let ok = f.kinds.has(it.kind);
      if (!ok && it.kind === 'live' && f.kinds.has('update') && it.source_type === 'update') ok = true;
      if (!ok) return false;
    }
    return true;
  }

  _profileDef(profile) {
    const d = this.tax.data() || {};
    const defs = (d.personas && d.personas.definitions) || [];
    return defs.find((p) => p.id === profile) || PERSONA_FALLBACK[profile] || PERSONA_FALLBACK.explorer;
  }

  _validProfile(p) {
    p = String(p || '').trim().toLowerCase();
    if (p === 'auto' || p === 'visitor' || !p) return 'explorer';
    if (PERSONA_FALLBACK[p]) return p;
    const d = this.tax.data() || {};
    const defs = (d.personas && d.personas.definitions) || [];
    if (defs.some((x) => x && x.id === p)) return p;
    return 'explorer';
  }

  _profileWeight(it, profile) {
    const d = this.tax.data() || {};
    const w = (d.personas && d.personas.l1_weights) || {};
    const l1w = w[it.l1];
    let base = 0.5;
    if (typeof l1w === 'number') base = 0.35 + l1w;
    else if (l1w && typeof l1w === 'object') base = 0.35 + (Number(l1w[profile]) || 0.45);
    // l3 persona override if present
    const f = this.tax.l3Info(it.l3);
    const node = f && f.node;
    if (node && node.personas && typeof node.personas === 'object') {
      const pw = node.personas[profile];
      if (typeof pw === 'number') base += pw * 0.35;
    }
    return base;
  }

  _diverseSelect(scored, limit, opts) {
    const o = opts || {};
    const imageCap = o.kind === 'image' ? limit : Math.max(2, Math.floor(limit * (o.imageRatio || 0.36)));
    const kindCap = {};
    if (o.kind === 'all' || !o.kind) {
      kindCap.live = Math.max(2, Math.floor(limit * 0.34));
      kindCap.update = Math.max(2, Math.floor(limit * 0.32));
      kindCap.image = imageCap;
    }
    const l3Count = new Map();
    const kindCount = new Map();
    const picked = [];
    const remaining = scored.slice();
    while (picked.length < limit && remaining.length) {
      let bestI = -1, bestAdj = -Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const it = remaining[i];
        let penalty = 0;
        if (it.kind === 'image' && (kindCount.get('image') || 0) >= imageCap) penalty += 100;
        if (kindCap[it.kind] != null && (kindCount.get(it.kind) || 0) >= kindCap[it.kind]) penalty += 40;
        penalty += (l3Count.get(it.l3) || 0) * 0.22;
        penalty += (kindCount.get(it.kind) || 0) * 0.06;
        const adj = (it._score || 0) - penalty;
        if (adj > bestAdj) { bestAdj = adj; bestI = i; }
      }
      if (bestI < 0) break;
      const it = remaining.splice(bestI, 1)[0];
      if ((it.kind === 'image' && (kindCount.get('image') || 0) >= imageCap) || (kindCap[it.kind] != null && (kindCount.get(it.kind) || 0) >= kindCap[it.kind])) {
        // quotas exhausted; skip this item entirely
        continue;
      }
      picked.push(it);
      kindCount.set(it.kind, (kindCount.get(it.kind) || 0) + 1);
      l3Count.set(it.l3, (l3Count.get(it.l3) || 0) + 1);
      if (picked.length >= limit) break;
    }
    // If quotas blocked too much (e.g. niche topic with only images), relax quotas for remaining slots
    if (picked.length < limit) {
      const used = new Set(picked.map((x) => x.id));
      for (const it of scored) {
        if (picked.length >= limit) break;
        if (!used.has(it.id)) { picked.push(it); used.add(it.id); }
      }
    }
    return picked;
  }

  _stripInternal(items) {
    return items.map((it) => {
      const o = this.tax.enrich(it, 'zh');
      delete o._score;
      return o;
    });
  }

  // ------------------------------------------------------------------ search
  _searchContext(q) {
    const tokens = this.tax.tokenizeQuery(q);
    const intents = this.tax.classifyQueryAll(q);
    const intent = intents.length ? intents[0] : this.tax.classifyQuery(q);
    return { tokens, intents: intents.length ? intents : (intent ? [intent] : []), intent };
  }

  _scoreItem(it, ctx) {
    const raw = ctx.tokens.raw;
    const title = (it.title || '').toLowerCase();
    const titleEn = (it.title_en || '').toLowerCase();
    const keywords = ((it.keywords || []).join(' ') + ' ' + (it.tags || []).join(' ') + ' ' + (it.categories || []).join(' ')).toLowerCase();
    const summary = (it.summary || '').toLowerCase() + ' ' + (it.summary_en || '').toLowerCase();
    const names = this._pathNames(it).toLowerCase();
    let score = 0;
    if (raw) {
      if (title.indexOf(raw) >= 0) score += 18;
      if (titleEn.indexOf(raw) >= 0) score += 15;
      if (keywords.indexOf(raw) >= 0) score += 7;
      if (summary.indexOf(raw) >= 0) score += 4.5;
    }
    const addTerm = (term, mult) => {
      if (!term || STOP_QUERY.has(term)) return;
      const w = Math.min(1.9, 0.7 + term.length * 0.12) * (mult || 1);
      if (title.indexOf(term) >= 0) score += 12 * w;
      if (titleEn.indexOf(term) >= 0) score += 10 * w;
      if (keywords.indexOf(term) >= 0) score += 6 * w;
      if (names.indexOf(term) >= 0) score += 4.2 * w;
      if (summary.indexOf(term) >= 0) score += 2.2 * w;
      const prod = it.product || '';
      if (prod && prod.toLowerCase().indexOf(term) >= 0) score += 8 * w;
    };
    for (const t of ctx.tokens.terms) addTerm(t, 1);
    for (const t of ctx.tokens.expanded) addTerm(t, 0.36);
    if (ctx.intents && ctx.intents.length) {
      let bestB = 0;
      for (const itn of ctx.intents) {
        let b = 0;
        if (it.l3 === itn.l3) b = 7.5;
        else if (it.l2 === itn.l2) b = 3.4;
        else if (it.l1 === itn.l1) b = 1.7;
        if (b > bestB) bestB = b;
      }
      score += bestB;
    }
    if (score > 0) score += (it.importance || 0.5) * 1.15;
    return Math.round(score * 1000) / 1000;
  }

  _pathNames(it) {
    const d = this.tax.data();
    if (!d) return it.path || '';
    const f = d.l1 && d.l1.find((x) => x.id === it.l1);
    const l2 = f && (f.children || []).find((x) => x.id === it.l2);
    const l3 = l2 && (l2.children || []).find((x) => x.id === it.l3);
    return [it.l1, f ? f.name_zh : '', f ? f.name_en : '', it.l2, l2 ? l2.name_zh : '', l2 ? l2.name_en : '',
      it.l3, l3 ? l3.name_zh : '', l3 ? l3.name_en : ''].join(' ');
  }

  _mentions(it, q) {
    // For search result explanations
    const lc = (it.title + ' ' + (it.title_en || '')).toLowerCase();
    const raw = String(q || '').toLowerCase();
    return raw && lc.indexOf(raw) >= 0;
  }

  search(opts) {
    opts = opts || {};
    const q = cleanText(opts.q || '');
    const f = this._normalizeFilters(opts);
    const limit = intParam(opts.limit, 24, 1, 60);
    const offset = intParam(opts.offset, 0, 0, 10000);
    const ctx = this._searchContext(q);
    let pool = this.allItems().filter((it) => this._passes(it, f));
    const before = pool.length;
    let scored;
    if (q) {
      scored = [];
      for (const it of pool) {
        const sc = this._scoreItem(it, ctx);
        if (sc >= 2.0) scored.push(Object.assign({}, it, { _score: sc }));
      }
      scored.sort((a, b) => b._score - a._score || (b.importance || 0) - (a.importance || 0));
    } else {
      scored = pool.map((it) => Object.assign({}, it, { _score: it.importance || 0.4 }))
        .sort((a, b) => b._score - a._score);
    }
    let picked;
    if (opts.diverse === '0' || opts.diverse === 0) {
      picked = scored.slice(offset, offset + limit);
    } else {
      // diversity across full scored list then slice (offset support)
      const allPicked = this._diverseSelect(scored, Math.min(scored.length, offset + limit), { kind: opts.kind || 'all', imageRatio: 0.38 });
      picked = allPicked.slice(offset);
    }
    const items = this._stripInternal(picked);
    const intentInfo = ctx.intents && ctx.intents.length ? this._enrichPath(ctx.intents[0].l1, ctx.intents[0].l2, ctx.intents[0].l3) : null;
    const intentList = (ctx.intents || []).map((x) => this._enrichPath(x.l1, x.l2, x.l3)).filter(Boolean);
    const suggestions = this._searchSuggestions(q, picked);
    return {
      ok: true, engine: 'content-hub', q,
      terms: ctx.tokens.terms.concat(ctx.tokens.expanded),
      intent: intentInfo,
      intents: intentList,
      total: q ? scored.length : before,
      count: items.length, limit, offset,
      hasMore: offset + items.length < (q ? scored.length : before),
      items, suggestions,
      updated: this.ensureIndex().updated || null
    };
  }

  _searchSuggestions(q, picked) {
    const out = [];
    const seen = new Set();
    const add = (l3) => {
      if (!l3 || seen.has(l3)) return;
      seen.add(l3);
      const r = this.tax.resolveL3(l3);
      if (!r) return;
      const f = this.tax.flat().get(l3);
      if (!f) return;
      out.push({ l3, l1: r.l1, l2: r.l2, name_zh: f.node.name_zh, name_en: f.node.name_en, url: 'topics.html?path=' + encodeURIComponent([r.l1, r.l2, r.l3].join('|')) });
    };
    for (const it of picked.slice(0, 6)) add(it.l3);
    if (out.length < 3) {
      for (const x of this._items()) { add(x.l3); if (out.length >= 4) break; }
    }
    return out.slice(0, 6);
  }

  _enrichPath(l1, l2, l3) {
    const pathStr = [l1, l2, l3].filter(Boolean).join('|');
    const d = this.tax.describePath(pathStr);
    if (!d) return null;
    return {
      l1, l2: l2 || null, l3: l3 || null, path: pathStr,
      name_zh: d.l3 ? d.l3.name_zh : (d.l2 ? d.l2.name_zh : d.l1.name_zh),
      name_en: d.l3 ? (d.l3.name_en || d.l3.name_zh) : (d.l2 ? (d.l2.name_en || d.l2.name_zh) : (d.l1.name_en || d.l1.name_zh)),
      url: 'topics.html?path=' + encodeURIComponent(pathStr)
    };
  }

  // ------------------------------------------------------------------- query
  query(opts) {
    opts = opts || {};
    const f = this._normalizeFilters(opts);
    const limit = intParam(opts.limit, 18, 1, 60);
    const offset = intParam(opts.offset, 0, 0, 10000);
    const sort = String(opts.sort || (opts.q ? 'relevance' : 'important'));
    const q = cleanText(opts.q || '');
    const ctx = q ? this._searchContext(q) : null;
    let pool = this.allItems().filter((it) => this._passes(it, f));
    const total = pool.length;
    let scored;
    if (q) {
      scored = [];
      for (const it of pool) {
        const sc = this._scoreItem(it, ctx);
        if (sc >= 1.2) scored.push(Object.assign({}, it, { _score: sc }));
      }
      scored.sort((a, b) => b._score - a._score || (b.importance || 0) - (a.importance || 0));
    } else {
      scored = pool.map((it) => Object.assign({}, it, {
        _score: sort === 'new'
          ? (epoch(it.date) / 1e12) + (it.importance || 0.3)
          : (it.importance || 0.4)
      }));
      if (sort === 'new') scored.sort((a, b) => epoch(b.date) - epoch(a.date) || (b.importance || 0) - (a.importance || 0));
      else scored.sort((a, b) => b._score - a._score);
    }
    const pickedAll = (opts.diverse === '0' || opts.diverse === 0)
      ? scored.slice(offset, offset + limit)
      : this._diverseSelect(scored, Math.min(scored.length, offset + limit), {
        kind: opts.kind || 'all',
        imageRatio: opts.image_ratio != null ? Number(opts.image_ratio) : 0.38
      }).slice(offset);
    const items = this._stripInternal(pickedAll);
    return {
      ok: true, engine: 'content-hub', total, count: items.length,
      limit, offset, hasMore: offset + items.length < total,
      sort, query: q, items,
      taxonomy_updated: this.tax.data() ? this.tax.data().updated : null
    };
  }

  // --------------------------------------------------------------- recommend
  recommend(opts) {
    opts = opts || {};
    const profile = this._validProfile(opts.profile);
    const pdef = this._profileDef(profile);
    const kind = String(opts.kind || 'all');
    const limit = intParam(opts.limit, 12, 1, 40);
    const q = cleanText(opts.q || '');
    const exclude = new Set(String(opts.exclude || '').split(',').map((s) => s.trim()).filter(Boolean));
    const f = this._normalizeFilters({
      kind, l1: opts.l1, l2: opts.l2, l3: opts.l3
    });
    if (opts.domain && !f.l1) {
      const dm = (this.tax.data() && this.tax.data().domain_map) || {};
      if (dm[opts.domain]) f.l1 = dm[opts.domain];
    }
    const ctx = q ? this._searchContext(q) : null;
    const contextStr = cleanText(opts.context || '').toLowerCase();
    let pool = this.allItems().filter((it) => !exclude.has(it.id) && !exclude.has(it.kind + ':' + it.ref) && this._passes(it, f));
    const totalCandidates = pool.length;
    const scored = [];
    for (const it of pool) {
      let s = 0;
      if (ctx) {
        const sc = this._scoreItem(it, ctx);
        if (sc < 1.5) continue;
        s += sc * 1.1;
      } else {
        s += (it.importance || 0.4) * 2.2;
      }
      s += this._profileWeight(it, profile) * (ctx ? 0.8 : 1.5);
      if (contextStr) {
        if (it.l3 && contextStr.indexOf(it.l3) >= 0) s += 3.2;
        const hay = ((it.title || '') + ' ' + (it.keywords || []).join(' ') + ' ' + this._pathNames(it)).toLowerCase();
        for (const t of contextStr.split(/[^a-z0-9\u4e00-\u9fff]+/).filter((x) => x.length >= 2)) {
          if (hay.indexOf(t) >= 0) s += 0.7;
        }
      }
      // slight boost for direct capabilities/solutions in mixed mode
      if (kind === 'all' && it.kind === 'capability') s += 0.35;
      if (kind === 'all' && it.kind === 'solution') s += 0.3;
      if (!ctx && kind === 'image') s = (it.importance || 0.42) + this._profileWeight(it, profile) * 0.5 + ((it.width || 0) >= 1000 ? 0.08 : 0);
      scored.push(Object.assign({}, it, { _score: s }));
    }
    scored.sort((a, b) => b._score - a._score || (b.importance || 0) - (a.importance || 0));
    const picked = this._diverseSelect(scored, limit, { kind, imageRatio: 0.34 });
    const items = this._stripInternal(picked).map((it) => {
      it.reason = this._recommendReason(it, pdef, q, profile);
      return it;
    });
    return {
      ok: true, engine: 'content-hub',
      profile, profile_name: pdef.name_zh, profile_name_en: pdef.name_en,
      kind, q, total_candidates: totalCandidates, count: items.length,
      items, updated: this.ensureIndex().updated || null
    };
  }

  _recommendReason(it, pdef, q, profile) {
    const names = this.tax.enrich(it);
    if (q) {
      return {
        zh: '匹配“' + q + '” · ' + names.l3_name,
        en: 'Matches "' + q + '" · ' + names.l3_name_en
      };
    }
    const kw = (it.keywords || [])[0] || it.tags && it.tags[0] || '';
    return {
      zh: '适合' + pdef.name_zh + ' · ' + names.l1_name + ' / ' + names.l3_name + (kw ? '（' + kw + '）' : ''),
      en: 'For ' + pdef.name_en + ' · ' + names.l1_name_en + ' / ' + names.l3_name_en + (kw ? ' (' + kw + ')' : '')
    };
  }

  // -------------------------------------------------------------------- feed
  getFeed(opts) {
    opts = opts || {};
    const f = this._normalizeFilters(opts);
    const limit = intParam(opts.limit, 40, 1, 200);
    const offset = intParam(opts.offset, 0, 0, 100000);
    const dedupe = !(opts.dedupe === '0' || opts.dedupe === 0 || opts.include_dupes === '1' || opts.include_dupes === 1);
    const sort = String(opts.sort || 'time');
    const q = cleanText(opts.q || '');
    const ctx = q ? this._searchContext(q) : null;
    let all = this.syncArchive();
    // 多类别筛选：category=工具,视觉 时，命中任意一个类别即返回，实现一条内容向多个类别辐射。
    if (f.cats) {
      all = all.filter((e) => {
        const own = normalizeCategoryList([].concat(Array.isArray(e.categories) ? e.categories : [], e.domain || ''))
          .concat(e.tag ? [e.tag] : []).map((x) => String(x).toLowerCase());
        return f.cats.some((c) => own.indexOf(String(c).toLowerCase()) >= 0);
      });
    }
    // Project-scoped push history (project page): match stable project tokens against repo / url id / taxonomy signals.
    const projRaw = String(opts.project || '').trim().toLowerCase();
    const projToks = projRaw ? projRaw.split(/[,\s]+/).filter((t) => t.length >= 2) : [];
    if (projToks.length) {
      all = all.filter((e) => {
        const repo = String(e.repo || '').toLowerCase().replace(/\.git$/i, '');
        const url = String(e.url || '').toLowerCase();
        const sig = ((e.signals || []).join(' ') + ' ' + (e.keywords || []).join(' ')).toLowerCase();
        return projToks.some((t) => repo.indexOf(t) >= 0 || url.indexOf('=' + t) >= 0 || sig.indexOf(t) >= 0);
      });
      all = all.slice().sort((a, b) => epoch(b.time) - epoch(a.time));
    }
    // filters
    all = all.filter((e) => {
      if (f.l1 && e.l1 !== f.l1) return false;
      if (f.l2 && e.l2 !== f.l2) return false;
      if (f.l3 && e.l3 !== f.l3) return false;
      if (f.cats) {
        const own = normalizeCategoryList([].concat(Array.isArray(e.categories) ? e.categories : [], e.domain || ''))
          .concat(e.tag ? [e.tag] : []).map((x) => String(x).toLowerCase());
        if (!f.cats.some((c) => own.indexOf(String(c).toLowerCase()) >= 0)) return false;
      }
      if (f.kinds) {
        const k = e.type;
        let ok = f.kinds.has(k) || (e.source === 'live' && f.kinds.has('live'));
        if (!ok && f.kinds.has('update') && (k === 'update' || k === 'release' || k === 'site')) ok = true;
        if (!ok) return false;
      }
      if (opts.source && e.source !== opts.source) return false;
      return true;
    });
    if (q) {
      const scored = [];
      for (const e of all) {
        const pseudo = { title: e.title, title_en: e.title_en, keywords: e.keywords || [], tags: e.signals || [], summary: e.summary, summary_en: e.summary_en, importance: e.importance || 0.5, l1: e.l1, l2: e.l2, l3: e.l3 };
        const sc = this._scoreItem(pseudo, ctx);
        if (sc >= 2.0) scored.push(Object.assign({}, e, { _score: sc }));
      }
      scored.sort((a, b) => b._score - a._score || epoch(b.time) - epoch(a.time));
      all = scored;
    } else if (sort === 'important') {
      all = all.slice().sort((a, b) => ((b.importance || 0) - (a.importance || 0)) || (epoch(b.time) - epoch(a.time)));
    }
    const before = all.length;
    let filtered = all;
    let hidden = 0;
    if (dedupe) {
      const seen = new Set();
      filtered = [];
      for (const e of all) {
        const ck = e.cluster || clusterKey(e.title);
        if (seen.has(ck)) { hidden++; continue; }
        seen.add(ck);
        filtered.push(e);
      }
    }
    // S5：同项目同日聚合（展示层收缩；归档事件完整保留在 feed-archive.ndjson）。
    // 默认关闭，仅当请求参数 group_same_day=1 时开启，避免影响其他 feed 消费者。
    const groupSameDay = opts.group_same_day === '1' || opts.group_same_day === 1;
    if (groupSameDay) {
      const groups = aggregateArchiveFeed(filtered);
      filtered = groups.map(function (g) {
        const rep = Object.assign({}, filtered.find(function (e) { return e.id === g.latest_id; }) || {});
        rep.id = g.latest_id || rep.id;
        rep.time = g.latest_time || rep.time;
        rep.title = g.latest_title || rep.title;
        rep.title_en = g.latest_title_en || rep.title_en;
        rep.url = g.link || rep.url;
        rep.image = g.image || rep.image;
        rep.repo = g.repo || rep.repo;
        rep.group_count = g.count;
        rep.group_members = g.members;
        rep.group_type_count = g.type_count;
        if (Array.isArray(g.categories) && g.categories.length) rep.categories = g.categories;
        return rep;
      });
    }
    const dupeCount = new Map();
    for (const e of all) {
      const ck = e.cluster || clusterKey(e.title);
      dupeCount.set(ck, (dupeCount.get(ck) || 0) + 1);
    }
    const page = filtered.slice(offset, offset + limit).map((e) => {
      const o = this.tax.enrich(e);
      o.dupes = Math.max(0, (dupeCount.get(e.cluster || clusterKey(e.title)) || 1) - 1);
      o.group_count = e.group_count || 1;
      o.group_members = e.group_members || [];
      o.kind = 'feed';
      o.ref = e.id;
      o.kind_group = (o.type === 'update' || o.type === 'release' || o.type === 'site') ? 'update' : o.type;
      return o;
    });
    const facets = { l1: {}, type: {}, categories: {} };
    for (const e of filtered) {
      facets.l1[e.l1] = (facets.l1[e.l1] || 0) + 1;
      const kg = (e.type === 'update' || e.type === 'release' || e.type === 'site') ? 'update' : e.type;
      facets.type[kg] = (facets.type[kg] || 0) + 1;
      for (const c of (Array.isArray(e.categories) ? e.categories : [])) {
        facets.categories[c] = (facets.categories[c] || 0) + 1;
      }
    }
    return {
      ok: true, engine: 'content-hub', total: filtered.length, before_dedupe: before,
      hidden_dupes: hidden, limit, offset, count: page.length,
      has_more: offset + page.length < filtered.length,
      items: page, facets,
      archive_total: this._ensureArchive().size
    };
  }

  // ------------------------------------------------------------------- topic
  topic(opts) {
    opts = opts || {};
    let pathStr = String(opts.path || '');
    if (!pathStr) {
      const parts = [opts.l1, opts.l2, opts.l3].filter(Boolean);
      pathStr = parts.join('|');
    }
    const view = this._taxView();
    const d = view ? view.data : this.tax.data();
    if (!d) return { ok: false, error: 'taxonomy_unavailable' };
    const desc = this.tax.describePath(pathStr);
    if (!desc) return { ok: false, error: 'topic_not_found', path: pathStr };
    const vf = view ? view.flat : null;
    const vL1 = vf && vf.get(desc.l1.id) ? vf.get(desc.l1.id).node : desc.l1;
    const vL2 = vf && desc.l2 && vf.get(desc.l2.id) ? vf.get(desc.l2.id).node : desc.l2;
    const vL3 = vf && desc.l3 && vf.get(desc.l3.id) ? vf.get(desc.l3.id).node : desc.l3;
    const l1 = vL1, l2 = vL2, l3 = vL3;
    const level = l3 ? 'l3' : (l2 ? 'l2' : 'l1');
    const node = l3 || l2 || l1;
    const itemPath = {
      l1: l1.id,
      l2: l2 ? l2.id : (l3 ? l2.id : undefined),
      l3: l3 ? l3.id : undefined
    };
    const filterPath = { l1: l1.id };
    if (l2) filterPath.l2 = l2.id;
    if (l3) filterPath.l3 = l3.id;
    const limit = intParam(opts.limit, 18, 1, 60);
    const rec = this.recommend(Object.assign({}, filterPath, {
      kind: opts.kind || 'all', limit, sort: opts.sort || 'important',
      profile: opts.profile || 'explorer'
    }));
    const cards = rec.items;
    const totalItems = opts.kind && opts.kind !== 'all' ? (this.query(Object.assign({}, filterPath, { kind: opts.kind, limit: 1 })).total) : (node.count || rec.total_candidates || 0);
    // Recent feed in this topic: for L1 include descendants; for L2/L3 filter by ids
    const feed = this.getFeed({ l1: l1.id, l2: l2 ? l2.id : '', l3: l3 ? l3.id : '', limit: 10, dedupe: 1 });
    let children = [];
    if (level === 'l1') {
      children = (l1.children || []).map((b) => ({
        level: 'l2', id: b.id, name_zh: b.name_zh, name_en: b.name_en, desc_zh: b.desc_zh, desc_en: b.desc_en,
        count: b.count || 0, url: b.url || ('topics.html?l1=' + l1.id + '&l2=' + b.id),
        leaves: (b.children || []).map((c) => ({ id: c.id, name_zh: c.name_zh, name_en: c.name_en, count: c.count || 0, url: c.url || ('topics.html?path=' + encodeURIComponent([l1.id, b.id, c.id].join('|'))) }))
      }));
    } else if (level === 'l2') {
      children = (l2.children || []).map((c) => ({ level: 'l3', id: c.id, name_zh: c.name_zh, name_en: c.name_en, desc_zh: c.desc_zh, desc_en: c.desc_en, count: c.count || 0, url: c.url || ('topics.html?path=' + encodeURIComponent([l1.id, l2.id, c.id].join('|'))) }));
    }
    const breadcrumb = [{ level: 'l1', id: l1.id, name_zh: l1.name_zh, name_en: l1.name_en, url: 'topics.html?l1=' + l1.id }];
    if (l2) breadcrumb.push({ level: 'l2', id: l2.id, name_zh: l2.name_zh, name_en: l2.name_en, url: 'topics.html?l1=' + l1.id + '&l2=' + l2.id });
    if (l3) breadcrumb.push({ level: 'l3', id: l3.id, name_zh: l3.name_zh, name_en: l3.name_en, url: 'topics.html?path=' + encodeURIComponent(pathStr) });
    let siblings = [];
    if (l3) siblings = (l2.children || []).filter((c) => c.id !== l3.id).map((c) => ({ id: c.id, name_zh: c.name_zh, name_en: c.name_en, count: c.count || 0, url: c.url || ('topics.html?path=' + encodeURIComponent([l1.id, l2.id, c.id].join('|'))) }));
    else if (l2) siblings = (l1.children || []).filter((b) => b.id !== l2.id).map((b) => ({ id: b.id, name_zh: b.name_zh, name_en: b.name_en, count: b.count || 0, url: b.url || ('topics.html?l1=' + l1.id + '&l2=' + b.id) }));
    else siblings = (d.l1 || []).filter((a) => a.id !== l1.id).map((a) => ({ id: a.id, name_zh: a.name_zh, name_en: a.name_en, count: a.count || 0, url: a.url || ('topics.html?l1=' + a.id) }));
    const counts = node.counts_by_kind || {};
    const guide = this._topicGuide(level, l1, l2, l3, node, children, counts);
    return {
      ok: true, engine: 'content-hub', path: pathStr, level,
      profile: rec.profile, profile_name: rec.profile_name, profile_name_en: rec.profile_name_en,
      node: {
        id: node.id, name_zh: node.name_zh, name_en: node.name_en,
        desc_zh: node.desc_zh || '', desc_en: node.desc_en || '',
        count: node.count || rec.total_candidates || cards.length, counts_by_kind: counts,
        keywords: (node.keywords || []).slice(0, 12), personas: node.personas || {}
      },
      breadcrumb, children, siblings,
      cards, total_items: totalItems,
      feed: feed.items, feed_total: feed.total,
      guide,
      updated: d.updated || null
    };
  }

  _topicGuide(level, l1, l2, l3, node, children, counts) {
    const topKinds = Object.keys(counts).sort((a, b) => (counts[b] || 0) - (counts[a] || 0)).slice(0, 4)
      .map((k) => (KIND_LABEL[k] ? KIND_LABEL[k][0] : k));
    if (level === 'l1') {
      return {
        zh: '这里是「' + node.name_zh + '」内容域。先选一个二级场景进入，或直接看下面按推荐引擎排序的内容。当前共 ' + (node.count || 0) + ' 条内容，主要包括：' + topKinds.join('、') + '。',
        en: 'You are in the "' + node.name_en + '" domain. Pick a scenario family below, or browse the recommendations directly. ' + (node.count || 0) + ' items, mostly ' + topKinds.join(', ') + '.'
      };
    }
    if (level === 'l2') {
      return {
        zh: '「' + (l2 ? l2.name_zh : node.name_zh) + '」下分为 ' + children.length + ' 个主题叶。建议先看一个最接近你需求的主题，再沿着能力、方案、项目、截图与动态继续深入。',
        en: '"' + (l2 ? l2.name_en || l2.name_zh : node.name_en) + '" splits into ' + children.length + ' leaf topics. Pick the closest one, then continue through capabilities, solutions, projects, screenshots and updates.'
      };
    }
    return {
      zh: '当前主题叶「' + node.name_zh + '」共有 ' + (node.count || 0) + ' 条内容。上方优先展示可直接使用的能力与方案；下方是最近动态；还想比较时，可以点击右上角搜索或切换同类主题。',
      en: '"' + (node.name_en || node.name_zh) + '" contains ' + (node.count || 0) + ' items. Usable capabilities and solutions come first, followed by recent updates; use search or sibling topics to compare.'
    };
  }

  // ------------------------------------------------------------------ graph
  graph() {
    const view = this._taxView();
    const d = (view && view.data) || this.tax.data() || {};
    const idx = this.ensureIndex();
    const items = this.allItems();
    const idxCounts = {};
    for (const it of items) idxCounts[it.kind] = (idxCounts[it.kind] || 0) + 1;
    const archive = this.syncArchive();
    const byType = {}, byL1 = {};
    for (const e of archive) {
      const kg = (e.type === 'update' || e.type === 'release' || e.type === 'site') ? 'update' : e.type;
      byType[kg] = (byType[kg] || 0) + 1;
      byL1[e.l1] = (byL1[e.l1] || 0) + 1;
    }
    return {
      ok: true, engine: 'content-hub',
      taxonomy: { version: (d.version || 1), updated: d.updated || null, counts: d.counts || {} },
      index: { updated: idx.updated || null, total: items.length, counts: idxCounts },
      archive: { total: archive.length, by_type: byType, by_l1: byL1, path: 'site-data/feed-archive.ndjson' },
      generated: new Date().toISOString()
    };
  }

  taxonomyPayload() {
    const view = this._taxView();
    const d = view ? view.data : this.tax.data();
    if (!d) return { ok: false, error: 'taxonomy_unavailable' };
    return Object.assign({ ok: true, engine: 'content-hub' }, d, {
      archive_total: this._ensureArchive().size
    });
  }
}

module.exports = { ContentHub, clusterKey, sha1, epoch, KIND_LABEL };
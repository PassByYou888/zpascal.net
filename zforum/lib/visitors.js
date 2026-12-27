'use strict';

/**
 * 匿名访客身份、点击记录与知识画像（Z-Studio 运营网站）
 *
 * - 身份：HttpOnly 长期 Cookie `zf_vid`（v_ + 24 hex），不绑定账号，不依赖固定域名。
 * - 记录：页面访问在服务端记录；点击由前端 site.js 批量上报，写到 dataDir/visitors.json
 *   与 dataDir/visitor-events.ndjson（滚动日志）。
 * - 画像：根据点击的能力/领域/方案/项目关键词，为 5 个 Z 系画像累计权重，
 *   自动推导“知识画像”；用户手动选择画像时以手动选择为准。
 * - 推荐：Web 层把有效画像注入 /api/recommend 的 profile 参数；前端启动时读取
 *   /api/visitor/me，返回访客时所有推荐位按同一画像由 Z.Learn.Recommend 生成。
 *
 * 本文件不保存姓名、手机号、邮箱或原始 IP；仅保存匿名 ID、点击行为与兴趣统计。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const COOKIE_NAME = 'zf_vid';
const VISITOR_ID_RE = /^v_[a-f0-9]{24}$/;
const PERSONAS = ['explorer', 'developer', 'industry', 'creator', 'researcher', 'voice', 'data', 'systems', 'gamedev', 'language', 'community'];
const SCORED_PERSONAS = ['developer', 'industry', 'creator', 'researcher'];
const MAX_VISITORS = 5000;
const MAX_RECENT_EVENTS = 500;
const MAX_PAGES = 200;
const MAX_BATCH_EVENTS = 30;
const EVENT_LOG_MAX_BYTES = 16 * 1024 * 1024;
const DEFAULT_SESSION_GAP_MS = 30 * 60 * 1000;
const COOKIE_MAX_AGE = 365 * 24 * 3600;

// 能力目录不可用时的最小兜底（与 site-engine/data/catalog.json 的 22 个能力一致）
const FALLBACK_CATALOG = {
  'zstudio-desktop': { category: 'dev', product: 'Z-Studio Desktop' },
  'tts-studio': { category: 'voice', product: 'TTS-LF' },
  'asr-sensevoice': { category: 'voice', product: 'zASR-SenseVoice' },
  'asr-whispercpp': { category: 'voice', product: 'zASR-WhisperCPP' },
  'ctranslate2': { category: 'voice', product: 'CTranslate2-LF' },
  'zchinese': { category: 'voice', product: 'zChinese' },
  'caption-studio': { category: 'vision', product: 'zCaption Studio' },
  'sam3-pascal': { category: 'vision', product: 'SAM3.Pascal' },
  'cvtool': { category: 'vision', product: 'Z-CVTool' },
  'chart-overview': { category: 'data', product: 'Z-Chart' },
  'zdb2-suite': { category: 'data', product: 'ZDB2.0' },
  'laya-earnedvalue': { category: 'data', product: 'LayaForPascal' },
  'vision-gauge': { category: 'industry', product: 'zAnalysis' },
  'spc-control': { category: 'industry', product: 'zAnalysis · SPC' },
  'mediakit-streamlab': { category: 'media', product: 'Z-MediaKit' },
  'h265-codec': { category: 'media', product: 'Z-H265' },
  'h264-codec': { category: 'media', product: 'Z-H264' },
  'miniaudio': { category: 'media', product: 'MiniAudioPortPascal' },
  'ffmpeg-binding': { category: 'media', product: 'FFMPEG-9.0.2-ForPascal' },
  'mqtt': { category: 'systems', product: 'Z-MQTT' },
  'zexpression': { category: 'dev', product: 'zExpression' },
  'zinstaller': { category: 'dev', product: 'ZInstaller2.0' }
};

// 领域 → 画像的基础权重（数字是加到对应画像上的点击权重系数）
const DOMAIN_PERSONA = {
  dev: { developer: 3.0, researcher: 0.8, industry: 0.3 },
  systems: { developer: 2.4, industry: 0.9, researcher: 0.5 },
  data: { developer: 1.4, researcher: 1.4, industry: 0.8 },
  voice: { creator: 2.2, researcher: 1.2, developer: 0.4 },
  media: { creator: 3.2, researcher: 0.3, developer: 0.3 },
  vision: { industry: 1.8, researcher: 1.8, developer: 0.7 },
  industry: { industry: 3.2, researcher: 0.6, developer: 0.4 }
};

const DOMAIN_ALIAS = {
  '语音与语言': 'voice', voice: 'voice', language: 'voice',
  '视觉与图像': 'vision', vision: 'vision',
  '数据与图表': 'data', data: 'data',
  '媒体与编解码': 'media', media: 'media',
  '工业与行业': 'industry', industry: 'industry',
  '系统与网络': 'systems', systems: 'systems',
  '开发与桌面': 'dev', dev: 'dev', developer: 'dev', desktop: 'dev'
};

// 关键词画像规则（匹配 URL / data 属性 / 标题文本）
const KEYWORD_RULES = [
  {
    persona: 'creator',
    kws: ['tts', 'asr', 'whisper', 'sensevoice', 'caption', 'subtitle', 'audio', 'video', 'h265', 'h264', 'ffmpeg', 'mediakit', 'miniaudio', 'stream', 'rtsp', 'rtmp', 'codec', 'media', 'speech', 'voice', 'dubbing', '配音', '语音', '字幕', '音频', '视频', '媒体', '录音', '转写']
  },
  {
    persona: 'industry',
    kws: ['gauge', 'spc', 'industrial', 'industry', 'vision-gauge', 'spc-control', 'measurement', 'measure', 'quality', 'mqtt', 'plc', 'sensor', '质检', '测量', '工业', '产线', '尺寸', '统计过程']
  },
  {
    persona: 'developer',
    kws: ['zstudio', 'z-studio', 'desktop', 'sqlite', 'zdb', 'chart', 'zchart', 'zexpression', 'installer', 'zinstaller', 'cvtool', 'laya', 'earnedvalue', 'api', 'abi', 'mcp', 'cli', 'automation', 'agent', 'lingofuse', 'cross-language', 'compiler', 'pascal', 'free pascal', 'lazarus', 'delphi', '桌面', '开发', '数据', '图表', '跨语言', '自动化', '安装器', '工作台']
  },
  {
    persona: 'researcher',
    kws: ['sam3', 'sam', 'ai', 'model', 'llm', 'translation', 'ctranslate', 'zchinese', 'whisper', 'caption', 'researcher', 'research', 'learn', '智能体', '模型', '识别', '分割', '翻译', '研究', '算法']
  }
];

function clampInt(n, lo, hi, fallback) {
  n = parseInt(n, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function cleanStr(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max || 160);
}

function cleanKey(v, max) {
  return cleanStr(v, max || 80).toLowerCase().replace(/[^a-z0-9._/\-\u4e00-\u9fff]+/g, '-').replace(/^-+|-+$/g, '');
}

function normDomain(value) {
  const s = cleanStr(value, 40).toLowerCase();
  if (!s || s === 'all') return '';
  return DOMAIN_ALIAS[s] || DOMAIN_ALIAS[String(value || '').trim()] || s.replace(/[^a-z0-9_-]/g, '');
}

function baseScores() {
  return { explorer: 1, developer: 0, industry: 0, creator: 0, researcher: 0 };
}

function emptyInterests() {
  return { domains: {}, capabilities: {}, projects: {}, solutions: {}, kinds: {} };
}

function sanitizeEvent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ev = {
    t: Date.now(),
    type: cleanStr(raw.type || 'click', 20) || 'click',
    path: cleanStr(raw.path, 160),
    title: cleanStr(raw.title, 160),
    tag: cleanStr(raw.tag, 20).toLowerCase(),
    id: cleanStr(raw.id, 80),
    href: cleanStr(raw.href, 300),
    section: cleanStr(raw.section, 40),
    text: cleanStr(raw.text, 140),
    data: {}
  };
  if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
    let n = 0;
    for (const k of Object.keys(raw.data)) {
      if (n >= 16) break;
      if (!/^[a-zA-Z0-9_-]{1,32}$/.test(k)) continue;
      if (/token|pass|cookie|email|phone|secret/i.test(k)) continue;
      const val = raw.data[k];
      if (val == null) continue;
      ev.data[k] = cleanStr(val, 120);
      n += 1;
    }
  }
  return ev;
}

function loadCatalogIndex(cfg) {
  const candidates = [];
  if (cfg && cfg.appDir) candidates.push(path.resolve(cfg.appDir, '..', 'site-engine', 'data', 'catalog.json'));
  if (cfg && cfg.dataDir) candidates.push(path.resolve(cfg.dataDir, '..', '..', 'site-engine', 'data', 'catalog.json'));
  for (const p of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      const items = Array.isArray(parsed) ? parsed : (parsed.items || []);
      if (!items.length) continue;
      const idx = {};
      for (const it of items) {
        if (!it) continue;
        const slug = cleanStr(it.slug || it.id, 80).toLowerCase();
        if (!slug) continue;
        idx[slug] = {
          slug,
          category: normDomain(it.category || it.domain || ''),
          product: cleanStr(it.product || it.title || slug, 80),
          title: cleanStr(it.title || '', 120),
          search: cleanStr([it.slug, it.id, it.product, it.title, it.subtitle, it.category, it.category_name, (it.scenarios || []).join(' ')].join(' '), 600).toLowerCase()
        };
      }
      if (Object.keys(idx).length) return idx;
    } catch (e) { /* try next candidate */ }
  }
  const out = {};
  for (const k of Object.keys(FALLBACK_CATALOG)) {
    out[k] = Object.assign({ slug: k, title: '', search: k }, FALLBACK_CATALOG[k]);
  }
  return out;
}

class VisitorStore {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.file = path.join(this.cfg.dataDir || process.cwd(), 'visitors.json');
    this.eventsFile = path.join(this.cfg.dataDir || process.cwd(), 'visitor-events.ndjson');
    this.sessionGapMs = clampInt(this.cfg.visitorSessionGapMs || process.env.ZF_VISITOR_SESSION_GAP_MS, 200, 30 * 24 * 3600 * 1000, DEFAULT_SESSION_GAP_MS);
    this.catalog = loadCatalogIndex(this.cfg);
    this.data = this.load();
    this.dirty = false;
    this._flushTimer = null;
    this._lastRotateCheck = 0;
  }

  load() {
    const base = { version: 1, updatedAt: null, visitors: {} };
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.visitors && typeof parsed.visitors === 'object') {
          return Object.assign(base, parsed, { visitors: parsed.visitors });
        }
      }
    } catch (e) {
      try {
        if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.corrupt-' + Date.now());
      } catch (e2) { /* ignore */ }
    }
    return base;
  }

  scheduleFlush() {
    this.dirty = true;
    if (this._flushTimer) return;
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      this.flush();
    }, 300);
    if (this._flushTimer.unref) this._flushTimer.unref();
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      this.data.updatedAt = new Date().toISOString();
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      this.dirty = true;
      console.error('[visitors] flush failed:', e && e.message ? e.message : e);
    }
  }

  appendEventLog(ev, visitorId) {
    try {
      const now = Date.now();
      if (now - this._lastRotateCheck > 60000) {
        this._lastRotateCheck = now;
        try {
          if (fs.existsSync(this.eventsFile) && fs.statSync(this.eventsFile).size > EVENT_LOG_MAX_BYTES) {
            fs.renameSync(this.eventsFile, this.eventsFile + '.1');
          }
        } catch (e) { /* ignore rotation failure */ }
      }
      fs.appendFileSync(this.eventsFile, JSON.stringify(Object.assign({ vid: visitorId, at: new Date(ev.t).toISOString() }, ev, { data: ev.data || {} })) + '\n');
    } catch (e) { /* 日志失败不影响访客流程 */ }
  }

  newId() {
    return 'v_' + crypto.randomBytes(12).toString('hex');
  }

  validId(id) {
    return VISITOR_ID_RE.test(String(id || ''));
  }

  get(id) {
    if (!this.validId(id)) return null;
    return this.data.visitors[id] || null;
  }

  create(id) {
    id = this.validId(id) ? id : this.newId();
    const now = Date.now();
    const rec = {
      id,
      createdAt: now,
      firstSeen: now,
      lastSeen: now,
      lastPageAt: 0,
      visits: 0,
      pageviews: 0,
      clicks: 0,
      signalClicks: 0,
      personaExplicit: null,
      autoPersona: 'explorer',
      confidence: 0,
      scores: baseScores(),
      interests: emptyInterests(),
      pages: {},
      recent: [],
      referredBy: null,
      referredAt: 0,
      referrals: 0,
      updatedAt: now
    };
    this.data.visitors[id] = rec;
    this.prune();
    this.scheduleFlush();
    return rec;
  }

  prune() {
    const ids = Object.keys(this.data.visitors);
    if (ids.length <= MAX_VISITORS) return;
    ids.sort((a, b) => (this.data.visitors[a].lastSeen || 0) - (this.data.visitors[b].lastSeen || 0));
    for (let i = 0; i < ids.length - MAX_VISITORS; i++) delete this.data.visitors[ids[i]];
  }

  ensure(id) {
    let v = this.get(id);
    if (!v) v = this.create(id);
    if (!v.scores) v.scores = baseScores();
    if (!v.interests) v.interests = emptyInterests();
    if (!v.pages) v.pages = {};
    if (!Array.isArray(v.recent)) v.recent = [];
    if (v.referredBy === undefined) v.referredBy = null;
    if (!v.referredAt) v.referredAt = 0;
    if (!v.referrals) v.referrals = 0;
    return v;
  }

  attributeRef(v, refId) {
    if (!v || !this.validId(refId)) return false;
    refId = String(refId);
    if (refId === v.id) return false;
    if (v.referredBy) return false;
    const now = Date.now();
    v.referredBy = refId;
    v.referredAt = now;
    v.updatedAt = now;
    const ref = this.get(refId);
    if (ref) {
      ref.referrals = (ref.referrals || 0) + 1;
      ref.updatedAt = now;
    }
    this.scheduleFlush();
    return true;
  }

  touch(v) {
    const now = Date.now();
    v.lastSeen = now;
    v.updatedAt = now;
    return now;
  }

  trackPage(v, pathname) {
    if (!v) return;
    const now = this.touch(v);
    const p = cleanStr(pathname || '/', 160) || '/';
    if (!v.lastPageAt || (now - v.lastPageAt) >= this.sessionGapMs) v.visits = (v.visits || 0) + 1;
    v.lastPageAt = now;
    v.lastPath = p;
    v.lastPathAt = now;
    v.pageviews = (v.pageviews || 0) + 1;
    v.pages[p] = (v.pages[p] || 0) + 1;
    const keys = Object.keys(v.pages);
    if (keys.length > MAX_PAGES) {
      keys.sort((a, b) => v.pages[a] - v.pages[b]);
      for (let i = 0; i < keys.length - MAX_PAGES; i++) delete v.pages[keys[i]];
    }
    this.scheduleFlush();
  }

  extractSignals(ev) {
    const data = ev.data || {};
    const text = [ev.href, ev.text, ev.title, data.slug, data.product, data.repo, data.project, data.domain, data.category, data.cap, data.capability, data.solution, data['item-id'], data['item-kind']].join(' ').toLowerCase();
    const signals = { domains: {}, capabilities: {}, projects: {}, solutions: {}, kinds: {}, text };
    const add = (bucket, key, val) => {
      key = cleanKey(key, 80);
      if (!key) return;
      signals[bucket][key] = (signals[bucket][key] || 0) + (val == null ? 1 : val);
    };

    let domain = normDomain(data.domain || data.category || data.cat || '');
    let cap = cleanKey(data.cap || data.capability || data.slug || '', 80);
    let href = String(ev.href || '');
    // 从 href 解析能力页、图库参数、仓库/方案锚点
    try {
      if (href && !/^[a-z]+:\/\//i.test(href)) href = new URL(href, 'http://local.invalid').pathname + (href.indexOf('?') >= 0 ? href.slice(href.indexOf('?')) : '');
      const mCap = /\/capability\/([a-z0-9-]+)\.html(?:[?#]|$)/i.exec(href) || /^\/?capability\/([a-z0-9-]+)\.html/i.exec(href);
      if (mCap) cap = mCap[1].toLowerCase();
      if (href.indexOf('gallery.html') >= 0 || href.indexOf('?cap=') >= 0) {
        const q = href.indexOf('?') >= 0 ? href.slice(href.indexOf('?') + 1).split('#')[0] : '';
        const qp = new URLSearchParams(q);
        if (qp.get('cap')) cap = cleanKey(qp.get('cap'), 80);
        if (qp.get('domain')) domain = domain || normDomain(qp.get('domain'));
      }
      const mRepo = /github\.com\/[^/]+\/([^/?#]+)/i.exec(href) || /gitee\.com\/[^/]+\/([^/?#]+)/i.exec(href);
      if (mRepo) add('projects', mRepo[1]);
    } catch (e) { /* ignore href parse */ }

    if (cap) {
      add('capabilities', cap, 1);
      const info = this.catalog[cap];
      if (info) {
        if (!domain && info.category) domain = info.category;
        if (info.search) signals.text += ' ' + info.search;
        if (info.product) signals.product = info.product;
      }
    }
    if (data.project || data.repo) add('projects', data.project || data.repo);
    if (data.solution || ev.section === 'solution') {
      const sol = data.solution || (ev.href && ev.href.indexOf('#') >= 0 ? ev.href.slice(ev.href.indexOf('#') + 1) : '');
      if (sol) add('solutions', sol);
    }
    if (domain) signals.domains[domain] = (signals.domains[domain] || 0) + 1;
    if (data.kind || data['item-kind']) add('kinds', data.kind || data['item-kind']);

    // 从卡片文本里找其他能力名（data-search 里也可能带）
    if (!cap && signals.text) {
      for (const slug of Object.keys(this.catalog)) {
        if (slug.length >= 5 && signals.text.indexOf(slug) >= 0) {
          add('capabilities', slug, 0.8);
          if (!domain && this.catalog[slug].category) domain = this.catalog[slug].category;
        }
      }
    }
    if (domain) signals.domains[domain] = (signals.domains[domain] || 0) + 1;
    signals.domain = domain;
    signals.cap = cap;
    return signals;
  }

  applySignals(v, ev, weight) {
    const s = this.extractSignals(ev);
    const addTo = (bucket, key, val) => {
      if (!key) return;
      const w = Math.round(val * weight * 1000) / 1000;
      v.interests[bucket][key] = Math.round(((v.interests[bucket][key] || 0) + w) * 1000) / 1000;
    };
    for (const d of Object.keys(s.domains)) addTo('domains', d, s.domains[d]);
    for (const c of Object.keys(s.capabilities)) addTo('capabilities', c, s.capabilities[c]);
    for (const p of Object.keys(s.projects)) addTo('projects', p, s.projects[p]);
    for (const x of Object.keys(s.solutions)) addTo('solutions', x, s.solutions[x]);
    for (const k of Object.keys(s.kinds)) addTo('kinds', k, s.kinds[k]);

    // 画像打分
    let delta = 0;
    const applyDelta = (map, mult) => {
      for (const p of Object.keys(map)) {
        if (SCORED_PERSONAS.indexOf(p) < 0) continue;
        const d = map[p] * mult * weight;
        if (d > 0) { v.scores[p] = Math.round(((v.scores[p] || 0) + d) * 1000) / 1000; delta += d; }
      }
    };
    if (s.domains && Object.keys(s.domains).length) {
      for (const d of Object.keys(s.domains)) if (DOMAIN_PERSONA[d]) applyDelta(DOMAIN_PERSONA[d], 1);
    }
    // 关键词规则（每个规则命中只加一次，避免长文本重复叠加）
    const low = s.text || '';
    for (const rule of KEYWORD_RULES) {
      let hit = 0;
      for (const kw of rule.kws) {
        if (kw && low.indexOf(kw) >= 0) hit += 1;
      }
      if (hit > 0) {
        const add = Math.min(2.6, 0.65 + hit * 0.35) * weight;
        v.scores[rule.persona] = Math.round(((v.scores[rule.persona] || 0) + add) * 1000) / 1000;
        delta += add;
      }
    }
    if (delta > 0.05) v.signalClicks = (v.signalClicks || 0) + 1;
  }

  recomputeAuto(v) {
    const totalSignal = SCORED_PERSONAS.reduce((acc, p) => acc + (v.scores[p] || 0), 0);
    if (totalSignal < 3.5 || (v.signalClicks || 0) < 2) {
      v.autoPersona = 'explorer';
      v.confidence = Math.round(Math.min(0.45, totalSignal / 9) * 100) / 100;
      return;
    }
    let best = null;
    let bestScore = -1;
    for (const p of SCORED_PERSONAS) {
      const sc = v.scores[p] || 0;
      if (sc > bestScore + 1e-9) { best = p; bestScore = sc; }
    }
    if (!best) {
      v.autoPersona = 'explorer';
      v.confidence = 0;
      return;
    }
    v.autoPersona = best;
    const purity = bestScore / (totalSignal || 1);
    const maturity = Math.min(1, 0.5 + (v.signalClicks || 0) / 12);
    v.confidence = Math.round(Math.max(0.35, Math.min(0.99, purity * maturity)) * 100) / 100;
  }

  recordEvents(v, rawEvents) {
    if (!v) return { autoChanged: false, visitor: null };
    const list = (Array.isArray(rawEvents) ? rawEvents : [rawEvents]).slice(0, MAX_BATCH_EVENTS);
    const beforeAuto = v.autoPersona;
    let accepted = 0;
    const now = Date.now();
    for (const raw of list) {
      const ev = sanitizeEvent(raw);
      if (!ev) continue;
      if (!ev.path) ev.path = cleanStr(raw.path || '/', 160) || '/';
      ev.t = now;
      v.clicks = (v.clicks || 0) + 1;
      v.kinds = v.kinds || {};
      this.touch(v);

      // 点击权重：推荐位/能力卡片/方案/图库为强信号，导航/主题语言切换为弱信号
      const section = (ev.section || '').toLowerCase();
      let weight = 1;
      if (section === 'recommendation' || section === 'rec-card') weight = 3;
      else if (section === 'capability-card' || section === 'solution' || section === 'gallery' || section === 'gallery-teaser' || section === 'community') weight = 2;
      else if (section === 'navigation' || section === 'toggle' || section === 'persona') weight = 0;
      else if (ev.tag === 'body' || ev.tag === 'html') weight = 0.25;
      if (ev.data && (ev.data['item-kind'] === 'capability' || ev.data.kind === 'capability')) weight = Math.max(weight, 1.5);

      // 全局兴趣与画像：跳过导航/切换/画像按钮（仅记录原始点击）
      if (weight > 0) this.applySignals(v, ev, weight);
      const p = cleanStr(ev.path || '/', 160) || '/';
      v.pages[p] = (v.pages[p] || 0) + 1;
      v.lastPath = p;
      v.lastPathAt = ev.t || now;
      v.recent.push(ev);
      if (v.recent.length > MAX_RECENT_EVENTS) v.recent = v.recent.slice(-MAX_RECENT_EVENTS);
      this.appendEventLog(ev, v.id);
      accepted += 1;
    }
    this.recomputeAuto(v);
    if (accepted) this.scheduleFlush();
    return { autoChanged: v.autoPersona !== beforeAuto, accepted, visitor: this.publicView(v) };
  }

  setPersona(v, persona) {
    if (!v) return null;
    if (persona == null || persona === '' || persona === 'auto') {
      v.personaExplicit = null;
    } else if (PERSONAS.indexOf(persona) >= 0) {
      v.personaExplicit = persona;
    }
    this.touch(v);
    this.scheduleFlush();
    return this.publicView(v);
  }

  reset(v) {
    if (!v) return null;
    const now = Date.now();
    v.lastSeen = now;
    v.lastPageAt = 0;
    v.visits = 0;
    v.pageviews = 0;
    v.clicks = 0;
    v.signalClicks = 0;
    v.personaExplicit = null;
    v.autoPersona = 'explorer';
    v.confidence = 0;
    v.scores = baseScores();
    v.interests = emptyInterests();
    v.pages = {};
    v.recent = [];
    v.updatedAt = now;
    this.scheduleFlush();
    return this.publicView(v);
  }

  effectivePersona(v) {
    if (!v) return 'explorer';
    if (v.personaExplicit && PERSONAS.indexOf(v.personaExplicit) >= 0) return v.personaExplicit;
    if (v.autoPersona && PERSONAS.indexOf(v.autoPersona) >= 0) return v.autoPersona;
    return 'explorer';
  }

  isAuto(v) {
    return !(v && v.personaExplicit && PERSONAS.indexOf(v.personaExplicit) >= 0);
  }

  topEntries(obj, limit, labelFn) {
    const out = [];
    const keys = Object.keys(obj || {});
    keys.sort((a, b) => (obj[b] - obj[a]) || (a < b ? -1 : 1));
    for (const k of keys.slice(0, limit || 6)) {
      const count = Math.round(obj[k] * 100) / 100;
      if (count <= 0) continue;
      const item = { key: k, count };
      if (labelFn) Object.assign(item, labelFn(k));
      out.push(item);
    }
    return out;
  }

  publicView(v) {
    if (!v) return null;
    const persona = this.effectivePersona(v);
    const stage = (v.clicks || 0) >= 20 ? 'deep' : ((v.clicks || 0) >= 5 ? 'focused' : ((v.clicks || 0) >= 1 ? 'exploring' : 'new'));
    const recent = (v.recent || []).slice(-8).reverse().map((e) => ({
      t: e.t,
      type: e.type,
      path: e.path,
      title: e.title || '',
      href: e.href,
      text: e.text,
      section: e.section,
      data: e.data || {}
    }));
    return {
      id: v.id,
      shortId: String(v.id || '').slice(-8).toUpperCase(),
      firstSeen: v.firstSeen || v.createdAt || null,
      lastSeen: v.lastSeen || null,
      lastPath: v.lastPath || '',
      lastPathAt: v.lastPathAt || 0,
      visits: v.visits || 0,
      pageviews: v.pageviews || 0,
      clicks: v.clicks || 0,
      persona,
      personaSource: this.isAuto(v) ? 'auto' : 'explicit',
      personaExplicit: v.personaExplicit || null,
      autoPersona: v.autoPersona || 'explorer',
      confidence: v.confidence || 0,
      knowledge: { stage },
      referrals: v.referrals || 0,
      referred: !!v.referredBy,
      scores: {
        explorer: 1,
        developer: v.scores ? v.scores.developer || 0 : 0,
        industry: v.scores ? v.scores.industry || 0 : 0,
        creator: v.scores ? v.scores.creator || 0 : 0,
        researcher: v.scores ? v.scores.researcher || 0 : 0
      },
      interests: {
        domains: this.topEntries(v.interests && v.interests.domains, 6),
        capabilities: this.topEntries(v.interests && v.interests.capabilities, 6, (k) => {
          const info = this.catalog[k];
          return { label: info ? info.product : k, domain: info ? info.category : '' };
        }),
        projects: this.topEntries(v.interests && v.interests.projects, 5),
        solutions: this.topEntries(v.interests && v.interests.solutions, 4),
        kinds: this.topEntries(v.interests && v.interests.kinds, 4)
      },
      recent,
      updatedAt: v.updatedAt || v.lastSeen || null
    };
  }

  summary() {
    const ids = Object.keys(this.data.visitors);
    const profiles = {};
    let returning = 0;
    let withClicks = 0;
    let totalPageviews = 0;
    let totalClicks = 0;
    let referred = 0;
    let referrals = 0;
    for (const id of ids) {
      const v = this.data.visitors[id];
      if (!v) continue;
      const p = this.effectivePersona(v);
      profiles[p] = (profiles[p] || 0) + 1;
      if ((v.visits || 0) > 1) returning += 1;
      if ((v.clicks || 0) > 0) withClicks += 1;
      totalPageviews += v.pageviews || 0;
      totalClicks += v.clicks || 0;
      if (v.referredBy) referred += 1;
      referrals += v.referrals || 0;
    }
    return {
      total: ids.length,
      returning,
      withClicks,
      totalPageviews,
      totalClicks,
      referred,
      referrals,
      profiles,
      updatedAt: this.data.updatedAt || null
    };
  }
}

VisitorStore.COOKIE_NAME = COOKIE_NAME;
VisitorStore.PERSONAS = PERSONAS;
VisitorStore.COOKIE_MAX_AGE = COOKIE_MAX_AGE;

module.exports = { VisitorStore, COOKIE_NAME, PERSONAS, COOKIE_MAX_AGE };
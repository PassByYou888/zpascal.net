'use strict';

/**
 * content-taxonomy.js — 三级分类树、NLP 关键词规则与轻量分类器（与 tools/build_content_graph.py 同源）。
 * 运行时读取 wwwroot/assets/taxonomy.json（由构建脚本生成，含关键词/别名/画像权重）。
 */
const fs = require('fs');
const path = require('path');

const CJK_RE = /[\u4e00-\u9fff]+/g;
const STOP_EN = new Set(('the and for with from that this into over after before under about are was were has have had not but can will all any its our ' +
  'you your via per one two new now using used based more than site page file files code test tests pass passed true false null http https com github gitee www html json png jpg md').split(' '));
const STOP_ZH = new Set(['我们', '他们', '这个', '那个', '一个', '可以', '已经', '以及', '进行', '通过', '支持', '提供', '使用', '所有', '当前', '现在', '今天', '相关', '内容', '问题', '方式', '完成', '实现', '开始', '工作', '需要', '没有', '就是', '不是', '还是', '这些', '那些']);
const STOP_QUERY = new Set(['怎么', '什么', '如何', '哪些', '哪个', '请问', '我想', '我要', '需要', '想要', '一下', '帮我', '有没有', '关于', '以及', '还有', '怎么用', '能用', '可以', 'the', 'a', 'an', 'for', 'to', 'of', 'in', 'on', 'with', 'how', 'what', 'which', 'is', 'are', 'can', 'i', 'want', 'need', 'please']);

const SYNONYMS = {
  'tts': ['语音合成', '配音', 'tts', 'speech synthesis'],
  '语音合成': ['tts', '配音', '语音合成'],
  '配音': ['tts', '语音合成', 'voiceover'],
  'asr': ['语音识别', '转写', 'asr', 'transcription'],
  '语音识别': ['asr', '转写'],
  '转写': ['asr', '语音识别', 'transcription'],
  '翻译': ['translation', 'ctranslate2', '多语言'],
  '截图': ['图库', '截图', 'screenshot', '实机'],
  '图库': ['截图', 'screenshot', 'gallery'],
  '图表': ['z-chart', '可视化', 'chart'],
  '可视化': ['图表', 'z-chart', 'chart'],
  '安装': ['安装器', '打包', 'installer', 'zinstaller'],
  '安装器': ['zinstaller', 'installer', '打包'],
  '桌面': ['工作台', 'z-studio', 'desktop', '桌面'],
  '推荐': ['推荐引擎', 'recommend', '画像'],
  '搜索': ['search', 'nlp', '搜索'],
  '下载': ['下载包', 'release', 'download', '安装包'],
  '采集': ['爬虫', 'crawler', '抽取', 'crawl'],
  '爬虫': ['采集', 'crawler', 'crawl'],
  '语音': ['tts', 'asr', 'voice', '语音'],
  '视觉': ['图像', 'cv', 'vision', '质检'],
  '图像': ['视觉', 'vision', 'cv'],
  '分割': ['sam3', '抠图', 'segment'],
  '抠图': ['分割', 'sam3', 'segment'],
  '跨语言': ['lingofuse', 'abi', 'rpc'],
  'lingofuse': ['跨语言', 'abi', 'rpc'],
  '智能体': ['z-agenthub', 'agenthub', 'agent', 'mcp'],
  'z-agenthub': ['agenthub', '智能体', 'mcp'],
  '视频': ['流媒体', 'ffmpeg', 'h265', 'video'],
  '流媒体': ['视频', 'ffmpeg', 'media'],
  '工业': ['质检', '方案', 'industry', 'quality'],
  '质检': ['zanalysis', '测量', 'spc', 'quality'],
};

const RE_SPECIAL = /[.*+?^${}()|[\]\\]/g;

function normAscii(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function repoAlias(v) {
  if (!v) return '';
  let s = String(v).trim().toLowerCase();
  s = s.replace(/^https?:\/\/(www\.)?(github\.com|gitee\.com)\//, '').replace(/\.git$/, '');
  const parts = s.split('/').filter(Boolean);
  const name = parts.length ? parts[parts.length - 1] : s;
  return normAscii(name);
}

function cleanText(v) {
  return String(v == null ? '' : v).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapeRe(s) {
  return String(s).replace(RE_SPECIAL, '\\$&');
}

function hitKeyword(textLower, kw, cache) {
  if (!textLower || !kw) return false;
  const k = String(kw).trim().toLowerCase();
  if (!k) return false;
  if (/[\u4e00-\u9fff]/.test(k)) return textLower.indexOf(k) >= 0;
  let re = cache.get(k);
  if (!re) {
    let pat = escapeRe(k);
    if (/^[a-z0-9]/.test(k)) pat = '(?<![a-z0-9])' + pat + '(?![a-z0-9])';
    try { re = new RegExp(pat, 'i'); } catch (e) { re = null; }
    if (cache.size < 5000) cache.set(k, re);
  }
  return re ? re.test(textLower) : textLower.indexOf(k) >= 0;
}

function extractKeywords(text, limit) {
  const t = String(text || '').toLowerCase();
  const toks = [];
  const en = t.match(/[a-z][a-z0-9_.+#-]{1,30}/g) || [];
  for (const m of en) {
    if (m.length < 2 || STOP_EN.has(m)) continue;
    toks.push(m);
  }
  const chunks = t.match(CJK_RE) || [];
  for (const chunk of chunks) {
    if (chunk.length < 2) continue;
    if (chunk.length <= 6 && !STOP_ZH.has(chunk)) toks.push(chunk);
    else {
      for (const n of [4, 3, 2]) {
        if (chunk.length < n) continue;
        const step = Math.max(1, n - 1);
        for (let i = 0; i <= chunk.length - n; i += step) {
          const g = chunk.slice(i, i + n);
          if (!STOP_ZH.has(g)) toks.push(g);
        }
      }
    }
  }
  const counts = new Map();
  for (const k of toks) counts.set(k, (counts.get(k) || 0) + 1);
  const arr = Array.from(counts.entries());
  arr.sort((a, b) => {
    const sc = (kv) => {
      let s = kv[1];
      if (/[0-9.\-]/.test(kv[0])) s += 0.7;
      if (kv[0].length >= 4) s += 0.25;
      return s;
    };
    return sc(b) - sc(a);
  });
  return arr.slice(0, limit || 10).map((x) => x[0]);
}

class Taxonomy {
  constructor(webRoot) {
    this.webRoot = webRoot;
    this.file = path.join(webRoot, 'assets', 'taxonomy.json');
    this._mtime = 0;
    this._data = null;
    this._flat = null;
    this._rules = null;
    this._l1Kw = null;
    this._l2Kw = null;
    this._kwCache = new Map();
    this._load();
  }

  _load(force) {
    let st;
    try { st = fs.statSync(this.file); } catch (e) { this._data = null; return null; }
    if (!force && this._data && st.mtimeMs === this._mtime) return this._data;
    let d;
    try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return this._data; }
    this._data = d;
    this._mtime = st.mtimeMs;
    this._flat = new Map();
    this._l1Kw = new Map();
    this._l2Kw = new Map();
    this._generic = new Set((d.generic_keywords || []).map((s) => String(s).toLowerCase()));
    const rules = [];
    for (const l1 of (d.l1 || [])) {
      this._flat.set(l1.id, { level: 'l1', id: l1.id, node: l1, parent: null });
      this._l1Kw.set(l1.id, l1.keywords || []);
      for (const l2 of (l1.children || [])) {
        this._flat.set(l2.id, { level: 'l2', id: l2.id, node: l2, parent: l1.id });
        this._l2Kw.set(l2.id, l2.keywords || []);
        const l2kws = l2.keywords || [];
        for (const l3 of (l2.children || [])) {
          this._flat.set(l3.id, { level: 'l3', id: l3.id, node: l3, parent: l2.id, l1: l1.id, l2: l2.id });
          const kws = [];
          const seen = new Set();
          for (const k of (l3.keywords || [])) {
            const nk = String(k).trim().toLowerCase();
            if (nk && !seen.has(nk)) { seen.add(nk); kws.push(String(k).trim()); }
          }
          const kwItems = kws.map((k) => ({ kw: k, lc: k.toLowerCase(), w: this.kwWeight(k) }));
          const l2Items = (l2kws || []).map((k) => ({ kw: k, lc: String(k).toLowerCase(), w: this.kwWeight(k) }));
          const l1Items = (l1.keywords || []).map((k) => ({ kw: k, lc: String(k).toLowerCase(), w: this.kwWeight(k) }));
          rules.push({ id: l3.id, l1: l1.id, l2: l2.id, kwItems, l2Items, l1Items, node: l3 });
        }
      }
    }
    this._rules = rules;
    return d;
  }

  data() { return this._load(); }
  flat() { this._load(); return this._flat; }
  generic() { this._load(); return this._generic; }

  kwWeight(kw) {
    const k = String(kw).trim().toLowerCase();
    let w = 0.55 + Math.min(k.length, 16) * 0.055;
    if (this._generic && this._generic.has(k)) w *= 0.32;
    if (/[a-z]-[a-z0-9]|[0-9]|\./.test(k) && k.length >= 4) w *= 1.35;
    return w;
  }

  l3Info(l3) {
    const f = this._load() && this._flat.get(l3);
    if (!f) return null;
    return f;
  }

  describePath(pathStr) {
    const d = this._load();
    if (!d || !pathStr) return null;
    const parts = String(pathStr).split('|');
    let l1 = d.l1.find((x) => x.id === parts[0]);
    if (!l1) return null;
    if (parts.length === 1) return { l1, l2: null, l3: null };
    let l2 = (l1.children || []).find((x) => x.id === parts[1]);
    if (!l2) return { l1, l2: null, l3: null };
    if (parts.length === 2) return { l1, l2, l3: null };
    let l3 = (l2.children || []).find((x) => x.id === parts[2]);
    return { l1, l2, l3: l3 || null };
  }

  resolveL3(l3) {
    const f = this._load() && this._flat.get(l3);
    if (!f || f.level !== 'l3') return null;
    return { l1: f.l1, l2: f.l2, l3: f.id };
  }

  enrich(item, lang) {
    const d = this._load();
    if (!d || !item) return item;
    const f = d.l1 && d.l1.find((x) => x.id === item.l1);
    const l2 = f && (f.children || []).find((x) => x.id === item.l2);
    const l3 = l2 && (l2.children || []).find((x) => x.id === item.l3);
    const out = Object.assign({}, item);
    out.l1_name = f ? f.name_zh : item.l1;
    out.l1_name_en = f ? (f.name_en || f.name_zh) : item.l1;
    out.l2_name = l2 ? l2.name_zh : item.l2;
    out.l2_name_en = l2 ? (l2.name_en || l2.name_zh) : item.l2;
    out.l3_name = l3 ? l3.name_zh : item.l3;
    out.l3_name_en = l3 ? (l3.name_en || l3.name_zh) : item.l3;
    return out;
  }

  /** Classify text using same rules as Python builder. */
  classify(opts) {
    opts = opts || {};
    const kind = opts.kind || '';
    const title = String(opts.title || '').toLowerCase();
    const body = String(opts.text || '').toLowerCase();
    const caps = opts.caps || [];
    const aliasMap = (this.data() && this.data().aliases) || {};
    const capPath = opts.capPath || null;
    // direct caps / repo / alias
    for (const c of caps) {
      if (!c) continue;
      if (capPath && capPath[c]) {
        const p = capPath[c];
        return this._result(p.l1, p.l2, p.l3, 1.0, ['cap:' + c], [c], {});
      }
      const l3 = aliasMap[normAscii(c)];
      const r = l3 && this.resolveL3(l3);
      if (r) return this._result(r.l1, r.l2, r.l3, 0.98, ['cap:' + c], [c], {});
    }
    const ra = opts.repo ? repoAlias(opts.repo) : '';
    if (ra && aliasMap[ra]) {
      const r = this.resolveL3(aliasMap[ra]);
      if (r) return this._result(r.l1, r.l2, r.l3, 0.98, ['repo:' + ra], [ra], {});
    }
    const product = opts.product || '';
    if (product && aliasMap[normAscii(product)]) {
      const r = this.resolveL3(aliasMap[normAscii(product)]);
      if (r) return this._result(r.l1, r.l2, r.l3, 0.98, ['product:' + product], [product], {});
    }
    const d = this._load();
    if (!d) {
      return this._result('platform', 'platform-community', 'community-qa', 0.3, ['fallback'], [], {});
    }
    const scores = new Map();
    const signals = new Map();
    const cache = this._kwCache;
    for (const rule of this._rules) {
      let s = 0;
      const hits = [];
      for (const ki of rule.kwItems) {
        const inT = hitKeyword(title, ki.lc, cache);
        const inB = hitKeyword(body, ki.lc, cache);
        if (inT || inB) {
          const mult = (inT && inB) ? 2.15 : (inT ? 1.75 : 0.75);
          s += ki.w * mult;
          hits.push(ki.kw);
        }
      }
      if (s > 0) {
        scores.set(rule.id, s);
        signals.set(rule.id, hits.slice(0, 4));
      }
    }
    // L2 bonuses (per rule so l1/l2 hits apply to children)
    for (const rule of this._rules) {
      let b2 = 0, b1 = 0;
      for (const ki of rule.l2Items) {
        const inT = hitKeyword(title, ki.lc, cache);
        const inB = hitKeyword(body, ki.lc, cache);
        if (inT || inB) b2 += ki.w * (inT ? 0.78 : 0.36);
      }
      for (const ki of rule.l1Items) {
        const inT = hitKeyword(title, ki.lc, cache);
        const inB = hitKeyword(body, ki.lc, cache);
        if (inT || inB) b1 += ki.w * (inT ? 0.3 : 0.13);
      }
      const bonus = Math.min(b2, 3.6) + Math.min(b1, 1.6);
      if (bonus > 0) scores.set(rule.id, (scores.get(rule.id) || 0) + bonus);
    }
    const domainMap = d.domain_map || {};
    if (opts.domain && domainMap[opts.domain]) {
      const dl = domainMap[opts.domain];
      for (const rule of this._rules) if (rule.l1 === dl) scores.set(rule.id, (scores.get(rule.id) || 0) + 0.45);
    }
    if (opts.hint_l3 && this.resolveL3(opts.hint_l3)) scores.set(opts.hint_l3, (scores.get(opts.hint_l3) || 0) + 4.0);
    const fallbackMap = d.fallback || {};
    let fallbackL3 = null;
    if (kind === 'forum') fallbackL3 = 'community-qa';
    else if (kind === 'community') fallbackL3 = 'community-events';
    else if (kind === 'update' || kind === 'live') fallbackL3 = 'site-updates';
    else if (kind === 'image' && opts.domain && domainMap[opts.domain]) fallbackL3 = fallbackMap[domainMap[opts.domain]];
    const defL3 = fallbackL3 || 'desktop-workbench';
    if (!scores.size || Math.max.apply(null, Array.from(scores.values())) < 0.35) {
      const r = this.resolveL3(defL3) || { l1: 'platform', l2: 'platform-community', l3: 'community-qa' };
      return this._result(r.l1, r.l2, r.l3, 0.35, ['fallback:' + kind], extractKeywords(cleanText((opts.title || '') + ' ' + (opts.text || ''))), {});
    }
    let ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
    let top = ranked[0][0], topScore = ranked[0][1];
    const second = ranked[1] ? ranked[1][1] : 0;
    if (top === 'site-updates') {
      const tech = ranked.find((x) => { const r = this.resolveL3(x[0]); return r && r.l1 !== 'platform'; });
      if (tech && tech[1] >= topScore * 0.78) {
        top = tech[0]; topScore = tech[1];
      }
    }
    const r = this.resolveL3(top) || { l1: 'platform', l2: 'platform-community', l3: 'community-qa' };
    const conf = Math.max(0.32, Math.min(0.99, topScore / (topScore + (second || 0) + 0.5)));
    let sig = signals.get(top) || [];
    if (!sig.length) sig = extractKeywords(cleanText((opts.title || '') + ' ' + (opts.text || '')), 4);
    return this._result(r.l1, r.l2, r.l3, Number(conf.toFixed(3)), sig,
      extractKeywords(cleanText((opts.title || '') + ' ' + (opts.text || ''))), {});
  }

  _result(l1, l2, l3, conf, signals, keywords, scores) {
    return { l1, l2, l3, path: [l1, l2, l3], conf, signals: signals.slice(0, 6), keywords: keywords.slice(0, 10), scores };
  }

  /** Query-side intent classification: returns best l3 with score. */
  classifyQuery(q) {
    const res = this.classify({ title: q, text: q, kind: '' });
    // require some real signal
    const hasSignal = (res.conf || 0) >= 0.42 && !(res.signals[0] || '').startsWith('fallback');
    return hasSignal ? res : null;
  }

  /** Multi-intent query classification: return top matching leaf paths for a query. */
  classifyQueryAll(q) {
    const d = this._load();
    if (!d) return [];
    const title = String(q || '').toLowerCase();
    if (!title.trim()) return [];
    const cache = this._kwCache;
    const scores = new Map();
    const sigs = new Map();
    for (const rule of this._rules) {
      let s = 0;
      const hits = [];
      for (const ki of rule.kwItems) {
        if (hitKeyword(title, ki.lc, cache)) { s += ki.w * 1.75; hits.push(ki.kw); }
      }
      let b2 = 0, b1 = 0;
      for (const ki of rule.l2Items) if (hitKeyword(title, ki.lc, cache)) b2 += ki.w * 0.78;
      for (const ki of rule.l1Items) if (hitKeyword(title, ki.lc, cache)) b1 += ki.w * 0.3;
      const total = s + Math.min(b2, 3.6) + Math.min(b1, 1.6);
      if (total > 0) { scores.set(rule.id, total); sigs.set(rule.id, hits.slice(0, 3)); }
    }
    const ranked = Array.from(scores.entries()).sort((a, b) => b[1] - a[1]);
    const out = [];
    for (const [l3, sc] of ranked) {
      const r = this.resolveL3(l3);
      if (!r) continue;
      if (out.length >= 4) break;
      // Skip a leaf if an already-selected leaf in same L2 has much higher score? Keep distinct leaves for multi-intent.
      out.push({ l1: r.l1, l2: r.l2, l3: r.l3, score: Number(sc.toFixed(2)), signals: sigs.get(l3) || [] });
    }
    return out.filter((x) => x.score >= 1.2);
  }

  tokenizeQuery(q) {
    const raw = String(q || '').trim().toLowerCase();
    if (!raw) return { raw: '', terms: [], expanded: [], langs: [] };
    const terms = [];
    const seen = new Set();
    const push = (t) => {
      t = String(t || '').trim();
      if (!t || seen.has(t) || STOP_QUERY.has(t)) return;
      if (t.length < 1) return;
      seen.add(t); terms.push(t);
    };
    // Latin tokens
    for (const m of raw.match(/[a-z0-9][a-z0-9_.+#-]{0,30}/g) || []) push(m);
    // CJK chunks + 2-grams
    for (const chunk of raw.match(CJK_RE) || []) {
      push(chunk);
      if (chunk.length > 2) {
        for (let i = 0; i < chunk.length - 1; i++) push(chunk.slice(i, i + 2));
      }
    }
    const expanded = [];
    const expSeen = new Set(terms);
    for (const t of terms) {
      const syn = SYNONYMS[t];
      if (syn) for (const s of syn) {
        const ns = String(s).toLowerCase();
        if (!expSeen.has(ns)) { expSeen.add(ns); expanded.push(ns); }
      }
    }
    return { raw, terms, expanded };
  }
}

module.exports = { Taxonomy, normAscii, repoAlias, cleanText, extractKeywords, hitKeyword, SYNONYMS, STOP_QUERY };
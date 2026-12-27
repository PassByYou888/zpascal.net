'use strict';

/**
 * categories.js — 推送多类别（categories）统一规范化与自动归类。
 * 支持中文/英文类别名与站点既有领域 id 互相映射；未知类别保留原文（英文转小写）。
 * 所有用户/运营输入最终落库为字符串数组，例如 ["tools","vision","codec"]。
 * deriveCategories() 会结合项目目录归属、旧分类 l1 与标题/摘要/标签/关键词自动补齐多类别，
 * 用于历史推送回填和后续推送兜底，保证全部推送都能辐射到多个类别视图。
 */

const fs = require('fs');
const path = require('path');

const CATEGORY_LABELS = {
  tools: { zh: '工具与应用', en: 'Tools & Applications' },
  vision: { zh: '图形图像', en: 'Graphics & Vision' },
  codec: { zh: '编码', en: 'Codecs' },
  media: { zh: '音频多媒体', en: 'Audio & Media' },
  voice: { zh: '语音', en: 'Speech' },
  language: { zh: '自然语言', en: 'Natural Language' },
  agents: { zh: '智能体', en: 'AI Agents' },
  inference: { zh: '模型推理', en: 'Model Inference' },
  data: { zh: '数据与数据科学', en: 'Data & Data Science' },
  systems: { zh: '系统与网络', en: 'Systems & Networking' },
  dev: { zh: '工程与桌面', en: 'Engineering & Desktop' },
  industry: { zh: '工业与行业', en: 'Industry Solutions' },
  research: { zh: '科研', en: 'Research' },
  mobile: { zh: '移动端', en: 'Mobile' },
  web: { zh: 'Web 与前端', en: 'Web & Frontend' },
  platform: { zh: '平台与社区', en: 'Platform & Community' }
};

const CATEGORY_ALIASES = {
  tools: 'tools', tool: 'tools', 'tools & applications': 'tools', '工具': 'tools', '工具类': 'tools',
  '工具应用': 'tools', '工具与应用': 'tools', '工具类应用': 'tools', '工具集': 'tools', '工具链': 'tools',
  vision: 'vision', graphics: 'vision', 'graphics & vision': 'vision', '视觉': 'vision', '视觉类': 'vision',
  '视觉与图像': 'vision', '图像与视觉': 'vision', '图形图像': 'vision', '图形与图像': 'vision', '图像': 'vision',
  codec: 'codec', codecs: 'codec', '编码': 'codec', '编解码': 'codec', '图像编解码': 'codec',
  '音频编解码': 'codec', '视频编解码': 'codec', '音视频编解码': 'codec',
  media: 'media', audio: 'media', 'audio & media': 'media', '媒体': 'media', '多媒体': 'media',
  '音频多媒体': 'media', '媒体与流媒体': 'media', '音频': 'media', '音视频': 'media',
  voice: 'voice', speech: 'voice', '语音': 'voice', '语音与语言': 'voice', '语音合成': 'voice',
  '语音识别': 'voice',
  language: 'language', nlp: 'language', '自然语言': 'language', '语言': 'language', '翻译': 'language',
  '多语言': 'language',
  agents: 'agents', agent: 'agents', 'ai agents': 'agents', '智能体': 'agents', '智能体工具': 'agents',
  'ai': 'agents',
  inference: 'inference', 'model inference': 'inference', '推理': 'inference', '模型推理': 'inference',
  '推理运行时': 'inference', '模型运行时': 'inference', 'llm': 'inference',
  data: 'data', '数据': 'data', '数据科学': 'data', '数据与采集': 'data', '数据与数据科学': 'data',
  '数据与图表': 'data',
  systems: 'systems', networking: 'systems', '系统': 'systems', '网络': 'systems', '系统与网络': 'systems',
  dev: 'dev', engineering: 'dev', '工程': 'dev', '桌面': 'dev', '工程与桌面': 'dev', '开发': 'dev', '开发工具': 'dev',
  'engineering & desktop': 'dev',
  industry: 'industry', '工业': 'industry', '行业': 'industry', '工业与行业': 'industry', '行业套件': 'industry',
  'industry & solutions': 'industry', '工业与行业方案': 'industry',
  research: 'research', '科研': 'research', '研究': 'research',
  mobile: 'mobile', '移动端': 'mobile', '手机': 'mobile', 'mobile & cross-platform': 'mobile',
  web: 'web', 'web & frontend': 'web', 'web 与前端': 'web', '前端': 'web', '网页': 'web', '网站': 'web',
  platform: 'platform', 'platform & community': 'platform', '平台': 'platform', '平台与社区': 'platform',
  '社区': 'platform', '社区与平台': 'platform', 'platform-community': 'platform'
};

const MAX_CATEGORIES = 12;
const MAX_DERIVED_CATEGORIES = 6;
const MAX_CATEGORY_LEN = 40;
const SPLIT_RE = /[,，、;；|\n\r]+/;

const L1_TO_CATEGORY = {
  tools: 'tools', tool: 'tools', vision: 'vision', codec: 'codec', media: 'media', voice: 'voice',
  language: 'language', agents: 'agents', inference: 'inference', data: 'data', systems: 'systems',
  dev: 'dev', industry: 'industry', research: 'research', platform: 'platform', mobile: 'mobile', web: 'web',
  ai: 'agents'
};

const DERIVE_RULES = [
  ['codec', /编解码|编码|解码|转码|\bcodecs?\b|h\.?26[45]|hevc|av1|ffmpeg|mp3|aac|flac|opus|图像格式|音视频格式/i],
  ['voice', /语音|语音合成|语音识别|朗读|转写|\btts\b|\basr\b|whisper|cosyvoice|kokoro|voxcpm|indextts|melotts|sovits|spark[- ]?tts|chatterbox|火红|sherpa|vosk|sensevoice|qwen3-asr|speech/i],
  ['language', /自然语言|\bnlp\b|翻译|translate|translation|分词|词性|语料|多语言|中文处理|文本处理|ctranslate|lingofuse|zchinese|z-nlp|caption|字幕/i],
  ['vision', /视觉|图像|图形|渲染|光栅|截图|分割|检测|\bocr\b|chart|图表|可视化|raster|render|sam3|sam3\.pascal|cvtool|zvision|drawengine|canvas|像素|绘图|着色/i],
  ['media', /音频|视频|流媒体|播放器|播放|录音|麦克风|ffmpeg|rtsp|rtmp|multimedia|\bmedia\b|stream|player|miniaudio|mediakit|视频归档|mp4|mp3|aac|flac|opus/i],
  ['agents', /智能体|\bagent\b|\bmcp\b|lingofuse|工具调用|多智能体|编排|workflow|z-agenthub|agenthub|agentchat|\ba2a\b|子智能体/i],
  ['inference', /推理|llama(?:\.cpp|-server)?|cuda|vulkan|gguf|量化|vllm|模型(?:管理|下载|运行|加载|权重|库)|modelscope|sdcpp|stable[- ]diffusion|本地模型|inference/i],
  ['data', /数据库|sqlite|\bsql\b|数据(?:库|采集|清洗|分析|科学|面板|统计|处理)?|图表|统计|采集|爬虫|抓取|\betl\b|crawl|scrap|zdb|zchart|zanalysis|\bspc\b|earned.?value|报表|统计过程|质量分析/i],
  ['systems', /\bmqtt\b|网络|socket|\btcp\b|\budp\b|\bftp\b|sftp|tunnel|隧道|反向代理|\bproxy\b|linux|windows|系统服务|运维|部署|daemon|端口|\btls\b|znetv2|zfiletunnel|zshell|filetunnel/i],
  ['industry', /工业|制造|质检|产线|工程管理|行业|设备|仪器|仪表|\bspc\b|测量|质量检测/i],
  ['research', /科研|研究|论文|实验|benchmark|基准测试|算法验证|数据集验证/i],
  ['dev', /开发|编程|代码|编译|构建|表达式|脚本|pascal|lazarus|delphi|\bfpc\b|\bide\b|\blfm\b|编辑器|\bsdk\b|\bapi\b|工程|安装器|installer|安装包|桌面|控制台|工作台|desktop|\bcli\b|命令行|工具链/i],
  ['mobile', /移动端|手机|android|\bios\b|响应式|\bmobile\b|390\s*[×x*]\s*844|竖屏/i],
  ['web', /网站|网页|前端|浏览器|\bweb\b|html|css|javascript|\bwiki\b|在线文档|站点|\bforum\b|\bbbs\b/i],
  ['platform', /社区|论坛|站点|公告|注册|邀请码|qq\s*群|群友|运营|投稿|审核|通知|账号|用户体系|推送|站内|消息|好友|联系站长|zpascal/i],
  ['tools', /工具|应用|套件|工具箱|tool|installer|studio|工作台|控制台|编辑器|查看器|播放器|管理器|\bcli\b|命令行|桌面应用|实用/i]
];

let _repoDomainMap = null;

function cleanToken(v) {
  let s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!s) return '';
  if (/^[A-Za-z0-9 _+&./#-]+$/.test(s)) s = s.toLowerCase();
  s = s.replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY_LEN);
  return s;
}

function normalizeCategory(token) {
  const s = cleanToken(token);
  if (!s) return '';
  const hit = CATEGORY_ALIASES[s];
  if (hit) return hit;
  if (s.indexOf('/') > 0) {
    const head = s.split('/')[0];
    if (CATEGORY_ALIASES[head]) return CATEGORY_ALIASES[head];
  }
  return s;
}

/**
 * 接受数组或分隔字符串 / 单值，返回规范化、去重后的类别数组。
 * 兼容：["工具","视觉"]、"工具,视觉,编码"、"tools"。
 */
function normalizeCategoryList(raw) {
  const items = [];
  const push = (v) => {
    if (v == null) return;
    if (Array.isArray(v)) { v.forEach(push); return; }
    if (typeof v === 'object') {
      push(v.id || v.key || v.name || v.label || v.category);
      return;
    }
    const s = String(v);
    if (!s.trim()) return;
    s.split(SPLIT_RE).forEach((part) => {
      const c = normalizeCategory(part);
      if (c && items.indexOf(c) === -1) items.push(c);
    });
  };
  push(raw);
  return items.slice(0, MAX_CATEGORIES);
}

function mergeCategoryLists() {
  const out = [];
  for (let i = 0; i < arguments.length; i++) {
    normalizeCategoryList(arguments[i]).forEach((c) => { if (out.indexOf(c) === -1 && out.length < MAX_CATEGORIES) out.push(c); });
  }
  return out;
}

function canonicalCategory(token) {
  const c = normalizeCategory(token);
  if (!c) return '';
  if (CATEGORY_LABELS[c]) return c;
  const head = c.split('/')[0];
  if (CATEGORY_LABELS[head]) return head;
  return '';
}

function repoKeyOf(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return '';
  s = s.replace(/[?#].*$/, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const m = s.match(/([^/:\\]+)$/);
  return m ? m[1].toLowerCase().trim() : s.toLowerCase().trim();
}

function loadRepoDomainMap() {
  if (_repoDomainMap) return _repoDomainMap;
  _repoDomainMap = new Map();
  const add = (name, tokens) => {
    const key = repoKeyOf(name);
    if (!key) return;
    const domains = [];
    const list = Array.isArray(tokens) ? tokens : [tokens];
    for (const t of list) {
      const d = canonicalCategory(String(t == null ? '' : t).split('/')[0]);
      if (d && domains.indexOf(d) === -1) domains.push(d);
    }
    if (domains.length) {
      const prev = _repoDomainMap.get(key) || [];
      domains.forEach((d) => { if (prev.indexOf(d) === -1) prev.push(d); });
      _repoDomainMap.set(key, prev);
    }
  };
  try {
    const tax = JSON.parse(fs.readFileSync(path.join(__dirname, 'project-taxonomy.v2.json'), 'utf8'));
    for (const [name, tokens] of Object.entries(tax.assign || {})) add(name, tokens);
    for (const p of (tax.extra_projects || [])) {
      if (!p) continue;
      const toks = [];
      for (const t of (p.categories || p.assign || [])) toks.push(t);
      const domain = p.domain || '';
      if (domain) toks.push(domain + '/');
      if (p.repo) add(p.repo, toks);
      if (p.key) add(p.key, toks);
    }
  } catch (e) { /* taxonomy optional; keyword rules still work */ }
  return _repoDomainMap;
}

function addUnique(list, token, limit) {
  const c = canonicalCategory(token);
  if (!c) return;
  if (list.indexOf(c) !== -1) return;
  if (limit && list.length >= limit) return;
  list.push(c);
}

/**
 * 根据已有 categories、旧 l1/l2、项目目录归属与文本关键词，推导出规范多类别。
 * 返回的数组只含 CATEGORY_LABELS 中的标准类别，最多 6 个，保证全部历史/新推送都能辐射多类别。
 */
function deriveCategories(entry) {
  const e = entry || {};
  const out = [];
  const explicit = normalizeCategoryList([
    e.categories,
    e.category,
    e.domain && canonicalCategory(e.domain) ? e.domain : ''
  ]);
  for (const c of explicit) addUnique(out, c, MAX_DERIVED_CATEGORIES);

  const repoCandidates = [e.repo, e.repo_slug, e.repo_url, e.gitee, e.url, e.link, e.repoLabel].filter(Boolean);
  const repoMap = loadRepoDomainMap();
  const seenKeys = new Set();
  for (const r of repoCandidates) {
    const key = repoKeyOf(r);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    const mapped = repoMap.get(key);
    if (mapped) mapped.forEach((c) => addUnique(out, c, MAX_DERIVED_CATEGORIES));
  }

  for (const key of [e.l1, e.domain, e.kind_group, e.source_type, e.type]) {
    const d = L1_TO_CATEGORY[String(key || '').toLowerCase()];
    if (d) addUnique(out, d, MAX_DERIVED_CATEGORIES);
  }

  const repoKeys = [];
  const rawRepos = [e.repo, e.repo_slug, e.repo_url, e.gitee, e.url, e.link, e.repoLabel].filter(Boolean);
  for (const r of rawRepos) {
    const key = repoKeyOf(r);
    if (key && repoKeys.indexOf(key) === -1) repoKeys.push(key);
  }

  const text = [
    e.title, e.title_en, e.summary, e.summary_en, e.text, e.text_en,
    e.tag, e.tag_en, e.cap, e.l1, e.l2, e.l3, e.path,
    repoKeys.join(' '),
    Array.isArray(e.signals) ? e.signals.join(' ') : '',
    Array.isArray(e.keywords) ? e.keywords.join(' ') : '',
    Array.isArray(e.caps) ? e.caps.join(' ') : ''
  ].filter(Boolean).join(' ');

  if (text) {
    for (const [cat, re] of DERIVE_RULES) {
      if (out.length >= MAX_DERIVED_CATEGORIES) break;
      if (re.test(text)) addUnique(out, cat, MAX_DERIVED_CATEGORIES);
    }
  }

  if (!out.length) {
    const typ = String(e.type || e.kind || '').toLowerCase();
    if (typ === 'community' || typ === 'forum' || typ === 'message') out.push('platform');
    else if (typ === 'image' || typ === 'release' || typ === 'update' || typ === 'site') out.push('dev');
    else out.push('dev');
  }
  return out;
}

function enrichCategories(entry) {
  return deriveCategories(entry);
}

function categoryLabel(token, lang) {
  const k = normalizeCategory(token);
  const m = CATEGORY_LABELS[k];
  if (!m) return String(token || '');
  return lang === 'en' ? m.en : m.zh;
}

module.exports = {
  CATEGORY_LABELS,
  CATEGORY_ALIASES,
  MAX_CATEGORIES,
  normalizeCategory,
  normalizeCategoryList,
  mergeCategoryLists,
  canonicalCategory,
  deriveCategories,
  enrichCategories,
  categoryLabel
};
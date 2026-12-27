/* ==========================================================================
   content-auto.js — 自动内容中枢前端
   - index.html  首页（统一内容系统：推荐 / 内容地图 / 项目资产 / 动态）
   - project.html 项目资产详情（多渠道下载 / Demo / 依赖 / 截图灯箱）
   - profile.html 知识画像（11 类画像切换 + 分布 + 推荐）
   依赖 content-hub.js 暴露的 window.ZHub（renderCard / api / 灯箱 / 复制等）。
   ========================================================================== */
(function () {
  'use strict';
  var Z = window.ZHub;
  if (!Z) return;
  var api = Z.api, esc = Z.esc, L = Z.L, isEn = Z.isEn, siteUrl = Z.siteUrl, safeUrl = Z.safeUrl;
  var absUrl = Z.absUrl, fmtNum = Z.fmtNum, truncate = Z.truncate, renderCard = Z.renderCard, renderCardGrid = Z.renderCardGrid, renderCardRows = Z.renderCardRows;
  var renderFeedItem = Z.renderFeedItem, renderState = Z.renderState, formatDate = Z.formatDate;
  var qs = function (s, r) { return (r || document).querySelector(s); };
  var qsa = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var PERSONAS = {
    explorer: {
      zh: { name: '技术探索者（默认）', short: '技术探索者', who: '初次访问者，希望快速了解真实可运行的能力与界面', focus: '跨语音、视觉、数据、媒体、平台与行业方案的均衡组合' },
      en: { name: 'Technical Explorer (default)', short: 'Explorer', who: 'a first-time visitor exploring runnable software capabilities and real interfaces', focus: 'a balanced mix of voice, vision, data, media, platform and industry solutions' }
    },
    developer: {
      zh: { name: '独立开发者', short: '独立开发者', who: '把 平台能力集成到桌面工具、服务与跨语言项目中的开发者', focus: '桌面工具、SQLite/数据、跨语言 API、自动化与可落地集成' },
      en: { name: 'Independent Developer', short: 'Developer', who: 'a developer integrating platform capabilities into desktop tools, services and cross-language projects', focus: 'desktop tools, SQLite/data, cross-language APIs, automation and practical integration' }
    },
    industry: {
      zh: { name: '工业技术负责人', short: '工业负责人', who: '正在评估可本地部署的视觉、质检、数据分析与交付方案的技术负责人', focus: '工业视觉、测量、质量控制、MQTT、本地数据与部署交付' },
      en: { name: 'Industry Technical Lead', short: 'Industry', who: 'a technical lead evaluating local, deployable vision, quality control and data solutions', focus: 'industrial vision, measurement, quality control, MQTT, local data and deployment' }
    },
    creator: {
      zh: { name: '内容与媒体创作者', short: '内容创作者', who: '正在搭建语音、字幕、音频与视频生产流程的创作者或媒体工程师', focus: 'TTS、ASR、字幕、流媒体、编解码与音视频生产' },
      en: { name: 'Content & Media Creator', short: 'Creator', who: 'a creator or media engineer building voice, subtitle, audio and video production workflows', focus: 'TTS, ASR, captions, streaming, codecs, audio and video production' }
    },
    researcher: {
      zh: { name: 'AI 研究者 / 学习者', short: 'AI 研究者', who: '正在探索本地模型、视觉、语音与跨语言桥接的学习者或研究者', focus: '视觉模型、语音识别、翻译、图表数据、表达式与 AI 智能体' },
      en: { name: 'AI Researcher & Learner', short: 'Researcher', who: 'an AI learner or researcher exploring local models, vision, speech and cross-language bridges', focus: 'vision models, speech recognition, translation, chart data, expressions and AI agents' }
    },
    voice: {
      zh: { name: '配音与语音应用玩家', short: '语音应用玩家', who: '寻找本地 TTS、声音克隆、配音与语音转写工具的个人创作者、主播或语音应用玩家', focus: 'TTS 引擎、声音克隆、多语种 ASR、字幕转写与本地配音工作流' },
      en: { name: 'Voice & Dubbing Enthusiast', short: 'Voice User', who: 'a creator, streamer or voice enthusiast looking for local TTS, voice cloning, dubbing and speech transcription tools', focus: 'TTS engines, voice cloning, multilingual ASR, captioning and local dubbing workflows' }
    },
    data: {
      zh: { name: '数据分析与可视化工程师', short: '数据可视化', who: '需要本地数据存储、统计学习、图表可视化、SPC 质量分析与数据采集的工程师', focus: '图表工具、本地存储、统计与决策引擎、SPC 质量分析、采集与清洗' },
      en: { name: 'Data & Visualization Engineer', short: 'Data & Viz', who: 'an engineer working with local storage, statistical learning, charting, SPC quality analysis and data collection', focus: 'charting tools, local storage, statistics and decision engines, SPC quality analysis, collection and cleaning' }
    },
    systems: {
      zh: { name: '系统与网络工程师', short: '系统网络', who: '关注跨语言 RPC/IPC、MQTT 物联网、网络内核、加密隧道与本地服务编排的工程师', focus: '跨语言通信、消息协议、网络与分布式内核、加密文件隧道、本地服务集成' },
      en: { name: 'Systems & Network Engineer', short: 'Systems', who: 'an engineer focused on cross-language RPC/IPC, MQTT IoT, network kernels, encrypted tunnels and local service orchestration', focus: 'cross-language messaging, 消息协议, network and distributed kernels, encrypted file tunnels and local service integration' }
    },
    gamedev: {
      zh: { name: '图形与游戏引擎开发者', short: '图形游戏', who: '从事 2D/3D 渲染、游戏引擎、图像编解码、视觉分析与沉浸式交互界面的开发者', focus: '渲染引擎、游戏引擎、图像与视频编解码、视觉算法与真实界面演示' },
      en: { name: 'Graphics & Game Engine Developer', short: 'Graphics', who: 'a developer working on 2D/3D rendering, game engines, image codecs, vision analysis and immersive interfaces', focus: '渲染引擎 rendering, 游戏引擎 game engine, image and video codecs, vision algorithms and real UI demos' }
    },
    language: {
      zh: { name: '语言与本地化工作者', short: '语言本地化', who: '处理中文分词、机器翻译、多模态描述、网页正文提取与多语种内容本地化的译者或语言工程师', focus: '中文处理、机器翻译、多语种语音识别、正文抽取与多语言资料整理' },
      en: { name: 'Language & Localization Specialist', short: 'Language', who: 'a translator or language engineer handling Chinese NLP, machine translation, multimodal captions, article extraction and multilingual localization', focus: '中文处理 NLP, 机器翻译 translation, multilingual ASR, article extraction and multilingual content preparation' }
    },
    community: {
      zh: { name: '开源共建与社区贡献者', short: '社区共建', who: '希望提交项目、上传截图、参与论坛讨论并跟踪 开源仓库发布与社区动态的开源贡献者', focus: '社区论坛、项目提交与审核、推送历史、GitHub/Gitee/魔搭仓库动态、可复现的项目资料' },
      en: { name: 'Open-source & Community Contributor', short: 'Community', who: 'an open-source contributor who wants to submit projects, upload screenshots, join forum discussions and follow platform releases', focus: 'community forum, project submissions and review, push history, GitHub/Gitee/ModelScope activity and reproducible project assets' }
    }
  };
  var PROFILE_ORDER = ['explorer', 'developer', 'industry', 'creator', 'researcher', 'voice', 'data', 'systems', 'gamedev', 'language', 'community'];
  var PROFILE_KEY = 'zstudio-profile';

  function getProfile() {
    try {
      var p = localStorage.getItem(PROFILE_KEY) || 'explorer';
      return PERSONAS[p] ? p : 'explorer';
    } catch (e) { return 'explorer'; }
  }
  function personaMeta(id) { return (PERSONAS[id] || PERSONAS.explorer)[isEn() ? 'en' : 'zh']; }
  function dictEn(zh) {
    var d = window.ZSTUDIO_EN || {};
    var v = d[String(zh == null ? '' : zh).trim()];
    return (typeof v === 'string' && v && v !== zh) ? v : '';
  }
  function pick(obj, base) {
    obj = obj || {};
    if (isEn()) return obj[base + '_en'] || dictEn(obj[base] || '') || obj[base] || '';
    return obj[base] || obj[base + '_en'] || '';
  }
  function safe(promise) { return promise.catch(function () { return null; }); }
  function beijingNow() {
    var c = new Date(Date.now() + 8 * 3600000);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return c.getUTCFullYear() + '-' + p(c.getUTCMonth() + 1) + '-' + p(c.getUTCDate()) + ' ' + p(c.getUTCHours()) + ':' + p(c.getUTCMinutes());
  }
  // 同一批推送（同一 tag）最多先展示 perTag 条，其余批次也能进入首页首屏，避免单项目刷屏挤掉编译/发布进展
  function diverseFeed(items, limit, perTag) {
    var out = [], rest = [], counts = {};
    (items || []).forEach(function (it) {
      var tag = it.tag || it.type || 'other';
      var n = counts[tag] || 0;
      if (n < perTag && out.length < limit) { out.push(it); counts[tag] = n + 1; }
      else rest.push(it);
    });
    rest.forEach(function (it) { if (out.length < limit) out.push(it); });
    return out;
  }

  /* ---------------------------------------------------------------- link helpers */
  var LINK_LABELS = {
    local: ['本站下载', 'Local download'],
    github: ['GitHub', 'GitHub'],
    gitee: ['Gitee', 'Gitee'],
    github_release: ['GitHub Release', 'GitHub Release'],
    gitee_release: ['Gitee Release', 'Gitee Release'],
    pushed_download: ['本站下载', 'Local download'],
    mirror: ['国内镜像', 'Mirror'],
    official: ['官方渠道', 'Official'],
    modelscope: ['ModelScope', 'ModelScope'],
    source: ['源码', 'Source'],
    docs: ['文档', 'Docs'],
    other: ['链接', 'Link']
  };
  function linkKindLabel(kind) {
    var zh = { project: '开源项目', demo: 'Demo', capability: '能力', module: '模块', solution: '方案', image: '截图', update: '动态', live: '站内动态', community: '社区', forum: '论坛', python: 'Python', pytorch: 'PyTorch', cuda: 'CUDA', vcredist: 'VC++ 运行库', dotnet: '.NET', ffmpeg: 'FFmpeg', runtime: '运行库', wheel: 'Wheel', model: '模型', system: '系统要求', package: '项目包', sdk: 'SDK', other: '依赖' };
    var en = { project: 'Project', demo: 'Demo', capability: 'Capability', module: 'Module', solution: 'Solution', image: 'Screenshot', update: 'Update', live: 'Live', community: 'Community', forum: 'Forum', python: 'Python', pytorch: 'PyTorch', cuda: 'CUDA', vcredist: 'VC++ runtime', dotnet: '.NET', ffmpeg: 'FFmpeg', runtime: 'Runtime', wheel: 'Wheel', model: 'Model', system: 'System', package: 'Package', sdk: 'SDK', other: 'Dependency' };
    return (isEn() ? en : zh)[kind] || kind || 'Link';
  }
  function linkLabel(kind) {
    var a = LINK_LABELS[kind] || LINK_LABELS.other;
    return isEn() ? a[1] : a[0];
  }
  function dedupeLinks(list) {
    var seen = {}, out = [];
    (list || []).forEach(function (l) {
      if (!l) return;
      if (typeof l === 'string') l = { kind: 'other', url: l };
      var u = safeUrl(l.url || '');
      if (!u) return;
      var k = (l.kind || 'other') + '|' + u;
      if (seen[k]) return;
      seen[k] = 1; out.push({ kind: l.kind || 'other', url: u, label_zh: l.label_zh || '', label_en: l.label_en || '', meta_zh: l.meta_zh || '', meta_en: l.meta_en || '', primary: !!l.primary });
    });
    return out;
  }
  function linkText(l) {
    var lab = isEn() ? (l.label_en || l.label_zh) : (l.label_zh || l.label_en);
    return lab || linkLabel(l.kind);
  }
  function isDownloadLink(l) {
    var u = String(l.url || '');
    return (l.kind === 'local' || /^download\//.test(u) || /\.(zip|7z|rar|exe|msi|dll|whl|tar\.gz|tgz|apk|deb|rpm|dmg|pkg)(\?|$)/i.test(u));
  }
  function renderLinkButtons(links, extraClass, limit) {
    var list = dedupeLinks(links);
    if (limit) list = list.slice(0, limit);
    if (!list.length) return '';
    return '<div class="hub-dl-btns ' + esc(extraClass || '') + '">' + list.map(function (l) {
      var dl = isDownloadLink(l);
      return '<a class="hub-dl-btn kind-' + esc(l.kind) + '" href="' + esc(siteUrl(l.url)) + '"' + (dl ? ' download' : ' target="_blank" rel="noopener"') + '>' +
        '<span class="hub-dl-kind">' + esc(linkLabel(l.kind)) + '</span>' + esc(linkText(l)) + '</a>';
    }).join('') + '</div>';
  }
  function channelLinks(p) {
    var list = (p.channels || []).slice();
    if (p.repo) list.push({ kind: 'github', url: p.repo, label_zh: 'GitHub 仓库', label_en: 'GitHub repository' });
    if (p.gitee) list.push({ kind: 'gitee', url: p.gitee, label_zh: 'Gitee 仓库', label_en: 'Gitee repository' });
    return dedupeLinks(list);
  }

  /* ---------------------------------------------------------------- project summary card */
  function renderProjectSummary(p) {
    var title = pick(p, 'title');
    var summary = truncate(pick(p, 'summary'), 150);
    var img = siteUrl(safeUrl(p.image || ''));
    var href = siteUrl(safeUrl(p.url || ('project.html?id=' + encodeURIComponent(p.slug || ''))));
    var st = p.stats || {};
    var names = isEn() ? [p.l1_name_en || p.l1, p.l3_name_en || p.l3] : [p.l1_name || p.l1, p.l3_name || p.l3];
    var h = '<article class="hub-card project-card' + (img ? '' : ' no-media is-clickable') + '"' + (!img && href && href !== '#' ? ' data-card-href="' + esc(absUrl(href)) + '" tabindex="0"' : '') + '>';
    if (img) {
      h += '<div class="hub-card-media" data-hub-zoom tabindex="0" role="button" aria-label="' + esc(L('点击放大图片', 'Click to enlarge image')) + '" data-full="' + esc(absUrl(img)) + '" data-title="' + esc(title) + '" data-sub="' + esc(names.filter(Boolean).join(' / ')) + '" data-detail="' + esc(absUrl(href)) + '">' +
        '<img src="' + esc(img) + '" alt="' + esc(title) + '" loading="lazy" decoding="async"><span class="hub-zoom-hint">' + esc(L('点击放大', 'Click to zoom')) + '</span></div>';
    }
    h += '<div class="hub-card-body">';
    h += '<div class="hub-card-meta"><span class="hub-kind-badge" data-kind="project">' + esc(L('开源项目', 'Project')) + '</span>';
    if (p.manual) h += '<span class="project-pushed-badge">' + esc(L('自动入库', 'Auto-ingested')) + '</span>';
    if (p.l3) h += '<a class="hub-path-chip" href="' + esc(siteUrl('topics.html?path=' + encodeURIComponent([p.l1, p.l2, p.l3].join('|')))) + '">' + esc(isEn() ? (p.l3_name_en || p.l3) : (p.l3_name || p.l3)) + '</a>';
    h += '</div><h3><a href="' + esc(href) + '">' + esc(title) + '</a></h3>';
    if (summary) h += '<p class="hub-card-summary">' + esc(summary) + '</p>';
    h += '<div class="project-card-stats">';
    h += '<span><b>' + fmtNum(st.packages || 0) + '</b> ' + esc(L('包', 'packages')) + '</span>';
    h += '<span><b>' + fmtNum(st.demos || 0) + '</b> Demo</span>';
    h += '<span><b>' + fmtNum(st.dependencies || 0) + '</b> ' + esc(L('依赖', 'deps')) + '</span>';
    h += '<span><b>' + fmtNum(st.images || 0) + '</b> ' + esc(L('截图', 'shots')) + '</span>';
    h += '</div><div class="hub-card-foot"><a class="hub-card-go" href="' + esc(href) + '">' + esc(L('查看项目与下载', 'Open project & downloads')) + ' →</a>';
    if (p.repo) h += '<a class="hub-mini-link" href="' + esc(safeUrl(p.repo)) + '" target="_blank" rel="noopener">GitHub</a>';
    if (p.gitee) h += '<a class="hub-mini-link" href="' + esc(safeUrl(p.gitee)) + '" target="_blank" rel="noopener">Gitee</a>';
    h += '</div></div></article>';
    return h;
  }

  function projectHasMedia(p) {
    return !!siteUrl(safeUrl(p.image || ''));
  }
  function renderProjectGrid(items) {
    var out = [], noimg = [];
    function flush() {
      if (!noimg.length) return;
      for (var i = 0; i < noimg.length; i += 2) {
        out.push('<div class="hub-cards-noimg-row">' + noimg.slice(i, i + 2).map(renderProjectSummary).join('') + '</div>');
      }
      noimg = [];
    }
    (items || []).forEach(function (p) {
      if (projectHasMedia(p)) { flush(); out.push(renderProjectSummary(p)); }
      else noimg.push(p);
    });
    flush();
    return '<div class="hub-cards home-project-grid">' + out.join('') + '</div>';
  }

  /* ====================================================================== PROJECT CATALOG v2 */
  function catMapOf(cat) {
    var map = {};
    ((cat && cat.taxonomy && cat.taxonomy.domains) || []).forEach(function (d) {
      (d.branches || []).forEach(function (b) { map[b.cat] = { domain: d, branch: b }; });
    });
    return map;
  }
  function projectHref(p) {
    if (p.has_page) return siteUrl(safeUrl(p.detail_url || ('project.html?id=' + encodeURIComponent(p.slug))));
    return safeUrl(p.repo || p.detail_url || '') || '#';
  }
  function isExternalUrl(u) { return /^https?:\/\//i.test(String(u || '')); }
  function verLabel(v) {
    v = String(v || '').trim();
    if (!v) return '';
    return /^v/i.test(v) ? v : 'v' + v;
  }
  function catBranchName(catMap, catId) {
    var x = catMap[catId];
    if (!x) return catId;
    return isEn() ? (x.branch.name_en || x.branch.name_zh || x.branch.id) : (x.branch.name_zh || x.branch.id);
  }
  function renderProjectCardV2(p, curCat, catMap) {
    var title = pick(p, 'title') || p.title || p.slug;
    var summary = truncate(pick(p, 'summary'), 170);
    var href = projectHref(p);
    var ext = isExternalUrl(href);
    var img = p.image ? siteUrl(safeUrl(p.image)) : '';
    var ver = verLabel(p.version);
    var st = p.stats || {};
    var demos = (p.demos || []).slice();
    var apps = (p.apps || []).slice(0, 4);
    var other = (p.categories || []).filter(function (c) { return c !== curCat; });
    var hay = [title, p.title_en, p.product, p.summary, p.summary_en, p.repo, (p.aliases || []).join(' '),
      (p.demos || []).map(function (d) { return d.name || ''; }).join(' '),
      (p.apps || []).map(function (a) { return a.title || ''; }).join(' ')].join(' ').toLowerCase();
    var h = '<article class="pcat-card' + (p.primary === curCat ? ' is-primary-cat' : '') + '" data-project-key="' + esc(p.key) + '" data-pcat-search="' + esc(hay) + '">';
    h += '<div class="pcat-card-top">';
    if (img) {
      h += '<a class="pcat-thumb" href="' + esc(href) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + ' tabindex="-1" aria-hidden="true"><img src="' + esc(img) + '" alt="" loading="lazy" decoding="async"></a>';
    } else {
      var initial = String(title).replace(/^Z[-.\s]*/i, '').slice(0, 1).toUpperCase() || 'Z';
      h += '<span class="pcat-thumb pcat-thumb-empty" aria-hidden="true"><b>' + esc(initial) + '</b></span>';
    }
    h += '<div class="pcat-card-main">';
    h += '<div class="pcat-title-row"><h4><a href="' + esc(href) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + esc(title) + '</a></h4>';
    if (ver) h += '<span class="pcat-ver">' + esc(ver) + '</span>';
    h += '</div>';
    h += '<div class="pcat-sub">' + esc(isEn() ? (p.product || p.title_en || p.slug) : (p.product || p.slug));
    if (p.needs_review) h += ' · <span class="pcat-review" title="' + esc(L('新项目已自动归类，等待运营复核', 'New project auto-classified, pending curation')) + '">' + esc(L('自动归类', 'auto')) + '</span>';
    h += '</div>';
    if (summary) h += '<p class="pcat-sum">' + esc(summary) + '</p>';
    if (demos.length) {
      h += '<div class="pcat-lines"><span class="pcat-lines-label">Demo</span><div class="pcat-pills">' + demos.slice(0, 3).map(function (d) {
        var dn = pick(d, 'name') || d.name || '';
        if (!dn) return '';
        return '<a class="pcat-pill pcat-pill-demo" href="' + esc(siteUrl(safeUrl(d.url || href))) + '">▶ ' + esc(truncate(dn, 28)) + '</a>';
      }).join('') + (demos.length > 3 ? '<span class="pcat-pill-more">+' + (demos.length - 3) + '</span>' : '') + '</div></div>';
    }
    if (apps.length) {
      h += '<div class="pcat-lines"><span class="pcat-lines-label">' + esc(L('应用', 'Apps')) + '</span><div class="pcat-pills">' + apps.map(function (a) {
        return '<a class="pcat-pill pcat-pill-app" href="' + esc(siteUrl(safeUrl(a.url || ('project.html?id=' + encodeURIComponent(a.slug))))) + '">' + esc(pick(a, 'title') || a.title) + '</a>';
      }).join('') + '</div></div>';
    }
    if (other.length) {
      h += '<div class="pcat-cross"><span>' + esc(L('另属分类', 'Also in')) + '</span>' + other.map(function (c) {
        var x = catMap[c];
        if (!x) return '';
        var dn = isEn() ? (x.domain.name_en || x.domain.name_zh || x.domain.name || x.domain.id) : (x.domain.name_zh || x.domain.name || x.domain.id);
        return '<a class="pcat-cross-chip" href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(x.domain.id) + '&branch=' + encodeURIComponent(x.branch.id))) + '">' + esc(dn + ' · ' + catBranchName(catMap, c)) + '</a>';
      }).join('') + '</div>';
    }
    h += '</div></div>';
    h += '<div class="pcat-card-foot"><div class="pcat-stats">';
    if (st.demos) h += '<span><b>' + fmtNum(st.demos) + '</b> Demo</span>';
    if (st.images) h += '<span><b>' + fmtNum(st.images) + '</b> ' + esc(L('截图', 'shots')) + '</span>';
    if (st.packages) h += '<span><b>' + fmtNum(st.packages) + '</b> ' + esc(L('成品包', 'pkg')) + '</span>';
    if (!st.demos && !st.images && !st.packages) h += '<span class="pcat-stats-repo">' + esc(L('开源仓库', 'Open-source repository')) + '</span>';
    h += '</div><div class="pcat-links">';
    if (p.gitee) h += '<a class="pcat-mini" href="' + esc(safeUrl(p.gitee)) + '" target="_blank" rel="noopener">Gitee</a>';
    if (p.repo) h += '<a class="pcat-mini" href="' + esc(safeUrl(p.repo)) + '" target="_blank" rel="noopener">GitHub</a>';
    h += '<a class="pcat-go" href="' + esc(href) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + esc(p.has_page ? L('项目详情', 'Details') : L('打开仓库', 'Repository')) + ' →</a>';
    h += '</div></div></article>';
    return h;
  }

  function renderCatalog(cat, opts) {
    opts = opts || {};
    var mode = opts.mode || 'topics';
    var isHome = mode === 'home';
    var projects = cat.projects || [];
    var byKey = {};
    projects.forEach(function (p) { byKey[p.key] = p; });
    var catMap = catMapOf(cat);
    var counts = cat.counts || {};
    var domainFilter = opts.domain || '';
    var branchFilter = opts.branch || '';
    var domains = (cat.domains || []).filter(function (d) { return !domainFilter || d.id === domainFilter; });
    if (!isHome && domainFilter && domains.length && branchFilter) {
      var hasBranch = (domains[0].branches || []).some(function (b) { return b.id === branchFilter; });
      if (!hasBranch) branchFilter = '';
    }
    var domainName = '';
    var branchName = '';
    if (domainFilter && domains.length) {
      domainName = isEn() ? (domains[0].name_en || domains[0].name) : domains[0].name;
      if (branchFilter) {
        (domains[0].branches || []).forEach(function (b) { if (b.id === branchFilter) branchName = isEn() ? (b.name_en || b.name) : b.name; });
      }
    }
    var urlAll = siteUrl('topics.html');
    var urlDomain = domainFilter ? siteUrl('topics.html?domain=' + encodeURIComponent(domainFilter)) : urlAll;
    var urlBranch = (domainFilter && branchFilter) ? siteUrl('topics.html?domain=' + encodeURIComponent(domainFilter) + '&branch=' + encodeURIComponent(branchFilter)) : urlDomain;
    var pcUnit = function (n) { return fmtNum(n) + ' ' + (isEn() ? (Number(n) === 1 ? 'project' : 'projects') : '个项目'); };
    var bcUnit = function (n) { return fmtNum(n) + ' ' + (isEn() ? (Number(n) === 1 ? 'branch' : 'branches') : '个分支'); };
    var h = '<section class="pcat pcat-mode-' + esc(mode) + '" data-project-catalog>';
    h += '<div class="pcat-head"><div class="pcat-head-copy"><nav class="pcat-kicker pcat-kicker-nav" aria-label="' + esc(L('领域分支项目导航', 'Domain branch project navigation')) + '"><a href="' + esc(urlAll) + '">' + esc(L('按领域', 'Domain')) + '</a><span aria-hidden="true">→</span><a href="' + esc(urlDomain) + '">' + esc(L('分支', 'Branch')) + '</a><span aria-hidden="true">→</span><a href="' + esc(urlBranch) + '">' + esc(L('项目', 'Project')) + '</a></nav>';
    var h2Title = '<a class="pcat-h2-link" href="' + esc(urlAll) + '">' + esc(L('开源项目目录', 'Open-source project directory')) + '</a>';
    if (domainName) h2Title += ' <em>· <a href="' + esc(urlDomain) + '">' + esc(domainName) + '</a>' + (branchName ? ' / <a href="' + esc(urlBranch) + '">' + esc(branchName) + '</a>' : '') + '</em>';
    h += '<h2>' + h2Title + '</h2>';
    var leadZh = isHome
      ? '先选领域，再选分支：点击领域展开分支列表，点击分支进入项目页查看该分支的全部项目、Demo 与截图。默认折叠，避免一次铺开太多内容。'
      : '默认只显示领域列表：点击领域展开分支，点击分支展开该分支下的项目；需要查找具体项目、Demo 或仓库名时，请使用页面顶部的全站搜索。';
    var leadEn = isHome
      ? 'Pick a domain first, then a branch: expand a domain to see its branches, then open a branch page for its projects, demos and screenshots. Everything is collapsed by default.'
      : 'Domains are collapsed by default: expand a domain to see branches, then expand a branch to view its projects. Use the site-wide search at the top to look up a specific project, demo or repository.';
    h += '<p>' + esc(L(leadZh, leadEn)) + '</p></div>';
    if (isHome) {
      h += '<a class="pcat-all-link" href="' + esc(siteUrl('topics.html')) + '">' + esc(L('查看完整项目目录', 'Open full project directory')) + ' →</a>';
    }
    h += '</div>';
    if (!isHome) {
      h += '<nav class="pcat-scope-bar pcat-crumb" aria-label="' + esc(L('面包屑导航', 'Breadcrumb')) + '">';
      h += '<a href="' + esc(siteUrl('index.html')) + '">' + esc(L('首页', 'Home')) + '</a><i aria-hidden="true">/</i>';
      h += '<a href="' + esc(urlAll) + '">' + esc(L('开源项目目录', 'Project directory')) + '</a>';
      if (domainFilter) {
        h += '<i aria-hidden="true">/</i>' + (branchFilter
          ? '<a href="' + esc(urlDomain) + '">' + esc(domainName) + '</a>'
          : '<span aria-current="page">' + esc(domainName) + '</span>');
      }
      if (branchFilter) h += '<i aria-hidden="true">/</i><span aria-current="page">' + esc(branchName) + '</span>';
      h += '</nav>';
      if (domainFilter || branchFilter) {
        h += '<div class="pcat-scope-bar pcat-back-bar">';
        if (branchFilter) h += '<a href="' + esc(urlDomain) + '">' + esc(isEn() ? '← Back to ' + domainName + ' branches' : '← 返回「' + domainName + '」分支列表') + '</a>';
        if (branchFilter) h += '<a href="' + esc(urlDomain) + '">' + esc(isEn() ? 'View all in ' + domainName + ' →' : '查看「' + domainName + '」全部项目 →') + '</a>';
        h += '<a href="' + esc(urlAll) + '">' + esc(L('查看全部领域 →', 'All domains →')) + '</a>';
        h += '</div>';
      }
    }
    h += '<nav class="pcat-jump" aria-label="' + esc(L('领域快捷跳转', 'Domain quick jump')) + '">';
    if (isHome) {
      h += '<a class="pcat-jump-chip pcat-jump-all" href="' + esc(siteUrl('topics.html')) + '">' + esc(L('全部领域', 'All domains')) + ' <b>' + fmtNum(counts.projects || projects.length) + '</b></a>';
      domains.forEach(function (d) {
        h += '<a class="pcat-jump-chip" href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(d.id))) + '"><span>' + esc(isEn() ? (d.name_en || d.name) : d.name) + '</span> <b>' + fmtNum(d.count || 0) + '</b></a>';
      });
    } else {
      h += '<a class="pcat-jump-chip pcat-jump-all" href="' + esc(domainFilter ? siteUrl('topics.html') : '#pcat-top') + '">' + esc(L('全部领域', 'All domains')) + ' <b>' + fmtNum(counts.projects || projects.length) + '</b></a>';
      domains.forEach(function (d) {
        h += '<a class="pcat-jump-chip" href="#domain-' + esc(d.id) + '" data-open-domain="' + esc(d.id) + '"><span>' + esc(isEn() ? (d.name_en || d.name) : d.name) + '</span> <b>' + fmtNum(d.count || 0) + '</b></a>';
      });
    }
    h += '</nav>';
    if (!domains.length) {
      h += renderState(L('开源项目目录尚未配置', 'Project directory is empty'), L('请由管理员在后台创建分类、分支与项目。', 'Administrators can create categories, branches and projects in the backend.'));
      h += '</section>';
      return h;
    }
    h += '<div class="pcat-domain-grid' + (domains.length === 1 ? ' is-single' : '') + '">';
    domains.forEach(function (d, di) {
      var branches = (d.branches || []).filter(function (b) { return !branchFilter || b.id === branchFilter; });
      if (!branches.length) branches = d.branches || [];
      var domOpen = !isHome && !!domainFilter;
      var dTitle = isEn() ? (d.name_en || d.name) : d.name;
      var dAlt = isEn() ? '' : (d.name_en || '');
      var dDesc = isEn() ? (d.desc_en || d.desc) : (d.desc || '');
      h += '<details class="pcat-domain pcat-acc" id="domain-' + esc(d.id) + '" data-domain="' + esc(d.id) + '"' + (domOpen ? ' open data-open-default="1"' : '') + '>';
      h += '<summary class="pcat-acc-summary"><span class="pcat-domain-idx">' + (di < 9 ? '0' : '') + (di + 1) + '</span><span class="pcat-acc-main"><span class="pcat-acc-title">' + esc(dTitle) + (dAlt ? '<em>' + esc(dAlt) + '</em>' : '') + '</span>' + (dDesc ? '<span class="pcat-acc-desc">' + esc(dDesc) + '</span>' : '') + '</span><span class="pcat-domain-count"><b>' + fmtNum(d.count || 0) + '</b><span>' + esc(pcUnit(d.count || 0) + ' · ' + bcUnit((d.branches || []).length)) + '</span></span><span class="pcat-acc-arrow" aria-hidden="true">⌄</span></summary>';
      if (isHome) {
        h += '<div class="pcat-acc-body"><div class="pcat-acc-tip"><span>' + esc(L('展开分支，进入二级页面查看该分支的项目、Demo 与截图', 'Choose a branch to open its projects, demos and screenshots')) + '</span><a href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(d.id))) + '">' + esc(isEn() ? 'View all in ' + dTitle + ' →' : '查看「' + dTitle + '」全部项目 →') + '</a></div><div class="pcat-branch-links">';
        branches.forEach(function (b) {
          var bTitle = isEn() ? (b.name_en || b.name) : b.name;
          var bAlt = isEn() ? '' : (b.name_en || '');
          var bDesc = isEn() ? (b.desc_en || b.desc) : (b.desc || '');
          h += '<a class="pcat-branch-link" href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(d.id) + '&branch=' + encodeURIComponent(b.id))) + '"><span class="pcat-branch-link-main"><b>' + esc(bTitle) + '</b>' + (bAlt ? '<em>' + esc(bAlt) + '</em>' : '') + (bDesc ? '<small>' + esc(bDesc) + '</small>' : '') + '</span><span class="pcat-branch-link-count">' + esc(pcUnit((b.project_keys || []).length)) + ' →</span></a>';
        });
        h += '</div></div>';
      } else {
        h += '<div class="pcat-acc-body">';
        branches.forEach(function (b) {
          var list = (b.project_keys || []).map(function (k) { return byKey[k]; }).filter(Boolean);
          var bOpen = !!branchFilter && b.id === branchFilter;
          var bTitle = isEn() ? (b.name_en || b.name) : b.name;
          var bAlt = isEn() ? '' : (b.name_en || '');
          var bDesc = isEn() ? (b.desc_en || b.desc) : (b.desc || '');
          h += '<details class="pcat-branch pcat-branch-acc" id="branch-' + esc(d.id) + '-' + esc(b.id) + '" data-branch="' + esc(d.id + '/' + b.id) + '"' + (bOpen ? ' open data-open-default="1"' : '') + '>';
          h += '<summary class="pcat-branch-acc-summary"><span class="pcat-branch-summary-main"><span class="pcat-branch-title"><b>' + esc(bTitle) + '</b>' + (bAlt ? '<span>' + esc(bAlt) + '</span>' : '') + '</span></span><span class="pcat-branch-count">' + esc(pcUnit(list.length)) + '</span><span class="pcat-acc-arrow" aria-hidden="true">⌄</span></summary>';
          h += '<div class="pcat-branch-body">';
          if (bDesc) h += '<p class="pcat-branch-desc">' + esc(bDesc) + '</p>';
          if (list.length) h += '<div class="pcat-grid">' + list.map(function (p) { return renderProjectCardV2(p, b.cat, catMap); }).join('') + '</div>';
          else h += '<div class="pcat-branch-empty">' + esc(L('这个分支暂时还没有公开项目。', 'No public projects in this branch yet.')) + '</div>';
          h += '</div></details>';
        });
        h += '</div>';
      }
      h += '</details>';
    });
    h += '</div>';
    h += '<div class="pcat-empty" data-pcat-empty hidden>' + esc(L('没有匹配的项目，请切换领域或使用页面顶部全站搜索。', 'No matching projects. Switch domains or use the site-wide search at the top.')) + '</div>';
    h += '</section>';
    if (!isHome && /topics\.html$/i.test(location.pathname)) {
      var scopeName = branchName || domainName;
      document.title = isEn()
        ? (scopeName ? scopeName + ' · Open-source project catalog · 星栈开发平台' : 'Open-source project catalog · Domain → Branch → Project · 星栈开发平台')
        : (scopeName ? scopeName + ' · 开源项目分类目录 · 星栈开发平台' : '开源项目分类 · 领域 → 分支 → 项目 · 星栈开发平台');
    }
    return h;
  }

  function bindCatalogFilter(scope) {
    qsa('.pcat-jump-chip[data-open-domain]', scope).forEach(function (a) {
      a.addEventListener('click', function () {
        var dm = document.getElementById('domain-' + a.getAttribute('data-open-domain'));
        if (dm && dm.tagName === 'DETAILS') dm.open = true;
      });
    });
    var input = qs('[data-pcat-filter]', scope);
    if (!input) return;
    var apply = function () {
      var q = String(input.value || '').trim().toLowerCase();
      var cards = qsa('.pcat-card', scope);
      var shown = 0;
      cards.forEach(function (c) {
        var hay = c.getAttribute('data-pcat-search') || '';
        var ok = !q || hay.indexOf(q) >= 0;
        c.hidden = !ok;
        if (ok) shown++;
      });
      qsa('.pcat-branch', scope).forEach(function (br) {
        var any = qsa('.pcat-card', br).some(function (c) { return !c.hidden; });
        var show = !q || any;
        br.hidden = !show;
        if (br.tagName === 'DETAILS') br.open = q ? show : br.hasAttribute('data-open-default');
      });
      qsa('.pcat-domain', scope).forEach(function (dm) {
        var any = qsa('.pcat-branch', dm).some(function (br) { return !br.hidden; });
        var show = !q || any;
        dm.hidden = !show;
        if (dm.tagName === 'DETAILS') dm.open = q ? show : dm.hasAttribute('data-open-default');
      });
      var empty = qs('[data-pcat-empty]', scope);
      if (empty) empty.hidden = !(q && shown === 0);
    };
    input.addEventListener('input', apply);
    if (input.value) apply();
  }

  /* ====================================================================== HOME */
  function initHome(autoRefresh) {
    var page = qs('[data-hub-page="home"]');
    if (!page) return;
    if (page._homeLoading) return;
    page._homeLoading = true;
    var root = qs('[data-home-root]', page);
    var statsEl = qs('[data-home-stats]', page);
    if (!root) { page._homeLoading = false; return; }
    var keepY = autoRefresh ? window.scrollY : 0;
    Promise.all([
      safe(api('/api/discover/status')),
      safe(api('/api/discover/catalog')),
      safe(api('/api/discover/feed', { limit: 24, dedupe: 1 }))
    ]).then(function (rs) {
      var status = rs[0] || {}, cat = rs[1] || {}, feed = rs[2] || {};
      var st = status.stats || {}, idx = status.index || {}, cc = cat.counts || {};
      if (statsEl) {
        var cells = [
          [cc.projects || st.projects || 0, L('开源项目', 'Projects'), L('去重仓库 · 按领域分类', 'deduped repos by domain')],
          [cc.domains || 0, L('大领域', 'Domains'), L('领域 → 分支 → 项目', 'domain → branch → project')],
          [cc.branches || 0, L('专业分支', 'Branches'), L('跨分类归属', 'multi-category')],
          [cc.demos || st.demos || 0, L('可运行 Demo', 'Runnable demos'), L('附运行说明', 'with run notes')],
          [cc.images || st.images || 0, L('真实截图', 'Screenshots'), L('可放大 · 可浏览', 'zoom & browse')],
          [idx.total || 0, L('全站可浏览条目', 'Browsable items'), L('项目 · Demo · 进展', 'projects · demos · progress')]
        ];
        statsEl.innerHTML = cells.map(function (c) {
          return '<div class="hub-stat"><b>' + fmtNum(c[0]) + '</b><span>' + esc(c[1]) + '</span><em>' + esc(c[2]) + '</em></div>';
        }).join('');
      }
      var hasCatalog = ((cat.domains || []).length > 0) || (Number(cc.projects) || 0) > 0;
      var h = hasCatalog ? ('<div id="pcat-top">' + renderCatalog(cat, { mode: 'home' }) + '</div>') : '';

      // 最新动态：按主题适度分散，避免单个项目的整批推送挤掉编译、发布等其他进展；保持滚动更新
      var feeds = diverseFeed(feed.items || [], 10, 2);
      if (feeds.length) {
        h += '<section class="home-block" data-home-feed>' +
          '<div class="hub-block-head"><div><h2>' + esc(L('平台最近进展', 'Latest updates')) + '</h2>' +
          '<p>' + esc(L('代码提交、多平台编译、版本发布、实验记录、文档更新和社区讨论，按时间汇在这里。页面更新于 ', 'Commits, multi-platform builds, releases, experiments, doc updates and community threads in one timeline. Updated ')) + esc(beijingNow()) + ' UTC+8</p></div>' +
          '<a class="hub-more" href="' + esc(siteUrl('updates.html')) + '">' + esc(L('全部进展 →', 'All progress →')) + '</a></div>' +
          '<div class="hub-panel hub-feed">' + feeds.map(renderFeedItem).join('') + '</div></section>';
      }
      if (!hasCatalog) {
        h += '<section class="home-block"><div class="hub-block-head"><div><h2>' + esc(L('开源项目目录', 'Project directory')) + '</h2><p>' + esc(L('目录内容由后台创建，当前为空白状态。', 'The directory is built in the admin backend and is currently empty.')) + '</p></div><a class="hub-more" href="' + esc(siteUrl('topics.html')) + '">' + esc(L('开源项目目录 →', 'Project directory →')) + '</a></div></section>';
      }
      h += '<section class="home-block home-friends-block" data-home-friends></section>';
      root.innerHTML = h;
      bindCatalogFilter(root);
      if (autoRefresh) window.scrollTo(0, keepY);
      page._homeLoading = false;
      var topId = (feed.items && feed.items[0] && feed.items[0].id) || '';
      if (!page._homePoll) {
        page._homeKey = topId;
        page._homePoll = true;
        var showNewPill = function () {
          if (document.getElementById('zhome-new-pill')) return;
          var btn = document.createElement('button');
          btn.id = 'zhome-new-pill';
          btn.type = 'button';
          btn.className = 'zhome-new-pill';
          btn.textContent = L('有新进展 · 点击刷新', 'New progress · tap to refresh');
          btn.addEventListener('click', function () {
            btn.remove();
            initHome(true);
          });
          document.body.appendChild(btn);
        };
        var checkNew = function () {
          if (document.visibilityState === 'hidden' || page._homeLoading) return;
          api('/api/discover/feed', { limit: 24, dedupe: 1 }).then(function (f) {
            var k = (f.items && f.items[0] && f.items[0].id) || '';
            if (k && k !== page._homeKey) showNewPill();
          }).catch(function () {});
        };
        window.setInterval(checkNew, 45000);
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') checkNew();
        });
      } else {
        page._homeKey = topId;
      }
    }).catch(function (err) {
      page._homeLoading = false;
      root.innerHTML = renderState(L('内容加载失败', 'Failed to load content'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" onclick="location.reload()">' + esc(L('重新加载', 'Reload')) + '</button></div>');
    });
  }

  /* ====================================================================== PROJECT DETAIL */
  function resolveDeps(p, ids) {
    var out = [];
    (ids || []).forEach(function (id) {
      var hit = null;
      (p.dependencies || []).forEach(function (d) { if (d.id === id || d.name === id) hit = d; });
      out.push(hit || { id: id, name: id, kind: 'other', links: [] });
    });
    return out;
  }
  function renderChannelCards(p) {
    var ch = channelLinks(p);
    if (!ch.length) return '';
    return '<section class="project-section" id="downloads"><div class="project-sec-head"><h2>' + esc(L('下载渠道', 'Download channels')) + '</h2><p>' + esc(L('本站下载适合国内网络；GitHub 与 Gitee 仓库同步更新，可任选其一。', 'Local downloads work best in China; GitHub and Gitee repositories stay in sync — pick either.')) + '</p></div>' +
      '<div class="project-channel-grid">' + ch.map(function (l) {
        var u = siteUrl(l.url);
        var host = /^https?:/i.test(l.url) ? (function () { try { return new URL(l.url).hostname; } catch (e) { return ''; } })() : L('本站直链', 'Local link');
        var meta = pick(l, 'meta');
        return '<a class="project-channel kind-' + esc(l.kind) + '" href="' + esc(u) + '"' + (isDownloadLink(l) ? ' download' : ' target="_blank" rel="noopener"') + '>' +
          '<span class="hub-kind-badge" data-kind="' + esc(l.kind) + '">' + esc(linkLabel(l.kind)) + '</span>' +
          '<b>' + esc(linkText(l)) + '</b><span class="project-channel-host">' + esc(host) + '</span>' +
          (meta ? '<em>' + esc(meta) + '</em>' : '') + '<span class="project-channel-go">' + esc(isDownloadLink(l) ? L('下载', 'Download') : L('打开', 'Open')) + ' →</span></a>';
      }).join('') + '</div></section>';
  }
  function renderPackages(p) {
    var pkgs = p.packages || [];
    if (!pkgs.length) return '';
    return '<section class="project-section" id="packages"><div class="project-sec-head"><h2>' + esc(L('项目包与成品包', 'Project & demo packages')) + '</h2><p>' + esc(L('SDK、运行库、成品 Demo 包与模型文件；每个包都列出可用下载渠道。', 'SDKs, runtimes, demo bundles and model files, each with its available download channels.')) + '</p></div>' +
      '<div class="project-asset-list">' + pkgs.map(function (pkg) {
        var name = pick(pkg, 'name');
        var desc = pick(pkg, 'desc');
        var meta = [];
        if (pkg.kind) meta.push(pkg.kind);
        if (pkg.version) meta.push('v' + pkg.version);
        if (pkg.platform) meta.push(pkg.platform);
        if (pkg.size) meta.push(pkg.size);
        return '<article class="project-asset"><div class="project-asset-head"><h3>' + esc(name) + '</h3><div class="project-asset-meta">' + meta.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div></div>' +
          (desc ? '<p>' + esc(desc) + '</p>' : '') + renderLinkButtons(pkg.links, 'asset-links') + '</article>';
      }).join('') + '</div></section>';
  }
  function galleryImages(p) {
    var used = {};
    (p.demos || []).forEach(function (d) { (d.image_ids || []).forEach(function (id) { used[id] = 1; }); });
    return (p.images || []).filter(function (im) { return im && !used[im.id] && safeUrl(im.src); });
  }
  function countPill(n) {
    return ' <span class="project-count-pill">' + fmtNum(n) + '</span>';
  }
  function renderDemos(p) {
    var demos = p.demos || [];
    if (!demos.length) return '';
    var dense = demos.length > 12;
    var imageMap = {};
    (p.images || []).forEach(function (im) { imageMap[im.id] = im; });
    var h = '<section class="project-section" id="demos"><div class="project-sec-head project-sec-head-row"><div class="project-sec-title"><h2>' + esc(L('可运行 Demo', 'Runnable demos')) + countPill(demos.length) + '</h2><p>' + esc(L('下载可执行文件或成品 Demo 包，按依赖说明准备运行环境即可在本机启动；全部 Demo 与截图均完整展示，不截断。', 'Download the executable or demo bundle, install the listed dependencies, and run locally. Every demo and screenshot is shown in full.')) + '</p></div>' +
      (dense ? '<div class="project-demo-tools"><label class="project-demo-search"><span>' + esc(L('筛选', 'Filter')) + '</span><input type="search" data-demo-filter placeholder="' + esc(L('输入 Demo 名称或关键词…', 'Search demo names or keywords…')) + '" aria-label="' + esc(L('筛选可运行 Demo', 'Filter demos')) + '"></label><span class="project-demo-shown" data-demo-shown>' + esc(L('显示 ', 'Showing ')) + fmtNum(demos.length) + ' / ' + fmtNum(demos.length) + '</span></div>' : '') +
      '</div>';
    h += '<div class="project-demo-list' + (dense ? ' is-dense' : '') + '" data-demo-list>' + demos.map(function (d) {
      var name = pick(d, 'name');
      var desc = pick(d, 'desc');
      var deps = resolveDeps(p, d.dep_ids);
      var imgs = (d.image_ids || []).map(function (id) { return imageMap[id]; }).filter(Boolean);
      var metaBits = [];
      ['platform', 'version', 'executable', 'package'].forEach(function (k) { if (d[k]) metaBits.push(d[k]); });
      var searchKey = [name, desc, metaBits.join(' '), d.command || ''].join(' ').toLowerCase();
      var card = '<article class="project-demo" id="demo-' + esc(d.id) + '" data-demo-card data-demo-search="' + esc(searchKey) + '">';
      card += '<div class="project-demo-head"><div class="project-demo-title"><h3>' + esc(name) + '</h3>';
      if (metaBits.length) card += '<div class="project-asset-meta">' + metaBits.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>';
      card += '</div>' + renderLinkButtons(d.links, 'demo-links', 6) + '</div>';
      if (desc) card += '<p>' + esc(desc) + '</p>';
      if (d.command) card += '<div class="project-command"><span>' + esc(L('运行命令', 'Run command')) + '</span><code>' + esc(d.command) + '</code></div>';
      if (deps.length) card += '<div class="project-deps-inline"><span>' + esc(L('运行依赖', 'Requires')) + '</span>' + deps.map(function (dep) {
        return '<a href="' + esc(siteUrl('project.html?id=' + encodeURIComponent(p.slug) + '#dep-' + encodeURIComponent(dep.id))) + '">' + esc(pick(dep, 'name')) + (dep.version ? ' <i>' + esc(dep.version) + '</i>' : '') + '</a>';
      }).join('') + '</div>';
      if (imgs.length) card += '<div class="project-demo-shots">' + imgs.map(function (im) {
        var rawSrc = safeUrl(im.src);
        if (!rawSrc) return '';
        var src = siteUrl(rawSrc);
        var title = im.title_en && isEn() ? im.title_en : (im.title || name);
        return '<button type="button" class="project-shot" data-hub-zoom data-full="' + esc(absUrl(src)) + '" data-title="' + esc(title) + '" data-sub="' + esc(name) + '" data-detail="' + esc(location.href.split('#')[0]) + '">' +
          '<img src="' + esc(src) + '" alt="' + esc(title) + '" loading="lazy" decoding="async"><span>' + esc(L('点击放大', 'Zoom')) + '</span></button>';
      }).join('') + '</div>';
      card += '</article>';
      return card;
    }).join('') + '</div>';
    if (dense) h += '<div class="project-demo-empty" data-demo-empty hidden>' + esc(L('没有匹配的 Demo，清空筛选词即可查看全部。', 'No matching demos. Clear the filter to see all.')) + '</div>';
    h += '</section>';
    return h;
  }
  function renderDependencies(p) {
    var deps = p.dependencies || [];
    if (!deps.length) return '';
    return '<section class="project-section" id="dependencies"><div class="project-sec-head"><h2>' + esc(L('依赖与运行环境', 'Dependencies & runtime')) + '</h2><p>' + esc(L('按项目类型整理 Python、PyTorch / CUDA、VC++ 运行库、FFmpeg、.NET 等依赖，并优先提供国内镜像下载。', 'Python, PyTorch / CUDA, VC++ runtimes, FFmpeg, .NET and more — with China-friendly mirror downloads where available.')) + '</p></div>' +
      '<div class="project-dep-list">' + deps.map(function (d) {
        var name = pick(d, 'name');
        var desc = pick(d, 'desc');
        return '<article class="project-dep" id="dep-' + esc(d.id) + '"><div class="project-dep-head"><h3>' + esc(name) + '</h3><div class="project-asset-meta">' +
          (d.kind ? '<span class="dep-kind">' + esc(linkKindLabel(d.kind)) + '</span>' : '') +
          (d.version ? '<span>' + esc(d.version) + '</span>' : '') + '</div></div>' +
          (desc ? '<p>' + esc(desc) + '</p>' : '') +
          (d.command ? '<div class="project-command"><span>' + esc(L('安装命令', 'Install')) + '</span><code>' + esc(d.command) + '</code></div>' : '') +
          renderLinkButtons(d.links, 'dep-links', 6) + '</article>';
      }).join('') + '</div></section>';
  }
  function renderGallery(p) {
    var imgs = galleryImages(p);
    if (!imgs.length) return '';
    var dense = imgs.length > 24;
    var detail = location.href.split('#')[0];
    var allPush = (p.images || []).filter(isPushImage).length;
    var galleryPush = imgs.filter(isPushImage).length;
    var pushNote = allPush
      ? L(' 本项目共归档 ' + fmtNum(allPush) + ' 张推送图片（本区展示 ' + fmtNum(galleryPush) + ' 张，其余挂在对应 Demo 卡片中），完整推送记录见下方「推送历史与推送图片」。', ' ' + fmtNum(allPush) + ' pushed images are archived for this project (' + fmtNum(galleryPush) + ' shown here; the rest appear on their demo cards). See “Push history & pushed images” below for the full push log.')
      : '';
    return '<section class="project-section" id="screenshots"><div class="project-sec-head"><h2>' + esc(L('真实截图', 'Screenshots')) + countPill(imgs.length) + '</h2><p>' + esc(L('全部为项目真实运行截图，全部展示不截断；点击任意图片可全屏放大、左右切换并直接下载。', 'Real screenshots from running projects — all shown in full. Click any image to zoom full-screen, browse and download.')) + esc(pushNote) + '</p></div>' +
      '<div class="project-gallery' + (dense ? ' is-dense' : '') + '">' + imgs.map(function (im) {
        var src = siteUrl(safeUrl(im.src));
        if (!src) return '';
        var title = isEn() ? (im.title_en || im.title || p.title_en || p.title) : (im.title || p.title);
        return '<button type="button" class="project-shot" data-hub-zoom data-full="' + esc(absUrl(src)) + '" data-title="' + esc(title) + '" data-sub="' + esc(pick(p, 'title')) + '" data-detail="' + esc(detail) + '">' +
          '<img src="' + esc(src) + '" alt="' + esc(title) + '" loading="lazy" decoding="async"><span>' + esc(L('点击放大', 'Zoom')) + '</span></button>';
      }).join('') + '</div></section>';
  }
  function renderRelated(related) {
    if (!related || !related.length) return '';
    return '<section class="project-section" id="related"><div class="project-sec-head"><h2>' + esc(L('同类项目', 'Related projects')) + '</h2></div>' +
      '<div class="project-related-grid">' + related.map(function (r) {
        var title = isEn() ? (r.title_en || r.title) : (r.title || r.title_en);
        var summary = truncate(isEn() ? (r.summary_en || r.summary) : (r.summary || r.summary_en), 110);
        return '<a class="project-related-card" href="' + esc(siteUrl(safeUrl(r.url))) + '"><b>' + esc(title) + '</b><span>' + esc(summary) + '</span><em>' + esc(L('查看项目', 'Open project')) + ' →</em></a>';
      }).join('') + '</div></section>';
  }

  /* ================================================================ NEED HELP: FAQ + 求助入口
     数据契约：
     - project.faq: 数组，元素兼容 {q,a} / {question,answer} / {q_en,a_en} / {question_en,answer_en} / {zh:{q,a},en:{q,a}}；缺省或为空时显示内置通用 FAQ。
     - project.help: 可选对象 {forum, contact, qq, repoIssue, text}；每个入口可为字符串(URL)或 {url,label_zh,label_en,text_zh,text_en,external}；repoIssue 可置 "hidden"/true 隐藏；text 为补充说明 {zh,en}。
  ========================================================================= */
  function faqEntryText(e, base) {
    if (!e || typeof e !== 'object') return '';
    if (e.zh && typeof e.zh === 'object') {
      var sub = isEn() ? (e.en || e.zh) : e.zh;
      if (sub) return sub[base] || sub[base + '_zh'] || sub[base === 'q' ? 'question' : 'answer'] || '';
    }
    var alt = base === 'q' ? 'question' : 'answer';
    var zhKeys = [base, base + '_zh', alt, alt + '_zh'];
    var enKeys = [base + '_en', alt + '_en'];
    var keys = isEn() ? enKeys.concat(zhKeys) : zhKeys.concat(enKeys);
    for (var i = 0; i < keys.length; i++) {
      if (e[keys[i]] != null && e[keys[i]] !== '') return e[keys[i]];
    }
    return '';
  }
  function normalizeFaq(e) {
    if (!e || typeof e !== 'object') return null;
    var q = String(faqEntryText(e, 'q') || '').trim();
    var a = String(faqEntryText(e, 'a') || '').trim();
    if (!q && !a) return null;
    return { q: q, a: a };
  }
  function fallbackFaq() {
    var list = [
      { q: '如何获取这个项目？', qEn: 'How do I get this project?', a: '页面「下载渠道」列出本站下载、GitHub/Gitee 仓库与镜像；优先本站下载（国内网络更快），也可从仓库 Clone 源码。', aEn: 'The “Download channels” section lists local downloads, GitHub/Gitee repositories and mirrors. Prefer the local channel for China networks, or clone the source from the repository.' },
      { q: '遇到安装 / 运行问题怎么反馈？', qEn: 'How do I report install or runtime problems?', a: '先在社区论坛搜索同类问题；仍未解决可在仓库提 Issue，或通过联系页留言，并附上运行环境、报错信息与版本号。', aEn: 'Search the community forum first. If unresolved, open a repository Issue or leave a message on the contact page, with your environment, error message and version number.' },
      { q: '这个项目支持离线 / 本地运行吗？', qEn: 'Can this project run offline / locally?', a: '项目包、Demo 与模型文件均可下载到本机运行；依赖与运行环境见页面「依赖与运行环境」一节，按说明准备 Python、运行库或模型文件即可。', aEn: 'Packages, demos and model files can be downloaded and run locally. See the “Dependencies & runtime” section for the required Python version, runtimes and models.' },
      { q: '如何联系作者或获取帮助？', qEn: 'How do I contact the author or get help?', a: '可在社区论坛发帖、在仓库提 Issue，或通过联系页留言。', aEn: 'Post in the community forum, open a repository Issue, or leave a message on the contact page.' },
      { q: '许可与商用如何说明？', qEn: 'What about the license and commercial use?', a: '项目许可以仓库 LICENSE 与页面标注为准；如需商用授权或定制开发，请通过联系页与作者确认。', aEn: 'The license follows the repository LICENSE and the label on this page. For commercial licensing or custom development, confirm with the author via the contact page.' }
    ];
    return list.map(function (f) { return { q: isEn() ? f.qEn : f.q, a: isEn() ? f.aEn : f.a }; });
  }
  function helpIssueUrl(p) {
    var repo = safeUrl(p.repo || '');
    if (repo) return repo.replace(/\/+$/, '') + '/issues';
    var gitee = safeUrl(p.gitee || '');
    if (gitee) return gitee.replace(/\/+$/, '') + '/issues';
    return '';
  }
  function channelFromOverride(ov, def) {
    if (def == null) return null;
    if (ov == null) return def;
    if (typeof ov === 'string') {
      return ov === 'hidden' ? null : { url: safeUrl(ov) || def.url, labelZh: def.labelZh, labelEn: def.labelEn, textZh: def.textZh, textEn: def.textEn, external: def.external };
    }
    if (typeof ov === 'object') {
      if (ov.hidden === true) return null;
      var url = def.url;
      if (ov.url != null) url = ov.url === '' ? '' : safeUrl(ov.url);
      return {
        url: url,
        labelZh: ov.label_zh || ov.labelZh || def.labelZh,
        labelEn: ov.label_en || ov.labelEn || def.labelEn,
        textZh: ov.text_zh || ov.textZh || def.textZh,
        textEn: ov.text_en || ov.textEn || def.textEn,
        external: ov.external != null ? !!ov.external : def.external
      };
    }
    return def;
  }
  function channelDefaultLabel(ch) {
    if (ch === 'forum') return L('社区论坛', 'Community forum');
    if (ch === 'contact_owner') return L('联系管理员', 'Contact administrator');
    if (ch === 'qq_group') return L('社区 QQ 群', 'Community QQ group');
    if (/issue/i.test(ch)) return L('仓库 Issues', 'Repository Issues');
    return L('链接', 'Link');
  }
  function channelFromEntry(e) {
    if (!e || typeof e !== 'object') return null;
    var ch = e.channel || '';
    var defLabel = channelDefaultLabel(ch);
    var labelZh = e.label_zh || e.labelZh || e.label || defLabel;
    var labelEn = e.label_en || e.labelEn || e.label || defLabel;
    if (/[一-龥]/.test(labelEn)) labelEn = defLabel;
    var textZh = e.text_zh || e.textZh || e.suggestion || e.text_en || e.textEn || '';
    var textEn = e.text_en || e.textEn || e.suggestion || e.text_zh || e.textZh || '';
    var url = e.url != null ? (e.url === '' ? '' : safeUrl(e.url)) : '';
    return { url: url, labelZh: labelZh, labelEn: labelEn, textZh: textZh, textEn: textEn, external: /issue/i.test(ch) };
  }
  function helpChannels(p) {
    // 优先注册表 / 内容包提供的 help_entry.entries（PS2 内容包结构）
    var he = p.help_entry && typeof p.help_entry === 'object' ? p.help_entry : null;
    if (he && Array.isArray(he.entries) && he.entries.length) {
      return he.entries.map(channelFromEntry).filter(Boolean);
    }
    var h = p.help && typeof p.help === 'object' ? p.help : {};
    var forumDef = {
      url: siteUrl('forum/'),
      labelZh: '社区论坛', labelEn: 'Community forum',
      textZh: '浏览与搜索开放，注册采用邀请码制；可先搜同类问题再发帖。',
      textEn: 'Browse and search are open; registration is by invitation code. Search first, then post.',
      external: false
    };
    var contactDef = {
      url: siteUrl('contact.html'),
      labelZh: '联系管理员', labelEn: 'Contact administrator',
      textZh: '表单留言 咨询；微信 / 电话需在留言里留下联系方式。',
      textEn: 'Leave a message via the form; for WeChat / phone, leave your contact details in the message.',
      external: false
    };
    var qqDef = {
      url: '',
      labelZh: '社区 QQ 群', labelEn: 'Community QQ group',
      textZh: '社区交流群信息见站务公告。',
      textEn: 'Community group details are posted in the announcements board.',
      external: false
    };
    var issueUrl = helpIssueUrl(p);
    var issueDef = null;
    if (issueUrl) {
      var giteeIssue = /gitee\.com/i.test(issueUrl);
      issueDef = {
        url: issueUrl,
        labelZh: giteeIssue ? 'Gitee Issues' : 'GitHub Issues',
        labelEn: giteeIssue ? 'Gitee Issues' : 'GitHub Issues',
        textZh: '在仓库 Issue 区反馈缺陷、建议与使用问题。',
        textEn: 'File bugs, suggestions and usage questions in the repository Issue tracker.',
        external: true
      };
    }
    var issueHidden = h.repoIssue === 'hidden' || h.repoIssue === true;
    var out = [
      channelFromOverride(h.forum, forumDef),
      channelFromOverride(h.contact, contactDef),
      channelFromOverride(h.qq, qqDef),
      issueHidden ? null : channelFromOverride(h.repoIssue, issueDef)
    ];
    return out.filter(Boolean);
  }
  function helpNoteText(p) {
    var h = p.help && typeof p.help === 'object' ? p.help : null;
    if (h && h.text) {
      var t = typeof h.text === 'string' ? { zh: h.text, en: h.text } : h.text;
      var s = isEn() ? (t.text_en || t.en || t.text_zh || t.zh) : (t.text_zh || t.zh || t.text_en || t.en);
      if (s) return String(s);
    }
    var he = p.help_entry && typeof p.help_entry === 'object' ? p.help_entry : null;
    if (he && (he.note || he.note_en)) {
      var n = typeof he.note === 'string' ? { zh: he.note, en: he.note_en || he.note } : (he.note || {});
      var sEn = he.note_en || n.text_en || n.en || '';
      var sZh = typeof he.note === 'string' ? he.note : (n.text_zh || n.zh || sEn);
      var ns = isEn() ? (sEn || sZh) : (sZh || sEn);
      if (ns) return String(ns);
    }
    return L('未在上方找到答案？先查 FAQ，再通过论坛、联系页或仓库 Issue 反馈。', 'Can’t find an answer above? Check the FAQ first, then reach out via the forum, contact page or repository Issues.');
  }
  function renderHelpBlock(p) {
    var rawFaq = Array.isArray(p.faq) ? p.faq : [];
    var faqs = rawFaq.map(normalizeFaq).filter(Boolean);
    if (!faqs.length) faqs = fallbackFaq();
    var channels = helpChannels(p);
    var h = '<section class="project-section help-section" id="need-help">';
    h += '<div class="project-sec-head"><h2>' + esc(L('需要帮助', 'Need help')) + '</h2>';
    h += '<p>' + esc(L('常见问题与求助渠道：先看 FAQ；仍未解决可通过下方入口联系。', 'FAQ and support channels: check the questions first, then reach out through the entries below.')) + '</p></div>';
    h += '<div class="help-faq-list">';
    h += faqs.map(function (f) {
      return '<details class="help-faq-item"><summary>' + esc(f.q) + '</summary>' + (f.a ? '<p>' + esc(f.a) + '</p>' : '') + '</details>';
    }).join('');
    h += '</div>';
    if (channels.length) {
      h += '<div class="help-channel-grid">' + channels.map(function (c) {
        var label = isEn() ? (c.labelEn || c.labelZh) : (c.labelZh || c.labelEn);
        var text = isEn() ? (c.textEn || c.textZh) : (c.textZh || c.textEn);
        var inner = '<b>' + esc(label) + '</b><span>' + esc(text) + '</span>';
        return c.url
          ? '<a class="help-channel" href="' + esc(c.url) + '"' + (c.external ? ' target="_blank" rel="noopener"' : '') + '>' + inner + '</a>'
          : '<div class="help-channel is-plain">' + inner + '</div>';
      }).join('') + '</div>';
    }
    h += '<p class="help-note">' + esc(helpNoteText(p)) + '</p>';
    h += '</section>';
    return h;
  }
  function isPushImage(im) {
    return !!(im && (/push/i.test(String(im.source || '')) || /\/pushed\//i.test(String(im.src || ''))));
  }
  function pushTypeMeta(it) {
    var t = String((it && (it.type || it.source_type || it.kind_group)) || '').toLowerCase();
    if (t === 'update' || t === 'release' || t === 'site') return ['更新', 'Update'];
    if (t === 'image') return ['图片', 'Image'];
    if (t === 'message') return ['推送', 'Push'];
    if (t === 'project') return ['提交', 'Commit'];
    if (t === 'announcement') return ['公告', 'Notice'];
    return ['动态', 'Feed'];
  }
  function pushLinkHref(raw) {
    raw = String(raw || '').trim();
    if (!raw) return '';
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(raw)) {
      try { raw = raw.replace(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i, '/'); } catch (e) {}
    }
    return safeUrl(raw);
  }
  function renderPushHistory(p, feed) {
    var items = (feed && feed.items) || [];
    var total = feed && feed.total != null ? Number(feed.total) || 0 : items.length;
    var allPush = (p.images || []).filter(isPushImage).length;
    var galleryPush = galleryImages(p).filter(isPushImage).length;
    var demoPush = Math.max(0, allPush - galleryPush);
    if (!total && !items.length && !allPush) return '';
    var imgs = [], seen = {};
    items.forEach(function (it) {
      if (!it || !it.image) return;
      var src = siteUrl(safeUrl(it.image));
      if (!src || seen[src]) return;
      seen[src] = 1;
      imgs.push({ src: src, title: isEn() ? (it.title_en || it.title || '') : (it.title || it.title_en || ''), date: it.time || '', detail: pushLinkHref(it.url) });
    });
    var h = '<section class="project-section" id="push-history"><div class="project-sec-head"><h2>' + esc(L('推送历史与推送图片', 'Push history & pushed images')) + (total ? countPill(total) : '') + '</h2><p>' + esc(L('这里汇总本项目相关的全部站内推送、更新与提交记录，按时间倒序排列，并展示随推送附带的图片。项目图片归档中共有 ' + fmtNum(allPush) + ' 张推送图片' + (allPush ? '（' + fmtNum(demoPush) + ' 张随「可运行 Demo」卡片展示、' + fmtNum(galleryPush) + ' 张在「真实截图」中）' : '') + '，点击任意图片可放大查看。', 'Every on-site push, update and commit record for this project, newest first, with the images attached to those pushes. The project archive contains ' + fmtNum(allPush) + ' pushed images' + (allPush ? ' (' + fmtNum(demoPush) + ' on demo cards, ' + fmtNum(galleryPush) + ' under Screenshots)' : '') + '; click any image to zoom.')) + '</p></div>';
    if (imgs.length) {
      h += '<div class="project-push-gallery">' + imgs.map(function (im) {
        var full = absUrl(im.src);
        return '<button type="button" class="project-shot project-push-shot" data-hub-zoom data-full="' + esc(full) + '" data-title="' + esc(im.title || pick(p, 'title')) + '" data-sub="' + esc(formatDate(im.date) || pick(p, 'title')) + '" data-detail="' + esc(im.detail || location.href.split('#')[0]) + '">' +
          '<img src="' + esc(im.src) + '" alt="' + esc(im.title || pick(p, 'title')) + '" loading="lazy" decoding="async"><span>' + esc(L('点击放大', 'Zoom')) + '</span></button>';
      }).join('') + '</div>';
    }
    if (items.length) {
      var PUSH_CAT_LABEL = { tools: ['工具与应用', 'Tools & Applications'], vision: ['图形图像', 'Graphics & Vision'], codec: ['编码', 'Codecs'], media: ['音频多媒体', 'Audio & Media'], voice: ['语音', 'Speech'], language: ['自然语言', 'Natural Language'], agents: ['智能体', 'AI Agents'], data: ['数据与数据科学', 'Data & Data Science'], systems: ['系统与网络', 'Systems & Networking'], dev: ['工程与桌面', 'Engineering & Desktop'], industry: ['工业与行业', 'Industry Solutions'], research: ['科研', 'Research'] };
      function pushCatLabel(c) {
        var m = PUSH_CAT_LABEL[String(c || '').toLowerCase()];
        return m ? L(m[0], m[1]) : String(c || '');
      }
      h += '<div class="project-push-timeline">' + items.map(function (it) {
        var meta = pushTypeMeta(it);
        var title = isEn() ? (it.title_en || it.title || '') : (it.title || it.title_en || '');
        var summary = isEn() ? (it.summary_en || it.summary || '') : (it.summary || it.summary_en || '');
        var href = pushLinkHref(it.url);
        var external = /^https?:\/\//i.test(href);
        var link = href ? '<a class="project-push-link" href="' + esc(external ? href : siteUrl(href)) + '"' + (external ? ' target="_blank" rel="noopener"' : '') + '>' + esc(L('查看来源', 'Source')) + ' →</a>' : '';
        var cats = Array.isArray(it.categories) ? it.categories : [];
        var catHtml = cats.length ? cats.map(function (c) { return '<span class="project-push-cat">' + esc(pushCatLabel(c)) + '</span>'; }).join('') : '';
        return '<article class="project-push-item">' +
          '<div class="project-push-meta"><span class="project-push-kind" data-kind="' + esc(String(it.type || it.source_type || 'feed')) + '">' + esc(L(meta[0], meta[1])) + '</span>' + catHtml + '<time datetime="' + esc(it.time || '') + '">' + esc(formatDate(it.time) || '') + '</time>' + (it.author ? '<span class="project-push-author">' + esc(it.author) + '</span>' : '') + '</div>' +
          '<div class="project-push-main"><h3>' + esc(title) + '</h3>' + (summary ? '<p>' + esc(truncate(summary, 240)) + '</p>' : '') + link + '</div>' +
          '</article>';
      }).join('') + '</div>';
      if (total > items.length) h += '<p class="project-push-more">' + esc(L('以上显示最近 ' + fmtNum(items.length) + ' 条，共 ' + fmtNum(total) + ' 条推送记录。', 'Showing the latest ' + fmtNum(items.length) + ' of ' + fmtNum(total) + ' push records.')) + '</p>';
    } else {
      h += '<div class="project-push-empty">' + esc(L('暂无附带文字的推送记录；推送归档的图片已展示在「真实截图」中。', 'No text push records yet; pushed images are archived under Screenshots.')) + '</div>';
    }
    h += '</section>';
    return h;
  }
  function renderProjectBody(p, related, pushFeed) {
    var title = pick(p, 'title');
    var parts = [];
    var pushTotal = pushFeed && pushFeed.total != null ? Number(pushFeed.total) || 0 : ((pushFeed && pushFeed.items) || []).length;
    var heroExtra = '';
    var all = channelLinks(p);
    var primaryLocal = null;
    [all].concat((p.packages || []).map(function (x) { return x.links || []; }), (p.demos || []).map(function (x) { return x.links || []; })).forEach(function (list) {
      if (primaryLocal) return;
      (list || []).forEach(function (l) { if (!primaryLocal && l && l.kind === 'local' && safeUrl(l.url)) primaryLocal = l; });
    });
    if (primaryLocal) {
      heroExtra += '<a class="project-btn primary" href="' + esc(siteUrl(primaryLocal.url)) + '" download>' + esc(L('本站下载', 'Local download')) + ' ↓</a>';
    }
    if (p.repo) heroExtra += '<a class="project-btn" href="' + esc(safeUrl(p.repo)) + '" target="_blank" rel="noopener">GitHub</a>';
    if (p.gitee) heroExtra += '<a class="project-btn" href="' + esc(safeUrl(p.gitee)) + '" target="_blank" rel="noopener">Gitee</a>';
    if (p.online_demo && safeUrl(p.online_demo)) heroExtra += '<a class="project-btn ghost" href="' + esc(siteUrl(p.online_demo)) + '">' + esc(L('在线能力页', 'Capability page')) + '</a>';
    heroExtra += '<button type="button" class="project-btn ghost" data-hub-copy="' + esc(location.href.split('#')[0]) + '">' + esc(L('复制链接', 'Copy link')) + '</button>';
    var actionsEl = qs('[data-proj-actions]');
    if (actionsEl) actionsEl.innerHTML = heroExtra;
    var st = p.stats || {};
    var pkgN = (p.packages || []).length;
    var demoN = (p.demos || []).length;
    var depN = (p.dependencies || []).length;
    var imgN = (p.images || []).length;
    var galleryN = galleryImages(p).length;
    var navItems = [];
    if (all.length) navItems.push(['downloads', L('下载渠道', 'Downloads'), all.length]);
    if (pkgN) navItems.push(['packages', L('项目包', 'Packages'), pkgN]);
    if (demoN) navItems.push(['demos', L('可运行 Demo', 'Demos'), demoN]);
    if (depN) navItems.push(['dependencies', L('依赖环境', 'Dependencies'), depN]);
    if (galleryN) navItems.push(['screenshots', L('真实截图', 'Screenshots'), galleryN]);
    if (pushTotal) navItems.push(['push-history', L('推送历史', 'Push history'), pushTotal]);
    if (related && related.length) navItems.push(['related', L('同类项目', 'Related'), related.length]);
    navItems.push(['need-help', L('需要帮助', 'Need help'), 0]);

    var statsHtml = '<div class="project-overview-strip"><div class="hub-stats project-stats">' +
      '<div class="hub-stat"><b>' + fmtNum(pkgN) + '</b><span>' + esc(L('项目包 / 成品包', 'Packages')) + '</span></div>' +
      '<div class="hub-stat"><b>' + fmtNum(demoN) + '</b><span>' + esc(L('可运行 Demo', 'Runnable demos')) + '</span></div>' +
      '<div class="hub-stat"><b>' + fmtNum(depN) + '</b><span>' + esc(L('依赖项', 'Dependencies')) + '</span></div>' +
      '<div class="hub-stat"><b>' + fmtNum(imgN) + '</b><span>' + esc(L('真实截图', 'Screenshots')) + '</span></div>' +
      '</div></div>';
    var navHtml = '<nav class="project-anchor-nav" aria-label="' + esc(L('项目内容导航', 'Project sections')) + '">' +
      navItems.map(function (it) {
        return '<a class="project-anchor-link" href="#' + it[0] + '">' + esc(it[1]) + (it[2] ? ' <i>' + fmtNum(it[2]) + '</i>' : '') + '</a>';
      }).join('') +
      '<button type="button" class="project-anchor-top" data-project-top>' + esc(L('回到顶部 ↑', 'Back to top ↑')) + '</button></nav>';
    var noteBits = [];
    if (demoN) noteBits.push(fmtNum(demoN) + ' ' + L('个可运行 Demo', 'runnable demos'));
    if (imgN) noteBits.push(fmtNum(imgN) + ' ' + L('张真实截图', 'real screenshots'));
    var overviewNote = noteBits.length
      ? L('本页按「项目概览 → 下载渠道 → 项目包 → 可运行 Demo → 依赖环境 → 真实截图 → 推送历史 → 同类项目 → 需要帮助」整理。当前包含 ' + noteBits.join('、') + (pushTotal ? '、' + fmtNum(pushTotal) + ' 条推送记录' : '') + '，全部展示、不截断；可用页内目录直达关注的部分。', 'This page is organized as Overview → Downloads → Packages → Demos → Dependencies → Screenshots → Push history → Related → Need help. It contains ' + noteBits.join(', ') + (pushTotal ? ', ' + fmtNum(pushTotal) + ' push records' : '') + ', all shown in full. Use the section links to jump ahead.')
      : L('本页按「项目概览 → 下载渠道 → 项目包 → 依赖环境 → 真实截图 → 推送历史 → 同类项目 → 需要帮助」整理，可用页内目录直达关注的部分。', 'This page is organized as Overview → Downloads → Packages → Dependencies → Screenshots → Push history → Related → Need help. Use the section links to jump ahead.');
    parts.push('<section class="project-section project-overview" id="project-overview"><div class="project-sec-head"><h2>' + esc(L('项目概览', 'Overview')) + '</h2><p>' + esc(overviewNote) + '</p></div>' + statsHtml + navHtml + '</section>');
    parts.push(renderChannelCards(p));
    parts.push(renderPackages(p));
    parts.push(renderDemos(p));
    parts.push(renderDependencies(p));
    parts.push(renderGallery(p));
    parts.push(renderPushHistory(p, pushFeed));
    parts.push(renderRelated(related));
    parts.push(renderHelpBlock(p));
    if (!pkgN && !demoN && !depN) {
      parts.push('<div class="hub-panel project-empty-note"><p>' + esc(L('这个项目已自动分类入库；当前还没有单独上传的包、Demo 或依赖清单，可先通过上方渠道访问仓库或能力页。', 'This project is classified and indexed. No separately uploaded packages, demos or dependency list yet — use the channels above to visit the repository or capability page.')) + '</p></div>');
    }
    return parts.join('');
  }
  function layoutProjectMasonry(list) {
    if (!list || !list.classList.contains('is-dense')) return;
    var allCards = qsa('[data-demo-card]', list);
    var cards = allCards.filter(function (c) { return !c.hidden; });
    allCards.forEach(function (c) { if (c.hidden) c.style.gridRowEnd = ''; });
    if (!cards.length) { list.classList.remove('is-masonry'); return; }
    if (list.classList.contains('is-masonry')) {
      list.classList.remove('is-masonry');
      cards.forEach(function (c) { c.style.gridRowEnd = ''; });
    }
    var spans = cards.map(function (c) {
      return Math.max(1, Math.ceil((c.getBoundingClientRect().height + 12) / 4));
    });
    list.classList.add('is-masonry');
    cards.forEach(function (c, i) { c.style.gridRowEnd = 'span ' + spans[i]; });
  }
  function bindProjectTools(root) {
    var input = qs('[data-demo-filter]', root);
    var list = qs('[data-demo-list]', root);
    if (list && list.classList.contains('is-dense')) {
      layoutProjectMasonry(list);
      var rzTimer = null;
      var relayout = function (delay) {
        clearTimeout(rzTimer);
        rzTimer = setTimeout(function () { layoutProjectMasonry(list); }, delay);
      };
      window.addEventListener('resize', function () { relayout(120); });
      if (window.ResizeObserver) {
        var lastW = list.clientWidth;
        var ro = new ResizeObserver(function () {
          if (Math.abs(list.clientWidth - lastW) < 1) return;
          lastW = list.clientWidth;
          relayout(60);
        });
        ro.observe(list);
      }
    }
    if (input && list) {
      var cards = qsa('[data-demo-card]', list);
      var shown = qs('[data-demo-shown]', root);
      var empty = qs('[data-demo-empty]', root);
      var timer = null;
      input.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var q = String(input.value || '').trim().toLowerCase();
          var n = 0;
          cards.forEach(function (c) {
            var hit = !q || (c.getAttribute('data-demo-search') || '').indexOf(q) >= 0;
            c.hidden = !hit;
            if (hit) n++;
          });
          if (shown) shown.textContent = (isEn() ? 'Showing ' : '显示 ') + fmtNum(n) + ' / ' + fmtNum(cards.length);
          if (empty) empty.hidden = n > 0;
          layoutProjectMasonry(list);
        }, 80);
      });
      input.addEventListener('search', function () {
        if (!String(input.value || '').trim()) input.dispatchEvent(new Event('input'));
      });
    }
    qsa('[data-project-top]', root).forEach(function (b) {
      b.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
  }
  function initProject() {
    var page = qs('[data-hub-page="project"]');
    if (!page) return;
    var root = qs('[data-project-root]', page);
    var sp = new URLSearchParams(location.search);
    var id = sp.get('id') || sp.get('slug') || '';
    if (!id) {
      root.innerHTML = renderState(L('缺少项目 ID', 'Missing project id'), L('请从首页或搜索页进入项目。', 'Open a project from the home page or search.'), '<div style="margin-top:14px"><a class="hub-retry" href="' + esc(siteUrl('search.html?kind=project')) + '">' + esc(L('浏览开源项目', 'Browse projects')) + ' →</a></div>');
      return;
    }
    root.innerHTML = renderState(L('正在加载项目资产…', 'Loading project assets…'), L('正在读取项目包、Demo、依赖与截图。', 'Reading packages, demos, dependencies and screenshots.'));
    api('/api/discover/project', { id: id }).then(function (res) {
      if (!res || !res.ok || !res.project) {
        root.innerHTML = renderState(L('没有找到这个项目', 'Project not found'), L('它可能还没有入库，或者链接已经失效。', 'It may not be indexed yet or the link is stale.'), '<div style="margin-top:14px"><a class="hub-retry" href="' + esc(siteUrl('search.html?kind=project')) + '">' + esc(L('去找其他项目', 'Find other projects')) + ' →</a></div>');
        return;
      }
      var p = res.project;
      var catInfo = res.catalog || {};
      var title = pick(p, 'title');
      var summary = pick(p, 'summary');
      document.title = title + ' · 星栈开发平台';
      var elT = qs('[data-proj-title]'); if (elT) elT.textContent = title;
      var elS = qs('[data-proj-summary]'); if (elS) elS.textContent = summary || L('开源项目资产档案：包、Demo、依赖与真实截图。', 'Open-source project asset record: packages, demos, dependencies and real screenshots.');
      var crumbEl = qs('[data-proj-breadcrumb]', page);
      if (crumbEl) {
        var dId = catInfo.domain || '';
        var bId = catInfo.branch || '';
        var dLabel = isEn() ? (catInfo.domain_name_en || catInfo.domain_name || p.l1_name_en || p.l1_name || dId) : (catInfo.domain_name || p.l1_name || dId);
        var bLabel = isEn() ? (catInfo.branch_name_en || catInfo.branch_name || p.l2_name_en || p.l2_name || bId) : (catInfo.branch_name || p.l2_name || bId);
        var ch = '<a href="' + esc(siteUrl('index.html')) + '">' + esc(L('首页', 'Home')) + '</a><i aria-hidden="true">/</i>';
        ch += '<a href="' + esc(siteUrl('topics.html')) + '">' + esc(L('开源项目目录', 'Project directory')) + '</a>';
        if (dId) ch += '<i aria-hidden="true">/</i><a href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(dId))) + '">' + esc(dLabel) + '</a>';
        if (dId && bId) ch += '<i aria-hidden="true">/</i><a href="' + esc(siteUrl('topics.html?domain=' + encodeURIComponent(dId) + '&branch=' + encodeURIComponent(bId))) + '">' + esc(bLabel) + '</a>';
        ch += '<i aria-hidden="true">/</i><span aria-current="page">' + esc(title) + '</span>';
        crumbEl.innerHTML = ch;
      }
      var ey = qs('[data-proj-path]');
      if (ey) {
        var segs = ['l1', 'l2', 'l3'].map(function (k) {
          var v = p[k];
          return v ? (isEn() ? (p[k + '_name_en'] || p[k + '_name'] || v) : (p[k + '_name'] || v)) : '';
        }).filter(Boolean);
        ey.textContent = segs.length ? (segs.join(' · ') + ' · ' + pick(p, 'product')) : L('项目资产档案', 'Project asset record');
      }
      var repoName = String(p.repo || p.gitee || '').split('/').pop().replace(/\.git$/i, '');
      var tokRaw = [catInfo.key, catInfo.slug, p.slug, p.id, repoName];
      var tokens = [];
      tokRaw.forEach(function (v) {
        v = String(v || '').trim().toLowerCase();
        if (v && tokens.indexOf(v) < 0) tokens.push(v);
      });
      var feedReq = tokens.length
        ? safe(api('/api/discover/feed', { project: tokens.join(','), limit: 200, dedupe: 0, sort: 'time' }))
        : Promise.resolve(null);
      return feedReq.then(function (pushFeed) {
        root.innerHTML = renderProjectBody(p, res.related || [], pushFeed);
        bindProjectTools(root);
        if (location.hash && /^#demo-|^#push-history/.test(location.hash)) {
          var target = document.getElementById(location.hash.slice(1));
          if (target) setTimeout(function () { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 160);
        }
      });
    }).catch(function (err) {
      root.innerHTML = renderState(L('项目加载失败', 'Failed to load project'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" onclick="location.reload()">' + esc(L('重新加载', 'Reload')) + '</button></div>');
    });
  }

  /* ====================================================================== KNOWLEDGE PROFILE */
  function initProfile() {
    var page = qs('[data-hub-page="profile"]');
    if (!page) return;
    var root = qs('[data-profile-root]', page);
    var picks = qs('[data-profile-picks]', page);
    if (!root) return;
    var current = getProfile();
    function renderPicks() {
      if (!picks) return;
      picks.innerHTML = PROFILE_ORDER.map(function (id) {
        var m = (PERSONAS[id] || PERSONAS.explorer)[isEn() ? 'en' : 'zh'];
        return '<button type="button" class="filter-chip' + (id === current ? ' active' : '') + '" data-profile-pick="' + esc(id) + '" aria-pressed="' + (id === current ? 'true' : 'false') + '">' + esc(m.short) + '</button>';
      }).join('');
    }
    function load(id) {
      current = PERSONAS[id] ? id : 'explorer';
      renderPicks();
      root.innerHTML = renderState(L('正在读取知识画像…', 'Loading knowledge profile…'), L('正在按当前画像重算推荐与内容分布。', 'Recomputing recommendations and distribution for this profile.'));
      Promise.all([
        safe(api('/api/discover/status')),
        safe(api('/api/discover/taxonomy')),
        safe(api('/api/discover/recommend', { profile: current, limit: 12 }))
      ]).then(function (rs) {
        var status = rs[0] || {}, tax = rs[1] || {}, rec = rs[2] || {};
        var m = personaMeta(current);
        var items = rec.items || [];
        var l1 = tax.l1 || [];
        var l1Names = {}, l1Counts = {}, kindCounts = {};
        l1.forEach(function (a) { l1Names[a.id] = isEn() ? (a.name_en || a.name_zh) : a.name_zh; });
        items.forEach(function (it) {
          var key = it.l1 || 'other';
          l1Counts[key] = (l1Counts[key] || 0) + 1;
          kindCounts[it.kind || 'other'] = (kindCounts[it.kind || 'other'] || 0) + 1;
        });
        var total = items.length || 1;
        var dist = l1.map(function (a) {
          var c = l1Counts[a.id] || 0;
          return { id: a.id, name: isEn() ? (a.name_en || a.name_zh) : a.name_zh, count: c, pct: Math.round(c / total * 100) };
        }).filter(function (x) { return x.count > 0; }).sort(function (a, b) { return b.count - a.count; });
        var counts = tax.counts || {};
        var kindsOrder = ['project', 'demo', 'capability', 'solution', 'image', 'update', 'live', 'forum'];
        var h = '';
        h += '<div class="profile-layout">';
        h += '<aside class="hub-panel profile-card">' +
          '<div class="hub-guide-kicker">' + esc(L('当前知识画像', 'CURRENT KNOWLEDGE PROFILE')) + '<span class="hub-profile-pill">' + esc(m.short) + '</span></div>' +
          '<h2>' + esc(m.name) + '</h2>' +
          '<p class="profile-who">' + esc(L('画像描述：', 'Who: ')) + esc(m.who) + '</p>' +
          '<p class="profile-focus">' + esc(L('关注方向：', 'Focus: ')) + esc(m.focus) + '</p>' +
          '<div class="profile-reasons"><h3>' + esc(L('推荐依据', 'How ranking works')) + '</h3><ul>' +
          '<li>' + esc(L('匿名浏览行为与内容域偏好（不采集真实身份）', 'Anonymous browsing behaviour and domain interest (no real identity collected)')) + '</li>' +
          '<li>' + esc(L('当前选择的画像权重，仅在浏览器本地保存', 'Selected profile weights, stored only in your browser')) + '</li>' +
          '<li>' + esc(L('内容本身的重要性、主题匹配、截图/项目资产完整度', 'Item importance, topic match, and screenshot/asset completeness')) + '</li>' +
          '<li>' + esc(L('每次查询实时从内容图谱计算，新增推送会立即参与推荐', 'Computed live from the content graph on every request — new pushes participate immediately')) + '</li>' +
          '</ul></div>' +
          '<div class="profile-card-stats"><div><b>' + fmtNum(counts.items || 0) + '</b><span>' + esc(L('内容节点', 'Content nodes')) + '</span></div><div><b>' + fmtNum(l1.length) + '</b><span>' + esc(L('一级内容域', 'Domains')) + '</span></div><div><b>' + fmtNum(counts.l3 || 0) + '</b><span>' + esc(L('三级主题叶', 'Leaf topics')) + '</span></div><div><b>' + fmtNum((status.stats || {}).projects || 0) + '</b><span>' + esc(L('项目档案', 'Projects')) + '</span></div></div>' +
          '<div class="profile-actions"><a class="hub-more" href="' + esc(siteUrl('search.html')) + '">' + esc(L('用全站搜索继续探索 →', 'Continue with full-site search →')) + '</a></div>' +
          '</aside>';
        h += '<div class="profile-main">';
        h += '<div class="hub-panel profile-dist"><div class="hub-block-head"><div><h2>' + esc(L('该画像下的推荐内容分布', 'Recommended mix for this profile')) + '</h2><p>' + esc(L('下面是本次从 ' + fmtNum(rec.total_candidates || 0) + ' 条候选内容中选出的 ' + items.length + ' 条内容的领域与类型分布。', 'Domain and type mix of the ' + items.length + ' picks from ' + (rec.total_candidates || 0) + ' candidates.')) + '</p></div></div>';
        if (dist.length) {
          h += '<div class="profile-bars">' + dist.map(function (d) {
            return '<div class="profile-bar-row"><span>' + esc(d.name) + '</span><div class="profile-bar"><i style="width:' + Math.max(4, d.pct) + '%"></i></div><b>' + fmtNum(d.count) + '</b></div>';
          }).join('') + '</div>';
        }
        var kindChips = kindsOrder.filter(function (k) { return kindCounts[k] || counts.by_kind && counts.by_kind[k]; }).map(function (k) {
          return '<span class="profile-kind-chip">' + esc(Z.kindLabel(k)) + ' <b>' + fmtNum((counts.by_kind && counts.by_kind[k]) || 0) + '</b></span>';
        }).join('');
        if (kindChips) h += '<div class="profile-kind-row"><span>' + esc(L('全站内容类型', 'Site content kinds')) + '</span>' + kindChips + '</div>';
        h += '</div>';
        h += '<div class="hub-block-head" style="margin-top:22px"><div><h2>' + esc(L('按此画像推荐的内容', 'Picked for this profile')) + '</h2><p>' + esc(L('点击图片可放大；点击卡片查看项目或进入详情。', 'Click an image to zoom; open a card for details.')) + '</p></div></div>';
        h += items.length ? renderCardGrid(items) : renderState(L('暂无推荐', 'No recommendations yet'), '');
        h += '</div></div>';
        root.innerHTML = h;
      }).catch(function (err) {
        root.innerHTML = renderState(L('知识画像加载失败', 'Failed to load profile'), String(err && err.message || err));
      });
    }
    if (picks) {
      picks.addEventListener('click', function (ev) {
        var b = ev.target.closest && ev.target.closest('[data-profile-pick]');
        if (!b) return;
        var id = b.getAttribute('data-profile-pick');
        try { localStorage.setItem(PROFILE_KEY, id); } catch (e) {}
        try {
          fetch('/api/visitor/persona', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ persona: id }) }).catch(function () {});
          window.dispatchEvent(new CustomEvent('zprofile:changed', { detail: { persona: id } }));
        } catch (e) {}
        load(id);
        if (Z.toast) Z.toast(L('已切换知识画像：', 'Profile switched: ') + personaMeta(id).name);
      });
    }
    load(current);
  }

  /* ====================================================================== CATALOG PAGE (topics.html) */
  function initCatalog() {
    var page = qs('[data-hub-page="catalog"]');
    if (!page) return;
    var root = qs('[data-catalog-root]', page);
    if (!root) return;
    var qp;
    try { qp = new URLSearchParams(location.search || ''); } catch (e) { qp = { get: function () { return ''; } }; }
    var domain = qp.get('domain') || qp.get('l1') || '';
    var branch = qp.get('branch') || qp.get('l2') || '';
    var q = qp.get('q') || '';
    var render = function (cat) {
      var valid = (cat.domains || []).some(function (d) { return d.id === domain; });
      if (domain && !valid) domain = '';
      var crumb = qs('[data-catalog-breadcrumb]', page);
      if (crumb) {
        var domObj = null, brObj = null;
        (cat.domains || []).forEach(function (d) {
          if (d.id === domain) {
            domObj = d;
            (d.branches || []).forEach(function (b) { if (b.id === branch) brObj = b; });
          }
        });
        if (!domObj && !domain) { branch = ''; }
        if (domObj && !brObj) branch = '';
        var dName = domObj ? (isEn() ? (domObj.name_en || domObj.name) : domObj.name) : '';
        var bName = brObj ? (isEn() ? (brObj.name_en || brObj.name) : brObj.name) : '';
        var ch = '<a href="' + esc(siteUrl('index.html')) + '">' + esc(L('首页', 'Home')) + '</a><i aria-hidden="true">/</i>';
        ch += '<a href="' + esc(siteUrl('topics.html')) + '">' + esc(L('开源项目目录', 'Project directory')) + '</a>';
        if (domObj) {
          var dUrl = siteUrl('topics.html?domain=' + encodeURIComponent(domObj.id));
          ch += '<i aria-hidden="true">/</i>' + (brObj ? '<a href="' + esc(dUrl) + '">' + esc(dName) + '</a>' : '<span aria-current="page">' + esc(dName) + '</span>');
        }
        if (brObj) ch += '<i aria-hidden="true">/</i><span aria-current="page">' + esc(bName) + '</span>';
        crumb.innerHTML = ch;
      }
      var meta = qs('[data-catalog-meta]', page);
      if (meta) {
        var c = cat.counts || {};
        meta.innerHTML =
          '<span class="meta-pill"><b>' + fmtNum(c.domains || 0) + '</b> ' + esc(L('大领域', 'domains')) + '</span>' +
          '<span class="meta-pill"><b>' + fmtNum(c.branches || 0) + '</b> ' + esc(L('分支', 'branches')) + '</span>' +
          '<span class="meta-pill"><b>' + fmtNum(c.projects || 0) + '</b> ' + esc(L('开源项目', 'projects')) + '</span>' +
          '<span class="meta-pill">' + esc(L('一个项目可属多个分类', 'Multi-category projects')) + '</span>';
      }
      root.innerHTML = renderCatalog(cat, { mode: 'topics', domain: domain, branch: branch, q: q });
      bindCatalogFilter(root);
      if (branch && domain) {
        window.setTimeout(function () {
          var el = document.getElementById('branch-' + domain + '-' + branch);
          if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 160);
      }
    };
    api('/api/discover/catalog').then(render).catch(function () {
      fetch(siteUrl('assets/project-catalog.json'), { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(render).catch(function (err) {
        root.innerHTML = renderState(L('项目目录加载失败', 'Failed to load project catalog'), String(err && err.message || err), '<div style="margin-top:14px"><button class="hub-retry" onclick="location.reload()">' + esc(L('重新加载', 'Reload')) + '</button></div>');
      });
    });
  }

  /* 固定页头 + 吸顶公告条都会占用顶部空间：动态计算目录跳转条与锚点滚动留白 */
  function syncCatalogOffsets() {
    var hdr = qs('.site-header');
    var ann = qs('.zann-bar');
    var h = hdr && hdr.offsetHeight ? hdr.offsetHeight : 74;
    var a = ann && ann.offsetHeight ? ann.offsetHeight : 0;
    var rootEl = document.documentElement;
    rootEl.style.setProperty('--pcat-sticky-top', Math.round(h + a) + 'px');
    rootEl.style.setProperty('--pcat-scroll-margin', Math.round(h + a + 14) + 'px');
  }

  function boot() {
    syncCatalogOffsets();
    window.setTimeout(syncCatalogOffsets, 350);
    window.setTimeout(syncCatalogOffsets, 1200);
    window.addEventListener('resize', syncCatalogOffsets);
    if (window.MutationObserver) {
      new MutationObserver(syncCatalogOffsets).observe(document.body, { childList: true, subtree: false });
    }
    initHome();
    initCatalog();
    initProject();
    initProfile();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
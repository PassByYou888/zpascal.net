'use strict';

/*
 * S5 动态流聚合候选模块（纯函数，零外部依赖）
 *
 * 生产落点（仅 MainAgent 合并时执行，本模块只读引用、不改生产）：
 *  - live.json 聚合：合入 zforum/lib/sitedata.js，getLive() 额外输出 feed
 *  - discover/feed 同日聚合：合入 zforum/lib/content-hub.js，getFeed() 增加 group_same_day 选项
 *
 * 本文件同时被自测脚本 test_aggregator.js 直接引用，可在 Node 下独立运行。
 * 字段契约见 ROUND3_S5_feed_cta_report.md「聚合字段契约」一节。
 */

// 归一化仓库标识：统一成 owner/repo（小写，去 .git、去 scheme/host）。
// 兼容快照里同时存在的三种写法：
//   PassByYou888/LCL-UI-Lab
//   https://github.com/PassByYou888/LCL-UI-Lab
//   https://github.com/PassByYou888/Z-AgentHub.git
function normalizeRepo(repo) {
  if (repo == null) return '';
  let s = String(repo).trim();
  if (!s) return '';
  let m = s.match(/^([^/]+)\/([^/]+)$/);
  if (m) {
    return (m[1].toLowerCase() + '/' + m[2].toLowerCase().replace(/\.git$/i, ''));
  }
  try {
    const u = new URL(s);
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0].toLowerCase() + '/' + parts[1].toLowerCase().replace(/\.git$/i, ''));
    }
  } catch (e) { /* 非 URL，走下面兜底 */ }
  return s.toLowerCase().replace(/\.git$/i, '');
}

// 北京自然日（UTC+8）：YYYY-MM-DD。聚合键按北京自然日，避免 UTC 零点跨天把同一白天的动态拆开。
function beijingDay(iso) {
  if (!iso) return '';
  const t = new Date(iso);
  if (isNaN(t.getTime())) return '';
  return new Date(t.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function epoch(v) {
  const t = new Date(v);
  return isNaN(t.getTime()) ? 0 : t.getTime();
}

// 通用聚合核心：把条目按 key 分组。
// entryFields 描述输入条目字段：{ id, time, title, titleEn, link, image, type, tag, tagEn, repo }
function aggregateEntries(entries, entryFields, opts) {
  opts = opts || {};
  const f = entryFields || {};
  const get = (obj, key, fallback) => {
    const fn = f[key];
    if (typeof fn === 'function') return fn(obj);
    return obj[key] != null ? obj[key] : (fallback == null ? '' : fallback);
  };
  const list = Array.isArray(entries) ? entries : [];
  const groups = new Map();

  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const rawRepo = get(it, 'repo', '');
    const repo = normalizeRepo(rawRepo);
    const day = beijingDay(get(it, 'time', ''));
    const id = get(it, 'id', '');
    // 无 repo 的站点公告/消息不互相合并，每条独立成组
    const key = repo ? (repo + '|' + day) : ('announce|' + id);
    let g = groups.get(key);
    if (!g) {
      g = {
        key: key,
        repo: repo,
        repo_raw: rawRepo,
        day: day,
        count: 0,
        latest_id: '',
        latest_title: '',
        latest_title_en: '',
        latest_summary: '',
        latest_time: '',
        latest_type: '',
        link: '',
        image: '',
        tag: '',
        tag_en: '',
        categories: [],
        type_count: {},
        members: [],
        first_time: get(it, 'time', '')
      };
      groups.set(key, g);
    }
    g.count += 1;
    g.members.push(id);
    const cats = get(it, 'categories', []);
    if (Array.isArray(cats)) {
      for (const c of cats) {
        const s = String(c == null ? '' : c).trim();
        if (s && g.categories.indexOf(s) === -1 && g.categories.length < 12) g.categories.push(s);
      }
    }

    const t = epoch(get(it, 'time', ''));
    const latestTitle = get(it, 'title', '');
    const latestSummary = get(it, 'summary', '');
    const latestLink = get(it, 'link', '');
    const latestImage = get(it, 'image', '');
    const latestType = get(it, 'type', 'message');
    const latestTag = get(it, 'tag', '');
    const latestTagEn = get(it, 'tagEn', '');

    // 代表条目 = 组内最新一条；时间相同按后写入者兜底。
    if (!g.latest_time || t >= epoch(g.latest_time)) {
      g.latest_id = id || g.latest_id;
      g.latest_title = latestTitle || g.latest_title;
      g.latest_title_en = get(it, 'titleEn', '') || g.latest_title_en;
      g.latest_summary = latestSummary || g.latest_summary;
      g.latest_time = get(it, 'time', '') || g.latest_time;
      g.latest_type = latestType;
      g.link = latestLink || g.link;
      g.image = latestImage || g.image;
      g.tag = latestTag || g.tag;
      g.tag_en = latestTagEn || g.tag_en;
    } else {
      // 代表图/链接兜底：最新条没有时，用组内其他成员已有值，不丢可点击入口
      if (!g.image && latestImage) g.image = latestImage;
      if (!g.link && latestLink) g.link = latestLink;
    }
    g.type_count[latestType] = (g.type_count[latestType] || 0) + 1;
  }

  const out = Array.from(groups.values());
  out.sort((a, b) => epoch(b.latest_time) - epoch(a.latest_time) || a.key.localeCompare(b.key));
  return out;
}

// live.json 条目聚合（/api/site/live.json 的 feed 字段）。
// 输入条目字段：id,type,time,title,title_en,text,summary,link,repo,image,tag,tag_en
function aggregateLiveFeed(items) {
  return aggregateEntries(items, {
    id: function (x) { return x.id || ''; },
    time: function (x) { return x.time || ''; },
    title: function (x) { return x.title || x.summary || x.text || ''; },
    titleEn: function (x) { return x.title_en || ''; },
    summary: function (x) { return x.summary || x.text || ''; },
    link: function (x) { return x.link || ''; },
    image: function (x) { return x.image || ''; },
    type: function (x) { return x.type || 'message'; },
    tag: function (x) { return x.tag || ''; },
    tagEn: function (x) { return x.tag_en || ''; },
    categories: function (x) { return Array.isArray(x.categories) ? x.categories : []; },
    // 与 content-hub.js entryFromLive 一致的兜底：repo 为空时，链接若是 GitHub/Gitee 仓库地址则反推
    repo: function (x) { return x.repo || (/github\.com|gitee\.com/i.test(x.link || '') ? x.link : ''); }
  });
}

// 归档事件聚合（/api/discover/feed 的 group_same_day 模式）。
// 归档事件字段：id,time,title,title_en,url,image,repo,type
function aggregateArchiveFeed(events) {
  return aggregateEntries(events, {
    id: function (x) { return x.id || ''; },
    time: function (x) { return x.time || ''; },
    title: function (x) { return x.title || ''; },
    titleEn: function (x) { return x.title_en || ''; },
    summary: function (x) { return x.summary || ''; },
    link: function (x) { return x.url || ''; },
    image: function (x) { return x.image || ''; },
    type: function (x) { return x.type || ''; },
    tag: function (x) { return x.tag || ''; },
    tagEn: function (x) { return x.tag_en || ''; },
    categories: function (x) { return Array.isArray(x.categories) ? x.categories : []; },
    repo: function (x) { return x.repo || ''; }
  });
}

module.exports = {
  normalizeRepo: normalizeRepo,
  beijingDay: beijingDay,
  aggregateLiveFeed: aggregateLiveFeed,
  aggregateArchiveFeed: aggregateArchiveFeed
};

'use strict';

/**
 * project-catalog.js — Z 系开源项目分类目录（v2）
 *
 * 数据口径：领域(domain) → 分支(branch) → 具体项目（项目卡片里带 Demo / 应用 / 截图 / 下载入口）
 * 设计要点：
 *  1. 以 content-registry.json 为实时项目源，按 GitHub 仓库归一化去重（同一仓库的多个能力页/模块页合并为一个项目）；
 *  2. 分类归属来自 project-taxonomy.v2.json 的人工规则；新入库且尚未人工命名的项目用关键词自动归类，
 *     并标记 needs_review=true，保证网站能自动跟上新项目，同时运营可以继续补规则；
 *  3. 支持一个项目/工具同时归入多个分支（例如 zCaption 同时归入“视觉理解”和“自然语言/多模态描述”）；
 *  4. 由 /api/discover/catalog 实时读取（按 registry / live / taxonomy mtime 缓存），不需要重启即可更新。
 */

const fs = require('fs');
const path = require('path');

function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return def; }
}
function mtime(file) {
  try { return fs.statSync(file).mtimeMs; } catch (e) { return 0; }
}
function normText(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim();
}
function repoBasename(repo) {
  let s = String(repo || '').trim();
  if (!s) return '';
  s = s.replace(/\.git$/i, '').replace(/\/+$/g, '');
  const m = s.match(/([^/:]+)$/);
  return m ? m[1].toLowerCase() : s.toLowerCase();
}
function repoKey(project) {
  const r = repoBasename(project && project.repo);
  if (r) return r;
  const g = repoBasename(project && project.gitee);
  if (g) return g;
  return String((project && (project.slug || project.id)) || '').toLowerCase();
}
function trimText(s, n) {
  const x = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return x.length > n ? x.slice(0, n - 1).trimEnd() + '…' : x;
}
function uniqBy(arr, keyFn) {
  const seen = new Set();
  const out = [];
  for (const x of (arr || [])) {
    if (!x) continue;
    const k = keyFn(x);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(x);
  }
  return out;
}
function normUrl(u) {
  return String(u || '').trim().replace(/\/+$/g, '').toLowerCase();
}

/**
 * 在 catalog 构建结果中按 key / slug / alias（忽略大小写）解析 canonical 项目。
 * 未命中返回 null。供 /api/discover/project 旧 slug 别名解析使用。
 */
function resolveCatalogProject(cat, key) {
  if (!cat || key == null) return null;
  const k = String(key).trim().toLowerCase();
  if (!k) return null;
  for (const p of (cat.projects || [])) {
    if (String(p.key).toLowerCase() === k || String(p.slug).toLowerCase() === k) return p;
    if ((p.aliases || []).some((a) => String(a).toLowerCase() === k)) return p;
  }
  return null;
}

/**
 * 由 catalog 构建别名映射：lowercased 旧 slug / key -> canonical slug；并附分组清单。
 * groups 用于报告与巡检；aliases 可直接接入服务端路由做旧链接解析。
 */
function buildAliasMap(cat) {
  const aliases = {};
  const groups = [];
  for (const p of (cat.projects || [])) {
    const canon = String(p.slug || p.key || '').toLowerCase();
    const keys = [p.key, p.slug].concat(p.aliases || []).filter(Boolean);
    const seen = new Set();
    for (const a of keys) {
      const la = String(a).toLowerCase();
      if (!la || seen.has(la)) continue;
      seen.add(la);
      aliases[la] = canon;
    }
    groups.push({
      key: p.key,
      canonical: p.slug,
      aliases: (p.aliases || []).slice(),
      has_page: !!p.has_page,
      source: p.source || '',
      repo: p.repo || '',
      gitee: p.gitee || ''
    });
  }
  return { aliases, groups, canonical_count: groups.length };
}

class ProjectCatalog {
  constructor(opts) {
    const o = opts || {};
    this.dataDir = o.dataDir || path.resolve(__dirname, '..', 'data', 'site-data');
    this.webRoot = o.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.taxFile = o.taxFile || path.join(__dirname, 'project-taxonomy.v2.json');
    this.registryFile = path.join(this.dataDir, 'content-registry.json');
    this.liveFile = path.join(this.dataDir, 'projects.json');
    this._cache = null;
    this._cacheKey = '';
  }

  _key() {
    return [mtime(this.taxFile), mtime(this.registryFile), mtime(this.liveFile)].join('|');
  }

  /** 解析旧 slug / key / 别名到 catalog canonical 项目（包装 resolveCatalogProject） */
  resolve(key) {
    return resolveCatalogProject(this.build(), key);
  }

  taxonomy() {
    return readJson(this.taxFile, { version: 2, domains: [], assign: {}, extra_projects: [], fallback: { domain: 'dev', branch: 'desktop-workbench' } });
  }

  _validateTax(tax) {
    const map = new Map();
    for (const d of (tax.domains || [])) {
      for (const b of (d.branches || [])) {
        map.set(d.id + '/' + b.id, { domain: d, branch: b });
      }
    }
    return map;
  }

  _resolveProjectCategory(tokens, tax, validCats) {
    const out = [];
    const branchMap = new Map();
    for (const d of (tax.domains || [])) {
      for (const b of (d.branches || [])) {
        if (!branchMap.has(b.id)) branchMap.set(b.id, []);
        branchMap.get(b.id).push(d.id + '/' + b.id);
      }
    }
    for (const raw of (Array.isArray(tokens) ? tokens : [])) {
      const s = String(raw == null ? '' : raw).trim();
      if (!s) continue;
      if (validCats.has(s)) { out.push(s); continue; }
      const m = s.match(/^([a-z0-9_-]+)\/([a-z0-9_-]+)$/i);
      if (m && validCats.has(m[1].toLowerCase() + '/' + m[2].toLowerCase())) { out.push(m[1].toLowerCase() + '/' + m[2].toLowerCase()); continue; }
      const byBranch = branchMap.get(s);
      if (byBranch && byBranch.length === 1) out.push(byBranch[0]);
    }
    return uniqBy(out, (x) => x);
  }

  _autoClassify(tax, text, title) {
    const t = normText(text);
    const tt = normText(title);
    let best = null;
    for (const d of (tax.domains || [])) {
      for (const b of (d.branches || [])) {
        let score = 0;
        const hits = [];
        for (const kw of (b.keywords || [])) {
          const k = normText(kw);
          if (!k) continue;
          if (tt && tt.indexOf(k) >= 0) { score += 5; hits.push(kw); }
          else if (t.indexOf(k) >= 0) { score += 2; hits.push(kw); }
        }
        if (score > 0 && (!best || score > best.score)) {
          best = { cat: d.id + '/' + b.id, domain: d.id, branch: b.id, score, hits: hits.slice(0, 5) };
        }
      }
    }
    if (best) return best;
    const fb = (tax.fallback || { domain: 'dev', branch: 'desktop-workbench' });
    return { cat: fb.domain + '/' + fb.branch, domain: fb.domain, branch: fb.branch, score: 0, hits: [] };
  }

  _pickPrimary(list) {
    // 选“资料最全”的一条作为项目主页：Demo 权重最高，其次截图/成品包/摘要；标题与产品名一致优先
    function score(p) {
      const st = p.stats || {};
      let s = 0;
      s += (Number(st.demos) || (p.demos || []).length) * 6;
      s += Math.min(80, Number(st.images) || (p.images || []).length) * 1;
      s += (Number(st.packages) || (p.packages || []).length) * 3;
      s += (p.summary ? 2 : 0);
      if (String(p.title || '').trim() === String(p.product || '').trim()) s += 2;
      if (p.manual) s += 0.5;
      return s;
    }
    return list.slice().sort((a, b) => score(b) - score(a) || String(a.slug).localeCompare(String(b.slug)))[0];
  }

  build() {
    const key = this._key();
    if (this._cache && this._cacheKey === key) return this._cache;

    const tax = this.taxonomy();
    const validCats = this._validateTax(tax);
    const reg = readJson(this.registryFile, { projects: {} });
    const live = readJson(this.liveFile, { items: [] });
    const liveByRepo = new Map();
    for (const it of (live.items || [])) {
      if (it && it.repo) liveByRepo.set(normUrl(it.repo), it);
      if (it && it.id) liveByRepo.set(normUrl('https://github.com/' + it.id), it);
    }

    const regList = Object.values(reg.projects || {}).filter((p) => p && p.slug);
    const groups = new Map();
    for (const p of regList) {
      const rk = repoKey(p);
      if (!groups.has(rk)) groups.set(rk, []);
      groups.get(rk).push(p);
    }

    // 跨项目共享：demo/image 的 projects 字段声明它同时属于哪些项目（owner 缺省为所在项目）
    const sharedDemos = new Map();
    const sharedImgs = new Map();
    const _pushShared = (m, slug, key, val) => {
      if (!slug) return;
      if (!m.has(slug)) m.set(slug, new Map());
      if (!m.get(slug).has(key)) m.get(slug).set(key, val);
    };
    for (const p of regList) {
      const owner = String(p.slug || '').toLowerCase();
      for (const d of (p.demos || [])) {
        const tgts = new Set([owner]);
        for (const t of (Array.isArray(d.projects) ? d.projects : [])) tgts.add(String(t || '').toLowerCase());
        for (const t of tgts) {
          _pushShared(sharedDemos, t, d.id ? 'id:' + d.id : 'n:' + normText(d.name || ''), {
            id: d.id || '', name: d.name || '', name_en: d.name_en || d.name || '',
            desc: trimText(d.desc || '', 140), desc_en: trimText(d.desc_en || '', 140),
            platform: d.platform || '',
            url: 'project.html?id=' + encodeURIComponent(p.slug) + (d.id ? '#demo-' + encodeURIComponent(d.id) : '')
          });
        }
      }
      for (const im of (p.images || [])) {
        if (!im || !im.src) continue;
        const tgts = new Set([owner]);
        for (const t of (Array.isArray(im.projects) ? im.projects : [])) tgts.add(String(t || '').toLowerCase());
        for (const t of tgts) _pushShared(sharedImgs, t, 'src:' + String(im.src), im);
      }
    }

    const assign = tax.assign || {};
    const projects = [];
    const autoAssigned = [];

    for (const [rk, group] of groups.entries()) {
      const primary = this._pickPrimary(group);
      const liveMeta = liveByRepo.get(normUrl(primary.repo)) || liveByRepo.get(normUrl(primary.gitee)) || null;

      // 分类：先按仓库归一化键和组内任何 slug 查人工规则；都没有再自动归类
      let cats = null;
      let curated = false;
      const candidateKeys = [rk].concat(group.map((p) => String(p.slug || '').toLowerCase()));
      for (const k of candidateKeys) {
        if (Array.isArray(assign[k]) && assign[k].length) { cats = assign[k].slice(); curated = true; break; }
      }
      let autoInfo = null;
      // 推送 manifest 的 project.categories（domain/branch 列表）可与人工规则叠加，实现一个项目辐射多个类别。
      const pushedCats = [];
      for (const p of group) {
        for (const c of (Array.isArray(p.categories) ? p.categories : [])) pushedCats.push(c);
      }
      const extraCats = this._resolveProjectCategory(pushedCats, tax, validCats);
      if (extraCats.length) {
        cats = (cats || []).concat(extraCats);
        curated = curated || extraCats.length > 0;
      }
      if (!cats) {
        const text = [
          primary.title, primary.title_en, primary.product, primary.summary, primary.summary_en,
          (primary.tags || []).join(' '), (primary.keywords || []).join(' '), primary.repo
        ].join(' ');
        autoInfo = this._autoClassify(tax, text, [primary.title, primary.product].join(' '));
        cats = [autoInfo.cat];
        autoAssigned.push({ slug: primary.slug, repo: primary.repo, title: primary.title, cat: autoInfo.cat, hits: autoInfo.hits });
      }
      cats = uniqBy(cats.filter((c) => validCats.has(c)), (c) => c);
      if (!cats.length) cats = ['dev/desktop-workbench'];

      // 合并组内所有条目：Demo / 截图 / 成品包 / 依赖 / 应用页
      const demosRaw = [];
      const imgs = [];
      const pkgs = [];
      const deps = [];
      const apps = [];
      const aliases = [];
      let channelCount = 0;
      for (const p of group) {
        aliases.push(p.slug);
        for (const a of (p.aliases || [])) aliases.push(a);
        for (const d of (p.demos || [])) {
          demosRaw.push({
            id: d.id || '', name: d.name || '', name_en: d.name_en || d.name || '',
            desc: trimText(d.desc || '', 140), desc_en: trimText(d.desc_en || '', 140),
            platform: d.platform || '',
            url: 'project.html?id=' + encodeURIComponent(p.slug) + (d.id ? '#demo-' + encodeURIComponent(d.id) : '')
          });
        }
        for (const im of (p.images || [])) if (im && im.src) imgs.push(im.src);
        for (const k of (p.packages || [])) pkgs.push(k.name || k.id || '');
        for (const k of (p.dependencies || [])) deps.push(k.name || k.id || '');
        channelCount += (p.channels || []).length;
        if (p !== primary) {
          const t = String(p.title || '').trim();
          const pt = String(primary.title || '').trim();
          const prod = String(primary.product || '').trim();
          if (t && t !== pt && t !== prod) {
            apps.push({ slug: p.slug, title: p.title, title_en: p.title_en || p.title, url: 'project.html?id=' + encodeURIComponent(p.slug) });
          }
        }
      }
      const groupSlugs = new Set();
      for (const p of group) {
        groupSlugs.add(String(p.slug || '').toLowerCase());
        for (const a of (p.aliases || [])) groupSlugs.add(String(a || '').toLowerCase());
      }
      const sharedDemoMap = new Map();
      const sharedImgMap = new Map();
      for (const gs of groupSlugs) {
        const dm = sharedDemos.get(gs);
        if (dm) for (const [k, v] of dm) { if (!sharedDemoMap.has(k)) sharedDemoMap.set(k, v); }
        const im = sharedImgs.get(gs);
        if (im) for (const [k, v] of im) { if (!sharedImgMap.has(k)) sharedImgMap.set(k, v); }
      }
      const demosAll = uniqBy(demosRaw.concat(Array.from(sharedDemoMap.values())), (d) => (d.id ? 'id:' + d.id : 'n:' + normText(d.name)));
      const demos = demosAll.slice(0, 16);
      const uniqueImgs = uniqBy(imgs.concat(Array.from(sharedImgMap.values()).map((x) => x.src)), (s) => String(s));
      const uniquePkgs = uniqBy(pkgs, (x) => normText(x));
      const uniqueDeps = uniqBy(deps, (x) => normText(x));
      const uniqueApps = uniqBy(apps, (a) => normText(a.title)).slice(0, 8);
      const st = primary.stats || {};

      const primaryCat = cats[0];
      const project = {
        key: rk,
        slug: primary.slug,
        title: primary.title || liveMeta && liveMeta.product || rk,
        title_en: primary.title_en || primary.title || '',
        product: primary.product || '',
        summary: trimText(primary.summary || (liveMeta && liveMeta.github && liveMeta.github.description) || '', 320),
        summary_en: trimText(primary.summary_en || '', 400),
        version: primary.version || '',
        license: primary.license || (liveMeta && liveMeta.github && liveMeta.github.license) || '',
        platform: primary.platform || '',
        repo: primary.repo || '',
        gitee: primary.gitee || '',
        site: primary.site || '',
        detail_url: 'project.html?id=' + encodeURIComponent(primary.slug),
        has_page: true,
        image: uniqueImgs[0] || '',
        categories: cats,
        primary: primaryCat,
        domain: validCats.get(primaryCat).domain.id,
        branch: validCats.get(primaryCat).branch.id,
        curated: curated,
        needs_review: !curated,
        auto_hits: autoInfo ? autoInfo.hits : [],
        aliases: uniqBy(aliases, (x) => x),
        apps: uniqueApps,
        demos: demos,
        stats: {
          demos: Math.max(demosAll.length, Number(st.demos) || 0),
          images: Math.max(uniqueImgs.length, Number(st.images) || 0),
          packages: Math.max(uniquePkgs.length, Number(st.packages) || 0),
          dependencies: Math.max(uniqueDeps.length, Number(st.dependencies) || 0),
          channels: Math.max(channelCount, Number(st.channels) || 0)
        },
        stars: liveMeta && liveMeta.github && typeof liveMeta.github.stars === 'number' ? liveMeta.github.stars : null,
        forks: liveMeta && liveMeta.github && typeof liveMeta.github.forks === 'number' ? liveMeta.github.forks : null,
        pushed_at: (liveMeta && liveMeta.github && liveMeta.github.pushedAt) || primary.pushed_at || primary.updated_at || '',
        release: liveMeta && liveMeta.github && liveMeta.github.latestRelease ? {
          tag: liveMeta.github.latestRelease.tag || '', name: liveMeta.github.latestRelease.name || '',
          url: liveMeta.github.latestRelease.url || '', published_at: liveMeta.github.latestRelease.publishedAt || ''
        } : null,
        source: 'site',
        manual: !!primary.manual,
        updated_at: primary.pushed_at || primary.updated_at || primary.created_at || ''
      };
      projects.push(project);
    }

    // KB 已核实但尚未在网站上建立项目页的开源仓库（extras）
    for (const ex of (tax.extra_projects || [])) {
      const k = String(ex.key || '').toLowerCase();
      if (!k || groups.has(k)) continue; // registry 已有则以 registry 为准
      if (projects.some((p) => p.key === k)) continue;
      let cats = Array.isArray(assign[k]) ? assign[k].slice() : (ex.categories || []).slice();
      cats = uniqBy(cats.filter((c) => validCats.has(c)), (c) => c);
      if (!cats.length) cats = ['dev/desktop-workbench'];
      const primaryCat = cats[0];
      projects.push({
        key: k,
        slug: k,
        title: ex.title || k,
        title_en: ex.title_en || ex.title || k,
        product: ex.product || ex.title || k,
        summary: trimText(ex.summary || '', 320),
        summary_en: trimText(ex.summary_en || '', 400),
        version: ex.version || '',
        license: ex.license || '',
        platform: ex.platform || '',
        repo: ex.repo || '',
        gitee: ex.gitee || '',
        site: ex.site || '',
        detail_url: ex.repo || ('https://github.com/PassByYou888/' + k),
        has_page: false,
        image: (sharedImgs.get(k) ? Array.from(sharedImgs.get(k).values())[0].src : ''),
        categories: cats,
        primary: primaryCat,
        domain: validCats.get(primaryCat).domain.id,
        branch: validCats.get(primaryCat).branch.id,
        curated: true,
        needs_review: false,
        auto_hits: [],
        aliases: [k],
        apps: [],
        demos: (sharedDemos.get(k) ? Array.from(sharedDemos.get(k).values()).slice(0, 16) : []),
        stats: {
          demos: (sharedDemos.get(k) ? sharedDemos.get(k).size : 0),
          images: (sharedImgs.get(k) ? sharedImgs.get(k).size : 0),
          packages: 0, dependencies: 0, channels: 0
        },
        stars: null, forks: null, pushed_at: '', release: null,
        source: 'inventory', manual: false, updated_at: ''
      });
    }

    // 去重 + 排序（每个项目只保留一条）
    const finalProjects = [];
    const seenKeys = new Set();
    for (const p of projects) {
      if (!p || !p.key || seenKeys.has(p.key)) continue;
      seenKeys.add(p.key); finalProjects.push(p);
    }

    // 构建领域 → 分支 → 项目树
    const byKey = new Map(finalProjects.map((p) => [p.key, p]));
    const domains = [];
    let branchCount = 0;
    for (const d of (tax.domains || [])) {
      const branches = [];
      for (const b of (d.branches || [])) {
        const cat = d.id + '/' + b.id;
        let list = finalProjects.filter((p) => p.categories.indexOf(cat) >= 0);
        list.sort((a, b) => {
          if (a.has_page !== b.has_page) return a.has_page ? -1 : 1;
          const av = (a.stats.demos * 12 + Math.min(a.stats.images, 60) + (a.categories[0] === cat ? 8 : 0));
          const bv = (b.stats.demos * 12 + Math.min(b.stats.images, 60) + (b.categories[0] === cat ? 8 : 0));
          if (av !== bv) return bv - av;
          return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
        });
        branches.push({
          id: b.id,
          domain: d.id,
          cat: cat,
          name: b.name_zh,
          name_en: b.name_en,
          desc: b.desc_zh || '',
          desc_en: b.desc_en || '',
          count: list.length,
          project_keys: list.map((p) => p.key)
        });
        branchCount++;
      }
      const domKeys = new Set();
      for (const b of branches) for (const k of b.project_keys) domKeys.add(k);
      domains.push({
        id: d.id,
        name: d.name_zh,
        name_en: d.name_en,
        desc: d.desc_zh || '',
        desc_en: d.desc_en || '',
        count: domKeys.size,
        branches: branches
      });
    }

    const withPage = finalProjects.filter((p) => p.has_page).length;
    const totalDemos = finalProjects.reduce((n, p) => n + (p.stats.demos || 0), 0);
    const totalImages = finalProjects.reduce((n, p) => n + (p.stats.images || 0), 0);
    const out = {
      ok: true,
      version: 2,
      generated_at: new Date().toISOString(),
      updated: tax.updated || '',
      counts: {
        projects: finalProjects.length,
        with_site_page: withPage,
        inventory_only: finalProjects.length - withPage,
        domains: domains.length,
        branches: branchCount,
        demos: totalDemos,
        images: totalImages,
        multi_category: finalProjects.filter((p) => p.categories.length > 1).length,
        auto_classified: autoAssigned.length
      },
      domains,
      projects: finalProjects,
      auto_assigned: autoAssigned,
      taxonomy: {
        domains: (tax.domains || []).map((d) => ({
          id: d.id, name_zh: d.name_zh, name_en: d.name_en, desc_zh: d.desc_zh, desc_en: d.desc_en,
          branches: (d.branches || []).map((b) => ({
            id: b.id, cat: d.id + '/' + b.id, name_zh: b.name_zh, name_en: b.name_en,
            desc_zh: b.desc_zh, desc_en: b.desc_en
          }))
        }))
      }
    };

    this._cache = out;
    this._cacheKey = key;
    return out;
  }

  /** 静态导出文件（assets/project-catalog.json），供前端兜底 / 离线 / 巡检读取 */
  writeStatic(outFile) {
    const cat = this.build();
    const target = outFile || path.join(this.webRoot, 'assets', 'project-catalog.json');
    fs.writeFileSync(target, JSON.stringify(cat, null, 2), 'utf8');
    return { ok: true, file: target, projects: cat.counts.projects, bytes: fs.statSync(target).size };
  }
}

function filterCatalog(cat, opts) {
  if (!opts) return cat;
  const domain = String(opts.domain || opts.l1 || '').trim();
  const branch = String(opts.branch || opts.l2 || '').trim();
  const q = normText(opts.q || '');
  if (!domain && !branch && !q) return cat;
  const projMap = new Map((cat.projects || []).map((p) => [p.key, p]));
  let keys = null;
  if (domain || branch) {
    const set = new Set();
    for (const d of (cat.domains || [])) {
      if (domain && d.id !== domain) continue;
      for (const b of (d.branches || [])) {
        if (branch && b.id !== branch) continue;
        for (const k of (b.project_keys || [])) set.add(k);
      }
    }
    keys = set;
  }
  if (q) {
    const qset = new Set();
    for (const p of (cat.projects || [])) {
      const hay = normText([p.title, p.title_en, p.product, p.summary, p.summary_en, p.repo, (p.aliases || []).join(' '), (p.categories || []).join(' ')].join(' '));
      if (hay.indexOf(q) >= 0) qset.add(p.key);
    }
    keys = keys ? new Set(Array.from(keys).filter((k) => qset.has(k))) : qset;
  }
  const projects = Array.from(keys || []).map((k) => projMap.get(k)).filter(Boolean);
  const domains = (cat.domains || []).map((d) => ({
    id: d.id, name: d.name, name_en: d.name_en, desc: d.desc, desc_en: d.desc_en,
    branches: (d.branches || []).map((b) => ({
      id: b.id, cat: b.cat, name: b.name, name_en: b.name_en, desc: b.desc, desc_en: b.desc_en,
      project_keys: (b.project_keys || []).filter((k) => (keys ? keys.has(k) : true))
    })).filter((b) => !branch || b.id === branch)
  })).filter((d) => !domain || d.id === domain);
  return Object.assign({}, cat, {
    domains,
    projects,
    counts: Object.assign({}, cat.counts, { projects: projects.length, filtered: true })
  });
}

module.exports = { ProjectCatalog, filterCatalog, repoBasename, repoKey, resolveCatalogProject, buildAliasMap };
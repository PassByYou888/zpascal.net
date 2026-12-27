'use strict';

/**
 * content-autopilot.js — 全站自动内容中台（初始化 + 项目资产包接入）
 *
 * 目标：网站不再依赖人工栏目页，而是由一套“项目资产注册表”驱动：
 *   - initialize(): 扫描现有 catalog / distribution / downloads / projects / gallery 等数据，
 *     自动整理成项目档案（渠道、成品包、Demo、依赖、截图、三级分类），写入 content-registry.json；
 *   - ingestBundle(): 接收运营工具推送的项目资产包（项目说明 / 包 / Demo / 依赖 / 图片），
 *     自动分类、去重合并、更新注册表，并在动态流写入一条可读的更新记录；
 *   - saveAsset(): 接收 zops 上传的图片 / 包 / Demo 可执行文件，落到站内静态目录并返回 URL；
 *   - extraItems()/overlayBaseItem(): 把注册表投影到 ContentHub 内容图谱；
 *   - project()/list()/status(): 供 /api/discover/project(s)|status 读取。
 *
 * 数据文件：<siteDataDir>/content-registry.json（原子写入）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanText, extractKeywords } = require('./content-taxonomy');
const { normalizeCategoryList, mergeCategoryLists } = require('./categories');

const BUNDLE_TYPES = ['bundle', 'project_bundle', 'project_bundle_v1', 'project-assets', 'project_assets', 'assets_bundle'];
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_PROJECT_IMAGES = 6000;
const MAX_PROJECT_DEMOS = 3000;
const MAX_PROJECT_PACKAGES = 300;
const MAX_PROJECT_DEPENDENCIES = 120;
const IMG_EXT = { png: 'png', jpg: 'jpg', jpeg: 'jpg', webp: 'webp', gif: 'gif' };
const PKG_EXT = ['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'exe', 'msi', 'dll', 'so', 'dylib', 'whl', 'apk', 'deb', 'rpm', 'wasm', 'bin', 'pkg', 'dmg', 'appimage', 'jar', 'nupkg'];
const LINK_KINDS = ['local', 'github', 'gitee', 'mirror', 'official', 'modelscope', 'source', 'docs', 'other'];
const DEP_KINDS = ['python', 'pytorch', 'cuda', 'vcredist', 'dotnet', 'ffmpeg', 'runtime', 'wheel', 'model', 'system', 'other'];

function nowIso() { return new Date().toISOString(); }
function sha1(s) { return crypto.createHash('sha1').update(String(s || ''), 'utf8').digest('hex'); }
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function safeJsonRead(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function asArray(v) { return Array.isArray(v) ? v : (v == null || v === '' ? [] : [v]); }
function str(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max || 500);
}
function multiStr(v, max) { return str(v, max || 1200); }
function bool(v) { return v === true || v === '1' || v === 1 || v === 'true' || v === 'yes'; }
function slugify(v, fallback) {
  const s = String(v == null ? '' : v).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return s || fallback || ('item-' + Date.now().toString(36));
}
function stripRepo(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?(github\.com|gitee\.com)\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  return s.split('/').filter(Boolean).slice(-2).join('/');
}
function repoBasename(u) {
  let s = String(u || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\/(www\.)?(github\.com|gitee\.com)\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
  const parts = s.split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}
function normalizeUrl(v) {
  const s = str(v, 800);
  if (!s) return '';
  if (s.indexOf('..') >= 0) return '';
  if (/^javascript:/i.test(s) || /^data:/i.test(s)) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.username || u.password) { u.username = ''; u.password = ''; }
      return u.toString();
    } catch (e) { return ''; }
  }
  if (/^mailto:/i.test(s)) return s;
  if (/^(\/(?!\/)|assets\/|download\/|capability\/|project\.html|[A-Za-z0-9_.#?=&%+\-\/]+$)/.test(s)) return s;
  return '';
}
function normalizeRepo(v) {
  const s = str(v, 500);
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      u.username = ''; u.password = ''; u.protocol = 'https:';
      return u.toString().replace(/\/$/, '');
    } catch (e) { return ''; }
  }
  const short = stripRepo(s);
  if (!short) return '';
  return 'https://github.com/' + short;
}
function safeFilename(name, fallbackExt) {
  let base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[^A-Za-z0-9._\-\u4e00-\u9fff]+/g, '_').replace(/^_+|_+$/g, '');
  base = base.replace(/^\.+/, '').slice(0, 120);
  if (!base) base = 'asset-' + Date.now().toString(36) + (fallbackExt ? '.' + fallbackExt : '');
  if (fallbackExt && base.indexOf('.') < 0) base += '.' + fallbackExt;
  return base;
}
function pairName(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return { zh: str(v.zh || v.name_zh || v.text || v.name || '', 200), en: str(v.en || v.name_en || v.text_en || '', 240) };
  return { zh: str(v, 200), en: '' };
}
function normalizeKind(kind, fallback) {
  const k = str(kind, 30).toLowerCase();
  return LINK_KINDS.indexOf(k) >= 0 ? k : (fallback || 'other');
}

class ContentAutopilot {
  constructor(opts) {
    const o = opts || {};
    this.webRoot = o.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.dataDir = o.dataDir || path.join(this.webRoot, 'site-data');
    this.siteData = o.siteData || null;
    this.hub = o.hub || null;
    this.file = path.join(this.dataDir, 'content-registry.json');
    this._reg = null;
    this._regMtime = 0;
    this._version = 0;
    this._extraCache = null;
    this._extraCacheVersion = -1;
    this._baseOverlay = null;
    // 可选别名解析钩子：由 web.js 注入；签名 (key) => registryProject | null。
    // 注入后 _findProject 未命中时先经别名解析，保证旧 slug 仍能落到主项目档案。
    this.aliasLookup = null;
  }

  /* ------------------------------------------------------------------ storage */
  defaultRegistry() {
    return {
      version: 1,
      updated: null,
      initializedAt: null,
      lastInit: null,
      lastPush: null,
      common_deps: {},
      projects: {}
    };
  }

  registry() {
    let st;
    try { st = fs.statSync(this.file); } catch (e) { return this._reg || this.defaultRegistry(); }
    if (this._reg && st.mtimeMs === this._regMtime) return this._reg;
    const raw = safeJsonRead(this.file, null);
    if (!raw || typeof raw !== 'object') return this._reg || this.defaultRegistry();
    const reg = Object.assign(this.defaultRegistry(), raw);
    if (!reg.projects || typeof reg.projects !== 'object') reg.projects = {};
    this._reg = reg;
    this._regMtime = st.mtimeMs;
    this._version++;
    this._baseOverlay = null;
    return reg;
  }

  saveRegistry(reg) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    reg.updated = nowIso();
    const tmp = this.file + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(reg, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
    this._reg = reg;
    try { this._regMtime = fs.statSync(this.file).mtimeMs; } catch (e) { this._regMtime = Date.now(); }
    this._version++;
    this._extraCache = null;
    this._baseOverlay = null;
  }

  ensureInitialized() {
    if (/^(0|false|off)$/i.test(String(process.env.ZF_AUTO_INIT || '1'))) return null;
    const reg = this.registry();
    if (reg && reg.initializedAt && reg.projects && Object.keys(reg.projects).length) return reg;
    try { return this.initialize({ trigger: 'startup' }).registry; } catch (e) { return reg; }
  }

  /* ------------------------------------------------------------- sanitizers */
  _normLinks(v, defaultKind) {
    const out = [];
    const push = (x, idx) => {
      if (!x) return;
      if (typeof x === 'string') {
        const u = normalizeUrl(x);
        if (!u) return;
        let kind = defaultKind || 'other';
        if (/github\.com/i.test(u)) kind = 'github';
        else if (/gitee\.com/i.test(u)) kind = 'gitee';
        else if (/^download\//.test(u)) kind = 'local';
        out.push({ kind: normalizeKind(kind, 'other'), url: u, label_zh: '', label_en: '', meta_zh: '', meta_en: '' });
        return;
      }
      if (typeof x !== 'object') return;
      const u = normalizeUrl(x.url || x.href || x.link || '');
      if (!u) return;
      let kind = normalizeKind(x.kind || x.type || defaultKind, '');
      if (!kind || kind === 'other') {
        if (/github\.com/i.test(u)) kind = 'github';
        else if (/gitee\.com/i.test(u)) kind = 'gitee';
        else if (/^download\//.test(u)) kind = 'local';
      }
      out.push({
        kind: kind || 'other', url: u,
        label_zh: str(x.label_zh || (x.label && x.label.zh) || x.zh || x.label || '', 120),
        label_en: str(x.label_en || (x.label && x.label.en) || x.en || '', 140),
        meta_zh: str(x.meta_zh || (x.meta && x.meta.zh) || '', 140),
        meta_en: str(x.meta_en || (x.meta && x.meta.en) || '', 160),
        primary: bool(x.primary),
        idx: idx || 0
      });
    };
    asArray(v).forEach(push);
    // dedupe by kind + url
    const seen = new Set();
    return out.filter((x) => { const k = x.kind + '|' + x.url; if (seen.has(k)) return false; seen.add(k); delete x.idx; return true; }).slice(0, 40);
  }

  _normDependency(raw, idx) {
    if (!raw) return null;
    let d = raw;
    if (typeof raw === 'string') {
      const s = str(raw, 300);
      if (!s) return null;
      d = { name: s };
    }
    if (typeof d !== 'object') return null;
    const name = pairName(d.name || d.title || d.id || '');
    if (!name.zh && !name.en) return null;
    const idBase = str(d.id || d.key || name.en || name.zh, 80);
    const id = slugify(idBase, 'dep-' + (idx || 0));
    const links = this._normLinks(d.links || d.downloads || d.urls || d.url || [], d.kind || 'other');
    const kindRaw = str(d.kind || d.type || '', 30).toLowerCase();
    const kind = DEP_KINDS.indexOf(kindRaw) >= 0 ? kindRaw : (DEP_KINDS.indexOf(id.split('-')[0]) >= 0 ? id.split('-')[0] : 'other');
    return {
      id, kind,
      name: name.zh, name_en: name.en || name.zh,
      desc: pairName(d.desc || d.description || d.note || '').zh,
      desc_en: pairName(d.desc || d.description || d.note || '').en,
      version: str(d.version || '', 60),
      command: str(d.command || d.install || '', 500),
      links
    };
  }

  _normPackage(raw, idx, projectSlug, source) {
    if (!raw) return null;
    let p = raw;
    if (typeof raw === 'string') p = { url: raw };
    if (typeof p !== 'object') return null;
    const name = pairName(p.name || p.title || p.filename || p.file || path.basename(String(p.url || '').split('?')[0]) || '');
    if (!name.zh && !name.en) return null;
    const links = this._normLinks(p.links || p.downloads || p.urls || p.url || p.href || [], p.kind || 'other');
    if (p.github_url || p.gitee_url || p.local_url) {
      if (p.local_url) links.push({ kind: 'local', url: normalizeUrl(p.local_url), label_zh: '本站下载', label_en: 'Local download', meta_zh: '', meta_en: '', primary: true });
      if (p.github_url) links.push({ kind: 'github', url: normalizeUrl(p.github_url), label_zh: 'GitHub 下载', label_en: 'GitHub download', meta_zh: '', meta_en: '', primary: false });
      if (p.gitee_url) links.push({ kind: 'gitee', url: normalizeUrl(p.gitee_url), label_zh: 'Gitee 下载', label_en: 'Gitee download', meta_zh: '', meta_en: '', primary: false });
    }
    if (!links.length) return null;
    const idBase = str(p.id || p.slug || name.en || name.zh, 100);
    const id = slugify(projectSlug + '-' + idBase, 'pkg-' + (idx || 0));
    return {
      id,
      name: name.zh, name_en: name.en || name.zh,
      desc: pairName(p.desc || p.description || p.summary || '').zh,
      desc_en: pairName(p.desc || p.description || p.summary || '').en,
      kind: str(p.kind || p.category || 'package', 40) || 'package',
      platform: str(p.platform || p.os || '', 80),
      version: str(p.version || p.tag || '', 60),
      size: str(p.size || p.bytes || '', 40),
      sha256: str(p.sha256 || '', 80),
      links,
      source: source || 'push',
      added_at: str(p.added_at || nowIso(), 40)
    };
  }

  _normImage(raw, projectSlug, source, demoId) {
    if (!raw) return null;
    let img = raw;
    if (typeof raw === 'string') img = { src: raw };
    if (typeof img !== 'object') return null;
    let src = normalizeUrl(img.src || img.url || img.image || img.image_url || '');
    if (!src && (img.image_base64 || img.file_base64)) {
      try {
        const saved = this._saveUploadData(img.image_base64 || img.file_base64, { kind: 'image', filename: img.filename || img.name || '' });
        src = saved.url;
      } catch (e) { return null; }
    }
    if (!src) return null;
    if (!/^https?:\/\//i.test(src) && !/^assets\/(?!.*\.\.)[A-Za-z0-9_\-./]+\.(?:png|jpg|jpeg|webp|gif)$/i.test(src)) return null;
    const caption = pairName(img.title || img.caption || img.name || '');
    const idBase = str(img.id || sha1(src).slice(0, 12), 80);
    return {
      id: slugify(idBase, 'img-' + sha1(src).slice(0, 8)),
      src,
      title: caption.zh || str(img.title || img.caption || '', 200),
      title_en: caption.en || str(img.title_en || '', 240),
      demo_id: demoId || str(img.demo_id || '', 100),
      source: source || 'push',
      added_at: str(img.added_at || nowIso(), 40),
      projects: this._normProjects(img.projects || img.also_projects || img.project_slugs || '', projectSlug)
    };
  }

  _normProjects(v, ownerSlug) {
    const out = [];
    const add = (x) => { const s = slugify(String(x == null ? '' : x), ''); if (s && out.indexOf(s) < 0) out.push(s); };
    asArray(v).forEach((x) => { String(x == null ? '' : x).split(/[,;|\s]+/).forEach(add); });
    if (ownerSlug) { const o = slugify(ownerSlug, ''); if (o && out.indexOf(o) < 0) out.unshift(o); }
    return out.slice(0, 24);
  }

  _normDemo(raw, idx, projectSlug, project, source) {
    if (!raw) return null;
    let d = typeof raw === 'string' ? { name: raw } : raw;
    if (typeof d !== 'object') return null;
    const name = pairName(d.name || d.title || d.filename || d.executable || '');
    if (!name.zh && !name.en) return null;
    const idBase = str(d.id || d.slug || name.en || name.zh, 120);
    const id = slugify(idBase, 'demo-' + (idx || 0));
    const links = this._normLinks(d.links || d.downloads || d.urls || [], 'local');
    const addLink = (url, kind, label) => {
      const u = normalizeUrl(url || '');
      if (!u) return;
      if (!links.some((x) => x.url === u)) links.push({ kind: kind || 'local', url: u, label_zh: label || '', label_en: label || '', meta_zh: '', meta_en: '', primary: links.length === 0 });
    };
    addLink(d.local_url || d.local || '', 'local', '本站下载');
    addLink(d.github_url || d.github || '', 'github', 'GitHub 下载');
    addLink(d.gitee_url || d.gitee || '', 'gitee', 'Gitee 下载');
    addLink(d.url || d.href || d.download_url || d.download || '', d.kind || 'local', '下载 Demo');
    // local executable filename only: keep as executable metadata; if a package link exists, use it
    const incomingDeps = asArray(d.deps || d.dependencies || d.requires || []);
    const depIds = [];
    for (let i = 0; i < incomingDeps.length; i++) {
      const depRaw = incomingDeps[i];
      if (!depRaw) continue;
      let dep = null;
      if (typeof depRaw === 'string') {
        const s = str(depRaw, 120);
        if (!s) continue;
        const found = (project.dependencies || []).find((x) => x.id === slugify(s) || x.name === s || (x.name_en && x.name_en === s));
        depIds.push(found ? found.id : slugify(s));
      } else if (typeof depRaw === 'object') {
        dep = this._normDependency(depRaw, i);
        if (dep) { this._upsertDependency(project, dep); depIds.push(dep.id); }
      }
    }
    const imageList = asArray(d.images || d.screenshots || d.image || []).map((x, i) => {
      const im = this._normImage(x, projectSlug, source, id);
      if (!im) return null;
      this._upsertImage(project, im);
      return im;
    }).filter(Boolean);
    this.upsertLinks(links, d);
    return {
      id,
      name: name.zh, name_en: name.en || name.zh,
      desc: pairName(d.desc || d.description || d.summary || '').zh,
      desc_en: pairName(d.desc || d.description || d.summary || '').en,
      executable: str(d.executable || d.exe || '', 200),
      package: str(d.package || d.package_name || '', 160),
      version: str(d.version || d.tag || '', 60),
      platform: str(d.platform || d.os || 'Windows', 80),
      command: str(d.command || d.run || '', 500),
      links,
      dep_ids: depIds.slice(0, 30),
      image_ids: imageList.map((x) => x.id),
      source: source || 'push',
      added_at: str(d.added_at || nowIso(), 40),
      projects: this._normProjects(d.projects || d.also_projects || d.project_slugs || '', projectSlug)
    };
  }

  _upsertDependency(project, dep) {
    if (!project.dependencies) project.dependencies = [];
    const idx = project.dependencies.findIndex((x) => x.id === dep.id || (x.name === dep.name && (x.version || '') === (dep.version || '')));
    if (idx >= 0) project.dependencies[idx] = Object.assign({}, project.dependencies[idx], dep, { links: this._mergeLinks(project.dependencies[idx].links || [], dep.links || []) });
    else project.dependencies.push(dep);
    if (project.dependencies.length > MAX_PROJECT_DEPENDENCIES) project.dependencies.length = MAX_PROJECT_DEPENDENCIES;
  }

  _upsertImage(project, img) {
    if (!project.images) project.images = [];
    const idx = project.images.findIndex((x) => x.id === img.id || x.src === img.src);
    if (idx >= 0) {
      const prev = project.images[idx];
      project.images[idx] = Object.assign({}, prev, img, {
        projects: Array.from(new Set([].concat(prev.projects || [project.slug], img.projects || []).filter(Boolean)))
      });
    } else project.images.unshift(img);
    if (project.images.length > MAX_PROJECT_IMAGES) project.images.length = MAX_PROJECT_IMAGES;
  }

  _upsertPackage(project, pkg) {
    if (!project.packages) project.packages = [];
    const idx = project.packages.findIndex((x) => x.id === pkg.id || (x.name === pkg.name && (x.version || '') === (pkg.version || '')));
    if (idx >= 0) project.packages[idx] = Object.assign({}, project.packages[idx], pkg, {
      links: this._mergeLinks(project.packages[idx].links || [], pkg.links || [])
    });
    else project.packages.push(pkg);
    if (project.packages.length > MAX_PROJECT_PACKAGES) project.packages.length = MAX_PROJECT_PACKAGES;
  }

  _upsertDemo(project, demo) {
    if (!project.demos) project.demos = [];
    const idx = project.demos.findIndex((x) => x.id === demo.id);
    if (idx >= 0) {
      const prev = project.demos[idx];
      project.demos[idx] = Object.assign({}, prev, demo, {
        links: this._mergeLinks(prev.links || [], demo.links || []),
        dep_ids: Array.from(new Set([].concat(prev.dep_ids || [], demo.dep_ids || []))),
        image_ids: Array.from(new Set([].concat(prev.image_ids || [], demo.image_ids || []))),
        projects: Array.from(new Set([].concat(prev.projects || [project.slug], demo.projects || []).filter(Boolean)))
      });
    } else project.demos.push(demo);
    if (project.demos.length > MAX_PROJECT_DEMOS) project.demos.length = MAX_PROJECT_DEMOS;
  }

  _mergeLinks(a, b) {
    const out = [];
    const seen = new Set();
    [].concat(a || [], b || []).forEach((x) => {
      if (!x || !x.url) return;
      const k = (x.kind || 'other') + '|' + x.url;
      if (seen.has(k)) return;
      seen.add(k); out.push(x);
    });
    return out.slice(0, 50);
  }

  upsertChannels(project, links) {
    if (!Array.isArray(links) || !links.length) return;
    project.channels = this._mergeLinks(project.channels || [], links);
  }

  upsertLinks(links, item) {
    if (Array.isArray(links) && links.length && item && typeof item === 'object') item.links = links;
  }

  _recalcStats(project) {
    project.stats = {
      packages: (project.packages || []).length,
      demos: (project.demos || []).length,
      dependencies: (project.dependencies || []).length,
      images: (project.images || []).length,
      channels: (project.channels || []).length
    };
  }

  _newProject(slug, source) {
    const stamp = nowIso();
    return {
      slug, id: slug,
      title: '', title_en: '', product: '', summary: '', summary_en: '',
      category: '', domain: '', tags: [], caps: [],
      repo: '', gitee: '', site: '', online_demo: '',
      l1: '', l2: '', l3: '', path: '', conf: 0, signals: [], keywords: [],
      status: 'active', version: '', license: '', platform: '',
      source: source || 'push', manual: false,
      created_at: stamp, updated_at: stamp, pushed_at: null,
      base_refs: [],
      channels: [], packages: [], demos: [], dependencies: [], images: [],
      stats: { packages: 0, demos: 0, dependencies: 0, images: 0, channels: 0 }
    };
  }

  /* ----------------------------------------------------------- classification */
  _tax() {
    if (this.hub && this.hub.tax) return this.hub.tax;
    if (!this._taxInstance) {
      try { this._taxInstance = new (require('./content-taxonomy').Taxonomy)(this.webRoot); } catch (e) { this._taxInstance = null; }
    }
    return this._taxInstance;
  }

  _classify(project, extraText) {
    const tax = this._tax();
    if (!tax) return;
    const text = [
      project.summary, project.summary_en, (project.tags || []).join(' '), project.repo || '', project.product || '',
      extraText || ''
    ].join(' ');
    const cls = tax.classify({
      title: (project.title || '') + ' ' + (project.title_en || '') + ' ' + (project.product || ''),
      text, kind: 'project', domain: project.domain || project.category || '',
      repo: project.repo || '', caps: project.caps || [],
      capPath: this.hub ? this.hub._capPath : null,
      hint_l3: project.manual && project.l3 ? project.l3 : ''
    });
    if (cls && cls.l1 && cls.l2 && cls.l3) {
      project.l1 = cls.l1; project.l2 = cls.l2; project.l3 = cls.l3;
      project.path = [cls.l1, cls.l2, cls.l3].join('|');
      project.conf = Number(cls.conf) || 0.5;
      project.signals = (cls.signals || []).slice(0, 6);
      const kws = new Set([].concat(project.keywords || [], cls.keywords || []));
      const extraKws = extractKeywords(text + ' ' + (project.title || ''), 12);
      extraKws.forEach((k) => kws.add(k));
      project.keywords = Array.from(kws).filter(Boolean).slice(0, 30);
    }
  }

  _findProject(reg, key) {
    if (!reg || !key) return null;
    const slug = slugify(key, '');
    if (slug && reg.projects[slug]) return reg.projects[slug];
    const lower = String(key).trim().toLowerCase();
    for (const p of Object.values(reg.projects || {})) {
      if (!p) continue;
      if (p.slug === lower || p.id === lower) return p;
      if ((p.aliases || []).some((a) => String(a).toLowerCase() === lower)) return p;
      if (p.repo && (p.repo.toLowerCase() === lower || stripRepo(p.repo).toLowerCase() === lower || repoBasename(p.repo).toLowerCase() === lower)) return p;
      if (p.gitee && (p.gitee.toLowerCase() === lower || repoBasename(p.gitee).toLowerCase() === lower)) return p;
      if ((p.product || '').toLowerCase() === lower || (p.title || '').toLowerCase() === lower) return p;
    }
    return null;
  }

  // 别名优先：注入 aliasLookup 时先按外部 catalog 别名解析到主项目档案；否则回落原 _findProject。
  _resolveProject(reg, key) {
    if (this.aliasLookup) {
      try {
        const hit = this.aliasLookup(key);
        if (hit) return hit;
      } catch (e) { /* 别名钩子异常不阻断原解析 */ }
    }
    return this._findProject(reg, key);
  }

  /* ---------------------------------------------------------------- initialize */
  initialize(opts) {
    opts = opts || {};
    const t0 = Date.now();
    const webRoot = this.webRoot;
    const dist = safeJsonRead(path.join(webRoot, 'assets', 'distribution.json'), { items: [] });
    const catalog = safeJsonRead(path.join(webRoot, 'catalog.json'), { items: [] });
    const downloads = safeJsonRead(path.join(webRoot, 'downloads.json'), { projects: {}, common: {} });
    const index = safeJsonRead(path.join(webRoot, 'assets', 'content-index.json'), { items: [] });
    const bundle = this.siteData ? this.siteData.getBundle() : { projects: { items: [] }, updates: { items: [] }, live: { items: [] } };
    const content = this.siteData ? this.siteData.getContent() : { gallery: [] };
    const old = this.registry();
    const reg = {
      version: 1, updated: old.updated || null, initializedAt: null,
      lastInit: null, lastPush: old.lastPush || null,
      common_deps: {}, projects: {}
    };
    const tax = this._tax();
    const capIndex = {};
    const projectIndexByUrl = {};
    for (const it of (index.items || [])) {
      if (it.kind === 'capability') capIndex[it.ref] = it;
      if (it.kind === 'capability' || it.kind === 'project') {
        if (it.url) projectIndexByUrl[String(it.url)] = it;
      }
    }
    // common deps
    for (const [k, v] of Object.entries(downloads.common || {})) {
      const d = this._normDependency(Object.assign({ id: v.id || k }, v), 0);
      if (d) reg.common_deps[k] = d;
    }
    const distCaps = (dist.items || []).filter((x) => x && (x.kind === 'capability' || x.kind === 'project'));
    const distBySlug = {};
    for (const it of distCaps) {
      const slug = slugify(it.slug || it.id, '');
      if (slug) distBySlug[slug] = it;
    }
    const catalogBySlug = {};
    for (const it of (catalog.items || [])) {
      const slug = slugify(it.slug || it.id, '');
      if (slug) catalogBySlug[slug] = it;
    }
    const dlProjects = downloads.projects || {};
    const bundleProjects = ((bundle && bundle.projects && bundle.projects.items) || []);
    const projectBySlug = {};
    for (const bp of bundleProjects) {
      let slug = '';
      if (bp.detailPath) slug = slugify(String(bp.detailPath).replace(/^capability\//, '').replace(/\.html$/, ''), '');
      if (!slug && bp.repo) slug = slugify(repoBasename(bp.repo), '');
      if (!slug && bp.product) slug = slugify(bp.product, '');
      if (!slug) slug = slugify(bp.id, '');
      if (slug) projectBySlug[slug] = bp;
      if (bp.repo) projectBySlug[slugify(repoBasename(bp.repo), '')] = bp;
    }
    const allSlugs = new Set([].concat(Object.keys(distBySlug), Object.keys(dlProjects), Object.keys(catalogBySlug), Object.keys(projectBySlug)));
    let projectsWithDemo = 0, demosTotal = 0, packagesTotal = 0, depsTotal = 0, imagesTotal = 0, channelsTotal = 0;

    for (const slug of Array.from(allSlugs).sort()) {
      const distItem = distBySlug[slug] || null;
      const cat = catalogBySlug[slug] || null;
      const bp = projectBySlug[slug] || null;
      const dl = dlProjects[slug] || null;
      if (!distItem && !cat && !bp && !dl) continue;
      // Only build entries that are site project/capability items; skip catalog-only? include all if meaningful
      const baseCap = capIndex[slug] || null;
      const baseProj = (index.items || []).find((it) => it.kind === 'project' && (
        (it.tags || []).some((t) => t === 'detail:' + slug) || (bp && bp.repo && it.github === bp.repo)
      )) || null;
      const p = this._newProject(slug, 'init');
      p.title = str((distItem && distItem.title) || (cat && cat.product) || (bp && bp.product) || (cat && cat.title) || slug, 240);
      p.title_en = str((distItem && distItem.title_en) || (bp && bp.product) || p.title, 240);
      p.product = str((distItem && distItem.product) || (cat && cat.product) || (bp && bp.product) || p.title, 120);
      p.summary = multiStr((distItem && (distItem.summary || distItem.headline)) || (cat && cat.summary) || (bp && (bp.title || (bp.github && bp.github.description))) || '', 2400);
      p.summary_en = multiStr((distItem && (distItem.summary_en || distItem.headline_en)) || (cat && cat.summary_en) || (bp && bp.title_en) || '', 2800);
      if (!p.summary && bp && bp.github && bp.github.description) p.summary = multiStr(bp.github.description, 2000);
      if (!p.summary_en && bp && bp.github && bp.github.description) p.summary_en = multiStr(bp.github.description, 2000);
      p.category = str((distItem && distItem.category) || (cat && cat.category) || (bp && bp.category) || '', 60);
      p.domain = p.category;
      p.tags = Array.from(new Set([].concat(
        (distItem && distItem.keywords) || [], (cat && cat.keywords) || [],
        baseCap && baseCap.keywords || [], (baseCap && baseCap.tags) || [],
        baseProj && baseProj.tags || [], p.product ? [p.product] : [], bp && bp.repo ? [repoBasename(bp.repo)] : []
      ).map((x) => str(x, 80)).filter(Boolean))).slice(0, 30);
      p.caps = Array.from(new Set([].concat(slug, (cat && cat.slug) || [], bp && bp.detailPath ? [String(bp.detailPath).replace(/^capability\//, '').replace(/\.html$/, '')] : []).filter(Boolean)));
      p.repo = normalizeRepo((distItem && (distItem.github || distItem.repo)) || (cat && cat.repo) || (bp && (bp.repo || (bp.github && bp.github.htmlUrl))) || '');
      p.gitee = normalizeRepo((distItem && distItem.gitee) || (cat && cat.gitee) || (bp && bp.gitee) || '');
      p.site = normalizeUrl((distItem && distItem.page) || '');
      p.online_demo = normalizeUrl((distItem && distItem.demo && distItem.demo.url) || '') || (baseCap && baseCap.url) || ('capability/' + slug + '.html');
      p.status = str((distItem && distItem.status) || (bp && bp.status) || (cat && cat.status) || 'active', 60);
      p.platform = str((distItem && distItem.platform) || (dl && dl.platform) || (cat && cat.platform) || '', 120);
      p.license = str((bp && bp.github && bp.github.license) || '', 60);
      if (bp && bp.github && bp.github.latestRelease) p.version = str(bp.github.latestRelease.tag || '', 40);
      else if (dl && dl.note) p.version = '';
      p.manual = false;
      p.base_refs = Array.from(new Set([slug, baseCap && baseCap.id, baseProj && baseProj.id, baseProj && baseProj.ref].filter(Boolean)));
      // classification: from base index first, else taxonomy
      if (baseCap && baseCap.l1) {
        p.l1 = baseCap.l1; p.l2 = baseCap.l2; p.l3 = baseCap.l3; p.path = [p.l1, p.l2, p.l3].join('|');
        p.conf = Number(baseCap.conf) || 0.9; p.signals = (baseCap.signals || []).slice(0, 6);
        p.keywords = Array.from(new Set([].concat(baseCap.keywords || [], p.tags || []))).slice(0, 30);
      } else if (baseProj && baseProj.l1) {
        p.l1 = baseProj.l1; p.l2 = baseProj.l2; p.l3 = baseProj.l3; p.path = [p.l1, p.l2, p.l3].join('|');
        p.conf = Number(baseProj.conf) || 0.85; p.signals = (baseProj.signals || []).slice(0, 6);
        p.keywords = Array.from(new Set([].concat(baseProj.keywords || [], p.tags || []))).slice(0, 30);
      } else if (tax) {
        const cls = tax.classify({ title: p.title + ' ' + p.title_en, text: [p.summary, p.tags.join(' '), p.repo].join(' '), kind: 'project', domain: p.domain, repo: p.repo, caps: p.caps, capPath: this.hub ? this.hub._capPath : null });
        p.l1 = cls.l1; p.l2 = cls.l2; p.l3 = cls.l3; p.path = cls.path.join('|'); p.conf = cls.conf; p.signals = cls.signals; p.keywords = Array.from(new Set([].concat(cls.keywords || [], p.tags || []))).slice(0, 30);
      }
      // channels from downloads.json
      if (dl) {
        p.channels = this._normLinks(dl.channels || [], 'other');
        // packages & derived demo packages
        let depList = [];
        for (let i = 0; i < (dl.deps || []).length; i++) {
          const dep = this._normDependency(dl.deps[i], i);
          if (dep) { this._upsertDependency(p, dep); depList.push(dep); }
        }
        const pkgList = dl.packages || [];
        for (let i = 0; i < pkgList.length; i++) {
          const pkg = this._normPackage(pkgList[i], i, slug, 'init');
          if (!pkg) continue;
          const isDemoPack = pkg.links.some((l) => /(^|\/)download\/demos\//i.test(l.url) || /demo/i.test((l.label_zh || '') + ' ' + (l.label_en || '')) || /demo/i.test(l.url));
          if (isDemoPack) {
            const d = this._normDemo({
              id: pkg.id.replace(/^[^-]+-/, '') || pkg.id,
              name: pkg.name, name_en: pkg.name_en, desc: pkg.desc, desc_en: pkg.desc_en,
              version: pkg.version, platform: pkg.platform, links: pkg.links,
              deps: depList.map((x) => x.id)
            }, i, slug, p, 'init');
            if (d) {
              // remove derived id slug prefix duplication
              d.id = slugify(pkg.id.replace(new RegExp('^' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-'), ''), d.id);
              d.source = 'init';
              this._upsertDemo(p, d);
            }
          } else {
            this._upsertPackage(p, pkg);
          }
        }
      }
      // screenshots from distribution
      if (distItem) {
        for (let i = 0; i < (distItem.screenshots || []).length; i++) {
          const s = distItem.screenshots[i];
          if (!s || !s.src) continue;
          const im = this._normImage({ id: (s.kind || 'shot') + '-' + sha1(s.src).slice(0, 10), src: s.src, title: s.title || distItem.title, title_en: s.title_en || '', source: 'init' }, slug, 'init', '');
          if (im) { im.source = 'init'; this._upsertImage(p, im); }
        }
        if (!p.summary && distItem.problem) p.summary = multiStr(distItem.problem, 2000);
      }
      // If no demo pack but distItem.demo points to online page, keep online_demo only
      // fallback dependencies text into keywords only (no object)
      p.source = 'init'; p.manual = false;
      p.created_at = (bp && bp.github && bp.github.createdAt) || null;
      p.updated_at = (bp && bp.github && (bp.github.pushedAt || bp.github.updatedAt)) || null;
      this._recalcStats(p);
      // preserve existing pushed data and enrich missing fields
      const prev = old.projects && old.projects[slug];
      if (prev && prev.manual) {
        p = this._mergeExistingProject(p, prev);
      }
      reg.projects[slug] = p;
      projectsWithDemo += p.stats.demos > 0 ? 1 : 0;
      demosTotal += p.stats.demos; packagesTotal += p.stats.packages; depsTotal += p.stats.dependencies;
      imagesTotal += p.stats.images; channelsTotal += p.stats.channels;
    }
    // preserve pushed projects that are not in init sources
    for (const slug of Object.keys(old.projects || {})) {
      if (!reg.projects[slug] && old.projects[slug] && old.projects[slug].manual) {
        const prev = old.projects[slug];
        this._recalcStats(prev);
        reg.projects[slug] = prev;
        projectsWithDemo += prev.stats.demos > 0 ? 1 : 0;
        demosTotal += prev.stats.demos; packagesTotal += prev.stats.packages; depsTotal += prev.stats.dependencies;
        imagesTotal += prev.stats.images; channelsTotal += prev.stats.channels;
      }
    }
    const stamp = nowIso();
    reg.initializedAt = stamp;
    reg.updated = stamp;
    reg.lastInit = {
      at: stamp, trigger: str(opts.trigger || 'manual', 40), duration_ms: Date.now() - t0,
      sources: {
        distribution: distCaps.length, catalog: (catalog.items || []).length,
        downloads: Object.keys(dlProjects).length, site_projects: bundleProjects.length,
        gallery: ((content && content.gallery) || []).length
      },
      counts: {
        projects: Object.keys(reg.projects).length, projects_with_demo: projectsWithDemo,
        demos: demosTotal, packages: packagesTotal, dependencies: depsTotal,
        images: imagesTotal, channels: channelsTotal
      }
    };
    try { this._applyAliases(reg); } catch (e) {}
    this.saveRegistry(reg);
    return { ok: true, registry: reg, stats: reg.lastInit.counts, lastInit: reg.lastInit, duration_ms: reg.lastInit.duration_ms };
  }

  _applyAliases(reg) {
    const map = safeJsonRead(path.join(this.dataDir, 'project-aliases.json'), {});
    if (!map || typeof map !== 'object') return reg;
    for (const [aliasRaw, canonRaw] of Object.entries(map)) {
      const alias = slugify(aliasRaw, '');
      const canonical = slugify(canonRaw, '');
      if (!alias || !canonical || alias === canonical) continue;
      const src = reg.projects[alias];
      let dst = reg.projects[canonical];
      if (!src) { if (dst) dst.aliases = Array.from(new Set([].concat(dst.aliases || [], alias))); continue; }
      if (!dst) {
        src.slug = canonical; src.id = canonical;
        src.aliases = Array.from(new Set([].concat(src.aliases || [], alias)));
        reg.projects[canonical] = src;
      } else {
        for (const im of (src.images || [])) this._upsertImage(dst, im);
        for (const d of (src.demos || [])) this._upsertDemo(dst, d);
        for (const pkg of (src.packages || [])) this._upsertPackage(dst, pkg);
        for (const dep of (src.dependencies || [])) this._upsertDependency(dst, dep);
        dst.channels = this._mergeLinks(dst.channels || [], src.channels || []);
        dst.aliases = Array.from(new Set([].concat(dst.aliases || [], src.aliases || [], alias)));
        ['summary', 'summary_en', 'repo', 'gitee', 'site', 'online_demo', 'version', 'license', 'platform'].forEach((k) => { if (!dst[k] && src[k]) dst[k] = src[k]; });
        this._recalcStats(dst);
      }
      delete reg.projects[alias];
    }
    return reg;
  }

  _mergeExistingProject(fresh, prev) {
    // preserve manual project fields, merge pushed assets on top of fresh init data
    const out = Object.assign({}, fresh);
    const keep = ['title', 'title_en', 'product', 'summary', 'summary_en', 'repo', 'gitee', 'site', 'status', 'version', 'license', 'platform', 'source', 'manual', 'pushed_at', 'base_refs', 'l1', 'l2', 'l3', 'path', 'conf', 'signals'];
    for (const k of keep) if (prev[k] != null && prev[k] !== '') out[k] = prev[k];
    out.tags = Array.from(new Set([].concat(fresh.tags || [], prev.tags || [])));
    out.keywords = Array.from(new Set([].concat(fresh.keywords || [], prev.keywords || [])));
    out.caps = Array.from(new Set([].concat(fresh.caps || [], prev.caps || [])));
    out.channels = this._mergeLinks(fresh.channels || [], prev.channels || []);
    out.dependencies = []; // push fresh deps first then pushed deps
    (fresh.dependencies || []).forEach((x) => this._upsertDependency(out, x));
    (prev.dependencies || []).forEach((x) => this._upsertDependency(out, x));
    out.packages = [];
    (fresh.packages || []).forEach((x) => this._upsertPackage(out, x));
    (prev.packages || []).forEach((x) => this._upsertPackage(out, x));
    out.demos = [];
    (fresh.demos || []).forEach((x) => this._upsertDemo(out, x));
    (prev.demos || []).forEach((x) => this._upsertDemo(out, x));
    out.images = [];
    (fresh.images || []).forEach((x) => this._upsertImage(out, x));
    (prev.images || []).forEach((x) => this._upsertImage(out, x));
    out.manual = true;
    out.source = 'init+push';
    out.updated_at = nowIso();
    return out;
  }

  /* ------------------------------------------------------------- bundle push */
  ingestBundle(payload, opts) {
    opts = opts || {};
    if (!payload || typeof payload !== 'object') throw new Error('bundle payload required');
    const rawProject = payload.project || payload.item || payload;
    if (!rawProject || typeof rawProject !== 'object') throw new Error('bundle.project required');
    const reg = this.registry();
    // locate project key
    const keyCandidates = [
      rawProject.id, rawProject.slug, rawProject.product, rawProject.name,
      rawProject.repo && repoBasename(rawProject.repo),
      rawProject.gitee && repoBasename(rawProject.gitee),
      rawProject.title, rawProject.title_en
    ].filter(Boolean);
    let slug = '';
    let existing = null;
    for (const k of keyCandidates) {
      existing = this._findProject(reg, k);
      if (existing) { slug = existing.slug; break; }
    }
    if (!slug) slug = slugify(rawProject.id || rawProject.slug || rawProject.product || rawProject.name || rawProject.title || rawProject.repo && repoBasename(rawProject.repo) || '', '');
    if (!slug) throw new Error('bundle.project requires id, slug, product, name, title or repo');
    const isNew = !(reg.projects[slug] || existing);
    const project = existing ? Object.assign({}, existing) : this._newProject(slug, 'push');
    project.packages = (project.packages || []).slice();
    project.demos = (project.demos || []).slice();
    project.dependencies = (project.dependencies || []).slice();
    project.images = (project.images || []).slice();
    project.channels = (project.channels || []).slice();
    // scalar fields from rawProject (preserve existing when omitted)
    const assign = (k, v, max) => { if (v != null && String(v).trim() !== '') project[k] = multiStr(v, max || 1000); };
    assign('title', rawProject.title || rawProject.name || rawProject.product || '');
    assign('title_en', rawProject.title_en || rawProject.name_en || '');
    assign('product', rawProject.product || rawProject.name || rawProject.product_name || '');
    assign('summary', rawProject.summary || rawProject.description || rawProject.desc || rawProject.text || '');
    assign('summary_en', rawProject.summary_en || rawProject.description_en || rawProject.desc_en || rawProject.text_en || '');
    if (!project.title) project.title = project.product || slug;
    if (!project.title_en) project.title_en = rawProject.name_en || project.title;
    if (!project.product) project.product = rawProject.name || project.title;
    if (!project.summary && rawProject.problem) project.summary = multiStr(rawProject.problem, 2000);
    assign('category', rawProject.category || rawProject.domain || '');
    if (rawProject.domain) project.domain = str(rawProject.domain, 40);
    else if (rawProject.category) project.domain = str(rawProject.category, 40);
    // 多类别：项目目录坐标（domain/branch 列表，可多值）+ 兼容单值 category/domain
    const bundleCats = normalizeCategoryList([
      ...asArray(rawProject.categories),
      ...asArray(payload.categories)
    ]);
    if (bundleCats.length) {
      project.categories = mergeCategoryLists(project.categories || [], bundleCats);
      if (!project.domain || bundleCats.length > 1) {
        const firstDomain = String(bundleCats[0] || '').split('/')[0];
        if (firstDomain) project.domain = str(firstDomain, 40);
      }
    }
    if (rawProject.repo || rawProject.repo_url) project.repo = normalizeRepo(rawProject.repo || rawProject.repo_url) || project.repo;
    if (rawProject.gitee || rawProject.gitee_url) project.gitee = normalizeRepo(rawProject.gitee || rawProject.gitee_url) || project.gitee;
    if (rawProject.site || rawProject.homepage) project.site = normalizeUrl(rawProject.site || rawProject.homepage) || project.site;
    if (rawProject.status) project.status = str(rawProject.status, 60);
    if (rawProject.version || rawProject.tag) project.version = str(rawProject.version || rawProject.tag, 60);
    if (rawProject.license) project.license = str(rawProject.license, 60);
    if (rawProject.platform) project.platform = str(rawProject.platform, 120);
    if (rawProject.online_demo || rawProject.demo_url) project.online_demo = normalizeUrl(rawProject.online_demo || rawProject.demo_url) || project.online_demo;
    const tagList = [].concat(asArray(rawProject.tags), asArray(rawProject.keywords), asArray(payload.tags));
    if (tagList.length) project.tags = Array.from(new Set([].concat(project.tags || [], tagList.map((x) => str(x, 80)).filter(Boolean)))).slice(0, 40);
    const capList = [].concat(asArray(rawProject.caps), asArray(rawProject.capabilities), asArray(payload.caps), rawProject.cap ? [rawProject.cap] : []);
    if (capList.length) project.caps = Array.from(new Set([].concat(project.caps || [], capList.map((x) => str(x, 80)).filter(Boolean)))).slice(0, 20);
    // explicit classification
    if (rawProject.path || rawProject.l3 || rawProject.l1) {
      let l1 = rawProject.l1 || '', l2 = rawProject.l2 || '', l3 = rawProject.l3 || '';
      if (rawProject.path) { const parts = String(rawProject.path).split('|'); l1 = parts[0] || l1; l2 = parts[1] || l2; l3 = parts[2] || l3; }
      const tax = this._tax();
      let ok = l1 && l2 && l3;
      if (ok && tax) { const r = tax.resolveL3(l3); if (!r || r.l1 !== l1 || r.l2 !== l2) ok = false; }
      if (ok) { project.l1 = l1; project.l2 = l2; project.l3 = l3; project.path = [l1, l2, l3].join('|'); }
    }
    // channels from payload.links / rawProject.channels / rawProject.links
    const channelLinks = this._normLinks([].concat(asArray(payload.links), asArray(rawProject.channels), asArray(rawProject.links)), 'other');
    if (channelLinks.length) this.upsertChannels(project, channelLinks);
    // auto-add repo links as channels
    const repoChannels = [];
    if (project.repo) repoChannels.push({ kind: 'github', url: project.repo, label_zh: 'GitHub 仓库', label_en: 'GitHub repository', meta_zh: '', meta_en: '', primary: false });
    if (project.gitee) repoChannels.push({ kind: 'gitee', url: project.gitee, label_zh: 'Gitee 仓库', label_en: 'Gitee repository', meta_zh: '', meta_en: '', primary: false });
    if (repoChannels.length) this.upsertChannels(project, repoChannels);
    // dependencies (project-level)
    const depDelta = { added: 0 };
    const beforeDeps = project.dependencies.length;
    for (let i = 0; i < asArray(payload.dependencies).length; i++) {
      const dep = this._normDependency(payload.dependencies[i], i);
      if (dep) this._upsertDependency(project, dep);
    }
    depDelta.added += Math.max(0, project.dependencies.length - beforeDeps);
    // demo dependencies may add more; count after all
    const beforePackages = project.packages.length;
    for (let i = 0; i < asArray(payload.packages).length; i++) {
      const pkg = this._normPackage(payload.packages[i], i, slug, 'push');
      if (pkg) { pkg.source = 'push'; pkg.added_at = nowIso(); this._upsertPackage(project, pkg); }
    }
    const beforeImages = project.images.length;
    const beforeDemos = project.demos.length;
    for (let i = 0; i < asArray(payload.demos).length; i++) {
      const demo = this._normDemo(payload.demos[i], i, slug, project, 'push');
      if (demo) { demo.source = 'push'; demo.added_at = nowIso(); this._upsertDemo(project, demo); }
    }
    // images (project-level); allow mapping to demo
    for (let i = 0; i < asArray(payload.images).length; i++) {
      const im = this._normImage(payload.images[i], slug, 'push', '');
      if (im) { im.source = 'push'; im.added_at = nowIso(); this._upsertImage(project, im); }
    }
    // optional payload.image_base64 single upload
    if (payload.image_base64) {
      const im = this._normImage({ image_base64: payload.image_base64, title: payload.title || project.title, title_en: payload.title_en || project.title_en, filename: payload.filename || '' }, slug, 'push', '');
      if (im) { im.source = 'push'; im.added_at = nowIso(); this._upsertImage(project, im); }
    }
    // classify: explicit path above wins; otherwise keep existing classification if exists, else classify
    if (!project.l1 || !project.l2 || !project.l3) {
      const extraText = [].concat(
        (project.packages || []).map((x) => x.name + ' ' + (x.desc || '')),
        (project.demos || []).map((x) => x.name + ' ' + (x.desc || '')),
        (project.dependencies || []).map((x) => x.name + ' ' + (x.desc || '')),
        project.tags || []
      ).join(' ');
      this._classify(project, extraText);
    } else if (!isNew && rawProject.path == null && rawProject.l3 == null && rawProject.l1 == null) {
      this._classify(project, [].concat((project.demos || []).map((x) => x.name), (project.packages || []).map((x) => x.name), (project.dependencies || []).map((x) => x.name)).join(' '));
    }
    // ensure keywords cover new assets
    const extraKw = extractKeywords([
      project.title, project.title_en, project.summary, project.summary_en, project.repo,
      (project.tags || []).join(' '), (project.demos || []).map((x) => x.name + ' ' + x.name_en).join(' '),
      (project.packages || []).map((x) => x.name + ' ' + x.name_en).join(' '),
      (project.dependencies || []).map((x) => x.name + ' ' + x.name_en).join(' ')
    ].join(' '), 18);
    project.keywords = Array.from(new Set([].concat(project.keywords || [], extraKw))).slice(0, 40);
    project.manual = true;
    project.source = existing && existing.source === 'init' ? 'init+push' : (existing && existing.source ? existing.source : 'push');
    if (project.source === 'init') project.source = 'init+push';
    project.pushed_at = nowIso();
    project.updated_at = project.pushed_at;
    if (rawProject.created_at) project.created_at = str(rawProject.created_at, 40);
    this._recalcStats(project);
    reg.projects[slug] = project;
    const added = {
      packages: Math.max(0, project.packages.length - beforePackages),
      demos: Math.max(0, project.demos.length - beforeDemos),
      dependencies: Math.max(0, project.dependencies.length - beforeDeps),
      images: Math.max(0, project.images.length - beforeImages)
    };
    reg.lastPush = {
      at: project.pushed_at, slug, title: project.title,
      added,
      totals: project.stats,
      version: project.version || '',
      trigger: str(opts.trigger || payload.trigger || 'zops', 40)
    };
    this.saveRegistry(reg);

    // write into dynamic feed / live stream so the site log reflects every push
    let feed = null;
    if (opts.feed !== false && this.siteData && typeof this.siteData.push === 'function') {
      const countsText = '累计 ' + project.stats.packages + ' 个包、' + project.stats.demos + ' 个 Demo、' + project.stats.dependencies + ' 项依赖、' + project.stats.images + ' 张图';
      const addedText = '新增 ' + added.packages + ' 个包、' + added.demos + ' 个 Demo、' + added.dependencies + ' 项依赖、' + added.images + ' 张图';
      const defaultTitle = (isNew ? '新项目入库：' : '项目资产更新：') + project.title;
      const defaultTitleEn = (isNew ? 'New project: ' : 'Project assets updated: ') + (project.title_en || project.title);
      const defaultSummary = (project.summary ? project.summary + ' ' : '') + '［' + addedText + '；' + countsText + '］';
      const defaultSummaryEn = (project.summary_en ? project.summary_en + ' ' : '') + '[' + added.packages + ' new packages, ' + added.demos + ' demos, ' + added.dependencies + ' deps, ' + added.images + ' images; totals: ' + project.stats.packages + '/' + project.stats.demos + '/' + project.stats.dependencies + '/' + project.stats.images + ']';
      try {
        const r = this.siteData.push({
          id: payload.feed_id || undefined,
          type: 'project',
          title: str(payload.title || defaultTitle, 160),
          title_en: str(payload.title_en || defaultTitleEn, 160),
          summary: str(payload.summary_note || defaultSummary, 1800),
          summary_en: str(payload.summary_note_en || defaultSummaryEn, 1800),
          text: str(payload.text || '', 1800),
          text_en: str(payload.text_en || '', 1800),
          tag: str(payload.tag || (project.version ? '项目资产 ' + project.version : '项目资产'), 40),
          tag_en: str(payload.tag_en || 'Project assets', 60),
          link: 'project.html?id=' + encodeURIComponent(slug),
          repo: project.repo || '', gitee: project.gitee || '',
          domain: project.domain || project.l1 || '', cap: slug,
          categories: mergeCategoryLists(
            ...(Array.isArray(project.categories) ? project.categories.map((c) => {
              const parts = String(c || '').split('/');
              const out = [parts[0]];
              if (parts[1] && /codec/i.test(parts[1])) out.push('codec');
              return out;
            }) : []),
            Array.isArray(payload.categories) ? payload.categories : []
          ),
          author: rawProject.author || 'Z-Studio 运营', author_en: 'Z-Studio Ops'
        }, this.webRoot);
        feed = { id: r.id, time: r.time, link: 'project.html?id=' + encodeURIComponent(slug) };
      } catch (e) { feed = { error: String(e && e.message || e) }; }
    }
    return {
      ok: true, type: 'bundle', id: project.slug, project: project.slug,
      title: project.title, title_en: project.title_en,
      path: project.path, l1: project.l1, l2: project.l2, l3: project.l3,
      categories: project.categories || [],
      added, totals: project.stats, feed, detail_url: 'project.html?id=' + encodeURIComponent(slug),
      updated: reg.updated
    };
  }

  /* --------------------------------------------------------------- asset upload */
  _decodeBase64(raw, maxBytes) {
    let s = String(raw == null ? '' : raw).trim();
    if (!s) throw new Error('content_base64 required');
    const m = /^data:([^;,]+)?;base64,(.+)$/is.exec(s);
    if (m) s = m[2];
    s = s.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/=_-]+$/.test(s)) throw new Error('invalid base64');
    let buf;
    try { buf = Buffer.from(s, 'base64'); } catch (e) { throw new Error('invalid base64'); }
    if (!buf || !buf.length) throw new Error('empty file');
    if (buf.length > (maxBytes || MAX_PACKAGE_BYTES)) throw new Error('file too large (max ' + Math.round((maxBytes || MAX_PACKAGE_BYTES) / 1024 / 1024) + 'MB)');
    return buf;
  }

  _imageInfo(buf, filename) {
    let ext = '';
    if (buf.length >= 12 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ext = 'png';
    else if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
    else if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') ext = 'webp';
    else if (buf.slice(0, 4).toString('ascii') === 'GIF8') ext = 'gif';
    if (!ext) {
      const fext = (path.extname(String(filename || '')).slice(1) || '').toLowerCase();
      if (IMG_EXT[fext]) ext = IMG_EXT[fext];
    }
    if (!ext) throw new Error('unsupported image type (png/jpg/webp/gif only)');
    return ext;
  }

  _saveUploadData(rawBase64, opts) {
    opts = opts || {};
    const kind = String(opts.kind || 'asset').toLowerCase();
    if (kind === 'image' || /^data:image\//i.test(String(rawBase64 || ''))) {
      const buf = this._decodeBase64(rawBase64, MAX_IMAGE_BYTES);
      const ext = this._imageInfo(buf, opts.filename);
      const dir = path.join(this.webRoot, 'assets', 'pushed');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = Date.now().toString(36);
      const safe = safeFilename(opts.filename || '', '') || ('image-' + stamp);
      const base = (path.basename(safe, path.extname(safe)).slice(0, 60) || ('image-' + stamp)) + '-' + crypto.randomBytes(3).toString('hex') + '.' + ext;
      fs.writeFileSync(path.join(dir, base), buf);
      return { kind: 'image', url: 'assets/pushed/' + base, filename: base, bytes: buf.length, sha256: sha256(buf), ext };
    }
    const buf = this._decodeBase64(rawBase64, MAX_PACKAGE_BYTES);
    const original = str(opts.filename || opts.name || '', 200);
    let ext = (path.extname(original).slice(1) || '').toLowerCase();
    if (PKG_EXT.indexOf(ext) < 0) throw new Error('unsupported package type: ' + (ext || 'no extension') + ' (allowed: ' + PKG_EXT.join('/') + ')');
    const slug = slugify(opts.slug || 'misc', 'misc');
    const dir = path.join(this.webRoot, 'download', 'pushed', slug);
    fs.mkdirSync(dir, { recursive: true });
    let safe = safeFilename(original, ext);
    if (safe.length > 120) safe = safe.slice(-110);
    const dest = path.join(dir, safe);
    let finalName = safe;
    if (fs.existsSync(dest)) {
      const b = path.basename(safe, path.extname(safe));
      finalName = b + '-' + sha1(buf).slice(0, 8) + path.extname(safe);
    }
    fs.writeFileSync(path.join(dir, finalName), buf);
    return { kind: kind === 'demo' ? 'demo' : 'package', url: 'download/pushed/' + slug + '/' + finalName, filename: finalName, bytes: buf.length, sha256: sha256(buf), ext };
  }

  saveAsset(payload, opts) {
    if (!payload || typeof payload !== 'object') throw new Error('asset payload required');
    const kindRaw = String(payload.kind || payload.type || 'package').toLowerCase();
    const kind = kindRaw === 'image' ? 'image' : (kindRaw === 'demo' || kindRaw === 'executable' || kindRaw === 'exe' ? 'demo' : 'package');
    const raw = payload.content_base64 || payload.file_base64 || payload.image_base64 || payload.data || '';
    if (!raw) throw new Error('content_base64 required');
    const saved = this._saveUploadData(raw, {
      kind,
      filename: payload.filename || payload.name || payload.file || '',
      slug: payload.slug || payload.project || ''
    });
    return Object.assign({ ok: true }, saved);
  }

  /* ------------------------------------------------------------------- hub bridge */
  _overlayIndex() {
    const reg = this.registry();
    const ver = this._version + '|' + (reg.updated || '') + '|' + Object.keys(reg.projects || {}).length;
    if (this._baseOverlay && this._baseOverlay.ver === ver) return this._baseOverlay.map;
    const map = new Map();
    for (const p of Object.values(reg.projects || {})) {
      if (!p) continue;
      const refs = new Set([p.slug, p.id].concat(p.aliases || [], p.base_refs || [], p.caps || []));
      for (const r of refs) if (r) map.set(String(r), p);
      if (p.repo) { map.set('repo:' + stripRepo(p.repo).toLowerCase(), p); map.set('repo:' + repoBasename(p.repo).toLowerCase(), p); }
      if (p.product) map.set('product:' + p.product.toLowerCase(), p);
    }
    this._baseOverlay = { ver, map };
    return map;
  }

  _matchProject(it) {
    if (!it) return null;
    const map = this._overlayIndex();
    const keys = [];
    if (it.kind === 'capability' || it.kind === 'project') {
      if (it.ref) keys.push(it.ref);
      if (it.id && it.id.indexOf(':') >= 0) keys.push(it.id.split(':').slice(1).join(':'));
      if (it.ref_repo) keys.push('repo:' + stripRepo(it.ref_repo).toLowerCase());
      if (it.repo && /github|gitee|^[A-Za-z0-9_.-]+\//.test(String(it.repo))) keys.push('repo:' + stripRepo(it.repo).toLowerCase());
      if (it.product) keys.push('product:' + String(it.product).toLowerCase());
      for (const t of (it.tags || [])) if (String(t).indexOf('detail:') === 0) keys.push(String(t).slice(7));
      if (it.url && /^capability\//.test(it.url)) keys.push(String(it.url).replace(/^capability\//, '').replace(/\.html.*$/, ''));
    }
    for (const k of keys) {
      const p = map.get(String(k)) || map.get(String(k).toLowerCase());
      if (p) return p;
    }
    return null;
  }

  overlayBaseItem(it) {
    if (!it || !this.hub) return it;
    if (it.kind !== 'capability' && it.kind !== 'project') return it;
    const p = this._matchProject(it);
    if (!p) return it;
    const out = Object.assign({}, it);
    out.bundle = { slug: p.slug, stats: p.stats, version: p.version || '', detail_url: 'project.html?id=' + encodeURIComponent(p.slug) };
    out.url = 'project.html?id=' + encodeURIComponent(p.slug);
    if (!out.image) {
      const im = (p.images || [])[0];
      if (im && im.src) { out.image = im.src; out.thumb = im.src; }
    }
    if (!out.github && p.repo) out.github = p.repo;
    if (!out.gitee && p.gitee) out.gitee = p.gitee;
    if (p.repo) out.repo = p.repo;
    out.keywords = Array.from(new Set([].concat(out.keywords || [], p.keywords || [], (p.tags || []).slice(0, 8), p.slug))).slice(0, 32);
    out.importance = Math.max(Number(out.importance) || 0.5, p.manual ? 0.78 : 0.68);
    return out;
  }

  _projectHubItem(p) {
    const im = (p.images || [])[0];
    const kw = Array.from(new Set([].concat(p.keywords || [], p.tags || [], [p.slug, p.product || '', repoBasename(p.repo || '')]))).filter(Boolean).slice(0, 32);
    return {
      id: 'bundle:' + p.slug, kind: 'project', ref: p.slug,
      title: p.title, title_en: p.title_en || p.title,
      summary: p.summary, summary_en: p.summary_en || p.summary,
      url: 'project.html?id=' + encodeURIComponent(p.slug),
      image: im ? im.src : '', thumb: im ? im.src : '',
      domain: p.domain || p.l1 || 'dev',
      l1: p.l1, l2: p.l2, l3: p.l3, path: p.path,
      tags: Array.from(new Set([].concat(['项目资产包'], p.tags || [], [p.slug]))).slice(0, 16),
      keywords: kw, conf: p.conf || 0.8,
      repo: p.repo || '', github: p.repo || '', gitee: p.gitee || '',
      date: p.pushed_at || p.updated_at || p.created_at || '',
      importance: p.manual ? 0.82 : 0.64,
      badges: ['开源项目', p.stats.demos ? (p.stats.demos + ' Demo') : (p.stats.packages ? (p.stats.packages + ' 包') : '项目')],
      source: 'autopilot', auto: true,
      bundle: { slug: p.slug, stats: p.stats, version: p.version || '', detail_url: 'project.html?id=' + encodeURIComponent(p.slug) }
    };
  }

  _demoHubItem(p, d) {
    const depNames = (d.dep_ids || []).map((id) => (p.dependencies || []).find((x) => x.id === id)).filter(Boolean).map((x) => x.name);
    const imgId = (d.image_ids || [])[0];
    const im = (imgId && (p.images || []).find((x) => x.id === imgId)) || ((p.images || [])[0]);
    const title = d.name || p.title;
    const summary = d.desc || p.summary || (depNames.length ? '依赖：' + depNames.join(' / ') : '');
    const kw = Array.from(new Set([].concat(
      extractKeywords([title, d.name_en || '', summary, depNames.join(' '), p.slug, p.title].join(' '), 14),
      [p.slug, 'demo', d.executable || '', repoBasename(p.repo || '')]
    ))).filter(Boolean).slice(0, 26);
    return {
      id: 'demo:' + p.slug + ':' + d.id, kind: 'demo', ref: p.slug + '/' + d.id,
      title: title, title_en: d.name_en || title,
      summary: summary, summary_en: d.desc_en || (summary === p.summary ? p.summary_en : '') || summary,
      url: 'project.html?id=' + encodeURIComponent(p.slug) + '#demo-' + encodeURIComponent(d.id),
      image: im ? im.src : '', thumb: im ? im.src : '',
      domain: p.domain || p.l1 || 'dev',
      l1: p.l1, l2: p.l2, l3: p.l3, path: p.path,
      tags: Array.from(new Set([].concat(['可运行 Demo', p.product || p.slug], depNames.slice(0, 4)))).slice(0, 12),
      keywords: kw, conf: p.conf || 0.8,
      repo: p.repo || '', github: p.repo || '', gitee: p.gitee || '',
      date: d.added_at || p.pushed_at || p.updated_at || '',
      importance: d.source === 'push' ? 0.76 : 0.66,
      badges: ['Demo', d.platform || 'Windows'].filter(Boolean),
      source: 'autopilot', auto: true,
      bundle: { slug: p.slug, demo_id: d.id, detail_url: 'project.html?id=' + encodeURIComponent(p.slug) + '#demo-' + encodeURIComponent(d.id), links: d.links || [], dep_ids: d.dep_ids || [] }
    };
  }

  _imageHubItem(p, im) {
    const title = im.title || (p.title + ' 截图');
    return {
      id: 'pushimg:' + p.slug + ':' + im.id, kind: 'image', ref: p.slug + '/' + im.id,
      title: title, title_en: im.title_en || title,
      summary: p.summary || '', summary_en: p.summary_en || '',
      url: 'project.html?id=' + encodeURIComponent(p.slug),
      image: im.src, thumb: im.src,
      domain: p.domain || p.l1 || 'dev',
      l1: p.l1, l2: p.l2, l3: p.l3, path: p.path,
      tags: ['项目截图', p.product || p.slug], keywords: Array.from(new Set([].concat(['截图', p.slug], p.keywords || []))).slice(0, 20),
      conf: p.conf || 0.8,
      repo: p.repo || '', github: p.repo || '', gitee: p.gitee || '',
      date: im.added_at || p.pushed_at || p.updated_at || '',
      importance: 0.44, badges: ['真实截图', p.product || p.slug],
      source: 'autopilot', auto: true,
      width: 1280, height: 800,
      bundle: { slug: p.slug, image_id: im.id, detail_url: 'project.html?id=' + encodeURIComponent(p.slug) }
    };
  }

  extraItems() {
    const reg = this.registry();
    const ver = this._version + '|' + (reg.updated || '');
    if (this._extraCache && this._extraCacheVersion === ver) return this._extraCache;
    const regProjects = Object.values(reg.projects || {});
    const base = this.hub ? this._hubBaseItems() : [];
    // ids that already exist in base index by project slug / image src
    const baseProjectRefs = new Set();
    const baseImageSrcs = new Set();
    const seenImageSrcs = new Set();
    for (const it of base) {
      if (it.kind === 'capability' || it.kind === 'project') {
        if (it.ref) baseProjectRefs.add(it.ref);
        if (it.url && /^capability\//.test(it.url)) baseProjectRefs.add(String(it.url).replace(/^capability\//, '').replace(/\.html.*$/, ''));
        if (it.ref_repo) baseProjectRefs.add(repoBasename(it.ref_repo));
        for (const t of (it.tags || [])) if (String(t).indexOf('detail:') === 0) baseProjectRefs.add(String(t).slice(7));
      }
      if (it.kind === 'image' && it.image) baseImageSrcs.add(it.image);
    }
    const out = [];
    for (const p of regProjects) {
      if (!p || !p.slug) continue;
      // add new project only when base index has no capability/project representing it
      const pRefs = [p.slug, p.id].concat(p.base_refs || [], p.caps || []).filter(Boolean);
      const exists = pRefs.some((r) => baseProjectRefs.has(r));
      if (!exists) out.push(this._projectHubItem(p));
      for (const d of (p.demos || [])) out.push(this._demoHubItem(p, d));
      for (const im of (p.images || [])) {
        if (im.source !== 'push') continue;
        if (baseImageSrcs.has(im.src)) continue;
        if (seenImageSrcs.has(im.src)) continue;
        seenImageSrcs.add(im.src);
        out.push(this._imageHubItem(p, im));
      }
    }
    this._extraCache = out;
    this._extraCacheVersion = ver;
    return out;
  }

  _hubBaseItems() {
    if (!this.hub) return [];
    try { return this.hub._items(); } catch (e) { return []; }
  }

  /* -------------------------------------------------------------------- read APIs */
  _enrichProject(p) {
    const out = JSON.parse(JSON.stringify(p || {}));
    const tax = this._tax();
    if (tax && out.l1) {
      const e = tax.enrich(out);
      out.l1_name = e.l1_name; out.l1_name_en = e.l1_name_en;
      out.l2_name = e.l2_name; out.l2_name_en = e.l2_name_en;
      out.l3_name = e.l3_name; out.l3_name_en = e.l3_name_en;
    }
    out.url = 'project.html?id=' + encodeURIComponent(out.slug || out.id || '');
    out.stats = out.stats || {};
    // convenience mirror links: ensure github/gitee visible even if no channels
    out.repo = out.repo || '';
    out.gitee = out.gitee || '';
    return out;
  }

  project(slug) {
    const reg = this.registry();
    let p = this._resolveProject(reg, slug);
    if (!p) return { ok: false, error: 'project_not_found', id: slug };
    const out = this._enrichProject(p);
    // 多项目截图共享：凡 image.projects / demo.projects 含本项目 slug（或别名）的，合并进本项目视图
    try {
      const selfKeys = new Set([p.slug, p.id].concat(p.aliases || [], p.base_refs || [], p.caps || []).map((x) => String(x).toLowerCase()));
      const imgIds = new Set((out.images || []).map((x) => x.id));
      const imgSrcs = new Set((out.images || []).map((x) => x.src));
      const demoIds = new Set((out.demos || []).map((x) => x.id));
      let addedShared = 0;
      const others = Object.values(reg.projects || {}).filter((x) => x && x.slug !== p.slug);
      for (const x of others) {
        const sharedDemos = [];
        for (const d of (x.demos || [])) {
          const dps = (d.projects || []).map((s) => String(s).toLowerCase());
          if (dps.some((k) => selfKeys.has(k))) sharedDemos.push(d);
        }
        for (const im of (x.images || [])) {
          const ips = (im.projects || []).map((s) => String(s).toLowerCase());
          const byDemo = sharedDemos.some((d) => (d.image_ids || []).indexOf(im.id) >= 0);
          if (!byDemo && !ips.some((k) => selfKeys.has(k))) continue;
          if (imgIds.has(im.id) || imgSrcs.has(im.src)) continue;
          out.images.push(Object.assign({}, im, { shared_from: x.slug }));
          imgIds.add(im.id); imgSrcs.add(im.src); addedShared++;
        }
        for (const d of sharedDemos) {
          if (demoIds.has(d.id)) continue;
          out.demos.push(Object.assign({}, d, { shared_from: x.slug }));
          demoIds.add(d.id); addedShared++;
        }
      }
      if (addedShared) {
        out.stats = Object.assign({}, out.stats || {}, { demos: (out.demos || []).length, images: (out.images || []).length });
      }
    } catch (e) {}
    const related = [];
    for (const x of Object.values(reg.projects || {})) {
      if (!x || x.slug === p.slug) continue;
      let score = 0;
      if (x.l3 && x.l3 === p.l3) score += 3;
      else if (x.l2 && x.l2 === p.l2) score += 2;
      else if (x.l1 && x.l1 === p.l1) score += 1;
      if (score > 0) related.push({ slug: x.slug, title: x.title, title_en: x.title_en, summary: x.summary, image: (x.images || [])[0] ? x.images[0].src : '', l1: x.l1, l2: x.l2, l3: x.l3, stats: x.stats, score, url: 'project.html?id=' + encodeURIComponent(x.slug) });
    }
    related.sort((a, b) => b.score - a.score || (b.stats && b.stats.demos || 0) - (a.stats && a.stats.demos || 0));
    return { ok: true, engine: 'content-autopilot', project: out, related: related.slice(0, 6), updated: reg.updated };
  }

  list(opts) {
    opts = opts || {};
    const reg = this.registry();
    const limit = Math.min(100, Math.max(1, parseInt(opts.limit || 12, 10) || 12));
    const sort = String(opts.sort || 'updated');
    let arr = Object.values(reg.projects || {}).filter(Boolean).map((p) => ({
      slug: p.slug, id: p.id || p.slug, title: p.title, title_en: p.title_en,
      summary: p.summary || '', summary_en: p.summary_en || '',
      product: p.product || '', version: p.version || '',
      repo: p.repo || '', gitee: p.gitee || '',
      image: (p.images || [])[0] ? p.images[0].src : '',
      l1: p.l1, l2: p.l2, l3: p.l3, path: p.path,
      manual: !!p.manual, source: p.source || 'init',
      stats: p.stats || { packages: 0, demos: 0, dependencies: 0, images: 0, channels: 0 },
      updated_at: p.pushed_at || p.updated_at || p.created_at || '',
      pushed_at: p.pushed_at || '',
      url: 'project.html?id=' + encodeURIComponent(p.slug)
    }));
    if (opts.source === 'push' || opts.manual === '1') arr = arr.filter((x) => x.manual);
    if (opts.l1) arr = arr.filter((x) => x.l1 === opts.l1);
    if (opts.q) {
      const q = String(opts.q).toLowerCase();
      arr = arr.filter((x) => (x.title + ' ' + x.title_en + ' ' + x.summary + ' ' + x.product + ' ' + x.slug).toLowerCase().indexOf(q) >= 0);
    }
    if (sort === 'name') arr.sort((a, b) => String(a.title).localeCompare(String(b.title)));
    else if (sort === 'demos') arr.sort((a, b) => (b.stats.demos || 0) - (a.stats.demos || 0));
    else if (sort === 'downloads') arr.sort((a, b) => ((b.stats.packages || 0) + (b.stats.channels || 0)) - ((a.stats.packages || 0) + (a.stats.channels || 0)));
    else arr.sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0) || ((b.manual ? 1 : 0) - (a.manual ? 1 : 0)));
    const total = arr.length;
    return { ok: true, engine: 'content-autopilot', total, count: Math.min(limit, total), items: arr.slice(0, limit), updated: reg.updated };
  }

  status() {
    const reg = this.registry();
    const projects = Object.values(reg.projects || {}).filter(Boolean);
    const agg = { projects: projects.length, pushed_projects: 0, projects_with_demos: 0, demos: 0, packages: 0, dependencies: 0, images: 0, channels: 0 };
    for (const p of projects) {
      if (p.manual) agg.pushed_projects++;
      const s = p.stats || {};
      if ((s.demos || 0) > 0) agg.projects_with_demos++;
      agg.demos += s.demos || 0; agg.packages += s.packages || 0;
      agg.dependencies += s.dependencies || 0; agg.images += s.images || 0; agg.channels += s.channels || 0;
    }
    return {
      ok: true, engine: 'content-autopilot',
      initialized: !!reg.initializedAt, initializedAt: reg.initializedAt || null,
      updated: reg.updated || null, lastInit: reg.lastInit || null, lastPush: reg.lastPush || null,
      // registry_entries：注册表原始条目数（未按 catalog canonical 去重）；
      // 去重后的 canonical 口径由 web.js 从 projectCatalog.build().counts 填入 canonical_catalog / site_pages / inventory_only。
      stats: agg, total_projects: projects.length, registry_entries: projects.length
    };
  }
}

module.exports = { ContentAutopilot, BUNDLE_TYPES };
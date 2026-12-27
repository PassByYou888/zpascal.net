'use strict';

/**
 * Z-Studio 网站侧动态运行数据生成器（2026-12-26，Z-Studio 2.11 数据统一到网站）。
 *
 * 定位：
 *   - Z-Studio 客户端启动时从 GET /api/zstudio/bootstrap.json 下载“关键运行数据”；
 *     客户端不再自带 repos/demos/models/knowledge/预览图 等数据，也不再把截图打进安装包。
 *   - 本模块在每次请求时动态组装：
 *       * 网站维护的 Z-Studio 数据集（forum/data/site-data/zstudio/dataset.json）
 *       * 下载规则（rules.json：download_packages / dependency_assets）
 *       * 实时站点动态（siteData.getBundle() 的 projects / updates）
 *   - 另提供命令行：`node lib/zstudio-data.js --status | --snapshot <file>`
 *     可随时把当前数据动态生成一份 bootstrap JSON 快照。
 *   - /forum/api/ops/zstudio（X-Ops-Token）供 运维端 的 zops 上传数据集与演示截图。
 */
const fs = require('fs');
const path = require('path');

const SCHEMA = 1;
const PRODUCT = 'Z-Studio';
const IMAGE_DIR_REL = 'assets/zstudio/demo';
const IMAGE_URL_PREFIX = '/' + IMAGE_DIR_REL + '/';
const IMAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/;

function emptyDataset() {
  return { version: '', updated_at: null, repos: [], demos: [], models: [], knowledge: [], images: [], demo_images: [] };
}

function emptyRules() {
  return { version: '', updated_at: null, download_packages: [], dependency_assets: [] };
}

function toArray(v) {
  return Array.isArray(v) ? v : [];
}

function normalizeImageUrl(img) {
  const rawUrl = String((img && img.url) || '').trim();
  if (rawUrl) {
    if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
    if (rawUrl.charAt(0) === '/') return rawUrl;
    if (/^assets\//i.test(rawUrl)) return '/' + rawUrl;
  }
  const src = String((img && img.source_url) || '').trim();
  if (src) {
    const m = /^https?:\/\/(?:www\.)?zpascal\.net(\/.*)$/i.exec(src);
    if (m) return m[1];
    if (/^https?:\/\//i.test(src)) return src;
  }
  const id = String((img && img.id) || '').trim();
  if (id) return IMAGE_URL_PREFIX + id + '.jpg';
  return '';
}

class ZStudioData {
  constructor(opts) {
    opts = opts || {};
    this.dataDir = opts.dataDir || path.join(process.cwd(), 'data', 'site-data', 'zstudio');
    this.webRoot = opts.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.siteData = opts.siteData || null;
    this.submissions = opts.submissions || null;
    this._cache = new Map();
  }

  file(name) {
    return path.join(this.dataDir, name);
  }

  readJsonCached(name, fallbackFactory) {
    const fp = this.file(name);
    let stat;
    try {
      stat = fs.statSync(fp);
    } catch (e) {
      this._cache.delete(name);
      return fallbackFactory();
    }
    const hit = this._cache.get(name);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value;
    let value;
    try {
      value = JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch (e) {
      value = fallbackFactory();
    }
    if (!value || typeof value !== 'object') value = fallbackFactory();
    this._cache.set(name, { mtimeMs: stat.mtimeMs, size: stat.size, value });
    return value;
  }

  dataset() {
    const d = this.readJsonCached('dataset.json', emptyDataset);
    const out = emptyDataset();
    out.version = String(d.version || '');
    out.updated_at = d.updated_at || null;
    out.repos = toArray(d.repos);
    out.demos = toArray(d.demos);
    out.models = toArray(d.models);
    out.knowledge = toArray(d.knowledge);
    out.images = toArray(d.images);
    out.demo_images = toArray(d.demo_images);
    return out;
  }

  rules() {
    const r = this.readJsonCached('rules.json', emptyRules);
    const out = emptyRules();
    out.version = String(r.version || '');
    out.updated_at = r.updated_at || null;
    out.download_packages = toArray(r.download_packages);
    out.dependency_assets = toArray(r.dependency_assets);
    return out;
  }

  imageDirAbs() {
    return path.join(this.webRoot, IMAGE_DIR_REL.replace(/\//g, path.sep));
  }

  countImageFiles() {
    try {
      return fs.readdirSync(this.imageDirAbs()).filter((n) => /\.(jpg|jpeg|png|webp|gif)$/i.test(n)).length;
    } catch (e) {
      return 0;
    }
  }

  bundleSections() {
    const bundle = this.siteData && typeof this.siteData.getBundle === 'function'
      ? this.siteData.getBundle()
      : { projects: { generatedAt: null, counts: {}, items: [] }, updates: { generatedAt: null, updated: null, items: [] } };
    const projects = bundle && bundle.projects && typeof bundle.projects === 'object'
      ? bundle.projects
      : { generatedAt: null, counts: {}, items: [] };
    const updates = bundle && bundle.updates && typeof bundle.updates === 'object'
      ? bundle.updates
      : { generatedAt: null, updated: null, items: [] };
    return { projects, updates };
  }

  buildBootstrap() {
    const ds = this.dataset();
    const rl = this.rules();
    const sec = this.bundleSections();
    const images = ds.images.map((img) => ({
      id: String(img.id || ''),
      repo_id: String(img.repo_id || ''),
      caption: String(img.caption || ''),
      mime: String(img.mime || 'image/jpeg'),
      width: Number(img.width || 0),
      height: Number(img.height || 0),
      bytes: Number(img.bytes || 0),
      kind: String(img.kind || ''),
      url: normalizeImageUrl(img)
    }));
    const userSubmissions = this.collectUserSubmissions();
    const counts = {
      repos: ds.repos.length,
      demos: ds.demos.length,
      models: ds.models.length,
      knowledge: ds.knowledge.length,
      images: images.length,
      demo_images: ds.demo_images.length,
      download_packages: rl.download_packages.length,
      dependency_assets: rl.dependency_assets.length,
      projects: toArray(sec.projects.items).length,
      updates: toArray(sec.updates.items).length,
      user_submissions: userSubmissions.length
    };
    const subStats = this.submissions && typeof this.submissions.stats === 'function' ? this.submissions.stats() : null;
    return {
      schema: SCHEMA,
      product: PRODUCT,
      dataset_version: ds.version || '',
      generated_at: new Date().toISOString(),
      site_base: '__SITE_ORIGIN__',
      site: {
        origin: '__SITE_ORIGIN__',
        account: { login: '/forum/login', register: '/forum/register', me: '/api/auth/me', tokens: '/api/auth/tokens', remember_days: [7, 30] },
        im: { page: '/im.html', bootstrap: '/api/im/bootstrap', stream: '/api/im/stream', messages: '/api/im/messages', auth: 'Bearer zsim_ token or session cookie' },
        push: { page: '/push.html', api: '/api/zstudio/submissions', permalink: '/submission.html?id=', auth: 'session cookie or Bearer token', all_registered_users: true, agreement_api: '/api/auth/push-agreement', agreement_required: true, paste_images: true, max_images: 4, max_image_mb: 4, paste_files: true, max_files: 4, max_file_mb: 4, review: 'Z 系 COO 每小时定时审核' },
        feeds: { rss: '/rss.xml', atom: '/feed.xml', atom_alias: '/atom.xml', json: '/feed.json', forum_rss: '/forum/feed.xml', sitemap: '/sitemap.xml', llms: '/llms.txt', hub: '/feeds.html' }
      },
      counts,
      meta: {
        dataset_version: ds.version || '',
        dataset_updated_at: ds.updated_at || null,
        rules_version: rl.version || '',
        rules_updated_at: rl.updated_at || null,
        image_base: IMAGE_DIR_REL,
        submission_updated_at: subStats ? subStats.updated_at : null,
        submissions_total: subStats ? subStats.published : userSubmissions.length,
        source: 'example.com'
      },
      repos: ds.repos,
      demos: ds.demos,
      models: ds.models,
      knowledge: ds.knowledge,
      images,
      demo_images: ds.demo_images,
      download_packages: rl.download_packages,
      dependency_assets: rl.dependency_assets,
      projects: sec.projects,
      updates: sec.updates,
      user_submissions: userSubmissions
    };
  }

  collectUserSubmissions(limit) {
    if (!this.submissions) return [];
    try {
      const r = this.submissions.list({ limit: limit || 200, status: 'published' });
      return (r && Array.isArray(r.items) ? r.items : []).map((s) => {
        try { return typeof this.submissions.bootstrapView === 'function' ? this.submissions.bootstrapView(s) : s; } catch (e) { return null; }
      }).filter(Boolean);
    } catch (e) { return []; }
  }

  statusPayload() {
    const ds = this.dataset();
    const rl = this.rules();
    const sec = this.bundleSections();
    let datasetBytes = 0;
    let rulesBytes = 0;
    try { datasetBytes = fs.statSync(this.file('dataset.json')).size; } catch (e) { datasetBytes = 0; }
    try { rulesBytes = fs.statSync(this.file('rules.json')).size; } catch (e) { rulesBytes = 0; }
    const subStats = this.submissions && typeof this.submissions.stats === 'function' ? this.submissions.stats() : { total: 0, published: 0, latest_at: null };
    return {
      ok: true,
      schema: SCHEMA,
      product: PRODUCT,
      data_dir: this.dataDir,
      image_dir: IMAGE_DIR_REL,
      image_url_prefix: IMAGE_URL_PREFIX,
      dataset_version: ds.version || '',
      dataset_updated_at: ds.updated_at || null,
      rules_version: rl.version || '',
      rules_updated_at: rl.updated_at || null,
      dataset_bytes: datasetBytes,
      rules_bytes: rulesBytes,
      image_files: this.countImageFiles(),
      counts: {
        repos: ds.repos.length,
        demos: ds.demos.length,
        models: ds.models.length,
        knowledge: ds.knowledge.length,
        images: ds.images.length,
        demo_images: ds.demo_images.length,
        download_packages: rl.download_packages.length,
        dependency_assets: rl.dependency_assets.length,
        projects: toArray(sec.projects.items).length,
        updates: toArray(sec.updates.items).length,
        user_submissions: subStats.published || 0
      },
      submissions: {
        total: subStats.total || 0,
        published: subStats.published || 0,
        by_l1: subStats.by_l1 || {},
        latest_at: subStats.latest_at || null,
        updated_at: subStats.updated_at || null
      },
      live_projects_generated_at: sec.projects.generatedAt || null,
      live_updates_updated: sec.updates.updated || null,
      checked_at: new Date().toISOString()
    };
  }

  writeJsonAtomic(name, obj) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const fp = this.file(name);
    const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, fp);
    this._cache.delete(name);
  }

  saveDataset(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const ds = emptyDataset();
    ds.version = String(src.version || new Date().toISOString().slice(0, 10));
    ds.updated_at = src.updated_at || new Date().toISOString();
    ds.repos = toArray(src.repos);
    ds.demos = toArray(src.demos);
    ds.models = toArray(src.models);
    ds.knowledge = toArray(src.knowledge);
    ds.images = toArray(src.images).map((img) => Object.assign({}, img, { url: normalizeImageUrl(img) }));
    ds.demo_images = toArray(src.demo_images);
    if (!ds.repos.length && !ds.demos.length) throw new Error('dataset is empty (repos/demos required)');
    this.writeJsonAtomic('dataset.json', ds);
    return {
      saved: true,
      version: ds.version,
      counts: {
        repos: ds.repos.length, demos: ds.demos.length, models: ds.models.length,
        knowledge: ds.knowledge.length, images: ds.images.length, demo_images: ds.demo_images.length
      }
    };
  }

  saveRules(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const rl = emptyRules();
    rl.version = String(src.version || new Date().toISOString().slice(0, 10));
    rl.updated_at = src.updated_at || new Date().toISOString();
    rl.download_packages = toArray(src.download_packages);
    rl.dependency_assets = toArray(src.dependency_assets);
    this.writeJsonAtomic('rules.json', rl);
    return { saved: true, version: rl.version, download_packages: rl.download_packages.length, dependency_assets: rl.dependency_assets.length };
  }

  saveImage(payload) {
    const src = payload || {};
    const rawId = String(src.id || src.filename || '').trim();
    const id = rawId.replace(/\.[A-Za-z0-9]+$/, '');
    if (!IMAGE_NAME_RE.test(id)) throw new Error('invalid image id: ' + rawId);
    let ext = String(src.ext || '').trim().toLowerCase().replace(/^\./, '');
    if (!ext || !/^(jpg|jpeg|png|webp|gif)$/.test(ext)) {
      const m = /\.([A-Za-z0-9]+)$/.exec(rawId);
      ext = m ? m[1].toLowerCase() : 'jpg';
    }
    if (ext === 'jpeg') ext = 'jpg';
    const b64 = String(src.data_base64 || '').replace(/^data:[^,]*,/, '');
    if (!b64) throw new Error('image data_base64 required');
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw new Error('empty image data');
    if (buf.length > 4 * 1024 * 1024) throw new Error('image too large (>4MB)');
    const dir = this.imageDirAbs();
    fs.mkdirSync(dir, { recursive: true });
    const fileName = id + '.' + ext;
    const fp = path.join(dir, fileName);
    const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, fp);
    return { id, file: fileName, url: IMAGE_URL_PREFIX + fileName, bytes: buf.length };
  }

  saveImages(list) {
    const out = { saved: 0, failed: [], urls: {} };
    for (const item of toArray(list)) {
      try {
        const r = this.saveImage(item);
        out.saved += 1;
        out.urls[r.id] = r.url;
      } catch (e) {
        out.failed.push({ id: item && (item.id || item.filename) || '', error: String(e && e.message || e) });
      }
    }
    return out;
  }

  snapshot(outFile) {
    const data = this.buildBootstrap();
    const json = JSON.stringify(data);
    if (outFile) {
      fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
      fs.writeFileSync(outFile, json, 'utf8');
    }
    return { bytes: Buffer.byteLength(json), counts: data.counts, outFile: outFile || null };
  }
}

module.exports = { ZStudioData, SCHEMA, PRODUCT, IMAGE_URL_PREFIX, normalizeImageUrl };

if (require.main === module) {
  const args = process.argv.slice(2);
  const dataDir = process.env.ZF_ZSTUDIO_DATA_DIR || path.join(process.env.ZF_SITE_DATA_DIR || path.join(__dirname, '..', 'data', 'site-data'), 'zstudio');
  const webRoot = process.env.ZF_WEBROOT || path.resolve(__dirname, '..', '..', 'wwwroot');
  const inst = new ZStudioData({ dataDir, webRoot, siteData: null });
  if (args.indexOf('--snapshot') >= 0) {
    const idx = args.indexOf('--snapshot');
    const out = args[idx + 1] || '';
    const r = inst.snapshot(out || null);
    console.log(JSON.stringify({ ok: true, mode: 'snapshot', bytes: r.bytes, counts: r.counts, out: r.outFile }));
  } else {
    console.log(JSON.stringify(inst.statusPayload(), null, 2));
  }
}
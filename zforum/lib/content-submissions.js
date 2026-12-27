'use strict';

/**
 * content-submissions.js — 注册用户投稿（推送到 Z-Studio）存储、图片落盘与自动分类。
 *
 * 定位：
 *   - 登录用户在前台 /push.html 粘贴图片、写文字、选分类后提交；
 *   - 本模块负责校验、图片落盘（webRoot/assets/uploads/submissions）、按站内三级分类器自动归类，
 *     并把投稿持久化到 <siteDataDir>/submissions.json；
 *   - ZStudioData.buildBootstrap() 会把公开投稿并入 /api/zstudio/bootstrap.json 的 user_submissions 字段，
 *     供 Z-Studio 下一步作为数据供给；ContentHub / FeedBuilder 同时把投稿纳入站内动态与 RSS/Atom。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanText, extractKeywords } = require('./content-taxonomy');

const MAX_TEXT = 6000;
const MAX_TITLE = 100;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_FILES = 4;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_FILE_BYTES = 12 * 1024 * 1024;
const MAX_ITEMS = 1000;
const PUBLIC_TEXT_LIMIT = 6000;
const BOOTSTRAP_TEXT_LIMIT = 3000;

const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

function nowIso() { return new Date().toISOString(); }
function sha1(s) { return crypto.createHash('sha1').update(String(s || ''), 'utf8').digest('hex'); }
function asInt(v, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max || 100000);
}
function slugId() {
  return 'sub-' + Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}
function cleanName(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, max || 80);
}
function detectImage(buf, declared) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  const head6 = buf.slice(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return { mime: 'image/gif', ext: 'gif' };
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}
function decodeImageInput(img) {
  if (!img || typeof img !== 'object') return { error: 'bad_image' };
  let raw = String(img.data_url || img.dataUrl || img.data_base64 || img.dataBase64 || '').trim();
  let declaredMime = String(img.mime || '').trim().toLowerCase();
  const m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(raw);
  if (m) {
    if (!declaredMime) declaredMime = String(m[1] || '').trim().toLowerCase();
    if (!m[2]) return { error: 'image_data_must_be_base64' };
    raw = m[3];
  }
  raw = raw.replace(/\s+/g, '');
  if (!raw) return { error: 'image_data_required' };
  if (!/^[A-Za-z0-9+/=]+$/.test(raw)) return { error: 'bad_image_base64' };
  let buf;
  try { buf = Buffer.from(raw, 'base64'); } catch (e) { return { error: 'bad_image_base64' }; }
  if (!buf || !buf.length) return { error: 'empty_image' };
  if (buf.length > MAX_IMAGE_BYTES) return { error: 'image_too_large' };
  const det = detectImage(buf, declaredMime);
  if (!det) return { error: 'unsupported_image_type' };
  if (declaredMime && /^image\//.test(declaredMime) && declaredMime !== det.mime && !(declaredMime === 'image/jpg' && det.mime === 'image/jpeg')) {
    // 以魔数为准，但拒绝把不支持的类型伪装成允许的图片
    if (!EXT_BY_MIME[declaredMime] && declaredMime !== 'image/jpg') return { error: 'unsupported_image_type' };
  }
  return {
    buf,
    mime: det.mime,
    ext: det.ext,
    bytes: buf.length,
    name: cleanName(img.name || img.filename || '', 80),
    width: asInt(img.width, 12000),
    height: asInt(img.height, 12000)
  };
}

function decodeFileInput(file) {
  if (!file || typeof file !== 'object') return { error: 'bad_file' };
  let raw = String(file.data_url || file.dataUrl || file.data_base64 || file.dataBase64 || '').trim();
  let declaredMime = String(file.mime || '').trim().toLowerCase();
  const m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(raw);
  if (m) {
    if (!declaredMime) declaredMime = String(m[1] || '').trim().toLowerCase();
    if (!m[2]) return { error: 'file_data_must_be_base64' };
    raw = m[3];
  }
  raw = raw.replace(/\s+/g, '');
  if (!raw) return { error: 'file_data_required' };
  if (!/^[A-Za-z0-9+/=]+$/.test(raw)) return { error: 'bad_file_base64' };
  let buf;
  try { buf = Buffer.from(raw, 'base64'); } catch (e) { return { error: 'bad_file_base64' }; }
  if (!buf || !buf.length) return { error: 'empty_file' };
  if (buf.length > MAX_FILE_BYTES) return { error: 'file_too_large' };
  const name = cleanName(file.name || file.filename || '', 120) || 'file';
  let ext = '';
  const em = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  if (em) ext = em[1].toLowerCase();
  if (!ext) {
    const mm = /^[a-z0-9.+-]+\/([a-z0-9.+-]+)$/.exec(declaredMime);
    ext = mm ? mm[1].replace(/[^a-z0-9]/g, '').slice(0, 10) : 'bin';
    if (!ext) ext = 'bin';
  }
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(declaredMime) ? declaredMime.slice(0, 120) : 'application/octet-stream';
  return { buf, mime, ext, bytes: buf.length, name };
}

function emptyStore() {
  return { version: 1, seq: 0, updated_at: null, submissions: [] };
}

class ContentSubmissions {
  constructor(opts) {
    opts = opts || {};
    this.webRoot = opts.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.dataDir = opts.dataDir || path.join(this.webRoot, '..', 'forum', 'data', 'site-data');
    this.file = path.join(this.dataDir, 'submissions.json');
    this.uploadRel = 'assets/uploads/submissions';
    this.uploadDir = path.join(this.webRoot, this.uploadRel.replace(/\//g, path.sep));
    this.fileDir = opts.fileDir || path.join(this.dataDir, '..', 'submission-files');
    this.taxonomy = opts.taxonomy || null;
    this.origin = String(opts.origin || 'https://example.com').replace(/\/+$/, '');
    this._data = null;
    this._mtime = 0;
  }

  _load() {
    let st = null;
    try { st = fs.statSync(this.file); } catch (e) { st = null; }
    if (!st) {
      if (!this._data) this._data = emptyStore();
      return this._data;
    }
    if (this._data && st.mtimeMs === this._mtime) return this._data;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!parsed || typeof parsed !== 'object') throw new Error('bad submissions file');
      this._data = {
        version: 1,
        seq: Number(parsed.seq) || 0,
        updated_at: parsed.updated_at || null,
        submissions: Array.isArray(parsed.submissions) ? parsed.submissions : []
      };
    } catch (e) {
      this._data = emptyStore();
    }
    this._mtime = st.mtimeMs;
    return this._data;
  }

  _save(data) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.file + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
    fs.renameSync(tmp, this.file);
    const st = fs.statSync(this.file);
    this._mtime = st.mtimeMs;
    this._data = data;
  }

  _classify(title, text, userL3) {
    let cls;
    let auto = null;
    const tax = this.taxonomy;
    if (tax && typeof tax.classify === 'function') {
      auto = tax.classify({ title, text, kind: 'community' });
      if (typeof tax.enrich === 'function') auto = tax.enrich(auto);
      const validUser = userL3 && typeof tax.resolveL3 === 'function' ? tax.resolveL3(userL3) : null;
      if (validUser) {
        cls = tax.classify({ title, text, kind: 'community', hint_l3: validUser.l3 });
        cls.user_selected = true;
        cls.hint_l3 = validUser.l3;
      } else {
        cls = auto;
        cls.user_selected = false;
        cls.hint_l3 = '';
      }
      if (typeof tax.enrich === 'function') cls = tax.enrich(cls);
    } else {
      cls = { l1: 'platform', l2: 'platform-community', l3: 'community-qa', path: ['platform', 'platform-community', 'community-qa'], conf: 0.3, signals: ['fallback'], keywords: extractKeywords(title + ' ' + text, 10), user_selected: false, hint_l3: '' };
    }
    return {
      l1: String(cls.l1 || 'platform'),
      l2: String(cls.l2 || 'platform-community'),
      l3: String(cls.l3 || 'community-qa'),
      path: Array.isArray(cls.path) ? cls.path.slice(0, 3) : [cls.l1, cls.l2, cls.l3],
      conf: Number(cls.conf) || 0,
      signals: Array.isArray(cls.signals) ? cls.signals.slice(0, 6) : [],
      keywords: Array.isArray(cls.keywords) ? cls.keywords.slice(0, 10) : [],
      user_selected: !!cls.user_selected,
      hint_l3: cls.hint_l3 || '',
      l1_name: cls.l1_name || '',
      l1_name_en: cls.l1_name_en || '',
      l2_name: cls.l2_name || '',
      l2_name_en: cls.l2_name_en || '',
      l3_name: cls.l3_name || '',
      l3_name_en: cls.l3_name_en || '',
      auto: auto ? { l1: auto.l1, l2: auto.l2, l3: auto.l3, l1_name: auto.l1_name || auto.l1, l1_name_en: auto.l1_name_en || auto.l1_name || auto.l1, l2_name: auto.l2_name || auto.l2, l2_name_en: auto.l2_name_en || auto.l2_name || auto.l2, l3_name: auto.l3_name || auto.l3, l3_name_en: auto.l3_name_en || auto.l3_name || auto.l3, conf: Number(auto.conf) || 0, signals: (auto.signals || []).slice(0, 4) } : null
    };
  }

  _publicCore(s, opts) {
    opts = opts || {};
    const textLimit = opts.bootstrap ? BOOTSTRAP_TEXT_LIMIT : PUBLIC_TEXT_LIMIT;
    const author = s.author || {};
    return {
      id: s.id,
      title: s.title,
      text: String(s.text || '').slice(0, textLimit),
      created_at: s.created_at,
      updated_at: s.updated_at || s.created_at,
      status: s.status || 'published',
      source: 'user_submission',
      url: s.url || ('/submission.html?id=' + encodeURIComponent(s.id)),
      author: {
        id: author.id || null,
        username: author.username || '',
        displayName: author.displayName || author.username || ''
      },
      images: Array.isArray(s.images) ? s.images.map((im) => ({ url: im.url, mime: im.mime, width: im.width || 0, height: im.height || 0 })) : [],
      files: Array.isArray(s.files) ? s.files.map((f) => ({
        id: f.key,
        name: f.name || 'file',
        mime: f.mime || 'application/octet-stream',
        bytes: Number(f.bytes) || 0,
        url: '/api/zstudio/submissions/' + encodeURIComponent(s.id) + '/files/' + encodeURIComponent(f.key)
      })) : [],
      l1: s.l1, l2: s.l2, l3: s.l3,
      path: s.path || [s.l1, s.l2, s.l3],
      l1_name: s.l1_name || '', l1_name_en: s.l1_name_en || '',
      l2_name: s.l2_name || '', l2_name_en: s.l2_name_en || '',
      l3_name: s.l3_name || '', l3_name_en: s.l3_name_en || '',
      conf: Number(s.conf) || 0,
      signals: s.signals || [],
      keywords: s.keywords || [],
      user_selected: !!s.user_selected,
      hint_l3: s.hint_l3 || '',
      auto: s.auto || null
    };
  }

  publicView(s) {
    if (!s) return null;
    return this._publicCore(s, {});
  }

  bootstrapView(s) {
    if (!s) return null;
    const v = this._publicCore(s, { bootstrap: true });
    // 对 Z-Studio 侧提供绝对 URL，桌面客户端无需再拼站点域名
    v.url_abs = this.origin + v.url;
    v.images = v.images.map((im) => Object.assign({}, im, { url_abs: /^https?:/i.test(im.url) ? im.url : (this.origin + im.url) }));
    v.files = (v.files || []).map((f) => Object.assign({}, f, { url_abs: /^https?:/i.test(f.url) ? f.url : (this.origin + f.url) }));
    return v;
  }

  list(opts) {
    opts = opts || {};
    const data = this._load();
    const status = opts.status == null ? 'published' : String(opts.status);
    const l1 = String(opts.l1 || '');
    const l2 = String(opts.l2 || '');
    const l3 = String(opts.l3 || '');
    const authorId = Number(opts.authorId || 0);
    let items = data.submissions.slice();
    items = items.filter((s) => {
      if (!s) return false;
      if (status && status !== 'all' && (s.status || 'published') !== status) return false;
      if (l1 && s.l1 !== l1) return false;
      if (l2 && s.l2 !== l2) return false;
      if (l3 && s.l3 !== l3) return false;
      if (authorId && Number(s.author && s.author.id) !== authorId) return false;
      return true;
    });
    items.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const total = items.length;
    const limit = Math.max(1, Math.min(Number(opts.limit) || 20, 100));
    const offset = Math.max(0, Number(opts.offset) || 0);
    return { total, limit, offset, items: items.slice(offset, offset + limit) };
  }

  get(id) {
    const sid = String(id || '').trim();
    if (!sid) return null;
    const data = this._load();
    return data.submissions.find((s) => s && s.id === sid) || null;
  }

  stats() {
    const data = this._load();
    const byL1 = {};
    let published = 0;
    let latest = null;
    for (const s of data.submissions) {
      if (!s || (s.status || 'published') !== 'published') continue;
      published += 1;
      byL1[s.l1] = (byL1[s.l1] || 0) + 1;
      if (!latest || String(s.created_at || '') > String(latest)) latest = s.created_at;
    }
    return {
      total: data.submissions.length,
      published,
      by_l1: byL1,
      latest_at: latest,
      updated_at: data.updated_at || null
    };
  }

  /**
   * Create a submission from a logged-in forum user.
   * Payload: { title?, text, l3? / category?, images?: [{name,mime,data_base64|data_url,width?,height?}] }
   * Throws Error with .code on validation failure.
   */
  create(user, payload) {
    if (!user || !user.id) {
      const e = new Error('login_required'); e.code = 'login_required'; throw e;
    }
    payload = payload && typeof payload === 'object' ? payload : {};
    const text = cleanText(payload.text, MAX_TEXT);
    let title = cleanText(payload.title, MAX_TITLE);
    if (!text || text.length < 2) {
      const e = new Error('text_required'); e.code = 'text_required'; throw e;
    }
    if (!title) {
      const first = text.split(/\r?\n/).map((x) => x.replace(/^[#>\-*\s]+/, '').trim()).find((x) => x.length > 0) || '';
      title = cleanText(first || text, 80);
    }
    if (title.length < 2) title = cleanText(text, 80) || '用户投稿';
    const userL3 = cleanText(payload.l3 || payload.category || '', 80);
    const rawImages = Array.isArray(payload.images) ? payload.images : [];
    if (rawImages.length > MAX_IMAGES) {
      const e = new Error('too_many_images'); e.code = 'too_many_images'; throw e;
    }
    const decoded = [];
    let totalBytes = 0;
    for (let i = 0; i < rawImages.length; i++) {
      const r = decodeImageInput(rawImages[i]);
      if (r.error) {
        const e = new Error(r.error); e.code = r.error; e.index = i; throw e;
      }
      totalBytes += r.bytes;
      if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
        const e = new Error('images_total_too_large'); e.code = 'images_total_too_large'; throw e;
      }
      decoded.push(r);
    }
    const rawFiles = Array.isArray(payload.files) ? payload.files : [];
    if (rawFiles.length > MAX_FILES) {
      const e = new Error('too_many_files'); e.code = 'too_many_files'; throw e;
    }
    const decodedFiles = [];
    let filesTotalBytes = 0;
    for (let i = 0; i < rawFiles.length; i++) {
      const r = decodeFileInput(rawFiles[i]);
      if (r.error) {
        const e = new Error(r.error); e.code = r.error; e.index = i; throw e;
      }
      filesTotalBytes += r.bytes;
      if (filesTotalBytes > MAX_TOTAL_FILE_BYTES) {
        const e = new Error('files_total_too_large'); e.code = 'files_total_too_large'; throw e;
      }
      decodedFiles.push(r);
    }

    const id = slugId();
    const createdAt = nowIso();
    const classification = this._classify(title, text, userL3);
    const savedFiles = [];
    const images = [];
    const files = [];
    try {
      if (decoded.length) fs.mkdirSync(this.uploadDir, { recursive: true });
      for (let i = 0; i < decoded.length; i++) {
        const im = decoded[i];
        const fileName = id + '-' + (i + 1) + '.' + im.ext;
        const abs = path.join(this.uploadDir, fileName);
        fs.writeFileSync(abs, im.buf);
        savedFiles.push(abs);
        images.push({
          url: '/' + this.uploadRel + '/' + fileName,
          mime: im.mime,
          bytes: im.bytes,
          width: im.width || 0,
          height: im.height || 0,
          name: im.name || ''
        });
      }
      if (decodedFiles.length) fs.mkdirSync(this.fileDir, { recursive: true });
      for (let i = 0; i < decodedFiles.length; i++) {
        const df = decodedFiles[i];
        const key = 'f' + crypto.randomBytes(6).toString('hex');
        const fileName = id + '-' + key + '.' + df.ext;
        const abs = path.join(this.fileDir, fileName);
        try { fs.writeFileSync(abs, df.buf); } catch (we) {
          const fe = new Error('file_save_failed'); fe.code = 'file_save_failed'; throw fe;
        }
        savedFiles.push(abs);
        files.push({
          key,
          name: df.name,
          mime: df.mime,
          bytes: df.bytes,
          ext: df.ext,
          file: fileName
        });
      }
    } catch (e) {
      for (const f of savedFiles) { try { fs.unlinkSync(f); } catch (e2) { /* ignore */ } }
      const code = e && e.code === 'file_save_failed' ? 'file_save_failed' : 'image_save_failed';
      const err = new Error(code); err.code = code; throw err;
    }

    const author = {
      id: Number(user.id),
      username: String(user.username || ''),
      displayName: String(user.displayName || user.username || '')
    };
    const submission = {
      id,
      seq: 0,
      created_at: createdAt,
      updated_at: createdAt,
      status: 'pending',
      title,
      text,
      author,
      images,
      files,
      push_agreement_version: String(user.pushAgreementVersion || ''),
      push_agreement_at: user.pushAgreementAt || null,
      l1: classification.l1,
      l2: classification.l2,
      l3: classification.l3,
      path: classification.path,
      l1_name: classification.l1_name,
      l1_name_en: classification.l1_name_en,
      l2_name: classification.l2_name,
      l2_name_en: classification.l2_name_en,
      l3_name: classification.l3_name,
      l3_name_en: classification.l3_name_en,
      conf: classification.conf,
      signals: classification.signals,
      keywords: classification.keywords,
      user_selected: classification.user_selected,
      hint_l3: classification.hint_l3,
      auto: classification.auto,
      url: '/submission.html?id=' + encodeURIComponent(id),
      content_hash: sha1(title + '\n' + text).slice(0, 16)
    };

    const data = this._load();
    data.seq = (Number(data.seq) || 0) + 1;
    submission.seq = data.seq;
    data.submissions.unshift(submission);
    if (data.submissions.length > MAX_ITEMS) data.submissions.length = MAX_ITEMS;
    data.updated_at = createdAt;
    this._save(data);
    return submission;
  }

  /** 先审后发：设置投稿审核状态（pending / published / rejected），记录审核时间、审核人、备注与检查项。 */
  setReview(id, status, info) {
    const data = this._load();
    const idx = data.submissions.findIndex((x) => x && x.id === id);
    if (idx < 0) return { ok: false, error: 'submission_not_found' };
    const next = String(status || '');
    if (next !== 'pending' && next !== 'published' && next !== 'rejected') return { ok: false, error: 'bad_status' };
    const sub = data.submissions[idx];
    const at = nowIso();
    sub.status = next;
    sub.reviewed_at = at;
    sub.reviewed_by = String((info && info.by) || 'zcoo').slice(0, 60);
    sub.review_note = String((info && info.note) || '').slice(0, 500);
    if (info && info.checks && typeof info.checks === 'object') sub.review_checks = info.checks;
    sub.updated_at = at;
    data.updated_at = at;
    this._save(data);
    return { ok: true, submission: sub };
  }

  _isOwner(s, user) {
    if (!s || !user || !user.id) return false;
    return Number(user.id) === Number(s.author && s.author.id) || user.role === 'admin';
  }

  _unlinkImage(im) {
    if (!im || !im.url) return;
    try {
      const base = path.basename(String(im.url || ''));
      if (!base) return;
      const abs = path.join(this.uploadDir, base);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (e) { /* ignore */ }
  }

  _imageBytes(im) {
    if (im && Number(im.bytes) > 0) return Number(im.bytes);
    try {
      const base = path.basename(String((im && im.url) || ''));
      if (base) return fs.statSync(path.join(this.uploadDir, base)).size;
    } catch (e) { /* ignore */ }
    return 0;
  }

  _fileAbs(f) {
    if (!f || !f.file) return '';
    const base = path.basename(String(f.file || ''));
    if (!base) return '';
    return path.join(this.fileDir, base);
  }

  _unlinkFile(f) {
    try {
      const abs = this._fileAbs(f);
      if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch (e) { /* ignore */ }
  }

  _fileBytes(f) {
    if (f && Number(f.bytes) > 0) return Number(f.bytes);
    try {
      const abs = this._fileAbs(f);
      if (abs) return fs.statSync(abs).size;
    } catch (e) { /* ignore */ }
    return 0;
  }

  /** 读取投稿附件（下载接口用）；sub 需为调用方已取到的投稿记录。 */
  getFile(sub, key) {
    if (!sub || !Array.isArray(sub.files)) return { ok: false, error: 'file_not_found' };
    const k = String(key || '');
    const f = sub.files.find((x) => x && x.key === k);
    if (!f) return { ok: false, error: 'file_not_found' };
    try {
      const abs = this._fileAbs(f);
      if (!abs) return { ok: false, error: 'file_not_found' };
      const buf = fs.readFileSync(abs);
      return { ok: true, file: f, buf };
    } catch (e) {
      return { ok: false, error: 'file_not_found' };
    }
  }

  /**
   * Update an existing submission. Only the author (or admin) may edit.
   * Payload mirrors create(), plus keep_images?: string[] — existing image URLs to keep;
   * any existing image not listed is removed from disk. images[] holds newly added images.
   * Omitting keep_images keeps all existing images. Throws Error with .code on failure.
   */
  update(id, user, payload) {
    if (!user || !user.id) { const e = new Error('login_required'); e.code = 'login_required'; throw e; }
    payload = payload && typeof payload === 'object' ? payload : {};
    const data = this._load();
    const idx = data.submissions.findIndex((s) => s && s.id === id);
    if (idx < 0) { const e = new Error('submission_not_found'); e.code = 'submission_not_found'; throw e; }
    const s = data.submissions[idx];
    if (!this._isOwner(s, user)) { const e = new Error('forbidden'); e.code = 'forbidden'; throw e; }

    const text = cleanText(payload.text !== undefined ? payload.text : s.text, MAX_TEXT);
    let title = cleanText(payload.title !== undefined ? payload.title : s.title, MAX_TITLE);
    if (!text || text.length < 2) { const e = new Error('text_required'); e.code = 'text_required'; throw e; }
    if (!title) {
      const first = text.split(/\r?\n/).map((x) => x.replace(/^[#>\-*\s]+/, '').trim()).find((x) => x.length > 0) || '';
      title = cleanText(first || text, 80);
    }
    if (title.length < 2) title = cleanText(text, 80) || '用户投稿';
    const userL3 = (payload.l3 !== undefined || payload.category !== undefined)
      ? cleanText(payload.l3 || payload.category || '', 80)
      : (s.user_selected ? cleanText(s.hint_l3 || '', 80) : '');

    const oldImages = Array.isArray(s.images) ? s.images : [];
    const oldByUrl = new Map();
    for (const im of oldImages) if (im && im.url) oldByUrl.set(String(im.url), im);
    let keep = [];
    if (payload.keep_images !== undefined) {
      const rawKeep = Array.isArray(payload.keep_images) ? payload.keep_images : [];
      const seen = new Set();
      for (const u of rawKeep) {
        const k = String(u || '');
        if (oldByUrl.has(k) && !seen.has(k)) { seen.add(k); keep.push(oldByUrl.get(k)); }
      }
    } else {
      keep = oldImages.slice();
    }
    const rawImages = Array.isArray(payload.images) ? payload.images : [];
    if (keep.length + rawImages.length > MAX_IMAGES) {
      const e = new Error('too_many_images'); e.code = 'too_many_images'; throw e;
    }
    let totalBytes = 0;
    for (const im of keep) totalBytes += this._imageBytes(im);
    const decoded = [];
    for (let i = 0; i < rawImages.length; i++) {
      const r = decodeImageInput(rawImages[i]);
      if (r.error) { const e = new Error(r.error); e.code = r.error; e.index = i; throw e; }
      totalBytes += r.bytes;
      if (totalBytes > MAX_TOTAL_IMAGE_BYTES) {
        const e = new Error('images_total_too_large'); e.code = 'images_total_too_large'; throw e;
      }
      decoded.push(r);
    }

    const oldFiles = Array.isArray(s.files) ? s.files : [];
    const oldFileByKey = new Map();
    for (const f of oldFiles) if (f && f.key) oldFileByKey.set(String(f.key), f);
    let keepFiles = [];
    if (payload.keep_files !== undefined) {
      const rawKeepFiles = Array.isArray(payload.keep_files) ? payload.keep_files : [];
      const seenFiles = new Set();
      for (const x of rawKeepFiles) {
        let k = String(x || '');
        const fm = /\/files\/([A-Za-z0-9_-]{2,48})(?:[?#].*)?$/.exec(k);
        if (fm) k = fm[1];
        if (oldFileByKey.has(k) && !seenFiles.has(k)) { seenFiles.add(k); keepFiles.push(oldFileByKey.get(k)); }
      }
    } else {
      keepFiles = oldFiles.slice();
    }
    const rawFiles = Array.isArray(payload.files) ? payload.files : [];
    if (keepFiles.length + rawFiles.length > MAX_FILES) {
      const e = new Error('too_many_files'); e.code = 'too_many_files'; throw e;
    }
    let filesTotalBytes = 0;
    for (const f of keepFiles) filesTotalBytes += this._fileBytes(f);
    const decodedFiles = [];
    for (let i = 0; i < rawFiles.length; i++) {
      const r = decodeFileInput(rawFiles[i]);
      if (r.error) { const e = new Error(r.error); e.code = r.error; e.index = i; throw e; }
      filesTotalBytes += r.bytes;
      if (filesTotalBytes > MAX_TOTAL_FILE_BYTES) {
        const e = new Error('files_total_too_large'); e.code = 'files_total_too_large'; throw e;
      }
      decodedFiles.push(r);
    }

    const updatedAt = nowIso();
    const classification = this._classify(title, text, userL3);
    const savedFiles = [];
    const newImages = [];
    const newFiles = [];
    try {
      if (decoded.length) fs.mkdirSync(this.uploadDir, { recursive: true });
      const tag = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
      for (let i = 0; i < decoded.length; i++) {
        const im = decoded[i];
        const fileName = s.id + '-u' + tag + '-' + (i + 1) + '.' + im.ext;
        const abs = path.join(this.uploadDir, fileName);
        fs.writeFileSync(abs, im.buf);
        savedFiles.push(abs);
        newImages.push({
          url: '/' + this.uploadRel + '/' + fileName,
          mime: im.mime,
          bytes: im.bytes,
          width: im.width || 0,
          height: im.height || 0,
          name: im.name || ''
        });
      }
      if (decodedFiles.length) fs.mkdirSync(this.fileDir, { recursive: true });
      for (let i = 0; i < decodedFiles.length; i++) {
        const df = decodedFiles[i];
        const key = 'f' + crypto.randomBytes(6).toString('hex');
        const fileName = s.id + '-u' + tag + '-' + key + '.' + df.ext;
        const abs = path.join(this.fileDir, fileName);
        try { fs.writeFileSync(abs, df.buf); } catch (we) {
          const fe = new Error('file_save_failed'); fe.code = 'file_save_failed'; throw fe;
        }
        savedFiles.push(abs);
        newFiles.push({ key, name: df.name, mime: df.mime, bytes: df.bytes, ext: df.ext, file: fileName });
      }
    } catch (e) {
      for (const f of savedFiles) { try { fs.unlinkSync(f); } catch (e2) { /* ignore */ } }
      const code = e && e.code === 'file_save_failed' ? 'file_save_failed' : 'image_save_failed';
      const err = new Error(code); err.code = code; throw err;
    }

    const images = keep.map((im) => ({
      url: im.url, mime: im.mime, bytes: this._imageBytes(im),
      width: im.width || 0, height: im.height || 0, name: im.name || ''
    })).concat(newImages);
    const files = keepFiles.map((f) => ({
      key: f.key, name: f.name || 'file', mime: f.mime || 'application/octet-stream',
      bytes: this._fileBytes(f), ext: f.ext || '', file: f.file
    })).concat(newFiles);
    const next = Object.assign({}, s, {
      updated_at: updatedAt,
      title, text, images, files,
      push_agreement_version: String(user.pushAgreementVersion || s.push_agreement_version || ''),
      push_agreement_at: user.pushAgreementAt || s.push_agreement_at || null,
      l1: classification.l1,
      l2: classification.l2,
      l3: classification.l3,
      path: classification.path,
      l1_name: classification.l1_name,
      l1_name_en: classification.l1_name_en,
      l2_name: classification.l2_name,
      l2_name_en: classification.l2_name_en,
      l3_name: classification.l3_name,
      l3_name_en: classification.l3_name_en,
      conf: classification.conf,
      signals: classification.signals,
      keywords: classification.keywords,
      user_selected: classification.user_selected,
      hint_l3: classification.hint_l3,
      auto: classification.auto,
      content_hash: sha1(title + '\n' + text).slice(0, 16)
    });
    const cur = data.submissions.findIndex((x) => x && x.id === id);
    if (cur < 0) {
      for (const f of savedFiles) { try { fs.unlinkSync(f); } catch (e2) { /* ignore */ } }
      const e = new Error('submission_not_found'); e.code = 'submission_not_found'; throw e;
    }
    data.submissions[cur] = next;
    data.updated_at = updatedAt;
    try { this._save(data); } catch (e) {
      for (const f of savedFiles) { try { fs.unlinkSync(f); } catch (e2) { /* ignore */ } }
      const err = new Error('save_failed'); err.code = 'save_failed'; throw err;
    }
    const keptUrls = new Set(keep.map((im) => String(im.url || '')));
    for (const im of oldImages) {
      if (im && im.url && !keptUrls.has(String(im.url))) this._unlinkImage(im);
    }
    const keptKeys = new Set(keepFiles.map((f) => String(f.key || '')));
    for (const f of oldFiles) {
      if (f && f.key && !keptKeys.has(String(f.key))) this._unlinkFile(f);
    }
    return next;
  }

  /** Remove a submission (author or admin only). Returns {ok, submission|error}. */
  remove(id, user) {
    const data = this._load();
    const idx = data.submissions.findIndex((s) => s && s.id === id);
    if (idx < 0) return { ok: false, error: 'submission_not_found' };
    const s = data.submissions[idx];
    if (user && !this._isOwner(s, user)) return { ok: false, error: 'forbidden' };
    if (!user) return { ok: false, error: 'login_required' };
    data.submissions.splice(idx, 1);
    data.updated_at = nowIso();
    this._save(data);
    for (const im of (s.images || [])) this._unlinkImage(im);
    for (const f of (s.files || [])) this._unlinkFile(f);
    return { ok: true, submission: s };
  }

  delete(id, user) {
    return this.remove(id, user).ok;
  }
}

module.exports = {
  ContentSubmissions,
  MAX_TEXT,
  MAX_TITLE,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_IMAGE_BYTES,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_TOTAL_FILE_BYTES
};
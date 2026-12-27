'use strict';

/**
 * Z-Studio 一键传播：桌面端生成分享记录与截图，官网提供只读分享落地页。
 * 数据落在 <dataDir>/shares/<id>.json 与 <id>.png，不保存 IP、账号等个人信息。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_SHARES = 2000;

function cleanText(value, maxLen) {
  const s = String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen || 200);
}

function safeHttpUrl(value, maxLen) {
  const s = cleanText(value, maxLen || 600);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch (e) {
    return '';
  }
}

function isPng(buf) {
  if (!buf || buf.length < 64) return false;
  return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
}

class ShareStore {
  constructor(cfg) {
    this.cfg = cfg;
    this.dir = path.join(cfg.dataDir, 'shares');
    this.siteBase = String((cfg.site && cfg.site.url) || 'https://example.com').replace(/\/+$/, '');
  }

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  idPath(id) {
    return path.join(this.dir, id + '.json');
  }

  imagePath(id) {
    return path.join(this.dir, id + '.png');
  }

  isValidId(id) {
    return /^[a-f0-9]{16}$/.test(String(id || ''));
  }

  create(payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const title = cleanText(p.title, 120);
    if (!title) throw new Error('title_required');
    const kind = cleanText(p.kind, 32) || 'demo';
    const item = {
      v: 1,
      id: '',
      createdAt: new Date().toISOString(),
      title,
      summary: cleanText(p.summary, 800),
      kind,
      kindLabel: cleanText(p.kindLabel, 40) || kind,
      entityId: cleanText(p.id, 120),
      siteUrl: safeHttpUrl(p.siteUrl, 900) || (this.siteBase + '/zstudio.html'),
      projectUrl: safeHttpUrl(p.projectUrl, 900),
      opsHeadline: cleanText(p.opsHeadline, 220),
      zstudioUrl: this.siteBase + '/download/ZStudio-Setup-2.10.0.exe',
      opsUrl: this.siteBase + '/updates.html',
      hasImage: false
    };

    let imageBuf = null;
    if (typeof p.imageBase64 === 'string' && p.imageBase64.trim() !== '') {
      const raw = p.imageBase64.trim().replace(/^data:image\/png;base64,/i, '');
      if (raw.length > Math.ceil(MAX_IMAGE_BYTES * 1.4)) throw new Error('image_too_large');
      imageBuf = Buffer.from(raw, 'base64');
      if (imageBuf.length > MAX_IMAGE_BYTES) throw new Error('image_too_large');
      if (!isPng(imageBuf)) throw new Error('image_must_be_png');
      item.hasImage = true;
    }

    this.ensureDir();
    const id = crypto.randomBytes(8).toString('hex');
    item.id = id;
    item.imageUrl = item.hasImage ? ('/api/share/image/' + id + '.png') : '';
    item.pageUrl = this.siteBase + '/share.html?id=' + id;
    if (imageBuf) fs.writeFileSync(this.imagePath(id), imageBuf);
    fs.writeFileSync(this.idPath(id), JSON.stringify(item, null, 2), 'utf8');
    this.prune();
    return item;
  }

  get(id) {
    if (!this.isValidId(id)) return null;
    try {
      const item = JSON.parse(fs.readFileSync(this.idPath(id), 'utf8'));
      if (!item || item.id !== id) return null;
      return item;
    } catch (e) {
      return null;
    }
  }

  prune() {
    try {
      const files = fs.readdirSync(this.dir).filter((f) => /^[a-f0-9]{16}\.json$/.test(f));
      if (files.length <= MAX_TOTAL_SHARES) return;
      const list = files.map((f) => {
        const full = path.join(this.dir, f);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch (e) { /* ignore */ }
        return { f, mtime };
      }).sort((a, b) => a.mtime - b.mtime);
      const remove = list.slice(0, list.length - MAX_TOTAL_SHARES);
      for (const x of remove) {
        const id = x.f.replace(/\.json$/, '');
        try { fs.unlinkSync(path.join(this.dir, x.f)); } catch (e) { /* ignore */ }
        try { fs.unlinkSync(this.imagePath(id)); } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
  }
}

module.exports = { ShareStore };
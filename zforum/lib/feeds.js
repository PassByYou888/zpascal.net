'use strict';

/**
 * feeds.js — 根站 RSS 2.0 / Atom 1.0 / JSON Feed 1.1 动态生成与快照。
 *
 * 来源合并：站点更新（updates.json）+ 站内实时动态（live.json）+ 用户投稿（submissions）。
 * 路由：/feed.xml 与 /atom.xml → Atom；/rss.xml → RSS 2.0；/feed.json → JSON Feed。
 * 同时把最新快照写入 webRoot（feed.xml/rss.xml/atom.xml/feed.json），保证静态兜底与直接抓取也拿到新内容。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function escXml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
function sha1(s) { return crypto.createHash('sha1').update(String(s || ''), 'utf8').digest('hex'); }
function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').trim().slice(0, max || 2000);
}
function parseDate(v, fallbackNow) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return fallbackNow ? new Date() : null;
  let iso = s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = s + 'T00:00:00+08:00';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return fallbackNow ? new Date() : null;
  return d;
}
function absUrl(origin, link, fallbackPath) {
  const raw = String(link || '').trim();
  const base = String(origin || 'https://example.com').replace(/\/+$/, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (!raw) return base + '/' + String(fallbackPath || '').replace(/^\/+/, '');
  if (raw.charAt(0) === '/') return base + raw;
  return base + '/' + raw.replace(/^\.?\//, '');
}
function absMedia(origin, p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const base = String(origin || 'https://example.com').replace(/\/+$/, '');
  return base + (raw.charAt(0) === '/' ? raw : '/' + raw);
}

class FeedBuilder {
  constructor(opts) {
    opts = opts || {};
    this.webRoot = opts.webRoot || path.resolve(__dirname, '..', '..', 'wwwroot');
    this.siteData = opts.siteData || null;
    this.submissions = opts.submissions || null;
    this.origin = String(opts.origin || 'https://example.com').replace(/\/+$/, '');
    this.title = opts.title || 'Z-Studio 更新动态';
    this.subtitle = opts.subtitle || 'Z 系软件能力与平台的最新进展：项目更新、能力发布与社区投稿';
    this.homeUrl = opts.homeUrl || '/updates.html';
  }

  collect(limit) {
    limit = Math.max(1, Math.min(Number(limit) || 120, 300));
    const items = [];
    let generated = null;
    if (this.siteData && typeof this.siteData.getBundle === 'function') {
      const bundle = this.siteData.getBundle();
      const upd = bundle && bundle.updates ? bundle.updates : null;
      if (upd) generated = upd.generatedAt || upd.updated || generated;
      for (const u of (upd && Array.isArray(upd.items) ? upd.items : [])) {
        if (!u) continue;
        const title = clean(u.title || u.summary || '', 200);
        const summary = clean(u.summary || u.text || '', 2000);
        if (!title && !summary) continue;
        const d = parseDate(u.date || upd.updated || null, false) || new Date();
        const link = absUrl(this.origin, u.link || '', 'updates.html');
        const id = 'update:' + sha1(String(u.date || '') + '|' + title + '|' + link).slice(0, 16);
        items.push({
          id,
          title: title || summary.slice(0, 80),
          summary,
          url: link,
          time: d,
          tag: clean(u.tag || '更新', 40),
          author: 'Z-Studio 运营',
          image: '',
          source: 'update'
        });
      }
      const live = bundle && bundle.live ? bundle.live : null;
      if (live) generated = generated || live.updatedAt || null;
      for (const l of (live && Array.isArray(live.items) ? live.items : [])) {
        if (!l) continue;
        const title = clean(l.title || l.summary || l.text || '', 200);
        const summary = clean(l.summary || l.text || '', 2000);
        if (!title && !summary) continue;
        const d = parseDate(l.time || live.updatedAt || null, false);
        if (!d) continue;
        const link = l.link ? absUrl(this.origin, l.link, 'community.html') : absUrl(this.origin, '/community.html');
        const image = absMedia(this.origin, l.image || '');
        items.push({
          id: 'live:' + String(l.id || sha1(title + '|' + d.toISOString()).slice(0, 16)),
          title: title || summary.slice(0, 80),
          summary,
          url: link,
          time: d,
          tag: clean(l.tag || (l.type === 'community' ? '社区' : '动态'), 40),
          author: clean(l.author || 'Z-Studio', 60),
          image,
          source: 'live'
        });
      }
    }
    if (this.submissions && typeof this.submissions.list === 'function') {
      try {
        const sub = this.submissions.list({ limit: 150, status: 'published' });
        for (const s of (sub && sub.items ? sub.items : [])) {
          if (!s) continue;
          const d = parseDate(s.created_at, false);
          if (!d) continue;
          const url = absUrl(this.origin, s.url || ('/submission.html?id=' + encodeURIComponent(s.id)));
          const author = (s.author && (s.author.displayName || s.author.username)) || '社区用户';
          const cat = s.l3_name || s.l3 || '社区投稿';
          const firstImg = Array.isArray(s.images) && s.images.length ? absMedia(this.origin, s.images[0].url) : '';
          items.push({
            id: 'submission:' + String(s.id),
            title: clean(s.title || '用户投稿', 200),
            summary: clean(s.text || '', 2000),
            url,
            time: d,
            tag: (s.l1_name ? s.l1_name + ' · ' : '') + cat,
            author,
            image: firstImg,
            source: 'submission'
          });
        }
      } catch (e) { /* submissions feed merge is best-effort */ }
    }
    // 去重（同 URL + 同标题），保留较新的时间
    const map = new Map();
    for (const it of items) {
      const key = it.url + '|' + it.title;
      const prev = map.get(key);
      if (!prev || it.time.getTime() > prev.time.getTime()) map.set(key, it);
    }
    const sorted = Array.from(map.values()).sort((a, b) => b.time.getTime() - a.time.getTime());
    const genDate = generated ? parseDate(generated, false) : null;
    const updated = genDate && (!sorted.length || genDate.getTime() > sorted[0].time.getTime()) ? genDate : (sorted[0] ? sorted[0].time : new Date());
    return { updated, generated_at: new Date(), items: sorted.slice(0, limit) };
  }

  atom(origin) {
    origin = String(origin || this.origin).replace(/\/+$/, '');
    const feed = this.collect(150);
    const home = absUrl(origin, this.homeUrl);
    const lines = [];
    lines.push('<?xml version="1.0" encoding="utf-8"?>');
    lines.push('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-CN">');
    lines.push('  <title>' + escXml(this.title) + '</title>');
    lines.push('  <subtitle>' + escXml(this.subtitle) + '</subtitle>');
    lines.push('  <link href="' + escXml(home) + '" rel="alternate" type="text/html"/>');
    lines.push('  <link href="' + escXml(origin + '/feed.xml') + '" rel="self" type="application/atom+xml"/>');
    lines.push('  <id>' + escXml(origin + '/') + '</id>');
    lines.push('  <updated>' + feed.updated.toISOString() + '</updated>');
    lines.push('  <author><name>Z-Studio</name><uri>' + escXml(origin + '/') + '</uri></author>');
    lines.push('  <rights>Z-Studio · example.com</rights>');
    lines.push('  <generator uri="' + escXml(origin + '/feeds.html') + '">Z-Studio FeedBuilder</generator>');
    for (const it of feed.items) {
      lines.push('  <entry>');
      lines.push('    <title>' + escXml(it.title) + '</title>');
      lines.push('    <id>' + escXml(origin + '/feed.xml#' + encodeURIComponent(it.id)) + '</id>');
      lines.push('    <link href="' + escXml(it.url) + '" rel="alternate" type="text/html"/>');
      lines.push('    <published>' + it.time.toISOString() + '</published>');
      lines.push('    <updated>' + it.time.toISOString() + '</updated>');
      lines.push('    <author><name>' + escXml(it.author || 'Z-Studio') + '</name></author>');
      if (it.tag) lines.push('    <category term="' + escXml(it.tag) + '"/>');
      if (it.summary) lines.push('    <summary type="text">' + escXml(it.summary) + '</summary>');
      if (it.image) lines.push('    <link rel="enclosure" href="' + escXml(it.image) + '" type="image/jpeg"/>');
      lines.push('  </entry>');
    }
    lines.push('</feed>\n');
    return lines.join('\n');
  }

  rss(origin) {
    origin = String(origin || this.origin).replace(/\/+$/, '');
    const feed = this.collect(150);
    const home = absUrl(origin, this.homeUrl);
    const lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    lines.push('<channel>');
    lines.push('  <title>' + escXml(this.title) + '</title>');
    lines.push('  <link>' + escXml(home) + '</link>');
    lines.push('  <atom:link href="' + escXml(origin + '/rss.xml') + '" rel="self" type="application/rss+xml"/>');
    lines.push('  <description>' + escXml(this.subtitle) + '</description>');
    lines.push('  <language>zh-CN</language>');
    lines.push('  <lastBuildDate>' + feed.updated.toUTCString() + '</lastBuildDate>');
    lines.push('  <generator>Z-Studio FeedBuilder</generator>');
    lines.push('  <image><url>' + escXml(origin + '/assets/og-cover.jpg') + '</url><title>' + escXml(this.title) + '</title><link>' + escXml(home) + '</link></image>');
    for (const it of feed.items) {
      lines.push('  <item>');
      lines.push('    <title>' + escXml(it.title) + '</title>');
      lines.push('    <link>' + escXml(it.url) + '</link>');
      lines.push('    <guid isPermaLink="false">' + escXml(origin + '/rss.xml#' + it.id) + '</guid>');
      lines.push('    <pubDate>' + it.time.toUTCString() + '</pubDate>');
      if (it.tag) lines.push('    <category>' + escXml(it.tag) + '</category>');
      lines.push('    <description>' + escXml(it.summary || it.title) + '</description>');
      if (it.image) lines.push('    <enclosure url="' + escXml(it.image) + '" type="image/jpeg" length="0"/>');
      lines.push('  </item>');
    }
    lines.push('</channel>');
    lines.push('</rss>\n');
    return lines.join('\n');
  }

  jsonFeed(origin) {
    origin = String(origin || this.origin).replace(/\/+$/, '');
    const feed = this.collect(150);
    return JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: this.title,
      home_page_url: absUrl(origin, this.homeUrl),
      feed_url: origin + '/feed.json',
      description: this.subtitle,
      language: 'zh-CN',
      items: feed.items.map((it) => {
        const row = {
          id: origin + '/feed.json#' + it.id,
          url: it.url,
          title: it.title,
          content_text: it.summary || it.title,
          date_published: it.time.toISOString(),
          authors: [{ name: it.author || 'Z-Studio' }],
          tags: it.tag ? [it.tag] : []
        };
        if (it.image) row.image = it.image;
        return row;
      })
    }, null, 1);
  }

  snapshotMap(origin) {
    return {
      'feed.xml': this.atom(origin),
      'atom.xml': this.atom(origin),
      'rss.xml': this.rss(origin),
      'feed.json': this.jsonFeed(origin)
    };
  }

  writeSnapshots(origin) {
    const o = String(origin || this.origin).replace(/\/+$/, '');
    const files = this.snapshotMap(o);
    const written = {};
    for (const name of Object.keys(files)) {
      const fp = path.join(this.webRoot, name);
      const tmp = fp + '.tmp-' + process.pid + '-' + Date.now();
      fs.writeFileSync(tmp, files[name], 'utf8');
      fs.renameSync(tmp, fp);
      written[name] = Buffer.byteLength(files[name]);
    }
    return written;
  }

  serve(req, res, pathname, origin) {
    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', 'Allow': 'GET, HEAD', 'Content-Length': 18 });
      return res.end('Method Not Allowed');
    }
    const o = String(origin || this.origin).replace(/\/+$/, '');
    let body = '';
    let ctype = 'application/xml; charset=utf-8';
    if (pathname === '/rss.xml') {
      body = this.rss(o);
      ctype = 'application/rss+xml; charset=utf-8';
    } else if (pathname === '/feed.json') {
      body = this.jsonFeed(o);
      ctype = 'application/feed+json; charset=utf-8';
    } else {
      body = this.atom(o);
      ctype = 'application/atom+xml; charset=utf-8';
    }
    const buf = Buffer.from(body, 'utf8');
    const headers = {
      'Content-Type': ctype,
      'Content-Length': buf.length,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    };
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : buf);
  }
}

module.exports = { FeedBuilder, escXml, parseDate, absUrl };
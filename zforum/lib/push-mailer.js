'use strict';

/**
 * 站点推送邮件分发器：
 * - 监听 site-data.push() 的 live 钩子
 * - 按用户「邮件推送设置」（总开关 / 全站或所选项目）筛选收件人
 * - 一次推送只批量入队一次，由 Mailer 的有界并发 worker 池发送
 */
const fs = require('fs');
const path = require('path');
const { ProjectCatalog } = require('./project-catalog');
const templates = require('./mail_templates');

function clean(v) {
  return String(v == null ? '' : v).trim();
}

function norm(v) {
  return clean(v).toLowerCase();
}

function repoName(url) {
  const s = clean(url);
  if (!s) return '';
  let x = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = x.split(/[\\/]/);
  let last = parts[parts.length - 1] || '';
  last = last.replace(/\.git$/i, '');
  return last;
}

function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(v));
}

class PushMailer {
  constructor(cfg, deps) {
    this.cfg = cfg || {};
    this.store = deps && deps.store;
    this.mailer = deps && deps.mailer;
    this.origin = String((deps && deps.origin) || this.cfg.publicOrigin || 'https://example.com').replace(/\/+$/, '');
    this.dataDir = this.cfg.dataDir || path.join(__dirname, '..', 'data');
    this.catalog = new ProjectCatalog({ dataDir: path.join(this.dataDir, 'site-data'), webRoot: this.cfg.webRoot });
    this._catalog = null;
    this._catalogAt = 0;
    this._aliasMap = new Map();
    this._seen = new Map();
    this._logFile = path.join(this.dataDir, 'push-mail-log.jsonl');
    this.stats = { dispatched: 0, emailed: 0, lastAt: '', lastItemId: '' };
  }

  getCatalog(force) {
    if (!force && this._catalog && (Date.now() - this._catalogAt) < 60000) return this._catalog;
    try {
      this._catalog = this.catalog.build();
      this._catalogAt = Date.now();
      this._aliasMap = new Map();
      for (const p of (this._catalog.projects || [])) {
        const aliases = [p.key, p.slug, p.product].concat(Array.isArray(p.aliases) ? p.aliases : []);
        aliases.push(repoName(p.repo), repoName(p.gitee));
        for (const a of aliases) {
          const n = norm(a);
          if (n && !this._aliasMap.has(n)) this._aliasMap.set(n, p);
        }
      }
    } catch (e) {
      if (!this._catalog) this._catalog = { projects: [] };
    }
    return this._catalog;
  }

  projectsList() {
    const c = this.getCatalog();
    return (c.projects || []).map((p) => ({
      key: p.key,
      slug: p.slug,
      title: p.title || p.key,
      title_en: p.title_en || p.title || p.key,
      repo: p.repo || '',
      gitee: p.gitee || '',
      domain: p.domain || '',
      categories: Array.isArray(p.categories) ? p.categories : []
    }));
  }

  resolveProjectKey(value) {
    this.getCatalog();
    const n = norm(value);
    if (!n) return '';
    const p = this._aliasMap.get(n);
    if (p) return p.key;
    const withoutGit = n.replace(/\.git$/, '');
    const p2 = this._aliasMap.get(withoutGit);
    return p2 ? p2.key : '';
  }

  normalizeProjectKeys(list) {
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(list) ? list : [])) {
      const key = this.resolveProjectKey(raw);
      if (key && !seen.has(key)) { seen.add(key); out.push(key); }
    }
    return out;
  }

  extractLinkProjectIds(link) {
    const out = [];
    const s = clean(link);
    if (!s) return out;
    try {
      const u = new URL(s, this.origin + '/');
      const id = u.searchParams.get('id') || u.searchParams.get('project') || u.searchParams.get('slug');
      if (id && /project/i.test(u.pathname)) out.push(id);
      if (id && /project/i.test(u.hash || '')) out.push(id);
      if (/github\.com|gitee\.com/i.test(u.hostname)) out.push(repoName(u.pathname));
    } catch (e) { /* ignore bad url */ }
    return out;
  }

  matchProjects(item) {
    this.getCatalog();
    const found = [];
    const seen = new Set();
    const add = (raw) => {
      const p = this._aliasMap.get(norm(raw));
      if (p && !seen.has(p.key)) { seen.add(p.key); found.push(p); }
    };
    const rawValues = [];
    const pushVal = (v) => {
      if (Array.isArray(v)) { for (const x of v) pushVal(x); return; }
      const s = clean(v);
      if (s) rawValues.push(s);
    };
    pushVal(item.cap);
    pushVal(item.project);
    pushVal(item.projectId);
    pushVal(item.slug);
    pushVal(item.projects);
    pushVal(item.projectKeys);
    pushVal(item.categories);
    pushVal(item.domain);
    for (const v of rawValues) {
      add(v);
      add(repoName(v));
      if (/^https?:\/\//i.test(v)) {
        add(repoName(v));
        for (const id of this.extractLinkProjectIds(v)) add(id);
      }
    }
    if (item.repo) { add(item.repo); add(repoName(item.repo)); }
    if (item.gitee) { add(item.gitee); add(repoName(item.gitee)); }
    for (const k of ['link', 'url', 'source_url']) {
      if (item[k]) for (const id of this.extractLinkProjectIds(item[k])) add(id);
    }
    if (!found.length) {
      // 没有结构化项目字段时，尝试从标题里匹配较长的项目名（如 zWiki-LF / Z-AgentHub）
      const hay = norm(item.title + ' ' + (item.title_en || '') + ' ' + (item.text || '') + ' ' + (item.summary || ''));
      if (hay) {
        for (const p of (this._catalog.projects || [])) {
          const names = [p.key, p.title, p.title_en].filter((x) => clean(x).length >= 4);
          if (names.some((n) => hay.includes(norm(n)))) {
            if (!seen.has(p.key)) { seen.add(p.key); found.push(p); }
          }
        }
      }
    }
    return found;
  }

  isEligible(user, matchedProjects, matchedKeys) {
    if (!user || user.system || user.banned) return false;
    if (user.pushMailEnabled !== true) return false;
    if (!isEmail(user.email)) return false;
    const scope = user.pushMailScope === 'all' ? 'all' : 'selected';
    if (scope === 'all') return true;
    const wanted = new Set(this.normalizeProjectKeys(user.pushMailProjects || []));
    if (!wanted.size) return false;
    return matchedKeys.some((k) => wanted.has(k));
  }

  absoluteUrl(link, fallbackPath) {
    const s = clean(link);
    if (!s) return this.origin + (fallbackPath || '/updates.html');
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('//')) return 'https:' + s;
    return this.origin + (s.startsWith('/') ? s : '/' + s);
  }

  dispatch(item) {
    if (!item || !item.id) return Promise.resolve({ ok: false, skipped: 'no_item' });
    const matched = this.matchProjects(item);
    const matchedKeys = matched.map((p) => p.key);
    const projectTitles = matched.map((p) => p.title || p.key);
    const users = (this.store && this.store.data && Array.isArray(this.store.data.users)) ? this.store.data.users : [];
    const url = this.absoluteUrl(item.link, item.type === 'image' ? '/gallery.html' : '/updates.html');
    const imageUrl = item.image ? this.absoluteUrl(item.image, '') : '';
    const payloads = [];
    const recipients = [];
    for (const user of users) {
      if (!this.isEligible(user, matched, matchedKeys)) continue;
      const scope = user.pushMailScope === 'all' ? 'all' : 'selected';
      const tpl = templates.sitePushNotification({
        recipient: user,
        item,
        origin: this.origin,
        projects: projectTitles,
        scope,
        url,
        imageUrl,
        settingsUrl: this.origin + '/profile.html#mail-push'
      });
      payloads.push({
        to: user.email,
        subject: tpl.subject,
        text: tpl.text,
        html: tpl.html,
        kind: 'site_push',
        meta: { itemId: item.id, itemType: item.type || '', scope, projects: matchedKeys, userId: user.id }
      });
      recipients.push({ userId: user.id, scope });
    }
    let queued = 0;
    if (payloads.length && this.mailer && typeof this.mailer.enqueueBatch === 'function') {
      queued = this.mailer.enqueueBatch(payloads).length;
    } else if (payloads.length && this.mailer) {
      for (const p of payloads) this.mailer.enqueue(p);
      queued = payloads.length;
    }
    const result = {
      ok: true,
      itemId: item.id,
      type: item.type || '',
      title: clean(item.title || item.text || '').slice(0, 120),
      projects: matchedKeys,
      emailed: queued,
      recipients: recipients.length
    };
    this.stats.dispatched += 1;
    this.stats.emailed += queued;
    this.stats.lastAt = new Date().toISOString();
    this.stats.lastItemId = item.id;
    try {
      fs.appendFileSync(this._logFile, JSON.stringify({ time: new Date().toISOString(), itemId: item.id, type: item.type || '', projects: matchedKeys, emailed: queued, users: recipients.map((r) => r.userId), scopes: recipients.map((r) => r.scope) }) + '\n', 'utf8');
    } catch (e) { /* 审计日志失败不影响发信 */ }
    return Promise.resolve(result);
  }

  // 由 siteData.feedHooks.onLive 调用：立即返回，不阻塞推送接口
  onPush(item) {
    if (!item || !item.id) return;
    const id = String(item.id);
    if (this._seen.has(id)) return;
    this._seen.set(id, Date.now());
    if (this._seen.size > 3000) {
      const oldest = this._seen.keys().next().value;
      this._seen.delete(oldest);
    }
    setImmediate(() => {
      this.dispatch(item).catch((e) => {
        try {
          fs.appendFileSync(this._logFile, JSON.stringify({ time: new Date().toISOString(), itemId: id, error: String(e && e.stack || e).slice(0, 500) }) + '\n', 'utf8');
        } catch (err) { /* ignore */ }
      });
    });
  }

  settingsForUser(user) {
    const u = user || {};
    const projects = this.normalizeProjectKeys(Array.isArray(u.pushMailProjects) ? u.pushMailProjects : []);
    return {
      enabled: u.pushMailEnabled === true,
      scope: u.pushMailScope === 'all' ? 'all' : 'selected',
      projects,
      updatedAt: u.pushMailUpdatedAt || '',
      email: clean(u.email),
      hasEmail: isEmail(u.email)
    };
  }

  status() {
    return Object.assign({}, this.stats, { concurrency: (this.mailer && this.mailer.getConfig && this.mailer.getConfig().concurrency) || 4 });
  }
}

module.exports = { PushMailer };

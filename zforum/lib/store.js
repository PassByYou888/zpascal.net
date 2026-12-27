'use strict';

/**
 * zforum 数据层：单文件 JSON 存储（data/forum.json），原子写入。
 * 论坛数据量小（个人 / 小社区规模），内存态 + 落盘足够；
 * 提供 maybeReload() 以便 admin.js 命令行改了数据文件后无需重启服务。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BOARDS, BOARD_MAP, LIMITS } = require('./config');
const { PUSH_POLICY_VERSION } = require('./push-policy');

const INVITE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function nowIso() {
  return new Date().toISOString();
}

function emptyData() {
  return {
    version: 1,
    meta: { nextUserId: 1, nextThreadId: 1, nextPostId: 1, nextArticleNo: 1, nextMessageId: 1, nextMailId: 1, nextResetId: 1, createdAt: nowIso() },
    users: [],
    threads: [],
    invites: [],
    messages: [],
    mailbox: [],
    passwordResets: []
  };
}

function cleanText(value, maxLen) {
  const s = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .trim();
  return maxLen && s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanLine(value, maxLen) {
  return cleanText(String(value == null ? '' : value).replace(/\s+/g, ' '), maxLen).trim();
}

/** 邮箱统一规范化：去零宽字符、全角转半角、去空格、转小写；全站查重与存储统一使用该值 */
function normalizeEmail(value) {
  let s = String(value == null ? '' : value)
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .normalize('NFKC')
    .trim();
  if (s.length > LIMITS.emailMax) s = s.slice(0, LIMITS.emailMax);
  return s.toLowerCase();
}

function isValidEmail(mail) {
  return !mail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail);
}

// ---------- 社区身份核验与 QQ 群人物画像 ----------
const RADAR_DIMS = [
  { key: 'activity', label: '活跃度' },
  { key: 'technical', label: '技术深度' },
  { key: 'helpful', label: '答疑助人' },
  { key: 'sharing', label: '资源分享' },
  { key: 'learning', label: '提问学习' },
  { key: 'influence', label: '社区影响' }
];

function normalizeQq(value) {
  const raw = String(value == null ? '' : value).trim().replace(/^qq[:：\s]*/i, '');
  if (!raw) return { ok: true, value: '' };
  if (!/^[1-9]\d{4,11}$/.test(raw)) return { ok: false, error: 'QQ 号格式不正确：应为 5–12 位数字，且不能以 0 开头。' };
  return { ok: true, value: raw };
}

function normalizeWechat(value) {
  const raw = String(value == null ? '' : value).trim().replace(/^wx[:：\s]*/i, '');
  if (!raw) return { ok: true, value: '' };
  if (/^1[3-9]\d{9}$/.test(raw)) return { ok: true, value: raw };
  if (!/^[A-Za-z][A-Za-z0-9_-]{5,19}$/.test(raw)) {
    return { ok: false, error: '微信号格式不正确：应为 6–20 位字母/数字/_/-（字母开头），或绑定手机号。' };
  }
  return { ok: true, value: raw };
}

function normalizeGithub(value) {
  let raw = String(value == null ? '' : value).trim();
  if (!raw) return { ok: true, value: '' };
  raw = raw.replace(/^@+/, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '');
  raw = raw.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '');
  raw = raw.split('/')[0] || '';
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(raw)) {
    return { ok: false, error: 'GitHub 账号格式不正确：填写用户名或主页链接即可，例如 octocat。' };
  }
  return { ok: true, value: raw };
}

function normalizeProductName(value) {
  const raw = cleanLine(value, 40);
  return { ok: true, value: raw };
}

function normalizeProductUrl(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return { ok: true, value: '' };
  if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '产品链接需以 http:// 或 https:// 开头。' };
  if (raw.length > 240) return { ok: false, error: '产品链接过长（最多 240 个字符）。' };
  try {
    const u = new URL(raw);
    if (!u.hostname || !u.hostname.includes('.')) throw new Error('bad');
  } catch (e) {
    return { ok: false, error: '产品链接格式不正确，请填写完整的网址。' };
  }
  return { ok: true, value: raw };
}

function maskContact(value) {
  const s = String(value || '');
  if (!s) return '';
  if (s.length <= 4) return s.slice(0, 1) + '***';
  if (s.length <= 7) return s.slice(0, 2) + '****' + s.slice(-1);
  return s.slice(0, 3) + '****' + s.slice(-2);
}

function cleanStringList(list, maxItems, maxLen) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const s = cleanLine(item, maxLen);
    if (s && out.indexOf(s) < 0) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function clampScore(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function sanitizePersonaProfile(input, boundAt) {
  if (!input || typeof input !== 'object') return null;
  const scoreMap = {};
  if (Array.isArray(input.radar)) {
    for (const row of input.radar) {
      if (!row || typeof row !== 'object') continue;
      const k = String(row.key || '').trim();
      if (k) scoreMap[k] = clampScore(row.value != null ? row.value : row.score);
    }
  } else if (input.scores && typeof input.scores === 'object') {
    for (const k of Object.keys(input.scores)) scoreMap[k] = clampScore(input.scores[k]);
  }
  const radar = RADAR_DIMS.map((d) => ({ key: d.key, label: d.label, value: scoreMap[d.key] != null ? scoreMap[d.key] : 0 }));
  const id = cleanLine(input.id || input.personaId || '', 40);
  const name = cleanLine(input.name || input.personaName || '', 40);
  if (!id && !name) return null;
  const groups = [];
  if (Array.isArray(input.groups)) {
    for (const g of input.groups) {
      const gn = cleanLine(typeof g === 'string' ? g : (g && (g.name || g.title)), 32);
      if (!gn || groups.some((x) => x.name === gn)) continue;
      const cnt = g && typeof g === 'object' ? Math.max(0, Math.round(Number(g.count || g.messages || 0))) : 0;
      groups.push({ name: gn, count: cnt });
      if (groups.length >= 4) break;
    }
  }
  const num = (v, max) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0; };
  return {
    id,
    name: name || id,
    group: cleanLine(input.group || '', 32),
    score: clampScore(input.score),
    description: cleanText(input.description || '', 240),
    evidence: cleanStringList(input.evidence, 5, 120),
    secondary: Array.isArray(input.secondary) ? input.secondary.slice(0, 4).map((x) => ({
      id: cleanLine(x && x.id, 40), name: cleanLine(x && x.name, 40), score: clampScore(x && x.score)
    })).filter((x) => x.name) : [],
    risk: ['normal', 'watch', 'high'].indexOf(String(input.risk || 'normal')) >= 0 ? String(input.risk || 'normal') : 'normal',
    tags: cleanStringList(input.tags, 8, 24),
    keywords: cleanStringList(input.keywords, 8, 24),
    groups,
    messages: num(input.messages, 100000000),
    activeDays: num(input.activeDays != null ? input.activeDays : input.active_days, 100000),
    avgLen: Math.max(0, Math.min(100000, Math.round(Number(input.avgLen != null ? input.avgLen : input.avg_len) || 0) * 10) / 10),
    rank: num(input.rank != null ? input.rank : input.volumeRank, 100000000),
    summary: cleanText(input.summary || '', 300),
    radar,
    source: cleanLine(input.source || 'CommunityPersona · OpsPersonaCRM', 80),
    sourceUpdatedAt: cleanLine(input.sourceUpdatedAt || input.source_updated_at || '', 40),
    boundAt: boundAt || nowIso()
  };
}

function makeSnippet(text, index, length) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const before = flat.slice(Math.max(0, index - 48), Math.max(0, index));
  const match = flat.slice(index, index + length);
  const after = flat.slice(index + length, index + length + 48);
  return { before: (index > 48 ? '…' : '') + before, match, after: after + (index + length + 48 < flat.length ? '…' : '') };
}

class Store {
  constructor(cfg) {
    this.cfg = cfg;
    this.dataDir = cfg.dataDir;
    this.dataFile = cfg.dataFile;
    this.secretFile = cfg.secretFile;
    this.data = null;
    this.loadedMtime = 0;
    this.secret = '';
    this._userCache = null;
    this._articleCache = null;
  }

  // ---------- 持久化 ----------
  load() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (fs.existsSync(this.secretFile)) {
      this.secret = fs.readFileSync(this.secretFile, 'utf8').trim();
    }
    if (!this.secret || this.secret.length < 32) {
      this.secret = crypto.randomBytes(48).toString('hex');
      fs.writeFileSync(this.secretFile, this.secret + '\n', 'utf8');
    }
    if (fs.existsSync(this.dataFile)) {
      this._read();
    } else {
      this.data = emptyData();
      this.save();
    }
  }

  _read() {
    const st = fs.statSync(this.dataFile);
    const parsed = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'));
    const meta = Object.assign({ nextUserId: 1, nextThreadId: 1, nextPostId: 1, nextArticleNo: 1, nextMessageId: 1, nextMailId: 1, nextResetId: 1, createdAt: nowIso() }, parsed.meta || {});
    this.data = {
      version: 1,
      meta,
      users: parsed.users || [],
      threads: parsed.threads || [],
      invites: parsed.invites || [],
      messages: parsed.messages || [],
      mailbox: parsed.mailbox || [],
      passwordResets: parsed.passwordResets || []
    };
    this.loadedMtime = st.mtimeMs;
    this._userCache = null;
    this._articleCache = null;
  }

  /** 若数据文件被外部进程（admin.js）更新，则自动重载 */
  maybeReload() {
    if (!this.data) return;
    try {
      const st = fs.statSync(this.dataFile);
      if (st.mtimeMs > this.loadedMtime + 2) this._read();
    } catch (e) {
      /* 忽略瞬时读取失败 */
    }
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.dataFile + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1), 'utf8');
    fs.renameSync(tmp, this.dataFile);
    try {
      this.loadedMtime = fs.statSync(this.dataFile).mtimeMs;
    } catch (e) { /* ignore */ }
  }

  // ---------- 用户 ----------
  _users() {
    if (!this._userCache) {
      this._userCache = new Map();
      for (const u of this.data.users) this._userCache.set(u.id, u);
    }
    return this._userCache;
  }

  getUser(id) {
    return this._users().get(id) || null;
  }

  getUserByUsername(username) {
    const name = String(username || '').trim().toLowerCase();
    return this.data.users.find((u) => u.username.toLowerCase() === name) || null;
  }

  publicUser(user) {
    if (!user) return null;
    return { id: user.id, username: user.username, displayName: user.displayName || user.username, role: user.role, createdAt: user.createdAt };
  }

  getUserByQq(qq) {
    const target = String(qq || '').trim();
    if (!target) return null;
    return this.data.users.find((u) => u.qq && String(u.qq) === target) || null;
  }

  getUserByWechat(wechat) {
    const target = String(wechat || '').trim().toLowerCase();
    if (!target) return null;
    return this.data.users.find((u) => u.wechat && String(u.wechat).toLowerCase() === target) || null;
  }

  identitySummary(user) {
    if (!user) return { status: 'unverified', label: '身份待补全', detail: '未填写 QQ 或微信', hasQq: false, hasWechat: false, personaBound: false, pushAuthor: false, pushAllowed: false, qqMasked: '', wechat: '' };
    const hasQq = !!user.qq;
    const hasWechat = !!user.wechat;
    const personaBound = !!(user.communityPersona && Array.isArray(user.communityPersona.radar) && user.communityPersona.radar.length);
    let status = 'unverified';
    let label = '身份待补全';
    let detail = '请填写 QQ 号或微信号，完成社区身份登记';
    if (hasQq && personaBound) {
      status = 'verified'; label = '身份已核验'; detail = 'QQ 群画像已绑定';
    } else if (hasQq) {
      status = 'submitted'; label = '身份已提交'; detail = 'QQ 已登记，等待画像工具匹配 QQ 群画像';
    } else if (hasWechat) {
      status = 'submitted'; label = '身份已提交'; detail = '微信已登记；填写 QQ 号可绑定 QQ 群画像完成核验';
    }
    return {
      status,
      label,
      detail,
      hasQq,
      hasWechat,
      personaBound,
      pushAuthor: !!user.pushAuthor,
      pushAllowed: true,
      qqMasked: maskContact(user.qq),
      wechat: hasWechat ? '已登记' : ''
    };
  }

  publicPersona(user) {
    if (!user || !user.communityPersona) return null;
    return JSON.parse(JSON.stringify(user.communityPersona));
  }

  socialSummary(user) {
    if (!user) return { github: '', githubUrl: '', product: null };
    const github = user.github || '';
    const productName = user.productName || '';
    return {
      github,
      githubUrl: github ? 'https://github.com/' + github : '',
      product: productName ? { name: productName, url: user.productUrl || '' } : null
    };
  }

  updateUserIdentity(userId, patch) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    const p = patch || {};
    let nextQq = user.qq || '';
    let nextWechat = user.wechat || '';
    if (Object.prototype.hasOwnProperty.call(p, 'qq')) {
      const nq = normalizeQq(p.qq);
      if (!nq.ok) return nq;
      nextQq = nq.value;
    }
    if (Object.prototype.hasOwnProperty.call(p, 'wechat')) {
      const nw = normalizeWechat(p.wechat);
      if (!nw.ok) return nw;
      nextWechat = nw.value;
    }
    let nextGithub = user.github || '';
    if (Object.prototype.hasOwnProperty.call(p, 'github')) {
      const ng = normalizeGithub(p.github);
      if (!ng.ok) return ng;
      nextGithub = ng.value;
    }
    let nextProductName = user.productName || '';
    let nextProductUrl = user.productUrl || '';
    if (Object.prototype.hasOwnProperty.call(p, 'productName')) {
      const np = normalizeProductName(p.productName);
      if (!np.ok) return np;
      nextProductName = np.value;
      if (!nextProductName) nextProductUrl = '';
    }
    if (Object.prototype.hasOwnProperty.call(p, 'productUrl')) {
      const nu = normalizeProductUrl(p.productUrl);
      if (!nu.ok) return nu;
      nextProductUrl = nextProductName ? nu.value : '';
    }
    if (!nextQq && !nextWechat) {
      return { ok: false, error: '请至少填写 QQ 号或微信号其中一项，用于社区身份核验。' };
    }
    if (nextQq) {
      const other = this.getUserByQq(nextQq);
      if (other && other.id !== user.id) return { ok: false, error: '该 QQ 号已被其他账号绑定，不能重复使用。' };
    }
    if (nextWechat) {
      const otherWx = this.getUserByWechat(nextWechat);
      if (otherWx && otherWx.id !== user.id) return { ok: false, error: '该微信号已被其他账号登记。' };
    }
    const qqChanged = String(user.qq || '') !== String(nextQq || '');
    user.qq = nextQq;
    user.wechat = nextWechat;
    user.github = nextGithub;
    user.productName = nextProductName;
    user.productUrl = nextProductUrl;
    if (qqChanged) user.communityPersona = null;
    this.save();
    return { ok: true, user };
  }

  /** 记录用户同意《Z 系推送许可协议》（按版本号覆盖，旧版本自动失效） */
  recordPushAgreement(userId, version) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: 'user_not_found' };
    if (user.system) return { ok: false, error: 'system_account' };
    if (String(version || '') !== PUSH_POLICY_VERSION) {
      return { ok: false, error: 'policy_version_mismatch', requiredVersion: PUSH_POLICY_VERSION };
    }
    user.pushAgreementVersion = PUSH_POLICY_VERSION;
    user.pushAgreementAt = nowIso();
    this.save();
    return { ok: true, user };
  }

  bindPersonaByQq(qqInput, profileInput) {
    const nq = normalizeQq(qqInput);
    if (!nq.ok || !nq.value) return { ok: false, error: 'QQ 号格式不正确。' };
    const user = this.getUserByQq(nq.value);
    if (!user) return { ok: false, error: '站内没有绑定该 QQ 号的账号。', code: 'no_account' };
    const profile = sanitizePersonaProfile(profileInput, nowIso());
    if (!profile) return { ok: false, error: '画像数据格式不正确：缺少画像名称与六维指标。' };
    user.communityPersona = profile;
    this.save();
    return { ok: true, user, persona: profile };
  }

  grantPushAuthor(userId, info) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: 'user_not_found' };
    if (user.system) return { ok: false, error: 'system_account' };
    const p = info || {};
    user.pushAuthor = true;
    user.pushAuthorAt = nowIso();
    user.pushAuthorBy = String(p.by || 'zcoo').slice(0, 60);
    user.pushAuthorNote = String(p.note || '').slice(0, 240);
    this.save();
    return { ok: true, user };
  }

  revokePushAuthor(userId, info) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: 'user_not_found' };
    user.pushAuthor = false;
    user.pushAuthorRevokedAt = nowIso();
    user.pushAuthorNote = String((info && info.note) || '').slice(0, 240);
    this.save();
    return { ok: true, user };
  }

  markPushAuthorNoticed(userId, messageId) {
    const user = this.getUser(userId);
    if (!user) return false;
    user.pushAuthorNoticeAt = nowIso();
    user.pushAuthorNoticeId = messageId || '';
    this.save();
    return true;
  }

  listIdentityAccounts() {
    return this.data.users.filter((u) => !!u.qq).map((u) => ({
      id: u.id, username: u.username, displayName: u.displayName || u.username,
      qq: u.qq, personaBound: !!(u.communityPersona && u.communityPersona.radar)
    }));
  }

  _hashPassword(password, salt) {
    return crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  }

  verifyPassword(user, password) {
    if (!user || !user.hash || !user.salt) return false;
    const candidate = Buffer.from(this._hashPassword(password, user.salt), 'hex');
    const expected = Buffer.from(user.hash, 'hex');
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected) && String(password).length <= LIMITS.passMax;
  }

  createUser({ username, displayName, email, password, role, qq, wechat, github, productName, productUrl }, opts = {}) {
    const uname = String(username || '').trim();
    if (!LIMITS.usernameRe.test(uname)) {
      return { ok: false, error: '用户名需为 3–20 位字母、数字、下划线或连字符，且以字母或数字开头。' };
    }
    if (this.getUserByUsername(uname)) return { ok: false, error: '该用户名已被占用。' };
    if (typeof password !== 'string' || password.length < LIMITS.passMin || password.length > LIMITS.passMax) {
      return { ok: false, error: '密码长度需为 8–72 位。' };
    }
    const disp = cleanLine(displayName || uname, LIMITS.displayMax) || uname;
    const mail = normalizeEmail(email || '');
    if (!isValidEmail(mail)) return { ok: false, error: '邮箱格式不正确。' };
    const nq = normalizeQq(qq);
    if (!nq.ok) return nq;
    const nw = normalizeWechat(wechat);
    if (!nw.ok) return nw;
    const ng = normalizeGithub(github);
    if (!ng.ok) return ng;
    const np = normalizeProductName(productName);
    if (!np.ok) return np;
    const nu = normalizeProductUrl(productUrl);
    if (!nu.ok) return nu;
    if (!nq.value && !nw.value && role !== 'admin') return { ok: false, error: '请至少填写 QQ 号或微信号其中一项，用于社区身份核验。' };
    if (nq.value && this.getUserByQq(nq.value)) return { ok: false, error: '该 QQ 号已被其他账号绑定，不能重复使用。' };
    if (nw.value && this.getUserByWechat(nw.value)) return { ok: false, error: '该微信号已被其他账号登记。' };
    // 邮箱查重放在身份字段之后，避免真实冲突（QQ/微信已绑定）被误报成“邮箱被占用”
    if (mail && this.findUserByEmail(mail)) {
      return { ok: false, error: '该邮箱已被其他账号使用。如为本人旧账号，可由管理员删除旧账号或清空旧账号邮箱后再注册。' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const user = {
      id: this.data.meta.nextUserId++,
      username: uname,
      displayName: disp,
      email: mail,
      role: role === 'admin' ? 'admin' : 'member',
      qq: nq.value,
      wechat: nw.value,
      github: ng.value,
      productName: np.value,
      productUrl: np.value ? nu.value : '',
      communityPersona: null,
      salt,
      hash: this._hashPassword(password, salt),
      createdAt: nowIso(),
      lastLoginAt: null,
      sessionEpoch: 0,
      notifyReply: true,
      notifyPm: true
    };
    this.data.users.push(user);
    this._userCache = null;
    if (!opts.deferSave) this.save();
    return { ok: true, user };
  }

  /** 系统通知账号（不参与注册/登录/搜索/推荐/在线列表；仅用于向用户账号投递站内通知消息） */
  ensureSystemUser({ username, displayName, kind } = {}) {
    const uname = String(username || '').trim();
    let user = this.getUserByUsername(uname);
    if (user) return user;
    const salt = crypto.randomBytes(16).toString('hex');
    user = {
      id: this.data.meta.nextUserId++,
      username: uname,
      displayName: String(displayName || uname).slice(0, 40),
      email: '',
      role: 'member',
      qq: '',
      wechat: '',
      github: '',
      productName: '',
      productUrl: '',
      communityPersona: null,
      salt,
      hash: this._hashPassword(crypto.randomBytes(24).toString('hex'), salt),
      createdAt: nowIso(),
      lastLoginAt: null,
      sessionEpoch: 0,
      notifyReply: false,
      notifyPm: false,
      system: true,
      systemKind: String(kind || 'notice')
    };
    this.data.users.push(user);
    this._userCache = null;
    this.save();
    return user;
  }

  updateUserPassword(userId, newPassword) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    if (typeof newPassword !== 'string' || newPassword.length < LIMITS.passMin || newPassword.length > LIMITS.passMax) {
      return { ok: false, error: '密码长度需为 8–72 位。' };
    }
    user.salt = crypto.randomBytes(16).toString('hex');
    user.hash = this._hashPassword(newPassword, user.salt);
    user.sessionEpoch = (user.sessionEpoch || 0) + 1;
    const now = nowIso();
    for (const r of this.data.passwordResets) if (r.userId === user.id && !r.usedAt) r.usedAt = now;
    this.save();
    return { ok: true };
  }

  updateUserRole(userId, role) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    const next = role === 'admin' ? 'admin' : 'member';
    if (user.role === 'admin' && next !== 'admin') {
      const admins = this.data.users.filter((u) => u.role === 'admin');
      if (admins.length <= 1) return { ok: false, error: '至少需要保留一名管理员。' };
    }
    user.role = next;
    this.save();
    return { ok: true, user };
  }

  /** 邮箱查重（统一小写/去空白，忽略系统账号） */
  findUserByEmail(email, opts = {}) {
    const target = normalizeEmail(email);
    if (!target) return null;
    const excludeId = opts.excludeId != null ? Number(opts.excludeId) : null;
    return this.data.users.find((u) => !u.system && u.id !== excludeId && normalizeEmail(u.email) === target) || null;
  }

  /** 封禁 / 解封用户：封禁后旧会话立即失效，不能登录、发帖、私信 */
  setUserBanned(userId, banned, info = {}) {
    const user = this.getUser(parseInt(userId, 10));
    if (!user) return { ok: false, error: '用户不存在。' };
    if (user.system) return { ok: false, error: '系统账号不能封禁或解封。' };
    const next = !!banned;
    if (next && user.role === 'admin') {
      const admins = this.data.users.filter((u) => u.role === 'admin' && !u.system && !u.banned);
      if (admins.length <= 1) return { ok: false, error: '至少需要保留一名可用的管理员。' };
    }
    if (next === !!user.banned) return { ok: true, user, unchanged: true };
    user.banned = next;
    user.bannedAt = next ? nowIso() : null;
    user.bannedBy = next ? String(info.by || 'admin-console').slice(0, 60) : '';
    user.bannedReason = next ? cleanLine(info.reason || '', 200) : '';
    if (next) {
      user.sessionEpoch = (user.sessionEpoch || 0) + 1;
      // 该用户的密码重置链接一并作废
      const now = nowIso();
      for (const r of this.data.passwordResets) if (r.userId === user.id && !r.usedAt) r.usedAt = now;
    }
    this.save();
    return { ok: true, user };
  }

  /** 永久删除用户：释放用户名/邮箱/QQ/微信；已发布主题与回复保留并显示为未知用户 */
  deleteUser(userId) {
    const id = parseInt(userId, 10);
    const user = this.getUser(id);
    if (!user) return { ok: false, error: '用户不存在。' };
    if (user.system) return { ok: false, error: '系统账号不能删除。' };
    if (user.role === 'admin') {
      const admins = this.data.users.filter((u) => u.role === 'admin' && !u.system);
      if (admins.length <= 1) return { ok: false, error: '至少需要保留一名管理员。' };
    }
    const idx = this.data.users.findIndex((u) => u.id === id);
    if (idx < 0) return { ok: false, error: '用户不存在。' };
    let threads = 0, posts = 0;
    for (const t of this.data.threads) {
      if (t.authorId === id) threads += 1;
      posts += (t.posts || []).filter((x) => x.authorId === id).length;
    }
    this.data.users.splice(idx, 1);
    this.data.passwordResets = (this.data.passwordResets || []).filter((r) => r.userId !== id);
    this._userCache = null;
    this.save();
    return { ok: true, user, removed: { threads, posts } };
  }

  touchLogin(userId) {
    const user = this.getUser(userId);
    if (user) { user.lastLoginAt = nowIso(); this.save(); }
  }

  findUsersByEmail(email) {
    const target = String(email || '').trim().toLowerCase();
    if (!target) return [];
    return this.data.users.filter((u) => u.email && u.email.toLowerCase() === target);
  }

  updateUserEmail(userId, email) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    const mail = normalizeEmail(email || '');
    if (!isValidEmail(mail)) return { ok: false, error: '邮箱格式不正确。' };
    if (mail && this.findUserByEmail(mail, { excludeId: user.id })) {
      return { ok: false, error: '该邮箱已被其他账号使用。' };
    }
    if ((user.email || '') !== mail) {
      user.email = mail;
      this.save();
    }
    return { ok: true, user };
  }

  updateUserNotify(userId, prefs) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    user.notifyReply = prefs && prefs.notifyReply !== false;
    user.notifyPm = prefs && prefs.notifyPm !== false;
    this.save();
    return { ok: true, user };
  }

  // 站点推送邮件订阅偏好：总开关 / 范围（selected 仅所选项目，all 全站）/ 项目 key 列表
  updateUserPushMail(userId, prefs) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    const p = prefs || {};
    user.pushMailEnabled = p.pushMailEnabled === true;
    user.pushMailScope = p.pushMailScope === 'all' ? 'all' : 'selected';
    const list = Array.isArray(p.pushMailProjects) ? p.pushMailProjects : [];
    user.pushMailProjects = Array.from(new Set(list.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))).slice(0, 300);
    user.pushMailUpdatedAt = nowIso();
    this.save();
    return { ok: true, user };
  }

  // ---------- 站内私信 ----------
  createPrivateMessage({ fromId, toId, subject, body }) {
    const from = this.getUser(fromId);
    const to = this.getUser(toId);
    if (!from) return { ok: false, error: '请先登录。' };
    if (!to) return { ok: false, error: '收件人不存在。' };
    if (from.id === to.id) return { ok: false, error: '不能给自己发送私信。' };
    const subj = cleanLine(subject || '', 100);
    const text = cleanText(body || '', 5000);
    if (!subj) return { ok: false, error: '请填写私信主题。' };
    if (!text) return { ok: false, error: '请填写私信内容。' };
    const id = this.data.meta.nextMessageId++;
    const msg = {
      id,
      fromId: from.id,
      toId: to.id,
      subject: subj,
      body: text,
      createdAt: nowIso(),
      readAt: null,
      fromDeleted: false,
      toDeleted: false
    };
    this.data.messages.push(msg);
    this.save();
    return { ok: true, message: msg };
  }

  getMessageForUser(id, userId) {
    const mid = parseInt(id, 10);
    const msg = this.data.messages.find((m) => m.id === mid);
    if (!msg) return null;
    if (msg.toId === userId && !msg.toDeleted) return msg;
    if (msg.fromId === userId && !msg.fromDeleted) return msg;
    return null;
  }

  unreadMessageCount(userId) {
    return this.data.messages.filter((m) => m.toId === userId && !m.toDeleted && !m.readAt).length;
  }

  listMessagesForUser(userId, box = 'inbox', page = 1, perPage = 15) {
    const sent = box === 'sent';
    const list = this.data.messages.filter((m) => {
      if (sent) return m.fromId === userId && !m.fromDeleted;
      return m.toId === userId && !m.toDeleted;
    }).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const pp = Math.max(1, Math.min(50, parseInt(perPage, 10) || 15));
    const pages = Math.max(1, Math.ceil(list.length / pp));
    const p = Math.max(1, Math.min(pages, parseInt(page, 10) || 1));
    return {
      items: list.slice((p - 1) * pp, p * pp),
      total: list.length,
      page: p,
      pages,
      perPage: pp,
      unread: this.unreadMessageCount(userId)
    };
  }

  markMessageRead(id, userId) {
    const msg = this.getMessageForUser(id, userId);
    if (!msg) return null;
    if (msg.toId === userId && !msg.readAt) {
      msg.readAt = nowIso();
      this.save();
    }
    return msg;
  }

  deleteMessageForUser(id, userId) {
    const msg = this.getMessageForUser(id, userId);
    if (!msg) return false;
    if (msg.toId === userId) msg.toDeleted = true;
    if (msg.fromId === userId) msg.fromDeleted = true;
    this.save();
    return true;
  }

  // ---------- 密码找回令牌（仅存 SHA-256 哈希） ----------
  _hashResetToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
  }

  createPasswordReset(userId, ttlMs = 30 * 60 * 1000) {
    const user = this.getUser(userId);
    if (!user) return { ok: false, error: '用户不存在。' };
    const now = Date.now();
    for (const r of this.data.passwordResets) {
      if (r.userId === user.id && !r.usedAt) r.usedAt = new Date(now).toISOString();
    }
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const record = {
      id: this.data.meta.nextResetId++,
      userId: user.id,
      tokenHash: this._hashResetToken(rawToken),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      usedAt: null
    };
    this.data.passwordResets.push(record);
    // 只保留最近 200 条重置记录
    if (this.data.passwordResets.length > 200) this.data.passwordResets = this.data.passwordResets.slice(-200);
    this.save();
    return { ok: true, token: rawToken, expiresAt: record.expiresAt };
  }

  findPasswordReset(rawToken) {
    if (!rawToken) return null;
    const h = this._hashResetToken(rawToken);
    const record = this.data.passwordResets.find((r) => r.tokenHash === h && !r.usedAt && Date.now() < Date.parse(r.expiresAt));
    if (!record) return null;
    const user = this.getUser(record.userId);
    if (!user) return null;
    return { record, user };
  }

  consumePasswordReset(rawToken, newPassword) {
    const found = this.findPasswordReset(rawToken);
    if (!found) return { ok: false, error: '重置链接无效或已过期，请重新申请。' };
    const result = this.updateUserPassword(found.user.id, newPassword);
    if (!result.ok) return result;
    found.record.usedAt = nowIso();
    this.save();
    return { ok: true, user: found.user };
  }

  // ---------- 站长信箱 ----------
  addMailboxMessage({ name, email, subject, message, ipHash }) {
    const nm = cleanLine(name || '访客', 60) || '访客';
    const mail = cleanLine(email || '', LIMITS.emailMax);
    if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return { ok: false, error: '邮箱格式不正确。' };
    const subj = cleanLine(subject || '', 100);
    const text = cleanText(message || '', 5000);
    if (!subj) return { ok: false, error: '请填写主题。' };
    if (text.length < 2) return { ok: false, error: '请填写来信内容。' };
    const id = this.data.meta.nextMailId++;
    const item = {
      id,
      name: nm,
      email: mail,
      subject: subj,
      message: text,
      createdAt: nowIso(),
      status: 'new',
      repliedAt: null,
      replyBody: '',
      ipHash: ipHash || ''
    };
    this.data.mailbox.push(item);
    if (this.data.mailbox.length > 2000) this.data.mailbox = this.data.mailbox.slice(-2000);
    this.save();
    return { ok: true, item };
  }

  getMailboxMessage(id) {
    const mid = parseInt(id, 10);
    return this.data.mailbox.find((m) => m.id === mid) || null;
  }

  listMailboxMessages(limit = 100) {
    return this.data.mailbox.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, Math.max(1, Math.min(500, parseInt(limit, 10) || 100)));
  }

  markMailboxRead(id) {
    const item = this.getMailboxMessage(id);
    if (!item) return null;
    if (item.status === 'new') { item.status = 'read'; this.save(); }
    return item;
  }

  markMailboxReplied(id, replyBody) {
    const item = this.getMailboxMessage(id);
    if (!item) return null;
    item.status = 'replied';
    item.repliedAt = nowIso();
    item.replyBody = cleanText(replyBody || '', 5000);
    this.save();
    return item;
  }

  deleteMailboxMessage(id) {
    const mid = parseInt(id, 10);
    const before = this.data.mailbox.length;
    this.data.mailbox = this.data.mailbox.filter((m) => m.id !== mid);
    if (this.data.mailbox.length !== before) { this.save(); return true; }
    return false;
  }

  mailboxNewCount() {
    return this.data.mailbox.filter((m) => m.status === 'new').length;
  }

  userPostCount(userId) {
    let n = 0;
    for (const t of this.data.threads) for (const p of t.posts) if (p.authorId === userId) n += 1;
    return n;
  }

  // ---------- 邀请码 ----------
  _newInviteCode() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const bytes = crypto.randomBytes(12);
      let body = '';
      for (let i = 0; i < 12; i += 1) body += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
      const code = 'ZS-' + body.slice(0, 4) + '-' + body.slice(4, 8) + '-' + body.slice(8, 12);
      if (!this.data.invites.some((x) => x.code === code)) return code;
    }
    throw new Error('无法生成唯一邀请码');
  }

  inviteStatus(invite) {
    if (!invite) return 'missing';
    if (invite.revoked) return 'revoked';
    if (invite.uses >= invite.maxUses) return 'used';
    if (invite.expiresAt && Date.now() > Date.parse(invite.expiresAt)) return 'expired';
    return 'active';
  }

  createInvites({ count = 1, note = '', createdBy = 'system', maxUses = 1, expiresDays = 30 } = {}) {
    const n = Math.max(1, Math.min(50, parseInt(count, 10) || 1));
    const uses = Math.max(1, Math.min(100, parseInt(maxUses, 10) || 1));
    const days = Math.max(1, Math.min(3650, parseInt(expiresDays, 10) || 30));
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    const created = [];
    for (let i = 0; i < n; i += 1) {
      const inv = {
        code: this._newInviteCode(),
        note: cleanLine(note, 80),
        createdAt,
        createdBy,
        maxUses: uses,
        uses: 0,
        usedBy: [],
        usedAt: null,
        expiresAt,
        revoked: false
      };
      this.data.invites.push(inv);
      created.push(inv);
    }
    this.save();
    return created;
  }

  normalizeInviteCode(code) {
    return String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  findInvite(code) {
    const c = this.normalizeInviteCode(code);
    return this.data.invites.find((x) => x.code === c) || null;
  }

  revokeInvite(code) {
    const inv = this.findInvite(code);
    if (!inv) return { ok: false, error: '邀请码不存在。' };
    if (this.inviteStatus(inv) === 'used') return { ok: false, error: '该邀请码已被使用，无需吊销。' };
    inv.revoked = true;
    this.save();
    return { ok: true };
  }

  listInvites() {
    return this.data.invites.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  // ---------- 板块 / 帖子 ----------
  boardStats() {
    return BOARDS.map((b) => {
      let threads = 0;
      let posts = 0;
      let lastAt = null;
      for (const t of this.data.threads) {
        if (t.board !== b.id) continue;
        threads += 1;
        posts += t.posts.length;
        if (!lastAt || t.updatedAt > lastAt) lastAt = t.updatedAt;
      }
      return { board: b, threads, posts, lastAt };
    });
  }

  getThread(id) {
    return this.data.threads.find((t) => t.id === id) || null;
  }

  touchThreadView(id) {
    const t = this.getThread(id);
    if (!t) return 0;
    t.views = (t.views || 0) + 1;
    this.save();
    return t.views;
  }

  listThreads({ board = null, page = 1, perPage = LIMITS.threadsPerPage } = {}) {
    let list = this.data.threads.filter((t) => !board || t.board === board);
    list.sort((a, b) => {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      if (a.updatedAt === b.updatedAt) return b.id - a.id;
      return a.updatedAt < b.updatedAt ? 1 : -1;
    });
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / perPage));
    const p = Math.max(1, Math.min(pages, parseInt(page, 10) || 1));
    const items = list.slice((p - 1) * perPage, p * perPage);
    return { items, total, page: p, pages, perPage };
  }

  latestThreads(limit = 8) {
    const list = this.data.threads.slice().sort((a, b) => {
      if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
      return a.updatedAt < b.updatedAt ? 1 : -1;
    });
    return list.slice(0, limit);
  }

  createThread({ board, title, body, authorId }) {
    const b = BOARD_MAP[board];
    if (!b) return { ok: false, error: '板块不存在。' };
    const author = this.getUser(authorId);
    if (!author) return { ok: false, error: '请先登录。' };
    if (b.adminOnly && author.role !== 'admin') return { ok: false, error: '该板块仅管理员可发帖。' };
    const t = cleanLine(title, LIMITS.titleMax + 1);
    if (t.length < LIMITS.titleMin || t.length > LIMITS.titleMax) return { ok: false, error: `标题长度需为 ${LIMITS.titleMin}–${LIMITS.titleMax} 个字符。` };
    const text = cleanText(body, LIMITS.bodyMax + 1);
    if (text.length < LIMITS.bodyMin || text.length > LIMITS.bodyMax) return { ok: false, error: `正文长度需为 ${LIMITS.bodyMin}–${LIMITS.bodyMax} 个字符。` };
    const ts = nowIso();
    const threadId = this.data.meta.nextThreadId++;
    const post = { id: this.data.meta.nextPostId++, authorId, createdAt: ts, articleNo: this.data.meta.nextArticleNo++, body: text };
    const thread = { id: threadId, board, title: t, authorId, createdAt: ts, updatedAt: ts, pinned: false, locked: false, views: 0, posts: [post] };
    this.data.threads.push(thread);
    this.save();
    return { ok: true, thread, post };
  }

  addReply({ threadId, authorId, body }) {
    const thread = this.getThread(threadId);
    if (!thread) return { ok: false, error: '帖子不存在。' };
    if (thread.locked) return { ok: false, error: '该帖已锁定，无法回复。' };
    const author = this.getUser(authorId);
    if (!author) return { ok: false, error: '请先登录。' };
    const text = cleanText(body, LIMITS.replyMax + 1);
    if (text.length < 1 || text.length > LIMITS.replyMax) return { ok: false, error: `回复长度需为 1–${LIMITS.replyMax} 个字符。` };
    const ts = nowIso();
    const post = { id: this.data.meta.nextPostId++, authorId, createdAt: ts, articleNo: this.data.meta.nextArticleNo++, body: text };
    thread.posts.push(post);
    thread.updatedAt = ts;
    this.save();
    return { ok: true, post, thread };
  }

  setThreadFlag(threadId, field, value) {
    const thread = this.getThread(threadId);
    if (!thread) return { ok: false, error: '帖子不存在。' };
    if (field !== 'pinned' && field !== 'locked') return { ok: false, error: '不支持的字段。' };
    thread[field] = !!value;
    this.save();
    return { ok: true, thread };
  }

  /** 编辑主题标题 / 板块 / 首帖正文（后台使用） */
  editThread(threadId, patch) {
    const thread = this.getThread(threadId);
    if (!thread) return { ok: false, error: '帖子不存在。' };
    if (patch.board !== undefined) {
      const b = BOARD_MAP[patch.board];
      if (!b) return { ok: false, error: '板块不存在。' };
      thread.board = patch.board;
    }
    if (patch.title !== undefined) {
      const t = cleanLine(patch.title, LIMITS.titleMax + 1);
      if (t.length < LIMITS.titleMin || t.length > LIMITS.titleMax) {
        return { ok: false, error: `标题长度需为 ${LIMITS.titleMin}–${LIMITS.titleMax} 个字符。` };
      }
      thread.title = t;
    }
    if (patch.body !== undefined) {
      const text = cleanText(patch.body, LIMITS.bodyMax + 1);
      if (text.length < LIMITS.bodyMin || text.length > LIMITS.bodyMax) {
        return { ok: false, error: `正文长度需为 ${LIMITS.bodyMin}–${LIMITS.bodyMax} 个字符。` };
      }
      if (!thread.posts || !thread.posts.length) return { ok: false, error: '主题缺少首帖。' };
      thread.posts[0].body = text;
      thread.posts[0].editedAt = nowIso();
    }
    thread.updatedAt = nowIso();
    this.invalidateArticles();
    this.save();
    return { ok: true, thread };
  }

  /** 编辑回复正文（后台使用；不允许改动首帖） */
  editPost(threadId, postId, body) {
    const thread = this.getThread(threadId);
    if (!thread) return { ok: false, error: '帖子不存在。' };
    const post = (thread.posts || []).find((p) => p.id === postId);
    if (!post) return { ok: false, error: '回复不存在。' };
    const text = cleanText(body, LIMITS.replyMax + 1);
    if (text.length < 1 || text.length > LIMITS.replyMax) {
      return { ok: false, error: `回复长度需为 1–${LIMITS.replyMax} 个字符。` };
    }
    post.body = text;
    post.editedAt = nowIso();
    thread.updatedAt = nowIso();
    this.invalidateArticles();
    this.save();
    return { ok: true, post, thread };
  }

  /** 删除主题（后台使用） */
  deleteThread(threadId) {
    const idx = this.data.threads.findIndex((t) => t.id === threadId);
    if (idx < 0) return { ok: false, error: '帖子不存在。' };
    const removed = this.data.threads.splice(idx, 1)[0];
    this.invalidateArticles();
    this.save();
    return { ok: true, thread: removed };
  }

  /** 删除回复（后台使用；首帖需删除整个主题，不能单独删） */
  deletePost(threadId, postId) {
    const thread = this.getThread(threadId);
    if (!thread) return { ok: false, error: '帖子不存在。' };
    const idx = (thread.posts || []).findIndex((p) => p.id === postId);
    if (idx < 0) return { ok: false, error: '回复不存在。' };
    if (idx === 0) return { ok: false, error: '首帖不能单独删除，请删除整个主题。' };
    const removed = thread.posts.splice(idx, 1)[0];
    thread.updatedAt = nowIso();
    this.invalidateArticles();
    this.save();
    return { ok: true, post: removed, thread };
  }

  // ---------- 搜索 ----------
  search(query, boardId) {
    const q = String(query == null ? '' : query).trim().slice(0, 80);
    if (!q) return { query: '', total: 0, results: [] };
    const needle = q.toLowerCase();
    const results = [];
    for (const t of this.data.threads) {
      if (boardId && t.board !== boardId) continue;
      const hits = [];
      const titleLower = t.title.toLowerCase();
      const ti = titleLower.indexOf(needle);
      if (ti >= 0) hits.push({ type: 'title', postId: null, snippet: { before: '', match: t.title.slice(ti, ti + q.length), after: t.title.slice(ti + q.length) } });
      for (const p of t.posts) {
        const pi = p.body.toLowerCase().indexOf(needle);
        if (pi >= 0) hits.push({ type: 'post', postId: p.id, articleNo: p.articleNo, authorId: p.authorId, createdAt: p.createdAt, snippet: makeSnippet(p.body, pi, q.length) });
      }
      if (hits.length) {
        results.push({ thread: t, board: BOARD_MAP[t.board] || null, hits: hits.slice(0, 4), hitCount: hits.length });
      }
    }
    results.sort((a, b) => (a.thread.updatedAt < b.thread.updatedAt ? 1 : -1));
    const total = results.length;
    return { query: q, total, results: results.slice(0, LIMITS.searchLimit) };
  }

  // ---------- NNTP 文章视图 ----------
  messageId(articleNo) {
    return `<article-${articleNo}@forum.${this.cfg.site.host}>`;
  }

  /** 全部文章（按 articleNo 升序）：每个帖子（主帖 + 回复）即一篇 news 文章 */
  allArticles() {
    if (!this._articleCache) {
      const list = [];
      const threads = this.data.threads.slice().sort((a, b) => a.id - b.id);
      for (const t of threads) {
        const b = BOARD_MAP[t.board];
        if (!b) continue;
        const root = t.posts[0];
        for (let i = 0; i < t.posts.length; i += 1) {
          const p = t.posts[i];
          const author = this.getUser(p.authorId);
          list.push({
            no: p.articleNo,
            postId: p.id,
            threadId: t.id,
            board: t.board,
            newsgroup: b.newsgroup,
            subject: t.title,
            author: author ? { username: author.username, displayName: author.displayName || author.username } : { username: 'unknown', displayName: '未知用户' },
            date: p.createdAt,
            messageId: this.messageId(p.articleNo),
            references: i > 0 ? this.messageId(root.articleNo) : null,
            body: p.body,
            isRoot: i === 0
          });
        }
      }
      list.sort((a, b) => a.no - b.no);
      this._articleCache = list;
    }
    return this._articleCache;
  }

  invalidateArticles() {
    this._articleCache = null;
  }

  groupArticles(newsgroup) {
    return this.allArticles().filter((a) => a.newsgroup === newsgroup);
  }

  findArticleByMessageId(msgid) {
    const target = String(msgid || '').trim().toLowerCase();
    return this.allArticles().find((a) => a.messageId.toLowerCase() === target) || null;
  }

  stats() {
    let posts = 0;
    for (const t of this.data.threads) posts += t.posts.length;
    return {
      users: this.data.users.length,
      threads: this.data.threads.length,
      posts,
      messages: this.data.messages.length,
      invitesActive: this.data.invites.filter((i) => this.inviteStatus(i) === 'active').length,
      latestArticleNo: this.data.meta.nextArticleNo - 1
    };
  }
}

// 写操作后让文章缓存失效：覆盖 save 即可
const originalSave = Store.prototype.save;
Store.prototype.save = function patchedSave() {
  this._articleCache = null;
  return originalSave.call(this);
};

module.exports = { Store, nowIso, cleanText, cleanLine };
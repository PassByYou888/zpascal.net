'use strict';

/**
 * zforum 配置：站点常量、板块 / 新闻组映射、限额与运行参数。
 * 运行参数全部可用环境变量覆盖；部署后请通过 .env 或环境变量设置站点地址与端口。
 */
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..');

const SITE = {
  name: 'Z-Studio',
  brandSub: 'Z 系软件能力平台',
  url: 'https://example.com',
  host: 'example.com',
  forumTitle: 'Z-Studio 社区论坛',
  forumDesc: 'Z 系开源项目与技术体系的公开交流区：Pascal / Free Pascal / Lazarus / Delphi、本地 AI 与智能体、LingoFuse 跨语言、Z-Studio 本机工作台。浏览与搜索开放，注册采用邀请码制；news（NNTP）为只读镜像。'
};

// 社区交流群信息（默认留空，部署后按需在后台或此处填写）
const QQ_GROUP = {
  name: '',
  number: '',
  members: '',
  category: '',
  intro: ''
};

// 板块即 NNTP 新闻组：一个板块对应一个新闻组
const BOARDS = [
  { id: 'announce', name: '站务公告', newsgroup: 'zpascal.announce', desc: '论坛公告、社区规则与官方动态', adminOnly: true },
  { id: 'general', name: '综合讨论', newsgroup: 'zpascal.general', desc: 'Pascal、AI、软件工程与日常交流', adminOnly: false },
  { id: 'pascal', name: 'Pascal 开发', newsgroup: 'zpascal.pascal', desc: 'Free Pascal / Lazarus / Delphi 与 Pascal 生态', adminOnly: false },
  { id: 'ai', name: 'AI 与智能体', newsgroup: 'zpascal.ai', desc: '本地模型、机器学习、MCP、Agent 与自动化', adminOnly: false },
  { id: 'lingofuse', name: 'LingoFuse 跨语言', newsgroup: 'zpascal.lingofuse', desc: '跨语言 ABI、代码生成器与多语言桥接', adminOnly: false },
  { id: 'zstudio', name: 'Z-Studio 与项目', newsgroup: 'zpascal.zstudio', desc: 'Z-Studio 工作台、Z 系开源项目与 Demo', adminOnly: false },
  { id: 'feedback', name: '站务与反馈', newsgroup: 'zpascal.feedback', desc: '问题反馈、功能建议与论坛建设', adminOnly: false }
];

const BOARD_MAP = Object.fromEntries(BOARDS.map((b) => [b.id, b]));

const LIMITS = {
  titleMin: 4,
  titleMax: 80,
  bodyMin: 2,
  bodyMax: 20000,
  replyMax: 10000,
  usernameRe: /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/,
  displayMax: 24,
  emailMax: 120,
  passMin: 8,
  passMax: 72,
  postsPerPage: 20,
  threadsPerPage: 30,
  searchLimit: 100,
  bodyBytesMax: 64 * 1024
};

function envInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function envBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

function loadConfig(env = process.env) {
  const fs = require('fs');
  const dataDir = env.ZF_DATA_DIR || path.join(APP_DIR, 'data');
  let opsToken = env.ZF_OPS_TOKEN || '';
  if (!opsToken) {
    try {
      opsToken = fs.readFileSync(path.join(dataDir, 'ops_token.txt'), 'utf8').trim();
    } catch (e) { opsToken = ''; }
  }
  const cfg = {
    appDir: APP_DIR,
    dataDir,
    dataFile: path.join(dataDir, 'forum.json'),
    secretFile: path.join(dataDir, 'secret.key'),
    siteDataDir: env.ZF_SITE_DATA_DIR || path.join(dataDir, 'site-data'),
    mailConfigFile: env.ZF_MAIL_CONFIG || path.join(dataDir, 'mail-config.json'),
    mailQueueFile: env.ZF_MAIL_QUEUE || path.join(dataDir, 'mail-queue.json'),
    mailOutboxDir: env.ZF_MAIL_OUTBOX || path.join(dataDir, 'mail-outbox'),
    smsConfigFile: env.ZF_SMS_CONFIG || path.join(dataDir, 'sms-config.json'),
    smsLogFile: env.ZF_SMS_LOG || path.join(dataDir, 'sms-log.jsonl'),
    masterEmail: env.ZF_MASTER_EMAIL || '',
    opsToken,
    logDir: env.ZF_LOG_DIR || path.join(APP_DIR, 'logs'),
    webRoot: env.ZF_WEBROOT || path.resolve(__dirname, '..', '..', 'wwwroot'),
    bind: env.ZF_BIND || '0.0.0.0',
    httpPort: envInt(env.ZF_HTTP_PORT, 80),
    httpsPort: envInt(env.ZF_HTTPS_PORT, 443),
    nntpPort: envInt(env.ZF_NNTP_PORT, 119),
    enableHttp: envBool(env.ZF_ENABLE_HTTP, true),
    enableHttps: envBool(env.ZF_ENABLE_HTTPS, false),
    enableNntp: envBool(env.ZF_ENABLE_NNTP, true),
    certPfx: env.ZF_CERT_PFX || path.join(APP_DIR, 'cert', 'site.pfx'),
    certPassFile: env.ZF_CERT_PASS_FILE || path.join(APP_DIR, 'cert', 'keystorePass.txt'),
    visitorSessionGapMs: envInt(env.ZF_VISITOR_SESSION_GAP_MS, 30 * 60 * 1000),
    site: SITE,
    qq: QQ_GROUP,
    boards: BOARDS,
    boardMap: BOARD_MAP,
    limits: LIMITS
  };
  return cfg;
}

module.exports = { APP_DIR, SITE, QQ_GROUP, BOARDS, BOARD_MAP, LIMITS, loadConfig };
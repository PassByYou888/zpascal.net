'use strict';

/**
 * zforum 配置：站点常量、板块 / 新闻组映射、限额与运行参数。
 * 运行参数全部可用环境变量覆盖；部署后请通过 .env 或环境变量设置站点地址与端口。
 */
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..');

const SITE = {
  name: '星栈开发平台',
  brandSub: '开源软件开发平台',
  url: 'https://example.com',
  host: 'example.com',
  forumTitle: '星栈开发平台 社区论坛',
  forumDesc: '开源空站模板社区论坛：支持板块、主题、回帖、站内消息与 NNTP 只读镜像。浏览与搜索开放，注册采用邀请码制。'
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
  { id: 'announce', name: '站务公告', newsgroup: 'zsite.announce', desc: '论坛公告与站点规则', adminOnly: true },
  { id: 'general', name: '综合讨论', newsgroup: 'zsite.general', desc: '日常交流与综合话题', adminOnly: false },
  { id: 'tech', name: '技术交流', newsgroup: 'zsite.tech', desc: '软件开发与技术讨论', adminOnly: false },
  { id: 'feedback', name: '站务与反馈', newsgroup: 'zsite.feedback', desc: '问题反馈、功能建议与论坛建设', adminOnly: false }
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
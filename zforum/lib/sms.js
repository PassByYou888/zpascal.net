'use strict';

/**
 * ZForum 短信通知：零依赖短信发送客户端 + 审计日志。
 *
 * 配置优先级：环境变量 > data/sms-config.json > 默认值。
 * 没有配置（或 enabled=false）时不发真实短信，只把发送尝试记为 skipped。
 *
 * 目前支持 provider=smsbao（短信宝，个人实名即可发送，通知/验证码类）：
 *   GET https://api.smsbao.com/sms?u=<用户名>&p=<密码MD5或ApiKey>&m=<手机号>&c=<内容>
 *   返回 "0" 视为提交成功；其余返回码见 SMSBAO_CODES。
 *   pass 字段：32 位十六进制按已 MD5 值直接使用；否则按明文登录密码自动 MD5；apiKey 字段优先。
 *
 * 安全：手机号只在日志中显示脱敏形式；密码/授权码不写入日志，也不在 status() 中回传。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SMSBAO_CODES = {
  '0': '提交成功',
  '30': '密码或 ApiKey 错误',
  '40': '账号不存在',
  '41': '账户余额或产品余量不足',
  '42': '账户已过期',
  '43': '调用服务器 IP 不在允许范围内',
  '50': '短信内容含敏感词',
  '51': '手机号码格式不正确',
  '52': '内容为空',
  '53': '内容过长',
  '-1': '短信宝参数错误'
};

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* ignore */ }
}

function nowIso() { return new Date().toISOString(); }

function maskPhone(phone) {
  const s = String(phone || '').replace(/\s+/g, '');
  if (s.length < 7) return s ? '***' : '';
  return s.slice(0, 3) + '****' + s.slice(-4);
}

function md5Hex(s) {
  return crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
}

function envBool(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  const s = String(v).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return fallback;
}

class Smser {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.dataDir = this.cfg.dataDir || path.join(process.cwd(), 'data');
    this.configFile = this.cfg.smsConfigFile || path.join(this.dataDir, 'sms-config.json');
    this.logFile = this.cfg.smsLogFile || path.join(this.dataDir, 'sms-log.jsonl');
  }

  getConfig() {
    let fileCfg = {};
    try {
      if (fs.existsSync(this.configFile)) {
        fileCfg = JSON.parse(fs.readFileSync(this.configFile, 'utf8').replace(/^\uFEFF/, '')) || {};
      }
    } catch (e) {
      fileCfg = { _parseError: String(e && e.message || e) };
    }
    const env = process.env;
    const pick = (envKey, fileKey, fallback) => {
      if (env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
      if (fileCfg[fileKey] !== undefined && fileCfg[fileKey] !== '') return fileCfg[fileKey];
      return fallback;
    };
    const timeoutMs = parseInt(pick('ZF_SMS_TIMEOUT_MS', 'timeoutMs', ''), 10) || 10000;
    return {
      enabled: envBool(pick('ZF_SMS_ENABLED', 'enabled', ''), fileCfg.enabled !== false && fs.existsSync(this.configFile)),
      provider: String(pick('ZF_SMS_PROVIDER', 'provider', 'smsbao')).trim().toLowerCase(),
      user: String(pick('ZF_SMS_USER', 'user', '')).trim(),
      apiKey: String(pick('ZF_SMS_APIKEY', 'apiKey', '')).trim(),
      pass: String(pick('ZF_SMS_PASS', 'pass', '')).trim(),
      phone: String(pick('ZF_SMS_PHONE', 'phone', '')).replace(/\s+/g, ''),
      contactTemplate: String(pick('ZF_SMS_CONTACT_TEMPLATE', 'contactTemplate', '')).trim(),
      testTemplate: String(pick('ZF_SMS_TEST_TEMPLATE', 'testTemplate', '')).trim(),
      timeoutMs: Math.max(3000, Math.min(30000, timeoutMs)),
      _parseError: fileCfg._parseError || ''
    };
  }

  isConfigured(cfg) {
    const c = cfg || this.getConfig();
    if (!c.enabled) return false;
    if (c.provider === 'smsbao') return !!(c.user && (c.apiKey || c.pass) && c.phone);
    return false;
  }

  _smsbaoPassword(c) {
    if (c.apiKey) return c.apiKey;
    if (/^[0-9a-fA-F]{32}$/.test(c.pass)) return c.pass.toLowerCase();
    return md5Hex(c.pass);
  }

  _appendLog(entry) {
    try {
      ensureDir(path.dirname(this.logFile));
      fs.appendFileSync(this.logFile, JSON.stringify(Object.assign({ at: nowIso() }, entry)) + '\n', 'utf8');
    } catch (e) { /* 日志失败不影响主流程 */ }
  }

  readRecentLog(limit) {
    try {
      if (!fs.existsSync(this.logFile)) return [];
      const lines = fs.readFileSync(this.logFile, 'utf8').split(/\r?\n/).filter(Boolean);
      return lines.slice(-(limit || 20)).reverse().map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
    } catch (e) { return []; }
  }

  async _sendSmsbao(c, phone, content) {
    const p = this._smsbaoPassword(c);
    const url = 'https://api.smsbao.com/sms?u=' + encodeURIComponent(c.user)
      + '&p=' + encodeURIComponent(p)
      + '&m=' + encodeURIComponent(phone)
      + '&c=' + encodeURIComponent(content);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), c.timeoutMs);
    try {
      const resp = await fetch(url, { method: 'GET', signal: ctrl.signal, headers: { 'Accept': 'text/plain' } });
      const text = (await resp.text()).trim();
      const code = text.split(/\r?\n/)[0].trim();
      if (code === '0') return { ok: true, code, message: SMSBAO_CODES['0'] };
      return { ok: false, code: code || ('HTTP' + resp.status), message: SMSBAO_CODES[code] || text.slice(0, 160) || ('HTTP ' + resp.status) };
    } catch (e) {
      const msg = e && e.name === 'AbortError' ? '短信接口超时' : String(e && e.message ? e.message : e);
      return { ok: false, code: 'network', message: msg.slice(0, 200) };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 发送一条短信。text 必填；opts 可覆盖 phone、kind、meta。
   * 不抛异常，统一返回 { ok, skipped, code, message, provider, phoneMasked, textPreview }。
   */
  async send(text, opts) {
    const o = opts || {};
    const c = this.getConfig();
    const phone = String(o.phone || c.phone || '').replace(/\s+/g, '');
    const content = String(text || '').trim();
    const base = {
      kind: o.kind || 'general',
      meta: o.meta || {},
      provider: c.provider,
      phoneMasked: maskPhone(phone),
      textPreview: content.slice(0, 80)
    };
    if (!content) {
      this._appendLog(Object.assign({ ok: false, skipped: true, code: 'empty_text', message: '短信内容为空' }, base));
      return { ok: false, skipped: true, code: 'empty_text', message: '短信内容为空' };
    }
    if (!this.isConfigured(c)) {
      const why = !c.enabled ? 'disabled' : (!c.phone ? 'phone_not_set' : 'credentials_not_set');
      this._appendLog(Object.assign({ ok: false, skipped: true, code: why, message: '短信通道未配置，未发送' }, base));
      return { ok: false, skipped: true, code: why, message: '短信通道未配置，未发送' };
    }
    if (c.provider !== 'smsbao') {
      this._appendLog(Object.assign({ ok: false, skipped: true, code: 'unsupported_provider', message: '不支持的短信服务商：' + c.provider }, base));
      return { ok: false, skipped: true, code: 'unsupported_provider', message: '不支持的短信服务商：' + c.provider };
    }
    const r = await this._sendSmsbao(c, phone, content);
    const entry = Object.assign({ ok: !!r.ok, skipped: false, code: r.code || '', message: r.message || '' }, base);
    this._appendLog(entry);
    return Object.assign({ ok: !!r.ok, skipped: false, code: r.code || '', message: r.message || '' }, base);
  }

  async sendTest(text) {
    const c = this.getConfig();
    const body = String(text || c.testTemplate || '【ZStudio】通知测试：联系管理员短信通道已配置成功。').trim();
    return this.send(body, { kind: 'test', meta: {} });
  }

  status() {
    const c = this.getConfig();
    const recent = this.readRecentLog(10);
    const counts = { ok: 0, failed: 0, skipped: 0 };
    for (const r of recent) {
      if (r.ok) counts.ok += 1;
      else if (r.skipped) counts.skipped += 1;
      else counts.failed += 1;
    }
    return {
      enabled: !!c.enabled,
      provider: c.provider,
      configured: this.isConfigured(c),
      hasUser: !!c.user,
      hasSecret: !!(c.apiKey || c.pass),
      phoneMasked: maskPhone(c.phone),
      contactTemplate: c.contactTemplate || '',
      configFile: this.configFile,
      parseError: c._parseError || '',
      recentCounts: counts,
      recent: recent.map((r) => ({
        at: r.at, ok: !!r.ok, skipped: !!r.skipped, kind: r.kind || '', code: r.code || '',
        message: r.message || '', phoneMasked: r.phoneMasked || '', textPreview: r.textPreview || ''
      }))
    };
  }
}

module.exports = { Smser, SMSBAO_CODES, maskPhone, md5Hex };
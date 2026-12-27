'use strict';

/**
 * zforum 运营统计：读取匿名访问日志（logs/access.log，JSONL），聚合为 /forum/stats 的 JSON。
 *
 * 日志每行由 server.js 在响应结束时写入，字段：
 *   t   时间戳(ms)  m 方法  p 路径(不含查询串)  s 状态码  ms 耗时
 *   ref Referer(截断)  ua User-Agent(截断)  bot 是否判定为爬虫/监测  ip 匿名哈希(每日轮换加盐，不可逆)
 *
 * 说明：只输出聚合数据，不输出原始 IP、完整 UA 或单条访问明细；不落公开站点以外的任何内容。
 */
const fs = require('fs');

const BOT_RE = /bot|crawler|spider|slurp|curl|wget|python-urllib|python-requests|go-http-client|okhttp|java\/|libwww|lynx|w3m|headless|monitor|uptime|pingdom|zgrab|masscan|nmap|httpclient|powershell|postman|insomnia|zpascal-ops/i;

function isBotUa(ua) {
  return BOT_RE.test(String(ua || ''));
}

function dayKey(ts) {
  // 固定按北京时间（UTC+8）切日
  return new Date(ts + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function isPageViewPath(p) {
  if (!p || p === '/forum/health' || p === '/forum/stats') return false;
  if (p.indexOf('/assets/') >= 0 || p.indexOf('/forum/assets/') >= 0) return false;
  if (/\.(css|js|mjs|json|xml|txt|png|jpe?g|webp|gif|ico|svg|woff2?|map)$/i.test(p)) return false;
  return p === '/' || p.endsWith('/') || p.endsWith('.html');
}

function readLines(logFile, maxBytes) {
  // 只读取文件尾部最多 maxBytes（防止日志过大时拖慢请求）
  let fd;
  try {
    const st = fs.statSync(logFile);
    const start = maxBytes && st.size > maxBytes ? st.size - maxBytes : 0;
    fd = fs.openSync(logFile, 'r');
    const len = st.size - start;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, start);
    let text = buf.toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      if (nl >= 0) text = text.slice(nl + 1);
    }
    return text.split('\n');
  } catch (e) {
    return [];
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (e) { /* ignore */ }
    }
  }
}

function summarizeAccess(logFile, opts) {
  const o = opts || {};
  const days = Math.min(Math.max(parseInt(o.days, 10) || 14, 1), 90);
  const now = o.now || Date.now();
  const topN = Math.min(Math.max(parseInt(o.topN, 10) || 12, 1), 50);
  const maxBytes = o.maxBytes || 8 * 1024 * 1024;
  const todayKey = dayKey(now);
  const dayKeys = [];
  for (let i = days - 1; i >= 0; i--) {
    dayKeys.push(dayKey(now - i * 86400 * 1000));
  }
  const dayMap = {};
  for (const k of dayKeys) dayMap[k] = { date: k, pv: 0, uv: 0, forumPv: 0, sitePv: 0, _ips: new Set() };

  const pageCount = {};
  const refCount = {};
  const totals = { requests: 0, pageViews: 0, visitors: 0, forumPageViews: 0, sitePageViews: 0, botRequests: 0, registerPosts: 0, loginPosts: 0 };
  const allIps = new Set();

  const lines = readLines(logFile, maxBytes);
  for (const line of lines) {
    const s = line.trim();
    if (!s) continue;
    let e;
    try { e = JSON.parse(s); } catch (err) { continue; }
    if (!e || typeof e.t !== 'number') continue;
    const dk = dayKey(e.t);
    const inWindow = dayKeys.indexOf(dk) >= 0;
    if (e.bot) totals.botRequests++;
    if (inWindow) totals.requests++;
    const p = String(e.p || '');
    const m = String(e.m || '').toUpperCase();
    if (m === 'POST' && p === '/forum/register') totals.registerPosts++;
    if (m === 'POST' && p === '/forum/login') totals.loginPosts++;
    if (e.bot || (m !== 'GET' && m !== 'HEAD')) continue;
    if (!isPageViewPath(p)) continue;
    if (inWindow) {
      const d = dayMap[dk];
      d.pv++;
      if (e.ip) d._ips.add(e.ip);
      if (p.indexOf('/forum/') === 0 || p === '/forum') d.forumPv++; else d.sitePv++;
      pageCount[p] = (pageCount[p] || 0) + 1;
      totals.pageViews++;
      totals.visitors = 0; // 占位，下方重算
      if (p.indexOf('/forum/') === 0 || p === '/forum') totals.forumPageViews++; else totals.sitePageViews++;
      if (e.ip) allIps.add(e.ip);
      if (e.ref) {
        try {
          const h = new URL(e.ref).hostname.replace(/^www\./, '');
          if (h && h.indexOf('example.com') < 0) refCount[h] = (refCount[h] || 0) + 1;
        } catch (err) { /* ignore */ }
      }
    }
  }
  totals.visitors = allIps.size;

  const today = dayMap[todayKey] || { date: todayKey, pv: 0, uv: 0, forumPv: 0, sitePv: 0, _ips: new Set() };
  const dayList = dayKeys.map((k) => {
    const d = dayMap[k];
    return { date: d.date, pv: d.pv, uv: d._ips.size, forumPv: d.forumPv, sitePv: d.sitePv };
  });
  const topPages = Object.keys(pageCount)
    .map((k) => ({ path: k, pv: pageCount[k] }))
    .sort((a, b) => b.pv - a.pv || (a.path < b.path ? -1 : 1))
    .slice(0, topN);
  const referers = Object.keys(refCount)
    .map((k) => ({ host: k, hits: refCount[k] }))
    .sort((a, b) => b.hits - a.hits || (a.host < b.host ? -1 : 1))
    .slice(0, 10);

  return {
    ok: true,
    service: 'zforum-ops',
    generatedAt: new Date(now).toISOString(),
    timezone: 'Asia/Shanghai (UTC+8)',
    windowDays: days,
    today: { date: today.date, pv: today.pv, uv: today._ips.size, forumPv: today.forumPv, sitePv: today.sitePv },
    totals7d: (() => {
      // 近 7 天汇总（窗口不足 7 天时按现有天数）
      const n = Math.min(7, dayKeys.length);
      const keys = dayKeys.slice(dayKeys.length - n);
      let pv = 0; let forumPv = 0; let sitePv = 0; const ips = new Set();
      for (const k of keys) {
        const d = dayMap[k];
        pv += d.pv; forumPv += d.forumPv; sitePv += d.sitePv;
        for (const x of d._ips) ips.add(x);
      }
      return { days: n, pv, uv: ips.size, forumPv, sitePv };
    })(),
    totals,
    days: dayList,
    topPages,
    referers
  };
}

module.exports = { summarizeAccess, isBotUa, isPageViewPath, dayKey };
'use strict';

/**
 * zforum NNTP（news）只读镜像服务。
 *
 * 需求：news 协议侧「关闭注册、不允许注册，只允许浏览与搜索」。
 * 实现：仅实现读命令（GROUP / ARTICLE / HEAD / BODY / STAT / OVER / HDR / XPAT /
 *       LIST / LISTGROUP / NEWGROUPS / NEWNEWS 等）；AUTHINFO → 502，
 *       POST → 440，IHAVE / CHECK / TAKETHIS / MODE STREAM → 500，一律拒绝。
 *
 * 每篇帖子（主帖与每个回复）是一篇独立的 news 文章，articleNo 全局递增且持久化。
 */
const net = require('net');

const CAPABILITIES = ['VERSION 2', 'IMPLEMENTATION zforum-nntp 1.0', 'READER', 'LIST ACTIVE NEWSGROUPS OVERVIEW.FMT HEADERS', 'OVER', 'HDR', 'XPAT'];

const HELP_LINES = [
  'Z-Studio Forum NNTP read-only mirror',
  'Allowed (browse & search only):',
  '  CAPABILITIES  DATE  HELP  MODE READER  QUIT',
  '  LIST [ACTIVE|NEWSGROUPS|OVERVIEW.FMT|HEADERS] [wildmat]',
  '  LISTGROUP [group [range]]',
  '  GROUP group   LAST   NEXT',
  '  ARTICLE | HEAD | BODY | STAT [number | <message-id>]',
  '  OVER | XOVER [range]',
  '  HDR | XHDR header [range | <message-id>]',
  '  XPAT header range pattern...',
  '  NEWGROUPS date time [GMT]   NEWNEWS wildmat date time [GMT]',
  'Disabled on this server:',
  '  AUTHINFO (registration / authentication closed -> 502)',
  '  POST (read-only, posting closed -> 440)',
  '  IHAVE / CHECK / TAKETHIS / MODE STREAM (transit feed closed -> 500)'
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function p2(n) {
  return String(n).padStart(2, '0');
}

function rfc5322Date(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toUTCString();
  return DAYS[d.getUTCDay()] + ', ' + p2(d.getUTCDate()) + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()) + ' +0000';
}

function encodeMimeWord(text) {
  const s = String(text == null ? '' : text).replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  return '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
}

/** 解码 RFC 2047 encoded-word（仅 UTF-8 的 B / Q 编码），用于 XPAT 搜索人类可读文本 */
function decodeMimeWords(text) {
  return String(text == null ? '' : text).replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (m, charset, enc, data) => {
    try {
      if (!/^utf-?8$/i.test(charset)) return m;
      if (enc.toUpperCase() === 'B') return Buffer.from(data, 'base64').toString('utf8');
      const bytes = [];
      const q = data.replace(/_/g, ' ');
      for (let i = 0; i < q.length; i += 1) {
        if (q[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(q.slice(i + 1, i + 3))) {
          bytes.push(parseInt(q.slice(i + 1, i + 3), 16));
          i += 2;
        } else {
          bytes.push(q.charCodeAt(i));
        }
      }
      return Buffer.from(bytes).toString('utf8');
    } catch (e) {
      return m;
    }
  });
}

function oneLine(value) {
  return String(value == null ? '' : value).replace(/[\t\r\n]+/g, ' ').trim();
}

function bodyLines(body) {
  return String(body == null ? '' : body).replace(/\r\n?/g, '\n').split('\n');
}

/** wildmat（* ? [...]）→ 正则，默认忽略 ASCII 大小写 */
function wildmatToRegex(pattern) {
  const pat = String(pattern || '');
  let re = '';
  for (let i = 0; i < pat.length; i += 1) {
    const c = pat[i];
    if (c === '*') re += '.*';
    else if (c === '?') re += '.';
    else if (c === '[') {
      let j = i + 1;
      let cls = '[';
      if (pat[j] === '^' || pat[j] === '!') {
        cls += '^';
        j += 1;
      }
      while (j < pat.length && pat[j] !== ']') {
        if (pat[j] === '\\' && j + 1 < pat.length) {
          cls += '\\' + pat[j + 1];
          j += 2;
        } else {
          cls += pat[j];
          j += 1;
        }
      }
      if (j >= pat.length) {
        re += '\\[';
      } else {
        re += cls + ']';
        i = j;
      }
    } else if (c === '\\' && i + 1 < pat.length) {
      i += 1;
      re += pat[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  try {
    return new RegExp('^' + re + '$', 'i');
  } catch (e) {
    return /$^/;
  }
}

function parseRange(spec, articles) {
  if (spec == null || spec === '') return articles;
  const m = /^(\d+)(?:-(\d+)?)?$/.exec(spec);
  if (!m) return null;
  const from = parseInt(m[1], 10);
  const hasDash = spec.indexOf('-') >= 0;
  const to = hasDash ? (m[2] ? parseInt(m[2], 10) : Infinity) : from;
  if (to < from) return null;
  return articles.filter((a) => a.no >= from && a.no <= to);
}

function parseNewgroupsDate(dateStr, timeStr) {
  // YYYYMMDD 或 YYMMDD；HHMMSS 或 HHMM
  const d = String(dateStr || '');
  const t = String(timeStr || '');
  let year;
  let rest;
  if (/^\d{8}$/.test(d)) {
    year = parseInt(d.slice(0, 4), 10);
    rest = d.slice(4);
  } else if (/^\d{6}$/.test(d)) {
    year = 2000 + parseInt(d.slice(0, 2), 10);
    rest = d.slice(2);
  } else {
    return null;
  }
  const mm = /^\d{4,6}$/.test(t) ? t : null;
  if (!mm) return null;
  const month = parseInt(rest.slice(0, 2), 10) - 1;
  const day = parseInt(rest.slice(2, 4), 10);
  const hh = parseInt(mm.slice(0, 2), 10);
  const mi = parseInt(mm.slice(2, 4), 10);
  const ss = mm.length >= 6 ? parseInt(mm.slice(4, 6), 10) : 0;
  const ts = Date.UTC(year, month, day, hh, mi, ss);
  return Number.isNaN(ts) ? null : ts;
}

function createNntpServer({ store, cfg, log }) {
  const host = cfg.site.host;

  function fromLine(a) {
    const u = String(a.author.username || 'unknown').replace(/[^A-Za-z0-9_.-]/g, '_');
    return encodeMimeWord(a.author.displayName) + ' <' + u + '@forum.' + host + '>';
  }

  function articleBytes(a) {
    return Buffer.byteLength(formatArticle(a), 'utf8');
  }

  function articleLineCount(a) {
    return bodyLines(a.body).length;
  }

  function headerGetters() {
    return {
      subject: (a) => a.subject,
      from: (a) => fromLine(a),
      date: (a) => rfc5322Date(a.date),
      'message-id': (a) => a.messageId,
      references: (a) => a.references || '',
      newsgroups: (a) => a.newsgroup,
      xref: (a) => host + ' ' + a.newsgroup + ':' + a.no,
      ':bytes': (a) => String(articleBytes(a)),
      ':lines': (a) => String(articleLineCount(a)),
      'x-forum-thread': (a) => 'https://' + host + '/forum/t/' + a.threadId
    };
  }
  const GETTERS = headerGetters();

  function formatHeaders(a) {
    const out = [];
    out.push('Path: ' + host + '!not-for-mail');
    out.push('From: ' + fromLine(a));
    out.push('Newsgroups: ' + a.newsgroup);
    out.push('Subject: ' + encodeMimeWord(a.subject));
    out.push('Date: ' + rfc5322Date(a.date));
    out.push('Message-ID: ' + a.messageId);
    if (a.references) out.push('References: ' + a.references);
    out.push('Xref: ' + host + ' ' + a.newsgroup + ':' + a.no);
    out.push('X-Forum-Thread: https://' + host + '/forum/t/' + a.threadId);
    out.push('X-Forum-Author: ' + String(a.author.username || 'unknown').replace(/[^A-Za-z0-9_.-]/g, '_'));
    out.push('MIME-Version: 1.0');
    out.push('Content-Type: text/plain; charset=UTF-8');
    out.push('Content-Transfer-Encoding: 8bit');
    return out;
  }

  function formatBodyLines(a) {
    return bodyLines(a.body).map((l) => l.replace(/\r/g, ''));
  }

  function formatArticle(a) {
    return formatHeaders(a).join('\r\n') + '\r\n\r\n' + formatBodyLines(a).join('\r\n') + '\r\n';
  }

  function overviewFields(a) {
    const refs = a.references || '';
    return [
      oneLine(a.subject),
      oneLine(fromLine(a)),
      rfc5322Date(a.date),
      a.messageId,
      refs,
      String(articleBytes(a)),
      String(articleLineCount(a)),
      host + ' ' + a.newsgroup + ':' + a.no
    ];
  }

  function activeLine(groupName) {
    const list = store.groupArticles(groupName);
    if (!list.length) return groupName + ' 0 0 y';
    return groupName + ' ' + list[list.length - 1].no + ' ' + list[0].no + ' y';
  }

  function sendLine(sock, text) {
    if (sock.writable) sock.write(text + '\r\n');
  }

  function sendBlock(sock, statusLine, lines) {
    if (!sock.writable) return;
    let payload = statusLine + '\r\n';
    for (const raw of lines) {
      const text = String(raw);
      payload += (text.startsWith('.') ? '.' + text : text) + '\r\n';
    }
    payload += '.\r\n';
    sock.write(payload);
  }

  function boardByGroup(name) {
    return cfg.boards.find((b) => b.newsgroup === name) || null;
  }

  function resolveArticle(conn, arg) {
    const state = conn.state;
    if (!arg) {
      if (!state.group) return { code: 412, msg: 'no newsgroup selected' };
      if (state.currentNo == null) return { code: 420, msg: 'no current article selected' };
      const a = state.articles.find((x) => x.no === state.currentNo);
      if (!a) return { code: 423, msg: 'no article with that number' };
      return { article: a };
    }
    if (arg.startsWith('<')) {
      const a = store.findArticleByMessageId(arg);
      if (!a) return { code: 430, msg: 'no article with that message-id' };
      return { article: a, byMsgId: true };
    }
    if (!/^\d+$/.test(arg)) return { code: 501, msg: 'syntax error' };
    if (!state.group) return { code: 412, msg: 'no newsgroup selected' };
    const n = parseInt(arg, 10);
    const idx = state.articles.findIndex((x) => x.no === n);
    if (idx < 0) return { code: 423, msg: 'no article with that number' };
    state.currentIndex = idx;
    state.currentNo = n;
    return { article: state.articles[idx] };
  }

  function handleCommand(conn, rawLine) {
    const sock = conn.socket;
    const state = conn.state;
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) {
      return sendLine(sock, '500 command not recognized (empty line)');
    }
    const spaceIdx = line.indexOf(' ');
    const cmdRaw = (spaceIdx < 0 ? line : line.slice(0, spaceIdx)).trim().toUpperCase();
    const rest = (spaceIdx < 0 ? '' : line.slice(spaceIdx + 1)).trim();
    const args = rest ? rest.split(/\s+/) : [];

    // ---- 注册 / 认证 / 发帖 / 转信：一律关闭 ----
    if (cmdRaw === 'AUTHINFO') {
      return sendLine(sock, '502 Registration and authentication are disabled on this read-only news server.');
    }
    if (cmdRaw === 'POST') {
      return sendLine(sock, '440 Posting is disabled: this news server is a read-only mirror. Posting and registration are closed; browsing and searching only.');
    }
    if (cmdRaw === 'IHAVE' || cmdRaw === 'CHECK' || cmdRaw === 'TAKETHIS') {
      return sendLine(sock, '500 ' + cmdRaw + ' is disabled: this is a read-only news server (no transit feed, posting or registration).');
    }
    if (cmdRaw === 'MODE') {
      const sub = (args[0] || '').toUpperCase();
      if (sub === 'READER') return sendLine(sock, '200 Reader mode: read-only mirror; browse and search only; posting and registration are disabled.');
      if (sub === 'STREAM') return sendLine(sock, '500 Streaming (MODE STREAM) is disabled on this read-only news server.');
      return sendLine(sock, '501 Unknown MODE ' + (args[0] || ''));
    }
    if (cmdRaw === 'SLAVE') return sendLine(sock, '202 Slave status noted (read-only mirror).');

    // ---- 基础 ----
    if (cmdRaw === 'QUIT') {
      sendLine(sock, '205 ' + host + ' closing connection - goodbye');
      conn.closed = true;
      sock.end();
      return;
    }
    if (cmdRaw === 'CAPABILITIES') {
      return sendBlock(sock, '101 Capability list:', CAPABILITIES);
    }
    if (cmdRaw === 'HELP') {
      return sendBlock(sock, '100 Help text follows', HELP_LINES);
    }
    if (cmdRaw === 'DATE') {
      const d = new Date();
      return sendLine(sock, '111 ' + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()));
    }

    // ---- 列表 ----
    if (cmdRaw === 'LIST') {
      const keyword = (args[0] || 'ACTIVE').toUpperCase();
      const pattern = args[1];
      const re = pattern ? wildmatToRegex(pattern) : null;
      const match = (name) => !re || re.test(name);
      if (keyword === 'ACTIVE') {
        const lines = cfg.boards.map((b) => activeLine(b.newsgroup)).filter((l) => match(l.split(' ')[0]));
        return sendBlock(sock, '215 list of newsgroups follows', lines);
      }
      if (keyword === 'NEWSGROUPS') {
        const lines = cfg.boards.filter((b) => match(b.newsgroup)).map((b) => b.newsgroup + ' ' + oneLine(b.name + ' - ' + b.desc));
        return sendBlock(sock, '215 information follows', lines);
      }
      if (keyword === 'OVERVIEW.FMT') {
        return sendBlock(sock, '215 Order of fields in overview database:', ['Subject:', 'From:', 'Date:', 'Message-ID:', 'References:', ':bytes', ':lines', 'Xref:']);
      }
      if (keyword === 'HEADERS') {
        return sendBlock(sock, '215 Headers follow (syntax: HDR header)', ['Subject', 'From', 'Date', 'Message-ID', 'References', 'Newsgroups', 'Xref', ':bytes', ':lines']);
      }
      return sendLine(sock, '501 Unknown LIST keyword ' + keyword);
    }
    if (cmdRaw === 'LISTGROUP') {
      const groupName = args[0] || state.group;
      if (!groupName) return sendLine(sock, '501 no newsgroup specified');
      if (!boardByGroup(groupName)) return sendLine(sock, '411 no such newsgroup');
      const all = store.groupArticles(groupName);
      state.group = groupName;
      state.articles = all;
      let list = all;
      if (args[1]) {
        list = parseRange(args[1], all);
        if (!list) return sendLine(sock, '501 syntax error in range');
      }
      if (all.length) {
        state.currentIndex = 0;
        state.currentNo = all[0].no;
      } else {
        state.currentIndex = -1;
        state.currentNo = null;
      }
      const low = all.length ? all[0].no : 0;
      const high = all.length ? all[all.length - 1].no : 0;
      return sendBlock(sock, '211 ' + list.length + ' ' + low + ' ' + high + ' ' + groupName + ' list follows', list.map((a) => String(a.no)));
    }
    if (cmdRaw === 'NEWGROUPS') {
      if (args.length < 2) return sendLine(sock, '501 syntax: NEWGROUPS date time [GMT]');
      const since = parseNewgroupsDate(args[0], args[1]);
      if (since == null) return sendLine(sock, '501 bad date/time syntax');
      const lines = cfg.boards.map((b) => activeLine(b.newsgroup));
      return sendBlock(sock, '231 list of new newsgroups follows', lines);
    }
    if (cmdRaw === 'NEWNEWS') {
      if (args.length < 3) return sendLine(sock, '501 syntax: NEWNEWS wildmat date time [GMT]');
      const since = parseNewgroupsDate(args[1], args[2]);
      if (since == null) return sendLine(sock, '501 bad date/time syntax');
      const re = args[0] === '*' ? null : wildmatToRegex(args[0]);
      const lines = store
        .allArticles()
        .filter((a) => (re ? re.test(a.newsgroup) : true) && Date.parse(a.date) >= since)
        .map((a) => a.messageId);
      return sendBlock(sock, '230 list of new articles follows', lines);
    }

    // ---- 选组 / 游标 ----
    if (cmdRaw === 'GROUP') {
      const groupName = args[0];
      if (!groupName) return sendLine(sock, '501 syntax: GROUP group');
      if (!boardByGroup(groupName)) return sendLine(sock, '411 no such newsgroup');
      const list = store.groupArticles(groupName);
      state.group = groupName;
      state.articles = list;
      if (!list.length) {
        state.currentIndex = -1;
        state.currentNo = null;
        return sendLine(sock, '211 0 0 0 ' + groupName);
      }
      state.currentIndex = 0;
      state.currentNo = list[0].no;
      return sendLine(sock, '211 ' + list.length + ' ' + list[0].no + ' ' + list[list.length - 1].no + ' ' + groupName);
    }
    if (cmdRaw === 'LAST' || cmdRaw === 'NEXT') {
      if (!state.group) return sendLine(sock, '412 no newsgroup selected');
      if (state.currentNo == null || state.currentIndex == null || state.currentIndex < 0) return sendLine(sock, '420 no current article selected');
      const idx = state.currentIndex + (cmdRaw === 'NEXT' ? 1 : -1);
      if (idx < 0) return sendLine(sock, '422 no previous article in this group');
      if (idx >= state.articles.length) return sendLine(sock, cmdRaw === 'NEXT' ? '421 no next article in this group' : '422 no previous article in this group');
      state.currentIndex = idx;
      state.currentNo = state.articles[idx].no;
      return sendLine(sock, '223 ' + state.articles[idx].no + ' ' + state.articles[idx].messageId + ' article retrieved - request text separately');
    }

    // ---- 取文章 ----
    if (cmdRaw === 'ARTICLE' || cmdRaw === 'HEAD' || cmdRaw === 'BODY' || cmdRaw === 'STAT') {
      const res = resolveArticle(conn, args[0]);
      if (res.code) return sendLine(sock, res.code + ' ' + res.msg);
      const a = res.article;
      if (cmdRaw === 'STAT') return sendLine(sock, '223 ' + a.no + ' ' + a.messageId + ' article exists');
      if (cmdRaw === 'HEAD') return sendBlock(sock, '221 ' + a.no + ' ' + a.messageId + ' headers follow', formatHeaders(a));
      if (cmdRaw === 'BODY') return sendBlock(sock, '222 ' + a.no + ' ' + a.messageId + ' body follows', formatBodyLines(a));
      return sendBlock(sock, '220 ' + a.no + ' ' + a.messageId + ' article follows', formatHeaders(a).concat(['']).concat(formatBodyLines(a)));
    }

    // ---- 概览（浏览列表） ----
    if (cmdRaw === 'OVER' || cmdRaw === 'XOVER') {
      if (!state.group) return sendLine(sock, '412 no newsgroup selected');
      const list = args[0] ? parseRange(args[0], state.articles) : state.articles;
      if (!list) return sendLine(sock, '501 syntax error in range');
      const lines = list.map((a) => a.no + '\t' + overviewFields(a).join('\t'));
      return sendBlock(sock, '224 overview information follows', lines);
    }

    // ---- 按头字段取 ----
    if (cmdRaw === 'HDR' || cmdRaw === 'XHDR') {
      if (!args[0]) return sendLine(sock, '501 syntax: ' + cmdRaw + ' header [range | <message-id>]');
      const getter = GETTERS[args[0].toLowerCase()];
      if (!getter) return sendLine(sock, '501 header not available: ' + args[0]);
      const target = args[1];
      let list;
      if (target && target.startsWith('<')) {
        const a = store.findArticleByMessageId(target);
        if (!a) return sendLine(sock, '430 no article with that message-id');
        list = [a];
      } else {
        if (!state.group) return sendLine(sock, '412 no newsgroup selected');
        list = target ? parseRange(target, state.articles) : state.articles;
        if (!list) return sendLine(sock, '501 syntax error in range');
      }
      const lines = list.map((a) => a.no + ' ' + oneLine(getter(a)));
      return sendBlock(sock, '225 headers follow', lines);
    }

    // ---- 搜索（通配符匹配头字段） ----
    if (cmdRaw === 'XPAT') {
      if (!state.group) return sendLine(sock, '412 no newsgroup selected');
      if (args.length < 3) return sendLine(sock, '501 syntax: XPAT header range pattern...');
      const getter = GETTERS[args[0].toLowerCase()];
      if (!getter) return sendLine(sock, '501 header not available: ' + args[0]);
      const list = parseRange(args[1], state.articles);
      if (!list) return sendLine(sock, '501 syntax error in range');
      const regexes = args.slice(2).map(wildmatToRegex);
      const hits = list.filter((a) => {
        const raw = oneLine(getter(a));
        const readable = oneLine(decodeMimeWords(raw));
        return regexes.some((re) => re.test(readable) || re.test(raw));
      });
      return sendBlock(sock, '221 header information follows', hits.map((a) => a.no + ' ' + oneLine(getter(a))));
    }

    return sendLine(sock, '500 command not recognized: ' + cmdRaw.slice(0, 40));
  }

  // 单连接处理逻辑独立成函数：既用于独立 119 端口，也供 80/443 端口复用（HTTP/NNTP 自动识别）
  function attachConnection(socket) {
    socket.setTimeout(300000);
    socket.setNoDelay(true);
    const conn = { socket, state: { group: null, articles: [], currentIndex: -1, currentNo: null }, buffer: '', closed: false };
    sendLine(socket, '200 ' + host + ' zforum NNTP ready - read-only mirror: browse and search only; posting and registration are disabled');
    socket.on('data', (chunk) => {
      if (conn.closed) return;
      conn.buffer += chunk.toString('utf8');
      if (conn.buffer.length > 65536) {
        sendLine(socket, '500 line too long');
        conn.buffer = '';
        return;
      }
      let idx;
      while (!conn.closed && (idx = conn.buffer.indexOf('\n')) >= 0) {
        const line = conn.buffer.slice(0, idx);
        conn.buffer = conn.buffer.slice(idx + 1);
        if (line.length > 4096) {
          sendLine(socket, '500 line too long');
          continue;
        }
        try {
          handleCommand(conn, line);
        } catch (e) {
          if (log) log('nntp handler error: ' + (e && e.stack ? e.stack : e));
          sendLine(socket, '403 internal error');
        }
      }
    });
    socket.on('timeout', () => {
      sendLine(socket, '400 idle timeout - closing connection');
      socket.end();
    });
    socket.on('error', () => {
      /* 客户端异常断开，忽略 */
    });
  }

  const server = net.createServer({ allowHalfOpen: false }, attachConnection);
  server.attachConnection = attachConnection;

  server.maxConnections = 256;
  server.on('error', (err) => {
    if (log) log('nntp server error: ' + err.message);
  });

  return server;
}

module.exports = { createNntpServer };
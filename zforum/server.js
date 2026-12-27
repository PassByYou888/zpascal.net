#!/usr/bin/env node
'use strict';

/**
 * zforum 入口：同一进程内启动
 *   - HTTP  (默认 0.0.0.0:80)   静态站点 + /forum 论坛；同端口自动识别 NNTP（备用 news 入口）
 *   - HTTPS (默认 0.0.0.0:443)  同上，使用 example.com 的 PFX 证书；同端口自动识别 NNTPS（备用 news 入口）
 *   - NNTP  (默认 0.0.0.0:119)  news 只读镜像（浏览 + 搜索，关闭注册/发帖）
 *
 * 端口复用规则（仅当 119 被云安全组/网络屏蔽时使用）：
 *   HTTP / HTTPS 客户端连上后会立刻发送请求；NNTP / NNTPS 客户端按协议等待服务端先发 200 欢迎语。
 *   因此对每个新连接先「静候」一小段时间（ZF_PEEK_MS，默认 180ms）：
 *     收到客户端数据 -> 交还给 HTTP 解析器；什么都没有 -> 交还给 NNTP 处理器发送欢迎语。
 *   即：news://example.com:80（明文）或 nntps://example.com:443（TLS）均可浏览与搜索。
 *
 * HTTPS 的 PFX 为旧式 PKCS12 加密，需要用 `node --openssl-legacy-provider server.js` 启动
 * （Windows 服务包装器 ZForumHost.exe 已固定传入该参数）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');
const http = require('http');
const { loadConfig } = require('./lib/config');
const { Store } = require('./lib/store');
const { WebApp } = require('./lib/web');
const { createNntpServer } = require('./lib/nntp');
const { seedInitialData } = require('./lib/seed');
const { isBotUa } = require('./lib/opsstats');

function log() {
  const args = Array.prototype.slice.call(arguments);
  console.log.apply(console, ['[' + new Date().toISOString() + ']'].concat(args));
}

function listenAsync(server, port, host, label) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(new Error(label + ' listen ' + host + ':' + port + ' failed: ' + err.message));
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      server.on('error', (err) => log(label + ' server error:', err.message));
      log(label + ' listening on ' + host + ':' + port);
      resolve();
    });
  });
}

/**
 * 在「HTTP(S) 与 NNTP(S) 共用」的端口上，根据客户端是否先发数据来分流。
 * @param {net.Socket} socket  新连接（明文 socket 或已完成 TLS 握手的 TLSSocket）
 * @param {(s: net.Socket) => void} onHttp  判定为 HTTP：把连接（含已预读的首包）交给 http.Server
 * @param {(s: net.Socket) => void} onNntp  判定为 NNTP：把连接交给 NNTP 处理器
 * @param {number} peekMs  等待客户端先开口的毫秒数
 */
function peekAndDispatch(socket, onHttp, onNntp, peekMs) {
  let decided = false;
  let timer = null;
  const onData = (chunk) => decide(chunk);
  const onClose = () => { decided = true; if (timer) clearTimeout(timer); };
  const onError = () => { decided = true; if (timer) clearTimeout(timer); };
  function cleanup() {
    if (timer) { clearTimeout(timer); timer = null; }
    socket.removeListener('data', onData);
    socket.removeListener('close', onClose);
    socket.removeListener('error', onError);
  }
  function decide(chunk) {
    if (decided) return;
    decided = true;
    cleanup();
    try {
      if (chunk && chunk.length) {
        // 客户端先开口：HTTP 请求（预读的字节放回缓冲区，再交给 http 解析器）
        socket.pause();
        socket.unshift(chunk);
        onHttp(socket);
        socket.resume();
      } else {
        // 客户端保持沉默：NNTP / NNTPS 客户端在等服务端先说 200
        onNntp(socket);
        socket.resume();
      }
    } catch (e) {
      log('mux dispatch error:', e && e.message ? e.message : e);
      try { socket.destroy(); } catch (_) { /* ignore */ }
    }
  }
  socket.on('data', onData);
  socket.once('close', onClose);
  socket.once('error', onError);
  timer = setTimeout(() => decide(null), peekMs);
}

async function main() {
  const cfg = loadConfig(process.env);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  fs.mkdirSync(cfg.logDir, { recursive: true });

  const store = new Store(cfg);
  store.load();
  if (store.data.users.length === 0 && store.data.threads.length === 0) {
    const info = seedInitialData(store, cfg);
    log('initial data seeded: invites=' + info.invites.length + ' credentialsFile=' + path.join(cfg.dataDir, 'initial_credentials.txt'));
  }
  log('data loaded: users=' + store.data.users.length + ' threads=' + store.data.threads.length + ' posts=' + store.stats().posts + ' dataFile=' + cfg.dataFile);

  const peekMs = Math.max(20, parseInt(process.env.ZF_PEEK_MS || '180', 10) || 180);
  const plainPeekMs = Math.max(500, parseInt(process.env.ZF_PLAIN_PEEK_MS || '2500', 10) || 2500);

  const app = new WebApp(store, cfg);
  const handle = (req, res) => {
    Promise.resolve(app.handle(req, res)).catch((err) => {
      log('web handler failure:', err && err.stack ? err.stack : err);
      try {
        if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 Internal Server Error');
      } catch (e) { /* ignore */ }
    });
  };

  // 匿名访问日志（JSONL）：供 /forum/stats 聚合流量；每日轮换加盐哈希 IP，不存原始 IP
  const accessLogFile = path.join(cfg.logDir, 'access.log');
  const accessLogOn = !/^(0|false|off)$/i.test(String(process.env.ZF_ACCESS_LOG || '1'));
  try {
    if (accessLogOn && fs.existsSync(accessLogFile) && fs.statSync(accessLogFile).size > 32 * 1024 * 1024) {
      fs.renameSync(accessLogFile, accessLogFile + '.1');
    }
  } catch (e) { /* ignore rotation failure */ }
  const logAccess = (req, res) => {
    if (!accessLogOn) return;
    const t0 = process.hrtime.bigint();
    res.on('finish', () => {
      try {
        const ua = String(req.headers['user-agent'] || '').slice(0, 200);
        const p = String(req.url || '/').split('?')[0].slice(0, 300);
        const ipRaw = (req.socket && req.socket.remoteAddress) || '';
        const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
        const ip = crypto.createHash('sha256').update(String(store.secret || '')).update('|').update(day).update('|').update(ipRaw).digest('hex').slice(0, 12);
        const rec = {
          t: Date.now(), m: req.method, p, s: res.statusCode,
          ms: Number((process.hrtime.bigint() - t0) / 1000000n),
          ref: String(req.headers.referer || '').slice(0, 200), ua, bot: isBotUa(ua), ip
        };
        fs.appendFile(accessLogFile, JSON.stringify(rec) + '\n', () => {});
      } catch (e) { /* 访问日志失败不影响业务 */ }
    });
  };

  // 一个 HTTP 解析器同时承接明文（端口 80）与 TLS（端口 443）连接
  const httpServer = http.createServer();
  httpServer.on('request', (req, res) => {
    req.isTls = !!(req.socket && req.socket.encrypted);
    logAccess(req, res);
    handle(req, res);
  });
  httpServer.on('clientError', (err, socket) => {
    try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch (e) { /* ignore */ }
  });

  // NNTP 处理器（先创建，供 119 独立监听 + 80/443 复用）
  const nntpServer = cfg.enableNntp ? createNntpServer({ store, cfg, log }) : null;
  const attachNntp = (socket) => {
    if (nntpServer && typeof nntpServer.attachConnection === 'function') nntpServer.attachConnection(socket);
    else { try { socket.destroy(); } catch (e) { /* ignore */ } }
  };

  const servers = []; // 真正 listen 的服务器（关闭时用）

  if (cfg.enableHttp) {
    const httpMux = net.createServer({ allowHalfOpen: false }, (socket) => {
      socket.on('error', () => { /* 由各处理器处理，这里兜底 */ });
      peekAndDispatch(socket, (s) => httpServer.emit('connection', s), attachNntp, plainPeekMs);
    });
    await listenAsync(httpMux, cfg.httpPort, cfg.bind, 'HTTP(+NNTP on :' + cfg.httpPort + ')');
    servers.push(httpMux);
  }

  if (cfg.enableHttps) {
    let tlsOptions = null;
    try {
      const pfx = fs.readFileSync(cfg.certPfx);
      const passphrase = fs.readFileSync(cfg.certPassFile, 'utf8').replace(/^\uFEFF/, '').trim();
      tlsOptions = { pfx, passphrase, ALPNProtocols: ['http/1.1'] };
      // 立即校验一次，避免 legacy provider 未启用时到第一次握手才报错
      tls.createSecureContext(tlsOptions);
    } catch (e) {
      log('HTTPS disabled - cannot load certificate (' + cfg.certPfx + '): ' + e.message + ' ; hint: start node with --openssl-legacy-provider');
      tlsOptions = null;
    }
    if (tlsOptions) {
      const tlsMux = tls.createServer(tlsOptions, (tlsSocket) => {
        tlsSocket.on('error', () => { /* 忽略扫描/握手后的异常断开 */ });
        // 浏览器/HTTP 客户端会协商 ALPN http/1.1，直接交给 HTTP 解析器；
        // 避免浏览器预连接（preconnect）静默超过 180ms 被误判成 NNTPS。
        if (tlsSocket.alpnProtocol === 'http/1.1') {
          httpServer.emit('connection', tlsSocket);
          return;
        }
        peekAndDispatch(tlsSocket, (s) => httpServer.emit('connection', s), attachNntp, 400);
      });
      tlsMux.on('tlsClientError', () => { /* 忽略扫描/握手噪声 */ });
      await listenAsync(tlsMux, cfg.httpsPort, cfg.bind, 'HTTPS(+NNTPS on :' + cfg.httpsPort + ')');
      servers.push(tlsMux);
    }
  }

  if (cfg.enableNntp) {
    await listenAsync(nntpServer, cfg.nntpPort, cfg.bind, 'NNTP');
    servers.push(nntpServer);
  }

  log('zforum started: webRoot=' + cfg.webRoot + ' nntpPort=' + (cfg.enableNntp ? cfg.nntpPort : 'off') + ' muxPeekMs=' + peekMs + ' tls=' + (cfg.enableHttps ? 'on' : 'off') + ' pid=' + process.pid);

  const shutdown = (signal) => {
    log('shutting down on ' + signal);
    try {
      if (app && typeof app.close === 'function') app.close();
    } catch (e) { /* ignore */ }
    try {
      store.save();
    } catch (e) { /* ignore */ }
    for (const s of servers) {
      try { s.close(); } catch (e) { /* ignore */ }
    }
    setTimeout(() => process.exit(0), 500);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('uncaughtException', (err) => {
    log('uncaughtException:', err && err.stack ? err.stack : err);
  });
  process.on('unhandledRejection', (err) => {
    log('unhandledRejection:', err && err.stack ? err.stack : err);
  });
}

main().catch((err) => {
  console.error('[' + new Date().toISOString() + '] fatal:', err && err.stack ? err.stack : err);
  process.exit(1);
});
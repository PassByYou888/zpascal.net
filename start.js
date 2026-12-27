#!/usr/bin/env node
'use strict';

/**
 * Z-Studio 运营网站统一启动器（跨平台，零依赖）：
 *   1. 以包根目录为工作目录；
 *   2. 读取可选的 .env（KEY=VALUE，支持 # 注释与空行），不覆盖已存在的环境变量；
 *   3. 启动 Z 系推荐引擎（site-engine/zsite_engine.exe，可禁用/自定义路径）；
 *   4. 启动 zforum（静态站 + 论坛 + 后台 + 运营 API + NNTP）。
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
process.chdir(ROOT);

function loadDotEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return;
  }
  for (const rawLine of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(ROOT, '.env'));

const env = Object.assign({}, process.env);
env.ZF_WEBROOT = env.ZF_WEBROOT || path.join(ROOT, 'wwwroot');
env.ZF_DATA_DIR = env.ZF_DATA_DIR || path.join(ROOT, 'zforum', 'data');
env.ZF_LOG_DIR = env.ZF_LOG_DIR || path.join(ROOT, 'zforum', 'logs');
env.ZF_SITE_DATA_DIR = env.ZF_SITE_DATA_DIR || path.join(env.ZF_DATA_DIR, 'site-data');
env.ZSITE_ENGINE_PORT = String(env.ZSITE_ENGINE_PORT || env.ZF_ENGINE_PORT || '18090');

fs.mkdirSync(env.ZF_DATA_DIR, { recursive: true });
fs.mkdirSync(env.ZF_LOG_DIR, { recursive: true });
fs.mkdirSync(env.ZF_SITE_DATA_DIR, { recursive: true });

function log(msg) {
  console.log('[' + new Date().toISOString() + '] [start] ' + msg);
}

let engine = null;
const enableEngine = !/^(0|false|off|no)$/i.test(String(env.ZF_ENABLE_ENGINE || '1'));
const engineExe = env.ZF_ENGINE_EXE
  ? path.resolve(ROOT, env.ZF_ENGINE_EXE)
  : path.join(ROOT, 'site-engine', process.platform === 'win32' ? 'zsite_engine.exe' : 'zsite_engine');

if (enableEngine && fs.existsSync(engineExe)) {
  const engineArgs = [
    '--port', env.ZSITE_ENGINE_PORT,
    '--data', path.join(ROOT, 'site-engine', 'data'),
    '--site-data', env.ZF_SITE_DATA_DIR
  ];
  log('starting site engine: ' + engineExe + ' ' + engineArgs.join(' '));
  engine = spawn(engineExe, engineArgs, {
    cwd: path.dirname(engineExe),
    env,
    stdio: 'inherit',
    windowsHide: true
  });
  engine.on('error', (err) => {
    log('site engine failed to start: ' + err.message + ' (site will continue without it)');
    engine = null;
  });
  engine.on('exit', (code, signal) => {
    if (code !== 0 && signal !== 'SIGTERM') log('site engine exited: code=' + code + ' signal=' + signal);
    engine = null;
  });
} else if (enableEngine) {
  log('site engine binary not found at ' + engineExe + '; continuing without recommendation engine');
} else {
  log('site engine disabled by ZF_ENABLE_ENGINE=0');
}

const serverEntry = path.join(ROOT, 'zforum', 'server.js');
if (!fs.existsSync(serverEntry)) {
  console.error('[start] missing ' + serverEntry);
  process.exit(1);
}
log('starting zforum: ' + serverEntry);
const child = spawn(process.execPath, [serverEntry], {
  cwd: path.join(ROOT, 'zforum'),
  env,
  stdio: 'inherit'
});

let stopping = false;
function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log('stopping (' + signal + ')');
  try { child.kill(signal); } catch (e) { /* ignore */ }
  try { if (engine) engine.kill(); } catch (e) { /* ignore */ }
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

child.on('error', (err) => {
  console.error('[start] failed to start zforum: ' + err.message);
  try { if (engine) engine.kill(); } catch (e) { /* ignore */ }
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (engine) { try { engine.kill(); } catch (e) { /* ignore */ } }
  if (!stopping) log('zforum exited: code=' + code + ' signal=' + signal);
  process.exit(code == null ? 0 : code);
});
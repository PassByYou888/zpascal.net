#!/usr/bin/env node
'use strict';

/**
 * zforum 管理命令行（与运行中的服务共用 data/forum.json；服务会自动感知文件变化并重载）。
 *
 * 用法：
 *   node admin.js stats
 *   node admin.js invite create [--count 5] [--uses 1] [--days 30] [--note "备注"]
 *   node admin.js invite list
 *   node admin.js invite revoke <CODE>
 *   node admin.js user list
 *   node admin.js user add <username> <password> [--display 昵称] [--role admin|member]
 *   node admin.js passwd <username> <newPassword>
 */
const { loadConfig } = require('./lib/config');
const { Store } = require('./lib/store');
const { fmtDate } = require('./lib/views');

function parseFlags(argv) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.indexOf('--') === 0) {
      const key = a.slice(2);
      const val = argv[i + 1] !== undefined && argv[i + 1].indexOf('--') !== 0 ? argv[++i] : '1';
      flags[key] = val;
    } else {
      rest.push(a);
    }
  }
  return { flags, rest };
}

function main() {
  const cfg = loadConfig(process.env);
  const store = new Store(cfg);
  if (!require('fs').existsSync(cfg.dataFile)) {
    console.error('数据文件不存在：' + cfg.dataFile + '（请先启动一次 server.js 完成初始化）');
    process.exit(1);
  }
  store.load();
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (cmd === 'stats') {
    console.log(JSON.stringify(store.stats(), null, 2));
    return;
  }

  if (cmd === 'invite') {
    const sub = argv[1];
    const { flags, rest } = parseFlags(argv.slice(2));
    if (sub === 'create') {
      const list = store.createInvites({
        count: flags.count || 1,
        maxUses: flags.uses || 1,
        expiresDays: flags.days || 30,
        note: flags.note || '',
        createdBy: 'cli'
      });
      console.log('已生成 ' + list.length + ' 个邀请码（每码 ' + list[0].maxUses + ' 次，有效期至 ' + fmtDate(list[0].expiresAt) + '）：');
      for (const i of list) console.log('  ' + i.code);
      return;
    }
    if (sub === 'list') {
      for (const i of store.listInvites()) {
        console.log([i.code, 'status=' + store.inviteStatus(i), i.uses + '/' + i.maxUses, 'expires=' + (i.expiresAt ? fmtDate(i.expiresAt) : 'never'), 'note=' + (i.note || '-')].join('  '));
      }
      return;
    }
    if (sub === 'revoke') {
      const r = store.revokeInvite(rest[0]);
      console.log(r.ok ? '已吊销 ' + store.normalizeInviteCode(rest[0]) : '失败：' + r.error);
      process.exit(r.ok ? 0 : 1);
    }
    console.error('未知 invite 子命令。可用：create | list | revoke');
    process.exit(1);
  }

  if (cmd === 'user') {
    const sub = argv[1];
    if (sub === 'list') {
      for (const u of store.data.users) console.log([u.id, u.username, u.displayName, u.role, 'posts=' + store.userPostCount(u.id), 'created=' + fmtDate(u.createdAt)].join('  '));
      return;
    }
    if (sub === 'add') {
      const { flags, rest } = parseFlags(argv.slice(2));
      const r = store.createUser({ username: rest[0], password: rest[1], displayName: flags.display || rest[0], role: flags.role || 'member' });
      if (!r.ok) {
        console.error('失败：' + r.error);
        process.exit(1);
      }
      console.log('已创建用户 ' + r.user.username + '（' + r.user.role + '）');
      return;
    }
    console.error('未知 user 子命令。可用：list | add');
    process.exit(1);
  }

  if (cmd === 'passwd') {
    const username = argv[1];
    const pw = argv[2];
    const u = store.getUserByUsername(username);
    if (!u) {
      console.error('用户不存在：' + username);
      process.exit(1);
    }
    const r = store.updateUserPassword(u.id, pw);
    if (!r.ok) {
      console.error('失败：' + r.error);
      process.exit(1);
    }
    console.log('已更新 ' + u.username + ' 的密码。');
    return;
  }

  console.log('zforum admin CLI');
  console.log('  node admin.js stats');
  console.log('  node admin.js invite create|list|revoke');
  console.log('  node admin.js user list|add');
  console.log('  node admin.js passwd <username> <newPassword>');
}

main();
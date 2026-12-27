'use strict';

/**
 * 首次启动（数据为空）时写入初始数据：
 * - 管理员账号 zstudio（随机初始密码，写入 data/initial_credentials.txt）
 * - 10 个首批邀请码（单次使用，30 天有效）
 * - 1 个初始欢迎主题（不包含任何站点运营数据，内容由管理员自行维护）
 */
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

function seedInitialData(store, cfg) {
  if (store.data.users.length || store.data.threads.length) return { seeded: false };

  const adminPassword = 'Zs-' + crypto.randomBytes(9).toString('base64url');
  const admin = store.createUser(
    { username: 'zstudio', displayName: 'Z-Studio 官方', email: '', password: adminPassword, role: 'admin' },
    { deferSave: true }
  );
  if (!admin.ok) throw new Error('seed admin failed: ' + admin.error);
  const adminId = admin.user.id;

  const invites = store.createInvites({ count: 10, note: '首批邀请码（初始生成）', createdBy: 'zstudio', maxUses: 1, expiresDays: 30 });

  const posts = [
    {
      board: 'announce',
      pinned: true,
      title: '社区论坛已初始化：欢迎加入',
      body: [
        '欢迎来到本站社区论坛。',
        '',
        '## 社区规则',
        '- 浏览与搜索完全开放，无需注册、无需登录。',
        '- 注册采用邀请码制：注册必须填写有效邀请码，没有邀请码不能注册。邀请码由管理员在后台生成并分发。',
        '- 登录后可以发帖与回复；请勿发布违法、侵权、他人隐私或未公开的内部资料。',
        '- 论坛同时提供 news（NNTP）只读镜像：news 协议下关闭注册、关闭认证、关闭发帖，只允许浏览与搜索。',
        '',
        '管理员可在运营后台维护板块、公告与站点内容。'
      ].join('\n')
    }
  ];

  for (const p of posts) {
    const r = store.createThread({ board: p.board, title: p.title, body: p.body, authorId: adminId });
    if (!r.ok) throw new Error('seed thread failed: ' + r.error);
    if (p.pinned) store.setThreadFlag(r.thread.id, 'pinned', true);
  }

  const credText = [
    '# zforum 初始凭据（仅保存在服务器本机，不在公开站点内）',
    '创建时间: ' + new Date().toISOString(),
    '管理员用户名: zstudio',
    '管理员初始密码: ' + adminPassword,
    '',
    '首批邀请码（每个可用 1 次，30 天有效）：',
    invites.map((i) => i.code).join('\n'),
    '',
    '修改管理员密码：node admin.js passwd zstudio'
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(cfg.dataDir, 'initial_credentials.txt'), credText, 'utf8');

  return { seeded: true, adminPassword, invites: invites.map((i) => i.code) };
}

module.exports = { seedInitialData };

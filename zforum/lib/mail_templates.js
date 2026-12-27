'use strict';

/**
 * 通知邮件模板（纯文本 + HTML）。所有用户输入均经过 HTML 转义。
 */
const { escapeHtml } = require('./mail');

function htmlShell(title, bodyHtml, footerExtra) {
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    escapeHtml(title) + '</title></head><body style="margin:0;padding:0;background:#f3f5f2;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',\'Microsoft YaHei\',sans-serif;color:#18211c;">' +
    '<div style="max-width:620px;margin:0 auto;padding:28px 18px;">' +
    '<div style="background:#0c1210;color:#f4f7f4;padding:18px 22px;border-radius:14px 14px 0 0;">' +
    '<div style="font-size:12px;letter-spacing:.14em;color:#8fe3ba;">Z-STUDIO · ZPASCAL.NET</div>' +
    '<h1 style="margin:8px 0 0;font-size:20px;line-height:1.4;">' + escapeHtml(title) + '</h1></div>' +
    '<div style="background:#ffffff;padding:22px;border-radius:0 0 14px 14px;border:1px solid #e2e8e3;border-top:0;">' +
    bodyHtml +
    '<p style="margin:22px 0 0;padding-top:14px;border-top:1px solid #e6ebe7;font-size:12px;color:#66736b;line-height:1.7;">' +
    '这封邮件由 Z-Studio 社区论坛自动发送。请勿直接回复验证码/重置链接给他人；如非本人操作可忽略。' +
    (footerExtra ? '<br>' + footerExtra : '') +
    '</p></div></div></body></html>';
}

function snippet(value, max) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const n = max || 240;
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function button(href, label) {
  return '<p style="margin:20px 0;"><a href="' + escapeHtml(href) + '" style="display:inline-block;background:#0f6b45;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:9px;font-weight:600;">' + escapeHtml(label) + '</a></p>';
}

function replyNotification(d) {
  const subject = '[Z-Studio 论坛] 你的主题有新回复：' + d.thread.title;
  const url = d.origin + '/forum/t/' + d.thread.id + '#p-' + d.post.id;
  const text = [
    '你好，' + (d.recipient.displayName || d.recipient.username) + '：',
    '',
    '你发布的主题《' + d.thread.title + '》收到了一条新回复。',
    '回复者：' + (d.author.displayName || d.author.username),
    '回复内容：' + snippet(d.post.body, 500),
    '',
    '查看完整讨论：' + url,
    '',
    '你可以在 我的主页 → 邮件通知设置 中关闭回复邮件通知。'
  ].join('\n');
  const html = htmlShell('你的主题有新回复', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(d.recipient.displayName || d.recipient.username) + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">你发布的主题 <b>《' + escapeHtml(d.thread.title) + '》</b> 收到了一条新回复。</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;">',
    '<div style="font-size:13px;color:#5b685f;margin-bottom:8px;">回复者：' + escapeHtml(d.author.displayName || d.author.username) + '</div>',
    '<div style="white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(snippet(d.post.body, 1200)) + '</div></div>',
    button(url, '查看完整讨论'),
    '<p style="margin:0;font-size:13px;color:#66736b;line-height:1.7;">链接：<a href="' + escapeHtml(url) + '" style="color:#0f6b45;word-break:break-all;">' + escapeHtml(url) + '</a></p>'
  ].join(''), '也可以登录 <a href="' + escapeHtml(d.origin + '/forum/me#notify') + '" style="color:#0f6b45;">我的主页</a> 关闭回复邮件通知。');
  return { subject, text, html };
}

function pmNotification(d) {
  const subject = '[Z-Studio 论坛] 收到新私信：' + d.message.subject;
  const url = d.origin + '/forum/messages/' + d.message.id;
  const text = [
    '你好，' + (d.recipient.displayName || d.recipient.username) + '：',
    '',
    '你收到了一封来自 ' + (d.sender.displayName || d.sender.username) + ' 的新私信。',
    '主题：' + d.message.subject,
    '内容：' + snippet(d.message.body, 800),
    '',
    '查看私信：' + url,
    '',
    '你可以在 我的主页 → 邮件通知设置 中关闭私信邮件通知。'
  ].join('\n');
  const html = htmlShell('收到新私信', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(d.recipient.displayName || d.recipient.username) + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">你收到了一封来自 <b>' + escapeHtml(d.sender.displayName || d.sender.username) + '</b> 的新私信。</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;">',
    '<div style="font-size:15px;font-weight:600;margin-bottom:8px;">' + escapeHtml(d.message.subject) + '</div>',
    '<div style="white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(snippet(d.message.body, 1200)) + '</div></div>',
    button(url, '查看并回复私信'),
    '<p style="margin:0;font-size:13px;color:#66736b;line-height:1.7;">链接：<a href="' + escapeHtml(url) + '" style="color:#0f6b45;word-break:break-all;">' + escapeHtml(url) + '</a></p>'
  ].join(''), '也可以登录 <a href="' + escapeHtml(d.origin + '/forum/me#notify') + '" style="color:#0f6b45;">我的主页</a> 关闭私信邮件通知。');
  return { subject, text, html };
}

function imNotification(d) {
  const senderName = d.sender.displayName || d.sender.username;
  const recipientName = d.recipient.displayName || d.recipient.username;
  const isFile = d.message && d.message.kind === 'file';
  const preview = isFile
    ? ('发来一个文件：' + ((d.message.file && d.message.file.name) || d.message.body || '文件') + '（文件中转保留 5 天，加好友后可互发文件）')
    : snippet((d.message && d.message.body) || '', 800);
  const subject = '[Z-Studio 社区] ' + senderName + (isFile ? ' 给你发来一个文件' : ' 给你发来一条新消息');
  const url = d.origin + '/im.html?peer=' + encodeURIComponent(d.sender.id);
  const text = [
    '你好，' + recipientName + '：', '',
    senderName + (isFile ? ' 通过站内消息给你发来一个文件。' : ' 给你发来一条站内消息。'),
    '内容：' + preview, '',
    '查看并回复：' + url, '',
    '你可以在消息页的「邮件通知」或论坛「我的主页 → 邮件通知设置」中关闭邮件提醒。'
  ].join('\n');
  const html = htmlShell('收到新站内消息', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(recipientName) + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">你收到了来自 <b>' + escapeHtml(senderName) + '</b> 的' + (isFile ? '文件' : '新消息') + '。</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(preview) + '</div>',
    button(url, '查看并回复'),
    '<p style="margin:0;font-size:13px;color:#66736b;line-height:1.7;">链接：<a href="' + escapeHtml(url) + '" style="color:#0f6b45;word-break:break-all;">' + escapeHtml(url) + '</a></p>'
  ].join(''), '也可以登录 <a href="' + escapeHtml(d.origin + '/im.html#notify') + '" style="color:#0f6b45;">消息页</a> 或 <a href="' + escapeHtml(d.origin + '/forum/me#notify') + '" style="color:#0f6b45;">我的主页</a> 关闭邮件通知。');
  return { subject, text, html };
}

function passwordReset(d) {
  const subject = '[Z-Studio 论坛] 重置你的登录密码';
  const minutes = d.expiresMinutes || 30;
  const text = [
    '你好，' + (d.user.displayName || d.user.username) + '：',
    '',
    '我们收到了在 example.com 论坛重置账号密码的请求。',
    '请在 ' + minutes + ' 分钟内打开下面的链接设置新密码（仅可使用一次）：',
    d.resetUrl,
    '',
    '如果不是你本人操作，请忽略这封邮件，你的密码不会改变。',
    '如果你没有申请找回密码，但收到了多封同类邮件，请联系站长。'
  ].join('\n');
  const html = htmlShell('重置登录密码', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(d.user.displayName || d.user.username) + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">我们收到了重置你的社区账号密码的请求。请在 <b>' + minutes + ' 分钟内</b> 打开下面的链接设置新密码（链接仅可使用一次）：</p>',
    button(d.resetUrl, '设置新密码'),
    '<p style="margin:0 0 12px;font-size:13px;color:#66736b;line-height:1.7;word-break:break-all;">如果按钮无法点击，请复制链接到浏览器：<br><a href="' + escapeHtml(d.resetUrl) + '" style="color:#0f6b45;">' + escapeHtml(d.resetUrl) + '</a></p>',
    '<p style="margin:0;font-size:13px;color:#66736b;line-height:1.7;">如果不是你本人操作，请忽略这封邮件，你的密码不会改变。</p>'
  ].join(''));
  return { subject, text, html };
}

function masterContact(d) {
  const item = d.item;
  const subject = '[站长信箱] ' + (item.subject || '新来信');
  const text = [
    '站长信箱收到一封新来信：',
    '',
    '编号：' + item.id,
    '姓名：' + (item.name || '访客'),
    '邮箱：' + (item.email || '未填写'),
    '主题：' + item.subject,
    '时间：' + item.createdAt,
    '',
    '正文：',
    item.message,
    '',
    '后台查看：' + d.origin + '/forum/admin/mailbox'
  ].join('\n');
  const html = htmlShell('站长信箱有新来信', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">站长信箱收到一封新来信：</p>',
    '<table style="border-collapse:collapse;width:100%;font-size:14px;line-height:1.7;margin-bottom:14px;">' +
      '<tr><td style="padding:4px 10px 4px 0;color:#66736b;white-space:nowrap;">编号</td><td>' + escapeHtml(item.id) + '</td></tr>' +
      '<tr><td style="padding:4px 10px 4px 0;color:#66736b;white-space:nowrap;">姓名</td><td>' + escapeHtml(item.name || '访客') + '</td></tr>' +
      '<tr><td style="padding:4px 10px 4px 0;color:#66736b;white-space:nowrap;">邮箱</td><td>' + escapeHtml(item.email || '未填写') + '</td></tr>' +
      '<tr><td style="padding:4px 10px 4px 0;color:#66736b;white-space:nowrap;">主题</td><td>' + escapeHtml(item.subject || '') + '</td></tr>' +
      '<tr><td style="padding:4px 10px 4px 0;color:#66736b;white-space:nowrap;">时间</td><td>' + escapeHtml(item.createdAt || '') + '</td></tr>' +
    '</table>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(item.message || '') + '</div>',
    button(d.origin + '/forum/admin/mailbox', '进入站长信箱后台')
  ].join(''), '回复此信将直接发送到来信人留下的邮箱（如已填写）。');
  return { subject, text, html, replyTo: item.email || '' };
}

function contactReceipt(d) {
  const item = d.item;
  const subject = '[Z-Studio] 已收到你的来信：' + item.subject;
  const text = [
    '你好，' + (item.name || '朋友') + '：',
    '',
    '站长信箱已收到你的来信，编号 ' + item.id + '。',
    '主题：' + item.subject,
    '来信内容：',
    item.message,
    '',
    '站长会通过你留下的邮箱回复。',
    '如需查看社区内容，可访问：' + d.origin + '/forum/'
  ].join('\n');
  const html = htmlShell('已收到你的来信', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(item.name || '朋友') + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">站长信箱已收到你的来信，编号 <b>' + escapeHtml(item.id) + '</b>，主题：<b>' + escapeHtml(item.subject) + '</b>。</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(item.message) + '</div>',
    '<p style="margin:16px 0 0;font-size:14px;line-height:1.8;">站长会通过你留下的邮箱回复。感谢你关注 Z-Studio。</p>',
    button(d.origin + '/forum/', '进入 Z-Studio 社区')
  ].join(''));
  return { subject, text, html };
}

/**
 * 管理员回复站长信箱（通过邮件发送给来信人）
 */
function masterReply(d) {
  const subject = '[Z-Studio 站长信箱] 回复：' + (d.subject || d.original.subject);
  const text = [
    '你好，' + (d.name || '朋友') + '：',
    '',
    '以下是站长对你来信《' + d.original.subject + '》的回复：',
    '',
    d.body,
    '',
    '—— Z-Studio 站长',
    d.origin
  ].join('\n');
  const html = htmlShell('站长回复', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(d.name || '朋友') + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">以下是站长对你来信 <b>《' + escapeHtml(d.original.subject) + '》</b> 的回复：</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(d.body) + '</div>',
    '<p style="margin:16px 0 0;font-size:14px;line-height:1.8;">—— Z-Studio 站长</p>'
  ].join(''), '你的原始来信：' + escapeHtml(snippet(d.original.message, 300)));
  return { subject, text, html };
}

function testEmail(d) {
  const subject = '[Z-Studio] 邮件发送测试';
  const text = ['这是一封来自 Z-Studio 社区论坛的测试邮件。', '', '测试时间：' + new Date().toISOString(), '发信来源：' + d.origin].join('\n');
  const html = htmlShell('邮件发送测试', '<p style="margin:0;font-size:15px;line-height:1.8;">这是一封来自 Z-Studio 社区论坛的测试邮件。收到它说明 SMTP 发件配置工作正常。</p><p style="margin:14px 0 0;font-size:13px;color:#66736b;">测试时间：' + escapeHtml(new Date().toISOString()) + '<br>发信来源：' + escapeHtml(d.origin) + '</p>');
  return { subject, text, html };
}

function sitePushNotification(d) {
  const item = d.item || {};
  const recipientName = (d.recipient && (d.recipient.displayName || d.recipient.username)) || '朋友';
  const typeLabels = { message: '站点消息', community: '社区动态', project: '项目动态', update: '项目更新', image: '项目截图' };
  const typeLabel = typeLabels[item.type] || '站点推送';
  const projectNames = Array.isArray(d.projects) ? d.projects.filter(Boolean) : [];
  const title = snippet(item.title || item.title_en || item.text || item.summary || '(无标题推送)', 160);
  const body = snippet(item.summary || item.summary_en || item.text || item.text_en || '', 1200);
  const url = d.url || (d.origin + '/updates.html');
  const settingsUrl = d.settingsUrl || (d.origin + '/profile.html#mail-push');
  const scopeLabel = d.scope === 'all' ? '全站所有推送' : ('所选项目：' + (projectNames.join('、') || '—'));
  const subject = '[Z-Studio 推送]' + (projectNames.length ? ' ' + projectNames.slice(0, 2).join(' / ') + '：' : ' ') + title;
  const text = [
    '你好，' + recipientName + '：',
    '',
    '你订阅的站点推送来了新内容。',
    '类型：' + typeLabel,
    '范围：' + scopeLabel,
    '标题：' + title,
    body ? ('内容：' + body) : '',
    '',
    '查看详情：' + url,
    item.image ? ('配图：' + d.imageUrl) : '',
    '',
    '你可以在「我的主页 → 邮件推送设置」中修改订阅项目或关闭邮件推送：' + settingsUrl
  ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');
  const html = htmlShell('站点推送通知', [
    '<p style="margin:0 0 12px;font-size:15px;line-height:1.8;">你好，<b>' + escapeHtml(recipientName) + '</b>：</p>',
    '<p style="margin:0 0 14px;font-size:15px;line-height:1.8;">你订阅的站点推送来了新内容。</p>',
    '<div style="background:#f5f8f5;border:1px solid #e1e9e2;border-radius:10px;padding:14px 16px;">',
    '<div style="font-size:12px;color:#5b685f;margin-bottom:8px;">' + escapeHtml(typeLabel) + ' · ' + escapeHtml(scopeLabel) + '</div>',
    '<div style="font-size:16px;font-weight:700;line-height:1.6;margin-bottom:8px;">' + escapeHtml(title) + '</div>',
    body ? ('<div style="white-space:pre-wrap;font-size:15px;line-height:1.8;">' + escapeHtml(body) + '</div>') : '',
    '</div>',
    (item.image && d.imageUrl) ? ('<p style="margin:16px 0 0;"><a href="' + escapeHtml(url) + '"><img src="' + escapeHtml(d.imageUrl) + '" alt="推送配图" style="max-width:100%;height:auto;border-radius:10px;border:1px solid #e1e9e2;"></a></p>') : '',
    button(url, '查看详情'),
    '<p style="margin:0;font-size:13px;color:#66736b;line-height:1.7;">链接：<a href="' + escapeHtml(url) + '" style="color:#0f6b45;word-break:break-all;">' + escapeHtml(url) + '</a></p>'
  ].join(''), '不想再收到这类邮件？登录 <a href="' + escapeHtml(settingsUrl) + '" style="color:#0f6b45;">我的主页 → 邮件推送设置</a> 即可修改订阅项目或关闭。');
  return { subject, text, html };
}

module.exports = { replyNotification, pmNotification, imNotification, passwordReset, masterContact, contactReceipt, masterReply, testEmail, sitePushNotification };

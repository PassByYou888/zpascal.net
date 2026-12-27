'use strict';

/**
 * zforum 服务端渲染视图（HTML 模板字符串，全部输出经 escapeHtml 处理）。
 */
const { escapeHtml, renderMarkdown, plainSummary } = require('./markdown');

const ICON_ARROW =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>';
const ICON_SEARCH =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';

const BOARD_STATUS = {
  active: { label: '可用', cls: 'badge-ok' },
  used: { label: '已使用', cls: 'badge-muted' },
  revoked: { label: '已吊销', cls: 'badge-danger' },
  expired: { label: '已过期', cls: 'badge-muted' }
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 统一按北京时间（UTC+8）显示：YYYY-MM-DD HH:mm */
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const cst = new Date(d.getTime() + 8 * 3600000);
  return cst.getUTCFullYear() + '-' + pad2(cst.getUTCMonth() + 1) + '-' + pad2(cst.getUTCDate()) + ' ' + pad2(cst.getUTCHours()) + ':' + pad2(cst.getUTCMinutes());
}

function initial(name) {
  const s = String(name || '?').trim();
  return s ? s.slice(0, 1).toUpperCase() : '?';
}

/** 六边形社区人物画像雷达图（服务端内联 SVG，随主题变量自适应明暗） */
function radarSvg(profile, opts = {}) {
  const size = Number(opts.size) || 220;
  const showLabels = opts.labels !== false;
  const radar = (profile && Array.isArray(profile.radar) && profile.radar.length) ? profile.radar : [];
  if (!radar.length) return '';
  const pad = showLabels ? Math.max(30, size * 0.22) : Math.max(4, size * 0.09);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - pad;
  const pts = [];
  for (let i = 0; i < radar.length; i += 1) {
    const ang = (-90 + i * (360 / radar.length)) * Math.PI / 180;
    pts.push({ ang, x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r, row: radar[i] });
  }
  const ring = (ratio) => pts.map((p) => (cx + Math.cos(p.ang) * r * ratio).toFixed(1) + ',' + (cy + Math.sin(p.ang) * r * ratio).toFixed(1)).join(' ');
  const dataPts = pts.map((p) => {
    const v = Math.max(0, Math.min(100, Number(p.row.value) || 0)) / 100;
    return (cx + Math.cos(p.ang) * r * v).toFixed(1) + ',' + (cy + Math.sin(p.ang) * r * v).toFixed(1);
  }).join(' ');
  let labels = '';
  if (showLabels) {
    pts.forEach((p) => {
      const lr = r + Math.max(12, size * 0.055);
      const lx = cx + Math.cos(p.ang) * lr;
      const ly = cy + Math.sin(p.ang) * lr;
      const cos = Math.cos(p.ang);
      const anchor = Math.abs(cos) < 0.25 ? 'middle' : (cos > 0 ? 'start' : 'end');
      const label = escapeHtml(p.row.label || p.row.key || '');
      const value = Math.round(Number(p.row.value) || 0);
      labels += '<text x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + anchor + '" class="zradar-label">' +
        '<tspan x="' + lx.toFixed(1) + '" dy="' + (p.row.label && ly > cy ? '-2' : '4') + '">' + label + '</tspan>' +
        '<tspan x="' + lx.toFixed(1) + '" dy="13" class="zradar-val">' + value + '</tspan></text>';
    });
  }
  const aria = (profile && profile.name) ? (profile.name + ' 六维画像：' + radar.map((x) => (x.label || x.key) + ' ' + x.value).join('，')) : '社区人物画像';
  return '<svg class="zradar' + (showLabels ? '' : ' zradar-mini') + '" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" role="img" aria-label="' + escapeHtml(aria) + '">' +
    '<polygon points="' + ring(1) + '" class="zradar-grid"/>' +
    '<polygon points="' + ring(0.75) + '" class="zradar-grid"/>' +
    '<polygon points="' + ring(0.5) + '" class="zradar-grid"/>' +
    '<polygon points="' + ring(0.25) + '" class="zradar-grid"/>' +
    pts.map((p) => '<line x1="' + cx + '" y1="' + cy + '" x2="' + p.x.toFixed(1) + '" y2="' + p.y.toFixed(1) + '" class="zradar-axis"/>').join('') +
    '<polygon points="' + dataPts + '" class="zradar-area"/>' +
    pts.map((p) => {
      const v = Math.max(0, Math.min(100, Number(p.row.value) || 0)) / 100;
      return '<circle cx="' + (cx + Math.cos(p.ang) * r * v).toFixed(1) + '" cy="' + (cy + Math.sin(p.ang) * r * v).toFixed(1) + '" r="' + (showLabels ? 2.6 : 1.8) + '" class="zradar-dot"/>';
    }).join('') +
    labels + '</svg>';
}

function identityBadge(identity) {
  const id = identity || { status: 'unverified', label: '身份待补全' };
  return '<span class="zid-badge zid-' + escapeHtml(id.status || 'unverified') + '" title="' + escapeHtml(id.detail || '') + '"><i aria-hidden="true"></i>' + escapeHtml(id.label || '身份待补全') + '</span>';
}

function identityBadgeMini(identity) {
  const id = identity || { status: 'unverified', label: '身份待补全' };
  const shortLabel = id.status === 'verified' ? '已核验' : (id.status === 'submitted' ? '已提交' : '待补全');
  return '<span class="zid-badge zid-mini zid-' + escapeHtml(id.status || 'unverified') + '" title="' + escapeHtml(id.detail || '') + '"><i aria-hidden="true"></i>' + shortLabel + '</span>';
}

function socialBadgeList(social, opts = {}) {
  const s = social || {};
  const mini = !!opts.mini;
  const out = [];
  if (s.github) {
    const url = s.githubUrl || ('https://github.com/' + s.github);
    out.push('<a class="zsoc-badge zsoc-github' + (mini ? ' zsoc-mini' : '') + '" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer" title="GitHub 账号：' + escapeHtml(s.github) + '（查看开源仓库）"><span class="zsoc-ico" aria-hidden="true">GH</span><span>' + (mini ? 'GitHub' : 'GitHub · ' + escapeHtml(s.github)) + '</span></a>');
  }
  if (s.product && s.product.name) {
    const nm = escapeHtml(s.product.name);
    const inner = '<span class="zsoc-ico" aria-hidden="true">◆</span><span>' + (mini ? '在造：' + nm : '正在开发 · ' + nm) + '</span>';
    out.push(s.product.url
      ? '<a class="zsoc-badge zsoc-product' + (mini ? ' zsoc-mini' : '') + '" href="' + escapeHtml(s.product.url) + '" target="_blank" rel="noopener noreferrer" title="正在开发的产品：' + nm + '">' + inner + '</a>'
      : '<span class="zsoc-badge zsoc-product' + (mini ? ' zsoc-mini' : '') + '" title="正在开发的产品：' + nm + '">' + inner + '</span>');
  }
  return out.join('');
}

function header(active) {
  const links = [
    ['home', '/index.html', '首页'],
    ['updates', '/updates.html', '动态'],
    ['corridor', '/corridor.html', '截图走廊'],
    ['profile', '/profile.html', '我的关注'],
    ['forum', '/forum/', '论坛'],
    ['about', '/about.html', '关于'],
    ['im', '/im.html', '消息']
  ];
  const nav = links
    .map(([key, href, label]) => '<a' + (key === active ? ' class="active"' : '') + ' href="' + href + '">' + label + '</a>')
    .join('');
  return (
    '<header class="site-header">\n' +
    '  <div class="wrap header-inner">\n' +
    '    <a class="brand" href="/index.html" aria-label="Z-Studio 首页">\n' +
    '      <span class="brand-mark">Z</span>\n' +
    '      <span class="brand-text"><strong>Z-Studio</strong><span>Z 系软件能力平台</span></span>\n' +
    '    </a>\n' +
    '    <nav class="main-nav" id="main-nav" aria-label="主导航">' + nav + '</nav>\n' +
    '    <div class="header-tools">\n' +
    '      <form class="header-search" data-global-search action="/search.html" method="get" role="search" autocomplete="off"><svg class="header-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg><input type="search" name="q" placeholder="搜索项目 / 论坛 / 通知…" aria-label="全站搜索：项目、论坛、通知" data-global-search-input data-ph-zh="搜索项目 / 论坛 / 通知…" data-ph-en="Search projects, forum, notices…"><button class="header-search-go" type="submit">搜索</button><button class="header-search-toggle" type="button" data-global-search-toggle aria-label="打开全站搜索"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg></button><div class="header-search-panel" data-global-search-panel hidden></div></form>\n' +
    '      <button class="lang-toggle" type="button" data-lang-toggle aria-label="切换中文 / English" title="中文 / English">EN</button>\n' +
    '      <button class="theme-toggle" type="button" data-theme-toggle aria-label="切换暗色或浅色主题" title="切换明暗主题">\n' +
    '        <svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>\n' +
    '        <svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5z"/></svg>\n' +
    '      </button>\n' +
    '      <button class="menu-toggle" type="button" aria-label="打开导航" aria-controls="main-nav" aria-expanded="false"></button>\n' +
    '    </div>\n' +
    '  </div>\n' +
    '</header>'
  );
}

function footer() {
  return (
    '<footer class="site-footer" data-footer-v2>\n' +
    '  <div class="wrap">\n' +
    '    <div class="footer-grid">\n' +
    '      <div class="footer-brand">\n' +
    '        <a class="brand" href="/index.html"><span class="brand-mark">Z</span><span class="brand-text"><strong>Z-Studio</strong><span>Z 系软件能力平台</span></span></a>\n' +
    '        <p>Z 系开源项目的展示与取用入口：项目、可运行 Demo、成品包、运行依赖与真实截图集中在这里，随研发进展持续更新。</p>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h4>浏览 Z 系</h4>\n' +
    '        <a href="/index.html">项目总览</a>\n' +
    '        <a href="/topics.html">按方向浏览</a>\n' +
    '        <a href="/corridor.html">截图走廊</a>\n' +
    '        <a href="/search.html">查找项目与资源</a>\n' +
    '        <a href="/updates.html">Z 系进展</a>\n' +
    '        <a href="/profile.html">我的关注</a>\n' +
    '      </div>\n' +
    '      <div class="footer-col">\n' +
    '        <h4>社区与联系</h4>\n' +
    '        <a href="/forum/">社区论坛</a>\n' +
    '        <a href="/im.html">消息与好友</a>\n' +
    '        <a href="/about.html">关于 Z-Studio</a>\n' +
    '        <a href="/contact.html" data-zcontact-open>联系站长</a>\n' +
    '        <a href="https://github.com/PassByYou888" target="_blank" rel="noopener">GitHub 组织</a>\n' +
    '        <a href="https://gitee.com/passbyyou888" target="_blank" rel="noopener">Gitee 组织</a>\n' +
    '        <a href="https://modelscope.cn/organization/PassByYou888" target="_blank" rel="noopener">ModelScope 组织</a>\n' +
    '        <a href="/feeds.html">RSS / Atom 订阅</a>\n' +
    '      </div>\n' +
    '    </div>\n' +
    '    <div class="footer-bottom">\n' +
    '      <span>© 2026 Z-Studio · __SITE_HOST__ · 公开展示 Z 系开源项目信息，内容随研发进展持续更新</span>\n' +
    '      \n' +
    '    </div>\n' +
    '  </div>\n' +
    '</footer>'
  );
}

function layout(ctx, opts) {
  const site = ctx.cfg.site;
  const fullTitle = opts.title ? opts.title + ' · ' + site.forumTitle : site.forumTitle + ' · ' + site.name;
  const origin = ctx.origin || site.url;
  const canonical = origin + (opts.canonical || '/forum/');
  return (
    '<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n' +
    '  <meta charset="utf-8">\n' +
    '  <meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '  <title>' + escapeHtml(fullTitle) + '</title>\n' +
    '  <meta name="description" content="' + escapeHtml(opts.desc || site.forumDesc) + '">\n' +
    '  <link rel="canonical" href="' + escapeHtml(canonical) + '">\n' +
    '  <link rel="alternate" type="application/rss+xml" title="Z-Studio Forum RSS" href="' + origin + '/forum/feed.xml">\n' +
    '  <link rel="alternate" type="application/rss+xml" title="Z-Studio RSS 2.0" href="' + origin + '/rss.xml">\n' +
    '  <link rel="alternate" type="application/atom+xml" title="Z-Studio Atom 1.0" href="' + origin + '/feed.xml">\n' +
    '  <meta name="theme-color" content="#0c1210" id="theme-color-meta">\n' +
    '  <script src="/assets/boot.js?v=20261227z69"></script>\n' +
    '  <meta property="og:type" content="website">\n' +
    '  <meta property="og:site_name" content="Z-Studio">\n' +
    '  <meta property="og:title" content="' + escapeHtml(fullTitle) + '">\n' +
    '  <meta property="og:description" content="' + escapeHtml(opts.desc || site.forumDesc) + '">\n' +
    '  <meta property="og:url" content="' + escapeHtml(canonical) + '">\n' +
    '  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">\n' +
    '  <link rel="stylesheet" href="/assets/site.css?v=20261227z69">\n' +
    '  <link rel="stylesheet" href="/assets/zsite-user.css?v=20261227z69">\n' +
    '  <link rel="stylesheet" href="/forum/assets/forum.css?v=20261227z69">\n' +
    '  <link rel="stylesheet" href="/assets/content-auto.css?v=20261227z69">\n' +
    '  <meta name="robots" content="' + (opts.noindex ? 'noindex,nofollow' : 'index,follow') + '">\n' +
    '</head>\n<body class="forum-body">\n' +
    header('forum') + '\n' +
    '<main>\n' + opts.body + '\n</main>\n' +
    footer() + '\n' +
    '<script src="/assets/i18n-en.js?v=20261227z69" defer></script>\n' +
    '<script src="/assets/site.js?v=20261227z69" defer></script>\n' +
    '<script src="/assets/zsite-human.js?v=20261227z69" defer></script>\n' +
    '<script src="/assets/zsite-user.js?v=20261227z69" defer></script>\n' +
    '<script src="/forum/assets/forum.js?v=20261227z69" defer></script>\n' +
    '</body>\n</html>\n'
  );
}

function hero(opts) {
  return (
    '<section class="page-hero forum-hero">\n  <div class="wrap">\n' +
    '    <div class="breadcrumb">' + opts.breadcrumb + '</div>\n' +
    (opts.eyebrow ? '    <span class="eyebrow">' + escapeHtml(opts.eyebrow) + '</span>\n' : '') +
    '    <h1>' + (opts.titleHtml || escapeHtml(opts.title || '')) + '</h1>\n' +
    (opts.lead ? '    <p>' + opts.lead + '</p>\n' : '') +
    (opts.extra || '') + '\n' +
    '  </div>\n</section>'
  );
}

function flashHtml(ctx) {
  const f = ctx.flash;
  if (!f) return '';
  const cls = f.type === 'error' ? 'flash flash-error' : 'flash flash-ok';
  return '<div class="' + cls + '" role="status">' + escapeHtml(f.text).replace(/\n/g, '<br>') + '</div>';
}

function userbar(ctx) {
  const u = ctx.user;
  if (u) {
    const admin = u.role === 'admin'
      ? '<a href="/forum/admin/invites">邀请码管理</a><a href="/forum/admin/mailbox">站长留言' + (ctx.mailboxNew ? ' <span class="badge badge-ok">' + ctx.mailboxNew + '</span>' : '') + '</a>'
      : '';
    const pm = '<a href="/forum/messages">私信' + (ctx.unreadPm ? ' <span class="badge badge-ok">' + ctx.unreadPm + '</span>' : '') + '</a>';
    return (
      '<div class="forum-userbar">' +
      '<span class="forum-userbar-hi">已登录：<b>' + escapeHtml(u.displayName || u.username) + '</b>' + (u.role === 'admin' ? ' <span class="badge badge-admin">管理员</span>' : '') + '</span>' +
      '<a href="/forum/new">发布新主题</a>' + pm +
      '<a href="/forum/me">我的主页</a>' + admin +
      '<form class="inline-form" method="post" action="/forum/logout"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button type="submit" class="link-btn">退出登录</button></form>' +
      '</div>'
    );
  }
  return (
    '<div class="forum-userbar">' +
    '<span class="forum-userbar-hi">游客模式：可自由浏览与搜索</span>' +
    '<a href="/forum/login">登录</a>' +
    '<a href="/forum/register">邀请码注册</a>' +
    '</div>'
  );
}

function searchForm(q, board) {
  return (
    '<form class="forum-search" action="/forum/search" method="get" role="search">' +
    '<span aria-hidden="true">' + ICON_SEARCH + '</span>' +
    (board ? '<input type="hidden" name="board" value="' + escapeHtml(board) + '">' : '') +
    '<input type="search" name="q" value="' + escapeHtml(q || '') + '" placeholder="搜索主题、帖子正文…" aria-label="搜索论坛帖子" maxlength="80">' +
    '<button type="submit">搜索帖子</button>' +
    '</form>'
  );
}

function qqCard(ctx) {
  const qq = ctx.cfg.qq || {};
  if (!qq.number && !qq.name) return '';
  return (
    '<div class="side-card qq-card" id="qq-group">\n' +
    '  <div class="side-card-kicker">社区 QQ 群</div>\n' +
    '  <h3>' + escapeHtml(qq.name) + '</h3>\n' +
    '  <div class="qq-number-row"><span class="qq-number mono">' + escapeHtml(qq.number) + '</span><button class="btn btn-small btn-primary js-copy" type="button" data-copy="' + escapeHtml(qq.number) + '">复制群号</button></div>\n' +
    '  <dl class="qq-facts">\n' +
    '    <div><dt>群号</dt><dd class="mono">' + escapeHtml(qq.number) + '</dd></div>\n' +
    '    <div><dt>群成员</dt><dd>' + escapeHtml(qq.members) + '</dd></div>\n' +
    '    <div><dt>群分类</dt><dd>' + escapeHtml(qq.category) + '</dd></div>\n' +
    '    <div><dt>群介绍</dt><dd>' + escapeHtml(qq.intro) + '</dd></div>\n' +
    '  </dl>\n' +
    '  <p class="side-note">在 QQ 中搜索群号 ' + escapeHtml(qq.number) + ' 申请加入，一起聊 Pascal 生态、机器学习与本地 AI。</p>\n' +
    '</div>'
  );
}

function nntpCard() {
  return (
    '<div class="side-card">\n' +
    '  <div class="side-card-kicker">news 只读镜像</div>\n' +
    '  <h3>NNTP 浏览与搜索</h3>\n' +
    '  <p>服务器 <code>__SITE_HOST__</code> · 标准端口 <code>119</code>（NNTP 明文）；若 119 被网络屏蔽，可用备用端口 <code>80</code>（NNTP 明文）或 <code>443</code>（NNTPS），均无需登录。</p>\n' +
    '  <ul class="side-list">\n' +
    '    <li>仅允许浏览与搜索：<code>OVER</code> / <code>HDR</code> / <code>XPAT</code> / <code>LISTGROUP</code></li>\n' +
    '    <li>news 协议关闭注册与认证：<code>AUTHINFO</code> 返回 502</li>\n' +
    '    <li>关闭发帖与转信：<code>POST</code> / <code>IHAVE</code> 一律拒绝</li>\n' +
    '  </ul>\n' +
    '  <a class="btn btn-small btn-ghost" href="/forum/nntp">查看 news 使用说明</a>\n' +
    '</div>'
  );
}

function inviteCard(ctx) {
  if (ctx.user) {
    return (
      '<div class="side-card">\n' +
      '  <div class="side-card-kicker">加入社区</div>\n' +
      '  <h3>邀请码注册</h3>\n' +
      '  <p>本论坛不开放自由注册：注册必须填写有效邀请码，没有邀请码不能注册。你现在已登录，可直接发帖交流。</p>\n' +
      '  <div class="side-actions"><a class="btn btn-small btn-primary" href="/forum/new">发布新主题</a><a class="btn btn-small btn-ghost" href="/forum/me">我的主页</a></div>\n' +
      '</div>'
    );
  }
  return (
    '<div class="side-card">\n' +
    '  <div class="side-card-kicker">加入社区</div>\n' +
    '  <h3>邀请码注册</h3>\n' +
    '  <p>浏览与搜索无需账号。发帖、回复需要账号，而注册必须填写有效邀请码——没有邀请码不能注册。</p>\n' +
    '  <div class="side-actions"><a class="btn btn-small btn-primary" href="/forum/register">使用邀请码注册</a><a class="btn btn-small btn-ghost" href="/forum/login">登录</a></div>\n' +
    '</div>'
  );
}

function threadRows(ctx, threads, opts = {}) {
  if (!threads.length) return '<div class="empty-box">这里还没有主题，来发布第一个帖子吧。</div>';
  return (
    '<div class="thread-list">' +
    threads
      .map((t) => {
        const b = ctx.cfg.boardMap[t.board];
        const author = ctx.store.getUser(t.authorId);
        const an = author ? author.displayName || author.username : '未知用户';
        const last = t.posts[t.posts.length - 1];
        const lastAuthor = ctx.store.getUser(last.authorId);
        return (
          '<article class="thread-row">' +
          '<div class="thread-row-main">' +
          '<a class="thread-title" href="/forum/t/' + t.id + '">' +
          (t.pinned ? '<span class="badge badge-pin">置顶</span>' : '') +
          (t.locked ? '<span class="badge badge-lock">锁定</span>' : '') +
          escapeHtml(t.title) +
          '</a>' +
          '<div class="thread-meta">' +
          (opts.showBoard !== false && b ? '<span class="thread-board">' + escapeHtml(b.name) + '</span>' : '') +
          '<span>作者 ' + escapeHtml(an) + '</span>' +
          '<span>' + t.posts.length + ' 楼</span>' +
          '<span>' + (t.views || 0) + ' 次浏览</span>' +
          (lastAuthor ? '<span>最后回复 ' + escapeHtml(lastAuthor.displayName || lastAuthor.username) + ' · ' + fmtDate(last.createdAt) + '</span>' : '<span>' + fmtDate(t.createdAt) + '</span>') +
          '</div>' +
          '</div>' +
          '<div class="thread-row-side">' + (b ? '<span class="badge badge-ng mono">' + escapeHtml(b.newsgroup) + '</span>' : '') + '</div>' +
          '</article>'
        );
      })
      .join('') +
    '</div>'
  );
}

function pager(base, page, pages) {
  if (pages <= 1) return '';
  const parts = [];
  const mk = (p, label, cls) => '<a class="pager-link' + (cls ? ' ' + cls : '') + '" href="' + base + (base.indexOf('?') >= 0 ? '&' : '?') + 'page=' + p + '">' + label + '</a>';
  if (page > 1) parts.push(mk(page - 1, '← 上一页'));
  for (let p = 1; p <= pages; p += 1) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 2) {
      parts.push(p === page ? '<span class="pager-current">' + p + '</span>' : mk(p, String(p)));
    } else if (parts[parts.length - 1] !== '<span class="pager-gap">…</span>') {
      parts.push('<span class="pager-gap">…</span>');
    }
  }
  if (page < pages) parts.push(mk(page + 1, '下一页 →'));
  return '<nav class="pager" aria-label="分页">' + parts.join('') + '</nav>';
}

// ---------- 页面 ----------

function homePage(ctx, data) {
  const stats = data.stats;
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><span>社区论坛</span>',
      eyebrow: 'Z-STUDIO COMMUNITY · 社区论坛',
      title: 'Z-Studio 社区论坛',
      lead: 'Z 系开源项目与技术体系的公开交流区：Pascal / Free Pascal / Lazarus / Delphi、本地 AI 与智能体、LingoFuse 跨语言、Z-Studio 本机工作台。<strong>浏览与搜索完全开放</strong>，注册采用邀请码制，news（NNTP）为只读镜像。',
      extra:
        '<div class="hero-actions forum-hero-actions">' + searchForm('', '') + '</div>' + userbar(ctx) +
        '<div class="hero-quick"><span>快捷入口</span><a href="/forum/board/pascal">Pascal 开发</a><a href="/forum/board/ai">AI 与智能体</a><a href="/forum/board/zstudio">Z-Studio 与项目</a><a href="/forum/nntp">news 只读镜像</a><a href="/forum/register">邀请码注册</a></div>'
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) +
    '    <div class="forum-layout">\n      <div class="forum-main">\n' +
    '        <div class="forum-section-head"><h2>讨论板块</h2><span class="forum-count">' + stats.boards.length + ' 个板块 · ' + stats.stats.threads + ' 个主题 · ' + stats.stats.posts + ' 篇帖子 · ' + stats.stats.users + ' 位成员</span></div>\n' +
    '        <div class="board-grid">\n' +
    stats.boards
      .map(
        (bs) =>
          '          <a class="board-card" href="/forum/board/' + bs.board.id + '"><div class="board-card-head"><h3>' + escapeHtml(bs.board.name) + '</h3><span class="board-ng mono">' + escapeHtml(bs.board.newsgroup) + '</span></div><p>' + escapeHtml(bs.board.desc) + '</p><div class="board-meta"><span>' + bs.threads + ' 主题</span><span>' + bs.posts + ' 帖子</span><span>' + (bs.lastAt ? '最近 ' + fmtDate(bs.lastAt) : '暂无帖子') + '</span></div></a>'
      )
      .join('\n') +
    '\n        </div>\n' +
    '        <div class="forum-section-head"><h2>最新主题</h2><a class="section-link" href="/forum/search">搜索全部帖子 ' + ICON_ARROW + '</a></div>\n' +
    threadRows(ctx, data.latest) +
    '\n      </div>\n      <aside class="forum-side">\n' + qqCard(ctx) + nntpCard() + inviteCard(ctx) + '\n      </aside>\n    </div>\n  </div>\n</section>'
  return layout(ctx, { title: '', canonical: '/forum/', desc: ctx.cfg.site.forumDesc, body });
}

function boardPage(ctx, d) {
  const b = d.board;
  const canPost = ctx.user && (!b.adminOnly || ctx.user.role === 'admin');
  const postBtn = canPost
    ? '<a class="btn btn-primary" href="/forum/new?board=' + b.id + '">发布新主题 ' + ICON_ARROW + '</a>'
    : ctx.user
      ? '<span class="hero-note">该板块仅管理员可发帖</span>'
      : '<a class="btn btn-ghost" href="/forum/login?next=' + encodeURIComponent('/forum/new?board=' + b.id) + '">登录后发帖</a>';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>' + escapeHtml(b.name) + '</span>',
      eyebrow: 'BOARD · 新闻组 ' + b.newsgroup,
      title: b.name,
      lead: escapeHtml(b.desc) + ' · 共 ' + d.total + ' 个主题。',
      extra: '<div class="hero-actions">' + postBtn + '<a class="btn btn-ghost" href="/forum/">返回论坛首页</a></div>' + userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) +
    '    <div class="forum-layout">\n      <div class="forum-main">\n' +
    '        <div class="forum-section-head"><h2>' + escapeHtml(b.name) + ' · 主题列表</h2>' + searchForm('', b.id) + '</div>\n' +
    threadRows(ctx, d.threads, { showBoard: false }) +
    pager('/forum/board/' + b.id, d.page, d.pages) +
    '\n      </div>\n      <aside class="forum-side">\n' + qqCard(ctx) + nntpCard() + inviteCard(ctx) + '\n      </aside>\n    </div>\n  </div>\n</section>';
  return layout(ctx, { title: b.name, canonical: '/forum/board/' + b.id, desc: b.desc + ' — Z-Studio 社区论坛', body });
}

function threadPage(ctx, d) {
  const t = d.thread;
  const b = d.board;
  const isAdmin = ctx.user && ctx.user.role === 'admin';
  const adminBar = isAdmin
    ? '<div class="admin-bar"><span>管理员操作：</span>' +
      '<form method="post" action="/forum/admin/t/' + t.id + '/flag" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><input type="hidden" name="field" value="pinned"><input type="hidden" name="value" value="' + (t.pinned ? '0' : '1') + '"><button class="btn btn-small btn-ghost" type="submit">' + (t.pinned ? '取消置顶' : '置顶') + '</button></form>' +
      '<form method="post" action="/forum/admin/t/' + t.id + '/flag" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><input type="hidden" name="field" value="locked"><input type="hidden" name="value" value="' + (t.locked ? '0' : '1') + '"><button class="btn btn-small btn-ghost" type="submit">' + (t.locked ? '解除锁定' : '锁定主题') + '</button></form>' +
      '</div>'
    : '';
  const postsHtml = d.posts
    .map((p, idx) => {
      const author = ctx.store.getUser(p.authorId) || { username: 'unknown', displayName: '未知用户', role: 'member' };
      const persona = author.id ? ctx.store.publicPersona(author) : null;
      const idn = author.id ? ctx.store.identitySummary(author) : null;
      const soc = author.id ? ctx.store.socialSummary(author) : null;
      const socMini = socialBadgeList(soc, { mini: true });
      const authorLink = author.id
        ? '<a class="post-author-link" href="/forum/u/' + author.id + '">' + escapeHtml(author.displayName || author.username) + '</a>'
        : '<span class="post-author-link">' + escapeHtml(author.displayName || author.username) + '</span>';
      const floor = (d.page - 1) * ctx.cfg.limits.postsPerPage + idx + 1;
      const pmLink = ctx.user && author.id && author.id !== ctx.user.id
        ? '<a class="post-pm" href="/forum/messages/new?to=' + encodeURIComponent(author.username) + '&subject=' + encodeURIComponent('Re: ' + t.title) + '">发私信</a>'
        : '';
      const personaMini = persona
        ? '<a class="post-persona" href="/forum/u/' + author.id + '" title="查看完整社区人物画像">' + radarSvg(persona, { size: 58, labels: false }) + '<span>' + escapeHtml(persona.name || '人物画像') + '</span></a>'
        : '';
      return (
        '<article class="post" id="p-' + p.id + '">' +
        '<div class="post-aside"><div class="avatar" aria-hidden="true">' + escapeHtml(initial(author.displayName || author.username)) + '</div>' +
        '<div class="post-author">' + authorLink + '</div>' +
        '<div class="post-role">' + (author.role === 'admin' ? '官方 · 管理员' : '成员') + (idn ? ' ' + identityBadgeMini(idn) : '') + '</div>' + (socMini ? '<div class="post-social">' + socMini + '</div>' : '') + personaMini + pmLink +
        '<div class="post-floor">#' + floor + (floor === 1 ? ' 楼主' : '') + '</div></div>' +
        '<div class="post-main"><div class="post-head"><span class="post-time">' + fmtDate(p.createdAt) + '</span><span class="post-num mono">article-' + p.articleNo + '</span><a class="post-anchor" href="#p-' + p.id + '">#' + p.id + '</a></div>' +
        '<div class="post-body">' + renderMarkdown(p.body) + '</div></div>' +
        '</article>'
      );
    })
    .join('\n');

  let replyBox;
  if (t.locked) {
    replyBox = '<div class="reply-box"><h2>主题已锁定</h2><p>该主题已被管理员锁定，暂时不能回复。</p></div>';
  } else if (!ctx.user) {
    replyBox =
      '<div class="reply-box"><h2>参与讨论</h2><p>请先 <a class="text-link" href="/forum/login?next=' + encodeURIComponent('/forum/t/' + t.id) + '">登录</a> 后回复。还没有账号？注册必须使用邀请码，详见 <a class="text-link" href="/forum/register">邀请码注册</a>。</p></div>';
  } else {
    replyBox =
      '<div class="reply-box" id="reply"><h2>发表回复</h2>' +
      '<form method="post" action="/forum/t/' + t.id + '/reply" class="form-card">' +
      '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
      '<label class="form-label" for="reply-body">回复内容</label>' +
      '<textarea id="reply-body" name="body" rows="6" maxlength="' + ctx.cfg.limits.replyMax + '" required placeholder="支持 Markdown 子集：**加粗**、`代码`、``` 代码块、> 引用、- 列表"></textarea>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">发表回复</button><span class="form-hint">以 ' + escapeHtml(ctx.user.displayName || ctx.user.username) + ' 的身份回复</span></div>' +
      '</form></div>';
  }

  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><a href="/forum/board/' + b.id + '">' + escapeHtml(b.name) + '</a><i>/</i><span>主题</span>',
      eyebrow: 'THREAD · ' + b.newsgroup,
      titleHtml: (t.pinned ? '<span class="badge badge-pin">置顶</span> ' : '') + (t.locked ? '<span class="badge badge-lock">锁定</span> ' : '') + escapeHtml(t.title),
      lead: '作者 ' + escapeHtml((ctx.store.getUser(t.authorId) || {}).displayName || '未知用户') + ' · 发布于 ' + fmtDate(t.createdAt) + ' · ' + (d.totalPosts) + ' 楼 · ' + (t.views || 0) + ' 次浏览',
      extra: '<div class="hero-actions"><a class="btn btn-ghost" href="/forum/board/' + b.id + '">← 返回 ' + escapeHtml(b.name) + '</a><a class="btn btn-ghost" href="#reply">回复主题</a></div>' + userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-layout">\n    <div class="forum-main">\n' + flashHtml(ctx) + adminBar +
    '      <div class="post-list">\n' + postsHtml + '\n      </div>\n' +
    pager('/forum/t/' + t.id, d.page, d.pages) +
    '\n' + replyBox + '\n    </div>\n    <aside class="forum-side">\n' + qqCard(ctx) + nntpCard() + '\n    </aside>\n  </div>\n</section>';
  return layout(ctx, { title: t.title, canonical: '/forum/t/' + t.id, desc: plainSummary(t.posts[0].body, 120), body });
}

function newThreadPage(ctx, d) {
  const opts = (d.boards || ctx.cfg.boards)
    .filter((b) => !b.adminOnly || (ctx.user && ctx.user.role === 'admin'))
    .map((b) => '<option value="' + b.id + '"' + (b.id === d.selected ? ' selected' : '') + '>' + escapeHtml(b.name) + ' · ' + b.newsgroup + '</option>')
    .join('');
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>发布新主题</span>',
      eyebrow: 'NEW THREAD',
      title: '发布新主题',
      lead: '请写清标题与正文；代码、报错日志请用三个反引号包裹成代码块。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-layout">\n    <div class="forum-main">\n' + flashHtml(ctx) +
    '<form method="post" action="/forum/new" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="f-board">板块</label><select id="f-board" name="board" required>' + opts + '</select>' +
    '<label class="form-label" for="f-title">标题</label><input id="f-title" name="title" type="text" maxlength="' + ctx.cfg.limits.titleMax + '" required value="' + escapeHtml(d.title || '') + '" placeholder="4–80 个字符，概括主题">' +
    '<label class="form-label" for="f-body">正文</label><textarea id="f-body" name="body" rows="14" maxlength="' + ctx.cfg.limits.bodyMax + '" required placeholder="支持 Markdown 子集：## 标题、**加粗**、`代码`、``` 代码块、> 引用、- 列表、[文字](https://链接)">' + escapeHtml(d.body || '') + '</textarea>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">发布主题</button><a class="btn btn-ghost" href="/forum/">取消</a></div>' +
    '</form>\n    </div>\n    <aside class="forum-side">\n' + qqCard(ctx) + nntpCard() + '\n    </aside>\n  </div>\n</section>';
  return layout(ctx, { title: '发布新主题', canonical: '/forum/new', desc: '在 Z-Studio 社区论坛发布新主题', noindex: true, body });
}

function searchPage(ctx, d) {
  const boardOpts =
    '<option value="">全部板块</option>' +
    ctx.cfg.boards.map((b) => '<option value="' + b.id + '"' + (b.id === d.board ? ' selected' : '') + '>' + escapeHtml(b.name) + '</option>').join('');
  let resultsHtml = '';
  if (!d.q) {
    resultsHtml = '<div class="empty-box">输入关键词即可搜索主题标题与全部帖子正文。浏览与搜索无需登录；news（NNTP）镜像同样支持 <code>XPAT</code> / <code>HDR</code> 搜索。</div>';
  } else if (!d.search.results.length) {
    resultsHtml = '<div class="empty-box">没有找到包含「' + escapeHtml(d.q) + '」的主题或帖子。换个关键词试试，或到 <a class="text-link" href="/forum/">论坛首页</a> 浏览板块。</div>';
  } else {
    resultsHtml =
      '<div class="search-summary">找到 <b>' + d.search.total + '</b> 个相关主题</div>' +
      '<div class="search-results">' +
      d.search.results
        .map((r) => {
          const t = r.thread;
          const b = r.board;
          const author = ctx.store.getUser(t.authorId);
          const hitsHtml = r.hits
            .map((h) => {
              const s = h.snippet;
              const mark = '<mark>' + escapeHtml(s.match) + '</mark>';
              if (h.type === 'title') {
                return '<li class="hit hit-title"><span class="hit-kind">标题</span>' + escapeHtml(s.before) + mark + escapeHtml(s.after) + '</li>';
              }
              return '<li class="hit"><span class="hit-kind">#' + h.articleNo + '</span>' + escapeHtml(s.before) + mark + escapeHtml(s.after) + ' <a class="hit-link" href="/forum/t/' + t.id + '#p-' + h.postId + '">查看</a></li>';
            })
            .join('');
          return (
            '<article class="search-item">' +
            '<div class="search-item-head"><a class="search-item-title" href="/forum/t/' + t.id + '">' + escapeHtml(t.title) + '</a>' +
            '<span class="search-item-meta">' + (b ? escapeHtml(b.name) : '') + ' · ' + escapeHtml(author ? author.displayName || author.username : '未知用户') + ' · ' + fmtDate(t.createdAt) + ' · 共 ' + r.hitCount + ' 处匹配</span></div>' +
            '<ul class="hit-list">' + hitsHtml + '</ul>' +
            '</article>'
          );
        })
        .join('') +
      '</div>' +
      (d.search.total > d.search.results.length ? '<div class="search-summary">仅显示前 ' + d.search.results.length + ' 个结果，请补充更精确的关键词。</div>' : '');
  }
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>搜索</span>',
      eyebrow: 'SEARCH · 站内搜索',
      title: '搜索帖子',
      lead: '搜索主题标题与全部帖子正文。无需登录。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) +
    '<form class="search-page-form" action="/forum/search" method="get" role="search">' +
    '<input type="search" name="q" value="' + escapeHtml(d.q || '') + '" placeholder="输入关键词，例如：LingoFuse、NNTP、邀请码" aria-label="搜索关键词" maxlength="80">' +
    '<select name="board" aria-label="限定板块">' + boardOpts + '</select>' +
    '<button class="btn btn-primary" type="submit">搜索</button>' +
    '</form>\n' + resultsHtml + '\n  </div>\n</section>';
  return layout(ctx, { title: d.q ? '搜索：' + d.q : '搜索帖子', canonical: '/forum/search', desc: '搜索 Z-Studio 社区论坛的主题与帖子', noindex: true, body });
}

function loginPage(ctx, d) {
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>登录</span>',
      eyebrow: 'SIGN IN',
      title: '登录',
      lead: '登录后可以发帖与回复。还没有账号？注册必须使用邀请码。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    '<form method="post" action="/forum/login" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<input type="hidden" name="next" value="' + escapeHtml(d.next || '') + '">' +
    '<label class="form-label" for="f-username">用户名</label><input id="f-username" name="username" type="text" autocomplete="username" required maxlength="20" value="' + escapeHtml(d.username || '') + '">' +
    '<label class="form-label" for="f-password">密码</label><input id="f-password" name="password" type="password" autocomplete="current-password" required maxlength="72">' +
    '<label class="form-label" for="f-remember">保持登录</label><select id="f-remember" name="rememberDays"><option value="30" selected>30 天内免登录（默认，推荐）</option><option value="7">7 天内免登录</option></select><span class="form-hint">同一账号全站通用：论坛、消息、好友与推荐画像。</span>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">登录</button><a class="btn btn-ghost" href="/forum/register">使用邀请码注册</a></div>' +
    '<p class="form-hint"><a class="text-link" href="/forum/forgot">忘记密码？</a> 可以通过绑定邮箱找回账号。</p>' +
    '</form>\n  </div>\n</section>';
  return layout(ctx, { title: '登录', canonical: '/forum/login', desc: '登录 Z-Studio 社区论坛', noindex: true, body });
}

function registerPage(ctx, d) {
  const v = d.values || {};
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>邀请码注册</span>',
      eyebrow: 'INVITE ONLY · 邀请码注册',
      title: '邀请码注册',
      lead: '<strong>注册必须填写有效邀请码，没有邀请码不能注册。</strong>邀请码由管理员生成并分发，每个邀请码有使用次数与有效期限制。浏览、搜索以及 news（NNTP）只读镜像无需账号。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    '<form method="post" action="/forum/register" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="r-code">邀请码 <span class="req">*</span></label><input id="r-code" name="inviteCode" type="text" required maxlength="32" placeholder="ZS-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" class="mono-input" value="' + escapeHtml(v.inviteCode || '') + '">' +
    '<label class="form-label" for="r-username">用户名 <span class="req">*</span></label><input id="r-username" name="username" type="text" required maxlength="20" autocomplete="username" value="' + escapeHtml(v.username || '') + '" placeholder="3–20 位字母、数字、_ 或 -"><span class="form-hint">登录用，注册后不可修改。</span>' +
    '<label class="form-label" for="r-display">显示昵称</label><input id="r-display" name="displayName" type="text" maxlength="24" value="' + escapeHtml(v.displayName || '') + '" placeholder="留空则与用户名相同">' +
    '<label class="form-label" for="r-email">邮箱（可选）</label><input id="r-email" name="email" type="email" maxlength="120" autocomplete="email" value="' + escapeHtml(v.email || '') + '" placeholder="仅用于账号识别，不做公开显示">' +
    '<div class="identity-reg-box"><strong>社区身份核验 <span class="req">*</span></strong><p>QQ 号与微信号至少填写一项。QQ 号将用于绑定 QQ 群人物画像、完成社区身份核验；联系方式不会公开展示。</p>' +
    '<label class="form-label" for="r-qq">QQ 号（与微信至少填一项）</label><input id="r-qq" name="qq" type="text" inputmode="numeric" maxlength="12" autocomplete="off" value="' + escapeHtml(v.qq || '') + '" placeholder="5–12 位数字，例如 123456789">' +
    '<label class="form-label" for="r-wechat">微信号（与 QQ 至少填一项）</label><input id="r-wechat" name="wechat" type="text" maxlength="20" autocomplete="off" value="' + escapeHtml(v.wechat || '') + '" placeholder="字母开头 6–20 位，或绑定手机号"></div>' +
    '<div class="identity-reg-box"><strong>社交辨识标签（可选）</strong><p>登记 GitHub 账号和正在开发的产品后，别人查看你的主页、帖子和站内消息时能看到对应徽章；可稍后在「我的主页 / 知识画像」补填。</p>' +
    '<label class="form-label" for="r-github">GitHub 账号</label><input id="r-github" name="github" type="text" maxlength="80" autocomplete="off" value="' + escapeHtml(v.github || '') + '" placeholder="用户名或主页链接，例如 octocat">' +
    '<label class="form-label" for="r-product">正在开发的产品</label><input id="r-product" name="productName" type="text" maxlength="40" autocomplete="off" value="' + escapeHtml(v.productName || '') + '" placeholder="例如 Z-Studio">' +
    '<label class="form-label" for="r-product-url">产品链接</label><input id="r-product-url" name="productUrl" type="url" maxlength="240" autocomplete="off" value="' + escapeHtml(v.productUrl || '') + '" placeholder="https://...（可选）"></div>' +
    '<label class="form-label" for="r-password">密码 <span class="req">*</span></label><input id="r-password" name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password"><span class="form-hint">至少 8 位，建议字母 + 数字 + 符号混合。</span>' +
    '<label class="form-label" for="r-password2">确认密码 <span class="req">*</span></label><input id="r-password2" name="password2" type="password" required minlength="8" maxlength="72" autocomplete="new-password">' +
    '<label class="form-label" for="r-remember">保持登录</label><select id="r-remember" name="rememberDays"><option value="30" selected>30 天内免登录（默认，推荐）</option><option value="7">7 天内免登录</option></select>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">使用邀请码注册</button><a class="btn btn-ghost" href="/forum/login">已有账号，去登录</a></div>' +
    '<p class="form-note">注册即表示同意：不发布违法、侵权或他人隐私信息；不刷屏、不滥发广告；技术讨论保持友善与真实。</p>' +
    '</form>\n  </div>\n</section>';
  return layout(ctx, { title: '邀请码注册', canonical: '/forum/register', desc: 'Z-Studio 社区论坛仅支持邀请码注册', noindex: true, body });
}

function mePage(ctx, d) {
  const u = ctx.user;
  const rows = d.recent.length
    ? d.recent
        .map((r) => '<li><a class="text-link" href="/forum/t/' + r.threadId + '#p-' + r.postId + '">' + escapeHtml(r.title) + '</a><span class="muted"> · ' + fmtDate(r.createdAt) + '</span></li>')
        .join('')
    : '<li class="muted">还没有发帖记录。</li>';
  const idn = d.identity || { status: 'unverified', label: '身份待补全', detail: '' };
  const raw = d.identityRaw || {};
  const rawSoc = d.socialRaw || {};
  const socBadges = socialBadgeList(d.social);
  const persona = d.personaProfile;
  const personaBlock = persona
    ? '<div class="identity-persona">' + radarSvg(persona, { size: 196 }) + '<div class="identity-persona-info"><b>' + escapeHtml(persona.name || '社区人物画像') + '</b>' +
      (persona.score ? '<span class="identity-score">匹配度 ' + escapeHtml(String(persona.score)) + '%</span>' : '') +
      '<p>' + escapeHtml(persona.summary || persona.description || '') + '</p>' +
      (persona.tags && persona.tags.length ? '<div class="identity-tags">' + persona.tags.map((t) => '<span>' + escapeHtml(t) + '</span>').join('') + '</div>' : '') +
      '</div></div>'
    : '<p class="panel-note">尚未绑定 QQ 群人物画像。保存 QQ 号后，外部画像工具会从 QQ 群提取人物画像并自动绑定到此账号，完成社区身份核验。</p>';
  const identityPanel = '<div class="panel" id="identity"><h2>社区身份核验</h2>' +
    '<p class="panel-note">当前状态：' + identityBadge(idn) + ' <span class="muted">' + escapeHtml(idn.detail || '') + '</span> · <a class="text-link" href="/forum/u/' + u.id + '">查看我的公开主页与画像</a></p>' +
    (socBadges ? '<div class="zsoc-row">' + socBadges + '</div>' : '') +
    personaBlock +
    '<form method="post" action="/forum/me/identity" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="m-qq">QQ 号（与微信至少填一项）</label><input id="m-qq" name="qq" type="text" inputmode="numeric" maxlength="12" autocomplete="off" value="' + escapeHtml(raw.qq || '') + '" placeholder="5–12 位数字，用于绑定 QQ 群画像">' +
    '<label class="form-label" for="m-wechat">微信号（与 QQ 至少填一项）</label><input id="m-wechat" name="wechat" type="text" maxlength="20" autocomplete="off" value="' + escapeHtml(raw.wechat || '') + '" placeholder="字母开头 6–20 位，或绑定手机号">' +
    '<p class="form-hint">QQ 号和微信号不会公开展示，仅显示脱敏标记与核验状态。修改 QQ 号后需要重新匹配 QQ 群画像。</p>' +
    '<label class="form-label" for="m-github">GitHub 账号（可选）</label><input id="m-github" name="github" type="text" maxlength="80" autocomplete="off" value="' + escapeHtml(rawSoc.github || '') + '" placeholder="用户名或主页链接，例如 octocat">' +
    '<label class="form-label" for="m-product">正在开发的产品（可选）</label><input id="m-product" name="productName" type="text" maxlength="40" autocomplete="off" value="' + escapeHtml(rawSoc.productName || '') + '" placeholder="例如 Z-Studio">' +
    '<label class="form-label" for="m-product-url">产品链接（可选）</label><input id="m-product-url" name="productUrl" type="url" maxlength="240" autocomplete="off" value="' + escapeHtml(rawSoc.productUrl || '') + '" placeholder="https://...">' +
    '<p class="form-hint">社交辨识标签：登记 GitHub 账号与在开发的产品后，别人查看你的主页、帖子和消息时能看到对应徽章。</p>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">保存社区身份</button></div>' +
    '</form></div>';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>我的主页</span>',
      eyebrow: 'MY PROFILE',
      title: u.displayName || u.username,
      lead: '@' + escapeHtml(u.username) + ' · ' + (u.role === 'admin' ? '管理员' : '成员') + ' · 注册于 ' + fmtDate(u.createdAt) + ' · 发帖 ' + d.postCount + ' 篇',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-layout">\n    <div class="forum-main">\n' + flashHtml(ctx) + identityPanel +
    '<div class="panel"><h2>最近发帖</h2><ul class="recent-list">' + rows + '</ul></div>' +
    '<div class="panel" id="email"><h2>联系邮箱</h2>' +
    '<p class="panel-note">当前邮箱：<b>' + escapeHtml(u.email || '未设置') + '</b>。邮箱用于密码找回、回复通知和私信通知，不会公开展示；修改前需要验证当前密码。</p>' +
    '<form method="post" action="/forum/me/email" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="m-email">新邮箱</label><input id="m-email" name="email" type="email" maxlength="120" autocomplete="email" value="' + escapeHtml(u.email || '') + '" placeholder="name@example.com">' +
    '<label class="form-label" for="m-email-pw">当前密码（修改或清除邮箱必填）</label><input id="m-email-pw" name="currentPassword" type="password" required maxlength="72" autocomplete="current-password">' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">保存邮箱</button></div>' +
    '</form></div>' +
    '<div class="panel" id="notify"><h2>邮件通知设置</h2>' +
    '<p class="panel-note">通知邮件会发送到你的联系邮箱；未设置邮箱时不会发送。你也可以随时关闭通知。</p>' +
    '<form method="post" action="/forum/me/notify" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="check-row"><input type="checkbox" name="notifyReply" value="1"' + (u.notifyReply !== false ? ' checked' : '') + '> 我发布的主题收到新回复时，发邮件通知我</label>' +
    '<label class="check-row"><input type="checkbox" name="notifyPm" value="1"' + (u.notifyPm !== false ? ' checked' : '') + '> 我收到新站内消息（含好友文件）时，发邮件通知我</label>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">保存通知设置</button></div>' +
    '</form></div>' +
    '<div class="panel"><h2>修改密码</h2>' +
    '<form method="post" action="/forum/me/password" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="m-old">当前密码</label><input id="m-old" name="oldPassword" type="password" required maxlength="72" autocomplete="current-password">' +
    '<label class="form-label" for="m-new">新密码</label><input id="m-new" name="newPassword" type="password" required minlength="8" maxlength="72" autocomplete="new-password">' +
    '<label class="form-label" for="m-new2">确认新密码</label><input id="m-new2" name="newPassword2" type="password" required minlength="8" maxlength="72" autocomplete="new-password">' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">更新密码</button></div>' +
    '</form></div>\n    </div>\n    <aside class="forum-side">\n' + qqCard(ctx) + '\n    </aside>\n  </div>\n</section>';
  return layout(ctx, { title: '我的主页', canonical: '/forum/me', desc: '我的社区主页', noindex: true, body });
}

function userPage(ctx, d) {
  const u = d.user;
  const idn = d.identity || { status: 'unverified', label: '身份待补全', detail: '' };
  const persona = d.personaProfile;
  const rows = d.recent.length
    ? d.recent
        .map((r) => '<li><a class="text-link" href="/forum/t/' + r.threadId + '#p-' + r.postId + '">' + escapeHtml(r.title) + '</a><span class="muted"> · ' + fmtDate(r.createdAt) + '</span></li>')
        .join('')
    : '<li class="muted">还没有公开的社区发帖记录。</li>';
  const contactBits = [];
  if (idn.hasQq) contactBits.push('QQ ' + escapeHtml(idn.qqMasked || '已登记'));
  if (idn.hasWechat) contactBits.push('微信已登记');
  const soc = d.social || {};
  const socBadges = socialBadgeList(soc);
  const identityPanel = '<div class="panel" id="identity"><h2>社区身份</h2>' +
    '<p class="panel-note">' + identityBadge(idn) + ' <span class="muted">' + escapeHtml(idn.detail || '') + '</span></p>' +
    (socBadges ? '<div class="zsoc-row">' + socBadges + '</div><p class="panel-note">社交辨识：GitHub 账号与正在开发的产品会展示在主页、帖子和站内消息中。</p>' : '') +
    '<p class="panel-note">' + (contactBits.length ? contactBits.join(' · ') + '（联系方式仅脱敏展示，不公开完整账号）' : '尚未登记 QQ 号或微信号。') +
    (d.self ? ' · <a class="text-link" href="/forum/me#identity">补全 / 修改身份</a>' : '') + '</p></div>';
  let personaPanel;
  if (persona) {
    const dims = (persona.radar || []).map((x) => '<li><span>' + escapeHtml(x.label || x.key) + '</span><b>' + Math.round(Number(x.value) || 0) + '</b><i style="--v:' + Math.max(0, Math.min(100, Number(x.value) || 0)) + '%"></i></li>').join('');
    const stats = [];
    if (persona.messages) stats.push('群发言 <b>' + escapeHtml(String(persona.messages)) + '</b> 条');
    if (persona.activeDays) stats.push('活跃 <b>' + escapeHtml(String(persona.activeDays)) + '</b> 天');
    if (persona.avgLen) stats.push('平均 <b>' + escapeHtml(String(persona.avgLen)) + '</b> 字/条');
    if (persona.groups && persona.groups.length) stats.push('常驻群：' + persona.groups.map((g) => escapeHtml(g.name) + (g.count ? '（' + g.count + '）' : '')).join('、'));
    personaPanel = '<div class="panel" id="persona"><h2>QQ 群人物画像</h2>' +
      '<p class="panel-note">由 CommunityPersona 从 QQ 群公开聊天中提取，绑定 QQ 号后作为社区身份核验依据；画像随群数据更新。</p>' +
      '<div class="persona-detail-grid"><div class="persona-radar-wrap">' + radarSvg(persona, { size: 270 }) + '</div>' +
      '<div class="persona-detail-info"><div class="persona-title-row"><b>' + escapeHtml(persona.name || '人物画像') + '</b>' +
      (persona.group ? '<span class="persona-group">' + escapeHtml(persona.group) + '</span>' : '') +
      (persona.score ? '<span class="identity-score">匹配度 ' + escapeHtml(String(persona.score)) + '%</span>' : '') + '</div>' +
      (persona.description ? '<p>' + escapeHtml(persona.description) + '</p>' : '') +
      '<ul class="persona-dim-list">' + dims + '</ul>' +
      (persona.tags && persona.tags.length ? '<div class="identity-tags">' + persona.tags.map((t) => '<span>' + escapeHtml(t) + '</span>').join('') + '</div>' : '') +
      (persona.keywords && persona.keywords.length ? '<div class="persona-keywords"><span>高频关键词</span>' + persona.keywords.map((t) => '<em>' + escapeHtml(t) + '</em>').join('') + '</div>' : '') +
      (stats.length ? '<p class="persona-stats">' + stats.join(' · ') + '</p>' : '') +
      (persona.evidence && persona.evidence.length ? '<ul class="persona-evidence">' + persona.evidence.map((e) => '<li>' + escapeHtml(e) + '</li>').join('') + '</ul>' : '') +
      '<p class="persona-source">数据来源：' + escapeHtml(persona.source || 'CommunityPersona') + (persona.boundAt ? ' · 绑定于 ' + fmtDate(persona.boundAt) : '') + '</p>' +
      '</div></div></div>';
  } else {
    personaPanel = '<div class="panel" id="persona"><h2>QQ 群人物画像</h2><p class="panel-note">' + (idn.hasQq ? '已登记 QQ 号，等待画像工具匹配 QQ 群人物画像后完成核验。' : '尚未绑定 QQ 群人物画像。登记 QQ 号并完成画像匹配后，这里会显示六边形社区人物画像。') + '</p></div>';
  }
  const chatHref = ctx.user
    ? '/im.html?peer=' + u.id
    : '/forum/login?next=' + encodeURIComponent('/forum/u/' + u.id);
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>成员主页</span>',
      eyebrow: 'COMMUNITY MEMBER · PERSONA',
      title: u.displayName || u.username,
      lead: '@' + escapeHtml(u.username) + ' · ' + (u.role === 'admin' ? '管理员' : '成员') + ' · 注册于 ' + fmtDate(u.createdAt) + ' · 发帖 ' + d.postCount + ' 篇',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-layout">\n    <div class="forum-main">\n' + flashHtml(ctx) +
    identityPanel + personaPanel +
    '<div class="panel"><h2>最近发帖</h2><ul class="recent-list">' + rows + '</ul></div>' +
    '</div>\n    <aside class="forum-side"><div class="panel"><h2>联系 TA</h2>' +
    '<p class="panel-note">站内消息对所有注册用户开放；加好友后可查看互动状态并互发文件。</p>' +
    '<div class="side-actions"><a class="btn btn-primary" href="' + chatHref + '">发站内消息</a></div>' +
    '</div></aside>\n  </div>\n</section>';
  return layout(ctx, { title: (u.displayName || u.username) + ' · 社区成员主页', canonical: '/forum/u/' + u.id, desc: 'Z-Studio 社区成员 ' + (u.displayName || u.username) + ' 的社区身份与 QQ 群人物画像。', noindex: true, body });
}

function adminInvitesPage(ctx, d) {
  const rows = d.invites.length
    ? d.invites
        .map((inv) => {
          const st = ctx.store.inviteStatus(inv);
          const meta = BOARD_STATUS[st] || { label: st, cls: 'badge-muted' };
          const usedBy = (inv.usedBy || [])
            .map((uid) => {
              const u = ctx.store.getUser(uid);
              return u ? u.username : '#' + uid;
            })
            .join(', ');
          const action =
            st === 'active'
              ? '<form method="post" action="/forum/admin/invites/revoke" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><input type="hidden" name="code" value="' + escapeHtml(inv.code) + '"><button class="link-btn danger" type="submit">吊销</button></form>'
              : '—';
          return (
            '<tr>' +
            '<td class="mono">' + escapeHtml(inv.code) + '</td>' +
            '<td><span class="badge ' + meta.cls + '">' + meta.label + '</span></td>' +
            '<td>' + inv.uses + ' / ' + inv.maxUses + (usedBy ? '<div class="muted small">' + escapeHtml(usedBy) + '</div>' : '') + '</td>' +
            '<td>' + (inv.expiresAt ? fmtDate(inv.expiresAt) : '长期') + '</td>' +
            '<td>' + escapeHtml(inv.note || '—') + '</td>' +
            '<td>' + fmtDate(inv.createdAt) + '</td>' +
            '<td>' + action + '</td>' +
            '</tr>'
          );
        })
        .join('')
    : '<tr><td colspan="7" class="muted">还没有邀请码，使用上方表单生成。</td></tr>';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>邀请码管理</span>',
      eyebrow: 'ADMIN · 管理员后台',
      title: '邀请码管理',
      lead: '论坛注册必须使用邀请码：新用户没有有效邀请码无法注册。邀请码只能在管理员后台或命令行生成。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) +
    '<div class="panel"><h2>生成邀请码</h2>' +
    '<form method="post" action="/forum/admin/invites/create" class="form-card form-inline-wrap">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<div class="form-field"><label class="form-label" for="i-count">数量</label><input id="i-count" name="count" type="number" min="1" max="20" value="5"></div>' +
    '<div class="form-field"><label class="form-label" for="i-uses">每码可用次数</label><input id="i-uses" name="maxUses" type="number" min="1" max="100" value="1"></div>' +
    '<div class="form-field"><label class="form-label" for="i-days">有效天数</label><input id="i-days" name="expiresDays" type="number" min="1" max="3650" value="30"></div>' +
    '<div class="form-field form-field-wide"><label class="form-label" for="i-note">备注</label><input id="i-note" name="note" type="text" maxlength="80" placeholder="例如：核心群分发"></div>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">生成邀请码</button></div>' +
    '</form></div>' +
    '<div class="panel"><h2>全部邀请码 <span class="muted small">（新增 ' + d.stats.users + ' 位成员 · ' + d.stats.threads + ' 个主题 · ' + d.stats.posts + ' 篇帖子 · 可用邀请码 ' + d.stats.invitesActive + ' 个）</span></h2>' +
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>邀请码</th><th>状态</th><th>已用 / 上限</th><th>有效期至</th><th>备注</th><th>创建时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
    '</div>\n  </div>\n</section>';
  return layout(ctx, { title: '邀请码管理', canonical: '/forum/admin/invites', desc: '论坛邀请码管理', noindex: true, body });
}

function forgotPage(ctx, d) {
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>忘记密码</span>',
      eyebrow: 'PASSWORD RECOVERY',
      title: '忘记密码',
      lead: '输入你注册时使用的用户名或绑定的邮箱，我们会向该账号绑定的邮箱发送一次性重置链接（30 分钟内有效）。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    '<form method="post" action="/forum/forgot" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="f-account">用户名或邮箱</label><input id="f-account" name="account" type="text" required maxlength="120" autocomplete="username" value="' + escapeHtml(d.account || '') + '" placeholder="用户名，或注册时填写的邮箱">' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">发送重置邮件</button><a class="btn btn-ghost" href="/forum/login">返回登录</a></div>' +
    '<p class="form-note">为保护账号隐私，无论账号是否存在，页面都会显示相同的提示。若收不到邮件，请检查垃圾邮件箱，或通过 <a class="text-link" href="/contact.html" data-zcontact-open>联系站长</a> 给站长留言。</p>' +
    '</form>\n  </div>\n</section>';
  return layout(ctx, { title: '忘记密码', canonical: '/forum/forgot', desc: '找回 Z-Studio 社区论坛账号密码', noindex: true, body });
}

function resetPage(ctx, d) {
  const inner = d.valid
    ? '<p class="panel-note">正在为账号 <b>' + escapeHtml(d.username || '') + '</b> 设置新密码。链接仅可使用一次，提交后所有旧登录会话将失效。</p>' +
      '<form method="post" action="/forum/reset" class="form-card">' +
      '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
      '<input type="hidden" name="token" value="' + escapeHtml(d.token || '') + '">' +
      '<label class="form-label" for="r-pw">新密码</label><input id="r-pw" name="password" type="password" required minlength="8" maxlength="72" autocomplete="new-password"><span class="form-hint">8–72 位，建议字母 + 数字 + 符号混合。</span>' +
      '<label class="form-label" for="r-pw2">确认新密码</label><input id="r-pw2" name="password2" type="password" required minlength="8" maxlength="72" autocomplete="new-password">' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">设置新密码</button><a class="btn btn-ghost" href="/forum/forgot">重新申请链接</a></div>' +
      '</form>'
    : '<div class="empty-box">重置链接无效、已过期或已使用。请重新申请，或通过 <a class="text-link" href="/contact.html" data-zcontact-open>联系站长</a> 给站长留言。</div>' +
      '<div class="form-actions"><a class="btn btn-primary" href="/forum/forgot">重新申请</a><a class="btn btn-ghost" href="/forum/login">返回登录</a></div>';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>重置密码</span>',
      eyebrow: 'SET NEW PASSWORD',
      title: '重置密码',
      lead: '请设置一个新的登录密码。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    inner + '\n  </div>\n</section>';
  return layout(ctx, { title: '重置密码', canonical: '/forum/reset', desc: '重置 Z-Studio 社区论坛登录密码', noindex: true, body });
}

function pmTabs(ctx, box, unread) {
  return '<div class="pm-tabs"><a class="btn btn-small ' + (box === 'inbox' ? 'btn-primary' : 'btn-ghost') + '" href="/forum/messages">收件箱' + (unread ? '（' + unread + ' 未读）' : '') + '</a>' +
    '<a class="btn btn-small ' + (box === 'sent' ? 'btn-primary' : 'btn-ghost') + '" href="/forum/messages?box=sent">已发送</a>' +
    '<a class="btn btn-small btn-ghost" href="/forum/messages/new">写私信</a></div>';
}

function messagesPage(ctx, d) {
  const box = d.box;
  const rows = d.list.items.length
    ? d.list.items.map((m) => {
        const otherId = box === 'sent' ? m.toId : m.fromId;
        const other = ctx.store.getUser(otherId);
        const otherName = other ? (other.displayName || other.username) : '未知用户';
        const unread = box === 'inbox' && !m.readAt;
        return '<tr' + (unread ? ' class="row-unread"' : '') + '>' +
          '<td>' + (unread ? '<span class="badge badge-ok">未读</span> ' : '') + '<a class="text-link" href="/forum/messages/' + m.id + '">' + escapeHtml(m.subject) + '</a></td>' +
          '<td>' + (box === 'sent' ? '发给 ' : '来自 ') + escapeHtml(otherName) + '</td>' +
          '<td>' + fmtDate(m.createdAt) + '</td>' +
          '</tr>';
      }).join('')
    : '<tr><td colspan="3" class="muted">' + (box === 'sent' ? '还没有发送过私信。' : '收件箱是空的。') + '</td></tr>';
  const pagerHtml = d.list.pages > 1
    ? '<div class="pager">' + Array.from({ length: d.list.pages }, (_, i) => i + 1).map((n) => '<a class="' + (n === d.list.page ? 'active' : '') + '" href="/forum/messages?box=' + box + '&page=' + n + '">' + n + '</a>').join('') + '</div>'
    : '';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>私信</span>',
      eyebrow: 'PRIVATE MESSAGES',
      title: '站内私信',
      lead: '与其他社区成员一对一沟通；如果对方绑定了邮箱并开启通知，会同时收到邮件提醒。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) + pmTabs(ctx, box, d.list.unread) +
    '<div class="panel"><div class="table-wrap"><table class="data-table"><thead><tr><th>主题</th><th>' + (box === 'sent' ? '收件人' : '发件人') + '</th><th>时间</th></tr></thead><tbody>' + rows + '</tbody></table></div>' + pagerHtml + '</div>' +
    '\n  </div>\n</section>';
  return layout(ctx, { title: '私信', canonical: '/forum/messages', desc: 'Z-Studio 社区论坛站内私信', noindex: true, body });
}

function messageNewPage(ctx, d) {
  const recipient = d.recipient;
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><a href="/forum/messages">私信</a><i>/</i><span>写私信</span>',
      eyebrow: 'NEW MESSAGE',
      title: '写私信',
      lead: recipient ? '发送给 ' + escapeHtml(recipient.displayName || recipient.username) + '（@' + escapeHtml(recipient.username) + '）。' : '填写收件人的用户名。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    '<form method="post" action="/forum/messages/new" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="pm-to">收件人用户名</label><input id="pm-to" name="to" type="text" required maxlength="20" value="' + escapeHtml(d.to || '') + '" placeholder="对方的用户名（不是昵称）" autocomplete="off">' +
    '<label class="form-label" for="pm-subject">主题</label><input id="pm-subject" name="subject" type="text" required maxlength="100" value="' + escapeHtml(d.subject || '') + '">' +
    '<label class="form-label" for="pm-body">内容</label><textarea id="pm-body" name="body" rows="10" required maxlength="5000">' + escapeHtml(d.bodyText || '') + '</textarea>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">发送私信</button><a class="btn btn-ghost" href="/forum/messages">取消</a></div>' +
    '</form>\n  </div>\n</section>';
  return layout(ctx, { title: '写私信', canonical: '/forum/messages/new', desc: '发送站内私信', noindex: true, body });
}

function messagePage(ctx, d) {
  const m = d.message;
  const me = ctx.user;
  const fromUser = d.fromUser || { username: 'unknown', displayName: '未知用户' };
  const toUser = d.toUser || { username: 'unknown', displayName: '未知用户' };
  const canReply = me.id === m.toId && fromUser.username !== 'unknown';
  const replyBtn = canReply
    ? '<a class="btn btn-primary" href="/forum/messages/new?to=' + encodeURIComponent(fromUser.username) + '&subject=' + encodeURIComponent(m.subject.indexOf('Re:') === 0 ? m.subject : 'Re: ' + m.subject) + '">回复</a>'
    : '';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><a href="/forum/messages">私信</a><i>/</i><span>阅读</span>',
      eyebrow: 'PRIVATE MESSAGE',
      title: m.subject,
      lead: '来自 ' + escapeHtml(fromUser.displayName || fromUser.username) + ' · 发给 ' + escapeHtml(toUser.displayName || toUser.username) + ' · ' + fmtDate(m.createdAt),
      extra: '<div class="hero-actions">' + replyBtn + '<a class="btn btn-ghost" href="/forum/messages">返回私信列表</a></div>' + userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-narrow">\n' + flashHtml(ctx) +
    '<article class="panel"><div class="pm-body">' + escapeHtml(m.body).replace(/\n/g, '<br>') + '</div>' +
    '<div class="form-actions">' +
    (canReply ? '<a class="btn btn-primary btn-small" href="/forum/messages/new?to=' + encodeURIComponent(fromUser.username) + '&subject=' + encodeURIComponent(m.subject.indexOf('Re:') === 0 ? m.subject : 'Re: ' + m.subject) + '">回复</a>' : '') +
    '<form method="post" action="/forum/messages/' + m.id + '/delete" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button class="btn btn-small btn-ghost" type="submit">从我的列表删除</button></form>' +
    '</div></article>\n  </div>\n</section>';
  return layout(ctx, { title: m.subject, canonical: '/forum/messages/' + m.id, desc: '站内私信', noindex: true, body });
}

function adminMailboxPage(ctx, d) {
  const st = d.mailStatus || {};
  const counts = st.counts || {};
  const selected = d.selected;
  const smtpBadge = d.smtpConfigured
    ? '<span class="badge badge-ok">SMTP 已配置</span>'
    : '<span class="badge badge-danger">SMTP 未配置 · 队列等待中</span>';
  const listRows = d.items.length
    ? d.items.map((m) => {
        const stMap = { new: ['未读', 'badge-ok'], read: ['已读', 'badge-muted'], replied: ['已回复', 'badge-admin'] };
        const sm = stMap[m.status] || ['已读', 'badge-muted'];
        return '<tr' + (m.status === 'new' ? ' class="row-unread"' : '') + '>' +
          '<td class="mono">#' + m.id + '</td>' +
          '<td>' + escapeHtml(m.name || '访客') + (m.email ? '<div class="muted small">' + escapeHtml(m.email) + '</div>' : '') + '</td>' +
          '<td><a class="text-link" href="/forum/admin/mailbox?id=' + m.id + '">' + escapeHtml(m.subject) + '</a></td>' +
          '<td>' + fmtDate(m.createdAt) + '</td>' +
          '<td><span class="badge ' + sm[1] + '">' + sm[0] + '</span></td>' +
          '</tr>';
      }).join('')
    : '<tr><td colspan="5" class="muted">还没有给站长的留言。访客可通过 <a class="text-link" href="/contact.html">联系站长</a> 直接留言。</td></tr>';
  const recent = (st.recent || []).length
    ? '<ul class="recent-list">' + st.recent.slice(0, 10).map((q) => '<li><span class="badge badge-muted">' + escapeHtml(q.status || '') + '</span> ' + escapeHtml(q.kind || '') + ' → ' + escapeHtml(q.to || '') + ' · ' + escapeHtml(q.subject || '') + ' <span class="muted">' + fmtDate(q.createdAt) + '</span></li>').join('') + '</ul>'
    : '<p class="panel-note">暂无邮件记录。</p>';
  let detail = '<div class="panel"><h2>来信详情</h2><div class="empty-box">在上方列表点击一封来信查看详情、回复或删除。</div></div>';
  if (selected) {
    const canReply = !!selected.email;
    detail = '<div class="panel">' +
      '<h2>来信 #' + selected.id + ' · ' + escapeHtml(selected.subject) + '</h2>' +
      '<p class="panel-note">留言人：<b>' + escapeHtml(selected.name || '访客') + '</b>' + (selected.email ? ' · 邮箱：<b>' + escapeHtml(selected.email) + '</b>' : ' · 未留邮箱') + ' · 时间：' + fmtDate(selected.createdAt) + '</p>' +
      '<div class="pm-body">' + escapeHtml(selected.message).replace(/\n/g, '<br>') + '</div>' +
      (selected.replyBody ? '<div class="reply-box"><h3>已发送的回复（' + fmtDate(selected.repliedAt) + '）</h3><div class="pm-body">' + escapeHtml(selected.replyBody).replace(/\n/g, '<br>') + '</div></div>' : '') +
      (canReply
        ? '<form method="post" action="/forum/admin/mailbox/' + selected.id + '/reply" class="form-card">' +
          '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
          '<label class="form-label" for="mb-reply">邮件回复（发送到 ' + escapeHtml(selected.email) + '）</label>' +
          '<textarea id="mb-reply" name="body" rows="6" required maxlength="5000" placeholder="输入回复内容…"></textarea>' +
          '<div class="form-actions"><button class="btn btn-primary" type="submit">发送回复邮件</button><span class="form-hint">' + (d.smtpConfigured ? '邮件会进入发送队列并立即尝试投递。' : 'SMTP 尚未配置，当前无法实际投递。') + '</span></div>' +
          '</form>'
        : '<p class="panel-note">该来信没有留下邮箱，无法邮件回复。</p>') +
      '<div class="form-actions">' +
      '<form method="post" action="/forum/admin/mailbox/' + selected.id + '/delete" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button class="btn btn-small btn-ghost" type="submit">删除来信</button></form>' +
      '</div></div>';
  }
  const owner = d.contactOwner || null;
  const accounts = Array.isArray(d.accounts) ? d.accounts : [];
  const accountOptions = accounts.map((a) => '<option value="' + escapeHtml(a.username) + '">' + escapeHtml((a.displayName || a.username) + ' · @' + a.username + (a.role === 'admin' ? ' · 管理员' : '')) + '</option>').join('');
  const accountRows = accounts.length
    ? accounts.map((a) => '<tr><td class="mono">#' + a.id + '</td><td>' + escapeHtml(a.username) + '</td><td>' + escapeHtml(a.displayName || a.username) + '</td><td>' + (a.role === 'admin' ? '管理员' : '成员') + '</td><td>' + (a.hasQq ? '已登记 QQ' : '未登记') + '</td><td>' + fmtDate(a.createdAt) + '</td></tr>').join('')
    : '<tr><td colspan="6" class="muted">暂无账号。</td></tr>';
  const ownerBlock = '<div class="panel" id="contact-owner"><h2>联系站长 → 站长账号（站内消息通知）</h2>' +
    (owner
      ? '<p class="panel-note">当前已绑定：<b>' + escapeHtml(owner.displayName || owner.username) + '</b>（@' + escapeHtml(owner.username) + ' · 用户 #' + owner.userId + '） · 绑定时间 ' + fmtDate(owner.boundAt) + ' · 来源 ' + escapeHtml(owner.boundBy || '-') + '。新留言会直接发到该账号的站内消息（账号页头未读提示 + 弹出通知）。</p>'
      : '<p class="panel-note"><b>尚未绑定站长账号。</b>站长在本站注册账号后，在下面填写其用户名点「绑定」即可；之后的新留言会直接进入该账号的站内消息（账号页头未读提示 + 弹出通知），同时仍保留邮件通知与后台信箱记录。</p>') +
    '<p class="panel-note">绑定规则：接收账号仅由站点管理员在下方手动绑定或解除。</p>' +
    '<form method="post" action="/forum/admin/mailbox/owner" class="form-card form-inline-wrap">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<div class="form-field"><label class="form-label" for="mb-owner">绑定为站长的账号（用户名）</label><input id="mb-owner" name="username" list="mb-owner-users" required maxlength="20" autocomplete="off" placeholder="输入用户名，或从右侧账号里选"></div>' +
    '<datalist id="mb-owner-users">' + accountOptions + '</datalist>' +
    '<div class="form-actions"><button class="btn btn-small btn-primary" type="submit">绑定 / 改绑</button></div>' +
    '</form>' +
    (owner
      ? '<div class="pm-tabs">' +
        '<form method="post" action="/forum/admin/mailbox/owner/test" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button class="btn btn-small btn-ghost" type="submit">发送一条站内消息测试</button></form>' +
        '<form method="post" action="/forum/admin/mailbox/owner/unbind" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button class="btn btn-small btn-ghost" type="submit">解除绑定</button></form>' +
        '</div>'
      : '') +
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>编号</th><th>用户名</th><th>显示昵称</th><th>角色</th><th>QQ 登记</th><th>注册时间</th></tr></thead><tbody>' + accountRows + '</tbody></table></div>' +
    '</div>';
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>站长留言后台</span>',
      eyebrow: 'ADMIN · 联系站长与发信',
      title: '联系站长与邮件',
      lead: '查看访客来信、邮件回复、主动发送邮件与测试邮件服务。所有邮件都会留下 .eml 审计副本。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap">\n' + flashHtml(ctx) +
    '<div class="panel"><h2>邮件服务状态 ' + smtpBadge + '</h2>' +
    '<div class="table-wrap"><table class="data-table"><tbody>' +
    '<tr><th>SMTP 主机 / 端口</th><td>' + escapeHtml(st.host || '未配置') + ' : ' + escapeHtml(String(st.port || '')) + '（' + (st.secure ? 'SSL/TLS' : (st.starttls ? 'STARTTLS' : '明文')) + '）</td></tr>' +
    '<tr><th>发件人</th><td>' + escapeHtml(st.from || '未配置') + '</td></tr>' +
    '<tr><th>站长收件邮箱</th><td>' + escapeHtml(d.masterEmail || '未配置') + '</td></tr>' +
    '<tr><th>队列统计</th><td>已发送 <b>' + (counts.sent || 0) + '</b> · 排队 <b>' + (counts.queued || 0) + '</b> · 等待 SMTP <b>' + (counts.waiting_smtp || 0) + '</b> · 失败 <b>' + (counts.failed || 0) + '</b></td></tr>' +
    '<tr><th>配置文件</th><td><code>' + escapeHtml(st.configFile || '') + '</code>' + (st.parseError ? ' <span class="badge badge-danger">解析错误：' + escapeHtml(st.parseError) + '</span>' : '') + '</td></tr>' +
    '</tbody></table></div>' +
    (d.smtpConfigured ? '' : '<p class="panel-note"><b>邮件服务尚未配置：</b>访客留言已保存在站长留言后台，通知邮件会在队列中以“等待 SMTP”状态保留。在服务器的 <code>data/mail-config.json</code> 中填写 SMTP 主机、账号、授权码和发件人后，重启服务并点击“重试队列”即可补发。</p>') +
    '<div class="pm-tabs">' +
    '<form method="post" action="/forum/admin/mailbox/retry" class="inline-form"><input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '"><button class="btn btn-small btn-primary" type="submit">重试队列</button></form>' +
    '</div>' +
    '<form method="post" action="/forum/admin/mailbox/test" class="form-card form-inline-wrap">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<div class="form-field form-field-wide"><label class="form-label" for="mb-test">发送测试邮件到</label><input id="mb-test" name="to" type="email" required placeholder="you@example.com"></div>' +
    '<div class="form-actions"><button class="btn btn-small btn-ghost" type="submit">发送测试邮件</button></div>' +
    '</form></div>' +
    ownerBlock +
    '<div class="panel"><h2>最新邮件记录</h2>' + recent + '</div>' +

    '<div class="panel"><h2>主动发送邮件</h2>' +
    '<form method="post" action="/forum/admin/mailbox/send" class="form-card">' +
    '<input type="hidden" name="_csrf" value="' + escapeHtml(ctx.csrf) + '">' +
    '<label class="form-label" for="mb-to">收件人邮箱</label><input id="mb-to" name="to" type="email" required placeholder="user@example.com">' +
    '<label class="form-label" for="mb-subject">主题</label><input id="mb-subject" name="subject" type="text" required maxlength="120">' +
    '<label class="form-label" for="mb-body">正文</label><textarea id="mb-body" name="body" rows="5" required maxlength="5000"></textarea>' +
    '<div class="form-actions"><button class="btn btn-primary" type="submit">发送邮件</button></div>' +
    '</form></div>' +

    '<div class="panel"><h2>留言列表 <span class="muted small">（共 ' + d.items.length + ' 封 · 未读 ' + (ctx.mailboxNew || 0) + ' 封）</span></h2>' +
    '<div class="table-wrap"><table class="data-table"><thead><tr><th>编号</th><th>留言人</th><th>主题</th><th>时间</th><th>状态</th></tr></thead><tbody>' + listRows + '</tbody></table></div></div>' +
    detail +
    '\n  </div>\n</section>';
  return layout(ctx, { title: '联系站长与邮件', canonical: '/forum/admin/mailbox', desc: '联系站长留言后台', noindex: true, body });
}

function nntpPage(ctx) {
  const groups = ctx.cfg.boards
    .map((b) => '<tr><td class="mono">' + escapeHtml(b.newsgroup) + '</td><td>' + escapeHtml(b.name) + '</td><td>' + escapeHtml(b.desc) + '</td></tr>')
    .join('');
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>news（NNTP）只读镜像</span>',
      eyebrow: 'NNTP · READ-ONLY MIRROR',
      title: 'news（NNTP）只读镜像',
      lead: '论坛内容通过标准 NNTP（news）协议对外提供<strong>只读</strong>访问：<strong>只允许浏览与搜索</strong>；news 协议下<strong>关闭注册</strong>、关闭认证、关闭发帖，任何注册或发帖请求都会被拒绝。',
      extra: userbar(ctx)
    }) +
    '\n<section class="section section-paper">\n  <div class="wrap forum-layout">\n    <div class="forum-main">\n' +
    '<div class="panel"><h2>连接参数</h2><div class="table-wrap"><table class="data-table"><tbody>' +
    '<tr><th>服务器</th><td><code>__SITE_HOST__</code></td></tr>' +
    '<tr><th>端口</th><td>标准 <code>119</code>（TCP · NNTP 明文）；备用 <code>80</code>（NNTP 明文，与 HTTP 同端口自动识别）或 <code>443</code>（NNTPS · TLS 加密，与 HTTPS 同端口自动识别）</td></tr>' +
    '<tr><th>认证 / 注册</th><td>关闭：<code>AUTHINFO</code> 一律返回 502，不提供注册入口</td></tr>' +
    '<tr><th>发帖</th><td>关闭：<code>POST</code>、<code>IHAVE</code>、<code>CHECK</code>、<code>TAKETHIS</code> 一律拒绝</td></tr>' +
    '<tr><th>允许的能力</th><td>浏览与搜索：<code>GROUP</code> / <code>ARTICLE</code> / <code>HEAD</code> / <code>BODY</code> / <code>STAT</code> / <code>OVER</code> / <code>HDR</code> / <code>XPAT</code> / <code>LIST</code> / <code>LISTGROUP</code> / <code>NEWNEWS</code></td></tr>' +
    '<tr><th>客户端</th><td>Thunderbird、Outlook 新闻阅读器、任何 NNTP 客户端均可</td></tr>' +
    '</tbody></table></div></div>' +
    '<div class="panel"><h2>新闻组与板块对照</h2><div class="table-wrap"><table class="data-table"><thead><tr><th>新闻组</th><th>板块</th><th>说明</th></tr></thead><tbody>' + groups + '</tbody></table></div></div>' +
    '<div class="panel"><h2>客户端设置（以 Thunderbird 为例）</h2><ol class="steps">' +
    '<li>菜单「文件 → 新建 → 其他账号」，选择「新闻组账号」，服务器地址填 <code>__SITE_HOST__</code>，端口填 <code>119</code>；如果连不上 119，改填 <code>80</code>（不启用安全连接）或 <code>443</code>（启用 SSL/TLS）。</li>' +
    '<li>不勾选「总是要求输入密码 / 使用安全连接」，因为服务器关闭了认证。</li>' +
    '<li>完成订阅后，可在新闻组列表中看到上表 7 个新闻组，选择任意一个即可浏览主题与回复。</li>' +
    '<li>查找某篇文章：用新闻组客户端的搜索功能，或在下方的命令行示例中使用 <code>XPAT</code>。</li>' +
    '</ol></div>' +
    '<div class="panel"><h2>命令行快速体验</h2><pre class="code-block"># 连接 news 服务（Windows 可用 telnet / PuTTY，Linux / macOS 用 nc）\ntelnet __SITE_HOST__ 119\n# 若 119 不可达（部分云服务器安全组未放行 119）：改用备用端口 80 或 443（NNTPS）\n#   nc __SITE_HOST__ 80\n#   openssl s_client -connect __SITE_HOST__:443 -quiet\n\n# 服务器会先返回 200 欢迎语，然后依次输入：\nLIST ACTIVE\nGROUP zpascal.announce\nOVER 1-20\nXPAT subject * pascal\nAUTHINFO USER test\nAUTHINFO PASS test\nPOST\nQUIT</pre>' +
    '<p class="panel-note"><code>AUTHINFO</code> 会收到 <code>502</code>（注册与认证已关闭）；<code>POST</code> 会收到 <code>440</code>（只读服务器，禁止发帖）。需要发帖请回到网页版 <a class="text-link" href="/forum/login">登录</a> 后操作。</p></div>' +
    '\n    </div>\n    <aside class="forum-side">\n' + qqCard(ctx) + inviteCard(ctx) + '\n    </aside>\n  </div>\n</section>';
  return layout(ctx, { title: 'news（NNTP）只读镜像', canonical: '/forum/nntp', desc: 'Z-Studio 社区论坛的 news（NNTP）只读镜像：只允许浏览与搜索，注册与发帖均已关闭。', body });
}

function errorPage(ctx, d) {
  const body =
    hero({
      breadcrumb: '<a href="/index.html">首页</a><i>/</i><a href="/forum/">社区论坛</a><i>/</i><span>' + escapeHtml(d.title || '出错了') + '</span>',
      eyebrow: 'ERROR ' + (d.code || 400),
      title: d.title || '出错了',
      lead: escapeHtml(d.message || ''),
      extra: '<div class="hero-actions"><a class="btn btn-primary" href="/forum/">返回论坛首页</a><a class="btn btn-ghost" href="/forum/search">搜索帖子</a></div>'
    }) + '\n<section class="section section-paper"><div class="wrap"></div></section>';
  return layout(ctx, { title: d.title || '出错了', canonical: '/forum/', desc: d.title || '出错了', noindex: true, body });
}

/** RSS 2.0（论坛主题动态） */
function rssFeed(ctx, threads) {
  const site = ctx.cfg.site;
  const items = threads
    .map((t) => {
      const link = site.url + '/forum/t/' + t.id;
      const first = t.posts[0];
      return (
        '<item>' +
        '<title>' + escapeXml(t.title) + '</title>' +
        '<link>' + escapeXml(link) + '</link>' +
        '<guid isPermaLink="true">' + escapeXml(link) + '</guid>' +
        '<pubDate>' + new Date(t.createdAt).toUTCString() + '</pubDate>' +
        '<description>' + escapeXml(plainSummary(first.body, 300)) + '</description>' +
        '</item>'
      );
    })
    .join('\n');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0"><channel>' +
    '<title>' + escapeXml(site.forumTitle) + '</title>' +
    '<link>' + escapeXml(site.url + '/forum/') + '</link>' +
    '<description>' + escapeXml(site.forumDesc) + '</description>' +
    '<language>zh-CN</language>' +
    '<lastBuildDate>' + new Date().toUTCString() + '</lastBuildDate>' +
    items +
    '</channel></rss>\n'
  );
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

module.exports = {
  fmtDate,
  layout,
  homePage,
  boardPage,
  threadPage,
  newThreadPage,
  searchPage,
  loginPage,
  registerPage,
  mePage,
  forgotPage,
  resetPage,
  messagesPage,
  messageNewPage,
  messagePage,
  adminInvitesPage,
  adminMailboxPage,
  nntpPage,
  errorPage,
  rssFeed,
  userPage,
  radarSvg,
  identityBadge,
  identityBadgeMini,
  socialBadgeList
};
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var state = {
    csrf: '',
    expiresAt: null,
    view: 'overview',
    contentTab: 'page',
    contentData: null,
    contentEditId: '',
    forum: { board: '', q: '', page: 1 },
    gallery: { q: '', repo: '', domain: '', show: 'visible', page: 1 },
    boards: null,
    openThreadId: 0,
    inviteLast: [],
    contact: { page: 1 }
  };

  var VIEW_META = {
    overview: ['运营概览', '站点运行状态与核心数据'],
    publish: ['发布中心', '发布文章、社区动态与图库图片'],
    analytics: ['流量与数据', '匿名访问统计、引擎状态与内容规模'],
    content: ['全站内容', '页面覆盖、能力目录、行业方案与项目条目'],
    forum: ['论坛与文章', '发布、编辑、置顶、锁定与删帖'],
    gallery: ['图库管理', '搜索、上传、隐藏与恢复站点图片'],
    live: ['动态流维护', '首页动态流与社区消息流'],
    invites: ['邀请码', '生成、复制与吊销论坛注册邀请码'],
    users: ['用户管理', '创建用户、重置密码、封禁/解封、清空邮箱与删除用户'],
    contact: ['联系站长', '站长自己绑定社区接收账号 + 永久留言历史（只增不删）'],
    settings: ['安全与审计', '修改管理口令与查看操作审计']
  };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmtTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return esc(String(iso).slice(0, 16));
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function mediaUrl(src) {
    var s = String(src || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || s.charAt(0) === '/') return s;
    return '/' + s.replace(/^\.\//, '');
  }

  function toast(msg, type) {
    var wrap = $('#toastWrap');
    var el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : type === 'warn' ? ' warn' : '');
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3600);
  }

  async function api(path, opts) {
    opts = opts || {};
    var method = opts.method || 'GET';
    var headers = {};
    var body;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    if (method !== 'GET' && state.csrf) headers['X-Admin-CSRF'] = state.csrf;
    var res;
    try {
      res = await fetch('/admin/api' + path, { method: method, headers: headers, body: body, credentials: 'same-origin' });
    } catch (e) {
      throw new Error('网络请求失败，请检查网络连接');
    }
    var text = await res.text();
    var data = {};
    try { data = text ? JSON.parse(text) : {}; } catch (e) { throw new Error('服务器返回异常（HTTP ' + res.status + '）'); }
    if (res.status === 401 && !opts.allow401) {
      showLogin();
      throw new Error('会话已过期，请重新登录');
    }
    if (!res.ok || data.ok === false) throw new Error(data.error || ('操作失败（HTTP ' + res.status + '）'));
    return data;
  }

  function setLoading(btn, loading, loadingText) {
    if (!btn) return;
    if (loading) {
      btn.dataset.oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = loadingText || '处理中…';
    } else {
      btn.disabled = false;
      if (btn.dataset.oldText) btn.textContent = btn.dataset.oldText;
    }
  }

  function fileToImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('请选择图片文件'));
      if (file.size > 4 * 1024 * 1024) return reject(new Error('图片不能超过 4MB'));
      if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) return reject(new Error('仅支持 png / jpg / webp / gif 图片'));
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result || '');
        var idx = s.indexOf(',');
        if (idx < 0) return reject(new Error('读取图片失败'));
        resolve({ dataUrl: s, base64: s.slice(idx + 1) });
      };
      r.onerror = function () { reject(new Error('读取图片失败')); };
      r.readAsDataURL(file);
    });
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制：' + text); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制：' + text); } catch (e) { toast('复制失败，请手动选择', 'error'); }
    document.body.removeChild(ta);
  }

  function openModal(html) {
    $('#modalRoot').innerHTML = '<div class="modal-backdrop" id="modalBackdrop"><div class="modal" role="dialog" aria-modal="true">' + html + '</div></div>';
    var bd = $('#modalBackdrop');
    bd.addEventListener('click', function (e) { if (e.target === bd) closeModal(); });
    $$('[data-close-modal]', bd).forEach(function (b) { b.addEventListener('click', closeModal); });
  }
  function closeModal() { $('#modalRoot').innerHTML = ''; }

  /* ---------------- auth ---------------- */
  function showLogin() {
    $('#appView').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
    closeModal();
    setTimeout(function () { var i = $('#loginCode'); if (i) i.focus(); }, 30);
  }

  function showApp() {
    $('#loginView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
  }

  async function onLoginSubmit(e) {
    e.preventDefault();
    var btn = $('#loginBtn');
    var errEl = $('#loginError');
    errEl.classList.add('hidden');
    var code = $('#loginCode').value.trim();
    if (!code) { errEl.textContent = '请输入管理口令'; errEl.classList.remove('hidden'); return; }
    setLoading(btn, true, '验证中…');
    try {
      var data = await api('/login', { method: 'POST', body: { code: code }, allow401: true });
      state.csrf = data.csrf;
      state.expiresAt = data.expiresAt;
      $('#loginCode').value = '';
      showApp();
      var init = (location.hash || '').replace(/^#\/?/, '') || 'overview';
      navigate(VIEW_META[init] ? init : 'overview', false);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    } finally {
      setLoading(btn, false);
    }
  }

  async function logout() {
    try { await api('/logout', { method: 'POST' }); } catch (e) { /* ignore */ }
    state.csrf = '';
    state.expiresAt = null;
    showLogin();
  }

  async function boot() {
    try {
      var d = await api('/session', { allow401: true });
      if (d.authenticated) {
        state.csrf = d.csrf;
        state.expiresAt = d.expiresAt;
        showApp();
        var init = (location.hash || '').replace(/^#\/?/, '') || 'overview';
        navigate(VIEW_META[init] ? init : 'overview', false);
        return;
      }
    } catch (e) { /* show login */ }
    showLogin();
  }

  /* ---------------- shell ---------------- */
  function closeSidebar() {
    $('#sidebar').classList.remove('open');
    $('#sidebarBackdrop').classList.remove('show');
  }

  function updateChrome(view) {
    var meta = VIEW_META[view] || VIEW_META.overview;
    $('#viewTitle').textContent = meta[0];
    $('#viewSub').textContent = meta[1];
    $$('#mainNav .nav-item').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    var st = $('#topStatus');
    st.textContent = state.expiresAt ? ('会话有效至 ' + fmtTime(state.expiresAt).slice(5)) : '';
  }

  async function navigate(view, updateHash) {
    if (!VIEW_META[view]) view = 'overview';
    state.view = view;
    updateChrome(view);
    closeSidebar();
    if (updateHash !== false) {
      var target = '#' + view;
      if (location.hash !== target) history.replaceState(null, '', target);
    }
    var root = $('#viewRoot');
    root.innerHTML = '<div class="card"><div class="empty">正在加载…</div></div>';
    try {
      await VIEWS[view]();
    } catch (err) {
      root.innerHTML = '<div class="card"><div class="empty"><p>加载失败：' + esc(err.message) + '</p><button class="btn btn-ghost" id="retryViewBtn" type="button">重新加载</button></div></div>';
      var rb = $('#retryViewBtn');
      if (rb) rb.addEventListener('click', function () { navigate(view, false); });
      if (!/会话已过期/.test(err.message)) toast(err.message, 'error');
    }
  }

  function emptyRow(text) { return '<div class="empty">' + esc(text) + '</div>'; }

  /* ---------------- overview ---------------- */
  async function renderOverview() {
    var d = await api('/overview');
    var t = d.traffic || {};
    var today = t.today || {};
    var d7 = t.totals7d || {};
    var s = d.stats || {};
    var c = d.content || {};
    var eng = d.engine || {};
    var hour = new Date().getHours();
    var greet = hour < 6 ? '夜深了' : hour < 12 ? '上午好' : hour < 18 ? '下午好' : '晚上好';
    var threads = d.latestThreads || [];
    var audits = d.recentAudit || [];

    var statCards = [
      ['今日页面浏览', today.pv || 0, '今日访客 ' + (today.uv || 0) + ' · 论坛 PV ' + (today.forumPv || 0), 'teal'],
      ['今日访客', today.uv || 0, '站点 PV ' + (today.sitePv || 0), 'blue'],
      ['近 7 日浏览', d7.pv || 0, '近 7 日访客 ' + (d7.uv || 0), ''],
      ['站点项目', c.projects || 0, '更新条目 ' + (c.updates || 0), ''],
      ['社区动态', c.community || 0, '全站动态流 ' + (c.liveItems || 0), 'amber'],
      ['论坛主题', s.threads || 0, '回复总数 ' + (s.posts || 0), ''],
      ['论坛用户', s.users || 0, '活跃邀请码 ' + (s.invitesActive || 0), 'teal'],
      ['图库总量', c.galleryTotal || 0, '动态入库 ' + (c.galleryOverrides || 0) + ' · 隐藏 ' + (c.galleryRemoved || 0), 'blue']
    ].map(function (x) {
      return '<div class="stat ' + x[3] + '"><div class="label">' + esc(x[0]) + '</div><div class="value">' + esc(x[1]) + '</div><div class="delta">' + esc(x[2]) + '</div></div>';
    }).join('');

    var threadHtml = threads.length ? threads.map(function (x) {
      return '<div class="list-item"><div class="list-main"><div class="list-title">' +
        (x.pinned ? '<span class="pill pill-amber">置顶</span> ' : '') +
        (x.locked ? '<span class="pill">锁定</span> ' : '') +
        esc(x.title) + '</div><div class="list-sub">#' + x.id + ' · ' + esc(x.author) + ' · ' + esc(fmtTime(x.updatedAt)) + ' · ' + x.posts + ' 帖</div></div>' +
        '<button class="btn btn-xs btn-ghost" type="button" data-thread-manage="' + x.id + '">管理</button></div>';
    }).join('') : emptyRow('暂无主题');

    var auditHtml = audits.length ? audits.map(function (a) {
      return '<div class="audit-item"><span class="audit-time">' + esc(fmtTime(a.t)) + '</span><span class="audit-action">' + esc(a.action) + '</span><span class="audit-summary">' + esc(a.summary) + '</span></div>';
    }).join('') : emptyRow('暂无审计记录');

    var engineCards = eng.online
      ? '<div class="engine-grid">' +
        '<div class="engine-cell">引擎版本<b>' + esc(eng.version || '—') + '</b></div>' +
        '<div class="engine-cell">能力目录<b>' + esc(eng.catalog_items || 0) + '</b></div>' +
        '<div class="engine-cell">图库索引<b>' + esc(eng.gallery_items || 0) + '</b></div>' +
        '<div class="engine-cell">用户画像<b>' + esc(eng.personas || 0) + '</b></div></div>'
      : '<div class="pill pill-red">Z 系引擎当前离线或被计划任务重启中</div>';

    $('#viewRoot').innerHTML =
      '<section class="hero"><div class="hero-row"><div><h2>' + greet + '，运营者</h2><p>这是 __SITE_HOST__ 的统一运营控制台：文章、论坛、全站内容、图库、社区动态、邀请码与用户管理都在这里完成，所有操作与 zops 命令行走同一份数据。</p>' +
      '<div class="hero-actions">' +
      '<button class="btn btn-sm" data-go="publish" type="button">✎ 发布文章 / 动态</button>' +
      '<button class="btn btn-sm" data-go="forum" type="button">☰ 管理论坛</button>' +
      '<button class="btn btn-sm" data-go="gallery" type="button">▧ 管理图库</button>' +
      '<button class="btn btn-sm" data-go="invites" type="button">✦ 发邀请码</button>' +
      '</div></div><div class="hero-status">' +
      '<span class="pill">论坛运行中</span>' +
      '<span class="pill">' + (eng.online ? '引擎在线' : '引擎离线') + '</span>' +
      '<span class="pill">' + esc(fmtTime(d.time)) + '</span>' +
      '</div></div></section>' +
      '<div class="stat-grid">' + statCards + '</div>' +
      '<div class="grid-2" style="margin-top:18px">' +
      '<div class="card"><div class="card-head"><div><h2>最近主题</h2><p>论坛最新发布与回复</p></div><button class="btn btn-xs btn-ghost" data-go="forum" type="button">全部主题</button></div>' + threadHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h2>快捷操作</h2><p>常见运营动作直达</p></div></div>' +
      '<div class="quick-grid">' +
      '<button class="quick-btn" data-go="publish" type="button">发布文章<small>写入论坛与公告</small></button>' +
      '<button class="quick-btn" data-go="publish" type="button">发社区动态<small>社区页与首页流</small></button>' +
      '<button class="quick-btn" data-go="content" type="button">改全站内容<small>页面/目录/方案/项目</small></button>' +
      '<button class="quick-btn" data-go="gallery" type="button">上传图片<small>进入推荐图库</small></button>' +
      '<button class="quick-btn" data-go="invites" type="button">生成邀请码<small>论坛注册凭证</small></button>' +
      '<button class="quick-btn" data-go="users" type="button">用户管理<small>角色与重置密码</small></button>' +
      '<button class="quick-btn" data-go="analytics" type="button">流量数据<small>PV / UV / 来源</small></button>' +
      '<button class="quick-btn" data-go="settings" type="button">安全审计<small>口令与操作日志</small></button>' +
      '</div>' +
      '<div class="divider"></div><div class="card-head" style="margin-bottom:8px"><div><h3 style="font-size:13.5px">Z 系推荐引擎</h3></div></div>' + engineCards +
      '<div class="divider"></div><div class="small muted">动态内容：页面覆盖 ' + (c.pageOverrides || 0) + ' · 目录覆盖 ' + (c.catalogOverrides || 0) + ' · 方案覆盖 ' + (c.solutionOverrides || 0) + ' · 项目覆盖 ' + (c.projectOverrides || 0) + '</div>' +
      '</div></div>' +
      '<div class="card" style="margin-top:18px"><div class="card-head"><div><h2>最近操作审计</h2><p>后台所有写操作都会留痕</p></div><button class="btn btn-xs btn-ghost" data-go="settings" type="button">完整日志</button></div>' + auditHtml + '</div>';

    $$('#viewRoot [data-go]').forEach(function (b) { b.addEventListener('click', function () { navigate(b.dataset.go); }); });
    $$('#viewRoot [data-thread-manage]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.openThreadId = parseInt(b.dataset.threadManage, 10) || 0;
        navigate('forum');
      });
    });
  }

  /* ---------------- publish ---------------- */
  async function loadBoards() {
    if (state.boards) return state.boards;
    var d = await api('/forum?perPage=5');
    state.boards = d.boards || [];
    return state.boards;
  }

  async function renderPublish() {
    var boards = await loadBoards();
    var boardOpts = boards.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + (b.adminOnly ? '（仅管理员）' : '') + '</option>'; }).join('');

    $('#viewRoot').innerHTML =
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>发布文章 / 论坛主题</h2><p>写入社区论坛，同时进入 NNTP 只读镜像</p></div><span class="pill pill-teal">文章</span></div>' +
      '<form id="articleForm">' +
      '<div class="form-row"><label class="field"><span>发布板块</span><select name="board" required>' + boardOpts + '</select></label><label class="field"><span>文章标题</span><input name="title" type="text" maxlength="80" minlength="4" placeholder="4–80 个字符" required></label></div>' +
      '<label class="field"><span>正文（支持 Markdown）</span><textarea name="body" rows="11" placeholder="写下文章正文…" required></textarea></label>' +
      '<div class="check-row"><label><input type="checkbox" name="pinned"> 发布后置顶</label><label><input type="checkbox" name="locked"> 发布后锁定（禁止回复）</label></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">发布文章</button><button class="btn btn-ghost" type="reset">清空</button></div>' +
      '</form></div>' +
      '<div class="card"><div class="card-head"><div><h2>发布动态 / 社区消息</h2><p>写入首页动态流、社区页与 30 秒自动刷新流</p></div><span class="pill pill-blue">动态</span></div>' +
      '<form id="pushForm">' +
      '<div class="form-row"><label class="field"><span>类型</span><select name="type"><option value="community">社区动态（进入社区流）</option><option value="message">普通动态</option><option value="project">项目动态</option><option value="update">更新动态</option></select></label><label class="field"><span>作者</span><input name="author" type="text" value="Z-Studio" maxlength="40"></label></div>' +
      '<div class="form-row"><label class="field"><span>标题（中文）</span><input name="title" type="text" maxlength="160" placeholder="一句话标题"></label><label class="field"><span>标题（English）</span><input name="title_en" type="text" maxlength="160" placeholder="Optional English title"></label></div>' +
      '<label class="field"><span>正文（中文）</span><textarea name="text" rows="4" placeholder="动态内容、要点或更新说明…"></textarea></label>' +
      '<label class="field"><span>正文（English）</span><textarea name="text_en" rows="3" placeholder="Optional English text…"></textarea></label>' +
      '<div class="form-row"><label class="field"><span>标签</span><input name="tag" type="text" maxlength="40" placeholder="社区 / 项目 / 更新"></label><label class="field"><span>链接（可选）</span><input name="link" type="text" maxlength="300" placeholder="/projects.html 或 https://…"></label></div>' +
      '<div class="form-row"><label class="field"><span>关联仓库（可选）</span><input name="repo" type="text" maxlength="300" placeholder="https://github.com/…"></label><label class="field"><span>图片地址（可选）</span><input name="image" type="text" maxlength="400" placeholder="assets/… 或 https://…"></label></div>' +
      '<label class="field"><span>或上传图片（≤4MB，png / jpg / webp / gif）</span><input id="pushImageFile" type="file" accept="image/*"><div class="form-hint">选择了文件将优先使用上传图片</div></label>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">发布动态</button><button class="btn btn-ghost" type="reset">清空</button></div>' +
      '</form></div>' +
      '</div>' +
      '<div class="card"><div class="card-head"><div><h2>上传图片到图库</h2><p>上传后同时进入全站图库推荐池，由 Z 系推荐引擎按画像与筛选条件展示</p></div><span class="pill pill-teal">图库</span></div>' +
      '<form id="galleryUploadForm"><div class="grid-2-even">' +
      '<div><label class="field"><span>选择图片（≤4MB，png / jpg / webp / gif）</span><input id="galleryFile" type="file" accept="image/*"></label>' +
      '<label class="field"><span>或使用已有图片地址</span><input name="image" type="text" placeholder="assets/… 或 https://…"></label>' +
      '<div class="upload-zone" id="galleryPreview" style="display:none"><img alt="预览" style="max-width:100%;max-height:180px;border-radius:8px;display:block"></div></div>' +
      '<div><div class="form-row"><label class="field"><span>图片标题（中文）</span><input name="title" type="text" maxlength="200" placeholder="例如 Z-Studio 主界面"></label><label class="field"><span>图片标题（English）</span><input name="title_en" type="text" maxlength="200" placeholder="Optional"></label></div>' +
      '<div class="form-row-3"><label class="field"><span>所属项目</span><input name="repo_name" type="text" maxlength="80" placeholder="Z-Studio"></label><label class="field"><span>领域</span><select name="domain"><option value="dev">dev 开发</option><option value="voice">voice 语音</option><option value="vision">vision 视觉</option><option value="industry">industry 工业</option><option value="media">media 媒体</option><option value="ai">ai 智能</option></select></label><label class="field"><span>能力标签</span><input name="cap" type="text" maxlength="80" placeholder="可选"></label></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">上传并入库</button></div></div></div>' +
      '</form></div>';

    // article form
    $('#articleForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      setLoading(btn, true, '发布中…');
      try {
        var r = await api('/forum', { method: 'POST', body: { action: 'thread.create', board: fd.get('board'), title: fd.get('title'), body: fd.get('body'), pinned: !!fd.get('pinned'), locked: !!fd.get('locked') } });
        toast('文章已发布：' + (r.thread && r.thread.title || ''));
        f.reset();
        state.openThreadId = r.thread ? r.thread.id : 0;
        navigate('forum');
      } catch (err) { toast(err.message, 'error'); }
      finally { setLoading(btn, false); }
    });

    // push form
    $('#pushForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      var payload = {
        type: fd.get('type') || 'community',
        author: fd.get('author') || 'Z-Studio',
        title: fd.get('title'), title_en: fd.get('title_en'),
        text: fd.get('text'), text_en: fd.get('text_en'),
        tag: fd.get('tag'), link: fd.get('link'), repo: fd.get('repo'),
        image: fd.get('image')
      };
      if (!payload.title && !payload.text && !payload.text_en && !payload.image) { toast('请填写标题、正文或图片', 'warn'); return; }
      setLoading(btn, true, '发布中…');
      try {
        var file = $('#pushImageFile').files && $('#pushImageFile').files[0];
        if (file) {
          var img = await fileToImage(file);
          payload.image_base64 = img.base64;
          delete payload.image;
        }
        await api('/push', { method: 'POST', body: payload });
        toast('动态已发布');
        f.reset();
      } catch (err) { toast(err.message, 'error'); }
      finally { setLoading(btn, false); }
    });

    // gallery upload form preview
    var gf = $('#galleryFile');
    gf.addEventListener('change', async function () {
      var file = gf.files && gf.files[0];
      var box = $('#galleryPreview');
      if (!file) { box.style.display = 'none'; return; }
      try {
        var img = await fileToImage(file);
        var el = box.querySelector('img');
        el.src = img.dataUrl;
        box.style.display = 'block';
      } catch (err) {
        toast(err.message, 'error');
        gf.value = '';
        box.style.display = 'none';
      }
    });
    $('#galleryUploadForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      var file = $('#galleryFile').files && $('#galleryFile').files[0];
      var imgUrl = String(fd.get('image') || '').trim();
      if (!file && !imgUrl) { toast('请选择图片文件或填写图片地址', 'warn'); return; }
      setLoading(btn, true, '上传中…');
      try {
        var payload = {
          type: 'image', gallery: true,
          title: fd.get('title') || 'Z-Studio screenshot',
          title_en: fd.get('title_en') || '',
          image_title: fd.get('title') || 'Z-Studio screenshot',
          image_title_en: fd.get('title_en') || '',
          repo_name: fd.get('repo_name') || 'Z-Studio',
          domain: fd.get('domain') || 'dev',
          cap: fd.get('cap') || '',
          author: 'Z-Studio'
        };
        if (file) {
          var img = await fileToImage(file);
          payload.image_base64 = img.base64;
        } else {
          payload.image = imgUrl;
        }
        await api('/push', { method: 'POST', body: payload });
        toast('图片已上传并进入图库推荐池');
        state.gallery.page = 1;
        navigate('gallery');
      } catch (err) { toast(err.message, 'error'); }
      finally { setLoading(btn, false); }
    });
  }

  /* ---------------- content ---------------- */
  async function renderContent() {
    var data = await api('/content');
    state.contentData = data;
    var c = data.content;
    var tabs = [
      ['page', '页面覆盖', c.pageOverrides.length],
      ['catalog', '能力目录', data.effective.catalog.length],
      ['solution', '行业方案', data.effective.solutions.length],
      ['project', '项目条目', data.effective.projects.length]
    ];
    if (!tabs.some(function (t) { return t[0] === state.contentTab; })) state.contentTab = 'page';
    $('#viewRoot').innerHTML =
      '<div class="card" style="margin-bottom:18px"><div class="card-head" style="margin-bottom:10px"><div><h2>全站动态内容</h2><p>无需重建静态页；保存后立即写入 /api/site/content.json，全站前端实时生效。基础数量：能力 ' + data.baseCounts.catalog + ' · 方案 ' + data.baseCounts.solutions + ' · 项目 ' + data.baseCounts.projects + '</p></div><span class="pill">最近更新 ' + esc(fmtTime(data.updatedAt)) + '</span></div>' +
      '<div class="tabs" id="contentTabs">' + tabs.map(function (t) {
        return '<button class="tab-btn' + (state.contentTab === t[0] ? ' active' : '') + '" type="button" data-tab="' + t[0] + '">' + esc(t[1]) + ' <span class="muted">' + t[2] + '</span></button>';
      }).join('') + '</div></div>' +
      '<div id="contentTabBody"></div>';
    $$('#contentTabs .tab-btn').forEach(function (b) {
      b.addEventListener('click', function () { state.contentTab = b.dataset.tab; state.contentEditId = ''; renderContent(); });
    });
    renderContentTabBody();
  }

  function fieldHtml(label, name, value, opts) {
    opts = opts || {};
    var val = value == null ? '' : String(value);
    if (opts.type === 'textarea') {
      return '<label class="field"><span>' + esc(label) + '</span><textarea name="' + esc(name) + '" rows="' + (opts.rows || 3) + '" placeholder="' + esc(opts.placeholder || '') + '">' + esc(val) + '</textarea></label>';
    }
    return '<label class="field"><span>' + esc(label) + '</span><input name="' + esc(name) + '" type="' + (opts.type || 'text') + '" value="' + esc(val) + '" placeholder="' + esc(opts.placeholder || '') + '"></label>';
  }

  function splitLines(v) { return String(v || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean); }
  function listText(list, lang) {
    if (!Array.isArray(list)) return '';
    return list.map(function (x) {
      if (x == null) return '';
      if (typeof x === 'string') return lang === 'zh' ? x : '';
      return lang === 'zh' ? (x.text || x.zh || '') : (x.text_en || x.en || '');
    }).filter(Boolean).join('\n');
  }
  function cleanItem(item) {
    var out = {};
    Object.keys(item).forEach(function (k) { if (k.charAt(0) !== '_') out[k] = item[k]; });
    return out;
  }
  function parseAdv(text) {
    var s = String(text || '').trim();
    if (!s) return {};
    var v;
    try { v = JSON.parse(s); } catch (e) { throw new Error('高级 JSON 格式错误：' + e.message); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('高级 JSON 必须是对象');
    return v;
  }
  function setFormValues(form, obj) {
    Object.keys(obj || {}).forEach(function (k) {
      var el = form.elements[k];
      if (!el) return;
      if (el.type === 'checkbox') el.checked = !!obj[k];
      else if (el.tagName === 'SELECT' || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') el.value = obj[k] == null ? '' : String(obj[k]);
    });
  }
  function formValues(form, names) {
    var out = {};
    names.forEach(function (n) {
      var el = form.elements[n];
      if (!el) return;
      out[n] = el.type === 'checkbox' ? !!el.checked : el.value;
    });
    return out;
  }

  function renderContentTabBody() {
    var data = state.contentData;
    var c = data.content;
    var tab = state.contentTab;
    var body = $('#contentTabBody');
    var list = [];
    if (tab === 'page') list = c.pageOverrides;
    else if (tab === 'catalog') list = data.effective.catalog;
    else if (tab === 'solution') list = data.effective.solutions;
    else list = data.effective.projects;

    var listRows = list.length ? list.map(function (item) {
      var id = item.id || '';
      if (tab === 'page') {
        return '<div class="item-row"><div class="info"><div class="name">' + esc(item.page) + ' <span class="pill">' + esc(item.mode) + '</span></div><div class="meta">选择器：' + esc(item.selector) + (item.note ? ' · ' + esc(item.note) : '') + '</div><div class="meta">中文：' + esc(String(item.zh || '').replace(/\s+/g, ' ').slice(0, 70)) + '</div></div><div class="row-actions"><button class="btn btn-xs btn-ghost" type="button" data-edit="' + esc(id) + '">编辑</button><button class="btn btn-xs btn-danger" type="button" data-remove="' + esc(id) + '">删除</button></div></div>';
      }
      var title = item.title || item.product || item.name || item.id;
      var sub = [item.category_name || item.category || '', item.status || '', item.domain || ''].filter(Boolean).join(' · ');
      var srcBadge = item._source === 'override' ? '<span class="pill pill-teal">已覆盖</span>' : '<span class="pill pill-blue">基础</span>';
      return '<div class="item-row"><div class="info"><div class="name">' + srcBadge + ' ' + esc(title) + '</div><div class="meta">' + esc(item.id || item.slug || '') + (sub ? ' · ' + esc(sub) : '') + '</div></div><div class="row-actions"><button class="btn btn-xs btn-ghost" type="button" data-edit="' + esc(id) + '">编辑</button><button class="btn btn-xs btn-danger" type="button" data-remove="' + esc(id) + '">移除</button></div></div>';
    }).join('') : emptyRow('暂无条目');

    var formHtml = '';
    if (tab === 'page') {
      formHtml = '<form id="contentForm"><input type="hidden" name="id">' +
        '<div class="form-row">' + fieldHtml('页面路径', 'page', '', { placeholder: '/index.html、/about.html' }) + fieldHtml('CSS 选择器', 'selector', '', { placeholder: '.hero h1' }) + '</div>' +
        '<div class="form-row"><label class="field"><span>修改方式</span><select name="mode"><option value="text">text 替换文本</option><option value="html">html 替换 HTML</option><option value="attr">attr 修改属性</option><option value="append">append 追加内容</option><option value="prepend">prepend 前置内容</option><option value="hide">hide 隐藏元素</option><option value="css">css 注入样式</option></select></label>' + fieldHtml('属性名（attr 模式）', 'attr', '', { placeholder: '例如 href' }) + '</div>' +
        fieldHtml('中文内容', 'zh', '', { type: 'textarea', rows: 3 }) + fieldHtml('English 内容', 'en', '', { type: 'textarea', rows: 3 }) + fieldHtml('备注', 'note', '', { placeholder: '例如：首页主标题改版' }) +
        '<div class="form-actions"><button class="btn btn-primary" type="submit">保存页面覆盖</button><button class="btn btn-ghost" type="button" id="contentResetBtn">清空表单</button></div></form>';
    } else if (tab === 'catalog') {
      formHtml = '<form id="contentForm"><input type="hidden" name="id">' +
        '<div class="form-row">' + fieldHtml('ID（可选）', 'id', '', { placeholder: 'zstudio-desktop' }) + fieldHtml('Slug', 'slug', '', { placeholder: 'zstudio-desktop' }) + '</div>' +
        '<div class="form-row">' + fieldHtml('中文标题', 'title', '') + fieldHtml('English 标题', 'title_en', '') + '</div>' +
        '<div class="form-row">' + fieldHtml('中文副标题', 'subtitle', '') + fieldHtml('English 副标题', 'subtitle_en', '') + '</div>' +
        fieldHtml('中文摘要', 'summary', '', { type: 'textarea', rows: 3 }) + fieldHtml('English 摘要', 'summary_en', '', { type: 'textarea', rows: 3 }) +
        '<div class="form-row">' + fieldHtml('分类 ID', 'category', '', { placeholder: 'dev' }) + fieldHtml('分类名', 'category_name', '', { placeholder: '开发与桌面' }) + '</div>' +
        '<div class="form-row">' + fieldHtml('领域 domain', 'domain', '') + fieldHtml('类型', 'type', '') + '</div>' +
        '<div class="form-row">' + fieldHtml('状态', 'status', '') + fieldHtml('仓库链接', 'repo', '', { placeholder: 'https://github.com/…' }) + '</div>' +
        '<div class="form-row">' + fieldHtml('截图路径', 'image', '', { placeholder: 'assets/shots/…' }) + fieldHtml('详情页路径', 'detail_path', '', { placeholder: 'capability/xxx.html' }) + '</div>' +
        '<label class="field"><span>高级字段 JSON（scenarios / highlights / deliverables / keywords / featured / order 等，与表单字段合并）</span><textarea name="advanced" rows="5" class="mono">{}</textarea></label>' +
        '<div class="form-actions"><button class="btn btn-primary" type="submit">保存能力条目</button><button class="btn btn-ghost" type="button" id="contentResetBtn">清空表单</button></div></form>';
    } else if (tab === 'solution') {
      formHtml = '<form id="contentForm"><input type="hidden" name="id">' +
        '<div class="form-row">' + fieldHtml('方案 ID', 'id', '', { placeholder: 'industrial-vision' }) + fieldHtml('编号 index', 'index', '', { placeholder: '01' }) + '</div>' +
        '<div class="form-row">' + fieldHtml('中文标题', 'title', '') + fieldHtml('English 标题', 'title_en', '') + '</div>' +
        '<div class="form-row">' + fieldHtml('中文标语', 'tagline', '') + fieldHtml('English 标语', 'tagline_en', '') + '</div>' +
        fieldHtml('中文描述', 'description', '', { type: 'textarea', rows: 3 }) + fieldHtml('English 描述', 'description_en', '', { type: 'textarea', rows: 3 }) +
        '<div class="form-row">' + fieldHtml('技术栈（逗号分隔）', 'stack', '', { placeholder: 'vision-gauge, spc-control' }) + fieldHtml('备注', 'note', '') + '</div>' +
        '<div class="form-row"><label class="field"><span>成果（中文，每行一条）</span><textarea name="outcomes" rows="3"></textarea></label><label class="field"><span>成果（English，每行一条）</span><textarea name="outcomes_en" rows="3"></textarea></label></div>' +
        '<div class="form-row"><label class="field"><span>交付物（中文，每行一条）</span><textarea name="deliverables" rows="3"></textarea></label><label class="field"><span>交付物（English，每行一条）</span><textarea name="deliverables_en" rows="3"></textarea></label></div>' +
        '<label class="field"><span>高级字段 JSON（steps 等，与表单字段合并）</span><textarea name="advanced" rows="4" class="mono">{}</textarea></label>' +
        '<div class="form-actions"><button class="btn btn-primary" type="submit">保存行业方案</button><button class="btn btn-ghost" type="button" id="contentResetBtn">清空表单</button></div></form>';
    } else {
      formHtml = '<form id="contentForm"><input type="hidden" name="id">' +
        '<div class="form-row">' + fieldHtml('项目 ID', 'id', '', { placeholder: 'zstudio-desktop' }) + fieldHtml('产品名 product', 'product', '') + '</div>' +
        '<div class="form-row">' + fieldHtml('中文标题', 'title', '') + fieldHtml('English 标题', 'title_en', '') + '</div>' +
        '<div class="form-row">' + fieldHtml('分类', 'category', '') + fieldHtml('仓库链接', 'repo', '', { placeholder: 'https://github.com/…' }) + '</div>' +
        fieldHtml('中文摘要', 'summary', '', { type: 'textarea', rows: 3 }) + fieldHtml('English 摘要', 'summary_en', '', { type: 'textarea', rows: 3 }) +
        '<div class="form-row">' + fieldHtml('仓库显示名', 'repoLabel', '') + fieldHtml('状态', 'status', '', { placeholder: 'active' }) + '</div>' +
        '<div class="form-row">' + fieldHtml('详情页路径', 'detail_path', '') + fieldHtml('排序 order', 'order', '500', { type: 'number' }) + '</div>' +
        '<label class="field"><span>高级字段 JSON（与表单字段合并）</span><textarea name="advanced" rows="4" class="mono">{}</textarea></label>' +
        '<div class="form-actions"><button class="btn btn-primary" type="submit">保存项目条目</button><button class="btn btn-ghost" type="button" id="contentResetBtn">清空表单</button></div></form>';
    }

    var listTitle = { page: '当前页面覆盖', catalog: '能力目录条目', solution: '行业方案列表', project: '项目条目列表' }[tab];
    body.innerHTML = '<div class="content-layout">' +
      '<div class="card"><div class="card-head"><div><h2>' + listTitle + '</h2><p>共 ' + list.length + ' 条，列表会合并基础数据与动态覆盖</p></div></div><div class="item-card-list">' + listRows + '</div></div>' +
      '<div class="card editor-sticky"><div class="card-head"><div><h2>' + (tab === 'page' ? '新增 / 编辑页面覆盖' : '新增 / 编辑条目') + '</h2><p>保存后立即生效</p></div></div>' +
      '<div class="compact-note">基础条目被覆盖或移除后，原始静态数据保持不变，可随时删除覆盖恢复默认。</div>' + formHtml + '</div></div>';

    var form = $('#contentForm');
    var resetBtn = $('#contentResetBtn');
    function resetForm() {
      form.reset();
      form.elements.id.value = '';
      if (form.elements.advanced) form.elements.advanced.value = '{}';
      state.contentEditId = '';
    }
    resetBtn.addEventListener('click', resetForm);

    $$('[data-edit]', body).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.dataset.edit;
        var item = list.find(function (x) { return String(x.id) === String(id); });
        if (!item) { toast('未找到条目', 'error'); return; }
        state.contentEditId = id;
        if (tab === 'page') {
          setFormValues(form, item);
        } else if (tab === 'catalog') {
          setFormValues(form, item);
          form.elements.advanced.value = JSON.stringify(cleanItem(item), null, 2);
        } else if (tab === 'solution') {
          setFormValues(form, item);
          form.elements.stack.value = (item.stack || []).join(', ');
          form.elements.outcomes.value = listText(item.outcomes, 'zh');
          form.elements.outcomes_en.value = listText(item.outcomes, 'en');
          form.elements.deliverables.value = listText(item.deliverables, 'zh');
          form.elements.deliverables_en.value = listText(item.deliverables, 'en');
          form.elements.advanced.value = JSON.stringify(cleanItem(item), null, 2);
        } else {
          setFormValues(form, item);
          form.elements.advanced.value = JSON.stringify(cleanItem(item), null, 2);
        }
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    $$('[data-remove]', body).forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = btn.dataset.remove;
        var action = { page: 'page.remove', catalog: 'catalog.remove', solution: 'solution.remove', project: 'project.remove' }[tab];
        if (!confirm('确认移除「' + id + '」？若为基础条目，将标记移除；之后可重新覆盖恢复。')) return;
        setLoading(btn, true, '…');
        try {
          await api('/content', { method: 'POST', body: { action: action, id: id } });
          toast('已移除');
          state.contentEditId = '';
          await renderContent();
        } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
      });
    });

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = form.querySelector('button[type="submit"]');
      var payload;
      setLoading(btn, true, '保存中…');
      try {
        if (tab === 'page') {
          var v = formValues(form, ['id', 'page', 'selector', 'mode', 'attr', 'zh', 'en', 'note']);
          payload = { action: 'page.upsert', id: v.id, page: v.page, selector: v.selector, mode: v.mode, attr: v.attr, zh: v.zh, en: v.en, note: v.note };
        } else if (tab === 'catalog') {
          var adv = parseAdv(form.elements.advanced.value);
          var item = Object.assign({}, adv, formValues(form, ['id', 'slug', 'title', 'title_en', 'subtitle', 'subtitle_en', 'summary', 'summary_en', 'category', 'category_name', 'domain', 'type', 'status', 'repo', 'image', 'detail_path']));
          if (!item.id && item.slug) item.id = item.slug;
          payload = { action: 'catalog.upsert', item: item, regenerate_page: true };
        } else if (tab === 'solution') {
          var advS = parseAdv(form.elements.advanced.value);
          var itemS = Object.assign({}, advS, formValues(form, ['id', 'index', 'title', 'title_en', 'tagline', 'tagline_en', 'description', 'description_en', 'note']));
          itemS.stack = String(form.elements.stack.value || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
          var oz = splitLines(form.elements.outcomes.value), oe = splitLines(form.elements.outcomes_en.value);
          var dz = splitLines(form.elements.deliverables.value), de = splitLines(form.elements.deliverables_en.value);
          if (oz.length || oe.length) {
            var maxO = Math.max(oz.length, oe.length);
            var arr = [];
            for (var i = 0; i < maxO; i += 1) arr.push({ text: oz[i] || oe[i] || '', text_en: oe[i] || '' });
            itemS.outcomes = arr;
            itemS.outcomes_en = oe;
          }
          if (dz.length || de.length) {
            var maxD = Math.max(dz.length, de.length);
            var arrD = [];
            for (var j = 0; j < maxD; j += 1) arrD.push({ text: dz[j] || de[j] || '', text_en: de[j] || '' });
            itemS.deliverables = arrD;
            itemS.deliverables_en = de;
          }
          payload = { action: 'solution.upsert', item: itemS };
        } else {
          var advP = parseAdv(form.elements.advanced.value);
          var itemP = Object.assign({}, advP, formValues(form, ['id', 'product', 'title', 'title_en', 'category', 'summary', 'summary_en', 'repo', 'repoLabel', 'status', 'detail_path', 'order']));
          if (itemP.order !== '' && itemP.order != null) itemP.order = Number(itemP.order) || 500;
          payload = { action: 'project.upsert', item: itemP };
        }
        await api('/content', { method: 'POST', body: payload });
        toast('已保存，全站实时生效');
        state.contentEditId = '';
        await renderContent();
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
  }

  /* ---------------- forum ---------------- */
  function boardOptions(boards, selected) {
    return (boards || []).map(function (b) {
      return '<option value="' + esc(b.id) + '"' + (b.id === selected ? ' selected' : '') + '>' + esc(b.name) + '</option>';
    }).join('');
  }

  async function renderForum() {
    var qs = new URLSearchParams();
    if (state.forum.board) qs.set('board', state.forum.board);
    if (state.forum.q) qs.set('q', state.forum.q);
    qs.set('page', state.forum.page || 1);
    var d = await api('/forum?' + qs.toString());
    state.boards = d.boards || state.boards || [];
    var rows = d.items.length ? d.items.map(function (t) {
      return '<tr><td><div class="cell-title">' +
        (t.pinned ? '<span class="pill pill-amber">置顶</span> ' : '') +
        (t.locked ? '<span class="pill">锁定</span> ' : '') +
        esc(t.title) + '</div><div class="small muted">#' + t.id + ' · ' + esc(t.boardName) + ' · ' + esc(fmtTime(t.updatedAt)) + '</div></td>' +
        '<td>' + esc(t.author) + '</td><td>' + t.posts + ' 帖 / ' + t.views + ' 阅</td>' +
        '<td><div class="actions">' +
        '<button class="btn btn-xs btn-primary" type="button" data-act="manage" data-id="' + t.id + '">管理</button>' +
        '<button class="btn btn-xs btn-ghost" type="button" data-act="pin" data-id="' + t.id + '" data-on="' + (t.pinned ? '1' : '0') + '">' + (t.pinned ? '取消置顶' : '置顶') + '</button>' +
        '<button class="btn btn-xs btn-ghost" type="button" data-act="lock" data-id="' + t.id + '" data-on="' + (t.locked ? '1' : '0') + '">' + (t.locked ? '解锁' : '锁定') + '</button>' +
        '<button class="btn btn-xs btn-danger" type="button" data-act="delete" data-id="' + t.id + '">删除</button>' +
        '</div></td></tr>';
    }).join('') : '<tr><td colspan="4">' + emptyRow('没有符合条件的主题') + '</td></tr>';

    $('#viewRoot').innerHTML =
      '<div class="card" style="margin-bottom:18px"><div class="toolbar">' +
      '<form id="forumFilter" class="toolbar" style="flex:1">' +
      '<input class="input wide" name="q" type="text" placeholder="搜索标题或正文…" value="' + esc(state.forum.q) + '">' +
      '<select class="select" name="board"><option value="">全部板块</option>' + boardOptions(d.boards, state.forum.board) + '</select>' +
      '<button class="btn btn-ghost" type="submit">筛选</button>' +
      '</form>' +
      '<button class="btn btn-primary" id="newThreadBtn" type="button">＋ 发布新文章 / 主题</button>' +
      '</div></div>' +
      '<div class="card card-pad-0"><div class="table-wrap"><table class="table"><thead><tr><th>主题</th><th>作者</th><th>互动</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="pagination"><button class="btn btn-xs btn-ghost" id="forumPrev"' + (d.page <= 1 ? ' disabled' : '') + ' type="button">上一页</button><span class="page-info">第 ' + d.page + ' / ' + d.pages + ' 页 · 共 ' + d.total + ' 条</span><button class="btn btn-xs btn-ghost" id="forumNext"' + (d.page >= d.pages ? ' disabled' : '') + ' type="button">下一页</button></div></div>';

    $('#forumFilter').addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.currentTarget);
      state.forum.q = String(fd.get('q') || '').trim();
      state.forum.board = String(fd.get('board') || '');
      state.forum.page = 1;
      renderForum();
    });
    $('#newThreadBtn').addEventListener('click', openThreadCreateModal);
    var prev = $('#forumPrev'), next = $('#forumNext');
    if (prev) prev.addEventListener('click', function () { if (state.forum.page > 1) { state.forum.page -= 1; renderForum(); } });
    if (next) next.addEventListener('click', function () { if (state.forum.page < d.pages) { state.forum.page += 1; renderForum(); } });

    $$('#viewRoot [data-act]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = parseInt(btn.dataset.id, 10);
        var act = btn.dataset.act;
        if (act === 'manage') { openThreadModal(id); return; }
        if (act === 'delete') {
          if (!confirm('确认删除主题 #' + id + '？该主题及全部回复都会被删除，且不可恢复。')) return;
          setLoading(btn, true, '…');
          try { await api('/forum', { method: 'POST', body: { action: 'thread.delete', id: id } }); toast('主题已删除'); state.openThreadId = 0; await renderForum(); }
          catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
          return;
        }
        if (act === 'pin' || act === 'lock') {
          var field = act === 'pin' ? 'pinned' : 'locked';
          var cur = btn.dataset.on === '1';
          setLoading(btn, true, '…');
          try {
            await api('/forum', { method: 'POST', body: { action: 'thread.flag', id: id, field: field, value: !cur } });
            toast(field === 'pinned' ? (!cur ? '已置顶' : '已取消置顶') : (!cur ? '已锁定' : '已解锁'));
            await renderForum();
          } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
        }
      });
    });

    if (state.openThreadId) {
      var openId = state.openThreadId;
      state.openThreadId = 0;
      openThreadModal(openId);
    }
  }

  function openThreadCreateModal() {
    var html = '<div class="modal-head"><div><h3>发布新文章 / 主题</h3><p>发布后立即出现在论坛与 NNTP 镜像</p></div><button class="modal-close" type="button" data-close-modal>×</button></div>' +
      '<div class="modal-body"><form id="newThreadForm">' +
      '<div class="form-row"><label class="field"><span>板块</span><select name="board">' + boardOptions(state.boards || [], 'announce') + '</select></label><label class="field"><span>标题</span><input name="title" type="text" maxlength="80" minlength="4" required placeholder="4–80 个字符"></label></div>' +
      '<label class="field"><span>正文（Markdown）</span><textarea name="body" rows="10" required placeholder="写下文章正文…"></textarea></label>' +
      '<div class="check-row"><label><input type="checkbox" name="pinned"> 置顶</label><label><input type="checkbox" name="locked"> 锁定（禁止回复）</label></div>' +
      '</form></div><div class="modal-foot"><button class="btn btn-ghost" type="button" data-close-modal>取消</button><button class="btn btn-primary" id="newThreadSubmit" type="button">发布文章</button></div>';
    openModal(html);
    $('#newThreadSubmit').addEventListener('click', async function () {
      var btn = $('#newThreadSubmit');
      var f = $('#newThreadForm');
      var fd = new FormData(f);
      setLoading(btn, true, '发布中…');
      try {
        var r = await api('/forum', { method: 'POST', body: { action: 'thread.create', board: fd.get('board'), title: fd.get('title'), body: fd.get('body'), pinned: !!fd.get('pinned'), locked: !!fd.get('locked') } });
        closeModal();
        toast('文章已发布');
        await renderForum();
        if (r.thread && r.thread.id) openThreadModal(r.thread.id);
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
  }

  async function openThreadModal(id) {
    var d;
    try { d = await api('/forum/thread?id=' + id); } catch (err) { toast(err.message, 'error'); return; }
    var t = d.thread;
    var posts = t.posts || [];
    var replies = posts.slice(1).map(function (p) {
      return '<div class="reply-card" data-post="' + p.id + '"><div class="reply-head"><span>#' + p.floor + ' · ' + esc(p.author) + ' · ' + esc(fmtTime(p.createdAt)) + (p.editedAt ? ' · 已编辑' : '') + '</span></div>' +
        '<textarea data-reply-body="' + p.id + '" rows="3">' + esc(p.body) + '</textarea>' +
        '<div class="form-actions" style="margin-top:7px"><button class="btn btn-xs btn-ghost" type="button" data-reply-save="' + p.id + '">保存回复</button><button class="btn btn-xs btn-danger" type="button" data-reply-delete="' + p.id + '">删除回复</button></div></div>';
    }).join('');

    var html = '<div class="modal-head"><div><h3>管理主题 #' + t.id + '</h3><p>' + esc(t.author) + ' · ' + esc(fmtTime(t.createdAt)) + ' · ' + t.views + ' 次浏览</p></div><button class="modal-close" type="button" data-close-modal>×</button></div>' +
      '<div class="modal-body">' +
      '<div class="form-actions" style="margin-bottom:14px;margin-top:0">' +
      '<a class="btn btn-xs btn-ghost" href="' + esc(t.url) + '" target="_blank" rel="noopener">查看前台 ↗</a>' +
      '<button class="btn btn-xs ' + (t.pinned ? 'btn-primary' : 'btn-ghost') + '" id="thPin" type="button">' + (t.pinned ? '✓ 已置顶' : '置顶') + '</button>' +
      '<button class="btn btn-xs ' + (t.locked ? 'btn-primary' : 'btn-ghost') + '" id="thLock" type="button">' + (t.locked ? '✓ 已锁定' : '锁定') + '</button>' +
      '<button class="btn btn-xs btn-danger" id="thDelete" type="button" style="margin-left:auto">删除整个主题</button></div>' +
      '<form id="threadEditForm"><div class="form-row"><label class="field"><span>板块</span><select name="board">' + boardOptions(d.boards, t.board) + '</select></label><label class="field"><span>标题</span><input name="title" type="text" maxlength="80" value="' + esc(t.title) + '" required></label></div>' +
      '<label class="field"><span>正文（首帖）</span><textarea name="body" rows="8" required>' + esc(posts[0] ? posts[0].body : '') + '</textarea></label>' +
      '<div class="form-actions"><button class="btn btn-primary btn-sm" type="submit">保存标题与正文</button></div></form>' +
      '<div class="divider"></div><div class="card-head" style="margin-bottom:4px"><div><h3 style="font-size:14px">回复（' + (posts.length - 1) + '）</h3><p>可逐条编辑或删除回复</p></div></div>' +
      (replies || '<div class="empty">还没有回复</div>') +
      '<div class="divider"></div><label class="field"><span>新增回复</span><textarea id="newReplyBody" rows="3" placeholder="输入回复内容…"></textarea></label>' +
      '<button class="btn btn-primary btn-sm" id="newReplyBtn" type="button">发布回复</button>' +
      '</div>';

    openModal(html);

    $('#threadEditForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = e.currentTarget.querySelector('button[type="submit"]');
      var fd = new FormData(e.currentTarget);
      setLoading(btn, true, '保存中…');
      try {
        await api('/forum', { method: 'POST', body: { action: 'thread.update', id: t.id, board: fd.get('board'), title: fd.get('title'), body: fd.get('body') } });
        toast('主题已保存');
        await renderForum();
        await openThreadModal(t.id);
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
    $('#thPin').addEventListener('click', async function () {
      try { await api('/forum', { method: 'POST', body: { action: 'thread.flag', id: t.id, field: 'pinned', value: !t.pinned } }); toast(!t.pinned ? '已置顶' : '已取消置顶'); await renderForum(); await openThreadModal(t.id); }
      catch (err) { toast(err.message, 'error'); }
    });
    $('#thLock').addEventListener('click', async function () {
      try { await api('/forum', { method: 'POST', body: { action: 'thread.flag', id: t.id, field: 'locked', value: !t.locked } }); toast(!t.locked ? '已锁定' : '已解锁'); await renderForum(); await openThreadModal(t.id); }
      catch (err) { toast(err.message, 'error'); }
    });
    $('#thDelete').addEventListener('click', async function () {
      if (!confirm('确认删除主题 #' + t.id + '《' + t.title + '》及其全部回复？此操作不可恢复。')) return;
      try { await api('/forum', { method: 'POST', body: { action: 'thread.delete', id: t.id } }); closeModal(); toast('主题已删除'); await renderForum(); }
      catch (err) { toast(err.message, 'error'); }
    });
    $('#newReplyBtn').addEventListener('click', async function () {
      var body = $('#newReplyBody').value;
      if (!body.trim()) { toast('请输入回复内容', 'warn'); return; }
      var btn = $('#newReplyBtn');
      setLoading(btn, true, '发布中…');
      try { await api('/forum', { method: 'POST', body: { action: 'reply.create', threadId: t.id, body: body } }); toast('回复已发布'); await renderForum(); await openThreadModal(t.id); }
      catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
    $$('[data-reply-save]', $('#modalRoot')).forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var postId = parseInt(btn.dataset.replySave, 10);
        var ta = document.querySelector('[data-reply-body="' + postId + '"]');
        setLoading(btn, true, '…');
        try { await api('/forum', { method: 'POST', body: { action: 'reply.update', threadId: t.id, postId: postId, body: ta.value } }); toast('回复已保存'); await openThreadModal(t.id); }
        catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
      });
    });
    $$('[data-reply-delete]', $('#modalRoot')).forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var postId = parseInt(btn.dataset.replyDelete, 10);
        if (!confirm('确认删除这条回复？')) return;
        try { await api('/forum', { method: 'POST', body: { action: 'reply.delete', threadId: t.id, postId: postId } }); toast('回复已删除'); await renderForum(); await openThreadModal(t.id); }
        catch (err) { toast(err.message, 'error'); }
      });
    });
  }

  /* ---------------- gallery ---------------- */
  async function renderGallery() {
    var qs = new URLSearchParams();
    if (state.gallery.q) qs.set('q', state.gallery.q);
    if (state.gallery.repo) qs.set('repo', state.gallery.repo);
    if (state.gallery.domain) qs.set('domain', state.gallery.domain);
    if (state.gallery.show) qs.set('show', state.gallery.show);
    qs.set('page', state.gallery.page || 1);
    var d = await api('/gallery?' + qs.toString());
    var st = d.stats || {};
    var repoOpts = '<option value="">全部项目</option>' + (d.repos || []).map(function (r) {
      return '<option value="' + esc(r.repo) + '"' + (r.repo === state.gallery.repo ? ' selected' : '') + '>' + esc(r.repo) + '（' + r.count + '）</option>';
    }).join('');
    var cards = d.items.length ? d.items.map(function (g) {
      var url = mediaUrl(g.src);
      return '<div class="shot-card"><div class="shot-media"><img loading="lazy" src="' + esc(url) + '" alt="' + esc(g.title || g.id) + '">' +
        '<span class="shot-badge pill ' + (g._source === 'pushed' ? 'pill-teal' : 'pill-blue') + '">' + (g._source === 'pushed' ? '动态入库' : '基础图库') + '</span>' +
        (g.hidden ? '<span class="shot-badge pill pill-red" style="left:auto;right:8px">已隐藏</span>' : '') + '</div>' +
        '<div class="shot-body"><div class="shot-title" title="' + esc(g.title || g.id) + '">' + esc(g.title || g.id) + '</div><div class="shot-meta">' + esc(g.repo || 'Z-Studio') + ' · ' + esc(g.domain || 'dev') + '</div></div>' +
        '<div class="shot-foot"><a class="btn btn-xs btn-ghost" href="' + esc(url) + '" target="_blank" rel="noopener">原图 ↗</a>' +
        (g.hidden
          ? (g.canRestore ? '<button class="btn btn-xs btn-primary" type="button" data-gallery-restore="' + esc(g.id) + '">恢复显示</button>' : '<span class="small muted">需重新上传</span>')
          : '<button class="btn btn-xs btn-danger" type="button" data-gallery-remove="' + esc(g.id) + '">隐藏 / 移除</button>') +
        '</div></div>';
    }).join('') : '<div class="card">' + emptyRow('没有符合条件的图片') + '</div>';

    $('#viewRoot').innerHTML =
      '<div class="stat-grid" style="margin-top:0;margin-bottom:16px">' +
      '<div class="stat teal"><div class="label">基础图库</div><div class="value">' + (st.baseTotal || 0) + '</div><div class="delta">来自开源仓库真实截图</div></div>' +
      '<div class="stat blue"><div class="label">动态入库</div><div class="value">' + (st.pushed || 0) + '</div><div class="delta">后台上传 / 运营推送</div></div>' +
      '<div class="stat amber"><div class="label">当前可见</div><div class="value">' + (st.visible || 0) + '</div><div class="delta">推荐引擎可选范围</div></div>' +
      '<div class="stat"><div class="label">已隐藏 / 移除</div><div class="value">' + (st.removed || 0) + '</div><div class="delta">不展示在前台图库</div></div>' +
      '</div>' +
      '<div class="card" style="margin-bottom:16px"><div class="toolbar">' +
      '<form id="galleryFilter" class="toolbar" style="flex:1">' +
      '<input class="input wide" name="q" type="text" placeholder="搜索标题、项目、路径、能力…" value="' + esc(state.gallery.q) + '">' +
      '<select class="select" name="repo">' + repoOpts + '</select>' +
      '<select class="select" name="show"><option value="visible"' + (state.gallery.show === 'visible' ? ' selected' : '') + '>仅可见</option><option value="pushed"' + (state.gallery.show === 'pushed' ? ' selected' : '') + '>仅动态入库</option><option value="hidden"' + (state.gallery.show === 'hidden' ? ' selected' : '') + '>仅已隐藏</option><option value="all"' + (state.gallery.show === 'all' ? ' selected' : '') + '>全部</option></select>' +
      '<button class="btn btn-ghost" type="submit">筛选</button>' +
      '</form>' +
      '<button class="btn btn-primary" id="galleryUploadBtn" type="button">＋ 上传图片</button>' +
      '</div></div>' +
      '<div class="gallery-grid">' + cards + '</div>' +
      '<div class="pagination"><button class="btn btn-xs btn-ghost" id="galPrev"' + (d.page <= 1 ? ' disabled' : '') + ' type="button">上一页</button><span class="page-info">第 ' + d.page + ' / ' + d.pages + ' 页 · 共 ' + d.total + ' 张</span><button class="btn btn-xs btn-ghost" id="galNext"' + (d.page >= d.pages ? ' disabled' : '') + ' type="button">下一页</button></div>';

    $('#galleryFilter').addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.currentTarget);
      state.gallery.q = String(fd.get('q') || '').trim();
      state.gallery.repo = String(fd.get('repo') || '');
      state.gallery.show = String(fd.get('show') || 'visible');
      state.gallery.page = 1;
      renderGallery();
    });
    $('#galleryUploadBtn').addEventListener('click', openGalleryUploadModal);
    var prev = $('#galPrev'), next = $('#galNext');
    if (prev) prev.addEventListener('click', function () { if (state.gallery.page > 1) { state.gallery.page -= 1; renderGallery(); } });
    if (next) next.addEventListener('click', function () { if (state.gallery.page < d.pages) { state.gallery.page += 1; renderGallery(); } });

    $$('[data-gallery-remove]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = btn.dataset.galleryRemove;
        if (!confirm('确认隐藏 / 移除图片「' + id + '」？基础图片之后可恢复，动态上传图片需重新上传。')) return;
        setLoading(btn, true, '…');
        try { await api('/gallery', { method: 'POST', body: { action: 'remove', id: id } }); toast('图片已隐藏'); await renderGallery(); }
        catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
      });
    });
    $$('[data-gallery-restore]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = btn.dataset.galleryRestore;
        setLoading(btn, true, '…');
        try { await api('/gallery', { method: 'POST', body: { action: 'restore', id: id } }); toast('图片已恢复显示'); await renderGallery(); }
        catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
      });
    });
  }

  function openGalleryUploadModal() {
    var html = '<div class="modal-head"><div><h3>上传图片到图库</h3><p>上传后进入全站图库推荐池</p></div><button class="modal-close" type="button" data-close-modal>×</button></div>' +
      '<div class="modal-body"><form id="galModalForm">' +
      '<label class="field"><span>选择图片文件（≤4MB，png / jpg / webp / gif）</span><input id="galModalFile" type="file" accept="image/*"></label>' +
      '<label class="field"><span>或使用已有图片地址</span><input name="image" type="text" placeholder="assets/… 或 https://…"></label>' +
      '<div class="upload-zone" id="galModalPreview" style="display:none"><img alt="预览" style="max-width:100%;max-height:180px;border-radius:8px;display:block"></div>' +
      '<div class="form-row"><label class="field"><span>标题（中文）</span><input name="title" type="text" maxlength="200" placeholder="Z-Studio 主界面"></label><label class="field"><span>标题（English）</span><input name="title_en" type="text" maxlength="200"></label></div>' +
      '<div class="form-row-3"><label class="field"><span>所属项目</span><input name="repo_name" type="text" value="Z-Studio" maxlength="80"></label><label class="field"><span>领域</span><select name="domain"><option value="dev">dev 开发</option><option value="voice">voice 语音</option><option value="vision">vision 视觉</option><option value="industry">industry 工业</option><option value="media">media 媒体</option><option value="ai">ai 智能</option></select></label><label class="field"><span>能力标签</span><input name="cap" type="text" maxlength="80"></label></div>' +
      '</form></div><div class="modal-foot"><button class="btn btn-ghost" type="button" data-close-modal>取消</button><button class="btn btn-primary" id="galModalSubmit" type="button">上传并入库</button></div>';
    openModal(html);
    var fileInput = $('#galModalFile');
    fileInput.addEventListener('change', async function () {
      var file = fileInput.files && fileInput.files[0];
      var box = $('#galModalPreview');
      if (!file) { box.style.display = 'none'; return; }
      try {
        var img = await fileToImage(file);
        box.querySelector('img').src = img.dataUrl;
        box.style.display = 'block';
      } catch (err) { toast(err.message, 'error'); fileInput.value = ''; box.style.display = 'none'; }
    });
    $('#galModalSubmit').addEventListener('click', async function () {
      var btn = $('#galModalSubmit');
      var f = $('#galModalForm');
      var fd = new FormData(f);
      var file = fileInput.files && fileInput.files[0];
      var imgUrl = String(fd.get('image') || '').trim();
      if (!file && !imgUrl) { toast('请选择图片文件或填写图片地址', 'warn'); return; }
      setLoading(btn, true, '上传中…');
      try {
        var payload = {
          type: 'image', gallery: true, author: 'Z-Studio',
          title: fd.get('title') || 'Z-Studio screenshot',
          title_en: fd.get('title_en') || '',
          image_title: fd.get('title') || 'Z-Studio screenshot',
          image_title_en: fd.get('title_en') || '',
          repo_name: fd.get('repo_name') || 'Z-Studio',
          domain: fd.get('domain') || 'dev',
          cap: fd.get('cap') || ''
        };
        if (file) { var img = await fileToImage(file); payload.image_base64 = img.base64; }
        else payload.image = imgUrl;
        await api('/push', { method: 'POST', body: payload });
        closeModal();
        toast('图片已上传并入库');
        state.gallery.page = 1;
        await renderGallery();
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
  }

  /* ---------------- live feed ---------------- */
  var PUSH_LABEL = { community: '社区', message: '动态', project: '项目', update: '更新', image: '图库' };

  async function renderLive() {
    var d = await api('/live');
    var live = d.live || { items: [], community: [] };
    function itemHtml(x, compact) {
      var label = PUSH_LABEL[x.type] || x.type || '动态';
      return '<div class="list-item"><div class="list-main"><div class="list-title"><span class="pill pill-teal">' + esc(label) + '</span> ' + esc(x.title || x.text || x.id) + '</div>' +
        '<div class="list-sub">' + esc(fmtTime(x.time)) + ' · ' + esc(x.author || 'Z-Studio') + (x.link ? ' · ' + esc(x.link) : '') + '</div>' +
        (compact ? '' : (x.text && x.title ? '<div class="small muted" style="margin-top:4px">' + esc(String(x.text).slice(0, 200)) + '</div>' : '')) +
        (x.image ? '<div style="margin-top:7px"><img loading="lazy" src="' + esc(mediaUrl(x.image)) + '" alt="" style="max-width:160px;max-height:100px;border-radius:8px;border:1px solid #e4e7ec"></div>' : '') +
        '</div><button class="btn btn-xs btn-danger" type="button" data-live-remove="' + esc(x.id) + '">删除</button></div>';
    }
    var itemsHtml = (live.items || []).length ? live.items.map(function (x) { return itemHtml(x, false); }).join('') : emptyRow('暂无动态');
    var commHtml = (live.community || []).length ? live.community.map(function (x) { return itemHtml(x, true); }).join('') : emptyRow('暂无社区消息');

    $('#viewRoot').innerHTML =
      '<div class="card" style="margin-bottom:18px"><div class="card-head" style="margin-bottom:0"><div><h2>动态流维护</h2><p>这里展示首页动态流与社区页消息；删除后立即从前台消失。</p></div><button class="btn btn-ghost btn-sm" id="liveRefresh" type="button">刷新</button></div></div>' +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>全站动态流</h2><p>' + (live.items || []).length + ' 条 · 最近更新 ' + esc(fmtTime(live.updatedAt)) + '</p></div></div>' + itemsHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h2>社区消息流</h2><p>' + (live.community || []).length + ' 条</p></div></div>' + commHtml + '</div>' +
      '</div>';
    $('#liveRefresh').addEventListener('click', renderLive);
    $$('[data-live-remove]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = btn.dataset.liveRemove;
        if (!confirm('确认删除动态「' + id + '」？前台首页与社区流将不再显示。')) return;
        setLoading(btn, true, '…');
        try { await api('/live', { method: 'POST', body: { action: 'remove', id: id } }); toast('动态已删除'); await renderLive(); }
        catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
      });
    });
  }

  /* ---------------- invites ---------------- */
  function inviteStatusLabel(status) {
    var map = { active: ['可用', 'pill-green'], used: ['已用完', 'pill'], expired: ['已过期', 'pill-amber'], revoked: ['已吊销', 'pill-red'] };
    return map[status] || [status || '未知', 'pill'];
  }

  async function renderInvites() {
    var d = await api('/invites');
    var last = state.inviteLast || [];
    var lastHtml = last.length ? '<div class="card" style="margin-bottom:18px;border-color:#99d5cf;background:#f0fdfa"><div class="card-head" style="margin-bottom:8px"><div><h2>刚生成的邀请码</h2><p>点击即可复制，发给需要注册社区的用户</p></div></div><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      last.map(function (i) { return '<button class="code-chip" type="button" data-copy-code="' + esc(i.code) + '" style="cursor:pointer">' + esc(i.code) + '</button>'; }).join('') + '</div></div>' : '';
    var rows = d.invites.length ? d.invites.map(function (i) {
      var sl = inviteStatusLabel(i.status);
      return '<tr><td><span class="code-chip">' + esc(i.code) + '</span></td><td><span class="pill ' + sl[1] + '">' + esc(sl[0]) + '</span></td><td>' + i.uses + ' / ' + i.maxUses + '</td><td>' + esc(i.expiresAt ? fmtTime(i.expiresAt) : '永久') + '</td><td>' + esc(i.note || '—') + '</td><td>' + esc(i.createdBy || '—') + '</td>' +
        '<td><div class="actions"><button class="btn btn-xs btn-ghost" type="button" data-copy-code="' + esc(i.code) + '">复制</button>' +
        (i.status === 'active' || i.status === 'expired' ? '<button class="btn btn-xs btn-danger" type="button" data-revoke-code="' + esc(i.code) + '">吊销</button>' : '') + '</div></td></tr>';
    }).join('') : '<tr><td colspan="7">' + emptyRow('还没有邀请码，创建第一个吧') + '</td></tr>';

    $('#viewRoot').innerHTML = lastHtml +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>生成注册邀请码</h2><p>论坛注册必须填写邀请码；用户输入什么“验证码”指的就是它</p></div><span class="pill pill-green">当前可用 ' + d.active + ' 个</span></div>' +
      '<form id="inviteForm"><div class="form-row-3"><label class="field"><span>生成数量（1–50）</span><input name="count" type="number" min="1" max="50" value="1"></label><label class="field"><span>每个可用次数（1–100）</span><input name="maxUses" type="number" min="1" max="100" value="1"></label><label class="field"><span>有效期天数（1–3650）</span><input name="expiresDays" type="number" min="1" max="3650" value="30"></label></div>' +
      '<label class="field"><span>备注（渠道 / 用途）</span><input name="note" type="text" maxlength="80" placeholder="例如：微信群 / 朋友 / 测试"></label>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">生成邀请码</button></div></form></div>' +
      '<div class="card"><div class="card-head"><div><h2>邀请码使用说明</h2></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">注册入口</div><div class="list-sub"><a href="__SITE_ORIGIN__/forum/register" target="_blank" rel="noopener">__SITE_ORIGIN__/forum/register</a></div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">格式</div><div class="list-sub">ZS-XXXX-XXXX-XXXX，一码可设多次使用；已使用完或已吊销的码不能注册。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">管理范围</div><div class="list-sub">共 ' + d.total + ' 个历史邀请码，其中 ' + d.active + ' 个当前可用。后台与 zops 命令行操作同一份数据。</div></div></div>' +
      '</div></div>' +
      '<div class="card card-pad-0" style="margin-top:18px"><div class="card-head" style="padding:16px 18px 4px;margin-bottom:4px"><div><h2>邀请码列表</h2><p>按创建时间倒序</p></div></div><div class="table-wrap"><table class="table"><thead><tr><th>邀请码</th><th>状态</th><th>已用 / 上限</th><th>到期时间</th><th>备注</th><th>创建人</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';

    $('#inviteForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      setLoading(btn, true, '生成中…');
      try {
        var r = await api('/invites', { method: 'POST', body: { action: 'create', count: parseInt(fd.get('count'), 10), maxUses: parseInt(fd.get('maxUses'), 10), expiresDays: parseInt(fd.get('expiresDays'), 10), note: fd.get('note') } });
        state.inviteLast = r.invites || [];
        toast('已生成 ' + state.inviteLast.length + ' 个邀请码');
        await renderInvites();
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
    $$('[data-copy-code]').forEach(function (b) { b.addEventListener('click', function () { copyText(b.dataset.copyCode); }); });
    $$('[data-revoke-code]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var code = b.dataset.revokeCode;
        if (!confirm('确认吊销邀请码 ' + code + '？吊销后立即失效。')) return;
        setLoading(b, true, '…');
        try { await api('/invites', { method: 'POST', body: { action: 'revoke', code: code } }); toast('邀请码已吊销'); state.inviteLast = state.inviteLast.filter(function (x) { return x.code !== code; }); await renderInvites(); }
        catch (err) { toast(err.message, 'error'); setLoading(b, false); }
      });
    });
  }

  /* ---------------- users ---------------- */
  async function renderUsers() {
    var d = await api('/users');
    var rows = d.items.map(function (u) {
      var statusPill = u.system
        ? '<span class="pill">系统账号</span>'
        : (u.banned ? '<span class="pill pill-red">已封禁</span>' : '<span class="pill pill-green">正常</span>');
      var statusNote = u.banned && u.bannedReason ? '<div class="small muted">原因：' + esc(u.bannedReason) + '</div>' : (u.contactOwner ? '<div class="small muted">联系站长接收账号</div>' : '');
      var actions = '<div class="actions" style="flex-wrap:wrap">' +
        '<button class="btn btn-xs btn-ghost" type="button" data-user-passwd="' + u.id + '" data-username="' + esc(u.username) + '">改论坛密码</button>';
      if (!u.system) {
        actions += '<button class="btn btn-xs btn-ghost" type="button" data-user-role="' + u.id + '" data-role="' + (u.role === 'admin' ? 'member' : 'admin') + '">' + (u.role === 'admin' ? '设为成员' : '设为管理员') + '</button>';
        if (!u.isCurrentAdmin) {
          actions += '<button class="btn btn-xs btn-ghost" type="button" data-user-ban="' + u.id + '" data-banned="' + (u.banned ? '1' : '0') + '" data-username="' + esc(u.username) + '">' + (u.banned ? '解封账号' : '封禁账号') + '</button>';
        }
        if (u.email) {
          actions += '<button class="btn btn-xs btn-ghost" type="button" data-user-clear-email="' + u.id + '" data-username="' + esc(u.username) + '" data-email="' + esc(u.email) + '">清空邮箱</button>';
        }
        if (!u.isCurrentAdmin) {
          actions += '<button class="btn btn-xs btn-danger" type="button" data-user-delete="' + u.id + '" data-username="' + esc(u.username) + '">删除用户</button>';
        }
      }
      actions += '</div>';
      return '<tr><td><span class="code-chip">' + esc(u.username) + '</span>' + (u.isCurrentAdmin ? ' <span class="pill pill-amber">当前管理员</span>' : '') + '</td><td>' + esc(u.displayName) + (u.email ? '<div class="small muted">' + esc(u.email) + '</div>' : '') + '</td>' +
        '<td><span class="pill ' + (u.role === 'admin' ? 'pill-amber' : '') + '">' + (u.role === 'admin' ? '管理员' : '成员') + '</span></td>' +
        '<td>' + statusPill + statusNote + '</td>' +
        '<td>' + u.posts + ' 帖 / ' + u.threads + ' 主题</td><td>' + esc(fmtTime(u.lastLoginAt)) + '</td>' +
        '<td>' + actions + '</td></tr>';
    }).join('');

    $('#viewRoot').innerHTML =
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>创建社区用户</h2><p>创建后可立即用该账号登录论坛</p></div></div>' +
      '<form id="userForm"><div class="form-row"><label class="field"><span>用户名（3–20 位字母数字下划线）</span><input name="username" type="text" required minlength="3" maxlength="20"></label><label class="field"><span>显示昵称</span><input name="displayName" type="text" maxlength="24"></label></div>' +
      '<div class="form-row"><label class="field"><span>邮箱（可选）</span><input name="email" type="email" maxlength="120"></label><label class="field"><span>角色</span><select name="role"><option value="member">普通成员</option><option value="admin">论坛管理员</option></select></label></div>' +
      '<div class="form-row"><label class="field"><span>QQ 号（与微信至少填一项）</span><input name="qq" type="text" inputmode="numeric" maxlength="12" placeholder="5–12 位数字"></label><label class="field"><span>微信号（与 QQ 至少填一项）</span><input name="wechat" type="text" maxlength="20" placeholder="字母开头 6–20 位或手机号"></label></div>' +
      '<label class="field"><span>初始密码（8–72 位）</span><input name="password" type="text" minlength="8" maxlength="72" required autocomplete="new-password"></label>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">创建用户</button></div></form></div>' +
      '<div class="card"><div class="card-head"><div><h2>用户管理说明</h2></div><span class="pill">共 ' + d.total + ' 位用户' + (d.banned ? ' · 已封禁 ' + d.banned : '') + '</span></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">重置论坛账号密码</div><div class="list-sub">只修改该账号在 /forum/login 的登录密码（修改后旧密码立即失效）；不会修改 /admin/ 后台管理口令。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">封禁 / 解封账号</div><div class="list-sub">封禁后该用户立即被踢下线，旧登录状态全部失效，不能登录、发帖、回复和私信；可填写封禁原因，解封后恢复。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">清空邮箱（解决邮箱被占用）</div><div class="list-sub">如果注册时提示邮箱已被旧账号占用，点旧账号的「清空邮箱」即可释放该邮箱，旧账号其它数据不受影响。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">永久删除用户</div><div class="list-sub">删除账号并释放用户名、邮箱、QQ/微信，该账号不能再次登录；已发布主题与回复保留，作者显示为未知用户。此操作不可恢复；系统账号与当前管理员不能删除。</div></div></div>' +
      '</div></div>' +
      '<div class="card card-pad-0" style="margin-top:18px"><div class="card-head" style="padding:16px 18px 4px;margin-bottom:4px"><div><h2>用户列表</h2></div></div><div class="table-wrap"><table class="table"><thead><tr><th>用户名</th><th>昵称 / 邮箱</th><th>角色</th><th>状态</th><th>发帖</th><th>最近登录</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';

    $('#userForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      if (!String(fd.get('qq') || '').trim() && !String(fd.get('wechat') || '').trim()) {
        toast('请至少填写 QQ 号或微信号其中一项', 'warn'); return;
      }
      setLoading(btn, true, '创建中…');
      try {
        await api('/users', { method: 'POST', body: { action: 'create', username: fd.get('username'), displayName: fd.get('displayName'), email: fd.get('email'), qq: fd.get('qq'), wechat: fd.get('wechat'), password: fd.get('password'), role: fd.get('role') } });
        toast('用户已创建'); f.reset(); await renderUsers();
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
    $$('[data-user-role]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = parseInt(b.dataset.userRole, 10), role = b.dataset.role;
        if (!confirm('确认将该用户角色调整为「' + (role === 'admin' ? '管理员' : '成员') + '」？')) return;
        setLoading(b, true, '…');
        try { await api('/users', { method: 'POST', body: { action: 'role', id: id, role: role } }); toast('角色已更新'); await renderUsers(); }
        catch (err) { toast(err.message, 'error'); setLoading(b, false); }
      });
    });
    $$('[data-user-ban]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = parseInt(b.dataset.userBan, 10), isBanned = b.dataset.banned === '1', username = b.dataset.username || '';
        var reason = '';
        if (!isBanned) {
          reason = prompt('封禁用户「' + username + '」\n\n可填写封禁原因（可留空）。封禁后该账号会立刻退出登录，且不能再登录、发帖或私信。', '');
          if (reason === null) return;
        } else {
          if (!confirm('确认解封用户「' + username + '」？解封后该账号可重新登录。')) return;
        }
        setLoading(b, true, '处理中…');
        try {
          await api('/users', { method: 'POST', body: { action: isBanned ? 'unban' : 'ban', id: id, reason: reason || '' } });
          toast(isBanned ? '账号已解封' : '账号已封禁，旧会话已失效');
          await renderUsers();
        } catch (err) { toast(err.message, 'error'); setLoading(b, false); }
      });
    });
    $$('[data-user-clear-email]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = parseInt(b.dataset.userClearEmail, 10), username = b.dataset.username || '', email = b.dataset.email || '';
        if (!confirm('确认清空用户「' + username + '」绑定的邮箱 ' + email + '？\n\n清空后该邮箱立即释放，可用于新账号注册；旧账号其它数据不受影响。')) return;
        setLoading(b, true, '…');
        try { await api('/users', { method: 'POST', body: { action: 'clear_email', id: id } }); toast('邮箱已清空并释放'); await renderUsers(); }
        catch (err) { toast(err.message, 'error'); setLoading(b, false); }
      });
    });
    $$('[data-user-delete]').forEach(function (b) {
      b.addEventListener('click', async function () {
        var id = parseInt(b.dataset.userDelete, 10), username = b.dataset.username || '';
        if (!confirm('永久删除用户「' + username + '」？\n\n将释放用户名、邮箱、QQ/微信，该账号不能再登录；已发布帖子保留（显示为未知用户）。\n\n此操作不可恢复，确认删除？')) return;
        if (!confirm('再次确认：真的要永久删除「' + username + '」吗？')) return;
        setLoading(b, true, '删除中…');
        try { await api('/users', { method: 'POST', body: { action: 'delete', id: id } }); toast('用户已永久删除，用户名与邮箱已释放'); await renderUsers(); }
        catch (err) { toast(err.message, 'error'); setLoading(b, false); }
      });
    });
    $$('[data-user-passwd]').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = parseInt(b.dataset.userPasswd, 10), username = b.dataset.username;
        openModal('<div class="modal-head"><div><h3>重置论坛账号密码</h3><p>' + esc(username) + ' · 仅修改论坛登录密码，不影响 /admin/ 后台管理口令</p></div><button class="modal-close" type="button" data-close-modal>×</button></div>' +
          '<div class="modal-body"><label class="field"><span>论坛新密码（8–72 位）</span><input id="resetPassInput" type="text" minlength="8" maxlength="72" autocomplete="new-password" placeholder="输入新密码"></label></div>' +
          '<div class="modal-foot"><button class="btn btn-ghost" type="button" data-close-modal>取消</button><button class="btn btn-primary" id="resetPassSubmit" type="button">确认重置论坛密码</button></div>');
        $('#resetPassSubmit').addEventListener('click', async function () {
          var pw = $('#resetPassInput').value;
          if (pw.length < 8) { toast('密码至少 8 位', 'warn'); return; }
          var btn = $('#resetPassSubmit'); setLoading(btn, true, '保存中…');
          try { await api('/users', { method: 'POST', body: { action: 'password', id: id, password: pw } }); closeModal(); toast('论坛账号密码已重置'); }
          catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
        });
      });
    });
  }

  /* ---------------- analytics ---------------- */
  async function renderAnalytics() {
    var d = await api('/analytics');
    var tr = d.traffic || {};
    var today = tr.today || {}, d7 = tr.totals7d || {}, tot = tr.totals || {};
    var days = tr.days || [];
    var maxPv = Math.max.apply(null, days.map(function (x) { return x.pv || 0; }).concat([1]));
    var daysHtml = days.length ? days.slice().reverse().map(function (x) {
      var pct = Math.max(2, Math.round((x.pv || 0) / maxPv * 100));
      return '<div class="bar-row"><span>' + esc(x.date) + '</span><div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div><span class="bar-num">' + (x.pv || 0) + ' PV · ' + (x.uv || 0) + ' UV</span></div>';
    }).join('') : emptyRow('暂无访问数据');
    var tops = tr.topPages || [];
    var maxTop = Math.max.apply(null, tops.map(function (x) { return x.pv || 0; }).concat([1]));
    var topsHtml = tops.length ? tops.map(function (x) {
      var pct = Math.max(2, Math.round((x.pv || 0) / maxTop * 100));
      return '<div class="bar-row"><span class="truncate" title="' + esc(x.path) + '">' + esc(x.path) + '</span><div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div><span class="bar-num">' + (x.pv || 0) + '</span></div>';
    }).join('') : emptyRow('暂无数据');
    var refs = tr.referers || [];
    var maxRef = Math.max.apply(null, refs.map(function (x) { return x.hits || 0; }).concat([1]));
    var refsHtml = refs.length ? refs.map(function (x) {
      var pct = Math.max(2, Math.round((x.hits || 0) / maxRef * 100));
      return '<div class="bar-row"><span class="truncate" title="' + esc(x.host) + '">' + esc(x.host) + '</span><div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div><span class="bar-num">' + (x.hits || 0) + '</span></div>';
    }).join('') : emptyRow('暂无外部来源数据');
    var evNames = ['download_click', 'share_create', 'share_visit', 'utm_visit', 'first_success'];
    var evLabel = { download_click: '下载点击', share_create: '创建分享', share_visit: '分享回流', utm_visit: 'UTM 来源访问', first_success: '首次成功（自报）' };
    var evTotals = (tr.events && tr.events.totals7d) || {};
    var evWindow = (tr.events && tr.events.window) || {};
    var maxEv = Math.max.apply(null, evNames.map(function (n) { return evTotals[n] || 0; }).concat([1]));
    var evHtml = evNames.map(function (n) {
      var val = evTotals[n] || 0;
      var pct = Math.max(2, Math.round(val / maxEv * 100));
      return '<div class="bar-row"><span class="truncate" title="' + esc(evLabel[n]) + '">' + esc(evLabel[n]) + '</span><div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div><span class="bar-num">' + val + ' / 窗口 ' + (evWindow[n] || 0) + '</span></div>';
    }).join('');
    var dl = (tr.downloads && tr.downloads.window) || {};
    var dlKeys = Object.keys(dl);
    var dlHtml = dlKeys.length ? dlKeys.map(function (k) {
      return '<div class="kv-row"><span>' + esc(k) + '</span><b>' + esc(dl[k]) + '</b></div>';
    }).join('') : emptyRow('暂无下载点击');
    var utmList = (tr.utm && tr.utm.top) || [];
    var utmHtml = utmList.length ? utmList.map(function (x) {
      return '<div class="kv-row"><span class="truncate" title="' + esc(x.key) + '">' + esc(x.source || '-') + ' / ' + esc(x.medium || '-') + ' / ' + esc(x.campaign || '-') + '</span><b>' + esc(x.hits) + '</b></div>';
    }).join('') : emptyRow('暂无 UTM 来源');
    var eng = d.engine;
    var engHtml = eng ? '<div class="engine-grid"><div class="engine-cell">运行状态<b>在线</b></div><div class="engine-cell">版本<b>' + esc(eng.version || '—') + '</b></div><div class="engine-cell">能力目录<b>' + esc(eng.catalog_items || 0) + '</b></div><div class="engine-cell">图库条目<b>' + esc(eng.gallery_items || 0) + '</b></div><div class="engine-cell">用户画像<b>' + esc(eng.personas || 0) + '</b></div></div>' : '<span class="pill pill-red">引擎离线</span>';

    $('#viewRoot').innerHTML =
      '<div class="stat-grid" style="margin-top:0;margin-bottom:18px">' +
      '<div class="stat teal"><div class="label">今日 PV</div><div class="value">' + (today.pv || 0) + '</div><div class="delta">今日 UV ' + (today.uv || 0) + ' · 论坛 PV ' + (today.forumPv || 0) + '</div></div>' +
      '<div class="stat blue"><div class="label">今日站点 PV</div><div class="value">' + (today.sitePv || 0) + '</div><div class="delta">不含论坛页面与机器人</div></div>' +
      '<div class="stat amber"><div class="label">近 7 日 PV</div><div class="value">' + (d7.pv || 0) + '</div><div class="delta">近 7 日 UV ' + (d7.uv || 0) + '</div></div>' +
      '<div class="stat"><div class="label">统计窗口访客</div><div class="value">' + (tot.visitors || 0) + '</div><div class="delta">请求数 ' + (tot.requests || 0) + ' · 窗口 ' + (tr.windowDays || 14) + ' 天</div></div>' +
      '</div>' +
      '<div class="card" style="margin-bottom:18px"><div class="card-head"><div><h2>转化事件漏斗</h2><p>近 7 日事件数 / 近 14 日窗口事件数 · 下载点击、分享创建、分享回流、UTM 来源访问、首次成功自报</p></div></div>' + evHtml + '</div>' +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>下载点击明细</h2><p>按下载项统计（窗口）</p></div></div>' + dlHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h2>UTM 来源</h2><p>按 source / medium / campaign 聚合（窗口）</p></div></div>' + utmHtml + '</div></div>' +
      '<div class="card" style="margin-bottom:18px"><div class="card-head"><div><h2>Z 系推荐引擎状态</h2><p>Z.Learn.Recommend 本机服务健康检查</p></div></div>' + engHtml + '</div>' +
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>每日访问趋势</h2><p>近 ' + (tr.windowDays || 14) + ' 天页面浏览与访客</p></div></div>' + daysHtml + '</div>' +
      '<div class="stack"><div class="card"><div class="card-head"><div><h2>热门页面</h2><p>按 PV 排序</p></div></div>' + topsHtml + '</div>' +
      '<div class="card"><div class="card-head"><div><h2>外部来源</h2><p>从外部站点跳转进入的来源域名</p></div></div>' + refsHtml + '</div></div>' +
      '</div>' +
      '<div class="card" style="margin-top:18px"><div class="small muted">统计口径：每日 PV/UV 与转化事件落盘 data/traffic-daily.json（保留 ' + ((tr.persistence && tr.persistence.retentionDays) || 90) + ' 天），重启或 access.log 轮转不归零；UV 只保存匿名访客 ID 的当日加盐哈希，不保存原始 IP，也不加载第三方统计脚本。最近落盘：' + esc((tr.persistence && tr.persistence.updatedAt) || '—') + '；当前来源：' + esc(tr.source || 'access.log') + '。</div></div>';
  }

  /* ---------------- contact（联系站长：接收账号 + 永久留言历史） ---------------- */
  function contactStatusLabel(st) {
    if (st === 'new') return ['新留言', 'pill-amber'];
    if (st === 'read') return ['已读', ''];
    if (st === 'replied') return ['已回复', 'pill-green'];
    return ['已归档', ''];
  }

  async function renderContact() {
    var page = (state.contact && state.contact.page) || 1;
    var d = await api('/contact?page=' + page + '&limit=10');
    var owner = d.owner || null;
    var h = d.history || { page: 1, totalPages: 1, total: 0, items: [] };
    state.contact.page = h.page || 1;

    var ownerHtml;
    if (owner) {
      ownerHtml = '<div class="list-item"><div class="list-main"><div class="list-title">当前接收账号：<span class="code-chip">' + esc(owner.username) + '</span> ' + esc(owner.displayName || '') + '（用户 #' + owner.userId + '）</div>' +
        '<div class="list-sub">绑定时间 ' + esc(fmtTime(owner.boundAt)) + ' · 来源 ' + esc(owner.boundBy || '—') + '。访客新留言会直接以站内消息发到该社区账号，并在站内任意页面弹出通知，同时永久保存在下方「留言历史」。</div></div>' +
        '<div class="actions"><button class="btn btn-xs btn-ghost" type="button" id="contactTestBtn">发送站内消息测试</button><button class="btn btn-xs btn-danger" type="button" id="contactUnbindBtn">解除绑定</button></div></div>';
    } else {
      ownerHtml = '<div class="list-item"><div class="list-main"><div class="list-title">尚未绑定接收账号</div><div class="list-sub">在下面选择接收留言的社区账号并点「绑定为接收账号」；绑定后访客留言会直接进入该账号站内消息并弹出通知。也可以登录后在个人中心 /profile.html#contact-owner 设置。</div></div></div>';
    }
    var accOpts = (d.accounts || []).map(function (a) {
      return '<option value="' + a.id + '"' + (a.isOwner ? ' selected' : '') + '>#' + a.id + ' ' + esc(a.username) + (a.displayName ? '（' + esc(a.displayName) + '）' : '') + (a.qqMasked ? ' · QQ ' + esc(a.qqMasked) : '') + (a.role === 'admin' ? ' · 管理员' : '') + '</option>';
    }).join('');
    var formHtml = '<form id="contactBindForm"><label class="field"><span>选择站长的社区账号（站长本人也是社区成员）</span><select name="userId" required>' +
      '<option value="">请选择账号…</option>' + accOpts + '</select></label>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">' + (owner ? '改绑到该账号' : '绑定为接收账号') + '</button></div></form>';

    var items = h.items || [];
    var listHtml = items.length ? items.map(function (m) {
      var sl = contactStatusLabel(m.status);
      return '<div class="card" style="margin-bottom:14px" data-contact-id="' + m.id + '">' +
        '<div class="card-head" style="margin-bottom:6px"><div><h2 style="font-size:16px">#' + m.id + ' · ' + esc(m.subject || '（无主题）') + '</h2>' +
        '<p>来自 <b>' + esc(m.name || '访客') + '</b>' + (m.email ? ' &lt;' + esc(m.email) + '&gt;' : '（未留邮箱）') + ' · ' + esc(fmtTime(m.at)) + '</p></div>' +
        '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' + (m.delivered ? '<span class="pill pill-green">已推送到账号</span>' : '<span class="pill">未绑定期间仅存档</span>') + '<span class="pill ' + sl[1] + '">' + sl[0] + '</span></div></div>' +
        '<div style="white-space:pre-wrap;line-height:1.8;font-size:14px">' + esc(m.message || '') + '</div>' +
        (m.replyBody ? '<div style="margin-top:10px;padding:10px 12px;border-radius:10px;background:#f6f8f6"><b>已回复内容（' + esc(fmtTime(m.repliedAt)) + '）</b><div style="white-space:pre-wrap;margin-top:4px">' + esc(m.replyBody) + '</div></div>' : '') +
        '<div class="small muted" style="margin-top:10px">信箱状态：' + (m.inMailbox ? '仍在站长留言后台信箱（/forum/admin/mailbox）' : '信箱记录已清理，本条由永久档案保留') + '</div>' +
        '</div>';
    }).join('') : emptyRow('暂无留言历史。访客通过「联系站长」提交的留言会永久保存在这里（只增不删）。');

    var pager = '<div style="display:flex;gap:10px;align-items:center;justify-content:center;margin:8px 0 2px">' +
      '<button class="btn btn-sm btn-ghost" type="button" id="contactPrevBtn"' + (h.page <= 1 ? ' disabled' : '') + '>上一页</button>' +
      '<span class="small muted">第 ' + h.page + ' / ' + h.totalPages + ' 页 · 共 ' + h.total + ' 条</span>' +
      '<button class="btn btn-sm btn-ghost" type="button" id="contactNextBtn"' + (h.page >= h.totalPages ? ' disabled' : '') + '>下一页</button></div>';

    var ch = d.channels || {};
    var mail = ch.mail || {};
    var sms = ch.sms || {};
    var mailBadge = mail.smtpConfigured ? '<span class="pill pill-green">SMTP 已配置</span>' : (mail.hasPass ? '<span class="pill pill-amber">SMTP 已暂停</span>' : '<span class="pill pill-amber">SMTP 未配置</span>');
    var mailCounts = mail.counts || {};
    var mailStatusText;
    if (mail.smtpConfigured) mailStatusText = '发件 SMTP：' + esc(mail.host) + ':' + esc(String(mail.port || '')) + (mail.secure ? ' SSL/TLS' : (mail.starttls ? ' STARTTLS' : '')) + ' · 发件地址 ' + esc(mail.fromEmail || mail.from || '—') + ' · 密码已保存';
    else if (mail.hasPass) mailStatusText = '已保存 SMTP 参数与密码，但当前为停用/暂停状态，邮件只入队不真实外发。在下方把「启用状态」改为启用并保存即可。';
    else mailStatusText = '尚未配置：展开下方「SMTP 发件配置」，填写 SMTP 主机、端口、发件账号与密码并保存即生效，无需重启。';
    var mailFormHtml = '<details class="mail-config-box" style="margin:8px 0 2px"><summary style="cursor:pointer;font-weight:600;font-size:13px">SMTP 发件配置（自建本地邮件服务器 / 可修改）</summary>' +
      '<form id="mailConfigForm" style="margin-top:10px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">' +
      '<label class="field"><span>SMTP 主机</span><input name="host" value="' + esc(mail.host || '127.0.0.1') + '" placeholder="127.0.0.1" required></label>' +
      '<label class="field"><span>端口</span><input name="port" type="number" value="' + esc(String(mail.port || 587)) + '" required></label>' +
      '<label class="field"><span>发件账号</span><input name="user" value="' + esc(mail.user || '') + '" placeholder="noreply@__SITE_HOST__"></label>' +
      '<label class="field"><span>SMTP 密码（留空保持不变）</span><input name="pass" type="password" autocomplete="new-password" placeholder="' + (mail.hasPass ? '已保存，留空则保持不变' : '填写邮箱账号密码') + '"></label>' +
      '<label class="field"><span>发件邮箱</span><input name="fromEmail" value="' + esc(mail.fromEmail || mail.from || '') + '" placeholder="noreply@__SITE_HOST__" required></label>' +
      '<label class="field"><span>发件人显示名</span><input name="fromName" value="' + esc(mail.fromName || 'Z-Studio 社区') + '"></label>' +
      '<label class="field"><span>站长收件邮箱（新留言通知发到这里）</span><input name="masterEmail" value="' + esc(mail.masterEmail || '') + '" placeholder="webmaster@__SITE_HOST__"></label>' +
      '<label class="field"><span>启用状态</span><select name="enabled"><option value="1"' + (mail.enabled !== false ? ' selected' : '') + '>启用真实外发</option><option value="0"' + (mail.enabled === false ? ' selected' : '') + '>停用（只入队不发送）</option></select></label>' +
      '<div style="grid-column:1/-1;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button class="btn btn-primary btn-sm" type="submit">保存 SMTP 配置</button><span class="small muted">填写 SMTP 主机、端口、发件账号与密码并保存；保存后 1 分钟内自动补发积压邮件，无需重启。</span></div></form></details>';
    var channelsHtml = '<div class="card" id="contact-channels-card" style="margin-top:18px"><div class="card-head"><div><h2>通知通道（邮件为主）</h2><p>收到「联系站长」留言时给站长邮箱发一封通知邮件（站内消息由上方接收账号推送）</p></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">邮箱通知 ' + mailBadge + '</div>' +
      '<div class="list-sub">' + mailStatusText + ' · 站长收件地址：' + esc(mail.masterEmail || '—') + ' · 邮件队列：已发 ' + esc(String(mailCounts.sent || 0)) + ' / 待发 ' + esc(String((mailCounts.waiting_smtp || 0) + (mailCounts.queued || 0))) + ' / 失败 ' + esc(String(mailCounts.failed || 0)) + '</div>' + mailFormHtml + '</div>' +
      '<div class="actions"><button class="btn btn-xs btn-ghost" type="button" id="contactTestMailBtn"' + (mail.smtpConfigured ? '' : ' disabled') + '>发送测试邮件</button><button class="btn btn-xs btn-ghost" type="button" id="contactMailRetryBtn">重试邮件队列</button></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">短信通知 <span class="pill">已停用（按要求改走邮件）</span></div>' +
      '<div class="list-sub">站长决定不注册短信服务，统一使用电子邮件通知；短信代码保留但未配置，不会发送任何短信。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">通知规则</div><div class="list-sub">访客提交「联系站长」后：① 留言入信箱 + 永久档案；② 邮件通知站长（收件地址=站长收件邮箱，SMTP 启用后真实外发，未配置/停用时留在队列，配好后自动补发）；③ 若访客留了邮箱，给访客发一封确认回执；④ 绑定站长账号后进站内消息并全站弹窗。</div></div></div></div>';

    $('#viewRoot').innerHTML =
      '<div class="grid-2">' +
      '<div class="card" id="contact-owner-card"><div class="card-head"><div><h2>联系站长 · 接收账号</h2><p>站点管理员在后台把接收留言的社区账号设为「联系站长」的接收账号</p></div>' + (owner ? '<span class="pill pill-green">已绑定</span>' : '<span class="pill">未绑定</span>') + '</div>' +
      ownerHtml + formHtml +
      '<div class="list-item"><div class="list-main"><div class="list-title">绑定规则</div><div class="list-sub">① 这里与个人中心 /profile.html#contact-owner 都可以设置；② 仅站点管理员可绑定为「联系站长」接收账号；③ 绑定后每条留言同时进入后台信箱、邮件通知与账号站内消息。</div></div></div>' +
      '</div>' +
      '<div class="card"><div class="card-head"><div><h2>说明</h2></div><span class="pill">永久档案 ' + h.total + ' 条</span></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">留言历史只增不删</div><div class="list-sub">每条「联系站长」留言都会写入独立档案 site-data/contact-history.json，后台没有删除入口；即使在站长留言后台信箱里删除某条留言，这里与站长账号内的留言历史仍然保留，可随时回读。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">站长账号内查看</div><div class="list-sub">绑定站长账号后，站长登录即可在全站任意页面看到新消息弹出通知；点击通知或进入个人中心「我的关注」页（/profile.html#contact-owner）可回读全部留言历史；站内消息页 /im.html 也会收到「联系站长留言」的会话。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">邮件与信箱</div><div class="list-sub">站长留言后台信箱：<a href="/forum/admin/mailbox" target="_blank" rel="noopener">/forum/admin/mailbox</a>（可按编号查看、回复留言；删除只影响信箱本身，不影响永久档案）。</div></div></div>' +
      '</div></div>' +
      channelsHtml +
      '<div class="card" style="margin-top:18px"><div class="card-head"><div><h2>留言历史</h2><p>按编号倒序 · 永久保存 · 无删除操作</p></div></div>' +
      listHtml + pager + '</div>';

    var bf = $('#contactBindForm');
    if (bf) bf.addEventListener('submit', async function (e) {
      e.preventDefault();
      var sel = e.currentTarget.querySelector('select[name="userId"]');
      var uid = sel ? parseInt(sel.value, 10) : 0;
      if (!uid) { toast('请选择要绑定的社区账号', 'warn'); return; }
      var btn = e.currentTarget.querySelector('button[type="submit"]');
      setLoading(btn, true, '绑定中…');
      try {
        await api('/contact', { method: 'POST', body: { action: 'bind', userId: uid } });
        toast('已绑定接收账号');
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(btn, false); }
    });
    var tb = $('#contactTestBtn');
    if (tb) tb.addEventListener('click', async function () {
      setLoading(tb, true, '发送中…');
      try {
        await api('/contact', { method: 'POST', body: { action: 'test' } });
        toast('已发送一条站内消息测试，请登录该账号查看');
        setLoading(tb, false);
      } catch (err) { toast(err.message, 'error'); setLoading(tb, false); }
    });
    var ub = $('#contactUnbindBtn');
    if (ub) ub.addEventListener('click', async function () {
      if (!confirm('确认解除「联系站长」接收账号绑定？解除后新留言不再推送到账号站内消息（仍进入信箱与永久档案）。')) return;
      setLoading(ub, true, '…');
      try {
        await api('/contact', { method: 'POST', body: { action: 'unbind' } });
        toast('已解除绑定');
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(ub, false); }
    });
    var mcf = $('#mailConfigForm');
    if (mcf) mcf.addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var fd = new FormData(f);
      var cfgBody = {
        host: fd.get('host'), port: parseInt(fd.get('port'), 10) || 587,
        user: fd.get('user'), fromEmail: fd.get('fromEmail'), fromName: fd.get('fromName'),
        masterEmail: fd.get('masterEmail'), enabled: fd.get('enabled') === '1'
      };
      var pv = String(fd.get('pass') || '');
      if (pv !== '') cfgBody.pass = pv;
      var sbtn = f.querySelector('button[type="submit"]');
      setLoading(sbtn, true, '保存中…');
      try {
        await api('/contact', { method: 'POST', body: { action: 'save_mail_config', config: cfgBody } });
        toast('SMTP 配置已保存；启用后将自动尝试补发队列邮件');
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(sbtn, false); }
    });
    var tmb = $('#contactTestMailBtn');
    if (tmb) tmb.addEventListener('click', async function () {
      setLoading(tmb, true, '发送中…');
      try {
        var r = await api('/contact', { method: 'POST', body: { action: 'test_mail' } });
        toast('测试邮件已入队（' + ((r.mail && r.mail.to) || '站长邮箱') + '），稍后到邮箱查看');
        setLoading(tmb, false);
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(tmb, false); }
    });
    var mrb = $('#contactMailRetryBtn');
    if (mrb) mrb.addEventListener('click', async function () {
      setLoading(mrb, true, '重试中…');
      try {
        var rr = await api('/contact', { method: 'POST', body: { action: 'mail_retry' } });
        var cc = (rr.status && rr.status.counts) || {};
        toast('邮件队列已重试：已发 ' + (cc.sent || 0) + ' / 待发 ' + ((cc.waiting_smtp || 0) + (cc.queued || 0)) + ' / 失败 ' + (cc.failed || 0));
        setLoading(mrb, false);
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(mrb, false); }
    });
    var tsb = $('#contactTestSmsBtn');
    if (tsb) tsb.addEventListener('click', async function () {
      setLoading(tsb, true, '发送中…');
      try {
        var sr = await api('/contact', { method: 'POST', body: { action: 'test_sms' } });
        toast('测试短信已提交发送 → ' + ((sr.sms && sr.sms.phoneMasked) || '站长手机号'));
        setLoading(tsb, false);
        await renderContact();
      } catch (err) { toast(err.message, 'error'); setLoading(tsb, false); }
    });
    var pb = $('#contactPrevBtn');
    if (pb) pb.addEventListener('click', function () { if (state.contact.page > 1) { state.contact.page -= 1; renderContact(); } });
    var nb = $('#contactNextBtn');
    if (nb) nb.addEventListener('click', function () { if (state.contact.page < h.totalPages) { state.contact.page += 1; renderContact(); } });
  }

  /* ---------------- settings ---------------- */
  async function renderSettings() {
    var d = await api('/audit?limit=150');
    var logs = d.items || [];
    var rows = logs.length ? logs.map(function (a) {
      return '<tr><td class="small">' + esc(fmtTime(a.t)) + '</td><td><span class="pill">' + esc(a.action) + '</span></td><td>' + esc(a.summary) + '</td></tr>';
    }).join('') : '<tr><td colspan="3">' + emptyRow('暂无操作记录') + '</td></tr>';

    $('#viewRoot').innerHTML =
      '<div class="grid-2">' +
      '<div class="card"><div class="card-head"><div><h2>修改后台管理口令</h2><p>这里修改的是 /admin/ 后台管理口令（与论坛账号密码相互独立）；修改后下次登录使用新口令，当前会话保持有效</p></div><span class="pill pill-green">安全</span></div>' +
      '<form id="passwordForm"><label class="field"><span>当前口令</span><input name="current" type="password" autocomplete="current-password" required></label>' +
      '<div class="form-row"><label class="field"><span>新口令（至少 10 位）</span><input name="next" type="password" minlength="10" autocomplete="new-password" required></label><label class="field"><span>确认新口令</span><input name="confirm" type="password" minlength="10" autocomplete="new-password" required></label></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">保存新口令</button></div></form></div>' +
      '<div class="card"><div class="card-head"><div><h2>安全与运行说明</h2><p>运营后台的访问和留痕方式</p></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">独立入口</div><div class="list-sub">__SITE_ORIGIN__/admin/，只通过独立管理口令登录；论坛账号密码不能登录此处，生产环境强制 HTTPS。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">会话与 CSRF</div><div class="list-sub">12 小时签名会话 Cookie（HttpOnly / SameSite=Strict）；所有写操作要求 CSRF 校验。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">操作审计</div><div class="list-sub">登录、发布、删帖、改内容、邀请码、用户与口令修改全部写入审计日志。</div></div></div>' +
      '<div class="list-item"><div class="list-main"><div class="list-title">与 zops 共用数据</div><div class="list-sub">后台与本地 zops 命令行操作同一套论坛数据、动态内容与图库数据，可交叉使用。</div></div></div>' +
      '</div></div>' +
      '<div class="card card-pad-0" style="margin-top:18px"><div class="card-head" style="padding:16px 18px 4px;margin-bottom:4px"><div><h2>操作审计记录</h2><p>最近 ' + logs.length + ' 条（最多显示 150 条）</p></div></div><div class="table-wrap"><table class="table"><thead><tr><th style="width:150px">时间</th><th style="width:170px">动作</th><th>说明</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';

    $('#passwordForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var f = e.currentTarget;
      var btn = f.querySelector('button[type="submit"]');
      var fd = new FormData(f);
      if (String(fd.get('next') || '').length < 10) { toast('新口令至少 10 位', 'warn'); return; }
      if (fd.get('next') !== fd.get('confirm')) { toast('两次输入的新口令不一致', 'warn'); return; }
      setLoading(btn, true, '保存中…');
      try {
        await api('/password', { method: 'POST', body: { current: fd.get('current'), next: fd.get('next'), confirm: fd.get('confirm') } });
        toast('后台管理口令已更新，下次登录请用新口令');
        f.reset();
      } catch (err) { toast(err.message, 'error'); }
      finally { setLoading(btn, false); }
    });
  }

  var VIEWS = {
    overview: renderOverview,
    publish: renderPublish,
    analytics: renderAnalytics,
    content: renderContent,
    forum: renderForum,
    gallery: renderGallery,
    live: renderLive,
    invites: renderInvites,
    users: renderUsers,
    contact: renderContact,
    settings: renderSettings
  };

  /* ---------------- global bindings ---------------- */
  function init() {
    $('#loginForm').addEventListener('submit', onLoginSubmit);
    $('#logoutBtn').addEventListener('click', logout);
    $('#refreshBtn').addEventListener('click', function () { navigate(state.view, false); });
    $('#menuBtn').addEventListener('click', function () {
      $('#sidebar').classList.toggle('open');
      $('#sidebarBackdrop').classList.toggle('show');
    });
    $('#sidebarBackdrop').addEventListener('click', closeSidebar);
    $('#mainNav').addEventListener('click', function (e) {
      var btn = e.target.closest('.nav-item');
      if (!btn) return;
      navigate(btn.dataset.view);
    });
    window.addEventListener('hashchange', function () {
      var v = (location.hash || '').replace(/^#\/?/, '') || 'overview';
      if (VIEW_META[v] && v !== state.view && state.csrf) navigate(v, false);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });
    boot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
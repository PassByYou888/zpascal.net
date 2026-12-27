/*!
 * Z-Studio 个人中心：站点推送邮件订阅设置（zsite-push-mail.js）
 * - 接口：GET /api/auth/push-mail、POST /api/auth/push-mail
 * - 支持总开关、仅所选项目 / 全站所有推送（强提示大推送量）、项目搜索与多选
 */
(function () {
  'use strict';
  var ZU = window.ZUser;
  if (!ZU) return;
  var T = ZU.t, el = ZU.el;
  var mount = null;
  var S = {
    loading: true, error: '', busy: false, dirty: false,
    settings: { enabled: false, scope: 'selected', projects: [], updatedAt: '', email: '', hasEmail: false },
    projects: [], mailer: null, query: '', message: '', savedAt: '', loadedUid: 0
  };

  function say(text) { if (ZU.toast) ZU.toast(text); }
  function langIsEn() { return T('中', 'e') === 'e'; }
  function projectTitle(p) {
    if (langIsEn()) return p.title_en || p.title || p.key;
    return p.title || p.key;
  }
  function fmtWhen(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16).replace('T', ' ');
    function pad(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function btn(label, cls, onClick) {
    var b = el('button', 'zpm-btn' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function alertBox(kind, text) {
    var box = el('div', 'zpm-alert ' + kind);
    box.appendChild(el('span', 'zpm-alert-ico', kind.indexOf('warn') === 0 ? '!' : (kind === 'ok' ? '✓' : '×')));
    box.appendChild(el('span', 'zpm-alert-text', text));
    return box;
  }

  function load() {
    if (!mount) return;
    var user = ZU.state.user;
    if (!user) { S.loadedUid = 0; mount.innerHTML = ''; return; }
    S.loading = true; S.error = ''; S.dirty = false; S.message = '';
    render();
    ZU.api('GET', '/api/auth/push-mail').then(function (r) {
      S.loading = false;
      if (!r.ok) {
        S.error = (r.data && (r.data.message || r.data.error)) || T('读取邮件推送设置失败，请稍后重试。', 'Failed to load push mail settings. Please retry.');
        render();
        return;
      }
      var d = r.data || {};
      S.settings = Object.assign({ enabled: false, scope: 'selected', projects: [], updatedAt: '', email: '', hasEmail: false }, d.settings || {});
      S.settings.projects = Array.isArray(S.settings.projects) ? S.settings.projects.slice() : [];
      S.projects = Array.isArray(d.projects) ? d.projects : [];
      S.mailer = d.mailer || null;
      S.savedAt = S.settings.updatedAt || '';
      render();
      if (window.location.hash === '#mail-push') {
        try { mount.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
      }
    });
  }

  function save() {
    if (S.busy) return;
    var enabled = !!(S.settings.enabled);
    var scope = S.settings.scope === 'all' ? 'all' : 'selected';
    var projects = Array.isArray(S.settings.projects) ? S.settings.projects.slice() : [];
    if (!S.settings.hasEmail && enabled) {
      S.message = T('请先绑定邮箱后再开启邮件推送。', 'Please bind an email before enabling push mail.');
      say(S.message);
      render();
      return;
    }
    if (enabled && scope === 'selected' && !projects.length) {
      S.message = T('请至少选择一个项目，或把接收范围切换为「全站所有推送」。', 'Please select at least one project or switch scope to “All site pushes”.');
      say(S.message);
      render();
      return;
    }
    S.busy = true; S.message = '';
    render();
    ZU.api('POST', '/api/auth/push-mail', { enabled: enabled, scope: scope, projects: projects }, ZU.state.csrf).then(function (r) {
      S.busy = false;
      if (!r.ok) {
        S.message = (r.data && (r.data.message || r.data.error)) || T('保存失败，请稍后重试。', 'Save failed. Please retry.');
        say(S.message);
        render();
        return;
      }
      var d = r.data || {};
      S.settings = Object.assign({}, S.settings, d.settings || {});
      S.settings.projects = Array.isArray(S.settings.projects) ? S.settings.projects.slice() : [];
      S.dirty = false;
      S.message = d.message || T('已保存。', 'Saved.');
      S.savedAt = S.settings.updatedAt || new Date().toISOString();
      if (ZU.state.user) ZU.state.user.pushMail = S.settings;
      say(S.message);
      render();
      if (window.location.hash !== '#mail-push') {
        try { history.replaceState(null, '', '#mail-push'); } catch (e) {}
      }
    });
  }

  function setDirty() {
    S.dirty = true;
    S.message = T('有未保存的更改，点击「保存设置」后生效。', 'Unsaved changes — click “Save settings” to apply.');
    updateStatus();
  }

  function updateStatus() {
    if (!mount) return;
    var st = mount.querySelector('[data-zpm-status]');
    if (!st) return;
    st.textContent = S.busy ? T('正在保存…', 'Saving…') : (S.message || (S.savedAt ? T('上次保存：' + fmtWhen(S.savedAt), 'Last saved: ' + fmtWhen(S.savedAt)) : ''));
    st.classList.toggle('is-dirty', !!S.dirty);
  }

  function updateSelectedMeta() {
    if (!mount) return;
    var count = S.settings.projects.length;
    var meta = mount.querySelector('[data-zpm-count]');
    if (meta) meta.textContent = T('已选 ' + count + ' / ' + S.projects.length + ' 个项目', count + ' / ' + S.projects.length + ' selected');
    var saveBtn = mount.querySelector('[data-zpm-save]');
    if (saveBtn) saveBtn.disabled = !!S.busy;
  }

  function buildProjectList(onChange) {
    var list = el('div', 'zpm-proj-list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', T('选择要接收推送的项目', 'Choose projects to receive push mail for'));
    if (!S.projects.length) {
      list.appendChild(el('div', 'zpm-empty', T('暂无可选项目。', 'No projects available.')));
      return list;
    }
    var selected = new Set(S.settings.projects);
    S.projects.slice().sort(function (a, b) {
      return projectTitle(a).localeCompare(projectTitle(b), langIsEn() ? 'en' : 'zh-CN');
    }).forEach(function (p) {
      var row = el('label', 'zpm-proj');
      row.setAttribute('data-zpm-proj', p.key);
      var hay = (p.title + ' ' + (p.title_en || '') + ' ' + p.key + ' ' + (p.slug || '') + ' ' + (p.repo || '') + ' ' + (p.domain || '')).toLowerCase();
      row.setAttribute('data-search', hay);
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = p.key;
      cb.checked = selected.has(p.key);
      cb.setAttribute('data-zpm-check', p.key);
      cb.addEventListener('change', function () {
        if (cb.checked) { if (S.settings.projects.indexOf(p.key) < 0) S.settings.projects.push(p.key); }
        else S.settings.projects = S.settings.projects.filter(function (k) { return k !== p.key; });
        updateSelectedMeta();
        setDirty();
        if (onChange) onChange();
      });
      row.appendChild(cb);
      var main = el('span', 'zpm-proj-main');
      main.appendChild(el('b', 'zpm-proj-title', projectTitle(p)));
      var sub = el('span', 'zpm-proj-sub', p.key + (p.domain ? ' · ' + p.domain : '') + (p.repo ? ' · ' + p.repo.replace(/^https?:\/\/github\.com\//i, 'github:') : ''));
      main.appendChild(sub);
      row.appendChild(main);
      list.appendChild(row);
    });
    return list;
  }

  function filterList(q) {
    if (!mount) return 0;
    var needle = String(q || '').trim().toLowerCase();
    var shown = 0;
    Array.prototype.slice.call(mount.querySelectorAll('[data-zpm-proj]')).forEach(function (row) {
      var ok = !needle || (row.getAttribute('data-search') || '').indexOf(needle) >= 0;
      row.hidden = !ok;
      if (ok) shown += 1;
    });
    var info = mount.querySelector('[data-zpm-visible]');
    if (info) info.textContent = needle ? T('筛选出 ' + shown + ' 个项目', shown + (shown === 1 ? ' project matches' : ' projects match')) : '';
    return shown;
  }

  function render() {
    if (!mount) return;
    mount.innerHTML = '';
    if (!ZU.state.user) return;

    var panel = el('section', 'pid-panel zpm-panel');
    panel.id = 'mail-push';
    var head = el('div', 'pid-head');
    head.appendChild(el('span', 'pid-kicker', T('邮件推送设置 · SITE PUSH MAIL', 'MAIL SUBSCRIPTION · SITE PUSH MAIL')));
    head.appendChild(el('h2', 'pid-title', T('把站点推送转发到我的邮箱', 'Forward site push updates to my email')));
    head.appendChild(el('p', 'zpm-lead', T('打开后，站点每次发布新的推送（项目动态、更新、消息与截图）时，会按你选择的范围转发一封邮件到账号绑定的邮箱。默认关闭，只有你自己保存后才会生效。', 'When enabled, each new site push (project updates, messages and screenshots) is forwarded to your account email according to the scope you choose. Off by default; it only takes effect after you save.')));
    panel.appendChild(head);

    if (S.error) {
      panel.appendChild(alertBox('err', S.error));
      var retryWrap = el('div', 'zpm-foot');
      retryWrap.appendChild(btn(T('重试', 'Retry'), 'primary', load));
      panel.appendChild(retryWrap);
      mount.appendChild(panel);
      return;
    }
    if (S.loading) {
      panel.appendChild(el('div', 'zpm-loading', T('正在读取邮件推送设置…', 'Loading push mail settings…')));
      mount.appendChild(panel);
      return;
    }

    var s = S.settings;
    // 邮箱状态
    var mailRow = el('div', 'zpm-email-row' + (s.hasEmail ? '' : ' is-missing'));
    var mailText = el('div', 'zpm-email-text');
    mailText.appendChild(el('b', '', T('接收邮箱', 'Delivery email')));
    mailText.appendChild(el('span', '', s.hasEmail ? s.email : T('当前账号尚未绑定邮箱', 'No email bound to this account yet')));
    mailRow.appendChild(mailText);
    if (s.hasEmail) {
      mailRow.appendChild(el('span', 'zpm-email-ok', T('已绑定', 'Bound')));
    } else {
      var bindLink = el('a', 'zpm-link', T('前往我的主页 → 联系邮箱 去绑定', 'Go to My Home → Email to bind'));
      bindLink.href = '/forum/me#email';
      mailRow.appendChild(bindLink);
    }
    panel.appendChild(mailRow);

    if (!s.hasEmail) {
      panel.appendChild(alertBox('warn', T('未绑定邮箱时无法接收推送邮件。请先在「我的主页 → 联系邮箱」填写并保存邮箱。', 'Push mail cannot be delivered without an email. Please bind and save an email in “My Home → Email” first.')));
    }
    if (S.mailer && S.mailer.smtpConfigured === false) {
      panel.appendChild(alertBox('warn', T('站点发信服务当前未就绪，保存设置不会丢失，但邮件可能延迟发送。', 'The site mailer is currently unavailable. Your settings are kept, but delivery may be delayed.')));
    }

    // 总开关
    var switchRow = el('div', 'zpm-switch-row');
    var swLabel = el('label', 'zpm-switch');
    var swInput = document.createElement('input');
    swInput.type = 'checkbox';
    swInput.checked = !!s.enabled;
    swInput.disabled = !s.hasEmail;
    swInput.setAttribute('data-zpm-enabled', '');
    swInput.setAttribute('aria-label', T('开启站点推送邮件', 'Enable site push mail'));
    swInput.addEventListener('change', function () {
      s.enabled = swInput.checked;
      setDirty();
      render();
    });
    var slider = el('span', 'zpm-slider');
    swLabel.appendChild(swInput);
    swLabel.appendChild(slider);
    var swText = el('div', 'zpm-switch-text');
    swText.appendChild(el('b', '', T('开启站点推送邮件转发', 'Enable site push mail forwarding')));
    swText.appendChild(el('span', '', T('关闭后不会收到任何推送邮件，站内消息和网页内容不受影响。', 'When off, no push mail is sent; in-site messages and site content are unaffected.')));
    switchRow.appendChild(swLabel);
    switchRow.appendChild(swText);
    var swState = el('span', 'zpm-switch-state' + (s.enabled ? ' on' : ''), s.enabled ? T('已开启', 'On') : T('已关闭', 'Off'));
    switchRow.appendChild(swState);
    panel.appendChild(switchRow);

    var body = el('div', 'zpm-body' + (s.enabled ? '' : ' is-muted'));
    // 范围选择
    var scopeLabel = el('div', 'zpm-section-label', T('接收范围', 'Delivery scope'));
    body.appendChild(scopeLabel);
    var opts = el('div', 'zpm-scope-grid');
    function scopeCard(val, title, desc) {
      var lab = el('label', 'zpm-scope' + (s.scope === val ? ' active' : '') + (val === 'all' ? ' is-all' : ''));
      var radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'zpm-scope';
      radio.value = val;
      radio.checked = s.scope === val;
      radio.addEventListener('change', function () {
        if (!radio.checked) return;
        s.scope = val;
        setDirty();
        render();
      });
      lab.appendChild(radio);
      var txt = el('span', 'zpm-scope-txt');
      txt.appendChild(el('b', '', title));
      txt.appendChild(el('span', '', desc));
      lab.appendChild(txt);
      if (val === 'all') lab.appendChild(el('span', 'zpm-scope-tag', T('推送量大', 'High volume')));
      return lab;
    }
    opts.appendChild(scopeCard('selected', T('仅所选项目', 'Selected projects only'), T('只转发你在下方勾选的项目相关推送，推荐大多数用户使用。', 'Only pushes related to the projects you check below. Recommended for most users.')));
    opts.appendChild(scopeCard('all', T('全站所有推送', 'All site pushes'), T('站点收到的每一条推送都会转发到邮箱，包括所有项目的更新与截图。', 'Every push the site receives is forwarded, including updates and screenshots for all projects.')));
    body.appendChild(opts);

    if (s.scope === 'all') {
      var warn = alertBox('warn-strong', T('提醒：全站推送量可能非常大。站点每天可能产生大量项目动态与截图推送，选择全站意味着这些都会逐条发到你的邮箱，请确认邮箱容量和收件频率可以承受；也可以改为「仅所选项目」。', 'Warning: all-site pushes can be very high volume. The site may publish many project updates and screenshot pushes every day; choosing all-site sends each one to your inbox. Please make sure your mailbox can handle it, or switch to “Selected projects only”.'));
      warn.setAttribute('data-zpm-all-warning', '');
      body.appendChild(warn);
    } else {
      var wrap = el('div', 'zpm-projects-wrap');
      var ph = el('div', 'zpm-projects-head');
      ph.appendChild(el('div', 'zpm-section-label', T('选择要接收推送的项目', 'Choose projects to follow')));
      var count = el('span', 'zpm-count', '');
      count.setAttribute('data-zpm-count', '');
      ph.appendChild(count);
      wrap.appendChild(ph);
      var tools = el('div', 'zpm-tools');
      var search = el('input', 'zpm-search');
      search.type = 'search';
      search.placeholder = T('搜索项目名称、标识或仓库…', 'Search project name, key or repo…');
      search.setAttribute('aria-label', T('搜索项目', 'Search projects'));
      search.value = S.query;
      tools.appendChild(search);
      var visibleInfo = el('span', 'zpm-visible', '');
      visibleInfo.setAttribute('data-zpm-visible', '');
      tools.appendChild(visibleInfo);
      var selVisibleBtn = btn(T('全选当前筛选', 'Select shown'), 'ghost small', function () {
        var shown = filterList(search.value);
        Array.prototype.slice.call(wrap.querySelectorAll('[data-zpm-proj]')).forEach(function (row) {
          if (row.hidden) return;
          var cb = row.querySelector('input[type="checkbox"]');
          if (!cb || cb.checked) return;
          cb.checked = true;
          var k = cb.value;
          if (S.settings.projects.indexOf(k) < 0) S.settings.projects.push(k);
        });
        updateSelectedMeta();
        if (shown) setDirty();
      });
      tools.appendChild(selVisibleBtn);
      tools.appendChild(btn(T('清空已选', 'Clear selection'), 'ghost small', function () {
        S.settings.projects = [];
        Array.prototype.slice.call(wrap.querySelectorAll('input[type="checkbox"]')).forEach(function (cb) { cb.checked = false; });
        updateSelectedMeta();
        setDirty();
      }));
      wrap.appendChild(tools);
      var list = buildProjectList();
      wrap.appendChild(list);
      search.addEventListener('input', function () { S.query = search.value; filterList(search.value); });
      wrap.appendChild(el('p', 'zpm-hint', T('项目按名称排序；可搜索后批量勾选。一个项目推送带多个类别时，只要命中你选的项目即可收到邮件。', 'Projects are sorted by name; search then batch-select. If a push covers multiple categories, it is mailed as long as it matches a selected project.')));
      body.appendChild(wrap);
      // 渲染后恢复筛选
      if (S.query) { filterList(S.query); }
    }
    panel.appendChild(body);

    var foot = el('div', 'zpm-foot');
    var saveBtn = btn(S.busy ? T('正在保存…', 'Saving…') : T('保存设置', 'Save settings'), 'primary', save);
    saveBtn.setAttribute('data-zpm-save', '');
    saveBtn.disabled = !!S.busy;
    foot.appendChild(saveBtn);
    if (s.enabled && s.scope === 'all') foot.appendChild(el('span', 'zpm-foot-note', T('当前为全站订阅，保存后将逐条转发全站推送。', 'All-site subscription: every site push will be forwarded after saving.')));
    var status = el('span', 'zpm-status', '');
    status.setAttribute('data-zpm-status', '');
    status.setAttribute('aria-live', 'polite');
    foot.appendChild(status);
    panel.appendChild(foot);

    mount.appendChild(panel);
    updateSelectedMeta();
    updateStatus();
  }

  function init() {
    mount = document.querySelector('[data-push-mail]');
    if (!mount) return;
    ZU.onReady(function (st) {
      var u = st && st.user;
      if (u) { S.loadedUid = u.id; load(); }
      else { S.loadedUid = 0; mount.innerHTML = ''; }
    });
    window.addEventListener('zuser:ready', function (ev) {
      var u = ev.detail && ev.detail.user;
      if (!u) { S.loadedUid = 0; mount.innerHTML = ''; return; }
      if (u.id !== S.loadedUid) { S.loadedUid = u.id; load(); }
    });
    window.addEventListener('zuser:identity', function () {
      if (ZU.state.user) load();
    });
    window.addEventListener('hashchange', function () {
      if (window.location.hash === '#mail-push' && ZU.state.user) {
        try { mount.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
      }
    });
  }
  init();
})();

/* Z-Series General Model Library archive page — renders assets/zmodels.json (zh / en). */
(function () {
  'use strict';
  var LANG = (document.documentElement.getAttribute('data-lang') || 'zh') === 'en' ? 'en' : 'zh';
  var listEl = document.getElementById('zm-list');
  var projEl = document.getElementById('zmodels-projects');
  if (!listEl || !projEl) return;
  var searchEl = document.getElementById('zm-search');
  var taskEl = document.getElementById('zm-task');
  var projSelectEl = document.getElementById('zm-project');
  var summaryEl = document.getElementById('zm-summary');

  var TX = {
    zh: {
      allTasks: '全部任务', allProjects: '全部项目',
      searchPh: '搜索模型名、项目、作用或上游…',
      searchAria: '搜索模型', taskAria: '按任务类型筛选', projectAria: '按适用项目筛选',
      showModels: '查看模型', github: 'GitHub ↗', repoMissing: '暂无公开仓库',
      batch: function (b) { var d = b === 1 ? '2026-12-24' : (b === 5 ? '2026-12-26' : '2026-12-25'); return '第 ' + b + ' 批 · ' + d; },
      applicable: '适用项目与作用', origin: '原始发源地（上游）', license: '许可',
      files: ' 文件', download: '下载命令', copy: '复制', copied: '已复制',
      empty: '没有匹配的模型，试着清空筛选条件。',
      summary: function (shown, total) { return LANG === 'en' ? '' : '显示 ' + shown + ' / ' + total + ' 个模型'; },
      error: '模型档案数据加载失败，请稍后刷新重试。',
      projBtn: '查看模型', siteOnly: '站内入口'
    },
    en: {
      allTasks: 'All tasks', allProjects: 'All projects',
      searchPh: 'Search model, project, role or origin…',
      searchAria: 'Search models', taskAria: 'Filter by task type', projectAria: 'Filter by applicable project',
      showModels: 'Show models', github: 'GitHub ↗', repoMissing: 'No public repo yet',
      batch: function (b) { var d = b === 1 ? '2026-12-24' : (b === 5 ? '2026-12-26' : '2026-12-25'); return 'Batch ' + b + ' · ' + d; },
      applicable: 'APPLICABLE PROJECTS & ROLE', origin: 'UPSTREAM ORIGIN', license: 'License',
      files: ' files', download: 'Download command', copy: 'Copy', copied: 'Copied',
      empty: 'No model matches the current filters.',
      summary: function (shown, total) { return 'Showing ' + shown + ' / ' + total + ' models'; },
      error: 'Failed to load the model archive data. Please refresh and try again.',
      projBtn: 'Show models', siteOnly: 'Site entry'
    }
  }[LANG];

  var state = { q: '', task: '', project: '' };
  var DATA = null;
  var TOK_O = '__' + 'SITE_ORIGIN__', TOK_H = '__' + 'SITE_HOST__', TOK_P = '__' + 'SITE_';
  function resolveStr(s) {
    if (typeof s !== 'string' || s.indexOf(TOK_P) < 0) return s;
    var origin = location.origin, host = location.host;
    return s.split(TOK_O).join(origin).split(TOK_H).join(host);
  }
  function resolveDeep(o) {
    if (typeof o === 'string') return resolveStr(o);
    if (Array.isArray(o)) return o.map(resolveDeep);
    if (o && typeof o === 'object') { var r = {}; Object.keys(o).forEach(function (k) { r[k] = resolveDeep(o[k]); }); return r; }
    return o;
  }


  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function fmtSize(b) {
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GiB';
    if (b >= 1048576) return Math.round(b / 1048576) + ' MiB';
    if (b >= 1024) return Math.round(b / 1024) + ' KiB';
    return b + ' B';
  }
  function safeUrl(u) { return (typeof u === 'string' && /^https:\/\//.test(u)) ? u : ''; }
  function field(m, k) { return LANG === 'en' ? (m[k + '_en'] || m[k] || '') : (m[k] || ''); }
  function projectKeys(m) {
    var v = m && m.project_keys;
    if (Array.isArray(v)) return v;
    return v ? [String(v)] : [];
  }
  function applicableList(m) {
    var v = m && m.applicable;
    if (Array.isArray(v)) return v;
    return v && typeof v === 'object' ? [v] : [];
  }

  function renderProjects() {
    clear(projEl);
    var counts = {};
    DATA.models.forEach(function (m) {
      projectKeys(m).forEach(function (k) { counts[k] = (counts[k] || 0) + 1; });
    });
    DATA.projects.forEach(function (p) {
      var card = el('div', 'zm-proj-card');
      card.setAttribute('data-zm-project-card', p.key);
      var top = el('div', 'zm-proj-top');
      top.appendChild(el('b', '', LANG === 'en' ? p.en : p.zh));
      top.appendChild(el('span', 'zm-count', String(counts[p.key] || 0)));
      card.appendChild(top);
      card.appendChild(el('p', '', LANG === 'en' ? p.desc_en : p.desc_zh));
      var acts = el('div', 'zm-proj-acts');
      var btn = el('button', 'zm-chip-btn', TX.projBtn);
      btn.type = 'button';
      btn.setAttribute('data-zm-project', p.key);
      acts.appendChild(btn);
      var link = safeUrl(p.repo);
      if (link && (p.kind === 'repo' || p.kind === 'series')) {
        var a = el('a', '', TX.github);
        a.href = link; a.target = '_blank'; a.rel = 'noopener';
        acts.appendChild(a);
      } else if (p.kind === 'site') {
        var a2 = el('a', '', resolveStr(TOK_H) + ' ↗');
        a2.href = link || 'index.html';
        acts.appendChild(a2);
      } else {
        acts.appendChild(el('span', '', TX.repoMissing));
      }
      card.appendChild(acts);
      projEl.appendChild(card);
    });
  }

  function renderSelects() {
    clear(taskEl);
    var o0 = el('option', '', TX.allTasks); o0.value = ''; taskEl.appendChild(o0);
    DATA.tasks.forEach(function (t) {
      var o = el('option', '', LANG === 'en' ? t.en : t.zh);
      o.value = t.id;
      taskEl.appendChild(o);
    });
    clear(projSelectEl);
    var p0 = el('option', '', TX.allProjects); p0.value = ''; projSelectEl.appendChild(p0);
    DATA.projects.forEach(function (p) {
      var o = el('option', '', LANG === 'en' ? p.en : p.zh);
      o.value = p.key;
      projSelectEl.appendChild(o);
    });
    if (searchEl) {
      searchEl.placeholder = TX.searchPh;
      searchEl.setAttribute('aria-label', TX.searchAria);
    }
    taskEl.setAttribute('aria-label', TX.taskAria);
    projSelectEl.setAttribute('aria-label', TX.projectAria);
  }

  function matches(m) {
    if (state.task && m.task_id !== state.task) return false;
    if (state.project && projectKeys(m).indexOf(state.project) < 0) return false;
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    var hay = [m.name, m.display_name, m.display_name_en, m.summary, m.summary_en, m.upstream, m.upstream_en,
      m.license, m.license_display_zh, m.license_display_en, m.task, m.task_en, m.license_note, m.license_note_en];
    applicableList(m).forEach(function (a) { hay.push(a.project, a.project_en, a.role, a.role_en); });
    return hay.join(' \n ').toLowerCase().indexOf(q) >= 0;
  }

  function buildCard(m) {
    var card = el('article', 'zm-card');
    var head = el('div', 'zm-card-head');
    head.appendChild(el('span', 'zm-task-chip', LANG === 'en' ? m.task_en : m.task));
    head.appendChild(el('span', 'zm-batch', TX.batch(m.batch)));
    card.appendChild(head);
    card.appendChild(el('h3', '', LANG === 'en' ? m.display_name_en : m.display_name));

    var repo = el('div', 'zm-repo');
    repo.appendChild(el('code', '', m.repo));
    var msLink = safeUrl(m.url);
    if (msLink) {
      var a = el('a', '', 'ModelScope ↗'); a.href = msLink; a.target = '_blank'; a.rel = 'noopener';
      repo.appendChild(a);
    }
    card.appendChild(repo);
    card.appendChild(el('p', 'zm-summary', LANG === 'en' ? m.summary_en : m.summary));

    var block = el('div', 'zm-block');
    block.appendChild(el('h4', '', TX.applicable));
    var ul = el('ul');
    applicableList(m).forEach(function (ap) {
      var li = el('li');
      li.appendChild(el('b', '', LANG === 'en' ? ap.project_en : ap.project));
      li.appendChild(document.createTextNode((LANG === 'en' ? ' — ' : '：') + (LANG === 'en' ? ap.role_en : ap.role)));
      ul.appendChild(li);
    });
    block.appendChild(ul);
    card.appendChild(block);

    var origin = el('div', 'zm-origin');
    origin.appendChild(el('h4', '', TX.origin));
    origin.appendChild(el('div', '', LANG === 'en' ? m.upstream_en : m.upstream));
    var upLink = safeUrl(m.upstream_url);
    if (upLink) {
      var ua = el('a', '', upLink.replace(/^https:\/\//, ''));
      ua.href = upLink; ua.target = '_blank'; ua.rel = 'noopener';
      origin.appendChild(ua);
    }
    card.appendChild(origin);

    var note = LANG === 'en' ? (m.license_note_en || '') : (m.license_note || '');
    if (note) card.appendChild(el('p', 'zm-warn', (LANG === 'en' ? 'License note: ' : '许可提示：') + note));

    var foot = el('div', 'zm-foot');
    foot.appendChild(el('span', '', TX.license + (LANG === 'en' ? ': ' : '：') + (LANG === 'en' ? (m.license_display_en || m.license) : (m.license_display_zh || m.license))));
    foot.appendChild(el('span', '', m.files_count + TX.files + ' · ' + fmtSize(m.bytes)));
    foot.appendChild(el('span', '', 'PassByYou888/' + m.name));
    card.appendChild(foot);

    var more = el('details', 'zm-more');
    more.appendChild(el('summary', '', TX.download));
    more.appendChild(el('code', '', m.download));
    card.appendChild(more);
    return card;
  }

  function renderList() {
    var shown = 0;
    clear(listEl);
    var frag = document.createDocumentFragment();
    DATA.models.forEach(function (m) {
      if (!matches(m)) return;
      shown++;
      frag.appendChild(buildCard(m));
    });
    if (!shown) frag.appendChild(el('div', 'zm-empty', TX.empty));
    listEl.appendChild(frag);
    summaryEl.textContent = TX.summary(shown, DATA.models.length);
    Array.prototype.forEach.call(document.querySelectorAll('[data-zm-project-card]'), function (c) {
      if (c.getAttribute('data-zm-project-card') === state.project) c.classList.add('is-active');
      else c.classList.remove('is-active');
    });
  }

  function bind() {
    var timer = null;
    if (searchEl) {
      searchEl.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () { state.q = searchEl.value || ''; renderList(); }, 120);
      });
    }
    taskEl.addEventListener('change', function () { state.task = taskEl.value || ''; renderList(); });
    projSelectEl.addEventListener('change', function () { state.project = projSelectEl.value || ''; renderList(); });
    projEl.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('[data-zm-project]') : null;
      if (!btn) return;
      var key = btn.getAttribute('data-zm-project');
      state.project = (state.project === key) ? '' : key;
      projSelectEl.value = state.project;
      renderList();
      var target = document.getElementById('models');
      if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function showError() {
    clear(listEl);
    listEl.appendChild(el('div', 'zm-empty', TX.error));
  }

  fetch('assets/zmodels.json?v=20261225a', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (d) {
      DATA = resolveDeep(d);
      renderProjects();
      renderSelects();
      bind();
      renderList();
    })
    .catch(function (err) { showError(); if (window.console) console.warn('[zmodels]', err); });
})();
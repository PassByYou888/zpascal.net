/*!
 * zsite-push.js — 用户投稿（推送到 Z-Studio）前端
 * - /im.html?push=1：在消息页弹窗内粘贴剪贴板图片（Ctrl+V / 长按 / 读取剪贴板）、写文字、选分类、提交
 * - /submission.html?id=：投稿独立内容页
 */
(function () {
  'use strict';
  if (window.__zsitePushLoaded) return;
  window.__zsitePushLoaded = true;

  var MAX_IMAGES = 4;
  var MAX_IMAGE_BYTES = 4 * 1024 * 1024;
  var MAX_FILES = 4;
  var MAX_FILE_BYTES = 4 * 1024 * 1024;
  var MAX_TOTAL_FILE_BYTES = 12 * 1024 * 1024;
  var MAX_TEXT = 6000;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function lang() {
    try {
      return (document.documentElement.lang || '').toLowerCase().indexOf('en') === 0 || document.documentElement.getAttribute('data-lang') === 'en' ? 'en' : 'zh';
    } catch (e) { return 'zh'; }
  }
  function T(zh, en) { return lang() === 'en' ? en : zh; }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }
  function fmtDate(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return '';
    try {
      return d.toLocaleString(lang() === 'en' ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }
  function nameOf(author) {
    if (!author) return T('社区用户', 'Community user');
    var dn = String(author.displayName || '').trim();
    var un = String(author.username || '').trim();
    if (lang() === 'en' && dn && /[\u3400-\u4e00-\u9fff]/.test(dn) && un && !/[\u3400-\u9fff]/.test(un)) return un;
    return dn || un || T('社区用户', 'Community user');
  }
  function catNames(item) {
    var en = lang() === 'en';
    return {
      l1: en ? (item.l1_name_en || item.l1_name || item.l1 || '') : (item.l1_name || item.l1 || ''),
      l2: en ? (item.l2_name_en || item.l2_name || item.l2 || '') : (item.l2_name || item.l2 || ''),
      l3: en ? (item.l3_name_en || item.l3_name || item.l3 || '') : (item.l3_name || item.l3 || '')
    };
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1).replace(/\.0$/, '') + ' KB';
    return (n / 1024 / 1024).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') + ' MB';
  }
  function fileExt(name) {
    var m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name || ''));
    return m ? m[1].toUpperCase() : 'FILE';
  }
  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result || '')); };
      r.onerror = function () { reject(new Error('read_failed')); };
      r.readAsDataURL(file);
    });
  }
  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl || '').split(',');
    var mime = /^data:([^;]+)/.exec(parts[0] || '');
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime ? mime[1] : 'image/png' });
  }
  function imageSize(dataUrl) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 }); };
      img.onerror = function () { resolve({ width: 0, height: 0 }); };
      img.src = dataUrl;
    });
  }
  function compressImage(dataUrl, mime) {
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || 0, h = img.naturalHeight || 0;
          var maxSide = 2600;
          if (Math.max(w, h) > maxSide) {
            var r = maxSide / Math.max(w, h);
            w = Math.round(w * r); h = Math.round(h * r);
          }
          var cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          var out = cv.toDataURL('image/jpeg', 0.86);
          if (out.length * 0.75 <= MAX_IMAGE_BYTES) resolve({ dataUrl: out, mime: 'image/jpeg', width: w, height: h });
          else resolve({ dataUrl: cv.toDataURL('image/jpeg', 0.72), mime: 'image/jpeg', width: w, height: h });
        } catch (e) { resolve({ dataUrl: dataUrl, mime: mime }); }
      };
      img.onerror = function () { resolve({ dataUrl: dataUrl, mime: mime }); };
      img.src = dataUrl;
    });
  }

  /* ======================================================================
     Messages-page push modal (/im.html?push=1)
     ====================================================================== */
  function initPushPage() {
    var app = $('[data-push-app]');
    var guest = $('[data-push-guest]');
    var gate = $('[data-push-gate]');
    var agreementEl = $('[data-push-agreement]');
    var agreementCheck = $('[data-push-agreement-check]');
    var agreementAccept = $('[data-push-agreement-accept]');
    var agreementMsg = $('[data-push-agreement-msg]');
    var modal = $('[data-im-push-modal]');
    if (!app) return;
    var titleEl = $('[data-push-title]');
    var textEl = $('[data-push-text]');
    var catEl = $('[data-push-category]');
    var fileEl = $('[data-push-file]');
    var previewsEl = $('[data-push-previews]');
    var filesEl = $('[data-push-files]');
    var policyAckEl = $('[data-push-policy-ack]');
    var msgEl = $('[data-push-msg]');
    var statusEl = $('[data-push-status]');
    var submitEl = $('[data-push-submit]');
    var clearEl = $('[data-push-clear]');
    var countEl = $('[data-push-count]');
    var userEl = $('[data-push-user]');
    var pasteEl = $('[data-push-paste]');
    var recentEl = $('[data-push-recent]');
    var statsEl = $('[data-push-stats]');
    var resultEl = $('[data-push-result]');
    var editorTitleEl = $('[data-push-editor-title]');
    var editBarEl = $('[data-push-edit-bar]');
    var editNoteEl = $('[data-push-edit-note]');
    var editCancelEl = $('[data-push-edit-cancel]');
    var mineCardEl = $('[data-push-mine-card]');
    var mineListEl = $('[data-push-mine-list]');
    var mineStatsEl = $('[data-push-mine-stats]');
    var mineMsgEl = $('[data-push-mine-msg]');
    var previewNote = null;
    var images = [];
    var imgSeq = 0;
    var files = [];
    var fileSeq = 0;
    var bound = false;
    var classifyingTimer = null;
    var editingId = null;
    var catLoaded = false;
    var catPromise = null;
    var mineLoaded = false;
    var minePromise = null;
    var pendingAutoEdit = false;
    var pendingEditId = '';
    var mineItems = [];
    var lastResultId = '';

    function setMineMsg(text, isError) {
      if (!mineMsgEl) return;
      if (!text) { mineMsgEl.hidden = true; mineMsgEl.textContent = ''; mineMsgEl.classList.remove('is-error'); return; }
      mineMsgEl.hidden = false;
      mineMsgEl.textContent = text;
      mineMsgEl.classList.toggle('is-error', !!isError);
    }
    function csrfToken() { return (window.ZUser && ZUser.state && ZUser.state.csrf) || ''; }
    function currentUser() { return window.ZUser && ZUser.state ? ZUser.state.user : null; }
    function isOwner(item) {
      var u = currentUser();
      if (!u || !item || !item.author) return false;
      return Number(u.id) === Number(item.author.id) || u.role === 'admin';
    }
    function clearEditParam() {
      try {
        var url = new URL(window.location.href);
        if (url.searchParams.has('edit')) { url.searchParams.delete('edit'); window.history.replaceState(null, '', url.toString()); }
      } catch (e) { /* ignore */ }
    }

    var lastPushTrigger = null;
    function isPushModalOpen() { return !!(modal && !modal.hidden); }
    function setPushUrl(open, editId) {
      try {
        var url = new URL(window.location.href);
        if (open) {
          url.searchParams.set('push', '1');
          if (editId) url.searchParams.set('edit', editId);
        } else {
          url.searchParams.delete('push');
          url.searchParams.delete('edit');
        }
        window.history.replaceState(null, '', url.toString());
      } catch (e) { /* ignore */ }
    }
    function syncPushBodyLock() {
      var online = document.querySelector('[data-im-online-modal]:not([hidden])');
      var zuser = document.querySelector('.zuser-modal.open');
      document.body.classList.toggle('im-modal-open', isPushModalOpen() || !!online || !!zuser);
    }
    function openPushModal(editId) {
      if (!modal) return;
      if (!isPushModalOpen()) lastPushTrigger = document.activeElement;
      modal.hidden = false;
      var hadPush = false;
      try { hadPush = new URLSearchParams(location.search).get('push') === '1'; } catch (e) { hadPush = false; }
      if (!hadPush || editId) setPushUrl(true, editId || '');
      syncPushBodyLock();
      var closeBtn = $('[data-im-push-close]', modal);
      if (closeBtn) { try { closeBtn.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
      applyAuth();
    }
    function closePushModal() {
      if (!isPushModalOpen()) return;
      modal.hidden = true;
      setPushUrl(false);
      syncPushBodyLock();
      if (lastPushTrigger && lastPushTrigger.focus) {
        try { lastPushTrigger.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      }
    }
    function initPushModal() {
      if (!modal) return;
      $all('[data-im-push]').forEach(function (node) {
        node.addEventListener('click', function (e) {
          e.preventDefault();
          openPushModal('');
        });
      });
      modal.addEventListener('click', function (e) {
        if (e.target === modal || (e.target.closest && e.target.closest('[data-im-push-close]'))) {
          e.preventDefault();
          closePushModal();
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape' || !isPushModalOpen()) return;
        if (document.querySelector('.zuser-modal.open') || document.querySelector('[data-im-online-modal]:not([hidden])')) return;
        closePushModal();
      });
      var params = null;
      try { params = new URLSearchParams(location.search); } catch (e) { params = null; }
      if (params && params.get('push') === '1') {
        var editId = params.get('edit') || '';
        var tryOpen = function () { openPushModal(editId); };
        if (window.ZUser && ZUser.state && ZUser.state.loaded) tryOpen();
        else if (window.ZUser && ZUser.onReady) ZUser.onReady(tryOpen);
        else window.addEventListener('zuser:ready', tryOpen);
      }
    }

    function setMsg(text, isError) {
      if (!msgEl) return;
      if (!text) { msgEl.hidden = true; msgEl.textContent = ''; msgEl.classList.remove('is-error'); return; }
      msgEl.hidden = false;
      msgEl.textContent = text;
      msgEl.classList.toggle('is-error', !!isError);
    }
    function setStatus(text) { if (statusEl) statusEl.textContent = text || ''; }
    function updateCount() {
      var n = (textEl.value || '').length;
      if (countEl) countEl.textContent = n + ' / ' + MAX_TEXT;
    }
    function updatePasteHint() {
      if (!pasteEl) return;
      var b = $('b', pasteEl);
      if (!b) return;
      var hasAny = images.length > 0 || files.length > 0;
      if (hasAny) {
        var counts = T(images.length + ' / ' + MAX_IMAGES + ' 张图片、' + files.length + ' / ' + MAX_FILES + ' 个文件',
          images.length + ' / ' + MAX_IMAGES + ' images, ' + files.length + ' / ' + MAX_FILES + ' files');
        var full = images.length >= MAX_IMAGES && files.length >= MAX_FILES;
        if (editingId) b.textContent = full
          ? T('当前共 ' + counts + '（可删除后继续添加）', 'Currently ' + counts + ' (remove one to add more)')
          : T('当前共 ' + counts + '，可继续粘贴新增', 'Currently ' + counts + ' — paste to add more');
        else b.textContent = full
          ? T('已添加 ' + counts + '（可删除后继续粘贴）', 'Added ' + counts + ' (remove one to paste more)')
          : T('已添加 ' + counts + '，可继续粘贴', 'Added ' + counts + ' — paste more if needed');
      } else {
        b.textContent = T('粘贴图片或文件，输入文字', 'Paste images or files, then write your text');
      }
    }

    function renderFiles() {
      if (!filesEl) return;
      filesEl.innerHTML = '';
      filesEl.hidden = files.length === 0;
      files.forEach(function (f) {
        var row = el('div', 'push-file-item');
        row.setAttribute('data-file-id', f.id || '');
        row.appendChild(el('span', 'push-file-ico', fileExt(f.name)));
        var info = el('span', 'push-file-info');
        var nm = el('b', 'push-file-name', f.name || T('附件', 'Attachment'));
        nm.title = f.name || '';
        info.appendChild(nm);
        var metaBits = [fmtBytes(f.bytes || f.size || 0)];
        if (f.existing) metaBits.push(T('已保存', 'Saved'));
        info.appendChild(el('span', 'push-file-meta', metaBits.join(' · ')));
        row.appendChild(info);
        var del = el('button', 'push-file-del', '×');
        del.type = 'button';
        del.setAttribute('aria-label', T('移除文件', 'Remove file'));
        del.addEventListener('click', function () {
          files = files.filter(function (x) { return x.id !== f.id; });
          renderFiles();
        });
        row.appendChild(del);
        filesEl.appendChild(row);
      });
      updatePasteHint();
    }

    function renderPreviews() {
      if (!previewsEl) return;
      previewsEl.innerHTML = '';
      previewsEl.hidden = images.length === 0;
      images.forEach(function (im) {
        var box = el('div', 'push-preview');
        var img = el('img');
        img.src = im.existing ? im.url : im.dataUrl;
        img.alt = im.name || T('粘贴的图片', 'Pasted image');
        box.appendChild(img);
        if (im.existing) box.appendChild(el('span', 'push-preview-tag', T('已保存', 'Saved')));
        var del = el('button', 'push-preview-del', '×');
        del.type = 'button';
        del.setAttribute('aria-label', T('移除图片', 'Remove image'));
        del.addEventListener('click', function () {
          images = images.filter(function (x) { return x.id !== im.id; });
          renderPreviews();
        });
        box.appendChild(del);
        previewsEl.appendChild(box);
      });
      updatePasteHint();
    }

    async function addImageData(dataUrl, mime, name, origSize) {
      if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(dataUrl || '')) return false;
      if (images.length >= MAX_IMAGES) {
        setMsg(T('最多只能粘贴 ' + MAX_IMAGES + ' 张图片。', 'You can paste up to ' + MAX_IMAGES + ' images.'), true);
        return false;
      }
      var estimated = origSize || Math.round((String(dataUrl).length - String(dataUrl).indexOf(',') - 1) * 0.75);
      var finalUrl = dataUrl;
      var finalMime = mime || (/^data:(image\/[^;]+)/i.exec(dataUrl) || [])[1] || 'image/png';
      if (/gif/i.test(finalMime) && estimated > MAX_IMAGE_BYTES) {
        setMsg(T('GIF 图片超过 4MB，请压缩后再粘贴。', 'This GIF is over 4 MB; please compress it before pasting.'), true);
        return false;
      }
      if (estimated > MAX_IMAGE_BYTES || estimated > 3.6 * 1024 * 1024) {
        var comp = await compressImage(dataUrl, finalMime);
        if (comp && comp.dataUrl) {
          finalUrl = comp.dataUrl;
          finalMime = comp.mime || 'image/jpeg';
          estimated = Math.round((finalUrl.length - finalUrl.indexOf(',') - 1) * 0.75);
        }
      }
      if (estimated > MAX_IMAGE_BYTES) {
        setMsg(T('图片超过 4MB，请压缩或换一张更小的图片。', 'Image is over 4 MB; please compress it or choose a smaller one.'), true);
        return false;
      }
      var sz = await imageSize(finalUrl);
      images.push({ id: 'im' + (++imgSeq), dataUrl: finalUrl, mime: finalMime, name: name || '', width: sz.width, height: sz.height, size: estimated });
      setMsg('', false);
      renderPreviews();
      return true;
    }

    function isImageFile(f) {
      var t = String((f && f.type) || '');
      if (/^image\/(png|jpeg|jpg|webp|gif)$/i.test(t)) return true;
      var n = String((f && f.name) || '');
      return /\.(png|jpe?g|webp|gif)$/i.test(n) && (!t || /^image\//i.test(t));
    }
    function normalizeImageFile(f) {
      if (f && f.type && /^image\/(png|jpeg|jpg|webp|gif)$/i.test(f.type)) return f;
      var m = /\.(png|jpe?g|webp|gif)$/i.exec(String((f && f.name) || ''));
      var types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
      if (m) { try { return new File([f], f.name, { type: types[m[1].toLowerCase()] }); } catch (e) { /* ignore */ } }
      return f;
    }
    function filesTotalBytes() {
      return files.reduce(function (sum, f) { return sum + (Number(f.bytes || f.size) || 0); }, 0);
    }
    async function addAttachmentFiles(arr) {
      for (var i = 0; i < arr.length; i++) {
        var f = arr[i];
        if (!f) continue;
        if (files.length >= MAX_FILES) {
          setMsg(T('最多只能添加 ' + MAX_FILES + ' 个文件。', 'You can add up to ' + MAX_FILES + ' files.'), true);
          break;
        }
        if (Number(f.size) > MAX_FILE_BYTES) {
          setMsg(T('文件「' + (f.name || 'file') + '」超过 4MB，请压缩或换一个更小的文件。', 'File "' + (f.name || 'file') + '" is over 4 MB; compress it or choose a smaller one.'), true);
          continue;
        }
        if (filesTotalBytes() + Number(f.size || 0) > MAX_TOTAL_FILE_BYTES) {
          setMsg(T('附件总大小不能超过 12MB，请减少或压缩文件。', 'Attachments can total at most 12 MB; remove or compress some files.'), true);
          break;
        }
        try {
          var dataUrl = await fileToDataUrl(f);
          files.push({
            id: 'fl' + (++fileSeq),
            existing: false,
            name: f.name || 'file',
            mime: f.type || 'application/octet-stream',
            bytes: Number(f.size) || 0,
            dataUrl: dataUrl
          });
          setMsg('', false);
          renderFiles();
        } catch (e) {
          setMsg(T('文件「' + (f.name || 'file') + '」读取失败，请重试。', 'Could not read "' + (f.name || 'file') + '"; please try again.'), true);
        }
      }
    }
    async function addFiles(fileList) {
      var arr = Array.prototype.slice.call(fileList || []);
      if (!arr.length) return;
      var imgs = [];
      var other = [];
      arr.forEach(function (f) { if (!f) return; if (isImageFile(f)) imgs.push(normalizeImageFile(f)); else other.push(f); });
      for (var i = 0; i < imgs.length; i++) {
        if (images.length >= MAX_IMAGES) {
          setMsg(T('最多只能粘贴 ' + MAX_IMAGES + ' 张图片。', 'You can paste up to ' + MAX_IMAGES + ' images.'), true);
          break;
        }
        var f = imgs[i];
        if (f.size > 60 * 1024 * 1024) {
          setMsg(T('图片文件过大，无法处理。', 'Image file is too large to process.'), true);
          continue;
        }
        try {
          var dataUrl = await fileToDataUrl(f);
          await addImageData(dataUrl, f.type, f.name || '', f.size);
        } catch (e) { setMsg(T('图片读取失败，请重试。', 'Could not read image; please try again.'), true); }
      }
      if (other.length) await addAttachmentFiles(other);
    }

    function collectClipboardFiles(cd) {
      var out = [];
      if (!cd) return out;
      if (cd.items && cd.items.length) {
        for (var i = 0; i < cd.items.length; i++) {
          var it = cd.items[i];
          if (it && it.kind === 'file') {
            var f = it.getAsFile && it.getAsFile();
            if (f) out.push(f);
          }
        }
      }
      if (!out.length && cd.files && cd.files.length) {
        for (var j = 0; j < cd.files.length; j++) if (cd.files[j]) out.push(cd.files[j]);
      }
      return out;
    }

    function onPaste(e) {
      var cd = e.clipboardData || window.clipboardData;
      var files = collectClipboardFiles(cd);
      if (!files.length) return;
      e.preventDefault();
      addFiles(files);
    }

    function applyEditorMode() {
      if (editorTitleEl) editorTitleEl.textContent = editingId ? T('编辑投稿', 'Edit submission') : T('编辑内容', 'Compose');
      if (submitEl) submitEl.textContent = editingId ? T('保存修改', 'Save changes') : T('推送到 Z-Studio', 'Push to Z-Studio');
      if (clearEl) clearEl.textContent = editingId ? T('取消编辑', 'Cancel editing') : T('清空', 'Clear');
      if (editBarEl) editBarEl.hidden = !editingId;
      updatePasteHint();
    }

    function resetEditor() {
      editingId = null;
      if (titleEl) titleEl.value = '';
      if (textEl) textEl.value = '';
      if (catEl) catEl.value = '';
      images = [];
      files = [];
      if (fileEl) fileEl.value = '';
      renderPreviews();
      renderFiles();
      updateCount();
      setStatus('');
      applyEditorMode();
      if (previewNote) previewNote.textContent = '';
    }

    function cancelEdit() {
      resetEditor();
      setMsg('', false);
      if (resultEl) resultEl.hidden = true;
      lastResultId = '';
      clearEditParam();
      renderMine();
    }

    function setEditing(item) {
      if (!item || !item.id) return;
      editingId = item.id;
      if (titleEl) titleEl.value = item.title || '';
      if (textEl) textEl.value = item.text || '';
      if (catEl) catEl.value = (item.user_selected && item.hint_l3) ? item.hint_l3 : '';
      images = (item.images || []).map(function (im, i) {
        return {
          id: 'ex' + (++imgSeq),
          existing: true,
          url: im.url,
          dataUrl: im.url,
          mime: im.mime || 'image/png',
          name: im.name || T('已保存图片', 'Saved image'),
          width: im.width || 0,
          height: im.height || 0
        };
      });
      files = (item.files || []).map(function (f, i) {
        return {
          id: 'fx' + (++fileSeq),
          existing: true,
          key: f.id || f.key || '',
          url: f.url || '',
          name: f.name || T('已保存附件', 'Saved attachment'),
          mime: f.mime || 'application/octet-stream',
          bytes: Number(f.bytes) || 0
        };
      });
      if (fileEl) fileEl.value = '';
      renderPreviews();
      renderFiles();
      updateCount();
      setMsg('', false);
      if (resultEl) resultEl.hidden = true;
      lastResultId = '';
      if (editNoteEl) editNoteEl.textContent = T('正在编辑：', 'Editing: ') + (item.title || T('用户投稿', 'Community submission')) + T('（保存后会重新进入等待审核，审核通过后同步更新内容页、站内动态与 RSS / Atom）', ' (saving returns it to the review queue; after approval it syncs to the permalink page, site activity and RSS / Atom)');
      applyEditorMode();
      setMineMsg('', false);
      renderMine();
      try {
        var modalBody = modal ? $('.im-push-body', modal) : null;
        if (modalBody) modalBody.scrollTo({ top: 0, behavior: 'smooth' });
        var card = app ? app.querySelector('.push-editor-card') : null;
        if (!modalBody && card) {
          var stickyBottom = 0;
          ['.site-header', '.zann-bar', '.zuser-idbar'].forEach(function (sel) {
            Array.prototype.forEach.call(document.querySelectorAll(sel), function (n) {
              try {
                var cs = getComputedStyle(n);
                if (cs.display === 'none' || cs.visibility === 'hidden') return;
                if (cs.position !== 'fixed' && cs.position !== 'sticky') return;
                var r = n.getBoundingClientRect();
                if (r.height > 0 && r.bottom > 0) stickyBottom = Math.max(stickyBottom, r.bottom);
              } catch (e) { /* ignore */ }
            });
          });
          var targetY = card.getBoundingClientRect().top + (window.pageYOffset || document.documentElement.scrollTop || 0) - stickyBottom - 14;
          window.scrollTo({ top: Math.max(0, targetY), behavior: 'smooth' });
        }
        if (textEl) textEl.focus({ preventScroll: true });
      } catch (e) { /* ignore */ }
    }

    function showResult(res, mode) {
      if (!resultEl) return;
      var item = res.submission || {};
      var cls = res.classification || {};
      var cat = catNames(cls);
      var updated = mode === 'update';
      lastResultId = item.id || '';
      resultEl.innerHTML = '';
      resultEl.hidden = false;
      resultEl.appendChild(el('h2', '', updated ? T('已提交修改，进入等待审核', 'Update submitted — waiting for review') : T('已提交，进入等待审核', 'Submitted — waiting for review')));
      var p = el('p', '', updated
        ? T('修改已保存，继续进入等待审核。审核由 AI 团队负责运营，Z 系 COO 每小时定时审核一次；你无需留在页面等待，可以先去做自己的事，结果会站内通知你。', 'Your changes are saved and queued for review. The review is operated by the AI team, with the Z-Series COO reviewing hourly. No need to wait here — go do your own thing; the result will arrive in your site inbox.')
        : T('已收到你的推送，进入等待审核。审核由 AI 团队负责运营，Z 系 COO 每小时定时审核一次；你无需在页面等待，可以先去做自己的事。审核条件：项目开源，且使用 Z 系任何分支/子项目或为独立开源仓库；通过后才会展示在 __SITE_HOST__、站内动态与 RSS 上，并站内通知你。', 'Received and queued for review. The review is operated by the AI team, with the Z-Series COO reviewing hourly — no need to wait on this page; go do your own thing. Criteria: open source, and uses any Z-Series branch/sub-project or is an independent open-source repository. Once approved it appears on __SITE_HOST__, site activity and RSS, and we notify you in your site inbox.'));
      resultEl.appendChild(p);
      resultEl.appendChild(el('p', '', T('提示：审核是定时进行的，页面不会自动刷新；你可以关闭窗口，结果会通过站内消息送达。', 'Note: reviews run on a schedule, so this page will not live-refresh. You can close this window; the result will arrive via site inbox.')));
      var meta = el('div', 'push-result-meta');
      if (cat.l1) meta.appendChild(el('span', 'push-chip is-accent', cat.l1));
      if (cat.l2) meta.appendChild(el('span', 'push-chip', cat.l2));
      if (cat.l3) meta.appendChild(el('span', 'push-chip is-accent', cat.l3 + (cls.conf ? ' · ' + Math.round(cls.conf * 100) + '%' : '')));
      if (cls.user_selected) meta.appendChild(el('span', 'push-chip', T('已参考你的分类选择', 'Used your category pick')));
      if (cls.auto && cls.auto.l3 && cls.auto.l3 !== item.l3) meta.appendChild(el('span', 'push-chip', T('自动判断', 'Auto') + ': ' + catNames(cls.auto).l3));
      if (res.distribution && res.distribution.queued) meta.appendChild(el('span', 'push-chip', T('搜索引擎提交已排队', 'Search submission queued')));
      resultEl.appendChild(meta);
      var actions = el('div', 'push-result-actions');
      if (item.status === 'published') {
        var view = el('a', 'push-btn-primary', T('查看内容页', 'View permalink'));
        view.href = item.url || ('/submission.html?id=' + encodeURIComponent(item.id || ''));
        actions.appendChild(view);
      }
      var again = el('button', 'push-btn-ghost', T('再推一条', 'Push another'));
      again.type = 'button';
      again.addEventListener('click', function () {
        resultEl.hidden = true;
        if (textEl) { textEl.focus(); }
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
      actions.appendChild(again);
      resultEl.appendChild(actions);
      try { resultEl.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
    }

    async function submit() {
      var text = (textEl && textEl.value || '').trim();
      if (text.length < 2) {
        setMsg(T('正文至少写 2 个字，再推送到 Z-Studio。', 'Write at least a couple of characters before pushing.'), true);
        if (textEl) textEl.focus();
        return;
      }
      if (text.length > MAX_TEXT) { setMsg(T('正文超过 6000 字，请精简后再推送。', 'Content exceeds 6,000 characters; please shorten it.'), true); return; }
      setMsg('', false);
      var isEdit = !!editingId;
      setStatus(isEdit ? T('正在保存修改…', 'Saving changes…') : T('正在推送…', 'Pushing…'));
      submitEl.disabled = true;
      var payload = {
        title: (titleEl && titleEl.value || '').trim(),
        text: text,
        l3: (catEl && catEl.value) || '',
        images: images.filter(function (im) { return !im.existing; }).map(function (im) {
          return { name: im.name, mime: im.mime, data_url: im.dataUrl, width: im.width, height: im.height };
        }),
        files: files.filter(function (f) { return !f.existing; }).map(function (f) {
          return { name: f.name, mime: f.mime, data_url: f.dataUrl };
        })
      };
      if (isEdit) {
        payload.keep_images = images.filter(function (im) { return im.existing; }).map(function (im) { return im.url; });
        payload.keep_files = files.filter(function (f) { return f.existing; }).map(function (f) { return f.key || f.url; });
      }
      try {
        var resp = await fetch(isEdit ? ('/api/zstudio/submissions/' + encodeURIComponent(editingId)) : '/api/zstudio/submissions', {
          method: isEdit ? 'PUT' : 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrfToken()
          },
          body: JSON.stringify(payload)
        });
        var data = {};
        try { data = await resp.json(); } catch (e) { data = {}; }
        if (((isEdit && resp.status === 200) || (!isEdit && resp.status === 201)) && data.ok) {
          var wasEdit = isEdit;
          resetEditor();
          if (app) app.classList.remove('is-submitting');
          clearEditParam();
          showResult(data, wasEdit ? 'update' : 'create');
          setStatus('');
          loadRecent();
          loadMine(true);
          return;
        }
        if (resp.status === 401) {
          setMsg(T('登录状态已失效，请重新登录后再试。', 'Your session has expired; sign in again and try.'), true);
          if (window.ZUser && ZUser.open) ZUser.open('login');
          return;
        }
        if (resp.status === 403 && data.code === 'push_agreement_required') {
          setMsg(T('推送前需要先阅读并同意《Z 系推送许可协议》。', 'Please read and accept the Z-Series Push License before pushing.'), true);
          if (window.ZUser && ZUser.refresh) ZUser.refresh();
          if (agreementEl) agreementEl.hidden = false;
          if (app) app.hidden = true;
          return;
        }
        if (resp.status === 403 && data.error === 'bad_csrf') {
          setMsg(T('登录状态已更新，请刷新页面后重试。', 'Session changed; refresh the page and try again.'), true);
          return;
        }
        if (resp.status === 403 && data.error === 'forbidden') {
          setMsg(T('你只能修改或删除自己推送的投稿。', 'You can only edit or delete your own submissions.'), true);
          return;
        }
        if (resp.status === 404) {
          setMsg(T('这条投稿不存在或已被删除，已退出编辑。', 'This submission no longer exists or was removed; editing stopped.'), true);
          if (isEdit) { resetEditor(); clearEditParam(); loadMine(true); }
          return;
        }
        if (resp.status === 413 || /too_large|too_many_images|images_total_too_large/i.test(String(data.error || ''))) {
          setMsg(T('图片或内容过大（最多 4 张、单张 4MB），请压缩或减少图片后重试。', 'Images or content are too large (up to 4 images, 4 MB each); compress or remove some and try again.'), true);
          return;
        }
        if (/too_many_files|file_too_large|files_total_too_large|empty_file|bad_file|file_data/i.test(String(data.error || ''))) {
          setMsg(T('附件不合规或过大（最多 4 个、单个 4MB、合计 12MB），请调整后重试。', 'Attachments are invalid or too large (up to 4 files, 4 MB each, 12 MB total); adjust and try again.'), true);
          return;
        }
        if (resp.status === 429) {
          setMsg(T('操作太频繁，请稍后再试。', 'Too many requests; please wait a moment and try again.'), true);
          return;
        }
        if (data.error === 'text_required') { setMsg(T('正文至少写 2 个字。', 'Please write a little content first.'), true); return; }
        if (data.error === 'unsupported_image_type') { setMsg(T('仅支持 PNG / JPG / WEBP / GIF 图片。', 'Only PNG / JPG / WEBP / GIF images are supported.'), true); return; }
        if (data.error === 'image_too_large') { setMsg(T('单张图片超过 4MB，请压缩后再试。', 'An image is over 4 MB; compress it and try again.'), true); return; }
        setMsg(T('保存失败：' + (data.error || ('HTTP ' + resp.status)) + '，请稍后重试。', 'Save failed: ' + (data.error || ('HTTP ' + resp.status)) + '. Please try again.'), true);
      } catch (e) {
        setMsg(T('网络异常，未能保存到 Z-Studio，请检查网络后重试。', 'Network error; could not save to Z-Studio. Check your connection and try again.'), true);
      } finally {
        submitEl.disabled = false;
        setStatus('');
      }
    }

    function statusText(item) {
      var d = fmtDate(item.created_at);
      var a = nameOf(item.author);
      var cat = catNames(item).l3;
      return [a, cat, d].filter(Boolean).join(' · ');
    }

    async function loadRecent() {
      if (!recentEl) return;
      try {
        var r = await fetch('/api/zstudio/submissions?limit=6', { headers: { 'Accept': 'application/json' }, cache: 'no-store' });
        var data = await r.json();
        if (!r.ok || !data.ok) throw new Error('http');
        if (statsEl) statsEl.textContent = T('共 ' + (data.total || 0) + ' 条投稿', (data.total || 0) + ' submissions');
        recentEl.innerHTML = '';
        if (!data.items || !data.items.length) {
          recentEl.appendChild(el('div', 'push-empty', T('还没有投稿，来推第一条吧。', 'No pushes yet — be the first.')));
          return;
        }
        data.items.forEach(function (item) {
          var a = el('a', 'push-recent-item');
          a.href = item.url || ('/submission.html?id=' + encodeURIComponent(item.id || ''));
          var thumb = el('span', 'push-recent-thumb');
          if (item.images && item.images.length) {
            var im = el('img');
            im.src = item.images[0].url;
            im.alt = '';
            im.loading = 'lazy';
            thumb.appendChild(im);
          } else thumb.textContent = T('文字', 'Text');
          a.appendChild(thumb);
          var body = el('span', 'push-recent-body');
          body.appendChild(el('b', '', item.title || T('用户投稿', 'Community submission')));
          var p = el('p', '', item.text || '');
          body.appendChild(p);
          body.appendChild(el('span', 'push-recent-meta', statusText(item)));
          a.appendChild(body);
          recentEl.appendChild(a);
        });
      } catch (e) {
        if (recentEl) {
          recentEl.innerHTML = '';
          recentEl.appendChild(el('div', 'push-empty', T('最近推送暂时加载失败。', 'Could not load recent pushes right now.')));
        }
      }
    }

    /* ---------- my submissions: maintain / edit / delete ---------- */
    function renderMine() {
      if (!mineListEl) return;
      mineListEl.innerHTML = '';
      if (!mineItems.length) {
        mineListEl.appendChild(el('div', 'push-empty', T('你还没有推送过内容；在上方编辑框写好就能推送到 Z-Studio。', 'You have not pushed anything yet — write something above to push it to Z-Studio.')));
        if (mineStatsEl) mineStatsEl.textContent = T('共 0 条', '0 total');
        return;
      }
      if (mineStatsEl) mineStatsEl.textContent = T('共 ' + mineItems.length + ' 条', mineItems.length + ' total');
      mineItems.forEach(function (item) {
        var row = el('div', 'push-mine-item' + (editingId === item.id ? ' is-editing' : ''));
        row.setAttribute('data-mine-id', item.id || '');
        var thumb = el('span', 'push-mine-thumb');
        if (item.images && item.images.length) {
          var im = el('img');
          im.src = item.images[0].url;
          im.alt = '';
          im.loading = 'lazy';
          thumb.appendChild(im);
        } else thumb.textContent = T('文字', 'Text');
        row.appendChild(thumb);
        var body = el('div', 'push-mine-body');
        body.appendChild(el('div', 'push-mine-title', item.title || T('用户投稿', 'Community submission')));
        body.appendChild(el('p', 'push-mine-text', item.text || ''));
        var changed = item.updated_at && item.created_at && String(item.updated_at) !== String(item.created_at);
        var metaBits = [nameOf(item.author), catNames(item).l3, fmtDate(item.updated_at || item.created_at)];
        if (item.status === 'pending') metaBits.push(T('待审核', 'Pending review'));
        else if (item.status === 'rejected') metaBits.push(T('未通过审核', 'Rejected'));
        if (changed) metaBits.push(T('已修改', 'Edited'));
        body.appendChild(el('div', 'push-mine-meta', metaBits.filter(Boolean).join(' · ')));
        var acts = el('div', 'push-mine-actions');
        if (item.status === 'published') {
          var view = el('a', 'push-mine-btn', T('查看', 'View'));
          view.href = item.url || ('/submission.html?id=' + encodeURIComponent(item.id || ''));
          acts.appendChild(view);
        }
        var edit = el('button', 'push-mine-btn is-primary', editingId === item.id ? T('正在编辑', 'Editing') : T('编辑', 'Edit'));
        edit.type = 'button';
        edit.disabled = editingId === item.id;
        edit.addEventListener('click', function () { startEdit(item); });
        acts.appendChild(edit);
        var del = el('button', 'push-mine-btn is-danger', T('删除', 'Delete'));
        del.type = 'button';
        del.addEventListener('click', function () { deleteSubmission(item, del); });
        acts.appendChild(del);
        body.appendChild(acts);
        row.appendChild(body);
        mineListEl.appendChild(row);
      });
    }

    function loadMine(force) {
      if (!mineListEl) return Promise.resolve();
      if (minePromise && !force && mineLoaded) return minePromise;
      minePromise = fetch('/api/zstudio/submissions/mine?limit=100', {
        credentials: 'same-origin',
        headers: { 'Accept': 'application/json' },
        cache: 'no-store'
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; });
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          if (res.status === 401) { if (mineCardEl) mineCardEl.hidden = true; }
          else if (mineListEl) mineListEl.innerHTML = '<div class="push-empty">' + T('我的投稿暂时加载失败。', 'Could not load your submissions right now.') + '</div>';
          return;
        }
        mineLoaded = true;
        mineItems = Array.isArray(res.data.items) ? res.data.items : [];
        if (mineCardEl) mineCardEl.hidden = false;
        renderMine();
        if (pendingAutoEdit) {
          pendingAutoEdit = false;
          var want = pendingEditId || '';
          pendingEditId = '';
          if (want) {
            var hit = mineItems.find(function (x) { return x && x.id === want; });
            if (hit) { startEdit(hit); clearEditParam(); }
            else setMineMsg(T('没有找到这条投稿，可能已被删除。', 'That submission could not be found; it may have been removed.'), true);
          }
        }
      }).catch(function () {
        if (mineListEl) mineListEl.innerHTML = '<div class="push-empty">' + T('我的投稿暂时加载失败。', 'Could not load your submissions right now.') + '</div>';
      });
      return minePromise;
    }

    async function startEditById(id) {
      if (!id) return;
      if (!mineLoaded) await loadMine(true);
      var hit = mineItems.find(function (x) { return x && x.id === id; });
      if (!hit) {
        setMineMsg(T('没有找到这条投稿，可能已被删除。', 'That submission could not be found; it may have been removed.'), true);
        clearEditParam();
        return;
      }
      if (catPromise) { try { await catPromise; } catch (e) { /* ignore */ } }
      startEdit(hit);
    }

    function startEdit(item) {
      if (!item || !item.id) return;
      setEditing(item);
    }

    async function deleteSubmission(item, btn) {
      if (!item || !item.id) return;
      var title = item.title || T('这条投稿', 'this submission');
      var ok = window.confirm(T(
        '确定删除《' + title + '》吗？删除后内容页、站内动态与 RSS / Atom 都会移除，图片也会清理，且无法恢复。',
        'Delete "' + title + '"? Its permalink page, site activity entry and RSS / Atom item will be removed, its images cleaned up, and this cannot be undone.'
      ));
      if (!ok) return;
      var oldText = btn ? btn.textContent : '';
      if (btn) { btn.disabled = true; btn.textContent = T('删除中…', 'Deleting…'); }
      try {
        var resp = await fetch('/api/zstudio/submissions/' + encodeURIComponent(item.id), {
          method: 'DELETE',
          credentials: 'same-origin',
          headers: { 'Accept': 'application/json', 'X-CSRF-Token': csrfToken() }
        });
        var data = {};
        try { data = await resp.json(); } catch (e) { data = {}; }
        if (resp.status === 200 && data.ok) {
          if (lastResultId === item.id) { if (resultEl) resultEl.hidden = true; lastResultId = ''; }
          if (editingId === item.id) { resetEditor(); clearEditParam(); }
          mineItems = mineItems.filter(function (x) { return !x || x.id !== item.id; });
          renderMine();
          setMineMsg(T('已删除《' + title + '》，内容页、动态与 RSS / Atom 已同步清理。', 'Deleted "' + title + '"; the permalink page, activity and RSS / Atom were cleaned up.'), false);
          loadRecent();
          return;
        }
        if (resp.status === 401) { setMineMsg(T('登录状态已失效，请重新登录后再删除。', 'Your session has expired; sign in again to delete.'), true); return; }
        if (resp.status === 403 && data.error === 'bad_csrf') { setMineMsg(T('登录状态已更新，请刷新页面后重试。', 'Session changed; refresh the page and try again.'), true); return; }
        if (resp.status === 403) { setMineMsg(T('你只能删除自己推送的投稿。', 'You can only delete your own submissions.'), true); return; }
        if (resp.status === 404) {
          mineItems = mineItems.filter(function (x) { return !x || x.id !== item.id; });
          if (editingId === item.id) { resetEditor(); clearEditParam(); }
          renderMine();
          setMineMsg(T('这条投稿已不存在，已从列表移除。', 'That submission no longer exists and was removed from the list.'), true);
          loadRecent();
          return;
        }
        if (resp.status === 429) { setMineMsg(T('操作太频繁，请稍后再试。', 'Too many requests; please wait a moment and try again.'), true); return; }
        setMineMsg(T('删除失败：' + (data.error || ('HTTP ' + resp.status)) + '，请稍后重试。', 'Delete failed: ' + (data.error || ('HTTP ' + resp.status)) + '. Please try again.'), true);
      } catch (e) {
        setMineMsg(T('网络异常，未能删除，请检查网络后重试。', 'Network error; could not delete. Check your connection and try again.'), true);
      } finally {
        if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = oldText; }
      }
    }

    function populateCategories(data) {
      if (!catEl || !data || !Array.isArray(data.l1)) return;
      var en = lang() === 'en';
      var current = catEl.value;
      catEl.innerHTML = '';
      var auto = el('option', '', T('自动分类（由 Z-Studio 分类器判断）', 'Auto classify (chosen by Z-Studio classifier)'));
      auto.value = '';
      catEl.appendChild(auto);
      data.l1.forEach(function (a) {
        var group = document.createElement('optgroup');
        group.label = en ? (a.name_en || a.name_zh || a.id) : (a.name_zh || a.name_en || a.id);
        (a.children || []).forEach(function (b) {
          var bn = en ? (b.name_en || b.name_zh || b.id) : (b.name_zh || b.name_en || b.id);
          (b.children || []).forEach(function (c) {
            var cn = en ? (c.name_en || c.name_zh || c.id) : (c.name_zh || c.name_en || c.id);
            var opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = bn + ' / ' + cn;
            group.appendChild(opt);
          });
        });
        if (group.children.length) catEl.appendChild(group);
      });
      if (current) catEl.value = current;
    }

    async function loadCategories() {
      if (catLoaded) return true;
      if (catPromise) return catPromise;
      catPromise = fetch('/api/discover/taxonomy', { headers: { 'Accept': 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (d) { if (d && Array.isArray(d.l1)) { catLoaded = true; populateCategories(d); } return true; })
        .catch(function () { return false; })
        .then(function (v) { catPromise = null; return v; });
      return catPromise;
    }

    function scheduleClassPreview() {
      if (!previewNote) {
        var hint = catEl && catEl.closest('.push-field') ? $('.push-hint', catEl.closest('.push-field')) : null;
        if (hint && hint.parentNode) {
          previewNote = el('p', 'push-hint', '');
          previewNote.setAttribute('data-push-auto-preview', '');
          hint.parentNode.insertBefore(previewNote, hint.nextSibling);
        }
      }
      if (!previewNote) return;
      if (classifyingTimer) clearTimeout(classifyingTimer);
      var text = (textEl && textEl.value || '').trim();
      var title = (titleEl && titleEl.value || '').trim();
      if ((title + text).length < 6) { previewNote.textContent = ''; return; }
      classifyingTimer = setTimeout(async function () {
        try {
          var qs = new URLSearchParams({ title: title, text: text.slice(0, 1200), kind: 'community' });
          var r = await fetch('/api/discover/classify?' + qs.toString(), { headers: { 'Accept': 'application/json' } });
          var d = await r.json();
          if (!d || !d.ok) { previewNote.textContent = ''; return; }
          var en = lang() === 'en';
          var path = [en ? d.l1_name_en : d.l1_name, en ? d.l2_name_en : d.l2_name, en ? d.l3_name_en : d.l3_name].filter(Boolean).join(' / ');
          var conf = d.conf ? Math.round(d.conf * 100) + '%' : '';
          previewNote.textContent = T('自动分类预览：', 'Auto classification preview: ') + path + (conf ? ' · ' + conf : '');
        } catch (e) { /* preview is best effort */ }
      }, 550);
    }

    function bindEditor() {
      if (bound) return;
      bound = true;
      document.addEventListener('paste', onPaste);
      if (textEl) {
        textEl.addEventListener('input', function () { updateCount(); scheduleClassPreview(); });
      }
      if (titleEl) titleEl.addEventListener('input', scheduleClassPreview);
      if (submitEl) submitEl.addEventListener('click', submit);
      if (clearEl) {
        clearEl.addEventListener('click', function () {
          if (editingId) { cancelEdit(); return; }
          resetEditor();
          setMsg('', false);
          resultEl.hidden = true;
        });
      }
      if (editCancelEl) editCancelEl.addEventListener('click', cancelEdit);
      if (fileEl) {
        fileEl.addEventListener('change', function () {
          addFiles(fileEl.files);
          fileEl.value = '';
        });
      }
      var pick = $('[data-push-pick]');
      if (pick && fileEl) pick.addEventListener('click', function (e) { e.stopPropagation(); fileEl.click(); });
      var clip = $('[data-push-clip]');
      if (clip) {
        clip.addEventListener('click', async function (e) {
          e.stopPropagation();
          if (!navigator.clipboard || !navigator.clipboard.read) {
            setMsg(T('当前浏览器不支持读取剪贴板，请直接在正文编辑框按 Ctrl+V 粘贴图片或文件。', 'This browser cannot read the clipboard; press Ctrl+V in the editor to paste images or files.'), true);
            return;
          }
          try {
            var items = await navigator.clipboard.read();
            var picked = [];
            var extMap = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf', 'application/zip': 'zip', 'text/plain': 'txt', 'text/markdown': 'md', 'application/json': 'json' };
            for (var i = 0; i < items.length; i++) {
              var types = items[i].types || [];
              for (var j = 0; j < types.length; j++) {
                var tp = String(types[j] || '').toLowerCase();
                if (tp === 'text/html' || tp === 'text/uri-list') continue;
                if (tp === 'text/plain') continue;
                try {
                  var blob = await items[i].getType(types[j]);
                  if (!blob || !blob.size) continue;
                  var ext = extMap[tp] || (tp.split('/')[1] || 'file').replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'file';
                  picked.push(new File([blob], 'clipboard-' + (picked.length + 1) + '.' + ext, { type: tp }));
                } catch (e2) { /* some clipboard types are not readable as blobs */ }
              }
            }
            if (picked.length) await addFiles(picked);
            else setMsg(T('剪贴板里没有可读取的图片或文件，请先复制图片、文件或截图。', 'No readable image or file found in clipboard; copy an image, file or screenshot first.'), true);
          } catch (err) {
            setMsg(T('读取剪贴板被拒绝，请直接在正文编辑框按 Ctrl+V 粘贴。', 'Clipboard permission denied; press Ctrl+V in the editor instead.'), true);
          }
        });
      }
      if (pasteEl) {
        ['dragenter', 'dragover'].forEach(function (ev) {
          pasteEl.addEventListener(ev, function (e) { e.preventDefault(); pasteEl.classList.add('is-hot'); });
        });
        ['dragleave', 'dragend'].forEach(function (ev) {
          pasteEl.addEventListener(ev, function () { pasteEl.classList.remove('is-hot'); });
        });
        pasteEl.addEventListener('drop', function (e) {
          e.preventDefault();
          pasteEl.classList.remove('is-hot');
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        });
      }
      window.addEventListener('click', function (e) {
        var t = e.target && e.target.closest ? e.target.closest('[data-lang-toggle]') : null;
        if (t) setTimeout(loadCategories, 350);
      });
    }

    function agreementAccepted(u) {
      return !!(u && u.pushAgreement && u.pushAgreement.accepted);
    }

    function setAgreementMsg(text, isError) {
      if (!agreementMsg) return;
      if (!text) { agreementMsg.hidden = true; agreementMsg.textContent = ''; agreementMsg.classList.remove('is-error'); return; }
      agreementMsg.hidden = false;
      agreementMsg.textContent = text;
      agreementMsg.classList.toggle('is-error', !!isError);
    }

    function updatePolicyAck(u) {
      if (!policyAckEl) return;
      var a = (u && u.pushAgreement) || {};
      if (!a.accepted) { policyAckEl.hidden = true; policyAckEl.textContent = ''; return; }
      policyAckEl.hidden = false;
      var bits = [T('已同意《Z 系推送许可协议》', 'Accepted the Z-Series Push License')];
      if (a.acceptedVersion) bits.push(T('版本 ', 'version ') + a.acceptedVersion);
      if (a.acceptedAt) bits.push(fmtDate(a.acceptedAt));
      policyAckEl.textContent = bits.join(' · ');
    }

    function applyAuth() {
      if (modal && modal.hidden) return;
      var u = window.ZUser && ZUser.state ? ZUser.state.user : null;
      var wantEdit = '';
      try { wantEdit = new URLSearchParams(location.search).get('edit') || ''; } catch (e) { wantEdit = ''; }
      if (u) {
        if (!agreementAccepted(u)) {
          if (guest) guest.hidden = true;
          if (gate) gate.hidden = true;
          if (app) app.hidden = true;
          if (mineCardEl) mineCardEl.hidden = true;
          if (agreementEl) agreementEl.hidden = false;
          if (agreementCheck) agreementCheck.checked = false;
          if (agreementAccept) agreementAccept.disabled = true;
          setAgreementMsg('', false);
          return;
        }
        if (agreementEl) agreementEl.hidden = true;
        if (gate) gate.hidden = true;
        if (guest) guest.hidden = true;
        app.hidden = false;
        if (userEl) userEl.textContent = T('已登录：', 'Signed in: ') + (nameOf(u) || u.username || '');
        updatePolicyAck(u);
        if (!bound) {
          bindEditor();
          updateCount();
          renderPreviews();
          renderFiles();
          applyEditorMode();
          loadCategories();
        }
        if (wantEdit && !editingId) { pendingAutoEdit = true; pendingEditId = wantEdit; }
        loadRecent();
        loadMine(!!wantEdit);
      } else {
        if (agreementEl) agreementEl.hidden = true;
        if (guest) guest.hidden = false;
        if (gate) gate.hidden = true;
        app.hidden = true;
        if (mineCardEl) mineCardEl.hidden = true;
      }
    }

    if (agreementCheck) agreementCheck.addEventListener('change', function () {
      if (agreementAccept) agreementAccept.disabled = !agreementCheck.checked;
      setAgreementMsg('', false);
    });
    if (agreementAccept) agreementAccept.addEventListener('click', async function () {
      if (!agreementCheck || !agreementCheck.checked) {
        setAgreementMsg(T('请先勾选“我已阅读并同意《Z 系推送许可协议》”。', 'Please tick "I have read and agree to the Z-Series Push License" first.'), true);
        return;
      }
      var u = currentUser();
      if (!u) {
        setAgreementMsg(T('请先登录后再同意协议。', 'Please sign in before accepting the license.'), true);
        if (window.ZUser && ZUser.open) ZUser.open('login');
        return;
      }
      var ag = u.pushAgreement || {};
      var version = ag.requiredVersion || '';
      var oldText = agreementAccept.textContent;
      agreementAccept.disabled = true;
      agreementAccept.textContent = T('正在记录同意…', 'Recording…');
      setAgreementMsg('', false);
      try {
        var r = await fetch('/api/auth/push-agreement', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken() },
          body: JSON.stringify({ version: version, accepted: true })
        });
        var d = {};
        try { d = await r.json(); } catch (e) { d = {}; }
        if (r.ok && d.ok) {
          if (window.ZUser && ZUser.state && ZUser.state.user) {
            ZUser.state.user.pushAgreement = d.pushAgreement || Object.assign({}, ag, {
              accepted: true, acceptedVersion: version, acceptedAt: new Date().toISOString()
            });
          }
          applyAuth();
          if (window.ZUser && ZUser.refresh) ZUser.refresh();
          return;
        }
        if (r.status === 401) {
          setAgreementMsg(T('登录状态已失效，请重新登录后再同意协议。', 'Your session expired; sign in again to accept the license.'), true);
          if (window.ZUser && ZUser.open) ZUser.open('login');
          return;
        }
        if (d && d.pushAgreement && ZUser.state && ZUser.state.user) ZUser.state.user.pushAgreement = d.pushAgreement;
        setAgreementMsg((d && d.message) || T('记录协议同意失败，请稍后重试。', 'Could not record your acceptance; please try again.'), true);
      } catch (e) {
        setAgreementMsg(T('网络异常，未能记录协议同意，请检查网络后重试。', 'Network error; could not record your acceptance. Check your connection and try again.'), true);
      } finally {
        agreementAccept.textContent = oldText;
        if (agreementCheck && !agreementAccepted(currentUser())) agreementAccept.disabled = !agreementCheck.checked;
      }
    });

    var gateIdentityBtn = $('[data-push-gate-identity]');
    if (gateIdentityBtn) gateIdentityBtn.addEventListener('click', function () {
      if (window.ZUser && ZUser.openIdentity) ZUser.openIdentity();
      else window.location.href = '/forum/me';
    });
    var loginBtn = $('[data-push-login]');
    if (loginBtn) loginBtn.addEventListener('click', function () { if (window.ZUser && ZUser.open) ZUser.open('login'); });
    if (window.ZUser && ZUser.onReady) ZUser.onReady(applyAuth);
    window.addEventListener('zuser:ready', applyAuth);
    window.addEventListener('zuser:identity', applyAuth);
    applyAuth();
    initPushModal();
  }

  /* ======================================================================
     /submission.html?id=
     ====================================================================== */
  function initSubmissionPage() {
    var container = $('[data-submission-article]');
    if (!container) return;
    var titleEl = $('[data-submission-title]');
    var id = new URLSearchParams(location.search).get('id') || '';
    function emptyCard(msg, isError) {
      container.innerHTML = '';
      var card = el('div', 'push-card');
      var e = el('div', 'push-empty', msg);
      if (isError) e.style.color = 'var(--orange)';
      card.appendChild(e);
      var actions = el('div', 'push-result-actions');
      actions.style.justifyContent = 'center';
      actions.style.marginTop = '12px';
      var back = el('a', 'push-btn-primary', T('去推送到 Z-Studio', 'Push to Z-Studio'));
      back.href = '/im.html?push=1';
      actions.appendChild(back);
      card.appendChild(actions);
      container.appendChild(card);
    }
    if (!id) { emptyCard(T('缺少投稿编号，无法打开内容页。', 'Missing submission ID.'), true); return; }
    fetch('/api/zstudio/submissions/' + encodeURIComponent(id), { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.ok || !res.data.item) {
          emptyCard(res.status === 404 ? T('这条投稿不存在或已被删除。', 'This submission does not exist or was removed.') : T('加载失败，请稍后重试。', 'Could not load this submission. Please try again.'), true);
          return;
        }
        var item = res.data.item;
        document.title = (item.title || T('用户投稿', 'Community submission')) + ' · Z-Studio';
        if (titleEl) {
          titleEl.removeAttribute('data-zh');
          titleEl.removeAttribute('data-en');
          titleEl.setAttribute('data-no-i18n', '');
          titleEl.textContent = item.title || T('用户投稿', 'Community submission');
        }
        var cat = catNames(item);
        container.innerHTML = '';
        var head = el('div', 'push-article-head');
        var meta = el('div', 'push-article-meta');
        meta.appendChild(el('span', 'push-chip is-accent', cat.l3 || T('用户投稿', 'Community submission')));
        meta.appendChild(el('span', 'push-chip', nameOf(item.author)));
        meta.appendChild(el('span', 'push-chip', fmtDate(item.created_at)));
        meta.appendChild(el('span', 'push-chip', T('来源：Z-Studio 用户投稿', 'Source: Z-Studio community')));
        head.appendChild(meta);
        container.appendChild(head);
        var card = el('div', 'push-card');
        if (cat.l1 || cat.l2 || cat.l3) {
          var cats = el('div', 'push-result-meta');
          if (cat.l1) cats.appendChild(el('span', 'push-chip', cat.l1));
          if (cat.l2) cats.appendChild(el('span', 'push-chip', cat.l2));
          if (cat.l3) cats.appendChild(el('span', 'push-chip is-accent', cat.l3 + (item.conf ? ' · ' + Math.round(item.conf * 100) + '%' : '')));
          if (item.user_selected) cats.appendChild(el('span', 'push-chip', T('用户选择分类', 'Category chosen by author')));
          card.appendChild(cats);
        }
        var body = el('div', 'push-article-body');
        var paras = String(item.text || '').split(/\n{2,}/);
        paras.forEach(function (p) {
          var elp = el('p', '', p);
          elp.style.whiteSpace = 'pre-wrap';
          body.appendChild(elp);
        });
        card.appendChild(body);
        if (item.images && item.images.length) {
          var gallery = el('div', 'push-article-images');
          item.images.forEach(function (im) {
            var img = el('img');
            img.src = im.url;
            img.alt = item.title || '';
            img.loading = 'lazy';
            gallery.appendChild(img);
          });
          card.appendChild(gallery);
        }
        if (item.files && item.files.length) {
          var fileBox = el('div', 'push-article-files');
          fileBox.appendChild(el('div', 'push-article-files-title', T('附件（点击下载）', 'Attachments (click to download)')));
          item.files.forEach(function (f) {
            var link = el('a', 'push-article-file');
            link.href = f.url;
            link.setAttribute('download', f.name || '');
            link.appendChild(el('span', 'push-file-ico', fileExt(f.name)));
            var finfo = el('span', 'push-file-info');
            finfo.appendChild(el('b', 'push-file-name', f.name || T('附件', 'Attachment')));
            finfo.appendChild(el('span', 'push-file-meta', fmtBytes(f.bytes || 0)));
            link.appendChild(finfo);
            link.appendChild(el('span', 'push-article-file-dl', T('下载', 'Download')));
            fileBox.appendChild(link);
          });
          card.appendChild(fileBox);
        }
        if (item.keywords && item.keywords.length) {
          var kws = el('div', 'push-result-meta');
          item.keywords.slice(0, 8).forEach(function (k) { kws.appendChild(el('span', 'push-chip', '#' + k)); });
          card.appendChild(kws);
        }
        var actions = el('div', 'push-article-actions');
        var copy = el('button', 'push-copy-btn', T('复制本页链接', 'Copy link'));
        copy.type = 'button';
        copy.addEventListener('click', function () {
          var text = location.href;
          var done = function () { copy.textContent = T('已复制链接', 'Link copied'); setTimeout(function () { copy.textContent = T('复制本页链接', 'Copy link'); }, 1800); };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(function () { window.prompt(T('复制链接', 'Copy link'), text); });
          else window.prompt(T('复制链接', 'Copy link'), text);
        });
        actions.appendChild(copy);
        var more = el('a', 'push-btn-primary', T('推送到 Z-Studio', 'Push to Z-Studio'));
        more.href = '/im.html?push=1';
        actions.appendChild(more);
        var feeds = el('a', 'push-btn-ghost', T('RSS / Atom 订阅', 'RSS / Atom feeds'));
        feeds.href = '/feeds.html';
        actions.appendChild(feeds);
        card.appendChild(actions);

        var ownerApplied = false;
        function applyOwnerControls() {
          if (ownerApplied) return;
          var u = window.ZUser && ZUser.state ? ZUser.state.user : null;
          if (!u || !item.author) return;
          if (Number(u.id) !== Number(item.author.id) && u.role !== 'admin') return;
          ownerApplied = true;
          var wrap = el('div', 'push-owner-wrap');
          var msg = el('div', 'push-msg');
          msg.hidden = true;
          wrap.appendChild(msg);
          var bar = el('div', 'push-owner-bar');
          bar.appendChild(el('span', 'push-owner-label', T('这是你推送的投稿：', 'This is your submission:')));
          var editLink = el('a', 'push-btn-primary', T('编辑这条投稿', 'Edit this submission'));
          editLink.href = '/im.html?push=1&edit=' + encodeURIComponent(item.id || id);
          bar.appendChild(editLink);
          var delBtn = el('button', 'push-danger-btn', T('删除这条投稿', 'Delete this submission'));
          delBtn.type = 'button';
          delBtn.addEventListener('click', async function () {
            var title = item.title || T('这条投稿', 'this submission');
            var ok = window.confirm(T(
              '确定删除《' + title + '》吗？删除后内容页、站内动态与 RSS / Atom 都会移除，图片与附件也会清理，且无法恢复。',
              'Delete "' + title + '"? Its permalink page, site activity entry and RSS / Atom item will be removed, its images and attachments cleaned up, and this cannot be undone.'
            ));
            if (!ok) return;
            var old = delBtn.textContent;
            delBtn.disabled = true;
            delBtn.textContent = T('删除中…', 'Deleting…');
            msg.hidden = true;
            try {
              var resp = await fetch('/api/zstudio/submissions/' + encodeURIComponent(item.id || id), {
                method: 'DELETE',
                credentials: 'same-origin',
                headers: { 'Accept': 'application/json', 'X-CSRF-Token': (window.ZUser && ZUser.state && ZUser.state.csrf) || '' }
              });
              var data = {};
              try { data = await resp.json(); } catch (e) { data = {}; }
              if (resp.status === 200 && data.ok) {
                if (titleEl) { titleEl.removeAttribute('data-zh'); titleEl.removeAttribute('data-en'); titleEl.setAttribute('data-no-i18n', ''); titleEl.textContent = T('投稿已删除', 'Submission deleted'); }
                document.title = T('投稿已删除', 'Submission deleted') + ' · Z-Studio';
                emptyCard(T('这条投稿已删除，内容页、站内动态与 RSS / Atom 已同步清理。', 'This submission was deleted; its permalink page, site activity entry and RSS / Atom item were cleaned up.'), false);
                return;
              }
              if (resp.status === 401) { msg.textContent = T('登录状态已失效，请重新登录后再删除。', 'Your session has expired; sign in again to delete.'); }
              else if (resp.status === 403 && data.error === 'bad_csrf') { msg.textContent = T('登录状态已更新，请刷新页面后重试。', 'Session changed; refresh the page and try again.'); }
              else if (resp.status === 403) { msg.textContent = T('你只能删除自己推送的投稿。', 'You can only delete your own submissions.'); }
              else if (resp.status === 404) { msg.textContent = T('这条投稿已不存在。', 'This submission no longer exists.'); }
              else if (resp.status === 429) { msg.textContent = T('操作太频繁，请稍后再试。', 'Too many requests; please wait a moment and try again.'); }
              else { msg.textContent = T('删除失败：' + (data.error || ('HTTP ' + resp.status)) + '，请稍后重试。', 'Delete failed: ' + (data.error || ('HTTP ' + resp.status)) + '. Please try again.'); }
              msg.hidden = false;
            } catch (e) {
              msg.textContent = T('网络异常，未能删除，请检查网络后重试。', 'Network error; could not delete. Check your connection and try again.');
              msg.hidden = false;
            } finally {
              if (delBtn.isConnected) { delBtn.disabled = false; delBtn.textContent = old; }
            }
          });
          bar.appendChild(delBtn);
          wrap.appendChild(bar);
          card.appendChild(wrap);
        }
        if (window.ZUser && ZUser.state && ZUser.state.loaded) applyOwnerControls();
        else {
          if (window.ZUser && ZUser.onReady) ZUser.onReady(applyOwnerControls);
          window.addEventListener('zuser:ready', applyOwnerControls);
        }
        container.appendChild(card);
      })
      .catch(function () { emptyCard(T('网络异常，加载失败，请稍后重试。', 'Network error; could not load this submission.'), true); });
  }

  function init() {
    initPushPage();
    initSubmissionPage();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
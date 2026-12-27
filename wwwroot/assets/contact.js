(function () {
  'use strict';
  var form = document.querySelector('[data-contact-form]');
  if (!form) return;
  var statusBox = document.getElementById('contact-status');
  var submitBtn = form.querySelector('[data-contact-submit]');

  function isEn() {
    return (document.documentElement.getAttribute('data-lang') || 'zh') === 'en';
  }
  function msg(zh, en) { return isEn() ? en : zh; }
  function show(type, text) {
    if (!statusBox) return;
    statusBox.className = 'contact-status ' + (type === 'ok' ? 'is-ok' : 'is-error');
    statusBox.textContent = text;
  }
  function setBusy(busy) {
    if (submitBtn) {
      submitBtn.disabled = !!busy;
      submitBtn.textContent = busy ? msg('发送中…', 'Sending…') : msg('发送留言', 'Send message');
    }
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var fd = new FormData(form);
    var payload = {
      name: String(fd.get('name') || '').trim(),
      email: String(fd.get('email') || '').trim(),
      subject: String(fd.get('subject') || '').trim(),
      message: String(fd.get('message') || '').trim(),
      website: String(fd.get('website') || '').trim()
    };
    if (!payload.subject) {
      show('error', msg('请填写主题。', 'Please enter a subject.'));
      return;
    }
    if (payload.message.length < 2) {
      show('error', msg('请填写留言内容（至少 2 个字）。', 'Please write your message (at least 2 characters).'));
      return;
    }
    if (payload.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
      show('error', msg('邮箱格式不正确，请检查后再试。', 'Please enter a valid email address.'));
      return;
    }
    setBusy(true);
    show('ok', msg('正在发送…', 'Sending…'));
    fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, data: data };
      });
    }).then(function (r) {
      setBusy(false);
      var d = r.data || {};
      if (r.status === 200 && d.ok) {
        var replyHint = payload.email
          ? msg('如管理员决定回复，会通过你留下的邮箱联系你。', 'If the site owner decides to reply, he will contact you at the email you left.')
          : msg('如需回复，请在留言里留下联系方式。', 'For a reply, leave your contact details in the message.');
        var text = msg(
          '留言已收到（编号 #' + (d.id || '-') + '）。管理员不会主动逐条翻看；站点后台 会整理并给管理员发站内消息，管理员用手机看到后再决定是否处理，不一定会马上回复。',
          'Message received (#' + (d.id || '-') + '). the site owner does not actively read this inbox; the site\'s autonomous AI organizes it and sends him an in-site notification, which he checks on his phone. He may not reply right away.'
        ) + replyHint;
        show('ok', text);
        form.reset();
      } else if (r.status === 429 || d.error === 'rate_limited') {
        show('error', msg('留言过于频繁，请稍后再试。', 'Too many messages. Please try again later.'));
      } else {
        show('error', (d.message && typeof d.message === 'string' ? d.message + ' ' : '') + msg('发送失败，请稍后重试，或到社区论坛联系管理员。', 'Failed to send. Please try again later or reach the site owner on the forum.'));
      }
    }).catch(function () {
      setBusy(false);
      show('error', msg('网络异常，发送失败，请稍后重试。', 'Network error. Please try again later.'));
    });
  });
})();
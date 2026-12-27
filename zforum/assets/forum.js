/* zforum 前端少量增强：复制 QQ 群号（无内联脚本，符合 CSP） */
(function () {
  'use strict';

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (ok) resolve();
        else reject(new Error('copy failed'));
      } catch (e) {
        reject(e);
      }
    });
  }

  var buttons = document.querySelectorAll('.js-copy');
  Array.prototype.forEach.call(buttons, function (btn) {
    var original = btn.textContent;
    btn.addEventListener('click', function () {
      var text = btn.getAttribute('data-copy') || '';
      copyText(text).then(
        function () {
          btn.textContent = '已复制';
          setTimeout(function () {
            btn.textContent = original;
          }, 1800);
        },
        function () {
          btn.textContent = '请手动复制';
          setTimeout(function () {
            btn.textContent = original;
          }, 1800);
        }
      );
    });
  });
})();
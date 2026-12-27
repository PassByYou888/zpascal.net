(function () {
  try {
    var k = 'zstudio-theme';
    var t = localStorage.getItem(k);
    if (t !== 'dark' && t !== 'light') {
      t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', t);
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
  try {
    var q = new URLSearchParams(location.search).get('lang');
    var saved = null;
    try { saved = localStorage.getItem('zstudio-lang'); } catch (e0) {}
    var l = null;
    if (q === 'zh' || q === 'en') {
      l = q;
      try { localStorage.setItem('zstudio-lang', l); } catch (e1) {}
    } else if (saved === 'zh' || saved === 'en') {
      l = saved;
    } else {
      var primary = '';
      try {
        primary = (navigator.languages && navigator.languages.length && navigator.languages[0]) || navigator.language || '';
      } catch (e2) {}
      primary = String(primary || '').toLowerCase().replace(/_/g, '-');
      var isSimplifiedZh = primary === 'zh' || primary === 'zh-cn' || primary === 'zh-hans' || primary.indexOf('zh-hans-') === 0 || primary === 'zh-sg' || primary === 'zh-my';
      l = isSimplifiedZh ? 'zh' : 'en';
    }
    document.documentElement.lang = l === 'en' ? 'en' : 'zh-CN';
    document.documentElement.setAttribute('data-lang', l);
    document.documentElement.setAttribute('data-lang-auto', (q === 'zh' || q === 'en' || saved === 'zh' || saved === 'en') ? 'manual' : 'auto');
  } catch (e3) {
    document.documentElement.setAttribute('data-lang', 'en');
    document.documentElement.lang = 'en';
  }
})();
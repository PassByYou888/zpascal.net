'use strict';

/**
 * 轻量 Markdown 子集渲染器（帖子正文用）。
 * 原则：先转义 HTML，再仅生成白名单标签；链接只允许 http/https。
 * 支持：段落、换行、## 标题、``` 代码块、行内 `code`、**加粗**、
 *       [文字](http链接)、裸 URL 自动链接、> 引用、- / 1. 列表。
 */

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeUrl(url) {
  // 已经过 escapeHtml，引号已被转义；这里只接受 http/https 绝对地址
  return /^https?:\/\/[^\s<>"']+$/i.test(url) ? url : null;
}

function linkTag(url, inner) {
  const safe = safeUrl(url);
  if (!safe) return inner;
  return '<a href="' + safe.replace(/&amp;/g, '&amp;') + '" target="_blank" rel="noopener nofollow ugc">' + inner + '</a>';
}

function renderInline(raw) {
  const text = String(raw == null ? '' : raw);
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts
    .map((part) => {
      if (/^`[^`\n]+`$/.test(part)) {
        return '<code>' + escapeHtml(part.slice(1, -1)) + '</code>';
      }
      let s = escapeHtml(part);
      // Markdown 链接：[文字](https://...)
      s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, function (m, label, url) {
        return linkTag(url, label);
      });
      // 加粗
      s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      // 裸 URL 自动链接（前面必须是行首或空白/中文标点，避开已有 href="...）
      s = s.replace(/(^|[\s（(：，。])(https?:\/\/[^\s<>"'）)]+)/g, function (m, pre, url) {
        const trailing = /[.,;:!?，。；：！？]$/.test(url) ? url.slice(-1) : '';
        const clean = trailing ? url.slice(0, -1) : url;
        return pre + linkTag(clean, clean) + trailing;
      });
      return s;
    })
    .join('');
}

function renderMarkdown(src) {
  const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let i = 0;

  function flushPara() {
    if (para.length) {
      out.push('<p>' + para.map(renderInline).join('<br>') + '</p>');
      para = [];
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    // 围栏代码块
    if (/^```/.test(line)) {
      flushPara();
      const lang = line.slice(3).trim().replace(/[^A-Za-z0-9_+#-]/g, '').slice(0, 16);
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // 跳过结束围栏
      out.push('<pre><code' + (lang ? ' class="lang-' + lang + '"' : '') + '>' + escapeHtml(code.join('\n')) + '</code></pre>');
      continue;
    }

    // 空行
    if (/^\s*$/.test(line)) {
      flushPara();
      i += 1;
      continue;
    }

    // 引用 > ...
    if (/^>\s?/.test(line)) {
      flushPara();
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ''));
        i += 1;
      }
      out.push('<blockquote><p>' + buf.map(renderInline).join('<br>') + '</p></blockquote>');
      continue;
    }

    // 标题 ## / ### / ####
    let m = /^(#{2,4})\s+(.+?)\s*#*$/.exec(line);
    if (m) {
      flushPara();
      const level = m[1].length;
      out.push('<h' + level + '>' + renderInline(m[2]) + '</h' + level + '>');
      i += 1;
      continue;
    }

    // 列表（无序 - / *，有序 1.）
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      flushPara();
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''));
        i += 1;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push('<' + tag + '>' + items.map((t) => '<li>' + renderInline(t) + '</li>').join('') + '</' + tag + '>');
      continue;
    }

    para.push(line);
    i += 1;
  }

  flushPara();
  return out.join('\n');
}

/** 生成纯文本摘要（去 Markdown 记号，截断） */
function plainSummary(src, maxLen) {
  const text = String(src == null ? '' : src)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = maxLen || 120;
  return text.length > limit ? text.slice(0, limit) + '…' : text;
}

module.exports = { escapeHtml, renderMarkdown, renderInline, plainSummary };
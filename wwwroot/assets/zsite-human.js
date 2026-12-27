/* __SITE_HOST__ 轻量真人校验（20261226z23）
 * 浏览器加载后向 /api/human/status 查询是否已有通行证；
 * 若没有，则领取一次性挑战并完成 SHA-256 工作量证明（PoW），再向 /api/human/verify 换取
 * HttpOnly 签名 Cookie `zf_hp`（12 小时有效，不绑定 IP）。整个过程静默、无感，正常点击不受影响。
 */
(function () {
  'use strict';
  if (window.__ZF_HUMAN_BOOTED) return;
  window.__ZF_HUMAN_BOOTED = true;
  if (!window.fetch) return;

  // 同步 SHA-256（输入为 ASCII；挑战串与数字均为 ASCII）
  var SHA_K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  var SHA_H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  function sha256Hex(ascii) {
    var bytes = [];
    for (var i = 0; i < ascii.length; i++) {
      var ch = ascii.charCodeAt(i);
      if (ch >> 8) return '';
      bytes.push(ch);
    }
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    bytes.push(0, 0, 0, 0);
    bytes.push((bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);
    var H = SHA_H0.slice();
    var w = new Array(64);
    for (var off = 0; off < bytes.length; off += 64) {
      for (var j = 0; j < 16; j++) {
        w[j] = ((bytes[off + j * 4] << 24) | (bytes[off + j * 4 + 1] << 16) | (bytes[off + j * 4 + 2] << 8) | bytes[off + j * 4 + 3]) >>> 0;
      }
      for (j = 16; j < 64; j++) {
        var x = w[j - 15], y = w[j - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (j = 0; j < 64; j++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var chx = (e & f) ^ (~e & g);
        var t1 = (h + S1 + chx + SHA_K[j] + w[j]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = '';
    for (i = 0; i < 8; i++) out += ('00000000' + H[i].toString(16)).slice(-8);
    return out;
  }

  function solve(challenge, difficulty) {
    var d = Math.min(5, Math.max(1, parseInt(difficulty, 10) || 3));
    var prefix = new Array(d + 1).join('0');
    for (var i = 0; i < 2000000; i++) {
      var h = sha256Hex(challenge + ':' + i);
      if (h && h.slice(0, d) === prefix) return i;
    }
    return -1;
  }

  function mark(ok) {
    window.__ZF_HUMAN = !!ok;
    try { document.documentElement.setAttribute('data-human', ok ? '1' : '0'); } catch (e) {}
    try {
      if (ok && window.dispatchEvent && typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new window.CustomEvent('zf:human', { detail: { ok: true } }));
      }
    } catch (e2) {}
  }

  var busy = false;
  var retryTimer = null;
  function retryLater() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () { retryTimer = null; verify(); }, 4000);
  }

  function verify() {
    if (busy) return;
    busy = true;
    fetch('/api/human/challenge', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok || !d.challenge) throw new Error('challenge_failed');
        var sol = solve(d.challenge, d.difficulty);
        if (sol < 0) throw new Error('solve_failed');
        return fetch('/api/human/verify', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challenge: d.challenge, solution: String(sol) })
        });
      })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (d) {
        busy = false;
        if (d && d.ok && d.human) {
          mark(true);
          try { localStorage.setItem('zf-human-at', String(Date.now())); } catch (e) {}
        } else {
          mark(false);
          retryLater();
        }
      })
      .catch(function () {
        busy = false;
        mark(false);
        retryLater();
      });
  }

  function check() {
    if (busy) return;
    busy = true;
    fetch('/api/human/status', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r && r.ok ? r.json() : null; })
      .then(function (d) {
        busy = false;
        if (d && d.ok && d.human) mark(true);
        else verify();
      })
      .catch(function () {
        busy = false;
        retryLater();
      });
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(check, 0);
  } else {
    document.addEventListener('DOMContentLoaded', check, { once: true });
  }
})();
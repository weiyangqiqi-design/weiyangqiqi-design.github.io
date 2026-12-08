/* ==========================================================
   motion-extras.js
   2026-12-08 新增：
   1) 给 D8 可点击卡片加呼吸提示，并给对应时间轴节点注入脉冲光环
   2) D8 履历卡所在列的散点流光：无 hover 自动播放，进入视口才跑，离开暂停
   零依赖，原生 JS；样式见 css/motion-extras.css
   ========================================================== */
(function () {
  'use strict';

  /* ---------- 1. D8 卡片点击提示 ---------- */
  (function initCareerHint() {
    var card = document.querySelector('.cg-card--link');
    if (!card || !card.parentElement) return;

    card.classList.add('has-click-hint');

    /* D8 是 4 张履历卡里的第 2 张，对应第 2 颗 .cg-node */
    var nodes = card.parentElement.querySelectorAll('.cg-node');
    var node = nodes[1];
    if (!node || node.querySelector('.cg-node-hint')) return;

    var ring = document.createElement('span');
    ring.className = 'cg-node-hint';
    ring.setAttribute('aria-hidden', 'true');
    node.appendChild(ring);
  })();

  /* ---------- 2. D8 卡片所在列的散点流光 ---------- */
  (function initDotFlow() {
    var root = document.getElementById('dot-flow');
    var canvas = root && root.querySelector('.dot-flow__canvas');
    if (!canvas || !canvas.getContext) return;

    var ctx = canvas.getContext('2d');
    var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var GAP = 11;          // 点阵间距（CSS px）—— 比原先更密
    var SWEEP_MS = 3600;   // 一道流光扫过的周期（收紧节奏）
    var w = 1, h = 1, dpr = 1;
    var dots = [];
    var raf = 0;
    var inView = true;

    /* 把点阵锚到 D8 卡片所在列：覆盖卡片 + 时间轴节点 + 年份标记这一整块。
       offsetLeft/Top 相对 .career-grid（position:relative），不受横向滚动影响。 */
    function place() {
      var card = document.querySelector('.cg-card--link');
      var grid = root.parentElement;
      if (!card || !grid) return;
      /* 横向铺开到卡片宽度的约 2.4 倍，左右留白更充裕 */
      var width = Math.max(240, card.offsetWidth * 2.4);
      var padX = (width - card.offsetWidth) / 2;
      var left = card.offsetLeft - padX;
      var top = card.offsetTop - 8;
      var height = Math.max(60, grid.offsetHeight - card.offsetTop + 10);
      root.style.left = left + 'px';
      root.style.top = top + 'px';
      root.style.width = width + 'px';
      root.style.height = height + 'px';
    }

    function build() {
      place();
      var rect = root.getBoundingClientRect();
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      dots = [];
      var rows = Math.max(4, Math.floor(h / GAP));
      for (var r = 0; r < rows; r++) {
        var t = r / (rows - 1 || 1);
        /* 上窄下宽的扇形排布，呼应 Bencho 底部那片散点的聚散感 */
        var spread = 0.78 + 0.22 * Math.pow(t, 0.72);
        var x0 = (w - w * spread) / 2 + GAP / 2;
        var x1 = (w + w * spread) / 2;
        for (var x = x0; x <= x1; x += GAP) {
          dots.push({
            x: x,
            y: (r + 0.5) * (h / rows),
            row: t,
            phase: (x / w) * Math.PI * 2 + t * 2.4
          });
        }
      }
    }

    function draw(now) {
      ctx.clearRect(0, 0, w, h);

      var s = now / 1000;
      /* 流光带从左到右扫过；带内点被点亮、微微变大 */
      var sweep = ((now % SWEEP_MS) / SWEEP_MS) * (w + 120) - 60;
      var band = Math.max(42, w * 0.38);

      for (var i = 0; i < dots.length; i++) {
        var d = dots[i];

        /* 极轻的横向起伏，让散点不是死板的方阵 */
        var wobble = Math.sin((d.x / w) * Math.PI * 2 + s * 0.8 + d.row * 2) * (2 + d.row * 2.5);
        var y = d.y + wobble;

        /* 斜向流光：下面的行稍晚一点被扫到，像光带扫过一片波浪 */
        var dist = Math.abs(d.x + (d.row - 0.5) * 46 - sweep);
        var heat = Math.max(0, 1 - dist / band);
        heat = heat * heat * (3 - 2 * heat); // smoothstep，边缘更柔

        /* 第二道更慢的呼吸波：即使主光带不在，也有零星点在轻轻发亮 */
        var ambient = 0.18 * (0.5 + 0.5 * Math.sin(s * 1.3 - (d.x / w) * Math.PI * 2 + d.row * 1.6));
        heat = Math.max(heat, ambient);

        var idle = 0.20 + 0.12 * d.row + 0.05 * Math.sin(s * 0.7 + d.phase);
        var alpha = Math.min(0.98, idle + heat * 0.70);
        var radius = 0.65 + d.row * 0.5 + heat * 0.95;

        /* 静息：页面既有品牌紫；被扫到：亮紫 → 近白的淡紫 */
        var cr = Math.round(122 + heat * 104);
        var cg = Math.round(28 + heat * 140);
        var cb = 250;

        ctx.fillStyle = 'rgba(' + cr + ',' + cg + ',' + cb + ',' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(d.x, y, radius, 0, Math.PI * 2);
        ctx.fill();

        if (heat > 0.22) {
          ctx.fillStyle = 'rgba(155,70,255,' + (0.10 * heat).toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(d.x, y, radius + 3.2 * heat, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    function loop(now) {
      if (!inView || document.hidden) {
        raf = 0;
        return;
      }
      draw(now);
      raf = requestAnimationFrame(loop);
    }

    function start() {
      if (reduce || raf || !inView || document.hidden) return;
      raf = requestAnimationFrame(loop);
    }

    function stop() {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }

    build();
    if (reduce) {
      draw(0);
    } else {
      start();
    }

    function rebuild() {
      build();
      if (reduce) draw(0);
    }

    if ('ResizeObserver' in window) {
      new ResizeObserver(rebuild).observe(root);
    } else {
      window.addEventListener('resize', rebuild);
    }

    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          inView = e.isIntersecting;
          if (inView) start();
          else stop();
        });
      }, { threshold: 0.01 });
      io.observe(root);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stop();
      else start();
    });
  })();

  /* ---------- 3. D8 卡片 hover 气泡：流式打字 ----------
     文本逻辑与作品集 main.js 的 initDescTypewriter 完全一致：
     同样的 PER_CHAR/DUR_MIN/DUR_MAX/DELAY、rAF+时间戳推进、预生成顿挫节拍、
     完成看门狗、高度锁、mouseleave 淡出后补满。
     唯一差异：气泡用 fixed 定位（卡片顶在 overflow-y:hidden 容器上沿），
     需在 hover 期间跟随卡片位置。 */
  (function initD8Bubble() {
    var card = document.querySelector('.cg-card--link');
    var bubble = document.querySelector('.cg-card-bubble');
    if (!card || !bubble) return;
    var p = bubble.querySelector('.cg-card-bubble__desc');
    if (!p) return;

    var mq = function (q) { return window.matchMedia && window.matchMedia(q).matches; };
    if (mq('(prefers-reduced-motion: reduce)') || mq('(hover: none)')) return;

    var PER_CHAR = 46, DUR_MIN = 400, DUR_MAX = 1900, DELAY = 120;

    /* 把文本搬进 span（JS 失效时原文仍完整留在 <p> 里） */
    var full = (p.textContent || '').replace(/^\s+|\s+$/g, '');
    if (!full) return;
    var span = document.createElement('span');
    span.className = 'desc-txt';
    span.textContent = full;
    p.textContent = '';
    p.appendChild(span);

    var raf = 0, tid = 0, wd = 0, typing = false, followRaf = 0;

    /* 高度锁：先量完整文案高度写进 --desc-h，打字时不逐行顶高 */
    function measure() {
      var keep = span.textContent;
      p.style.removeProperty('--desc-h');
      span.textContent = full;
      var h = p.offsetHeight;
      span.textContent = keep;
      if (h > 0) p.style.setProperty('--desc-h', h + 'px');
    }

    /* 视口跟随：气泡居中贴在卡片正上方，底边留 8px。
       页面是内部滚动容器，scroll 时 getBoundingClientRect 会变，故 hover 期间每帧更新。 */
    function follow() {
      var r = card.getBoundingClientRect();
      var bw = bubble.offsetWidth;
      var bh = bubble.offsetHeight;
      var x = r.left + r.width / 2 - bw / 2;
      var y = r.top - bh - 8;
      /* 顶部空间不够时翻到卡片下方，避免盖住 tab 栏 */
      if (y < 6) y = r.bottom + 8;
      /* 左右不越出视口 */
      x = Math.max(8, Math.min(x, window.innerWidth - bw - 8));
      bubble.style.left = Math.round(x) + 'px';
      bubble.style.top = Math.round(y) + 'px';
      followRaf = requestAnimationFrame(follow);
    }

    function finish() {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (wd) { clearTimeout(wd); wd = 0; }
      span.textContent = full;
      bubble.classList.remove('is-typing');
      typing = false;
    }
    function stop() {
      if (tid) { clearTimeout(tid); tid = 0; }
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (wd) { clearTimeout(wd); wd = 0; }
      bubble.classList.remove('is-typing');
      typing = false;
    }
    function run() {
      var n = full.length;
      var dur = Math.min(DUR_MAX, Math.max(DUR_MIN, n * PER_CHAR));
      var ticks = [], acc = 0;
      while (acc < n) {
        var s = 1 + (Math.random() < 0.42 ? 1 : 0) + (Math.random() < 0.14 ? 1 : 0);
        s = Math.min(s, n - acc);
        acc += s;
        ticks.push(acc);
      }
      var per = dur / ticks.length;
      span.textContent = '';
      bubble.classList.add('is-typing');
      typing = true;
      wd = setTimeout(function () { wd = 0; finish(); }, dur + 240);
      var t0 = 0;
      function step(ts) {
        if (!t0) t0 = ts;
        var idx = Math.floor((ts - t0) / per);
        if (idx >= ticks.length) { finish(); return; }
        span.textContent = full.slice(0, idx > 0 ? ticks[idx - 1] : 0);
        raf = requestAnimationFrame(step);
      }
      raf = requestAnimationFrame(step);
    }

    card.addEventListener('mouseenter', function () {
      stop();
      measure();
      bubble.classList.add('is-open');
      if (!followRaf) followRaf = requestAnimationFrame(follow);
      span.textContent = '';
      tid = setTimeout(function () { tid = 0; run(); }, DELAY);
    });
    card.addEventListener('mouseleave', function () {
      stop();
      bubble.classList.remove('is-open');
      if (followRaf) { cancelAnimationFrame(followRaf); followRaf = 0; }
      /* 淡出结束后再补满，避免半路闪一下 */
      tid = setTimeout(function () { tid = 0; span.textContent = full; }, 320);
    });

    measure();
    window.addEventListener('load', measure);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  })();
})();

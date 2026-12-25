/* ============================================================
 * 光标流光 · 细丝光迹 (cursor-trail.js)
 * ------------------------------------------------------------
 * 视觉参考:暗底紫色竖向光丝(亮核 + 渐淡细长尾迹)与细密金丝星火。
 * 结构分五层,由下到上:
 *   ① 柔光带  —— 宽而极淡的紫晕,把光丝从底色里托起来
 *   ② 并行细丝 —— 6 条亚像素细丝沿真实路径延展,尾部缓慢散开(丝状肌理)
 *   ③ 亮芯    —— 沿中心线的一缕近白细线,头亮尾隐
 *   ④ 光核    —— 光标处一枚凝聚的白紫光点
 *   ⑤ 星火    —— 沿路径散落的极细碎光点
 * 运动学:速度越快,尾迹越长、细丝越舒展;停下后自然收束消散。
 * 性能:单 canvas 随头部平移,空闲自动停帧并移除;dpr 上限 2;
 *       尊重 prefers-reduced-motion,仅鼠标指针启用。
 * ============================================================ */
(() => {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  /* ---- 可调参数(折中版;行尾依次 = 收敛版 / 宽松版,可随时切换) ---- */
  const LIFE = 510;          // 尾迹寿命(ms)                 420 / 620
  const BASE_LEN = 125;      // 慢速时的尾迹长度(px)          90 / 160
  const MAX_LEN = 215;       // 快速甩动时的尾迹长度(px)      155 / 280
  const SAMPLE_GAP = 4;      // 沿轨迹重采样间距(px)          4 / 5
  const STROKE_SPAN = 4;    // 相邻采样点合并成一条折线
  const STRANDS = 6;         // 并行细丝条数                  5 / 7
  const RADIUS = 250;        // 局部画布半径(覆盖最大尾迹+扩散)190 / 320
  const MAX_SPARKS = 30;     // 星火粒子池上限                22 / 40

  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'cursor-trail';
  canvas.style.cssText = `
    position: fixed; top: 0; left: 0; z-index: 10000;
    width: ${RADIUS * 2}px; height: ${RADIUS * 2}px;
    pointer-events: none; user-select: none;
  `;
  let ctx, core, spark;

  function prepareBrushes() {
    ctx = canvas.getContext('2d');
    if (!ctx) return;

    /* ---- 预渲染「头部光核」笔刷:近白核心 + 逐级柔化的品牌紫晕 ---- */
    core = document.createElement('canvas');
    core.width = core.height = 64;
    const cp = core.getContext('2d');
    const coreGrad = cp.createRadialGradient(32, 32, 0, 32, 32, 32);
    coreGrad.addColorStop(0,    'rgba(255, 252, 255, 1)');
    coreGrad.addColorStop(.075, 'rgba(244, 226, 255, .94)');
    coreGrad.addColorStop(.18,  'rgba(202, 144, 255, .62)');
    coreGrad.addColorStop(.40,  'rgba(160, 76, 255, .24)');
    coreGrad.addColorStop(.72,  'rgba(136, 52, 255, .06)');
    coreGrad.addColorStop(1,    'rgba(120, 40, 255, 0)');
    cp.fillStyle = coreGrad;
    cp.fillRect(0, 0, 64, 64);

    /* ---- 星火粒子的柔点笔刷 ---- */
    spark = document.createElement('canvas');
    spark.width = spark.height = 16;
    const sp = spark.getContext('2d');
    const sparkGrad = sp.createRadialGradient(8, 8, 0, 8, 8, 8);
    sparkGrad.addColorStop(0,   'rgba(255, 246, 255, .95)');
    sparkGrad.addColorStop(.28, 'rgba(214, 168, 255, .48)');
    sparkGrad.addColorStop(1,   'rgba(165, 87, 255, 0)');
    sp.fillStyle = sparkGrad;
    sp.fillRect(0, 0, 16, 16);
  }

  // 并行细丝的固定色阶:亮紫 / 主紫 / 淡紫交替,避免单色发闷
  const strandColors = [
    [214, 168, 255],
    [182, 97, 255],
    [240, 224, 255],
    [155, 70, 255],
    [202, 160, 255],
    [176, 120, 255],
    [228, 196, 255]
  ];
  // 每条细丝的横向偏移与相位(固定 seed,保证相邻帧不抖动)
  const strandSpec = Array.from({ length: STRANDS }, (_, k) => {
    const t = (k - (STRANDS - 1) / 2) / Math.max(1, (STRANDS - 1) / 2); // -1 ~ 1
    return { offset: t * 2.2, phase: k * 1.9, color: 'rgb(' + strandColors[k].join(',') + ')' };
  });

  const points = [];   // 鼠标轨迹 { x, y, t }
  const sparks = [];   // 游离星火 { x, y, t, life, vx, vy, size }
  let frame = 0;
  let speed = 0;       // 平滑后的瞬时速度(px/ms)
  let lastSparkArc = 0;
  let drawnHead;

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    points.length = 0;
    sparks.length = 0;
    speed = 0;
    lastSparkArc = 0;
    drawnHead = null;
    canvas.remove();
  }

  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

  /* ---- 沿真实路径按弧长重采样,得到等距、平滑的中心线 ---- */
  function samplePath(now, maxLen) {
    const out = [];
    let arc = 0;
    let nextSample = 0;
    for (let i = points.length - 1; i > 0 && arc < maxLen; i--) {
      const a = points[i];      // 较新
      const b = points[i - 1];  // 较旧
      if (now - a.t >= LIFE) break;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      if (dist < .0001) continue;
      const nx = -dy / dist;    // 法向单位向量(用于细丝散开)
      const ny = dx / dist;
      while (nextSample <= arc + dist && nextSample < maxLen) {
        const f = (nextSample - arc) / dist;
        const t = a.t + f * (b.t - a.t); // 插值时间
        out.push({
          x: a.x + dx * f,
          y: a.y + dy * f,
          nx, ny,
          arc: nextSample,
          position: 1 - nextSample / maxLen,
          fade: Math.pow(clamp01(1 - (now - t) / LIFE), .65)
        });
        nextSample += SAMPLE_GAP;
      }
      arc += dist;
    }
    return out;
  }

  function draw() {
    const now = performance.now();
    const head = points[points.length - 1];
    if (!head || (now - head.t >= LIFE && !sparks.length)) return reset();

    ctx.clearRect(0, 0, RADIUS * 2, RADIUS * 2);
    if (drawnHead !== head) {
      canvas.style.transform = `translate3d(${head.x - RADIUS}px, ${head.y - RADIUS}px, 0)`;
      drawnHead = head;
    }

    // 局部坐标:以 head 为原点平移到画布中心
    const ox = RADIUS - head.x;
    const oy = RADIUS - head.y;
    const maxLen = BASE_LEN + (MAX_LEN - BASE_LEN) * clamp01(speed / 1.35);
    const samples = samplePath(now, maxLen);

    if (samples.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const spreadBoost = 1 + clamp01(speed / 1.5) * 1.4;

      function drawStrand(color, strength, exponent, baseWidth, tipWidth, spec) {
        ctx.strokeStyle = color;
        for (let start = 0; start < samples.length - 1; start += STROKE_SPAN) {
          const end = Math.min(start + STROKE_SPAN, samples.length - 1);
          const middle = samples[Math.floor((start + end) / 2)];
          const alpha = Math.pow(middle.position, exponent) * middle.fade * strength;
          if (alpha < .004) continue;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = baseWidth + tipWidth * middle.position;
          ctx.beginPath();
          for (let i = start; i <= end; i++) {
            const p = samples[i];
            const tail = 1 - p.position;
            const offset = spec
              ? spec.offset * (.85 + tail * 4) * spreadBoost +
                Math.sin(p.arc * .042 + spec.phase) * .48 * tail
              : 0;
            const x = p.x + p.nx * offset + ox;
            const y = p.y + p.ny * offset + oy;
            if (i === start) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }

      // 柔光带、六条并行细丝和主亮芯使用同一组路径采样点。
      drawStrand('rgb(148,66,255)', .27, .9, 3, 13);
      strandSpec.forEach((spec, i) => {
        drawStrand(spec.color, .49, 1.05 + i * .09, .52, .68, spec);
      });
      ctx.globalCompositeOperation = 'lighter';
      drawStrand('rgb(248,238,255)', .75, 1.5, .52, 1.15);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    }

    // ④ 头部光核:凝聚的白紫亮点,移动越快越亮、越收束
    const headFade = Math.pow(clamp01(1 - (now - head.t) / LIFE), .7);
    if (headFade > .01) {
      const coreSize = 23 + clamp01(speed / 1.4) * 10;
      ctx.globalAlpha = headFade * (.82 + clamp01(speed / 1.4) * .18);
      ctx.drawImage(core, head.x + ox - coreSize / 2, head.y + oy - coreSize / 2, coreSize, coreSize);
      ctx.globalAlpha = 1;
    }

    // ⑤ 星火:沿路径散落的极细碎光点,短寿命、低密度
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      const age = now - s.t;
      if (age >= s.life) { sparks.splice(i, 1); continue; }
      const f = 1 - age / s.life;
      const x = s.x + s.vx * age + ox;
      const y = s.y + s.vy * age + oy;
      const size = s.size * (.6 + .4 * f);
      ctx.globalAlpha = f * f * .76;
      ctx.drawImage(spark, x - size / 2, y - size / 2, size, size);
    }
    ctx.globalAlpha = 1;

    frame = requestAnimationFrame(draw);
  }

  window.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || reducedMotion.matches) return;
    if (!ctx) prepareBrushes();
    if (!ctx) return;
    const now = performance.now();
    const last = points[points.length - 1];
    if (last && now - last.t >= LIFE) reset();

    const x = event.clientX;
    const y = event.clientY;
    if (last) {
      const dx = x - last.x;
      const dy = y - last.y;
      const dist = Math.hypot(dx, dy);
      const dt = Math.max(now - last.t, 6);
      const v = Math.min(2.4, dist / dt);
      speed = speed * .68 + v * .32;

      // 每隔约 22px 撒一枚星火,沿法向轻微飘散
      if (dist > 1.5 && dist + lastSparkArc >= 22 && sparks.length < MAX_SPARKS && Math.random() < .62) {
        const nx = -dy / dist;
        const ny = dx / dist;
        const side = Math.random() < .5 ? -1 : 1;
        sparks.push({
          x: last.x + nx * side * (.8 + Math.random() * 2.4),
          y: last.y + ny * side * (.8 + Math.random() * 2.4),
          t: now,
          life: 200 + Math.random() * 190,
          vx: nx * side * (.014 + Math.random() * .038) + (Math.random() - .5) * .018,
          vy: ny * side * (.014 + Math.random() * .038) + (Math.random() - .5) * .018,
          size: 2.8 + Math.random() * 3.5
        });
        lastSparkArc = 0;
      } else {
        lastSparkArc += dist;
      }
    }

    points.push({ x, y, t: now });
    // 留下截止点之前的一帧，用于尾端插值。
    if (points.length > 2 && now - points[1].t >= LIFE) {
      let oldest = 1;
      while (now - points[oldest + 1].t >= LIFE) oldest++;
      points.splice(0, oldest);
    }
    if (!frame) {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = canvas.height = Math.round(RADIUS * 2 * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      document.body.appendChild(canvas);
      frame = requestAnimationFrame(draw);
    }
  }, { passive: true });

  document.documentElement.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', reset);
  reducedMotion.addEventListener('change', reset);
})();

/* NEXORA Scene Kit v1
 * Objeto 3D protagonista (WebGL puro, sin dependencias) + escenas que cambian con el scroll.
 * - Cada <section data-scene> define colores (data-bg, data-fg, data-ac) y una pose del objeto
 *   (data-pose / data-pose-m: x y escala rotX rotY opacidad). Al hacer scroll, colores y pose se mezclan.
 * - Respeta prefers-reduced-motion (sin giro, sin scrub, sin parallax) y degrada sin WebGL.
 * Uso: NX.start({model:'jar', palette:{...}, label:'Marca', motion:{...}})
 */
(function () {
  'use strict';
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FINE = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const NX = (window.NX = { ok: false, models: {} });
  const TAU = Math.PI * 2;

  /* ---------- matrices 4x4 (column-major) ---------- */
  const M = {
    id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; },
    T(x, y, z) { const m = M.id(); m[12] = x; m[13] = y; m[14] = z; return m; },
    S(x, y, z) { return [x, 0, 0, 0, 0, y === undefined ? x : y, 0, 0, 0, 0, z === undefined ? x : z, 0, 0, 0, 0, 1]; },
    RX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; },
    RY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; },
    RZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; },
    P(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, (2 * f * n) / (n - f), 0]; },
    ch(...ms) { return ms.reduce((a, b) => M.mul(a, b)); },
  };
  NX.M = M;

  /* ---------- geometría ---------- */
  const geo = () => ({ p: [], n: [], u: [], i: [] });
  const nrm2 = (a) => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };

  // Torno: perfil [[radio, y], ...] de abajo hacia arriba. o.planar = radio para UV plano (discos con dibujo).
  function lathe(prof, o = {}) {
    const seg = o.seg || 72, g = geo();
    const L = [0];
    for (let k = 1; k < prof.length; k++) L[k] = L[k - 1] + Math.hypot(prof[k][0] - prof[k - 1][0], prof[k][1] - prof[k - 1][1]);
    const tot = L[L.length - 1] || 1;
    const sn = [];
    for (let k = 0; k < prof.length - 1; k++) { const dr = prof[k + 1][0] - prof[k][0], dy = prof[k + 1][1] - prof[k][1]; sn.push(nrm2([dy, -dr])); }
    const ptN = (pi, si) => { const own = sn[si], other = sn[pi === si ? si - 1 : si + 1]; if (other && own[0] * other[0] + own[1] * other[1] > 0.6) return nrm2([own[0] + other[0], own[1] + other[1]]); return own; };
    for (let k = 0; k < prof.length - 1; k++) {
      const base = g.p.length / 3;
      for (const [pi, v] of [[k, L[k] / tot], [k + 1, L[k + 1] / tot]]) {
        const pt = prof[pi], nn = ptN(pi, k);
        for (let j = 0; j <= seg; j++) {
          const t = (j / seg) * TAU, c = Math.cos(t), s = Math.sin(t);
          g.p.push(pt[0] * c, pt[1], -pt[0] * s);
          g.n.push(nn[0] * c, nn[1], -nn[0] * s);
          if (o.planar) g.u.push((pt[0] * c) / (2 * o.planar) + 0.5, (pt[0] * s) / (2 * o.planar) + 0.5);
          else g.u.push(j / seg, v);
        }
      }
      for (let j = 0; j < seg; j++) { const a = base + j, b = a + 1, c = a + seg + 1, d = c + 1; g.i.push(a, c, b, b, c, d); }
    }
    return g;
  }
  function sphere(r, steps = 48, seg = 72) {
    const prof = [];
    for (let i = 0; i <= steps; i++) { const a = -Math.PI / 2 + (Math.PI * i) / steps; prof.push([Math.max(0, r * Math.cos(a)), r * Math.sin(a)]); }
    prof[0][0] = 0; prof[steps][0] = 0;
    return lathe(prof, { seg });
  }
  // Toro en el plano XY (de frente a la cámara). a0..a1 permite arcos (asas).
  function torus(R, r, o = {}) {
    const g = geo(), S = o.seg || 64, T = o.tube || 20, a0 = o.a0 ?? 0, a1 = o.a1 ?? TAU;
    for (let i = 0; i <= S; i++) {
      const u = a0 + ((a1 - a0) * i) / S, cu = Math.cos(u), su = Math.sin(u);
      for (let j = 0; j <= T; j++) { const v = (j / T) * TAU, cv = Math.cos(v), sv = Math.sin(v); g.p.push((R + r * cv) * cu, (R + r * cv) * su, r * sv); g.n.push(cv * cu, cv * su, sv); g.u.push(i / S, j / T); }
    }
    for (let i = 0; i < S; i++) for (let j = 0; j < T; j++) { const a = i * (T + 1) + j, b = a + T + 1; g.i.push(a, b, a + 1, a + 1, b, b + 1); }
    return g;
  }
  function box(w, h, d) {
    const g = geo(), H = [w / 2, h / 2, d / 2];
    for (let a = 0; a < 3; a++) for (const s of [1, -1]) {
      const u = (a + 1) % 3, v = (a + 2) % 3, base = g.p.length / 3;
      for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = [0, 0, 0], n = [0, 0, 0]; p[a] = s * H[a]; p[u] = i * H[u]; p[v] = j * H[v]; n[a] = s;
        g.p.push(...p); g.n.push(...n); g.u.push((i + 1) / 2, (j + 1) / 2);
      }
      g.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    return g;
  }
  // Triángulos con normales planas, orientadas hacia afuera respecto a "c".
  function tris(list, c = [0, 0, 0]) {
    const g = geo();
    for (const [A, B, C] of list) {
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
      const m = [(A[0] + B[0] + C[0]) / 3 - c[0], (A[1] + B[1] + C[1]) / 3 - c[1], (A[2] + B[2] + C[2]) / 3 - c[2]];
      if (n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0) n = n.map((x) => -x);
      const base = g.p.length / 3;
      for (const P of [A, B, C]) { g.p.push(...P); g.n.push(...n); g.u.push(0, 0); }
      g.i.push(base, base + 1, base + 2);
    }
    return g;
  }
  const plane = () => ({ p: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], n: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], u: [0, 0, 1, 0, 1, 1, 0, 1], i: [0, 1, 2, 0, 2, 3] });
  NX.geo = { lathe, sphere, torus, box, tris, plane };

  /* ---------- texturas dibujadas en canvas (potencia de 2) ---------- */
  function tex(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); draw(x, w, h); return c; }
  NX.tex = tex;
  const hexRGB = (h) => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map((x) => x + x).join(''); const n = parseInt(h, 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
  const rgbHex = (c) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255).toString(16).padStart(2, '0')).join('');
  NX.hexRGB = hexRGB;

  /* ---------- shaders ---------- */
  const VS = `attribute vec3 aP,aN;attribute vec2 aU;uniform mat4 uM,uVP;varying vec3 vN,vW;varying vec2 vU;
void main(){vec4 w=uM*vec4(aP,1.);vW=w.xyz;vN=mat3(uM)*aN;vU=aU;gl_Position=uVP*w;}`;
  const FS = `precision mediump float;varying vec3 vN,vW;varying vec2 vU;
uniform vec3 uC,uAmb,uEye;uniform float uMet,uGl,uTexOn,uShadow,uRim;uniform vec2 uOff;uniform sampler2D uT;
void main(){
 if(uShadow>.5){float d=length(vU*2.-1.);gl_FragColor=vec4(0.,0.,0.,(1.-smoothstep(.0,1.,d))*.30);return;}
 vec3 n=normalize(vN);vec3 base=uC;
 if(uTexOn>.5){vec4 t=texture2D(uT,vU+uOff);base=mix(base,t.rgb,t.a);}
 vec3 V=normalize(uEye-vW);
 vec3 L1=normalize(vec3(-.55,.75,.75)),L2=normalize(vec3(.9,.15,.35));
 float d1=max(dot(n,L1),0.),d2=max(dot(n,L2),0.)*.38,hemi=.5+.5*n.y;
 vec3 amb=mix(uAmb*.42+.04,uAmb*.25+.30,hemi);
 vec3 dif=base*(1.-uMet*.55)*(amb+d1*.95+d2);
 vec3 R=reflect(-V,n);vec3 env=mix(uAmb*.55,vec3(1.),smoothstep(-.25,.85,R.y))*base*uMet*.85;
 float sp=pow(max(dot(n,normalize(L1+V)),0.),uGl)*mix(.35,1.1,uMet)+pow(max(dot(n,normalize(L2+V)),0.),uGl)*.25;
 float fr=pow(1.-max(dot(n,V),0.),3.);
 vec3 col=dif+env+mix(vec3(1.),base,uMet*.6)*sp+mix(uAmb,vec3(1.),.35)*fr*uRim;
 col*=.82;col=clamp((col*(2.51*col+.03))/(col*(2.43*col+.59)+.14),0.,1.);
 gl_FragColor=vec4(col,1.);}`;

  /* ---------- motor ---------- */
  function Renderer(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) || canvas.getContext('experimental-webgl');
    if (!gl) return null;
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    gl.useProgram(pr);
    const A = { p: gl.getAttribLocation(pr, 'aP'), n: gl.getAttribLocation(pr, 'aN'), u: gl.getAttribLocation(pr, 'aU') };
    const U = {}; for (const k of ['uM', 'uVP', 'uC', 'uAmb', 'uEye', 'uMet', 'uGl', 'uTexOn', 'uShadow', 'uRim', 'uOff', 'uT']) U[k] = gl.getUniformLocation(pr, k);
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const upload = (g) => {
      const mk = (d, T) => { const b = gl.createBuffer(); gl.bindBuffer(T, b); gl.bufferData(T, d, gl.STATIC_DRAW); return b; };
      return { p: mk(new Float32Array(g.p), gl.ARRAY_BUFFER), n: mk(new Float32Array(g.n), gl.ARRAY_BUFFER), u: mk(new Float32Array(g.u), gl.ARRAY_BUFFER), i: mk(new Uint16Array(g.i), gl.ELEMENT_ARRAY_BUFFER), c: g.i.length };
    };
    const texture = (cv) => {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      return t;
    };
    const draw = (m, part, vp, amb, eye) => {
      const b = part.buf;
      gl.bindBuffer(gl.ARRAY_BUFFER, b.p); gl.enableVertexAttribArray(A.p); gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.n); gl.enableVertexAttribArray(A.n); gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.u); gl.enableVertexAttribArray(A.u); gl.vertexAttribPointer(A.u, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.i);
      gl.uniformMatrix4fv(U.uM, false, m); gl.uniformMatrix4fv(U.uVP, false, vp);
      gl.uniform3fv(U.uC, part.rgb); gl.uniform3fv(U.uAmb, amb); gl.uniform3fv(U.uEye, eye);
      gl.uniform1f(U.uMet, part.met || 0); gl.uniform1f(U.uGl, part.gl || 40); gl.uniform1f(U.uRim, part.rim ?? 0.6);
      gl.uniform1f(U.uShadow, part.shadow ? 1 : 0); gl.uniform2fv(U.uOff, part.off || [0, 0]);
      if (part.t) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, part.t); gl.uniform1i(U.uT, 0); gl.uniform1f(U.uTexOn, 1); } else gl.uniform1f(U.uTexOn, 0);
      gl.depthMask(!part.shadow);
      gl.drawElements(gl.TRIANGLES, b.c, gl.UNSIGNED_SHORT, 0);
      gl.depthMask(true);
    };
    return { gl, upload, texture, draw };
  }

  /* ---------- utilidades de mezcla ---------- */
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const parsePose = (s, d) => { const v = (s || '').trim().split(/[\s,]+/).filter(Boolean).map(Number); return d.map((x, i) => (Number.isFinite(v[i]) ? v[i] : x)); };

  NX.start = function (cfg) {
    const root = document.documentElement;
    const mq = matchMedia('(min-width: 960px)');
    const secs = [...document.querySelectorAll('[data-scene]')].map((el) => ({
      el,
      bg: hexRGB(el.dataset.bg || '#ffffff'), fg: hexRGB(el.dataset.fg || '#111111'), ac: hexRGB(el.dataset.ac || el.dataset.fg || '#111111'),
      pose: parsePose(el.dataset.pose, [0.4, 0, 1, 0.1, 0, 1]), poseM: parsePose(el.dataset.poseM || el.dataset.pose, [0, -0.4, 0.75, 0.1, 0, 1]),
    }));
    const mo = Object.assign({ lerp: 0.08, spin: 0.3, turns: 1, tilt: 0.12, spring: 0 }, cfg.motion || {});
    const canvas = document.createElement('canvas');
    canvas.className = 'nx-stage'; canvas.setAttribute('aria-hidden', 'true');
    document.body.prepend(canvas);
    let R = null;
    try { R = Renderer(canvas); } catch (e) { R = null; console.warn('NX WebGL', e); }
    const model = R && NX.models[cfg.model] ? NX.models[cfg.model](cfg.palette || {}, cfg) : null;
    if (!R || !model) { canvas.remove(); root.classList.add('no3d'); }
    else {
      for (const part of model.parts) { part.buf = R.upload(part.g); part.rgb = hexRGB(part.c || '#cccccc'); if (part.tex) part.t = R.texture(part.tex); }
      if (model.shadow !== false) model.parts.push({ shadow: true, buf: R.upload(plane()), rgb: [0, 0, 0], m: M.ch(M.T(0, model.floor ?? -1.05, 0), M.S(model.shadowR || 1.15, 1, (model.shadowR || 1.15) * 0.55)) });
      NX.ok = true; root.classList.add('has3d');
    }

    // estado animado
    const cur = { x: 0, y: 0, s: 0.001, rx: 0, ry: 0, o: 0 }, vel = { x: 0, y: 0, s: 0 };
    let first = true, spinA = 0, tilt = [0, 0], tiltT = [0, 0], last = performance.now(), lastCss = '';
    const colNow = { bg: secs[0] ? secs[0].bg : [1, 1, 1] };
    if (FINE && !RM) addEventListener('pointermove', (e) => { tiltT = [(e.clientY / innerHeight - 0.5) * mo.tilt, (e.clientX / innerWidth - 0.5) * mo.tilt * 1.6]; }, { passive: true });

    function sceneState() {
      const mid = innerHeight * 0.55, desk = mq.matches;
      let i = secs.length - 1, b = 0;
      for (let k = 0; k < secs.length; k++) { const r = secs[k].el.getBoundingClientRect(); if (r.bottom > mid) { i = k; const t = (mid - r.top) / Math.max(1, r.height); b = k < secs.length - 1 ? sstep(0.62, 1, t) : 0; if (r.top > mid) b = 0; break; } }
      const A = secs[i], B = secs[Math.min(i + 1, secs.length - 1)];
      const mix3 = (a, c) => a.map((x, k) => lerp(x, c[k], b));
      const pa = desk ? A.pose : A.poseM, pb = desk ? B.pose : B.poseM;
      return { bg: mix3(A.bg, B.bg), fg: mix3(A.fg, B.fg), ac: mix3(A.ac, B.ac), pose: pa.map((x, k) => lerp(x, pb[k], b)) };
    }
    function scrubScenes() {
      if (RM) return;
      for (const el of document.querySelectorAll('[data-scrub]')) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -50 || r.top > innerHeight + 50) continue;
        // Emil Kowalski: no mover hijos con una variable CSS del padre (recalcula estilos de todos); se escribe el transform directo.
        const q = Math.max(0, Math.min(1, (innerHeight - r.top) / (innerHeight + r.height)));
        const g = el.querySelector(':scope > .giant');
        if (g) g.style.transform = `translate3d(${(-q * 28).toFixed(2)}%,0,0)`;
      }
    }
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now; NX.frames = (NX.frames || 0) + 1;
      const st = secs.length ? sceneState() : null;
      if (st) {
        colNow.bg = st.bg;
        const css = `--bg:${rgbHex(st.bg)};--fg:${rgbHex(st.fg)};--ac:${rgbHex(st.ac)}`;
        if (css !== lastCss) { root.style.cssText = css; lastCss = css; }
      }
      scrubScenes();
      if (NX.sweep && NX.frames % 8 === 0) NX.sweep();
      if (NX.ok && st) {
        const [tx, ty, ts, trx, try_, to] = st.pose;
        const k = RM || first ? 1 : 1 - Math.pow(1 - mo.lerp, dt * 60);
        if (mo.spring && !RM && !first) { // resorte subamortiguado: llega con un pequeño rebote (pádel)
          const steps = Math.max(1, Math.round(dt * 60));
          for (let n = 0; n < steps; n++) for (const [key, tv] of [['x', tx], ['y', ty], ['s', ts]]) { vel[key] += (tv - cur[key]) * mo.spring - vel[key] * 0.24; cur[key] += vel[key]; }
        } else { cur.x = lerp(cur.x, tx, k); cur.y = lerp(cur.y, ty, k); cur.s = lerp(cur.s, ts, k); }
        cur.rx = lerp(cur.rx, trx, k); cur.ry = lerp(cur.ry, try_, k); cur.o = lerp(cur.o, to, k);
        first = false;
        tilt = tilt.map((v, i) => lerp(v, tiltT[i], 0.06));
        const docH = Math.max(1, document.documentElement.scrollHeight - innerHeight), sp = scrollY / docH;
        if (!RM) spinA += mo.spin * dt;
        const scrollRot = RM ? 0 : sp * mo.turns * TAU;
        draw3d(now / 1000, spinA + scrollRot);
        canvas.style.opacity = cur.o.toFixed(3);
      }
      req();
    }
    let raf = 0; const req = () => { if (!document.hidden) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = performance.now(); cancelAnimationFrame(raf); req(); } });

    function size() {
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
      if (R) R.gl.viewport(0, 0, canvas.width, canvas.height);
    }
    function draw3d(t, rot) {
      const gl = R.gl, asp = canvas.width / canvas.height, fov = 30 * Math.PI / 180, D = 6;
      const hh = D * Math.tan(fov / 2), hw = hh * asp, unit = Math.min(hh, hw * 1.05) * 0.55;
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const vp = M.mul(M.P(fov, asp, 0.1, 50), M.T(0, 0, -D));
      const idle = model.idle && !RM ? model.idle(t) : { y: 0, sy: 1, r: 0 };
      const spinM = model.spin === 'z' ? M.RZ(-rot) : M.RY(rot);
      const fs = cur.s * unit * (model.fit || 1);
      const place = M.ch(M.T(cur.x * hw, cur.y * hh + ((idle.y || 0) - (model.cy || 0)) * fs, 0), M.S(fs));
      const orient = M.ch(M.RX(cur.rx + tilt[0] + (model.rx || 0)), M.RY(cur.ry + tilt[1] + (model.ry || 0)), M.RZ(idle.r || 0), spinM, M.S(1, idle.sy || 1, 1));
      const amb = colNow.bg, eye = [0, 0, D];
      if (model.tick && !RM) model.tick(t);
      for (const part of model.parts) {
        const m = part.shadow ? M.mul(M.ch(place, M.RX(cur.rx * 0.3)), part.m) : M.ch(place, orient, part.m || M.id());
        R.draw(m, part, vp, amb, eye);
      }
    }
    addEventListener('resize', size, { passive: true }); size();
    if (NX.ok || secs.length) req();

    // titulares cinéticos: separa palabras para revelado escalonado
    document.querySelectorAll('.kin').forEach((h) => {
      if (h.dataset.split) return; h.dataset.split = 1;
      const words = h.textContent.trim().split(/\s+/);
      h.setAttribute('aria-label', h.textContent.trim());
      h.innerHTML = words.map((w, i) => `<span class="kw" aria-hidden="true"><span style="--i:${i}">${w}</span></span>`).join(' ');
    });
    // se revela al asomar en pantalla, o si el usuario ya pasó de largo (saltos con anclas o scroll rápido)
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting || e.boundingClientRect.bottom < 0) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0, rootMargin: '0px 0px -6% 0px' });
    document.querySelectorAll('.rv,.kin').forEach((x) => io.observe(x));
    // Respaldo: algunos navegadores (vistas emuladas, pestañas en segundo plano) no avisan al observador.
    // Cada pocos fotogramas se revela todo lo que ya está en pantalla o quedó atrás.
    const pending = () => document.querySelectorAll('.rv:not(.in),.kin:not(.in)');
    NX.sweep = () => { for (const e of pending()) { const r = e.getBoundingClientRect(); if (r.top < innerHeight * 0.96 && (r.bottom > 0 || r.top < 0)) { e.classList.add('in'); io.unobserve(e); } } };
    NX.sweep(); setTimeout(NX.sweep, 400);
    return { canvas };
  };

  /* =========================================================
   * MODELOS (cada uno ocupa aprox. -1..1 en Y)
   * ========================================================= */
  const { RX, RY, RZ, T, S, ch } = M;
  const font = (w, px, fam) => `${w} ${px}px ${fam || 'system-ui, sans-serif'}`;

  // Frasco con etiqueta (protagonista del video 1)
  NX.models.jar = (p, cfg) => {
    const label = tex(1024, 512, (x, w, h) => {
      x.clearRect(0, 0, w, h);
      x.fillStyle = p.label || '#2a0f05'; x.fillRect(0, h * 0.36, w, h * 0.44);
      x.fillStyle = p.labelInk || '#f2b33d'; x.fillRect(0, h * 0.39, w, 6); x.fillRect(0, h * 0.77, w, 6);
      x.textAlign = 'center'; x.textBaseline = 'middle';
      for (const cx of [0.25, 0.75]) {
        x.fillStyle = p.labelInk || '#f2b33d';
        x.font = font(900, 64, p.font); x.fillText((cfg.label || '').toUpperCase(), cx * w, h * 0.53);
        x.font = font(600, 30, p.font2); x.fillText(cfg.sublabel || '', cx * w, h * 0.65);
        x.beginPath(); x.arc(cx * w, h * 0.44, 12, 0, TAU); x.fill();
      }
    });
    const body = lathe([[0, -1], [0.6, -1], [0.69, -0.96], [0.72, -0.88], [0.72, 0.45], [0.66, 0.58], [0.54, 0.66], [0.54, 0.74]]);
    const lid = lathe([[0, 0.7], [0.58, 0.7], [0.61, 0.73], [0.61, 0.98], [0.57, 1.03], [0, 1.03]]);
    const ridge = lathe([[0.612, 0.76], [0.63, 0.78], [0.63, 0.92], [0.612, 0.94]]);
    return { parts: [
      { g: body, c: p.a || '#b8320f', gl: 70, rim: 0.7, tex: label },
      { g: lid, c: p.b || '#f2b33d', met: 0.9, gl: 90 },
      { g: ridge, c: p.b || '#f2b33d', met: 0.9, gl: 60 },
    ], rx: 0.1, floor: -1.04, shadowR: 0.95 };
  };

  // Taza con plato y arte latte (cafetería)
  NX.models.cup = (p) => {
    const art = tex(512, 512, (x, w) => {
      x.fillStyle = p.coffee || '#6b3f26'; x.fillRect(0, 0, w, w);
      const g = x.createRadialGradient(w / 2, w / 2, 10, w / 2, w / 2, w / 2); g.addColorStop(0, '#8a5634'); g.addColorStop(1, '#4a2a18'); x.fillStyle = g; x.fillRect(0, 0, w, w);
      x.fillStyle = p.milk || '#f6ead8';
      x.beginPath(); x.ellipse(w / 2, w * 0.6, w * 0.17, w * 0.14, 0, 0, TAU); x.fill();
      for (let k = 0; k < 4; k++) { x.beginPath(); x.ellipse(w / 2, w * (0.44 - k * 0.07), w * (0.15 - k * 0.025), w * 0.035, 0, 0, TAU); x.fill(); }
      x.fillRect(w / 2 - 3, w * 0.2, 6, w * 0.52);
    });
    const cup = lathe([[0, -0.55], [0.32, -0.55], [0.38, -0.5], [0.48, -0.22], [0.6, 0.22], [0.66, 0.5], [0.67, 0.56], [0.64, 0.57], [0.6, 0.5], [0.54, 0.24], [0.43, -0.2], [0.3, -0.42], [0, -0.44]]);
    const coffee = lathe([[0.585, 0.4], [0, 0.4]], { planar: 0.585 });
    const saucer = lathe([[0, -0.66], [0.55, -0.66], [0.92, -0.6], [1.05, -0.52], [1.02, -0.49], [0.6, -0.56], [0, -0.57]]);
    const handle = torus(0.2, 0.055, { a0: -1.75, a1: 1.75 });
    return { parts: [
      { g: cup, c: p.a || '#c46b3f', gl: 55, rim: 0.55 },
      { g: coffee, c: '#6b3f26', tex: art, gl: 90 },
      { g: saucer, c: p.b || '#efe6d8', gl: 45 },
      { g: handle, c: p.a || '#c46b3f', gl: 55, m: T(0.6, 0.12, 0) },
    ], rx: 0.32, floor: -0.67, shadowR: 1.2 };
  };

  // Poste de barbería con franjas que giran
  NX.models.pole = (p) => {
    const stripes = tex(512, 512, (x, w, h) => {
      const img = x.createImageData(w, h), cols = [p.a || '#6e1414', p.c || '#efe8dc', p.d || '#1f2a44', p.c || '#efe8dc'].map(hexRGB);
      for (let y = 0; y < h; y++) for (let X = 0; X < w; X++) {
        const f = ((X / w) * 3 + (y / h) * 2) % 1, idx = Math.floor(f * 4), col = cols[idx], o = (y * w + X) * 4;
        img.data[o] = col[0] * 255; img.data[o + 1] = col[1] * 255; img.data[o + 2] = col[2] * 255; img.data[o + 3] = 255;
      }
      x.putImageData(img, 0, 0);
    });
    const glass = lathe([[0.36, -1], [0.38, -0.98], [0.38, 0.98], [0.36, 1]], { seg: 64 });
    const cap = [[0, 0], [0.46, 0], [0.48, 0.04], [0.48, 0.14], [0.4, 0.2], [0.3, 0.3], [0.12, 0.36], [0, 0.37]];
    const top = lathe(cap.map(([r, y]) => [r, 1 + y]));
    const bot = lathe(cap.map(([r, y]) => [r, -1 - y]).reverse());
    const ball = sphere(0.13, 24, 40);
    const part = { g: glass, c: '#ffffff', tex: stripes, gl: 110, rim: 0.9, off: [0, 0] };
    return { parts: [part, { g: top, c: p.b || '#c9a227', met: 1, gl: 110 }, { g: bot, c: p.b || '#c9a227', met: 1, gl: 110 },
      { g: ball, c: p.b || '#c9a227', met: 1, gl: 120, m: T(0, 1.48, 0) }],
      tick: (t) => { part.off = [(t * 0.12) % 1, 0]; }, rx: 0.05, ry: -0.3, floor: -1.4, shadowR: 0.7, fit: 0.7, cy: 0.05 };
  };

  // Pesa rusa (gimnasio)
  NX.models.kettlebell = (p, cfg) => {
    const band = tex(1024, 512, (x, w, h) => {
      x.clearRect(0, 0, w, h);
      x.fillStyle = p.a || '#c6ff00'; x.fillRect(0, h * 0.44, w, h * 0.12);
      x.fillStyle = p.ink || '#0a0a0a'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = font(900, 44, p.font);
      for (const cx of [0.25, 0.75]) x.fillText(cfg.label || '24 KG', cx * w, h * 0.5);
    });
    const prof = [[0, -0.72], [0.42, -0.72]];
    for (let i = 1; i <= 30; i++) { const a = -0.98 + (i / 30) * (Math.PI / 2 + 0.98 + 0.75); prof.push([0.82 * Math.cos(a), 0.05 + 0.82 * Math.sin(a)]); }
    prof.push([0, 0.85]);
    const body = lathe(prof);
    const handle = torus(0.46, 0.1, { a0: -0.05, a1: Math.PI + 0.05, tube: 18 });
    return { parts: [
      { g: body, c: p.b || '#1c1c1c', met: 0.35, gl: 35, tex: band, rim: 0.8 },
      { g: handle, c: p.b || '#1c1c1c', met: 0.35, gl: 35, m: T(0, 0.62, 0) },
    ], rx: 0.12, floor: -0.73, shadowR: 1 };
  };

  // Campana de recepción (hotel)
  NX.models.bell = (p) => {
    const base = lathe([[0, -0.62], [0.95, -0.62], [1.0, -0.56], [1.0, -0.42], [0.94, -0.36], [0, -0.36]]);
    const dome = []; for (let i = 0; i <= 28; i++) { const a = (i / 28) * (Math.PI / 2); dome.push([0.78 * Math.cos(a), -0.36 + 0.7 * Math.sin(a)]); }
    dome[28][0] = 0;
    const plunger = lathe([[0, 0.3], [0.05, 0.3], [0.05, 0.52], [0.16, 0.52], [0.17, 0.57], [0.12, 0.61], [0, 0.62]]);
    return { parts: [
      { g: base, c: p.b || '#4a3424', gl: 50 },
      { g: lathe(dome), c: p.a || '#c8a165', met: 1, gl: 140, rim: 0.5 },
      { g: plunger, c: p.a || '#c8a165', met: 1, gl: 120 },
    ], rx: 0.35, floor: -0.63, shadowR: 1.2 };
  };

  // Aro y llanta (concesionario) — gira sobre Z
  NX.models.wheel = (p) => {
    const tire = torus(0.78, 0.22, { seg: 72, tube: 28 });
    const rimP = [[0, 0.04], [0.14, 0.06], [0.6, 0.02], [0.63, 0.06], [0.63, -0.18], [0.58, -0.22], [0, -0.18]];
    const rim = lathe(rimP);
    const hub = lathe([[0, 0.14], [0.12, 0.14], [0.13, 0.08], [0.13, 0]]);
    const parts = [
      { g: tire, c: p.c || '#16181d', gl: 14, rim: 0.4, m: S(1, 1, 1.25) },
      { g: rim, c: p.b || '#c9ced8', met: 1, gl: 130, m: RX(Math.PI / 2) },
      { g: hub, c: p.a || '#e11d48', met: 0.6, gl: 90, m: RX(Math.PI / 2) },
    ];
    for (let k = 0; k < 5; k++) parts.push({ g: box(0.11, 0.48, 0.07), c: p.b || '#c9ced8', met: 1, gl: 120, m: ch(RZ((k * TAU) / 5), T(0, 0.34, 0.08)) });
    return { parts, spin: 'z', ry: -0.45, rx: 0.05, floor: -1.05, shadowR: 0.95};
  };

  // Pelota de golf sobre tee
  NX.models.golf = (p) => {
    const dimples = tex(1024, 512, (x, w, h) => {
      x.fillStyle = p.c || '#f4f3ee'; x.fillRect(0, 0, w, h);
      const rows = 22;
      for (let r = 1; r < rows; r++) {
        const lat = -Math.PI / 2 + (Math.PI * r) / rows, n = Math.max(4, Math.round(44 * Math.cos(lat))), y = (r / rows) * h;
        for (let i = 0; i < n; i++) {
          const cx = ((i + (r % 2) * 0.5) / n) * w, rx = (w / n) * 0.34, ry = (h / rows) * 0.34;
          const g = x.createRadialGradient(cx - rx * 0.25, y - ry * 0.25, 1, cx, y, Math.max(rx, ry));
          g.addColorStop(0, 'rgba(0,0,0,0.14)'); g.addColorStop(0.75, 'rgba(0,0,0,0.04)'); g.addColorStop(1, 'rgba(255,255,255,0.35)');
          x.fillStyle = g; x.beginPath(); x.ellipse(cx, y, rx, ry, 0, 0, TAU); x.fill();
        }
      }
    });
    const ball = sphere(0.72, 56, 96);
    const tee = lathe([[0, -1.55], [0.035, -1.55], [0.05, -1.4], [0.06, -0.86], [0.2, -0.76], [0.23, -0.73], [0, -0.75]]);
    return { parts: [
      { g: ball, c: '#ffffff', tex: dimples, gl: 70, rim: 0.7, m: T(0, 0, 0) },
      { g: tee, c: p.b || '#d9c79e', gl: 40 },
    ], rx: 0.1, floor: -1.56, shadowR: 0.6, fit: 0.82, cy: -0.42 };
  };

  // Pelota de pádel con rebote
  NX.models.padel = (p, cfg) => {
    const felt = tex(1024, 512, (x, w, h) => {
      x.fillStyle = p.a || '#e4f53b'; x.fillRect(0, 0, w, h);
      for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '80,90,0'},${Math.random() * 0.12})`; x.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
      x.strokeStyle = p.seam || '#ffffff'; x.lineWidth = 16; x.lineCap = 'round'; x.beginPath();
      for (let i = 0; i <= 200; i++) { const u = i / 200, v = 0.5 + 0.24 * Math.sin(u * 2 * TAU); i ? x.lineTo(u * w, v * h) : x.moveTo(u * w, v * h); }
      x.stroke();
      x.fillStyle = p.ink || '#0b1f5c'; x.textAlign = 'center'; x.font = font(800, 34, p.font); x.fillText((cfg.label || '').toUpperCase(), 0.75 * w, 0.22 * h);
    });
    return { parts: [{ g: sphere(0.85, 48, 80), c: '#ffffff', tex: felt, gl: 12, rim: 1.1 }], rx: 0.2, floor: -1.05, shadowR: 0.9,
      idle: (t) => { const b = Math.abs(Math.sin(t * 2.2)); const sq = b < 0.12 ? 1 - (0.12 - b) * 1.2 : 1; return { y: b * 0.28 - 0.1, sy: sq, r: 0 }; } };
  };

  // Carrete de hilo de alpaca + aguja (tienda de ropa)
  NX.models.spool = (p) => {
    const yarn = tex(512, 512, (x, w, h) => {
      x.fillStyle = p.a || '#a0522d'; x.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 3) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,240,220' : '40,15,5'},${0.08 + Math.random() * 0.12})`; x.fillRect(0, y + Math.random(), w, 1.5); }
    });
    const fb = lathe([[0, -1], [0.62, -1], [0.68, -0.95], [0.68, -0.83], [0.62, -0.78], [0, -0.78]]);
    const ft = lathe([[0, 0.78], [0.62, 0.78], [0.68, 0.83], [0.68, 0.95], [0.62, 1], [0, 1]]);
    const wound = lathe([[0.3, -0.78], [0.5, -0.76], [0.56, -0.58], [0.58, 0], [0.56, 0.58], [0.5, 0.76], [0.3, 0.78]]);
    const needle = lathe([[0, -1.15], [0.022, -1.08], [0.024, 0.95], [0.03, 1.0], [0.03, 1.12], [0, 1.16]], { seg: 20 });
    return { parts: [
      { g: fb, c: p.b || '#c9a27a', gl: 30 }, { g: ft, c: p.b || '#c9a27a', gl: 30 },
      { g: wound, c: '#ffffff', tex: yarn, gl: 8, rim: 1.0 },
      { g: needle, c: p.c || '#d7dbe0', met: 1, gl: 140, m: ch(T(0.15, 0, 0.66), RZ(-0.55)) },
    ], rx: 0.18, floor: -1.01, shadowR: 0.9 };
  };

  // Llave colonial (casas patrimoniales, hostales del Centro Histórico)
  NX.models.key = (p) => {
    const metal = { c: p.a || '#b08d57', met: 0.85, gl: 70, rim: 0.6 };
    const parts = [
      Object.assign({ g: torus(0.34, 0.075, { seg: 64, tube: 18 }), m: T(0, 0.72, 0) }, metal),
      Object.assign({ g: torus(0.17, 0.04, { seg: 48, tube: 12 }), m: T(0, 0.72, 0) }, metal),
      Object.assign({ g: lathe([[0, 0.3], [0.11, 0.3], [0.13, 0.33], [0.13, 0.4], [0.09, 0.43], [0.06, 0.45], [0, 0.45]]) }, metal),
      Object.assign({ g: lathe([[0, -1.0], [0.065, -1.0], [0.065, 0.31], [0, 0.31]], { seg: 32 }) }, metal),
      Object.assign({ g: lathe([[0, 0.0], [0.1, 0.0], [0.1, 0.06], [0, 0.06]], { seg: 40 }), m: T(0, -0.1, 0) }, metal),
      Object.assign({ g: box(0.34, 0.1, 0.07), m: T(0.17, -0.92, 0) }, metal),
      Object.assign({ g: box(0.08, 0.24, 0.07), m: T(0.3, -0.76, 0) }, metal),
      Object.assign({ g: box(0.24, 0.07, 0.07), m: T(0.12, -0.7, 0) }, metal),
    ];
    return { parts, rx: 0.05, ry: 0.4, floor: -1.08, shadowR: 0.55, fit: 0.95, cy: -0.1 };
  };

  // Maqueta de casa (inmobiliaria)
  NX.models.house = (p) => {
    const roof = (w, d, h, oh) => {
      const x = w / 2 + oh, z = d / 2 + oh;
      const A = [-x, 0, -z], B = [x, 0, -z], C = [x, 0, z], D = [-x, 0, z], E = [-x, h, 0], F = [x, h, 0];
      return tris([[A, B, F], [A, F, E], [D, C, F], [D, F, E], [A, D, E], [B, C, F]], [0, h * 0.3, 0]);
    };
    const parts = [
      { g: box(2.3, 0.1, 1.7), c: p.d || '#d8cfc2', gl: 20, m: T(0, -0.7, 0) },
      { g: box(1.3, 0.75, 1.0), c: p.c || '#f5f3ee', gl: 25, m: T(-0.3, -0.27, 0) },
      { g: roof(1.3, 1.0, 0.45, 0.06), c: p.b || '#2b3440', gl: 30, m: T(-0.3, 0.1, 0) },
      { g: box(0.75, 1.05, 0.85), c: p.c || '#f5f3ee', gl: 25, m: T(0.62, -0.12, -0.05) },
      { g: box(0.83, 0.05, 0.93), c: p.b || '#2b3440', gl: 30, m: T(0.62, 0.43, -0.05) },
      { g: box(0.55, 0.62, 0.02), c: p.a || '#0f4c81', met: 0.85, gl: 140, m: T(0.62, -0.05, 0.38) },
      { g: box(0.26, 0.45, 0.02), c: p.e || '#9a6b45', gl: 40, m: T(-0.55, -0.42, 0.51) },
      { g: box(0.34, 0.26, 0.02), c: p.a || '#0f4c81', met: 0.85, gl: 140, m: T(-0.08, -0.2, 0.51) },
      { g: sphere(0.24, 16, 24), c: p.f || '#4f7a4a', gl: 10, m: T(-1.0, -0.25, 0.45) },
      { g: box(0.05, 0.3, 0.05), c: p.e || '#9a6b45', gl: 10, m: T(-1.0, -0.5, 0.45) },
    ];
    return { parts, rx: 0.42, ry: 0.55, floor: -0.76, shadowR: 1.5, fit: 0.78, cy: -0.15 };
  };
})();

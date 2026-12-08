(() => {
  "use strict";

  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const pageVisible = () => document.visibilityState !== "hidden";

  function onVisibility(cb) {
    document.addEventListener("visibilitychange", cb);
  }

  function throttle(fn, ms) {
    let t = 0;
    let pending = null;
    return function throttled(...args) {
      const now = performance.now();
      const remain = ms - (now - t);
      if (remain <= 0) {
        t = now;
        fn.apply(this, args);
      } else if (!pending) {
        pending = setTimeout(() => {
          pending = null;
          t = performance.now();
          fn.apply(this, args);
        }, remain);
      }
    };
  }

  /* =========================================================
     1. HEATWAVE BACKGROUND (downscaled WebGL, paused when hidden)
     ========================================================= */
  function initHeatwave(canvas, opts = {}) {
    const config = {
      colors: opts.colors || ["#4a3a9c", "#8eb2ea", "#6e8c3c", "#d6f2ef", "#f2d48c"],
      speed: opts.speed ?? 1,
      heat: opts.heat ?? 1,
      spacing: opts.spacing ?? 1,
      spread: opts.spread ?? 1,
      fill: opts.fill ?? 0.3,
      haze: opts.haze ?? 0.25,
      grain: opts.grain ?? 0.12,
      opacity: opts.opacity ?? 1,
      mouseInteraction: opts.mouseInteraction ?? true,
      mouseStrength: opts.mouseStrength ?? 1,
      clickWave: opts.clickWave ?? true,
      intro: opts.intro ?? true,
    };

    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
      desynchronized: true,
    });
    if (!gl) {
      canvas.style.background =
        "radial-gradient(circle at 50% 100%, #f2d48c44, #6e8c3c44 35%, #4a3a9c99 75%, #0e0b22 100%)";
      return;
    }

    function hexToRgb(hex) {
      const clean = hex.replace("#", "");
      const num = parseInt(clean, 16);
      return [(num >> 16) & 255, (num >> 8) & 255, num & 255].map((v) => v / 255);
    }

    const rgbColors = config.colors.map(hexToRgb);
    const reduced = prefersReducedMotion();

    const vsSource = `
      attribute vec2 a_pos;
      varying vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const fsSource = `
      precision mediump float;
      varying vec2 v_uv;
      uniform vec2 u_res;
      uniform float u_time;
      uniform vec2 u_mouse;
      uniform float u_mouseActive;
      uniform vec3 u_click;
      uniform vec3 u_c0;
      uniform vec3 u_c1;
      uniform vec3 u_c2;
      uniform vec3 u_c3;
      uniform vec3 u_c4;
      uniform float u_fill;
      uniform float u_haze;
      uniform float u_grain;
      uniform float u_heat;
      uniform float u_mouseStrength;
      uniform float u_intro;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      vec3 palette(float t) {
        t = clamp(t, 0.0, 1.0);
        if (t < 0.25) return mix(u_c0, u_c1, t / 0.25);
        if (t < 0.50) return mix(u_c1, u_c2, (t - 0.25) / 0.25);
        if (t < 0.75) return mix(u_c2, u_c3, (t - 0.50) / 0.25);
        return mix(u_c3, u_c4, (t - 0.75) / 0.25);
      }

      void main() {
        vec2 aspect = vec2(u_res.x / max(u_res.y, 1.0), 1.0);
        vec2 p = v_uv * aspect;
        vec2 origin = vec2(0.5 * aspect.x, -0.08);

        vec2 mPos = u_mouse * aspect;
        float mDist = length(p - mPos);
        float mInfluence = exp(-mDist * 3.2) * u_mouseActive * u_mouseStrength;
        vec2 warped = p + normalize(p - mPos + 0.0001) * mInfluence * 0.06;

        float n1 = noise(warped * 3.4 - vec2(0.0, u_time * 0.45));
        float hazeWarp = (n1 - 0.5) * u_haze * 0.45;

        float dist = length(warped - origin) + hazeWarp;
        float phase = dist * 11.5 - u_time * 1.45;
        float arc = pow(0.5 + 0.5 * sin(phase), 3.0);

        float clickWave = 0.0;
        if (u_click.z > 0.0 && u_click.z < 2.2) {
          float cd = length(p - u_click.xy * aspect);
          float ring = exp(-abs(cd - u_click.z * 0.85) * 16.0);
          clickWave = ring * (1.0 - u_click.z / 2.2) * 0.85;
        }

        float verticalFade = smoothstep(1.35, 0.05, v_uv.y);
        float energy = (u_fill * verticalFade + arc * 0.48 * verticalFade + mInfluence * 0.45 + clickWave) * u_heat * u_intro;

        vec3 baseBg = vec3(0.045, 0.04, 0.11);
        vec3 heatCol = palette(clamp(energy * 0.88 + (1.0 - v_uv.y) * 0.22, 0.0, 1.0));
        vec3 col = mix(baseBg, heatCol, clamp(energy * 0.95 + 0.18, 0.0, 1.0));

        float g = (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * u_grain * 0.16;
        col += g;

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }
    `;

    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    }

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, "u_res");
    const uTime = gl.getUniformLocation(prog, "u_time");
    const uMouse = gl.getUniformLocation(prog, "u_mouse");
    const uMouseActive = gl.getUniformLocation(prog, "u_mouseActive");
    const uClick = gl.getUniformLocation(prog, "u_click");
    const uFill = gl.getUniformLocation(prog, "u_fill");
    const uHaze = gl.getUniformLocation(prog, "u_haze");
    const uGrain = gl.getUniformLocation(prog, "u_grain");
    const uHeat = gl.getUniformLocation(prog, "u_heat");
    const uMouseStrength = gl.getUniformLocation(prog, "u_mouseStrength");
    const uIntro = gl.getUniformLocation(prog, "u_intro");

    [0, 1, 2, 3, 4].forEach((i) => {
      const c = rgbColors[i % rgbColors.length];
      gl.uniform3f(gl.getUniformLocation(prog, `u_c${i}`), c[0], c[1], c[2]);
    });

    gl.uniform1f(uFill, config.fill);
    gl.uniform1f(uHaze, reduced ? 0.08 : config.haze);
    gl.uniform1f(uGrain, reduced ? 0 : config.grain);
    gl.uniform1f(uHeat, config.heat);
    gl.uniform1f(uMouseStrength, config.mouseStrength);

    let mx = 0.5;
    let my = 0.5;
    let mActive = 0;
    let clickX = 0.5;
    let clickY = 0.5;
    let clickStart = -10;
    const startMs = performance.now();
    let rafId = 0;
    let lastDraw = 0;
    const frameInterval = reduced ? 1000 : 1000 / 28;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
      const scale = reduced ? 0.35 : 0.5;
      const w = Math.max(1, Math.floor(window.innerWidth * dpr * scale));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr * scale));
      if (canvas.width === w && canvas.height === h) return;
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }

    const pointerOpts = { passive: true };
    if (config.mouseInteraction && !reduced) {
      window.addEventListener(
        "pointermove",
        (e) => {
          mx = e.clientX / Math.max(window.innerWidth, 1);
          my = 1.0 - e.clientY / Math.max(window.innerHeight, 1);
          mActive = 1.0;
        },
        pointerOpts
      );
    }

    if (config.clickWave && !reduced) {
      window.addEventListener(
        "pointerdown",
        (e) => {
          clickX = e.clientX / Math.max(window.innerWidth, 1);
          clickY = 1.0 - e.clientY / Math.max(window.innerHeight, 1);
          clickStart = (performance.now() - startMs) / 1000;
        },
        pointerOpts
      );
    }

    window.addEventListener("resize", throttle(resize, 150), pointerOpts);
    resize();

    function draw(now) {
      const t = ((now - startMs) / 1000) * config.speed;
      const introProgress = config.intro ? Math.min(1, t / 1.2) : 1;
      const clickAge = clickStart > 0 ? (now - startMs) / 1000 - clickStart : -1;

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t);
      gl.uniform2f(uMouse, mx, my);
      gl.uniform1f(uMouseActive, mActive);
      gl.uniform3f(uClick, clickX, clickY, clickAge);
      gl.uniform1f(uIntro, introProgress);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function frame(now) {
      if (!pageVisible()) {
        rafId = 0;
        return;
      }
      rafId = requestAnimationFrame(frame);
      if (now - lastDraw < frameInterval) return;
      lastDraw = now;
      draw(now);
    }

    onVisibility(() => {
      if (pageVisible() && !rafId) {
        lastDraw = 0;
        rafId = requestAnimationFrame(frame);
      }
    });

    rafId = requestAnimationFrame(frame);
  }

  /* =========================================================
     2. SNOW CURSOR TRAIL (idle when empty, capped particles)
     ========================================================= */
  function initSnowTrail(canvas) {
    if (prefersReducedMotion()) {
      canvas.style.display = "none";
      return;
    }

    const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
    let width = window.innerWidth;
    let height = window.innerHeight;
    const flakes = [];
    let lastX = null;
    let lastY = null;
    let running = false;
    let lastDraw = 0;
    const MAX_FLAKES = 90;

    function resize() {
      const dpr = 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function spawnFlake(x, y, burst = false) {
      flakes.push({
        x: x + (Math.random() - 0.5) * (burst ? 18 : 10),
        y: y + (Math.random() - 0.5) * (burst ? 18 : 10),
        vx: (Math.random() - 0.5) * (burst ? 1.8 : 0.7),
        vy: Math.random() * 1.1 + 0.55,
        r: Math.random() * 2.8 + 1.4,
        alpha: Math.random() * 0.45 + 0.55,
        decay: Math.random() * 0.012 + 0.01,
        sway: Math.random() * Math.PI * 2,
      });
      if (flakes.length > MAX_FLAKES) {
        flakes.splice(0, flakes.length - MAX_FLAKES);
      }
    }

    function kick() {
      if (!running) {
        running = true;
        requestAnimationFrame(frame);
      }
    }

    window.addEventListener(
      "pointermove",
      (e) => {
        const x = e.clientX;
        const y = e.clientY;
        if (lastX === null || Math.hypot(x - lastX, y - lastY) >= 8) {
          spawnFlake(x, y);
          lastX = x;
          lastY = y;
          kick();
        }
      },
      { passive: true }
    );

    window.addEventListener(
      "pointerdown",
      (e) => {
        for (let i = 0; i < 6; i++) spawnFlake(e.clientX, e.clientY, true);
        kick();
      },
      { passive: true }
    );

    window.addEventListener("resize", throttle(resize, 150), { passive: true });
    resize();

    function frame(now) {
      if (!pageVisible()) {
        running = false;
        return;
      }
      if (now - lastDraw < 1000 / 30) {
        requestAnimationFrame(frame);
        return;
      }
      lastDraw = now;

      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#ffffff";

      for (let i = flakes.length - 1; i >= 0; i--) {
        const f = flakes[i];
        f.sway += 0.05;
        f.x += f.vx + Math.sin(f.sway) * 0.25;
        f.y += f.vy;
        f.alpha -= f.decay;

        if (f.alpha <= 0 || f.y > height + 10) {
          flakes.splice(i, 1);
          continue;
        }

        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;

      if (flakes.length === 0) {
        running = false;
        return;
      }
      requestAnimationFrame(frame);
    }

    onVisibility(() => {
      if (pageVisible() && flakes.length) kick();
    });
  }

  /* =========================================================
     3. ORBIT MEMBERS CAROUSEL (cached layout, reuse DOM)
     ========================================================= */
  class OrbitMembers {
    constructor(container, opts = {}) {
      this.container = container;
      this.radiusX = opts.radiusX ?? 340;
      this.radiusY = opts.radiusY ?? 80;
      this.rotationDeg = opts.rotation ?? -8;
      this.duration = opts.duration ?? 30;
      this.itemSize = opts.itemSize ?? 90;
      this.depth = opts.depth ?? 0.6;
      this.showPath = opts.showPath ?? true;
      this.hoverScale = opts.hoverScale ?? 1.08;
      this.hoverSpeed = opts.hoverSpeed ?? 0.3;
      this.draggable = opts.draggable ?? true;
      this.clickToFront = opts.clickToFront ?? true;

      this.members = [];
      this.angleOffset = 0;
      this.targetAngleOffset = null;
      this.hoveredIdx = -1;
      this.selectedMember = null;
      this.isDragging = false;
      this.dragStartX = 0;
      this.dragStartAngle = 0;
      this.lastTime = performance.now();
      this.rafId = null;
      this.paused = false;
      this.stageW = 720;
      this.membersSig = "";
      this.centerSig = "";
      this.itemNodes = [];

      this.buildDOM();
      this.bindEvents();
      this.measure();
      this.start();
    }

    buildDOM() {
      this.container.innerHTML = "";
      this.stage = document.createElement("div");
      this.stage.className = "orbit-stage";

      this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      this.svg.setAttribute("class", "orbit-path-svg");
      this.svg.setAttribute("viewBox", "-420 -160 840 320");
      this.ellipse = document.createElementNS("http://www.w3.org/2000/svg", "ellipse");
      this.ellipse.setAttribute("cx", "0");
      this.ellipse.setAttribute("cy", "0");
      this.ellipse.setAttribute("rx", String(this.radiusX));
      this.ellipse.setAttribute("ry", String(this.radiusY));
      this.ellipse.setAttribute("transform", `rotate(${this.rotationDeg})`);
      this.svg.appendChild(this.ellipse);
      if (!this.showPath) this.svg.style.display = "none";

      this.centerEl = document.createElement("div");
      this.centerEl.className = "orbit-center";

      this.itemsLayer = document.createElement("div");
      this.itemsLayer.className = "orbit-items-layer";

      this.spotlight = document.createElement("div");
      this.spotlight.className = "orbit-spotlight";

      this.stage.append(this.svg, this.centerEl, this.itemsLayer);
      this.container.append(this.stage, this.spotlight);
    }

    measure() {
      const w = this.stage.clientWidth || 720;
      if (w === this.stageW) return;
      this.stageW = w;
      const scaleFit = Math.min(1, (w - 110) / (this.radiusX * 2));
      this.cachedRx = this.radiusX * scaleFit;
      this.cachedRy = this.radiusY * scaleFit;
      this.ellipse.setAttribute("rx", String(this.cachedRx));
      this.ellipse.setAttribute("ry", String(this.cachedRy));
    }

    setCenterContent(title, subtitle) {
      const sig = `${title}|${subtitle}`;
      if (sig === this.centerSig) return;
      this.centerSig = sig;
      this.centerEl.innerHTML = "";
      const h = document.createElement("h2");
      h.textContent = title;
      const p = document.createElement("p");
      p.textContent = subtitle;
      this.centerEl.append(h, p);
    }

    setMembers(members, myId) {
      const sig = `${myId}::${members.map((m) => `${m.id}|${m.name}|${m.hint || ""}|${m.is_host ? 1 : 0}`).join(";")}`;
      if (sig === this.membersSig) return;
      this.membersSig = sig;
      this.members = members;
      this.myId = myId;
      this.itemsLayer.innerHTML = "";
      this.itemNodes = [];

      const gradients = [
        "linear-gradient(145deg, #4a3a9c, #8eb2ea)",
        "linear-gradient(145deg, #6e8c3c, #d6f2ef)",
        "linear-gradient(145deg, #c22e38, #f2d48c)",
        "linear-gradient(145deg, #3b6e8c, #8eb2ea)",
        "linear-gradient(145deg, #6b4c9a, #f2d48c)",
        "linear-gradient(145deg, #2d7a64, #d6f2ef)",
      ];

      members.forEach((m, idx) => {
        const el = document.createElement("button");
        el.type = "button";
        el.className = `orbit-item${m.id === myId ? " is-me" : ""}`;
        el.style.width = `${this.itemSize}px`;
        el.style.height = `${this.itemSize}px`;
        el.style.background = gradients[idx % gradients.length];

        const initial = document.createElement("span");
        initial.className = "orbit-item-initial";
        initial.textContent = m.name.trim().charAt(0).toUpperCase() || "?";

        const label = document.createElement("span");
        label.className = "orbit-item-name";
        label.textContent = m.name;

        el.append(initial, label);

        if (m.is_host) {
          const crown = document.createElement("span");
          crown.className = "orbit-item-crown";
          crown.textContent = "👑";
          crown.title = "Host";
          el.appendChild(crown);
        }

        el.addEventListener("pointerenter", () => {
          this.hoveredIdx = idx;
        });
        el.addEventListener("pointerleave", () => {
          if (this.hoveredIdx === idx) this.hoveredIdx = -1;
        });
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          this.selectMember(idx);
        });

        this.itemsLayer.appendChild(el);
        this.itemNodes.push(el);
      });

      if (members.length > 0) {
        const active = members.findIndex((m) => m.id === (this.selectedMember?.id || myId));
        this.renderSpotlight(members[active >= 0 ? active : 0]);
      } else {
        this.spotlight.innerHTML = "";
      }
    }

    selectMember(idx) {
      const m = this.members[idx];
      if (!m) return;
      this.selectedMember = m;
      this.renderSpotlight(m);

      if (this.clickToFront && this.members.length > 0) {
        const baseAngle = (idx / this.members.length) * Math.PI * 2;
        const desiredOffset = Math.PI / 2 - baseAngle;
        let diff = (desiredOffset - this.angleOffset) % (Math.PI * 2);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        this.targetAngleOffset = this.angleOffset + diff;
      }
    }

    renderSpotlight(member) {
      if (!member) return;
      const role = member.is_host ? "Host" : "Member";
      const you = member.id === this.myId ? " • You" : "";
      const hint = member.hint ? `Wish / Hint: "${member.hint}"` : "No gift hint added yet";
      this.spotlight.innerHTML = `
        <strong>${this.escapeHtml(member.name)}</strong>
        <span class="orbit-spotlight-role">${role}${you}</span>
        <span class="orbit-spotlight-hint">${this.escapeHtml(hint)}</span>
      `;
    }

    escapeHtml(str) {
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    bindEvents() {
      if (this.draggable) {
        this.stage.addEventListener("pointerdown", (e) => {
          if (e.target.closest(".orbit-item")) return;
          this.isDragging = true;
          this.targetAngleOffset = null;
          this.dragStartX = e.clientX;
          this.dragStartAngle = this.angleOffset;
        });
        window.addEventListener(
          "pointermove",
          (e) => {
            if (!this.isDragging) return;
            const dx = e.clientX - this.dragStartX;
            this.angleOffset = this.dragStartAngle + dx * 0.008;
          },
          { passive: true }
        );
        window.addEventListener(
          "pointerup",
          () => {
            this.isDragging = false;
          },
          { passive: true }
        );
      }

      this._onResize = throttle(() => this.measure(), 150);
      window.addEventListener("resize", this._onResize, { passive: true });
      document.addEventListener("visibilitychange", () => {
        if (pageVisible()) this.resume();
        else this.pause();
      });
    }

    pause() {
      this.paused = true;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    resume() {
      if (this.container.closest("[hidden]")) return;
      if (!this.paused && this.rafId) return;
      this.paused = false;
      this.lastTime = performance.now();
      this.start();
    }

    start() {
      if (this.rafId) return;
      const tick = (now) => {
        if (this.paused || !pageVisible()) {
          this.rafId = null;
          return;
        }

        const dt = Math.min((now - this.lastTime) / 1000, 0.1);
        this.lastTime = now;

        if (this.targetAngleOffset !== null) {
          const diff = this.targetAngleOffset - this.angleOffset;
          this.angleOffset += diff * 0.12;
          if (Math.abs(diff) < 0.004) {
            this.angleOffset = this.targetAngleOffset;
            this.targetAngleOffset = null;
          }
        } else if (!this.isDragging) {
          const speedMult = this.hoveredIdx >= 0 ? this.hoverSpeed : 1;
          const angularSpeed = ((Math.PI * 2) / this.duration) * speedMult;
          this.angleOffset += angularSpeed * dt;
        }

        this.layoutItems();
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    layoutItems() {
      const n = this.members.length;
      if (!n || !this.itemNodes) return;

      const rx = this.cachedRx ?? this.radiusX;
      const ry = this.cachedRy ?? this.radiusY;
      const rotRad = (this.rotationDeg * Math.PI) / 180;
      const cosR = Math.cos(rotRad);
      const sinR = Math.sin(rotRad);

      for (let i = 0; i < n; i++) {
        const node = this.itemNodes[i];
        const theta = (i / n) * Math.PI * 2 + this.angleOffset;
        const ex = rx * Math.cos(theta);
        const ey = ry * Math.sin(theta);
        const x = ex * cosR - ey * sinR;
        const y = ex * sinR + ey * cosR;
        const zNorm = Math.sin(theta);
        const depthScale = 1 - this.depth * 0.38 * (1 - (zNorm + 1) * 0.5);
        const hoverMult = this.hoveredIdx === i ? this.hoverScale : 1;
        const finalScale = depthScale * hoverMult;
        const opacity = 0.55 + 0.45 * ((zNorm + 1) * 0.5);
        const zIndex = Math.round((zNorm + 1) * 50) + (this.hoveredIdx === i ? 100 : 0);

        node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${finalScale.toFixed(3)})`;
        node.style.opacity = opacity.toFixed(2);
        node.style.zIndex = String(zIndex);
      }
    }
  }

  window.SecretSantaEffects = {
    initHeatwave,
    initSnowTrail,
    OrbitMembers,
  };
})();

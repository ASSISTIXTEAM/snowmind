/*!
 * SnowMind — smart snowfall for any website.
 * A living snowfall engine: it breathes on its own, follows the mouse,
 * reacts to scrolling, and accepts any external driver (weather, audio, you name it).
 * Zero dependencies. One file. MIT License.
 *
 * <script src="snowmind.js"></script>
 * <script>SnowMind.start();</script>
 */
(function (global, factory) {
  var api = factory(global);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof define === 'function' && define.amd) define(function () { return api; });
  global.SnowMind = api;
})(typeof window !== 'undefined' ? window : globalThis, function (global) {
  'use strict';

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function lerpStep(current, target, dt, k) {
    return current + (target - current) * Math.min(1, dt * k);
  }

  /* ------------------------------------------------------------------ *
   * Flake layers (depth). Far flakes are small, dim and slow;
   * near flakes are bigger, brighter and catch more wind.
   * r: radius px · a: opacity · vy: base fall px/s
   * wind: share of global wind · swirl: wobble · fall: fall multiplier
   * ------------------------------------------------------------------ */
  /* Five depth planes: a dense dust of tiny far flakes, several middle
     planes, and a sparse front plane. share = fraction of the field.
     Effective fall at default settings is roughly vy*fall px/s:
     ~35 / 60 / 95 / 140 / 200 px/s from far to front — real falling
     snow crosses the screen in seconds, not in slow motion. */
  var LAYERS = [
    { r0: 0.10, r1: 0.38, a0: 0.05, a1: 0.20, vy: 58,  wind: 0.18, swirl: 0.22, fall: 0.60, share: 0.36 },
    { r0: 0.28, r1: 0.65, a0: 0.12, a1: 0.34, vy: 80,  wind: 0.32, swirl: 0.35, fall: 0.75, share: 0.27 },
    { r0: 0.50, r1: 1.05, a0: 0.24, a1: 0.55, vy: 106, wind: 0.50, swirl: 0.50, fall: 0.90, share: 0.20 },
    { r0: 0.85, r1: 1.65, a0: 0.40, a1: 0.78, vy: 133, wind: 0.68, swirl: 0.62, fall: 1.05, share: 0.11 },
    { r0: 1.30, r1: 2.50, a0: 0.55, a1: 0.95, vy: 167, wind: 0.85, swirl: 0.75, fall: 1.20, share: 0.06 }
  ];

  var PRESETS = {
    calm:     { intensity: 0.55, wind: 0.10, storm: 0.05 },
    snowfall: { intensity: 0.85, wind: 0.25, storm: 0.30 },
    blizzard: { intensity: 1.00, wind: 0.85, storm: 1.00 },
    clear:    { intensity: 0.00, wind: 0.00, storm: 0.00 }
  };

  var DEFAULTS = {
    container: null,      // element to fill; null = whole viewport (fixed)
    density: 0.85,        // base intensity 0..1 (alias: intensity)
    wind: 0.15,           // base wind -1..1 (left..right)
    storm: 0,             // base storm 0..1
    speed: 1,             // global fall-speed multiplier
    color: '255,255,255', // flake RGB triplet
    zIndex: 999,          // above content, below your modals if you lower it
    maxFlakes: 0,         // 0 = auto by screen/device
    ambient: true,        // autonomous living weather (recommended)
    mouse: true,          // mouse sweeps push the wind
    scroll: true,         // fast scrolling stirs a gust
    frost: false,         // screen edges gradually freeze over while it snows
    frostSpeed: 1,        // frost growth multiplier (1 = full frost in ~1-2 min)
    frostMax: 0.85,       // frost opacity ceiling 0..1
    autoStart: false
  };

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }
  function isPhoneish(w) {
    try { return !!(global.matchMedia && global.matchMedia('(max-width: 720px)').matches); }
    catch (e) { return (w || 1200) <= 720; }
  }
  function isLiteDevice(w) {
    try {
      if (prefersReducedMotion()) return true;
      if (isPhoneish(w)) return true;
      if (global.matchMedia && global.matchMedia('(hover: none) and (pointer: coarse)').matches) return true;
      var cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 8;
      var mem = (typeof navigator !== 'undefined' && navigator.deviceMemory) || 8;
      if (cores <= 4 || mem <= 4) return true;
    } catch (e) { return isPhoneish(w); }
    return false;
  }

  /* ============================ instance ============================ */

  function SnowMindInstance(options) {
    var opts = {};
    for (var k in DEFAULTS) opts[k] = DEFAULTS[k];
    if (options) for (var o in options) opts[o] = options[o];
    if (typeof opts.intensity === 'number') opts.density = opts.intensity;

    this.opts = opts;
    this.container = (typeof opts.container === 'string')
      ? document.querySelector(opts.container) : (opts.container || null);

    this.manual = {
      intensity: clamp(opts.density, 0, 1),
      wind: clamp(opts.wind, -1, 1),
      storm: clamp(opts.storm, 0, 1)
    };

    /* smoothed live state */
    this.live = {
      intensity: this.manual.intensity, windPx: this.manual.wind * 40,
      storm: this.manual.storm, fall: 1, master: 0
    };
    /* autonomous weather */
    this.ambient = { gustT: 3, windBase: opts.wind, windTarget: opts.wind, nextStormIn: 18, stormPulse: 0 };
    /* interaction */
    this.mouseWind = 0;
    this.scrollBoost = 0;
    this._lastPointerX = null;
    this._lastScrollY = null;

    this.drivers = [];
    this.flakes = [];
    this.frostLevel = 0;
    this.startedAt = -10;
    this.wanted = false;
    this.destroyed = false;
    this.time = 0;
    this.raf = 0;
    this.lastTs = 0;
    this.w = 0; this.h = 0; this.dpr = 1;

    this._bindDom();
    this._bindEvents();
    if (opts.autoStart) this.start();
  }

  SnowMindInstance.prototype._bindDom = function () {
    var root = document.createElement('div');
    root.className = 'snowmind';
    root.setAttribute('aria-hidden', 'true');
    root.style.cssText =
      'position:' + (this.container ? 'absolute' : 'fixed') + ';inset:0;' +
      'overflow:hidden;pointer-events:none;z-index:' + this.opts.zIndex + ';';
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;';
    root.appendChild(canvas);

    /* Frost overlay: masked to the edges, so the centre stays clear and
       only rims/corners ice over. Opacity is driven by frostLevel. */
    var frost = document.createElement('div');
    frost.className = 'snowmind-frost';
    var mask = 'radial-gradient(120% 92% at 50% 50%, transparent 52%, rgba(0,0,0,0.6) 78%, #000 100%)';
    frost.style.cssText =
      'position:absolute;inset:0;opacity:0;pointer-events:none;' +
      'background:' +
      'radial-gradient(46% 30% at 0% 0%, rgba(215,238,255,0.75), transparent 70%),' +
      'radial-gradient(46% 30% at 100% 0%, rgba(215,238,255,0.75), transparent 70%),' +
      'radial-gradient(46% 30% at 0% 100%, rgba(215,238,255,0.75), transparent 70%),' +
      'radial-gradient(46% 30% at 100% 100%, rgba(215,238,255,0.75), transparent 70%),' +
      'linear-gradient(to bottom, rgba(200,230,255,0.5), transparent 16%),' +
      'linear-gradient(to top, rgba(200,230,255,0.5), transparent 16%),' +
      'linear-gradient(to right, rgba(200,230,255,0.5), transparent 12%),' +
      'linear-gradient(to left, rgba(200,230,255,0.5), transparent 12%);' +
      'box-shadow:inset 0 0 90px rgba(190,225,255,0.55), inset 0 0 26px rgba(235,248,255,0.65);' +
      'backdrop-filter:blur(3px) saturate(130%);-webkit-backdrop-filter:blur(3px) saturate(130%);' +
      'mask-image:' + mask + ';-webkit-mask-image:' + mask + ';';
    root.appendChild(frost);
    this.frostEl = frost;

    if (this.container) {
      var cs = global.getComputedStyle ? global.getComputedStyle(this.container) : null;
      if (cs && cs.position === 'static') this.container.style.position = 'relative';
      this.container.appendChild(root);
    } else {
      document.body.appendChild(root);
    }
    this.root = root;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this._resize();
  };

  SnowMindInstance.prototype._bindEvents = function () {
    var self = this;
    this._onResize = function () {
      if (self._resizeT) clearTimeout(self._resizeT);
      self._resizeT = setTimeout(function () { self._resizeT = 0; self._resize(); }, 120);
    };
    global.addEventListener('resize', this._onResize, { passive: true });

    this._onPointer = function (ev) {
      if (!self.opts.mouse) return;
      var x = (typeof ev.clientX === 'number') ? ev.clientX : null;
      if (x == null) return;
      if (self._lastPointerX != null) {
        var vx = x - self._lastPointerX;
        self.mouseWind = clamp(self.mouseWind + vx * 0.006, -1, 1);
      }
      self._lastPointerX = x;
    };
    global.addEventListener('pointermove', this._onPointer, { passive: true });

    this._onScroll = function () {
      if (!self.opts.scroll) return;
      var y = (typeof global.scrollY === 'number') ? global.scrollY
        : (document.documentElement ? document.documentElement.scrollTop : 0);
      if (self._lastScrollY != null) {
        var dy = Math.abs(y - self._lastScrollY);
        if (dy > 2) self.scrollBoost = clamp(self.scrollBoost + dy * 0.004, 0, 1);
      }
      self._lastScrollY = y;
    };
    global.addEventListener('scroll', this._onScroll, { passive: true });

    this._onVisibility = function () {
      if (document.hidden) {
        if (self.raf) { cancelAnimationFrame(self.raf); self.raf = 0; }
        self.lastTs = 0;
      } else if (self.wanted || self.live.master > 0.001) {
        self._loop();
      }
    };
    document.addEventListener('visibilitychange', this._onVisibility);
  };

  SnowMindInstance.prototype._size = function () {
    if (this.container) {
      return {
        w: Math.max(1, this.container.clientWidth || global.innerWidth || 1),
        h: Math.max(1, this.container.clientHeight || global.innerHeight || 1)
      };
    }
    return {
      w: Math.max(1, global.innerWidth || 1),
      h: Math.max(1, global.innerHeight || 1)
    };
  };

  SnowMindInstance.prototype._resize = function () {
    if (!this.canvas) return;
    var s = this._size();
    var lite = isLiteDevice(s.w);
    var dpr = lite ? 1 : Math.min(1.35, global.devicePixelRatio || 1);
    this.w = s.w; this.h = s.h; this.dpr = dpr;
    this.canvas.width = Math.floor(s.w * dpr);
    this.canvas.height = Math.floor(s.h * dpr);
    if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  SnowMindInstance.prototype._peakCount = function () {
    if (this.opts.maxFlakes > 0) return this.opts.maxFlakes;
    if (prefersReducedMotion()) return 48;
    if (isLiteDevice(this.w)) return 650;
    var w = this.w || global.innerWidth || 1200;
    if (w < 900) return 2200;
    if (w < 1400) return 3200;
    return 4200;
  };

  /* ---------------------------- signal ---------------------------- *
   * Every frame the live signal is composed from independent sources,
   * so snow is never married to a single one:
   *   manual (API/sliders) + ambient (own weather) + mouse + scroll
   *   + any custom drivers added with addDriver().
   * Driver shape: fn(dt, snow) -> { intensity?, intensityDelta?,
   *   wind?, storm?, fall? }  (wind/storm/fall are additive -1..1 / 0..1)
   * ---------------------------------------------------------------- */
  SnowMindInstance.prototype._composeSignal = function (dt) {
    var s = {
      intensity: this.manual.intensity,
      wind: this.manual.wind,
      storm: this.manual.storm,
      fall: 1
    };

    if (this.opts.ambient) {
      var t = this.time;
      /* slow breathing of density and wind */
      s.intensity += Math.sin(t * 0.07) * 0.06 + Math.sin(t * 0.021 + 1.7) * 0.05;
      var amb = this.ambient;
      amb.gustT -= dt;
      if (amb.gustT <= 0) {
        amb.gustT = 6 + Math.random() * 8;
        /* new gust target; direction flips are allowed but the wind
           itself only ever crawls toward it (see _frame) */
        amb.windBase = clamp(amb.windBase + (Math.random() - 0.5) * 0.9, -0.85, 0.85);
        if (Math.random() < 0.14) amb.windBase = -amb.windBase;
      }
      amb.windTarget = amb.windBase + Math.sin(t * 0.32) * 0.08;
      s.wind += amb.windTarget;
      /* occasional soft storm swell, then it dies down on its own */
      amb.nextStormIn -= dt;
      if (amb.nextStormIn <= 0) {
        amb.nextStormIn = 14 + Math.random() * 26;
        amb.stormPulse = 0.35 + Math.random() * 0.45;
      }
      amb.stormPulse *= Math.pow(0.35, dt); /* ~decay */
      s.storm += amb.stormPulse;
    }

    if (this.opts.mouse) {
      s.wind += this.mouseWind;
      s.storm += Math.abs(this.mouseWind) * 0.12;
    }
    this.mouseWind *= Math.pow(0.12, dt);

    if (this.opts.scroll) {
      s.storm += this.scrollBoost * 0.45;
      s.fall += this.scrollBoost * 0.7;
    }
    this.scrollBoost *= Math.pow(0.08, dt);

    for (var i = 0; i < this.drivers.length; i++) {
      var d = null;
      try { d = this.drivers[i](dt, this); } catch (e) { d = null; }
      if (!d) continue;
      if (typeof d.intensity === 'number') s.intensity = d.intensity;
      if (typeof d.intensityDelta === 'number') s.intensity += d.intensityDelta;
      if (typeof d.wind === 'number') s.wind += d.wind;
      if (typeof d.storm === 'number') s.storm += d.storm;
      if (typeof d.fall === 'number') s.fall *= d.fall;
    }

    s.intensity = clamp(s.intensity, 0, 1);
    s.wind = clamp(s.wind, -1, 1);
    s.storm = clamp(s.storm, 0, 1);
    return s;
  };

  /* ---------------------------- flakes ---------------------------- */

  function pickLayer() {
    var roll = Math.random(), acc = 0;
    for (var i = 0; i < LAYERS.length; i++) {
      acc += LAYERS[i].share;
      if (roll < acc) return i;
    }
    return LAYERS.length - 1;
  }

  SnowMindInstance.prototype._spawn = function (anywhere) {
    var w = this.w, h = this.h;
    var z = pickLayer();
    var Z = LAYERS[z];
    var windBias = 0.82 + Math.random() * 0.28;
    if (Math.random() < 0.08) windBias = 0.55 + Math.random() * 0.20;

    var x = Math.random() * (w + 40) - 20;
    var y, age, fadeDur;
    var windPx = this.live.windPx;
    if (anywhere) {
      /* born mid-air (start of snowfall / population ramp): spread over
         the whole sky and fade in individually — no falling "curtain" */
      y = Math.random() * h * 0.98;
      age = Math.random() * 1.2;         /* desynchronised from birth */
      fadeDur = 0.9 + Math.random() * 1.1;
    } else if (Math.abs(windPx) > 18 && Math.random() < 0.12) {
      /* strong wind: some flakes stream in from the upwind side, spread
         over the full height and a wide off-screen margin (no strip) */
      var side = windPx >= 0 ? -1 : 1;
      x = side < 0 ? -10 - Math.random() * 130 : w + 10 + Math.random() * 130;
      y = Math.random() * h;
      age = 0; fadeDur = 0.7 + Math.random() * 0.6;
    } else {
      y = -6 - Math.random() * 36;
      age = 0; fadeDur = 0.35;
    }

    return {
      x: x, y: y, z: z,
      r: Z.r0 + (Z.r1 - Z.r0) * Math.random(),
      a: Math.min(0.95, Z.a0 + (Z.a1 - Z.a0) * Math.random()),
      vy: Z.vy * (0.85 + Math.random() * 0.30),
      vx: windPx * windBias * Z.wind * 0.15 + (Math.random() - 0.5) * 2,
      windBias: windBias,
      drift: (Math.random() - 0.5) * (2.5 + z * 1.8),
      wobble: Math.random() * Math.PI * 2,
      wobbleSp: 0.40 + Math.random() * 0.80,
      swirl: (0.8 + Math.random() * 2.2) * Z.swirl,
      age: age, fadeDur: fadeDur
    };
  };

  SnowMindInstance.prototype._recycle = function (f) {
    /* a fallen flake is reborn at the top — the field never pops */
    f.x = Math.random() * (this.w + 30) - 15;
    f.y = -6 - Math.random() * 28;
    f.age = 0; f.fadeDur = 0.35;
    var Z = LAYERS[f.z] || LAYERS[1];
    f.vx = this.live.windPx * f.windBias * Z.wind * 0.20 + (Math.random() - 0.5) * 1.5;
  };

  /* Fill the whole sky at once, then run the physics silently for a few
     seconds: when the snow becomes visible it is already falling,
     mixed and wind-blown — it never starts as a band at the top/side. */
  SnowMindInstance.prototype._seedField = function () {
    var peak = this._peakCount();
    var factor = this.live.intensity <= 0.01 ? 0 : 0.16 + this.live.intensity * 1.02;
    var n = Math.round(peak * factor);
    this.flakes.length = 0;
    for (var i = 0; i < n; i++) this.flakes.push(this._spawn(true));
    var step = 1 / 30;
    for (var t = 0; t < 2.6; t += step) this._advance(step);
  };

  SnowMindInstance.prototype._advance = function (dt) {
    var storm = this.live.storm, windPx = this.live.windPx;
    var w = this.w, h = this.h;
    var visibility = 0.7 + this.live.master * 0.4;
    for (var i = 0; i < this.flakes.length; i++) {
      var f = this.flakes[i];
      var Z = LAYERS[f.z] || LAYERS[1];
      f.age += dt;
      f.wobble += f.wobbleSp * dt;
      var swirlX = Math.sin(f.wobble) * f.swirl * (0.45 + storm * 0.25);
      var swirlY = Math.cos(f.wobble * 0.7) * (0.8 + f.z * 1.1) * (0.35 + storm * 0.20);
      var windPull = windPx * f.windBias * Z.wind + f.drift;
      f.vx += (windPull - f.vx) * Math.min(1, dt * 0.55); /* flakes chase wind slowly */
      var fall = f.vy * Z.fall * this.opts.speed *
        (0.55 + this.live.intensity * 0.45 + storm * 0.65) * this.live.fall * visibility;
      f.x += (f.vx + swirlX) * dt;
      f.y += (fall + swirlY) * dt;

      /* wrap with a wide random entry offset — never a column at the edge */
      if (f.x < -60) { f.x = w + 30 + Math.random() * 80; f.y = Math.random() * h; }
      if (f.x > w + 60) { f.x = -30 - Math.random() * 80; f.y = Math.random() * h; }
      if (f.y > h + 24) this._recycle(f);
    }
  };

  /* ----------------------------- frame ----------------------------- */

  SnowMindInstance.prototype._frame = function (ts) {
    var self = this;
    this.raf = 0;
    if (!this.ctx || this.destroyed) return;

    /* hard dt cap: no jump after the tab was hidden */
    var dt = this.lastTs ? Math.min(0.032, (ts - this.lastTs) / 1000) : 0.016;
    if (dt < 0.001) dt = 0.001;
    this.lastTs = ts;
    this.time += dt;

    /* master fade: appears in ~0.9 s, melts away in ~2.6 s */
    var target = this.wanted ? 1 : 0;
    var rate = this.wanted ? 1.1 : 0.38;
    if (this.live.master < target) this.live.master = Math.min(target, this.live.master + dt * rate);
    else if (this.live.master > target) this.live.master = Math.max(target, this.live.master - dt * rate);

    var ctx = this.ctx, w = this.w, h = this.h;
    ctx.clearRect(0, 0, w, h);

    if (!this.wanted && this.live.master <= 0.001) {
      this.flakes.length = 0;
      this.live.master = 0;
      this._paintFrost(0);
      return; /* fully melted: RAF stops, zero idle cost */
    }

    var sig = this._composeSignal(dt);

    /* smooth everything — this is what makes it feel like weather,
       not like a particle generator changing its mind every frame */
    this.live.intensity = lerpStep(this.live.intensity, sig.intensity, dt, 2.2);
    this.live.storm = lerpStep(this.live.storm, sig.storm, dt, 1.6);
    this.live.fall = lerpStep(this.live.fall, sig.fall, dt, 1.8);
    this.live.windPx = lerpStep(this.live.windPx, sig.wind * 95, dt, 0.65);

    /* population follows intensity; while melting it thins with the fade */
    var peak = this._peakCount();
    var countFactor = this.live.intensity <= 0.01 ? 0 : 0.16 + this.live.intensity * 1.02;
    var wantN = Math.round(peak * countFactor * Math.max(0.55, this.live.master));
    if (!this.wanted) wantN = Math.round(wantN * this.live.master);
    /* Natural onset: for the first seconds after start, newcomers are
       born all over the sky and fade in one by one. Later they enter
       from the top / upwind side as usual. */
    var inRamp = this.wanted && (this.time - this.startedAt) < 3.5;
    while (this.flakes.length < wantN) this.flakes.push(this._spawn(inRamp));
    if (this.flakes.length > wantN + 40) {
      this.flakes.length = Math.max(wantN, this.flakes.length - Math.ceil(dt * 90));
    }

    this._advance(dt);
    this._updateFrost(dt);

    /* paint far -> near so near flakes occlude far ones */
    var master = Math.max(0.08, this.live.master);
    var reduced = prefersReducedMotion();
    for (var zi = 0; zi < LAYERS.length; zi++) {
      for (var j = 0; j < this.flakes.length; j++) {
        var fl = this.flakes[j];
        if (fl.z !== zi) continue;
        var fadeIn = clamp(fl.age / fl.fadeDur, 0, 1);
        var a = fl.a * master * fadeIn * (reduced ? 0.55 : 1);
        if (a < 0.02) continue;
        ctx.beginPath();
        ctx.fillStyle = 'rgba(' + this.opts.color + ',' + a.toFixed(3) + ')';
        ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this._loop();
  };

  /* Frost grows slowly (minutes, faster in a storm) and melts faster
     than it grew. Corners/rims only — the overlay is edge-masked. */
  SnowMindInstance.prototype._updateFrost = function (dt) {
    if (!this.frostEl) return;
    var on = !!this.opts.frost;
    var targetF = (on && this.wanted)
      ? clamp(0.2 + this.live.intensity * 0.45 + this.live.storm * 0.5, 0, 1) : 0;
    var speed = this.opts.frostSpeed || 1;
    if (targetF > this.frostLevel) {
      this.frostLevel = lerpStep(this.frostLevel, targetF, dt, 0.012 * speed * (1 + this.live.storm));
    } else {
      this.frostLevel = lerpStep(this.frostLevel, targetF, dt, 0.06 * speed);
    }
    this._paintFrost(this.frostLevel * (this.opts.frostMax || 0.85));
  };

  SnowMindInstance.prototype._paintFrost = function (opacity) {
    if (!this.frostEl) return;
    var v = Math.round(clamp(opacity, 0, 1) * 200) / 200; /* avoid style churn */
    if (this._frostPainted === v) return;
    this._frostPainted = v;
    this.frostEl.style.opacity = v.toFixed(3);
  };

  SnowMindInstance.prototype._loop = function () {
    var self = this;
    if (this.raf || this.destroyed) return;
    if (!this.wanted && this.live.master <= 0.001) return;
    this.raf = requestAnimationFrame(function (ts) { self._frame(ts); });
  };

  /* ----------------------------- public ----------------------------- */

  SnowMindInstance.prototype.start = function () {
    if (this.destroyed) return this;
    var freshStart = !this.wanted && this.live.master <= 0.01;
    this.wanted = true;
    this.lastTs = 0;
    this._resize();
    if (freshStart) {
      /* The sky is already full of falling snow when it fades in:
         seeded everywhere + 2.6 s of silent pre-simulation. */
      this.startedAt = this.time;
      this._seedField();
    }
    this._loop();
    return this;
  };

  /** Enable/disable gradual freezing of the screen edges. */
  SnowMindInstance.prototype.setFrost = function (on) {
    this.opts.frost = !!on;
    return this;
  };

  /** Snow melts away smoothly instead of vanishing. */
  SnowMindInstance.prototype.stop = function () {
    this.wanted = false;
    this._loop();
    return this;
  };

  SnowMindInstance.prototype.setIntensity = function (v) {
    this.manual.intensity = clamp(+v || 0, 0, 1);
    return this;
  };
  SnowMindInstance.prototype.setWind = function (v) {
    this.manual.wind = clamp(+v || 0, -1, 1);
    return this;
  };
  SnowMindInstance.prototype.setStorm = function (v) {
    this.manual.storm = clamp(+v || 0, 0, 1);
    return this;
  };
  /** 'calm' | 'snowfall' | 'blizzard' | 'clear' */
  SnowMindInstance.prototype.preset = function (name) {
    var p = PRESETS[name];
    if (p) { this.manual.intensity = p.intensity; this.manual.wind = p.wind; this.manual.storm = p.storm; }
    return this;
  };

  /**
   * Add any signal source: weather, audio, game state, a button...
   * fn(dt, snow) -> { intensity?, intensityDelta?, wind?, storm?, fall? }
   * Returns a detach function.
   */
  SnowMindInstance.prototype.addDriver = function (fn) {
    var self = this;
    this.drivers.push(fn);
    return function detach() {
      var i = self.drivers.indexOf(fn);
      if (i >= 0) self.drivers.splice(i, 1);
    };
  };

  SnowMindInstance.prototype.destroy = function () {
    this.destroyed = true;
    this.wanted = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    global.removeEventListener('resize', this._onResize);
    global.removeEventListener('pointermove', this._onPointer);
    global.removeEventListener('scroll', this._onScroll);
    document.removeEventListener('visibilitychange', this._onVisibility);
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    this.flakes.length = 0;
    return this;
  };

  /* ----------------------------- module ----------------------------- */

  var defaultInstance = null;

  return {
    version: '1.2.0',
    PRESETS: PRESETS,
    create: function (options) { return new SnowMindInstance(options); },
    /** Shortcut: one shared full-screen instance. */
    start: function (options) {
      if (!defaultInstance || defaultInstance.destroyed) {
        defaultInstance = new SnowMindInstance(options || {});
      } else if (options) {
        if (typeof options.density === 'number') defaultInstance.setIntensity(options.density);
        if (typeof options.wind === 'number') defaultInstance.setWind(options.wind);
        if (typeof options.storm === 'number') defaultInstance.setStorm(options.storm);
      }
      defaultInstance.start();
      return defaultInstance;
    },
    stop: function () { if (defaultInstance) defaultInstance.stop(); },
    instance: function () { return defaultInstance; }
  };
});

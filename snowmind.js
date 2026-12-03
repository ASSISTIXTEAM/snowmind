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
  var LAYERS = [
    { r0: 0.18, r1: 0.65, a0: 0.10, a1: 0.32, vy: 11, wind: 0.28, swirl: 0.35, fall: 0.48 },
    { r0: 0.40, r1: 1.15, a0: 0.26, a1: 0.58, vy: 20, wind: 0.55, swirl: 0.55, fall: 0.82 },
    { r0: 0.75, r1: 2.00, a0: 0.48, a1: 0.92, vy: 30, wind: 0.78, swirl: 0.70, fall: 1.10 }
  ];

  var PRESETS = {
    calm:     { intensity: 0.45, wind: 0.10, storm: 0.00 },
    snowfall: { intensity: 0.70, wind: 0.20, storm: 0.15 },
    blizzard: { intensity: 1.00, wind: 0.75, storm: 0.90 },
    clear:    { intensity: 0.00, wind: 0.00, storm: 0.00 }
  };

  var DEFAULTS = {
    container: null,      // element to fill; null = whole viewport (fixed)
    density: 0.70,        // base intensity 0..1 (alias: intensity)
    wind: 0.15,           // base wind -1..1 (left..right)
    storm: 0,             // base storm 0..1
    speed: 1,             // global fall-speed multiplier
    color: '255,255,255', // flake RGB triplet
    zIndex: 999,          // above content, below your modals if you lower it
    maxFlakes: 0,         // 0 = auto by screen/device
    ambient: true,        // autonomous living weather (recommended)
    mouse: true,          // mouse sweeps push the wind
    scroll: true,         // fast scrolling stirs a gust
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
    if (isLiteDevice(this.w)) return 280;
    var w = this.w || global.innerWidth || 1200;
    if (w < 900) return 900;
    if (w < 1400) return 1300;
    return 1600;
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

  SnowMindInstance.prototype._spawn = function (anywhere) {
    var w = this.w, h = this.h;
    var roll = Math.random();
    var z = roll < 0.48 ? 0 : (roll < 0.82 ? 1 : 2); /* 48% far / 34% mid / 18% near */
    var Z = LAYERS[z];
    var windBias = 0.82 + Math.random() * 0.28;
    if (Math.random() < 0.08) windBias = 0.55 + Math.random() * 0.20;

    var x = Math.random() * (w + 40) - 20;
    var y;
    var windPx = this.live.windPx;
    if (anywhere) {
      y = Math.random() * h * 0.96;
    } else if (Math.abs(windPx) > 18 && Math.random() < 0.22) {
      /* strong wind: flakes stream in from the upwind side */
      var side = windPx >= 0 ? -1 : 1;
      x = side < 0 ? -10 - Math.random() * 30 : w + 10 + Math.random() * 30;
      y = Math.random() * h * 0.55;
    } else {
      y = -6 - Math.random() * 36;
    }

    return {
      x: x, y: y, z: z,
      r: Z.r0 + (Z.r1 - Z.r0) * Math.random(),
      a: Math.min(0.95, Z.a0 + (Z.a1 - Z.a0) * Math.random()),
      vy: Z.vy * (0.85 + Math.random() * 0.30),
      vx: windPx * windBias * Z.wind * 0.15 + (Math.random() - 0.5) * 2,
      windBias: windBias,
      drift: (Math.random() - 0.5) * (2.5 + z * 2.5),
      wobble: Math.random() * Math.PI * 2,
      wobbleSp: 0.28 + Math.random() * 0.55,
      swirl: (0.8 + Math.random() * 2.2) * Z.swirl
    };
  };

  SnowMindInstance.prototype._recycle = function (f) {
    /* a fallen flake is reborn at the top — the field never pops */
    f.x = Math.random() * (this.w + 30) - 15;
    f.y = -6 - Math.random() * 28;
    var Z = LAYERS[f.z] || LAYERS[1];
    f.vx = this.live.windPx * f.windBias * Z.wind * 0.20 + (Math.random() - 0.5) * 1.5;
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
      return; /* fully melted: RAF stops, zero idle cost */
    }

    var sig = this._composeSignal(dt);

    /* smooth everything — this is what makes it feel like weather,
       not like a particle generator changing its mind every frame */
    this.live.intensity = lerpStep(this.live.intensity, sig.intensity, dt, 2.2);
    this.live.storm = lerpStep(this.live.storm, sig.storm, dt, 1.6);
    this.live.fall = lerpStep(this.live.fall, sig.fall, dt, 1.8);
    this.live.windPx = lerpStep(this.live.windPx, sig.wind * 62, dt, 0.65);

    /* population follows intensity; while melting it thins with the fade */
    var peak = this._peakCount();
    var countFactor = this.live.intensity <= 0.01 ? 0 : 0.16 + this.live.intensity * 1.02;
    var wantN = Math.round(peak * countFactor * Math.max(0.55, this.live.master));
    if (!this.wanted) wantN = Math.round(wantN * this.live.master);
    if (this.flakes.length === 0 && wantN > 0 && this.live.master > 0.02) {
      var seedN = Math.min(wantN, Math.round(peak * 0.6));
      for (var s = 0; s < seedN; s++) this.flakes.push(this._spawn(true));
    }
    while (this.flakes.length < wantN) this.flakes.push(this._spawn(false));
    if (this.flakes.length > wantN + 40) {
      this.flakes.length = Math.max(wantN, this.flakes.length - Math.ceil(dt * 90));
    }

    var storm = this.live.storm, windPx = this.live.windPx;
    var visibility = 0.7 + this.live.master * 0.4;
    for (var i = 0; i < this.flakes.length; i++) {
      var f = this.flakes[i];
      var Z = LAYERS[f.z] || LAYERS[1];
      f.wobble += f.wobbleSp * dt;
      var swirlX = Math.sin(f.wobble) * f.swirl * (0.45 + storm * 0.25);
      var swirlY = Math.cos(f.wobble * 0.7) * (0.8 + f.z * 1.6) * (0.35 + storm * 0.20);
      var windPull = windPx * f.windBias * Z.wind + f.drift;
      f.vx += (windPull - f.vx) * Math.min(1, dt * 0.55); /* flakes chase wind slowly */
      var fall = f.vy * Z.fall * this.opts.speed *
        (0.35 + this.live.intensity * 0.30 + storm * 0.45) * this.live.fall * visibility;
      f.x += (f.vx + swirlX) * dt;
      f.y += (fall + swirlY) * dt;

      if (f.x < -50) f.x = w + 40;
      if (f.x > w + 50) f.x = -40;
      if (f.y > h + 24) this._recycle(f);
    }

    /* paint far -> near so near flakes occlude far ones */
    var master = Math.max(0.08, this.live.master);
    var reduced = prefersReducedMotion();
    for (var zi = 0; zi < 3; zi++) {
      for (var j = 0; j < this.flakes.length; j++) {
        var fl = this.flakes[j];
        if (fl.z !== zi) continue;
        var a = fl.a * master * (reduced ? 0.55 : 1);
        if (a < 0.03) continue;
        ctx.beginPath();
        ctx.fillStyle = 'rgba(' + this.opts.color + ',' + a.toFixed(3) + ')';
        ctx.arc(fl.x, fl.y, fl.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    this._loop();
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
    this.wanted = true;
    this.lastTs = 0;
    this._resize();
    this._loop();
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
    version: '1.0.1',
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

# ❄️ SnowMind

**Smart snowfall for any website.** Not a dumb particle loop — a small weather
engine that lives on your page: it breathes on its own, follows the visitor's
mouse, wakes up when they scroll, and can plug into *anything* — real weather,
music, a game, a button. When you turn it off, it doesn't vanish. It melts.

Zero dependencies. One file. Works on a landing page, a store, a dashboard,
a music player — anything with a `<body>`.

![demo](https://img.shields.io/badge/demo-live-brightgreen) **[Live demo →](https://assistixteam.github.io/snowmind/)**

```html
<script src="https://cdn.jsdelivr.net/gh/ASSISTIXTEAM/snowmind@main/snowmind.js"></script>
<script>SnowMind.start();</script>
```

## Why it feels alive

- **Five depth planes.** A dense dust of tiny far flakes, several middle
  planes, and a sparse front plane. Painted back-to-front, like real snow.
- **It starts like weather, not a curtain.** On start the whole sky is already
  full of falling snow (seeded everywhere + a silent pre-simulation), then it
  fades in. Newcomers during the first seconds are born mid-air and fade in
  one by one — never a band dropping from the top or streaming from a corner.
- **Frosted edges (optional).** With `frost: true` the rims and corners of the
  screen gradually ice over while it snows — faster in a storm — and thaw
  when the snow melts away.
- **Weather, not settings.** Density, wind and storm are smoothed every frame
  through layered easing — gusts arrive over seconds, never snap. That's the
  difference between "snow generator" and weather.
- **It has senses.** Out of the box:
  - 🌬 **Ambient** — autonomous life: slow density breathing, random gusts,
    occasional soft storm swells that die down on their own.
  - 🖱 **Mouse** — fast sideways sweeps push the wind; the whole field leans.
  - 📜 **Scroll** — fast scrolling stirs a gust and speeds the fall.
  - 🔌 **Any driver you write** — see below. Music and real-world weather
    ship as optional drivers, the core knows nothing about them.
- **Polite by default.** Fades in over ~0.9 s, melts over ~2.6 s, stops its
  render loop completely when gone. Pauses when the tab is hidden.
- **Fast & respectful.** Canvas 2D, capped DPR, auto-throttled on phones and
  weak devices (280 flakes instead of 1600), honors `prefers-reduced-motion`.

## Quick start

### CDN (any site, CMS, landing builder)

```html
<script src="https://cdn.jsdelivr.net/gh/ASSISTIXTEAM/snowmind@main/snowmind.js"></script>
<script>
  SnowMind.start();
</script>
```

WordPress / Tilda / Squarespace / Webflow: paste that into a footer HTML block.

### npm

```bash
npm install snowmind
```

```js
import SnowMind from 'snowmind';
SnowMind.start({ density: 0.8 });
```

### Your own instance (scoped to a hero block, multiple fields, etc.)

```js
const snow = SnowMind.create({ container: '#hero', density: 0.6 });
snow.start();
snow.preset('blizzard');
snow.stop();        // melts away
snow.destroy();     // removes DOM & listeners
```

## API

| Method | What it does |
|---|---|
| `SnowMind.start(options?)` | Start (or reuse) the shared full-screen snow |
| `SnowMind.stop()` | Melt the shared snow away |
| `SnowMind.create(options)` | New independent instance |
| `snow.start()` / `snow.stop()` | Show / melt |
| `snow.setIntensity(0..1)` | How thick it snows |
| `snow.setWind(-1..1)` | Manual wind, left ↔ right |
| `snow.setStorm(0..1)` | Storm strength (fall speed + sway) |
| `snow.preset(name)` | `'calm'` · `'snowfall'` · `'blizzard'` · `'clear'` |
| `snow.setFrost(bool)` | Toggle gradual freezing of the screen edges |
| `snow.addDriver(fn)` | Plug any signal source; returns a detach function |
| `snow.destroy()` | Remove everything |

### Options

| Option | Default | Meaning |
|---|---|---|
| `container` | `null` (viewport) | Element or selector to fill instead |
| `density` (alias `intensity`) | `0.70` | Base intensity 0..1 |
| `wind` | `0.15` | Base wind −1..1 |
| `storm` | `0` | Base storm 0..1 |
| `speed` | `1` | Fall-speed multiplier |
| `color` | `'255,255,255'` | Flake RGB triplet (use e.g. `'170,195,235'` on light themes) |
| `zIndex` | `999` | Put it below your modals if needed |
| `maxFlakes` | `0` (auto) | Hard cap; auto = 48 reduced-motion / 420 phones / 1400–2800 desktop |
| `ambient` / `mouse` / `scroll` | `true` | Toggle the built-in senses |
| `frost` | `false` | Screen edges gradually freeze over while it snows |
| `frostSpeed` | `1` | Frost growth multiplier (full frost in ~1–2 min at 1) |
| `frostMax` | `0.85` | Frost opacity ceiling 0..1 |
| `autoStart` | `false` | Start immediately on `create()` |

## Drivers: teach it anything

A driver is a function called every frame. Return any of:
`{ intensity, intensityDelta, wind, storm, fall }`.

```js
// Snow harder while the user holds a button
const detach = snow.addDriver(() => holding ? { intensity: 1, storm: 0.6 } : {});
detach(); // unplug
```

### 🌦 Real weather — `drivers/snowmind-weather.js`

Snowing outside the visitor's window? Then it's snowing on the page.
Free Open-Meteo API, no key, refreshes every 15 min.

```html
<script src="drivers/snowmind-weather.js"></script>
<script>
  SnowMindWeather.city('Berlin').then(p => SnowMindWeather.attach(snow, p));
</script>
```

### 🎵 Music — `drivers/snowmind-audio.js`

Snowfall dances to any `<audio>`/`<video>` via WebAudio. One driver of many —
delete it and SnowMind is still SnowMind.

```html
<script src="drivers/snowmind-audio.js"></script>
<script>
  SnowMindAudio.attach(snow, document.querySelector('audio'));
</script>
```

## Tuning notes

- **Performance:** cost is O(flakes) plain circles — no images, shadows or
  filters. If a heavy page still complains, lower `maxFlakes` or DPR does the rest.
- **Light backgrounds:** white snow is invisible — set `color: '170,195,235'`.
- **`zIndex`:** default sits above content. Keep it under modals/toasts if you
  don't want snow over popups. Clicks are never blocked (`pointer-events: none`).
- **Seasonal switch:** `if (month === 11 || month === 0) SnowMind.start();`
- **Reduced motion** is respected automatically (48 flakes, dimmed).

## Files

```
snowmind.js              the engine (UMD: <script>, CommonJS, AMD)
snowmind.mjs             ESM wrapper
drivers/snowmind-audio.js     optional music driver
drivers/snowmind-weather.js   optional Open-Meteo weather driver
examples/basic.html      minimal landing example
index.html               interactive demo (GitHub Pages)
```

## License

MIT — use it anywhere, commercially too. Snow for everyone. ❄️

/*!
 * SnowMind weather driver (optional) — real weather outside, same weather on the page.
 * Uses the free Open-Meteo API (no key). Checks every 15 minutes.
 * Usage:
 *   var detach = SnowMindWeather.attach(snow, { lat: 55.75, lon: 37.62 });
 *   // or find a city first:
 *   SnowMindWeather.city('Berlin').then(function (p) { SnowMindWeather.attach(snow, p); });
 * If it is not snowing outside, intensity is left to other drivers.
 */
(function (global) {
  'use strict';

  var SNOW_CODES = { 71: 0.5, 73: 0.8, 75: 1.0, 77: 0.7, 85: 0.6, 86: 0.9 }; // WMO weather codes

  function city(name) {
    return fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=' +
      encodeURIComponent(name))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var p = j && j.results && j.results[0];
        if (!p) throw new Error('SnowMindWeather: city not found');
        return { lat: p.latitude, lon: p.longitude };
      });
  }

  function attach(snow, place, opts) {
    opts = opts || {};
    var stopped = false;
    var current = { intensityDelta: 0, wind: 0, storm: 0 };

    function update() {
      var url = 'https://api.open-meteo.com/v1/forecast?current=snowfall,weather_code,wind_speed_10m,wind_direction_10m' +
        '&latitude=' + place.lat + '&longitude=' + place.lon;
      fetch(url).then(function (r) { return r.json(); }).then(function (j) {
        if (stopped || !j || !j.current) return;
        var c = j.current;
        var snowiness = SNOW_CODES[c.weather_code] || 0;
        if (typeof c.snowfall === 'number' && c.snowfall > 0) {
          snowiness = Math.max(snowiness, Math.min(1, c.snowfall / 2));
        }
        /* meteorological direction (where wind comes FROM) -> screen wind -1..1 */
        var rad = ((c.wind_direction_10m || 0) * Math.PI) / 180;
        var windX = -Math.sin(rad) * Math.min(1, (c.wind_speed_10m || 0) / 40);
        current = {
          intensity: snowiness > 0 ? 0.25 + snowiness * 0.75 : undefined,
          wind: windX * 0.7,
          storm: snowiness > 0.7 ? 0.4 : 0
        };
        if (typeof opts.onUpdate === 'function') opts.onUpdate(c, current);
      }).catch(function () { /* offline: keep previous signal */ });
    }

    var detach = snow.addDriver(function () { return current; });
    update();
    var timer = setInterval(update, 15 * 60 * 1000);

    return function detachWeather() {
      stopped = true;
      clearInterval(timer);
      detach();
    };
  }

  global.SnowMindWeather = { attach: attach, city: city };
})(typeof window !== 'undefined' ? window : globalThis);

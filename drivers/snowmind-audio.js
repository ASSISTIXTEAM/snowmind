/*!
 * SnowMind audio driver (optional) — snowfall dances to any <audio>/<video>.
 * Usage:
 *   var detach = SnowMindAudio.attach(snow, document.querySelector('audio'));
 *   detach(); // stop listening
 * The engine core knows nothing about audio; this is just one driver.
 */
(function (global) {
  'use strict';

  function attach(snow, media) {
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC || !media) throw new Error('SnowMindAudio: AudioContext or media element missing');

    var ctx = new AC();
    var analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    var source = ctx.createMediaElementSource(media);
    source.connect(analyser);
    analyser.connect(ctx.destination);

    var buf = new Uint8Array(analyser.frequencyBinCount);
    var fast = 0.28, slow = 0.28;

    function tier(e) { return e >= 0.72 ? 1 : e >= 0.38 ? 0.55 : 0.15; }

    var detach = snow.addDriver(function () {
      if (media.paused) {
        fast += (0.1 - fast) * 0.04;
        slow += (0.1 - slow) * 0.02;
      } else {
        analyser.getByteTimeDomainData(buf);
        var sum = 0;
        for (var i = 0; i < buf.length; i++) { var v = (buf[i] - 128) / 128; sum += v * v; }
        var raw = Math.min(1, Math.sqrt(sum / buf.length) * 3);
        fast += (raw - fast) * (raw > fast ? 0.35 : 0.08);
        slow += (raw - slow) * (raw > slow ? 0.06 : 0.02);
      }
      var env = Math.min(1, fast * 0.3 + slow * 0.7);
      return {
        intensity: media.paused ? undefined : 0.25 + env * 0.75,
        storm: tier(env) * env,
        fall: 0.8 + env * 0.5
      };
    });

    return function detachAudio() {
      detach();
      try { source.disconnect(); analyser.disconnect(); } catch (e) {}
      if (ctx.state !== 'closed') ctx.close();
    };
  }

  global.SnowMindAudio = { attach: attach };
})(typeof window !== 'undefined' ? window : globalThis);

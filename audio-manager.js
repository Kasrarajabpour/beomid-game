/* CITY DRIVE audio manager — smooth engine response and non-looping two-tone police siren. */
(function () {
  'use strict';
  if (window.CITY_DRIVE_AUDIO) return;

  const clips = {
    engineStart: { file: 'cars/sedan_start_01.ogg', volume: 0.28 },
    engineIdle: { file: 'cars/sedan_idle_01.ogg', volume: 0.20, loop: true },
    horn: { file: 'cars/car_horn_01.ogg', volume: 0.38 },
    tire: { file: 'cars/tire_screech_01.ogg', volume: 0.19 },
    gear: { file: 'cars/gear_shift_01.ogg', volume: 0.13 },
    crash: { file: 'cars/car_crash_01.ogg', volume: 0.30 },
    city: { file: 'ambience/city_traffic_loop_01.ogg', volume: 0.045, loop: true },
    raceStart: { file: 'ui/race_start_01.ogg', volume: 0.16 },
    checkpoint: { file: 'ui/checkpoint_01.ogg', volume: 0.18 }
  };
  const loopNames = ['engineIdle', 'city'];
  const pool = Object.create(null);
  let enabled = false;
  let paused = true;
  let policeActive = false;
  let lastSync = 0;
  let lastTire = 0;
  let wasDrifting = false;
  let lastCrash = 0;
  let lastGearSound = 0;
  let gearLevel = 1;
  let smoothedRpm = 0.86;
  let smoothedEngineVolume = 0.12;
  let sirenContext = null;
  let sirenMaster = null;
  let sirenLowGain = null;
  let sirenHighGain = null;
  let sirenOscillators = [];
  let sirenTimer = null;
  let sirenPhase = 0;

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  function getClip(name) {
    const spec = clips[name];
    if (!spec) return null;
    if (!pool[name]) {
      const audio = new Audio();
      audio.src = `./assets/audio/${spec.file}`;
      audio.preload = 'none';
      audio.loop = Boolean(spec.loop);
      audio.volume = spec.volume;
      audio.playsInline = true;
      pool[name] = audio;
    }
    return pool[name];
  }

  function safePlay(audio) {
    try {
      const result = audio.play();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) { /* Missing/unsupported audio must never interrupt the game. */ }
  }

  function play(name, playbackRate = 1) {
    if (!enabled) return;
    const spec = clips[name];
    const audio = getClip(name);
    if (!audio || !spec || spec.loop) return;
    try {
      audio.loop = false;
      audio.pause();
      audio.currentTime = 0;
      audio.playbackRate = clamp(playbackRate, 0.8, 1.25);
      audio.volume = spec.volume;
      safePlay(audio);
    } catch (_) { /* Best effort only. */ }
  }

  function startLoop(name) {
    if (!enabled || paused) return;
    const spec = clips[name];
    const audio = getClip(name);
    if (!audio || !spec || !spec.loop) return;
    audio.loop = true;
    if (audio.paused) safePlay(audio);
  }

  function stopLoop(name) {
    const audio = pool[name];
    if (!audio || !audio.loop) return;
    audio.pause();
    try { audio.currentTime = 0; } catch (_) { /* no-op */ }
  }

  // A soft alternating two-tone siren avoids restarting the same short sample every few seconds.
  function createSiren() {
    if (sirenContext) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      sirenContext = new AudioCtx();
      sirenMaster = sirenContext.createGain();
      const filter = sirenContext.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 1450;
      sirenMaster.gain.value = 0.0001;
      filter.connect(sirenMaster);
      sirenMaster.connect(sirenContext.destination);

      sirenLowGain = sirenContext.createGain();
      sirenHighGain = sirenContext.createGain();
      sirenLowGain.gain.value = 0.0001;
      sirenHighGain.gain.value = 0.0001;
      const low = sirenContext.createOscillator();
      const high = sirenContext.createOscillator();
      low.type = 'triangle';
      high.type = 'triangle';
      low.frequency.value = 660;
      high.frequency.value = 880;
      low.connect(sirenLowGain).connect(filter);
      high.connect(sirenHighGain).connect(filter);
      low.start();
      high.start();
      sirenOscillators = [low, high];
    } catch (_) {
      sirenContext = null;
    }
  }

  function setSirenTone(highTone) {
    if (!sirenContext || !sirenLowGain || !sirenHighGain) return;
    const now = sirenContext.currentTime;
    const lowTarget = highTone ? 0.0001 : 0.22;
    const highTarget = highTone ? 0.22 : 0.0001;
    sirenLowGain.gain.cancelScheduledValues(now);
    sirenHighGain.gain.cancelScheduledValues(now);
    sirenLowGain.gain.setTargetAtTime(highTone ? 0.0001 : 0.30, now, 0.045);
    sirenHighGain.gain.setTargetAtTime(highTone ? 0.30 : 0.0001, now, 0.045);
  }

  function startSiren() {
    if (!enabled || paused || !policeActive) return;
    createSiren();
    if (!sirenContext) return;
    try { sirenContext.resume(); } catch (_) { /* no-op */ }
    const now = sirenContext.currentTime;
    sirenMaster.gain.cancelScheduledValues(now);
    sirenMaster.gain.setTargetAtTime(0.20, now, 0.12);
    if (sirenTimer) return;
    sirenPhase = 0;
    setSirenTone(false);
    sirenTimer = window.setInterval(() => {
      if (!policeActive || paused) return;
      sirenPhase = 1 - sirenPhase;
      setSirenTone(Boolean(sirenPhase));
    }, 520);
  }

  function stopSiren() {
    if (sirenTimer) {
      window.clearInterval(sirenTimer);
      sirenTimer = null;
    }
    if (!sirenContext || !sirenMaster) return;
    const now = sirenContext.currentTime;
    sirenMaster.gain.cancelScheduledValues(now);
    sirenMaster.gain.setTargetAtTime(0.0001, now, 0.09);
    setSirenTone(false);
  }

  function resumeGame(chaseIsActive = policeActive) {
    if (!enabled) return;
    paused = false;
    policeActive = Boolean(chaseIsActive);
    startLoop('city');
    startLoop('engineIdle');
    if (policeActive) startSiren();
    else stopSiren();
  }

  function pauseGame() {
    paused = true;
    loopNames.forEach(stopLoop);
    stopSiren();
  }

  function startGame() {
    enabled = true;
    paused = false;
    policeActive = false;
    createSiren();
    if (sirenContext) { try { sirenContext.resume(); } catch (_) { /* no-op */ } }
    play('raceStart');
    const starter = getClip('engineStart');
    if (starter) {
      starter.onended = () => { if (!paused) startLoop('engineIdle'); };
      play('engineStart');
      // Fallback for browsers that reject or fail to dispatch ended after an autoplay interruption.
      window.setTimeout(() => { if (!paused) startLoop('engineIdle'); }, 1550);
    } else {
      startLoop('engineIdle');
    }
    startLoop('city');
  }

  function setPoliceActive(active) {
    policeActive = Boolean(active);
    if (policeActive) startSiren();
    else stopSiren();
  }

  function horn() { play('horn'); }

  function crash() {
    const now = performance.now();
    if (now - lastCrash < 850) return;
    lastCrash = now;
    play('crash');
  }

  function repair() { play('checkpoint'); }

  function updateDriving(speedRatio, throttle, handbrake, speedKmh) {
    if (!enabled || paused) return;
    const now = performance.now();
    if (now - lastSync < 100) return;
    const dt = lastSync ? clamp((now - lastSync) / 1000, 0.05, 0.35) : 0.1;
    lastSync = now;

    const speed = clamp(speedRatio, 0, 1);
    const gas = clamp(throttle, 0, 1);
    const targetRpm = clamp(0.82 + speed * 0.60 + gas * 0.48, 0.82, 1.78);
    const targetVolume = clamp(0.105 + gas * 0.105 + speed * 0.035, 0.09, 0.245);
    const smoothing = 1 - Math.exp(-dt * (gas > 0.08 ? 2.8 : 1.35));
    smoothedRpm += (targetRpm - smoothedRpm) * smoothing;
    smoothedEngineVolume += (targetVolume - smoothedEngineVolume) * smoothing;

    const engine = pool.engineIdle;
    if (engine && !engine.paused) {
      engine.playbackRate = smoothedRpm;
      engine.volume = smoothedEngineVolume;
    }

    // Play one short tyre-squeal cue when a real drift begins, not on a timer.
    const driftingNow = Boolean(handbrake) && speedKmh > 30;
    if (driftingNow && !wasDrifting && now - lastTire > 700) {
      lastTire = now;
      play('tire', 0.94 + Math.min(speedKmh / 520, 0.18));
    }
    wasDrifting = driftingNow;

    const nextGear = 1 + [42, 88, 138, 188, 238].filter((limit) => speedKmh >= limit).length;
    if (nextGear > gearLevel && speedKmh > 32 && now - lastGearSound > 900) {
      lastGearSound = now;
      play('gear', 0.96 + speed * 0.12);
    }
    gearLevel = nextGear;
    if (speedKmh < 8) gearLevel = 1;
  }

  window.CITY_DRIVE_AUDIO = {
    startGame,
    resumeGame,
    pauseGame,
    setPoliceActive,
    horn,
    crash,
    repair,
    play,
    updateDriving
  };
})();

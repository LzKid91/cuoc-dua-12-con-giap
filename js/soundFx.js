const STORAGE_KEY = 'zodiac_sfx_muted';

let audioCtx = null;
let muted = localStorage.getItem(STORAGE_KEY) === 'true';

function getAudioContext() {
  if (muted) return null;
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function playTone({ freq = 440, endFreq = null, duration = 0.12, type = 'sine', gain = 0.08, delay = 0 }) {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);
    }
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  } catch {
    // Ignore autoplay or audio context errors safely.
  }
}

export function isSfxMuted() {
  return muted;
}

export function toggleSfxMuted() {
  muted = !muted;
  localStorage.setItem(STORAGE_KEY, String(muted));
  if (!muted) playCardPlay();
  return muted;
}

export function playDiceRoll() {
  const pitches = [260, 340, 290, 420, 360];
  pitches.forEach((f, idx) => {
    playTone({ freq: f, endFreq: f * 0.72, duration: 0.045, type: 'triangle', gain: 0.09, delay: idx * 0.045 });
  });
}

export function playClockTick() {
  playTone({ freq: 880, endFreq: 874, duration: 0.24, type: 'sine', gain: 0.06 });
  playTone({ freq: 1320, duration: 0.14, type: 'sine', gain: 0.03, delay: 0.01 });
}

export function playMoveStep() {
  playTone({ freq: 220, endFreq: 140, duration: 0.06, type: 'triangle', gain: 0.08 });
}

export function playCardPlay() {
  playTone({ freq: 523.25, duration: 0.09, type: 'sine', gain: 0.06, delay: 0 });
  playTone({ freq: 659.25, duration: 0.12, type: 'sine', gain: 0.06, delay: 0.05 });
}

export function playSkillTrigger() {
  // Ngũ cung Á Đông: C5 - D5 - E5 - G5 - A5
  const notes = [523.25, 587.33, 659.25, 783.99, 880.0];
  notes.forEach((f, idx) => {
    playTone({ freq: f, duration: 0.18, type: 'sine', gain: 0.065, delay: idx * 0.055 });
  });
}

export function playCombatStart() {
  playTone({ freq: 135, endFreq: 52, duration: 0.25, type: 'triangle', gain: 0.16, delay: 0 });
  playTone({ freq: 310, endFreq: 210, duration: 0.18, type: 'sawtooth', gain: 0.045, delay: 0.05 });
}

export function playCallOut() {
  playTone({ freq: 932.33, duration: 0.12, type: 'sine', gain: 0.08, delay: 0 });
  playTone({ freq: 1174.66, duration: 0.22, type: 'sine', gain: 0.09, delay: 0.11 });
}

export function playVictory() {
  const chord = [523.25, 659.25, 783.99, 1046.5];
  chord.forEach((f, idx) => {
    playTone({ freq: f, duration: 0.45, type: 'triangle', gain: 0.075, delay: idx * 0.085 });
  });
  playTone({ freq: 1318.51, duration: 0.55, type: 'sine', gain: 0.06, delay: 0.36 });
}

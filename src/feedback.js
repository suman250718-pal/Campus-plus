/**
 * Tactile haptic & soft Web Audio feedback utility.
 * Uses synthesized low-volume tones (zero external audio files) and navigator.vibrate
 * when supported, with a persistent mute toggle for sound.
 */

export const SOUND_STORAGE_KEY = 'campus_pulse_sound_v1';

let audioCtx = null;

export function isSoundEnabled() {
  try {
    const val = localStorage.getItem(SOUND_STORAGE_KEY);
    return val !== 'off';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore
  }
}

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(ctx, freq, startOffset, duration, gainPeak = 0.045, type = 'sine') {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/**
 * Trigger device vibration (where supported) and soft Web Audio sound.
 * @param {'tap'|'complete'|'uncomplete'|'milestone'|'toggle'|'delete'} kind
 */
export function triggerFeedback(kind = 'tap') {
  // 1. Haptic vibration (safe no-op on browsers without vibrate)
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      switch (kind) {
        case 'complete':
          navigator.vibrate([12, 22, 16]);
          break;
        case 'milestone':
          navigator.vibrate([16, 28, 16, 28, 22]);
          break;
        case 'delete':
          navigator.vibrate([14]);
          break;
        default:
          navigator.vibrate(8);
          break;
      }
    } catch {
      // ignore
    }
  }

  // 2. Soft Web Audio feedback (only if sound enabled)
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    switch (kind) {
      case 'complete':
        // Warm, soft two-note chime (E5 -> A5)
        playTone(ctx, 659.25, 0, 0.14, 0.045, 'sine');
        playTone(ctx, 880.0, 0.065, 0.22, 0.05, 'triangle');
        break;
      case 'milestone':
        // Gentle three-note celebration arpeggio (C5 -> E5 -> G5)
        playTone(ctx, 523.25, 0, 0.15, 0.045, 'sine');
        playTone(ctx, 659.25, 0.075, 0.18, 0.045, 'sine');
        playTone(ctx, 783.99, 0.15, 0.30, 0.055, 'triangle');
        break;
      case 'uncomplete':
        // Soft descending pop
        playTone(ctx, 523.25, 0, 0.09, 0.032, 'sine');
        playTone(ctx, 392.0, 0.05, 0.12, 0.028, 'sine');
        break;
      case 'toggle':
        // Crisp light bubble click
        playTone(ctx, 540, 0, 0.055, 0.028, 'sine');
        break;
      case 'delete':
        // Muted low thud
        playTone(ctx, 220, 0, 0.08, 0.03, 'sine');
        break;
      case 'tap':
      default:
        // Subtle tactile marimba tap
        playTone(ctx, 440, 0, 0.042, 0.022, 'sine');
        break;
    }
  } catch {
    // Never surface audio context errors to user
  }
}

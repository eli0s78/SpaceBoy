const PENTA = [130.81, 146.83, 164.81, 196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 784, 880];
const pick = a => a[Math.floor(Math.random() * a.length)];
function nf(n) {
  const s = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const m = n.match(/^([A-G])(#?)(\d)$/);
  if (!m) return 440;
  let semi = s[m[1]]; if (m[2] === '#') semi++;
  return 440 * Math.pow(2, (semi - 9) / 12 + (parseInt(m[3]) - 4));
}
const SEQUENCES = [
  [["C4", "E4", "G4", "C5", "E5", "G5"], ["G#3", "B3", "E4", "G#4", "B4", "E5"], ["D#3", "G#3", "C4", "D#4", "G#4", "C5"], ["C4", "E4", "G4", "C5", "E5", "G5"]],
  [["D3", "F3", "A3", "D4", "F4", "A4"], ["D3", "F3", "A#3", "D4", "F4", "A#4"], ["F#3", "A#3", "C#4", "F#4", "A#4", "C#5"], ["D4", "F#4", "A4", "D5", "F#5", "A5"]],
  [["F3", "A3", "C4", "E4", "A4", "C5"], ["F3", "G#3", "C4", "C#5", "F5", "G#5"], ["E3", "G#3", "A3", "C#4", "E4", "G#4"], ["F3", "A3", "C4", "E4", "A4", "C5"]],
  [["C3", "F3", "G3", "C4", "F4", "G4"], ["D#3", "G3", "A#3", "D#4", "G4", "A#4"], ["F#3", "A#3", "C#4", "F#4", "A#4", "C#5"], ["A3", "C#4", "E4", "A4", "C#5", "E5"], ["C4", "E4", "G4", "C5", "E5", "G5"]],
  [["C3", "G3", "C4", "G4", "C5", "G5"], ["C#3", "G#3", "C#4", "G#4", "C#5"], ["D3", "A3", "D4", "A4", "D5", "A5"], ["D#3", "A#3", "D#4", "A#4", "D#5"], ["E3", "B3", "E4", "B4", "E5", "B5"], ["F3", "C4", "F4", "C5", "F5"]],
  [["A#3", "D4", "F4", "A#4", "D5", "F5"], ["F#3", "A3", "D4", "F#4", "A4", "D5"], ["C#3", "F#3", "A#3", "C#4", "F#4", "A#4"], ["A#3", "D4", "F4", "A#4", "D5", "F5"]],
  [["A3", "C4", "E4", "G4", "B4", "E5"], ["C3", "F3", "A3", "E4", "A4", "C5"], ["D3", "F3", "A3", "C4", "E4", "A4"], ["E3", "G#3", "B3", "E4", "G#4", "B4"]],
  [["C3", "F3", "A#3", "C4", "F4", "A#4"], ["D#3", "G#3", "C#4", "D#4", "G#4", "C#5"], ["F#3", "B3", "E4", "F#4", "B4", "E5"], ["A3", "D4", "G4", "A4", "D5", "G5"]]
].map(seq => seq.map(chord => chord.map(nf)));

export function createAudio() {
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const master = ac.createGain(); master.gain.value = 0.3; master.connect(ac.destination);
  const cv = ac.createConvolver(), wet = ac.createGain(), dry = ac.createGain();
  wet.gain.value = 0.2; dry.gain.value = 0.8;
  const len = ac.sampleRate * 1.5, imp = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = imp.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5); }
  cv.buffer = imp; cv.connect(wet); wet.connect(master); dry.connect(master);

  // -- Ping-Pong Delay Setup --
  // L -> R -> L -> R
  // Using 3/16th notes or dotted 8th for spacey feel?
  // User asked for "tempo based". Let's use 3/16th notes (dotted 8th) for that classic ping-pong.
  const delayL = ac.createDelay();
  const delayR = ac.createDelay();

  const feedback = ac.createGain(); feedback.gain.value = 0.25; // Reduced from 0.4 to 0.25

  const panL = ac.createStereoPanner(); panL.pan.value = -0.7; // Left
  const panR = ac.createStereoPanner(); panR.pan.value = 0.7;  // Right

  const delayWet = ac.createGain(); delayWet.gain.value = 0.35; // Wet mix

  // Input to delay comes from SPECIFIC sources now, not global Dry
  const delayInput = ac.createGain();
  delayInput.connect(delayL);

  // Left Channel Path
  delayL.connect(panL); panL.connect(delayWet); // Output
  delayL.connect(feedback); // Cross-feedback start

  // Right Channel Path
  feedback.connect(delayR);
  delayR.connect(panR); panR.connect(delayWet); // Output

  // Feedback Loop: R -> Feedback -> L
  delayR.connect(feedback);
  feedback.connect(delayL);

  delayWet.connect(master);
  // Shared noise buffer for percussion transients
  const noiseLen = ac.sampleRate * 0.15;
  const noiseBuf = ac.createBuffer(1, noiseLen, ac.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) nd[i] = Math.random() * 2 - 1;
  function note(freq, dur, vol) {
    const t = ac.currentTime, o = ac.createOscillator(), e = ac.createGain();
    o.type = "sine"; o.frequency.value = freq; e.gain.setValueAtTime(0, t);
    e.gain.linearRampToValueAtTime(vol, t + 0.01); e.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(e); e.connect(dry); e.connect(cv);
    e.connect(delayInput); // Send to delay
    o.start(t); o.stop(t + dur + 0.05);
  }
  let seqIdx = 0, chordIdx = 0;
  // Tempo / quantization state
  let bpm = 75, nextEighth = 0, hhScheduled = false, hhCount = 0, lastPercTime = 0, lastHatTime = 0;
  function hihat(time) {
    const ns = ac.createBufferSource(), e = ac.createGain(), hp = ac.createBiquadFilter();
    ns.buffer = noiseBuf; hp.type = "highpass"; hp.frequency.value = 7000;
    e.gain.setValueAtTime(0.08, time); e.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
    ns.connect(hp); hp.connect(e); e.connect(dry); ns.start(time); ns.stop(time + 0.06);
  }
  function qTime() { return Math.max(ac.currentTime, nextEighth); }
  function qTime16() {
    const mid = nextEighth - 15 / bpm;
    return ac.currentTime < mid ? mid : Math.max(ac.currentTime, nextEighth);
  }
  return {
    key() { note(pick(PENTA), 0.25, 0.25); },
    celeb() {
      const chord = SEQUENCES[seqIdx][chordIdx], now = ac.currentTime;
      chord.forEach((f, i) => {
        const t = now + i * 0.05, o = ac.createOscillator(), e = ac.createGain();
        o.type = i < 3 ? "triangle" : "sine"; o.frequency.value = f; e.gain.setValueAtTime(0, t);
        e.gain.linearRampToValueAtTime(0.18, t + 0.015); e.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        o.connect(e); e.connect(dry); e.connect(cv);
        e.connect(delayInput); // Send to delay
        o.start(t); o.stop(t + 0.6);
      });
      chordIdx++; if (chordIdx >= SEQUENCES[seqIdx].length) { chordIdx = 0; seqIdx = (seqIdx + 1) % SEQUENCES.length; }

    },
    setBPM(b) {
      bpm = b;
      // Update delay time: 3/16th note (dotted 8th) = 0.75 beats
      // 1 beat = 60/bpm seconds
      const beatTime = 60 / bpm;
      const delayT = beatTime * 0.75;
      // Ramp to new delay time to avoid pitch glitches? Or just set?
      // Just set is fine for gradual changes, but ramp is safer.
      const t = ac.currentTime;
      delayL.delayTime.setTargetAtTime(delayT, t, 0.1);
      delayR.delayTime.setTargetAtTime(delayT, t, 0.1);
    },
    tick(metronome) {
      const now = ac.currentTime, dur = 30 / bpm;
      if (nextEighth === 0) nextEighth = now + dur;
      while (nextEighth <= now) { nextEighth += dur; hhScheduled = false; hhCount++; }
      if (metronome && !hhScheduled && hhCount % 2 === 0) { hihat(nextEighth); hhScheduled = true; }
    },
    boom() {
      const t = qTime(); if (t === lastPercTime) return; lastPercTime = t;
      // Kick oscillator: 150→40 Hz pitch drop
      const o = ac.createOscillator(), e = ac.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(150, t);
      o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      e.gain.setValueAtTime(0.3, t); e.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(e); e.connect(dry); e.connect(cv); o.start(t); o.stop(t + 0.35);
      // Noise transient through lowpass for attack click - bypassed delay
      const ns = ac.createBufferSource(), ne = ac.createGain(), lp = ac.createBiquadFilter();
      ns.buffer = noiseBuf; lp.type = "lowpass"; lp.frequency.value = 200;
      ne.gain.setValueAtTime(0.25, t); ne.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      ns.connect(lp); lp.connect(ne); ne.connect(dry); ne.connect(cv); ns.start(t); ns.stop(t + 0.1);

    },
    pop() {
      const t = qTime(); if (t === lastPercTime) return; lastPercTime = t;
      // Short tonal click
      const o = ac.createOscillator(), e = ac.createGain();
      o.type = "sine"; o.frequency.value = 800 + Math.random() * 400;
      e.gain.setValueAtTime(0.18, t); e.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      o.connect(e); e.connect(dry); e.connect(cv); o.start(t); o.stop(t + 0.1);
      // Noise snap through bandpass - bypassed delay
      const ns = ac.createBufferSource(), ne = ac.createGain(), bp = ac.createBiquadFilter();
      ns.buffer = noiseBuf; bp.type = "bandpass"; bp.frequency.value = 2000 + Math.random() * 2000; bp.Q.value = 2;
      ne.gain.setValueAtTime(0.14, t); ne.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      ns.connect(bp); bp.connect(ne); ne.connect(dry); ne.connect(cv); ns.start(t); ns.stop(t + 0.08);

    },
    hat() {
      const t = qTime16(); if (t === lastHatTime) return; lastHatTime = t;
      const ns = ac.createBufferSource(), e = ac.createGain(), hp = ac.createBiquadFilter();
      ns.buffer = noiseBuf; hp.type = "highpass"; hp.frequency.value = 6000 + Math.random() * 2000;
      e.gain.setValueAtTime(0.1, t); e.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      ns.connect(hp); hp.connect(e); e.connect(dry); e.connect(cv); ns.start(t); ns.stop(t + 0.05);

    },
    number(val, isNumpad) {
      // 4 octaves of C Major pentatonic: C2..C6
      // Pentatonic: C, D, E, G, A
      // 5 notes/octave * 4 = 20 notes
      // We need to map 0-9 to this range.
      // Logic:
      // Numpad: 0 is low (C2), 9 is high.
      // Main: 1..9 are low to high, 0 is highest (C6).

      const scale = [
        65.41, 73.42, 82.41, 98.00, 110.00, // C2
        130.81, 146.83, 164.81, 196.00, 220.00, // C3
        261.63, 293.66, 329.63, 392.00, 440.00, // C4
        523.25, 587.33, 659.25, 784.00, 880.00, // C5
        1046.50                                  // C6
      ];

      let noteIdx;
      if (isNumpad) {
        // Map 0..9 to 0..18 (approx 2 notes per step)
        noteIdx = val * 2;
      } else {
        // Main keyboard
        if (val === 0) noteIdx = 20; // Maximum C6
        else noteIdx = 2 + (val - 1) * 2; // 1->2, 9->18
      }

      // Add random variation: +/- 2 pentatonic steps to create melody
      // This keeps the general pitch height relevance but adds melodic movement
      const variation = Math.floor(Math.random() * 5) - 2; // -2, -1, 0, 1, 2
      noteIdx += variation;

      // Safety clamp
      noteIdx = Math.max(0, Math.min(scale.length - 1, noteIdx));
      const freq = scale[noteIdx];

      const t = ac.currentTime, o = ac.createOscillator(), e = ac.createGain(), lp = ac.createBiquadFilter();
      o.type = "sawtooth";
      o.frequency.value = freq;
      // Filter cutoff follows pitch to keep timbre consistent
      lp.type = "lowpass"; lp.frequency.value = freq * 4;
      e.gain.setValueAtTime(0, t);
      e.gain.linearRampToValueAtTime(0.2, t + 0.02);
      e.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(lp); lp.connect(e); e.connect(dry); e.connect(cv);
      e.connect(delayInput); // Send to delay
      o.start(t); o.stop(t + 0.35);

    },
    resume() { if (ac.state === "suspended") ac.resume(); },
    // Exposed for music engine
    ac, dry, cv, delayInput,
  };
}

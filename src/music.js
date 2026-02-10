// SpaceBoy Generative Music Engine
// 4-layer synthwave: Pad → Bass → Arp → Lead (activated by speed)
// All C major pentatonic to harmonize with existing SFX

// ── Frequency tables (C major pentatonic) ──────────────────────────
const F = {
  C2: 65.41, D2: 73.42, E2: 82.41, G2: 98.00, A2: 110.00,
  C3: 130.81, D3: 146.83, E3: 164.81, G3: 196.00, A3: 220.00,
  C4: 261.63, D4: 293.66, E4: 329.63, G4: 392.00, A4: 440.00,
  C5: 523.25, D5: 587.33, E5: 659.25, G5: 784.00, A5: 880.00,
};

// ── Chord progressions (cycle every 16 bars) ──────────────────────
const PROGRESSIONS = [
  // A: Warm, home
  [
    { bass: F.C2, pad: [F.C3, F.E3, F.G3] },
    { bass: F.A2, pad: [F.A2, F.C3, F.E3] },
    { bass: F.G2, pad: [F.G2, F.D3, F.G3] },
    { bass: F.D2, pad: [F.D3, F.G3, F.A3] },
  ],
  // B: Darker
  [
    { bass: F.A2, pad: [F.A2, F.E3, F.A3] },
    { bass: F.E2, pad: [F.E3, F.G3, F.D3] },
    { bass: F.C2, pad: [F.C3, F.G3, F.C4] },
    { bass: F.G2, pad: [F.G2, F.D3, F.A3] },
  ],
  // C: Uplifting
  [
    { bass: F.G2, pad: [F.G2, F.D3, F.G3] },
    { bass: F.C2, pad: [F.C3, F.E3, F.G3] },
    { bass: F.D2, pad: [F.D3, F.A3, F.D4] },
    { bass: F.A2, pad: [F.A2, F.E3, F.A3] },
  ],
];

// ── Bass patterns (eighth-note grid, 1 bar = 8 slots) ─────────────
const BASS_SPARSE = [1, 0, 0, 1, 1, 0, 1, 0];
const BASS_DENSE =  [1, 0, 1, 1, 1, 0, 1, 1];

// ── Drum patterns (eighth-note grid, K=kick S=snare H=hat O=open-hat) ──
// Each tier adds more elements. Values: 0=rest, encoded per instrument.
//                                pos:  0  1  2  3  4  5  6  7
const DRUM_KICK_BASIC =               [1, 0, 0, 0, 1, 0, 0, 0]; // four-on-floor (halves)
const DRUM_KICK_DRIVING =             [1, 0, 0, 1, 1, 0, 0, 0]; // syncopated
const DRUM_KICK_INTENSE =             [1, 0, 1, 0, 1, 0, 1, 0]; // four-on-floor (quarters)
const DRUM_SNARE_BASIC =              [0, 0, 0, 0, 1, 0, 0, 0]; // snare on beat 3
const DRUM_SNARE_BACKBEAT =           [0, 0, 0, 0, 1, 0, 0, 1]; // beats 3 & 4+
const DRUM_HAT_EIGHTHS =              [1, 1, 1, 1, 1, 1, 1, 1]; // every eighth
const DRUM_HAT_OFFBEAT =              [0, 1, 0, 1, 0, 1, 0, 1]; // offbeats only

// ── Arp direction patterns (index into 5-note pentatonic scale) ────
const ARP_PATTERNS = [
  [0, 1, 2, 3, 4, 3, 2, 1],  // up-down
  [0, 2, 1, 3, 2, 4, 3, 2],  // zigzag
  [4, 3, 2, 1, 0, 1, 2, 3],  // down-up
  [0, 4, 1, 3, 2, 4, 0, 3],  // scattered
];

// ── Pentatonic arp note pools per chord root ───────────────────────
function getArpNotes(chord) {
  // Find which pentatonic degree the bass is closest to, build 5-note arp in octave 4-5
  const root = chord.bass;
  if (root <= F.C2 + 5) return [F.C4, F.D4, F.E4, F.G4, F.A4];
  if (root <= F.D2 + 5) return [F.D4, F.E4, F.G4, F.A4, F.C5];
  if (root <= F.E2 + 5) return [F.E4, F.G4, F.A4, F.C5, F.D5];
  if (root <= F.G2 + 5) return [F.G4, F.A4, F.C5, F.D5, F.E5];
  return [F.A4, F.C5, F.D5, F.E5, F.G5]; // A root
}

// ── Lead note pool (octave 4-5 pentatonic) ─────────────────────────
const LEAD_NOTES = [F.C4, F.D4, F.E4, F.G4, F.A4, F.C5, F.D5, F.E5, F.G5, F.A5];

function generateLeadPhrase() {
  // 16 eighth-note slots (2 bars), place 4-6 sparse notes
  const phrase = new Array(16).fill(null);
  const count = 4 + Math.floor(Math.random() * 3);
  const preferred = [0, 2, 4, 8, 10, 12]; // downbeats & anticipations
  const positions = [];
  const available = [...preferred];

  for (let i = 0; i < count && available.length > 0; i++) {
    const idx = Math.floor(Math.random() * available.length);
    positions.push(available.splice(idx, 1)[0]);
  }

  let noteIdx = Math.floor(Math.random() * LEAD_NOTES.length);
  positions.sort((a, b) => a - b);
  for (const pos of positions) {
    phrase[pos] = LEAD_NOTES[noteIdx];
    const step = Math.random() < 0.7
      ? (Math.random() < 0.5 ? 1 : -1)
      : (Math.random() < 0.5 ? 2 : -2);
    noteIdx = Math.max(0, Math.min(LEAD_NOTES.length - 1, noteIdx + step));
  }
  return phrase;
}

// ── Volume helper ──────────────────────────────────────────────────
function layerVol(speed, threshold, maxVol) {
  if (speed < threshold) return 0;
  return Math.min(maxVol, maxVol * (speed - threshold) / 20);
}

// ═══════════════════════════════════════════════════════════════════
// Main factory
// ═══════════════════════════════════════════════════════════════════
export function createMusic({ ac, dry, cv, delayInput }) {
  let running = false;
  let step = 0;              // monotonic eighth-note counter
  let nextTime = 0;          // AudioContext time of next scheduled eighth
  let progIdx = 0;           // current progression (0-2)
  let chordIdx = 0;          // current chord within progression (0-3)
  let arpPatIdx = 0;         // current arp direction pattern
  let leadPhrase = null;
  let celebUntilStep = 0;    // arp doubles until this step
  let padBoostUntilStep = 0; // pad octave lift until this step
  let padGlide = false;      // slow glide only during celebration

  // ── Layer gain nodes ───────────────────────────────────────────
  const padGain = ac.createGain(); padGain.gain.value = 0;
  padGain.connect(dry); padGain.connect(cv);

  const bassGain = ac.createGain(); bassGain.gain.value = 0;
  bassGain.connect(dry); bassGain.connect(cv);

  const arpGain = ac.createGain(); arpGain.gain.value = 0;
  arpGain.connect(dry); arpGain.connect(cv); arpGain.connect(delayInput);

  const leadGain = ac.createGain(); leadGain.gain.value = 0;
  leadGain.connect(dry); leadGain.connect(cv); leadGain.connect(delayInput);

  const drumGain = ac.createGain(); drumGain.gain.value = 0;
  drumGain.connect(dry); drumGain.connect(cv);

  // ── Shared noise buffer for snare/hat ────────────────────────────
  const noiseLen = ac.sampleRate * 0.15;
  const noiseBuf = ac.createBuffer(1, noiseLen, ac.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) nd[i] = Math.random() * 2 - 1;

  // ── PAD: 3 persistent detuned triangle voices ──────────────────
  const padVoices = [0, 1, 2].map(() => {
    const osc1 = ac.createOscillator(); osc1.type = 'triangle';
    const osc2 = ac.createOscillator(); osc2.type = 'triangle';
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 800;
    osc1.connect(filter); osc2.connect(filter);
    filter.connect(padGain);
    osc1.start(); osc2.start();
    return { osc1, osc2, filter };
  });

  function updatePad(chord, time) {
    const boost = step < padBoostUntilStep;
    const tc = padGlide ? 0.4 : 0.01; // slow glide only on celebration, instant otherwise
    padVoices.forEach((v, i) => {
      const freq = chord.pad[i] * (boost ? 2 : 1); // octave lift on celeb
      v.osc1.frequency.setTargetAtTime(freq, time, tc);
      v.osc2.frequency.setTargetAtTime(freq * 1.002, time, tc); // 3-cent detune
    });
  }

  // ── BASS: one-shot square wave ─────────────────────────────────
  function playBass(freq, time, vol) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    const lp = ac.createBiquadFilter();
    o.type = 'square'; o.frequency.value = freq;
    lp.type = 'lowpass'; lp.frequency.value = 400;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(vol, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.2);
    o.connect(lp); lp.connect(g); g.connect(bassGain);
    o.start(time); o.stop(time + 0.25);
  }

  // ── ARP: one-shot sawtooth with resonant filter ────────────────
  function playArp(freq, time, cutoff, ghost) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    const lp = ac.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = freq;
    lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 5;
    const vol = ghost ? 0.03 : 0.08;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(vol, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
    o.connect(lp); lp.connect(g); g.connect(arpGain);
    o.start(time); o.stop(time + 0.15);
  }

  // ── KICK: pitch-dropping sine ─────────────────────────────────
  function playKick(time) {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(150, time);
    o.frequency.exponentialRampToValueAtTime(40, time + 0.12);
    g.gain.setValueAtTime(0.18, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.25);
    o.connect(g); g.connect(drumGain);
    o.start(time); o.stop(time + 0.3);
  }

  // ── SNARE: noise burst through bandpass ──────────────────────
  function playSnare(time) {
    const ns = ac.createBufferSource();
    const g = ac.createGain();
    const bp = ac.createBiquadFilter();
    ns.buffer = noiseBuf;
    bp.type = 'bandpass'; bp.frequency.value = 3000; bp.Q.value = 1;
    g.gain.setValueAtTime(0.14, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.12);
    ns.connect(bp); bp.connect(g); g.connect(drumGain);
    ns.start(time); ns.stop(time + 0.15);
    // Tonal body
    const o = ac.createOscillator();
    const og = ac.createGain();
    o.type = 'triangle'; o.frequency.value = 200;
    og.gain.setValueAtTime(0.06, time);
    og.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
    o.connect(og); og.connect(drumGain);
    o.start(time); o.stop(time + 0.1);
  }

  // ── HI-HAT: noise through highpass ──────────────────────────
  function playDrumHat(time, open) {
    const ns = ac.createBufferSource();
    const g = ac.createGain();
    const hp = ac.createBiquadFilter();
    ns.buffer = noiseBuf;
    hp.type = 'highpass'; hp.frequency.value = 7000 + Math.random() * 2000;
    const dur = open ? 0.12 : 0.04;
    g.gain.setValueAtTime(open ? 0.08 : 0.06, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    ns.connect(hp); hp.connect(g); g.connect(drumGain);
    ns.start(time); ns.stop(time + dur + 0.01);
  }

  // ── LEAD: square + sine octave above (chiptune pulse) ──────────
  function playLead(freq, time) {
    const o1 = ac.createOscillator();
    const o2 = ac.createOscillator();
    const g = ac.createGain();
    const lp = ac.createBiquadFilter();
    o1.type = 'square'; o1.frequency.value = freq;
    o2.type = 'sine'; o2.frequency.value = freq * 2; // octave above
    lp.type = 'lowpass'; lp.frequency.value = 3000;
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(0.08, time + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.2);
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(leadGain);
    o1.start(time); o1.stop(time + 0.25);
    o2.start(time); o2.stop(time + 0.25);
  }

  // ── Scheduler core ─────────────────────────────────────────────
  function scheduleEighth(s, time, eighthDur, speed) {
    const barPos = s % 8;       // position within bar (0-7)
    const phrasePos = s % 16;   // position within 2-bar phrase
    const sectionPos = s % 32;  // position within 4-bar section

    // Chord change every bar
    if (barPos === 0) {
      chordIdx = Math.floor(sectionPos / 8) % 4;
      updatePad(PROGRESSIONS[progIdx][chordIdx], time);

      // New progression every 4 sections (128 steps = 16 bars)
      if (sectionPos === 0 && s > 0 && s % 128 === 0) {
        progIdx = (progIdx + 1) % PROGRESSIONS.length;
      }
    }

    const chord = PROGRESSIONS[progIdx][chordIdx];

    // ── BASS ───────────────────────────────────────────────────
    if (speed >= 25) {
      const pattern = speed < 60 ? BASS_SPARSE : BASS_DENSE;
      if (pattern[barPos]) {
        playBass(chord.bass, time, 0.12);
      }
    }

    // ── ARP ────────────────────────────────────────────────────
    if (speed >= 45) {
      const arpNotes = getArpNotes(chord);
      const patternIdx = ARP_PATTERNS[arpPatIdx % ARP_PATTERNS.length][barPos];
      const cutoff = 800 + (speed - 45) * 40;
      const isCeleb = s < celebUntilStep;

      playArp(arpNotes[patternIdx], time, cutoff, false);

      // During celebration or high speed: sixteenth ghost notes
      if (isCeleb || (speed > 75 && Math.random() < 0.3)) {
        const ghostIdx = ARP_PATTERNS[arpPatIdx % ARP_PATTERNS.length][(barPos + 1) % 8];
        playArp(arpNotes[ghostIdx], time + eighthDur / 2, cutoff * 0.7, true);
      }

      if (barPos === 0) arpPatIdx++;
    }

    // ── DRUMS ──────────────────────────────────────────────────
    if (speed >= 30) {
      // Tier 1 (30+): kick only (basic pattern)
      // Tier 2 (45+): kick + offbeat hats
      // Tier 3 (55+): kick driving + snare basic + eighth hats
      // Tier 4 (75+): kick intense + snare backbeat + eighth hats + open hat accents
      const kickPat = speed >= 75 ? DRUM_KICK_INTENSE : speed >= 55 ? DRUM_KICK_DRIVING : DRUM_KICK_BASIC;
      const snarePat = speed >= 75 ? DRUM_SNARE_BACKBEAT : speed >= 55 ? DRUM_SNARE_BASIC : null;
      const hatPat = speed >= 55 ? DRUM_HAT_EIGHTHS : speed >= 45 ? DRUM_HAT_OFFBEAT : null;

      if (kickPat[barPos]) playKick(time);
      if (snarePat && snarePat[barPos]) playSnare(time);
      if (hatPat && hatPat[barPos]) {
        const openHat = speed >= 75 && (barPos === 2 || barPos === 6);
        playDrumHat(time, openHat);
      }
    }

    // ── LEAD ───────────────────────────────────────────────────
    if (speed >= 70) {
      if (phrasePos === 0) leadPhrase = generateLeadPhrase();
      if (leadPhrase && leadPhrase[phrasePos]) {
        playLead(leadPhrase[phrasePos], time);
      }
    }
  }

  // ── Public API ─────────────────────────────────────────────────
  function start() {
    running = true;
    nextTime = ac.currentTime + 0.1;
    step = 0;
    progIdx = 0;
    chordIdx = 0;
    arpPatIdx = 0;
    // Initialize pad with first chord
    updatePad(PROGRESSIONS[0][0], ac.currentTime + 0.1);
  }

  function tick(currentSpeed, gameBPM) {
    if (!running) return;

    const now = ac.currentTime;
    const eighthDur = 30 / gameBPM;

    // Smooth layer volumes — pad is direct (oscillators → padGain), others are faders (0-1)
    padGain.gain.setTargetAtTime(0.04, now, 0.3);
    bassGain.gain.setTargetAtTime(layerVol(currentSpeed, 25, 1.0), now, 0.3);
    arpGain.gain.setTargetAtTime(layerVol(currentSpeed, 45, 1.0), now, 0.3);
    leadGain.gain.setTargetAtTime(layerVol(currentSpeed, 70, 1.0), now, 0.3);
    drumGain.gain.setTargetAtTime(layerVol(currentSpeed, 30, 1.0), now, 0.3);

    // Pad filter opens at high speed
    const padCutoff = 800 + Math.max(0, (currentSpeed - 60)) * 15;
    padVoices.forEach(v => v.filter.frequency.setTargetAtTime(padCutoff, now, 0.5));

    // Schedule look-ahead (100ms into the future)
    while (nextTime <= now + 0.1) {
      scheduleEighth(step, nextTime, eighthDur, currentSpeed);
      step++;
      nextTime += eighthDur;
    }
  }

  function onCeleb() {
    celebUntilStep = step + 32;    // arp doubles for 4 bars
    padBoostUntilStep = step + 16; // pad octave lift for 2 bars
    padGlide = true;               // enable glide for the octave lift
    // Turn off glide after 2 bars worth of time (~4s at 120bpm)
    setTimeout(() => { padGlide = false; }, 4000);
    // Brief pad duck so celeb() chord stab punches through
    const now = ac.currentTime;
    padGain.gain.cancelScheduledValues(now);
    padGain.gain.setTargetAtTime(0.01, now, 0.03);
    padGain.gain.setTargetAtTime(0.04, now + 0.5, 0.3);
  }

  return { start, tick, onCeleb };
}

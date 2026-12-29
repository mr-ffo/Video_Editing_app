import fs from "node:fs";
import path from "node:path";

const SAMPLE_RATE = 44100;

function writeWav(filePath, samples) {
  const numSamples = samples.length;
  const buffer = Buffer.alloc(44 + numSamples * 2);

  // RIFF header
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + numSamples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write("data", 36);
  buffer.writeUInt32LE(numSamples * 2, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buffer);
  console.log(`Generated ${filePath} (${(buffer.length / 1024).toFixed(1)} KB)`);
}

// 1. Snappy UI Pop (for media popups & keyword callouts)
function generatePop() {
  const duration = 0.14;
  const total = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(total);
  let phase = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_RATE;
    const freq = 320 + 680 * Math.exp(-t * 36);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const env = Math.sin(Math.min(1, t / 0.008) * (Math.PI / 2)) * Math.exp(-t * 28);
    samples[i] = Math.sin(phase) * env * 0.68;
  }
  return samples;
}

// 2. Smooth Air Whoosh (for retention hooks & scene transitions)
function generateWhoosh() {
  const duration = 0.36;
  const total = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(total);
  // Deterministic PRNG (Mulberry32) so output is reproducible
  let seed = 1337;
  const nextRand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let lp1 = 0;
  let lp2 = 0;
  for (let i = 0; i < total; i++) {
    const u = i / total;
    const env = Math.pow(Math.sin(u * Math.PI), 1.6);
    const white = nextRand() * 2 - 1;
    // Sweep low-pass cutoff up then down for smooth air sweep
    const alpha = 0.04 + 0.22 * Math.sin(u * Math.PI);
    lp1 += alpha * (white - lp1);
    lp2 += alpha * (lp1 - lp2);
    samples[i] = lp2 * env * 0.9;
  }
  return samples;
}

// 3. Punchy Sub Impact (for giant attention words & dramatic hooks)
function generateImpact() {
  const duration = 0.34;
  const total = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(total);
  let phase = 0;
  let seed = 4201;
  const nextRand = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_RATE;
    const freq = 52 + 120 * Math.exp(-t * 22);
    phase += (2 * Math.PI * freq) / SAMPLE_RATE;
    const subEnv = Math.sin(Math.min(1, t / 0.006) * (Math.PI / 2)) * Math.exp(-t * 9.5);
    const snapEnv = Math.exp(-t * 85);
    const snap = (nextRand() * 2 - 1) * snapEnv * 0.22;
    samples[i] = Math.sin(phase) * subEnv * 0.8 + snap;
  }
  return samples;
}

// 4. Seamless Warm Ambient Tech Background Music Loop (~12s, gentle & copyright-free)
function generateBgMusic() {
  const duration = 12.0;
  const total = Math.floor(SAMPLE_RATE * duration);
  const samples = new Float32Array(total);
  // Soft modern minor-7th chord progression: Am9 -> Fmaj7 -> Cmaj7 -> G6 (3s each)
  const chords = [
    [110.0, 164.81, 196.0, 246.94, 329.63], // Am9
    [87.31, 130.81, 164.81, 220.0, 261.63], // Fmaj7
    [130.81, 164.81, 196.0, 246.94, 329.63], // Cmaj7
    [98.0, 146.83, 196.0, 246.94, 293.66], // G6
  ];

  let lp = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_RATE;
    const chordIdx = Math.floor(t / 3.0) % chords.length;
    const localT = t % 3.0;
    const freqs = chords[chordIdx];

    // Smooth crossfade envelope per chord
    const chordEnv =
      Math.min(1, localT / 0.35) * Math.min(1, (3.0 - localT) / 0.45);

    let pad = 0;
    for (let j = 0; j < freqs.length; j++) {
      const f = freqs[j];
      const detune = j % 2 === 0 ? 1.0018 : 0.9982;
      pad += Math.sin(2 * Math.PI * f * t) * 0.16;
      pad += Math.sin(2 * Math.PI * f * detune * t) * 0.08;
    }

    // Subtle soft rhythmic pulse (120 BPM eighth-note shimmer)
    const beatPhase = (t * 2.0) % 1.0;
    const pulseEnv = Math.exp(-beatPhase * 6.0);
    const subBass = Math.sin(2 * Math.PI * (freqs[0] * 0.5) * t) * pulseEnv * 0.16;

    // Gentle low-pass smoothing so it sits warmly under speech
    const raw = (pad * chordEnv + subBass) * 0.42;
    lp += 0.08 * (raw - lp);

    // Master loop fade at edges for click-free looping
    const edgeFade = Math.min(1, t / 0.25) * Math.min(1, (duration - t) / 0.25);
    samples[i] = lp * edgeFade;
  }
  return samples;
}

writeWav(path.resolve("public/sfx/pop.wav"), generatePop());
writeWav(path.resolve("public/sfx/whoosh.wav"), generateWhoosh());
writeWav(path.resolve("public/sfx/impact.wav"), generateImpact());
writeWav(path.resolve("public/sfx/bg-music.wav"), generateBgMusic());

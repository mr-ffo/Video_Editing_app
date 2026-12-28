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

writeWav(path.resolve("public/sfx/pop.wav"), generatePop());
writeWav(path.resolve("public/sfx/whoosh.wav"), generateWhoosh());
writeWav(path.resolve("public/sfx/impact.wav"), generateImpact());

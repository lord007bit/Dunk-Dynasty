/** Generate a tiny WAV fixture (0.35 s 440 Hz sine) used to verify the audio path end-to-end. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const DST = path.join(ROOT, 'assets', 'audio', 'beep.wav');
if (fs.existsSync(DST)) { console.log('beep.wav already present'); process.exit(0); }

const sampleRate = 44100, duration = 0.35, freq = 440;
const n = Math.floor(sampleRate * duration);
const data = Buffer.alloc(n * 2);
for (let i = 0; i < n; i++) {
  const t = i / sampleRate;
  const env = Math.min(1, i / 800) * Math.min(1, (n - i) / 1600); // attack + release
  const v = Math.sin(2 * Math.PI * freq * t) * 0.6 * env;
  data.writeInt16LE(Math.round(v * 32767), i * 2);
}
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8);
header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(data.length, 40);
fs.mkdirSync(path.dirname(DST), { recursive: true });
fs.writeFileSync(DST, Buffer.concat([header, data]));
console.log(`wrote ${DST} (${n} samples)`);

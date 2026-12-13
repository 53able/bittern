// Regenerates the synthetic attachment-preview fixtures from FFmpeg's built-in
// test sources. No external media is used. Output is equivalent in format and
// size, but not byte-identical to the committed files across FFmpeg versions.
// Usage: node tests/fixtures/generate.mts [output directory]
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = resolve(process.argv[2] ?? fileURLToPath(new URL('.', import.meta.url)))
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' })

ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=48x32:rate=1', '-frames:v', '1', resolve(out, 'attachment-preview.png'))
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=32x24:rate=8:duration=3',
  '-c:v', 'libvpx', '-b:v', '64k', resolve(out, 'attachment-preview.webm'))
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=15:duration=3',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
  resolve(out, 'attachment-preview.mp4'))

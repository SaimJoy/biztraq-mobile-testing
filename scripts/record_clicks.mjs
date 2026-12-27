import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveAdbPath } from './lib/adb.mjs';

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
};

const serial = getArg('--serial', 'emulator-5554');
const adbPath = resolveAdbPath(getArg('--adb', ''));
const durationSec = Number(getArg('--seconds', '45'));
const outFile = path.resolve(getArg('--out', 'recorded_clicks.json'));
const width = Number(getArg('--width', '1080'));
const height = Number(getArg('--height', '2400'));
const maxRaw = 32767;

fs.mkdirSync(path.dirname(outFile), { recursive: true });

const events = [];
let curX = null;
let curY = null;
let startX = null;
let startY = null;
let startTime = null;
let tracking = false;

console.log(`Recording touch clicks on ${serial} for ${durationSec}s...`);
console.log(`Output file: ${outFile}`);

const proc = spawn(adbPath, ['-s', serial, 'shell', 'getevent', '-lt'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

let buf = '';
proc.stdout.on('data', chunk => {
  buf += chunk.toString('utf8');
  const lines = buf.split(/\r?\n/);
  buf = lines.pop() || '';

  for (const line of lines) {
    // Example: [  1234.567890] /dev/input/event2: EV_ABS       ABS_MT_POSITION_X    00003a21
    const mx = line.match(/ABS_MT_POSITION_X\s+([0-9a-fA-F]+)/);
    if (mx) {
      const px = Math.round((parseInt(mx[1], 16) / maxRaw) * width);
      curX = px;
      if (tracking && startX === null) startX = px;
      continue;
    }
    const my = line.match(/ABS_MT_POSITION_Y\s+([0-9a-fA-F]+)/);
    if (my) {
      const py = Math.round((parseInt(my[1], 16) / maxRaw) * height);
      curY = py;
      if (tracking && startY === null) startY = py;
      continue;
    }
    const mt = line.match(/ABS_MT_TRACKING_ID\s+([0-9a-fA-F]+)/);
    if (mt) {
      const id = parseInt(mt[1], 16);
      if (id !== 0xffffffff) {
        tracking = true;
        startX = curX;
        startY = curY;
        startTime = Date.now();
      } else if (tracking) {
        const endX = curX ?? startX ?? 0;
        const endY = curY ?? startY ?? 0;
        const sX = startX ?? endX;
        const sY = startY ?? endY;
        const dt = Date.now() - (startTime || Date.now());
        const dist = Math.hypot(endX - sX, endY - sY);
        const type = dist > 40 ? 'swipe' : 'tap';
        const rec = {
          index: events.length + 1,
          timestamp: new Date().toISOString(),
          type,
          x: endX,
          y: endY,
          ...(type === 'swipe' ? { startX: sX, startY: sY, durationMs: dt } : {}),
        };
        events.push(rec);
        console.log(`[CLICK #${rec.index}] ${type.toUpperCase()} (${sX},${sY})${type === 'swipe' ? ` -> (${endX},${endY}) [${dt}ms]` : ''}`);
        fs.writeFileSync(outFile, JSON.stringify(events, null, 2), 'utf8');
        tracking = false;
        startX = null;
        startY = null;
      }
      continue;
    }
    // Fallback for BTN_TOUCH DOWN/UP
    if (/BTN_TOUCH\s+DOWN/i.test(line)) {
      if (!tracking) {
        tracking = true;
        startX = curX;
        startY = curY;
        startTime = Date.now();
      }
    } else if (/BTN_TOUCH\s+UP/i.test(line) && tracking) {
      const endX = curX ?? startX ?? 0;
      const endY = curY ?? startY ?? 0;
      const sX = startX ?? endX;
      const sY = startY ?? endY;
      const dt = Date.now() - (startTime || Date.now());
      const dist = Math.hypot(endX - sX, endY - sY);
      const type = dist > 40 ? 'swipe' : 'tap';
      const rec = {
        index: events.length + 1,
        timestamp: new Date().toISOString(),
        type,
        x: endX,
        y: endY,
        ...(type === 'swipe' ? { startX: sX, startY: sY, durationMs: dt } : {}),
      };
      events.push(rec);
      console.log(`[CLICK #${rec.index}] ${type.toUpperCase()} (${sX},${sY})${type === 'swipe' ? ` -> (${endX},${endY}) [${dt}ms]` : ''}`);
      fs.writeFileSync(outFile, JSON.stringify(events, null, 2), 'utf8');
      tracking = false;
      startX = null;
      startY = null;
    }
  }
});

const stop = () => {
  fs.writeFileSync(outFile, JSON.stringify(events, null, 2), 'utf8');
  console.log(`\nDone! Recorded ${events.length} touch event(s) -> ${outFile}`);
  try { proc.kill(); } catch {}
  process.exit(0);
};

setTimeout(stop, durationSec * 1000);
process.on('SIGINT', stop);

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Resolves the Android SDK `adb` executable, preferring ANDROID_HOME / ANDROID_SDK_ROOT
 * over third-party copies on PATH (avoids daemon version mismatch on Windows).
 */
export function resolveAdbPath(explicitPath) {
  if (explicitPath && fs.existsSync(explicitPath)) return explicitPath;

  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [];

  for (const envVar of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (process.env[envVar]) {
      candidates.push(path.join(process.env[envVar], 'platform-tools', exe));
    }
  }
  if (process.platform === 'win32') {
    candidates.push(
      path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', exe),
      'D:\\Android\\Sdk\\platform-tools\\adb.exe',
      'C:\\Android\\Sdk\\platform-tools\\adb.exe',
    );
  } else {
    candidates.push(
      path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', exe),
      path.join(os.homedir(), 'Android', 'Sdk', 'platform-tools', exe),
    );
  }

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return exe;
}

export function sleep(ms) {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export class AdbClient {
  constructor({ adbPath, serial, tmpDir } = {}) {
    this.adbPath = resolveAdbPath(adbPath);
    this.serial = serial || this.detectFirstDevice();
    this.tmpDir = tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'biztraq-adb-'));
    fs.mkdirSync(this.tmpDir, { recursive: true });
    this._screenSize = null;
  }

  raw(args, { timeoutMs = 30000, allowFail = false } = {}) {
    const fullArgs = this.serial ? ['-s', this.serial, ...args] : args;
    try {
      return execFileSync(this.adbPath, fullArgs, {
        encoding: 'utf8',
        timeout: timeoutMs,
        maxBuffer: 20 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      if (allowFail) {
        return `${err.stdout || ''}\n${err.stderr || ''}`;
      }
      throw new Error(`adb ${fullArgs.join(' ')} failed: ${err.stderr || err.message}`);
    }
  }

  detectFirstDevice() {
    const out = execFileSync(this.adbPath, ['devices'], { encoding: 'utf8', timeout: 15000 });
    const lines = out.split(/\r?\n/).slice(1);
    for (const line of lines) {
      const m = line.trim().match(/^(\S+)\s+device$/);
      if (m) return m[1];
    }
    throw new Error('No online Android device/emulator found via adb devices.');
  }

  shell(...args) {
    return this.raw(['shell', ...args]);
  }

  getScreenSize() {
    if (this._screenSize) return this._screenSize;
    const out = this.shell('wm', 'size');
    const override = out.match(/Override size:\s*(\d+)x(\d+)/i);
    const physical = out.match(/Physical size:\s*(\d+)x(\d+)/i);
    const m = override || physical;
    this._screenSize = m
      ? { width: Number(m[1]), height: Number(m[2]) }
      : { width: 1080, height: 2400 };
    return this._screenSize;
  }

  getTopPackage() {
    const out = this.raw(['shell', 'dumpsys', 'window'], { allowFail: true });
    const m = out.match(/mCurrentFocus=Window\{[^}]*\s([\w.]+)\//);
    return m ? m[1] : '';
  }

  launchApp(pkg) {
    this.shell('monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1');
  }

  dumpUiXml(retries = 3) {
    const localPath = path.join(this.tmpDir, 'ui.xml');
    let lastErr;
    for (let i = 0; i < retries; i++) {
      try {
        // Delete previous remote dump first so a silent uiautomator failure can never return stale XML
        const res = this.raw(
          ['shell', 'rm -f /sdcard/ui.xml && uiautomator dump /sdcard/ui.xml'],
          {
            timeoutMs: 20000,
            allowFail: true,
          },
        );
        if (/ERROR|killed|could not/i.test(res) || !/UI hierchary dumped to/i.test(res)) {
          sleep(500);
          continue;
        }
        this.raw(['pull', '/sdcard/ui.xml', localPath], { timeoutMs: 15000 });
        const xml = fs.readFileSync(localPath, 'utf8');
        if (xml && xml.includes('<hierarchy')) return xml;
      } catch (err) {
        lastErr = err;
        sleep(500);
      }
    }
    throw lastErr || new Error('Failed to dump UI XML after retries.');
  }

  screencap(outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    this.shell('screencap', '-p', '/sdcard/biztraq_cap.png');
    this.raw(['pull', '/sdcard/biztraq_cap.png', outPath], { timeoutMs: 20000 });
    return outPath;
  }

  tap(x, y) {
    this.shell('input', 'tap', String(Math.round(x)), String(Math.round(y)));
  }

  swipe(x1, y1, x2, y2, durationMs = 500) {
    this.shell(
      'input',
      'swipe',
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(Math.round(x2)),
      String(Math.round(y2)),
      String(Math.round(durationMs)),
    );
  }

  keyevent(code) {
    this.shell('input', 'keyevent', String(code));
  }

  /**
   * Types ASCII text safely through `adb shell input text`.
   * Replaces unsafe shell characters and encodes spaces as `%s`.
   */
  typeText(text) {
    const clean = String(text)
      .replace(/[^\x20-\x7E]/g, ' ')
      .replace(/[&|;<>()$`\\"'\*\?~\[\]\{\}#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    const encoded = clean.replace(/ /g, '%s');
    this.shell('input', 'text', encoded);
  }

  clearFocusedText(maxChars = 60) {
    this.keyevent('KEYCODE_MOVE_END');
    const deletes = Array(Math.min(maxChars, 40)).fill('KEYCODE_DEL');
    this.shell('input', 'keyevent', ...deletes);
  }

  isKeyboardShown() {
    const out = this.raw(['shell', 'dumpsys', 'input_method'], { allowFail: true });
    return /mInputShown=true/.test(out);
  }

  /**
   * Safely dismisses the soft keyboard ONLY when `mInputShown=true`, preventing
   * accidental navigation away from an unsaved form.
   */
  hideKeyboard() {
    if (this.isKeyboardShown()) {
      this.keyevent('KEYCODE_BACK');
      sleep(450);
    }
    if (this.isKeyboardShown()) {
      this.keyevent('KEYCODE_ESCAPE');
      sleep(350);
    }
  }

  /**
   * Generates valid solid-color + stripe dummy PNG files in pure Node (no external libs),
   * pushes them to /sdcard/Pictures/, and triggers Android MediaStore scan so they appear
   * immediately at the top of the system Gallery / Photo Picker.
   */
  ensureDummyGalleryImages(count = 2) {
    const pushed = [];
    for (let i = 1; i <= count; i++) {
      const localPng = path.join(this.tmpDir, `biztraq_dummy_${i}.png`);
      const remotePath = `/sdcard/Pictures/biztraq_dummy_${i}.png`;
      const color = i % 2 === 1 ? [30, 105, 175] : [45, 145, 95];
      writeMinimalPng(localPng, 320, 240, color);
      this.raw(['push', localPng, remotePath], { timeoutMs: 15000 });
      pushed.push(remotePath);
    }
    // Also push a tiny valid dummy PDF for generic file-upload fields in other sub-modules
    const localPdf = path.join(this.tmpDir, 'biztraq_dummy_doc.pdf');
    writeMinimalPdf(localPdf, 'BizTRAQ Automated Test Document');
    this.raw(['push', localPdf, '/sdcard/Download/biztraq_dummy_doc.pdf'], { timeoutMs: 15000, allowFail: true });
    this.raw(
      ['shell', 'content', 'call', '--uri', 'content://media', '--method', 'scan_volume', '--arg', 'external_primary'],
      { allowFail: true, timeoutMs: 15000 },
    );
    sleep(800);
    return pushed;
  }
}

export function writeMinimalPdf(outPath, title = 'BizTRAQ Test Document') {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const safe = String(title).replace(/[()\\]/g, '');
  const content = `BT /F1 18 Tf 72 720 Td (${safe}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${content.length} >> stream
${content}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000340 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
410
%%EOF
`;
  fs.writeFileSync(outPath, pdf, 'ascii');
  return outPath;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function writeMinimalPng(outPath, width, height, [r, g, b]) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 0; // filter None
    const isBorder = y < 16 || y >= height - 16;
    const isStripe = y >= Math.floor(height * 0.42) && y <= Math.floor(height * 0.58);
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3;
      const borderX = x < 16 || x >= width - 16;
      if (isBorder || borderX || isStripe) {
        raw[p] = 245; raw[p + 1] = 248; raw[p + 2] = 252;
      } else {
        raw[p] = r; raw[p + 1] = g; raw[p + 2] = b;
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
  return outPath;
}

/**
 * Pure-Node minimal PNG decoder (8-bit RGB/RGBA non-interlaced — standard Android screencap format)
 * used to verify visual changes inside a bounding box (e.g. confirming ink strokes on a Signature pad).
 */
export function decodePngRegionStats(pngPath, bounds) {
  const buf = fs.readFileSync(pngPath);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error(`Invalid PNG file: ${pngPath}`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const dataStart = off + 8;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataStart + len));
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    return { supported: false, darkPixels: 0, totalPixels: 0, hash: '' };
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const pixels = Buffer.alloc(height * stride);

  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevRow = (y - 1) * stride;
    for (let i = 0; i < stride; i++) {
      const xVal = raw[rowIn + i];
      const a = i >= bpp ? pixels[rowOut + i - bpp] : 0;
      const b = y > 0 ? pixels[prevRow + i] : 0;
      const c = y > 0 && i >= bpp ? pixels[prevRow + i - bpp] : 0;
      let val = xVal;
      if (filter === 1) val = (xVal + a) & 0xff;
      else if (filter === 2) val = (xVal + b) & 0xff;
      else if (filter === 3) val = (xVal + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (xVal + paeth(a, b, c)) & 0xff;
      pixels[rowOut + i] = val;
    }
  }

  const x1 = Math.max(0, Math.min(width - 1, Math.round(bounds.x1)));
  const y1 = Math.max(0, Math.min(height - 1, Math.round(bounds.y1)));
  const x2 = Math.max(x1 + 1, Math.min(width, Math.round(bounds.x2)));
  const y2 = Math.max(y1 + 1, Math.min(height, Math.round(bounds.y2)));

  let darkPixels = 0;
  let totalPixels = 0;
  let checksum = 0;
  for (let y = y1; y < y2; y += 2) {
    const row = y * stride;
    for (let x = x1; x < x2; x += 2) {
      const idx = row + x * bpp;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = (r * 299 + g * 587 + b * 114) / 1000;
      if (lum < 140) darkPixels++;
      checksum = (checksum * 31 + ((r >> 4) ^ (g >> 4) ^ (b >> 4))) >>> 0;
      totalPixels++;
    }
  }

  return {
    supported: true,
    darkPixels,
    totalPixels,
    darkRatio: totalPixels > 0 ? darkPixels / totalPixels : 0,
    checksum: checksum.toString(16),
  };
}

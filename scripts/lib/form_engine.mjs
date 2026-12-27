import fs from 'node:fs';
import path from 'node:path';
import { decodePngRegionStats, sleep } from './adb.mjs';
import {
  extractFormSnapshot,
  findHeaderAndScrollView,
  flattenNodes,
  generateFieldValue,
  getTreeSignature,
  inferLabelKind,
  isPlaceholderValue,
  parseRequiredPhotoCount,
  parseUiTree,
} from './ui_parser.mjs';

const POSITIVE_RADIO_PRIORITY = [
  /^yes$/i,
  /^pass(ed)?$/i,
  /^good$/i,
  /^satisfactory$/i,
  /^ok$/i,
  /^complete(d)?$/i,
  /^true$/i,
  /^clean$/i,
  /^working$/i,
  /^open$/i,
  /^compliant$/i,
];

function labelMatchesControlType(labelKind, controlType) {
  if (labelKind === 'generic' || labelKind === 'unknown') return 1;
  if (labelKind === 'text_input' && (controlType === 'text_input' || controlType === 'rich_text_input')) return 4;
  if (labelKind === 'image_upload' && controlType === 'image_upload') return 4;
  if (labelKind === 'file_upload' && (controlType === 'file_upload' || controlType === 'image_upload')) return 4;
  if (labelKind === 'radio_group' && controlType === 'radio_group') return 4;
  if (labelKind === 'calculated' && controlType === 'auto_filled') return 4;
  if (labelKind === 'signature' && controlType === 'signature') return 5;
  if (labelKind === 'datetime' && (controlType === 'datetime_picker' || controlType === 'date_picker' || controlType === 'auto_filled' || controlType === 'text_input')) return 4;
  if (labelKind === 'time' && (controlType === 'time_picker' || controlType === 'datetime_picker' || controlType === 'auto_filled' || controlType === 'text_input')) return 4;
  if (labelKind === 'date_or_auto' && (controlType === 'date_picker' || controlType === 'datetime_picker' || controlType === 'auto_filled' || controlType === 'dropdown' || controlType === 'text_input')) return 3;
  if (labelKind === 'dropdown_or_auto' && (controlType === 'dropdown' || controlType === 'auto_filled')) return 3;
  // Strong conflicts
  if (labelKind === 'image_upload' && controlType !== 'image_upload' && controlType !== 'file_upload') return -8;
  if (controlType === 'image_upload' && labelKind !== 'image_upload' && labelKind !== 'file_upload') return -8;
  if (labelKind === 'calculated' && controlType !== 'auto_filled') return -8;
  if (labelKind === 'radio_group' && controlType === 'text_input') return -6;
  if (labelKind === 'text_input' && controlType === 'radio_group') return -6;
  return -2;
}

/**
 * Normalizes common date and date-time string formats (MM-DD-YYYY, MM/DD/YYYY, YYYY-MM-DD, YYYY/MM/DD)
 * into a canonical YYYY-MM-DD[ time] string so Add vs Reopen format differences compare accurately.
 */
export function normalizeDateString(val) {
  const s = String(val || '').trim();
  const mdy = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})(.*)$/);
  if (mdy) {
    const mm = mdy[1].padStart(2, '0');
    const dd = mdy[2].padStart(2, '0');
    return `${mdy[3]}-${mm}-${dd}${mdy[4]}`;
  }
  const ymd = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(.*)$/);
  if (ymd) {
    const mm = ymd[2].padStart(2, '0');
    const dd = ymd[3].padStart(2, '0');
    return `${ymd[1]}-${mm}-${dd}${ymd[4]}`;
  }
  return s;
}

export function datesEquivalent(a, b) {
  const sa = String(a || '').trim();
  const sb = String(b || '').trim();
  if (!sa || !sb) return false;
  return sa === sb || normalizeDateString(sa) === normalizeDateString(sb);
}

/**
 * Checks whether a recorded field type and a reopened control type represent the same kind of field
 * (e.g. a date field may render as `auto_filled` or `date_picker` on Add and `text_input` on View).
 */
export function typesCompatible(recordedType, observedType) {
  if (!recordedType || !observedType) return true;
  if (recordedType === observedType) return true;
  const textLike = new Set([
    'text_input',
    'rich_text_input',
    'auto_filled',
    'dropdown',
    'dropdown_auto_filled',
    'record_lookup',
    'date_picker',
    'datetime_picker',
    'time_picker',
  ]);
  if (textLike.has(recordedType) && textLike.has(observedType)) return true;
  const uploadLike = new Set(['image_upload', 'file_upload']);
  if (uploadLike.has(recordedType) && uploadLike.has(observedType)) return true;
  return false;
}

/**
 * Aligns a section's currently mounted controls against the section's full list of labelLines
 * using a sliding-window type + value match. Self-heals across arbitrary scroll offsets.
 */
export function alignControlsToLabels(sec, prevSectionState) {
  const { controls, labelLines, hasHeaderVisible } = sec;
  if (!labelLines.length || !controls.length) {
    return {
      aligned: controls.map((c, idx) => ({
        control: c,
        slotIndex: idx,
        label: c.directLabel || `${sec.title || 'Field'} #${idx + 1}`,
      })),
      offset: 0,
    };
  }

  // Note: Signature widget has its own `desc="Signature"` and does NOT appear in sec.labelLines in BizTRAQ
  const nonSigControls = controls.filter(c => c.type !== 'signature');
  const k = nonSigControls.length;
  const n = labelLines.length;
  const labelKinds = labelLines.map(inferLabelKind);

  let bestOffset = 0;
  let bestScore = -Infinity;

  if (k <= n) {
    const maxOffset = n - k;
    const minCandidate = hasHeaderVisible ? 0 : 0;
    const maxCandidate = hasHeaderVisible ? Math.min(2, maxOffset) : maxOffset;
    const prevOffset = prevSectionState ? prevSectionState.lastOffset : 0;

    for (let off = minCandidate; off <= maxCandidate; off++) {
      let score = 0;
      for (let j = 0; j < k; j++) {
        const ctrl = nonSigControls[j];
        score += labelMatchesControlType(labelKinds[off + j], ctrl.type);

        // Bonus if already-recorded value at this slot matches current control's text/selection
        const prevField = prevSectionState?.fieldsBySlot?.get(off + j);
        if (prevField) {
          if (ctrl.type === 'text_input' && ctrl.value && prevField.value === ctrl.value) score += 6;
          if (ctrl.type === 'radio_group' && ctrl.selectedValue && prevField.value === ctrl.selectedValue) score += 3;
          if (ctrl.type === 'auto_filled' && ctrl.value && prevField.value === ctrl.value) score += 4;
        }
      }
      // Prefer forward continuity from last seen offset during top-to-bottom scan
      if (prevSectionState) {
        if (off >= prevOffset && off <= prevOffset + 8) score += 2.5;
        else if (off < prevOffset) score -= 1.5;
      }
      if (score > bestScore) {
        bestScore = score;
        bestOffset = off;
      }
    }
  }

  const aligned = [];
  let nonSigCursor = 0;
  for (const c of controls) {
    if (c.type === 'signature') {
      aligned.push({
        control: c,
        slotIndex: 1000 + aligned.length,
        label: c.directLabel || 'Signature',
      });
    } else {
      const slotIdx = bestOffset + nonSigCursor;
      const matchedLabel = slotIdx < n ? labelLines[slotIdx] : c.directLabel || `${sec.title || 'Field'} #${slotIdx + 1}`;
      aligned.push({
        control: c,
        slotIndex: slotIdx,
        label: c.directLabel && !labelLines.length ? c.directLabel : matchedLabel,
      });
      nonSigCursor++;
    }
  }

  return { aligned, offset: bestOffset };
}

export class DynamicFormEngine {
  constructor(adb, options = {}) {
    this.adb = adb;
    this.pkg = options.pkg || 'com.triulta.biztraq';
    this.photoMode = options.photoMode || 'gallery'; // 'gallery' (default, auto-falls back to camera) | 'camera' | 'mixed'
    this.galleryBroken = false;
    this.photoUploadIndex = 0;
    this.dummyImagesReady = false;
    this.overrides = options.overrides || {};
    this.sectionTitleResolver = typeof options.sectionTitleResolver === 'function' ? options.sectionTitleResolver : null;
    this.reportDir = options.reportDir || path.resolve('reports', `run_${Date.now()}`);
    this.screenshotsDir = path.join(this.reportDir, 'screenshots');
    fs.mkdirSync(this.screenshotsDir, { recursive: true });

    this.screen = this.adb.getScreenSize();
    this.sectionStates = new Map(); // canonicalKey -> { title, labelLines, lastOffset, fieldsBySlot: Map }
    this.expandedSections = new Set(); // Track expanded accordion titles so we never re-tap & collapse them
    this.fieldRecords = new Map(); // uniqueKey -> field record object
    this.observations = [];
    this.screenshots = [];
    this.shotCounter = 0;
    this.log = options.logger || (msg => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`));
  }

  addObservation(text) {
    if (!this.observations.includes(text)) {
      this.observations.push(text);
      this.log(`NOTE: ${text}`);
    }
  }

  takeShot(label) {
    this.shotCounter++;
    const safeName = `${String(this.shotCounter).padStart(2, '0')}_${label.replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    const outPath = path.join(this.screenshotsDir, safeName);
    this.adb.screencap(outPath);
    this.screenshots.push({ label, path: outPath });
    return outPath;
  }

  dumpTree() {
    const xml = this.adb.dumpUiXml();
    const root = parseUiTree(xml);
    return { xml, root, sig: getTreeSignature(root) };
  }

  /**
   * Canonical key for a section even when conditional fields dynamically append new labels
   * or when the section header scrolls off-screen.
   */
  resolveSectionKey(sec) {
    if (sec.title) {
      for (const [k, st] of this.sectionStates.entries()) {
        if (st.title === sec.title) return k;
      }
    }
    const firstLabel = sec.labelLines[0] || '';
    if (firstLabel) {
      for (const [k, st] of this.sectionStates.entries()) {
        if (st.firstLabel && st.firstLabel === firstLabel) return k;
      }
      return `lbl:${firstLabel}`;
    }
    return sec.title ? `hdr:${sec.title}` : sec.sectionKey;
  }

  getOrCreateSectionState(sec) {
    const key = this.resolveSectionKey(sec);
    let st = this.sectionStates.get(key);
    if (!st) {
      st = {
        key,
        title: sec.title || this.inferSectionTitle(sec),
        firstLabel: sec.labelLines[0] || '',
        labelLines: sec.labelLines,
        lastOffset: 0,
        maxProcessedSlot: -1,
        nudgedSlots: new Set(),
        gapRecoveryAttempts: new Map(),
        fieldsBySlot: new Map(),
      };
      this.sectionStates.set(key, st);
    } else {
      if (sec.title && !st.title) st.title = sec.title;
      if (sec.labelLines.length >= st.labelLines.length) {
        st.labelLines = sec.labelLines;
      }
    }
    return st;
  }

  inferSectionTitle(sec) {
    if (this.sectionTitleResolver) {
      const custom = this.sectionTitleResolver(sec);
      if (custom) return custom;
    }
    const totalLine = sec.labelLines.find(l => /TOTAL\s*\(/i.test(l));
    if (totalLine) {
      return totalLine.replace(/\s*TOTAL\s*\(.*$/i, '').trim();
    }
    return sec.labelLines[0]?.slice(0, 36) || 'FORM SECTION';
  }

  recordField(secState, slotIndex, data) {
    const fieldKey = `${secState.key}::${slotIndex}::${data.label}`;
    const existing = this.fieldRecords.get(fieldKey) || {
      key: fieldKey,
      section: secState.title,
      slotIndex,
      label: data.label,
      type: data.type,
      enteredValue: '',
      status: 'recorded',
      reopenedValue: null,
      verified: null,
    };
    const merged = {
      ...existing,
      section: secState.title || existing.section,
      type: data.type || existing.type,
      enteredValue: data.enteredValue !== undefined ? data.enteredValue : existing.enteredValue,
      status: data.status || existing.status,
    };
    this.fieldRecords.set(fieldKey, merged);
    secState.fieldsBySlot.set(slotIndex, { ...merged, value: merged.enteredValue });
    if (slotIndex < 1000 && slotIndex > (secState.maxProcessedSlot ?? -1)) {
      secState.maxProcessedSlot = slotIndex;
    }
    return merged;
  }

  /**
   * Smart deterministic scroll that NEVER touches a Signature pad canvas and uses a controlled
   * swipe duration (default 820ms) to minimize ScrollView fling/coasting and preserve viewport overlap.
   */
  safeScroll(direction, snapshot, distanceRatio = 0.42, durationMs = 820) {
    const { width, height } = this.screen;
    const hasSig = snapshot && snapshot.signaturePadBounds && snapshot.signaturePadBounds.length > 0;
    // Use far-left outer card margin (x=28) whenever a signature pad is visible
    const x = hasSig ? 28 : Math.round(width * 0.5);
    const dy = Math.round(height * distanceRatio);

    if (direction === 'down') {
      const yStart = Math.round(height * 0.74);
      const yEnd = Math.max(280, yStart - dy);
      this.adb.swipe(x, yStart, x, yEnd, durationMs);
    } else {
      const yStart = Math.round(height * 0.28);
      const yEnd = Math.min(height - 200, yStart + dy);
      this.adb.swipe(x, yStart, x, yEnd, durationMs);
    }
    sleep(450);
  }

  /**
   * Self-healing post-action viewport recovery: after returning from an external activity
   * (Gallery / Photo Picker / Camera / DocumentsUI), BizTRAQ may auto-scroll the form.
   * This method gently nudges the viewport back until the target control (`slotIndex`) is
   * cleanly visible inside the safe viewport so thumbnail verification and subsequent fields
   * right below it are never skipped.
   */
  relocateControlInViewport(secState, slotIndex, expectedType, { maxAdjustments = 5 } = {}) {
    for (let adj = 0; adj <= maxAdjustments; adj++) {
      const { root } = this.dumpTree();
      const snap = extractFormSnapshot(root, this.screen);
      const matchedSec = snap.sections.find(s => this.resolveSectionKey(s) === secState.key);

      if (matchedSec) {
        const { aligned } = alignControlsToLabels(matchedSec, secState);
        const found = aligned.find(a => a.slotIndex === slotIndex && a.control.type === expectedType);
        if (found) {
          const anchor = found.control.galleryBtn || found.control.cameraBtn || found.control;
          const b = anchor.bounds || found.control.bounds;
          if (b.y1 >= snap.safeTop + 20 && b.y2 <= snap.safeBottom - 30) {
            return { found: found.control, snap, matchedSec };
          }
          if (adj < maxAdjustments) {
            if (b.y1 < snap.safeTop + 20) {
              this.log(`Post-upload scroll recovery: "${secState.title}" slot ${slotIndex} shifted above viewport (y1=${b.y1}) — nudging UP.`);
              this.safeScroll('up', snap, 0.25, 760);
              continue;
            }
            if (b.y2 > snap.safeBottom - 30) {
              this.log(`Post-upload scroll recovery: "${secState.title}" slot ${slotIndex} shifted below viewport (y2=${b.y2}) — nudging DOWN.`);
              this.safeScroll('down', snap, 0.25, 760);
              continue;
            }
          }
          return { found: found.control, snap, matchedSec };
        }

        // Section is visible, but target slot scrolled out of the visible slice of this section
        const nonSig = aligned.filter(a => a.slotIndex < 1000);
        if (adj < maxAdjustments && nonSig.length > 0) {
          const minSlot = nonSig[0].slotIndex;
          const maxSlot = nonSig[nonSig.length - 1].slotIndex;
          if (minSlot > slotIndex) {
            this.log(`Post-upload scroll recovery: BizTRAQ auto-scrolled past slot ${slotIndex} (now at slot ${minSlot}) — nudging UP.`);
            this.safeScroll('up', snap, 0.28, 760);
            continue;
          }
          if (maxSlot < slotIndex) {
            this.log(`Post-upload scroll recovery: slot ${slotIndex} pushed below viewport (max visible slot ${maxSlot}) — nudging DOWN.`);
            this.safeScroll('down', snap, 0.28, 760);
            continue;
          }
        }
      } else if (adj < maxAdjustments) {
        // Section itself shifted off-screen; determine whether we scrolled past it (down) or above it (up)
        const knownKeys = [...this.sectionStates.keys()];
        const targetIdx = knownKeys.indexOf(secState.key);
        const visibleIndices = snap.sections
          .map(s => knownKeys.indexOf(this.resolveSectionKey(s)))
          .filter(idx => idx >= 0);
        const dir =
          visibleIndices.length > 0 && Math.max(...visibleIndices) < targetIdx ? 'down' : 'up';
        this.log(`Post-upload scroll recovery: section "${secState.title}" shifted off-screen — nudging ${dir.toUpperCase()}.`);
        this.safeScroll(dir, snap, 0.32, 760);
        continue;
      }
      return { found: null, snap, matchedSec };
    }
    return { found: null, snap: null, matchedSec: null };
  }

  scrollToTop(maxBatches = 25) {
    this.log('Scrolling to top of form...');
    let prevSig = '';
    for (let i = 0; i < maxBatches; i++) {
      const { root, sig } = this.dumpTree();
      const snap = extractFormSnapshot(root, this.screen);
      if (sig === prevSig) break;
      prevSig = sig;
      // Fast upward flicks along outer safe margin x=28 (never touches signature pad)
      const x = snap.signaturePadBounds.length > 0 ? 28 : Math.round(this.screen.width * 0.5);
      for (let f = 0; f < 3; f++) {
        this.adb.swipe(x, 380, x, Math.round(this.screen.height * 0.88), 220);
        sleep(180);
      }
      sleep(300);
    }
  }

  /**
   * Handles Android runtime permission popups if one appears (Camera, Photos, Location).
   */
  dismissPermissionDialogsIfAny(root) {
    const all = flattenNodes(root);
    const allowBtn = all.find(
      n =>
        n.clickable &&
        /^(while using the app|only this time|allow|allow all|allow limited access|ok)$/i.test((n.text || n.desc).trim()) &&
        /permissioncontroller|packageinstaller|grantpermissions/i.test(n.pkg || ''),
    );
    if (allowBtn) {
      this.log(`Granting Android permission dialog: "${allowBtn.text || allowBtn.desc}"`);
      this.adb.tap(allowBtn.bounds.cx, allowBtn.bounds.cy);
      sleep(800);
      return true;
    }
    return false;
  }

  /**
   * Captures a single photo via Android Camera (dynamically locating Shutter & Done buttons).
   */
  captureOnePhotoViaCamera(cameraBtn) {
    this.adb.tap(cameraBtn.bounds.cx, cameraBtn.bounds.cy);

    // 1. Wait for Camera shutter button (auto-handling permission prompts)
    let shutter = null;
    for (let attempt = 0; attempt < 16; attempt++) {
      sleep(600);
      const { root } = this.dumpTree();
      if (this.dismissPermissionDialogsIfAny(root)) continue;
      const all = flattenNodes(root);
      shutter = all.find(
        n =>
          n.clickable &&
          (/shutter|take photo|capture/i.test(n.desc) ||
            /shutter|capture/i.test(n.resId)),
      );
      if (shutter) break;
    }
    if (!shutter) {
      throw new Error('Camera Shutter button did not appear.');
    }

    this.adb.tap(shutter.bounds.cx, shutter.bounds.cy);

    // 2. Wait for Camera confirm / Done button
    let doneBtn = null;
    for (let attempt = 0; attempt < 18; attempt++) {
      sleep(600);
      const { root } = this.dumpTree();
      const all = flattenNodes(root);
      doneBtn = all.find(
        n =>
          n.clickable &&
          (/^(done|ok|confirm|accept|save|use photo)$/i.test(n.desc || n.text) ||
            /done_button|btn_done|okay/i.test(n.resId)),
      );
      if (doneBtn) break;
    }
    if (!doneBtn) {
      throw new Error('Camera Done/Confirm button did not appear after Shutter.');
    }

    sleep(400);
    this.adb.tap(doneBtn.bounds.cx, doneBtn.bounds.cy);

    // 3. Wait until foreground returns to BizTRAQ
    for (let attempt = 0; attempt < 18; attempt++) {
      sleep(600);
      const topPkg = this.adb.getTopPackage();
      if (topPkg === this.pkg) {
        sleep(900);
        return true;
      }
    }
    sleep(1000);
    return true;
  }

  /**
   * Uploads one or more dummy images via Android Gallery / Photo Picker (supports multi-select!).
   * Auto-dismisses privacy/cloud banners and waits for BizTRAQ to finish attaching thumbnails.
   */
  uploadPhotosViaGallery(galleryBtn, countNeeded = 1) {
    if (!this.dummyImagesReady) {
      this.log('Pushing fresh dummy gallery images to device /sdcard/Pictures/...');
      this.adb.ensureDummyGalleryImages(Math.max(2, countNeeded));
      this.dummyImagesReady = true;
    }

    this.adb.tap(galleryBtn.bounds.cx, galleryBtn.bounds.cy);

    // 1. Wait for Photo Picker / Gallery activity to appear (dismissing permission dialogs & info banners)
    let pickerRoot = null;
    for (let attempt = 0; attempt < 16; attempt++) {
      sleep(700);
      const { root } = this.dumpTree();
      if (this.dismissPermissionDialogsIfAny(root)) continue;
      const all = flattenNodes(root);
      const inPicker = all.some(n => /photopicker|documentsui|gallery|media/i.test(n.pkg || ''));
      if (!inPicker) continue;

      // Dismiss any info/privacy/cloud banner so tiles aren't shifted
      const dismissText = all.find(
        n => /^dismiss$/i.test((n.text || n.desc).trim()) && n.bounds.y1 > 400 && n.bounds.y2 < 1600,
      );
      if (dismissText) {
        const target = dismissText.clickable ? dismissText : dismissText.parent || dismissText;
        this.adb.tap(target.bounds.cx, target.bounds.cy);
        sleep(600);
        continue;
      }

      // Check that photo tiles have loaded
      const tiles = this.findGalleryPhotoTiles(root);
      if (tiles.length > 0) {
        pickerRoot = root;
        break;
      }
    }

    if (!pickerRoot) {
      throw new Error('Gallery / Photo Picker did not display selectable photos.');
    }

    // 2. Select `countNeeded` tiles (top-most, newest dummy images first)
    const tiles = this.findGalleryPhotoTiles(pickerRoot);
    const toPick = Math.min(countNeeded, tiles.length);
    for (let k = 0; k < toPick; k++) {
      this.adb.tap(tiles[k].bounds.cx, tiles[k].bounds.cy);
      sleep(500);
    }

    // 3. If picker is still open (multi-select mode), dynamically locate & tap Done / Add / Select
    for (let attempt = 0; attempt < 10; attempt++) {
      const topPkg = this.adb.getTopPackage();
      if (topPkg === this.pkg) break;
      const { root } = this.dumpTree();
      const all = flattenNodes(root);
      const doneText = all.find(
        n => /^(done|add|select|ok|confirm|open)(\s*\(\d+\))?$/i.test((n.text || n.desc).trim()) && n.bounds.y1 > 1200,
      );
      if (doneText) {
        const btn = doneText.clickable ? doneText : (doneText.parent && doneText.parent.clickable ? doneText.parent : doneText);
        this.adb.tap(btn.bounds.cx, btn.bounds.cy);
        sleep(800);
        break;
      }
      sleep(500);
    }

    // 4. Wait until foreground returns to BizTRAQ AND image processing finishes (buttons re-enable)
    for (let attempt = 0; attempt < 20; attempt++) {
      sleep(700);
      if (this.adb.getTopPackage() === this.pkg) {
        sleep(1200);
        // Wait briefly while Gallery/Camera buttons are greyed out (clickable=false) during upload/decode
        for (let settle = 0; settle < 10; settle++) {
          const { root } = this.dumpTree();
          const all = flattenNodes(root);
          // Self-healing: handle optional post-upload attribute modal (e.g. "Setup Document Attributes" -> Save)
          const isDocAttrModal = all.some(n => /setup document attributes|document name|attachment details/i.test(`${n.desc} ${n.text}`));
          if (isDocAttrModal) {
            this.log('Post-upload "Setup Document Attributes" modal detected — filling empty fields and tapping Save...');
            const emptyEdits = all.filter(n => n.cls === 'EditText' && n.enabled && !n.text.trim());
            for (const ed of emptyEdits) {
              this.adb.tap(ed.bounds.cx, ed.bounds.cy);
              sleep(350);
              this.adb.typeText('Attachment');
              sleep(300);
              this.adb.hideKeyboard();
              sleep(300);
            }
            const { root: modalAfter } = this.dumpTree();
            const modalSave = flattenNodes(modalAfter).find(
              n => (n.cls === 'Button' || n.clickable) && /^(save|upload|attach|add|done|ok)$/i.test((n.desc || n.text).trim()),
            );
            if (modalSave) {
              this.adb.tap(modalSave.bounds.cx, modalSave.bounds.cy);
              sleep(1200);
            }
            continue;
          }
          const busyBtn = all.find(n => n.cls === 'Button' && /^(gallery|camera)$/i.test(n.desc) && !n.clickable);
          if (!busyBtn) break;
          sleep(800);
        }
        return toPick;
      }
    }
    return toPick;
  }

  findGalleryPhotoTiles(root) {
    const all = flattenNodes(root);
    // Android Photo Picker tiles: clickable View containing a child with desc "Photo taken on..."
    const descMatches = all
      .filter(n => /^photo taken on|^image|^media/i.test(n.desc || '') && n.bounds.w >= 180 && n.bounds.h >= 180 && n.bounds.y2 < this.screen.height - 220)
      .map(n => (n.clickable ? n : n.parent && n.parent.clickable ? n.parent : n));

    const unique = [];
    const seen = new Set();
    for (const t of descMatches) {
      if (!seen.has(t.rawBounds)) {
        seen.add(t.rawBounds);
        unique.push(t);
      }
    }
    if (unique.length > 0) {
      return unique.sort((a, b) => (a.bounds.y1 - b.bounds.y1) || (a.bounds.x1 - b.bounds.x1));
    }

    // Generic fallback for other Android Gallery / DocumentsUI apps: square clickable grid items
    return all
      .filter(
        n =>
          n.clickable &&
          n.bounds.w >= 200 &&
          n.bounds.w <= 480 &&
          n.bounds.h >= 200 &&
          n.bounds.h <= 480 &&
          n.bounds.y1 >= 400 &&
          n.bounds.y2 <= this.screen.height - 220,
      )
      .sort((a, b) => (a.bounds.y1 - b.bounds.y1) || (a.bounds.x1 - b.bounds.x1));
  }

  /**
   * Self-healing image upload handler:
   * - Supports `gallery` (default: picks dummy image(s) from Gallery, multi-selecting if min > 1,
   *   and automatically falling back to Camera if Gallery fails),
   * - `camera` (uses emulator Camera),
   * - `mixed` (alternates Gallery and Camera across photo fields).
   */
  handleImageUpload(secState, slotIndex, label, initialCtrl) {
    // Prevent duplicate upload when a photo field's thumbnail scrolled above the viewport
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if (prevRec && prevRec.status === 'filled') {
      return false;
    }

    const required = parseRequiredPhotoCount(label);
    let currentThumbs = initialCtrl.thumbCount;

    if (currentThumbs >= required) {
      this.log(`[PRE-FILLED - SKIPPED] (image_upload) [${secState.title}] "${label}" = ${currentThumbs} photo(s)`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'image_upload',
        enteredValue: `${currentThumbs} photo(s) attached (pre-filled)`,
        status: 'pre_filled',
      });
      return false;
    }

    const useGallery =
      !this.galleryBroken &&
      initialCtrl.galleryBtn &&
      (this.photoMode === 'gallery' ||
        this.photoMode === 'gallery-fallback' ||
        (this.photoMode === 'mixed' && this.photoUploadIndex % 2 === 0));
    this.photoUploadIndex++;

    let mutated = false;
    let usedSource = useGallery ? 'Gallery' : 'Camera';

      // Prevent infinite retry loops if an upload button exists but never attaches a file/thumbnail
      let galleryAttempts = 0;
      let cameraAttempts = 0;
      const maxFailedAttempts = 2;
      let failedAttempts = 0;
      for (let safety = 0; safety < required + 2 && currentThumbs < required && failedAttempts < maxFailedAttempts; safety++) {
      // Re-dump fresh coordinates of this exact image_upload control
      let freshCtrl = null;
      for (let waitBtn = 0; waitBtn < 4; waitBtn++) {
        const { root } = this.dumpTree();
        const snap = extractFormSnapshot(root, this.screen);
        const matchedSec = snap.sections.find(s => this.resolveSectionKey(s) === secState.key);
        if (!matchedSec) break;
        const { aligned } = alignControlsToLabels(matchedSec, secState);
        const found = aligned.find(a => a.slotIndex === slotIndex && a.control.type === 'image_upload');
        if (found) {
          freshCtrl = found.control;
          currentThumbs = freshCtrl.thumbCount;
          if (currentThumbs >= required) break;
          const anchorBtn = freshCtrl.galleryBtn || freshCtrl.cameraBtn;
          if (anchorBtn && anchorBtn.bounds.y2 > snap.safeBottom - 20) {
            this.safeScroll('down', snap, 0.35);
            continue;
          }
          if (anchorBtn && anchorBtn.bounds.y1 < snap.safeTop + 10) {
            this.safeScroll('up', snap, 0.35);
            continue;
          }
          if (anchorBtn && !anchorBtn.clickable) {
            sleep(1200);
            continue;
          }
          break;
        }
        break;
      }

      if (currentThumbs >= required) break;
      if (!freshCtrl || (!freshCtrl.galleryBtn && !freshCtrl.cameraBtn)) {
        this.log(`WARN: Could not relocate Gallery/Camera button for "${label}"`);
        break;
      }

      const prevThumbs = currentThumbs;
      const neededNow = required - currentThumbs;
      const anchorBtn = freshCtrl.galleryBtn || freshCtrl.cameraBtn;
      const prevBtnY = anchorBtn.bounds.y1;

      const tryGalleryNow = useGallery && !this.galleryBroken && freshCtrl.galleryBtn && galleryAttempts < 1;
      if (tryGalleryNow) {
        galleryAttempts++;
        usedSource = 'Gallery';
        this.log(`Uploading ${neededNow} dummy photo(s) (${prevThumbs}/${required}) for [${secState.title}] "${label}" via Gallery...`);
        try {
          const picked = this.uploadPhotosViaGallery(freshCtrl.galleryBtn, neededNow);
          mutated = true;
          // Relocate the exact photo field in viewport (recovering from any BizTRAQ post-Gallery auto-scroll)
          // and verify thumbnails actually attached (waiting briefly for Flutter thumbnail decode if needed)
          let verifiedThumbCount = prevThumbs;
          let attachedOk = false;
          for (let verifyPoll = 0; verifyPoll < 3; verifyPoll++) {
            const loc = this.relocateControlInViewport(secState, slotIndex, 'image_upload', {
              maxAdjustments: verifyPoll === 0 ? 5 : 2,
            });
            const updatedCtrl = loc.found;
            if (updatedCtrl && updatedCtrl.thumbCount > prevThumbs) {
              verifiedThumbCount = updatedCtrl.thumbCount;
              attachedOk = true;
              break;
            }
            if (
              updatedCtrl &&
              prevThumbs === 0 &&
              updatedCtrl.galleryBtn &&
              updatedCtrl.galleryBtn.bounds.y1 - prevBtnY > 220
            ) {
              verifiedThumbCount = prevThumbs + picked;
              attachedOk = true;
              break;
            }
            if (verifyPoll < 2) sleep(900);
          }

          if (attachedOk) {
            currentThumbs = verifiedThumbCount;
            continue;
          }
          this.log(`WARN: Gallery selection did not show attached thumbnail for "${label}" after scroll recovery — self-healing fallback to Camera.`);
        } catch (err) {
          this.log(`WARN: Gallery upload failed for "${label}": ${err.message} — falling back to Camera.`);
          if (this.adb.getTopPackage() !== this.pkg) {
            this.adb.keyevent('KEYCODE_BACK');
            sleep(1000);
          }
        }
      }

      // Camera path (explicit camera mode, mixed mode, or self-healing fallback)
      if (!freshCtrl.cameraBtn || cameraAttempts >= required + 1) {
        failedAttempts++;
        break;
      }
      cameraAttempts++;
      usedSource = 'Camera';
      this.log(`Uploading photo ${prevThumbs + 1}/${required} for [${secState.title}] "${label}" via Camera...`);
      try {
        this.captureOnePhotoViaCamera(freshCtrl.cameraBtn);
      } catch (err) {
        failedAttempts++;
        this.log(`WARN: Camera capture failed for "${label}": ${err.message} — recovering...`);
        if (this.adb.getTopPackage() !== this.pkg) {
          this.adb.keyevent('KEYCODE_BACK');
          sleep(1000);
        }
        if (failedAttempts >= maxFailedAttempts) break;
        continue;
      }
      mutated = true;

      sleep(700);
      const camLoc = this.relocateControlInViewport(secState, slotIndex, 'image_upload', { maxAdjustments: 4 });
      if (camLoc.found) {
        if (camLoc.found.thumbCount > prevThumbs) {
          currentThumbs = camLoc.found.thumbCount;
        } else if (prevThumbs === 0 && camLoc.found.cameraBtn && camLoc.found.cameraBtn.bounds.y1 - prevBtnY > 220) {
          currentThumbs = prevThumbs + 1;
        } else {
          currentThumbs = Math.max(camLoc.found.thumbCount, prevThumbs + 1);
        }
      } else {
        currentThumbs = prevThumbs + 1;
      }
    }

    // Wait gently if a photo was just attached so BizTRAQ finishes shifting the card layout
    if (mutated) {
      sleep(450);
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'image_upload',
      enteredValue: `${currentThumbs} photo(s) attached via ${usedSource} (min ${required})`,
      status: currentThumbs >= required ? 'filled' : 'partial',
    });
    return mutated;
  }

  /**
   * Handles generic file/document upload buttons ("Upload File", "Choose File", "Attach File", "Browse").
   * Skips if an attachment is already pre-filled; otherwise picks dummy file from DocumentsUI / Photo Picker.
   */
  handleFileUpload(secState, slotIndex, label, ctrl) {
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if (prevRec && (prevRec.status === 'filled' || prevRec.status === 'pre_filled')) return false;

    if (ctrl.isFilled || !ctrl.enabled) {
      this.log(`[PRE-FILLED - SKIPPED] (file_upload) [${secState.title}] "${label}" = "${ctrl.value || 'already attached'}"`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'file_upload',
        enteredValue: ctrl.value || 'Pre-filled attachment',
        status: 'pre_filled',
      });
      return false;
    }

    if (!this.dummyImagesReady) {
      this.adb.ensureDummyGalleryImages(2);
      this.dummyImagesReady = true;
    }

    this.log(`Uploading dummy file for [${secState.title}] "${label}"...`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(1200);

    // Handle optional in-app chooser sheet ("Gallery" / "Files" / "Choose from device")
    let { root } = this.dumpTree();
    this.dismissPermissionDialogsIfAny(root);
    let all = flattenNodes(root);
    const chooserOption = all.find(
      n => n.clickable && /^(gallery|photos|files|choose file|browse|document|storage)$/i.test((n.desc || n.text).trim()),
    );
    if (chooserOption && this.adb.getTopPackage() === this.pkg) {
      this.adb.tap(chooserOption.bounds.cx, chooserOption.bounds.cy);
      sleep(1200);
      ({ root } = this.dumpTree());
      this.dismissPermissionDialogsIfAny(root);
      all = flattenNodes(root);
    }

    // If Photo Picker opened, reuse gallery tile selector; otherwise pick first dummy file in DocumentsUI
    const inPhotoPicker = all.some(n => /photopicker/i.test(n.pkg || ''));
    let uploadedName = '';
    if (inPhotoPicker) {
      const tiles = this.findGalleryPhotoTiles(root);
      if (tiles.length) {
        this.adb.tap(tiles[0].bounds.cx, tiles[0].bounds.cy);
        sleep(500);
        const { root: r2 } = this.dumpTree();
        const done = flattenNodes(r2).find(n => /^(done|add|select|ok)$/i.test((n.text || n.desc).trim()) && n.bounds.y1 > 1200);
        if (done) {
          const btn = done.clickable ? done : done.parent || done;
          this.adb.tap(btn.bounds.cx, btn.bounds.cy);
        }
        uploadedName = 'biztraq_dummy_1.png (Gallery)';
      }
    } else {
      const dummyEntry = all.find(
        n => /biztraq_dummy|test_sign|\.(pdf|png|jpe?g)$/i.test(`${n.text} ${n.desc}`) && n.bounds.y1 > 220,
      );
      const target = dummyEntry ? (dummyEntry.clickable ? dummyEntry : dummyEntry.parent || dummyEntry) : null;
      if (target) {
        uploadedName = (dummyEntry.text || dummyEntry.desc || 'dummy_file').trim();
        this.adb.tap(target.bounds.cx, target.bounds.cy);
      } else {
        // Fallback: pick first clickable file row in DocumentsUI list
        const row = all.find(
          n => n.clickable && n.bounds.y1 > 350 && n.bounds.y2 < this.screen.height - 150 && n.bounds.w > 250 && (n.text || n.desc),
        );
        if (row) {
          uploadedName = (row.text || row.desc).trim();
          this.adb.tap(row.bounds.cx, row.bounds.cy);
        }
      }
    }

    // Return safely to BizTRAQ
    for (let i = 0; i < 12; i++) {
      sleep(700);
      if (this.adb.getTopPackage() === this.pkg) break;
    }
    if (this.adb.getTopPackage() !== this.pkg) {
      this.adb.keyevent('KEYCODE_BACK');
      sleep(800);
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'file_upload',
      enteredValue: uploadedName || 'Dummy file uploaded',
      status: uploadedName ? 'filled' : 'unverified',
    });
    return Boolean(uploadedName);
  }

  /**
   * Selects the best radio option and self-heals if focus shift swallows the first tap.
   * Preserves already pre-selected radio buttons without modifying them.
   */
  handleRadioGroup(secState, slotIndex, label, ctrl) {
    if (ctrl.isFilled) {
      this.log(`[PRE-FILLED - SKIPPED] (radio_group) [${secState.title}] "${label}" = "${ctrl.selectedValue}"`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'radio_group',
        enteredValue: ctrl.selectedValue,
        status: 'pre_filled',
      });
      return false;
    }

    // Allow user override from --overrides JSON
    const override = this.findOverride(label);
    let targetOpt = null;
    if (override) {
      targetOpt = ctrl.options.find(o => o.label.toLowerCase() === String(override).toLowerCase());
    }
    if (!targetOpt) {
      for (const re of POSITIVE_RADIO_PRIORITY) {
        const hit = ctrl.options.find(o => re.test(o.label));
        if (hit) {
          targetOpt = hit;
          break;
        }
      }
    }
    if (!targetOpt) targetOpt = ctrl.options[0];
    if (!targetOpt) return false;

    const prevLabelCount = secState.labelLines.length;
    this.log(`Selecting radio "${targetOpt.label}" for [${secState.title}] "${label}"`);
    this.adb.tap(targetOpt.bounds.cx, targetOpt.bounds.cy);
    sleep(350);

    // Verify checked=true; self-heal if focus shift moved the viewport on first tap
    const { root } = this.dumpTree();
    const snap = extractFormSnapshot(root, this.screen);
    const matchedSec = snap.sections.find(s => this.resolveSectionKey(s) === secState.key);
    let confirmed = false;
    let conditionalExpanded = false;

    if (matchedSec) {
      if (matchedSec.labelLines.length > prevLabelCount) {
        conditionalExpanded = true;
        secState.labelLines = matchedSec.labelLines;
      }
      const { aligned } = alignControlsToLabels(matchedSec, secState);
      const updated = aligned.find(a => a.slotIndex === slotIndex && a.control.type === 'radio_group');
      if (updated && updated.control.isFilled) {
        confirmed = true;
      } else if (updated) {
        const retryOpt = updated.control.options.find(o => o.label === targetOpt.label) || updated.control.options[0];
        if (retryOpt) {
          this.log(`Self-healing retry radio tap for "${label}" at (${retryOpt.bounds.cx},${retryOpt.bounds.cy})`);
          this.adb.tap(retryOpt.bounds.cx, retryOpt.bounds.cy);
          sleep(400);
          const { root: r2 } = this.dumpTree();
          const s2 = extractFormSnapshot(r2, this.screen);
          const ms2 = s2.sections.find(s => this.resolveSectionKey(s) === secState.key);
          if (ms2 && ms2.labelLines.length > prevLabelCount) {
            conditionalExpanded = true;
            secState.labelLines = ms2.labelLines;
          }
          confirmed = true;
        }
      }
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'radio_group',
      enteredValue: targetOpt.label,
      status: confirmed ? 'filled' : 'unverified',
    });
    return conditionalExpanded;
  }

  /**
   * Fills an empty EditText with context-aware data, verifies the actual text in the field,
   * and safely dismisses the soft keyboard.
   * Preserves pre-filled or disabled EditTexts untouched; self-heals if tapping opens a Date/Time or Dropdown modal.
   */
  handleTextInput(secState, slotIndex, label, ctrl) {
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if ((ctrl.isFilled && ctrl.value) || ctrl.enabled === false || (prevRec && prevRec.status === 'filled' && ctrl.value)) {
      if (!prevRec) {
        this.log(`[PRE-FILLED - SKIPPED] (text_input) [${secState.title}] "${label}" = "${ctrl.value}"`);
      }
      this.recordField(secState, slotIndex, {
        label,
        type: 'text_input',
        enteredValue: ctrl.value,
        status: prevRec?.status === 'filled' ? 'filled' : 'pre_filled',
      });
      return false;
    }

    const value = this.findOverride(label) || generateFieldValue(label, ctrl.hint, secState.title);
    this.log(`Typing "${value}" into [${secState.title}] "${label}"`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(550);

    // Self-healing check: some Flutter Date/Time or Dropdown fields are backed by read-only EditText widgets
    // that open a modal picker instead of the soft keyboard when tapped!
    if (!this.adb.isKeyboardShown()) {
      const { root: modalRoot } = this.dumpTree();
      const modalAll = flattenNodes(modalRoot);
      const isDateOrTimeModal = modalAll.some(
        n => /select date|select time|mon|tue|wed|thu|fri|sat|sun|\bam\b|\bpm\b/i.test(`${n.desc} ${n.text}`),
      );
      const modalOk = modalAll.find(
        n => n.clickable && /^(ok|confirm|done|set|select)$/i.test((n.desc || n.text).trim()),
      );
      if (isDateOrTimeModal && modalOk) {
        this.log(`Self-healing: EditText "${label}" opened a Date/Time modal — confirming picker instead of typing.`);
        return this.confirmOpenDateTimeDialog(secState, slotIndex, label, 'datetime_picker');
      }
    }

    this.adb.typeText(value);
    sleep(500);
    this.adb.hideKeyboard();
    sleep(350);

    // Read back exact text stored in EditText (captures any IME autocorrect verbatim for accurate verification)
    let actualText = value;
    const { root } = this.dumpTree();
    const snap = extractFormSnapshot(root, this.screen);
    const matchedSec = snap.sections.find(s => this.resolveSectionKey(s) === secState.key);
    if (matchedSec) {
      const { aligned } = alignControlsToLabels(matchedSec, secState);
      const updated = aligned.find(a => a.slotIndex === slotIndex && a.control.type === 'text_input');
      if (updated && updated.control.value) {
        actualText = updated.control.value;
      }
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'text_input',
      enteredValue: actualText,
      status: 'filled',
    });
    return false;
  }

  /**
   * Handles clickable rich-text / WebView modal editors (e.g. "Tap to enter summary...", "Tap to enter note...").
   * Skips if already pre-filled; otherwise opens editor, types relevant text, and confirms via top-right Save/Checkmark.
   */
  handleRichTextInput(secState, slotIndex, label, ctrl) {
    const prevRec =
      secState.fieldsBySlot.get(slotIndex) ||
      [...this.fieldRecords.values()].find(
        r => r.section === secState.title && r.type === 'rich_text_input' && r.label === label && r.status === 'filled',
      );
    if ((ctrl.isFilled && ctrl.value) || ctrl.enabled === false || (prevRec && prevRec.status === 'filled')) {
      if (!prevRec) {
        this.log(`[PRE-FILLED - SKIPPED] (rich_text_input) [${secState.title}] "${label}" = "${ctrl.value}"`);
      }
      this.recordField(secState, slotIndex, {
        label,
        type: 'rich_text_input',
        enteredValue: ctrl.value || prevRec?.enteredValue || '',
        status: prevRec?.status === 'filled' ? 'filled' : 'pre_filled',
      });
      return false;
    }

    const value = this.findOverride(label) || generateFieldValue(label, '', secState.title);
    this.log(`Opening rich-text editor for [${secState.title}] "${label}" -> "${value}"`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(1500);

    // Wait for modal WebView or EditText editor to mount
    let editorNode = null;
    let editorRoot = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        ({ root: editorRoot } = this.dumpTree());
      } catch {
        sleep(700);
        continue;
      }
      const all = flattenNodes(editorRoot);
      editorNode =
        all.find(n => /WebView$/i.test(n.fullClass || n.cls) && n.bounds.h > 200) ||
        all.find(n => n.cls === 'EditText' && n.bounds.y1 > 200);
      if (editorNode) break;
      sleep(700);
    }

    if (editorNode) {
      const tapY = Math.min(editorNode.bounds.y1 + 140, editorNode.bounds.cy);
      this.adb.tap(editorNode.bounds.cx, tapY);
      sleep(600);
      this.adb.typeText(value);
      sleep(600);
      this.adb.hideKeyboard();
      sleep(450);

      // Tap top-right confirm/checkmark button in the modal editor header
      const { root: confirmRoot } = this.dumpTree();
      const hdr = findHeaderAndScrollView(confirmRoot, this.screen.height);
      const all = flattenNodes(confirmRoot);
      const saveBtn =
        hdr.saveButton ||
        all.find(
          n =>
            (n.cls === 'Button' || n.clickable) &&
            n.bounds.x1 > this.screen.width * 0.78 &&
            n.bounds.y2 <= Math.max(240, hdr.headerBottom + 20),
        );
      if (saveBtn) {
        this.adb.tap(saveBtn.bounds.cx, saveBtn.bounds.cy);
        sleep(1200);
      } else if (hdr.backButton) {
        this.adb.tap(hdr.backButton.bounds.cx, hdr.backButton.bounds.cy);
        sleep(1000);
      }
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'rich_text_input',
      enteredValue: value,
      status: editorNode ? 'filled' : 'unverified',
    });
    return Boolean(editorNode);
  }

  handleCheckbox(secState, slotIndex, label, ctrl) {
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if (prevRec && (prevRec.status === 'filled' || prevRec.status === 'pre_filled')) return false;

    if (ctrl.checked || ctrl.enabled === false) {
      this.log(`[PRE-FILLED - SKIPPED] (checkbox) [${secState.title}] "${label}" = ${ctrl.checked ? 'Checked' : 'Disabled'}`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'checkbox',
        enteredValue: ctrl.checked ? 'Checked' : 'Unchecked (disabled)',
        status: 'pre_filled',
      });
      return false;
    }
    this.log(`Checking checkbox [${secState.title}] "${label}"`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(300);
    this.recordField(secState, slotIndex, {
      label,
      type: 'checkbox',
      enteredValue: 'Checked',
      status: 'filled',
    });
    return false;
  }

  /**
   * Confirms an already-open 1-step (Date or Time) or 2-step (Date -> Time) picker dialog.
   */
  confirmOpenDateTimeDialog(secState, slotIndex, label, fieldType = 'date_picker') {
    let stepsConfirmed = 0;
    for (let modalStep = 0; modalStep < 2; modalStep++) {
      const { root } = this.dumpTree();
      const all = flattenNodes(root);
      const confirmBtn = all.find(
        n => n.clickable && /^(ok|confirm|done|set|next|select)$/i.test((n.desc || n.text).trim()),
      );
      const hasPickerUi = all.some(
        n => /select date|select time|mon|tue|wed|thu|fri|sat|sun|\bam\b|\bpm\b|hour|minute|calendar/i.test(`${n.desc} ${n.text}`),
      );
      if (confirmBtn && hasPickerUi) {
        this.log(`Confirming ${fieldType} step ${modalStep + 1} via "${confirmBtn.desc || confirmBtn.text}"`);
        this.adb.tap(confirmBtn.bounds.cx, confirmBtn.bounds.cy);
        stepsConfirmed++;
        sleep(650);
      } else {
        break;
      }
    }

    // Read back the newly populated value
    let observed = 'Selected default date/time';
    const { root: postRoot } = this.dumpTree();
    const postSnap = extractFormSnapshot(postRoot, this.screen);
    const matchedSec = postSnap.sections.find(s => this.resolveSectionKey(s) === secState.key);
    if (matchedSec) {
      const { aligned } = alignControlsToLabels(matchedSec, secState);
      const updated = aligned.find(a => a.slotIndex === slotIndex);
      if (updated && updated.control.value) observed = updated.control.value;
    }

    this.recordField(secState, slotIndex, {
      label,
      type: fieldType,
      enteredValue: observed,
      status: stepsConfirmed > 0 ? 'filled' : 'unverified',
    });
    return stepsConfirmed > 0;
  }

  /**
   * Handles Date, Date-Time, and Time picker fields.
   * Checks first if already pre-filled (e.g. `12-25-2026` or `2026-12-25 10:30 AM`) — if so, skips untouched.
   */
  handleDateTimePicker(secState, slotIndex, label, ctrl) {
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if (prevRec && (prevRec.status === 'filled' || prevRec.status === 'pre_filled' || prevRec.status === 'unverified')) {
      return false;
    }

    if (ctrl.isFilled || ctrl.enabled === false) {
      this.log(`[PRE-FILLED - SKIPPED] (${ctrl.type}) [${secState.title}] "${label}" = "${ctrl.value}"`);
      this.recordField(secState, slotIndex, {
        label,
        type: ctrl.type,
        enteredValue: ctrl.value,
        status: 'pre_filled',
      });
      return false;
    }

    this.log(`Opening empty ${ctrl.type} [${secState.title}] "${label}"`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(700);
    return this.confirmOpenDateTimeDialog(secState, slotIndex, label, ctrl.type);
  }

  handleDropdown(secState, slotIndex, label, ctrl) {
    const prevRec = secState.fieldsBySlot.get(slotIndex);
    if (prevRec && (prevRec.status === 'filled' || prevRec.status === 'skipped' || prevRec.status === 'pre_filled')) {
      return false;
    }

    if ((ctrl.isFilled && ctrl.value) || ctrl.enabled === false) {
      this.log(`[PRE-FILLED - SKIPPED] (dropdown) [${secState.title}] "${label}" = "${ctrl.value}"`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'dropdown_auto_filled',
        enteredValue: ctrl.value,
        status: 'pre_filled',
      });
      return false;
    }

    const { root: preRoot, sig: preSig } = this.dumpTree();
    const preHeader = findHeaderAndScrollView(preRoot, this.screen.height);

    this.log(`Opening empty dropdown [${secState.title}] "${label}"`);
    this.adb.tap(ctrl.bounds.cx, ctrl.bounds.cy);
    sleep(800);
    const { root, sig: postTapSig } = this.dumpTree();
    const postTapHeader = findHeaderAndScrollView(root, this.screen.height);
    const all = flattenNodes(root);

    // Self-healing: if tapping opened a cascading "Record Lookup — ..." dialog (e.g. Company -> Site -> OK),
    // resolve every cascading level dynamically until OK becomes enabled and confirm it!
    const isRecordLookup = all.some(n => /record lookup/i.test(`${n.desc} ${n.text}`));
    if (isRecordLookup) {
      return this.handleRecordLookupDialog(secState, slotIndex, label);
    }

    // Self-healing guard: if tapping the dropdown did NOT open any modal/popup/overlay
    // (e.g. a dependent dropdown waiting on a parent selection, or a read-only field),
    // never tap underlying form widgets as if they were dropdown options!
    const modalSignals = all.some(
      n =>
        n.cls === 'MenuItem' ||
        n.cls === 'Spinner' ||
        /^(done|no data found|no results)$/i.test((n.desc || n.text).trim()) ||
        /^search/i.test((n.hint || n.desc || n.text).trim()),
    );
    const formStillDirectlyBehind =
      Boolean(preHeader.title) && postTapHeader.title === preHeader.title && !modalSignals;
    if (postTapSig === preSig || formStillDirectlyBehind) {
      this.log(`Dropdown [${secState.title}] "${label}" did not open a picker overlay (dependent/read-only) — skipping.`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'dropdown',
        enteredValue: '(no picker opened)',
        status: 'skipped',
      });
      return false;
    }

    // Self-healing: if tapping a generic dropdown actually opened a Date / Date-Time / Time dialog, handle it cleanly!
    const dialogConfirm = all.find(
      n => n.clickable && /^(ok|confirm|done|set|select)$/i.test((n.desc || n.text).trim()),
    );
    const hasCalendarOrClock = all.some(
      n => /select date|select time|mon|tue|wed|thu|fri|sat|sun|\bam\b|\bpm\b/i.test(`${n.desc} ${n.text}`),
    );
    if (dialogConfirm && hasCalendarOrClock) {
      return this.confirmOpenDateTimeDialog(secState, slotIndex, label, 'datetime_picker');
    }

    const override = this.findOverride(label);
    const modalActionRe = /^(done|ok|apply|confirm|cancel|close|clear|select\.*|choose\.*|search\.*|save record|no data found)$/i;
    const candidates = all.filter(
      n =>
        n.clickable &&
        n.cls !== 'EditText' &&
        (n.desc || n.text) &&
        n.bounds.y1 > 240 &&
        n.bounds.y2 < this.screen.height - 140 &&
        !modalActionRe.test((n.desc || n.text).trim()) &&
        !isPlaceholderValue((n.desc || n.text).trim()),
    );
    const pick =
      (override && candidates.find(c => (c.desc || c.text).toLowerCase().includes(String(override).toLowerCase()))) ||
      candidates[0];

    let chosen = '';
    if (pick) {
      chosen = (pick.desc || pick.text).trim();
      this.log(`Selecting dropdown option "${chosen}" for [${secState.title}] "${label}"`);
      this.adb.tap(pick.bounds.cx, pick.bounds.cy);
      sleep(600);
    }

    // Self-healing: if a multi-select or searchable dropdown modal is still open (e.g. "DONE" / "OK" / "Apply" / "Cancel" button, or "No data found"),
    // confirm/dismiss it cleanly so we always return to the form!
    const { root: postPickRoot } = this.dumpTree();
    const postAll = flattenNodes(postPickRoot);
    const modalDoneBtn = postAll.find(
      n =>
        (n.cls === 'Button' || n.clickable) &&
        /^(done|ok|apply|confirm|select)$/i.test((n.desc || n.text).trim()) &&
        n.bounds.y1 > 400,
    );
    const modalCloseBtn = postAll.find(
      n =>
        (n.cls === 'Button' || n.clickable) &&
        /^(cancel|close|dismiss)$/i.test((n.desc || n.text).trim()) &&
        n.bounds.y1 > 400,
    );
    const hasNoData = postAll.some(n => /no data found|no results|no options/i.test(`${n.desc} ${n.text}`));

    if (modalDoneBtn) {
      this.log(`Confirming multi-select dropdown modal via "${modalDoneBtn.desc || modalDoneBtn.text}"`);
      this.adb.tap(modalDoneBtn.bounds.cx, modalDoneBtn.bounds.cy);
      sleep(700);
    } else if (hasNoData && modalCloseBtn) {
      this.log(`Dismissing empty dropdown modal via "${modalCloseBtn.desc || modalCloseBtn.text}"`);
      this.adb.tap(modalCloseBtn.bounds.cx, modalCloseBtn.bounds.cy);
      sleep(700);
    } else if (hasNoData || !pick) {
      const postHeader = findHeaderAndScrollView(postPickRoot, this.screen.height);
      if (!postHeader.title) {
        this.log('Closing dropdown overlay via KEYCODE_BACK (no options / no DONE button).');
        this.adb.keyevent('KEYCODE_BACK');
        sleep(600);
      } else {
        this.adb.hideKeyboard();
      }
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'dropdown',
      enteredValue: chosen || (hasNoData ? '(no options available)' : '(unchanged)'),
      status: chosen ? 'filled' : 'skipped',
    });
    return Boolean(chosen);
  }

  /**
   * Handles cascading "Record Lookup — ..." modal dialogs (e.g. Company -> Site -> OK on Stores,
   * Licenses & Permits, Store Assets, IT Assets). Iteratively selects each `Select...` dropdown
   * level until the `OK` button becomes enabled, then confirms `OK`.
   */
  handleRecordLookupDialog(secState, slotIndex, label, maxLevels = 4) {
    this.log(`Cascading "Record Lookup" dialog detected for [${secState.title}] "${label}" — selecting levels...`);
    const pickedValues = [];

    for (let level = 0; level < maxLevels; level++) {
      const { root } = this.dumpTree();
      const all = flattenNodes(root);

      // If the Record Lookup modal already closed after confirming selection, finish cleanly!
      const stillInLookup = all.some(n => /record lookup/i.test(`${n.desc} ${n.text}`));
      if (!stillInLookup && pickedValues.length > 0) {
        this.recordField(secState, slotIndex, {
          label,
          type: 'record_lookup',
          enteredValue: pickedValues.join(' → '),
          status: 'filled',
        });
        return true;
      }

      const okBtn = all.find(
        n => (n.cls === 'Button' || n.clickable) && /^ok$/i.test((n.desc || n.text).trim()),
      );
      const nextSelect = all.find(
        n => n.clickable && isPlaceholderValue((n.desc || n.text).trim()) && n.bounds.w > 200,
      );

      // If no more empty cascading dropdowns remain and OK is enabled, confirm!
      if (!nextSelect && okBtn && okBtn.enabled && okBtn.clickable) {
        this.log(`Confirming cascading Record Lookup via "OK" (${pickedValues.join(' -> ')})`);
        this.adb.tap(okBtn.bounds.cx, okBtn.bounds.cy);
        sleep(900);
        this.recordField(secState, slotIndex, {
          label,
          type: 'record_lookup',
          enteredValue: pickedValues.join(' → ') || 'Selected',
          status: 'filled',
        });
        return true;
      }

      if (!nextSelect) {
        if (okBtn && okBtn.enabled && okBtn.clickable) {
          this.adb.tap(okBtn.bounds.cx, okBtn.bounds.cy);
          sleep(900);
          this.recordField(secState, slotIndex, {
            label,
            type: 'record_lookup',
            enteredValue: pickedValues.join(' → ') || 'Selected',
            status: 'filled',
          });
          return true;
        }
        break;
      }

      // Open this cascading level's dropdown and poll briefly for async-loaded options
      this.adb.tap(nextSelect.bounds.cx, nextSelect.bounds.cy);
      let options = [];
      const modalActionRe = /^(done|ok|apply|confirm|cancel|close|clear|select\.*|choose\.*|search\.*|save record|no data found|dismiss)$/i;
      for (let waitOpt = 0; waitOpt < 5; waitOpt++) {
        sleep(waitOpt === 0 ? 1100 : 700);
        const { root: listRoot } = this.dumpTree();
        const listAll = flattenNodes(listRoot);
        const overlayScroll = listAll.find(n => n.cls === 'ScrollView' && n.bounds.y1 > 200);
        if (!overlayScroll) {
          continue; // Wait for the dropdown overlay ScrollView instead of scanning the background form
        }
        const searchPool = flattenNodes(overlayScroll);
        options = searchPool.filter(
          n =>
            n.clickable &&
            n.cls !== 'EditText' &&
            (n.desc || n.text) &&
            !modalActionRe.test((n.desc || n.text).trim()) &&
            !isPlaceholderValue((n.desc || n.text).trim()) &&
            !pickedValues.includes((n.desc || n.text).trim()) &&
            n.bounds.h >= 60 &&
            n.bounds.h <= 220 &&
            n.bounds.w > 200,
        );
        if (options.length > 0) break;
      }
      const override = this.findOverride(label);
      const chosenOpt =
        (override && options.find(o => (o.desc || o.text).toLowerCase().includes(String(override).toLowerCase()))) ||
        options.find(o => /beechnut/i.test(o.desc || o.text)) ||
        options.find(o => /northwest petroleum/i.test(o.desc || o.text)) ||
        options[0];
      if (!chosenOpt) {
        this.log('WARN: No selectable options in Record Lookup level — dismissing overlay.');
        this.adb.keyevent('KEYCODE_BACK');
        sleep(600);
        break;
      }
      const chosenText = (chosenOpt.desc || chosenOpt.text).trim();
      pickedValues.push(chosenText);
      this.log(`  Record Lookup level ${level + 1}: selecting "${chosenText}"`);
      this.adb.tap(chosenOpt.bounds.cx, chosenOpt.bounds.cy);
      sleep(1000);
    }

    // Final confirmation check if OK is now enabled
    const { root: finalRoot } = this.dumpTree();
    const finalAll = flattenNodes(finalRoot);
    const finalOk = finalAll.find(
      n => (n.cls === 'Button' || n.clickable) && /^ok$/i.test((n.desc || n.text).trim()),
    );
    if (finalOk && finalOk.enabled && finalOk.clickable) {
      this.adb.tap(finalOk.bounds.cx, finalOk.bounds.cy);
      sleep(900);
      this.recordField(secState, slotIndex, {
        label,
        type: 'record_lookup',
        enteredValue: pickedValues.join(' → ') || 'Selected',
        status: 'filled',
      });
      return true;
    }

    const cancelBtn = finalAll.find(
      n => (n.cls === 'Button' || n.clickable) && /^cancel$/i.test((n.desc || n.text).trim()),
    );
    if (cancelBtn) {
      this.adb.tap(cancelBtn.bounds.cx, cancelBtn.bounds.cy);
      sleep(600);
    }
    this.recordField(secState, slotIndex, {
      label,
      type: 'record_lookup',
      enteredValue: pickedValues.join(' → ') || '(not selected)',
      status: 'skipped',
    });
    return false;
  }

  /**
   * Self-healing signature handler: FIRST checks if a signature is already pre-filled (typed text
   * or existing dark ink pixels inside the inset canvas). If empty, draws a clean multi-stroke
   * signature inside the canvas box, verifies dark ink pixels via PNG pixel analysis,
   * and falls back to the `Type` signature tab if Draw fails to register ink.
   */
  handleSignature(secState, slotIndex, label, ctrl) {
    const existing = secState.fieldsBySlot.get(slotIndex);
    if (existing && (existing.status === 'filled' || existing.status === 'pre_filled')) return false;

    // Make sure the full signature pad (including Clear button) is in view
    let sigCtrl = ctrl;
    if (!sigCtrl.clearBtn || sigCtrl.bounds.y2 > this.screen.height - 60) {
      const { root } = this.dumpTree();
      const snap = extractFormSnapshot(root, this.screen);
      this.safeScroll('down', snap, 0.35);
      const { root: r2 } = this.dumpTree();
      const s2 = extractFormSnapshot(r2, this.screen);
      const matched = s2.sections.find(s => this.resolveSectionKey(s) === secState.key);
      const found = matched?.controls.find(c => c.type === 'signature');
      if (found) sigCtrl = found;
    }

    // Check if signature is already pre-filled (Typed text OR existing ink strictly inside inset canvas)
    const box = sigCtrl.canvasBounds;
    const innerBox = {
      x1: box.x1 + 26,
      y1: box.y1 + 26,
      x2: Math.max(box.x1 + 60, box.x2 - 26),
      y2: Math.max(box.y1 + 60, box.y2 - 26),
    };
    const preCheckPath = this.takeShot('signature_precheck');
    const preStats = decodePngRegionStats(preCheckPath, innerBox);
    const hasPreTyped = Boolean(sigCtrl.typeInput && sigCtrl.typeInput.text && sigCtrl.typeInput.text.trim());
    if (hasPreTyped || (preStats.supported && preStats.darkPixels > 180)) {
      const desc = hasPreTyped
        ? `Typed signature (${sigCtrl.typeInput.text.trim()})`
        : `Pre-filled signature (${preStats.darkPixels} dark px)`;
      this.log(`[PRE-FILLED - SKIPPED] (signature) [${secState.title}] "${label}" = ${desc}`);
      this.recordField(secState, slotIndex, {
        label,
        type: 'signature',
        enteredValue: desc,
        status: 'pre_filled',
      });
      return false;
    }

    // Ensure Draw tab is active
    if (sigCtrl.drawBtn && !sigCtrl.drawBtn.selected) {
      this.adb.tap(sigCtrl.drawBtn.bounds.cx, sigCtrl.drawBtn.bounds.cy);
      sleep(400);
    }

    const padX = Math.round((box.x2 - box.x1) * 0.14);
    const padY = Math.round((box.y2 - box.y1) * 0.22);
    const xL = box.x1 + padX;
    const xR = box.x2 - padX;
    const yT = box.y1 + padY;
    const yB = box.y2 - padY;
    const yM = Math.round((yT + yB) / 2);
    const w = xR - xL;

    const beforePath = this.takeShot('signature_before');
    const beforeStats = decodePngRegionStats(beforePath, innerBox);

    this.log(`Drawing signature inside [${box.x1},${box.y1}][${box.x2},${box.y2}]...`);
    // Multi-stroke realistic signature ("NWP" wave + underline)
    this.adb.swipe(xL, yB, xL + w * 0.14, yT, 220);
    sleep(150);
    this.adb.swipe(xL + w * 0.14, yT, xL + w * 0.34, yB, 220);
    sleep(150);
    this.adb.swipe(xL + w * 0.34, yB, xL + w * 0.56, yT + 20, 220);
    sleep(150);
    this.adb.swipe(xL + w * 0.56, yM, xR, yM - 25, 250);
    sleep(150);
    this.adb.swipe(xL + w * 0.08, yB + 15, xR - w * 0.08, yB + 10, 250);
    sleep(400);

    const afterPath = this.takeShot('signature_after');
    const afterStats = decodePngRegionStats(afterPath, innerBox);
    const inkDelta = afterStats.darkPixels - beforeStats.darkPixels;
    this.log(`Signature pixel check: before=${beforeStats.darkPixels}, after=${afterStats.darkPixels} (delta=+${inkDelta})`);

    let method = 'Drawn signature';
    let ok = inkDelta > 40 || (afterStats.checksum && afterStats.checksum !== beforeStats.checksum);

    // Self-healing fallback: switch to Type tab if Draw produced no visible ink
    if (!ok && sigCtrl.typeBtn) {
      this.log('Self-healing: Draw registered no ink — switching to Type signature mode.');
      this.adb.tap(sigCtrl.typeBtn.bounds.cx, sigCtrl.typeBtn.bounds.cy);
      sleep(500);
      const { root } = this.dumpTree();
      const all = flattenNodes(root);
      const sigInput = all.find(n => n.cls === 'EditText' && n.bounds.y1 >= sigCtrl.bounds.y1);
      if (sigInput) {
        this.adb.tap(sigInput.bounds.cx, sigInput.bounds.cy);
        sleep(300);
        this.adb.typeText('Support2');
        sleep(300);
        this.adb.hideKeyboard();
        method = 'Typed signature (Support2)';
        ok = true;
        this.takeShot('signature_typed_fallback');
      }
    }

    this.recordField(secState, slotIndex, {
      label,
      type: 'signature',
      enteredValue: `${method} (+${inkDelta} dark px)`,
      status: ok ? 'filled' : 'failed',
    });
    return false;
  }

  findOverride(label) {
    const l = String(label || '').toLowerCase();
    for (const [k, v] of Object.entries(this.overrides)) {
      if (l.includes(k.toLowerCase())) return v;
    }
    return null;
  }

  /**
   * Walks the entire form top-to-bottom, dynamically recognizing and filling every field.
   */
  fillFormTopToBottom({ scrollToTopFirst = true, maxScrollSteps = 80 } = {}) {
    if (scrollToTopFirst) {
      this.scrollToTop();
    }

    this.takeShot('form_start_top');
    let initialFormTitle = '';
    let prevSig = '';
    let bottomHits = 0;

    for (let step = 0; step < maxScrollSteps; step++) {
      let restartFrame = false;
      const { root, sig } = this.dumpTree();
      const snap = extractFormSnapshot(root, this.screen);
      if (step === 0 && snap.header.title) {
        initialFormTitle = snap.header.title;
      }

      // Guard: if an action button (e.g. bottom "Save Record") already saved and navigated back
      // to the module records list, stop filling/scrolling immediately instead of scrolling the list!
      const onRecordsList = flattenNodes(root).some(
        n => /\b\d+\s+of\s+\d+\s+records?\b/i.test(`${n.text} ${n.desc}`),
      );
      const headerChangedToList =
        snap.header.title &&
        ((initialFormTitle && snap.header.title !== initialFormTitle && !/^(add\b|new\b|edit\b|.*\/\s*new\b)/i.test(snap.header.title)) ||
          !/^(add\b|new\b|edit\b|.*\/\s*new\b)/i.test(snap.header.title));
      if (step > 0 && (onRecordsList || headerChangedToList)) {
        this.log(`Left the form (header="${snap.header.title}", listDetected=${onRecordsList}) — stopping scroll loop immediately.`);
        break;
      }

      if (step > 0 && sig === prevSig) {
        bottomHits++;
        if (bottomHits >= 2) {
          this.log(`Reached end of form after ${step} scroll steps.`);
          break;
        }
      } else {
        bottomHits = 0;
        prevSig = sig;
      }

      const isNearBottom = bottomHits >= 1;
      const effectiveBottom = isNearBottom ? this.screen.height - 60 : snap.safeBottom;

      for (const sec of snap.sections) {
        // Expand collapsed sections automatically (at most once per section title so we never toggle-collapse)
        if (sec.isCollapsed && sec.headerNode) {
          const expKey = sec.title || sec.sectionKey;
          if (!this.expandedSections.has(expKey)) {
            this.expandedSections.add(expKey);
            this.log(`Expanding collapsed section: "${sec.title}"`);
            this.adb.tap(sec.headerNode.bounds.cx, sec.headerNode.bounds.cy);
            sleep(500);
            restartFrame = true;
            break;
          }
          continue;
        }

        const secState = this.getOrCreateSectionState(sec);
        const alignedRes = alignControlsToLabels(sec, secState);
        const alignedList = Array.isArray(alignedRes) ? alignedRes : alignedRes.aligned;
        if (!Array.isArray(alignedRes)) {
          secState.lastOffset = alignedRes.offset;
        }

        // Self-healing slot-gap detector: if an auto-scroll or swipe jumped over 1+ unprocessed slots
        // within this section, nudge gently UP (up to 2 attempts per slot) to recover and fill those skipped fields.
        const visibleNonSigSlots = alignedList
          .filter(a => {
            if (a.slotIndex >= 1000 || a.control.bounds.h < 35) return false;
            if (a.control.type === 'image_upload' && a.control.cameraBtn && a.control.cameraBtn.bounds.y1 < snap.safeTop) {
              return false;
            }
            return a.control.bounds.y1 >= snap.safeTop - 10;
          })
          .map(a => a.slotIndex);
        if (visibleNonSigSlots.length > 0 && secState.maxProcessedSlot >= 0) {
          const minVisibleSlot = Math.min(...visibleNonSigSlots);
          if (minVisibleSlot > secState.maxProcessedSlot + 1) {
            let gapSlotToRecover = null;
            for (let s = secState.maxProcessedSlot + 1; s < minVisibleSlot; s++) {
              const attempts = secState.gapRecoveryAttempts.get(s) || 0;
              if (!secState.fieldsBySlot.has(s) && attempts < 2) {
                gapSlotToRecover = s;
                break;
              }
            }
            if (gapSlotToRecover !== null) {
              const nextAttempt = (secState.gapRecoveryAttempts.get(gapSlotToRecover) || 0) + 1;
              secState.gapRecoveryAttempts.set(gapSlotToRecover, nextAttempt);
              this.log(
                `Self-healing slot-gap recovery (attempt ${nextAttempt}/2): [${secState.title}] jumped from slot ${secState.maxProcessedSlot} to ${minVisibleSlot} — nudging UP to recover slot ${gapSlotToRecover}.`,
              );
              this.safeScroll('up', snap, 0.24, 760);
              restartFrame = true;
              break;
            }
          }
        }

        for (const item of alignedList) {
          const { control: ctrl, slotIndex, label } = item;

          // Skip controls clipped off the top or bottom of safe viewport (unless at very bottom)
          if (ctrl.bounds.h < 35) continue;
          if (ctrl.bounds.y1 < snap.safeTop - 10 && ctrl.type !== 'signature' && ctrl.type !== 'image_upload') continue;
          if (ctrl.bounds.y2 > effectiveBottom + 30 && ctrl.type !== 'signature') continue;
          if (ctrl.type === 'image_upload' && ctrl.cameraBtn && (ctrl.cameraBtn.bounds.y1 < snap.safeTop || ctrl.cameraBtn.bounds.y2 > effectiveBottom)) {
            // If an unprocessed photo field is clipped off the top edge, nudge up once to handle it cleanly
            if (
              !secState.fieldsBySlot.has(slotIndex) &&
              ctrl.cameraBtn.bounds.y1 < snap.safeTop &&
              !secState.nudgedSlots.has(`clip_${slotIndex}`)
            ) {
              secState.nudgedSlots.add(`clip_${slotIndex}`);
              this.log(`Post-scroll recovery: [${secState.title}] "${label}" clipped at top edge (y1=${ctrl.cameraBtn.bounds.y1}) — nudging UP.`);
              this.safeScroll('up', snap, 0.22, 740);
              restartFrame = true;
              break;
            }
            continue;
          }
          // If an unprocessed image_upload appears near the top edge with 0 visible thumbnails, its thumbnail
          // MIGHT have scrolled off the top edge OR it might genuinely be empty. Nudge UP once to check
          // cleanly instead of blindly skipping it!
          if (
            ctrl.type === 'image_upload' &&
            ctrl.thumbCount === 0 &&
            !secState.fieldsBySlot.has(slotIndex) &&
            ctrl.cameraBtn &&
            ctrl.cameraBtn.bounds.y1 < snap.safeTop + 340 &&
            !sec.hasHeaderVisible
          ) {
            if (!secState.nudgedSlots.has(slotIndex)) {
              secState.nudgedSlots.add(slotIndex);
              this.log(`Nudging UP briefly to verify whether [${secState.title}] "${label}" has a pre-filled thumbnail above viewport...`);
              this.safeScroll('up', snap, 0.22, 740);
              restartFrame = true;
              break;
            }
          }

          // Guard against half-clipped RadioGroup at the very top edge where "Yes" scrolled off-screen
          if (ctrl.type === 'radio_group' && ctrl.bounds.y1 <= snap.safeTop + 15 && ctrl.options.length < 2) {
            if (!secState.fieldsBySlot.has(slotIndex) && !secState.nudgedSlots.has(`radio_${slotIndex}`)) {
              secState.nudgedSlots.add(`radio_${slotIndex}`);
              this.log(`Post-scroll recovery: [${secState.title}] radio "${label}" clipped at top edge — nudging UP.`);
              this.safeScroll('up', snap, 0.18, 720);
              restartFrame = true;
              break;
            }
            continue;
          }
          if (ctrl.type === 'auto_filled') {
            this.recordField(secState, slotIndex, {
              label,
              type: 'auto_filled',
              enteredValue: ctrl.value,
              status: 'pre_filled',
            });
          } else if (ctrl.type === 'image_upload') {
            const mutated = this.handleImageUpload(secState, slotIndex, label, ctrl);
            if (mutated) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'file_upload') {
            const mutated = this.handleFileUpload(secState, slotIndex, label, ctrl);
            if (mutated) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'text_input') {
            this.handleTextInput(secState, slotIndex, label, ctrl);
          } else if (ctrl.type === 'rich_text_input') {
            const changed = this.handleRichTextInput(secState, slotIndex, label, ctrl);
            if (changed) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'radio_group') {
            const expanded = this.handleRadioGroup(secState, slotIndex, label, ctrl);
            if (expanded) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'checkbox') {
            this.handleCheckbox(secState, slotIndex, label, ctrl);
          } else if (ctrl.type === 'date_picker' || ctrl.type === 'datetime_picker' || ctrl.type === 'time_picker') {
            const changed = this.handleDateTimePicker(secState, slotIndex, label, ctrl);
            if (changed) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'dropdown') {
            const changed = this.handleDropdown(secState, slotIndex, label, ctrl);
            if (changed) {
              restartFrame = true;
              break;
            }
          } else if (ctrl.type === 'signature') {
            if (ctrl.bounds.y1 < this.screen.height - 250) {
              this.handleSignature(secState, slotIndex, label, ctrl);
            }
          }
        }

        if (restartFrame) break;
      }

      if (restartFrame) {
        prevSig = '';
        bottomHits = 0;
        continue;
      }

      // Refresh auto-calculated totals visible on screen after filling all radios on this viewport
      const { root: postRoot } = this.dumpTree();
      const postSnap = extractFormSnapshot(postRoot, this.screen);
      for (const sec of postSnap.sections) {
        const secState = this.getOrCreateSectionState(sec);
        const alignedRes = alignControlsToLabels(sec, secState);
        const alignedList = Array.isArray(alignedRes) ? alignedRes : alignedRes.aligned;
        for (const { control, slotIndex, label } of alignedList) {
          if (control.type === 'auto_filled' && control.value) {
            this.recordField(secState, slotIndex, {
              label,
              type: 'auto_filled',
              enteredValue: control.value,
              status: 'auto_filled',
            });
          }
        }
      }

      this.safeScroll('down', postSnap, 0.40, 820);
    }

    // Record top auto-filled fields (Date, Location, Total Result) only if Save button is in header (avoids bottom->top->bottom wasted scroll for footer Save buttons)
    // Wait up to 3s for any post-tap transition, then confirm we're still on the form before scrolling back to top
    const { root: bottomRoot } = this.dumpTree();
    const bottomHdr = findHeaderAndScrollView(bottomRoot, this.screen.height);
    const leftFormAlready =
      flattenNodes(bottomRoot).some(n => /\b\d+\s+of\s+\d+\s+records?\b/i.test(`${n.text} ${n.desc}`)) ||
      (bottomHdr.title && !/^(add\b|new\b|edit\b|.*\/\s*new\b)/i.test(bottomHdr.title));
    if (leftFormAlready) {
      this.takeShot('after_save_list');
      return extractFormSnapshot(bottomRoot, this.screen);
    }

    const hasFooterSaveBtn = flattenNodes(bottomRoot).some(
      n =>
        (n.cls === 'Button' || n.clickable) &&
        /^(save\s*&\s*close|save record|save|submit|create|update)$/i.test((n.desc || n.text).trim()) &&
        n.bounds.y1 > bottomHdr.headerBottom,
    );
    if (!bottomHdr.saveButton && hasFooterSaveBtn) {
      this.takeShot('before_save_bottom');
      return extractFormSnapshot(bottomRoot, this.screen);
    }

    // Scroll back to top to record final Total Result (100%) and top auto-filled fields (Date, Location)
    this.scrollToTop();
    const { root: topRoot } = this.dumpTree();
    const topSnap = extractFormSnapshot(topRoot, this.screen);
    for (const sec of topSnap.sections) {
      const secState = this.getOrCreateSectionState(sec);
      const alignedRes = alignControlsToLabels(sec, secState);
      const alignedList = Array.isArray(alignedRes) ? alignedRes : alignedRes.aligned;
      for (const { control, slotIndex, label } of alignedList) {
        if ((control.type === 'auto_filled' || control.type === 'dropdown') && control.value) {
          this.recordField(secState, slotIndex, {
            label,
            type: control.type === 'dropdown' ? 'dropdown_auto_filled' : 'auto_filled',
            enteredValue: control.value,
            status: 'auto_filled',
          });
        }
      }
    }
    this.takeShot('before_save_top');
    return topSnap;
  }

  /**
   * Locates the form's Save / Submit button either in the top header bar OR at the bottom of the ScrollView.
   */
  findSaveButtonAcrossForm() {
    let { root } = this.dumpTree();
    let header = findHeaderAndScrollView(root, this.screen.height);
    if (header.saveButton) {
      return { saveButton: header.saveButton, originalTitle: header.title };
    }

    const findBodySaveBtn = r =>
      flattenNodes(r).find(
        n =>
          (n.cls === 'Button' || n.clickable) &&
          /^(save\s*&\s*close|save record|save|submit|create|update)$/i.test((n.desc || n.text).trim()) &&
          n.bounds.y2 < this.screen.height - 40,
      );

    let bodyBtn = findBodySaveBtn(root);
    if (bodyBtn) return { saveButton: bodyBtn, originalTitle: header.title };

    // Scroll down to the bottom of the form to reveal footer Save/Submit buttons (e.g. "Save & Close")
    let prevSig = '';
    for (let i = 0; i < 16; i++) {
      const dump = this.dumpTree();
      const snap = extractFormSnapshot(dump.root, this.screen);
      bodyBtn = findBodySaveBtn(dump.root);
      if (bodyBtn) return { saveButton: bodyBtn, originalTitle: header.title };
      if (dump.sig === prevSig) break;
      prevSig = dump.sig;
      this.safeScroll('down', snap, 0.55, 600);
    }
    return { saveButton: null, originalTitle: header.title };
  }

  /**
   * Taps Save and waits for submission (supporting long multi-photo uploads, header or footer Save buttons, and validation self-healing).
   */
  saveFormWithRetry(maxRetries = 2) {
    // Guard: if a bottom action button inside fillFormTopToBottom already saved and left the form, report saved immediately
    const { root: preSaveRoot } = this.dumpTree();
    const preSaveHdr = findHeaderAndScrollView(preSaveRoot, this.screen.height);
    const alreadyOnList =
      flattenNodes(preSaveRoot).some(n => /\b\d+\s+of\s+\d+\s+records?\b/i.test(`${n.text} ${n.desc}`)) ||
      (preSaveHdr.title && !/^(add\b|new\b|edit\b|.*\/\s*new\b)/i.test(preSaveHdr.title));
    if (alreadyOnList) {
      this.log(`Already navigated to "${preSaveHdr.title}" — form was already saved, skipping duplicate Save.`);
      this.takeShot('after_save_list');
      return { saved: true, attempts: 1, errors: [] };
    }

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const { saveButton, originalTitle } = this.findSaveButtonAcrossForm();
      if (!saveButton) {
        throw new Error(`Save button not found in header or footer (title="${originalTitle}").`);
      }

      this.log(`Tapping "${saveButton.desc || saveButton.text || 'Save'}" (attempt ${attempt + 1}/${maxRetries + 1})...`);
      this.adb.tap(saveButton.bounds.cx, saveButton.bounds.cy);

      // Wait up to 90s (wall-clock deadline, NOT poll count) for upload/save completion, transient snackbars, dialogs, or validation errors
      let outcome = 'timeout';
      let errorMessages = [];
      const deadline = Date.now() + 90000;
      let pollIdx = 0;
      while (Date.now() < deadline) {
        sleep(pollIdx === 0 ? 700 : 900);
        pollIdx++;
        const { root: curRoot } = this.dumpTree();
        const curHeader = findHeaderAndScrollView(curRoot, this.screen.height);
        const curSnap = extractFormSnapshot(curRoot, this.screen);
        const all = flattenNodes(curRoot);

        // Check for success dialog/toast with OK button
        const okBtn = all.find(
          n => n.clickable && /^(ok|done|continue|close)$/i.test((n.text || n.desc).trim()),
        );
        const hasSuccessText = all.some(n => /\b(saved|created|submitted|success)\b/i.test(`${n.text} ${n.desc}`));
        if (okBtn && hasSuccessText) {
          this.log('Save success dialog detected — confirming OK.');
          this.takeShot('save_success_dialog');
          this.adb.tap(okBtn.bounds.cx, okBtn.bounds.cy);
          sleep(2000);
          outcome = 'saved';
          break;
        }

        // Check if we navigated back to the module records list (header changed away from Add/New form)
        if (curHeader.title && curHeader.title !== originalTitle && !/^(add\b|.*\/\s*new\b)/i.test(curHeader.title)) {
          this.log(`Navigated away from "${originalTitle}" to "${curHeader.title}" — Save succeeded!`);
          outcome = 'saved';
          break;
        }

        // Check for explicit validation errors, error dialogs, OR transient error snackbars (no OK button)
        const snackOrErr = all.find(n =>
          /\b(unexpected error|something went wrong|try again later|server error|failed to save|unable to save|error|failed|required|please fill|missing|minimum)\b/i.test(
            `${n.text} ${n.desc}`,
          ),
        );
        const isTransientSnack =
          snackOrErr &&
          /\b(unexpected error|something went wrong|try again later|server error|failed to save|unable to save)\b/i.test(
            `${snackOrErr.text} ${snackOrErr.desc}`,
          );
        if (curSnap.validationErrors.length > 0 || (okBtn && snackOrErr) || isTransientSnack) {
          errorMessages = [
            ...new Set([
              ...curSnap.validationErrors.map(e => e.text),
              ...(snackOrErr ? [(snackOrErr.text || snackOrErr.desc).trim()] : []),
            ]),
          ];
          this.log(`Validation/error detected on Save: ${errorMessages.join(' | ')}`);
          this.takeShot(`save_validation_attempt_${attempt + 1}`);
          if (okBtn) {
            this.adb.tap(okBtn.bounds.cx, okBtn.bounds.cy);
            sleep(600);
          }
          outcome = isTransientSnack ? 'server_error' : 'validation_error';
          break;
        }
      }

      if (outcome === 'saved') {
        sleep(2000);
        this.takeShot('after_save_list');
        return { saved: true, attempts: attempt + 1, errors: [] };
      }

      if (outcome === 'server_error') {
        this.log('Server/unexpected error snackbar detected — aborting blind retries to save time.');
        return { saved: false, attempts: attempt + 1, errors: errorMessages };
      }

      if (attempt < maxRetries) {
        this.log('Self-healing validation retry: scanning form top-to-bottom to repair any missed required fields...');
        this.fillFormTopToBottom({ scrollToTopFirst: true });
      } else {
        return { saved: false, attempts: attempt + 1, errors: errorMessages };
      }
    }
    return { saved: false, attempts: maxRetries + 1, errors: ['Save timed out'] };
  }

  /**
   * Reopens the newest saved record from the module list and verifies every field top-to-bottom.
   */
  reopenAndVerifyNewestRecord({ matchHints } = {}) {
    const now = new Date();
    const fmt = d => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return [`${y}-${m}-${day}`, `${m}-${day}-${y}`, `${m}/${day}/${y}`];
    };
    const yesterday = new Date(now.getTime() - 86400000);
    const dynamicDateTokens = [...fmt(now), ...fmt(yesterday)];
    const hints = matchHints || [...dynamicDateTokens, 'NWP Support2', 'Beechnut Qmart'];

    this.log('Locating newly saved record in records list...');
    // Wait for list skeleton to finish loading
    let listRoot = null;
    for (let i = 0; i < 8; i++) {
      const { root } = this.dumpTree();
      const all = flattenNodes(root);
      const hasRecords = all.some(n => /Created|Location|Date|records/i.test(`${n.text} ${n.desc}`));
      if (hasRecords) {
        listRoot = root;
        break;
      }
      sleep(1500);
    }

    if (!listRoot) {
      return { opened: false, reason: 'Records list did not finish loading.' };
    }

    // Check if newest record appears near the top; pull-to-refresh once if not
    const findTopRecordNode = root => {
      const all = flattenNodes(root);
      const cards = all
        .filter(n => n.bounds.y1 >= 260 && n.bounds.y2 <= 2100 && n.bounds.h >= 140 && n.bounds.w >= 700 && (n.clickable || n.desc.length > 20))
        .sort((a, b) => a.bounds.y1 - b.bounds.y1);
      const parseCreatedTs = s => {
        const m = String(s || '').match(/Created(?:\s+On)?:\s*(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s*(AM|PM)/i) ||
          String(s || '').match(/Created\s+(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s*(AM|PM)/i);
        if (!m) return 0;
        let hr = Number(m[4]);
        if (/PM/i.test(m[7]) && hr < 12) hr += 12;
        if (/AM/i.test(m[7]) && hr === 12) hr = 0;
        return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]), hr, Number(m[5]), Number(m[6])).getTime();
      };
      const matching = cards.filter(c => hints.some(h => `${c.text} ${c.desc}`.includes(h)));
      if (matching.length > 1) {
        const byNewest = [...matching].sort((a, b) => parseCreatedTs(`${b.text} ${b.desc}`) - parseCreatedTs(`${a.text} ${a.desc}`));
        if (parseCreatedTs(`${byNewest[0].text} ${byNewest[0].desc}`) > 0) return byNewest[0];
      }
      return matching[0] || cards[0] || null;
    };

    let topCard = findTopRecordNode(listRoot);
    const topCardText = topCard ? `${topCard.text} ${topCard.desc}` : '';
    const hasTodayDate = dynamicDateTokens.some(tok => topCardText.includes(tok));

    if (!hasTodayDate) {
      this.log('Top card does not show today date yet — performing pull-to-refresh...');
      this.adb.swipe(540, 650, 540, 1550, 600);
      sleep(3500);
      listRoot = this.dumpTree().root;
      topCard = findTopRecordNode(listRoot);
      this.takeShot('after_refresh_list');
    }

    if (!topCard) {
      return { opened: false, reason: 'Could not locate any record card in list.' };
    }

    const listHeaderTitle = findHeaderAndScrollView(listRoot, this.screen.height).title;
    this.log(`Tapping top record card at (${topCard.bounds.cx}, ${topCard.bounds.cy}): "${(topCard.desc || topCard.text).replace(/\n/g, ' | ').slice(0, 120)}"`);
    this.adb.tap(topCard.bounds.cx, topCard.bounds.cy);
    sleep(2500);

    // Check whether tapping opened detail/edit directly or expanded card action buttons (View / Edit)
    let curRoot = this.dumpTree().root;
    let curHeader = findHeaderAndScrollView(curRoot, this.screen.height);
    let openedMode = 'direct';

    if (curHeader.title === listHeaderTitle) {
      this.takeShot('record_card_expanded');
      const all = flattenNodes(curRoot);
      // Prefer View / Details; fall back to Edit (read-only inspection without tapping Save)
      const viewBtn = all.find(
        n => n.clickable && /\b(view|detail|preview|open)\b/i.test(`${n.desc} ${n.text}`) && n.bounds.y1 > 240,
      );
      const editBtn = all.find(
        n => n.clickable && /\b(edit|update)\b/i.test(`${n.desc} ${n.text}`) && n.bounds.y1 > 240,
      );
      // Also check unlabeled icon buttons inside the expanded card row
      const actionBtn = viewBtn || editBtn;
      if (actionBtn) {
        openedMode = viewBtn ? 'view' : 'edit_readonly';
        this.log(`Tapping expanded card action "${actionBtn.desc || actionBtn.text}" (${openedMode})...`);
        this.adb.tap(actionBtn.bounds.cx, actionBtn.bounds.cy);
        sleep(3000);
        curRoot = this.dumpTree().root;
        curHeader = findHeaderAndScrollView(curRoot, this.screen.height);
      } else {
        // Check if tapping chevron / inner card area opens it
        const clickableIcons = all.filter(
          n => n.clickable && n.bounds.y1 >= topCard.bounds.y1 && n.bounds.y2 <= topCard.bounds.y2 + 350 && n.bounds.w <= 180,
        );
        if (clickableIcons.length) {
          this.log(`Tapping icon action at (${clickableIcons[0].bounds.cx}, ${clickableIcons[0].bounds.cy})...`);
          this.adb.tap(clickableIcons[0].bounds.cx, clickableIcons[0].bounds.cy);
          sleep(3000);
          curRoot = this.dumpTree().root;
          curHeader = findHeaderAndScrollView(curRoot, this.screen.height);
        }
      }
    }

    // If the record opened on "Data View" (tiles: Details/Notes/Documents/Related Records),
    // automatically switch to the "Form View" tab so every persisted field can be audited!
    {
      const allOpened = flattenNodes(curRoot);
      const formViewTab = allOpened.find(
        n => (n.cls === 'Button' || n.clickable || n.focusable) && /^form\s*view$/i.test((n.desc || n.text).trim()),
      );
      if (formViewTab) {
        this.log('Record opened in Data View — switching to "Form View" tab to audit fields...');
        this.adb.tap(formViewTab.bounds.cx, formViewTab.bounds.cy);
        sleep(1800);
        curRoot = this.dumpTree().root;
      }
    }

    // Wait for opened record details to finish loading
    for (let w = 0; w < 6; w++) {
      const snap = extractFormSnapshot(curRoot, this.screen);
      const ctrlCount = snap.sections.reduce((acc, s) => acc + s.controls.length, 0);
      if (ctrlCount > 0) break;
      sleep(1500);
      curRoot = this.dumpTree().root;
    }

    this.takeShot('verify_01_top');
    this.log(`Opened saved record screen: "${curHeader.title}" (mode=${openedMode}). Auditing all fields...`);

    // Reset section scroll offsets for verification pass
    const verifyXmlDir = path.join(this.reportDir, 'verify_xml');
    fs.mkdirSync(verifyXmlDir, { recursive: true });
    const verifySectionOffsets = new Map();
    const verifyExpandedSections = new Set();
    const seenReopenTexts = new Set();
    let prevSig = '';
    let bottomHits = 0;
    let shotEvery = 0;

    for (let step = 0; step < 120; step++) {
      const { xml, root, sig } = this.dumpTree();
      fs.writeFileSync(path.join(verifyXmlDir, `verify_${String(step).padStart(2, '0')}.xml`), xml, 'utf8');
      const snap = extractFormSnapshot(root, this.screen);
      for (const n of flattenNodes(root)) {
        if (n.text && n.text.trim()) seenReopenTexts.add(n.text.trim());
        if (n.desc && n.desc.trim()) seenReopenTexts.add(n.desc.trim());
      }

      // Expand collapsed accordion sections on the reopened view screen so all persisted fields are verified
      let expandedVerifySec = false;
      for (const sec of snap.sections) {
        if (sec.isCollapsed && sec.headerNode) {
          const expKey = sec.title || sec.sectionKey;
          if (!verifyExpandedSections.has(expKey)) {
            verifyExpandedSections.add(expKey);
            this.log(`Expanding collapsed section on reopened screen: "${sec.title}"`);
            this.adb.tap(sec.headerNode.bounds.cx, sec.headerNode.bounds.cy);
            sleep(550);
            expandedVerifySec = true;
            break;
          }
        }
      }
      if (expandedVerifySec) {
        prevSig = '';
        bottomHits = 0;
        continue;
      }

      if (step > 0 && sig === prevSig) {
        bottomHits++;
        if (bottomHits >= 2) break;
      } else {
        bottomHits = 0;
        prevSig = sig;
      }

      if (shotEvery > 0 && shotEvery % 6 === 0) {
        this.takeShot(`verify_mid_${String(step).padStart(2, '0')}`);
      }
      shotEvery++;

      for (const sec of snap.sections) {
        const secState = this.getOrCreateSectionState(sec);
        const prevOff = verifySectionOffsets.get(secState.key) || 0;
        const alignRes = alignControlsToLabels(sec, { ...secState, lastOffset: prevOff });
        const alignedList = Array.isArray(alignRes) ? alignRes : alignRes.aligned;
        if (!Array.isArray(alignRes)) {
          verifySectionOffsets.set(secState.key, alignRes.offset);
        }

        for (const { control, slotIndex, label } of alignedList) {
          const fieldKey = `${secState.key}::${slotIndex}::${label}`;
          let rec = this.fieldRecords.get(fieldKey);
          if (!rec) {
            // Try matching by section + slotIndex + compatible control type if label wording slightly differs on view screen
            for (const r of this.fieldRecords.values()) {
              if (r.section === secState.title && r.slotIndex === slotIndex && typesCompatible(r.type, control.type)) {
                rec = r;
                break;
              }
            }
          }

          let observed = '';
          let passed = false;

          if (control.type === 'text_input' || control.type === 'rich_text_input') {
            observed = control.value || '';
            passed = rec
              ? observed === rec.enteredValue ||
                datesEquivalent(observed, rec.enteredValue) ||
                (observed.length > 0 && (rec.enteredValue.includes(observed) || observed.includes(rec.enteredValue)))
              : observed.length > 0;
          } else if (control.type === 'radio_group') {
            observed = control.selectedValue || '(none)';
            passed = rec ? observed === rec.enteredValue : Boolean(control.selectedValue);
          } else if (control.type === 'auto_filled' || control.type === 'dropdown' || control.type === 'date_picker' || control.type === 'datetime_picker' || control.type === 'time_picker') {
            observed = control.value || '';
            passed = rec
              ? observed === rec.enteredValue || datesEquivalent(observed, rec.enteredValue) || observed.length > 0
              : observed.length > 0;
          } else if (control.type === 'image_upload') {
            observed = `${control.thumbCount} thumbnail(s) visible`;
            passed = control.thumbCount >= 1;
          } else if (control.type === 'file_upload') {
            observed = control.value || (control.isFilled ? 'File attached' : 'No file visible');
            passed = control.isFilled;
          } else if (control.type === 'checkbox') {
            observed = control.checked ? 'Checked' : 'Unchecked';
            passed = control.checked;
          } else if (control.type === 'signature') {
            const sigShot = this.takeShot('verify_signature');
            const stats = decodePngRegionStats(sigShot, control.canvasBounds);
            observed = `Signature visible (${stats.darkPixels} dark px)`;
            passed = stats.darkPixels > 30 || Boolean(control.typeInput?.text);
          }

          if (rec && observed) {
            // Keep best observation across overlapping scroll frames
            if (!rec.verified || passed) {
              rec.reopenedValue = observed;
              rec.verified = passed;
            }
          } else if (!rec && observed) {
            this.fieldRecords.set(fieldKey, {
              key: fieldKey,
              section: secState.title,
              slotIndex,
              label,
              type: control.type,
              enteredValue: '(read from reopened record)',
              status: 'reopened_only',
              reopenedValue: observed,
              verified: passed,
            });
          }
        }
      }

      this.safeScroll('down', snap, 0.42, 820);
    }

    this.takeShot('verify_bottom');

    // Fallback text-presence reconciliation for fields rendered as static summary text on View screen
    for (const rec of this.fieldRecords.values()) {
      if (rec.verified === null && rec.type === 'text_input' && rec.enteredValue) {
        for (const t of seenReopenTexts) {
          if (t.includes(rec.enteredValue)) {
            rec.reopenedValue = rec.enteredValue;
            rec.verified = true;
            break;
          }
        }
      }
    }

    // Leave reopened record cleanly via header Back (NEVER tap Save!)
    const { root: endRoot } = this.dumpTree();
    const endHeader = findHeaderAndScrollView(endRoot, this.screen.height);
    if (endHeader.backButton) {
      this.adb.tap(endHeader.backButton.bounds.cx, endHeader.backButton.bounds.cy);
      sleep(1500);
    }

    return { opened: true, mode: openedMode, title: curHeader.title };
  }

  /**
   * Optional full-flow navigation from Launch -> Login -> Module Path -> "+" FAB.
   * Supports scrolling to off-screen module/sub-module tiles and optional `freshLogin`
   * when switching between separate client accounts (nwp / btt / triulta).
   */
  navigateToNewForm({ modulePath, username, password, freshLogin = false }) {
    if (freshLogin) {
      if (!username || !password) {
        throw new Error('freshLogin requested — provide stored client credentials or BIZTRAQ_USER and BIZTRAQ_PASS.');
      }
      this.log(`Clearing app session for clean switch to ${username}...`);
      this.adb.raw(['shell', 'pm', 'clear', this.pkg], { allowFail: true });
      sleep(1000);
    }

    this.adb.launchApp(this.pkg);
    sleep(3000);

    // Wait briefly for Login or Home, auto-dismissing Android ANR/permission prompts
    let root;
    let all = [];
    for (let i = 0; i < 12; i++) {
      ({ root } = this.dumpTree());
      all = flattenNodes(root);
      const waitBtn = all.find(
        n => n.clickable && /^wait$/i.test((n.text || n.desc).trim()) && /aerr_wait/i.test(n.resId || ''),
      );
      if (waitBtn) {
        this.adb.tap(waitBtn.bounds.cx, waitBtn.bounds.cy);
        sleep(1200);
        continue;
      }
      const allowBtn = all.find(
        n =>
          n.clickable &&
          /^(while using the app|only this time|allow|allow all|ok)$/i.test((n.text || n.desc).trim()) &&
          /permissioncontroller|packageinstaller/i.test(n.pkg || ''),
      );
      if (allowBtn) {
        this.adb.tap(allowBtn.bounds.cx, allowBtn.bounds.cy);
        sleep(1000);
        continue;
      }
      const onLogin = all.some(n => n.cls === 'Button' && /^login$/i.test(n.desc || n.text));
      const hasHomeOrNav = all.some(
        n => /^(open navigation menu|home|go home)$/i.test((n.desc || n.text).trim()),
      );
      if (onLogin || hasHomeOrNav) break;
      sleep(1200);
    }

    // Login if Login screen is shown
    const loginBtn = all.find(n => n.cls === 'Button' && /^login$/i.test(n.desc || n.text));
    if (loginBtn) {
      if (!username || !password) {
        throw new Error('App is on Login screen — provide stored client credentials or BIZTRAQ_USER and BIZTRAQ_PASS.');
      }
      const edits = all.filter(n => n.cls === 'EditText').sort((a, b) => a.bounds.y1 - b.bounds.y1);
      if (edits.length >= 2) {
        this.log(`Logging in as ${username}...`);
        this.adb.tap(edits[0].bounds.cx, edits[0].bounds.cy);
        sleep(400);
        this.adb.typeText(username);
        sleep(350);
        this.adb.hideKeyboard();
        sleep(400);
        const afterUser = flattenNodes(this.dumpTree().root);
        const passEdit =
          afterUser.find(n => n.cls === 'EditText' && n.password) ||
          afterUser.filter(n => n.cls === 'EditText').sort((a, b) => a.bounds.y1 - b.bounds.y1)[1];
        if (passEdit) {
          this.adb.tap(passEdit.bounds.cx, passEdit.bounds.cy);
          sleep(400);
          this.adb.typeText(password);
          sleep(350);
          this.adb.hideKeyboard();
          sleep(400);
        }
        const loginFresh =
          flattenNodes(this.dumpTree().root).find(n => n.cls === 'Button' && /^login$/i.test(n.desc || n.text)) || loginBtn;
        this.adb.tap(loginFresh.bounds.cx, loginFresh.bounds.cy);
        sleep(4500);
      }
    }

    // Follow module breadcrumb path e.g. "Operations > Walk the Store"
    // Scrolls down up to 8 times if a module/sub-module tile is below the fold.
    const steps = String(modulePath || '')
      .split('>')
      .map(s => s.trim())
      .filter(Boolean);

    for (const stepName of steps) {
      this.log(`Navigating to "${stepName}"...`);
      const exactRe = new RegExp(`^${stepName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      let found = null;
      let scrolledDown = 0;

      for (let attempt = 0; attempt < 10; attempt++) {
        ({ root } = this.dumpTree());
        all = flattenNodes(root);
        found = all.find(
          n => n.clickable && exactRe.test((n.desc || n.text).trim()),
        );
        if (found) break;

        if (scrolledDown < 8) {
          const prevXml = this.adb.dumpUiXml();
          this.adb.scrollDown({ distanceRatio: 0.45, durationMs: 650 });
          sleep(900);
          scrolledDown++;
          const nextXml = this.adb.dumpUiXml();
          if (prevXml === nextXml) break;
        } else {
          sleep(800);
        }
      }
      if (!found) {
        throw new Error(`Could not find navigation target "${stepName}" on screen.`);
      }
      this.adb.tap(found.bounds.cx, found.bounds.cy);
      sleep(3000);
    }

    // Tap '+' FAB to open Add Form
    for (let attempt = 0; attempt < 6; attempt++) {
      ({ root } = this.dumpTree());
      all = flattenNodes(root);
      const fab = all.find(
        n =>
          (n.cls === 'Button' || n.clickable) &&
          (n.bounds.x1 > this.screen.width * 0.72 && n.bounds.y1 > this.screen.height * 0.78 && n.bounds.w < 260 && n.bounds.h < 260),
      );
      if (fab) {
        this.log(`Tapping "+" Add Record FAB at (${fab.bounds.cx}, ${fab.bounds.cy})...`);
        this.adb.tap(fab.bounds.cx, fab.bounds.cy);
        sleep(2500);
        // Self-healing: if "Resume draft?" dialog appears, tap "Start New" for a clean test record
        const { root: afterFabRoot } = this.dumpTree();
        const startNewBtn = flattenNodes(afterFabRoot).find(
          n => n.clickable && /^start new$/i.test((n.desc || n.text).trim()),
        );
        if (startNewBtn) {
          this.log('Draft prompt detected — tapping "Start New" for a clean form.');
          this.adb.tap(startNewBtn.bounds.cx, startNewBtn.bounds.cy);
          sleep(1500);
          const { root: confirmRoot } = this.dumpTree();
          const deleteBtn = flattenNodes(confirmRoot).find(
            n => n.clickable && /^(delete|confirm|yes|ok)$/i.test((n.desc || n.text).trim()),
          );
          if (deleteBtn) {
            this.log('Confirming "Delete draft?" prompt...');
            this.adb.tap(deleteBtn.bounds.cx, deleteBtn.bounds.cy);
            sleep(3500);
          }
        }
        sleep(2500);
        return;
      }
      sleep(1500);
    }
    throw new Error('Could not locate "+" Add Record button on module list screen.');
  }

  writeReports(summary) {
    const fields = [...this.fieldRecords.values()];
    const payload = {
      timestamp: new Date().toISOString(),
      ...summary,
      observations: this.observations,
      screenshots: this.screenshots,
      stats: {
        totalFields: fields.length,
        verifiedPass: fields.filter(f => f.verified === true).length,
        verifiedFail: fields.filter(f => f.verified === false).length,
        unverified: fields.filter(f => f.verified === null).length,
      },
      fields,
    };

    const jsonPath = path.join(this.reportDir, 'report.json');
    fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');

    const mdLines = [
      `# BizTRAQ Dynamic Form Test Report`,
      ``,
      `- **Date:** ${payload.timestamp}`,
      `- **Save Result:** ${summary.saveResult?.saved ? 'PASS (Saved)' : 'FAIL'} (attempts: ${summary.saveResult?.attempts ?? 0})`,
      `- **Reopen Verification:** ${summary.verifyResult?.opened ? `Opened (${summary.verifyResult.mode})` : 'Not opened'}`,
      `- **Fields Logged:** ${payload.stats.totalFields} | **Verified Pass:** ${payload.stats.verifiedPass} | **Verified Fail:** ${payload.stats.verifiedFail} | **Unverified:** ${payload.stats.unverified}`,
      ``,
      `## Field-by-Field Results`,
      ``,
      `| Section | Field | Detected Type | Entered / Auto-Filled | Value After Reopen | Status |`,
      `|---|---|---|---|---|---|`,
    ];

    for (const f of fields) {
      const esc = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      const status = f.verified === true ? 'PASS' : f.verified === false ? 'FAIL' : f.status.toUpperCase();
      mdLines.push(`| ${esc(f.section)} | ${esc(f.label)} | \`${esc(f.type)}\` | ${esc(f.enteredValue)} | ${esc(f.reopenedValue ?? '—')} | ${status} |`);
    }

    if (this.observations.length) {
      mdLines.push('', '## Observations', '');
      for (const obs of this.observations) mdLines.push(`- ${obs}`);
    }

    const mdPath = path.join(this.reportDir, 'report.md');
    fs.writeFileSync(mdPath, mdLines.join('\n') + '\n', 'utf8');
    return { jsonPath, mdPath, payload };
  }
}

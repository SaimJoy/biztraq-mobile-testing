import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeMinimalPdf, writeMinimalPng } from './lib/adb.mjs';
import {
  alignControlsToLabels,
  datesEquivalent,
  DynamicFormEngine,
  normalizeDateString,
  typesCompatible,
} from './lib/form_engine.mjs';
import {
  extractFormSnapshot,
  generateFieldValue,
  isPlaceholderValue,
  parseRequiredPhotoCount,
  parseUiTree,
} from './lib/ui_parser.mjs';

const syntheticFormXml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]">
    <node class="android.view.View" content-desc="Add Ticket" bounds="[300,100][780,180]" />
    <node class="android.widget.Button" content-desc="Save Record" clickable="true" bounds="[940,85][1068,211]" />
    <node class="android.widget.ScrollView" scrollable="true" bounds="[0,235][1080,2400]">
      <node class="android.view.View" bounds="[0,235][1080,2400]">
        <node class="android.view.View" content-desc="TICKET DETAILS" clickable="true" bounds="[48,250][1032,370]" />

        <!-- 1. Pre-filled Date picker -->
        <node class="android.view.View" text="12-25-2026" clickable="true" enabled="true" bounds="[97,390][983,510]" />
        <!-- 2. Empty Date picker (placeholder MM-DD-YYYY) -->
        <node class="android.view.View" text="MM-DD-YYYY" clickable="true" enabled="true" bounds="[97,520][983,640]" />
        <!-- 3. Pre-filled Date-Time picker -->
        <node class="android.view.View" text="2026-12-25 10:30 AM" clickable="true" enabled="true" bounds="[97,650][983,770]" />
        <!-- 4. Empty Date-Time picker -->
        <node class="android.view.View" text="Select Date &amp; Time" clickable="true" enabled="true" bounds="[97,780][983,900]" />
        <!-- 5. Empty Time picker -->
        <node class="android.view.View" text="HH:MM" clickable="true" enabled="true" bounds="[97,910][983,1030]" />

        <!-- 6. Pre-filled Dropdown -->
        <node class="android.view.View" content-desc="Beechnut Qmart" clickable="true" enabled="true" bounds="[97,1040][983,1160]" />
        <!-- 7. Empty Dropdown -->
        <node class="android.view.View" content-desc="Select Priority" clickable="true" enabled="true" bounds="[97,1170][983,1290]" />

        <!-- 8. Pre-filled Text field -->
        <node class="android.widget.EditText" text="Existing ticket title" hint="Enter title" clickable="true" enabled="true" bounds="[97,1300][983,1420]" />
        <!-- 9. Empty Text field (hint only) -->
        <node class="android.widget.EditText" text="Maximum 227 characters" hint="Maximum 227 characters" clickable="true" enabled="true" bounds="[97,1430][983,1550]" />
        <!-- 10. Disabled/Auto-filled EditText -->
        <node class="android.widget.EditText" text="TKT-9001" clickable="false" enabled="false" bounds="[97,1560][983,1680]" />

        <!-- 11. Pre-selected RadioGroup -->
        <node class="android.widget.RadioGroup" bounds="[97,1690][983,1820]">
          <node class="android.widget.RadioButton" checkable="true" checked="true" clickable="true" bounds="[107,1690][233,1755]" />
          <node class="android.view.View" content-desc="Yes" clickable="true" bounds="[233,1700][310,1745]" />
          <node class="android.widget.RadioButton" checkable="true" checked="false" clickable="true" bounds="[107,1755][233,1820]" />
          <node class="android.view.View" content-desc="No" clickable="true" bounds="[233,1765][310,1810]" />
        </node>
        <!-- 12. Unselected RadioGroup -->
        <node class="android.widget.RadioGroup" bounds="[97,1830][983,1960]">
          <node class="android.widget.RadioButton" checkable="true" checked="false" clickable="true" bounds="[107,1830][233,1895]" />
          <node class="android.view.View" content-desc="Yes" clickable="true" bounds="[233,1840][310,1885]" />
          <node class="android.widget.RadioButton" checkable="true" checked="false" clickable="true" bounds="[107,1895][233,1960]" />
          <node class="android.view.View" content-desc="No" clickable="true" bounds="[233,1905][310,1950]" />
        </node>

        <!-- 13. Pre-checked CheckBox & 14. Unchecked CheckBox -->
        <node class="android.widget.CheckBox" content-desc="Notify manager" checkable="true" checked="true" clickable="true" enabled="true" bounds="[97,1970][200,2040]" />
        <node class="android.widget.CheckBox" content-desc="Confirm policy" checkable="true" checked="false" clickable="true" enabled="true" bounds="[97,2050][200,2120]" />

        <!-- 15. Image upload with 2 pre-attached thumbnails inside HorizontalScrollView -->
        <node class="android.view.View" bounds="[97,2130][983,2250]">
          <node class="android.widget.HorizontalScrollView" bounds="[97,2130][983,2250]">
            <node class="android.widget.ImageView" bounds="[97,2130][350,2250]" />
            <node class="android.widget.ImageView" bounds="[370,2130][620,2250]" />
          </node>
        </node>
        <node class="android.widget.Button" content-desc="Gallery" clickable="true" bounds="[97,2260][516,2320]" />
        <node class="android.widget.Button" content-desc="Camera" clickable="true" bounds="[564,2260][983,2320]" />

        <!-- 16. Generic File Upload (empty) -->
        <node class="android.widget.Button" content-desc="Upload File" clickable="true" enabled="true" bounds="[97,2330][983,2390]" />
      </node>
    </node>
  </node>
</hierarchy>`;

const snap = extractFormSnapshot(parseUiTree(syntheticFormXml), { width: 1080, height: 2400 });
assert.equal(snap.header.title, 'Add Ticket');
assert.equal(snap.sections.length, 1);
const c = snap.sections[0].controls;

// Verify exact type + pre-filled classification for every field type
assert.deepEqual(
  c.map(x => [x.type, x.isFilled, x.value || x.selectedValue || (x.thumbCount !== undefined ? `thumbs:${x.thumbCount}` : '')]),
  [
    ['date_picker', true, '12-25-2026'],
    ['date_picker', false, ''],
    ['datetime_picker', true, '2026-12-25 10:30 AM'],
    ['datetime_picker', false, ''],
    ['time_picker', false, ''],
    ['dropdown', true, 'Beechnut Qmart'],
    ['dropdown', false, ''],
    ['text_input', true, 'Existing ticket title'],
    ['text_input', false, ''],
    ['auto_filled', true, 'TKT-9001'],
    ['radio_group', true, 'Yes'],
    ['radio_group', false, ''],
    ['checkbox', true, ''],
    ['checkbox', false, ''],
    ['image_upload', true, 'thumbs:2'],
    ['file_upload', false, ''],
  ],
);

// Placeholder & value generator checks
assert.equal(isPlaceholderValue('Select Location'), true);
assert.equal(isPlaceholderValue('Type\nSelect...'), true);
assert.equal(isPlaceholderValue('Status\nActive'), false);
assert.equal(isPlaceholderValue('MM-DD-YYYY'), true);
assert.equal(isPlaceholderValue('Beechnut Qmart'), false);
assert.equal(parseRequiredPhotoCount('Attach at least 3 photos *'), 3);
assert.equal(generateFieldValue('Contact Email'), 'qa.automation@biztraq.com');
assert.equal(generateFieldValue('Phone Number'), '5551234567');
assert.equal(generateFieldValue('Note or Caption', '', 'DRIVEWAY'), 'Clean');
assert.equal(generateFieldValue('Notes', '', 'FRESH FOOD'), 'Good');
assert.equal(generateFieldValue('Comments', '', 'MAINTENANCE'), 'Good');
assert.equal(generateFieldValue('Type your Name *'), 'Support2');
assert.equal(generateFieldValue('Title *'), 'Checked');

// Dummy PNG & PDF generators
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'biztraq-test-'));
const png = writeMinimalPng(path.join(tmp, 'd.png'), 100, 80, [30, 100, 170]);
const pdf = writeMinimalPdf(path.join(tmp, 'd.pdf'), 'Test Doc');
assert.equal(fs.readFileSync(png).readUInt32BE(0), 0x89504e47);
assert.ok(fs.readFileSync(pdf, 'ascii').startsWith('%PDF-1.4'));

// Regression checks: date format normalization, type compatibility, empty-control alignment
assert.equal(normalizeDateString('12-26-2026'), '2026-12-26');
assert.equal(normalizeDateString('12/26/2026 02:30 PM'), '2026-12-26 02:30 PM');
assert.equal(datesEquivalent('12-26-2026', '2026-12-26'), true);
assert.equal(datesEquivalent('12-26-2026', '2026-12-25'), false);
assert.equal(typesCompatible('auto_filled', 'text_input'), true);
assert.equal(typesCompatible('radio_group', 'auto_filled'), false);

const emptyAligned = alignControlsToLabels({ title: 'EMPTY', controls: [], labelLines: ['A', 'B'], hasHeaderVisible: true }, null);
assert.deepEqual(emptyAligned, { aligned: [], offset: 0 });

// Regression check: post-Gallery scroll recovery relocates a slot that BizTRAQ auto-scrolled above viewport
const makeCardXml = (includeSlot0) => `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]">
    <node class="android.view.View" content-desc="Add Form" bounds="[300,100][780,180]" />
    <node class="android.widget.ScrollView" scrollable="true" bounds="[0,235][1080,2400]">
      <node class="android.view.View" content-desc="Take a photo of stalls *&#10;Notes&#10;Stalls clean?" bounds="[0,235][1080,2400]">
        ${includeSlot0 ? `
        <node class="android.widget.ImageView" bounds="[97,420][350,650]" />
        <node class="android.widget.Button" content-desc="Gallery" clickable="true" bounds="[97,670][516,760]" />
        <node class="android.widget.Button" content-desc="Camera" clickable="true" bounds="[564,670][983,760]" />
        ` : ''}
        <node class="android.widget.EditText" text="Checked ok" clickable="true" enabled="true" bounds="[97,900][983,1020]" />
        <node class="android.widget.RadioGroup" bounds="[97,1080][983,1240]">
          <node class="android.widget.RadioButton" checkable="true" checked="false" clickable="true" bounds="[107,1080][233,1150]" />
          <node class="android.view.View" content-desc="Yes" clickable="true" bounds="[233,1090][310,1140]" />
          <node class="android.widget.RadioButton" checkable="true" checked="false" clickable="true" bounds="[107,1160][233,1230]" />
          <node class="android.view.View" content-desc="No" clickable="true" bounds="[233,1170][310,1220]" />
        </node>
      </node>
    </node>
  </node>
</hierarchy>`;

let mockScrolledUp = false;
const mockAdb = {
  getScreenSize: () => ({ width: 1080, height: 2400 }),
  dumpUiXml: () => makeCardXml(mockScrolledUp),
  swipe: (_x1, y1, _x2, y2) => {
    if (y2 > y1) mockScrolledUp = true; // scrolled UP revealed slot 0
  },
  screencap: () => {},
};
const mockEngine = new DynamicFormEngine(mockAdb, { reportDir: path.join(tmp, 'rep'), logger: () => {} });
const initialSnap = extractFormSnapshot(parseUiTree(makeCardXml(false)), { width: 1080, height: 2400 });
const secState = mockEngine.getOrCreateSectionState(initialSnap.sections[0]);
const relocated = mockEngine.relocateControlInViewport(secState, 0, 'image_upload', { maxAdjustments: 3 });
assert.equal(mockScrolledUp, true);
assert.ok(relocated.found, 'Expected relocateControlInViewport to recover slot 0 after scrolling UP');
assert.equal(relocated.found.thumbCount, 1);

// Regression check: cross-module New Ticket layout (collapsed accordions, rich-text, [Camera, Gallery, Files], footer Save & Close)
const ticketXml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]">
    <node class="android.view.View" content-desc="All Assignments / New Ticket" bounds="[241,116][839,179]" />
    <node class="android.widget.ScrollView" scrollable="true" bounds="[0,235][1080,2400]">
      <node class="android.view.View" content-desc="Initial Note&#10;Attach Documents" bounds="[48,300][1032,1200]">
        <node class="android.view.View" content-desc="Documents &amp; Notes" clickable="true" bounds="[51,302][1029,447]" />
        <node class="android.view.View" content-desc="Tap to enter note..." clickable="true" bounds="[99,470][981,772]" />
        <node class="android.widget.Button" content-desc="Camera" clickable="true" bounds="[99,817][377,943]" />
        <node class="android.widget.Button" content-desc="Gallery" clickable="true" bounds="[401,817][679,943]" />
        <node class="android.widget.Button" content-desc="Files" clickable="true" bounds="[703,817][981,943]" />
      </node>
      <node class="android.view.View" content-desc="Start Date&#10;Due Date" bounds="[48,1220][1032,1650]">
        <node class="android.view.View" content-desc="Dates" clickable="true" bounds="[51,1222][1029,1340]" />
        <node class="android.view.View" text="12-26-2026" clickable="false" focusable="true" bounds="[99,1360][981,1480]" />
        <node class="android.view.View" text="" clickable="false" focusable="true" bounds="[99,1500][981,1620]" />
      </node>
      <node class="android.view.View" content-desc="Association" clickable="true" bounds="[48,1670][1032,1868]" />
      <node class="android.view.View" bounds="[48,1900][1032,2026]">
        <node class="android.widget.Button" content-desc="Cancel" clickable="true" bounds="[48,1900][516,2026]" />
        <node class="android.widget.Button" content-desc="Save &amp; Close" clickable="true" bounds="[564,1900][1032,2026]" />
      </node>
    </node>
  </node>
</hierarchy>`;
const ticketSnap = extractFormSnapshot(parseUiTree(ticketXml), { width: 1080, height: 2400 });
assert.equal(ticketSnap.sections.length, 3, 'Footer Cancel/Save row should be skipped as a non-field section');
assert.deepEqual(
  ticketSnap.sections[0].controls.map(x => [x.type, Boolean(x.galleryBtn), Boolean(x.cameraBtn), Boolean(x.filesBtn)]),
  [
    ['rich_text_input', false, false, false],
    ['image_upload', true, true, true],
  ],
);
assert.deepEqual(
  ticketSnap.sections[1].controls.map(x => [x.type, x.isFilled, x.value]),
  [
    ['auto_filled', true, '12-26-2026'],
    ['date_picker', false, ''],
  ],
);
assert.equal(ticketSnap.sections[2].title, 'Association');
assert.equal(ticketSnap.sections[2].isCollapsed, true);

// Regression check: transient error snackbar detection without OK button
const snackXml = `<?xml version='1.0' encoding='UTF-8' ?>
<hierarchy rotation="0">
  <node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]">
    <node class="android.view.View" content-desc="All Assignments / New Ticket" bounds="[241,116][839,179]" />
    <node class="android.view.View" content-desc="An unexpected error occurred. Please try again later." bounds="[48,2180][1032,2310]" />
  </node>
</hierarchy>`;
const snackSnap = extractFormSnapshot(parseUiTree(snackXml), { width: 1080, height: 2400 });
assert.equal(snackSnap.validationErrors.length, 1);
assert.match(snackSnap.validationErrors[0].text, /unexpected error/i);

// Regression check: cascading Record Lookup modal (Company -> Site -> OK enabled)
{
  let stage = 0; // 0: Company empty, 1: Company list, 2: Company set + Site empty, 3: Site list, 4: both set (OK enabled), 5: closed
  const lookupXml = () => {
    if (stage === 0) {
      return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]"><node class="android.view.View" content-desc="Record Lookup — Company" bounds="[168,963][912,1026]" /><node class="android.view.View" content-desc="Select..." clickable="true" enabled="true" bounds="[168,1122][912,1248]" /><node class="android.widget.Button" content-desc="OK" clickable="false" enabled="false" bounds="[786,1311][912,1437]" /></node></hierarchy>`;
    }
    if (stage === 1) {
      return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]"><node class="android.widget.ScrollView" bounds="[168,1425][912,2305]"><node class="android.view.View" content-desc="Northwest Petroleum" clickable="true" enabled="true" bounds="[168,1565][912,1705]" /></node></node></hierarchy>`;
    }
    if (stage === 2) {
      return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]"><node class="android.view.View" content-desc="Record Lookup — Company" bounds="[168,855][912,918]" /><node class="android.view.View" content-desc="Northwest Petroleum" clickable="true" enabled="true" bounds="[168,1014][912,1140]" /><node class="android.view.View" content-desc="Select..." clickable="true" enabled="true" bounds="[168,1230][912,1356]" /><node class="android.widget.Button" content-desc="OK" clickable="false" enabled="false" bounds="[786,1419][912,1545]" /></node></hierarchy>`;
    }
    if (stage === 3) {
      return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]"><node class="android.widget.ScrollView" bounds="[168,1425][912,2305]"><node class="android.view.View" content-desc="Beechnut Qmart" clickable="true" enabled="true" bounds="[168,1565][912,1705]" /></node></node></hierarchy>`;
    }
    if (stage === 4) {
      return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]"><node class="android.view.View" content-desc="Record Lookup — Company" bounds="[168,855][912,918]" /><node class="android.view.View" content-desc="Northwest Petroleum" clickable="true" enabled="true" bounds="[168,1014][912,1140]" /><node class="android.view.View" content-desc="Beechnut Qmart" clickable="true" enabled="true" bounds="[168,1230][912,1356]" /><node class="android.widget.Button" content-desc="OK" clickable="true" enabled="true" bounds="[786,1419][912,1545]" /></node></hierarchy>`;
    }
    return `<?xml version='1.0' encoding='UTF-8' ?><hierarchy rotation="0"><node class="android.widget.FrameLayout" package="com.triulta.biztraq" bounds="[0,0][1080,2400]" /></hierarchy>`;
  };
  const lookupAdb = {
    getScreenSize: () => ({ width: 1080, height: 2400 }),
    dumpUiXml: lookupXml,
    tap: () => {
      stage++;
    },
    screencap: () => {},
  };
  const lookupEngine = new DynamicFormEngine(lookupAdb, { reportDir: path.join(tmp, 'rl'), logger: () => {} });
  const rlSec = { key: 'id', title: 'Identification', fieldsBySlot: new Map() };
  const ok = lookupEngine.handleRecordLookupDialog(rlSec, 0, 'Store Name *');
  assert.equal(ok, true);
  assert.equal(stage, 5, 'Expected OK button to be tapped once both cascading levels were selected');
  const saved = [...lookupEngine.fieldRecords.values()][0];
  assert.equal(saved.type, 'record_lookup');
  assert.equal(saved.enteredValue, 'Northwest Petroleum → Beechnut Qmart');
}

fs.rmSync(tmp, { recursive: true, force: true });

console.log('ALL 16 FIELD-TYPE, PRE-FILLED GUARD & SCROLL-RECOVERY ASSERTIONS PASSED!');

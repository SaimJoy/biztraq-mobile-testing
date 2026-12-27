#!/usr/bin/env node
/**
 * BizTRAQ Client Module & Sub-Module Discovery Script
 *
 * Signs into a client account (from gitignored `scripts/config/clients.local.json`),
 * enumerates every top-level module on the Home dashboard (plus bottom tabs / drawer),
 * taps into each module to discover all sub-modules, and writes a JSON map.
 *
 * Usage:
 *   node scripts/discover_modules.mjs --client btt --out reports/modules_btt.json
 *   node scripts/discover_modules.mjs --client triulta --out reports/modules_triulta.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { AdbClient, sleep } from './lib/adb.mjs';
import { resolveCredentials } from './lib/clients.mjs';
import { findHeaderAndScrollView, flattenNodes, parseUiTree } from './lib/ui_parser.mjs';

const PKG = 'com.triulta.biztraq';

function getArg(args, name, def = '') {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
}

function dump(adb) {
  const xml = adb.dumpUiXml();
  return parseUiTree(xml);
}

function extractTiles(root, screen) {
  const header = findHeaderAndScrollView(root, screen.height);
  const all = flattenNodes(root);
  const ignoreRe = /^(home|contact|company|open navigation menu|go home|back|logout|sign out|login|settings|profile|notifications?)$/i;
  return all
    .filter(
      n =>
        n.clickable &&
        (n.desc || n.text) &&
        !ignoreRe.test((n.desc || n.text).trim()) &&
        n.bounds.y1 >= header.headerBottom - 5 &&
        n.bounds.y2 <= screen.height - 190 &&
        n.bounds.w >= 180 &&
        n.bounds.h >= 120,
    )
    .map(n => ({
      name: (n.desc || n.text).trim(),
      bounds: n.bounds,
    }))
    .filter((item, idx, arr) => arr.findIndex(x => x.name === item.name) === idx);
}

function extractDrawerItems(root, screen) {
  const all = flattenNodes(root);
  const ignoreRe = /^(logout|sign out|dismiss|close|back|cancel|ok)$/i;
  return all
    .filter(
      n =>
        n.clickable &&
        (n.desc || n.text) &&
        !ignoreRe.test((n.desc || n.text).trim()) &&
        n.bounds.x2 <= Math.round(screen.width * 0.85) &&
        n.bounds.y1 >= 180 &&
        n.bounds.h >= 60 &&
        n.bounds.h <= 220,
    )
    .map(n => (n.desc || n.text).trim())
    .filter((name, idx, arr) => name && arr.indexOf(name) === idx);
}

function waitForHomeOrLogin(adb, maxAttempts = 20) {
  for (let i = 0; i < maxAttempts; i++) {
    const root = dump(adb);
    const all = flattenNodes(root);
    // Auto-dismiss Android ANR ("System UI isn't responding" -> "Wait") or runtime permission prompts
    const waitBtn = all.find(
      n => n.clickable && /^wait$/i.test((n.text || n.desc).trim()) && /aerr_wait/i.test(n.resId || ''),
    );
    if (waitBtn) {
      adb.tap(waitBtn.bounds.cx, waitBtn.bounds.cy);
      sleep(1500);
      continue;
    }
    const allowBtn = all.find(
      n =>
        n.clickable &&
        /^(while using the app|only this time|allow|allow all|ok)$/i.test((n.text || n.desc).trim()) &&
        /permissioncontroller|packageinstaller/i.test(n.pkg || ''),
    );
    if (allowBtn) {
      adb.tap(allowBtn.bounds.cx, allowBtn.bounds.cy);
      sleep(1000);
      continue;
    }
    const onLogin = all.some(n => n.cls === 'Button' && /^login$/i.test((n.desc || n.text).trim()));
    if (onLogin) return { state: 'login', root };
    const hasHome = all.some(n => /^(open navigation menu)$/i.test((n.desc || n.text).trim()) || /^(home)$/i.test((n.desc || n.text).trim()));
    if (hasHome) return { state: 'home', root };
    sleep(1500);
  }
  return { state: 'unknown', root: dump(adb) };
}

function loginClean(adb, creds) {
  console.log(`Clearing app session for clean login as ${creds.label} (${creds.username})...`);
  adb.raw(['shell', 'pm', 'clear', PKG], { allowFail: true });
  sleep(1000);
  adb.launchApp(PKG);
  sleep(3500);

  let st = waitForHomeOrLogin(adb);
  if (st.state !== 'login') {
    throw new Error(`Expected login screen, got state="${st.state}"`);
  }

  const all = flattenNodes(st.root);
  const edits = all.filter(n => n.cls === 'EditText').sort((a, b) => a.bounds.y1 - b.bounds.y1);
  const loginBtn = all.find(n => n.cls === 'Button' && /^login$/i.test((n.desc || n.text).trim()));
  if (edits.length < 2 || !loginBtn) {
    throw new Error('Could not locate username/password/Login controls on login screen.');
  }

  adb.tap(edits[0].bounds.cx, edits[0].bounds.cy);
  sleep(400);
  adb.typeText(creds.username);
  sleep(350);
  adb.hideKeyboard();
  sleep(400);

  // Re-dump after hiding keyboard so Password coordinates are never shifted
  const afterUser = flattenNodes(dump(adb));
  const passField =
    afterUser.find(n => n.cls === 'EditText' && n.password) ||
    afterUser.filter(n => n.cls === 'EditText').sort((a, b) => a.bounds.y1 - b.bounds.y1)[1];
  if (!passField) {
    throw new Error('Could not relocate password field on login screen.');
  }
  adb.tap(passField.bounds.cx, passField.bounds.cy);
  sleep(400);
  adb.typeText(creds.password);
  sleep(350);
  adb.hideKeyboard();
  sleep(400);

  const loginBtnFresh =
    flattenNodes(dump(adb)).find(n => n.cls === 'Button' && /^login$/i.test((n.desc || n.text).trim())) || loginBtn;
  adb.tap(loginBtnFresh.bounds.cx, loginBtnFresh.bounds.cy);
  sleep(4500);

  st = waitForHomeOrLogin(adb, 16);
  if (st.state !== 'home') {
    throw new Error(`Login did not reach Home screen for ${creds.username} (state="${st.state}")`);
  }
  return st.root;
}

function main() {
  const args = process.argv.slice(2);
  const clientName = getArg(args, '--client');
  const serial = getArg(args, '--serial', '');
  const adbPath = getArg(args, '--adb', '');
  const outPath = path.resolve(getArg(args, '--out', `reports/modules_${clientName || 'active'}.json`));
  const skipLogin = args.includes('--current');

  const adb = new AdbClient({
    adbPath: adbPath || undefined,
    serial: serial || undefined,
  });
  const screen = adb.getScreenSize();

  let creds = { label: 'active', username: '(current session)', password: '' };
  let homeRoot;
  if (skipLogin) {
    homeRoot = dump(adb);
  } else {
    if (!clientName) {
      throw new Error('Pass --client <name> (e.g. btt, triulta) or --current');
    }
    creds = resolveCredentials({ clientName });
    homeRoot = loginClean(adb, creds);
  }

  const allHome = flattenNodes(homeRoot);
  const bottomTabs = allHome
    .filter(n => n.clickable && (n.desc || n.text) && n.bounds.y1 >= screen.height - 260)
    .map(n => (n.desc || n.text).trim())
    .filter((v, i, a) => v && a.indexOf(v) === i);

  // Scroll Home if needed to collect all top-level module tiles
  const homeModules = [];
  let prevSig = '';
  for (let s = 0; s < 4; s++) {
    const r = s === 0 ? homeRoot : dump(adb);
    const tiles = extractTiles(r, screen);
    for (const t of tiles) {
      if (!homeModules.some(m => m.name === t.name)) homeModules.push(t);
    }
    const sig = tiles.map(t => t.name).join('|');
    if (sig === prevSig) break;
    prevSig = sig;
    if (tiles.length < 4) break;
    adb.swipe(screen.width / 2, screen.height * 0.75, screen.width / 2, screen.height * 0.3, 500);
    sleep(700);
  }

  // Return to top of Home
  if (homeModules.length >= 4) {
    adb.swipe(screen.width / 2, screen.height * 0.35, screen.width / 2, screen.height * 0.85, 400);
    sleep(600);
  }

  // Open navigation drawer once to record drawer items (close via scrim tap, NOT KEYCODE_BACK)
  let drawerItems = [];
  const navBtn = flattenNodes(dump(adb)).find(
    n => n.clickable && /open navigation menu/i.test((n.desc || n.text).trim()),
  );
  if (navBtn) {
    adb.tap(navBtn.bounds.cx, navBtn.bounds.cy);
    sleep(900);
    drawerItems = extractDrawerItems(dump(adb), screen);
    adb.tap(screen.width - 40, Math.round(screen.height * 0.5));
    sleep(900);
  }

  // Helper: scroll Home back to top cleanly
  const scrollHomeTop = () => {
    let prev = '';
    for (let i = 0; i < 6; i++) {
      const r = dump(adb);
      const sig = extractTiles(r, screen).map(t => t.name).join('|');
      if (sig === prev) break;
      prev = sig;
      adb.swipe(screen.width / 2, screen.height * 0.3, screen.width / 2, screen.height * 0.85, 350);
      sleep(500);
    }
  };

  // Helper: find a Home tile by scrolling top->bottom up to 6 steps
  const findHomeTile = name => {
    let cur = extractTiles(dump(adb), screen).find(t => t.name === name);
    if (cur) return cur;
    scrollHomeTop();
    for (let i = 0; i < 7; i++) {
      cur = extractTiles(dump(adb), screen).find(t => t.name === name);
      if (cur) return cur;
      adb.swipe(screen.width / 2, screen.height * 0.78, screen.width / 2, screen.height * 0.25, 450);
      sleep(650);
    }
    return null;
  };

  // Helper: ensure we are back on Home dashboard (tap Home tab if needed)
  const ensureOnHome = () => {
    for (let i = 0; i < 3; i++) {
      const r = dump(adb);
      const all = flattenNodes(r);
      const onHome = all.some(n => /open navigation menu/i.test((n.desc || n.text).trim()));
      if (onHome) return true;
      const backBtn = findHeaderAndScrollView(r, screen.height).backButton;
      if (backBtn) {
        adb.tap(backBtn.bounds.cx, backBtn.bounds.cy);
        sleep(1200);
        continue;
      }
      const homeTab = all.find(n => n.clickable && /^home$/i.test((n.desc || n.text).trim()) && n.bounds.y1 > screen.height - 260);
      if (homeTab) {
        adb.tap(homeTab.bounds.cx, homeTab.bounds.cy);
        sleep(1200);
        continue;
      }
      adb.keyevent('KEYCODE_BACK');
      sleep(1200);
    }
    return false;
  };

  // Tap into each top-level module and map all sub-modules
  const modulesMap = [];
  for (const mod of homeModules) {
    console.log(`Inspecting module "${mod.name}"...`);
    ensureOnHome();
    const target = findHomeTile(mod.name);
    if (!target) {
      modulesMap.push({ name: mod.name, subModules: [], note: 'tile not found on home scroll' });
      continue;
    }
    adb.tap(target.bounds.cx, target.bounds.cy);
    sleep(2000);

    const subRoot = dump(adb);
    const subHdr = findHeaderAndScrollView(subRoot, screen.height);
    const subAll = flattenNodes(subRoot);
    const isRecordsList = subAll.some(n => /\b\d+\s+of\s+\d+\s+records?\b/i.test(`${n.text} ${n.desc}`));
    let subModules = [];
    if (!isRecordsList) {
      const seen = new Set();
      let lastSig = '';
      for (let s = 0; s < 5; s++) {
        const sr = s === 0 ? subRoot : dump(adb);
        const stiles = extractTiles(sr, screen);
        for (const st of stiles) {
          if (!seen.has(st.name)) {
            seen.add(st.name);
            subModules.push(st.name);
          }
        }
        const sig = stiles.map(t => t.name).join('|');
        if (sig === lastSig || stiles.length < 4) break;
        lastSig = sig;
        adb.swipe(screen.width / 2, screen.height * 0.78, screen.width / 2, screen.height * 0.25, 450);
        sleep(650);
      }
    }

    modulesMap.push({
      name: mod.name,
      headerTitle: subHdr.title || '',
      isDirectRecordsList: isRecordsList,
      subModules,
    });

    ensureOnHome();
  }

  const result = {
    discoveredAt: new Date().toISOString(),
    client: clientName || 'active',
    label: creds.label,
    username: creds.username,
    bottomTabs,
    drawerItems,
    modules: modulesMap,
  };

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
  console.log(`\nSaved module map -> ${outPath}`);
  console.log(JSON.stringify(result, null, 2));
}

main();

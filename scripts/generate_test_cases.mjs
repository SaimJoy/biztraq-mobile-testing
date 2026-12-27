#!/usr/bin/env node
/**
 * Generates / refreshes `scripts/registry/test_cases.json`, `TEST_CASES.md`, and `FAILED_REPORTS.md`
 * from `CLIENT_MODULES.md`.
 *
 * Idempotent: existing IDs, statuses, run timestamps, report paths, aliases, profiles,
 * and notes are preserved across re-runs.
 *
 * Usage:
 *   node scripts/generate_test_cases.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CATALOG_MD_PATH,
  DEFAULT_FAILED_REPORTS_PATH,
  DEFAULT_REGISTRY_PATH,
  normalizeQuery,
  normalizeStatus,
  REPO_ROOT,
  renderFailedReportsMarkdown,
  renderSubmoduleMarkdown,
  saveRegistry,
  tokenize,
} from './lib/test_case_registry.mjs';

const CLIENT_MODULES_PATH = path.resolve(REPO_ROOT, 'CLIENT_MODULES.md');

const CLIENT_PREFIX = {
  nwp: 'NWP',
  btt: 'BTT',
  triulta: 'TRI',
};

const CLIENT_DISPLAY = {
  nwp: 'NWP',
  btt: 'BTT',
  triulta: 'Triulta',
};

/**
 * Historical test metadata carried forward from TEST_CASES.md so legacy IDs
 * (TC-004, TC-010, TC-012, etc.) continue to resolve seamlessly.
 */
const SEED_OVERRIDES = {
  'nwp|operations|stores': {
    aliases: ['TC-010', 'nwp-stores'],
    status: 'PASSED',
    summary: '',
    notes: 'Cascading Record Lookup verified (TC-009).',
  },
  'nwp|operations|licenses and permits': {
    aliases: ['TC-012', 'nwp-licenses'],
    status: 'PENDING',
    notes: 'Ready for clean re-run after Select... placeholder & Record Lookup fixes.',
  },
  'nwp|operations|store asset': {
    aliases: ['TC-013', 'nwp-store-assets'],
    status: 'PENDING',
  },
  'nwp|operations|it asset': {
    aliases: ['TC-014', 'nwp-it-assets'],
    status: 'PENDING',
  },
  'nwp|operations|tickets': {
    aliases: ['TC-008', 'TC-015', 'nwp-tickets'],
    status: 'FAILED',
    issueFile: 'issues/ISSUE_new_ticket_save_unexpected_error.md',
    summary: 'Save & Close shows transient red snackbar "An unexpected error occurred. Please try again later." Deferred as separate testcase.',
    notes: 'Blocked by Save & Close unexpected error. Deferred as separate testcase.',
  },
  'nwp|operations|walk the store': {
    aliases: ['TC-004', 'TC-002', 'TC-003', 'nwp-walk', 'walk-the-store'],
    profile: 'walk_the_store',
    status: 'PASSED',
    summary: '',
    notes: '',
  },
};

function makeKey(client, moduleName, subModule) {
  return `${String(client).toLowerCase()}|${normalizeQuery(moduleName)}|${normalizeQuery(subModule)}`;
}

function buildKeywords(client, moduleName, subModule, directList) {
  const set = new Set();
  const addPhrase = p => {
    const clean = String(p || '').trim().toLowerCase();
    if (clean) set.add(clean);
    const norm = normalizeQuery(p);
    if (norm) set.add(norm);
    for (const tok of tokenize(p)) {
      if (tok.length >= 2) set.add(tok);
    }
  };
  addPhrase(client);
  addPhrase(CLIENT_DISPLAY[client] || client);
  addPhrase(moduleName);
  addPhrase(subModule);
  addPhrase(`${client} ${subModule}`);
  addPhrase(`${moduleName} ${subModule}`);
  if (directList) addPhrase('direct list');
  return [...set];
}

export function parseClientModulesMarkdown(mdText) {
  const lines = mdText.split(/\r?\n/);
  const entries = [];
  let currentClient = '';
  let currentClientName = '';

  for (const line of lines) {
    const clientMatch = line.match(/^##\s+\d+\.\s+([A-Za-z0-9_-]+)\s*\(`([^`]+)`/);
    if (clientMatch) {
      currentClientName = clientMatch[1].trim();
      currentClient = clientMatch[2].trim().toLowerCase();
      continue;
    }

    if (!currentClient || !line.startsWith('|')) continue;
    if (/^\|\s*Module\s*\|/i.test(line) || /^\|\s*-+/.test(line)) continue;

    const cols = line.split('|').slice(1, -1).map(s => s.trim());
    if (cols.length < 2) continue;

    const rawModuleCol = cols[0];
    const rawSubCol = cols[1];

    const moduleMatch = rawModuleCol.match(/\*\*([^*]+)\*\*/);
    const moduleName = (moduleMatch ? moduleMatch[1] : rawModuleCol).replace(/\*.*?\*/g, '').trim();
    const moduleHasTypo = /\*\(sic\)\*/i.test(rawModuleCol);

    // Special case 1: Direct list (e.g. Project Management › Construction Project)
    const directListMatch = rawSubCol.match(/Direct list:\s*([^)*]+)/i);
    if (directListMatch) {
      const fullPath = directListMatch[1].replace(/`/g, '').trim();
      const parts = fullPath.split(/[›>]/).map(s => s.trim()).filter(Boolean);
      const subName = parts.length > 1 ? parts[parts.length - 1] : moduleName;
      entries.push({
        client: currentClient,
        clientName: currentClientName,
        module: moduleName,
        subModule: subName,
        modulePath: moduleName,
        directList: true,
        needsDiscovery: false,
        hasTypo: moduleHasTypo,
        rawNote: `Opens directly into ${parts.join(' › ')} list (no submenu step).`,
      });
      continue;
    }

    // Special case 2: Needs manual re-check during discovery
    if (/Needs manual re-check/i.test(rawSubCol)) {
      const cleanNote = rawSubCol.replace(/^\*\(|\)\*$/g, '').trim();
      entries.push({
        client: currentClient,
        clientName: currentClientName,
        module: moduleName,
        subModule: moduleName,
        modulePath: moduleName,
        directList: false,
        needsDiscovery: true,
        hasTypo: moduleHasTypo,
        rawNote: cleanNote,
      });
      continue;
    }

    // Normal backtick-quoted sub-module list (track optional trailing `*(sic)*` typo marker)
    const subRegex = /`([^`]+)`(\s*\*\(sic\)\*)?/g;
    let m;
    while ((m = subRegex.exec(rawSubCol)) !== null) {
      const subName = m[1].trim();
      const subHasTypo = Boolean(m[2]);
      entries.push({
        client: currentClient,
        clientName: currentClientName,
        module: moduleName,
        subModule: subName,
        modulePath: `${moduleName} > ${subName}`,
        directList: false,
        needsDiscovery: false,
        hasTypo: moduleHasTypo || subHasTypo,
        rawNote: '',
      });
    }
  }

  return entries;
}

export function generateRegistry({
  clientModulesPath = CLIENT_MODULES_PATH,
  registryPath = DEFAULT_REGISTRY_PATH,
  catalogPath = DEFAULT_CATALOG_MD_PATH,
  failedReportsPath = DEFAULT_FAILED_REPORTS_PATH,
  writeFiles = true,
} = {}) {
  const mdText = fs.readFileSync(clientModulesPath, 'utf8');
  // Domain rule: "Walk the Store" belongs only to NWP — never incorporate it for BTT or other clients.
  const discovered = parseClientModulesMarkdown(mdText).filter(
    item => !(item.client !== 'nwp' && /^walk the store$/i.test(item.subModule)),
  );

  let existingCases = [];
  if (fs.existsSync(registryPath)) {
    const old = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
    existingCases = Array.isArray(old.testCases) ? old.testCases : [];
  }

  const existingByKey = new Map();
  const maxSeqByPrefix = new Map();
  for (const tc of existingCases) {
    existingByKey.set(makeKey(tc.client, tc.module, tc.subModule), tc);
    const idMatch = String(tc.id || '').match(/^([A-Z]+)-(\d+)$/);
    if (idMatch) {
      const prev = maxSeqByPrefix.get(idMatch[1]) || 0;
      maxSeqByPrefix.set(idMatch[1], Math.max(prev, Number(idMatch[2])));
    }
  }

  const nextIdFor = client => {
    const prefix = CLIENT_PREFIX[client] || client.toUpperCase().slice(0, 3);
    const next = (maxSeqByPrefix.get(prefix) || 0) + 1;
    maxSeqByPrefix.set(prefix, next);
    return `${prefix}-${String(next).padStart(3, '0')}`;
  };

  const testCases = discovered.map(item => {
    const key = makeKey(item.client, item.module, item.subModule);
    const existing = existingByKey.get(key);
    const seed = SEED_OVERRIDES[key] || {};
    const inferredProfile =
      item.client === 'nwp' && /^walk the store$/i.test(item.subModule) ? 'walk_the_store' : 'default';

    const notePieces = [];
    if (item.rawNote) notePieces.push(item.rawNote);
    if (item.hasTypo) notePieces.push(`App UI typo preserved: "${item.modulePath}".`);
    if (seed.notes) notePieces.push(seed.notes);

    const id = existing?.id || nextIdFor(item.client);
    const mergedAliases = [...new Set([...(existing?.aliases || []), ...(seed.aliases || [])])];

    return {
      id,
      aliases: mergedAliases,
      client: item.client,
      clientName: item.clientName || CLIENT_DISPLAY[item.client] || item.client.toUpperCase(),
      module: item.module,
      subModule: item.subModule,
      modulePath: item.modulePath,
      title: `Open ${item.subModule} form, input relevant data, and save/submit`,
      profile: existing?.profile || seed.profile || inferredProfile,
      photoMode: existing?.photoMode || 'gallery',
      directList: item.directList,
      needsDiscovery: item.needsDiscovery,
      keywords: buildKeywords(item.client, item.module, item.subModule, item.directList),
      status: normalizeStatus(existing?.status || seed.status || 'PENDING'),
      summary: existing?.summary ?? seed.summary ?? '',
      notes: existing?.notes || notePieces.join(' '),
      issueFile: existing?.issueFile || seed.issueFile || null,
      lastRunAt: existing?.lastRunAt || null,
      lastReport: existing?.lastReport || null,
    };
  });

  const registry = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    source: 'CLIENT_MODULES.md',
    testCases,
  };

  if (writeFiles) {
    saveRegistry(registry, registryPath);
    fs.writeFileSync(catalogPath, renderSubmoduleMarkdown(registry), 'utf8');
    fs.writeFileSync(failedReportsPath, renderFailedReportsMarkdown(registry), 'utf8');
  }

  return registry;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const registry = generateRegistry();
  const byClient = {};
  for (const tc of registry.testCases) {
    byClient[tc.client] = (byClient[tc.client] || 0) + 1;
  }
  console.log(`Generated ${registry.testCases.length} sub-module test cases:`, byClient);
  console.log(`Registry:       ${DEFAULT_REGISTRY_PATH}`);
  console.log(`Catalog:        ${DEFAULT_CATALOG_MD_PATH}`);
  console.log(`Failed Reports: ${DEFAULT_FAILED_REPORTS_PATH}`);
}

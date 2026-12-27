#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateRegistry } from './generate_test_cases.mjs';
import {
  DEFAULT_REGISTRY_PATH,
  loadRegistry,
  normalizeStatus,
  resolveTestCases,
  updateTestCaseResult,
} from './lib/test_case_registry.mjs';

const registry = loadRegistry(DEFAULT_REGISTRY_PATH);
assert.ok(registry.testCases.length >= 150, `Expected 150+ test cases, got ${registry.testCases.length}`);

// 0. Status normalization strictly uses PASSED / FAILED / PENDING
assert.equal(normalizeStatus('PASS'), 'PASSED');
assert.equal(normalizeStatus('PASSED'), 'PASSED');
assert.equal(normalizeStatus('FAIL'), 'FAILED');
assert.equal(normalizeStatus('FAILED'), 'FAILED');
assert.equal(normalizeStatus('PARTIAL'), 'FAILED');
assert.equal(normalizeStatus('PENDING'), 'PENDING');
assert.equal(normalizeStatus('BLOCKED'), 'PENDING');
for (const tc of registry.testCases) {
  assert.ok(['PASSED', 'FAILED', 'PENDING'].includes(tc.status), `Unexpected status ${tc.status} on ${tc.id}`);
}

// 1. Exact ID match
let res = resolveTestCases('NWP-002', registry.testCases);
assert.equal(res.mode, 'exact_id');
assert.equal(res.matches.length, 1);
assert.equal(res.matches[0].subModule, 'Licenses & Permits');

// 2. Case-insensitive ID match
res = resolveTestCases('nwp-006', registry.testCases);
assert.equal(res.mode, 'exact_id');
assert.equal(res.matches[0].profile, 'walk_the_store');

// 3. Legacy alias match (TC-012 -> NWP-002, TC-010 -> NWP-001, TC-004 -> NWP-006)
res = resolveTestCases('TC-012', registry.testCases);
assert.equal(res.mode, 'exact_alias');
assert.equal(res.matches[0].id, 'NWP-002');

res = resolveTestCases('TC-010', registry.testCases);
assert.equal(res.mode, 'exact_alias');
assert.equal(res.matches[0].id, 'NWP-001');

res = resolveTestCases('TC-004', registry.testCases);
assert.equal(res.mode, 'exact_alias');
assert.equal(res.matches[0].id, 'NWP-006');

// 4. Keyword + typo normalization ("btt store operations profiles" -> BTT Store Opearations > Store Profiles)
res = resolveTestCases('btt store operations profiles', registry.testCases);
assert.equal(res.mode, 'all_tokens');
assert.equal(res.matches[0].client, 'btt');
assert.equal(res.matches[0].subModule, 'Store Profiles');
assert.equal(res.matches[0].profile, 'default');

// 5. Typo normalization for "triulta it asset"
res = resolveTestCases('triulta it asset', registry.testCases);
assert.ok(res.matches.some(m => m.client === 'triulta' && m.subModule === 'IT Assest'));
assert.ok(res.matches.some(m => m.client === 'triulta' && m.subModule === 'IT Assets'));

// 6. Client-filtered exact submodule lookup
res = resolveTestCases('fleet', registry.testCases, { client: 'triulta' });
assert.equal(res.matches.length, 1);
assert.equal(res.matches[0].modulePath, 'SLP Asset Management > Fleet');

// 7. Walk the Store exists ONLY under NWP (never BTT or other clients)
res = resolveTestCases('walk the store', registry.testCases);
assert.equal(res.mode, 'exact_submodule');
assert.equal(res.matches.length, 1, 'Walk the Store must exist only under NWP');
assert.equal(res.matches[0].id, 'NWP-006');
assert.equal(res.matches[0].client, 'nwp');
assert.ok(
  !registry.testCases.some(tc => tc.client !== 'nwp' && (/walk the store/i.test(tc.subModule) || tc.profile === 'walk_the_store')),
  'No non-NWP client may include Walk the Store',
);

// 8. Special cases parsed properly
const projMgmt = registry.testCases.find(tc => tc.client === 'btt' && tc.module === 'Project Management');
assert.ok(projMgmt, 'BTT Project Management should exist');
assert.equal(projMgmt.directList, true);
assert.equal(projMgmt.modulePath, 'Project Management');
assert.equal(projMgmt.subModule, 'Construction Project');

const triEmp = registry.testCases.find(tc => tc.client === 'triulta' && tc.module === 'Employee');
const triCrm = registry.testCases.find(tc => tc.client === 'triulta' && tc.module === 'CRM-new');
assert.equal(triEmp?.needsDiscovery, true);
assert.equal(triEmp?.status, 'PENDING');
assert.equal(triCrm?.needsDiscovery, true);
assert.equal(triCrm?.status, 'PENDING');

// 9. No duplicate IDs
const ids = registry.testCases.map(tc => tc.id);
assert.equal(new Set(ids).size, ids.length, 'Test case IDs must be unique');

// 10. Status-only unified TEST_CASES.md + separate FAILED_REPORTS.md + generator idempotency (in temp directory)
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'biztraq-reg-test-'));
try {
  const tmpReg = path.join(tmpDir, 'test_cases.json');
  const tmpCat = path.join(tmpDir, 'TEST_CASES.md');
  const tmpFail = path.join(tmpDir, 'FAILED_REPORTS.md');

  const first = generateRegistry({ registryPath: tmpReg, catalogPath: tmpCat, failedReportsPath: tmpFail, writeFiles: true });
  const targetId = first.testCases.find(t => t.client === 'btt' && t.subModule === 'Lead Generation').id;

  // Record a failure -> details go ONLY into FAILED_REPORTS.md, NOT TEST_CASES.md
  updateTestCaseResult(
    targetId,
    { status: 'FAILED', summary: 'Save button timed out after 90s', lastReport: 'reports/fake/report.md' },
    { registryPath: tmpReg, catalogPath: tmpCat, failedReportsPath: tmpFail },
  );

  const catAfterFail = fs.readFileSync(tmpCat, 'utf8');
  const failAfterFail = fs.readFileSync(tmpFail, 'utf8');
  assert.ok(catAfterFail.includes(`| **${targetId}** |`));
  assert.ok(catAfterFail.includes('**FAILED**'));
  assert.ok(!catAfterFail.includes('Save button timed out after 90s'), 'Failure detail must NOT appear in catalog');
  assert.ok(failAfterFail.includes(targetId), 'Failed test ID must appear in FAILED_REPORTS.md');
  assert.ok(failAfterFail.includes('Save button timed out after 90s'), 'Failure detail must appear in FAILED_REPORTS.md');

  // Re-run generator -> preserves FAILED status & failure report
  const second = generateRegistry({ registryPath: tmpReg, catalogPath: tmpCat, failedReportsPath: tmpFail, writeFiles: true });
  const after = second.testCases.find(t => t.id === targetId);
  assert.equal(after.status, 'FAILED');
  assert.equal(after.summary, 'Save button timed out after 90s');
  assert.equal(second.testCases.length, first.testCases.length);

  // Record a pass -> status becomes PASSED, removed from active failures in FAILED_REPORTS.md
  updateTestCaseResult(
    targetId,
    { status: 'PASSED', lastReport: 'reports/fake/pass.md' },
    { registryPath: tmpReg, catalogPath: tmpCat, failedReportsPath: tmpFail },
  );
  const catAfterPass = fs.readFileSync(tmpCat, 'utf8');
  const failAfterPass = fs.readFileSync(tmpFail, 'utf8');
  assert.ok(catAfterPass.includes(`**PASSED**`));
  assert.ok(!failAfterPass.includes(`| **${targetId}** |`), 'Passing test must be cleared from active failures');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`ALL REGISTRY TESTS PASSED (${registry.testCases.length} test cases verified)!`);

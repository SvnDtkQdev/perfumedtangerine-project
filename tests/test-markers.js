#!/usr/bin/env node
// Verify main-menu [marker] behavior:
//  - exact allowed character range
//  - only the just-returned option changes marker char + color
//  - all previously changed markers/colors are preserved
process.env.NTFSREPAIR_TEST_HOOK = '1';
const assert = require('assert');
const api = require('../src/index.js');
const { MARKER_POOL, markerColors, sessionState, initializeMarkers, markOptionCompleted, renderMenuChoice } = api;

const expected = [..."!@#$%^&*()`~13690-=_+[]{}\\|;:'\",.<>/?"];
assert.strictEqual(MARKER_POOL.length, new Set(MARKER_POOL).size, 'duplicate marker chars');
assert.deepStrictEqual([...MARKER_POOL].sort(), [...expected].sort(), 'marker range mismatch');

initializeMarkers();
assert.strictEqual(Object.keys(sessionState.initialMarkers).length, 17, 'expected 17 menu options');
for (const ch of Object.values(sessionState.initialMarkers)) assert.ok(MARKER_POOL.includes(ch), 'initial marker outside range');

const snapshot = () => Object.fromEntries(Object.entries(sessionState.optionStatus).map(([id, s]) => [id, { ...s }]));

// Return from option 3 → only option 3 changes
markOptionCompleted(3);
const snap1 = snapshot();
assert.strictEqual(Object.keys(snap1).length, 1, 'only one option should change');
assert.ok(MARKER_POOL.includes(snap1['3'].marker), 'marker outside range');
assert.notStrictEqual(snap1['3'].marker, sessionState.initialMarkers['3'], 'marker char must change');
assert.ok(markerColors.includes(snap1['3'].color), 'marker color must come from markerColors');

// Return from option 15 → option 3 must stay identical, only 15 added
markOptionCompleted(15);
const snap2 = snapshot();
assert.strictEqual(Object.keys(snap2).length, 2, 'previous changed marker must be kept');
assert.strictEqual(snap2['3'].marker, snap1['3'].marker, 'option 3 marker changed unexpectedly');
assert.strictEqual(snap2['3'].color, snap1['3'].color, 'option 3 color changed unexpectedly');
assert.ok(MARKER_POOL.includes(snap2['15'].marker), 'option 15 marker outside range');

// Return from option 3 again → its marker and color must change, option 15 kept
markOptionCompleted(3);
const snap3 = snapshot();
assert.notStrictEqual(snap3['3'].marker, snap1['3'].marker, 'revisited option marker must change');
assert.notStrictEqual(snap3['3'].color, snap1['3'].color, 'revisited option color must change');
assert.strictEqual(snap3['15'].marker, snap2['15'].marker, 'option 15 marker changed unexpectedly');
assert.strictEqual(snap3['15'].color, snap2['15'].color, 'option 15 color changed unexpectedly');

// renderMenuChoice must show the changed marker inside brackets for done options
const opt3 = { id: 3, label: 'check filesystem integrity', desc: 'Check NTFS structure/metadata' };
const opt4 = { id: 4, label: 'check mounting errors', desc: 'Diagnose mounting errors' };
const rendered3 = renderMenuChoice(opt3);
const rendered4 = renderMenuChoice(opt4);
assert.ok(rendered3.includes('[' + snap3['3'].marker + ']'), 'rendered marker mismatch for option 3');
assert.ok(rendered4.includes('[' + sessionState.initialMarkers['4'] + ']'), 'untouched option marker mismatch');

console.log('OK: random marker range, per-option change and persistence verified.');

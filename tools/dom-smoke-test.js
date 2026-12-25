/* DOM smoke test: runs app.js against a minimal DOM stub in Node and
   drives the demo flow, live snapshot, filter, failure path and clear.
   Run: node tools/dom-smoke-test.js (exits non-zero on any failure) */
'use strict';
var fs = require('fs');
var path = require('path');
var C = require('../core.js');

var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}

function makeEl(id) {
  var classes = {};
  var el = {
    id: id, style: {}, textContent: '', innerHTML: '', value: '', className: '',
    disabled: false, files: [], _handlers: {}, _classes: classes,
    classList: {
      add: function (c) { classes[c] = true; },
      remove: function (c) { delete classes[c]; },
      contains: function (c) { return !!classes[c]; }
    },
    addEventListener: function (ev, fn) { (el._handlers[ev] = el._handlers[ev] || []).push(fn); },
    click: function () { (el._handlers.click || []).forEach(function (fn) { fn({ preventDefault: function () {} }); }); }
  };
  return el;
}
var elements = {};
function getEl(id) {
  if (!elements[id]) elements[id] = makeEl(id);
  return elements[id];
}
global.window = { DepDoctorCore: C };
global.document = {
  getElementById: getEl,
  createElement: function () { return makeEl(''); }
};
Object.defineProperty(global, 'navigator', { value: {}, configurable: true });
global.Blob = function () {};
global.URL = { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} };

eval(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'));

/* Demo flow end to end */
getEl('demoBtn').click();
check('demo: status reports score 34', getEl('statusLine').textContent.indexOf('score 34/100') !== -1,
  getEl('statusLine').textContent);
check('demo: dashboard visible', !getEl('dashboardCard').classList.contains('hidden'));
check('demo: score rendered', String(getEl('scoreNum').textContent) === '34');
check('demo: findings list shows wildcard axios',
  getEl('findingsList').innerHTML.indexOf('axios accepts any version') !== -1);
check('demo: dependency table lists request',
  getEl('depBody').innerHTML.indexOf('request') !== -1);

/* Live check on demo uses the fixed snapshot */
getEl('liveBtn').click();
check('live demo: snapshot note shown',
  getEl('liveStatus').textContent.indexOf('fixed registry snapshot') !== -1);
check('live demo: dormant finding appears',
  getEl('findingsList').innerHTML.indexOf('no release in') !== -1);
check('live demo: latest column filled',
  getEl('depBody').innerHTML.indexOf('19.2.0') !== -1);

/* Severity filter narrows the list */
getEl('severityFilter').value = 'critical';
(getEl('severityFilter')._handlers.change || []).forEach(function (fn) { fn(); });
check('filter: critical only, no info overlap finding',
  getEl('findingsList').innerHTML.indexOf('critical') !== -1 &&
  getEl('findingsList').innerHTML.indexOf('date libraries') === -1);
getEl('severityFilter').value = '';
(getEl('severityFilter')._handlers.change || []).forEach(function (fn) { fn(); });

/* Failure path: broken JSON gives a clear error */
getEl('pasteBox').value = '{not json';
getEl('analyzeBtn').click();
check('failure: broken JSON explains itself',
  getEl('statusLine').textContent.indexOf('not valid JSON') !== -1, getEl('statusLine').textContent);
check('failure: error styling applied', getEl('statusLine').className.indexOf('error') !== -1);

/* requirements.txt through the paste box */
getEl('pasteBox').value = 'requests==2.31.0\nnumpy\n';
getEl('analyzeBtn').click();
check('requirements: analyzed via paste',
  getEl('statusLine').textContent.indexOf('requirements.txt') !== -1, getEl('statusLine').textContent);
check('requirements: unpinned numpy flagged',
  getEl('findingsList').innerHTML.indexOf('numpy accepts any version') !== -1);

/* Clear resets */
getEl('clearBtn').click();
check('clear: dashboard hidden', getEl('dashboardCard').classList.contains('hidden'));
check('clear: paste box empty', getEl('pasteBox').value === '');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

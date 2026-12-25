/* DepDoctor smoke test: node smoke-test.js (exits non-zero on failure) */
'use strict';
var C = require('./core.js');
var passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (detail ? '  -> ' + detail : '')); }
}
function throwsWith(name, fn, needle) {
  try { fn(); check(name, false, 'did not throw'); }
  catch (e) { check(name, e.message.indexOf(needle) !== -1, e.message); }
}
function ids(analysis) { return analysis.findings.map(function (f) { return f.id; }); }

/* Spec classification */
check('classify wildcard *', C.classifyNpmSpec('*') === 'wildcard');
check('classify latest as wildcard', C.classifyNpmSpec('latest') === 'wildcard');
check('classify caret', C.classifyNpmSpec('^1.2.3') === 'caret');
check('classify tilde', C.classifyNpmSpec('~1.2.3') === 'tilde');
check('classify exact', C.classifyNpmSpec('1.2.3') === 'exact');
check('classify loose >=', C.classifyNpmSpec('>=1.0.0') === 'loose');
check('classify loose 1.x', C.classifyNpmSpec('1.x') === 'loose');
check('classify git source', C.classifyNpmSpec('git+https://github.com/a/b.git') === 'source');
check('classify dist-tag', C.classifyNpmSpec('next') === 'tag');
check('classify prerelease', C.classifyNpmSpec('2.0.0-beta.1') === 'prerelease');
check('classify py exact', C.classifyPySpec('==2.31.0') === 'exact');
check('classify py unpinned', C.classifyPySpec('') === 'wildcard');
check('classify py loose >=', C.classifyPySpec('>=2.0') === 'loose');
check('classify py compatible', C.classifyPySpec('~=2.31') === 'tilde');

/* Version math, hand-computed */
check('compare 1.2.3 < 1.10.0', C.compareVersions('1.2.3', '1.10.0') === -1);
check('compare prerelease < release', C.compareVersions('2.0.0-beta.1', '2.0.0') === -1);
check('lag major x2', C.versionLag('^1.0.0', '3.2.0').majorsBehind === 2);
check('lag 0.x minor is major-class', C.versionLag('^0.4.0', '0.9.0').kind === 'major');
check('lag minor', C.versionLag('^1.2.0', '1.5.0').kind === 'minor');
check('lag patch', C.versionLag('1.2.3', '1.2.9').kind === 'patch');
check('lag current', C.versionLag('^2.0.0', '2.0.0').kind === 'current');

/* Demo project: designed counts */
var demo = C.parseInput(C.DEMO_PACKAGE_JSON);
check('demo parses 17 declarations', demo.deps.length === 17, String(demo.deps.length));
var offline = C.analyze(demo);
check('demo offline: 15 findings', offline.findings.length === 15, String(offline.findings.length));
check('demo offline: 1 critical / 3 high / 5 medium / 4 low / 2 info',
  offline.counts.critical === 1 && offline.counts.high === 3 && offline.counts.medium === 5 &&
  offline.counts.low === 4 && offline.counts.info === 2, JSON.stringify(offline.counts));
check('demo offline score 34 grade F (hand-computed)', offline.score === 34 && offline.grade === 'F',
  offline.score + ' ' + offline.grade);
check('demo flags duplicate react', ids(offline).indexOf('duplicate') !== -1);
check('demo flags deprecated request', ids(offline).indexOf('known-deprecated') !== -1);
check('demo flags date-lib overlap', ids(offline).indexOf('overlap-date-libs') !== -1);

var live = C.analyze(demo, C.DEMO_REGISTRY, C.DEMO_NOW);
check('demo live: 30 findings', live.findings.length === 30, String(live.findings.length));
check('demo live: registry deprecation is critical',
  live.findings.some(function (f) { return f.id === 'registry-deprecated' && f.severity === 'critical'; }));
check('demo live: dormant request flagged',
  live.findings.some(function (f) { return f.id === 'dormant' && f.package === 'request'; }));
check('demo live: react one major behind',
  live.findings.some(function (f) { return f.id === 'outdated-major' && f.package === 'react'; }));
check('demo live score floors at 0', live.score === 0 && live.grade === 'F');

/* Clean project scores well */
var clean = C.analyze(C.parseInput(JSON.stringify({
  name: 'clean-app', version: '1.0.0', license: 'MIT', private: true,
  engines: { node: '>=20' },
  dependencies: { express: '^4.19.2' },
  devDependencies: { vitest: '^2.0.0' }
})));
check('clean project: zero findings, score 100 A',
  clean.findings.length === 0 && clean.score === 100 && clean.grade === 'A',
  JSON.stringify(clean.findings));

/* requirements.txt */
var req = C.parseInput([
  '# comment', 'requests==2.31.0', 'flask>=2.0', 'numpy', 'nose==1.3.7',
  'uvicorn[standard]==0.30.0; python_version >= "3.9"', '-r base.txt', ''
].join('\n'));
check('requirements parses 5 packages', req.deps.length === 5, String(req.deps.length));
check('requirements records -r warning', req.warnings.length === 1);
var reqAnalysis = C.analyze(req);
check('requirements flags unpinned numpy as critical',
  reqAnalysis.findings.some(function (f) { return f.id === 'wildcard' && f.package === 'numpy'; }));
check('requirements flags loose flask',
  reqAnalysis.findings.some(function (f) { return f.id === 'loose-range' && f.package === 'flask'; }));
check('requirements flags deprecated nose',
  reqAnalysis.findings.some(function (f) { return f.id === 'known-deprecated' && f.package === 'nose'; }));

/* Registry edge cases */
var edge = C.analyze(C.parseInput(JSON.stringify({
  name: 'edge', license: 'MIT', engines: { node: '>=20' },
  dependencies: { 'ghost-pkg': '^1.0.0', 'quiet-pkg': '^1.0.0', 'broken-pkg': '^1.0.0' }
})), {
  'ghost-pkg': { notFound: true },
  'quiet-pkg': { latest: '1.0.0', lastPublish: '2025-06-01', maintainers: 3 },
  'broken-pkg': { error: 'npm registry returned 503' }
}, new Date('2026-12-15T00:00:00Z').getTime());
check('registry not-found is high',
  edge.findings.some(function (f) { return f.id === 'not-found' && f.severity === 'high'; }));
check('registry 18-month quiet is medium',
  edge.findings.some(function (f) { return f.id === 'quiet' && f.severity === 'medium'; }));
check('registry error is info, not a crash',
  edge.findings.some(function (f) { return f.id === 'registry-error' && f.severity === 'info'; }));

/* Markdown export */
var md = C.markdownReport(offline, '2026-12-15');
check('markdown has score line', md.indexOf('**Health score: 34/100 (grade F)**') !== -1);
check('markdown lists worst finding first', md.indexOf('[critical] axios accepts any version') !== -1);
check('markdown has no em dash', md.indexOf('\u2014') === -1);

/* Failure cases */
throwsWith('empty input throws clearly', function () { C.parseInput('  '); }, 'Nothing to analyze');
throwsWith('broken JSON throws clearly', function () { C.parseInput('{oops'); }, 'not valid JSON');
throwsWith('JSON array throws clearly', function () { C.parseInput('[1,2]'); }, 'not a package.json');
throwsWith('package.json without deps throws', function () {
  C.parseInput('{"name":"x"}');
}, 'No dependencies');
throwsWith('requirements without packages throws', function () {
  C.parseInput('# only a comment\n');
}, 'No packages found');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

/* DepDoctor core: pure parsing and dependency health heuristics for
   package.json and requirements.txt. No DOM access here, so this file is
   unit tested in Node and reused in the browser. Live registry data is
   fetched by app.js and handed in as plain objects. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DepDoctorCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* Packages with a public end-of-life or maintenance-mode status.
     status: 'deprecated' (do not start new work on it) or 'maintenance'
     (legacy, fixes only). Keep this list conservative and factual. */
  var KNOWN = {
    'request': { status: 'deprecated', note: 'request was formally deprecated in 2020.', fix: 'Use the built-in fetch (Node 18+), got, or axios.' },
    'request-promise': { status: 'deprecated', note: 'request-promise is deprecated along with request.', fix: 'Use the built-in fetch (Node 18+), got, or axios.' },
    'request-promise-native': { status: 'deprecated', note: 'request-promise-native is deprecated along with request.', fix: 'Use the built-in fetch (Node 18+), got, or axios.' },
    'node-sass': { status: 'deprecated', note: 'node-sass is deprecated and no longer maintained.', fix: 'Migrate to sass (Dart Sass).' },
    'tslint': { status: 'deprecated', note: 'TSLint was deprecated in favour of ESLint.', fix: 'Migrate to ESLint with @typescript-eslint.' },
    'babel-eslint': { status: 'deprecated', note: 'babel-eslint was replaced by @babel/eslint-parser.', fix: 'Switch to @babel/eslint-parser.' },
    'create-react-app': { status: 'deprecated', note: 'Create React App is deprecated and unmaintained.', fix: 'Start new apps with Vite or a framework such as Next.js.' },
    'react-scripts': { status: 'deprecated', note: 'react-scripts (Create React App) is deprecated and unmaintained.', fix: 'Plan a move to Vite.' },
    'moment': { status: 'maintenance', note: 'Moment.js is in legacy maintenance mode; the project itself recommends alternatives for new work.', fix: 'Use date-fns, Day.js, Luxon, or Temporal when available.' },
    'querystring': { status: 'deprecated', note: 'The querystring package mirrors a Node core module that is itself legacy.', fix: 'Use the built-in URLSearchParams.' },
    'har-validator': { status: 'deprecated', note: 'har-validator is deprecated; it arrived with the request ecosystem.', fix: 'Remove it, usually by removing request.' },
    'left-pad': { status: 'maintenance', note: 'left-pad is a one-function micro dependency; its 2016 unpublish broke builds worldwide.', fix: 'Use String.prototype.padStart.' },
    'crypto-js': { status: 'maintenance', note: 'CryptoJS development was discontinued by its maintainer.', fix: 'Use the Web Crypto API or Node crypto.' },
    'nose': { status: 'deprecated', note: 'nose has been unmaintained for years and breaks on modern Python.', fix: 'Move to pytest.' },
    'pycrypto': { status: 'deprecated', note: 'PyCrypto is unmaintained and has known vulnerabilities.', fix: 'Move to pycryptodome or cryptography.' },
    'enum34': { status: 'deprecated', note: 'enum34 is a Python 2 backport; enum is in the standard library since Python 3.4.', fix: 'Remove it and use the standard library enum.' },
    'mock': { status: 'maintenance', note: 'mock is a backport; unittest.mock is in the standard library since Python 3.3.', fix: 'Remove it and use unittest.mock.' },
    'futures': { status: 'deprecated', note: 'futures is a Python 2 backport of concurrent.futures.', fix: 'Remove it and use concurrent.futures.' }
  };

  var OVERLAP_GROUPS = [
    { id: 'date-libs', label: 'date libraries', names: ['moment', 'dayjs', 'date-fns', 'luxon'] },
    { id: 'http-clients', label: 'HTTP clients', names: ['axios', 'got', 'node-fetch', 'superagent', 'ky', 'undici'] },
    { id: 'utility-libs', label: 'general utility libraries', names: ['lodash', 'underscore', 'ramda'] },
    { id: 'test-runners', label: 'test runners', names: ['jest', 'vitest', 'mocha', 'ava'] },
    { id: 'bundlers', label: 'bundlers', names: ['webpack', 'vite', 'rollup', 'parcel', 'esbuild'] },
    { id: 'web-frameworks', label: 'web frameworks', names: ['express', 'fastify', 'koa', 'hapi', '@hapi/hapi'] }
  ];

  var DEV_ONLY = ['jest', 'vitest', 'mocha', 'ava', '@playwright/test', 'playwright',
    'typescript', 'eslint', 'prettier', 'webpack', 'vite', 'nodemon', 'ts-node'];

  var SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  var SEVERITY_COST = { critical: 15, high: 8, medium: 4, low: 1.5, info: 0.5 };

  function baseVersion(spec) {
    var m = String(spec || '').match(/(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
    if (!m) {
      var m2 = String(spec || '').match(/(\d+)\.(\d+)(?!\.\d)/);
      if (m2) return { major: +m2[1], minor: +m2[2], patch: 0, prerelease: null, text: m2[1] + '.' + m2[2] + '.0' };
      return null;
    }
    return { major: +m[1], minor: +m[2], patch: +m[3], prerelease: m[4] || null,
      text: m[1] + '.' + m[2] + '.' + m[3] + (m[4] ? '-' + m[4] : '') };
  }

  function compareVersions(a, b) {
    var x = typeof a === 'string' ? baseVersion(a) : a;
    var y = typeof b === 'string' ? baseVersion(b) : b;
    if (!x || !y) return 0;
    if (x.major !== y.major) return x.major < y.major ? -1 : 1;
    if (x.minor !== y.minor) return x.minor < y.minor ? -1 : 1;
    if (x.patch !== y.patch) return x.patch < y.patch ? -1 : 1;
    if (!x.prerelease && y.prerelease) return 1;
    if (x.prerelease && !y.prerelease) return -1;
    return 0;
  }

  /* How far the declared base version sits behind the registry latest.
     For 0.x packages a minor bump can carry breaking changes, so it is
     reported as a major-class lag. */
  function versionLag(declaredSpec, latest) {
    var base = baseVersion(declaredSpec);
    var top = baseVersion(latest);
    if (!base || !top) return { kind: 'unknown', majorsBehind: 0 };
    if (compareVersions(base, top) >= 0) return { kind: 'current', majorsBehind: 0 };
    if (top.major > base.major) return { kind: 'major', majorsBehind: top.major - base.major };
    if (base.major === 0 && top.minor > base.minor) return { kind: 'major', majorsBehind: 0, zeroMinor: true };
    if (top.minor > base.minor) return { kind: 'minor', majorsBehind: 0 };
    return { kind: 'patch', majorsBehind: 0 };
  }

  function classifyNpmSpec(spec) {
    var s = String(spec == null ? '' : spec).trim();
    if (!s || s === '*' || s === 'x' || s === 'X' || s === 'latest') return 'wildcard';
    if (/^(git\+|git:|github:|https?:\/\/|file:|link:|portal:|workspace:|catalog:)/.test(s) || s.indexOf('://') > -1) return 'source';
    if (/^\d+\.(x|X|\*)$/.test(s) || /^\d+$/.test(s)) return 'loose';
    if (s.indexOf('||') > -1 || s.indexOf(' - ') > -1 || /^[><]=?/.test(s)) return 'loose';
    var base = baseVersion(s);
    if (!base) return 'tag';
    if (base.prerelease) return 'prerelease';
    if (s.charAt(0) === '^') return 'caret';
    if (s.charAt(0) === '~') return 'tilde';
    if (/^=?\d+\.\d+\.\d+$/.test(s)) return 'exact';
    return 'range';
  }

  function classifyPySpec(spec) {
    var s = String(spec == null ? '' : spec).trim();
    if (!s) return 'wildcard';
    if (s.indexOf('@') > -1) return 'source';
    if (/===/.test(s)) return 'exact';
    if (/==[^*]*\*/.test(s)) return 'loose';
    if (/==/.test(s)) return 'exact';
    if (/~=/.test(s)) return 'tilde';
    if (/>=/.test(s) && /</.test(s)) return 'range';
    if (/>=|>/.test(s)) return 'loose';
    return 'range';
  }

  function finding(severity, id, pkg, title, detail, fix) {
    return { severity: severity, id: id, package: pkg || null, title: title, detail: detail, fix: fix };
  }

  function parsePackageJson(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) throw new Error('Nothing to analyze yet. Paste a package.json or load the demo.');
    var data;
    try { data = JSON.parse(raw); }
    catch (e) { throw new Error('That is not valid JSON (' + e.message + '). Paste the whole package.json file.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('That JSON is not a package.json object.');
    }
    var sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
    var deps = [];
    sections.forEach(function (section) {
      var obj = data[section];
      if (!obj || typeof obj !== 'object') return;
      Object.keys(obj).sort().forEach(function (name) {
        deps.push({ name: name, spec: String(obj[name]), section: section, ecosystem: 'npm',
          kind: classifyNpmSpec(obj[name]), base: baseVersion(obj[name]) });
      });
    });
    if (!deps.length) {
      throw new Error('No dependencies, devDependencies, peerDependencies or optionalDependencies found in that package.json.');
    }
    return {
      format: 'package.json', ecosystem: 'npm',
      project: { name: data.name || '(unnamed project)', version: data.version || null,
        license: data.license || null, isPrivate: !!data.private,
        engines: data.engines || null,
        scriptCount: data.scripts ? Object.keys(data.scripts).length : 0,
        hasWorkspaces: !!data.workspaces,
        overrides: !!(data.overrides || data.resolutions) },
      deps: deps, warnings: []
    };
  }

  function parseRequirements(text) {
    var raw = String(text == null ? '' : text);
    if (!raw.trim()) throw new Error('Nothing to analyze yet. Paste a requirements.txt or load the demo.');
    var deps = [], warnings = [];
    raw.split(/\r?\n/).forEach(function (line, i) {
      var s = line.replace(/\s+#.*$/, '').trim();
      if (!s || s.charAt(0) === '#') return;
      if (s.charAt(0) === '-') {
        warnings.push('Line ' + (i + 1) + ' skipped (option line): ' + s.split(/\s+/)[0]);
        return;
      }
      var markerSplit = s.split(';');
      var head = markerSplit[0].trim();
      var m = head.match(/^([A-Za-z0-9._-]+)(\[[^\]]*\])?\s*(.*)$/);
      if (!m) { warnings.push('Line ' + (i + 1) + ' could not be parsed: ' + s); return; }
      var name = m[1].toLowerCase().replace(/_/g, '-');
      var spec = (m[3] || '').trim();
      deps.push({ name: name, spec: spec || '(unpinned)', section: 'requirements',
        ecosystem: 'pypi', kind: classifyPySpec(spec), base: baseVersion(spec),
        extras: m[2] || null, marker: markerSplit[1] ? markerSplit[1].trim() : null });
    });
    if (!deps.length) throw new Error('No packages found. Paste a requirements.txt with one package per line.');
    return { format: 'requirements.txt', ecosystem: 'pypi',
      project: { name: 'requirements.txt', version: null, license: null, isPrivate: true,
        engines: null, scriptCount: 0, hasWorkspaces: false, overrides: false },
      deps: deps, warnings: warnings };
  }

  function parseInput(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) throw new Error('Nothing to analyze yet. Paste a package.json or requirements.txt, or load the demo.');
    if (raw.charAt(0) === '{') return parsePackageJson(raw);
    if (/^[\[{]/.test(raw)) throw new Error('That looks like JSON but not a package.json object. Paste the whole package.json file.');
    return parseRequirements(raw);
  }

  function offlineFindings(parsed) {
    var out = [];
    var byName = {};
    parsed.deps.forEach(function (d) {
      (byName[d.name] = byName[d.name] || []).push(d);
    });

    Object.keys(byName).forEach(function (name) {
      var list = byName[name];
      if (list.length > 1) {
        var specs = list.map(function (d) { return d.section + ': ' + d.spec; }).join(', ');
        var distinct = {};
        list.forEach(function (d) { distinct[d.spec] = true; });
        out.push(finding(Object.keys(distinct).length > 1 ? 'high' : 'medium', 'duplicate', name,
          name + ' is declared ' + list.length + ' times',
          'Declared as ' + specs + '. Duplicates drift apart and the resolver picks one quietly.',
          'Keep a single declaration, in the section that matches how it is used.'));
      }
    });

    parsed.deps.forEach(function (d) {
      if (d.kind === 'wildcard') {
        out.push(finding('critical', 'wildcard', d.name,
          d.name + ' accepts any version (' + d.spec + ')',
          'An unpinned dependency installs whatever is newest on the day, including a breaking major or a compromised release.',
          'Pin to a tested range, for example ^' + (d.base ? d.base.text : 'x.y.z') + ', and commit the lockfile.'));
      } else if (d.kind === 'loose') {
        out.push(finding('high', 'loose-range', d.name,
          d.name + ' has a loose range (' + d.spec + ')',
          'This range can cross breaking releases without anyone reviewing the change.',
          'Tighten to a caret or tilde range on a version you have tested.'));
      } else if (d.kind === 'source') {
        out.push(finding('medium', 'source-dep', d.name,
          d.name + ' installs from source (' + d.spec + ')',
          'Git, file and URL dependencies skip registry checks, versioning and deprecation signals, and can change under the same spec.',
          'Publish or vendor a versioned release, or pin the exact commit and review it.'));
      } else if (d.kind === 'tag') {
        out.push(finding('medium', 'dist-tag', d.name,
          d.name + ' follows a dist-tag (' + d.spec + ')',
          'A moving tag such as next or beta changes what installs without a code change.',
          'Pin the exact version you tested.'));
      } else if (d.kind === 'prerelease') {
        out.push(finding('medium', 'prerelease', d.name,
          d.name + ' is a prerelease (' + d.spec + ')',
          'Prereleases can change APIs before the stable release and may never reach one.',
          'Track the stable release and drop the prerelease as soon as it lands.'));
      }

      var known = KNOWN[d.name];
      if (known) {
        out.push(finding(known.status === 'deprecated' ? 'high' : 'medium', 'known-' + known.status, d.name,
          d.name + ' is ' + (known.status === 'deprecated' ? 'deprecated' : 'in maintenance mode'),
          known.note, known.fix));
      }

      if (d.section === 'dependencies' && (d.name.indexOf('@types/') === 0 || DEV_ONLY.indexOf(d.name) > -1)) {
        out.push(finding('low', 'dev-in-prod', d.name,
          d.name + ' sits in dependencies, not devDependencies',
          'Build and test tooling in dependencies ships to production installs and widens the supply-chain surface.',
          'Move it to devDependencies unless production code imports it at runtime.'));
      }
    });

    OVERLAP_GROUPS.forEach(function (group) {
      var present = group.names.filter(function (n) { return byName[n]; });
      if (present.length > 1) {
        out.push(finding('info', 'overlap-' + group.id, null,
          present.length + ' ' + group.label + ' installed together: ' + present.join(', '),
          'Overlapping tools usually mean a half-finished migration. Each one is another maintainer to trust and another API to learn.',
          'Pick one, migrate the stragglers, and remove the rest.'));
      }
    });

    var direct = parsed.deps.filter(function (d) { return d.section !== 'peerDependencies'; }).length;
    if (direct > 100) {
      out.push(finding('high', 'dep-count', null, direct + ' direct dependencies',
        'Past 100 direct dependencies, nobody can honestly say they reviewed what they ship.',
        'Audit for unused and overlapping packages; prefer the standard library where it fits.'));
    } else if (direct > 50) {
      out.push(finding('medium', 'dep-count', null, direct + ' direct dependencies',
        'Every direct dependency is a maintainer, a release pipeline and a supply-chain bet.',
        'Audit for unused and overlapping packages; prefer the standard library where it fits.'));
    }

    if (parsed.format === 'package.json') {
      if (!parsed.project.engines) {
        out.push(finding('low', 'no-engines', null, 'No engines field',
          'Without an engines range, the project silently runs on whatever Node version happens to be installed.',
          'Add "engines": { "node": ">=20" } (or your real floor) and pin it in CI.'));
      }
      if (!parsed.project.license && !parsed.project.isPrivate) {
        out.push(finding('low', 'no-license', null, 'No license field and not marked private',
          'Consumers and scanners cannot tell what they are allowed to do with this package.',
          'Add a license, or set "private": true for an app that is never published.'));
      }
      if (parsed.project.overrides) {
        out.push(finding('info', 'overrides', null, 'overrides/resolutions present',
          'Forced transitive versions are sometimes necessary, but they rot: the reason is rarely written down.',
          'Note why each override exists and re-check it on every major upgrade.'));
      }
    }
    return out;
  }

  /* registry: { name: { latest, lastPublish (ISO), deprecated (string|null),
     maintainers (number|null), license, notFound (bool), error (string) } } */
  function registryFindings(parsed, registry, now) {
    var out = [];
    var seen = {};
    parsed.deps.forEach(function (d) {
      if (seen[d.name]) return;
      seen[d.name] = true;
      var info = registry[d.name];
      if (!info) return;
      if (info.notFound) {
        out.push(finding('high', 'not-found', d.name,
          d.name + ' was not found on the ' + (d.ecosystem === 'pypi' ? 'PyPI' : 'npm') + ' registry',
          'A missing package means a typo, a private package, or one that was unpublished. All three break fresh installs.',
          'Check the name. If it is private, document the private registry it comes from.'));
        return;
      }
      if (info.error) {
        out.push(finding('info', 'registry-error', d.name,
          'Could not check ' + d.name + ' on the registry',
          info.error, 'Re-run the live check when the registry is reachable.'));
        return;
      }
      if (info.deprecated) {
        out.push(finding('critical', 'registry-deprecated', d.name,
          d.name + ' is deprecated on the registry',
          String(info.deprecated).slice(0, 240),
          'Follow the deprecation message and plan the replacement now, while it is still your choice.'));
      }
      if (info.latest && d.base) {
        var lag = versionLag(d.spec, info.latest);
        if (lag.kind === 'major') {
          out.push(finding('high', 'outdated-major', d.name,
            d.name + ' is ' + (lag.zeroMinor ? 'behind on a 0.x minor (breaking territory)' :
              lag.majorsBehind + ' major version' + (lag.majorsBehind > 1 ? 's' : '') + ' behind') +
              ' (' + d.base.text + ' declared, ' + info.latest + ' latest)',
            'Skipped majors stack breaking changes and stop receiving security backports for the old line.',
            'Upgrade one major at a time, reading each changelog, instead of one giant jump later.'));
        } else if (lag.kind === 'minor') {
          out.push(finding('low', 'outdated-minor', d.name,
            d.name + ' is behind on minor versions (' + d.base.text + ' declared, ' + info.latest + ' latest)',
            'Minor releases carry fixes you are not getting.',
            'A routine update should be low risk; let the lockfile move.'));
        } else if (lag.kind === 'patch') {
          out.push(finding('info', 'outdated-patch', d.name,
            d.name + ' is behind on patches (' + d.base.text + ' declared, ' + info.latest + ' latest)',
            'Patch releases are usually bug and security fixes.',
            'Update the lockfile.'));
        }
      }
      if (info.lastPublish) {
        var months = (now - new Date(info.lastPublish).getTime()) / (1000 * 60 * 60 * 24 * 30.44);
        if (months >= 24) {
          out.push(finding('high', 'dormant', d.name,
            d.name + ' has had no release in ' + Math.floor(months) + ' months',
            'Last publish ' + String(info.lastPublish).slice(0, 10) + '. A dormant package will not patch the next vulnerability found in it.',
            'Check whether it is finished-and-stable or abandoned. If abandoned, plan the replacement.'));
        } else if (months >= 12) {
          out.push(finding('medium', 'quiet', d.name,
            d.name + ' has had no release in ' + Math.floor(months) + ' months',
            'Last publish ' + String(info.lastPublish).slice(0, 10) + '. Quiet is not always dead, but it is worth a look.',
            'Check the repository for recent commits or maintainer responses.'));
        }
      }
      if (info.maintainers === 1) {
        out.push(finding('low', 'single-maintainer', d.name,
          d.name + ' has a single registry maintainer',
          'One account controls publishing. If it is lost or compromised, so is every install.',
          'Nothing to fix today; note it in your risk register and keep the lockfile pinned.'));
      }
    });
    return out;
  }

  function scoreFindings(findings) {
    var cost = 0;
    findings.forEach(function (f) { cost += SEVERITY_COST[f.severity] || 0; });
    var score = Math.max(0, Math.round(100 - cost));
    var grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F';
    return { score: score, grade: grade };
  }

  function analyze(parsed, registry, now) {
    var findings = offlineFindings(parsed);
    if (registry) findings = findings.concat(registryFindings(parsed, registry, now || Date.now()));
    findings.sort(function (a, b) {
      var s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (s) return s;
      return String(a.package || '').localeCompare(String(b.package || ''));
    });
    var counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
    findings.forEach(function (f) { counts[f.severity]++; });
    var scored = scoreFindings(findings);
    return { parsed: parsed, findings: findings, counts: counts,
      score: scored.score, grade: scored.grade, liveChecked: !!registry };
  }

  function markdownReport(analysis, dateText) {
    var p = analysis.parsed;
    var lines = [];
    lines.push('# DepDoctor report: ' + p.project.name);
    lines.push('');
    lines.push('Generated ' + (dateText || new Date().toISOString().slice(0, 10)) +
      ' from ' + p.format + ' (' + p.deps.length + ' declarations' +
      (analysis.liveChecked ? ', live registry checked' : ', offline checks only') + ').');
    lines.push('');
    lines.push('**Health score: ' + analysis.score + '/100 (grade ' + analysis.grade + ')**');
    lines.push('');
    lines.push('| Severity | Count |');
    lines.push('| --- | --- |');
    ['critical', 'high', 'medium', 'low', 'info'].forEach(function (sev) {
      lines.push('| ' + sev + ' | ' + analysis.counts[sev] + ' |');
    });
    lines.push('');
    if (!analysis.findings.length) {
      lines.push('No findings. Keep the lockfile committed and re-check after the next upgrade.');
    } else {
      lines.push('## Findings, worst first');
      lines.push('');
      analysis.findings.forEach(function (f) {
        lines.push('- **[' + f.severity + '] ' + f.title + '**');
        lines.push('  - ' + f.detail);
        lines.push('  - Fix: ' + f.fix);
      });
    }
    lines.push('');
    lines.push('Checked with DepDoctor, a browser-only dependency health check. Your manifest never left the machine.');
    return lines.join('\n');
  }

  var DEMO_PACKAGE_JSON = JSON.stringify({
    name: 'demo-shop',
    version: '1.4.0',
    dependencies: {
      'react': '^18.3.1',
      'react-dom': '^18.3.1',
      'axios': '*',
      'request': '^2.88.2',
      'moment': '^2.30.1',
      'dayjs': '^1.11.10',
      'lodash': '>=4.0.0',
      'left-pad': '1.3.0',
      'typescript': '^5.4.0',
      '@types/node': '^20.11.0',
      'internal-ui': 'git+https://github.com/example/internal-ui.git',
      'shiny-new-thing': 'next',
      'beta-widget': '2.0.0-beta.1'
    },
    devDependencies: {
      'react': '^18.2.0',
      'jest': '^29.7.0',
      'vitest': '^1.2.0',
      'eslint': '^8.56.0'
    }
  }, null, 2);

  /* Fixed snapshot so the demo is identical offline and in tests.
     Dates are illustrative, not live registry data. */
  var DEMO_REGISTRY = {
    'react': { latest: '19.2.0', lastPublish: '2026-11-20', maintainers: 12, license: 'MIT' },
    'react-dom': { latest: '19.2.0', lastPublish: '2026-11-20', maintainers: 12, license: 'MIT' },
    'axios': { latest: '1.13.0', lastPublish: '2026-11-02', maintainers: 6, license: 'MIT' },
    'request': { latest: '2.88.2', lastPublish: '2020-02-11', maintainers: 4, license: 'Apache-2.0',
      deprecated: 'request has been deprecated, see https://github.com/request/request/issues/3142' },
    'moment': { latest: '2.30.1', lastPublish: '2023-12-27', maintainers: 8, license: 'MIT' },
    'dayjs': { latest: '1.11.19', lastPublish: '2026-09-14', maintainers: 3, license: 'MIT' },
    'lodash': { latest: '4.17.21', lastPublish: '2021-02-20', maintainers: 5, license: 'MIT' },
    'left-pad': { latest: '1.3.0', lastPublish: '2018-04-09', maintainers: 1, license: 'WTFPL' },
    'typescript': { latest: '5.9.3', lastPublish: '2026-10-01', maintainers: 20, license: 'Apache-2.0' },
    '@types/node': { latest: '24.10.0', lastPublish: '2026-11-28', maintainers: 30, license: 'MIT' },
    'jest': { latest: '30.2.0', lastPublish: '2026-10-15', maintainers: 15, license: 'MIT' },
    'vitest': { latest: '4.0.0', lastPublish: '2026-11-10', maintainers: 10, license: 'MIT' },
    'eslint': { latest: '9.39.0', lastPublish: '2026-11-25', maintainers: 18, license: 'MIT' }
  };
  var DEMO_NOW = new Date('2026-12-15T00:00:00Z').getTime();

  return {
    KNOWN: KNOWN,
    baseVersion: baseVersion,
    compareVersions: compareVersions,
    versionLag: versionLag,
    classifyNpmSpec: classifyNpmSpec,
    classifyPySpec: classifyPySpec,
    parsePackageJson: parsePackageJson,
    parseRequirements: parseRequirements,
    parseInput: parseInput,
    offlineFindings: offlineFindings,
    registryFindings: registryFindings,
    scoreFindings: scoreFindings,
    analyze: analyze,
    markdownReport: markdownReport,
    DEMO_PACKAGE_JSON: DEMO_PACKAGE_JSON,
    DEMO_REGISTRY: DEMO_REGISTRY,
    DEMO_NOW: DEMO_NOW
  };
});

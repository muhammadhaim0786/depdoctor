/* DepDoctor browser app: wires core.js to the page. Offline analysis runs
   locally. The live registry check is opt-in and sends package names only. */
(function () {
  'use strict';
  var Core = window.DepDoctorCore;
  var state = { analysis: null, registry: null, isDemo: false };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setStatus(msg, isError) {
    var el = $('statusLine');
    el.textContent = msg;
    el.className = 'status' + (isError ? ' error' : '');
  }

  function render() {
    var a = state.analysis;
    if (!a) return;
    $('dashboardCard').classList.remove('hidden');
    $('findingsCard').classList.remove('hidden');
    $('depsCard').classList.remove('hidden');
    $('projectTitle').textContent = 'Health report: ' + a.parsed.project.name +
      ' (' + a.parsed.format + ', ' + a.parsed.deps.length + ' declarations' +
      (a.liveChecked ? ', live registry checked' : ', offline checks') + ')';
    $('scoreNum').textContent = a.score;
    $('scoreGrade').textContent = 'grade ' + a.grade + ' of 100';
    $('statCards').innerHTML = ['critical', 'high', 'medium', 'low', 'info'].map(function (sev) {
      return '<div class="stat ' + sev + '"><b>' + a.counts[sev] + '</b><span>' + sev + '</span></div>';
    }).join('');
    renderFindings();
    renderDeps();
  }

  function renderFindings() {
    var a = state.analysis;
    var q = $('searchBox').value.trim().toLowerCase();
    var sev = $('severityFilter').value;
    var list = a.findings.filter(function (f) {
      if (sev && f.severity !== sev) return false;
      if (q && (f.title + ' ' + (f.package || '') + ' ' + f.detail).toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    if (!list.length) {
      $('findingsList').innerHTML = '<p class="muted">' +
        (a.findings.length ? 'No findings match that filter.' :
          'No findings. Keep the lockfile committed and re-check after the next upgrade.') + '</p>';
      return;
    }
    $('findingsList').innerHTML = list.map(function (f) {
      return '<article class="finding ' + f.severity + '">' +
        '<span class="sev">' + f.severity + '</span>' +
        '<h3>' + esc(f.title) + '</h3>' +
        '<p>' + esc(f.detail) + '</p>' +
        '<p class="fix"><strong>Fix:</strong> ' + esc(f.fix) + '</p></article>';
    }).join('');
  }

  function renderDeps() {
    var a = state.analysis;
    $('depBody').innerHTML = a.parsed.deps.map(function (d) {
      var info = state.registry && state.registry[d.name];
      var latest = info ? (info.notFound ? 'not found' : info.latest || '-') : '-';
      var published = info && info.lastPublish ? String(info.lastPublish).slice(0, 10) : '-';
      return '<tr><td><code>' + esc(d.name) + '</code></td><td><code>' + esc(d.spec) +
        '</code></td><td>' + esc(d.section) + '</td><td>' + esc(d.kind) +
        '</td><td>' + esc(latest) + '</td><td>' + esc(published) + '</td></tr>';
    }).join('');
  }

  function analyzeText(text, isDemo) {
    try {
      var parsed = Core.parseInput(text);
      state.registry = null;
      state.isDemo = !!isDemo;
      state.analysis = Core.analyze(parsed);
      $('liveStatus').textContent = '';
      render();
      var warn = parsed.warnings.length ? ' ' + parsed.warnings.join(' ') : '';
      setStatus('Analyzed ' + parsed.deps.length + ' declarations from ' + parsed.format +
        ': score ' + state.analysis.score + '/100, ' + state.analysis.findings.length +
        ' findings.' + warn);
    } catch (e) {
      setStatus(e.message, true);
    }
  }

  /* Live registry lookups. npm full metadata carries dist-tags, per-version
     deprecation, maintainers and publish times. PyPI JSON carries the
     latest version and its upload time. Names only, nothing else sent. */
  function fetchNpm(name) {
    return fetch('https://registry.npmjs.org/' + encodeURIComponent(name))
      .then(function (r) {
        if (r.status === 404) return { notFound: true };
        if (!r.ok) throw new Error('npm registry returned ' + r.status);
        return r.json();
      })
      .then(function (doc) {
        if (doc.notFound) return doc;
        var latest = doc['dist-tags'] && doc['dist-tags'].latest;
        var versionDoc = latest && doc.versions ? doc.versions[latest] : null;
        return {
          latest: latest || null,
          lastPublish: (doc.time && latest && doc.time[latest]) || (doc.time && doc.time.modified) || null,
          deprecated: versionDoc && versionDoc.deprecated ? versionDoc.deprecated : null,
          maintainers: Array.isArray(doc.maintainers) ? doc.maintainers.length : null,
          license: doc.license || null
        };
      })
      .catch(function (e) { return { error: e.message }; });
  }

  function fetchPypi(name) {
    return fetch('https://pypi.org/pypi/' + encodeURIComponent(name) + '/json')
      .then(function (r) {
        if (r.status === 404) return { notFound: true };
        if (!r.ok) throw new Error('PyPI returned ' + r.status);
        return r.json();
      })
      .then(function (doc) {
        if (doc.notFound) return doc;
        var latest = doc.info && doc.info.version;
        var files = (doc.releases && latest && doc.releases[latest]) || [];
        return {
          latest: latest || null,
          lastPublish: files.length ? files[0].upload_time_iso_8601 || files[0].upload_time : null,
          deprecated: null,
          maintainers: null,
          license: doc.info && doc.info.license ? doc.info.license : null
        };
      })
      .catch(function (e) { return { error: e.message }; });
  }

  function liveCheck() {
    var a = state.analysis;
    if (!a) return;
    if (state.isDemo) {
      state.registry = Core.DEMO_REGISTRY;
      state.analysis = Core.analyze(a.parsed, state.registry, Core.DEMO_NOW);
      render();
      $('liveStatus').textContent = 'Demo uses a fixed registry snapshot so the report is identical offline. Paste a real manifest for a true live check.';
      return;
    }
    var names = [];
    var seen = {};
    a.parsed.deps.forEach(function (d) {
      if (d.kind === 'source') return;
      if (!seen[d.name]) { seen[d.name] = true; names.push(d); }
    });
    var capped = names.slice(0, 100);
    var btn = $('liveBtn');
    btn.disabled = true;
    var registry = {};
    var done = 0;
    var queue = capped.slice();
    function worker() {
      var next = queue.shift();
      if (!next) return Promise.resolve();
      var fetcher = next.ecosystem === 'pypi' ? fetchPypi : fetchNpm;
      return fetcher(next.name).then(function (info) {
        registry[next.name] = info;
        done++;
        $('liveStatus').textContent = 'Checking registry: ' + done + ' of ' + capped.length + ' packages...';
        return worker();
      });
    }
    var workers = [];
    for (var i = 0; i < Math.min(6, capped.length); i++) workers.push(worker());
    Promise.all(workers).then(function () {
      state.registry = registry;
      state.analysis = Core.analyze(a.parsed, registry, Date.now());
      render();
      btn.disabled = false;
      $('liveStatus').textContent = 'Live check done: ' + capped.length + ' packages checked' +
        (names.length > capped.length ? ' (first 100 of ' + names.length + ')' : '') +
        '. Score is now ' + state.analysis.score + '/100.';
    });
  }

  function downloadReport() {
    if (!state.analysis) return;
    var blob = new Blob([Core.markdownReport(state.analysis)], { type: 'text/markdown' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'depdoctor-report.md';
    link.click();
    URL.revokeObjectURL(url);
  }

  $('analyzeBtn').addEventListener('click', function () { analyzeText($('pasteBox').value, false); });
  $('demoBtn').addEventListener('click', function () {
    $('pasteBox').value = Core.DEMO_PACKAGE_JSON;
    analyzeText(Core.DEMO_PACKAGE_JSON, true);
  });
  $('clearBtn').addEventListener('click', function () {
    $('pasteBox').value = '';
    state.analysis = null;
    state.registry = null;
    ['dashboardCard', 'findingsCard', 'depsCard'].forEach(function (id) { $(id).classList.add('hidden'); });
    setStatus('Cleared. Paste a manifest or load the demo.');
  });
  $('liveBtn').addEventListener('click', liveCheck);
  $('downloadBtn').addEventListener('click', downloadReport);
  $('copyBtn').addEventListener('click', function () {
    if (!state.analysis) return;
    var text = Core.markdownReport(state.analysis);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        $('liveStatus').textContent = 'Markdown report copied to the clipboard.';
      }, function () {
        $('liveStatus').textContent = 'Clipboard was blocked by the browser. Use Download instead.';
      });
    } else {
      $('liveStatus').textContent = 'Clipboard is unavailable here. Use Download instead.';
    }
  });
  $('searchBox').addEventListener('input', renderFindings);
  $('severityFilter').addEventListener('change', renderFindings);

  var drop = $('dropZone');
  var fileInput = $('fileInput');
  drop.addEventListener('click', function () { fileInput.click(); });
  drop.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  ['dragover', 'dragenter'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('drag'); });
  });
  function readFile(file) {
    if (!file) return;
    file.text().then(function (text) {
      $('pasteBox').value = text;
      analyzeText(text, false);
    }, function () { setStatus('Could not read that file.', true); });
  }
  drop.addEventListener('drop', function (e) { readFile(e.dataTransfer.files[0]); });
  fileInput.addEventListener('change', function () { readFile(fileInput.files[0]); });
})();

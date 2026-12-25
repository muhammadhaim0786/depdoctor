# DepDoctor

Is your dependency list quietly rotting? Paste a `package.json` or
`requirements.txt` and get a dependency health report in seconds: wildcard
pins, duplicates, deprecated and dormant packages, and how many majors
behind you are. It runs entirely in your browser. No signup, no install,
your manifest is never uploaded.

## Why this exists

Dependencies do not send invoices. They go dormant, get deprecated, or sit
majors behind until a routine upgrade becomes a rewrite:

- A November 2026 study of the 15,868 npm packages with at least a million
  weekly downloads found 34.7% had not published a stable release in the
  preceding 24 months, and 4.6% had been formally deprecated. Only 3.2% of
  dormant packages said so in their README, so the rot is mostly silent.
  (Research Square, "Dormant at the core", Nov 2026:
  https://www.researchsquare.com/article/rs-11614271/latest.pdf)
- One ordinary Next.js `package.json` left alone for two years accumulated
  82 known advisories across 11 packages, 8 of them a major version behind,
  while 79 of the 82 fixes were a patch or minor upgrade away.
  (inlinr, "What outdated dependencies cost", Nov 2026:
  https://inlinr.com/guides/cost-of-outdated-dependencies)
- Sonatype counted more than 454,600 new malicious open-source packages in
  2025 alone, which is what an unpinned `*` range can pull in overnight.
  (Sonatype 2026 State of the Software Supply Chain, via
  https://techdebt.guru/dependency-management/)

`npm outdated` and Dependabot help once they are set up in a repo.
DepDoctor is for the moment before that: a quick, honest read on any
manifest you can paste, including one from a project you just inherited.

## What it checks

Offline, instantly, in the page:

- Wildcard and unpinned specs (`*`, `latest`, bare names in requirements)
- Loose ranges that can cross breaking releases (`>=`, `||`, `1.x`)
- The same package declared in two sections with drifting specs
- Known deprecated or maintenance-mode packages (request, node-sass,
  tslint, moment, nose, pycrypto, and friends), each with a replacement
- Git, file and URL dependencies that skip registry checks
- Moving dist-tags (`next`, `beta`) and prerelease pins
- Overlapping tools installed together (two date libraries, two test
  runners, three HTTP clients: usually a half-finished migration)
- Build and test tooling sitting in `dependencies` instead of
  `devDependencies`, missing `engines`, missing license, dependency count

Optional live check (one button, package names only are sent):

- Latest version on npm or PyPI vs what you declared, majors behind
  counted, with 0.x minors treated as breaking territory
- Dormant packages: no release in 12+ months (medium) or 24+ months (high)
- Registry deprecation messages, packages not found, single-maintainer
  packages

Every finding comes with a plain-language explanation and a fix. The
report exports as Markdown for a ticket or a pull request.

## The score

Health score starts at 100. Critical findings cost 15 points, high 8,
medium 4, low 1.5, info 0.5, floored at 0. Grades: A 90+, B 80+, C 65+,
D 50+, F below. The formula is deliberately simple and printed in the UI,
so every number is checkable. A demo project with a wildcard pin, a
deprecated `request`, duplicate React and two date libraries scores 34/100
offline, and the smoke test pins that number.

## Run it

Open `index.html` in any browser. That is the whole install. There is no
build step and no dependency to install, which felt appropriate.

Try the built-in demo, or paste `sample-package.json` /
`sample-requirements.txt` from this repo.

## Test it

```bash
node smoke-test.js            # 50 checks: parsing, spec classification,
                              # version math, designed demo counts,
                              # requirements.txt, registry edge cases,
                              # failure cases
node tools/dom-smoke-test.js  # 15 checks: demo flow, live snapshot,
                              # filter, failure path, clear
```

## Honest limits

- Declared dependencies only. DepDoctor does not resolve your transitive
  tree and is not a vulnerability scanner. Pair it with `npm audit` or
  `pip-audit`.
- The live check reads the public npm and PyPI registries, capped at the
  first 100 unique packages. Private packages will report as not found.
- Dormant is not the same as dead. A finished, stable package may not need
  releases. DepDoctor flags it so a human makes that call.
- The known-deprecated list is small and conservative on purpose. The live
  registry deprecation check is the broader net.

## License

MIT. See [LICENSE](LICENSE).

Built by Muhammad Haim as part of a weekly open-source factory: useful
developer tools, browser-only where possible, shipped with tests.

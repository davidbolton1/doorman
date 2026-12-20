// Spins up every mock profile, scans it and writes scorecards to examples/.
//   npm run demo                 scan all profiles
//   npm run demo -- --serve NAME keep one mock running so you can point the CLI at it
import { mkdirSync, writeFileSync } from 'node:fs';
import { startMock, PROFILES, SCAN_OPTIONS } from '../mocks/servers.js';
import { scan } from '../src/scan.js';
import { renderHtml } from '../src/report/html.js';

const serveIdx = process.argv.indexOf('--serve');
if (serveIdx !== -1) {
  const name = process.argv[serveIdx + 1] || 'reference';
  if (!PROFILES[name]) { console.error(`Unknown profile. Pick one of: ${Object.keys(PROFILES).join(', ')}`); process.exit(2); }
  const m = await startMock(PROFILES[name]);
  console.log(`Mock "${name}" listening at ${m.url}\n`);
  const hdr = Object.entries(SCAN_OPTIONS[name]?.headers || {}).map(([k, v]) => ` \\\n    -H "${k}: ${v}"`).join('');
  console.log(`  node bin/doorman.js ${m.url}${hdr} \\\n    --token ${m.mint()} \\\n    --foreign-token ${m.foreign()}\n`);
  console.log('Ctrl+C to stop.');
} else {
  mkdirSync('examples', { recursive: true });
  const rows = [];
  for (const [name, cfg] of Object.entries(PROFILES)) {
    const m = await startMock(cfg);
    const report = await scan(m.url, { token: m.mint(), foreignToken: m.foreign(), delayMs: 0, ...(SCAN_OPTIONS[name] || {}) });
    writeFileSync(`examples/${name}.html`, renderHtml(report));
    const flagged = report.results.filter((r) => r.status === 'fail' || r.status === 'warn').map((r) => r.id);
    rows.push([name, report.score.grade, report.score.verdicts.connect, report.score.verdicts.locked, flagged.join(' ') || '-']);
    await m.close();
  }
  const w = [24, 6, 9, 9];
  console.log(['profile', 'grade', 'connect', 'locked', 'flagged'].map((h, i) => h.padEnd(w[i] || 0)).join(''));
  for (const r of rows) console.log(r.map((c, i) => String(c).padEnd(w[i] || 0)).join(''));
  console.log(`\nScorecards written to examples/`);
}

// Which failures should break a build. Shared by the CLI and the GitHub Action.
import { CHECKS } from './catalog.js';

export function failures(report, { failOn = 'must', ignore = [] } = {}) {
  const levels = { must: ['MUST'], should: ['MUST', 'SHOULD'], never: [] }[failOn];
  return report.results.filter((r) => r.status === 'fail' && levels.includes(CHECKS[r.id].level) && !ignore.includes(r.id));
}

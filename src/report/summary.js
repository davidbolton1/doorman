// The bottom line and the fix-first list, shared by every report format.
import { CHECKS } from '../catalog.js';

// Lower rank = fix sooner.
export function rankOf(result) {
  const c = CHECKS[result.id];
  if (result.status === 'fail' && (result.critical ?? c.critical)) return 0;
  if (result.status === 'fail' && c.blocking) return 1;
  if (result.status === 'fail' && c.level === 'MUST') return 2;
  if (result.status === 'fail') return c.level === 'INFO' ? 5 : 3;
  return 4; // warnings
}

export const RANK_LABEL = ['Security', 'Blocks clients', 'Spec MUST', 'Spec SHOULD', 'Warning', 'Setup'];

export function fixList(report) {
  return report.results
    .filter((r) => r.status === 'fail' || r.status === 'warn')
    .map((r) => ({ ...r, rank: rankOf(r), check: CHECKS[r.id] }))
    .sort((a, b) => a.rank - b.rank);
}

export function headline(report) {
  const { verdicts, critical } = report.score;
  const fixes = fixList(report);
  const fails = fixes.filter((f) => f.status === 'fail');
  const warns = fixes.length - fails.length;
  const first = fixes[0];
  const more = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  if (report.setupProblem) return `This run doesn't prove anything yet. ${report.setupProblem}`;
  if (verdicts.connect === 'open') {
    return "This server answered without asking for a token. If it's meant to be public that's fine. Otherwise nothing else here matters until auth is switched on.";
  }
  if (critical && first.id === 'RS-06') {
    return `${verdicts.connect === 'yes' ? 'Clients can connect but' : "Clients can't connect yet and"} some requests get in with no token at all. Fix RS-06 before anything else.`;
  }
  if (critical) {
    return `${verdicts.connect === 'yes' ? 'Clients can connect but' : "Clients can't connect yet and"} a token that should have been rejected got in. Fix ${first.id} before anything else.`;
  }
  if (verdicts.connect === 'no') {
    const blockers = fails.filter((f) => f.rank <= 1).length;
    return blockers === 1
      ? `Spec-compliant clients will stop before login, and ${first.id} is the reason. Fix that first.`
      : `Spec-compliant clients will stop before login. There are ${blockers} blocking issues, starting with ${first.id}.`;
  }
  if (verdicts.locked === 'unclear') {
    const silent = report.results.filter((r) => r.inconclusive);
    if (silent.length) return `Clients can connect but ${silent.length === 1 ? 'one bad token' : `${silent.length} bad tokens`} got no answer at all, so there's no telling if the door is locked. Start with ${silent[0].id} and your server's logs.`;
    return `Clients can connect but one token got an answer that might mean it was accepted. ${first.id} explains how to confirm.`;
  }
  const lockedNote = ['yes', 'probably'].includes(verdicts.locked) ? 'every forged token was turned away' : 'the token probes did not run';
  // Without a good token to compare with, a server that rejects everyone looks exactly the same.
  if (verdicts.locked === 'probably') {
    const left = fixes.length ? ` ${more(fixes.length, 'smaller thing')} left to tidy up.` : '';
    return `Clients can connect and ${lockedNote}, but no valid token got in either so a server that rejects everyone would look the same. Use doorman lab or a working --token to be sure.${left}`;
  }
  if (fails.length) return `Clients can connect and ${lockedNote}. ${more(fails.length, 'smaller issue')}${warns ? ` and ${more(warns, 'warning')}` : ''} left to tidy up.`;
  if (warns) return `Clients can connect and ${lockedNote}. Just ${more(warns, 'warning')} to look at.`;
  return `Clients can connect and ${lockedNote}. Every check passed.`;
}

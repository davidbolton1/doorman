// Compact markdown summary, sized for a PR comment or $GITHUB_STEP_SUMMARY.
import { CHECKS, titleOf } from '../catalog.js';
import { RECIPES, recipeFor } from '../recipes.js';
import { headline } from './summary.js';

const cell = (s) => String(s ?? '').replace(/[\\|]/g, '\\$&').replace(/\n/g, '<br>');

export function renderMarkdown(report) {
  const { score } = report;
  const icon = { pass: '✅', fail: '❌', warn: '⚠️', skip: '➖', info: 'ℹ️' };
  const connect = { yes: 'yes', no: '**no**', open: 'no auth required' }[score.verdicts.connect];
  const locked = { yes: 'yes', no: '**NO**', probably: 'probably', unclear: '**unclear**', unknown: 'not tested' }[score.verdicts.locked];
  const n = score.counts;
  const lines = [
    `## Doorman: Grade ${score.grade}${score.grade === 'N/A' ? '' : ` (${score.points}/100)`}`,
    '',
    `\`${report.target}\` checked against MCP spec ${report.specVersion}`,
    '',
    `**Clients can connect:** ${connect} · **Door locked:** ${locked} · ${n.pass} passed, ${n.fail} failed, ${n.warn} warnings, ${n.skip} skipped`,
    '',
  ];
  if (report.setupProblem) lines.push('> [!WARNING]', `> ${headline(report)}`, '');
  else if (score.critical) lines.push('> [!CAUTION]', `> ${headline(report)} Treat this as a security incident and not a style issue.`, '');

  const problems = report.results.filter((r) => r.status === 'fail' || r.status === 'warn');
  if (problems.length) {
    lines.push('| | Check | Level | What happened | Fix |', '|---|---|---|---|---|');
    for (const r of problems) {
      const c = CHECKS[r.id];
      lines.push(`| ${icon[r.status]} | **${r.id}** [${cell(titleOf(r))}](${c.ref.url}) | ${c.level} | ${cell(r.detail)} | ${cell(c.fix)} |`);
    }
  } else {
    lines.push('No failures or warnings.');
  }
  const ids = new Set(problems.map((r) => recipeFor(r.id)).filter(Boolean));
  for (const recipe of report.setupProblem ? [] : Object.values(RECIPES).filter((x) => ids.has(x))) {
    lines.push('', `<details><summary><b>${recipe.title}</b>: code for ${Object.keys(recipe.code).join(', ')}</summary>`, '', recipe.why);
    for (const [name, code] of Object.entries(recipe.code)) lines.push('', `**${name}**`, '', `\`\`\`${name.startsWith('Type') ? 'js' : 'python'}`, code, '```');
    lines.push('', '</details>');
  }
  const skipped = report.results.filter((r) => r.status === 'skip').map((r) => r.id);
  if (skipped.length) lines.push('', `<sub>Skipped: ${skipped.join(', ')}</sub>`);
  lines.push('');
  return lines.join('\n');
}

import { CHECKS, GROUPS, titleOf } from '../catalog.js';
import { recipeFor } from '../recipes.js';
import { headline, fixList, RANK_LABEL } from './summary.js';

const paint = (on) => {
  const c = (code) => (s) => (on ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { bold: c('1'), dim: c('2'), red: c('31'), green: c('32'), yellow: c('33'), cyan: c('36'), inverse: c('7') };
};

// Wraps text to the terminal width with a hanging indent.
function wrap(text, indent, width) {
  const max = Math.max(40, width - indent.length);
  const out = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      if (line && (line.length + word.length + 1) > max) { out.push(indent + line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(indent + line);
  }
  return out;
}

export function renderTerminal(report, { color = true, verbose = false, width = 100, htmlPath = null } = {}) {
  const { bold, dim, red, green, yellow, cyan } = paint(color);
  const icon = { pass: green('✔'), fail: red('✘'), warn: yellow('▲'), skip: dim('–'), info: cyan('i') };
  const lvl = (l) => (l === 'MUST' ? red(l) : l === 'SHOULD' ? yellow(l) : dim(l));
  const out = [];
  const { score } = report;
  const w = Math.min(width, 110);

  out.push('');
  out.push(`${bold('Doorman')} ${dim(`· MCP auth check · spec ${report.specVersion}${report.mode.lab ? ' · lab mode' : ''}`)}`);
  out.push(`${dim('Target')} ${report.target}`);
  out.push('');

  for (const [group, label] of Object.entries(GROUPS)) {
    const rows = report.results.filter((r) => CHECKS[r.id].group === group);
    const ran = rows.filter((r) => r.status !== 'skip');
    const problems = rows.filter((r) => r.status === 'fail' || r.status === 'warn');
    const passed = rows.filter((r) => r.status === 'pass' || r.status === 'info');

    if (!verbose && !ran.length) {
      const why = rows[0]?.detail?.startsWith('Pass --token') ? 'pass --token to run' : group === 'lab' && !report.mode.lab && !report.discovered.open ? 'runs in lab mode' : rows[0]?.detail?.startsWith('Skipped because this is Doorman') ? 'using the lab issuer' : rows[0]?.detail?.replace(/^Skipped because /, '').replace(/\.$/, '') || 'skipped';
      out.push(`${icon.skip} ${dim(label.padEnd(30))}${dim(`skipped, ${why}`)}`);
      continue;
    }
    if (!verbose && !problems.length) {
      out.push(`${icon.pass} ${label.padEnd(30)}${green(`${passed.length}/${ran.length} passed`)}`);
      continue;
    }

    const tally = [`${passed.length}/${ran.length} passed`];
    const nf = problems.filter((r) => r.status === 'fail').length;
    const nw = problems.length - nf;
    if (nf) tally.push(red(`${nf} failed`));
    if (nw) tally.push(yellow(`${nw} warning${nw > 1 ? 's' : ''}`));
    out.push(`${nf ? icon.fail : problems.length ? icon.warn : icon.pass} ${bold(label.padEnd(30))}${tally.join(dim(' · '))}`);

    for (const r of verbose ? rows : problems) {
      const def = CHECKS[r.id];
      out.push(`    ${icon[r.status]} ${dim(r.id.padEnd(7))} ${r.status === 'skip' ? dim(def.title) : titleOf(r)} ${dim('[')}${lvl(def.level)}${dim(']')}`);
      if (r.status === 'fail' || r.status === 'warn' || verbose) out.push(...wrap(r.detail, '              ', w).map((l) => (r.status === 'skip' ? dim(l) : l)));
      if (r.status === 'fail' || r.status === 'warn') out.push(...wrap(`Fix: ${def.fix}`, '              ', w).map((l, i) => (i === 0 ? l.replace('Fix:', cyan('Fix:')) : l)));
    }
    if (!verbose && passed.length) out.push(dim(`    + ${passed.length} passed`));
  }

  out.push('');
  const g = score.grade;
  const gradeColor = g === 'A' ? green : g === 'B' || g === 'C' ? yellow : g === 'N/A' ? cyan : red;
  const connect = { yes: green('yes'), no: red('no'), open: cyan('no auth required') }[score.verdicts.connect];
  const locked = { yes: green('yes'), no: red(bold('NO')), probably: yellow('probably'), unclear: yellow('unclear'), unknown: dim('not tested') }[score.verdicts.locked];
  out.push(`${bold('Grade')} ${gradeColor(bold(g))} ${g === 'N/A' ? '' : dim(`(${score.points}/100)`)}   ${bold('Clients can connect:')} ${connect}   ${bold('Door locked:')} ${locked}`);
  out.push(...wrap(headline(report), '', w));

  const fixes = fixList(report);
  if (fixes.length) {
    out.push('');
    out.push(bold('Fix first'));
    fixes.slice(0, 5).forEach((f, i) => {
      const tag = f.rank === 0 ? red(RANK_LABEL[0]) : f.rank <= 2 ? red(RANK_LABEL[f.rank]) : f.rank === 3 ? yellow(RANK_LABEL[3]) : dim(RANK_LABEL[f.rank]);
      out.push(`  ${i + 1}. ${f.id.padEnd(7)} ${titleOf(f)} ${dim('·')} ${tag}`);
    });
    if (fixes.length > 5) out.push(dim(`     and ${fixes.length - 5} more`));
    const coded = fixes.find((f) => recipeFor(f.id));
    if (coded) out.push('', `${dim('Code to fix it:')} npx mcp-doorcheck explain ${coded.id}`);
  }

  out.push('');
  const n = score.counts;
  out.push(dim(`${n.pass + n.info} passed · ${n.fail} failed · ${n.warn} warning${n.warn === 1 ? '' : 's'} · ${n.skip} skipped · ${report.transcript.length} requests in ${report.durationMs}ms`));
  if (!verbose) out.push(dim(htmlPath ? `Full report with evidence and replayable requests: ${htmlPath}` : 'Add --html report.html for evidence and replayable requests, or --verbose to list every check.'));
  out.push('');
  return out.join('\n');
}

// Live one-line progress on stderr while a scan runs. No-op when stderr isn't a terminal.
export function progress(stream = process.stderr, { color = true } = {}) {
  if (!stream.isTTY) return { tick: () => {}, done: () => {} };
  const { dim, green, red, yellow } = paint(color);
  const frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  let i = 0; let group = 'Starting'; let counts = { pass: 0, fail: 0, warn: 0 };
  const draw = () => {
    const tally = [counts.pass ? green(`${counts.pass}✔`) : '', counts.fail ? red(`${counts.fail}✘`) : '', counts.warn ? yellow(`${counts.warn}▲`) : ''].filter(Boolean).join(' ');
    stream.write(`\r\x1b[2K${dim(frames[i++ % frames.length])} ${group}…  ${tally}`);
  };
  const timer = setInterval(draw, 90);
  timer.unref?.();
  return {
    tick(id, status) {
      group = GROUPS[CHECKS[id].group];
      if (status === 'pass' || status === 'info') counts.pass++;
      else if (counts[status] !== undefined) counts[status]++;
      draw();
    },
    done() { clearInterval(timer); stream.write('\r\x1b[2K'); },
  };
}

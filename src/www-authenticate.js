// Parses WWW-Authenticate header values into challenges per RFC 9110 Section 11.6.1.
// Handles multiple challenges in one header, quoted strings with escapes and token68.

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+/;
const PARAM = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)[ \t]*=[ \t]*/;
const TOKEN68 = /^[A-Za-z0-9\-._~+/]+=*(?=[ \t]*(,|$))/;

export function parseWwwAuthenticate(header) {
  if (!header) return [];
  let s = String(header);
  const challenges = [];
  let current = null;

  const trim = () => { s = s.replace(/^[ \t,]+/, ''); };
  const readValue = () => {
    if (s[0] === '"') {
      let out = '';
      let i = 1;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 2; } else { out += s[i++]; }
      }
      s = s.slice(i + 1);
      return out;
    }
    const m = s.match(TOKEN);
    const v = m ? m[0] : '';
    s = s.slice(v.length);
    return v;
  };

  const isParam = () => { const m = s.match(PARAM); return m && s[m[0].length] !== '=' ? m : null; };

  trim();
  while (s.length) {
    const param = current && isParam();
    if (param) {
      s = s.slice(param[0].length);
      current.params[param[1].toLowerCase()] = readValue();
    } else {
      const scheme = s.match(TOKEN);
      if (!scheme) { s = s.slice(1); trim(); continue; }
      s = s.slice(scheme[0].length).replace(/^[ \t]+/, '');
      current = { scheme: scheme[0], params: {} };
      challenges.push(current);
      if (!isParam()) {
        const t68 = s.match(TOKEN68);
        if (t68) { current.token68 = t68[0]; s = s.slice(t68[0].length); }
      }
    }
    trim();
  }
  return challenges;
}

export function bearerChallenge(header) {
  return parseWwwAuthenticate(header).find((c) => c.scheme.toLowerCase() === 'bearer') || null;
}

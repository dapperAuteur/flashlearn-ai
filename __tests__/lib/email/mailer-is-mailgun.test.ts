/**
 * @jest-environment node
 *
 * The ecosystem Email rule (CLAUDE.md): FlashLearnAI sends through Mailgun only. Until 2026-12-07
 * the app carried an unused Resend dependency and an SMTP path through nodemailer, and the shared
 * rules still listed it as "on Resend". This guard keeps a second mailer from coming back
 * unnoticed: no dependency on one, and no source file importing one.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const OTHER_MAILERS = ['resend', 'nodemailer', '@sendgrid/mail', 'postmark', '@aws-sdk/client-ses'];
const SOURCE_DIRS = ['app', 'components', 'lib', 'hooks', 'contexts', 'models', 'types', 'utils', 'scripts'];
const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // a folder this repo does not have
  }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (SOURCE_FILE.test(name)) out.push(path);
  }
  return out;
}

describe('the only mailer is Mailgun', () => {
  it('depends on mailgun.js and on no other mailer', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });

    expect(deps).toContain('mailgun.js');
    expect(deps.filter((d) => OTHER_MAILERS.includes(d) || d === '@types/nodemailer')).toEqual([]);
  });

  it('has no source file that imports another mailer', () => {
    const importOf = new RegExp(
      String.raw`(?:from\s*|require\(\s*|import\(\s*)['"](?:${OTHER_MAILERS.map((m) => m.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')})['"]`,
    );
    const offenders = SOURCE_DIRS.flatMap((d) => sourceFiles(join(ROOT, d))).filter((f) => importOf.test(readFileSync(f, 'utf8')));

    expect(offenders).toEqual([]);
  });
});

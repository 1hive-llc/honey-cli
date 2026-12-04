import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const rules = [
  ['tracker ID', /\b(?:HIVE|META)-\d+\b/i],
  ['local path', /(?<![\w.])\/(?:tmp|home)(?:\/|\b)/i],
  ['private host', /\b(?:[\w-]+\.)+(?:home\.arpa|internal|lan|corp)\b|https?:\/\/[\w.-]+\.local\b|\b(?:edge-\d+|agents-vm)\b/i],
  ['private capture variable', /\bH189_CAPTURE_DIR\b/],
  ['internal identity', /\b(?:Hermes|Joi|Esm[eé](?:Bee)?)\b/iu],
  ['internal agent name', /\b(?:Pi|Bee|Dot)(?:[\s_-]+(?:Durable|pilot|agent|companion|assistant))\b|\b(?:operator|reviewer|persona|agent|assistant|companion|author)(?:["'\s]*[:=-]["'\s]*|\s+)(?:Pi|Bee|Dot)\b|\b(?:Pi|Bee|Dot)[\s/]+(?:Pi|Bee|Dot)\b|\b(?:Pi|Bee|Dot)\s+(?:said|wrote|reported|reviewed|approved|asked|implemented)\b/i],
];

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const generated = existsSync('dist') ? walk('dist') : [];
let findings = 0;
function scan(path, content, line) {
  for (const [label, pattern] of rules) {
    if (!pattern.test(content)) continue;
    console.error(`${path}${line ? `:${line}` : ''} (${label})`);
    findings++;
  }
}

for (const path of new Set([...tracked, ...generated])) {
  scan(path, path);
  if (path === 'scripts/test-leaks.mjs') continue;
  const lines = readFileSync(path, 'utf8').split('\n');
  lines.forEach((line, index) => scan(path, line, index + 1));
}

console.log(`Scanned ${tracked.length} tracked paths and ${generated.length} generated files. Findings: ${findings}.`);
if (findings) process.exitCode = 1;

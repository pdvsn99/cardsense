// Writes a fingerprint of the files in public into engine.js, so phones can tell
// when they are running an old copy. Run  npm run stamp  after changing them.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = name => fileURLToPath(new URL('../public/' + name, import.meta.url));
const LINE = /const VERSION = '(\w+)';/;

export function check() {
  const text = ['index.html', 'app.js', 'engine.js', 'eye.js', 'holder.js', 'corners.js', 'corner-symbols.js', 'watcher.js', 'link.js', 'lines.js', 'voice.js'].map(f => readFileSync(file(f), 'utf8')).join('\n');
  return { now: text.match(LINE)[1], want: createHash('sha256').update(text.replace(LINE, '')).digest('hex').slice(0, 8) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { want } = check(), engine = file('engine.js');
  writeFileSync(engine, readFileSync(engine, 'utf8').replace(LINE, `const VERSION = '${want}';`));
  console.log('Version', want);
}

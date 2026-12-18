// Fails when two source files differ only in letter case once the extension is dropped
// (e.g. TicTacToe.tsx and tictactoe.ts). macOS and Windows file systems ignore case, so
// `import './TicTacToe'` can load the wrong file there while Linux CI passes.
import { execFileSync } from 'node:child_process';

const files = execFileSync('git', ['ls-files', 'apps', 'packages', 'scripts'], { encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f));
const seen = new Map();
const clashes = [];
for (const file of files) {
  const key = file.replace(/\.(ts|tsx|js|mjs)$/, '').toLowerCase();
  const other = seen.get(key);
  if (other) clashes.push(`${other} and ${file}`);
  else seen.set(key, file);
}
if (clashes.length) {
  console.error(
    `File names that differ only in case (break imports on macOS and Windows):\n  ${clashes.join('\n  ')}`,
  );
  process.exit(1);
}
console.log(`check-file-case: ${files.length} files, no clashes`);

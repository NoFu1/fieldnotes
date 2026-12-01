import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRepository } from './generate-cask.mjs';

export function renderInstallInstructions(repository) {
  validateRepository(repository);
  const owner = repository.split('/')[0];
  return `<!-- homebrew-install:start -->
\`\`\`sh
brew tap ${owner}/fieldnotes https://github.com/${repository}
brew install --cask ${owner}/fieldnotes/fieldnotes
\`\`\`

To update:

\`\`\`sh
brew update && brew upgrade --cask fieldnotes
\`\`\`
<!-- homebrew-install:end -->`;
}
export function updateInstallInstructions(markdown, repository) {
  const marker = /<!-- homebrew-install:start -->[\s\S]*?<!-- homebrew-install:end -->/g;
  if ([...markdown.matchAll(marker)].length !== 1) throw new Error('README must contain exactly one Homebrew installation marker block.');
  return markdown.replace(marker, () => renderInstallInstructions(repository));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , repository, path] = process.argv;
  if (!repository || !path) throw new Error('Usage: node scripts/release-install-instructions.mjs OWNER/REPO README.md');
  writeFileSync(path, updateInstallInstructions(readFileSync(path, 'utf8'), repository));
}

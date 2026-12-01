import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function validateVersion(version) {
  if (typeof version !== 'string' || version !== version.trim() || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error('Release version must be a stable version such as 0.1.0 (without a v prefix).');
  }
  return version;
}
export function validateRepository(repository) {
  if (typeof repository !== 'string' || repository !== repository.trim() || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repository)) {
    throw new Error('Repository must be a GitHub OWNER/REPOSITORY name.');
  }
  return repository;
}
export function generateCask({ repository, version, arm64Sha256, intelSha256 }) {
  validateRepository(repository);
  validateVersion(version);
  for (const [architecture, hash] of [['arm64', arm64Sha256], ['Intel', intelSha256]]) {
    if (typeof hash !== 'string' || hash.length !== 64 || !/^[a-f0-9]{64}$/i.test(hash)) {
      throw new Error(`${architecture} SHA256 must be the actual 64-character checksum of its release DMG.`);
    }
  }
  return `# Generated from the two published release assets. Do not edit checksums by hand.
cask "fieldnotes" do
  arch arm: "aarch64", intel: "x86_64"

  version "${version}"
  sha256 arm:   "${arm64Sha256.toLowerCase()}",
         intel: "${intelSha256.toLowerCase()}"

  url "https://github.com/${repository}/releases/download/v#{version}/Fieldnotes_#{version}_#{arch}.dmg"
  name "Fieldnotes"
  desc "Batch JPEG author, copyright, and map-based GPS editor"
  homepage "https://github.com/${repository}"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :monterey

  app "Fieldnotes.app"

  # The release dependency declares major versions; the app needs Monterey 12.3.
  preflight do
    odie "Fieldnotes requires macOS Monterey 12.3 or newer." if MacOS.version < MacOSVersion.new("12.3")
  end

  zap trash: [
    "~/Library/Application Support/com.fieldnotes.desktop",
    "~/Library/Caches/com.fieldnotes.desktop",
    "~/Library/Preferences/com.fieldnotes.desktop.plist",
    "~/Library/WebKit/com.fieldnotes.desktop",
  ]
end
`;
}

export function checksum(file) {
  const bytes = readFileSync(file);
  if (bytes.length === 0) throw new Error(`Release asset is empty: ${file}`);
  return createHash('sha256').update(bytes).digest('hex');
}
function main() {
  const allowed = new Set(['repository', 'version', 'arm64', 'intel', 'output']);
  const options = {};
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.replace(/^--/, '');
    if (!args[index]?.startsWith('--') || !allowed.has(key) || !args[index + 1] || options[key]) {
      throw new Error('Usage: node scripts/generate-cask.mjs --repository OWNER/REPO --version X.Y.Z --arm64 ARM_DMG --intel INTEL_DMG --output Casks/fieldnotes.rb');
    }
    options[key] = args[index + 1];
  }
  if ([...allowed].some(key => !options[key])) throw new Error('All five cask generation arguments are required.');
  const content = generateCask({ repository: options.repository, version: options.version, arm64Sha256: checksum(options.arm64), intelSha256: checksum(options.intel) });
  writeFileSync(options.output, content);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

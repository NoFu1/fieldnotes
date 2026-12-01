# Releasing Fieldnotes on GitHub and Homebrew

The repository contains the release and Homebrew automation. A public download is available only after the repository is on GitHub and the first signed/notarized release is published. No live GitHub repository or Apple signing credentials are configured by the source alone.

## One-time setup

1. Push this source to [NoFu1/fieldnotes](https://github.com/NoFu1/fieldnotes). Run `sh scripts/init-git.sh` locally first if Git has not been initialized, set the remote to `git@github.com:NoFu1/fieldnotes.git`, and push branch `main`.
2. Enable GitHub Actions. Allow the Homebrew publication workflow to write repository contents. If branch protection blocks its cask update commit, allow that workflow's update or apply its generated cask change through your normal review process.
3. Add the Apple signing/notarization secrets below in **Settings → Secrets and variables → Actions**.
4. The project uses 0BSD (see `LICENSE`). Retain the separate notices and licenses for bundled third-party components.

The same repository serves as both application source and a custom Homebrew tap through an explicit tap URL. You do not need a second `homebrew-fieldnotes` repository. Repository URLs are derived from GitHub's repository metadata; no developer's personal account is hardcoded.

### Apple secrets

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64-encoded Developer ID Application signing certificate exported as `.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | Password for the exported `.p12` |
| `APPLE_SIGNING_IDENTITY` | Developer ID Application signing identity |
| `APPLE_ID` | Apple account used for notarization |
| `APPLE_PASSWORD` | App-specific password for that account |
| `APPLE_TEAM_ID` | Apple developer team identifier |

### Where to obtain the signing values

1. **Create the certificate.** Sign in to [Apple Developer](https://developer.apple.com/account/). You need Apple Developer Program membership for Developer ID distribution. In **Certificates, Identifiers & Profiles → Certificates**, create a **Developer ID Application** certificate. Follow [Apple's certificate instructions](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) to generate and upload a certificate signing request from your Mac. If your team does not allow you to create it, contact its Account Holder.
2. **Export it from Keychain Access.** Download and open the certificate on the Mac that generated the request. Under **My Certificates**, find the certificate together with its private key and export them as a password-protected `.p12` file. That export password becomes `APPLE_CERTIFICATE_PASSWORD`.
3. **Encode the certificate for GitHub.** Keep credential files outside the repository. Convert the `.p12` to a single-line Base64 file:

   ```sh
   openssl base64 -A -in /path/to/DeveloperID.p12 -out /path/to/certificate-base64.txt
   ```

   Put the file's contents into `APPLE_CERTIFICATE` in GitHub Secrets. This encoded file contains the private signing material, so handle it like the original certificate export.
4. **Find the signing identity.** Run:

   ```sh
   security find-identity -v -p codesigning
   ```

   Copy the complete quoted identity beginning with `Developer ID Application:` into `APPLE_SIGNING_IDENTITY`.
5. **Set the account and team.** `APPLE_ID` is your Apple Account email. Find `APPLE_TEAM_ID` in **Membership details** in the developer account; see [Apple's Team ID help](https://developer.apple.com/help/glossary/team-id/).
6. **Generate the notarization password.** At [account.apple.com](https://account.apple.com/), open **Sign-In and Security → App-Specific Passwords** and generate one for this release workflow. Set it as `APPLE_PASSWORD`. Use this app-specific password, rather than your ordinary account password. This requires two-factor authentication; see [Apple's instructions](https://support.apple.com/en-us/102654).

Add the six values at [Fieldnotes → Settings → Secrets and variables → Actions → New repository secret](https://github.com/NoFu1/fieldnotes/settings/secrets/actions). Enter credentials directly in GitHub's secret settings; do not put them in the repository or workflow YAML.

See [Tauri's macOS signing guide](https://v2.tauri.app/distribute/sign/macos/) for certificate export and notarization setup. The release workflow requires complete credentials rather than publishing an unsigned app as a normal public release.

## Create a release

Update all version manifests and lockfiles together:

```sh
npm run version:set -- 0.2.0
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Review and commit the source, then tag that commit:

```sh
git add .
git commit -m "Release 0.2.0"
git tag -a v0.2.0 -m "Fieldnotes 0.2.0"
git push origin main --follow-tags
```

Use your repository's actual default branch if it is not `main`. The workflow verifies the tag and app versions agree. It builds Apple Silicon and Intel installers, signs/notarizes them, and prepares a draft GitHub release after both builds succeed.

Download and test the draft installers on the intended Macs. Check metadata round trips, current-location permission handling, and normal app startup. Publish the draft from GitHub when it is ready for users.

## Homebrew installation and upgrades

Publishing the release triggers the Homebrew cask update workflow. It uses the release's actual installers and SHA-256 checksums to generate a version-pinned `Casks/fieldnotes.rb`, then updates the default branch. It also fills the README's Homebrew installation block with the actual repository owner and URL.

The starter cask intentionally reports that no release has been published. It does not advertise fake downloads or bypass checksum validation.

Once the cask update reaches the default branch, users install through the README's tap command. Future updates use:

```sh
brew update
brew upgrade --cask fieldnotes
```

The cask selects the matching Apple Silicon or Intel installer. Homebrew replaces the app bundle; photo folders, original-file backups, and app settings are retained during normal upgrades. There is no competing in-app self-updater.

The Homebrew workflow saves a `homebrew-cask-vX.Y.Z` artifact containing the generated cask and README before attempting its commit. If branch rules block that push, download those files and apply them through a reviewed commit or pull request.

Check the Homebrew workflow after every publication. A published GitHub release alone is insufficient if its cask update fails or is blocked by branch rules. Do not change installer contents under an existing published version; publish a new version with new checksums.

## Local builds and privacy

```sh
npm run bundle
```

Release outputs are under `src-tauri/target/release/bundle/`. The bundle command stages ExifTool, preserves existing compiler flags, remaps source/home paths to generic build paths, and strips release symbols. Personal presets, imported photos, cached search results, and local environment files are not bundled.

Development/debug builds can contain local paths and should remain local. An unsigned or ad-hoc local build is useful for testing but is not the signed/notarized download expected by this release workflow.

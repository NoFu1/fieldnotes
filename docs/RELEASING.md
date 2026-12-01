# Source releases and Homebrew maintenance

Fieldnotes is published only as source code under 0BSD. The same [GitHub repository](https://github.com/NoFu1/fieldnotes) also serves as the `NoFu1/fieldnotes` Homebrew tap. Its formula downloads a checksummed source archive and builds the app on the user's Mac. There are no published Fieldnotes app binaries, bottles, Apple signing certificates, or notarization requirements.

Homebrew supplies build dependencies. The final app uses a local ad-hoc signature; this does not use an Apple account. Keep the notices for bundled third-party components, including ExifTool.

## Bootstrap before the first tag

The initial formula pins an immutable full Git commit and its actual archive SHA-256, with an explicit application version. This makes installation possible before the first source release, without inventing a tag or download.

Because app source and the formula share one repository, use two commits when bootstrapping a source change:

1. Commit and push the application changes first.
2. Run the formula updater against that complete source commit, review the generated URL/checksum, then commit and push the formula change.

For example, after pushing a commit whose app version is `0.1.0`:

```sh
node scripts/update-homebrew-formula.mjs --version 0.1.0 --ref FULL_40_CHARACTER_COMMIT_SHA --output Formula/fieldnotes.rb
git diff -- Formula/fieldnotes.rb
git add Formula/fieldnotes.rb
git commit -m "Update Homebrew source snapshot"
git push origin main
```

The placeholder must be replaced with the actual immutable commit SHA. The updater downloads the GitHub archive, calculates its checksum, and validates the app version in the npm, Cargo, lockfile, and Tauri manifests inside that archive. It changes only the marked source metadata in the formula. It refuses downgrades, leaves identical inputs unchanged, increments `revision` for changed source at the same version, and resets revisions when the application version advances.

Use `--dry-run` instead of `--output ...` to review generated content without writing it. `--archive /path/to/cached-source.tar.gz` is available for offline validation, but that file must be the exact archive from the generated GitHub URL.

## Publish a new source version later

No tag or release needs to be created as part of preparing the tap. When you decide to publish a source version:

```sh
npm run version:set -- 0.2.0
node scripts/release-validate.mjs v0.2.0
npm test
npm run build
npm run prepare:exiftool
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

Review and commit the application version change, then create and push the source tag:

```sh
git add .
git commit -m "Release 0.2.0"
git tag -a v0.2.0 -m "Fieldnotes 0.2.0"
git push origin main --follow-tags
```

These are instructions for a future release, not steps the setup process runs automatically. Use your intended version and actual default branch.

Wait for source checks to pass. On [GitHub Releases](https://github.com/NoFu1/fieldnotes/releases), draft a release using the existing tag and add release notes and the installation link. GitHub automatically provides source archives. Do not attach locally generated apps or DMGs.

## Update the formula after publishing

The **Update Homebrew source formula** workflow runs when a stable source release is published. It verifies that it is the latest stable release, downloads the tagged source archive, validates the archived app versions, computes the real SHA-256, and commits the formula update to the default branch. It uses only `GITHUB_TOKEN` with repository contents permission, not Apple credentials. It does not build or publish app binaries.

The workflow is also available manually under **Actions → Update Homebrew source formula → Run workflow**, with an application version and an optional full commit SHA for bootstrap snapshots. This updates the formula only; it does not create a tag or release.

If branch protection or a concurrent change prevents the push, the workflow retains a `homebrew-source-formula` artifact and a summary explaining the failure. Apply that generated formula through your normal pull-request process. A published source release alone does not update Homebrew if this workflow's change has not reached the default branch.

You can perform the same update locally after the source tag exists:

```sh
node scripts/update-homebrew-formula.mjs --version 0.2.0 --output Formula/fieldnotes.rb
ruby -c Formula/fieldnotes.rb
git diff -- Formula/fieldnotes.rb
git add Formula/fieldnotes.rb
git commit -m "Update Homebrew source formula to 0.2.0"
git push origin main
```

Do not overwrite an existing release/tag to replace its source. Publish a new application version, or deliberately update an immutable bootstrap source commit and its formula revision.

## Dependency fetching and build isolation

Recent Homebrew versions may require explicit trust for the formula: `brew trust --formula NoFu1/fieldnotes/fieldnotes`. This grants trust to the named formula rather than every package in the tap.

The formula declares Node.js, Rust, and ExifTool as build dependencies and uses the host Mac's native architecture. It explicitly allows network access during the build phase for registry downloads, while denying it for formula tests and post-installation.

`npm ci` uses `package-lock.json` and Cargo uses `--locked` with `Cargo.lock`. The formula isolates npm configuration and Cargo/npm caches from personal configuration, selects Homebrew's Rust compiler, removes inherited signing and wrapper variables, and forces local ad-hoc signing. It does not use `--no-sandbox` or require disabling Homebrew restrictions. Registry downloads are necessary; this is not an offline/vendored-dependency formula.

The app lives under the versioned keg's `libexec/Fieldnotes.app`. The launcher and optional Applications symlink point through Homebrew's stable `opt` path. Upgrades change that target rather than editing photo folders or application data. The bundle identifier remains `com.fieldnotes.desktop`.

## Validation

```sh
npm test
npm run build
brew ruby scripts/homebrew-formula-test.rb
```

The build-plan check loads Homebrew's actual formula DSL but stubs build commands. It checks dependency/network declarations, environment isolation, command arguments, source checksum metadata, and executable launcher behavior. It is not an installation/upgrade test.

See [Homebrew validation results](HOMEBREW-TESTING.md) for actual attempts, environment limitations, and the repeatable installation/upgrade check. A supported Xcode/Command Line Tools installation is required by Homebrew before it will start building.

For a complete local regression test on a supported Mac without an existing Fieldnotes installation:

```sh
node scripts/test-homebrew-install.mjs --help
node scripts/test-homebrew-install.mjs
```

The script creates a unique local tap, builds two synthetic source versions, runs real installation, formula tests, and upgrade, and checks the stable launcher, native architecture, signature, bundled engine, identity, and preservation fixtures. It cleans up only owned test installations/taps. Build dependencies may be installed/upgraded and are retained; logs and source fixtures remain in the printed temporary directory. It does not create Git tags, change the main repository, open the GUI, or publish binaries.

The **Test Homebrew source installation** workflow runs this on native Apple Silicon and Intel runners for formula/test changes and can also be started manually. It retains build logs only, not app binaries.

Normal installation checks include:

```sh
brew install NoFu1/fieldnotes/fieldnotes
brew test NoFu1/fieldnotes/fieldnotes
fieldnotes --version
fieldnotes --app-path
```

The formula test checks the installed app, local signature, bundle identity, launcher, and bundled ExifTool without launching the GUI or requesting location permission. GUI startup and macOS location prompts still need a manual check on each target architecture.

# Homebrew validation results

Last checked: 2026-12-01.

## Verified locally

- Loaded the real formula through the installed Homebrew DSL.
- Downloaded the actual immutable GitHub bootstrap archive and verified its SHA-256.
- Validated that the archived app manifests and lockfiles agree on version `0.1.0`.
- Tested updater URL/ref validation, bounded downloads, checksums, archive manifest validation, idempotence, same-version revisions, and downgrade rejection.
- Checked the planned npm/Cargo commands, certificate-free signing configuration, scoped caches/configuration, and launcher `--version`/`--app-path` behavior with an isolated build-plan harness. This harness does not execute compilation.
- Built the frontend containing both Homebrew and direct-source update instructions.
- Updated the real existing tap and loaded the production formula metadata through Homebrew: version `0.1.0`, revision `1`, immutable reviewed app source, and build-only dependencies. Homebrew 7 required explicit trust for the named formula; the instructions document it.

## Actual installation attempt: blocked before compilation

A temporary local tap was created and a real `brew install --formula --build-from-source` was attempted. Homebrew successfully resolved the formula and verified the source download, but the machine's toolchain did not satisfy Homebrew's build preflight:

- Host architecture: Apple Silicon.
- Host macOS: `27.2.1`.
- Homebrew: `7.0.18`.
- Installed Xcode: `26.0.1`; Homebrew required Xcode/Command Line Tools `27.0`.

The normal dependency plan proposed updates to existing build tools. It was cancelled before those tools were installed. A developer-mode retry using already installed Node.js, Rust, and ExifTool (`--ignore-dependencies`) reached the same Xcode/Command Line Tools refusal. No dependency, SDK, or operating-system update was forced, and no sandbox check was disabled.

The temporary tap and owned synthetic settings/photo/backup fixtures were removed afterward. The fixtures were unchanged during these blocked attempts; that is not evidence of a completed upgrade test.

## Still unverified

- A completed normal Homebrew installation and upgrade on this host.
- Build-time npm/Cargo fetching inside Homebrew's real build sandbox, since compilation never started.
- A completed Intel Homebrew installation.
- Finder/GUI launch and location permission behavior of a Homebrew-installed app.
- Actual settings/photo/backup preservation across a successful Homebrew upgrade.

The formula avoids architecture-specific binaries and builds natively on either host, but native Intel behavior must be verified on an Intel Mac or runner. Do not treat the build-plan tests as a substitute for these checks.

## Repeating the checks

Use a Mac whose Xcode and Command Line Tools satisfy its Homebrew version. Run `node scripts/test-homebrew-install.mjs --help` and then `node scripts/test-homebrew-install.mjs` as described in the release guide, or use the **Test Homebrew source installation** GitHub Actions workflow on native Apple Silicon and Intel runners. It does not create tags/releases or publish app binaries. Keep the app closed while upgrading. Test with synthetic photos/settings first; the repository does not contain private user data.

Any later successful run should record the toolchain, architecture, source versions, and results here, including whether the GUI and location permission were exercised. No version tag, GitHub release, or prebuilt app artifact was published during this preparation.

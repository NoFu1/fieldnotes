# Publishing Fieldnotes source releases

Fieldnotes is distributed as source code under 0BSD. Publishing source does not require Apple Developer membership, certificates, signing secrets, or notarization. Users build the app on their own Macs using the [source installation instructions](../README.md#install-from-source).

## Check the source

```sh
npm ci
npm test
npm run build
npm run prepare:exiftool
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --check
```

GitHub Actions runs source checks on pushes to `main`, pull requests, and version tags. It does not need repository secrets, create binary installers, or upload app bundles.

## Set a version

Keep the application manifests and lockfiles synchronized:

```sh
npm run version:set -- 0.2.0
node scripts/release-validate.mjs v0.2.0
```

Use the version you intend to publish. Review the changes and update any release notes before committing.

## Push the source and version tag

```sh
git add .
git commit -m "Release 0.2.0"
git tag -a v0.2.0 -m "Fieldnotes 0.2.0"
git push origin main --follow-tags
```

Wait for the source checks to pass. Use the actual default branch if it is not `main`.

## Publish a GitHub source release

Open [the repository's Releases page](https://github.com/NoFu1/fieldnotes/releases) and choose **Draft a new release**. Select the existing version tag, write or generate release notes, and link to the source installation instructions. Publish the release when it is ready.

GitHub provides source archives for the tag automatically. Do not attach locally generated `.app` bundles or DMGs to these source-only releases. The repository has no Homebrew cask or certificate-dependent binary publication workflow.

Users can check out a specific release after cloning:

```sh
git switch --detach v0.2.0
npm ci
npm run bundle -- --bundles app
```

To return to the latest source on `main`:

```sh
git switch main
git pull --ff-only
```

## Local standalone builds

```sh
npm run bundle -- --bundles app
```

The generated app is at `src-tauri/target/release/bundle/macos/Fieldnotes.app`. This is for local use; building it does not publish anything or require Apple account credentials.

The build stages ExifTool and includes its notices. Personal presets, imported photos, cached search results, and local environment files are not included. Build output is ignored by Git. Retain the licenses/notices for bundled dependencies when sharing source modifications.

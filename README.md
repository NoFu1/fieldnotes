# Fieldnotes

## Why Fieldnotes?

Fieldnotes makes repetitive photo metadata edits easier. Give a whole folder of JPEGs the same author and copyright, correct missing GPS coordinates with a map, or tag a group of photos with your current location—all on your Mac.

- **Edit in batches:** select a shoot or a few photos and update them together.
- **Find the right place:** search for an address, drop a map pin, enter coordinates, or use macOS Location Services.
- **Keep your originals:** review changes before saving; every write creates an original-file backup.
- **Keep photos local:** images are never uploaded, and metadata edits do not recompress the JPEG image.

## Install with Homebrew

Requires macOS 12.3 or later, on Apple Silicon or Intel. Install [Homebrew](https://brew.sh/) first if needed. The installed app includes ExifTool; users do not need Node.js, Rust, or a separate ExifTool installation.

These commands require a published GitHub release and its generated Homebrew cask.

<!-- homebrew-install:start -->
```sh
brew tap NoFu1/fieldnotes https://github.com/NoFu1/fieldnotes
brew install --cask NoFu1/fieldnotes/fieldnotes
```

To update:

```sh
brew update && brew upgrade --cask fieldnotes
```
<!-- homebrew-install:end -->

Open **Fieldnotes** from Applications or Spotlight.

### Update

Quit Fieldnotes, then run:

```sh
brew update
brew upgrade --cask fieldnotes
```

Click the version number in the app sidebar for update instructions and a copyable Terminal command.

The Homebrew cask pins each published version and verifies the download's SHA-256 checksum. Each published release updates the cask, allowing normal Homebrew upgrades. Your photos, adjacent backups, and saved preset are retained when the app is updated.

To remove the app:

```sh
brew uninstall --cask fieldnotes
```

## Edit your photos

1. Choose **Open folder** or **Choose photos**. Folder import reads JPEGs in that folder without descending into subfolders.
2. Select photos in the grid. Filter by filename and use **Select visible** to work on a subset.
3. Enable **Author** and/or **Copyright**, then enter your values. Typing enables a field. An enabled empty field clears its value; unchecked fields keep their existing values.
4. Choose GPS coordinates using address search, a map pin, manual entry, or **Use current location**. The selected point applies to every selected photo. You can also keep or remove existing GPS metadata.
5. Choose **Review changes**, check the values and photo count, then apply. Results show per-file errors and actual backup locations.

Author and copyright are synchronized across EXIF, IPTC, and XMP. To avoid silent IPTC truncation, author is limited to 32 UTF-8 bytes and copyright to 128 UTF-8 bytes. Accented characters can use several bytes. Existing IPTC text is converted to UTF-8 when those fields are updated.

Examples use **Max Mustermann** and neutral coordinate placeholders. They are never automatically written to photos. Your saved author/copyright preset stays in local app storage and is not included in distributed app bundles.

### Current location

Choose **Use current location** and allow Fieldnotes when macOS asks. If access is denied, enable Fieldnotes under **System Settings → Privacy & Security → Location Services**. Wi-Fi can help location accuracy. Check the displayed accuracy and map pin before saving.

Location is requested only on your click. Updates stop after a usable result or timeout; the app does not track you in the background.

### Originals and recovery

Before each write, Fieldnotes creates a new adjacent backup named `photo.jpg.fieldnotes-TIMESTAMP.bak`. Existing backups are preserved. Saved metadata is reread and verified; batches can partially succeed, so inspect per-file results.

To restore, quit Fieldnotes, keep a copy of the edited JPEG if desired, and copy the matching backup over the original JPEG filename in Finder. Backups are complete original files and use the same disk space as their originals. Fieldnotes does not delete them automatically.

**Remove GPS metadata** clears EXIF GPS and XMP EXIF GPS tags. It does not remove place names from captions or other descriptive fields.

## Privacy and network access

Photos and metadata editing remain local. Online maps request tiles for the viewed area from OpenStreetMap; address search sends only your submitted query to [Photon](https://github.com/komoot/photon). These services receive your network address. Search runs only when submitted, and up to 50 query results are cached in memory for the session.

The online services are optional. Coordinates can be entered manually without a map. Fully offline map packages are not included. Map data is attributed to OpenStreetMap contributors; see the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Develop locally

Install Node.js 22.18+, a current stable Rust toolchain, Xcode Command Line Tools, and ExifTool (`brew install exiftool`), then run:

```sh
npm ci
npm run desktop
```

`npm run dev` opens an interface preview at `http://127.0.0.1:1420`; native file operations and current location require the desktop app.

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --check
```

Build a release app and DMG with:

```sh
npm run bundle
```

Release builds remap developer paths and strip symbols. Use release output for distribution. Generated builds, local environment files, staged third-party resources, and photo backups are excluded from Git.

See [the release guide](docs/RELEASING.md) for GitHub setup, Apple signing/notarization, version bumps, and Homebrew updates. To initialize source control locally, run `sh scripts/init-git.sh` once.

## Technology

Tauri 2 hosts a React/TypeScript interface. Rust coordinates local file access, thumbnails, backups, metadata verification, and a native CoreLocation bridge. ExifTool handles EXIF/IPTC/XMP writing; Leaflet provides the map. There is no cloud backend or database.

ExifTool is by Phil Harvey and distributed under the same terms as Perl. Its source notices and available license/README files are retained when its runtime is staged.

## License

Fieldnotes' original code is licensed under [Zero-Clause BSD (0BSD)](LICENSE). Anyone may use, modify, redistribute, and sell it, including in closed-source products. The software is provided without warranty.

Third-party dependencies and bundled components retain their own licenses and notices, including ExifTool. The Fieldnotes license is included in app bundles.

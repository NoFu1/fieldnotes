# Fieldnotes

## Why Fieldnotes?

Fieldnotes makes repetitive photo metadata edits easier. Give a whole folder of JPEGs the same author and copyright, correct missing GPS coordinates with a map, or tag a group of photos with your current location—all on your Mac.

- **Edit in batches:** select a shoot or a few photos and update them together.
- **Find the right place:** search for an address, drop a map pin, enter coordinates, or use macOS Location Services.
- **Keep your originals:** review changes before saving; original-file backups are enabled by default and can be disabled.
- **Keep photos local:** images are never uploaded, and metadata edits do not recompress the JPEG image.

## Install from source

Fieldnotes is published as source code. Build it locally on your Mac; no Apple Developer membership, certificate, or signing secrets are required. Use macOS 12.3 or later; the build targets the architecture of your Mac.

### 1. Install prerequisites

You need Git, Xcode Command Line Tools, Node.js 22.18 or later, a current stable Rust toolchain, and ExifTool. The commands below use [Homebrew](https://brew.sh/) for Node.js and ExifTool; install it first if needed.

Install Xcode Command Line Tools if they are not already installed, and finish the installer before continuing:

```sh
xcode-select --install
```

Install Node.js and ExifTool:

```sh
brew install node exiftool
```

Install Rust using the [official rustup installer](https://rust-lang.org/tools/install/), then load its environment into your current terminal:

```sh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
. "$HOME/.cargo/env"
```

If Rust is already installed through rustup, update it with `rustup update stable`. Check that `node --version`, `cargo --version`, and `exiftool -ver` work before continuing. See [Tauri's prerequisites](https://v2.tauri.app/start/prerequisites/) for additional setup details.

### 2. Clone and run

```sh
git clone https://github.com/NoFu1/fieldnotes.git
cd fieldnotes
npm ci
npm run desktop
```

The first launch downloads and compiles dependencies, which can take several minutes. The desktop command stages ExifTool automatically and opens Fieldnotes. Keep this terminal running while using the development app; press **Ctrl+C** to stop it.

### 3. Build and install a standalone app

From the cloned `fieldnotes` directory:

```sh
npm run bundle -- --bundles app
open src-tauri/target/release/bundle/macos
```

Drag **Fieldnotes.app** from that Finder window into **Applications**, then launch it from Applications or Spotlight. You can close Terminal after installing the standalone app. `npm run bundle` also builds the standalone app by default.

The repository does not distribute prebuilt installers or require Apple credentials. See [the source release guide](docs/RELEASING.md) for publishing versioned source releases on GitHub.

### Update a source installation

Quit Fieldnotes, open Terminal in your cloned `fieldnotes` directory, and run:

```sh
git pull --ff-only
npm ci
npm run bundle -- --bundles app
open src-tauri/target/release/bundle/macos
```

Click the version number in the app sidebar for these update commands. Replace the existing copy in **Applications** with the newly built **Fieldnotes.app**. Your saved preset, photos, and original-file backups are retained. If you run the development app instead, restart `npm run desktop` after pulling and installing dependencies.

## Edit your photos

1. Choose **Open folder** or **Choose photos**. Folder import reads JPEGs in that folder without descending into subfolders.
2. Select photos in the grid. Filter by filename and use **Select visible** to work on a subset.
3. Enable **Author** and/or **Copyright**, then enter your values. Typing enables a field. An enabled empty field clears its value; unchecked fields keep their existing values.
4. Choose GPS coordinates using address search, a map pin, manual entry, or **Use current location**. The selected point applies to every selected photo. You can also keep or remove existing GPS metadata.
5. Leave **Create backup files** enabled to keep original copies, or uncheck it to save edits without creating new backups. The choice is remembered on your computer.
6. Choose **Review changes**, check the values, photo count, and backup setting, then apply. Results show per-file errors and any backup locations.

Author and copyright are synchronized across EXIF, IPTC, and XMP. To avoid silent IPTC truncation, author is limited to 32 UTF-8 bytes and copyright to 128 UTF-8 bytes. Accented characters can use several bytes. Existing IPTC text is converted to UTF-8 when those fields are updated.

Examples use **Max Mustermann** and neutral coordinate placeholders. They are never automatically written to photos. Your saved author/copyright preset stays in local app storage and is not included in distributed app bundles.

### Current location

Choose **Use current location** and allow Fieldnotes when macOS asks. If access is denied, enable Fieldnotes under **System Settings → Privacy & Security → Location Services**. Wi-Fi can help location accuracy. Check the displayed accuracy and map pin before saving.

Location is requested only on your click. Updates stop after a usable result or timeout; the app does not track you in the background.

### Originals and recovery

By default, Fieldnotes creates a new adjacent backup named `photo.jpg.fieldnotes-TIMESTAMP.bak` before each write. Uncheck **Create backup files** below the editor to disable new backups; the review dialog shows the setting used for that batch. Existing backups are preserved in either mode. When backups are disabled, Fieldnotes cannot restore the previous metadata unless you have your own copy. Saved metadata is reread and verified; batches can partially succeed, so inspect per-file results.

To restore, quit Fieldnotes, keep a copy of the edited JPEG if desired, and copy the matching backup over the original JPEG filename in Finder. Backups are complete original files and use the same disk space as their originals. Fieldnotes does not delete them automatically.

**Remove GPS metadata** clears EXIF GPS and XMP EXIF GPS tags. It does not remove place names from captions or other descriptive fields.

## Privacy and network access

Photos and metadata editing remain local. Online maps request tiles for the viewed area from OpenStreetMap; address search sends only your submitted query to [Photon](https://github.com/komoot/photon). These services receive your network address. Search runs only when submitted, and up to 50 query results are cached in memory for the session.

The online services are optional. Coordinates can be entered manually without a map. Fully offline map packages are not included. Map data is attributed to OpenStreetMap contributors; see the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Development checks

Follow [Install from source](#install-from-source) to set up a checkout, then run:

```sh
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo fmt --manifest-path src-tauri/Cargo.toml --check
```

`npm run dev` opens an interface preview at `http://127.0.0.1:1420`; native file operations and current location require `npm run desktop`.

Release builds remap developer paths and strip symbols. Use release output for distribution. Generated builds, local environment files, staged third-party resources, and photo backups are excluded from Git.

See [the source release guide](docs/RELEASING.md) for version bumps and publishing source code on GitHub.

## Technology

Tauri 2 hosts a React/TypeScript interface. Rust coordinates local file access, thumbnails, backups, metadata verification, and a native CoreLocation bridge. ExifTool handles EXIF/IPTC/XMP writing; Leaflet provides the map. There is no cloud backend or database.

ExifTool is by Phil Harvey and distributed under the same terms as Perl. Its source notices and available license/README files are retained when its runtime is staged.

## License

Fieldnotes' original code is licensed under [Zero-Clause BSD (0BSD)](LICENSE). Anyone may use, modify, redistribute, and sell it, including in closed-source products. The software is provided without warranty.

Third-party dependencies and bundled components retain their own licenses and notices, including ExifTool. The Fieldnotes license is included in app bundles.

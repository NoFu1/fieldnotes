class Fieldnotes < Formula
  desc "Local batch JPEG author, copyright, and map-based GPS editor"
  homepage "https://github.com/NoFu1/fieldnotes"

  # A commit archive bootstraps installation without creating a tag or release.
  # Updated only after the corresponding app source has been pushed to GitHub.
  # source-release:start
  url "https://github.com/NoFu1/fieldnotes/archive/524372318f4542cba5c518bf331acfdb7cf791b1.tar.gz"
  version "0.1.0"
  sha256 "0ab23eb9c728f5fbfc0d215ef6b5848d2c6eddb8701cbf305b10f39b49a64572"
  revision 1
  # source-release:end

  license "0BSD"

  depends_on "exiftool" => :build
  depends_on "node" => :build
  depends_on "rust" => :build
  depends_on macos: :monterey

  # npm ci and Cargo fetch exact lockfile dependencies during the source build.
  # Deny network access during tests and post-installation.
  allow_network_access! :build

  def install
    odie "Fieldnotes requires macOS 12.3 or newer." if MacOS.version < MacOSVersion.new("12.3")

    # Homebrew supplies the compiler/SDK and build dependencies. Ignore personal
    # npm, Python, Rust wrapper/flag, and Apple signing configuration.
    ENV.keys.grep(/\A(?:npm_config_|APPLE_|TAURI_SIGNING_|CARGO_|RUSTUP_)/i).each { |key| ENV.delete(key) }
    %w[
      NODE_OPTIONS NODE_PATH PYTHONHOME PYTHONPATH VIRTUAL_ENV CONDA_PREFIX
      RUSTFLAGS RUSTDOCFLAGS RUSTC RUSTDOC RUSTC_WRAPPER RUSTC_WORKSPACE_WRAPPER
      RUSTUP_TOOLCHAIN CARGO_BUILD_TARGET CARGO_TARGET_DIR
    ].each { |key| ENV.delete(key) }

    # Dedicated caches avoid ~/.cargo/config.toml and ~/.npmrc. They also retain
    # downloaded dependencies across upgrades without changing global toolchains.
    ENV.prepend_path "PATH", Formula["rust"].opt_bin
    ENV.prepend_path "PATH", Formula["node"].opt_bin
    ENV["RUSTC"] = Formula["rust"].opt_bin/"rustc"
    ENV["RUSTDOC"] = Formula["rust"].opt_bin/"rustdoc"
    ENV["CARGO_HOME"] = HOMEBREW_CACHE/"fieldnotes/cargo"
    ENV["npm_config_cache"] = HOMEBREW_CACHE/"fieldnotes/npm"
    (buildpath/".npmrc-user").write("")
    (buildpath/".npmrc-global").write("")
    ENV["npm_config_userconfig"] = buildpath/".npmrc-user"
    ENV["npm_config_globalconfig"] = buildpath/".npmrc-global"
    ENV["MACOSX_DEPLOYMENT_TARGET"] = "12.3"
    ENV["CI"] = "true"
    ENV["VITE_FIELDNOTES_INSTALL_METHOD"] = "homebrew"

    system "npm", "ci", "--no-audit", "--no-fund"
    # Build only this Mac's native .app. No downloaded release, Apple account,
    # notarization, DMG, or cross-compilation toolchain is involved.
    # '-' asks Tauri to apply only a local ad-hoc signature after binary
    # patching. All Apple credentials were removed above, so notarization is skipped.
    signing = '{"bundle":{"macOS":{"signingIdentity":"-"}}}'
    system "npm", "run", "bundle", "--", "--bundles", "app", "--config", signing, "--", "--locked"
    libexec.install "src-tauri/target/release/bundle/macos/Fieldnotes.app"

    # The opt symlink follows brew upgrades; no versioned Cellar path is baked
    # into the launcher or a user's optional Applications symlink.
    bin.mkpath
    (bin/"fieldnotes").write <<~SH
      #!/bin/sh
      case "${1-}" in
        --help|-h)
          printf '%s\\n' 'Usage: fieldnotes [--help | --version | --app-path]' 'Launch the Fieldnotes desktop app; import JPEGs using its file dialogs.'
          ;;
        --version|-v)
          printf '%s\\n' 'Fieldnotes #{version}'
          ;;
        --app-path)
          printf '%s\\n' '#{opt_libexec}/Fieldnotes.app'
          ;;
        *)
          exec /usr/bin/open -a "#{opt_libexec}/Fieldnotes.app" --args "$@"
          ;;
      esac
    SH
    (bin/"fieldnotes").chmod 0755
  end

  def caveats
    <<~EOS
      Launch Fieldnotes with:
        fieldnotes

      Optionally add it to your Applications folder (stable across upgrades):
        mkdir -p "$HOME/Applications"
        ln -s "#{opt_libexec}/Fieldnotes.app" "$HOME/Applications/Fieldnotes.app"

      This app is built locally from source and ad-hoc signed on your Mac.
      It does not require an Apple Developer account or certificate.
      Photo files, backups, and app preferences are not removed on upgrades.
    EOS
  end

  test do
    app = libexec/"Fieldnotes.app"
    assert_path_exists app/"Contents/MacOS/Fieldnotes"
    assert_match "Fieldnotes #{version}", shell_output("#{bin}/fieldnotes --version")
    assert_match "import JPEGs", shell_output("#{bin}/fieldnotes --help")
    assert_equal "#{opt_libexec}/Fieldnotes.app", shell_output("#{bin}/fieldnotes --app-path").strip
    system "/usr/bin/codesign", "--verify", "--deep", "--strict", app
    assert_match "com.fieldnotes.desktop", shell_output("/usr/bin/plutil -extract CFBundleIdentifier raw #{app}/Contents/Info.plist")
    # Exercise the bundled metadata engine without opening the GUI or editing photos.
    engine_version = shell_output("#{app}/Contents/Resources/exiftool/exiftool -config '' -ver").strip
    assert_match(/\A\d+\.\d+\z/, engine_version)
  end
end

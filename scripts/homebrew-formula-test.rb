# Run with: brew ruby scripts/homebrew-formula-test.rb [downloaded-source.tar.gz]
# Loads the real Homebrew DSL, then exercises install planning entirely inside
# a temporary directory. npm/cargo/codesign/open are never executed.
require "formulary"
require "extend/ENV/shared"
ENV.extend(SharedEnvExtension)
require "digest"
require "tmpdir"
require "open3"

root = Pathname.new(__dir__).parent
formula = Formulary.from_path(root/"Formula/fieldnotes.rb")
def verify(condition, message)
  raise message unless condition
end

verify(formula.name == "fieldnotes", "Wrong formula name")
def versioned_source?(url, version)
  ref = "(?:[a-f0-9]{40}|refs/tags/v#{Regexp.escape(version)})"
  url.match?(%r{\Ahttps://github\.com/NoFu1/fieldnotes/archive/#{ref}\.tar\.gz\z})
end
verify(versioned_source?(formula.stable.url, formula.version.to_s),
       "Source must pin a complete app-source commit or matching version tag")
verify(versioned_source?("https://github.com/NoFu1/fieldnotes/archive/refs/tags/v0.2.0.tar.gz", "0.2.0"),
       "Future version-tag archives must be supported")
verify(!versioned_source?("https://github.com/NoFu1/fieldnotes/archive/refs/tags/v0.2.0.tar.gz", "0.2.1"),
       "A tag must match the app version")
verify(!versioned_source?("https://github.com/NoFu1/fieldnotes/archive/main.tar.gz", "0.2.0"),
       "Moving branches must not be accepted")
verify(formula.stable.checksum.hexdigest.match?(/\A[a-f0-9]{64}\z/), "A real archive SHA256 is required")
if ARGV[0]
  verify(Digest::SHA256.file(ARGV[0]).hexdigest == formula.stable.checksum.hexdigest,
         "Downloaded source archive does not match the formula checksum")
end
%w[node rust exiftool].each do |name|
  dep = formula.deps.find { |dependency| dependency.name == name }
  verify(dep&.build?, "#{name} must be a build-only dependency")
end
verify(formula.requirements.any? { |requirement| requirement.name == "macos" }, "Formula must require macOS")
verify(formula.class.network_access_allowed?(:build), "Locked dependency fetches need build-phase network")
verify(!formula.class.network_access_allowed?(:test), "Tests must not need network")
verify(!formula.class.network_access_allowed?(:postinstall), "Post-installation must not need network")

environment = ENV.to_h
begin
  Dir.mktmpdir("fieldnotes formula test ") do |directory|
    directory = Pathname.new(directory)
    source = directory/"source"
    source.mkpath
    app = source/"src-tauri/target/release/bundle/macos/Fieldnotes.app"
    (app/"Contents/MacOS").mkpath
    (app/"Contents/MacOS/Fieldnotes").write("fake test app, never executed")
    formula.buildpath = source
    formula.define_singleton_method(:prefix) { directory/"Cellar/fieldnotes/#{formula.pkg_version}" }
    formula.define_singleton_method(:opt_prefix) { directory/"opt/fieldnotes" }
    commands = []
    formula.define_singleton_method(:system) do |*arguments, **_options|
      commands << arguments.map(&:to_s)
      true
    end
    ENV["APPLE_ID"] = "must-not-be-used"
    ENV["npm_config_arch"] = "wrong-architecture"
    ENV["RUSTFLAGS"] = "must-not-be-used"
    ENV["CARGO_ENCODED_RUSTFLAGS"] = "must-not-be-used"
    ENV["CARGO_TARGET_AARCH64_APPLE_DARWIN_RUSTFLAGS"] = "must-not-be-used"
    ENV["RUSTC_WRAPPER"] = "/wrong/wrapper"
    ENV["PYTHONPATH"] = "/wrong/python"
    Dir.chdir(source) { formula.install }

    verify(commands[0] == ["npm", "ci", "--no-audit", "--no-fund"], "Install must use npm lockfile")
    signing = '{"bundle":{"macOS":{"signingIdentity":"-"}}}'
    verify(commands[1] == ["npm", "run", "bundle", "--", "--bundles", "app", "--config", signing, "--", "--locked"],
           "Install must source-build the native app with Cargo locked and only local ad-hoc signing")
    verify(commands.length == 2, "Unexpected build command")
    verify(ENV["RUSTC"] == (Formula["rust"].opt_bin/"rustc").to_s, "Rust compiler must come from the declared Homebrew dependency")
    verify((formula.libexec/"Fieldnotes.app/Contents/MacOS/Fieldnotes").file?, "App must be installed below libexec")
    verify(ENV["CARGO_HOME"] == (HOMEBREW_CACHE/"fieldnotes/cargo").to_s, "Cargo must use an app-scoped cache/config root")
    verify(ENV["npm_config_cache"] == (HOMEBREW_CACHE/"fieldnotes/npm").to_s, "npm must use an app-scoped cache")
    %w[APPLE_ID npm_config_arch RUSTFLAGS CARGO_ENCODED_RUSTFLAGS CARGO_TARGET_AARCH64_APPLE_DARWIN_RUSTFLAGS RUSTC_WRAPPER PYTHONPATH].each do |key|
      verify(!ENV.key?(key), "Personal environment must not influence the source build: #{key}")
    end
    verify(Pathname.new(ENV.fetch("npm_config_userconfig")).read.empty?, "Personal npm config must not be read")
    verify(Pathname.new(ENV.fetch("npm_config_globalconfig")).read.empty?, "Global npm config must not be read")
    launcher = formula.bin/"fieldnotes"
    verify(launcher.executable?, "Installed launcher must be executable")
    syntax, syntax_status = Open3.capture2e("/bin/sh", "-n", launcher.to_s)
    verify(syntax_status.success?, "Invalid shell launcher: #{syntax}")
    version, version_status = Open3.capture2e("/bin/sh", launcher.to_s, "--version")
    verify(version_status.success? && version.strip == "Fieldnotes #{formula.version}", "Launcher version must work without opening the GUI")
    path, path_status = Open3.capture2e("/bin/sh", launcher.to_s, "--app-path")
    verify(path_status.success? && path.strip == (formula.opt_libexec/"Fieldnotes.app").to_s, "Launcher must follow the stable opt path")
    verify(!launcher.read.include?(formula.prefix.to_s), "Launcher must not hardcode a versioned Cellar path")
    verify(formula.caveats.include?("$HOME/Applications"), "Applications shortcut must remain optional user action")
  end
ensure
  ENV.replace(environment)
end
puts "PASS: Homebrew DSL, immutable source metadata, isolated source-build plan, local ad-hoc signing, stable launcher, and no GUI invocation"

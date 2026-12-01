// Repair resource copies produced by older staging scripts, which inherited
// Homebrew's read-only modes. Touch only generated ExifTool resources, and
// never follow symlinks outside that directory.
#[cfg(unix)]
fn make_owner_writable(path: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if metadata.file_type().is_symlink() {
        return Ok(());
    }
    let mut permissions = metadata.permissions();
    if permissions.mode() & 0o200 == 0 {
        permissions.set_mode(permissions.mode() | 0o200);
        std::fs::set_permissions(path, permissions)?;
    }
    if metadata.is_dir() {
        for entry in std::fs::read_dir(path)? {
            make_owner_writable(&entry?.path())?;
        }
    }
    Ok(())
}

fn main() {
    #[cfg(unix)]
    {
        // Cargo places OUT_DIR at <profile>/build/<package-hash>/out.
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("Cargo OUT_DIR"));
        if let Some(profile) = out.ancestors().nth(3) {
            make_owner_writable(&profile.join("exiftool"))
                .expect("Unable to repair generated ExifTool resource permissions");
        }
    }
    println!("cargo:rerun-if-changed=Info.plist");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=native/location.m");
        cc::Build::new()
            .file("native/location.m")
            .flag("-fobjc-arc")
            .flag("-mmacosx-version-min=12.3")
            .warnings(true)
            .compile("fieldnotes_location");
        println!("cargo:rustc-link-lib=framework=CoreLocation");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }
    // Tauri embeds Info.plist itself in dev binaries and merges it into bundles.
    tauri_build::build()
}

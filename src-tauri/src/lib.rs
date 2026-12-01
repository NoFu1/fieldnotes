mod location;
use base64::Engine;
use image::ImageDecoder;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt;
use std::{
    collections::{BTreeSet, HashMap, HashSet},
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Condvar, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager, State};

#[derive(Clone, Default)]
pub struct Backend {
    allowed: Arc<Mutex<HashSet<PathBuf>>>,
    writes: Arc<Mutex<()>>,
    thumbnails: Arc<(Mutex<usize>, Condvar)>,
}
// At most two full-resolution JPEG decodes may allocate memory at once.
struct ThumbnailPermit(Arc<(Mutex<usize>, Condvar)>);
impl ThumbnailPermit {
    fn acquire(slots: Arc<(Mutex<usize>, Condvar)>) -> Result<Self, String> {
        let (lock, ready) = &*slots;
        let mut count = lock.lock().map_err(fail)?;
        while *count >= 2 {
            count = ready.wait(count).map_err(fail)?;
        }
        *count += 1;
        drop(count);
        Ok(Self(slots))
    }
}
impl Drop for ThumbnailPermit {
    fn drop(&mut self) {
        let (lock, ready) = &*self.0;
        if let Ok(mut count) = lock.lock() {
            *count -= 1;
            ready.notify_one();
        }
    }
}
#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    path: String,
    name: String,
    size: u64,
    author: String,
    copyright: String,
    latitude: Option<f64>,
    longitude: Option<f64>,
    conflicts: Vec<String>,
}
#[derive(Serialize)]
pub struct FileError {
    path: String,
    error: String,
}
#[derive(Serialize)]
pub struct ScanResult {
    photos: Vec<Photo>,
    errors: Vec<FileError>,
}
#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Changes {
    author: Option<String>,
    copyright: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    #[serde(default)]
    clear_gps: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    path: String,
    success: bool,
    error: Option<String>,
    photo: Option<Photo>,
    backup_path: Option<String>,
}
#[derive(Clone, Serialize)]
struct Progress {
    completed: usize,
    total: usize,
    path: String,
}

fn fail<T: ToString>(error: T) -> String {
    error.to_string()
}
fn tool(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Ok(root) = app.path().resource_dir() {
        candidates.extend([root.join("exiftool/exiftool"), root.join("exiftool")]);
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|p| p.join("exiftool")));
    }
    candidates.extend([
        PathBuf::from("/opt/homebrew/bin/exiftool"),
        PathBuf::from("/usr/local/bin/exiftool"),
    ]);
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| "ExifTool was not found. Install it with: brew install exiftool".into())
}
fn exiftool_command(tool: &Path) -> Command {
    let mut command = Command::new(tool);
    // Ignore user Perl configuration so custom tag definitions cannot alter writes.
    command.arg("-config").arg("");
    command
}
fn execute(tool: &Path, args: &[String]) -> Result<Vec<u8>, String> {
    let output = exiftool_command(tool).args(args).output().map_err(fail)?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(output.stdout)
}
fn canonical_jpeg(path: &Path) -> Result<PathBuf, String> {
    let path = path.canonicalize().map_err(fail)?;
    if !path.is_file()
        || !path
            .extension()
            .and_then(|x| x.to_str())
            .is_some_and(|x| x.eq_ignore_ascii_case("jpg") || x.eq_ignore_ascii_case("jpeg"))
    {
        return Err("Only JPEG files are supported".into());
    }
    let mut signature = [0; 3];
    fs::File::open(&path)
        .map_err(fail)?
        .read_exact(&mut signature)
        .map_err(fail)?;
    if signature != [0xff, 0xd8, 0xff] {
        return Err("File is not a JPEG".into());
    }
    Ok(path)
}
fn authorized(state: &Backend, path: &str) -> Result<PathBuf, String> {
    let path = canonical_jpeg(Path::new(path))?;
    if !state.allowed.lock().map_err(fail)?.contains(&path) {
        return Err("Open this photo before editing it".into());
    }
    Ok(path)
}
const AUTHORS: [&str; 3] = ["EXIF:Artist", "IPTC:By-line", "XMP-dc:Creator"];
const RIGHTS: [&str; 3] = ["EXIF:Copyright", "IPTC:CopyrightNotice", "XMP-dc:Rights"];
fn values(data: &Map<String, Value>, keys: &[&str]) -> Vec<String> {
    keys.iter()
        .filter_map(|key| data.get(*key))
        .flat_map(|v| match v {
            Value::Array(a) => a
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect(),
            Value::String(s) => vec![s.clone()],
            _ => vec![],
        })
        .filter(|s| !s.is_empty())
        .collect()
}
fn metadata_args(paths: &[PathBuf]) -> Vec<String> {
    let mut args: Vec<String> = [
        "-j",
        "-G1",
        "-api",
        "StructFormat=JSONQ",
        "-n",
        "-Artist",
        "-By-line",
        "-Creator",
        "-Copyright",
        "-CopyrightNotice",
        "-Rights",
        "-GPSLatitude",
        "-GPSLongitude",
        "-GPSLatitudeRef",
        "-GPSLongitudeRef",
        "--",
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();
    args.extend(paths.iter().map(|p| p.to_string_lossy().into_owned()));
    args
}
fn metadata_error(data: &Map<String, Value>) -> Option<String> {
    data.iter()
        .find(|(key, _)| key.as_str() == "Error" || key.ends_with(":Error"))
        .map(|(_, value)| {
            value
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| value.to_string())
        })
}
fn read_metadata_batch(
    tool: &Path,
    paths: &[PathBuf],
) -> Result<HashMap<PathBuf, Map<String, Value>>, String> {
    let output = exiftool_command(tool).args(metadata_args(paths)).output();
    (|| {
        let output = output.map_err(fail)?;
        // ExifTool may return nonzero for one bad file while supplying good JSON for the others.
        let data: Vec<Map<String, Value>> =
            serde_json::from_slice(&output.stdout).map_err(|e| {
                let stderr = String::from_utf8_lossy(&output.stderr);
                if stderr.trim().is_empty() {
                    format!("Invalid metadata response: {e}")
                } else {
                    stderr.trim().to_owned()
                }
            })?;
        Ok(data
            .into_iter()
            .filter_map(|row| {
                row.get("SourceFile")
                    .and_then(Value::as_str)
                    .map(PathBuf::from)
                    .map(|path| (path, row))
            })
            .collect())
    })()
}
fn read_metadata(tool: &Path, path: &Path) -> Result<Map<String, Value>, String> {
    let bytes = execute(tool, &metadata_args(&[path.to_owned()]))?;
    let rows: Vec<Map<String, Value>> = serde_json::from_slice(&bytes).map_err(fail)?;
    let data = rows.into_iter().next().ok_or("No metadata returned")?;
    if let Some(error) = metadata_error(&data) {
        return Err(error);
    }
    Ok(data)
}
fn read(tool: &Path, path: &Path) -> Result<Photo, String> {
    photo_from_data(&read_metadata(tool, path)?, path)
}
fn normalized_metadata(data: &Map<String, Value>) -> Map<String, Value> {
    let mut normalized = data.clone();
    for tag in ["Artist", "Copyright"] {
        if let Some(v) = data.get(&format!("IFD0:{tag}")) {
            normalized.insert(format!("EXIF:{tag}"), v.clone());
        }
    }
    normalized
}
fn signed_coordinate(
    data: &Map<String, Value>,
    group: &str,
    tag: &str,
    reference: &str,
) -> Option<f64> {
    let value = data.get(&format!("{group}:{tag}"))?;
    let n = value
        .as_f64()
        .or_else(|| value.as_str().and_then(|v| v.parse::<f64>().ok()))?;
    let reference = data
        .get(&format!("{group}:{reference}"))
        .and_then(Value::as_str)
        .unwrap_or("");
    Some(if reference == "S" || reference == "W" {
        -n.abs()
    } else {
        n
    })
}
fn photo_from_data(data: &Map<String, Value>, path: &Path) -> Result<Photo, String> {
    if let Some(error) = metadata_error(data) {
        return Err(error);
    }
    // Family 1 labels EXIF text by IFD, while XMP/IPTC keep their group names.
    let normalized = normalized_metadata(data);
    let authors = values(&normalized, &AUTHORS);
    let rights = values(&normalized, &RIGHTS);
    let mut conflicts = Vec::new();
    if authors.iter().collect::<HashSet<_>>().len() > 1 {
        conflicts.push("author".into());
    }
    if rights.iter().collect::<HashSet<_>>().len() > 1 {
        conflicts.push("copyright".into());
    }
    let coordinate = |tag: &str, reference: &str| {
        signed_coordinate(data, "GPS", tag, reference)
            .or_else(|| signed_coordinate(data, "XMP-exif", tag, reference))
    };
    let latitude = coordinate("GPSLatitude", "GPSLatitudeRef");
    let longitude = coordinate("GPSLongitude", "GPSLongitudeRef");
    let valid = latitude.zip(longitude).is_some_and(|(lat, lon)| {
        lat.is_finite()
            && lon.is_finite()
            && (-90.0..=90.0).contains(&lat)
            && (-180.0..=180.0).contains(&lon)
    });
    let has_coordinates = data.keys().any(|key| {
        [
            "GPS:GPSLatitude",
            "GPS:GPSLongitude",
            "XMP-exif:GPSLatitude",
            "XMP-exif:GPSLongitude",
        ]
        .contains(&key.as_str())
    });
    if !valid && has_coordinates {
        conflicts.push("gps".into());
    }
    Ok(Photo {
        path: path.to_string_lossy().into(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
        size: fs::metadata(path).map_err(fail)?.len(),
        author: authors.first().cloned().unwrap_or_default(),
        copyright: rights.first().cloned().unwrap_or_default(),
        latitude: if valid { latitude } else { None },
        longitude: if valid { longitude } else { None },
        conflicts,
    })
}
fn validate(changes: &Changes) -> Result<(), String> {
    if changes.author.as_ref().is_some_and(|s| s.len() > 32) {
        return Err("Author must fit within 32 UTF-8 bytes for IPTC compatibility".into());
    }
    if changes.copyright.as_ref().is_some_and(|s| s.len() > 128) {
        return Err("Copyright must fit within 128 UTF-8 bytes for IPTC compatibility".into());
    }
    if changes
        .author
        .as_ref()
        .is_some_and(|s| s.contains(['\0', '\n', '\r']))
        || changes
            .copyright
            .as_ref()
            .is_some_and(|s| s.contains(['\0', '\n', '\r']))
    {
        return Err("Metadata must be a single line without control characters".into());
    }
    match (changes.latitude, changes.longitude) {
        (Some(lat), Some(lon))
            if lat.is_finite()
                && lon.is_finite()
                && (-90.0..=90.0).contains(&lat)
                && (-180.0..=180.0).contains(&lon)
                && !changes.clear_gps => {}
        (None, None) => {}
        _ => return Err("Supply valid latitude and longitude together, or clear GPS".into()),
    }
    if changes.author.is_none()
        && changes.copyright.is_none()
        && changes.latitude.is_none()
        && !changes.clear_gps
    {
        return Err("No changes were supplied".into());
    }
    Ok(())
}
fn write_args(changes: &Changes, path: &Path) -> Vec<String> {
    let mut args: Vec<String> = vec!["-overwrite_original".into(), "-P".into()];
    if changes.author.is_some() || changes.copyright.is_some() {
        // Re-encode existing IPTC text when declaring UTF-8, preserving legacy captions/keywords.
        args.extend([
            "-tagsFromFile".into(),
            "@".into(),
            "-IPTC:all".into(),
            "-IPTC:CodedCharacterSet=UTF8".into(),
        ]);
        // Copying a list tag and assigning it in the same invocation appends
        // the assignment to the copied values. Exclude fields being replaced
        // while retaining/re-encoding all other IPTC text.
        if changes.author.is_some() {
            args.push("--IPTC:By-line".into());
        }
        if changes.copyright.is_some() {
            args.push("--IPTC:CopyrightNotice".into());
        }
    }
    if let Some(author) = &changes.author {
        // Assignment replaces existing list entries rather than appending.
        for tag in AUTHORS {
            args.push(format!("-{tag}={author}"));
        }
    }
    if let Some(rights) = &changes.copyright {
        for tag in RIGHTS {
            args.push(format!("-{tag}={rights}"));
        }
    }
    if changes.clear_gps || changes.latitude.is_some() {
        // Remove GPS attributes tied to the old position, including XMP speed/date/direction.
        args.extend(["-GPS:all=".into(), "-XMP-exif:GPS*=".into()]);
    }
    if let (Some(lat), Some(lon)) = (changes.latitude, changes.longitude) {
        args.extend([
            format!("-EXIF:GPSLatitude={}", lat.abs()),
            format!("-EXIF:GPSLongitude={}", lon.abs()),
            format!("-EXIF:GPSLatitudeRef={}", if lat < 0.0 { "S" } else { "N" }),
            format!(
                "-EXIF:GPSLongitudeRef={}",
                if lon < 0.0 { "W" } else { "E" }
            ),
            format!("-XMP-exif:GPSLatitude={lat}"),
            format!("-XMP-exif:GPSLongitude={lon}"),
        ]);
    }
    args.push("--".into());
    args.push(path.to_string_lossy().into());
    args
}
fn backup(path: &Path) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(fail)?
        .as_nanos();
    let destination = path.with_file_name(format!(
        "{}.fieldnotes-{stamp}.bak",
        path.file_name().unwrap_or_default().to_string_lossy()
    ));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    // Backups may contain private images/location metadata; do not broaden access.
    #[cfg(unix)]
    options.mode(0o600);
    let mut original = fs::File::open(path).map_err(fail)?;
    let mut out = options.open(&destination).map_err(fail)?;
    if let Err(error) = std::io::copy(&mut original, &mut out).and_then(|_| out.sync_all()) {
        drop(out);
        let _ = fs::remove_file(&destination);
        return Err(error.to_string());
    }
    Ok(destination)
}
fn verify(photo: &Photo, changes: &Changes) -> Result<(), String> {
    let text_ok = changes
        .author
        .as_ref()
        .is_none_or(|v| *v == photo.author && !photo.conflicts.iter().any(|x| x == "author"))
        && changes.copyright.as_ref().is_none_or(|v| {
            *v == photo.copyright && !photo.conflicts.iter().any(|x| x == "copyright")
        });
    let gps_ok = if changes.clear_gps {
        photo.latitude.is_none() && photo.longitude.is_none()
    } else if let (Some(lat), Some(lon)) = (changes.latitude, changes.longitude) {
        photo.latitude.is_some_and(|n| (n - lat).abs() < 0.00001)
            && photo.longitude.is_some_and(|n| (n - lon).abs() < 0.00001)
    } else {
        true
    };
    if text_ok && gps_ok {
        Ok(())
    } else {
        Err("Saved metadata did not match the requested changes.".into())
    }
}

fn verify_storage(data: &Map<String, Value>, changes: &Changes) -> Result<(), String> {
    if let Some(error) = metadata_error(data) {
        return Err(error);
    }
    let normalized = normalized_metadata(data);
    let exact_text = |tags: &[&str], expected: &str| {
        tags.iter().all(|tag| {
            let actual = values(&normalized, &[*tag]);
            if expected.is_empty() {
                actual.is_empty()
            } else {
                actual == [expected.to_string()]
            }
        })
    };
    let author_ok = changes
        .author
        .as_ref()
        .is_none_or(|v| exact_text(&AUTHORS, v));
    let rights_ok = changes
        .copyright
        .as_ref()
        .is_none_or(|v| exact_text(&RIGHTS, v));
    let gps_ok = if let (Some(lat), Some(lon)) = (changes.latitude, changes.longitude) {
        ["GPS", "XMP-exif"].into_iter().all(|group| {
            signed_coordinate(data, group, "GPSLatitude", "GPSLatitudeRef")
                .is_some_and(|n| (n - lat).abs() < 0.00001)
                && signed_coordinate(data, group, "GPSLongitude", "GPSLongitudeRef")
                    .is_some_and(|n| (n - lon).abs() < 0.00001)
        })
    } else {
        true
    };
    if author_ok && rights_ok && gps_ok {
        Ok(())
    } else {
        Err("Saved metadata did not match every requested EXIF/IPTC/XMP field.".into())
    }
}

fn verify_gps(tool: &Path, path: &Path, changes: &Changes) -> Result<(), String> {
    if !changes.clear_gps && changes.latitude.is_none() {
        return Ok(());
    }
    let bytes = execute(
        tool,
        &[
            "-j".into(),
            "-G1".into(),
            "-GPS:all".into(),
            "-XMP-exif:GPS*".into(),
            "--".into(),
            path.to_string_lossy().into(),
        ],
    )?;
    let rows: Vec<Map<String, Value>> = serde_json::from_slice(&bytes).map_err(fail)?;
    let row = rows.first().ok_or("No GPS verification data returned")?;
    let permitted = [
        "GPS:GPSVersionID",
        "GPS:GPSLatitude",
        "GPS:GPSLongitude",
        "GPS:GPSLatitudeRef",
        "GPS:GPSLongitudeRef",
        "XMP-exif:GPSLatitude",
        "XMP-exif:GPSLongitude",
    ];
    if row.keys().any(|key| {
        (key.starts_with("GPS:") || key.starts_with("XMP-exif:GPS"))
            && (changes.clear_gps || !permitted.contains(&key.as_str()))
    }) {
        return Err("Old GPS metadata remains after saving.".into());
    }
    Ok(())
}

#[tauri::command]
async fn get_status(app: tauri::AppHandle) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = tool(&app)?;
        let version = execute(&path, &["-ver".into()])?;
        Ok(serde_json::json!({"exiftool":path,"version":String::from_utf8_lossy(&version).trim()}))
    })
    .await
    .map_err(fail)?
}
#[tauri::command]
async fn scan_paths(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    paths: Vec<String>,
) -> Result<ScanResult, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let executable = tool(&app)?;
        let mut found = BTreeSet::new();
        let mut errors = Vec::new();
        for input in paths {
            let p = PathBuf::from(&input);
            if p.is_dir() {
                match fs::read_dir(&p) {
                    Ok(entries) => {
                        for entry in entries {
                            match entry {
                                Ok(e) => {
                                    let p = e.path();
                                    if p.extension().and_then(|x| x.to_str()).is_some_and(|x| {
                                        x.eq_ignore_ascii_case("jpg")
                                            || x.eq_ignore_ascii_case("jpeg")
                                    }) {
                                        found.insert(p);
                                    }
                                }
                                Err(e) => errors.push(FileError {
                                    path: input.clone(),
                                    error: e.to_string(),
                                }),
                            }
                        }
                    }
                    Err(e) => errors.push(FileError {
                        path: input,
                        error: e.to_string(),
                    }),
                }
            } else {
                found.insert(p);
            }
        }
        let total = found.len();
        let mut completed = 0;
        let mut canonical = BTreeSet::new();
        for path in found {
            match canonical_jpeg(&path) {
                Ok(path) => {
                    if !canonical.insert(path.clone()) {
                        completed += 1;
                    }
                }
                Err(error) => {
                    completed += 1;
                    errors.push(FileError {
                        path: path.to_string_lossy().into(),
                        error,
                    });
                }
            }
        }
        let canonical: Vec<PathBuf> = canonical.into_iter().collect();
        let mut photos = Vec::new();
        // One process per 100 files avoids paying Perl startup costs for every JPEG.
        for chunk in canonical.chunks(100) {
            let rows = read_metadata_batch(&executable, chunk);
            for path in chunk {
                let result = match &rows {
                    Ok(rows) => rows
                        .get(path)
                        .ok_or_else(|| "No metadata returned for this photo".to_string())
                        .and_then(|data| photo_from_data(data, path)),
                    Err(error) => Err(error.clone()),
                };
                match result {
                    Ok(photo) => {
                        state.allowed.lock().map_err(fail)?.insert(path.clone());
                        photos.push(photo)
                    }
                    Err(error) => errors.push(FileError {
                        path: path.to_string_lossy().into(),
                        error,
                    }),
                }
                completed += 1;
                let _ = app.emit(
                    "scan-progress",
                    Progress {
                        completed,
                        total,
                        path: path.to_string_lossy().into(),
                    },
                );
            }
        }
        // Include rejected files and duplicate aliases in the final progress count.
        let _ = app.emit(
            "scan-progress",
            Progress {
                completed: total,
                total,
                path: String::new(),
            },
        );
        Ok(ScanResult { photos, errors })
    })
    .await
    .map_err(fail)?
}
#[tauri::command]
async fn read_photo(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    path: String,
) -> Result<Photo, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || read(&tool(&app)?, &authorized(&state, &path)?))
        .await
        .map_err(fail)?
}
#[tauri::command]
async fn thumbnail(state: State<'_, Backend>, path: String) -> Result<String, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = authorized(&state, &path)?;
        let _permit = ThumbnailPermit::acquire(state.thumbnails.clone())?;
        let mut reader = image::ImageReader::open(path).map_err(fail)?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(30000);
        limits.max_image_height = Some(30000);
        limits.max_alloc = Some(256 * 1024 * 1024);
        reader.limits(limits);
        let mut decoder = reader.into_decoder().map_err(fail)?;
        let orientation = decoder.orientation().map_err(fail)?;
        let mut photo = image::DynamicImage::from_decoder(decoder).map_err(fail)?;
        photo.apply_orientation(orientation);
        let photo = photo.thumbnail(480, 360);
        let mut bytes = Cursor::new(Vec::new());
        photo
            .write_to(&mut bytes, image::ImageFormat::Jpeg)
            .map_err(fail)?;
        Ok(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())
        ))
    })
    .await
    .map_err(fail)?
}
fn apply_one(
    executable: &Path,
    state: &Backend,
    input: &str,
    changes: &Changes,
    create_backup: Option<bool>,
    seen: &mut HashSet<PathBuf>,
) -> WriteResult {
    let mut backup_path: Option<String> = None;
    let result: Result<Photo, String> = (|| {
        // Also validate here so tests and any future callers cannot bypass the
        // batch-level validation before creating a backup or mutating a file.
        validate(changes)?;
        let path = authorized(state, input)?;
        if !seen.insert(path.clone()) {
            return Err("Duplicate photo in batch".into());
        }
        if create_backup.unwrap_or(true) {
            let saved = backup(&path)?;
            backup_path = Some(saved.to_string_lossy().into());
        }
        execute(executable, &write_args(changes, &path))?;
        let data = read_metadata(executable, &path)?;
        let photo = photo_from_data(&data, &path)?;
        verify(&photo, changes)?;
        verify_storage(&data, changes)?;
        verify_gps(executable, &path, changes)?;
        Ok(photo)
    })();
    match result {
        Ok(photo) => WriteResult {
            path: input.to_owned(),
            success: true,
            error: None,
            photo: Some(photo),
            backup_path,
        },
        Err(error) => {
            // The actual copy result, rather than the requested option, decides
            // whether an error can truthfully promise a retained backup.
            let error = match &backup_path {
                Some(path) => format!("{error} Original backup retained at {path}."),
                None => format!("{error} No backup was created by this write attempt."),
            };
            WriteResult {
                path: input.to_owned(),
                success: false,
                error: Some(error),
                photo: None,
                backup_path,
            }
        }
    }
}

#[tauri::command]
async fn apply_changes(
    app: tauri::AppHandle,
    state: State<'_, Backend>,
    paths: Vec<String>,
    changes: Changes,
    create_backup: Option<bool>,
) -> Result<Vec<WriteResult>, String> {
    validate(&changes)?;
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = state.writes.lock().map_err(fail)?;
        let executable = tool(&app)?;
        let mut results = Vec::new();
        let mut seen = HashSet::new();
        let total = paths.len();
        for (index, input) in paths.into_iter().enumerate() {
            results.push(apply_one(
                &executable,
                &state,
                &input,
                &changes,
                create_backup,
                &mut seen,
            ));
            let _ = app.emit(
                "batch-progress",
                Progress {
                    completed: index + 1,
                    total,
                    path: input,
                },
            );
        }
        Ok(results)
    })
    .await
    .map_err(fail)?
}
pub fn run() {
    tauri::Builder::default()
        .setup(|_app| {
            location::initialize_identity();
            Ok(())
        })
        .manage(Backend::default())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            location::current_location,
            get_status,
            scan_paths,
            read_photo,
            thumbnail,
            apply_changes
        ])
        .run(tauri::generate_context!())
        .expect("Unable to run Fieldnotes");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn coordinates_must_be_paired_and_finite() {
        assert!(validate(&Changes {
            latitude: Some(1.0),
            ..Default::default()
        })
        .is_err());
        assert!(validate(&Changes {
            latitude: Some(f64::NAN),
            longitude: Some(0.0),
            ..Default::default()
        })
        .is_err());
        assert!(validate(&Changes {
            latitude: Some(-90.0),
            longitude: Some(180.0),
            ..Default::default()
        })
        .is_ok());
    }
    #[test]
    fn gps_clear_and_set_are_mutually_exclusive() {
        assert!(validate(&Changes {
            latitude: Some(0.0),
            longitude: Some(0.0),
            clear_gps: true,
            ..Default::default()
        })
        .is_err());
    }
    #[test]
    fn metadata_limits_count_utf8_bytes() {
        for (author, expected) in [("é".repeat(16), true), ("é".repeat(17), false)] {
            assert_eq!(
                validate(&Changes {
                    author: Some(author),
                    ..Default::default()
                })
                .is_ok(),
                expected
            );
        }
        for (copyright, expected) in [("©".repeat(64), true), ("©".repeat(65), false)] {
            assert_eq!(
                validate(&Changes {
                    copyright: Some(copyright),
                    ..Default::default()
                })
                .is_ok(),
                expected
            );
        }
    }
    #[test]
    fn arbitrary_metadata_is_one_process_argument() {
        let c = Changes {
            author: Some("$(touch /tmp/nope) -all= ©".into()),
            ..Default::default()
        };
        let args = write_args(&c, Path::new("/tmp/-test.jpg"));
        assert!(args.contains(&"-EXIF:Artist=$(touch /tmp/nope) -all= ©".into()));
        assert_eq!(args[args.len() - 2], "--");
    }
    #[test]
    fn unimported_file_is_denied() {
        assert!(authorized(&Backend::default(), "/tmp/not-imported.jpg").is_err());
    }

    #[test]
    fn exiftool_round_trip_preserves_image_and_original_backups() {
        let executable = ["/opt/homebrew/bin/exiftool", "/usr/local/bin/exiftool"]
            .into_iter()
            .map(PathBuf::from)
            .find(|p| p.is_file());
        let Some(executable) = executable else {
            eprintln!("ExifTool not installed; skipping integration test");
            return;
        };
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("fieldnotes-test-{stamp}.jpg"));
        image::RgbImage::from_pixel(8, 8, image::Rgb([240, 100, 30]))
            .save(&path)
            .unwrap();
        execute(
            &executable,
            &[
                "-overwrite_original".into(),
                "-IPTC:Caption-Abstract=Grüße été".into(),
                "-XMP-exif:GPSDestLatitude=10".into(),
                "-XMP-exif:GPSDestLongitude=20".into(),
                "-EXIF:GPSDateStamp=2025:01:01".into(),
                "--".into(),
                path.to_string_lossy().into(),
            ],
        )
        .unwrap();
        let before = fs::read(&path).unwrap();
        let changes = Changes {
            author: Some("Max Mustermann © 漢字".into()),
            copyright: Some("© 2026 Max Mustermann".into()),
            latitude: Some(-12.5),
            longitude: Some(-45.25),
            ..Default::default()
        };
        let original = backup(&path).unwrap();
        let second = backup(&path).unwrap();
        assert_ne!(original, second);
        assert_eq!(fs::read(&original).unwrap(), before);
        execute(&executable, &write_args(&changes, &path)).unwrap();
        verify(&read(&executable, &path).unwrap(), &changes).unwrap();
        verify_storage(&read_metadata(&executable, &path).unwrap(), &changes).unwrap();
        let missing = path.with_extension("missing.jpg");
        let batch = read_metadata_batch(&executable, &[path.clone(), missing.clone()]).unwrap();
        let parsed = photo_from_data(batch.get(&path).unwrap(), &path).unwrap();
        assert_eq!(parsed.author, "Max Mustermann © 漢字");
        assert_eq!(parsed.latitude, Some(-12.5));
        assert_eq!(parsed.longitude, Some(-45.25));
        assert!(!batch.contains_key(&missing));
        let mut invalid = batch.get(&path).unwrap().clone();
        invalid.insert("GPS:GPSLatitude".into(), serde_json::json!(95.0));
        let parsed = photo_from_data(&invalid, &path).unwrap();
        assert!(parsed.latitude.is_none() && parsed.longitude.is_none());
        assert!(parsed.conflicts.contains(&"gps".into()));

        verify_gps(&executable, &path, &changes).unwrap();
        let caption = execute(
            &executable,
            &[
                "-s3".into(),
                "-IPTC:Caption-Abstract".into(),
                "--".into(),
                path.to_string_lossy().into(),
            ],
        )
        .unwrap();
        assert_eq!(String::from_utf8(caption).unwrap().trim(), "Grüße été");
        let after = fs::read(&path).unwrap();
        let start = |bytes: &[u8]| bytes.windows(2).position(|x| x == [0xff, 0xda]).unwrap();
        assert_eq!(&before[start(&before)..], &after[start(&after)..]);
        let clear = Changes {
            clear_gps: true,
            ..Default::default()
        };
        execute(
            &executable,
            &[
                "-overwrite_original".into(),
                "-XMP-exif:GPSDestLatitude=30".into(),
                "-XMP-exif:GPSDestLongitude=40".into(),
                "--".into(),
                path.to_string_lossy().into(),
            ],
        )
        .unwrap();
        execute(&executable, &write_args(&clear, &path)).unwrap();
        verify(&read(&executable, &path).unwrap(), &clear).unwrap();
        verify_gps(&executable, &path, &clear).unwrap();
        let numeric = Changes {
            author: Some("1e3".into()),
            ..Default::default()
        };
        execute(&executable, &write_args(&numeric, &path)).unwrap();
        let numeric_data = read_metadata(&executable, &path).unwrap();
        assert_eq!(photo_from_data(&numeric_data, &path).unwrap().author, "1e3");
        verify_storage(&numeric_data, &numeric).unwrap();

        // Existing list values must be replaced, including duplicates left by
        // older versions. Repeated edits must not grow the IPTC author list.
        execute(
            &executable,
            &[
                "-overwrite_original".into(),
                "-IPTC:By-line=Old author".into(),
                "-IPTC:By-line+=Another author".into(),
                "--".into(),
                path.to_string_lossy().into(),
            ],
        )
        .unwrap();
        for author in [
            "Max Mustermann © 漢字",
            "Max Mustermann © 漢字",
            "Replacement author",
            "",
        ] {
            let replacement = Changes {
                author: Some(author.into()),
                ..Default::default()
            };
            execute(&executable, &write_args(&replacement, &path)).unwrap();
            let data = read_metadata(&executable, &path).unwrap();
            verify_storage(&data, &replacement).unwrap();
            assert_eq!(
                photo_from_data(&data, &path).unwrap().copyright,
                "© 2026 Max Mustermann"
            );
        }
        let clear_rights = Changes {
            copyright: Some(String::new()),
            ..Default::default()
        };
        execute(&executable, &write_args(&clear_rights, &path)).unwrap();
        verify_storage(&read_metadata(&executable, &path).unwrap(), &clear_rights).unwrap();
        let caption = execute(
            &executable,
            &[
                "-s3".into(),
                "-IPTC:Caption-Abstract".into(),
                "--".into(),
                path.to_string_lossy().into(),
            ],
        )
        .unwrap();
        assert_eq!(String::from_utf8(caption).unwrap().trim(), "Grüße été");

        for p in [path, original, second] {
            fs::remove_file(p).unwrap();
        }
    }

    #[test]
    fn storage_verification_detects_missing_and_mismatched_groups() {
        let changes = Changes {
            author: Some("Ada".into()),
            ..Default::default()
        };
        let mut data = serde_json::from_value::<Map<String, Value>>(
            serde_json::json!({"IFD0:Artist":"Ada","IPTC:By-line":"Ada","XMP-dc:Creator":["Ada"]}),
        )
        .unwrap();
        assert!(verify_storage(&data, &changes).is_ok());
        data.remove("IPTC:By-line");
        assert!(verify_storage(&data, &changes).is_err());
        data.insert("IPTC:By-line".into(), Value::String("Grace".into()));
        assert!(verify_storage(&data, &changes).is_err());
        let clear = Changes {
            author: Some(String::new()),
            ..Default::default()
        };
        assert!(verify_storage(&data, &clear).is_err());
        assert!(verify_storage(&Map::new(), &clear).is_ok());
    }
    #[test]
    fn gps_verification_checks_both_storage_groups_and_signed_hemispheres() {
        let changes = Changes {
            latitude: Some(-12.5),
            longitude: Some(-45.25),
            ..Default::default()
        };
        let mut data=serde_json::from_value::<Map<String,Value>>(serde_json::json!({"GPS:GPSLatitude":12.5,"GPS:GPSLatitudeRef":"S","GPS:GPSLongitude":45.25,"GPS:GPSLongitudeRef":"W","XMP-exif:GPSLatitude":-12.5,"XMP-exif:GPSLongitude":-45.25})).unwrap();
        assert!(verify_storage(&data, &changes).is_ok());
        data.insert("XMP-exif:GPSLatitude".into(), serde_json::json!(12.5));
        assert!(verify_storage(&data, &changes).is_err());
        data.remove("XMP-exif:GPSLatitude");
        assert!(verify_storage(&data, &changes).is_err());
    }
    #[test]
    fn metadata_errors_accept_grouped_and_ungrouped_responses() {
        for key in ["Error", "ExifTool:Error"] {
            let mut row = Map::new();
            row.insert(key.into(), Value::String("Bad JPEG".into()));
            assert_eq!(metadata_error(&row), Some("Bad JPEG".into()));
            assert!(photo_from_data(&row, Path::new("/does-not-exist.jpg")).is_err());
        }
    }

    struct WriteFixture {
        directory: PathBuf,
        path: PathBuf,
        state: Backend,
        executable: PathBuf,
    }
    impl WriteFixture {
        fn new() -> Option<Self> {
            let executable = [
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/exiftool/exiftool"),
                PathBuf::from("/opt/homebrew/bin/exiftool"),
                PathBuf::from("/usr/local/bin/exiftool"),
            ]
            .into_iter()
            .find(|path| path.is_file())?;
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let directory = std::env::temp_dir().join(format!("fieldnotes-write-{stamp}"));
            fs::create_dir(&directory).unwrap();
            let path = directory.join("photo.jpg");
            image::RgbImage::from_pixel(8, 8, image::Rgb([100, 150, 200]))
                .save(&path)
                .unwrap();
            let path = path.canonicalize().unwrap();
            let state = Backend::default();
            state.allowed.lock().unwrap().insert(path.clone());
            Some(Self {
                directory,
                path,
                state,
                executable,
            })
        }
        fn files(&self) -> BTreeSet<PathBuf> {
            fs::read_dir(&self.directory)
                .unwrap()
                .map(|entry| entry.unwrap().path())
                .collect()
        }
        fn apply(&self, changes: &Changes, option: Option<bool>) -> WriteResult {
            apply_one(
                &self.executable,
                &self.state,
                self.path.to_str().unwrap(),
                changes,
                option,
                &mut HashSet::new(),
            )
        }
    }
    impl Drop for WriteFixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.directory);
        }
    }
    fn compressed_jpeg(bytes: &[u8]) -> &[u8] {
        let start = bytes
            .windows(2)
            .position(|marker| marker == [0xff, 0xda])
            .unwrap();
        &bytes[start..]
    }
    #[test]
    fn shared_writer_defaults_to_backup_and_explicit_true_preserves_original() {
        for option in [None, Some(true)] {
            let Some(fixture) = WriteFixture::new() else {
                eprintln!("ExifTool unavailable; skipping writer integration test");
                return;
            };
            let before = fs::read(&fixture.path).unwrap();
            let changes = Changes {
                author: Some("Backup test".into()),
                ..Default::default()
            };
            let mut seen = HashSet::new();
            let result = apply_one(
                &fixture.executable,
                &fixture.state,
                fixture.path.to_str().unwrap(),
                &changes,
                option,
                &mut seen,
            );
            assert!(result.success, "{:?}", result.error);
            assert_eq!(result.photo.as_ref().unwrap().author, "Backup test");
            let saved = PathBuf::from(result.backup_path.unwrap());
            assert_eq!(fs::read(&saved).unwrap(), before);
            assert_eq!(fixture.files().len(), 2);
            assert!(!fixture.path.with_file_name("photo.jpg_original").exists());
            assert_eq!(
                compressed_jpeg(&before),
                compressed_jpeg(&fs::read(&fixture.path).unwrap())
            );
            let duplicate = apply_one(
                &fixture.executable,
                &fixture.state,
                fixture.path.to_str().unwrap(),
                &changes,
                option,
                &mut seen,
            );
            assert!(!duplicate.success);
            assert!(duplicate.backup_path.is_none());
            assert!(duplicate.error.unwrap().contains("Duplicate photo"));
            assert_eq!(fixture.files().len(), 2);
        }
    }
    #[test]
    fn disabled_backup_creates_no_files_and_preserves_existing_backups() {
        let Some(fixture) = WriteFixture::new() else {
            eprintln!("ExifTool unavailable; skipping writer integration test");
            return;
        };
        let before = fs::read(&fixture.path).unwrap();
        // First write in a clean directory proves neither Fieldnotes nor
        // ExifTool creates an implicit backup when explicitly disabled.
        let first = fixture.apply(
            &Changes {
                author: Some("First disabled write".into()),
                ..Default::default()
            },
            Some(false),
        );
        assert!(first.success, "{:?}", first.error);
        assert!(first.backup_path.is_none());
        assert_eq!(fixture.files().len(), 1);
        assert!(!fixture.path.with_file_name("photo.jpg_original").exists());
        let existing = fixture.directory.join("photo.jpg.fieldnotes-existing.bak");
        let legacy = fixture.directory.join("photo.jpg_original");
        fs::write(&existing, b"existing Fieldnotes backup").unwrap();
        fs::write(&legacy, b"existing ExifTool backup").unwrap();
        let files = fixture.files();
        let changes = Changes {
            author: Some("No backup test".into()),
            latitude: Some(-12.5),
            longitude: Some(-45.25),
            ..Default::default()
        };
        let result = fixture.apply(&changes, Some(false));
        assert!(result.success, "{:?}", result.error);
        assert!(result.backup_path.is_none());
        assert_eq!(fixture.files(), files);
        assert_eq!(fs::read(existing).unwrap(), b"existing Fieldnotes backup");
        assert_eq!(fs::read(legacy).unwrap(), b"existing ExifTool backup");
        assert_eq!(result.photo.as_ref().unwrap().author, "No backup test");
        assert_eq!(result.photo.as_ref().unwrap().latitude, Some(-12.5));
        assert_eq!(
            compressed_jpeg(&before),
            compressed_jpeg(&fs::read(&fixture.path).unwrap())
        );
        verify_storage(
            &read_metadata(&fixture.executable, &fixture.path).unwrap(),
            &changes,
        )
        .unwrap();
    }
    #[test]
    fn invalid_changes_and_unimported_files_never_mutate_or_create_backups() {
        let Some(fixture) = WriteFixture::new() else {
            eprintln!("ExifTool unavailable; skipping writer integration test");
            return;
        };
        let before = fs::read(&fixture.path).unwrap();
        let files = fixture.files();
        for option in [None, Some(false)] {
            let changes = Changes {
                author: Some("x".repeat(33)),
                ..Default::default()
            };
            let result = fixture.apply(&changes, option);
            assert!(!result.success);
            assert!(result.backup_path.is_none());
            let error = result.error.unwrap();
            assert!(error.contains("No backup was created"));
            assert!(!error.contains("retained"));
            assert_eq!(fixture.files(), files);
            assert_eq!(fs::read(&fixture.path).unwrap(), before);
        }
        fixture.state.allowed.lock().unwrap().clear();
        let result = fixture.apply(
            &Changes {
                author: Some("Unauthorized".into()),
                ..Default::default()
            },
            None,
        );
        assert!(!result.success);
        assert!(result.backup_path.is_none());
        assert_eq!(fixture.files(), files);
        assert_eq!(fs::read(&fixture.path).unwrap(), before);
    }
    #[test]
    fn write_failures_report_only_backups_actually_created() {
        for option in [None, Some(false)] {
            let Some(fixture) = WriteFixture::new() else {
                eprintln!("ExifTool unavailable; skipping writer integration test");
                return;
            };
            let before = fs::read(&fixture.path).unwrap();
            let missing_tool = fixture.directory.join("not-an-executable");
            let result = apply_one(
                &missing_tool,
                &fixture.state,
                fixture.path.to_str().unwrap(),
                &Changes {
                    author: Some("Failure test".into()),
                    ..Default::default()
                },
                option,
                &mut HashSet::new(),
            );
            assert!(!result.success);
            let error = result.error.unwrap();
            if let Some(path) = result.backup_path {
                assert!(error.contains(&path));
                assert!(error.contains("Original backup retained"));
                assert_eq!(fs::read(path).unwrap(), before);
                assert_eq!(fixture.files().len(), 2);
            } else {
                assert_eq!(option, Some(false));
                assert!(error.contains("No backup was created"));
                assert!(!error.contains("retained"));
                assert_eq!(fixture.files().len(), 1);
            }
            assert_eq!(fs::read(&fixture.path).unwrap(), before);
        }
    }
}

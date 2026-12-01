use serde::Serialize;

#[derive(Debug, Serialize)]
pub(crate) struct Location {
    latitude: f64,
    longitude: f64,
    // Horizontal accuracy in metres, supplied by CoreLocation.
    accuracy: f64,
}

#[cfg(any(target_os = "macos", test))]
fn validated_location(latitude: f64, longitude: f64, accuracy: f64) -> Result<Location, String> {
    if !latitude.is_finite()
        || !longitude.is_finite()
        || !accuracy.is_finite()
        || !(-90.0..=90.0).contains(&latitude)
        || !(-180.0..=180.0).contains(&longitude)
        || accuracy < 0.0
    {
        return Err("macOS returned an invalid location. Try again.".into());
    }
    Ok(Location {
        latitude,
        longitude,
        accuracy,
    })
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{validated_location, Location};
    use std::{
        ffi::{c_char, c_void, CStr},
        sync::mpsc,
        time::Duration,
    };
    type Reply = mpsc::Sender<Result<Location, String>>;
    unsafe extern "C" {
        fn fieldnotes_initialize_identity(png: *const u8, length: usize);
        fn fieldnotes_request_location(
            context: *mut c_void,
            callback: extern "C" fn(*mut c_void, f64, f64, f64, *const c_char),
        );
        fn fieldnotes_cancel_location(context: *mut c_void);
    }
    pub(super) fn initialize_identity() {
        let png = include_bytes!("../icons/icon.png");
        unsafe {
            fieldnotes_initialize_identity(png.as_ptr(), png.len());
        }
    }
    extern "C" fn completed(
        context: *mut c_void,
        latitude: f64,
        longitude: f64,
        accuracy: f64,
        error: *const c_char,
    ) {
        // Native code guarantees exactly one callback, including cancellation.
        let sender = unsafe { Box::from_raw(context.cast::<Reply>()) };
        let result = if error.is_null() {
            validated_location(latitude, longitude, accuracy)
        } else {
            Err(unsafe { CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned())
        };
        let _ = sender.send(result);
    }
    pub(super) fn request(app: tauri::AppHandle) -> Result<Location, String> {
        let (sender, receiver) = mpsc::channel();
        // Carry an integer across the Send closure; only the main-thread native
        // request and its completion callback access the boxed sender.
        let context = Box::into_raw(Box::new(sender)) as usize;
        if let Err(error) = app.run_on_main_thread(move || unsafe {
            fieldnotes_request_location(context as *mut c_void, completed)
        }) {
            unsafe {
                drop(Box::from_raw(context as *mut Reply));
            }
            return Err(format!("Unable to start macOS location request: {error}"));
        }
        match receiver.recv_timeout(Duration::from_secs(40)) {
            Ok(result) => result,
            Err(_) => {
                // Native cancellation also owns completion/reclamation, avoiding
                // double-free if its 30-second timer completed concurrently.
                let _ = app.run_on_main_thread(move || unsafe {
                    fieldnotes_cancel_location(context as *mut c_void)
                });
                Err("Location timed out. Check Wi-Fi and Location Services in System Settings, then try again.".into())
            }
        }
    }
}

pub(crate) fn initialize_identity() {
    #[cfg(target_os = "macos")]
    macos::initialize_identity();
}

#[tauri::command]
pub(crate) async fn current_location(app: tauri::AppHandle) -> Result<Location, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || macos::request(app))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Current location is supported on macOS only.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_valid_fixes_and_accuracy_in_metres() {
        let fix = validated_location(-12.5, -45.25, 65.0).unwrap();
        assert_eq!(fix.latitude, -12.5);
        assert_eq!(fix.longitude, -45.25);
        assert_eq!(fix.accuracy, 65.0);
        assert!(validated_location(90.0, -180.0, 0.0).is_ok());
    }
    #[test]
    fn rejects_invalid_coordinates_and_accuracy() {
        for (lat, lon, accuracy) in [
            (91.0, 0.0, 1.0),
            (0.0, -181.0, 1.0),
            (f64::NAN, 0.0, 1.0),
            (0.0, f64::INFINITY, 1.0),
            (0.0, 0.0, -1.0),
            (0.0, 0.0, f64::NAN),
        ] {
            assert!(validated_location(lat, lon, accuracy).is_err());
        }
    }
}

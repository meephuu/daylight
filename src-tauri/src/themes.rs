//! Themes from the Marketplace (owner's request, 2026-12-04).
//!
//! A theme is a folder in the owner's public repo (`THEME_BASE`): a `theme.json` that names its files,
//! and those files (a scene page and its scripts, a video, a preview picture). "Add theme" downloads the
//! folder into the app's data folder, `themes/<id>/`, and the `theme` URI scheme serves it back to the
//! window (`http://theme.localhost/<id>/<file>` on Windows), where a scene runs in a sandboxed frame.
//! Downloads only ever come from the repo, `THEME_REPO` (a dev build may also try a theme from a local server).

use serde::Deserialize;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::PathBuf;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime};

/// The owner's theme repo. Themes are downloaded from here and nowhere else.
pub const THEME_REPO: &str = "https://raw.githubusercontent.com/meephuu/daylight-themes/";
/// The repo's main branch. raw.githubusercontent.com caches a path for 5 minutes whatever its query, so
/// the app asks for the latest commit and downloads from that (`THEME_REPO` + `<commit>/`), which never
/// goes stale; this is the fallback.
pub const THEME_BASE: &str = "https://raw.githubusercontent.com/meephuu/daylight-themes/main/";
/// One file of a theme may be up to this big (a video background).
const MAX_FILE_BYTES: usize = 80 * 1024 * 1024;
const MAX_FILES: usize = 64;
/// The most of a file served per request; a video asks for the rest in further ranges.
const MAX_CHUNK: u64 = 4 * 1024 * 1024;

/// A theme's id: lowercase letters, digits and dashes, and never one of the built-in themes.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 40
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !matches!(id, "bright" | "sky" | "dark")
}

/// A file inside a theme: a relative path of plain names, never leaving the theme's folder.
pub fn valid_file(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 120
        && path.split('/').all(|part| {
            !part.is_empty() && part != "." && part != ".." && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}

/// True for the repo at one commit: `THEME_REPO` + 40 hex digits + `/`.
fn pinned_commit(base: &str) -> bool {
    base.strip_prefix(THEME_REPO)
        .and_then(|rest| rest.strip_suffix('/'))
        .is_some_and(|sha| sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

fn themes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join("themes")).map_err(|error| error.to_string())
}

/// Where a theme is downloaded from: the repo, or in a dev build a local server, to try a theme before
/// it is pushed.
fn source(base: Option<String>) -> Result<String, String> {
    match base {
        None => Ok(THEME_BASE.into()),
        Some(base) if pinned_commit(&base) => Ok(base),
        Some(base)
            if cfg!(debug_assertions)
                && (base.starts_with("http://localhost:") || base.starts_with("http://127.0.0.1:"))
                && base.ends_with('/') =>
        {
            Ok(base)
        }
        Some(_) => Err("Themes only come from the Daylight theme repo.".into()),
    }
}

#[derive(Deserialize)]
struct Manifest {
    id: String,
    #[serde(default)]
    files: Vec<String>,
}

/// Downloads a theme into `themes/<id>/`, replacing an older copy only once every file has arrived.
/// Returns its theme.json.
pub fn install<R: Runtime>(app: &AppHandle<R>, id: &str, base: Option<String>) -> Result<String, String> {
    if !valid_id(id) {
        return Err("That isn't a theme name Daylight can use.".into());
    }
    let base = source(base)?;
    // A query on each address skips GitHub's few-minute cache, so a theme pushed a moment ago arrives.
    let fresh = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let manifest_bytes = get(&format!("{base}{id}/theme.json?v={fresh}"), "theme.json")?;
    let manifest_text = String::from_utf8(manifest_bytes).map_err(|_| "The theme's theme.json isn't text.".to_string())?;
    let manifest: Manifest =
        serde_json::from_str(&manifest_text).map_err(|error| format!("The theme's theme.json can't be read: {error}"))?;
    if manifest.id != id {
        return Err(format!("The theme's theme.json says its id is \"{}\", not \"{id}\".", manifest.id));
    }
    if manifest.files.len() > MAX_FILES {
        return Err(format!("A theme can have at most {MAX_FILES} files."));
    }
    if let Some(bad) = manifest.files.iter().find(|file| !valid_file(file) || file.as_str() == "theme.json") {
        return Err(format!("The theme lists a file Daylight won't use: \"{bad}\"."));
    }

    let dir = themes_dir(app)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let staging = dir.join(format!(".{id}.download"));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|error| error.to_string())?;
    let result = (|| -> Result<(), String> {
        for file in &manifest.files {
            let bytes = get(&format!("{base}{id}/{file}?v={fresh}"), file)?;
            let path = staging.join(file);
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|error| error.to_string())?;
            }
            fs::write(&path, bytes).map_err(|error| error.to_string())?;
        }
        fs::write(staging.join("theme.json"), manifest_text.as_bytes()).map_err(|error| error.to_string())?;
        let target = dir.join(id);
        if target.exists() {
            fs::remove_dir_all(&target).map_err(|error| error.to_string())?;
        }
        fs::rename(&staging, &target).map_err(|error| error.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result.map(|_| manifest_text)
}

/// Deletes a downloaded theme.
pub fn remove<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("That isn't a theme name Daylight can use.".into());
    }
    match fs::remove_dir_all(themes_dir(app)?.join(id)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn content_type(path: &str) -> &'static str {
    let extension = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match extension.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        _ => "text/plain; charset=utf-8",
    }
}

fn plain(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder().status(status).header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").body(Vec::new()).unwrap_or_default()
}

/// Serves `/<id>/<file>` from a downloaded theme, with byte ranges for videos.
pub fn serve<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/');
    let Some((id, file)) = path.split_once('/') else {
        return plain(StatusCode::NOT_FOUND);
    };
    if !valid_id(id) || !valid_file(file) {
        return plain(StatusCode::NOT_FOUND);
    }
    let Ok(dir) = themes_dir(app) else {
        return plain(StatusCode::INTERNAL_SERVER_ERROR);
    };
    let Ok(mut handle) = fs::File::open(dir.join(id).join(file)) else {
        return plain(StatusCode::NOT_FOUND);
    };
    let length = handle.metadata().map(|meta| meta.len()).unwrap_or(0);

    let range = request
        .headers()
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("bytes="))
        .and_then(|value| value.split_once('-'))
        .and_then(|(start, end)| {
            let start: u64 = start.trim().parse().ok()?;
            let end: u64 = if end.trim().is_empty() { length.saturating_sub(1) } else { end.trim().parse().ok()? };
            Some((start, end.min(length.saturating_sub(1))))
        });

    let builder = Response::builder()
        .header(header::CONTENT_TYPE, content_type(file))
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::ACCEPT_RANGES, "bytes");

    match range {
        Some((start, end)) if start < length && start <= end => {
            let end = end.min(start + MAX_CHUNK - 1);
            let mut bytes = vec![0u8; (end - start + 1) as usize];
            if handle.seek(SeekFrom::Start(start)).is_err() || handle.read_exact(&mut bytes).is_err() {
                return plain(StatusCode::INTERNAL_SERVER_ERROR);
            }
            builder
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{length}"))
                .body(bytes)
                .unwrap_or_default()
        }
        Some(_) => Response::builder()
            .status(StatusCode::RANGE_NOT_SATISFIABLE)
            .header(header::CONTENT_RANGE, format!("bytes */{length}"))
            .body(Vec::new())
            .unwrap_or_default(),
        None => {
            let mut bytes = Vec::with_capacity(length as usize);
            if handle.read_to_end(&mut bytes).is_err() {
                return plain(StatusCode::INTERNAL_SERVER_ERROR);
            }
            builder.status(StatusCode::OK).body(bytes).unwrap_or_default()
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::MAX_FILE_BYTES;
    use std::sync::mpsc;
    use std::time::Duration;
    use windows::core::HSTRING;
    use windows::Foundation::Uri;
    use windows::Storage::Streams::DataReader;
    use windows::Web::Http::Filters::{HttpBaseProtocolFilter, HttpCacheReadBehavior, HttpCacheWriteBehavior};
    use windows::Web::Http::HttpClient;
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    const TIMEOUT: Duration = Duration::from_secs(180);

    fn get_now(url: &str) -> windows::core::Result<(u16, Option<Vec<u8>>)> {
        let filter = HttpBaseProtocolFilter::new()?;
        filter.SetAllowUI(false)?;
        let cache = filter.CacheControl()?;
        cache.SetReadBehavior(HttpCacheReadBehavior::NoCache)?;
        cache.SetWriteBehavior(HttpCacheWriteBehavior::NoCache)?;
        let client = HttpClient::Create(&filter)?;
        let response = client.GetAsync(&Uri::CreateUri(&HSTRING::from(url))?)?.join()?;
        let status = response.StatusCode()?.0 as u16;
        if status != 200 {
            return Ok((status, None));
        }
        let buffer = response.Content()?.ReadAsBufferAsync()?.join()?;
        let length = buffer.Length()? as usize;
        if length > MAX_FILE_BYTES {
            return Ok((413, None));
        }
        let mut bytes = vec![0u8; length];
        if length > 0 {
            DataReader::FromBuffer(&buffer)?.ReadBytes(&mut bytes)?;
        }
        Ok((200, Some(bytes)))
    }

    /// GETs one file of a theme, on its own WinRT thread, giving up if the network hangs.
    pub fn get(url: &str, name: &str) -> Result<Vec<u8>, String> {
        let (tx, rx) = mpsc::channel();
        let owned = url.to_string();
        std::thread::spawn(move || {
            unsafe {
                let _ = RoInitialize(RO_INIT_MULTITHREADED);
            }
            let _ = tx.send(get_now(&owned).map_err(|error| error.message().to_string()));
        });
        match rx.recv_timeout(TIMEOUT) {
            Ok(Ok((200, Some(bytes)))) => Ok(bytes),
            Ok(Ok((404, _))) => Err(format!("The theme repo has no {name}.")),
            Ok(Ok((413, _))) => Err(format!("{name} is over 80 MB.")),
            Ok(Ok((status, _))) => Err(format!("The theme repo answered {status} for {name}.")),
            Ok(Err(message)) if !message.is_empty() => Err(format!("Couldn't reach the theme repo: {message}")),
            Ok(Err(_)) => Err("Couldn't reach the theme repo.".into()),
            Err(_) => Err(format!("{name} took too long to download.")),
        }
    }
}

#[cfg(windows)]
use imp::get;

#[cfg(not(windows))]
fn get(_url: &str, _name: &str) -> Result<Vec<u8>, String> {
    Err("Themes can only be downloaded on Windows.".into())
}

#[cfg(test)]
mod tests {
    use super::{pinned_commit, valid_file, valid_id};

    #[test]
    fn ids_and_files_stay_inside_the_theme() {
        assert!(valid_id("koi"));
        assert!(valid_id("koi-pond-2"));
        assert!(!valid_id("Koi"));
        assert!(!valid_id("../x"));
        assert!(!valid_id("dark"));
        assert!(!valid_id(""));
        assert!(valid_file("scene.js"));
        assert!(valid_file("img/pad.png"));
        assert!(pinned_commit("https://raw.githubusercontent.com/meephuu/daylight-themes/01ca9b518fca9629ff61bff92d0cacc1f77cdb06/"));
        assert!(!pinned_commit("https://raw.githubusercontent.com/meephuu/daylight-themes/main/"));
        assert!(!pinned_commit("https://raw.githubusercontent.com/meephuu/daylight-themes/01ca9b518fca9629ff61bff92d0cacc1f77cdb06/../x/"));
        assert!(!pinned_commit("https://raw.githubusercontent.com/someone/daylight-themes/01ca9b518fca9629ff61bff92d0cacc1f77cdb06/"));
        assert!(!valid_file("../secret"));
        assert!(!valid_file("a/../b"));
        assert!(!valid_file("/abs"));
        assert!(!valid_file("a//b"));
        assert!(!valid_file("a\\b"));
    }
}

//! Screen Time: which app is in front, counted once a second while Daylight runs (it lives in the tray, so
//! that is all day). Time only counts while someone is at the PC: nothing after 3 minutes without a key
//! press or mouse move, nothing while it is locked, nothing for the desktop or the taskbar. Seconds are
//! kept in memory per app and Bangkok hour; the main window drains them every half minute and writes them
//! to the database (`screen_time_drain`), so nothing here touches SQLite.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// No input for this long and the PC counts as unattended (owner's choice: 3 minutes).
const IDLE_LIMIT_MS: u32 = 3 * 60 * 1000;
/// A longer gap between two ticks means the PC slept; that time is not counted.
const MAX_TICK: Duration = Duration::from_secs(5);
/// Bangkok is UTC+7 all year (no daylight saving).
const BANGKOK_OFFSET_SECS: u64 = 7 * 3600;

/// Time in one app during one Bangkok hour.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Lowercased .exe path, or "aumid:<app id>" for Store apps.
    pub key: String,
    /// What to draw its icon from: the .exe path or `shell:AppsFolder\<app id>`.
    pub target: String,
    pub name: String,
    /// "YYYY-MM-DD", Bangkok.
    pub day: String,
    pub hour: u32,
    pub seconds: u32,
}

struct Bucket {
    target: String,
    seconds: f64,
}

type Buckets = HashMap<(String, String, u32), Bucket>;

fn buckets() -> &'static Mutex<Buckets> {
    static BUCKETS: OnceLock<Mutex<Buckets>> = OnceLock::new();
    BUCKETS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn names() -> &'static Mutex<HashMap<String, String>> {
    static NAMES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    NAMES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Starts counting, once, on its own thread.
pub fn start() {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    let _ = std::thread::Builder::new().name("daylight-screen-time".into()).spawn(|| {
        let mut last = Instant::now();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let now = Instant::now();
            let elapsed = now.duration_since(last);
            last = now;
            if elapsed > MAX_TICK {
                continue;
            }
            if let Some((key, target)) = imp::foreground_app(IDLE_LIMIT_MS) {
                let (day, hour) = bangkok_day_hour(SystemTime::now());
                if let Ok(mut map) = buckets().lock() {
                    map.entry((key, day, hour)).or_insert(Bucket { target, seconds: 0.0 }).seconds += elapsed.as_secs_f64();
                }
            }
        }
    });
}

/// The whole seconds counted since the last drain, with each app's name; part-seconds stay for next time.
pub fn drain() -> Vec<Usage> {
    let taken: Vec<(String, String, u32, String, u32)> = {
        let Ok(mut map) = buckets().lock() else { return Vec::new() };
        let mut out = Vec::new();
        map.retain(|(key, day, hour), bucket| {
            let whole = bucket.seconds.floor();
            if whole >= 1.0 {
                out.push((key.clone(), day.clone(), *hour, bucket.target.clone(), whole as u32));
                bucket.seconds -= whole;
            }
            bucket.seconds > 0.0
        });
        out
    };
    if taken.is_empty() {
        return Vec::new();
    }

    // Names: worked out once per app (from the Start menu, else the program's own description).
    let missing: Vec<(String, String)> = {
        let known = names().lock().map(|n| n.clone()).unwrap_or_default();
        let mut seen = std::collections::HashSet::new();
        taken
            .iter()
            .filter(|(key, ..)| !known.contains_key(key) && seen.insert(key.clone()))
            .map(|(key, _, _, target, _)| (key.clone(), target.clone()))
            .collect()
    };
    if !missing.is_empty() {
        let found = crate::launcher::app_names(missing.clone());
        if let Ok(mut known) = names().lock() {
            for ((key, _), name) in missing.into_iter().zip(found) {
                known.insert(key, name);
            }
        }
    }
    let known = names().lock().map(|n| n.clone()).unwrap_or_default();
    taken
        .into_iter()
        .map(|(key, day, hour, target, seconds)| Usage {
            name: known.get(&key).cloned().unwrap_or_else(|| key.clone()),
            key,
            target,
            day,
            hour,
            seconds,
        })
        .collect()
}

/// Bangkok calendar day ("YYYY-MM-DD") and hour of a moment.
fn bangkok_day_hour(at: SystemTime) -> (String, u32) {
    let secs = at.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) + BANGKOK_OFFSET_SECS;
    let days = (secs / 86_400) as i64;
    let hour = ((secs % 86_400) / 3600) as u32;
    // Days since 1970-01-01 to a civil date (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    (format!("{year:04}-{month:02}-{day:02}"), hour)
}

#[cfg(windows)]
mod imp {
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM};
    use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId};

    /// The desktop, the taskbars and the lock screen are not apps.
    const NOT_APPS: [&str; 4] = ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"];

    /// The app in front as (key, icon target), or None when nobody is using the PC.
    pub fn foreground_app(idle_limit_ms: u32) -> Option<(String, String)> {
        unsafe {
            let mut input = LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
            if GetLastInputInfo(&mut input).as_bool() && GetTickCount().wrapping_sub(input.dwTime) > idle_limit_ms {
                return None;
            }
            let window = GetForegroundWindow();
            if window.0.is_null() {
                return None;
            }
            let mut class = [0u16; 64];
            let length = GetClassNameW(window, &mut class);
            let class = String::from_utf16_lossy(&class[..length.max(0) as usize]);
            if NOT_APPS.contains(&class.as_str()) {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(window, Some(&mut pid));
            let mut path = process_path(pid)?;
            // Store apps run inside ApplicationFrameHost; the app itself is a child window's process.
            if path.to_lowercase().ends_with("\\applicationframehost.exe") {
                if let Some(child) = child_process(window, pid) {
                    pid = child;
                    path = process_path(pid)?;
                }
            }
            let lower = path.to_lowercase();
            if lower.ends_with("\\lockapp.exe") || lower.ends_with("\\applicationframehost.exe") {
                return None;
            }
            if let Some(app_id) = package_app_id(pid) {
                return Some((format!("aumid:{}", app_id.to_lowercase()), format!("shell:AppsFolder\\{app_id}")));
            }
            Some((lower, path))
        }
    }

    fn open(pid: u32) -> Option<HANDLE> {
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok() }
    }

    fn process_path(pid: u32) -> Option<String> {
        let handle = open(pid)?;
        unsafe {
            let mut buffer = [0u16; 1024];
            let mut size = buffer.len() as u32;
            let result = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut size);
            let _ = CloseHandle(handle);
            result.ok()?;
            Some(String::from_utf16_lossy(&buffer[..size as usize]))
        }
    }

    /// A Store app's id ("Package_hash!App"), or None for an ordinary program.
    fn package_app_id(pid: u32) -> Option<String> {
        let handle = open(pid)?;
        unsafe {
            let mut buffer = [0u16; 512];
            let mut length = buffer.len() as u32;
            let result = GetApplicationUserModelId(handle, &mut length, Some(PWSTR(buffer.as_mut_ptr())));
            let _ = CloseHandle(handle);
            if result.is_err() || length == 0 {
                return None;
            }
            let text = String::from_utf16_lossy(&buffer[..(length as usize).saturating_sub(1)]);
            (!text.is_empty()).then_some(text)
        }
    }

    struct Search {
        host: u32,
        found: Option<u32>,
    }

    unsafe extern "system" fn visit(child: HWND, state: LPARAM) -> BOOL {
        unsafe {
            let search = &mut *(state.0 as *mut Search);
            let mut pid = 0u32;
            GetWindowThreadProcessId(child, Some(&mut pid));
            if pid != 0 && pid != search.host {
                search.found = Some(pid);
                return BOOL(0);
            }
            BOOL(1)
        }
    }

    fn child_process(window: HWND, host: u32) -> Option<u32> {
        let mut search = Search { host, found: None };
        unsafe {
            let _ = EnumChildWindows(Some(window), Some(visit), LPARAM(&mut search as *mut Search as isize));
        }
        search.found
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn foreground_app(_idle_limit_ms: u32) -> Option<(String, String)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bangkok_dates() {
        // 2026-11-27 17:00 UTC is 2026-11-28 00:00 in Bangkok.
        let at = UNIX_EPOCH + Duration::from_secs(1_795_798_800);
        assert_eq!(bangkok_day_hour(at), ("2026-11-28".to_string(), 0));
        let at = UNIX_EPOCH + Duration::from_secs(1_795_798_800 - 1);
        assert_eq!(bangkok_day_hour(at), ("2026-11-27".to_string(), 23));
    }
}

//! Apple Calendar sync: the transport for iCloud's CalDAV server, the sign-in kept in Windows' Credential
//! Manager, and the public Thai holiday feed.
//!
//! The sync itself (which events changed, turning them into Daylight items and back) lives in the window
//! (`src/lib/icloud/`), next to the database. This side only signs requests and sends them: the password
//! never reaches the window, and it is only ever sent to Apple's own servers over HTTPS.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DavResponse {
    pub status: u16,
    pub body: String,
    /// The response's ETag header, when it has one (PUT answers carry the new version's tag).
    pub etag: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IcloudAccount {
    /// The Apple ID that is signed in, or None.
    pub apple_id: Option<String>,
    /// False for dev/test builds, which only write to their own "Daylight Dev" calendars.
    pub release: bool,
}

/// The identifier of the real, installed Daylight (see tauri.release.conf.json).
const RELEASE_IDENTIFIER: &str = "com.phu.mydashboard";

/// Google's public calendar of Thai holidays, in English (Apple only publishes Thailand's in Thai).
const HOLIDAY_FEED: &str =
    "https://calendar.google.com/calendar/ical/en.th%23holiday%40group.v.calendar.google.com/public/basic.ics";

/// Only Apple's calendar servers ever get the Apple ID's password.
fn is_icloud_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    let host = host.split(':').next().unwrap_or("").to_ascii_lowercase();
    host == "icloud.com" || host.ends_with(".icloud.com")
}

pub fn is_release(identifier: &str) -> bool {
    identifier == RELEASE_IDENTIFIER
}

#[cfg(windows)]
mod imp {
    use super::DavResponse;
    use base64::Engine;
    use std::sync::mpsc;
    use std::time::Duration;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Foundation::Uri;
    use windows::Storage::Streams::{DataReader, UnicodeEncoding};
    use windows::Web::Http::Filters::{HttpBaseProtocolFilter, HttpCacheReadBehavior, HttpCacheWriteBehavior};
    use windows::Web::Http::Headers::HttpCredentialsHeaderValue;
    use windows::Web::Http::{HttpClient, HttpMethod, HttpRequestMessage, HttpStringContent};
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    const REQUEST_TIMEOUT: Duration = Duration::from_secs(90);
    const MAX_BODY_BYTES: usize = 64_000_000;

    fn target_name(identifier: &str) -> HSTRING {
        HSTRING::from(format!("Daylight iCloud ({identifier})"))
    }

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Keeps the Apple ID and its app-specific password in Windows' Credential Manager (per build, so a
    /// dev build never shares the installed app's sign-in).
    pub fn save_login(identifier: &str, apple_id: &str, password: &str) -> Result<(), String> {
        let mut target = wide(&target_name(identifier).to_string_lossy());
        let mut user = wide(apple_id);
        let mut secret = password.as_bytes().to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: secret.len() as u32,
            CredentialBlob: secret.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: PWSTR(user.as_mut_ptr()),
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|error| format!("Could not save the sign-in: {error}"))
    }

    /// The saved (Apple ID, password), if any.
    pub fn read_login(identifier: &str) -> Option<(String, String)> {
        let target = target_name(identifier);
        let mut pointer: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut pointer).ok()?;
            let credential = &*pointer;
            let user = if credential.UserName.is_null() { String::new() } else { credential.UserName.to_string().unwrap_or_default() };
            let secret = std::slice::from_raw_parts(credential.CredentialBlob, credential.CredentialBlobSize as usize);
            let password = String::from_utf8_lossy(secret).into_owned();
            CredFree(pointer as *const core::ffi::c_void);
            Some((user, password))
        }
    }

    pub fn forget_login(identifier: &str) {
        let target = target_name(identifier);
        let _ = unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) };
    }

    struct Request {
        method: String,
        url: String,
        headers: Vec<(String, String)>,
        body: Option<(String, String)>,
        basic: Option<String>,
    }

    fn send_now(request: Request) -> windows::core::Result<DavResponse> {
        let filter = HttpBaseProtocolFilter::new()?;
        // Never let Windows pop up its own password box, and never answer from its cache: a stale
        // calendar listing would make the sync think nothing changed.
        filter.SetAllowUI(false)?;
        let cache = filter.CacheControl()?;
        cache.SetReadBehavior(HttpCacheReadBehavior::NoCache)?;
        cache.SetWriteBehavior(HttpCacheWriteBehavior::NoCache)?;
        let client = HttpClient::Create(&filter)?;

        let method = HttpMethod::Create(&HSTRING::from(request.method.as_str()))?;
        let uri = Uri::CreateUri(&HSTRING::from(request.url.as_str()))?;
        let message = HttpRequestMessage::Create(&method, &uri)?;
        let headers = message.Headers()?;
        if let Some(token) = &request.basic {
            let value = HttpCredentialsHeaderValue::CreateFromSchemeWithToken(&HSTRING::from("Basic"), &HSTRING::from(token.as_str()))?;
            headers.SetAuthorization(&value)?;
        }
        for (name, value) in &request.headers {
            let _ = headers.TryAppendWithoutValidation(&HSTRING::from(name.as_str()), &HSTRING::from(value.as_str()))?;
        }
        if let Some((content_type, body)) = &request.body {
            let content = HttpStringContent::CreateFromStringWithEncodingAndMediaType(
                &HSTRING::from(body.as_str()),
                UnicodeEncoding::Utf8,
                &HSTRING::from(content_type.as_str()),
            )?;
            message.SetContent(&content)?;
        }

        let response = client.SendRequestAsync(&message)?.join()?;
        let status = response.StatusCode()?.0 as u16;
        let response_headers = response.Headers()?;
        let etag_key = HSTRING::from("ETag");
        let etag = if response_headers.HasKey(&etag_key)? {
            Some(response_headers.Lookup(&etag_key)?.to_string_lossy())
        } else {
            None
        };
        let buffer = response.Content()?.ReadAsBufferAsync()?.join()?;
        let length = (buffer.Length()? as usize).min(MAX_BODY_BYTES);
        let mut bytes = vec![0u8; length];
        if length > 0 {
            DataReader::FromBuffer(&buffer)?.ReadBytes(&mut bytes)?;
        }
        Ok(DavResponse { status, body: String::from_utf8_lossy(&bytes).into_owned(), etag })
    }

    /// Sends one request on its own WinRT thread, giving up after a while if the network hangs.
    fn send(request: Request) -> Result<DavResponse, String> {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            unsafe {
                let _ = RoInitialize(RO_INIT_MULTITHREADED);
            }
            let _ = tx.send(send_now(request).map_err(|error| error.message().to_string()));
        });
        match rx.recv_timeout(REQUEST_TIMEOUT) {
            Ok(Ok(response)) => Ok(response),
            Ok(Err(message)) => Err(if message.is_empty() { "Could not reach the server.".into() } else { message }),
            Err(_) => Err("The server took too long to answer.".into()),
        }
    }

    pub fn dav_request(
        identifier: &str,
        method: String,
        url: String,
        headers: Vec<(String, String)>,
        body: Option<(String, String)>,
    ) -> Result<DavResponse, String> {
        if !super::is_icloud_url(&url) {
            return Err("Only Apple's iCloud servers can be reached this way.".into());
        }
        let (apple_id, password) = read_login(identifier).ok_or("Not signed in to iCloud.")?;
        let token = base64::engine::general_purpose::STANDARD.encode(format!("{apple_id}:{password}"));
        // Only the headers CalDAV needs; nothing else can be set from the window.
        let allowed = ["depth", "if-match", "if-none-match", "prefer", "brief"];
        let headers = headers.into_iter().filter(|(name, _)| allowed.contains(&name.to_ascii_lowercase().as_str())).collect();
        send(Request { method, url, headers, body, basic: Some(token) })
    }

    pub fn holiday_feed() -> Result<String, String> {
        let response = send(Request {
            method: "GET".into(),
            url: super::HOLIDAY_FEED.into(),
            headers: Vec::new(),
            body: None,
            basic: None,
        })?;
        if response.status != 200 {
            return Err(format!("The holiday calendar answered {}.", response.status));
        }
        Ok(response.body)
    }
}

#[cfg(windows)]
pub use imp::{dav_request, forget_login, holiday_feed, read_login, save_login};

#[cfg(not(windows))]
mod fallback {
    use super::DavResponse;
    pub fn save_login(_identifier: &str, _apple_id: &str, _password: &str) -> Result<(), String> {
        Err("iCloud sync is only supported on Windows.".into())
    }
    pub fn read_login(_identifier: &str) -> Option<(String, String)> {
        None
    }
    pub fn forget_login(_identifier: &str) {}
    pub fn dav_request(
        _identifier: &str,
        _method: String,
        _url: String,
        _headers: Vec<(String, String)>,
        _body: Option<(String, String)>,
    ) -> Result<DavResponse, String> {
        Err("iCloud sync is only supported on Windows.".into())
    }
    pub fn holiday_feed() -> Result<String, String> {
        Err("Only supported on Windows.".into())
    }
}

#[cfg(not(windows))]
pub use fallback::{dav_request, forget_login, holiday_feed, read_login, save_login};

#[cfg(test)]
mod tests {
    use super::is_icloud_url;

    #[test]
    fn only_icloud_hosts_get_the_password() {
        assert!(is_icloud_url("https://caldav.icloud.com/"));
        assert!(is_icloud_url("https://p52-caldav.icloud.com:443/123/calendars/"));
        assert!(!is_icloud_url("http://caldav.icloud.com/"));
        assert!(!is_icloud_url("https://icloud.com.evil.example/"));
        assert!(!is_icloud_url("https://evilicloud.com/"));
        assert!(!is_icloud_url("https://caldav.icloud.com@evil.example/"));
    }
}

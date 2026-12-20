//! Reading the bridge when its page and API ask for a password (bridge firmware 6.0, openfirenet/open-firenet#183).
//!
//! The bridge uses HTTP Digest authentication (user "admin", MD5, qop=auth): the password itself never crosses the
//! network. The password the user typed for a bridge (for an update, a recording...) is kept in memory for this run,
//! by address, and answers the bridge's challenge when it sends a 401. It is never written to disk or to the journal.

use md5::{Digest, Md5};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// User name of the bridge's password.
pub const USER: &str = "admin";

fn passwords() -> &'static Mutex<HashMap<String, String>> {
    static P: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Keeps the password of the bridge at `ip` for this run; an empty one forgets it.
pub fn remember(ip: &str, password: &str) {
    let mut map = passwords().lock().unwrap();
    if password.is_empty() {
        map.remove(ip.trim());
    } else {
        map.insert(ip.trim().to_string(), password.to_string());
    }
}

fn known(ip: &str) -> Option<String> {
    passwords().lock().unwrap().get(ip.trim()).cloned()
}

/// Why a reading failed.
#[derive(Debug)]
pub enum HttpError {
    /// The bridge asks for a password and none is known for it.
    PasswordNeeded,
    /// The bridge refused the known password.
    PasswordWrong,
    /// Too many wrong passwords: the bridge refuses this computer for a while.
    TooManyAttempts,
    /// No answer, or another error.
    Other(String),
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::PasswordNeeded => write!(f, "the bridge asks for a password"),
            HttpError::PasswordWrong => write!(f, "the bridge refused the password"),
            HttpError::TooManyAttempts => write!(f, "too many wrong passwords, the bridge refuses this computer for a while"),
            HttpError::Other(e) => write!(f, "{}", e),
        }
    }
}

impl std::error::Error for HttpError {}

fn md5_hex(text: &str) -> String {
    hex::encode(Md5::digest(text.as_bytes()))
}

/// The value of `name` in a `WWW-Authenticate: Digest ...` header.
pub fn challenge_param(header: &str, name: &str) -> Option<String> {
    let rest = header.trim().strip_prefix("Digest")?;
    let bytes = rest.as_bytes();
    let mut i = 0;
    while i < rest.len() {
        while i < rest.len() && matches!(bytes[i], b' ' | b',' | b'\t') {
            i += 1;
        }
        let eq = rest[i..].find('=')? + i;
        let key = rest[i..eq].trim().to_ascii_lowercase();
        let mut v = eq + 1;
        while v < rest.len() && bytes[v] == b' ' {
            v += 1;
        }
        let value;
        if v < rest.len() && bytes[v] == b'"' {
            let mut out = String::new();
            let mut j = v + 1;
            while j < rest.len() && bytes[j] != b'"' {
                if bytes[j] == b'\\' && j + 1 < rest.len() {
                    j += 1;
                }
                let c = rest[j..].chars().next()?;
                out.push(c);
                j += c.len_utf8();
            }
            value = out;
            i = j + 1;
        } else {
            let end = rest[v..].find(',').map(|e| e + v).unwrap_or(rest.len());
            value = rest[v..end].trim().to_string();
            i = end;
        }
        if key == name {
            return Some(value);
        }
    }
    None
}

/// The `Authorization` header that answers a Digest `challenge` for `method uri`.
pub fn authorization(challenge: &str, method: &str, uri: &str, password: &str, cnonce: &str) -> Option<String> {
    let realm = challenge_param(challenge, "realm")?;
    let nonce = challenge_param(challenge, "nonce")?;
    let opaque = challenge_param(challenge, "opaque");
    let nc = "00000001";
    let ha1 = md5_hex(&format!("{}:{}:{}", USER, realm, password));
    let ha2 = md5_hex(&format!("{}:{}", method, uri));
    let response = md5_hex(&format!("{}:{}:{}:{}:auth:{}", ha1, nonce, nc, cnonce, ha2));
    let mut h = format!(
        "Digest username=\"{}\", realm=\"{}\", nonce=\"{}\", uri=\"{}\", algorithm=MD5, qop=auth, nc={}, cnonce=\"{}\", response=\"{}\"",
        USER, realm, nonce, uri, nc, cnonce, response
    );
    if let Some(o) = opaque {
        h.push_str(&format!(", opaque=\"{}\"", o));
    }
    Some(h)
}

fn new_cnonce() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    md5_hex(&format!("{}:{}", t, std::process::id()))[..16].to_string()
}

/// GET `path` on the bridge at `ip`, answering its password challenge when it sends one.
pub fn get(ip: &str, path: &str, timeout: Duration) -> Result<ureq::Response, HttpError> {
    let url = format!("http://{}{}", ip.trim(), path);
    match ureq::get(&url).timeout(timeout).call() {
        Ok(r) => Ok(r),
        Err(ureq::Error::Status(401, resp)) => {
            let password = known(ip).ok_or(HttpError::PasswordNeeded)?;
            let challenge = resp.header("WWW-Authenticate").unwrap_or("").to_string();
            let auth = authorization(&challenge, "GET", path, &password, &new_cnonce())
                .ok_or_else(|| HttpError::Other("unexpected password challenge".into()))?;
            match ureq::get(&url).timeout(timeout).set("Authorization", &auth).call() {
                Ok(r) => Ok(r),
                Err(ureq::Error::Status(401, _)) => Err(HttpError::PasswordWrong),
                Err(ureq::Error::Status(429, _)) => Err(HttpError::TooManyAttempts),
                Err(e) => Err(HttpError::Other(e.to_string())),
            }
        }
        Err(ureq::Error::Status(429, _)) => Err(HttpError::TooManyAttempts),
        Err(e) => Err(HttpError::Other(e.to_string())),
    }
}

/// GET `path` as JSON.
pub fn get_json(ip: &str, path: &str, timeout: Duration) -> Result<serde_json::Value, HttpError> {
    let resp = get(ip, path, timeout)?;
    // A bridge up to firmware 4.1.0 can put a byte that is not valid UTF-8 in its state: read it leniently.
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut resp.into_reader(), &mut bytes).map_err(|e| HttpError::Other(e.to_string()))?;
    serde_json::from_str(&String::from_utf8_lossy(&bytes)).map_err(|e| HttpError::Other(e.to_string()))
}

/// Whether the bridge at `ip` asks for a password, from `/api/version` (which never asks for one). `None` when it
/// does not answer; `Some(false)` for a firmware older than 6.0 (no `auth` field).
pub fn bridge_asks_password(ip: &str) -> Option<bool> {
    let url = format!("http://{}/api/version", ip.trim());
    let v: serde_json::Value = ureq::get(&url).timeout(Duration::from_millis(1500)).call().ok()?.into_json().ok()?;
    Some(v.get("auth").and_then(|a| a.as_bool()).unwrap_or(false))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHALLENGE: &str = "Digest realm=\"Open Firenet\", qop=\"auth\", algorithm=MD5, nonce=\"0000012c84370e0866382746104dd4306cf3bbe3\", opaque=\"abc\", stale=true";

    #[test]
    fn reads_the_challenge() {
        assert_eq!(challenge_param(CHALLENGE, "realm").as_deref(), Some("Open Firenet"));
        assert_eq!(challenge_param(CHALLENGE, "nonce").as_deref(), Some("0000012c84370e0866382746104dd4306cf3bbe3"));
        assert_eq!(challenge_param(CHALLENGE, "algorithm").as_deref(), Some("MD5"));
        assert_eq!(challenge_param(CHALLENGE, "stale").as_deref(), Some("true"));
        assert_eq!(challenge_param(CHALLENGE, "missing"), None);
        assert_eq!(challenge_param("Basic realm=\"x\"", "realm"), None);
        assert_eq!(challenge_param("Digest realm=\"a \\\"b\\\"\"", "realm").as_deref(), Some("a \"b\""));
    }

    #[test]
    fn answers_the_challenge() {
        // Expected response computed with Python's hashlib, as the bridge checks it (firenet_web_auth.h).
        let h = authorization(CHALLENGE, "GET", "/api/state", "pässwörd", "0a4f113b").unwrap();
        assert!(h.contains("response=\"98083f131d8c0edcc44228e075f1823a\""), "{}", h);
        assert!(h.contains("username=\"admin\"") && h.contains("uri=\"/api/state\"") && h.contains("opaque=\"abc\""));
        assert!(h.contains("qop=auth") && h.contains("nc=00000001") && h.contains("cnonce=\"0a4f113b\""));
        assert!(authorization("Digest qop=\"auth\"", "GET", "/", "x", "y").is_none());
    }

    #[test]
    fn remembers_by_address() {
        remember(" 10.0.0.9 ", "secret");
        assert_eq!(known("10.0.0.9").as_deref(), Some("secret"));
        remember("10.0.0.9", "");
        assert_eq!(known("10.0.0.9"), None);
    }
}

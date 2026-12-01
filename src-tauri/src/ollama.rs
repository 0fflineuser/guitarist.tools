use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

pub const DEFAULT_OLLAMA_BASE_URL: &str = "http://127.0.0.1:11434";
pub const RECOMMENDED_OLLAMA_MODEL: &str = "qwen3:4b";

const STATUS_TIMEOUT: Duration = Duration::from_secs(3);
const CHAT_TIMEOUT: Duration = Duration::from_secs(45);
const STARTUP_WAIT_SECS: u64 = 6;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub installed: bool,
    pub running: bool,
    pub base_url: String,
    pub models: Vec<String>,
    pub recommended_model: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedEndpoint {
    host: String,
    port: u16,
    base_path: String,
}

fn parse_endpoint(raw_url: &str) -> Result<ParsedEndpoint, String> {
    let trimmed = raw_url.trim().trim_end_matches('/');
    let without_scheme = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "Only local http:// Ollama URLs are supported.".to_string())?;
    let (authority, path_part) = match without_scheme.find('/') {
        Some(idx) => (&without_scheme[..idx], &without_scheme[idx..]),
        None => (without_scheme, ""),
    };
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) => {
            let parsed_port = p
                .parse::<u16>()
                .map_err(|_| format!("Invalid port in Ollama URL: '{p}'"))?;
            (h.to_string(), parsed_port)
        }
        None => (authority.to_string(), 11434),
    };
    if host.is_empty() {
        return Err("Ollama host cannot be empty.".to_string());
    }
    Ok(ParsedEndpoint {
        host,
        port,
        base_path: path_part.to_string(),
    })
}

fn resolve_socket_addr(host: &str, port: u16) -> Result<SocketAddr, String> {
    let target = format!("{host}:{port}");
    target
        .to_socket_addrs()
        .map_err(|e| format!("Could not resolve Ollama address {target}: {e}"))?
        .next()
        .ok_or_else(|| format!("No socket address found for {target}"))
}

fn decode_chunked_body(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut idx = 0usize;
    while idx < raw.len() {
        let Some(rel_end) = raw[idx..].windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let size_line = String::from_utf8_lossy(&raw[idx..idx + rel_end]);
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let Ok(chunk_len) = usize::from_str_radix(hex_part, 16) else {
            break;
        };
        idx += rel_end + 2;
        if chunk_len == 0 {
            break;
        }
        let end = (idx + chunk_len).min(raw.len());
        out.extend_from_slice(&raw[idx..end]);
        idx = (end + 2).min(raw.len());
    }
    out
}

fn parse_http_response(raw: &[u8]) -> Result<(u16, String), String> {
    let header_end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "Malformed HTTP response from Ollama.".to_string())?;
    let header_text = String::from_utf8_lossy(&raw[..header_end]);
    let mut lines = header_text.lines();
    let status_line = lines
        .next()
        .ok_or_else(|| "Empty HTTP status line from Ollama.".to_string())?;
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Invalid HTTP status line from Ollama: {status_line}"))?;

    let is_chunked = lines.any(|line| {
        let lower = line.to_ascii_lowercase();
        lower.starts_with("transfer-encoding:") && lower.contains("chunked")
    });

    let body_slice = &raw[header_end + 4..];
    let body_bytes = if is_chunked {
        decode_chunked_body(body_slice)
    } else {
        body_slice.to_vec()
    };
    Ok((status_code, String::from_utf8_lossy(&body_bytes).to_string()))
}

fn http_request_json(
    base_url: &str,
    method: &str,
    path: &str,
    body: Option<&str>,
    timeout: Duration,
) -> Result<(u16, String), String> {
    let ep = parse_endpoint(base_url)?;
    let addr = resolve_socket_addr(&ep.host, ep.port)?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3))
        .map_err(|e| format!("Could not connect to Ollama at {base_url}: {e}"))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let full_path = format!("{}{}", ep.base_path, path);
    let body_bytes = body.unwrap_or("").as_bytes();
    let mut req = format!(
        "{method} {full_path} HTTP/1.1\r\nHost: {}:{}\r\nAccept: application/json\r\nConnection: close\r\n",
        ep.host, ep.port
    );
    if body.is_some() {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", body_bytes.len()));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .and_then(|_| stream.write_all(body_bytes))
        .map_err(|e| format!("Failed sending request to Ollama: {e}"))?;

    let mut response_bytes = Vec::new();
    stream
        .read_to_end(&mut response_bytes)
        .map_err(|e| format!("Failed reading response from Ollama: {e}"))?;
    parse_http_response(&response_bytes)
}

fn apply_no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

fn augmented_path_env() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    #[cfg(target_os = "macos")]
    {
        let extras = ["/opt/homebrew/bin", "/usr/local/bin"];
        let mut parts: Vec<String> = if base.is_empty() {
            Vec::new()
        } else {
            vec![base]
        };
        for extra in extras {
            if !parts.iter().any(|p| p.split(':').any(|seg| seg == extra)) {
                parts.push(extra.to_string());
            }
        }
        parts.join(":")
    }
    #[cfg(target_os = "windows")]
    {
        let mut parts: Vec<String> = if base.is_empty() {
            Vec::new()
        } else {
            vec![base]
        };
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            let ollama_dir = format!(r"{local_app}\Programs\Ollama");
            if !parts
                .iter()
                .any(|p| p.split(';').any(|seg| seg.eq_ignore_ascii_case(&ollama_dir)))
            {
                parts.push(ollama_dir);
            }
        }
        parts.join(";")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut parts: Vec<String> = if base.is_empty() {
            Vec::new()
        } else {
            vec![base]
        };
        let mut extras = vec!["/usr/local/bin".to_string()];
        if let Ok(home) = std::env::var("HOME") {
            extras.push(format!("{home}/.local/bin"));
        }
        for extra in extras {
            if !parts.iter().any(|p| p.split(':').any(|seg| seg == extra)) {
                parts.push(extra);
            }
        }
        parts.join(":")
    }
}

fn find_ollama_binary() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        for candidate in [
            "/opt/homebrew/bin/ollama",
            "/usr/local/bin/ollama",
            "/Applications/Ollama.app/Contents/Resources/ollama",
        ] {
            let p = PathBuf::from(candidate);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        for env_key in ["LOCALAPPDATA", "ProgramFiles"] {
            if let Ok(base) = std::env::var(env_key) {
                let p1 = PathBuf::from(&base)
                    .join("Programs")
                    .join("Ollama")
                    .join("ollama.exe");
                if p1.is_file() {
                    return Some(p1);
                }
                let p2 = PathBuf::from(&base).join("Ollama").join("ollama.exe");
                if p2.is_file() {
                    return Some(p2);
                }
            }
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let mut linux_candidates = vec![
            PathBuf::from("/usr/local/bin/ollama"),
            PathBuf::from("/usr/bin/ollama"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            linux_candidates.push(PathBuf::from(home).join(".local/bin/ollama"));
        }
        for p in linux_candidates {
            if p.is_file() {
                return Some(p);
            }
        }
    }

    let path_env = augmented_path_env();
    let mut cmd = Command::new("ollama");
    cmd.arg("--version")
        .env("PATH", &path_env)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut cmd);
    if cmd.status().map(|s| s.success()).unwrap_or(false) {
        Some(PathBuf::from("ollama"))
    } else {
        None
    }
}

fn normalize_base_url(raw: Option<String>) -> String {
    raw.map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_OLLAMA_BASE_URL.to_string())
}

/// Inspects local Ollama installation, daemon readiness, and installed model list.
pub fn inspect_ollama_status(raw_base_url: Option<String>) -> OllamaStatus {
    let base_url = normalize_base_url(raw_base_url);
    let installed = find_ollama_binary().is_some();

    match http_request_json(&base_url, "GET", "/api/tags", None, STATUS_TIMEOUT) {
        Ok((200..=299, body)) => {
            let parsed = serde_json::from_str::<Value>(&body).unwrap_or(Value::Null);
            let models: Vec<String> = parsed
                .get("models")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|m| m.get("name").and_then(Value::as_str).map(str::to_string))
                        .collect()
                })
                .unwrap_or_default();

            OllamaStatus {
                installed: true,
                running: true,
                base_url,
                models,
                recommended_model: RECOMMENDED_OLLAMA_MODEL.to_string(),
                error: None,
            }
        }
        Ok((code, body)) => OllamaStatus {
            installed,
            running: false,
            base_url,
            models: Vec::new(),
            recommended_model: RECOMMENDED_OLLAMA_MODEL.to_string(),
            error: Some(format!("Ollama returned HTTP {code}: {}", body.trim())),
        },
        Err(_) => OllamaStatus {
            installed,
            running: false,
            base_url,
            models: Vec::new(),
            recommended_model: RECOMMENDED_OLLAMA_MODEL.to_string(),
            error: if installed {
                Some("Ollama is installed but not running. Click Start Ollama.".to_string())
            } else {
                Some(
                    "Ollama is not installed yet. Install it from https://ollama.com to enable offline routine building."
                        .to_string(),
                )
            },
        },
    }
}

/// Starts `ollama serve` in the background if installed and waits briefly for localhost readiness.
pub fn start_ollama_daemon(raw_base_url: Option<String>) -> Result<OllamaStatus, String> {
    let current = inspect_ollama_status(raw_base_url.clone());
    if current.running {
        return Ok(current);
    }

    let bin = find_ollama_binary().ok_or_else(|| {
        "Ollama is not installed on this machine. Install it from https://ollama.com first."
            .to_string()
    })?;

    let mut serve_cmd = Command::new(bin);
    serve_cmd
        .arg("serve")
        .env("PATH", augmented_path_env())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    apply_no_window(&mut serve_cmd);
    serve_cmd
        .spawn()
        .map_err(|e| format!("Failed to start Ollama daemon: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(STARTUP_WAIT_SECS);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(250));
        let next = inspect_ollama_status(raw_base_url.clone());
        if next.running {
            return Ok(next);
        }
    }

    Err("Ollama started but did not respond in time. Try starting Ollama manually.".to_string())
}

/// Pulls a local Ollama model (e.g., `qwen3:4b`) via CLI and returns updated Ollama status.
pub fn pull_ollama_model(
    model: &str,
    raw_base_url: Option<String>,
) -> Result<OllamaStatus, String> {
    let clean_model = model.trim();
    if clean_model.is_empty()
        || !clean_model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '-' | '_' | '/'))
    {
        return Err(format!("Invalid Ollama model name: '{clean_model}'"));
    }

    // Ensure daemon is running before pulling
    let _ = start_ollama_daemon(raw_base_url.clone())?;

    let bin = find_ollama_binary()
        .ok_or_else(|| "Ollama CLI was not found on this machine.".to_string())?;
    let mut pull_cmd = Command::new(bin);
    pull_cmd
        .args(["pull", clean_model])
        .env("PATH", augmented_path_env());
    apply_no_window(&mut pull_cmd);
    let output = pull_cmd
        .output()
        .map_err(|e| format!("Failed to execute ollama pull {clean_model}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = if !stderr.trim().is_empty() {
            stderr.trim()
        } else {
            stdout.trim()
        };
        return Err(format!("ollama pull {clean_model} failed: {detail}"));
    }

    Ok(inspect_ollama_status(raw_base_url))
}

/// Strips optional `<think>...</think>` blocks emitted by reasoning models before JSON output.
pub fn strip_reasoning_tags(raw: &str) -> String {
    let mut text = raw.to_string();
    while let Some(start) = text.find("<think>") {
        if let Some(rel_end) = text[start..].find("</think>") {
            let end = start + rel_end + "</think>".len();
            text.replace_range(start..end, "");
        } else {
            text.truncate(start);
            break;
        }
    }
    text.trim().to_string()
}

/// Calls Ollama's `/api/chat` endpoint with native JSON Schema enforcement (`format`) and returns raw JSON text.
pub fn chat_structured_json(
    raw_base_url: Option<String>,
    model: &str,
    system_prompt: &str,
    user_prompt: &str,
    format_schema: Value,
) -> Result<String, String> {
    let base_url = normalize_base_url(raw_base_url);
    let clean_model = model.trim();
    if clean_model.is_empty() {
        return Err("No Ollama model selected.".to_string());
    }

    let payload = json!({
        "model": clean_model,
        "stream": false,
        "think": false,
        "format": format_schema,
        "options": {
            "temperature": 0.1,
            "num_predict": 1536
        },
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });

    let body_str =
        serde_json::to_string(&payload).map_err(|e| format!("Failed to encode Ollama request: {e}"))?;

    let (status, resp_body) =
        http_request_json(&base_url, "POST", "/api/chat", Some(&body_str), CHAT_TIMEOUT)?;

    if !(200..=299).contains(&status) {
        let parsed_err = serde_json::from_str::<Value>(&resp_body)
            .ok()
            .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_string));
        let detail = parsed_err.unwrap_or_else(|| resp_body.trim().to_string());
        return Err(format!("Ollama ({clean_model}) HTTP {status}: {detail}"));
    }

    let parsed = serde_json::from_str::<Value>(&resp_body)
        .map_err(|e| format!("Invalid JSON from Ollama: {e}"))?;
    let content = parsed
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .ok_or_else(|| "Ollama returned an empty message.".to_string())?;

    Ok(strip_reasoning_tags(content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_local_ollama_endpoints() {
        let ep = parse_endpoint("http://127.0.0.1:11434/").unwrap();
        assert_eq!(ep.host, "127.0.0.1");
        assert_eq!(ep.port, 11434);
        assert_eq!(ep.base_path, "");

        let custom = parse_endpoint("http://localhost:11435/proxy").unwrap();
        assert_eq!(custom.host, "localhost");
        assert_eq!(custom.port, 11435);
        assert_eq!(custom.base_path, "/proxy");

        assert!(parse_endpoint("https://example.com").is_err());
    }

    #[test]
    fn decodes_chunked_and_content_length_http_responses() {
        let plain = b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\n\r\n{\"ok\":true}";
        let (code, body) = parse_http_response(plain).unwrap();
        assert_eq!(code, 200);
        assert_eq!(body, "{\"ok\":true}");

        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
        let (code2, body2) = parse_http_response(chunked).unwrap();
        assert_eq!(code2, 200);
        assert_eq!(body2, "hello world");
    }

    #[test]
    fn strips_think_tags_before_json() {
        let raw = "<think>planning...</think>\n{\"name\":\"Metal\",\"exercises\":[]}";
        assert_eq!(
            strip_reasoning_tags(raw),
            "{\"name\":\"Metal\",\"exercises\":[]}"
        );
    }
}

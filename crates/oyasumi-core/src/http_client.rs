//! Native HTTP proxy backed by `reqwest` so TSX integrations (VRChat REST API, Pulsoid, Steam)
//! can send custom `User-Agent` and `Cookie` headers without browser Fetch restrictions.

use std::sync::LazyLock;
use std::time::Duration;

use reqwest::Method;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Deserializer, Serialize};

const DEFAULT_TIMEOUT: Duration = Duration::from_secs(30);

static HTTP_CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    crate::install_tls_provider();
    reqwest::Client::builder()
        .timeout(DEFAULT_TIMEOUT)
        .build()
        .expect("reqwest HTTP client builds with default TLS provider")
});

/// Accepts headers either as an array of `[name, value]` pairs (allowing duplicates)
/// or as a JSON object `{ "Name": "Value" }`.
fn deserialize_headers<'de, D>(deserializer: D) -> Result<Vec<(String, String)>, D::Error>
where
    D: Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum RawHeaders {
        Pairs(Vec<(String, String)>),
        Map(std::collections::BTreeMap<String, String>),
    }

    match Option::<RawHeaders>::deserialize(deserializer)? {
        None => Ok(Vec::new()),
        Some(RawHeaders::Pairs(pairs)) => Ok(pairs),
        Some(RawHeaders::Map(map)) => Ok(map.into_iter().collect()),
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    pub method: String,
    pub url: String,
    #[serde(default, deserialize_with = "deserialize_headers")]
    pub headers: Vec<(String, String)>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    pub status: u16,
    /// Preserved as `(name, value)` pairs so multiple `set-cookie` headers are never overwritten.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

pub async fn http_request(request: HttpRequest) -> Result<HttpResponse, String> {
    let method = Method::from_bytes(request.method.trim().to_ascii_uppercase().as_bytes())
        .map_err(|e| format!("invalid HTTP method '{}': {e}", request.method))?;

    let mut header_map = HeaderMap::new();
    for (name, value) in &request.headers {
        // Match upstream `vrchat-api.ts` behavior: empty `Origin` requests omitting the header.
        if name.eq_ignore_ascii_case("origin") && value.is_empty() {
            continue;
        }
        let header_name = HeaderName::from_bytes(name.as_bytes())
            .map_err(|e| format!("invalid header name '{name}': {e}"))?;
        let header_value = HeaderValue::from_str(value)
            .map_err(|e| format!("invalid header value for '{name}': {e}"))?;
        header_map.append(header_name, header_value);
    }

    let mut builder = HTTP_CLIENT.request(method, &request.url).headers(header_map);
    if let Some(timeout_ms) = request.timeout_ms {
        builder = builder.timeout(Duration::from_millis(timeout_ms));
    }
    if let Some(body) = request.body {
        builder = builder.body(body);
    }

    let response = builder
        .send()
        .await
        .map_err(|e| format!("HTTP request failed: {e}"))?;

    let status = response.status().as_u16();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_string(),
                String::from_utf8_lossy(value.as_bytes()).into_owned(),
            )
        })
        .collect();
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("failed to read HTTP response body: {e}"))?;
    let body = String::from_utf8_lossy(&bytes).into_owned();

    Ok(HttpResponse {
        status,
        headers,
        body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn forwards_custom_user_agent_cookie_body_and_preserves_multi_set_cookie() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let n = socket.read(&mut buf).await.unwrap();
            let raw_req = String::from_utf8_lossy(&buf[..n]).into_owned();

            let response = concat!(
                "HTTP/1.1 201 Created\r\n",
                "Content-Type: application/json\r\n",
                "Set-Cookie: auth=auth_val; Path=/\r\n",
                "Set-Cookie: twoFactorAuth=2fa_val; Path=/\r\n",
                "Content-Length: 11\r\n",
                "Connection: close\r\n",
                "\r\n",
                r#"{"ok":true}"#,
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            raw_req
        });

        let req: HttpRequest = serde_json::from_value(serde_json::json!({
            "method": "post",
            "url": format!("http://{addr}/api/1/auth/user"),
            "headers": {
                "User-Agent": "OyasumiVR/26.12.0 (test)",
                "Cookie": "auth=existing; twoFactorAuth=prev",
                "Origin": "",
                "Content-Type": "application/json"
            },
            "body": r#"{"ping":1}"#,
            "timeoutMs": 5000
        }))
        .unwrap();

        let res = http_request(req).await.unwrap();
        let raw_req = server.await.unwrap();
        let raw_lower = raw_req.to_ascii_lowercase();

        assert!(raw_req.starts_with("POST /api/1/auth/user HTTP/1.1"));
        assert!(raw_req.contains("OyasumiVR/26.12.0 (test)"));
        assert!(raw_req.contains("auth=existing; twoFactorAuth=prev"));
        assert!(!raw_lower.contains("\r\norigin:"));
        assert!(raw_req.ends_with(r#"{"ping":1}"#));

        assert_eq!(res.status, 201);
        assert_eq!(res.body, r#"{"ok":true}"#);
        let cookies: Vec<&str> = res
            .headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case("set-cookie"))
            .map(|(_, v)| v.as_str())
            .collect();
        assert_eq!(
            cookies,
            vec![
                "auth=auth_val; Path=/",
                "twoFactorAuth=2fa_val; Path=/",
            ]
        );
    }

    #[tokio::test]
    async fn rejects_invalid_method_and_header_names() {
        let bad_method = HttpRequest {
            method: "BAD METHOD".to_string(),
            url: "http://127.0.0.1:1".to_string(),
            headers: vec![],
            body: None,
            timeout_ms: None,
        };
        assert!(http_request(bad_method).await.is_err());

        let bad_header = HttpRequest {
            method: "GET".to_string(),
            url: "http://127.0.0.1:1".to_string(),
            headers: vec![("Bad Header".to_string(), "value".to_string())],
            body: None,
            timeout_ms: None,
        };
        assert!(http_request(bad_header).await.is_err());
    }
}

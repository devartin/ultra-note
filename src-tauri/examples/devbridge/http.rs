//! Just enough HTTP/1.1 for one local browser: keep-alive, `Content-Length` bodies, no chunked uploads.

use std::io;

use tauri::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Largest request head.
const MAX_HEAD: u64 = 64 * 1024;
/// Largest request body (`asset_import_bytes` itself refuses more than 64 MiB).
const MAX_BODY: usize = 72 * 1024 * 1024;

/// A parsed request.
pub struct Request {
    /// Method.
    pub method: Method,
    /// Path without the query, still percent-encoded.
    pub path: String,
    /// Decoded query pairs.
    pub query: Vec<(String, String)>,
    /// Headers.
    pub headers: HeaderMap,
    /// Body.
    pub body: Vec<u8>,
}

impl Request {
    /// The first query value called `name`.
    pub fn query(&self, name: &str) -> Option<&str> {
        self.query
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    /// A header as text.
    pub fn header(&self, name: impl header::AsHeaderName) -> Option<&str> {
        self.headers.get(name).and_then(|v| v.to_str().ok())
    }
}

fn bad(what: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, what.to_owned())
}

/// Reads the next request; `None` when the client closed the connection between requests.
pub async fn read_request<R, W>(r: &mut R, w: &mut W) -> io::Result<Option<Request>>
where
    R: AsyncBufRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut head = r.take(MAX_HEAD);
    let mut line = String::new();
    if head.read_line(&mut line).await? == 0 {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let method = parts
        .next()
        .and_then(|m| Method::from_bytes(m.as_bytes()).ok())
        .ok_or_else(|| bad("method"))?;
    let target = parts.next().ok_or_else(|| bad("target"))?;
    let url = url::Url::parse("http://127.0.0.1/")
        .and_then(|base| base.join(target))
        .map_err(|_| bad("target"))?;
    let mut headers = HeaderMap::new();
    loop {
        let mut line = String::new();
        if head.read_line(&mut line).await? == 0 {
            return Err(bad("head too long or cut off"));
        }
        let line = line.trim_end();
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':').ok_or_else(|| bad("header"))?;
        headers.append(
            HeaderName::from_bytes(name.trim().as_bytes()).map_err(|_| bad("header name"))?,
            HeaderValue::from_str(value.trim()).map_err(|_| bad("header value"))?,
        );
    }
    if headers.contains_key(header::TRANSFER_ENCODING) {
        return Err(bad("chunked bodies are not supported"));
    }
    let len = match headers.get(header::CONTENT_LENGTH) {
        Some(v) => v
            .to_str()
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .ok_or_else(|| bad("content-length"))?,
        None => 0,
    };
    if len > MAX_BODY {
        return Err(bad("body too large"));
    }
    if headers.get(header::EXPECT).is_some() {
        w.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").await?;
    }
    let mut body = vec![0; len];
    r.read_exact(&mut body).await?;
    Ok(Some(Request {
        method,
        path: url.path().to_owned(),
        query: url.query_pairs().into_owned().collect(),
        headers,
        body,
    }))
}

/// Writes a response head. `len: None` leaves the body open-ended (an event stream) and closes the connection after.
pub async fn write_head<W: AsyncWrite + Unpin>(
    w: &mut W,
    status: StatusCode,
    headers: &HeaderMap,
    len: Option<usize>,
) -> io::Result<()> {
    let mut out = format!("HTTP/1.1 {status}\r\n").into_bytes();
    for (k, v) in headers {
        out.extend_from_slice(k.as_str().as_bytes());
        out.extend_from_slice(b": ");
        out.extend_from_slice(v.as_bytes());
        out.extend_from_slice(b"\r\n");
    }
    let end = match len {
        Some(n) => format!("content-length: {n}\r\n\r\n"),
        None => "connection: close\r\n\r\n".to_owned(),
    };
    out.extend_from_slice(end.as_bytes());
    w.write_all(&out).await
}

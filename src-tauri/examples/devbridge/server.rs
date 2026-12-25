//! The HTTP side: who may call, and what each path does.
//!
//! | Path | Does |
//! |---|---|
//! | `POST /invoke` `{ cmd, req }` | runs one command: `{ "ok": … }` or `{ "err": { code, message, … } }` |
//! | `POST /invoke/<cmd>` raw bytes, `x-emp-*` headers | the raw-body command (`asset_import_bytes`) |
//! | `GET /stream?token=` | server-sent events: backend events and channel messages, for every page |
//! | `POST /listen` `{ event }` | starts forwarding one backend event |
//! | `GET /asset/<token>/<id>` | the `emp-asset` protocol |
//! | `POST /test/dialog` `{ paths }` or `{ cancel: true }` | answers the next native file dialog |
//! | `POST /test/drop` `{ paths, x, y }` | drops files on the window |
//! | `GET /test/opened` | what would have opened in the browser, Finder or another app |
//!
//! All but the asset path (its token is in the path) want the token in `x-emp-bridge-token` or `?token=`.

use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use emp_lib::commands::app::{FilePickReq, FileSaveReq};
use emp_lib::error::{ApiError, ApiResult};
use emp_lib::events::{FILE_DROPPED, FileDropped, MAIN_WINDOW};
use emp_lib::grants::{self, GrantMode, GrantPurpose};
use emp_lib::state::AppState;
use emp_lib::validate;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::webview::InvokeRequest;
use tauri::{AppHandle, Listener, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};

use crate::http::{self, Request};

/// Fans messages out to every connected page.
#[derive(Default)]
pub struct Hub(Mutex<Vec<mpsc::UnboundedSender<Arc<str>>>>);

impl Hub {
    /// Sends one JSON message to every page.
    pub fn send(&self, message: String) {
        let message: Arc<str> = message.into();
        self.0.lock().retain(|c| c.send(message.clone()).is_ok());
    }

    /// One message of a `Channel` (progress of a job, live quotes).
    pub fn channel(&self, id: u32, index: usize, body: &InvokeResponseBody) {
        self.send(format!(
            r#"{{"t":"channel","id":{id},"index":{index},"message":{}}}"#,
            body_json(body)
        ));
    }

    fn connect(&self) -> mpsc::UnboundedReceiver<Arc<str>> {
        let (tx, rx) = mpsc::unbounded_channel();
        self.0.lock().push(tx);
        rx
    }
}

fn body_json(body: &InvokeResponseBody) -> std::borrow::Cow<'_, str> {
    match body {
        InvokeResponseBody::Json(s) => s.into(),
        InvokeResponseBody::Raw(b) => json!(b).to_string().into(),
    }
}

/// The answer a test queued for the next native dialog.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DialogAnswer {
    #[serde(default)]
    paths: Vec<PathBuf>,
    #[serde(default)]
    cancel: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Drop {
    paths: Vec<PathBuf>,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Listen {
    event: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Invoke {
    cmd: String,
    #[serde(default)]
    req: Value,
}

/// The running bridge.
pub struct Bridge {
    /// The app.
    pub app: AppHandle,
    /// Event stream fan-out.
    pub hub: Arc<Hub>,
    /// The per-run token.
    pub token: String,
    /// Random per process: a page reloads when it changes (the app restarted under it).
    pub instance: String,
    /// Our port.
    pub port: u16,
    /// Front-end ports allowed to call.
    pub origin_ports: Vec<u16>,
    dialogs: Mutex<VecDeque<DialogAnswer>>,
    opened: Mutex<Vec<Value>>,
    listening: Mutex<HashSet<String>>,
}

/// An answer: status, headers, body.
struct Answer(StatusCode, HeaderMap, Vec<u8>);

impl Answer {
    fn json(body: impl Into<Vec<u8>>) -> Self {
        let mut h = HeaderMap::new();
        h.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        Self(StatusCode::OK, h, body.into())
    }

    fn refuse(status: StatusCode, why: &str) -> Self {
        let mut a = Self::json(json!({ "refused": why }).to_string());
        a.0 = status;
        a
    }

    fn result(r: Result<String, Value>) -> Self {
        Self::json(match r {
            Ok(ok) => format!(r#"{{"ok":{ok}}}"#),
            Err(err) => format!(r#"{{"err":{err}}}"#),
        })
    }
}

fn unsupported(why: &str) -> Value {
    json!({ "code": "UNSUPPORTED", "message": why })
}

fn err_value(e: ApiError) -> Value {
    serde_json::to_value(e).unwrap_or_else(|_| json!({ "code": "INTERNAL", "message": "error" }))
}

fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

impl Bridge {
    /// A bridge for `app`.
    pub fn new(
        app: AppHandle,
        hub: Arc<Hub>,
        token: String,
        port: u16,
        origin_ports: Vec<u16>,
    ) -> Self {
        Self {
            app,
            hub,
            token,
            instance: uuid::Uuid::new_v4().simple().to_string(),
            port,
            origin_ports,
            dialogs: Mutex::default(),
            opened: Mutex::default(),
            listening: Mutex::default(),
        }
    }

    /// Accepts connections for ever.
    pub async fn serve(self: Arc<Self>, listener: tokio::net::TcpListener) {
        loop {
            match listener.accept().await {
                Ok((stream, _)) => {
                    let me = self.clone();
                    tokio::spawn(async move {
                        let _ = stream.set_nodelay(true);
                        if let Err(e) = me.connection(stream).await
                            && e.kind() == std::io::ErrorKind::InvalidData
                        {
                            eprintln!("devbridge: bad request: {e}");
                        }
                    });
                }
                Err(e) => {
                    eprintln!("devbridge: accept: {e}");
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            }
        }
    }

    async fn connection(&self, stream: TcpStream) -> std::io::Result<()> {
        let (r, mut w) = stream.into_split();
        let mut r = BufReader::new(r);
        while let Some(req) = http::read_request(&mut r, &mut w).await? {
            let cors = match self.admit(&req) {
                Ok(cors) => cors,
                Err((status, why)) => {
                    let Answer(status, headers, body) = Answer::refuse(status, why);
                    http::write_head(&mut w, status, &headers, Some(body.len())).await?;
                    w.write_all(&body).await?;
                    continue;
                }
            };
            if req.method == Method::GET && req.path == "/stream" {
                let mut h = cors;
                h.insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("text/event-stream"),
                );
                h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
                http::write_head(&mut w, StatusCode::OK, &h, None).await?;
                return self.stream(&mut r, &mut w).await;
            }
            let head = req.method == Method::HEAD;
            let Answer(status, mut headers, body) = self.route(req).await;
            headers.extend(cors);
            http::write_head(&mut w, status, &headers, Some(body.len())).await?;
            if !head {
                w.write_all(&body).await?;
            }
        }
        Ok(())
    }

    /// Who may call: a local `Host` (so a web page can not reach us through its own domain name), a front-end
    /// `Origin` when the browser sends one, and the token. Returns the CORS headers for the answer.
    fn admit(&self, req: &Request) -> Result<HeaderMap, (StatusCode, &'static str)> {
        let hosts = ["127.0.0.1", "localhost"];
        let host = req.header(header::HOST).unwrap_or_default();
        if !hosts.iter().any(|h| host == format!("{h}:{}", self.port)) {
            return Err((StatusCode::FORBIDDEN, "host"));
        }
        let mut cors = HeaderMap::new();
        if let Some(origin) = req.headers.get(header::ORIGIN) {
            let known = self.origin_ports.iter().any(|p| {
                hosts
                    .iter()
                    .any(|h| origin.as_bytes() == format!("http://{h}:{p}").as_bytes())
            });
            if !known {
                return Err((StatusCode::FORBIDDEN, "origin"));
            }
            cors.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin.clone());
            cors.insert(header::VARY, HeaderValue::from_static("origin"));
        }
        if req.method == Method::OPTIONS {
            // Preflight requests carry no token.
            return Ok(cors);
        }
        let given = match req.path.strip_prefix("/asset/") {
            Some(rest) => rest.split('/').next(),
            None => req
                .header("x-emp-bridge-token")
                .or_else(|| req.query("token")),
        };
        if given.is_some_and(|t| same(t, &self.token)) {
            Ok(cors)
        } else {
            Err((StatusCode::UNAUTHORIZED, "token"))
        }
    }

    async fn stream(
        &self,
        r: &mut (impl AsyncReadExt + Unpin),
        w: &mut (impl AsyncWriteExt + Unpin),
    ) -> std::io::Result<()> {
        let mut rx = self.hub.connect();
        let hello = json!({ "t": "hello", "instance": self.instance });
        w.write_all(format!("data: {hello}\n\n").as_bytes()).await?;
        let mut scratch = [0u8; 64];
        loop {
            tokio::select! {
                message = rx.recv() => {
                    let Some(message) = message else { return Ok(()) };
                    // JSON has line breaks only between tokens, where a space means the same.
                    let line = message.replace(['\n', '\r'], " ");
                    w.write_all(format!("data: {line}\n\n").as_bytes()).await?;
                }
                n = r.read(&mut scratch) => {
                    if n? == 0 {
                        return Ok(());
                    }
                }
                () = tokio::time::sleep(Duration::from_secs(20)) => w.write_all(b": alive\n\n").await?,
            }
        }
    }

    async fn route(&self, req: Request) -> Answer {
        if req.method == Method::OPTIONS {
            let mut h = HeaderMap::new();
            for (k, v) in [
                (
                    header::ACCESS_CONTROL_ALLOW_METHODS,
                    "GET, HEAD, POST, OPTIONS",
                ),
                (
                    header::ACCESS_CONTROL_ALLOW_HEADERS,
                    "content-type, range, x-emp-bridge-token, x-emp-workspace, x-emp-name, x-emp-mime",
                ),
                (header::ACCESS_CONTROL_MAX_AGE, "7200"),
            ] {
                h.insert(k, HeaderValue::from_static(v));
            }
            return Answer(StatusCode::NO_CONTENT, h, Vec::new());
        }
        let path = req.path.clone();
        if let Some(rest) = path.strip_prefix("/asset/") {
            let id = rest.split_once('/').map_or("", |(_, id)| id).to_owned();
            return self.asset(req, &id).await;
        }
        let parsed = |what: &str, e: serde_json::Error| {
            Answer::refuse(StatusCode::BAD_REQUEST, &format!("{what}: {e}"))
        };
        match (req.method.as_str(), path.as_str()) {
            ("POST", "/invoke") => match serde_json::from_slice::<Invoke>(&req.body) {
                Ok(i) => {
                    let body = InvokeBody::Json(json!({ "req": i.req }));
                    Answer::result(self.invoke(i.cmd, body, HeaderMap::new()).await)
                }
                Err(e) => parsed("invoke", e),
            },
            ("POST", p) if p.starts_with("/invoke/") => {
                let headers = req
                    .headers
                    .iter()
                    .filter(|(k, _)| k.as_str().starts_with("x-emp-"))
                    .filter(|(k, _)| k.as_str() != "x-emp-bridge-token")
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect::<HeaderMap>();
                let cmd = p["/invoke/".len()..].to_owned();
                Answer::result(self.invoke(cmd, InvokeBody::Raw(req.body), headers).await)
            }
            ("POST", "/listen") => match serde_json::from_slice::<Listen>(&req.body) {
                Ok(l) => {
                    self.listen(&l.event);
                    Answer::result(Ok("null".into()))
                }
                Err(e) => parsed("listen", e),
            },
            ("POST", "/test/dialog") => match serde_json::from_slice::<DialogAnswer>(&req.body) {
                Ok(d) => {
                    self.dialogs.lock().push_back(d);
                    Answer::result(Ok("null".into()))
                }
                Err(e) => parsed("dialog", e),
            },
            ("POST", "/test/drop") => match serde_json::from_slice::<Drop>(&req.body) {
                Ok(d) => Answer::result(
                    self.blocking(move |state| drop_files(state, d))
                        .await
                        .map(|()| "null".into()),
                ),
                Err(e) => parsed("drop", e),
            },
            ("GET", "/test/opened") => {
                Answer::result(Ok(Value::from(self.opened.lock().clone()).to_string()))
            }
            _ => Answer::refuse(StatusCode::NOT_FOUND, "no such path"),
        }
    }

    /// Forwards `event` to the stream from now on (as `listen` does in the app).
    fn listen(&self, event: &str) {
        let valid = !event.is_empty()
            && event
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-/:_".contains(&b));
        if !valid || !self.listening.lock().insert(event.to_owned()) {
            return;
        }
        let hub = self.hub.clone();
        let name = json!(event).to_string();
        self.app.listen_any(event, move |e| {
            hub.send(format!(
                r#"{{"t":"event","name":{name},"payload":{}}}"#,
                e.payload()
            ));
        });
    }

    async fn asset(&self, req: Request, id: &str) -> Answer {
        let mut b = tauri::http::Request::builder()
            .method(req.method.clone())
            .uri(format!("{}{id}", emp_lib::protocol::asset_url_base()));
        if let Some(range) = req.headers.get(header::RANGE) {
            b = b.header(header::RANGE, range);
        }
        let Ok(inner) = b.body(Vec::new()) else {
            return Answer::refuse(StatusCode::BAD_REQUEST, "asset");
        };
        let app = self.app.clone();
        let served = tokio::task::spawn_blocking(move || {
            let store = app.state::<AppState>().store_opt();
            emp_lib::protocol::serve(store.as_ref(), &inner)
        })
        .await;
        match served {
            Ok(r) => {
                let (parts, body) = r.into_parts();
                let mut headers = parts.headers;
                headers.insert(
                    HeaderName::from_static("cross-origin-resource-policy"),
                    HeaderValue::from_static("cross-origin"),
                );
                Answer(parts.status, headers, body)
            }
            Err(_) => Answer::refuse(StatusCode::INTERNAL_SERVER_ERROR, "asset"),
        }
    }

    async fn blocking<T: Send + 'static>(
        &self,
        f: impl FnOnce(&AppState) -> ApiResult<T> + Send + 'static,
    ) -> Result<T, Value> {
        let app = self.app.clone();
        tokio::task::spawn_blocking(move || f(&app.state::<AppState>()))
            .await
            .map_err(|_| json!({ "code": "INTERNAL", "message": "the bridge panicked" }))?
            .map_err(err_value)
    }

    /// Runs one command: a stand-in for the few that need a person at the screen, the real handler for the rest.
    async fn invoke(
        &self,
        cmd: String,
        body: InvokeBody,
        headers: HeaderMap,
    ) -> Result<String, Value> {
        let start = Instant::now();
        let req = match &body {
            InvokeBody::Json(v) => v["req"].clone(),
            InvokeBody::Raw(_) => Value::Null,
        };
        let r = match self.stand_in(&cmd, &req).await {
            Some(r) => r,
            None => {
                let r = self.dispatch(cmd.clone(), body, headers).await;
                self.swallow_open(&cmd, &req, r)
            }
        };
        // Names, times and error codes only: requests and answers can hold passwords and private content.
        let outcome = match &r {
            Ok(_) => "ok".to_owned(),
            Err(e) => e["code"].as_str().unwrap_or("refused").to_owned(),
        };
        eprintln!("{cmd} {} ms {outcome}", start.elapsed().as_millis());
        r
    }

    /// The real path: Tauri's own dispatcher with its permission check, argument parsing and command handler.
    async fn dispatch(
        &self,
        cmd: String,
        body: InvokeBody,
        headers: HeaderMap,
    ) -> Result<String, Value> {
        let internal = |m: &str| json!({ "code": "INTERNAL", "message": m });
        let Some(window) = self.app.get_webview_window(MAIN_WINDOW) else {
            return Err(internal("the bridge window is gone"));
        };
        let url = url::Url::parse("tauri://localhost").map_err(|_| internal("url"))?;
        let (tx, rx) = oneshot::channel();
        window.on_message(
            InvokeRequest {
                cmd: cmd.clone(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url,
                body,
                headers,
                invoke_key: self.app.invoke_key().to_owned(),
            },
            Box::new(move |_, _, response, _, _| {
                let _ = tx.send(response);
            }),
        );
        match rx.await {
            Ok(InvokeResponse::Ok(b)) => Ok(body_json(&b).into_owned()),
            Ok(InvokeResponse::Err(e)) => Err(e.0),
            Err(_) => Err(internal(&format!(
                "{cmd} never answered (it panicked); in the app this call would hang"
            ))),
        }
    }

    /// Opening a link, a folder or a file starts another program, which the sandbox refuses. By then the handler has
    /// done everything else, so the refusal counts as success and the attempt is recorded for the test.
    fn swallow_open(
        &self,
        cmd: &str,
        req: &Value,
        r: Result<String, Value>,
    ) -> Result<String, Value> {
        const OPENERS: &[&str] = &[
            "open_external",
            "open_external_confirm",
            "app_reveal_data_dir",
            "app_reveal_logs",
            "asset_open_external",
            "snapshot_reveal",
        ];
        match r {
            Err(e) if OPENERS.contains(&cmd) && e["code"] == "IO" => {
                self.opened.lock().push(json!({ "cmd": cmd, "req": req }));
                Ok("null".into())
            }
            r => r,
        }
    }

    fn next_dialog(&self) -> Result<DialogAnswer, Value> {
        self.dialogs.lock().pop_front().ok_or_else(|| {
            unsupported(
                "Native file dialogs can’t open in the dev bridge. Queue an answer first: __EMP_BRIDGE__.dialog([path]).",
            )
        })
    }

    /// Commands that show a native dialog, print, or show the window. `None`: run the real one.
    async fn stand_in(&self, cmd: &str, req: &Value) -> Option<Result<String, Value>> {
        Some(match cmd {
            // The real one shows the window and takes the keyboard focus from whatever the person is doing.
            "app_ready" => Ok("null".into()),
            "page_print" => Err(unsupported("Printing is not available in the dev bridge.")),
            "file_pick" => self.file_pick(req.clone()).await,
            "file_save_grant" => self.file_save(req.clone()).await,
            "snapshot_choose_folder" => self.snapshot_folder().await,
            "vault_recovery_save_file" => match self.next_dialog() {
                Ok(d) if d.cancel => Ok(r#"{"saved":false}"#.into()),
                Ok(_) => Err(unsupported(
                    "The dev bridge can only cancel this dialog: the real command asks for the path itself.",
                )),
                Err(e) => Err(e),
            },
            _ => return None,
        })
    }

    async fn file_pick(&self, req: Value) -> Result<String, Value> {
        let bad = |e: serde_json::Error| err_value(ApiError::invalid("req", e.to_string()));
        FilePickReq::deserialize(&req).map_err(bad)?;
        check_filters(&req["filters"]).map_err(err_value)?;
        let purpose = GrantPurpose::deserialize(&req["purpose"]).map_err(bad)?;
        let folder = req["folder"] == true;
        if folder && purpose != GrantPurpose::Import {
            return Err(err_value(ApiError::invalid(
                "folder",
                "only imports can use a folder",
            )));
        }
        if purpose != GrantPurpose::Restore {
            self.blocking(|s| s.session().map(|_| ())).await?;
        }
        let answer = self.next_dialog()?;
        possible_pick(&answer.paths, &req)?;
        self.blocking(move |state| {
            let mut out = Vec::new();
            for p in answer.paths.into_iter().take(validate::MAX_LIST) {
                let p = grants::canonicalize_for(&p, GrantMode::Read)?;
                if (folder && p.is_dir()) || (!folder && p.is_file()) {
                    out.push(state.grants.issue(p, purpose, GrantMode::Read)?);
                }
            }
            Ok(json!(out).to_string())
        })
        .await
    }

    async fn file_save(&self, req: Value) -> Result<String, Value> {
        let bad = |e: serde_json::Error| err_value(ApiError::invalid("req", e.to_string()));
        FileSaveReq::deserialize(&req).map_err(bad)?;
        check_filters(&req["filters"]).map_err(err_value)?;
        validate::title(
            "suggestedName",
            req["suggestedName"].as_str().unwrap_or_default(),
        )
        .map_err(err_value)?;
        let purpose = GrantPurpose::deserialize(&req["purpose"]).map_err(bad)?;
        self.blocking(|s| s.session().map(|_| ())).await?;
        let answer = self.next_dialog()?;
        self.blocking(move |state| {
            let Some(p) = answer.paths.first() else {
                return Ok("null".into());
            };
            let p = grants::canonicalize_for(p, GrantMode::Write)?;
            Ok(json!(state.grants.issue(p, purpose, GrantMode::Write)?).to_string())
        })
        .await
    }

    async fn snapshot_folder(&self) -> Result<String, Value> {
        self.blocking(|s| s.session().map(|_| ())).await?;
        let answer = self.next_dialog()?;
        let Some(path) = answer.paths.into_iter().next() else {
            return Ok("null".into());
        };
        self.blocking(move |state| {
            let path = std::fs::canonicalize(&path)?;
            if !path.is_dir() {
                return Err(ApiError::invalid("folder", "choose a folder"));
            }
            let label: String = grants::display_name(&path).chars().take(120).collect();
            let store = state.session()?;
            store.set_snapshot_folder(Some(&path))?;
            store.settings_set_vault(&json!({ "snapshots": { "folderGrantLabel": label } }))?;
            Ok(())
        })
        .await?;
        let body = InvokeBody::Json(json!({ "req": {} }));
        self.dispatch("snapshot_status".into(), body, HeaderMap::new())
            .await
    }
}

/// `check_filters` of `commands/app.rs`, which is private: the real command refuses these before any dialog shows, so
/// a page that sends a bad filter must fail here too.
fn check_filters(filters: &Value) -> ApiResult<()> {
    let filters = filters.as_array().map(Vec::as_slice).unwrap_or_default();
    validate::list_len("filters", filters.len(), 16)?;
    for f in filters {
        let name = f["name"].as_str().unwrap_or_default();
        validate::title("filters", name)?;
        validate::bounded("filters", name, 64)?;
        let extensions = extensions(f);
        validate::list_len("filters", extensions.len(), 32)?;
        let fine = |e: &&str| {
            *e == "*"
                || (!e.is_empty()
                    && e.len() <= 16
                    && e.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'))
        };
        if !extensions.iter().all(fine) {
            return Err(ApiError::invalid("filters", "invalid file extension"));
        }
    }
    Ok(())
}

fn extensions(filter: &Value) -> Vec<&str> {
    let list = filter["extensions"].as_array();
    list.into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect()
}

/// Refuses a queued answer that no person could have given: the native dialog greys out files of another type and
/// takes one file unless several were asked for.
fn possible_pick(paths: &[PathBuf], req: &Value) -> Result<(), Value> {
    if req["folder"] == true {
        return Ok(());
    }
    if paths.len() > 1 && req["multiple"] != true {
        return Err(unsupported("This dialog takes one file, not several."));
    }
    let filters = req["filters"].as_array();
    let wanted: Vec<&str> = filters.into_iter().flatten().flat_map(extensions).collect();
    if wanted.is_empty() || wanted.contains(&"*") {
        return Ok(());
    }
    let fits = |p: &PathBuf| {
        let ext = p.extension().map(|e| e.to_string_lossy());
        ext.is_some_and(|e| wanted.iter().any(|w| w.eq_ignore_ascii_case(&e)))
    };
    if paths.iter().all(fits) {
        return Ok(());
    }
    Err(unsupported(&format!(
        "This dialog only offers files ending in {}.",
        wanted.join(", ")
    )))
}

/// What `on_window_event` in `src/lib.rs` does with dropped files.
fn drop_files(state: &AppState, d: Drop) -> ApiResult<()> {
    state.session()?;
    let mut out = Vec::new();
    for p in d.paths.into_iter().take(validate::MAX_LIST) {
        let p = grants::canonicalize_for(&p, GrantMode::Read)?;
        out.push(state.grants.issue(p, GrantPurpose::Drop, GrantMode::Read)?);
    }
    if !out.is_empty() {
        state.events.emit(
            FILE_DROPPED,
            FileDropped {
                grants: out,
                x: d.x,
                y: d.y,
            },
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_are_checked_as_in_the_app() {
        let csv = json!([{ "name": "CSV", "extensions": ["csv", "tsv"] }]);
        assert!(check_filters(&csv).is_ok());
        assert!(check_filters(&json!([])).is_ok());
        for ext in [".csv", "tar.gz", ""] {
            let bad = json!([{ "name": "CSV", "extensions": [ext] }]);
            assert!(check_filters(&bad).is_err(), "{ext:?}");
        }
    }

    #[test]
    fn only_picks_a_person_could_make() {
        let req = |multiple: bool, ext: &str| {
            json!({
                "multiple": multiple,
                "filters": [{ "name": "x", "extensions": [ext] }],
            })
        };
        let paths = |list: &[&str]| list.iter().map(PathBuf::from).collect::<Vec<_>>();
        assert!(possible_pick(&paths(&["/a.CSV"]), &req(false, "csv")).is_ok());
        assert!(possible_pick(&paths(&["/a"]), &req(false, "*")).is_ok());
        assert!(possible_pick(&paths(&["/a.pdf"]), &req(false, "csv")).is_err());
        assert!(possible_pick(&paths(&["/a.csv", "/b.csv"]), &req(false, "csv")).is_err());
        assert!(possible_pick(&paths(&["/a.csv", "/b.csv"]), &req(true, "csv")).is_ok());
        assert!(possible_pick(&paths(&["/dir"]), &json!({ "folder": true })).is_ok());
    }
}

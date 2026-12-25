//! The IPC error type (SPEC §11.2).
//!
//! Every command returns `Result<T, ApiError>`. Tauri serialises the error as the promise rejection value, which the
//! frontend reads as `{ code, message, details? }` (`src/backend/errors.ts`). Messages never contain secrets,
//! decrypted content, titles or file paths.

use serde::Serialize;

/// The `ErrorCode` union of SPEC §11.2.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[allow(missing_docs)]
pub enum ErrorCode {
    Locked,
    BadPassword,
    RateLimited,
    ReauthRequired,
    NotFound,
    Conflict,
    Invalid,
    Crypto,
    Integrity,
    Io,
    Network,
    Offline,
    AuthRequired,
    Provider,
    Quota,
    Cancelled,
    Unsupported,
    SchemaTooNew,
    TooLarge,
    Internal,
}

impl ErrorCode {
    /// The wire string, e.g. `"RATE_LIMITED"`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Locked => "LOCKED",
            Self::BadPassword => "BAD_PASSWORD",
            Self::RateLimited => "RATE_LIMITED",
            Self::ReauthRequired => "REAUTH_REQUIRED",
            Self::NotFound => "NOT_FOUND",
            Self::Conflict => "CONFLICT",
            Self::Invalid => "INVALID",
            Self::Crypto => "CRYPTO",
            Self::Integrity => "INTEGRITY",
            Self::Io => "IO",
            Self::Network => "NETWORK",
            Self::Offline => "OFFLINE",
            Self::AuthRequired => "AUTH_REQUIRED",
            Self::Provider => "PROVIDER",
            Self::Quota => "QUOTA",
            Self::Cancelled => "CANCELLED",
            Self::Unsupported => "UNSUPPORTED",
            Self::SchemaTooNew => "SCHEMA_TOO_NEW",
            Self::TooLarge => "TOO_LARGE",
            Self::Internal => "INTERNAL",
        }
    }

    /// Parses a wire string (used to map error codes coming from the workspace crates).
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "LOCKED" => Self::Locked,
            "BAD_PASSWORD" => Self::BadPassword,
            "RATE_LIMITED" => Self::RateLimited,
            "REAUTH_REQUIRED" => Self::ReauthRequired,
            "NOT_FOUND" => Self::NotFound,
            "CONFLICT" => Self::Conflict,
            "INVALID" => Self::Invalid,
            "CRYPTO" => Self::Crypto,
            "INTEGRITY" => Self::Integrity,
            "IO" => Self::Io,
            "NETWORK" => Self::Network,
            "OFFLINE" => Self::Offline,
            "AUTH_REQUIRED" => Self::AuthRequired,
            "PROVIDER" => Self::Provider,
            "QUOTA" => Self::Quota,
            "CANCELLED" => Self::Cancelled,
            "UNSUPPORTED" => Self::Unsupported,
            "SCHEMA_TOO_NEW" => Self::SchemaTooNew,
            "TOO_LARGE" => Self::TooLarge,
            "INTERNAL" => Self::Internal,
            _ => return None,
        })
    }
}

/// `ApiError.details`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorDetails {
    /// The offending request field (camelCase).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    /// When to retry (`RATE_LIMITED`, `BAD_PASSWORD` with an active backoff).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
    /// The current revision (`CONFLICT`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_rev: Option<i64>,
    /// Correlates the error with a log line (`INTERNAL`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correlation_id: Option<String>,
}

impl ErrorDetails {
    fn is_empty(&self) -> bool {
        self == &Self::default()
    }
}

/// The IPC error: serialised as `{ code, message, details? }`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, thiserror::Error)]
#[error("{code:?}: {message}")]
pub struct ApiError {
    /// Machine-readable code.
    pub code: ErrorCode,
    /// Human-readable, non-sensitive message.
    pub message: String,
    /// Optional structured details.
    #[serde(skip_serializing_if = "details_empty")]
    pub details: Option<ErrorDetails>,
}

fn details_empty(d: &Option<ErrorDetails>) -> bool {
    d.as_ref().is_none_or(ErrorDetails::is_empty)
}

/// Result alias for commands.
pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    /// An error with a code and message.
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    /// `INVALID` naming a request field.
    pub fn invalid(field: &str, message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Invalid, message).with_field(field)
    }

    /// `LOCKED`.
    #[must_use]
    pub fn locked() -> Self {
        Self::new(ErrorCode::Locked, "Ultranote is locked")
    }

    /// `UNSUPPORTED`.
    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Unsupported, message)
    }

    /// `NOT_FOUND`.
    pub fn not_found(what: &str) -> Self {
        Self::new(ErrorCode::NotFound, format!("{what} not found"))
    }

    /// `INTERNAL` with a correlation id; the cause is logged (without secrets) under that id.
    pub fn internal(context: &str) -> Self {
        let id = correlation_id();
        tracing::error!(correlation_id = %id, context, "internal error");
        let mut e = Self::new(ErrorCode::Internal, "Something went wrong");
        e.details_mut().correlation_id = Some(id);
        e
    }

    /// Sets `details.field`.
    #[must_use]
    pub fn with_field(mut self, field: &str) -> Self {
        self.details_mut().field = Some(field.to_owned());
        self
    }

    /// Sets `details.retryAfterMs`.
    #[must_use]
    pub fn with_retry_after(mut self, ms: u64) -> Self {
        self.details_mut().retry_after_ms = Some(ms);
        self
    }

    fn details_mut(&mut self) -> &mut ErrorDetails {
        self.details.get_or_insert_with(ErrorDetails::default)
    }
}

fn correlation_id() -> String {
    let mut b = [0u8; 6];
    if getrandom::getrandom(&mut b).is_err() {
        return "000000000000".into();
    }
    hex::encode(b)
}

/// One plain sentence or two for a store error that carries no path, SQL or text of its own: what happened and what to do.
/// The names in `NotFound` and `TooLarge` are the code's ("row", "kv value"), so they are never shown.
fn plain_store_error(e: &emp_store::StoreError) -> String {
    use emp_store::StoreError as S;
    match e {
        S::Locked => "Ultranote is locked. Unlock it and try again.",
        S::BadPassword { .. } => "That password or recovery key isn’t right.",
        S::RateLimited { .. } => "Too many wrong tries. Wait a little, then try again.",
        S::ReauthRequired => "Confirm your password to continue.",
        S::NotFound(_) => "That isn’t there any more. It may have been moved to Trash or deleted.",
        S::Conflict { .. } => "This changed somewhere else in the meantime. Look at it again, then try once more.",
        S::Crypto(_) => "This couldn’t be unlocked. It is damaged, or it belongs to another workspace.",
        S::Damaged { .. } => {
            "One item is damaged and couldn’t be read. Everything else is safe. A backup may still have it."
        }
        S::Integrity(_) => {
            "This file is incomplete or was changed, perhaps because a copy was cut short. Copy it again, or choose another."
        }
        S::SchemaTooNew { .. } => {
            "This was made with a newer version of Ultranote. Update the app, then open it again."
        }
        S::TooLarge(_) => "That is more than Ultranote can take at once. Try it with less.",
        S::Unsupported(_) => "That isn’t possible here.",
        S::Cancelled => "Cancelled.",
        S::DeviceKeyUnavailable => {
            "Your system didn’t let Ultranote read its key. Unlock your keychain, then try again."
        }
        _ => "Something went wrong. Try again.",
    }
    .to_owned()
}

/// The store's reasons that are written for whoever made the call ("not a sibling", "unknown property"), in words for
/// the person: what they can do. A reason that already reads as one is not here.
fn plain_invalid(message: &str) -> Option<&'static str> {
    Some(match message {
        "the page is in the trash" => "This page is in Trash. Restore it first.",
        "the row is in the trash" => "This row is in Trash. Restore it first.",
        "the workbook is in the trash" => "This spreadsheet is in Trash. Restore it first.",
        "the row is not in Trash" => "This row was restored in the meantime, so it stays.",
        "page tree is too deep" => {
            "Pages can’t go that deep inside one another. Choose a place higher up."
        }
        "the title property cannot be deleted" => "The first column stays: it names every row.",
        "names cannot be empty" => "Give it a name.",
        "a database needs at least one view" => "A database keeps at least one view.",
        "only documents can be projects" => "Only a document can become a project.",
        "unknown property"
        | "not a sibling"
        | "not a row of this database"
        | "not a relation"
        | "not a secret property"
        | "no such block"
        | "the page is not a database"
        | "the property has no options"
        | "computed cells only"
        | "invalid parent"
        | "invalid number of rows"
        | "invalid width"
        | "expected YYYY-MM-DD"
        | "document must be an object"
        | "document root must be of type 'doc'"
        | "document nesting is too deep"
        | "unsupported document schemaVersion" => {
            "That didn’t work, and nothing was changed. Close this and open it again, then try once more."
        }
        _ => return None,
    })
}

impl From<emp_store::StoreError> for ApiError {
    fn from(e: emp_store::StoreError) -> Self {
        use emp_store::StoreError as S;
        let code = ErrorCode::parse(e.code()).unwrap_or(ErrorCode::Internal);
        // Low-level errors carry paths or SQL; replace their text with a neutral message and log the kind only.
        let message = match &e {
            S::Io(io) => {
                tracing::warn!(kind = ?io.kind(), "store I/O error");
                IO_MESSAGE.to_owned()
            }
            S::Sqlite(_) => {
                tracing::warn!("store database error");
                "Ultranote couldn’t finish saving or reading that. Try again.".to_owned()
            }
            S::Internal(_) => return ApiError::internal("store"),
            // Shown in toasts as is: the reason alone, as a sentence ("invalid request: …" is jargon; ED-24, DB-29).
            S::Invalid { message, .. } if plain_invalid(message).is_some() => {
                plain_invalid(message).unwrap_or_default().to_owned()
            }
            S::Invalid { message, .. } => {
                let mut c = message.chars();
                c.next().map_or_else(String::new, |f| {
                    f.to_uppercase().collect::<String>() + c.as_str()
                })
            }
            other => {
                tracing::debug!(code = other.code(), "store error");
                plain_store_error(other)
            }
        };
        let mut out = ApiError::new(code, message);
        if let Some(f) = e.field() {
            out = out.with_field(f);
        }
        if let Some(ms) = e.retry_after_ms() {
            out = out.with_retry_after(ms);
        }
        if let Some(rev) = e.current_rev() {
            out.details_mut().current_rev = Some(rev);
        }
        out
    }
}

impl From<emp_integrations::IntegrationError> for ApiError {
    /// Plain words for every integration error (EE-N11): what happened and what to do, never the transport text
    /// ("network error: connection failed: client error (Connect)"), a provider's own wording or an HTTP status. The
    /// code and the retry hint stay as they are. Google commands give their own, more specific words
    /// (`commands::google::plain_google_error`); this is the wording everywhere else (market data, exchange rates,
    /// calendar files and subscriptions, the update check).
    fn from(e: emp_integrations::IntegrationError) -> Self {
        use emp_integrations::IntegrationError as E;
        let code = ErrorCode::parse(e.code().as_str()).unwrap_or(ErrorCode::Internal);
        // Only the kind is logged: the raw text of a transport error can carry a full URL with its query.
        tracing::debug!(code = e.code().as_str(), "integration error");
        let message = match &e {
            E::Offline => {
                // The same words as market data's provider check (emp-integrations `market::router`) and the mock.
                "Offline mode is on, so nothing was sent. You can turn it off in Settings, Privacy & security."
            }
            E::Network(_) | E::Timeout | E::TooManyRedirects => {
                "Couldn’t connect. Check your internet connection and try again."
            }
            E::HostNotAllowed { .. } | E::BlockedAddress { .. } | E::InsecureUrl(_) => {
                "Ultranote can’t connect to that address. Use a secure (https) link to a public website."
            }
            E::CircuitOpen { .. } => {
                "This service failed several times in a row, so Ultranote is waiting a few minutes before trying again."
            }
            E::RateLimited { .. } | E::Quota(_) => {
                "The service is limiting requests right now. Try again in a minute."
            }
            E::AuthRequired | E::OAuth(_) => {
                "The service didn’t accept Ultranote’s access. Check the account or key in Settings, Connections."
            }
            E::ReauthRequired => {
                "The service needs you to sign in again. Reconnect it in Settings, Connections."
            }
            E::AuthTimeout => {
                "Signing in took too long. Try again and finish in your browser within five minutes."
            }
            E::Cancelled => "Cancelled.",
            E::TooLarge { .. } | E::LimitExceeded(_) => {
                "That is too large to bring into Ultranote."
            }
            // A status says whose move it is: a link that is gone or refused is the person's to check (a calendar
            // subscription, a shared file), a server failure is worth another try later.
            E::Http { status, .. } => match status {
                401 | 403 => {
                    "The service refused access to that link. Check that the link is right and still shared with you."
                }
                404 | 410 => {
                    "Nothing was found at that link. Check that it is right and still exists."
                }
                400..=499 => {
                    "The service didn’t accept the request. Check the link or details and try again."
                }
                _ => "The service had a problem answering. Try again in a few minutes.",
            },
            E::UnexpectedContentType { .. }
            | E::Decode(_)
            | E::Provider(_)
            | E::SyncTokenExpired => {
                "The service sent something Ultranote couldn’t read. Try again in a moment."
            }
            E::Unsupported(_) => "That isn’t available from this service.",
            E::NotFound(_) => "That couldn’t be found. Check it and try again.",
            E::Invalid(_) => "Ultranote couldn’t use that. Check it and try again.",
            E::Io(_) => IO_MESSAGE,
            E::Internal(_) => return ApiError::internal("integration"),
        };
        let mut out = ApiError::new(code, message);
        if let Some(ms) = e.retry_after_ms() {
            out = out.with_retry_after(ms);
        }
        out
    }
}

impl From<emp_crypto::CryptoError> for ApiError {
    fn from(e: emp_crypto::CryptoError) -> Self {
        ApiError::from(emp_store::StoreError::from(e))
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        tracing::warn!(kind = ?e.kind(), "I/O error");
        ApiError::new(ErrorCode::Io, IO_MESSAGE)
    }
}

/// What a local file failure tells the person (no OS text: it can carry a path).
const IO_MESSAGE: &str = "Ultranote couldn’t read or save a file on this computer. Check there is free space and try again.";

impl From<tauri::Error> for ApiError {
    fn from(e: tauri::Error) -> Self {
        tracing::warn!(error = %e, "tauri error");
        ApiError::internal("tauri")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialises_as_code_message_details() {
        let e = ApiError::invalid("title", "too long");
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(
            v,
            serde_json::json!({ "code": "INVALID", "message": "too long", "details": { "field": "title" } })
        );
    }

    #[test]
    fn omits_empty_details() {
        let v = serde_json::to_value(ApiError::locked()).unwrap();
        assert_eq!(
            v,
            serde_json::json!({ "code": "LOCKED", "message": "Ultranote is locked" })
        );
    }

    #[test]
    fn codes_round_trip() {
        for c in [
            ErrorCode::Locked,
            ErrorCode::BadPassword,
            ErrorCode::RateLimited,
            ErrorCode::ReauthRequired,
            ErrorCode::NotFound,
            ErrorCode::Conflict,
            ErrorCode::Invalid,
            ErrorCode::Crypto,
            ErrorCode::Integrity,
            ErrorCode::Io,
            ErrorCode::Network,
            ErrorCode::Offline,
            ErrorCode::AuthRequired,
            ErrorCode::Provider,
            ErrorCode::Quota,
            ErrorCode::Cancelled,
            ErrorCode::Unsupported,
            ErrorCode::SchemaTooNew,
            ErrorCode::TooLarge,
            ErrorCode::Internal,
        ] {
            assert_eq!(ErrorCode::parse(c.as_str()), Some(c));
            assert_eq!(
                serde_json::to_value(c).unwrap(),
                serde_json::Value::String(c.as_str().into())
            );
        }
    }

    #[test]
    fn maps_store_errors_with_details() {
        let e: ApiError = emp_store::StoreError::Conflict { current_rev: 7 }.into();
        assert_eq!(e.code, ErrorCode::Conflict);
        assert_eq!(e.details.unwrap().current_rev, Some(7));
        let e: ApiError = emp_store::StoreError::RateLimited {
            retry_after_ms: 1000,
        }
        .into();
        assert_eq!(e.code, ErrorCode::RateLimited);
        assert_eq!(e.details.unwrap().retry_after_ms, Some(1000));
        let e: ApiError = emp_store::StoreError::invalid_field("title", "bad").into();
        assert_eq!(e.details.unwrap().field.as_deref(), Some("title"));
    }

    #[test]
    fn io_errors_do_not_leak_paths() {
        let io = std::io::Error::new(std::io::ErrorKind::NotFound, "/home/alice/secret.txt");
        let e: ApiError = emp_store::StoreError::Io(io).into();
        assert_eq!(e.code, ErrorCode::Io);
        assert!(!e.message.contains("alice"));
    }

    #[test]
    fn reasons_written_for_the_caller_reach_nobody() {
        let say = |m: &str| ApiError::from(emp_store::StoreError::invalid_field("values", m));
        let e = say("unknown property");
        assert_eq!(e.code, ErrorCode::Invalid);
        assert!(e.message.starts_with("That didn’t work"), "{}", e.message);
        assert_eq!(
            say("the row is in the trash").message,
            "This row is in Trash. Restore it first."
        );
        // A reason that reads well stays, as a sentence.
        assert_eq!(
            say("each part must be more than zero").message,
            "Each part must be more than zero"
        );
    }

    #[test]
    fn store_errors_are_plain_words() {
        use emp_store::StoreError as S;
        let all = vec![
            S::Locked,
            S::BadPassword {
                retry_after_ms: None,
            },
            S::RateLimited {
                retry_after_ms: 1000,
            },
            S::ReauthRequired,
            S::NotFound("db_rows"),
            S::Conflict { current_rev: 7 },
            S::Damaged {
                table: "db_rows",
                id: "0192f3".into(),
            },
            S::Integrity("the file is too short".into()),
            S::SchemaTooNew {
                found: 99,
                known: 12,
            },
            S::TooLarge("kv value"),
            S::Unsupported("this vault has no password"),
            S::Cancelled,
            S::DeviceKeyUnavailable,
        ];
        for e in all {
            let code = e.code();
            let api: ApiError = e.into();
            // The device key's own code is for the screen of a workspace that did not open; over IPC it is INTERNAL.
            let sent = ErrorCode::parse(code).unwrap_or(ErrorCode::Internal);
            assert_eq!(api.code.as_str(), sent.as_str());
            for jargon in [
                "vault",
                "integrity",
                "db_rows",
                "schema",
                "record",
                "kv ",
                "re-auth",
                "failure",
                "0192f3",
                "too short",
                "not found",
            ] {
                assert!(
                    !api.message.contains(jargon),
                    "{jargon:?} in {:?}",
                    api.message
                );
            }
            assert!(api.message.chars().next().is_some_and(char::is_uppercase));
            assert!(api.message.ends_with('.'));
        }
        // A reason the person can act on is still said as it is.
        let api: ApiError = S::invalid("choose a day").into();
        assert_eq!(api.message, "Choose a day");
    }

    #[test]
    fn integration_errors_are_plain_words() {
        use emp_integrations::IntegrationError as E;
        use std::time::Duration;
        // EE-N11: the raw transport, provider and parser text never reaches the person; the code and retry hint do.
        let raw = [
            E::Network("error sending request for url (https://x.example/q?token=abc): client error (Connect)".into()),
            E::Http {
                status: 502,
                message: "Bad Gateway".into(),
            },
            E::Provider("upstream said no".into()),
            E::Decode("expected value at line 1 column 1".into()),
            E::Invalid("RRULE must contain FREQ".into()),
            E::NotFound("symbol ZZZZ:XNAS".into()),
            E::InsecureUrl("http://x.example".into()),
            E::LimitExceeded("events > 50000".into()),
        ];
        for e in raw {
            let code = e.code();
            let shown = format!("{e}");
            let api: ApiError = e.into();
            assert_eq!(api.code.as_str(), code.as_str());
            assert_ne!(api.message, shown);
            for jargon in [
                "network error",
                "client error",
                "token=",
                "HTTP",
                "Bad Gateway",
                "provider error",
                "invalid input",
                "RRULE",
                "ZZZZ",
                "http://",
                "decode",
                "limit exceeded",
            ] {
                assert!(
                    !api.message.contains(jargon),
                    "{jargon:?} in {:?}",
                    api.message
                );
            }
            assert!(api.message.chars().next().is_some_and(char::is_uppercase));
        }
        let limited: ApiError = E::RateLimited {
            retry_after: Some(Duration::from_secs(2)),
        }
        .into();
        assert_eq!(limited.code, ErrorCode::RateLimited);
        assert_eq!(limited.details.unwrap().retry_after_ms, Some(2000));
        let off: ApiError = E::Offline.into();
        assert_eq!(off.code, ErrorCode::Offline);
        assert!(off.message.contains("Offline mode is on"));
        let internal: ApiError = E::Internal("panic at src/x.rs".into()).into();
        assert_eq!(internal.message, "Something went wrong");
        // A status says what to do: check a link that is gone or refused, retry a failing server later.
        let http = |status: u16| -> String {
            ApiError::from(E::Http {
                status,
                message: "x".into(),
            })
            .message
        };
        for s in [401, 403] {
            assert!(http(s).contains("refused access"), "{s}");
        }
        for s in [404, 410] {
            assert!(http(s).contains("Nothing was found at that link"), "{s}");
        }
        assert!(http(400).contains("didn’t accept"));
        for s in [500, 502, 503] {
            assert!(http(s).contains("Try again in a few minutes"), "{s}");
        }
        for m in [http(404), http(403), http(500), http(400)] {
            assert!(!m.contains("Try again in a moment"), "{m}");
            assert!(m.ends_with('.'), "{m}");
        }
        let io: ApiError = E::Io("No such file or directory: /home/me/x".into()).into();
        assert_eq!(io.code, ErrorCode::Io);
        assert!(io.message.ends_with('.') && !io.message.contains("/home"));
        let io2: ApiError = std::io::Error::other("disk").into();
        assert_eq!(io2.message, io.message);
    }

    #[test]
    fn internal_has_correlation_id() {
        let e = ApiError::internal("test");
        assert_eq!(e.code, ErrorCode::Internal);
        assert_eq!(e.details.unwrap().correlation_id.unwrap().len(), 12);
    }
}

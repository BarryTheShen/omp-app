//! Pairing with a server, as the iPhone app does (`apps/native/src/pairing.ts`): with a one-time code (`omp-app pair`,
//! or Settings → Devices), or by asking the paired devices to allow this one. The requests carry the server's own
//! address as their Origin and ask for the key in the answer (`keep: "host"`): the app keeps no cookie, the key goes
//! into the keyring (`keystore.rs`).

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::time::Duration;

/// The kind the server lists this app under.
pub const KIND: &str = "desktop-window";
const REQUEST: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum CodeEntered {
    Paired {
        #[serde(rename = "deviceId")]
        device_id: String,
        key: Option<String>,
    },
    Wrong {
        #[serde(rename = "triesLeft")]
        tries_left: u32,
    },
    Expired,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    /// The request's secret: only this app knows it, and only it can collect the key.
    pub request_id: String,
    /// The six digits the paired devices show too.
    pub code: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Claimed {
    Waiting,
    Paired {
        #[serde(rename = "deviceId")]
        device_id: String,
        key: Option<String>,
    },
    Denied,
    Expired,
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum PairingError {
    #[error("The server could not be reached.")]
    Unreachable,
    /// The server's own words when it gave them.
    #[error("{0}")]
    Refused(String),
    #[error("The server answered in a way this app does not know.")]
    Unknown,
}

#[derive(Serialize)]
struct CodeEntry<'a> {
    code: &'a str,
    name: &'a str,
    kind: &'static str,
    keep: &'static str,
}

#[derive(Serialize)]
struct Ask<'a> {
    name: &'a str,
    kind: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Claim<'a> {
    request_id: &'a str,
    keep: &'static str,
}

pub struct Pairing {
    http: reqwest::Client,
    origin: String,
}

impl Pairing {
    pub fn new(origin: &str) -> Self {
        let http = reqwest::Client::builder().timeout(REQUEST).build().expect("an HTTP client builds");
        Pairing { http, origin: origin.to_owned() }
    }

    async fn post<B: Serialize, T: DeserializeOwned>(&self, path: &str, body: &B) -> Result<T, PairingError> {
        let response = self
            .http
            .post(format!("{}{path}", self.origin))
            .header("origin", &self.origin)
            .json(body)
            .send()
            .await
            .map_err(|_| PairingError::Unreachable)?;
        let status = response.status();
        let text = response.text().await.map_err(|_| PairingError::Unreachable)?;
        answer(status.as_u16(), status.is_success(), &text)
    }

    /// Pairs with a one-time code; when it is right, the answer holds the key.
    pub async fn enter_code(&self, code: &str, name: &str) -> Result<CodeEntered, PairingError> {
        let body = CodeEntry { code: code.trim(), name, kind: KIND, keep: "host" };
        self.post("/pair/code", &body).await
    }

    /// Asks the paired devices to allow this one: the request's secret and the digits to show.
    pub async fn ask(&self, name: &str) -> Result<Asked, PairingError> {
        self.post("/pair/ask", &Ask { name, kind: KIND }).await
    }

    /// Whether the request was answered; when it was allowed, the answer holds the key.
    pub async fn claim(&self, request_id: &str) -> Result<Claimed, PairingError> {
        self.post("/pair/claim", &Claim { request_id, keep: "host" }).await
    }

    /// A one-time code made with the launch token, on the server's own computer only (`omp-app pair`'s way): this app
    /// pairs with its own computer's server by itself.
    pub async fn new_code(&self, token: &str) -> Result<String, PairingError> {
        let response = self
            .http
            .post(format!("{}/pair/new-code", self.origin))
            .bearer_auth(token)
            .send()
            .await
            .map_err(|_| PairingError::Unreachable)?;
        let status = response.status();
        let text = response.text().await.map_err(|_| PairingError::Unreachable)?;
        let made: NewCode = answer(status.as_u16(), status.is_success(), &text)?;
        Ok(made.code)
    }
}

#[derive(Deserialize)]
struct NewCode {
    code: String,
}

/// A route's answer: its value, the server's own words for a refusal, or that the answer is of no known shape.
fn answer<T: DeserializeOwned>(status: u16, ok: bool, text: &str) -> Result<T, PairingError> {
    let value: Option<serde_json::Value> = serde_json::from_str(text).ok();
    if !ok {
        let words = value.as_ref().and_then(|v| v.get("error")).and_then(|e| e.as_str());
        return Err(PairingError::Refused(
            words.map_or_else(|| format!("The server answered {status}."), str::to_owned),
        ));
    }
    value.and_then(|v| serde_json::from_value(v).ok()).ok_or(PairingError::Unknown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_right_code_gives_the_key() {
        let got: CodeEntered =
            answer(200, true, r#"{"status":"paired","deviceId":"d1","key":"k"}"#).unwrap();
        assert_eq!(got, CodeEntered::Paired { device_id: "d1".into(), key: Some("k".into()) });
    }

    #[test]
    fn a_wrong_code_says_how_many_tries_are_left() {
        let got: CodeEntered = answer(200, true, r#"{"status":"wrong","triesLeft":4}"#).unwrap();
        assert_eq!(got, CodeEntered::Wrong { tries_left: 4 });
        let got: CodeEntered = answer(200, true, r#"{"status":"expired"}"#).unwrap();
        assert_eq!(got, CodeEntered::Expired);
    }

    #[test]
    fn a_refusal_carries_the_servers_words_or_its_status() {
        let got: Result<CodeEntered, _> = answer(403, false, r#"{"error":"Pairing is off."}"#);
        assert_eq!(got, Err(PairingError::Refused("Pairing is off.".into())));
        let got: Result<CodeEntered, _> = answer(502, false, "<html>bad gateway</html>");
        assert_eq!(got, Err(PairingError::Refused("The server answered 502.".into())));
    }

    #[test]
    fn an_unknown_answer_is_said_so() {
        let got: Result<Claimed, _> = answer(200, true, r#"{"status":"maybe"}"#);
        assert_eq!(got, Err(PairingError::Unknown));
        let got: Result<Asked, _> = answer(200, true, "not json");
        assert_eq!(got, Err(PairingError::Unknown));
    }

    #[test]
    fn a_claim_reads_each_state() {
        let waiting: Claimed = answer(200, true, r#"{"status":"waiting"}"#).unwrap();
        assert_eq!(waiting, Claimed::Waiting);
        let denied: Claimed = answer(200, true, r#"{"status":"denied"}"#).unwrap();
        assert_eq!(denied, Claimed::Denied);
        let asked: Asked =
            answer(200, true, r#"{"requestId":"r","code":"123456","expiresAt":"2026-12-03T10:00:00Z"}"#).unwrap();
        assert_eq!(asked.code, "123456");
    }
}

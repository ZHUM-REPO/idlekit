//! A stand-in for one of Steam's connection servers, for tests. It speaks just
//! enough of Steam's protocol, over a plain websocket on this machine, for
//! what IdleKit does with a saved sign-in: sign on, ask for a web sign-in,
//! sign off.
//!
//! It forgets a saved sign-in the way Steam was seen to on a real account
//! (IdleKit 2.7, November 2026): one that signed on without "remember this
//! sign-in" is no longer taken once that connection has ended, and is answered
//! AccessDenied from then on. That rule is a model of what was seen and of
//! what other projects report, not something Steam documents.
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use protobuf::{Enum, Message};
use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use steam_vent::ServerList;
use steam_vent_proto_steam::enums_clientserver::EMsg;
use steam_vent_proto_steam::steammessages_auth_steamclient::{
    CAuthentication_AccessToken_GenerateForApp_Request, CAuthentication_AccessToken_GenerateForApp_Response,
};
use steam_vent_proto_steam::steammessages_base::CMsgProtoBufHeader;
use steam_vent_proto_steam::steammessages_clientserver_login::{
    CMsgClientLoggedOff, CMsgClientLogon, CMsgClientLogonResponse,
};
use tokio_tungstenite::tungstenite::Message as WsMessage;

const PROTOBUF: u32 = 0x8000_0000;
const OK: i32 = 1;
const FAIL: i32 = 2;
const ACCESS_DENIED: i32 = 15;
const SERVICE_UNAVAILABLE: i32 = 20;
const WEB_SIGN_IN: &str = "Authentication.GenerateAccessTokenForApp#1";

/// Something shaped like one of Steam's tokens: readable, signed by nobody.
fn token(steam_id: u64, audience: &str, good_for_secs: i64, tag: &str) -> String {
    let payload = format!(
        r#"{{"iss":"steam","sub":"{steam_id}","aud":[{audience}],"exp":{},"jti":"{tag}"}}"#,
        chrono::Utc::now().timestamp() + good_for_secs
    );
    format!("eyJhbGciOiJub25lIn0.{}.c2ln", URL_SAFE_NO_PAD.encode(payload))
}

/// A saved sign-in for this account, good for 200 days. `tag` tells two apart.
pub fn saved_sign_in(steam_id: u64, tag: &str) -> String {
    token(steam_id, r#""client","web","renew","derive""#, 200 * 86_400, tag)
}

/// One sign-on the stand-in was sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignOn {
    pub account: String,
    /// Whether it asked for the sign-in to be remembered.
    pub remembered: bool,
    /// Whether it was let in (otherwise: AccessDenied).
    pub accepted: bool,
}

#[derive(Default)]
struct State {
    sign_ons: Vec<SignOn>,
    /// Saved sign-ins that are no longer taken.
    forgotten: HashSet<String>,
    web_sign_ins: usize,
    sign_offs: usize,
    /// How many of the next sign-ons are answered ServiceUnavailable, as a
    /// busy Steam server answers.
    busy: usize,
}

pub struct Standin {
    address: SocketAddr,
    state: Arc<Mutex<State>>,
    /// How many connections have ended so far.
    ended: tokio::sync::watch::Receiver<usize>,
}

impl Standin {
    pub async fn start() -> Standin {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let state = Arc::new(Mutex::new(State::default()));
        let (count, ended) = tokio::sync::watch::channel(0);
        let shared = state.clone();
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let (state, count) = (shared.clone(), count.clone());
                tokio::spawn(async move {
                    serve(socket, state).await;
                    count.send_modify(|n| *n += 1);
                });
            }
        });
        Standin { address, state, ended }
    }

    /// Where it listens, as Steam's server list names a server.
    pub fn address(&self) -> String {
        self.address.to_string()
    }

    /// A server list with this stand-in as its only server.
    pub fn servers(&self) -> ServerList {
        ServerList::new(vec![self.address], vec![self.address()]).unwrap()
    }

    /// Waits until this many connections have come to their end, so that
    /// whatever the stand-in forgets at the end of one is forgotten.
    pub async fn ended(&self, connections: usize) {
        let mut ended = self.ended.clone();
        let reached = tokio::time::timeout(Duration::from_secs(10), ended.wait_for(|n| *n >= connections)).await;
        assert!(reached.is_ok_and(|r| r.is_ok()), "connection {connections} never ended");
    }

    /// Stops taking a saved sign-in, as Steam does for one signed out everywhere.
    pub fn forget(&self, saved: &str) {
        self.state.lock().unwrap().forgotten.insert(saved.to_string());
    }

    /// Answers the next `sign_ons` sign-ons ServiceUnavailable.
    pub fn busy(&self, sign_ons: usize) {
        self.state.lock().unwrap().busy = sign_ons;
    }

    pub fn sign_ons(&self) -> Vec<SignOn> {
        self.state.lock().unwrap().sign_ons.clone()
    }

    pub fn web_sign_ins(&self) -> usize {
        self.state.lock().unwrap().web_sign_ins
    }

    pub fn sign_offs(&self) -> usize {
        self.state.lock().unwrap().sign_offs
    }
}

/// A message as it arrives: its kind, its header and its body.
fn split(data: &[u8]) -> Option<(i32, CMsgProtoBufHeader, &[u8])> {
    let kind = u32::from_le_bytes(data.get(0..4)?.try_into().ok()?);
    if kind & PROTOBUF == 0 {
        return None;
    }
    let header_len = u32::from_le_bytes(data.get(4..8)?.try_into().ok()?) as usize;
    let header = CMsgProtoBufHeader::parse_from_bytes(data.get(8..8 + header_len)?).ok()?;
    Some(((kind & !PROTOBUF) as i32, header, data.get(8 + header_len..)?))
}

/// A message as it is sent: kind, header length, header, body.
fn frame(kind: EMsg, header: &CMsgProtoBufHeader, body: &impl Message) -> WsMessage {
    let header = header.write_to_bytes().unwrap();
    let mut out = Vec::new();
    out.extend_from_slice(&(kind.value() as u32 | PROTOBUF).to_le_bytes());
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(&header);
    out.extend_from_slice(&body.write_to_bytes().unwrap());
    WsMessage::binary(out)
}

/// One connection, from the first message to its end.
async fn serve(socket: tokio::net::TcpStream, state: Arc<Mutex<State>>) {
    let Ok(socket) = tokio_tungstenite::accept_async(socket).await else { return };
    let (mut write, mut read) = socket.split();
    // The saved sign-in this connection signed on with, and whether it asked to be remembered.
    let mut signed_on: Option<(String, bool)> = None;
    while let Some(Ok(message)) = read.next().await {
        let WsMessage::Binary(data) = message else { continue };
        let Some((kind, header, body)) = split(&data) else { continue };
        let mut answer_header = CMsgProtoBufHeader::new();
        answer_header.set_steamid(header.steamid());
        answer_header.set_client_sessionid(4242);
        if kind == EMsg::k_EMsgClientLogon.value() {
            let Ok(logon) = CMsgClientLogon::parse_from_bytes(body) else { break };
            let saved = logon.access_token().to_string();
            let remembered = logon.should_remember_password();
            let (accepted, busy) = {
                let mut state = state.lock().unwrap();
                let busy = state.busy > 0;
                state.busy = state.busy.saturating_sub(1);
                let accepted = !busy && !saved.is_empty() && !state.forgotten.contains(&saved);
                state.sign_ons.push(SignOn { account: logon.account_name().to_string(), remembered, accepted });
                (accepted, busy)
            };
            let mut response = CMsgClientLogonResponse::new();
            response.set_eresult(if accepted { OK } else if busy { SERVICE_UNAVAILABLE } else { ACCESS_DENIED });
            response.set_heartbeat_seconds(9);
            response.set_client_supplied_steamid(header.steamid());
            let _ = write.send(frame(EMsg::k_EMsgClientLogOnResponse, &answer_header, &response)).await;
            if !accepted {
                break;
            }
            signed_on = Some((saved, remembered));
        } else if kind == EMsg::k_EMsgServiceMethodCallFromClient.value() {
            answer_header.set_jobid_target(header.jobid_source());
            answer_header.set_target_job_name(header.target_job_name().to_string());
            let mut response = CAuthentication_AccessToken_GenerateForApp_Response::new();
            let asked = CAuthentication_AccessToken_GenerateForApp_Request::parse_from_bytes(body).ok();
            // A web sign-in is made only for the saved sign-in this connection signed on with.
            let granted = header.target_job_name() == WEB_SIGN_IN
                && asked.zip(signed_on.as_ref()).is_some_and(|(asked, (saved, _))| asked.refresh_token() == saved.as_str());
            if granted {
                let made = {
                    let mut state = state.lock().unwrap();
                    state.web_sign_ins += 1;
                    state.web_sign_ins
                };
                response.set_access_token(token(header.steamid(), r#""web","client""#, 86_400, &format!("web-{made}")));
            }
            answer_header.set_eresult(if granted { OK } else { FAIL });
            let _ = write.send(frame(EMsg::k_EMsgServiceMethodResponse, &answer_header, &response)).await;
        } else if kind == EMsg::k_EMsgClientLogOff.value() {
            state.lock().unwrap().sign_offs += 1;
            let mut gone = CMsgClientLoggedOff::new();
            gone.set_eresult(OK);
            let _ = write.send(frame(EMsg::k_EMsgClientLoggedOff, &answer_header, &gone)).await;
            break;
        }
        // Anything else (hello, heartbeats) needs no answer.
    }
    // The connection is over, signed off or just gone. A sign-in that didn't
    // ask to be remembered ends with it.
    if let Some((saved, false)) = signed_on {
        state.lock().unwrap().forgotten.insert(saved);
    }
}

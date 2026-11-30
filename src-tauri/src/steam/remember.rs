//! The connection to one of Steam's servers, opened so that every sign-on asks
//! Steam to remember the sign-in.
//!
//! steam-vent 0.5 signs on with a saved sign-in but leaves "remember this
//! sign-in" (`should_remember_password`) out of the message. A sign-in that was
//! made to be kept, signed on without it, is one Steam forgets when that
//! connection ends: on a real account (IdleKit 2.7) the saved sign-in worked
//! for exactly one connection and the next was answered AccessDenied, 38
//! minutes into a sign-in good for 211 days. Other libraries that speak
//! Steam's protocol send the flag with every saved sign-in (node-steam-user),
//! or say that a kept sign-in needs it (SteamKit's authentication sample).
//!
//! steam-vent builds the message itself and offers no way to change it, but it
//! does take a connection someone else opened. So the connection is opened
//! here, the way steam-vent opens its own, and each sign-on gets the flag
//! added on its way out. Nothing else on the connection is touched.
use crate::logbus;
use bytes::BytesMut;
use futures_util::{Sink, SinkExt, Stream, StreamExt, TryStreamExt};
use protobuf::{Enum, Message};
use std::future::ready;
use steam_vent::connection::UnAuthenticatedConnection;
use steam_vent::{ConnectionError, NetworkError, ServerList};
use steam_vent_proto_steam::enums_clientserver::EMsg;
use steam_vent_proto_steam::steammessages_clientserver_login::CMsgClientLogon;
use tokio_tungstenite::tungstenite::Message as WsMessage;

/// Set on a message's kind when its header and body are protobuf.
const PROTOBUF: u32 = 0x8000_0000;
/// `should_remember_password = true` as it is written in a sign-on message:
/// field 8, a varint, 1.
const REMEMBER: [u8; 2] = [(8 << 3), 1];

/// What was done to a message on its way out.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outgoing {
    /// Not a sign-on: sent as it is.
    Other,
    /// A sign-on with a saved sign-in: "remember this sign-in" was added.
    Remembered,
    /// A sign-on that needs nothing added: it has no saved sign-in to
    /// remember, or it asks already.
    AsItIs,
    /// A sign-on that couldn't be read: sent as it is.
    Unreadable,
}

/// Adds "remember this sign-in" to a sign-on that carries a saved sign-in.
///
/// A message on the wire is its kind (4 bytes), the length of its header (4
/// bytes), the header and then the body, which runs to the end. A field added
/// at the end of a protobuf body counts like any other, so the flag is two
/// more bytes and everything steam-vent wrote stays exactly as it was.
pub fn remember_sign_in(frame: &mut BytesMut) -> Outgoing {
    let Some(kind) = frame.get(0..4) else { return Outgoing::Other };
    let kind = u32::from_le_bytes([kind[0], kind[1], kind[2], kind[3]]);
    if kind != (EMsg::k_EMsgClientLogon.value() as u32 | PROTOBUF) {
        return Outgoing::Other;
    }
    let body = frame
        .get(4..8)
        .map(|len| u32::from_le_bytes([len[0], len[1], len[2], len[3]]) as usize)
        .and_then(|header| header.checked_add(8))
        .and_then(|start| frame.get(start..));
    let Some(Ok(logon)) = body.map(CMsgClientLogon::parse_from_bytes) else { return Outgoing::Unreadable };
    if !logon.has_access_token() || logon.should_remember_password() {
        return Outgoing::AsItIs;
    }
    frame.extend_from_slice(&REMEMBER);
    Outgoing::Remembered
}

/// The same way out, with every sign-on asking to be remembered. Each one is
/// written to the log: whether Steam keeps a sign-in depends on it.
fn remembering<S>(sender: S) -> impl Sink<BytesMut, Error = NetworkError> + Send + 'static
where
    S: Sink<BytesMut, Error = NetworkError> + Send + 'static,
{
    sender.with(|mut frame: BytesMut| {
        match remember_sign_in(&mut frame) {
            Outgoing::Remembered => logbus::debug("steam", "signing on: asking Steam to remember this sign-in"),
            Outgoing::AsItIs => logbus::debug("steam", "signing on: nothing to add to the sign-on message"),
            Outgoing::Unreadable => logbus::warn(
                "steam",
                "couldn't read IdleKit's own sign-on message, so it went out without asking Steam to remember the sign-in; \
                 Steam may stop taking the saved sign-in when this connection ends",
            ),
            Outgoing::Other => {}
        }
        ready(Ok::<_, NetworkError>(frame))
    })
}

/// Opens the websocket to a Steam server: bytes out, bytes in. This is what
/// steam-vent does for its own connections, without writing TLS keys to a
/// file when `SSLKEYLOGFILE` is set.
async fn open(
    address: &str,
) -> Result<
    (
        impl Sink<BytesMut, Error = NetworkError> + Send + 'static,
        impl Stream<Item = Result<BytesMut, NetworkError>> + Send + 'static,
    ),
    NetworkError,
> {
    // rustls has to be told once which crypto code to use; a second telling is refused, harmlessly.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    let (socket, _) = tokio_tungstenite::connect_async(address).await?;
    let (write, read) = socket.split();
    Ok((
        write.with(|frame: BytesMut| ready(Ok::<_, NetworkError>(WsMessage::binary(frame)))),
        read.map_err(NetworkError::from).map_ok(WsMessage::into_data).map_ok(BytesMut::from),
    ))
}

/// The next server in the list, as an address to connect to.
fn address_of(servers: &ServerList) -> String {
    let address = servers.pick_ws();
    // The tests' stand-in for Steam runs on this machine and speaks without TLS.
    #[cfg(test)]
    let address = match address.strip_prefix("wss://127.0.0.1:") {
        Some(rest) => format!("ws://127.0.0.1:{rest}"),
        None => address,
    };
    address
}

/// Connects to the next of Steam's servers. Every connection IdleKit makes to
/// Steam starts here, so that every sign-on on it asks to be remembered.
pub async fn connect(servers: &ServerList) -> Result<UnAuthenticatedConnection, ConnectionError> {
    let (sender, receiver) = open(&address_of(servers)).await?;
    UnAuthenticatedConnection::from_sender_receiver(remembering(sender), receiver).await
}

#[cfg(test)]
mod tests {
    use super::super::standin::{saved_sign_in, Standin};
    use super::*;
    use steam_vent::{ConnectionTrait, EResult, LoginError, NetMessageHeader, RawNetMessage};
    use steam_vent_proto_steam::steammessages_auth_steamclient::CAuthentication_AccessToken_GenerateForApp_Request;
    use steam_vent_proto_steam::steammessages_base::CMsgProtoBufHeader;
    use steam_vent_proto_steam::steammessages_clientserver_login::{
        CMsgClientHeartBeat, CMsgClientHello, CMsgClientLogOff,
    };

    const SID: u64 = 76561197960265729;

    /// A sign-on as steam-vent 0.5 writes it for a saved sign-in.
    fn sign_on() -> CMsgClientLogon {
        let mut logon = CMsgClientLogon::new();
        logon.set_protocol_version(65580);
        logon.set_client_os_type(203);
        logon.set_account_name("someone".into());
        logon.set_supports_rate_limit_response(false);
        logon.obfuscated_private_ip.mut_or_insert_default().set_v4(0);
        logon.set_client_language(String::new());
        logon.set_machine_name(String::new());
        logon.set_steamguard_dont_remember_computer(false);
        logon.set_chat_mode(2);
        logon.set_access_token(saved_sign_in(SID, "a"));
        logon.set_client_package_version(1771);
        logon
    }

    /// The bytes steam-vent's own encoder sends for a message.
    fn wire<M: steam_vent::NetMessage>(message: M) -> BytesMut {
        let header = NetMessageHeader { session_id: 7, ..NetMessageHeader::default() };
        RawNetMessage::from_message(header, message).unwrap().into_bytes()
    }

    /// The sign-on steam-vent's own decoder reads back from those bytes.
    fn read_back(frame: BytesMut) -> CMsgClientLogon {
        RawNetMessage::read(frame).unwrap().into_message::<CMsgClientLogon>().unwrap()
    }

    #[test]
    fn a_sign_on_with_a_saved_sign_in_asks_to_be_remembered() {
        let mut frame = wire(sign_on());
        let before = frame.clone();
        assert!(!read_back(before.clone()).has_should_remember_password(), "steam-vent leaves it out");

        assert_eq!(remember_sign_in(&mut frame), Outgoing::Remembered);

        // Everything steam-vent wrote is still there, byte for byte, with the flag after it.
        assert_eq!(&frame[..before.len()], &before[..]);
        assert_eq!(&frame[before.len()..], &[0x40, 0x01]);
        // And read back, it is the same sign-on with the one field set.
        let mut expected = sign_on();
        expected.set_should_remember_password(true);
        assert_eq!(read_back(frame.clone()), expected);

        // Asked twice, it is added once.
        assert_eq!(remember_sign_in(&mut frame), Outgoing::AsItIs);
        assert_eq!(frame.len(), before.len() + 2);
    }

    #[test]
    fn every_other_message_goes_out_as_it_is() {
        let mut hello = CMsgClientHello::new();
        hello.set_protocol_version(65580);
        let mut web = CAuthentication_AccessToken_GenerateForApp_Request::new();
        web.set_refresh_token(saved_sign_in(SID, "a"));
        web.set_steamid(SID);
        // A request for a web sign-in carries the saved sign-in too, but is no sign-on.
        let mut header = CMsgProtoBufHeader::new();
        header.set_target_job_name("Authentication.GenerateAccessTokenForApp#1".into());
        header.set_jobid_source(3);
        let header = header.write_to_bytes().unwrap();
        let mut service = BytesMut::new();
        service.extend_from_slice(&(EMsg::k_EMsgServiceMethodCallFromClient.value() as u32 | PROTOBUF).to_le_bytes());
        service.extend_from_slice(&(header.len() as u32).to_le_bytes());
        service.extend_from_slice(&header);
        service.extend_from_slice(&web.write_to_bytes().unwrap());
        let frames = [
            wire(hello),
            wire(CMsgClientHeartBeat::new()),
            wire(CMsgClientLogOff::new()),
            service,
            BytesMut::new(),
            BytesMut::from(&[0x8a, 0x15][..]),
            // The sign-on's number without the protobuf mark is some other message.
            BytesMut::from(&[0x8a, 0x15, 0, 0, 0, 0, 0, 0][..]),
        ];
        for mut frame in frames {
            let before = frame.clone();
            assert_eq!(remember_sign_in(&mut frame), Outgoing::Other, "{before:02x?}");
            assert_eq!(frame, before);
        }
    }

    #[test]
    fn a_sign_on_with_nothing_to_remember_goes_out_as_it_is() {
        // Without a saved sign-in (steam-vent's anonymous sign-on) there is nothing to keep.
        let mut anonymous = sign_on();
        anonymous.clear_access_token();
        anonymous.set_account_name("anonymous".into());
        // One that asks already, as a later steam-vent might write it.
        let mut asking = sign_on();
        asking.set_should_remember_password(true);
        for logon in [anonymous, asking] {
            let mut frame = wire(logon.clone());
            let before = frame.clone();
            assert_eq!(remember_sign_in(&mut frame), Outgoing::AsItIs, "{logon:?}");
            assert_eq!(frame, before);
        }
        // "Don't remember" written out is still not asking: the last value in a message counts.
        let mut refusing = sign_on();
        refusing.set_should_remember_password(false);
        let mut frame = wire(refusing);
        assert_eq!(remember_sign_in(&mut frame), Outgoing::Remembered);
        assert!(read_back(frame).should_remember_password());
    }

    #[test]
    fn a_sign_on_that_cannot_be_read_goes_out_as_it_is() {
        let kind = (EMsg::k_EMsgClientLogon.value() as u32 | PROTOBUF).to_le_bytes();
        let cut_short = BytesMut::from(&kind[..]);
        // A header said to be longer than the whole message.
        let mut long_header = BytesMut::from(&kind[..]);
        long_header.extend_from_slice(&u32::MAX.to_le_bytes());
        long_header.extend_from_slice(&[1, 2, 3]);
        // A body that isn't a sign-on: a field cut off half way.
        let mut broken_body = BytesMut::from(&kind[..]);
        broken_body.extend_from_slice(&0u32.to_le_bytes());
        broken_body.extend_from_slice(&[0x0a, 0x7f, 0x01]);
        for mut frame in [cut_short, long_header, broken_body] {
            let before = frame.clone();
            assert_eq!(remember_sign_in(&mut frame), Outgoing::Unreadable, "{before:02x?}");
            assert_eq!(frame, before);
        }
    }

    /// Signs on to the stand-in with a saved sign-in and signs off again, as a
    /// short connection for a web sign-in does.
    async fn one_connection(conn: UnAuthenticatedConnection, token: &str) -> Result<(), ConnectionError> {
        let conn = conn.access("someone", token).await?;
        conn.send(CMsgClientLogOff::new()).await?;
        Ok(())
    }

    #[tokio::test]
    async fn a_saved_sign_in_is_still_taken_after_its_first_connection() {
        let steam = Standin::start().await;
        let token = saved_sign_in(SID, "kept");
        for round in 1..=3 {
            let conn = connect(&steam.servers()).await.unwrap();
            one_connection(conn, &token).await.unwrap_or_else(|e| panic!("connection {round}: {e}"));
            steam.ended(round).await;
        }
        let seen = steam.sign_ons();
        assert_eq!(seen.len(), 3);
        assert!(seen.iter().all(|s| s.remembered && s.accepted && s.account == "someone"), "{seen:?}");
    }

    /// What IdleKit 2.7 did, and what steam-vent 0.5 still does on its own:
    /// the same connection without this module's way out.
    #[tokio::test]
    async fn without_the_flag_the_stand_in_forgets_the_sign_in_as_steam_did() {
        let steam = Standin::start().await;
        let token = saved_sign_in(SID, "forgotten");
        let plain = || async {
            let (sender, receiver) = open(&address_of(&steam.servers())).await.unwrap();
            UnAuthenticatedConnection::from_sender_receiver(sender, receiver).await.unwrap()
        };
        // The first connection works, exactly as it did on the real account.
        one_connection(plain().await, &token).await.unwrap();
        steam.ended(1).await;
        // The next one is refused with the answer the log showed.
        let e = one_connection(plain().await, &token).await.unwrap_err();
        assert!(matches!(e, ConnectionError::LoginError(LoginError::Unknown(EResult::AccessDenied))), "{e:?}");
        let seen = steam.sign_ons();
        assert_eq!(seen.iter().map(|s| (s.remembered, s.accepted)).collect::<Vec<_>>(), [(false, true), (false, false)]);

        // A sign-in Steam has forgotten stays forgotten: asking to be remembered now is too late.
        let e = one_connection(connect(&steam.servers()).await.unwrap(), &token).await.unwrap_err();
        assert!(matches!(e, ConnectionError::LoginError(LoginError::Unknown(EResult::AccessDenied))), "{e:?}");
    }

    #[test]
    fn every_connection_to_steam_is_opened_here() {
        // steam-vent's own `connect` signs on without the flag. Nothing but
        // this file may open a connection to Steam.
        fn rust_files(dir: &std::path::Path, found: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    rust_files(&path, found);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    found.push(path);
                }
            }
        }
        let mut files = Vec::new();
        rust_files(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
        assert!(files.len() > 20, "found the source: {} files", files.len());
        let direct = ["UnAuthenticatedConnection::", "connect"].concat();
        let own = ["from_sender", "_receiver"].concat();
        for path in files {
            let source = std::fs::read_to_string(&path).unwrap();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            assert!(!source.contains(&direct), "{name} opens a connection to Steam around steam/remember.rs");
            if name != "remember.rs" {
                assert!(!source.contains(&own), "{name} hands steam-vent a connection of its own");
            }
        }
    }
}

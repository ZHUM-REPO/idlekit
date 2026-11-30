//! Signed-in Steam Community/Store web session (cookie-based) and the page
//! scrapers built on it: badge pages (card drops), licenses (refund window),
//! the games list fallback, and another player's achievement unlock times.
use crate::logbus;
use crate::net::Logged;
use super::webapi::OwnedGame;
use anyhow::{anyhow, bail, Context, Result};
use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime};
use rand::Rng;
use scraper::{ElementRef, Html};
use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const DOMAINS: [&str; 4] = [
    "steamcommunity.com",
    "store.steampowered.com",
    "help.steampowered.com",
    "checkout.steampowered.com",
];

pub struct WebSession {
    pub steam_id: String,
    pub session_id: String,
    pub client: reqwest::Client,
    /// Access token behind the cookie, when known (used for its expiry).
    pub access_token: String,
    /// The cookies, for a test to give them to a stand-in server too.
    #[cfg(test)]
    jar: Arc<reqwest::cookie::Jar>,
}

/// Normalise a pasted cookie: accepts `steamLoginSecure=...`, the raw value,
/// URL-encoded or not. Returns (steam_id, url-encoded cookie value, token).
pub fn parse_login_secure(input: &str) -> Result<(String, String, String)> {
    let mut v = input.trim().trim_matches('"').to_string();
    if let Some(rest) = v.strip_prefix("steamLoginSecure=") {
        v = rest.split(';').next().unwrap_or("").to_string();
    }
    let decoded = urlencoding::decode(&v).map(|c| c.into_owned()).unwrap_or_else(|_| v.clone());
    let (sid, token) = decoded
        .split_once("||")
        .ok_or_else(|| anyhow!("That doesn't look like a steamLoginSecure cookie (expected 7656…||token)"))?;
    if sid.len() != 17 || !sid.chars().all(|c| c.is_ascii_digit()) {
        bail!("The cookie does not start with a 17-digit SteamID");
    }
    let encoded = urlencoding::encode(&decoded).into_owned();
    Ok((sid.to_string(), encoded, token.to_string()))
}

fn random_session_id() -> String {
    use std::fmt::Write;
    let mut rng = rand::thread_rng();
    // Written into one text, not gathered from twelve small ones.
    let mut id = String::with_capacity(24);
    for _ in 0..12 {
        let _ = write!(id, "{:02x}", rng.gen::<u8>());
    }
    id
}

/// A page read that never got its answer (timed out, connection reset or
/// dropped, as happens on Wi-Fi) is tried again after these pauses, in seconds.
const NETWORK_RETRIES: [u64; 2] = [3, 8];

/// How Steam's market pages mark the queries they send (the order book, the
/// search): IdleKit's go out the same way.
const QUERY_HEADER: (&str, &str) = ("x-valve-request-type", "queryAction");

/// The page whose script asks for the market's data and queries: what
/// Chrome gives as their Referer.
const MARKET_PAGE: &str = "https://steamcommunity.com/market/";

/// What a request to Steam's community site is, for the headers Chrome
/// sends with it.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum How {
    /// A page opened by itself: the badges, a market page.
    Page,
    /// Data a page's script asks for: an inventory, the wallet, listings.
    Data,
    /// One of the market's queries (`…?q=<which>&qp=<about what>`).
    Query,
}

/// A request with the headers Chrome sends with that kind of request, on
/// top of the ones it sends with all of them ([`super::webapi::browser_headers`]).
fn shaped(request: reqwest::RequestBuilder, how: How) -> reqwest::RequestBuilder {
    use reqwest::header::{ACCEPT, REFERER};
    match how {
        How::Page => request
            .header(ACCEPT, "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7")
            .header("sec-fetch-dest", "document")
            .header("sec-fetch-mode", "navigate")
            .header("sec-fetch-site", "none")
            .header("sec-fetch-user", "?1")
            .header("upgrade-insecure-requests", "1"),
        How::Data | How::Query => {
            let request = request
                .header(ACCEPT, "*/*")
                .header(REFERER, MARKET_PAGE)
                .header("sec-fetch-dest", "empty")
                .header("sec-fetch-mode", "cors")
                .header("sec-fetch-site", "same-origin");
            if how == How::Query {
                request.header(QUERY_HEADER.0, QUERY_HEADER.1)
            } else {
                request.header("x-requested-with", "XMLHttpRequest")
            }
        }
    }
}

/// The headers whose values say who answered and why; of the others only
/// the names are written down.
const TELLING_HEADERS: [&str; 14] = [
    "server",
    "retry-after",
    "x-eresult",
    "x-error_message",
    "content-type",
    "content-length",
    "cache-control",
    "age",
    "via",
    "x-cache",
    "akamai-grn",
    "x-akamai-request-id",
    "x-request-id",
    "location",
];

/// What an answer Steam refused with says about itself, for the log: the
/// HTTP version, the values of [`TELLING_HEADERS`], the names of the other
/// headers (a cookie by its name, never its value) and the start of the
/// text, without its markup.
async fn refusal(resp: reqwest::Response) -> String {
    let version = format!("{:?}", resp.version());
    let mut told = Vec::new();
    let mut named = std::collections::BTreeSet::new();
    for (name, value) in resp.headers() {
        let name = name.as_str();
        let value = value.to_str().unwrap_or("?");
        if name == "set-cookie" {
            let cookie = value.split('=').next().unwrap_or("").trim();
            if !cookie.is_empty() {
                named.insert(format!("set-cookie {cookie}"));
            }
        } else if TELLING_HEADERS.contains(&name) {
            told.push(format!("{name}: {}", value.chars().take(100).collect::<String>()));
        } else {
            named.insert(name.to_string());
        }
    }
    let text = tokio::time::timeout(Duration::from_secs(5), resp.text()).await.ok().and_then(Result::ok).unwrap_or_default();
    let words = re!(r"\s+").replace_all(&re!(r"(?s)<(script|style)[^>]*>.*?</(script|style)>|<[^>]*>").replace_all(&text, " "), " ").trim().to_string();
    let start: String = words.chars().take(120).collect();
    let mut out = version;
    if !told.is_empty() {
        out.push_str(&format!("; {}", told.join("; ")));
    }
    if !named.is_empty() {
        out.push_str(&format!("; other headers: {}", named.into_iter().collect::<Vec<_>>().join(", ")));
    }
    out.push_str(&match (text.len(), start.is_empty()) {
        (0, _) => "; no text".to_string(),
        (n, true) => format!("; {n} B of markup"),
        (n, false) => format!("; {n} B: \"{start}{}\"", if words.chars().count() > 120 { "…" } else { "" }),
    });
    out
}

/// Which of the market's queries Steam was seen to answer without the
/// account's sign-in while it refused them with it (`true`), or to refuse
/// either way (`false`). Asked once per query and run; from then on a
/// query Steam answers without the sign-in goes out without it.
static WITHOUT_SIGN_IN: Mutex<BTreeMap<String, bool>> = Mutex::new(BTreeMap::new());

/// Which of the market's queries an address is: "Search", "Load"…
fn query_name(url: &str) -> Option<String> {
    reqwest::Url::parse(url).ok()?.query_pairs().find(|(k, _)| k == "q").map(|(_, v)| v.into_owned())
}

/// A client like a session's, with no sign-in: only the language cookie.
fn signed_out_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        let jar = Arc::new(reqwest::cookie::Jar::default());
        if let Ok(url) = "https://steamcommunity.com/".parse::<reqwest::Url>() {
            jar.add_cookie_str("Steam_Language=english; Domain=steamcommunity.com; Path=/", &url);
        }
        reqwest::Client::builder()
            .cookie_provider(jar)
            .user_agent(super::webapi::ua_browser())
            .default_headers(super::webapi::browser_headers())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .unwrap_or_default()
    })
}

/// An address on Steam's community site. A development build can be pointed
/// at a local stand-in instead (`IDLEKIT_TEST_COMMUNITY`), for trying the
/// market and trading without Steam; the installed app always asks Steam.
pub fn community_url(path: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(base) = std::env::var("IDLEKIT_TEST_COMMUNITY") {
        return format!("{}{path}", base.trim_end_matches('/'));
    }
    format!("https://steamcommunity.com{path}")
}

/// An address on Steam's Web API, with the same stand-in for development
/// builds (`IDLEKIT_TEST_API`).
pub fn api_url(path: &str) -> String {
    #[cfg(debug_assertions)]
    if let Ok(base) = std::env::var("IDLEKIT_TEST_API") {
        return format!("{}{path}", base.trim_end_matches('/'));
    }
    format!("{}{path}", super::webapi::API)
}

/// Steam answered, but not to this account: the page was shown to a visitor
/// who isn't signed in, or to someone else. The web session has ended.
#[derive(Debug)]
pub struct SessionEnded;

impl std::fmt::Display for SessionEnded {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Steam web session expired — reconnect this account's web session")
    }
}

impl std::error::Error for SessionEnded {}

/// Whether an error says the web session has ended, rather than that Steam or
/// the connection had trouble.
pub fn session_ended(e: &anyhow::Error) -> bool {
    e.chain().any(|c| c.is::<SessionEnded>())
}

/// Steam answered "too many requests" (HTTP 429), or had trouble of its own
/// (a 5xx): the status code.
#[derive(Debug)]
pub struct SteamBusy(pub u16);

impl std::fmt::Display for SteamBusy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.0 == 429 {
            f.write_str("Steam is rate-limiting requests (HTTP 429)")
        } else {
            write!(f, "Steam had trouble answering (HTTP {})", self.0)
        }
    }
}

impl std::error::Error for SteamBusy {}

/// The status code when an error is Steam's "too many requests" or a 5xx.
pub fn steam_busy(e: &anyhow::Error) -> Option<u16> {
    e.chain().find_map(|c| c.downcast_ref::<SteamBusy>()).map(|b| b.0)
}

/// Whether an error is the connection's: no answer came at all, even after
/// trying again.
pub fn connection_failed(e: &anyhow::Error) -> bool {
    e.chain().any(|c| c.is::<reqwest::Error>())
}

/// Why no answer came, when a request that failed may have reached Steam
/// all the same: it went out and nothing came back (the connection was cut,
/// the wait ran out, the answer broke off). `None` when no connection could
/// be made in the first place, and when Steam answered with a refusal of
/// its own. What was asked for may have been done: a purchase, an order or
/// an offer is then not to be called failed, nor sent again unlooked.
pub fn unanswered(e: &anyhow::Error) -> Option<String> {
    e.chain().find_map(|c| c.downcast_ref::<reqwest::Error>()).filter(|r| !r.is_connect() && !r.is_builder()).map(crate::net::reason)
}

/// A page of Steam's that says nobody is signed in, where an answer to a
/// form was expected: the session ended and nothing was done
/// ([`SessionEnded`]). Told apart from an answer that says nothing either
/// way, which leaves a purchase or an offer unsure.
pub fn signed_out(text: &str) -> Result<()> {
    if !text.trim_start().starts_with('{') && shown_to(text) == ShownTo::NobodySignedIn {
        return Err(SessionEnded.into());
    }
    Ok(())
}

/// Who a community page was shown to, from the `g_steamID` every page sets.
#[derive(Debug, PartialEq)]
pub enum ShownTo {
    Account(String),
    /// `g_steamID = false`: a visitor who isn't signed in.
    NobodySignedIn,
    /// No `g_steamID` at all: not one of Steam's normal pages (an outage or
    /// maintenance notice, or something in between).
    Unknown,
}

pub fn shown_to(html: &str) -> ShownTo {
    if let Some(id) = logged_in_as(html) {
        ShownTo::Account(id)
    } else if re!(r"g_steamID\s*=\s*false").is_match(html) {
        ShownTo::NobodySignedIn
    } else {
        ShownTo::Unknown
    }
}

/// Steam's "Sorry! An error was encountered while processing your request"
/// page. It comes with an "OK" status, so only its text gives it away.
pub fn is_error_page(html: &str) -> bool {
    html.to_ascii_lowercase().contains("error was encountered while processing your request")
}

impl WebSession {
    pub fn from_access_token(steam_id: &str, access_token: &str) -> Result<Self> {
        let value = urlencoding::encode(&format!("{steam_id}||{access_token}")).into_owned();
        Self::build(steam_id, &value, access_token)
    }

    pub fn from_cookie(cookie: &str) -> Result<Self> {
        let (steam_id, value, token) = parse_login_secure(cookie)?;
        Self::build(&steam_id, &value, &token)
    }

    fn build(steam_id: &str, login_secure: &str, access_token: &str) -> Result<Self> {
        let jar = Arc::new(reqwest::cookie::Jar::default());
        let session_id = random_session_id();
        for domain in DOMAINS {
            let url: reqwest::Url = format!("https://{domain}/").parse()?;
            jar.add_cookie_str(
                &format!("steamLoginSecure={login_secure}; Domain={domain}; Path=/; Secure; HttpOnly"),
                &url,
            );
            jar.add_cookie_str(&format!("sessionid={session_id}; Domain={domain}; Path=/; Secure"), &url);
            jar.add_cookie_str(&format!("Steam_Language=english; Domain={domain}; Path=/"), &url);
        }
        let client = reqwest::Client::builder()
            .cookie_provider(Arc::clone(&jar))
            .user_agent(super::webapi::ua_browser())
            .default_headers(super::webapi::browser_headers())
            // A connection that can't be opened fails in seconds, not at the end of the 30.
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()?;
        Ok(Self {
            steam_id: steam_id.to_string(),
            session_id,
            client,
            access_token: access_token.to_string(),
            #[cfg(test)]
            jar,
        })
    }

    pub fn profile_url(&self) -> String {
        format!("https://steamcommunity.com/profiles/{}", self.steam_id)
    }

    /// GET a page as text, as Chrome opens a page. Tries again when the
    /// connection fails on the way (timed out, reset), and with growing
    /// pauses when Steam answers 429 or a 5xx.
    pub async fn get_text(&self, url: &str) -> Result<String> {
        self.fetch_text(url, true, How::Page).await
    }

    /// GET data a page's script asks for (an inventory, listings), the way
    /// the script asks, with the same waits as [`get_text`](Self::get_text).
    pub async fn get_data(&self, url: &str) -> Result<String> {
        self.fetch_text(url, true, How::Data).await
    }

    /// GET data as [`get_data`](Self::get_data) does, except that "too many
    /// requests" or a 5xx comes straight back, as [`SteamBusy`].
    pub async fn get_data_or_busy(&self, url: &str) -> Result<String> {
        self.fetch_text(url, false, How::Data).await
    }

    /// GET one of the market's queries (`…?q=<which>&qp=<about what>`), marked
    /// the way Steam's own market pages mark theirs. "Too many requests" or
    /// a 5xx comes straight back, as [`SteamBusy`].
    ///
    /// The first time Steam refuses a query with "too many requests" in a
    /// run, it is asked once more without the account's sign-in, as a
    /// visitor's browser would ask, and the log says how Steam answered. When
    /// that answer comes, it is used, and that query goes out without the
    /// sign-in from then on: what the market's queries ask about (items,
    /// listings, prices) is the same for everyone.
    pub async fn get_query_or_busy(&self, url: &str) -> Result<String> {
        self.fetch_text(url, false, How::Query).await
    }

    async fn fetch_text(&self, url: &str, wait_when_busy: bool, how: How) -> Result<String> {
        // The address as it may be written down: no query, no profile name.
        let place = reqwest::Url::parse(url).map(|u| crate::net::place(&u)).unwrap_or_else(|_| "a Steam page".into());
        let name = if how == How::Query { query_name(url) } else { None };
        let mut delay = 4u64;
        let mut busy = 0;
        let mut dropped = 0;
        loop {
            let signed_out = name.as_ref().is_some_and(|n| WITHOUT_SIGN_IN.lock().map(|m| m.get(n) == Some(&true)).unwrap_or(false));
            let client = if signed_out { signed_out_client() } else { &self.client };
            let request = shaped(client.get(url), how);
            let resp = match request.logged().await {
                Ok(resp) => resp,
                Err(e) if dropped < NETWORK_RETRIES.len() && worth_another_try(&e) => {
                    let wait = NETWORK_RETRIES[dropped];
                    logbus::info(
                        "net",
                        format!("{place}: no answer ({}); trying again in {wait} s ({} of {})", crate::net::reason(&e), dropped + 1, NETWORK_RETRIES.len()),
                    );
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                    dropped += 1;
                    continue;
                }
                Err(e) => {
                    let why = crate::net::reason(&e);
                    if dropped > 0 {
                        logbus::warn("net", format!("{place}: still no answer after {} more tries ({why}); giving up", dropped));
                    }
                    return Err(anyhow::Error::new(e.without_url())).with_context(|| format!("GET {place}"));
                }
            };
            let status = resp.status();
            if status.as_u16() == 429 || status.is_server_error() {
                let code = status.as_u16();
                logbus::info("net", format!("{place}: Steam answered HTTP {code}{}: {}", if signed_out { " without the sign-in" } else { "" }, refusal(resp).await));
                if code == 429 && !signed_out {
                    if let Some(name) = &name {
                        if let Some(text) = self.try_without_sign_in(url, name, &place).await {
                            return Ok(text);
                        }
                    }
                }
                if !wait_when_busy {
                    return Err(SteamBusy(code).into());
                }
                if busy == 3 {
                    logbus::warn("net", format!("{place}: Steam still answers HTTP {} after 3 pauses; giving up", status.as_u16()));
                    bail!("Steam is rate-limiting requests (HTTP {status}); try again later");
                }
                busy += 1;
                logbus::info(
                    "net",
                    format!("{place}: Steam answered HTTP {}; waiting {delay} s before trying again ({busy} of 3)", status.as_u16()),
                );
                tokio::time::sleep(Duration::from_secs(delay)).await;
                delay *= 3;
                continue;
            }
            if !status.is_success() {
                logbus::debug("net", format!("{place}: Steam answered HTTP {}: {}", status.as_u16(), refusal(resp).await));
                return Err(anyhow!("HTTP {status}")).with_context(|| format!("GET {place}"));
            }
            match resp.text().await {
                Ok(text) => return Ok(text),
                // Cut off half way through: the same as never answered.
                Err(e) if dropped < NETWORK_RETRIES.len() && worth_another_try(&e) => {
                    let wait = NETWORK_RETRIES[dropped];
                    logbus::info(
                        "net",
                        format!("{place}: the answer was cut off ({}); trying again in {wait} s ({} of {})", crate::net::reason(&e), dropped + 1, NETWORK_RETRIES.len()),
                    );
                    tokio::time::sleep(Duration::from_secs(wait)).await;
                    dropped += 1;
                }
                Err(e) => return Err(anyhow::Error::new(e.without_url())).with_context(|| format!("GET {place}")),
            }
        }
    }

    /// The first time in a run that Steam refuses one of the market's queries
    /// with "too many requests": the same query once more without the
    /// account's sign-in. The answer's text when Steam gave one, remembering
    /// that this query goes without the sign-in from now on.
    async fn try_without_sign_in(&self, url: &str, name: &str, place: &str) -> Option<String> {
        {
            let mut asked = WITHOUT_SIGN_IN.lock().ok()?;
            if asked.contains_key(name) {
                return None;
            }
            // Asked once, whatever comes of it.
            asked.insert(name.to_string(), false);
        }
        logbus::info("net", format!("{place}: asking Steam's {name} query once more without this account's sign-in, to see whether it is the sign-in Steam refuses"));
        let resp = match shaped(signed_out_client().get(url), How::Query).logged().await {
            Ok(resp) => resp,
            Err(e) => {
                logbus::info("net", format!("{place}: no answer without the sign-in either ({})", crate::net::reason(&e)));
                return None;
            }
        };
        let status = resp.status().as_u16();
        if status != 200 {
            logbus::info("net", format!("{place}: Steam refuses it without the sign-in too, HTTP {status}: {}", refusal(resp).await));
            return None;
        }
        let text = resp.text().await.ok()?;
        if let Ok(mut asked) = WITHOUT_SIGN_IN.lock() {
            asked.insert(name.to_string(), true);
        }
        logbus::warn(
            "net",
            format!("{place}: Steam answers the {name} query without this account's sign-in (HTTP 200) and refuses it with the sign-in (HTTP 429); {name} queries go out without the sign-in from now on"),
        );
        Some(text)
    }

    /// POSTs a form the way Steam's own pages do, with the page it would come
    /// from as the Referer, and gives back the status and the answer's text.
    /// Never sent twice by itself: buying, selling and trading must not
    /// repeat. "Too many requests" comes back as [`SteamBusy`], and an answer
    /// that says nobody is signed in as [`SessionEnded`].
    pub async fn post_form(&self, url: &str, referer: &str, form: &[(&str, &str)]) -> Result<(u16, String)> {
        let place = reqwest::Url::parse(url).map(|u| crate::net::place(&u)).unwrap_or_else(|_| "a Steam page".into());
        let resp = self
            .client
            .post(url)
            .header("Referer", referer)
            .header("Origin", "https://steamcommunity.com")
            .header(reqwest::header::ACCEPT, "*/*")
            .header("sec-fetch-dest", "empty")
            .header("sec-fetch-mode", "cors")
            .header("sec-fetch-site", "same-origin")
            .form(form)
            .logged()
            .await
            .map_err(|e| anyhow::Error::new(e.without_url()))
            .with_context(|| format!("POST {place}"))?;
        let status = resp.status().as_u16();
        if status == 429 {
            logbus::info("net", format!("{place}: Steam answered HTTP 429: {}", refusal(resp).await));
            return Err(SteamBusy(status).into());
        }
        if status == 401 || status == 403 {
            logbus::info("net", format!("{place}: Steam answered HTTP {status}: {}", refusal(resp).await));
            return Err(SessionEnded.into());
        }
        let text = resp.text().await.map_err(|e| anyhow::Error::new(e.without_url())).with_context(|| format!("POST {place}"))?;
        Ok((status, text))
    }

    /// Checks a page was shown to this account, signed in. Shown to nobody or
    /// to someone else, the session has ended ([`SessionEnded`]); Steam's
    /// error page or a page that isn't one of Steam's normal ones is trouble
    /// on Steam's side, and an error of its own.
    fn shown_to_me(&self, html: &str, what: &str) -> Result<()> {
        match shown_to(html) {
            ShownTo::Account(id) if id == self.steam_id => {}
            ShownTo::Account(_) | ShownTo::NobodySignedIn => return Err(SessionEnded.into()),
            ShownTo::Unknown => bail!("Steam sent a page IdleKit doesn't recognize instead of {what} (it may be down for maintenance)"),
        }
        if is_error_page(html) {
            bail!("Steam sent its \"An error was encountered\" page instead of {what}");
        }
        Ok(())
    }

    /// Every game on the badge pages. Fails, rather than leave games out,
    /// when a page that should list some comes back without them.
    pub async fn badges(&self) -> Result<Vec<BadgeGame>> {
        let mut all = Vec::new();
        let mut page = 1u32;
        // The highest page number seen so far: the last page doesn't link to itself.
        let mut last = 1u32;
        loop {
            let html = self
                .get_text(&format!("{}/badges/?l=english&p={page}", self.profile_url()))
                .await?;
            self.shown_to_me(&html, &format!("badge page {page}"))?;
            let parsed = parse_badges_page(&html);
            if page > 1 && parsed.rows == 0 {
                bail!("Steam's badge page {page} came back empty");
            }
            all.extend(parsed.games);
            last = last.max(parsed.max_page);
            if page >= last || page >= 50 {
                break;
            }
            page += 1;
            tokio::time::sleep(Duration::from_millis(600)).await;
        }
        Ok(all)
    }

    /// One game's card drops. Only a page that says how many drops are left
    /// counts: anything else is an error, never "none left".
    pub async fn gamecard(&self, appid: u32) -> Result<BadgeGame> {
        let html = self
            .get_text(&format!("{}/gamecards/{appid}/?l=english", self.profile_url()))
            .await?;
        self.shown_to_me(&html, "the game's card page")?;
        let mut g = parse_gamecard_page(&html).ok_or_else(|| anyhow!("Steam's card page for the game didn't say how many drops are left"))?;
        g.appid = appid;
        Ok(g)
    }

    /// Whether Steam answers this session normally, from the first badge
    /// page: tells a page of one game that keeps failing from Steam (or the
    /// connection) having trouble.
    pub async fn answers(&self) -> Result<()> {
        let html = self.get_text(&format!("{}/badges/?l=english", self.profile_url())).await?;
        self.shown_to_me(&html, "the badge page")
    }

    pub async fn licenses(&self) -> Result<Vec<License>> {
        let html = self
            .get_text("https://store.steampowered.com/account/licenses/?l=english")
            .await?;
        Ok(parse_licenses_page(&html))
    }

    pub async fn games_from_profile(&self) -> Result<Vec<OwnedGame>> {
        let html = self
            .get_text(&format!("{}/games/?tab=all&l=english", self.profile_url()))
            .await?;
        parse_games_page(&html)
    }

    /// Ensure the session is still signed in (cheap check on the badges page).
    pub async fn verify(&self) -> Result<()> {
        let html = self
            .get_text(&format!("{}/badges/?l=english", self.profile_url()))
            .await?;
        match shown_to(&html) {
            ShownTo::Account(id) if id == self.steam_id => Ok(()),
            ShownTo::Account(other) => bail!("This cookie belongs to a different account ({other})"),
            // Shown to nobody: the session has ended, and a new one may help.
            ShownTo::NobodySignedIn => Err(SessionEnded.into()),
            ShownTo::Unknown => bail!("Steam sent a page IdleKit doesn't recognize (it may be down for maintenance); try again in a while"),
        }
    }
}

/// Whether a request that failed on the way is worth sending again: a
/// connection that couldn't be opened or that dropped. Not a request that
/// could never work (a bad address, a redirect loop), and not one a server
/// took the whole 30 seconds over: that would only be waited on again.
fn worth_another_try(e: &reqwest::Error) -> bool {
    if e.is_builder() || e.is_redirect() {
        return false;
    }
    e.is_connect() || !e.is_timeout()
}

/// Another player's unlock order/timing for a game, from their public profile.
pub async fn profile_unlock_times(
    http: &reqwest::Client,
    profile: &str,
    appid: u32,
) -> Result<Vec<(String, i64)>> {
    let base = profile_base_url(profile)?;
    let url = format!("{base}/stats/{appid}/achievements/?l=english");
    let resp = http.get(&url).logged().await?;
    if !resp.status().is_success() {
        // The profile's address is someone else's: only its place is named.
        let place = reqwest::Url::parse(&url).map(|u| crate::net::place(&u)).unwrap_or_default();
        bail!("HTTP {} loading {place}", resp.status());
    }
    let html = resp.text().await?;
    let list = parse_profile_achievements(&html, chrono::Local::now().year());
    if list.is_empty() {
        bail!("No unlocked achievements found — the profile or its game details may be private");
    }
    Ok(list)
}

/// Accepts a profile URL, vanity name or 17-digit SteamID.
pub fn profile_base_url(input: &str) -> Result<String> {
    let s = input.trim().trim_end_matches('/');
    if let Some(caps) = re!(r"steamcommunity\.com/(id|profiles)/([^/?#]+)").captures(s) {
        return Ok(format!("https://steamcommunity.com/{}/{}", &caps[1], &caps[2]));
    }
    if s.len() == 17 && s.chars().all(|c| c.is_ascii_digit()) {
        return Ok(format!("https://steamcommunity.com/profiles/{s}"));
    }
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Ok(format!("https://steamcommunity.com/id/{s}"));
    }
    bail!("Enter a Steam profile URL, custom URL name or SteamID64")
}

// ---------------------------------------------------------------- parsers --

fn text_of(el: ElementRef) -> String {
    el.text().collect::<Vec<_>>().join(" ").replace('\u{a0}', " ")
}

fn squash(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BadgeGame {
    pub appid: u32,
    pub name: String,
    pub drops_remaining: u32,
    pub playtime_hours: f64,
}

pub struct BadgesPage {
    pub games: Vec<BadgeGame>,
    /// Every badge row on the page, games' or not: a page with none at all
    /// where some were expected came back broken.
    pub rows: usize,
    pub max_page: u32,
}

fn logged_in_as(html: &str) -> Option<String> {
    re!(r#"g_steamID\s*=\s*"(\d{17})""#)
        .captures(html)
        .map(|c| c[1].to_string())
}

/// The drops left, from "3 card drops remaining" or "No card drops
/// remaining"; nothing when the text says neither.
fn parse_drops(t: &str) -> Option<u32> {
    if let Some(c) = re!(r"(\d+)\s+card drops?\s+remaining").captures(t) {
        return c[1].parse().ok();
    }
    re!(r"(?i)\bno\s+card\s+drops?\s+remaining").is_match(t).then_some(0)
}

fn drops_from_text(t: &str) -> u32 {
    parse_drops(t).unwrap_or(0)
}

fn hours_from_text(t: &str) -> f64 {
    re!(r"([\d,]+(?:\.\d+)?)\s+hrs?\s+on record")
        .captures(t)
        .and_then(|c| c[1].replace(',', "").parse().ok())
        .unwrap_or(0.0)
}

pub fn parse_badges_page(html: &str) -> BadgesPage {
    let doc = Html::parse_document(html);
    let appid_re = re!(r"/gamecards/(\d+)");
    let mut games = Vec::new();
    let mut rows = 0;
    for row in doc.select(sel!("div.badge_row")) {
        rows += 1;
        let Some(href) = row
            .select(sel!("a.badge_row_overlay"))
            .next()
            .and_then(|a| a.value().attr("href"))
        else {
            continue;
        };
        let Some(appid) = appid_re.captures(href).and_then(|c| c[1].parse::<u32>().ok()) else {
            continue; // community/event badges have no app
        };
        // A game's foil badge has a row of its own (…/gamecards/730/?border=1)
        // that never shows card drops. Left in, it would stand for the game
        // wherever one row per game is expected, and report no drops left.
        if href.contains("border=1") {
            continue;
        }
        let drops = row
            .select(sel!(".progress_info_bold"))
            .next()
            .map(|e| drops_from_text(&text_of(e)))
            .unwrap_or(0);
        let hours = row
            .select(sel!(".badge_title_stats_playtime"))
            .next()
            .map(|e| hours_from_text(&text_of(e)))
            .unwrap_or(0.0);
        let name = row
            .select(sel!(".badge_title"))
            .next()
            .map(|e| {
                let full = text_of(e);
                squash(&full.replace("View details", ""))
            })
            .unwrap_or_default();
        games.push(BadgeGame { appid, name, drops_remaining: drops, playtime_hours: hours });
    }
    let max_page = doc
        .select(sel!("a.pagelink"))
        .filter_map(|a| text_of(a).trim().parse::<u32>().ok())
        .max()
        .unwrap_or(1)
        .max(1);
    BadgesPage { games, rows, max_page }
}

/// A game's card page. Nothing when the page doesn't say how many drops are
/// left: Steam's error page, or a page cut short, must never read as "none
/// left".
pub fn parse_gamecard_page(html: &str) -> Option<BadgeGame> {
    let doc = Html::parse_document(html);
    let drops = doc
        .select(sel!(".progress_info_bold"))
        .next()
        .and_then(|e| parse_drops(&text_of(e)))?;
    let hours = doc
        .select(sel!(".badge_title_stats_playtime"))
        .next()
        .map(|e| hours_from_text(&text_of(e)))
        .unwrap_or(0.0);
    let name = doc
        .select(sel!(".badge_title"))
        .next()
        .map(|e| squash(&text_of(e).replace("View details", "")))
        .unwrap_or_default();
    Some(BadgeGame { appid: 0, name, drops_remaining: drops, playtime_hours: hours })
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct License {
    pub date: NaiveDate,
    pub name: String,
    pub acquisition: String,
}

pub fn parse_date_loose(s: &str) -> Option<NaiveDate> {
    let s = squash(&s.replace('\u{a0}', " "));
    for fmt in ["%d %b, %Y", "%b %d, %Y", "%d %B, %Y", "%B %d, %Y", "%d %b %Y", "%Y-%m-%d"] {
        if let Ok(d) = NaiveDate::parse_from_str(&s, fmt) {
            return Some(d);
        }
    }
    None
}

pub fn parse_licenses_page(html: &str) -> Vec<License> {
    let doc = Html::parse_document(html);
    let mut out = Vec::new();
    for tr in doc.select(sel!("table.account_table tr")) {
        let Some(date) = tr
            .select(sel!("td.license_date_col"))
            .next()
            .and_then(|td| parse_date_loose(&text_of(td)))
        else {
            continue;
        };
        let tds: Vec<ElementRef> = tr.select(sel!("td")).collect();
        let Some(item) = tds.get(1) else { continue };
        let remove_text: String = item
            .select(sel!(".free_license_remove_link"))
            .map(text_of)
            .collect::<Vec<_>>()
            .join(" ");
        let mut name = squash(&text_of(*item));
        let remove_text = squash(&remove_text);
        if !remove_text.is_empty() {
            name = squash(&name.replacen(&remove_text, "", 1));
        }
        let acquisition = tds.get(2).map(|t| squash(&text_of(*t))).unwrap_or_default();
        out.push(License { date, name, acquisition });
    }
    out
}

fn normalize_title(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Words that may follow a game's name in a package/license name without
/// making it a different game ("Hades Standard Edition" vs "Hades II").
const EDITION_WORDS: &[&str] = &[
    "standard", "edition", "deluxe", "digital", "commercial", "license", "retail", "steam", "store",
    "package", "complete", "goty", "game", "of", "the", "year", "bundle", "ultimate", "gold", "pack",
    "limited", "free", "weekend", "key", "base", "full", "version", "pc", "special", "premium",
];

fn same_game(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    match long.strip_prefix(short).and_then(|rest| rest.strip_prefix(' ')) {
        Some(rest) => rest.split_whitespace().all(|w| EDITION_WORDS.contains(&w)),
        None => false,
    }
}

/// Heuristic refund check: a license for this game in the last 14 days, and
/// under 2 hours on record. Matching is by name since the licenses page has no app ids.
pub fn likely_refundable(game_name: &str, playtime_hours: f64, licenses: &[License], today: NaiveDate) -> bool {
    if playtime_hours >= 2.0 || game_name.is_empty() {
        return false;
    }
    let g = normalize_title(game_name);
    licenses.iter().any(|l| {
        let age = (today - l.date).num_days();
        if !(0..=14).contains(&age) {
            return false;
        }
        if l.acquisition.to_lowercase().contains("complimentary") {
            return false;
        }
        same_game(&normalize_title(&l.name), &g)
    })
}

pub fn parse_games_page(html: &str) -> Result<Vec<OwnedGame>> {
    let doc = Html::parse_document(html);
    let raw = doc
        .select(sel!("[data-profile-gameslist]"))
        .next()
        .and_then(|e| e.value().attr("data-profile-gameslist"))
        .map(str::to_string)
        .or_else(|| {
            // Older layout: var rgGames = [...];
            re!(r"(?s)var rgGames\s*=\s*(\[.*?\]);")
                .captures(html)
                .map(|c| format!("{{\"rgGames\":{}}}", &c[1]))
        })
        .ok_or_else(|| anyhow!("games list not found on profile page (is it private?)"))?;
    let v: serde_json::Value = serde_json::from_str(&raw).context("games list JSON")?;
    let list = v
        .get("rgGames")
        .and_then(|g| g.as_array())
        .cloned()
        .unwrap_or_default();
    Ok(list
        .iter()
        .filter_map(|g| {
            // A number that isn't an app's is left out, not cut down to one that is.
            let appid = u32::try_from(g.get("appid")?.as_u64()?).ok()?;
            let minutes = match g.get("playtime_forever") {
                Some(serde_json::Value::Number(n)) => n.as_u64().unwrap_or(0),
                // Old layout gives "hours_forever": "1,234.5"
                _ => g
                    .get("hours_forever")
                    .and_then(|h| h.as_str())
                    .and_then(|h| h.replace(',', "").parse::<f64>().ok())
                    .map(|h| (h * 60.0) as u64)
                    .unwrap_or(0),
            };
            Some(OwnedGame {
                appid,
                name: g.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string(),
                playtime_minutes: u32::try_from(minutes).unwrap_or(u32::MAX),
                icon_hash: g.get("img_icon_url").and_then(|n| n.as_str()).unwrap_or("").to_string(),
                has_stats: false,
                last_played: g.get("rtime_last_played").and_then(|n| n.as_u64()).and_then(|t| u32::try_from(t).ok()).unwrap_or(0),
            })
        })
        .collect())
}

/// Parse "Unlocked 5 Mar, 2024 @ 10:41pm" (and the US/no-year variants).
pub fn parse_unlock_time(text: &str, current_year: i32) -> Option<NaiveDateTime> {
    let t = squash(&text.replace('\u{a0}', " "));
    let t = t.trim_start_matches("Unlocked").trim();
    let (date_part, time_part) = t.split_once('@')?;
    let date_part = date_part.trim();
    let time = NaiveTime::parse_from_str(&time_part.trim().to_lowercase(), "%I:%M%P")
        .or_else(|_| NaiveTime::parse_from_str(time_part.trim(), "%H:%M"))
        .ok()?;
    let date = parse_date_loose(date_part).or_else(|| {
        let with_year = format!("{date_part}, {current_year}");
        parse_date_loose(&with_year)
    })?;
    Some(date.and_time(time))
}

/// Returns (achievement display name, seconds since the first unlock), oldest first.
pub fn parse_profile_achievements(html: &str, current_year: i32) -> Vec<(String, i64)> {
    let doc = Html::parse_document(html);
    let mut rows: Vec<(String, NaiveDateTime)> = Vec::new();
    for row in doc.select(sel!(".achieveRow")) {
        let Some(time) = row
            .select(sel!(".achieveUnlockTime"))
            .next()
            .and_then(|e| parse_unlock_time(&text_of(e), current_year))
        else {
            continue;
        };
        let name = row
            .select(sel!(".achieveTxt h3"))
            .next()
            .map(|e| squash(&text_of(e)))
            .unwrap_or_default();
        if !name.is_empty() {
            rows.push((name, time));
        }
    }
    rows.sort_by_key(|(_, t)| *t);
    let Some(first) = rows.first().map(|(_, t)| *t) else { return vec![] };
    rows.into_iter()
        .map(|(n, t)| (n, (t - first).num_seconds()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sign_in_page_instead_of_an_answer_is_the_session_ending() {
        assert!(session_ended(&signed_out("<html><script>g_steamID = false;</script></html>").unwrap_err()));
        assert!(signed_out(r#"{"wallet_info":{}}"#).is_ok());
        assert!(signed_out(r#" {"strError":"g_steamID = false"}"#).is_ok(), "an answer is an answer, whatever it quotes");
        assert!(signed_out("<html>502 Bad Gateway</html>").is_ok(), "a gateway's page says nothing about the session");
        assert!(signed_out("").is_ok());
    }

    /// A stand-in that takes one connection, reads what is sent and hangs up
    /// without a word: what a purchase meets when the answer is lost.
    fn hangs_up() -> String {
        use std::io::Read;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/market/buylisting/1", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            if let Ok((mut socket, _)) = listener.accept() {
                let _ = socket.read(&mut [0u8; 4096]);
            }
        });
        address
    }

    #[tokio::test]
    async fn a_request_that_went_out_and_got_no_answer_may_have_arrived() {
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        // Sent, then the line went dead: Steam may have done what was asked.
        let cut = client.post(hangs_up()).body("subtotal=7485").send().await.unwrap_err();
        let cut = anyhow::Error::new(cut.without_url()).context("POST 127.0.0.1/market/buylisting/…");
        let why = unanswered(&cut).expect("a request that went out may have arrived");
        assert!(why.starts_with("the connection was lost") && !why.contains("://") && !why.contains("127.0.0.1"), "{why}");
        // Nobody listening: it never left, so nothing was done.
        let nobody = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}/", listener.local_addr().unwrap())
        };
        let refused = client.post(nobody).send().await.unwrap_err();
        assert_eq!(unanswered(&anyhow::Error::new(refused.without_url()).context("POST")), None);
        // Steam's own refusals are answers.
        assert_eq!(unanswered(&SteamBusy(429).into()), None);
        assert_eq!(unanswered(&SessionEnded.into()), None);
        assert_eq!(unanswered(&anyhow!("That isn't a listing's number")), None);
    }

    const BADGES: &str = r#"<html><script>g_steamID = "76561197960265729";</script>
<div class="badges_sheet">
 <div class="badge_row is_link">
  <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/gamecards/730/"></a>
  <div class="badge_title_stats_playtime">&nbsp;1,234.5 hrs on record</div>
  <span class="progress_info_bold">3 card drops remaining</span>
  <div class="badge_title">Counter-Strike 2&nbsp;<span class="badge_view_details">View details</span></div>
 </div>
 <div class="badge_row is_link">
  <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/gamecards/440/"></a>
  <div class="badge_title_stats_playtime">0.4 hrs on record</div>
  <span class="progress_info_bold">1 card drop remaining</span>
  <div class="badge_title">Team Fortress 2 <span class="badge_view_details">View details</span></div>
 </div>
 <div class="badge_row is_link">
  <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/gamecards/570/"></a>
  <span class="progress_info_bold">No card drops remaining</span>
  <div class="badge_title">Dota 2</div>
 </div>
 <div class="badge_row is_link">
  <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/badges/13"></a>
  <div class="badge_title">Years of Service</div>
 </div>
</div>
<div class="pageLinks"><a class="pagelink" href="?p=2">2</a><a class="pagelink" href="?p=3">3</a></div></html>"#;

    #[test]
    fn foil_badge_rows_do_not_stand_in_for_the_game() {
        let html = r#"<html><script>g_steamID = "76561197960265729";</script>
<div class="badge_row is_link">
 <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/gamecards/730/"></a>
 <span class="progress_info_bold">3 card drops remaining</span>
 <div class="badge_title">Counter-Strike 2</div>
</div>
<div class="badge_row is_link">
 <a class="badge_row_overlay" href="https://steamcommunity.com/id/me/gamecards/730/?border=1"></a>
 <div class="badge_title">Counter-Strike 2 Foil Badge</div>
</div></html>"#;
        let games = parse_badges_page(html).games;
        assert_eq!(games.len(), 1);
        assert_eq!((games[0].appid, games[0].drops_remaining), (730, 3));
    }

    #[test]
    fn badges_page() {
        let p = parse_badges_page(BADGES);
        assert_eq!(shown_to(BADGES), ShownTo::Account("76561197960265729".into()));
        assert_eq!(p.max_page, 3);
        assert_eq!(p.games.len(), 3);
        assert_eq!(
            p.games[0],
            BadgeGame { appid: 730, name: "Counter-Strike 2".into(), drops_remaining: 3, playtime_hours: 1234.5 }
        );
        assert_eq!(p.games[1].drops_remaining, 1);
        assert_eq!(p.games[1].name, "Team Fortress 2");
        assert_eq!(p.games[2].drops_remaining, 0);
    }

    #[test]
    fn logged_out_page() {
        let html = r#"<script>g_steamID = false;</script>"#;
        assert_eq!(shown_to(html), ShownTo::NobodySignedIn);
        assert_eq!(parse_badges_page(html).max_page, 1);
    }

    #[tokio::test]
    async fn a_page_cut_off_on_the_way_is_asked_for_again() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            // The first time, hang up without an answer, as a dropped Wi-Fi connection does.
            let (first, _) = listener.accept().await.unwrap();
            drop(first);
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut request = [0u8; 2048];
                let _ = socket.read(&mut request).await;
                let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\nConnection: close\r\n\r\npage").await;
            }
        });
        let ws = WebSession::from_access_token("76561197960265729", "x.y.z").unwrap();
        let started = std::time::Instant::now();
        assert_eq!(ws.get_text(&format!("http://{addr}/badges/")).await.unwrap(), "page");
        assert!(started.elapsed() >= Duration::from_secs(NETWORK_RETRIES[0]), "asked again after a pause");
    }

    /// A stand-in for Steam's community site that refuses the market's
    /// queries sent with a sign-in, answers those sent without one (except
    /// `q=Refused`, refused either way), and writes down how each request
    /// came: (path and query, signed in, the headers asked about).
    async fn edge() -> (std::net::SocketAddr, Arc<Mutex<Vec<(String, bool, String)>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut head = Vec::new();
                let mut byte = [0u8; 1024];
                while !head.ends_with(b"\r\n\r\n") {
                    match socket.read(&mut byte).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => head.extend_from_slice(&byte[..n]),
                    }
                }
                let head = String::from_utf8_lossy(&head).to_string();
                let target = head.split(' ').nth(1).unwrap_or("").to_string();
                let lower = head.to_ascii_lowercase();
                let header = |name: &str| lower.lines().find_map(|l| l.strip_prefix(&format!("{name}: "))).unwrap_or("-").to_string();
                let signed_in = lower.contains("steamloginsecure=");
                let asked = ["sec-fetch-mode", "referer", "x-valve-request-type", "x-requested-with"].iter().map(|h| header(h)).collect::<Vec<_>>().join(" | ");
                let user_agent = header("user-agent");
                log.lock().unwrap().push((target.clone(), signed_in, format!("{asked} | {}", user_agent.contains("chrome/"))));
                let refused = target.contains("q=Refused") || (target.contains("q=") && signed_in) || target.contains("/billing");
                let answer: &[u8] = if refused {
                    b"HTTP/1.1 429 Too Many Requests\r\nServer: TestEdge\r\nSet-Cookie: edgeid=s3cr3tvalue; Path=/\r\nX-Other: 1\r\nContent-Length: 52\r\nConnection: close\r\n\r\n<html><body><h1>Too Many Requests</h1></body></html>"
                } else {
                    b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\nanswer"
                };
                let _ = socket.write_all(answer).await;
            }
        });
        (addr, seen)
    }

    #[tokio::test]
    async fn requests_go_out_as_chrome_sends_them() {
        let (addr, seen) = edge().await;
        let ws = WebSession::from_access_token("76561197960265729", "x.y.z").unwrap();
        assert_eq!(ws.get_text(&format!("http://{addr}/badges/")).await.unwrap(), "answer");
        assert_eq!(ws.get_data(&format!("http://{addr}/inventory/")).await.unwrap(), "answer");
        let seen = seen.lock().unwrap().clone();
        assert_eq!(seen[0].2, "navigate | - | - | - | true", "a page as Chrome opens one");
        assert_eq!(seen[1].2, "cors | https://steamcommunity.com/market/ | - | xmlhttprequest | true", "data as a page's script asks for it");
    }

    #[tokio::test]
    async fn a_query_refused_with_the_sign_in_is_asked_once_without_it() {
        let (addr, seen) = edge().await;
        let ws = WebSession::from_access_token("76561197960265729", "x.y.z").unwrap();
        ws.jar.add_cookie_str("steamLoginSecure=76561197960265729%7C%7Cx.y.z; Path=/", &format!("http://{addr}/").parse().unwrap());
        let query = format!("http://{addr}/market/actions?q=ProbeSearch&qp=%5B%5D");

        // Refused with the sign-in, answered without it: the answer is used.
        assert_eq!(ws.get_query_or_busy(&query).await.unwrap(), "answer");
        // And from then on the query goes without the sign-in, straight away.
        assert_eq!(ws.get_query_or_busy(&query).await.unwrap(), "answer");
        let asked: Vec<bool> = seen.lock().unwrap().iter().map(|(_, signed_in, _)| *signed_in).collect();
        assert_eq!(asked, [true, false, false]);
        let first = seen.lock().unwrap()[0].2.clone();
        assert_eq!(first, "cors | https://steamcommunity.com/market/ | queryaction | - | true", "marked as the market's own queries are");

        // Refused either way: asked without the sign-in once, never again.
        let refused = format!("http://{addr}/market/actions?q=Refused&qp=%5B%5D");
        for _ in 0..2 {
            let e = ws.get_query_or_busy(&refused).await.unwrap_err();
            assert_eq!(steam_busy(&e), Some(429));
        }
        let refused_asks: Vec<bool> = seen.lock().unwrap().iter().filter(|(t, ..)| t.contains("q=Refused")).map(|(_, s, _)| *s).collect();
        assert_eq!(refused_asks, [true, false, true]);

        // Data is never asked without the sign-in.
        let e = ws.get_data_or_busy(&format!("http://{addr}/billing")).await.unwrap_err();
        assert_eq!(steam_busy(&e), Some(429));
        assert_eq!(seen.lock().unwrap().iter().filter(|(t, ..)| t == "/billing").count(), 1);

        // What the refusals said is in the log, a cookie by its name only.
        let lines: Vec<String> = logbus::recent().iter().filter(|l| l.scope == "net").map(|l| l.message.clone()).collect();
        let refusal = lines.iter().find(|m| m.contains("/market/actions?…: Steam answered HTTP 429:")).unwrap_or_else(|| panic!("the refusal's details: {lines:#?}"));
        assert!(refusal.contains("HTTP/1.1; server: TestEdge"), "{refusal}");
        assert!(refusal.contains("set-cookie edgeid") && refusal.contains("x-other"), "{refusal}");
        assert!(!refusal.contains("s3cr3tvalue"), "{refusal}");
        assert!(refusal.ends_with("52 B: \"Too Many Requests\""), "{refusal}");
        assert!(lines.iter().any(|m| m.contains("Steam answers the ProbeSearch query without this account's sign-in")));
        assert!(lines.iter().any(|m| m.contains("Steam refuses it without the sign-in too, HTTP 429")));
    }

    #[test]
    fn who_a_page_was_shown_to() {
        assert_eq!(shown_to(BADGES), ShownTo::Account("76561197960265729".into()));
        assert_eq!(shown_to(r#"<script> g_sessionID = "abc"; g_steamID = false; </script>"#), ShownTo::NobodySignedIn);
        // Akamai's or a maintenance page: not one of Steam's community pages at all.
        assert_eq!(shown_to("<html>An error occurred while processing your request. Reference #97</html>"), ShownTo::Unknown);
        assert!(session_ended(&anyhow::Error::new(SessionEnded).context("GET badges")));
        assert!(!session_ended(&anyhow!("HTTP 404 Not Found")));
    }

    /// Steam's own error page, signed in, with an "OK" status.
    const ERROR_PAGE: &str = r#"<html><script>g_steamID = "76561197960265729";</script>
<div class="error_ctn"><div id="message"><h2>Sorry!</h2>
<h3>An error was encountered while processing your request:</h3><br><br>
<h3>There was a problem accessing the item. Please try again.</h3></div></div></html>"#;

    #[test]
    fn steams_error_page_is_never_read_as_no_drops_left() {
        assert!(is_error_page(ERROR_PAGE));
        assert!(!is_error_page(BADGES));
        assert_eq!(parse_gamecard_page(ERROR_PAGE), None);
        // A page cut short, before the drop count.
        assert_eq!(parse_gamecard_page(r#"<div class="badge_title">Game B</div>"#), None);
        let page = |drops: &str| {
            format!(r#"<div class="badge_title">Game B</div><div class="badge_title_stats_playtime">5.0 hrs on record</div><span class="progress_info_bold">{drops}</span>"#)
        };
        let left = |drops: &str| parse_gamecard_page(&page(drops)).map(|g| g.drops_remaining);
        assert_eq!(left("2 card drops remaining"), Some(2));
        assert_eq!(left("1 card drop remaining"), Some(1));
        assert_eq!(left("No card drops remaining"), Some(0));
        assert_eq!(left("Loading…"), None);
        let g = parse_gamecard_page(&page("1 card drop remaining")).unwrap();
        assert_eq!((g.name.as_str(), g.playtime_hours), ("Game B", 5.0));
    }

    #[test]
    fn badge_rows_are_counted_games_or_not() {
        let p = parse_badges_page(BADGES);
        assert_eq!((p.rows, p.games.len()), (4, 3));
        let error = parse_badges_page(ERROR_PAGE);
        assert_eq!((error.rows, error.games.len(), error.max_page), (0, 0, 1));
    }

    #[test]
    fn licenses_and_refund_heuristic() {
        let html = r#"<table class="account_table">
          <tr><th class="license_date_col">Date</th><th>Item</th><th>Acquisition Method</th></tr>
          <tr><td class="license_date_col">15 Nov, 2026</td><td>
             <div class="free_license_remove_link"><a href="javascript:RemoveFreeLicense( 1, 'x' );">Remove</a></div>
             Hades II</td><td class="license_acquisition_col">Steam Store</td></tr>
          <tr><td class="license_date_col">Mar 3, 2020</td><td>Portal 2</td><td>Steam Store</td></tr>
        </table>"#;
        let l = parse_licenses_page(html);
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].name, "Hades II");
        assert_eq!(l[0].date, NaiveDate::from_ymd_opt(2026, 11, 15).unwrap());
        assert_eq!(l[1].date, NaiveDate::from_ymd_opt(2020, 3, 3).unwrap());
        let today = NaiveDate::from_ymd_opt(2026, 11, 20).unwrap();
        assert!(likely_refundable("Hades II", 0.5, &l, today));
        assert!(!likely_refundable("Hades II", 2.5, &l, today));
        assert!(!likely_refundable("Hades", 0.5, &l, today));
        assert!(!likely_refundable("Portal 2", 0.1, &l, today));
        assert!(same_game("hades standard edition", "hades"));
        assert!(same_game("hades", "hades ii") == false);
        assert!(same_game("elden ring", "elden ring deluxe edition"));
    }

    #[test]
    fn unlock_times() {
        assert_eq!(
            parse_unlock_time("Unlocked 5 Mar, 2024 @ 10:41pm", 2026).unwrap().to_string(),
            "2024-03-05 22:41:00"
        );
        assert_eq!(
            parse_unlock_time("Unlocked Mar 5, 2024 @ 9:05am", 2026).unwrap().to_string(),
            "2024-03-05 09:05:00"
        );
        assert_eq!(
            parse_unlock_time("Unlocked 7 Jan @ 12:00am", 2026).unwrap().to_string(),
            "2026-01-07 00:00:00"
        );
        let html = r#"<div class="achieveRow"><div class="achieveUnlockTime">Unlocked 5 Mar, 2024 @ 10:41pm</div><div class="achieveTxt"><h3>Second</h3></div></div>
          <div class="achieveRow"><div class="achieveUnlockTime">Unlocked 5 Mar, 2024 @ 10:11pm</div><div class="achieveTxt"><h3>First</h3></div></div>
          <div class="achieveRow"><div class="achieveTxt"><h3>Locked one</h3></div></div>"#;
        let list = parse_profile_achievements(html, 2026);
        assert_eq!(list, vec![("First".to_string(), 0), ("Second".to_string(), 1800)]);
    }

    #[test]
    fn games_page_and_cookie() {
        let html = r#"<template id="gameslist_config" data-profile-gameslist="{&quot;rgGames&quot;:[{&quot;appid&quot;:730,&quot;name&quot;:&quot;Counter-Strike 2&quot;,&quot;playtime_forever&quot;:120}]}"></template>"#;
        let g = parse_games_page(html).unwrap();
        assert_eq!(g.len(), 1);
        assert_eq!(g[0].appid, 730);
        assert_eq!(g[0].playtime_minutes, 120);

        let (sid, enc, tok) = parse_login_secure("steamLoginSecure=76561197960265729%7C%7CeyJ.abc.def; path=/").unwrap();
        assert_eq!(sid, "76561197960265729");
        assert_eq!(tok, "eyJ.abc.def");
        assert_eq!(enc, "76561197960265729%7C%7CeyJ.abc.def");
        assert!(parse_login_secure("garbage").is_err());
        assert_eq!(
            profile_base_url("https://steamcommunity.com/id/gaben/").unwrap(),
            "https://steamcommunity.com/id/gaben"
        );
        assert_eq!(
            profile_base_url("76561197960287930").unwrap(),
            "https://steamcommunity.com/profiles/76561197960287930"
        );
    }
}

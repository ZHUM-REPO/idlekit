//! What Steam sends isn't always what a parser was written against: a field
//! goes missing, a number comes in quotes or far too large, a page is cut
//! short. A parser may then say it can't read the answer, or leave a thing
//! out; it must never bring the app down. This feeds every parser its own
//! sample answers mangled a few thousand ways and counts the ones that panic.
use crate::steam::{community, cs2, events, jwt, kv_binary, local, market, pictures, pricing, schema, trade, vdf};
use serde_json::{json, Value};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// The same sequence on every run: a failure can be had again.
pub(crate) struct Rng(pub(crate) u64);

impl Rng {
    pub(crate) fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    pub(crate) fn below(&mut self, n: usize) -> usize {
        (self.next() % n.max(1) as u64) as usize
    }
}

/// A value of a kind a parser may not expect where it stands.
fn odd(rng: &mut Rng) -> Value {
    match rng.below(20) {
        0 => Value::Null,
        1 => json!(true),
        2 => json!(0),
        3 => json!(-1),
        4 => json!(u64::MAX),
        5 => json!(1e308),
        6 => json!(""),
        7 => json!("★ StatTrak™ 龍王 (Field-Tested)"),
        8 => json!([]),
        9 => json!({}),
        10 => json!("18446744073709551616"),
        11 => json!(4_294_967_296u64),
        12 => json!("-5"),
        13 => json!(0.000_001),
        14 => json!("1.5"),
        15 => json!(i64::MIN),
        16 => json!("4294967295"),
        17 => json!(4_294_967_295u64),
        18 => json!("\u{a0}1.234.567,89 ₫"),
        _ => json!([[["x"]], {"data": null}]),
    }
}

fn nodes(v: &Value) -> usize {
    1 + match v {
        Value::Array(a) => a.iter().map(nodes).sum(),
        Value::Object(o) => o.values().map(nodes).sum(),
        _ => 0,
    }
}

/// Changes the `at`-th value of the tree, counted from the top.
fn change(v: &mut Value, at: &mut usize, rng: &mut Rng) -> bool {
    if *at == 0 {
        match (rng.below(4), &mut *v) {
            (0, Value::Object(o)) if !o.is_empty() => {
                let key = o.keys().nth(rng.below(o.len())).cloned().unwrap_or_default();
                o.remove(&key);
            }
            (0, Value::Array(a)) if !a.is_empty() => {
                let i = rng.below(a.len());
                a.remove(i);
            }
            (1, Value::Array(a)) if !a.is_empty() => {
                let again = a[rng.below(a.len())].clone();
                a.push(again);
            }
            (1, Value::Number(n)) => *v = json!(n.to_string()),
            (2, Value::String(s)) if s.parse::<f64>().is_ok() => *v = json!(s.parse::<f64>().unwrap_or(0.0) * 1e9),
            _ => *v = odd(rng),
        }
        return true;
    }
    *at -= 1;
    match v {
        Value::Array(a) => a.iter_mut().any(|x| change(x, at, rng)),
        Value::Object(o) => o.values_mut().any(|x| change(x, at, rng)),
        _ => false,
    }
}

pub(crate) fn mangled_json(sample: &Value, rng: &mut Rng) -> String {
    let mut v = sample.clone();
    for _ in 0..1 + rng.below(3) {
        let mut at = rng.below(nodes(&v));
        change(&mut v, &mut at, rng);
    }
    v.to_string()
}

const BITS: &[&str] = &[
    "★", "™", "龍王", "\u{a0}", "\"", "'", "<", ">", "{", "}", "[", "]", "&amp;", "99999999999999999999", "-", "1e308", ".", ",", "%", "\\", "\n", "\t", "=", "&", "?", "/", ":", "€", "0", " ",
];

/// A text cut short, with a piece gone, a piece twice or something put in.
pub(crate) fn mangled_text(sample: &str, rng: &mut Rng) -> String {
    let cuts: Vec<usize> = sample.char_indices().map(|(i, _)| i).chain([sample.len()]).collect();
    let mut at = || cuts[rng.below(cuts.len())];
    let (a, b) = (at(), at());
    let (a, b) = (a.min(b), a.max(b));
    let bit = BITS[rng.below(BITS.len())];
    match rng.below(5) {
        0 => sample[..a].to_string(),
        1 => format!("{}{}", &sample[..a], &sample[b..]),
        2 => format!("{}{}{}", &sample[..b], &sample[a..b], &sample[b..]),
        3 => format!("{}{bit}{}", &sample[..a], &sample[a..]),
        _ => format!("{}{bit}{}", &sample[..a], &sample[b..]),
    }
}

/// Runs `parser` on `rounds` inputs from `make`; says which made it panic.
fn never_panics(name: &str, rounds: usize, seed: u64, mut make: impl FnMut(&mut Rng) -> String, parser: impl Fn(&str), faults: &mut Vec<String>) {
    let mut rng = Rng(seed);
    let mut seen = 0;
    for _ in 0..rounds {
        let input = make(&mut rng);
        if let Err(panic) = catch_unwind(AssertUnwindSafe(|| parser(&input))) {
            seen += 1;
            if seen <= 2 {
                let why = panic.downcast_ref::<String>().cloned().or_else(|| panic.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                faults.push(format!("{name}: {why}\n    on: {}", input.chars().take(260).collect::<String>()));
            }
        }
    }
    if seen > 2 {
        faults.push(format!("{name}: {seen} inputs in all made it panic"));
    }
}

fn sample(text: &str) -> Value {
    serde_json::from_str(text).expect("a sample that reads as JSON")
}

#[test]
fn no_parser_panics_on_a_mangled_answer() {
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));
    let mut faults = Vec::new();
    let f = &mut faults;
    // Enough rounds to have found every fault this was written for, several times over.
    const N: usize = 1200;
    // Whole pages take longer to read: fewer of those.
    const PAGES: usize = 150;

    // --- Steam's own answers, as kept for the other tests -----------------
    let json_samples: [(&str, &str, fn(&str)); 9] = [
        ("cs2 filters", include_str!("steam/fixtures/cs2_facets.json"), |t| drop(cs2::parse_facets(t))),
        ("cs2 search (cases)", include_str!("steam/fixtures/cs2_search_cases.json"), |t| drop(cs2::parse_hits(t))),
        ("cs2 search (rifles)", include_str!("steam/fixtures/cs2_search_rifles.json"), |t| drop(cs2::parse_hits(t))),
        ("cs2 listings", include_str!("steam/fixtures/cs2_listings.json"), |t| drop(cs2::parse_item(t))),
        ("cs2 order book", include_str!("steam/fixtures/cs2_orderbook.json"), |t| drop(cs2::parse_depth(t))),
        ("cs2 price history", include_str!("steam/fixtures/cs2_price_history.json"), |t| drop(cs2::parse_history(t))),
        ("order book", include_str!("steam/fixtures/orderbook_card.json"), |t| drop(market::parse_order_book(t))),
        ("market search", include_str!("steam/fixtures/market_search_cards.json"), |t| drop(market::parse_search(t))),
        ("market search as cs2", include_str!("steam/fixtures/market_search_cards.json"), |t| drop(cs2::parse_hits(t))),
    ];
    for (i, (name, text, parser)) in json_samples.iter().enumerate() {
        let v = sample(text);
        never_panics(name, N, 0x9E37_79B9 + i as u64, |rng| mangled_json(&v, rng), parser, f);
        never_panics(&format!("{name}, as text"), N / 4, 0xA5A5 + i as u64, |rng| mangled_text(text, rng), parser, f);
    }

    // --- What only a signed-in account gets: written after Steam's page code
    let made: [(&str, Value, fn(&str)); 12] = [
        (
            "wallet",
            json!({"success": true, "country_code": "SA", "require_billing_info": 1, "confirmation_type": 2,
                "wallet_info": {"wallet_currency": 31, "wallet_balance": "50000", "wallet_fee": "1", "wallet_fee_minimum": "4"},
                "tax_rate": {"tradefee_addtax": true, "tradefee_taxrate": "15.0"},
                "billing_address": {"firstname": "A", "lastname": "B", "address1": "1 Street", "address2": "", "city": "C", "state": "", "postcode": "1"}}),
            |t| {
                if let Ok(b) = cs2::parse_buyer(t) {
                    for fee in [0, 2, 3, 1114, u32::MAX] {
                        let _ = b.tax_on(fee);
                    }
                }
            },
        ),
        (
            "purchase",
            json!({"success": 1, "need_confirmation": true, "confirmation": {"confirmation_id": "123"}, "message": "<b>No</b>", "buy_orderid": "55", "wallet_info": {"wallet_balance": "41449"}}),
            |t| {
                for status in [200, 406, 500, 502] {
                    let _ = cs2::parse_bought(status, t);
                }
            },
        ),
        (
            "listing an item",
            json!({"success": true, "requires_confirmation": 1, "needs_mobile_confirmation": true, "needs_email_confirmation": false, "message": "There was a problem listing your item."}),
            |t| {
                for status in [200, 400, 502] {
                    let _ = market::parse_sold("9001", reqwest::StatusCode::from_u16(status).unwrap(), t);
                }
            },
        ),
        (
            "order status",
            json!({"success": 1, "active": 1, "purchased": 1, "quantity": "3", "quantity_remaining": "1", "purchases": [{"listingid": "1"}], "purchase_amount_text": "SAR 0.93"}),
            |t| drop(cs2::parse_order_status(t)),
        ),
        (
            "own listings",
            json!({"success": true, "total_count": 2, "num_active_listings": 2,
                "listings": [{"listingid": "9001", "price": 8000, "fee": 1200, "currencyid": "2031", "time_created": 1795000000, "asset": {"appid": 730, "market_hash_name": "AK-47 | Redline (Field-Tested)", "market_name": "AK-47 | Redline (Field-Tested)", "icon_url": "abc", "name_color": "D2D2D2"}}],
                "listings_to_confirm": [{"listingid": 9002, "price": "100", "fee": "15", "currencyid": 2031, "asset": {"appid": "730", "name": "Kilowatt Case"}}],
                "listings_on_hold": [],
                "buy_orders": [{"appid": 730, "buy_orderid": "8113", "hash_name": "Kilowatt Case", "price": "31", "quantity": "3", "quantity_remaining": "2", "wallet_currency": 31, "description": {"market_name": "Kilowatt Case", "icon_url": "abc"}}]}),
            |t| drop(cs2::parse_mine(t)),
        ),
        (
            "inventory",
            json!({"success": 1, "total_inventory_count": 2, "more_items": 1, "last_assetid": "44",
                "assets": [{"appid": 730, "contextid": "2", "assetid": "44", "classid": "1", "instanceid": "0", "amount": "1"}, {"appid": 730, "contextid": "16", "assetid": "45", "classid": "2", "instanceid": "7", "amount": "1"}],
                "descriptions": [
                    {"classid": "1", "instanceid": "0", "market_hash_name": "AK-47 | Redline (Field-Tested)", "name": "AK-47 | Redline", "type": "Classified Rifle", "icon_url": "x", "marketable": 1, "tradable": 1, "commodity": 0,
                        "tags": [{"category": "Exterior", "localized_tag_name": "Field-Tested"}], "owner_descriptions": [{"value": "Tradable After <b>Dec 04</b>"}]},
                    {"classid": "2", "instanceid": "7", "market_hash_name": "Kilowatt Case", "name": "Kilowatt Case", "marketable": 1, "tradable": 0, "commodity": 1}],
                "asset_properties": [{"assetid": "44", "asset_properties": [{"propertyid": 1, "int_value": "661"}, {"propertyid": 2, "float_value": "0.2512"}]}]}),
            |t| {
                if let Ok(v) = serde_json::from_str::<Value>(t) {
                    let mut out = Vec::new();
                    let _ = cs2::parse_inventory_page(&v, "2", &mut out);
                }
            },
        ),
        (
            "inventory in the offer window's form",
            json!({"success": true,
                "rgInventory": {"44": {"id": "44", "classid": "1", "instanceid": "0", "amount": "1", "pos": 1}, "45": {"id": "45", "classid": "2", "instanceid": "0", "pos": "2"}},
                "rgDescriptions": {"1_0": {"classid": "1", "market_hash_name": "AK-47 | Redline (Field-Tested)", "name": "AK-47 | Redline", "tradable": 1}, "2_0": {"classid": "2", "name": "Kilowatt Case", "tradable": 1}}}),
            |t| {
                if let Ok(v) = serde_json::from_str::<Value>(t) {
                    let mut out = Vec::new();
                    cs2::parse_old_inventory(&v, "2", &mut out);
                }
            },
        ),
        (
            "trade offers",
            json!({"response": {
                "trade_offers_received": [{"tradeofferid": "6001", "accountid_other": 46143802, "message": "hi", "trade_offer_state": 2, "is_our_offer": false, "time_created": 1795000000, "time_updated": 1795000100, "expiration_time": 1796000000, "escrow_end_date": 0,
                    "items_to_give": [{"appid": 730, "contextid": "2", "assetid": "44", "classid": "1", "instanceid": "0", "amount": "1", "missing": false}],
                    "items_to_receive": [{"appid": "730", "contextid": "2", "assetid": "99", "classid": "2", "instanceid": "0"}]}],
                "trade_offers_sent": [{"tradeofferid": "6002", "accountid_other": "5", "trade_offer_state": "9", "is_our_offer": true}],
                "descriptions": [{"appid": 730, "classid": "1", "instanceid": "0", "market_name": "AK-47 | Redline (Field-Tested)", "type": "Rifle", "icon_url": "x"}, {"appid": 730, "classid": "2", "name": "Kilowatt Case"}]}}),
            |t| drop(trade::parse_offers(t)),
        ),
        (
            "trade answer",
            json!({"tradeofferid": "6003", "needs_mobile_confirmation": true, "needs_email_confirmation": false, "email_domain": "x", "strError": "There was an error sending your trade offer. Please try again later. (15)", "tradeid": "1"}),
            |t| {
                for status in [200, 400, 500] {
                    let _ = trade::parse_outcome(status, t);
                }
            },
        ),
        (
            "search box names",
            json!({"results": [{"market_name": "P90 | Asiimov", "market_hash_name": "G1", "app_id": 730, "icon_url": "x"}, {"market_name": "Other", "market_hash_name": "y", "app_id": "440"}], "apps": []}),
            |t| drop(cs2::parse_suggestions(t)),
        ),
        (
            "item description",
            json!({"data": {"appid": 730, "market_hash_name": "AK-47 | Redline (Field-Tested)", "market_name": "AK-47 | Redline (Field-Tested)", "type": "Classified Rifle", "icon_url": "x", "name_color": "D2D2D2", "commodity": 0,
                "market_bucket_group_id": "G1807209A023004", "market_bucket_group_name": "AK-47 | Redline", "market_name_inside_group": "Field-Tested",
                "descriptions": [{"type": "html", "value": "Exterior: <b>Field-Tested</b>"}, {"value": " "}, {"value": "&quot;A&amp;B&quot;"}],
                "market_tradable_restriction": 7, "market_marketable_restriction": "7"}}),
            |t| drop(cs2::parse_about(t)),
        ),
        (
            "wallet block as a price list",
            json!({"success": true, "lowest_price": "SAR 86.07", "volume": "1,234", "median_price": "86,07 SAR"}),
            |t| {
                if let Ok(v) = serde_json::from_str::<Value>(t) {
                    for key in ["lowest_price", "median_price", "volume", "success"] {
                        let _ = market::money_cents(v.get(key).and_then(Value::as_str).unwrap_or(""));
                        let _ = market::cents(v.get(key));
                    }
                }
            },
        ),
    ];
    for (i, (name, v, parser)) in made.iter().enumerate() {
        never_panics(name, N, 0xC0FF_EE00 + i as u64, |rng| mangled_json(v, rng), parser, f);
    }

    // --- Pages and other text ----------------------------------------------
    let market_page = include_str!("steam/fixtures/market_page_2026.html");
    let events_page = include_str!("steam/fixtures/upcoming_events.html");
    let texts: [(&str, usize, &str, fn(&str)); 14] = [
        ("market page (wallet)", PAGES, market_page, |t| {
            if let Some(w) = market::Wallet::read(t).or_else(|| market::Wallet::parse(t)).or_else(|| market::Wallet::from_market_app(t)) {
                for price in [0, 1, 2, 3, 99, 100, 8607, 1_000_000, u32::MAX / 4] {
                    let s = w.seller_receives(price);
                    let _ = w.buyer_pays(s);
                }
                let _ = w.lowest_price();
            }
        }),
        ("market page (listings)", PAGES, market_page, |t| drop(market::parse_listings_html(t))),
        ("events page", PAGES, events_page, |t| drop(events::parse(t))),
        ("badges page", PAGES, events_page, |t| {
            let _ = community::parse_badges_page(t);
            let _ = community::parse_gamecard_page(t);
            let _ = community::parse_licenses_page(t);
            let _ = community::parse_games_page(t);
            let _ = community::parse_profile_achievements(t, 2026);
        }),
        ("a price in words", N, "1 234,56 pуб. SAR\u{a0}86.07 $1,234.50 ₩ 1,234 ₫1.234.567 12,5€ 0,03€ CLP$ 1.234 51.750.000₫", |t| {
            let _ = market::money_cents(t);
            let _ = market::money_minor(t);
        }),
        ("a trade link", N, " https://steamcommunity.com/tradeoffer/new/?partner=46143802&token=aB3_dE-9 76561198006409530 ", |t| drop(trade::parse_trade_link(t))),
        ("a sign-in cookie", N, "76561198006409530%7C%7CeyJhbGciOiJFZERTQSJ9.eyJzdWIiOiI3NjU2MTE5ODAwNjQwOTUzMCIsImV4cCI6MTc5NTAwMDAwMH0.c2ln steamLoginSecure=1||2; sessionid=abc", |t| {
            let _ = community::parse_login_secure(t);
            let _ = jwt::decode(t);
            let _ = jwt::expires_soon(t, 60);
        }),
        ("dates", N, "Unlocked Jan 5 @ 3:04pm 21 Nov, 2025 @ 11:59am Dec 04, 2026 5 janv. 2024 29 Feb 2023 @ 25:61pm", |t| {
            let _ = community::parse_date_loose(t);
            let _ = community::parse_unlock_time(t, 2026);
            let _ = community::parse_unlock_time(t, i32::MAX);
        }),
        ("a Steam file", N, "\"users\"\n{\n\t\"76561198006409530\"\n\t{\n\t\t\"AccountName\"\t\t\"night\\\"owl\"\n\t\t\"MostRecent\"\t\t\"1\"\n\t\t\"Timestamp\"\t\t\"1795000000\"\n\t}\n}\n", |t| {
            let _ = vdf::parse(t);
            let _ = local::parse_login_users(t, Some(46_143_802));
            let _ = local::parse_login_users(t, None);
        }),
        ("a picture's file name", N, "730_header_1795000000.jpg 12_library_600x900_0.png .jpg _ a_b_c_d.webp", |t| { let _ = pictures::parse_name(t); }),
        ("a card's market name", N, "730-AK (Trading Card) 753-Sack of Gems 1234567890123-Booster Pack -x 4294967296-y", |t| { let _ = pricing::game_of(t); }),
        ("a log line", N, "GET https://steamcommunity.com/market/actions?q=Search&access_token=eyJhbGciOi.eyJzdWIiOiI3NjU2MTE5ODAwNjQwOTUzMCJ9.sig for 76561198006409530 at C:\\Users\\Max Mustermann\\AppData 10.0.0.1 version 1.2.3.4 a@b.co ★ StatTrak™ 龍王 password=hunter2", |t| {
            let _ = crate::logbus::redact_with(t, &[("max".into(), "<name>".into()), ("龍王".into(), "<x>".into())]);
            let _ = crate::logbus::label(t);
        }),
        ("an inspect link", N, "steam://run/730//+csgo_econ_action_preview%20%propid:6% steam://rungame/730/76561202255233023/+csgo_econ_action_preview%20M%listingid%A%assetid%D123", |t| {
            let v = json!({"listingid": "1", "unPrice": 7437, "unFee": 1114, "eCurrency": 31, "description": {"market_hash_name": "x", "actions": [{"link": t}], "market_actions": [{"link": t}]},
                "asset": {"id": t, "asset_properties": [{"propertyid": 6, "string_value": t}, {"propertyid": 2, "float_value": t}, {"propertyid": 1, "int_value": t}]}});
            let _ = cs2::parse_item(&json!({"data": {"listings": [v], "total_count": 1}}).to_string());
        }),
        ("a refusal with its number", N, "There was an error sending your trade offer. Please try again later. (15) (9999999999999999999999) ( 16 )", |t| {
            let _ = trade::parse_outcome(500, &json!({ "strError": t }).to_string());
        }),
    ];
    for (i, (name, rounds, text, parser)) in texts.iter().enumerate() {
        never_panics(name, *rounds, 0xBEEF_0000 + i as u64, |rng| mangled_text(text, rng), parser, f);
    }

    // --- Steam's binary files, cut short and with bytes changed -------------
    let mut bytes = Vec::new();
    kv_binary::write(
        &[(
            "730".to_string(),
            kv_binary::Kv::Obj(vec![
                ("gamename".into(), kv_binary::Kv::Str("Counter-Strike 2".into())),
                ("version".into(), kv_binary::Kv::Int(7)),
                ("stats".into(), kv_binary::Kv::Obj(vec![("1".into(), kv_binary::Kv::Obj(vec![("type".into(), kv_binary::Kv::Str("4".into()))]))])),
            ]),
        )],
        &mut bytes,
    );
    let mut rng = Rng(0xD00D);
    let mut binary_panics = 0;
    for _ in 0..N {
        let mut b = bytes.clone();
        for _ in 0..1 + rng.below(3) {
            match rng.below(3) {
                0 => b.truncate(rng.below(b.len() + 1)),
                1 if !b.is_empty() => {
                    let i = rng.below(b.len());
                    b[i] = rng.next() as u8;
                }
                _ => b.push(rng.next() as u8),
            }
        }
        if catch_unwind(AssertUnwindSafe(|| {
            let _ = kv_binary::parse(&b);
            let _ = schema::parse_schema(&b, 730, "english");
        }))
        .is_err()
        {
            binary_panics += 1;
        }
    }
    if binary_panics > 0 {
        faults.push(format!("Steam's binary files: {binary_panics} mangled files made the reader panic"));
    }

    std::panic::set_hook(hook);
    assert!(faults.is_empty(), "{} parser fault(s):\n{}", faults.len(), faults.join("\n"));
}

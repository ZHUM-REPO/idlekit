# Changelog

The section for the version being released becomes the text of its release page.

## 3.1

A fix for what was seen when 3.0 was checked on the Windows PC with the real Steam account. 2.9 found 3.0 and installed it by itself, and the fixes that could be seen there did what they were meant to.

- **Settings wrote each number on the way to the one being typed.** Typing 10 over 5 wrote 1 for a moment (`log.txt`: 5 → 1, then 1 → 10), and 99 typed into "Most games at once" wrote 9 before it became 32; anything that read the settings in that moment got the 1 or the 9. A number now shows at once and is written once: when the typing pauses for a second, or straight away when the box or the page is left.
- **The unlock hours were written a part at a time, and could be written empty.** Typing a time wrote each step ("18:00" → "" → "19:00" → "19:30" → "07:30"), and a box cleared and left was saved empty. With a time empty the unlocker kept to no hours at all, though they were switched on. A time is now written once, when it is whole, and a box cleared and left shows its time again. Hours an older version left empty are said to be unkept: the Unlocker tab says it unlocks "at any hour, since the unlock hours in Settings aren't set", and `log.txt` gives a warning when a game's unlocking starts.
- The README's examples of log lines use the words the log uses now ("Start idling: 2 games", not "2 game(s)").

## 3.0

Fixes for what a second bug hunt found in 2.9: on the Windows PC with the real Steam account, in every page of the browser preview at the smallest window and a large one, and in the code. Nothing was bought, listed or traded.

First, what 2.9 settled on the real account: **the CS2 Market works.** With requests shaped the way Chrome sends them, Steam answered the search, an item's page (listings, order book, price history) and the wallet on the first try, so the ask without the sign-in never had to happen. 2.8 updated itself to 2.9, Lethal Company's achievements opened in 2.4 seconds (8.1 before), and the games list was read again by itself.

- **Number boxes in Settings changed what was typed while it was typed.** Each key put the box's limits on what was in it so far: clearing "Check for drops every" made it 1 at once, so typing 5 gave 15; "0.5" couldn't be typed into "Imported timing speed" (the 0 became 0.05 straight away, and the rest went after it); and 1000 typed into "Time between market requests" gave 30000. A box now keeps what is typed as typed, a number within its limits counts at once, and the limits are put on what is left when the box loses the focus (a 0 left in "Imported timing speed" becomes 0.05 then).
- **Dialogs put the keyboard focus on their Close button.** In "Add a game by AppID" typing 440 went nowhere, and Enter closed the dialog. The keys now go to a dialog's first box (the AppID, the hours to boost, a buy order's price), or to its first button when it has no box; never to the close button in its corner.
- **Card Farming forgot a badge check as soon as another page was opened**: back on the page it said "No badge data yet", next to "0 card drops left". What the last check found is kept until IdleKit closes, unless a run started since says more.
- **The unlocker never said why a game failed**, only "Error", and waiting for the unlock hours showed as a long countdown with no reason given. Each game in the queue now says what the unlocker has to say about it ("Steam returned no achievements for this game…", "Outside the unlock hours; resumes at 6:00 PM"), and its log line names the game, not its number.
- **Stats outside a stat's rules were sent to Steam.** The table said "0 to 50000", yet 60000 was sent; a stat that can only go up could be lowered; and a whole number past 2,147,483,647 was quietly changed into 2,147,483,647 on the way. A value that doesn't fit is now pointed out with why ("it can't be more than 50000", "it can only go up from 214") and isn't sent, and the helper refuses a number it can't hold rather than changing it.
- **Switching games fast in the Achievement Manager could leave the first one running in Steam**, when its list was closed before its game had started. A list closed while it opens now stops its game again.
- In the window:
  - **Escape** closes a game card's menu in the Library and the account menu in the top bar, as it closes a dialog.
  - **The top bar's Unlocker** opens the Achievements page on its Unlocker tab, whichever tab was open last.
  - **"Steam client, signed in to steam"**: Steam has its capital S again, there and in the account menu.
  - **Counts in words**: "farming 1 game for drops", "1 item, buyers pay…", "List 1 item", "Removed 2 listings", "2 stats changed", where it said "game(s)", "1 items" or "1 drops left".
  - **The unlock hours** are written the way the PC writes times ("only between 6:00 PM and 11:30 PM"), as Settings shows them.
  - **Settings in a narrow window** sets the dark themes three and three, not five and one.
- In `log.txt`:
  - **What is in the Steam Wallet is no longer written down.** The wallet's line says which currency it is in and whether Steam gave the balance, and a purchase the wallet is too small for is written as "The wallet has less than this costs (SAR 31.94)". The window still shows the balance where it did.
  - Pages by their names: "Open the CS2 Market page", not "Open the cs2 page".
  - "IdleKit 3.0 started" is a run's first line again, ahead of the line on the Chrome version.
  - Counts in words here too: "2 games idling", "Read the buy orders of 1 item", where it said "(s)".
  - Phase 1 of card farming writes down the drops its badge checks find ("Valheim: 1 card dropped", "all card drops received"), as phase 2 did.
- Smaller things:
  - A playtime boost's target is no longer written to the settings: nothing read it, and one stopped by hand stayed there for good. Settings saved by an earlier version lose it at their next save.
  - The changelog had lost 2.8's heading, so 2.9's release page carried 2.8's notes too. A test now checks that every release has a section of its own.
  - The browser preview shows the version it was built from, and its sample log names accounts as the app does.

## 2.9

Fixes for what a full test of 2.8 on a real Steam account found. Every page was opened and used, on Windows, with the Steam client signed in; nothing was bought, listed or traded. One fault left the CS2 Market without results; the rest are smaller.

First, what held: **2.8's saved sign-in.** 39 minutes after signing in (2.7's was refused by 38), a direct connection still signed in with it in under two seconds, and the web session test passed. The update from 2.7 to 2.8 also found, installed and started itself on Windows.

- **The CS2 Market's search, its item pages and the wallet always failed with "too many requests" (HTTP 429).** Steam refused every one of IdleKit's requests to two of the market's addresses (the market's queries, and the wallet), the very first of the session too, while other market pages answered IdleKit at once, the same search answered in Chrome on the same PC, and the Steam client's market worked on the same account. So it wasn't how often IdleKit asked, but how its requests looked. Three changes:
  - Requests to Steam's community site now carry what Chrome sends with each kind of request: a page with the headers of a page being opened, the market's data and queries with those of a page's own script asking (`Sec-Fetch-*`, a Referer, `Accept-Language`, Chrome's brand headers). The Chrome version they give is the one the PC's WebView2 has, so it doesn't fall behind; 2.8 sent a Chrome 140 user agent and none of the rest.
  - The first time in a run that Steam refuses one of the market's queries with a 429, it is asked once more without the account's sign-in, as a visitor's browser asks. If that is answered, the answer is used and that query goes without the sign-in from then on: what these queries ask about (items, listings, prices, the order book) is the same for everyone, and prices are still asked for in the wallet's currency. Buying, orders, selling and the wallet always go with the sign-in.
  - When Steam refuses a request, the log now says how: the HTTP version, the headers that tell who answered and why (with only the names of the rest, and of cookies), and the start of the answer's text.

  Whether this is enough isn't known yet: the cause couldn't be pinned down from outside that PC, and these changes have only met a stand-in so far. If Steam still refuses, `log.txt` holds what the next step needs.
- **Reading the wallet waited 52 seconds before giving up** (pauses of 4, 12 and 36 seconds on a 429). It now says at once that Steam turned it away.
- **The Library never read the games list again by itself.** Unless Refresh was pressed, the list saved on an earlier day was shown for good: Deadlock showed 33.3 h until Refresh, then 34.6 h, and a game bought since wouldn't have shown up. The saved list is still shown at once, and it is now read again from Steam behind it the first time in a run and every 6 hours.
- **"Web session: Signed in" could be green for a sign-in Steam had refused.** That Steam refused it was only kept until IdleKit closed. It is now kept on disk (as a fingerprint, never the sign-in), so after a restart the Accounts page still says "Steam refused the saved sign-in".
- **A direct connection Steam turned away once was reported as failed** ("Steam answered ServiceUnavailable", after 25 seconds), while IdleKit's own next try connected seven seconds later. When Steam answers with trouble of its own, it is now tried once more after 5 seconds before anything is reported.
- **Opening achievements took 8 seconds for a game with stats but no achievements** (Lethal Company; Deadlock took 1.6). The helper waited out its whole wait for the stats, because such a game gives neither sign it waited for. It now asks Steam for the stats itself, which brings an answer, and writes to the log how long the stats took and by which sign. How long it takes now is to be seen on the PC.
- **Card Farming said "No badge data yet" after a badge check that found nothing,** and after a run, "Every game you own has dropped all of its cards" also for games that have no cards. Both now say "No card drops left". **Start farming** with nothing to farm says so ("Nothing to farm — no game has card drops left") instead of "Finished — 0 card(s) dropped". The badge check's result is in the log ("badge pages read: 2 games with 5 card drops left").
- In the window:
  - **"Add to unlock queue"** isn't offered for a game the Achievement Manager found to have no achievements, on the Achievements page and in the Library card's menu. Every item in that menu has an icon now; only Achievements had one.
  - **Settings:** the unlock hours' boxes are wide enough for a 12-hour clock ("06:00 PM" was cut off). The market price limits are typed as money in the wallet's currency ("0.05 SAR"), not in "cents". "Start in the tray" shows off, and says why, while starting at sign-in is off.
  - **Logs:** a filter that matches nothing says so, not "Nothing logged yet.", and the filter also finds a line by its time ("11:22") or level ("warn").
  - **Market:** "Select duplicates, keep one" and "Select all" are off when there is nothing to select, and an empty inventory says it is empty rather than "No marketable items match this filter".
  - **Idling:** "Start auto-idle list" is off while every game on the list is idling.
  - **Signing in again** to an account IdleKit has fills in its sign-in name.
  - **The close question's "Do the same next time"** starts unticked: one answer is no longer a standing choice unless asked to be.
  - **The window's frame** (the bar, the sidebar, page titles) can't be selected like text, and a drag that starts on a dialog's backdrop no longer closes the dialog.
- In `log.txt`:
  - Repeat counts in plain units: "(and 4 more times in the last 75 s)", "(and 1 more time in the last 3 h 56 min)", where it said "1 more time(s) in the last 14173 s".
  - The online status by name ("set online status to Online"), and "idling goes on" only when something idles.
  - Each step of a password sign-in (reaching Steam, which Steam Guard step it asks for, the code handed over, Steam's answer) and of a QR sign-in, without names, codes or e-mail addresses.
  - Unlock rates aren't asked for a game without achievements (Steam answered 403 each time).
  - The window's Restore button is logged as restore, not as maximize.

## 2.8

A release for one fault. With 2.7, IdleKit met a real Steam account for the first time (on Windows, with a new Steam install), and 38 minutes after signing in Steam no longer took the saved sign-in. Three smaller things from the same run are in here too.

**After updating, sign in once more** on the Accounts page, with a password or a QR code. A sign-in saved by 2.7 or earlier is one Steam has already forgotten, and nothing brings it back.

- **A saved sign-in worked for one connection only.** Signing in gives IdleKit a sign-in that is good for some 200 days. Steam took it once: for the web sign-in made right after signing in, or for a direct account's first connection. When that connection ended, Steam forgot the sign-in, and every later use was answered AccessDenied ("Steam refused the saved sign-in"). The web session made with it was turned away too, so the Market, the CS2 Market and Card Farming stopped working, and for the same reason a direct account could not have connected a second time. On the test account this was found 38 minutes after the sign-in, the next time the web session was used.

  The cause is one field. The message that signs on to Steam can ask for the sign-in to be remembered, and the library IdleKit connects with (steam-vent 0.5) signs on without asking; it has no setting for it. A sign-in that was made to be kept, signed on without that field, ends with its connection. Other programs that speak Steam's protocol ask: node-steam-user sets the field on every sign-on with a saved sign-in, and SteamKit's sample says a kept sign-in needs it to work. IdleKit now opens the connection to Steam itself, the same way steam-vent opens its own, and adds the field to every sign-on on its way out. Everything else in the message is as steam-vent wrote it, byte for byte, and nothing else on the connection is touched.

  How it was checked: the tests now have a stand-in for one of Steam's servers, which forgets a sign-in the way Steam did. Against it, signing on as 2.7 did is refused on the second connection in the very words of the real log (`Steam answered AccessDenied`), and signing on as 2.8 does is taken every time: three web sign-ins in a row, then a direct connection. With the fix taken out again, the same tests fail at the second connection. Each sign-on is written to the log (`signing on: asking Steam to remember this sign-in`, among the debug lines).

  What is not known yet: that Steam itself now keeps the sign-in. The stand-in follows what was seen on one account and what other projects report; Steam documents none of it. The first sign-in with 2.8 on a real account is that test.

- **A game without achievements is said to have none.** Opening one on the Achievements page showed a red "Couldn't read achievements" with Steam's answer under it, or, for a game with stats but no achievements, an empty list under a search box and the Unlock all, Lock all and Reset buttons. Now the first says "No achievements or stats", with **Check again**. The second says "This game has no achievements" and leaves out what had nothing to act on. A failure to read (Steam closed, no answer in time) still shows as one.
- **A stat with only a lowest or only a highest value** reads "0 or more" or "100 or less" where it read "0 to …".
- **Steam's Play button on a game that isn't installed**, now told in the README: after IdleKit has run such a game, Steam shows Play where Install was, until Steam is restarted. It was seen twice on the test PC, the second time on purpose: Install before, Play after idling the game for 45 seconds, Install again once Steam was restarted. It is Steam's own display, and nothing about the game is changed.

Seen on the same run and left as it is for now: to an account without a web session, the Market, the CS2 Market and Card Farming show only that they need one, where the CS2 Market could show Steam's public listings.

## 2.7

A release for speed. What IdleKit shows and does is as in 2.6, with one exception told below: long tables are drawn a part at a time. Every change was timed before and after on the same machine, and what the changed code gives was held against what 2.6 gave.

The numbers come from a test machine with far more on each page than most accounts have: 1,000 Market items, 1,000 CS2 items, a library of 2,000 games, a game of 500 achievements, 1,500 log lines. For the window they are Chrome's own count of the time a page is busy with one action, the median of three rounds; for the rest, the code built the way the release is. On another PC the numbers will differ; how they stand next to each other should hold.

In the window:

- **The Market's table no longer does a thousand rows' work for one row's change.** Every price that arrived, every tick and every letter typed in a price box drew the whole table again. With 1,000 items a price arriving kept the page busy for 40 ms, a tick for 19 ms, a letter in a price box for 35 ms. Now a change draws its own row: 8 ms, 4 ms and 8 ms.
- **The CS2 Sell table likewise.** A tick went from 119 ms to 6 ms, a letter in a price box from 210 ms to 19 ms, a letter in the filter from 59 ms to 6 ms.
- **Long tables are drawn a part at a time.** This is the one thing that looks different. The Market's table, the CS2 Sell table, the item lists of a new trade offer and the list of games on the Achievements page draw their first 200 rows. More follow by themselves as you scroll towards the end. The two tables have a line under them that says how many rows are drawn, with **Show 200 more** and **Show all**; the two lists end in a **Show 200 more** button. Searching, sorting, the select-all box and listing the ticked items go by the whole list as before, drawn or not. Opening the Market with 1,000 items went from 411 ms of work to 115 ms, sorting it from 193 ms to 62 ms, taking a search away again from 211 ms to 24 ms; opening CS2 Sell from 396 ms to 81 ms. With every row drawn (Show all), a tick on the Market takes 5 ms (20 before) and a letter in a price box 27 ms (41 before); on CS2 Sell 46 ms (146) and 60 ms (264).
- **Money, numbers, dates and times are written by formatters that are made once and kept.** One was made anew for every single amount on screen: 30 to 50 millionths of a second for an amount of money and 110 to 190 for a time of day, against about one with a kept formatter, and a table of a thousand prices is some thousands of them each time it is drawn. What is written is the same, letter for letter: 2,742 values were compared with what 2.6 wrote, in seven languages and time zones.
- **Achievements.** Switching one achievement of 500 went from 57 ms to 5 ms. With a library of 2,000 games, the first letter typed in "Find a game" went from 300–400 ms to 20–30 ms: the list was put in order and drawn whole again for every letter, and is now put in order once.
- **The Logs page** with 1,500 lines: coming back to it went from 288 ms to 100 ms, taking a filter away from 138 ms to 49 ms.
- **A new trade offer.** Typing the note no longer draws both item lists again, and ticking an item draws that item.
- **CS2 search results** are no longer drawn again for every letter typed above them.
- **Pictures in long lists** (achievement icons, Market items) are fetched as they come near the part in view, not all at once.

Behind the window:

- **The two parts of the CS2 inventory are asked for at the same time** (the items you can sell and trade, and the trade-protected ones). The wait is the longer of the two answers, not one after the other: against a stand-in for Steam that takes 400 ms for each, the inventory was read in 410 ms where 2.6 took 815 ms.
- **A Steam inventory answer is read where it lies.** It was copied whole, twice, before any of it was read. For 2,000 items (2 MB) gathering the items took 6 to 9 ms and now takes 1 ms. A game's achievements are read the same way.
- **Games are put in order by name with each name lowered once**, not once for every pair compared: 5,000 games in 0.5 to 1 ms where it took 3.4 to 4.3 ms.
- **Scrubbing a log line** (every line is, before it is kept, shown or written) took 5 to 6 millionths of a second for a line with nothing to hide, and takes under one. The patterns that were slow to say no are asked only of a line that holds what they can't match without: the start of a Steam ID, three dots for the four numbers of an address, "::", five colons, forty key-like characters in a row, one of the cookies' names. What is hidden is the same: the result was held against 2.6's more than 30,000 times, over some 8,000 lines, each with and without names to hide.

One fault, found on the way and fixed (made to happen in a test first):

- **A log line could fault on digits of other scripts.** A run of digits that begins like a Steam ID (7656119…) and is seventeen bytes long, but holds digits that take two or three bytes each, was cut in the middle of one of them. Nothing IdleKit writes itself has such a run; the name of an item or a game could have.

Timed and left as it is: starting up (about 170 to 190 ms until the first page shows, either way), the Library (a letter in its search takes 3 ms with 2,000 or with 5,000 games), and what each page does when left alone (5 to 25 ms of work in five seconds).

## 2.6

A release of fixes. Each fault below was made to happen first (in a test, in the browser preview, or with the app run against a stand-in for Steam) and then fixed, and the same check passes now; where the same mistake sat in a second place, it was put right there too. Nothing new to learn; a few things read differently on screen.

CS2 Market:

- **A purchase, a buy order, a trade offer or a listing whose answer never arrives is no longer called failed.** When the connection broke off after the request had gone out (or a server in front of Steam answered in its place, or Steam said it had timed out), 2.5 said "Not bought", "Not placed" or "not listed", or showed the raw error, though Steam may well have done it, and "Send the offer" stayed there to press a second time. Now the dialog says **Steam didn't answer**: that it may have gone through all the same, and where to look before trying again (your inventory and your wallet, shown as it was before and as it is now; My orders; your sent offers; your listings). The same dialog offers no second try, and the lists behind it are read again by themselves.
- **Waiting for a purchase to be confirmed survives a hiccup.** While Steam waits for you to approve a purchase in the mobile app, IdleKit asks every few seconds. One of those asks going unanswered ended the wait with "Not bought", with the purchase still waiting at Steam. Now it keeps asking (up to four unanswered asks in a row), and a refusal that follows a lost ask is shown as "may have gone through".
- **My orders shows your CS2 listings however many listings the account has.** Steam hands out an account's listings of every game together, a hundred at a time, and 2.5 read the first hundred: with a few hundred trading cards for sale, the CS2 listings never showed. All of them are read now (up to 3,000; past that the page says how many weren't read).
- **Prices above 42,949,672.95 show as they are.** In a currency of many small units (dong, rupiah) a dear skin costs more than that, and 2.5 showed every such price as 42,949,673 and would have sent a purchase with the wrong total. Prices, order books, the price history and your own listings are shown in full now; buying such a listing is left to Steam's own market page, and the dialog says so.
- **"Show more" keeps its place.** When Steam sent a listing or a search result IdleKit couldn't read, the next ones were asked for from the wrong place: a listing showed twice, or the list ended early with "Show more" gone. A listing also showed twice when it was bought with a second page open.
- **Another account, a clean page.** Picking another account while an item was open, or with items ticked on the Sell tab, kept the first account's item and ticks.
- **The Sell tab reads prices it can trust.** An order book that couldn't be read once is read again when its item is ticked again; a price is no longer suggested from an order book read long ago; an order book can't stay "on its way" for good after the tab is left mid-read; and when your wallet can't be read, amounts are no longer shown as US dollars and nothing can be listed until it can.
- **A refresh that fails leaves what was there.** The order book and the listings read before stay in view, with a line saying they couldn't be read again.
- **Cancelling and removing.** After cancelling an order or removing listings the lists are read again even when Steam's answer never came, and an order cancelled while the list was being read no longer comes back from that older reading.
- **A trade link is read however it was copied:** without the `https://`, with words around it, or with `&amp;` in it (2.5 took that one and dropped its token without a word, so the offer was refused).
- **An update can't install itself in the middle of a purchase.** With "install updates by itself" on, IdleKit already waited while it priced or listed; buying, placing an order and sending or accepting an offer now count as work under way too, also between two asks of a purchase that waits to be confirmed.

The rest of IdleKit:

- **Another account no longer inherits what was typed or opened for the first.** On the Market, a price typed for one account's item stayed in the box for another account's item of the same name. On Card Farming, the badges checked for one account showed under the other, where skipping a game would have gone to the wrong account. On Achievements, a game left open showed the first account's count.
- **Only numbers count as numbers.** A stat box took "abc", "0x10" or "1.5" (for a whole-number stat) as a changed value; the Market's price box read "0x10" as 16.00. Pasting a game's store address into Add by AppID added the address's digits run together (`…/app/1145360/Hades_2/` became app 11453602); now it adds the game. A decimal typed into a whole-number setting ("12.5" games at once) was refused when saved, and every setting changed after it was refused with it.
- **Amounts in a currency IdleKit has no name for are no longer written as US dollars**, and eight more of Steam's currencies have their names. The Market writes no amount out as money before Steam has said which currency your wallet is in.
- **An older answer can't undo a newer one.** Two changes made close together (two favourites, say) could leave the first one showing as not made.
- **One fault no longer breaks everything after it.** A fault while a list or the settings were in use left them unusable until IdleKit was started again; now the fault is logged and the rest goes on. The log also keeps hiding sign-in names after such a fault, where before it would have written them out.
- **Arithmetic at the edges:** fees on the largest prices no longer run past what a price can hold, a price is no longer suggested from an overflowed sum, and a number from Steam too large to be what it stands for (a trade offer's state, a game's number) is dropped instead of being cut down to a valid one.

## 2.5

- **A CS2 Market page.** Counter-Strike 2's items on the Steam Community Market, inside IdleKit: cases, keys, skins, knives, gloves, stickers and the rest. It asks Steam the way Steam's own market pages do, and sits under Market in the sidebar.
- **Browse and search as on Steam.** The same kinds to pick from (Pistol, SMG, Rifle and the other classes, each with its weapons; Container, Sticker, Gloves, the other kinds; Collection), the further filters a choice opens (Exterior, Category, Quality, Tournament, the sticker, patch and graffiti filters), a price range, Steam's eight ways to sort, searching descriptions too, and names offered as you type. Each result shows how many are listed and what they start at.
- **An item's page.** Its listings twenty at a time, cheapest first, each with its wear (the number, and where it falls between Factory New and Battle-Scarred), its pattern, its stickers and charms, and its price as the buyer pays it with the seller's part beneath. Inspect opens that very item in the game. Pick a wear, or StatTrak, to see only that kind. The order book (how many are for sale from what price, how many are wanted up to what price) is read again every 20 seconds, and the price history is a chart of the last week, month, year or all of it, with the same numbers as a table. Cases, keys and stickers, which sell by the piece, show both sides of their order book.
- **Buy with your Steam Wallet.** Buy on a listing lays out the seller's part, the fees and the total, and what the wallet holds before and after. Nothing is sent before you tick the Steam Subscriber Agreement box and press the button, and it is sent once. When Steam wants a purchase confirmed in the mobile app, IdleKit waits and completes it once you approve; Stop waiting buys nothing. A price in another currency than the wallet's, or more than the wallet holds, is never sent to Steam.
- **Buy orders.** An order to buy 1 to 100 of an item at up to a price: at or above the cheapest listing it buys right away, which is how cases and keys are bought; below it, it waits for a seller. **My orders** lists your open orders and your CS2 listings, to cancel or take back.
- **Sell from your CS2 inventory.** Every item with its wear. Items received in a trade in the last week show as trade protected, and what can't be sold says why. Tick an item to read its lowest listing and highest offer: a price is suggested by the same rule as on the Market page, with what you receive after fees beside it. One last look lists everything before it goes on the market.
- **Trade offers.** The open offers you received and sent, with what each side gives. Accepting asks you to look at both sides first, and an offer that asks for items and gives none is marked as that. Decline, cancel, or make a new offer from the other player's trade link: pick from your items and theirs, add a note, look at both sides once more, send. What still needs confirming in the mobile app says so.
- **In the log:** every search, item opened, purchase, order, listing and offer, with how it ended, in words (`Bought AK-47 | Redline (Battle-Scarred) (listing …0001) for SAR 85.51 (SAR 74.37 to the seller, SAR 11.14 in fees); the wallet now has SAR 414.49`). Never the trade link or its token, the other player's whole Steam ID, a billing address or the sign-in.
- **Not yet tried on Steam itself.** Searching, listings, order books, price history and the filters follow what Steam's market answers a visitor who isn't signed in. Buying, buy orders, the wallet, your own listings and trade offers need a sign-in: they follow Steam's own page code and its Web API documentation, and were tested against a stand-in for Steam. The README says what to check first. A purchase on Steam is final, so start with something small.

## 2.4

- **A whole inventory priced in about a minute, not a quarter of an hour, when Steam's search gives its prices in your currency.** Until now every item took a request of its own, 1.5 seconds apart: 645 items, 16 minutes. Steam's market search answers for up to a hundred items at a time, so IdleKit now asks it first, by game: a few dozen requests give every card, emoticon, background and booster its lowest listing and how many are listed. The table fills within moments of the first answers.
- **Buy orders are read behind that, ticked items first.** The search says nothing of buy orders, so each item's order book is still read, one item at a time as before, but in the background: the bar says "Prices are in. Reading buy orders", the Highest offer column shows "…" until an item's turn comes, and a price to ask is already suggested from the lowest listing. Tick an item and its buy orders are read next. When they come in, a suggested price that would have landed on a buyer's offer is corrected, as before. Buy orders read in the last day stay shown while the lowest listing is refreshed.
- **Only when Steam's search answers in your wallet's currency.** Without a sign-in the search gives its prices in US dollars. IdleKit uses its prices only when they are in the currency your wallet is in; otherwise, or when the search doesn't answer as expected or is refused twice in a row, prices are checked one item at a time, exactly as in 2.3, and the search isn't asked again for a while. The log says which happened ("Quick prices: 612 of 645 item(s) priced from 27 request(s)…", or why not).
- **Items Steam has no market for aren't asked about again within the hour**, and a price that came from the search stays when its order book can't be read.
- Every step is in the log: each search with what it asked for and how much of it was wanted, the pauses Steam asks for, when the order books start and how many are ticked or still without a price.

## 2.3

- **The web session survives updates and restarts.** Before, the web session (what the Market, card farming and the games list use) lived only in memory. At every start IdleKit made a new one from the saved sign-in by asking Steam over HTTPS. Steam now refuses that for sign-ins like IdleKit's, and right after refusing, it turned down the saved sign-in as well. That is why the Market said "Sign in to this account again" after every update. Now the web session is kept in the system's credential store with the saved sign-in, so a restart or an update uses it at once, with nothing asked of Steam. When it runs out (usually after about a day), IdleKit makes a new one the only way Steam still allows: over a short connection to Steam's own servers, signed in with the saved sign-in and signed off right after. A direct account uses its own connection for this. **After installing 2.3, sign in to each account once more**: the saved sign-ins from before were turned down by Steam, and the new ones last.
- **"Sign in again" only when it's true.** When Steam refuses a saved sign-in, the Accounts page says so on the account ("Steam refused the saved sign-in") with a **Sign in again** button, and IdleKit stops asking Steam with it until you do. A Steam server that's busy, says to try another server, or doesn't answer no longer counts as a refused sign-in: IdleKit tries again a little later instead. When Steam is limiting sign-ins, direct accounts wait 15 minutes or more before trying again, since trying sooner only keeps the limit going. Pages that need a web session while a new one can't be made get the same answer for 30 seconds instead of each asking Steam again.
- **A web session Steam stops accepting is replaced by itself.** When a page comes back as if nobody were signed in, the Market and the web session test make a new web session and try once more, instead of showing an error.
- **Every action and every network request is in the log.** Each request IdleKit sends writes one line: where it went (the address without its query, which can carry a sign-in), the answer's status and size, and how long it took, or why no answer came. Retries and pauses say why and for how long. Each step with Steam's servers is written down with its time: the server list, reaching a server, the sign-in and Steam's answer to it, signing off, why a connection ended and when the next try is. So is each step of the web session: kept from before, made new, or why not. Background actions in the window are written down too, at most once a minute each with how often they ran. The Market's price check names the items with no market, says whether a pause came from Steam asking to slow down or from Steam having trouble, and gives its time per item. Updates log the download's size and time and the hand-over to the installer. As before, sign-in names, Steam IDs, tokens and addresses are left out of every line. log.txt now keeps up to 4 MB before it starts a new one.
- **Direct accounts connect after the update check at startup.** When an update installs as IdleKit starts, accounts no longer sign in to Steam just to be signed off again a moment later.
- **The window can't miss a change while it starts.** A status that changed while the window was opening (an account that came online, say) could be missed, leaving "Connecting…" on screen. The window now listens before it reads the app's state, and applies whatever is newer.

## 2.2

- **Prices check by themselves.** Opening the Market's Inventory tab checks the prices of every marketable item, with no need to select them first: the ones the table shows come first, and each price shows as soon as it arrives instead of all at the end. Items waiting for theirs show "…", and hovering over a price shows when it was checked, or why there is none. A search, filter or sort made while the check goes on moves the items it shows to the front. **Refresh prices** checks again the items selected, or every item shown when none are.
- **Checking prices is much faster, and works with Steam's new market.** Steam's market changed in November 2026, and the old way of finding an item's order book stopped working for items IdleKit hadn't priced before. Each item now takes one small request instead of a page download and a second request, and a slow answer no longer holds up the next one: a new request starts on time, with up to three waiting for their answers. When Steam asks IdleKit to slow down, every request waits, then carries on at a slower pace, instead of failing.
- **Prices are kept for an hour**, also across restarts, so opening the Market again shows them at once without asking Steam. While the Market stays open, they're checked again once they're an hour old. When a check stops halfway (you listed items, or Steam asked to wait), it carries on by itself; Cancel stops it until you refresh or reload the inventory.
- **Sort the inventory by any number in it.** Click the head of Owned, Sell, Lowest listing, Highest offer, Buyer pays or You receive to sort from lowest to highest, again for highest to lowest, and a third time to go back to the inventory's order. Items with nothing in that column go last. The sort is kept after a restart, and a row you're typing in stays where it is until you're done.
- **Prices in your wallet's currency with Steam's new market page.** IdleKit now reads the currency from the page's new layout as well as the old one. A changed pricing step or limit in Settings now shows in the table straight away.
- Removing listings reloads the inventory too, since the items go back into it.

## 2.1

- **Upcoming Events asks Valve's page once at startup.** When the page couldn't be reached, IdleKit asked for it twice in a row as it started, and wrote two warnings. Now the list it already has shows at once and the page is asked for once. When the same failure comes back an hour later, it's noted quietly instead of as a new warning.
- **Reading Valve's schedule holds up to more changes to the page.** An event whose dates are in a sentence is still found when a subheading follows it, or when a "from … to" that isn't dates comes first, or when its heading has no year but the sentence does. A heading with a bar in it that isn't an event no longer shows up as an event without dates. The fests are still read if the table's "Theme" column is renamed.

## 2.0

- **Select all from the head of the inventory table.** On the Market's Inventory tab, the box at the top of the checkbox column ticks every item the table shows, under the filter and search in use, and unticks them again once they're all ticked. While only some are ticked it shows a dash. Items picked under another filter or search stay picked.

## 1.9

- **Upcoming Events.** A new page in the sidebar lists Steam's upcoming sales and fests: the seasonal sales, Next Fest and the themed fests, grouped by month, with their days and times in your time zone and how long until each starts. The list comes from Valve's own schedule on the Steamworks site, is read again every day at midnight (or when you press Refresh), and is kept for when the site can't be reached.
- **The next event, in the sidebar.** A square above Accounts shows the sale or fest that's on, or the next one: the days to go (or left), its name and its days. Clicking it opens Upcoming Events. In a short window it shrinks to a few lines.
- **Card Farming, with a capital F**, in the sidebar, the top bar and on its page, like the other names there.

## 1.8

- **Seven more themes.** Four dark ones: Obsidian (true black, for OLED screens), Harbor (deep blue-slate), Moss (green-grey) and Plum (purple). And three light ones: Paper (warm cream), Frost (cool blue-white) and High contrast (black on white with strong lines). Settings → Appearance shows the dark themes in one row and the light ones in the next.
- **Ten running colors, and any color you pick.** Orange, Orchid, Blue, Mint and Silver join Amber, Rose, Violet, Cyan and Lime. On a light theme each one takes a deeper shade that reads on a light background, and the swatches show the shade that will be used. The last swatch opens a color picker for any color. The window takes the color while you pick, and text on it turns black or white, whichever reads better.
- **The Market loads by itself.** Once the account has a web session, opening the Market loads your inventory and your listings, with no button to press. Signing in to a web session while the Market is open loads them too. They stay loaded while you look at other pages or switch accounts and back; Refresh loads them again. When Steam doesn't answer, you see the reason once, not once for each, and the Market tries again the next time you open it.

## 1.7

- **The tray icon warns when the Steam client isn't signed in.** While the account selected in IdleKit uses the Steam client and the client isn't signed in to it, the tray icon wears a small amber warning sign in its bottom-right corner, and its hover text says "Steam client not signed in". The sign goes away within a few seconds of Steam signing in.

## 1.6

Fixes from a review of the whole app, for card farming above all.

**Card farming**

- **A game Steam won't start is tried again.** It used to be skipped for the rest of the run. Now the next game is farmed meanwhile, and the one that failed gets two more tries, two minutes apart.
- **One game's card page can't stop the run any more.** When a game's card page kept failing, the whole run stopped after five checks with "the web session may have expired". Now IdleKit looks at your badge page to tell the two apart: when Steam answers that one, only the game whose page fails is set aside, after three checks, and the others are farmed. When Steam doesn't answer at all, farming keeps idling and checks again later, as cards keep dropping while Steam's pages are down. A run only stops when Steam says the sign-in has ended, three checks in a row, and then it says to sign in again.
- **Steam's "An error was encountered" page no longer counts as "no drops left".** That page comes with an OK status and no drop count. It used to mark the game as done, with a card counted that never dropped. Now only a page that says how many drops are left counts, and anything else is checked again. The badge pages are read the same way, so a broken page can no longer end a run at once with "Finished — 0 cards" or leave games out.
- **"Finished" names any game that couldn't be farmed**, and the list shows those games as "Couldn't farm", with the reason.
- After a game fails to start, the next one starts straight away instead of 30 seconds later.

**Connections and startup**

- **A direct connection can't hang on "Connecting…" any more.** Finding Steam's servers, connecting and signing in now get 30 seconds; one that hangs counts as failed and is tried again like any other. Password sign-ins get the same limit for reaching Steam.
- **Steam's list of servers is kept** for an hour, and on disk between starts, so reconnecting is quicker and still works while Steam's directory is down.
- **Each account starts on its own at launch.** One that isn't ready, such as a slow connection or a Steam client signed in to another account, no longer holds up auto-idle or card farming for the others. An account the Steam client isn't signed in to stops being waited for after 30 seconds, where it held everything up for five minutes.
- **Web sessions refresh one account at a time each**, so a slow refresh for one account doesn't hold up farming or the market for the others.
- **Auto-idle starts without waiting for the games list.** The names follow once the list is in.
- **Page loads try again when a connection can't be opened or drops on the way**, after 3 and then 8 seconds, and a connection that can't be opened gives up after 10 seconds instead of 30.
- The look for updates at startup runs while accounts connect and wait for Steam, and isn't repeated eight seconds later.

**Achievements**

- **Closing the window to the tray closes an open achievement list.** An open list keeps its game running in Steam, so with the window in the tray you showed as in-game, with playtime counting, and automatic updates waited for the list to close. The list opens again when the window comes back.
- **A game's achievements open sooner:** the game starts in Steam while its global unlock rates download, instead of one after the other, and the rates are kept for an hour.

**Also**

- Automatic updates wait while a sign-in is under way (a QR code on screen, or a Steam Guard code being typed).
- The settings file is written to disk in full before it replaces the old one, and the copy before is kept as `config.json.bak`. If `config.json` is ever empty or missing, for instance after a power cut during a save, IdleKit uses that copy instead of starting with no accounts.
- Pictures are read from disk away from the window's own thread, so a big library scrolls smoothly on a slow disk.
- The market saves what it looks up once per run instead of after every item, and doesn't wait after the last item.

## 1.5

- **Updates install by themselves.** When a newer version is found and nothing is running, IdleKit installs it and restarts, without asking. “Nothing running” means no idling, no card farming, no unlocking, no market work and no open achievement list. While something is running it waits, checks once a minute, and the bar offers “Install and restart now”. There is a switch for it under Settings → Updates; it is on.
- **At startup the update comes first.** IdleKit looks for a newer version before it starts anything, so a PC that starts IdleKit at sign-in gets the new version before auto-idle or card farming begin. If it was started in the tray it comes back in the tray; if its window was open it comes back with the window open.
- **It looks every half hour**, where it was every four hours.
- **A look that fails is repeated much sooner:** once more after a few seconds, then after one, two and five minutes, then every ten. Before, the gaps were ten minutes three times and then an hour, which is why a new version could take a long time to show up on a connection that drops requests.
- **The log says why a look failed.** “error sending request” is now followed by the reason, such as a timeout or a name that couldn't be found.
- If an automatic install doesn't take, IdleKit doesn't try that version by itself again for twelve hours, so it can't restart over and over.

## 1.4

- **Pages come back as you left them.** Opening another page used to reset a page to its defaults: the Library went back to “All games” sorted by “Name”, the Market to its Inventory tab, the Logs to everything.
- **Saved across restarts:** the Library's filter and sort, the Market's tab and item filter, and the Logs page's level. They are kept with the settings.
- **Kept until IdleKit closes:** search text on every page, the Library's “Only NSFW games”, and on the Achievements page the Manager or Unlocker tab, the achievements or stats view and the locked or unlocked filter. A fresh start clears these, so a search or the NSFW games don't come up by surprise.

## 1.3

- **An NSFW box in the Library**, beside the sort box, with three choices:
  - **NSFW games hidden** and **NSFW games shown** switch “Hide NSFW games” on and off, the same setting as the switch in Settings, so it applies to every page.
  - **Only NSFW games** shows just the games Steam labels “Adult Only Sexual Content” or “Frequent Nudity or Sexual Content”, to see which ones they are. It is a look at the Library only: the setting stays as it was, and the box goes back to it when you leave the page.

## 1.2

- **Games shown as “App 1030300” now get their names.** An account that uses the Steam client on this PC, with no web sign-in, gets its games list from Steam's files. Those name the games that are installed, but list a game that was played and is no longer installed by its number only, and Refresh read the same files again. IdleKit now asks Steam's store for the names of those games, with the lookup that already finds their covers, so it needs no sign-in. The names appear a moment after the list the first time and are kept after that.
- A name the game already has, from Steam's files or one you typed when adding a game by AppID, is never replaced. A game Steam's store has nothing on keeps its number.
- A game added by AppID without a name gets its name the same way.

## 1.1

A copy of IdleKit that was left running never noticed new releases. This release fixes that. **A copy older than 1.1 still has the fault, so install this one by hand once** (or press the check button under Settings → Updates in the old copy).

- **IdleKit keeps looking for updates while it runs.** It used to look once, a few seconds after starting. A copy left open or in the tray for days never looked again, and a look that failed, for instance on a busy connection at startup, was not repeated. Now it looks every four hours, and after a failed look again in ten minutes.
- **A newer version stays announced.** Besides the bar under the top bar, the version line at the bottom of the sidebar says “1.1, 1.2 available” for as long as that is so, also after the bar was closed. Clicking it opens Settings, where the update is installed. Updates are still never installed without asking.
- **The version is shown beside the name** at the top left of the window.
- Every look for updates now leaves a line in the log, also when nothing newer was found, so `log.txt` shows whether and when it looked.

## 1.0

- **Hide NSFW games.** A new switch under Settings → Appearance. When it is on, games that Steam labels “Adult Only Sexual Content” or “Frequent Nudity or Sexual Content” are left out of every list in the window: the Library, Idling, Card farming, the Achievements manager and unlock queue, and the Market's inventory and listings. Games Steam labels only “Some Nudity or Sexual Content”, such as many mainstream games, stay.
- Hiding is about what the window shows. A hidden game that is on the auto-idle list, in the unlock queue or has card drops left keeps running; the pages say how many games are not shown.
- What a game contains comes from Steam's store, with the lookup that already finds its pictures, and is remembered on disk. With the switch on, a game is shown only once Steam has answered for it, so the first time the lists fill in after a moment. If Steam can't be reached, the page says how many games are waiting and offers to ask again.
- Lines on the Logs page that name a hidden game are left out there. `log.txt` still has them.
- It is off unless you turn it on.

## 0.9

Fixes for two faults that 0.8 brought to the Logs page, and two precautions.

- **The Logs page follows the newest line again.** Since 0.8 it stopped following once it held 1,500 lines: new lines arrived below the visible part.
- **A long newest line is shown whole.** Since 0.8 a new line long enough to wrap showed only its first row until the next line arrived.
- **Log lines reach the window even when it draws nothing.** New lines are added when the window draws a frame. If it draws none, as a hidden window may not, a timer now adds them within half a second, and no more lines wait than the page keeps. `log.txt` was never affected.
- **Each idling game's helper checks in with Steam four times a second.** 0.8 lowered this from ten times to once, which is slower than Valve advises. Nothing is known to have gone wrong with once; four keeps most of the saving.

## 0.8

Speed work from the performance review. Nothing looks or behaves differently.

- **The Library redraws only what changed.** Selecting a game, typing in the filter or changing a list used to redraw every tile on the page; now only the tiles whose game changed are redrawn. With 150 tiles shown, selecting a game went from 14–19 ms of work to 1–5 ms.
- **Bulk actions are one step.** Adding many selected games to auto-idle is one command with one save, not one of each per game.
- **A smaller, more tightly built program.** The release is now optimized across the whole program. On the Linux test build the app shrank by a quarter.
- **Less work in the background.** The top bar and the Idling, Card farming and Achievements pages no longer redraw every second when nothing on them is counting. Each idling game's helper checks in with Steam once a second, not ten times. The Logs page draws a new line without redrawing the others.
- **Small savings.** Text patterns used to read Steam's pages are built once and reused, and reading one setting no longer copies all of them.

## 0.7

- **The window has its own title bar.** The separate Windows bar above the app is gone. Minimize, maximize and close now sit at the right end of IdleKit's top bar, and the window is moved by dragging any empty part of that bar or the logo beside it. A double click on the bar maximizes or restores the window.
- Closing with the new button works as before: it asks, goes to the tray or quits, whichever is set in Settings.
- The window is still resized by its edges, and Alt+F4 and the Windows key with the arrow keys work as they did. The layout menu that Windows 11 shows when the mouse rests on a maximize button does not appear on the app's own button; dragging the window to a screen edge still snaps it.

## 0.6

- **Pictures no longer take over the connection.** Opening the Library used to start a download for every cover near the screen at once, dozens at a time, which could slow the whole network on a slow line. Now at most three pictures are fetched at a time: the tiles on screen first, then the ones just below, and nothing for tiles far away until you scroll near them.
- **Each picture is fetched once.** Covers, banners, icons and avatars are kept on disk (`%LOCALAPPDATA%\dev.idlekit.app\pictures`) and shown from there afterwards, without touching the internet. A picture Steam turns out not to have is remembered too, for three days, and not asked for again at every start.
- **Your profile picture shows up.** It is taken from Steam's own copy on this PC when there is one, so it needs no network at all. An account whose profile couldn't be read when it was added, which left it without a picture for good, is now tried again at each start.
- While a picture is on its way, the tile shows the game's name instead of staying blank.
- The log gets one line per run of fetching ("Fetched 24 pictures from Steam, …"), not a line per picture.

## 0.5

Releases are now numbered 0.5, 0.6 and so on, one step per release; after 0.9 comes 1.0. This one follows 0.2.2.

- **The log keeps more out.** Shortened IPv6 addresses, a Steam ID written right next to other text, and your Windows user name in any folder path (not only under `C:\Users`) are now replaced too.
- **The log garbles less.** The line for signing in by name and password is whole again. A folder path no longer swallows the rest of its sentence, version numbers are no longer taken for network addresses, long names made of words (achievement IDs, market items, Steam's web addresses) are no longer hidden as if they were keys, and a sign-in name that happens to be an everyday word such as "steam" is no longer blanked out everywhere.
- When `log.txt` starts over at 2 MB, the new file begins by saying again which version is running on which system. If the full file can't be set aside, it is emptied instead of growing without end.
- A line written at the very moment the log file is opened can no longer miss the file.
- "The window is ready" is now written once the first page is on screen, and a start that fails is logged. The check each setup file goes through before it is published waits for that line and fails if the log reports a fault in the window or the app.

## 0.2.2

- **A log file.** IdleKit now writes what it did and what went wrong to `log.txt`, so there is something to look at after a problem even when the app was closed or crashed. The Logs page has a **Show log.txt** button that opens its folder (`%APPDATA%\dev.idlekit.app`). The file starts over at 2 MB, keeping the previous one as `log.old.txt`.
- **Every action is written down:** each thing done in the window with how long it took, or the error it ended with; changed settings, value by value; what the close button and the tray menu did; each run's IdleKit version, system and web view version, and whether it was started at sign-in; and faults in the window or the app that nothing else caught.
- **Nothing private goes into it.** Sign-in names, Steam IDs (only the last four digits are kept, as "account …1234"), passwords, Steam Guard codes, cookies, tokens, QR sign-in links, e-mail and network addresses, custom profile addresses and your Windows user name are replaced before a line is stored, shown or written. The log does say which games (by number and name), achievements and market items an action was about.
- The check each setup file goes through before it is published now also makes sure the window's contents load, that the log file is written, and that it holds neither the user name nor the computer name.

## 0.2.1

- **Start on launch waits for Steam.** Started at sign-in, IdleKit is usually up before the Steam client is. Auto-idle and card farming used to try once, fail and never start; they now wait up to five minutes for the Steam client (or, for direct accounts, the connection).
- **Achievements without the wait.** Opening a game in the manager, and every change or unlock, waited up to 12 seconds for a signal that the current Steamworks SDK no longer sends. A game without achievements now shows an empty list instead of an error.
- **Card farming** no longer takes a game's foil badge for the game itself, which could end that game's farming early. When none of the games could be started it says so instead of "finished".
- **Playtime booster** counts its minutes from when the boost is set, not from when the game began idling.
- **Market in any wallet currency.** Fees, the lowest possible price and the step between prices now come from the numbers Steam publishes for your wallet, instead of assuming US dollars.
- **Windows:** after Steam crashes, IdleKit no longer believes it is still running.
- Smaller fixes: a direct account's games are no longer shown as idling when Steam couldn't be told about them; a pasted cookie is stored as just the cookie; removing an account also removes its Steam Guard token; the unlocker reports achievements with "/" in their name correctly; a failed update says that idling was stopped for it.

## 0.2.0

- **Runs in the tray.** Closing the window can keep IdleKit going in the system tray. The first time, it asks; the choice is under Settings, Running in the background.
- **Starts with Windows**, optionally straight into the tray, so idling and card farming can begin without opening anything.
- **Updates itself.** IdleKit looks for a newer release when it opens and installs it when you say so.
- **Game art.** Covers in the library (or wide banners) and each game's icon in every list.

## 0.1.0

- Idling and playtime booster, card farming, achievement manager and unlocker, market seller, and multiple accounts with three ways to sign in.

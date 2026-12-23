# Next Transit

A BUSY Bar app that shows the next bus, metro or RER you can actually catch in Paris and Île-de-France, given your walking time to each stop. Data is real-time, from Île-de-France Mobilités (PRIM). This is an independent app, not affiliated with Île-de-France Mobilités or RATP.

![A metro line](screenshots/front-1.png) ![A bus line](screenshots/front-2.png) ![Two lines on one screen](screenshots/front-3.png)

## Features

- Hides departures you cannot reach in time, and tells you when to leave.
- Up to 8 lines, each with its own stop, destinations and walking time.
- One or two lines per screen, with automatic rotation.
- Tells live times from scheduled ones, and never shows old data as live.
- Stays within your daily PRIM quota.
- French or English.

App id: `app.thymotep.paris_next_transit`. Needs firmware with HTTP API 29.1.0 or later (tested on firmware 1.6.2), and Wi-Fi.

## Setup

You need Node 24 (`nvm use`) and a free PRIM key from [prim.iledefrance-mobilites.fr](https://prim.iledefrance-mobilites.fr), available as `PRIM_API_KEY` in your terminal. On a Mac, to keep it in the Keychain:

```sh
security add-generic-password -U -a "$USER" -s PRIM_API_KEY -w
echo 'export PRIM_API_KEY="$(security find-generic-password -s PRIM_API_KEY -w)"' >> ~/.zshrc
```

With the bar connected over USB:

```sh
npm install
npm run build && npm run app:install
npm run setup -- --key     # copies the key to the bar
npm run setup              # adds or changes lines
npm run app:run
```

`npm run setup` searches the line and the stop by name, calls PRIM to check that they return data, lists the destinations seen, and fills in the official colors. It warns when a stop has scheduled times only, or none. The app reads its settings at start, so run it again after a change.

The same without questions:

```sh
npm run setup -- --list
npm run setup -- --slot 1 --line "metro 1" --stop "Nation" --directions "La Defense" --walk 7
npm run setup -- --slot 1 --walk 12
npm run setup -- --slot 1 --off
```

Over Wi-Fi, add `--addr <host>`.

Without a computer, fill in the app's settings by hand: the PRIM key, then for each line its number, line ID, stop ID and walking time. The IDs are in the open datasets on [data.iledefrance-mobilites.fr](https://data.iledefrance-mobilites.fr).

## Reading the screen

In French, with the English text in brackets:

- Large number: minutes until departure. `~12` is a scheduled time, not a live one.
- `Sortir 6'` (`Leave 6'`): leave in 6 minutes. `Sortir !` (`Leave !`): leave now. Green: 5 minutes or more. Amber: under 5. Red: now.
- `Toutes les 3'` (`Every 3'`): every train PRIM lists leaves before you could get there, but the line is frequent. The figure is the average gap between those trains. PRIM lists only the next few metros, about 12 to 15 minutes ahead, so this is normal for a long walk.
- `Trop tard` (`Too late`): departures exist but none can be caught.
- `Pas a jour` (`Outdated`), in grey: the last refresh failed or is late. After 3 minutes of failures the data is dropped and an error is shown.
- The two dots show whether you see the next or the following catchable departure.
- With two lines per screen: `>>` leave now, `>` leave soon, a dot when there is time, `?` not up to date.

| Control | Action |
| --- | --- |
| Wheel | previous or next line; pauses rotation for 20 s |
| OK | next or following departure |
| Start | refresh now, at most every 15 s |
| Back | quit |

## Settings

Editable in the bar's web interface, or with `npm run setup` for the lines.

| Setting | Default | |
| --- | --- | --- |
| Language | French | French or English |
| PRIM API key | empty | stored on the bar, masked in its interface |
| Lines per screen | 1 | 1 or 2 |
| Rotation | 8 s | |
| Safety margin | 1 min | added to every walking time |
| Refresh | 60 s | time between two refreshes of a line |
| Active from / until | 06:00 to 23:00 | outside, no PRIM calls and a black screen (a button shows when it resumes); equal times mean always |
| Requests per day | 900 | the app stops there |

Each of the 8 lines has a mode, number, colors, line ID, stop ID, destinations, optional display name and walking time.

- **Stop ID**: `SP:462358` for a whole stop, `463159` for one platform, or a full `STIF:` reference.
- **Destinations**: parts of names, separated by commas. Accents and case do not matter. `!Mitry` excludes a destination. Empty means all.

## Quota

The default PRIM quota is 1,000 requests per day; it resets at midnight UTC. Lines that share a stop use one request. The app reads the remaining quota from PRIM's own response headers, so requests made elsewhere with the same key count too, and nothing has to be written to flash.

The app runs at full speed until 60% of the daily budget is used, then spreads the rest over the remaining active hours. Four stops every 60 s use 240 requests per hour, so the slowdown starts after about 2 h 15. To avoid it, shorten the active hours, or raise the quota for free under "Ma consommation API" on the PRIM site and then raise "Requests per day" to match.

## Limits

- The clock is corrected with the HTTP `Date` header, not SIRI's `ResponseTimestamp`: PRIM caches some answers, so that timestamp can be about 30 s old.
- PRIM fills in an expected time for distant RER trains that simply equals the timetable. The app cannot tell these from live estimates.
- An out-of-memory error reboots the whole BUSY Bar. RER B answers with about 100 KB, so `src/lib/siri.ts` reads the body outside the JS heap and parses one visit at a time. Do not replace it with `response.json()`.
- An RER B refresh takes 7 to 9 s on the bar. Input and the countdown keep working meanwhile.

## Development

```sh
npm run typecheck
npm test
npm run preview -- <folder>                    # draws sample screens on the bar and saves them as PNG
npm run prim:check -- SP:462358 C01371         # one PRIM call, summarised
```

`src/lib` is pure logic, `src/ui` builds the screens, `src/main.ts` runs the app, `tools` runs on the computer. `test/fixtures` holds real PRIM responses.

## License

[GPL-3.0](LICENSE)

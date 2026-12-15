# HUD Turn — perspective turn arrows on the HUD

The navigation's next turn on the head-up display as an arrow lying on the road ahead. Far away it points straight on. As the junction comes closer it bends in steps of **15° → 25° → 35° → 45°**, and at the junction it turns to the manoeuvre's own angle: 90° for a plain turn, ~40° slight, ~135° sharp. The junction in the picture comes closer with the real distance.

![Approaching a turn, "neon band" style](img/hud_turn_ribbon.gif)

**Limits.** The HUD is a virtual image at a fixed distance and is not registered to the road. This is pseudo-AR: it shows where to go, not the exact spot on the tarmac.

## Where the data comes from

BMW's navigation fills the **route box** (the next turns on the cluster) with its own route and with a phone's through CarPlay / Android Auto (Google Maps, Waze, Apple Maps), when the app passes its guidance to the car. HUD Turn reads that box over SOME/IP (GuidanceEventList, 0xFB1B), read-only.

- On install the Store runs `tools/store_build.py`, which finds the interface in the unit's catalog (`/etc/oap/someip/someip-interfaces.json`).
- Between two route box values (300 → 250 m) the distance runs down with the car's speed, so the arrow bends smoothly.
- The cluster must show the route box (CAR → Settings → Displays → Instrument cluster → centre area with navigation).

## Styles

![Styles](img/styles.png)

Neon band · Chevrons (running towards the turn with a wave of light; the default, in green) · Raised 3D arrow · 3D street (the street ahead and the one to take at the turn's angle, a roundabout as a ring) · Thin line. Black is see-through on the HUD, so the street is drawn dark grey with lighter kerbs.

## Roundabouts and complex junctions (automatic)

- **Roundabout**: every exit up to yours on the ring, the earlier ones grey and numbered, yours in the colour with its number big in a disc. The route box sends only your exit's angle and number, so the earlier exits are spread evenly between the entry and it.
- **Two manoeuvres close together** (up to 200 m apart, a setting): one way through both, "then left · in 80 m" at the bottom right; the second comes from the route box's next event.
- **Fork / exit**: both branches, yours in the colour, the other dimmed.
- Setting "Roundabouts and complex junctions" → "Always a plain arrow" turns this off.

## Exact angles from OpenStreetMap (0.3.0)

The route box only says "right" or "2nd exit". Now the app takes the car's GPS, finds the road you are on and the junction the navigation's distance points at on OpenStreetMap road tiles, and draws the arrow at the **street's real angle** (say 70° rather than 90°). A roundabout's exits sit where they really are; the "3D street" style draws the real streets around the junction.

- Road tiles: 1×1° cells (motorways down to residential streets, with names, one-way and roundabouts), built monthly by GitHub Actions (`.github/workflows/roads.yml`) into this repository's release `roads`.
- **Built-in map of Western Ukraine** (since 0.11.0): the Volyn, Rivne, Lviv, Ternopil, Khmelnytskyi, Ivano-Frankivsk, Zakarpattia and Chernivtsi regions (cells 47–51° N × 22–27° E, 22 MB, `apps/hud_turn/roads_builtin.pack`). It works with no internet, which the car's apps don't have unless the MGU Store's uplink is on (phone hotspot or a USB modem). It is refreshed with an app version: `python3 tools/hud_turn/build_roads_pack.py`. A downloaded cell (when there is internet) wins over the built-in one.
- The car downloads only the cells within 25 km, one a minute, checked by sha256. Offline it uses what it has; without tiles the arrow is as before.
- The page's "OSM map" row: GPS, tiles, the road, the exact angle, the time it took.
- Settings "Exact angles from the OSM map" and "Download the road map".
- Data © OpenStreetMap contributors, ODbL 1.0.

## The arrow along the road's shape (0.12.0)

![Chevrons above, the band below: a road with bends to a right turn at 380, 200, 90 and 15 m, and two frames of the road ahead with no manoeuvre](img/road_shape.png)

- **To the turn**: the arrow runs along the real road from the map, from the car to the junction, with every bend between. The scale is the straight arrow's (the junction at the same depth), so the bends shrink with the distance but keep their real direction. The turn, the roundabout and the next manoeuvre sit at the junction turned to the road's direction there.
- **The turn itself**: after the junction the arrow follows the street you turn into as it lies on the map (16 m), still coming round bit by bit as the junction nears.
- **Between turns**: with no manoeuvre near (or one further than "Show from"), the road ahead is shown when it bends by 20° or more within the next 120–300 m (about 10 s of driving). The arrow is a little dimmer: it shows the road, it does not say "turn". It goes 2 s after the bend. From 15 km/h, also with no route.
- Between GPS fixes (one a second) the car is moved along the road by its speed, so the arrow moves smoothly.
- A far sharp bend that would leave the picture is squeezed sideways a little.
- Needs the car's GPS and the map (Western Ukraine built in, or downloaded cells). Without them the arrow is straight to the junction, as before.
- Settings: "Arrow along the road's shape from the map" (on by default) and "The road ahead between manoeuvres": only when the road bends (default), always while driving, off.
- The page's "OSM map" row: the shape to the turn (metres, bend) and the road ahead (metres, bend, where).
- Test mode: "the road's bends, then right" and "the road ahead: bends (no manoeuvre)".

## Drawn by the GPU (0.3.0)

The arrow itself is now a 3D mesh in cluster-render: its geometry goes once, and the bend and place go as uniforms, so the shader bends the arrow on the GPU. The chevrons run by the renderer's own animation, no frames from the app. The distance, road, exit numbers and streets stay a picture under the mesh, redrawn less often, so the CPU has little to do. If cluster-render refuses the mesh, the app goes back to the picture (CPU) by itself. Setting "Draw the arrow: GPU / CPU".

![Above CPU, below the same arrow from the GPU](img/gpu_ribbon.png)

The HUD's size now comes from cluster-render (800×480, or 480×240 on F series cars); the picture is never squeezed.

## Look settings (0.4.0)

- **Arrow tilt** (15–42°, 28° by default): lower lays the arrow flatter on the road, seen along it; higher looks from above.
- **Chevron size** (80–200 %). The chevrons have no arrow head at the end.
- **Chevron pulse**: a wave of light along the arrow (default), blinking, or none.
- **Distance and road**: right of the arrow (default, clear of the car's speed and cruise readout), under the arrow (the arrow moves up a little, the text centred under it) or left.

## The app's page

![Page](img/page.png)

Live preview, a chart of the bend over the distance (with the car's point), sources, and buttons: **Test: next manoeuvre** (right, left, slight, sharp, keep right, roundabouts, U-turn, arrival, a road with bends before a turn, the road ahead with no manoeuvre; 500 m in 14 s, works parked), **Demo: all**, **Next style**, **Save navigation data** (writes the route box's last value to `guidance_sample.json` in the app's data folder, to fix the decoder if a firmware sends another layout; it holds road names, no positions).

## Install

1. Needs **cluster-render** (comes with HUD Widgets / Maps on cluster).
2. Store → source `Zakh294/bmw-sugar-apps` → **Check now** → **HUD Turn** → Install.
3. Open the app → **Test: next manoeuvre**: the arrow shows on the HUD.
4. Set a route (BMW navigation, or Google Maps / Waze over CarPlay): the "sources" row counts decoded values.

## If no arrow shows on a drive

The simplest: press **Source diagnostics** twice. A QR report with everything the app and the service know comes up; photograph the codes (two a photo, more presses show the next) and send the photos. `python3 tools/hud_turn/qr_decode.py photo1.jpg …` reads them (`pip install zxing-cpp pillow`).

First press **Source diagnostics** and take a photo: it shows the route box members on the unit, what comes from them and in what shape. "Sources: none" — send `python3 tools/store_build.py --scan-guidance` over SSH. "0/N decoded" — press **Save navigation data** during a route and send `guidance_sample.json`. An access error — the unit's SOME/IP policy keeps the app away from 0xFB1B. Rows starting with **M** are calls (getViewContent, queryContent): where the route box is not sent (as on the X3 seen), the app reads it with them every second; their error or answer shape shows which view and arguments the unit wants. Rows starting with **P** are other turn-like members on the unit (projection, HUD, cluster), shown once they send something; the list at the bottom names all of them.

## Next

Check the GPS source, the road's shape and the time per junction on Ukraine's tiles in the car; lanes from OSM (`turn:lanes`); CarPlay's exact exit angle as another source.

Tested on a PC: `node test/hud_turn/unit.js`, `node test/hud_turn/e2e.js` (incl. the GPU mesh), `python3 test/hud_turn/roads_test.py` (tiles, exact angles and the road's shape on a made-up map), the shaders compiled and drawn in WebGL (`node tools/hud_turn/gpu_preview.js`), Node 8. **Not yet tested in the car.**


## The hud-turn-d service

An optional root service (`native/hud_turn`, installed by the Store with the app) only reads the unit's network traffic and sends nothing. It looks for the cluster's guidance SOME/IP messages (RICServiceGuidance). Since 0.2.0 it also reads the phone's Google Maps / Waze navigation notification over ADB: that is where Android Auto's turns come from. The phone needs USB debugging (and, for Wi-Fi, `adb tcpip 5555` after each phone restart); tap "Always allow" on the first connection. What it sees is the first block of the diagnostics page. Build: `sh tools/hud_turn/build_native.sh`.

## Android Auto's turns from the unit, and the rules (0.10.0)

The unit's Android Auto receiver (the process aapd, Cinemo's library) logs its navigation to the unit's DLT log. hud-turn-d passes those lines to the app as they come and `aa.js` reads the manoeuvre, side, distance and road from them. What to read is set by `data/hud_turn/rules.json`: whose verbose log to ask for, which lines to pass on, the app's own parse patterns and, if needed, uprobes on aapd's functions. The app fetches the file from GitHub every 30 minutes, so a change to the rules reaches the car without a release; raise `version` with each change.

aapd writes the manoeuvre's kind in a line of its own (`convertToGuidanceEvent … Maneuver: NORMAL_RIGHT`); the `add/updateEventsOnRoute()` line gives the side (`direction`) and the road (`description`), and aapd's position line the metres to it (`stepDistance … meters=`).

Important: turn off navigation in the HUD's display settings (My Vehicle → System settings → Displays → Head-Up Display), or BMW's own arrows for Android Auto draw over ours.

## HUD Turn Link (the phone, Android Auto)

1. On the phone, download `hud-turn-link.apk` from the release [hud-turn-link](https://github.com/Zakh294/bmw-sugar-apps/releases/tag/hud-turn-link) and install it (allow installs from the browser).
2. Open HUD Turn Link → "Give notification access" → turn HUD Turn Link on. If Android says "Restricted setting", go to Settings → Apps → HUD Turn Link → ⋮ → "Allow restricted settings" and try again.
3. Start a route in Google Maps or Waze through Android Auto. HUD Turn's diagnostics page shows "HUD TURN LINK: connected", and the arrow appears on the HUD.

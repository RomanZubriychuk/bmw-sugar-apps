# HUD Turn — changes

## 0.12.1 (2026-12-15)

- The updates to 0.11.0 and 0.12.0 were refused in the car: "UPDATE_FAILED: AppManager::install failed due update exceeds 'maxDiskUsage'". With the built-in map the app is 25 MB, and the build declares 20 MiB of disk by default. `app.json` now declares 100 MiB (`maxDiskUsage`): the app, the kit and room for downloaded map cells and logs. A test checks the limit is over the app's size with 40 MiB to spare.
- Otherwise as 0.12.0.

## 0.12.0 (2026-12-15)

- **The arrow along the road's shape.** With the car's GPS and the road map (Western Ukraine built in) the arrow runs along the real road from the car to the junction, every bend of it, not straight. The turn, the roundabout and the next manoeuvre sit at the junction turned to the road's direction there. After the junction the arrow follows the street taken as it lies on the map, still coming round bit by bit. Between GPS fixes the car is moved along the road by its speed.
- **The road ahead between turns.** With no manoeuvre near, the arrow (a little dimmer) shows the road's bends over the next 120–300 m when it bends by 20° or more. From 15 km/h, also with no route. Setting "The road ahead between manoeuvres": only on bends (default), always, or off.
- New setting "Arrow along the road's shape from the map", on by default.
- The road ahead at a way's end takes the way of the same name (turning less than 100°), else the straightest; the road ahead stops at a T junction. Nodes are looked up by an index, so the map work is faster.
- "OSM map" row and the QR report: the length and bend of the shape to the turn and of the road ahead.
- Test mode: "the road's bends, then right" and "the road ahead: bends (no manoeuvre)".

## 0.11.0 (2026-12-15)

- **A built-in road map of Western Ukraine.** The QR report showed the car's apps have no internet (`EAI_AGAIN`), so the monthly tiles of the release `roads` never came and there were no exact street angles. The app now carries the map of eight regions: Volyn, Rivne, Lviv, Ternopil, Khmelnytskyi, Ivano-Frankivsk, Zakarpattia and Chernivtsi (27 cells of 1×1°, 47–51° N × 22–27° E, 22 MB). These are the same OpenStreetMap tiles of 2026-12-14 in a data pack (`roads_builtin.pack`, `tools/hud_turn/build_roads_pack.py`, every cell checked against its sha256). `roads.js` takes a cell from it when the cell was not downloaded; a downloaded (newer) one wins.
- Diagnostics page, row "МАПА OSM": "+ вбудовано 27 (Західна Україна)". QR report: where each cell came from and the exact angle's state.
- The install is 22 MB bigger.

## 0.10.4 (2026-12-15)

- The default look is now the one in the video of the first drive with turns from the unit: chevrons (style "Шеврони"), green, with a wave of light running to the turn; it was the cyan neon band. Settings already chosen in the car stay.

## 0.10.3 (2026-12-15)

- The QR report from the road (0.10.2) showed aapd's lines whole: the manoeuvre line's description is only the road ("вул. Шевченка"), so 0.10.2 did not know the turn and showed no arrow. aapd writes the turn's kind in a line of its own just before: `Impl::convertToGuidanceEvent: Maneuver: NORMAL_RIGHT`. The arrow now comes from that type (NORMAL/SLIGHT/SHARP, U_TURN, KEEP/FORK, ROUNDABOUT…, STRAIGHT, NAME_CHANGE, DEPART, DESTINATION) with the side from it or the event's `direction = RIGHT`; the description is the road. The instruction's words stay the fallback when there is no type.
- Distance: the position line's metres (`meters= 64`) win over the manoeuvre line's rounded number (`distance = 60 , distanceUnit = METER`; `rawDistance` there is no distance), so the arrow bends 15/25/35/45° as the turn nears instead of standing at the full angle.
- The `addEventsOnRouteAsync()` line (a new manoeuvre) is read too, not only `updateEventsOnRoute()`.
- CIEV's `hasStepDistance = 1` is no longer taken for a distance.
- HUD height and shift in steps of 10 px (−150 to +150).
- The report shows the car has no DNS for apps (`EAI_AGAIN`), so the rules from GitHub and the OSM road map never reach the car.

## 0.10.2 (2026-12-15)

- While driving the arrow always showed 0 m: in the `updateEventsOnRoute()` line aapd gives BMW's navigation `rawDistance = 1 , distance = 0` for every manoeuvre, so the real distance is not there. The distance now comes from the position line aapd writes about once a second (`onProjectedCurrentPosition … stepDistance= …`, `aa.stepDistance`: metres, the shown value with its unit, or seconds to the step), and between those lines it is run down at the car's speed. 1 m or less means no distance: the arrow stands without a number rather than at "0 m".
- Every element of the line's event list is read (`aa.events`); the manoeuvre is the first. "Прямуйте на північ" no longer gives "північ" as the road.
- The manoeuvre type aapd writes itself (`convertToGuidanceEvent … Maneuver: …`) is on the page and in the report.
- Diagnostics page: a "крок" row with the position line's distance, AA's type and the list's first events.
- QR report: each kind of aapd line (source + function) the latest and whole, up to 1500 characters (`== kinds`), so one report shows every line's format; the other lines shorter so it fits.

## 0.10.1 (2026-12-14)

- The first drives with 0.10.0 and their QR reports showed where Android Auto's turn is: aapd hands BMW's navigation each manoeuvre in a DLT line AAPD/CNAV `updateEventsOnRoute() with event = [ Intersection { description = <Google Maps' instruction> , formattedDistance = { rawDistance = <metres> …} , direction = … }`. The arrow now follows that line (`aa.fromIntersection`): the instruction is read with the same words as the notifications (Ukrainian, Russian, English, Polish, German), the distance is rawDistance. While those lines come, aapd's other lines don't move the arrow; an instruction not known takes the arrow away rather than leaving the last one.
- The arrow came and went because the distance to the destination (DestinationInfo, 7 km) was taken for the turn's; those lines are skipped now.
- The rules found so far are built in (v3: "return" in aapd's audio log is no longer a turn word). In the car 0.10.0 never got the rules file from GitHub, so there are two more ways (github.com/…/raw and jsDelivr); while it does not come it is tried every 5 minutes and the "AA З ЛОГУ БЛОКУ" row says why.
- QR report: aapd's manoeuvre lines whole; the app's, rules' and reading's state at the end, so they stay when the report does not fit in 8 codes.
- Turn off navigation in the HUD's display settings, or BMW's own arrows draw over ours (seen in the car).

## 0.10.0 (2026-12-14)

The aim: to change what is read without new releases in the car.

- **Android Auto's turns from the unit itself, no phone.** hud-turn-d 0.7.0 passes aapd's navigation lines from DLT to the app as they come (and BMW navigation's, HMI/NAVI). The app (`aa.js`) looks in them for AA's manoeuvre words (TURN, SLIGHT_TURN, SHARP_TURN, U_TURN, ROUNDABOUT_ENTER_AND_EXIT, KEEP/FORK, ON/OFF_RAMP, MERGE, STRAIGHT, DESTINATION, with any library prefix), side, angle, exit number, distance and road; when found, the arrow follows them (source `aa.dlt`).
- **Rules from GitHub** (`data/hud_turn/rules.json`): the app fetches it from `main` every 30 minutes; the newer `version` wins and the last one is kept in the car. The rules tell the service whose verbose DLT log to ask for, which lines to pass on and whether to set uprobes, and the app how to read the lines (its own `parse` patterns). The service takes only declarative rules: no commands, uprobes only on the unit's programs, at most 8.
- **uprobes** (the fallback): the kernel reads an aapd function's arguments at each call; the process is not stopped or changed. Only when the rules say so, in a tracing instance of its own, removed when the rules drop them or the service stops.
- **QR report**: pressing "Source diagnostics" a second time shows two QR codes at a time with everything the app and the service know (DLT lines, aapd, rules, the AA reading, the look into aapd); more presses show the next codes. The codes are the MGU App Kit's QR log format; `tools/hud_turn/qr_decode.py` reads them. No position in them.
- The diagnostics page says when "HUD Turn service" is older than the app needs (the Store does not update it by itself).

## 0.9.2 (2026-12-14)

- 0.9.1 in the car: DLT works (dlt-daemon) and aapd logs Android Auto's navigation to it: `CinemoAndroidAutoEvents::OnNavigationState: stepsSize = , destinationsAddressSize =` (Cinemo's libNmeAndroidAuto.so). The numbers were empty because the service only took the text out of DLT. It also shows that aapd hands the manoeuvres to BMW's navigation (NavController, ProjectedModeGuiding, DisplayedManeuver) and that the kernel allows uprobes.
- **hud-turn-d 0.6.0** decodes DLT arguments in full (strings, integers, floats, booleans). While it runs it asks the DLT daemon for aapd's verbose log, and gives the default level back when it stops. It shows aapd's latest navigation lines.
- The diagnostics page has a block "НАВІГАЦІЯ AA В aapd (DLT)" with "D …" rows, saved to `tap_aapd.json`. The next version draws the arrow from these lines.

## 0.9.1 (2026-12-14)

- 0.9.0 in the car: Android Auto's receiver in the unit is the process **aapd**. There is no DLT daemon on port 3490 and the journal has no turns (the one line found came from the Store's build of HUD Turn itself; those are skipped now).
- **hud-turn-d 0.5.0** looks, read-only and every 2 minutes, into aapd (and NavController, cluster-control, carplay): its program, libraries, the symbols and strings that name a turn (NavigationNextTurnEvent, maneuver…), its vsomeip unix sockets and TCP ports. It also shows what the kernel allows (ptrace, uprobe/tracefs) and where DLT is. It attaches to nothing and changes nothing.
- The diagnostics page shows "СИСТЕМА…" and "A aapd/…" rows (sockets, symbols, strings); all of it is saved to `tap_probe.json`. That decides how to read the turns out of aapd.

## 0.9.0 (2026-12-14)

- The search for Android Auto's turns inside the unit itself, without the phone. **hud-turn-d 0.4.0** only reads the unit's own logs (DLT on 127.0.0.1:3490 and the journal) and looks for lines that name a manoeuvre (maneuver, next turn, roundabout, distance to, ric_set…). It also lists the projection, navigation and cluster processes. It sends nothing and changes nothing.
- The diagnostics page shows first: "ВСЕРЕДИНІ БЛОКУ: DLT … · journal … · знайдено N", the processes and up to four found lines "B source ×count: text". All found lines are saved to `tap_inside.json`. The next version will read the turns from whichever source shows up here.

## 0.8.1 (2026-12-14)

- First Link test: the phone listened on 47123, but the car did not find it. hud-turn-d 0.3.1 now shows on the diagnostics page where it looked: the unit's Wi-Fi networks and each Wi-Fi neighbour with its answer on ports 47123 and 5555 (refused means the phone is there but the port is closed; timeout means the port is blocked or the phone is not there). HUD Turn Link 0.1.1 shows the phone's addresses and how many connections came from the car.

## 0.8.0 (2026-12-14)

- **HUD Turn Link** (`native/hud_turn/android`): a small Android app, APK in the release `hud-turn-link`, built by the `hud-turn-link.yml` workflow. It reads only the Google Maps and Waze navigation notifications and serves them on TCP port 47123, to private-network addresses only. Install it once; after that it only needs notification access. No USB/Wi-Fi debugging, and nothing to do after a phone restart.
- **hud-turn-d 0.3.0** finds the phone with Link on wireless AA's Wi-Fi (the last address, the neighbours, then a /24 of its own Wi-Fi networks) and passes its notifications to the app, the same as those read over ADB.
- New diagnostics line: "HUD TURN LINK: connected …".

## 0.7.0 (2026-12-14)

- 0.6.0 in the car: the service saw 428 thousand SOME/IP messages, but none of RICServiceGuidance, even with an AA route running and BMW's arrow on the HUD. AA's turns do not travel the network.
- AA's turns now come from the phone. **hud-turn-d 0.2.0** connects to the phone over ADB (USB, or Wi-Fi on port 5555; DeX Drive's key, which the phone already trusts, or its own). Every second it reads `dumpsys notification --noredact` and passes the Google Maps and Waze notification texts to the app. The app reads the manoeuvre's kind, side, angle, distance and road from them (Ukrainian, Russian, English, Polish, German), and the arrow follows. Google Maps comes before Waze.
- The diagnostics page shows the phone's state, the notification texts ("N maps: title=… text=…") and how they were read. Each app's first notification is saved as `tap_nav_<package>.json`.

## 0.6.0 (2026-12-14)

- New root service **hud-turn-d** (`native/hud_turn`, the Store installs it with the app). It only reads the unit's network traffic through AF_PACKET and never sends anything. From that traffic it takes the SOME/IP messages of RICServiceGuidance*, AndroidAutoProjectedManager, CarPlayManager, GuidanceEventList and Guidance (ids from the unit's catalog) and passes them to the app.
- This tests a hypothesis: that Android Auto / CarPlay manoeuvres reach the cluster as ric_setManeuverData calls over the network. The first block of the diagnostics page shows how many frames and SOME/IP messages were seen, whether our services appear, who offers them (SD), whether the vsomeip configs name them, and how many local vsomeip sockets the unit has. Each caught call is shown with its bytes; the first of each kind is saved as `tap_<service>.<member>.json`.
- If the bytes decode as a route box, the arrow takes them.

## 0.5.2 (2026-12-14)

- Photo from 0.5.1 on an AA route: getViewContent now answers (NO_ERROR), but viewContent is empty; guidingProvider = ANDROID_AUTO. The manoeuvres go to the cluster as RICServiceGuidance.ric_setManeuverData / ric_setManeuverListData calls (and RICServiceGuidanceEnh.ric_trans…). The navigation or the projection makes these calls itself, so the app cannot subscribe to them.
- The diagnostics page lists every member of AndroidAutoProjectedManager, CarPlayManager and RICServiceGuidance* with argument types. projectedGuidanceActive / …MetadataAvailable are read as state.

## 0.5.1 (2026-12-14)

- Photo from 0.5.0 on an Android Auto route: guidingProvider = ANDROID_AUTO, guidanceState = INACTIVE, nextIntersection and viewsContent empty. So AA's turns do not go through the route box, though BMW's own arrows show on the HUD. The build in the car now searches the whole catalog for members named like a turn / arrow / manoeuvre in projection (Android Auto, CarPlay), HUD, cluster and navigation services. The app listens to up to 12 of them ("P" rows with the value's shape, only once something came) and lists the rest at the bottom of the diagnostics page.
- getViewContent / queryContent answered "viewId: Not an array / Not a string". Arguments are now built from the catalog's types (arrays, structs). When the unit says which type an argument should be, the next call sends it that way. The page shows what was sent (→) and what came back (←).

## 0.5.0 (2026-12-14)

- Diagnostics photo from the car: the route box service (GuidanceEventList, 0xFB1B) has no event with the turn list, only registeredViews, viewsChanged and the methods getViewContent, queryContent, getViewConfig, getViewportConfig. So the route box's content is read by a call there, not sent.
- The build in the car now records these methods with their arguments and allows them in the manifest; the app calls getViewContent / queryContent every second (first for the cluster's route box view, then the other registered views) until the answer decodes as a route box.
- The diagnostics page shows "M getViewContent(arguments) [view]" rows with the answer's shape or the call's error.
- A guidanceState sent as a string is accepted too.

## 0.4.4 (2026-12-14)

- Chevron pulse: "A wave of light along the arrow" (default), "Blinking" or none. On the GPU the shader works out the brightness, the same as the CPU.

## 0.4.3 (2026-12-14)

- In the car on 0.4.2 the sources were the same (registeredViews, viewsChanged: 19 values, none decoded). Now the page shows the diagnostics by itself in that case: each value's shape (numbers with their values, strings by length only, bytes as their first 40 in hex) and the route box services' members, so the decoder can be written from a photo.
- "Source diagnostics" is the first button at the bottom (only two show on screen).

## 0.4.2 (2026-12-14)

- First drive with the navigation: no arrow, because the build in the car put registeredViews and viewsChanged (other members of the route box's service) first. Now the event list (guidanceEventList) goes first, the other members of 0xFB1B after it.
- "Source diagnostics" button: every source, values received and decoded, the last value's shape (keys and types, no road names), and every member of the 0xFB1B / 0xFB1A services on this unit. A value that does not decode is saved by itself to `guidance_sample_<member>.json`.
- The page's buttons keep their labels when the app is opened again (the app no longer rewrites them as dynamic text).

## 0.4.1 (2026-12-14)

- GPU chevrons move on straight parts too: the app now sends their phase every tick (the renderer's animation did not play in the car).
- New option "Distance and road: under the arrow": the arrow moves up, the distance in the middle under it, "then …" beside it and the road below.

## 0.4.0 (2026-12-14)

After the first test in the car:
- The arrow lies flatter on the road: the camera looks at the scene at a lower angle (28° by default, was 42°). New setting "Arrow tilt", 15–42°.
- Chevrons without the arrow head at the end: they run to the end of the way themselves. Setting "Chevron size", 80–200 %. On the GPU the chevrons are now shapes of their own, so they stay whole on bends.
- The distance and road on the right of the arrow, clear of the car's speed and cruise readout; "then …" as a line above the distance. Setting "Distance and road: right / left".

## 0.3.0 (2026-12-14)

- Exact angles from OpenStreetMap: the car's GPS on road tiles finds the junction the navigation points at and the street's real angle; a roundabout's real exits; the real streets for "3D street".
- Road tiles built monthly by GitHub Actions into the release `roads`; the car downloads the cells within 25 km (sha256).
- The arrow drawn by the GPU as a cluster-render mesh: the bend in the shader from uniforms, the chevrons by the renderer's animation; distance and text a picture under it. Back to the CPU by itself if the mesh is refused. Setting "Draw the arrow".
- The HUD's size from cluster-render (480×240 on F series), never squeezed.
- An "OSM map" row on the page; settings "Exact angles from the OSM map", "Download the road map".

## 0.2.0 (2026-12-14)

- Roundabouts: every exit up to yours on the ring, yours numbered big in a disc.
- Complex junctions, automatically: two close manoeuvres as one way with "then … in N m"; a fork with the branch not taken dimmed.
- Settings "Roundabouts and complex junctions" and "Two manoeuvres together if up to".
- New test cases.

## 0.1.0 (2026-12-13)

- First version: a perspective turn arrow on the HUD bending 15/25/35/45° and to the manoeuvre angle; 5 styles (neon band, chevrons, 3D arrow, 3D street, line); data from the BMW navigation route box (CarPlay / Android Auto included); test mode, bend chart, saving the navigation data. Not yet tested in the car.

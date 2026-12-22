# SpeedCam — manual (BMW iDrive 7)

*Українською: [README.md](README.md) · Legal notice: [LEGAL.md](../../LEGAL.md)*

An offline app for the MGU head unit (iDrive 7). It takes the GPS position from the car's own navigation and warns of
fixed speed cameras on the head-up display (HUD), on the instrument cluster and inside the Waze / Google map on the
cluster: the speed limit sign, the distance, your speed and a bar that runs out at the camera, optionally with a chime.
No phone and no internet needed while driving.

| HUD | Instrument cluster | Inside the Waze / Google map |
|---|---|---|
| ![HUD](img/hud.png) | ![Cluster](img/cluster.png) | ![Map banner](img/in_map.png) |

| France: danger zone | USA: mph | German |
|---|---|---|
| ![Zone](img/zone_fr.png) | ![mph](img/mph_us.png) | ![German](img/test_de.png) |

![The app's page](img/page_en.png)

**Camera databases:** Ukraine — the Patrol Police's official list. Europe (EU, United Kingdom, Norway, Iceland,
Switzerland, the Balkans, Moldova) and the 50 US states — OpenStreetMap. One pack per country or state, updated
every two weeks.

**Languages:** Українська, English, Deutsch, Polski, Français, Italiano, Español, Čeština.

> Unofficial, not affiliated with BMW. Installing needs root access to the head unit. Warnings are for information
> only: follow the road signs. Check the local law before using it abroad (see "Countries and the law" below and
> [LEGAL.md](../../LEGAL.md)).

## Install

You need a head unit with root access, the [MGU Store](https://github.com/robertnisipeanu/mgu-store) and its
**cluster-render** service 0.5.1 or newer (in the Store; it comes with Cluster Themes or HUD Widgets).

1. Store → Settings → **Add source** → `RomanZubriychuk/bmw-sugar-apps`, branch **`main`** (not "Releases": the releases here only carry the camera database index, the Store cannot install them) → **Check now**. If the source is already there and the Store says `no catalog release and no <id>@<x.y.z>.tgz`, open it in Settings → Sources → **Channel** → `main`.
2. Store → **SpeedCam** → **Install**. While it builds (1–2 min) the head unit finds where its firmware publishes the
   car's position.
3. If *Restart pending* shows: Settings → **Restart head unit**.

The app starts by itself with the head unit and runs in the background; you don't have to open it.

## First check

1. **Apps menu → SpeedCam.** The status page opens.
   - **SCREENS** — green "cluster-render connected".
   - **GPS SOURCES ON THE UNIT** — at least one line. "No GPS source found": see "No position" below.
2. **"Test"** (parked is fine): a 14-second test warning on the HUD and the cluster — the limit in a
   town of the country you are in (UK: "30"), 800 m counting down to 0, the speed white, amber, then red where that
   country usually fines (UK: 35); then an average speed section (not in France).
3. **Drive a few hundred metres:** POSITION turns green with a heading, NEAREST shows the nearest camera.
4. **With Waze or Google Maps on the cluster** (Maps on cluster) press "Test" again: a banner at the top of
   the map.
5. **Drive past a camera:** the warning comes about 20 s before it (300 m at least) and goes once you passed it.

## Buttons on the page

| Button | What it does |
|---|---|
| Test | a 14 s test warning on every screen (and the chime when sound is on) |
| Databases | choose the databases (below) |
| Sound | plays the chime and opens "Diagnostics" with every step |
| Diagnostics | the audio system's sources and sinks, the last chime; press again to go back |
| Settings | every setting (below) |

## Camera databases

An iDrive list screen ("Databases" button):

- **Active** — the packs in use now and their number of cameras.
- **Automatic: the country the car is in** (on by default) — the pack of the country or US state you are driving in
  comes in by itself. Cross a border and the neighbour's pack is in use within a minute.
- **Check for updates now** — without waiting for the two weeks. The line below says when it was checked, the next date
  and an error if there was one.
- **Groups:** Europe · Ukraine · USA (states). Pick one; its packs are listed below with check boxes: name, number of
  cameras, "not allowed" or "zones only". "All" ticks or unticks the whole group.
- A tick = always in use, even when the car is elsewhere (e.g. Poland before a trip). A pack not in the car yet is
  downloaded right away.

## Settings

A change shows itself at once: the look, size and place for 6 seconds on the HUD and the cluster, the sound and its volume
by playing. A real camera always comes first.

| Setting | Default | What it does |
|---|---|---|
| Language | English | the language of the page, the warnings, the buttons and the settings: "Automatic" = the language of the country the car is in (Ukraine Ukrainian, Germany and Austria German, Poland Polish…, English where none of the 8 is spoken), "Same as the BMW" = the language set in iDrive (English when it is not one of the 8), or one of the 8 |
| Camera warnings | on | main switch |
| When to show | at every camera | "Only when I am over the limit": warning and chime only above the limit (+ tolerance). A camera with no known limit always shows |
| Countries where warnings are not allowed (DE, CH…) | off | "On: at my own responsibility" — warn there too (see "Countries and the law") |
| Units | as in the camera's country | km/h and m/km; mph and ft/mi in the USA and the UK; or always km/h or mph |
| Warning sound | over the music | off / over the music / interrupts the music briefly / through the media player (pauses the music) |
| Sound | ding | ding, gong, three beeps, soft, radar |
| Alarm when over the limit | on | four quick beeps when your speed goes above the limit |
| Chime volume | 70 % | 30–100 % |
| Warning style | classic | **Classic**: as before; **BMW: countdown ring**: a thin BMW-like sign, white type, a ring round the sign that closes towards the camera, red that breathes over the limit; **Minimal**: only the sign and the distance, the camera and the speed only over the limit. BMW and Minimal are smaller and dimmer while the camera is more than 6 s away. The Test button, parked, shows every step. Side by side: [styles.png](img/styles.png) |
| Show on the HUD / on the cluster | on / on | which screens |
| Inside the Waze / Google map | on | a banner in the phone map when it is on the cluster |
| Place in the map / on the cluster (no map) | centre | left, centre, right |
| Warn ahead by / Not closer than | 20 s / 300 m | warning distance = speed × time, at least the minimum |
| Amber speed when over the limit by | 0 km/h | tolerance for amber and for "only when over" |
| Warning size | 100 % | 60–100 %, every screen |
| HUD style | same as the warning style | "Camera and distance only": the projection shows just a blinking camera in a red ring and the distance (amber / red over the limit), no speed and no sign ([how it looks](img/hud_camera.png)); the cluster and the map keep the "Warning style" |
| Car speed on the HUD | on | off: our HUD warning keeps only the sign, the camera, the distance and the bar; BMW's panel beside it shows the speed anyway |
| Limit sign on the HUD | hide when the car shows the same | our sign leaves the HUD while the car (its sign recognition / the map's limit) shows the same limit; or "always", "never". See "The limit the car shows" |
| Height on the HUD | 0 px | −150 to +90 px: moves the warning up (+) or down (−) to the level of BMW's panel |
| HUD brightness | 100 % | 40–100 %, HUD only |
| Dimmer at night | on | after sunset the HUD at 60 %, the cluster and the map at 80 % |
| Reminder when entering a country | on | usual limits, units and camera rules for 12 s after a border (below) |
| Update the databases every two weeks | on | the update (below) |
| Made in Ukraine | — | not a switch, a note: Russia is the aggressor, support Ukraine (u24.gov.ua) |

## Countries and the law

GPS warnings of fixed cameras are not allowed everywhere, so by default:

| Where | In the app | Why |
|---|---|---|
| Germany | **off** | StVO § 23 (1c): a driver may not use a device or app that warns of speed checks (EUR 75 and a point), even a passenger's phone |
| Switzerland, Liechtenstein | **off** | any device warning of speed checks is prohibited |
| Cyprus, North Macedonia | **off** | such services are not permitted there |
| France | **zones only** | only a "danger zone" may be announced, never the camera's place: "ZONE DE DANGER" from 2 km (4 km on a motorway), no distance |
| Ukraine, the rest of Europe, the USA | on | generally allowed; **check the local rules** |

This is not legal advice; laws change. Check the rules of every country before you drive there. Switching warnings
on where they are off by default is your own responsibility. Details: [LEGAL.md](../../LEGAL.md).

## Sound

A chime when a warning appears, and an alarm when your speed goes over the limit. The app connects one of BMW's audio
sources for apps to the front speakers, hands BMW's built-in media player a short WAV and disconnects the source.

| Route | Source | Sounds like |
|---|---|---|
| Over the music | `OAPGenericOverlay` (1048) | a navigation prompt, the music dips briefly |
| Interrupts the music | `OAPGenericInterrupt` (1047) | a call, the music stops briefly |
| Through the media player | `OAPGenericMedia` (1046) | instead of the music, then the source before comes back |

No chime? Play some music, press **"Sound"** and look at the steps on "Diagnostics": connect, `playFile`, the
player's answer, disconnect. Try another route in Settings. "not on this unit: MediaPlayer: instance …" in red means
that player does not exist on your unit. The app notes its connection, so after a crash the next start removes it
and the music is not left ducked.

## Database update every two weeks

- From the 2nd and the 16th of every month a GitHub workflow ([camera-packs.yml](../../.github/workflows/camera-packs.yml)) downloads
  the police list and OpenStreetMap, rebuilds the packs and commits the ones that changed.
  A pack that lost more than 30% of its cameras is kept as it was; when the loss is real, run the workflow with
  "Take packs that lost more than 30% of their cameras".
- The car, every two weeks (or when you press "Check for updates now"), reads a small `index.json` from GitHub and
  downloads only the packs in use that changed: a few to a few hundred kilobytes. Every file is checked against its
  sha256 before it replaces the old one; any error keeps the previous packs.
- It needs the car online (the Store shows `Online`: USB tethering, an LTE stick or Wi-Fi; a phone connected only for
  CarPlay is not enough). The check starts once the car is online, from 2 minutes after the start.
  A failed one is repeated 6 hours later or after the next start. Until then it uses the packs it has. No download takes longer than 3 minutes.
- The car takes the index from the latest `packs-…` release on GitHub, or from the `main` branch when that fails.
  GitHub counts the index's downloads, which tells us roughly how many cars use the app: [STATS.md](STATS.md)
  (updated with the databases). Nothing else is collected.
- Free: GitHub Actions cost nothing for public repositories (a private one uses a few minutes a month of the free
  allowance). In the car: just those kilobytes of data. No position, VIN or other data is sent anywhere.
- New cameras in Europe and the USA appear when they are added to OpenStreetMap (`highway=speed_camera`). A camera
  missing or wrong? Fix it in OpenStreetMap; the next build picks it up.

## How the warning works

- **Heading** from the movement: the bearing between two points at least 12 m apart. No new warnings below 8 km/h or
  while the heading is unknown.
- **Ahead** = within ±30° of the heading (±60° closer than 200 m, for bends). A camera on a road that crosses yours stays
  quiet, where OpenStreetMap shows its road clearly.
- **Warning distance** = speed × 20 s, 300 m to 1.2 km (France: a zone from 2 / 4 km).
- **Speed** on the picture: white within the limit, amber over it (+ tolerance), red and blinking where a fine is usual (below).
- The warning goes once the camera is passed; that camera and any within 200 m (the other carriageway) stay quiet for
  2 minutes. One you turn away from before reaching it (a hairpin, a roundabout) warns again when it is ahead again; a
  nearer camera straighter ahead (on a slip road) takes over.
- **No speed from the car:** the app takes it from the GPS; the page then says "GPS" beside it.
- **Layers** of class `alert`: above Cluster Themes, HUD Widgets and the Maps on cluster map; hidden when there is no
  warning.
- **The phone map** reaches the cluster as video only, without coordinates, so the warning is a banner in the map
  like the navigation's own notices, not an icon on a spot.

## No position

The firmware publishes the position under a name the search did not recognise. The diagnosis only reads the
catalogue. From **cmd** in the repository folder (key and address as in your MGU Store setup):

```bat
ssh -i %USERPROFILE%\.ssh\mgu_root_key -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa root@172.16.222.97 "node -" < tools\speedcam_ua\find_position.js
```

**The app's log** — without a computer: Settings → QR log, a photo of every page. Over SSH:
```bat
ssh -i %USERPROFILE%\.ssh\mgu_root_key -o HostKeyAlgorithms=+ssh-rsa -o PubkeyAcceptedAlgorithms=+ssh-rsa root@172.16.222.97 "tail -n 80 $(find / -name speedcam_ua.log 2>/dev/null | head -1)"
```
Useful lines: `position source: …`, `packs in use: …`, `update: …`, `cluster-render ready`, `camera ahead: …`,
`chime …`. The log holds no coordinates.

Does the head unit sleep when the car is parked? `awake: N min since the start` comes every 10 minutes while it is
awake. All night long: it did not sleep. A gap: it slept, or the app was stopped.

**The Store does not install the app** and names an interface (`IFConfigGenerator`, `Interface … not found`)? The GPS
search at build time is switched off by a file `apps/speedcam_ua/position.disable`; open an issue with the error.

## Entering a country

For 12 seconds after a border: the country, its usual limits in town, on other roads and on the motorway, km/h or mph,
and whether the app warns of cameras there. The signs beside the road always win.

- The country is that of the nearest camera, so the reminder can come a few kilometres late, and near a border too early.
- Where the figure depends on the road or the region, the lowest common one is shown: Belgium 70 (Flanders), Ireland 60
  (local roads), Spain 30 in town (one lane each way). A dash: no general limit, or no motorway.
- From [Wikipedia](https://en.wikipedia.org/wiki/Speed_limits_by_country); checked at the source for
  [Spain](https://www.dgt.es/muevete-con-seguridad/viaja-seguro/consejos-extranjeros/normas-basicas-de-circulacion/) and
  [Ireland](https://www.gov.ie/en/department-of-transport/campaigns/slower-speeds-safer-roads/) only (December 2026).
  Limits in rain, in winter or at certain hours are not shown.

## Average speed sections

From a section's first camera to its last, the warning shows the average instead of the speed: "Ø 52", the limit and the
way left. It is amber over the limit and red where a fine is usual, for the average.

- Over the limit, "max 46" is the most to drive from here to end the section within it. None is shown when that would
  take less than 70 % of the limit: do not crawl or brake hard for an average.
- The average is the way along the section's road divided by the time since its first camera. The app counts from GPS, the
  police from its own clocks: keep a margin.
- A section joined after its first camera is not measured. With more than two cameras the average is from the first one;
  the police may also measure between any two.
- Sections come from OpenStreetMap (`type=enforcement`, `enforcement=average_speed`, with its road as `section`). Not
  every section is there, so no display does not mean no section.
- France: not shown, only the danger zone. A section's display would give its cameras away.

## When the speed turns red

From the speed at which a fixed camera of the camera's country usually leads to a fine:

| Country | Red | Source |
|---|---|---|
| United Kingdom | from 24 / 35 / 46 / 57 / 68 / 79 mph at 20 / 30 / 40 / 50 / 60 / 70 (10 % + 2 mph) | [police guidance](https://roadsafety.devon-cornwall.police.uk/media/2jqom4sq/speed-enforcement-disposal-guidance-2025.pdf) |
| Ukraine | over by more than 20 km/h | [press on the law in force](https://epravda.com.ua/power/shtrafi-za-shvidkist-rada-provalila-pidvishchennya-pokaran-825668) |
| France | over by more than 5 km/h, or 5 % above 100 km/h | [ANTAI](https://www.antai.gouv.fr/en/traffic-enforcement-cameras-france/) |
| Spain | the same | [permitted device error](https://www.boe.es/buscar/act.php?id=BOE-A-2020-2573); the authority's own threshold is not confirmed |
| Portugal | the same | [court ruling](https://jurisprudencia.pt/acordao/340658/) under the earlier rules |
| Italy | the same | [Art. 345](https://www.patente.it/normativa/articolo-345-regolamento?idc=872) |
| Netherlands | over by more than 6 km/h, or 6 % above 100 km/h | [prosecution directive](https://www.om.nl/onderwerpen/beleidsregels/aanwijzingen/verkeer---vervoer/aanwijzing-meting-snelheidsoverschrijdingen-2022a008), rounded down |
| Poland | over by more than 10 km/h | [press quoting the inspectorate](https://motoryzacja.interia.pl/wiadomosci/news-jaka-jest-tolerancja-fotoradarow-w-polsce-opinie-sa-rozne-al,nId,7516863) |
| Other European countries | over by more than 3 km/h, or 3 % above 100 km/h | no confirmed figure: the smallest measuring tolerance |
| USA | over by more than 20 km/h | as before, not checked |

It is a hint, not a permission: any speed over the limit is an offence and may be fined below these figures. Checked in
December 2026.

## The limit the car shows

As with the GPS, the name of the sign-recognition signal is not documented and can differ between firmware versions.
When the Store builds the app, `tools/store_build.py` searches the interface catalogue for fields and events named
like "speed limit", "traffic sign", "SLI", "KAFAS" and so on, and writes the best 8 to `limit_candidates.js`. The app
listens to all of them and looks for a plausible limit in each (a multiple of 5 from 5 to 160). The **CAR'S LIMIT**
row on the page shows what the car says now and whether our HUD sign is hidden.

- "not found in this car": nothing like it in the catalogue; our HUD sign always shows (or choose "never").
- "waiting for a sign" followed by numbers: a source is there but its value does not look like a limit; send a
  photo of that row and the search gets adjusted.
- The candidates without a build: `python3 tools/store_build.py --scan-limits` on the unit (over SSH). If the Store
  fails to install the app because of this search, a file `apps/speedcam_ua/limit.disable` switches it off.

## Limitations

- The police list has **no direction**, so a camera for the other carriageway warns too. OpenStreetMap sometimes has
  one (`direction`); it is kept in the packs but not used yet.
- **Mobile cameras** are not covered: fixed ones only.
- OpenStreetMap often lacks the limit (`maxspeed`): the sign shows "?", and such cameras always show. In 29
  European countries the road's limit is used where it is clear (marked "~"). On cameras that carry a limit the two
  differ in up to 1 of 9; the road sign decides.
- iDrive 7 (MGU) only; iDrive 8 has other cluster-render targets.

## For developers

```sh
python3 tools/speedcam_ua/import_cameras.py --fetch   # police list -> data/speedcam_ua/cameras.json
python3 tools/speedcam_ua/gen_app_data.py             # GeoJSON, CSV, KML, GPX for Ukraine
python3 tools/speedcam_ua/build_packs.py              # every pack (Overpass), or --only ua,pl, or --offline
python3 tools/bake_fonts_i18n.py <folder with the Ubuntu fonts>   # letters for new languages and pack labels
node test/speedcam_ua/unit.js && node test/speedcam_ua/e2e_drive.js && python3 test/speedcam_ua/packs_test.py
python3 kit/tools/build.py --preview-only speedcam_ua
```
The head unit runs Node **8.16.2**: no `?.`, `??`, `catch {}`, object spread. Languages: `apps/speedcam_ua/lang.js`;
countries and legal modes: `tools/speedcam_ua/countries.py`.

## Licences and thanks

- Code: MIT. `kit/`: MGU App Kit, © cauliflowermossgrape, MIT; its fonts extended with European letters from Ubuntu
  (Ubuntu Font Licence 1.0, `tools/bake_fonts_i18n.py`).
- `apps/speedcam_ua/cluster_render_client.js`: © Robert Nisipeanu, MPL-2.0.
- Data: the Ukrainian Patrol Police's list of enforcement devices; Ministère de l'Intérieur, "Liste des radars fixes en
  France" (data.gouv.fr, Licence Ouverte 2.0); © OpenStreetMap contributors, ODbL 1.0.
- The sound path was shown by leschi/mgu-media-client, loenne007/idrive-enginesound (MIT) and the notes of
  Vizualyse/idrive-apps. No code was copied.

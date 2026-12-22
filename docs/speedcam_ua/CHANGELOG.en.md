# SpeedCam — what's new

A short note on every version. The app's page in the MGU Store shows the same for the current version.
[Українська](CHANGELOG.md)

## 0.9.5 (2026-12-22)
- "Reminder when entering a country" switched on shows the reminder of the country you are in for 12 seconds; "Alarm when
  over the limit" plays its sound.
- The "Made in Ukraine" row is gone from the settings.

## 0.9.4 (2026-12-22)
- Camera updates work in the car: the app finds GitHub through the DNS servers of the Store's internet. The head unit's
  own do not reach the internet ("getaddrinfo ENOTFOUND").
- Countries are named in the app's language (Spain, not España), in the list and in the warnings; the databases screen's
  title is in English.
- Warnings no longer lost: in France when slowing under 110 km/h, after a hairpin or a roundabout, on a slip road beside a
  motorway camera.
- No speed from the car: taken from the GPS. The HUD sign is hidden only when the car shows that very limit. The alarm over
  the limit is not lost while the first chime plays.
- The update starts as soon as the car is online.
- A changed setting shows itself: a new look, size or place appears on the HUD and the cluster for 6 seconds, a new sound
  or volume plays at once. No need to press a test button. A real camera always comes first.
- The buttons at the bottom fit the screen: short names (Test, Databases, Sound, Diagnostics).
- The warnings redrawn: a photo camera as on the icon, numbers in the middle of their signs, a brighter red over the limit,
  nothing cut off in any language, one baseline for distance and speed. A tidier status page.
- A new icon: a limit sign with a small camera, without "UA".

## 0.9.3 (2026-12-22)
- No country is switched on by default (it was Ukraine): the one you are in comes in by itself, others with a tick. A
  choice already saved in the car stays as it is. Europe comes first in the list.
- France no longer comes in all over Europe: its cameras overseas made its area too large.
- The language setting is named in the chosen language only.
- "Automatic" language: English until the country is known, not Ukrainian.

## 0.9.2 (2026-12-22)
- The log: a line every 10 minutes while the head unit is awake, and the result of every database check, also when
  nothing changed.

## 0.9.1 (2026-12-22)
- The database update cannot hang: every download has a time limit, also when the data only trickles in.
- When one country fails, only that one is tried again at the next check, not two weeks later.
- Packs whose cameras did not change are not downloaded again.
- A country chosen while a check runs is downloaded right after it.
- A database damaged by a power cut is replaced; until then the built-in one is used.
- On GitHub: a pack that suddenly loses more than 30% of its cameras is not published.

## 0.9.0 (2026-12-22)
- Average speed sections in 19 European countries: the average instead of the speed, the way left and, over the limit,
  the most to drive to end within it. Not shown in France.
- A camera with no limit takes its road's in 29 countries, not only the United Kingdom. Left out where the roads
  disagreed with the cameras too often: Albania, Andorra, Bosnia, Bulgaria, Croatia, Cyprus, Greece, Slovenia; and
  Liechtenstein and Montenegro, with too few to check.
- France: cameras and limits from the Ministry of the Interior's official list.
- Entering a country: its usual limits, units and whether the app warns there, for 12 s. Can be switched off.
- A camera on a crossing road no longer warns.
- "Test warning" uses the limit of the country you are in and shows an average speed section.
- English is the default language; "Same as the BMW" follows the language set in iDrive.
- The database update reaches the car: the app now asks the Store for internet. Every two weeks instead of monthly.

## 0.8.0 (2026-12-22)
- The speed turns red from the speed at which a fixed camera of the camera's country usually leads to a fine, instead of
  +20 km/h everywhere. The countries and sources: "When the speed turns red" in the manual.

## 0.7.0 (2026-12-22)
- United Kingdom: a camera with no limit in OpenStreetMap takes the limit of the road it stands at, so the sign shows a
  number instead of "?". Only where it is clear: not when the roads beside it disagree or the limit varies. The app's
  page marks such a limit with "~".

## 0.6.2 (2026-12-01)
- "Diagnostics" lists every GPS source (up to 6) and what each sends: field names only, never coordinates; 0, 0 (no
  GPS fix) is told apart. For cars where "waiting for the navigation" does not go away.
- The position is also read when it comes as JSON text or as a `[lat, lon]` pair.

## 0.6.1 (2026-11-26)
- "HUD style" → "Camera and distance only": the projection shows a blinking camera in a red ring and the distance,
  without the speed and the limit sign (BMW's panel shows them). Over the limit the distance turns amber / red. The
  cluster and the map keep the chosen "Warning style".

## 0.6.0 (2026-11-23)
- "Warning style" setting: Classic (as before, the default), BMW (a countdown ring round the sign, thin white type,
  red that breathes over the limit), Minimal (the sign and the distance).
- BMW and Minimal: smaller and dimmer while the camera is more than 6 s away; full size nearer or over the limit.
- "Test", parked, goes through every step: quiet, near, over, well over.
- The camera databases screen no longer vanishes behind the main page after a second.

## 0.5.2 (2026-11-22)
- HUD: "Car speed on the HUD" can be switched off (BMW's panel shows it already); the warning then is compact: the
  sign, the camera, the distance and the bar.
- HUD: "Height on the HUD" moves the warning up or down to the level of BMW's panel.
- HUD: "Limit sign on the HUD": our sign hides while the car shows the same limit. The sign-recognition signal is
  searched for when the Store builds the app; the "CAR'S LIMIT" row on the page shows what was found.
- The Store shows what is new in the version (8 languages).

## 0.5.1 (2026-11-22)
- "No GPS signal (garage, tunnel?)" instead of "waiting for the navigation" once a position was there and went away.
- Roughly how many cars run the app: the monthly database index as a release with a download count.

## 0.5.0 (2026-11-21)
- Europe and the USA (OpenStreetMap), 8 languages, the language chosen by the country.
- The law: off in Germany, Switzerland and others, zones only in France.
- Databases chosen by country and state, updated once a month. Public documentation.

## 0.4.0 (2026-11-21)
- A chime through BMW's media player, 5 sounds, an alarm when over the limit.

## 0.3.x (2026-11-21)
- "Only when I'm over the limit", size, HUD brightness, dimmer at night, sound diagnostics.

## 0.2.0 (2026-11-19)
- The warning inside the Waze / Google map on the cluster.

## 0.1 (2026-11-18)
- First version: offline warnings for Ukraine's cameras on the HUD and the cluster.

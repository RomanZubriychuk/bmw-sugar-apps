# Legal notice, disclaimer and data licences

*Українською — нижче.*

## Disclaimer

The software in this repository is provided **"as is", without warranty of any kind**, express or implied
(see [LICENSE](LICENSE), MIT). The authors and contributors are **not liable** for any claim, damage, fine, loss
of warranty, defect of the vehicle or its software, accident or other liability arising from the software, its
data or its use.

- **Not affiliated with BMW.** These are unofficial, community-made apps. BMW, iDrive and ConnectedDrive are
  trademarks of BMW AG; Waze and Google Maps are trademarks of their owners. They are named only to describe
  compatibility.
- **Installing them needs root access to the head unit** (through the third-party MGU Store). That is a modification
  of your vehicle's software: it may affect the manufacturer's warranty, and it is done entirely at your own risk.
  These apps only read vehicle data and do not write to the car's control units, but no software is free of faults.
- **Informational only.** Camera locations and speed limits may be incomplete, outdated or wrong. Always follow the
  road signs, the speed limits and the traffic rules. The driver alone is responsible for how the vehicle is driven.
- **Not legal advice.** The table below summarises our understanding, to choose safe defaults. Laws change and differ
  between countries. **You must check the law of every country you drive in** and switch the warnings off where they
  are not allowed. Using the app where it is prohibited is your own responsibility.
- **Do not operate the app while driving.** Change settings only when the vehicle is stationary.
- **DeX Drive: parked only.** A desktop on the centre screen is not for the driver while the car moves. DeX Drive
  hides the picture above 3 km/h by default; switching that off is your own responsibility, and in most countries
  watching or operating a screen like this while driving is prohibited. Samsung and DeX are trademarks of Samsung
  Electronics Co., Ltd.; DeX Drive is not affiliated with Samsung. It turns on nothing on the phone by itself: USB
  debugging and every "Allow" on the phone are the owner's choice.

## Speed camera warnings and the law (defaults of SpeedCam)

| Where | Default in the app | Why |
|---|---|---|
| Germany | **off** | StVO § 23 (1c) forbids a driver to use a device or app that warns of speed checks (fine EUR 75 and a point); OLG Karlsruhe (2023): also when a passenger's phone warns |
| Switzerland, Liechtenstein | **off** | any device warning of speed checks is prohibited, even carrying one may be |
| Cyprus, North Macedonia | **off** | speed camera warning services are not permitted there (TomTom does not offer them) |
| France | **zones only** | only "danger zones" may be announced, never the camera's place: the app shows a zone from 2 km (4 km at motorway speed), without the distance |
| Other countries of Europe, Ukraine, USA | on | GPS-based warnings of fixed cameras are generally allowed; **check the local rules** (some US states and countries restrict radar detectors, which this app is not) |

Where the default is **off**, the owner can switch the warnings on in *Settings → Countries where warnings are not
allowed → On: at my own responsibility*. By doing so you confirm that you have checked the law and accept full
responsibility.

## Data licences

- **Ukraine:** the official list of automatic traffic enforcement devices of the National Police of Ukraine
  (Patrol Police, <https://patrolpolice.gov.ua/automatic_fixation/informatsiya-pro-vstanovleni-kaf/>), public
  information, converted to coordinates; re-downloaded every two weeks.
- **Europe and the USA:** © **OpenStreetMap contributors**, <https://www.openstreetmap.org/copyright>. The camera packs
  built from it (`apps/speedcam_ua/packs/*.json` except `ua.json`) are a derived database and are made available
  under the **Open Database Licence 1.0** (ODbL, <https://opendatacommons.org/licenses/odbl/1-0/>). If you use or
  share them, attribute OpenStreetMap and keep them under the ODbL. Missing or wrong cameras: fix them in
  OpenStreetMap (`highway=speed_camera`), the next build picks them up. The French pack also holds cameras and limits
  from the **Ministère de l'Intérieur**, "Liste des radars fixes en France"
  (<https://www.data.gouv.fr/datasets/liste-des-radars-fixes-en-france/>, version of 30 December 2025, Licence Ouverte 2.0).
  HUD Turn's road tiles (assets of
  the release `roads`, built by `tools/hud_turn/build_roads.py`) are a derived database under the ODbL 1.0 too.
- **Code:** MIT ([LICENSE](LICENSE)). `kit/`: MGU App Kit, MIT (cauliflowermossgrape). `cluster_render_client.js`:
  MPL-2.0 (Robert Nisipeanu). Fonts: Ubuntu Font Licence 1.0, SIL OFL (files beside the fonts).

## Privacy

The apps work offline. The only network access is SpeedCam's update every two weeks: HTTPS requests to GitHub for the camera
index (an asset of the latest `packs-…` release) and the packs that changed (GitHub sees the car's IP address, as with
any download). GitHub counts the index's downloads, and that public count is all the authors see: roughly how many cars
use the app per month ([docs/speedcam_ua/STATS.md](docs/speedcam_ua/STATS.md)). No position, VIN, id or other data is
sent anywhere. Logs stay on the head unit. Switch the update off in the settings and nothing is downloaded.
HUD Turn downloads the road tiles of the 1 x 1 degree cells around the car from the release `roads` on GitHub, so
GitHub sees which cells (an area of about 70 x 110 km) and the car's IP address; the setting "Download the road
map" switches that off. Its built-in map of Western Ukraine (`apps/hud_turn/roads_builtin.pack`) is the same
tiles, © OpenStreetMap contributors, ODbL 1.0, and needs no download.

HUD Turn's network service (hud-turn-d, optional) reads the head unit's own SOME/IP traffic, read-only, for the instrument cluster's guidance messages; it keeps nothing but the first message of each kind in the app's data folder on the car and sends nothing anywhere. Over ADB, or from HUD Turn Link (the optional Android app, which serves them only to private-network addresses), it reads only the navigation notifications of Google Maps and Waze on the phone; their texts stay on the car. It also reads the unit's own logs (DLT, journal; it asks the DLT daemon for the Android Auto receiver's verbose log while it runs), and keeps only the lines that name a manoeuvre, on the car; and it reads the program files and socket list of the unit's Android Auto receiver, without attaching to it. When the rules (data/hud_turn/rules.json, fetched by the app from this repository: a plain request, nothing sent) say so, it sets kernel uprobes on that receiver's functions, which read their arguments without stopping or changing it. The QR report shows on the car's screen only what the diagnostics know, without the car's position.

---

# Правова інформація, відмова від відповідальності та ліцензії даних

## Відмова від відповідальності

Програми в цьому репозиторії надаються **«як є», без жодних гарантій**, явних чи неявних (див. [LICENSE](LICENSE),
MIT). Автори й учасники **не відповідають** за будь-які претензії, шкоду, штрафи, втрату гарантії, несправність
автомобіля чи його програм, ДТП чи іншу відповідальність, що виникли через програми, їхні дані чи їх використання.

- **Не від BMW.** Це неофіційні додатки спільноти. BMW, iDrive і ConnectedDrive — торгові марки BMW AG, Waze і Google
  Maps — їхніх власників. Їх названо лише для опису сумісності.
- **Для встановлення потрібен root-доступ до головного блока** (через сторонній MGU Store). Це зміна програм
  автомобіля: вона може вплинути на гарантію виробника і робиться цілком на твій ризик. Додатки лише читають дані
  машини й нічого не записують у блоки керування, але програм без помилок не буває.
- **Лише довідково.** Розташування камер і ліміти можуть бути неповними, застарілими або хибними. Завжди дотримуйся
  знаків, обмежень швидкості й ПДР. За керування автомобілем відповідає лише водій.
- **Це не юридична порада.** Таблиця вище — наше розуміння, щоб вибрати безпечні налаштування за замовчуванням. Закони
  змінюються й різняться між країнами. **Перевір закон кожної країни, де їдеш**, і вимкни попередження там, де вони
  заборонені. Використання там, де це заборонено, — твоя відповідальність.
- **Не налаштовуй додаток під час руху.** Змінюй налаштування лише на зупинці.
- **DeX Drive: лише на стоянці.** Робочий стіл на центральному екрані — не для водія під час руху. DeX Drive
  за замовчуванням ховає картинку понад 3 км/год; вимкнення цього — твоя відповідальність, і в більшості країн
  дивитися на такий екран чи керувати ним під час руху заборонено. Samsung і DeX — торгові марки Samsung Electronics
  Co., Ltd.; DeX Drive не пов'язаний із Samsung. Він нічого не вмикає на телефоні сам: налагодження по USB і кожне
  «Дозволити» на телефоні — вибір власника.

Де за замовчуванням попередження **вимкнені** (Німеччина, Швейцарія, Ліхтенштейн, Кіпр, Північна Македонія), їх
можна ввімкнути: *Налаштування → Країни, де попередження заборонені → Увімкнено: відповідальність на мені*. Так ти
підтверджуєш, що перевірив закон і береш усю відповідальність на себе. У Франції показується лише «зона контролю»,
без місця камери.

**Дані:** Україна — офіційний перелік Національної поліції (патрульна поліція), публічна інформація. Європа та США —
© учасники OpenStreetMap, ODbL 1.0: пакети з цих даних поширюються за ODbL, з посиланням на OpenStreetMap. У пакеті Франції є також камери й ліміти з
«Liste des radars fixes en France» (Ministère de l'Intérieur, версія від 30.12.2025, Licence Ouverte 2.0). Так само
тайли доріг HUD Turn (реліз `roads`).

**Приватність:** додатки працюють офлайн. Єдиний вихід у мережу — оновлення баз SpeedCam раз на два тижні з GitHub (індекс із
останнього релізу `packs-…` і бази, що змінились). GitHub рахує завантаження індексу, і цей публічний лічильник — усе,
що бачать автори: приблизно скільки машин користується додатком щомісяця ([STATS.md](docs/speedcam_ua/STATS.md)). Ні
позиція, ні VIN, ні ідентифікатор, ні інші дані нікуди не надсилаються. Вимкни оновлення — і нічого не
завантажується.
HUD Turn завантажує з релізу `roads` на GitHub тайли доріг клітинок 1×1° навколо машини, тож GitHub бачить, які
клітинки (область близько 70×110 км) і IP машини; налаштування «Завантажувати мапу доріг» це вимикає. Вбудована
мапа Західної України (`apps/hud_turn/roads_builtin.pack`) складається з тих самих тайлів, © учасники OpenStreetMap,
ODbL 1.0, і нічого не завантажує.


Мережева служба HUD Turn (hud-turn-d, необовʼязкова) лише читає власний SOME/IP-трафік головного блоку й шукає повідомлення навігації щитка. Вона зберігає тільки перше повідомлення кожного виду в теці даних додатка в машині й нікуди нічого не надсилає. Через ADB або з HUD Turn Link (необовʼязковий застосунок для Android, який віддає їх лише адресам приватної мережі) вона читає на телефоні лише сповіщення навігації Google Maps і Waze; їхні тексти лишаються в машині. Також вона читає власні логи блоку (DLT, journal; поки працює, просить DLT-демон про докладний лог приймача Android Auto) і зберігає в машині тільки рядки, що називають маневр; а ще читає файли програми й список сокетів приймача Android Auto в блоці, не підключаючись до нього. Коли так кажуть правила (data/hud_turn/rules.json, які додаток бере з цього репозиторію простим запитом, нічого не надсилаючи), вона ставить uprobe ядра на функції цього приймача: вони читають аргументи, не зупиняючи і не змінюючи його. QR-звіт показує на екрані машини лише те, що знає діагностика, без позиції машини.
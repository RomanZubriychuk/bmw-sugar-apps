'use strict';
/**
 * phone.js - a manoeuvre from the phone's navigation notification (Google Maps, Waze), as hud-turn-d reads it over ADB:
 * the texts "200 m" / "Поверніть праворуч на вул. Наукова" / "At the roundabout, take the 2nd exit". The kind and the
 * side come from words in Ukrainian, Russian, English, Polish and German; the distance from a number with a unit.
 * Returns the same shape as decode.maneuver (angle: right +, left -). Plain Node 8.
 */
const L = 'A-Za-zÀ-žА-Яа-яІіЇїЄєҐґЁё';
const DIST = new RegExp('(\\d+(?:[.,]\\d+)?)\\s*(км|km|м|m|mi|ft|yd|миль|фут\\w*)(?![' + L + '])', 'i');
const UNIT = { 'км': 1000, km: 1000, 'м': 1, m: 1, mi: 1609.34, ft: 0.3048, yd: 0.9144, 'миль': 1609.34 };

const RE = {
    uturn: /розверн|разверн|u-turn|u turn|make a u|zawr[oó]ć|wenden/i,
    roundabout: /кільц|кругов|roundabout|rondo|kreisverkehr|ronde/i,
    arrive: /прибут|пункт призначення|пункт назначения|destination|arriv|прибудете|прибудете|cel podróży|ziel/i,
    sharp: /різко|резко|sharp|ostro|scharf/i,
    slight: /злегка|плавно|трохи|слегка|немного|slight|bear|lekko|leicht/i,
    keep: /тримайт|держит|keep|trzymaj|halten sie sich|halte/i,
    exit: /з['’ʼ]?їзд|съезд|\bexit\b|ramp|zjazd|ausfahrt/i,
    turn: /поверн|turn|skr[eę]ć|abbiegen|biegen/i,
    straight: /прямо|прямуйте|рухайтес|приєднайтес|двигайтесь|straight|continue|head |merge|продовж|продолж|prosto|geradeaus|weiter/i,
    right: /праворуч|направо|правіше|правее|вправо|right|prawo|rechts/i,
    left: /ліворуч|наліво|налево|лівіше|левее|вліво|left|lewo|links/i,
};
const ORD = [
    [/\b(1|first)\b|перш|перв|pierwsz|erste/i, 1], [/\b(2|second)\b|друг|втор|drug|zweite/i, 2], [/\b(3|third)\b|трет|trzec|dritte/i, 3],
    [/\b(4|fourth)\b|четв|czwart|vierte/i, 4], [/\b(5|fifth)\b|п['’ʼ]?ят|пят|piąt|fünfte/i, 5],
];

/** Metres and the text as shown, from the first field with a distance; null when there is none. */
function distanceOf(texts) {
    for (const t of texts) {
        const m = DIST.exec(t || '');
        if (m) {
            const u = m[2].toLowerCase();
            const f = UNIT[u] || (/^фут/.test(u) ? 0.3048 : 1);
            return { dist: Math.round(Number(m[1].replace(',', '.')) * f), distText: m[0].trim() };
        }
    }
    return null;
}

/** The road after "на" / "onto" / "w" / "auf": what is left of the instruction. */
function roadOf(t) {
    const m = /^(?:.*\s)?(?:на|onto|on|to|toward|towards|в|у|w|na|auf|in die|in den|nach)\s+(.+)$/i.exec(t || '');
    return m ? m[1].trim() : '';
}

/** The exit number on a roundabout ("2nd exit", "2-й з'їзд", "другий з'їзд"), 0 when not said. */
function exitNumber(t) {
    const m = /(\d+)\s*(?:-?(?:й|ий|ій|ий|st|nd|rd|th|\.)?)\s*(?:з['’ʼ]?їзд|съезд|exit|zjazd|ausfahrt)/i.exec(t)
        || /(?:з['’ʼ]?їзд|съезд|exit|zjazd|ausfahrt)\D{0,6}(\d+)/i.exec(t);
    if (m) return Number(m[1]);
    for (const [re, n] of ORD) if (re.test(t)) return n;
    return 0;
}

/**
 * A notification's texts ({ 'android.title': .., 'android.text': .., 'android.bigText': .. }) as a manoeuvre, or null
 * when it says no turn (the "Navigating" line before a route starts and the like).
 */
function fromNotification(texts, pkg) {
    texts = texts || {};
    const fields = ['android.title', 'android.text', 'android.bigText', 'android.title.big', 'android.infoText'].map((k) => texts[k] || '');
    const all = fields.filter((t) => t).join(' · ');
    const d = distanceOf(fields);
    // the instruction: the field with words of a turn in it (not the distance alone)
    const instr = fields.find((t) => t && Object.keys(RE).some((k) => k !== 'right' && k !== 'left' && RE[k].test(t))) || '';
    if (!instr && !d) return null;
    const side = RE.right.test(instr) && !RE.left.test(instr) ? 1 : RE.left.test(instr) && !RE.right.test(instr) ? -1 : 0;
    const base = { dist: d ? d.dist : null, distText: d ? d.distText : '', road: roadOf(instr.replace(DIST, '').trim()) || fields.filter((t) => t && t !== instr).map((t) => roadOf(t.replace(DIST, '').trim())).find((r) => r) || '', src: 'phone', app: pkg || '', instruction: instr };
    let m;
    if (RE.uturn.test(instr)) m = { type: 'uturn', angle: -180 };
    else if (RE.roundabout.test(instr)) {
        const n = exitNumber(instr);
        const exit = [0, 90, 360, 270, 180][n] || (side > 0 ? 90 : side < 0 ? 270 : 360);
        m = { type: 'roundabout', exit, angle: exit >= 360 ? 0 : exit > 180 ? exit - 360 : exit, exitNumber: n };
    } else if (RE.arrive.test(instr)) m = { type: 'arrive', side: side > 0 ? 'right' : side < 0 ? 'left' : 'ahead', angle: 0 };
    else if (side && RE.sharp.test(instr)) m = { type: 'turn', angle: 135 * side };
    else if (side && RE.slight.test(instr)) m = { type: 'turn', angle: 40 * side };
    else if (side && (RE.keep.test(instr) || RE.exit.test(instr))) m = { type: 'fork', angle: 20 * side };
    else if (side) m = { type: 'turn', angle: 90 * side };
    else if (RE.straight.test(instr)) m = { type: 'straight', angle: 0 };
    else if (!instr) return null;
    else m = { type: 'other', angle: 0 };
    return Object.assign(base, m, { text: all.slice(0, 200) });
}

/** The manoeuvre from the list hud-turn-d sends: Google Maps first, then Waze; null when neither says one. */
function fromList(list) {
    const order = ['com.google.android.apps.maps', 'com.waze'];
    const sorted = (list || []).slice().sort((a, b) => order.indexOf(a.pkg) - order.indexOf(b.pkg));
    for (const n of sorted) {
        const m = fromNotification(n.texts, n.pkg);
        if (m) return m;
    }
    return null;
}

module.exports = { fromNotification, fromList, distanceOf, exitNumber };

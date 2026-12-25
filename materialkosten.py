"""Reads sizes from the material text of an order ("Blech 3mm 2000x1300mm"), works out the weight and finds the price.

Sheets are priced by weight, area or whole sheet. Tubes and bars are priced by length: a price per piece is for a bar of 6 m.
Only what is certain is calculated, everything else gets a remark instead of a number, so that nobody relies on a wrong
amount. No access to the database here, see server.py.
"""
import math
import re

DENSITY = {"Stahl": 7.85, "CNS": 7.9, "Alu": 2.7}   # kg/dm³
KINDS = [("CNS", r"\bcns\b|inox|edelstahl|chromstahl|\bv[24]a\b|\b1\.4\d{3}\b"), ("Alu", r"\balu|\ben ?aw\b|\baw[- ]?\d{4}\b"), ("Stahl", r"stahl|\bs[23]\d{2}(?:[a-z]\w*)?\b")]
BAR_LENGTH = 6000   # mm, what a price per "Stk" or "Stange" stands for, unless the entry names another length
UNKNOWN_SHAPES = r"gitter|loch|riffel|tränen|traenen|\b[tz]-|profil(?!rohr)"
SHEET = r"blech|tafel|platte"
# Tubes and bars: the word that tells the shape and how many measures its section has.
BARS = [("rohr", r"rohr", (2, 3)), ("winkel", r"winkel|\bl ?(?=\d+ ?x)", (2, 3)),
        *((name, rf"\b{name}\b|\b{name}(?=\d)", (1,)) for name in ("ipe", "hea", "heb", "hem", "unp", "upe", "upn", "inp")),
        ("flach", r"flach", (2,)), ("vierkant", r"vierkant", (1, 2)), ("rund", r"rundstahl|rundmaterial|rundeisen|\brund\b|welle|ø", (1,))]
GRADE = r"\bs[23]\d{2}(?:[a-z]\w*)?\b|\b1\.\d{4}\b|\baw[- ]?\d{4}\b"
NUMBER = r"(\d+(?:\.\d+)?)"
UNIT = r"(?:\s*(mm|cm|m)\b)?"
SIZE = re.compile(rf"(?<![\d.x]){NUMBER}{UNIT}\s*x\s*{NUMBER}{UNIT}(?:\s*x\s*{NUMBER}{UNIT})?(?![\d.]|\s*x\s*\d)")
COUNT = re.compile(r"(?<![\d.x])(\d+) ?(?:stk|stück|stueck|st|tafeln?|platten?|bleche?|teile?|zuschnitte?|mal)\b"
                   r"|(?:anzahl|stückzahl|stk|stück)\b\.? ?[:=]? ?(\d+)(?![\d.]| ?(?:x|mm|cm|m\b))"
                   r"|(?<![\d.x])(\d+)x(?=\s+\d|\s*$|\s+[a-zäöü])")
CHAIN = re.compile(rf"(?<![\d.x]){NUMBER}{UNIT}(?:\s*x\s*{NUMBER}{UNIT})+")
TO_MM = {"mm": 1, "cm": 10, "m": 1000}


def plain(text):
    text = re.sub(r"\s*[×✕*]\s*", lambda m: m[0].replace(m[0].strip(), "x"), text.lower())
    text = re.sub(r"(?<=\d)['’](?=\d{3})", "", text)
    return re.sub(r"(?<=\d),(?=\d)", ".", text)


def expander(short):
    """Writes out abbreviations: [{"kurz": "VKR", "lang": "Vierkantrohr"}] turns "VKR40x40x3" into "Vierkantrohr 40x40x3".
    Only whole words count, a number may stand right next to them."""
    words = {s["kurz"].lower(): s["lang"] for s in short}
    if not words:
        return lambda text: text
    pattern = re.compile(r"(?<![^\W\d_])(" + "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True)) + r")(?![^\W\d_])", re.I)

    def write_out(m):
        before, after = m.string[:m.start()][-1:], m.string[m.end():][:1]
        return " " * before.isdigit() + words[m[0].lower()] + " " * after.isdigit()
    return lambda text: pattern.sub(write_out, text)


def shape(text):
    """"blech", the name of a tube or bar, "" when the text names none, None when the app cannot calculate it."""
    bar = next((name for name, words, _ in BARS if re.search(words, text)), "")
    sheet = "blech" if re.search(SHEET, text) else ""
    return None if re.search(UNKNOWN_SHAPES, text) or (bar and sheet) else bar or sheet


def read_bar(form, text):
    """Section and length of a tube or bar in mm and the pieces a "2x2500" names: (section, length or None, pieces or None).
    None when it is not clear which number is what."""
    needed = next(n for name, _, n in BARS if name == form)
    text = re.sub(GRADE, " ", text)
    chains, rest = [], text
    for m in CHAIN.finditer(text):
        chains.append([(float(n) * TO_MM[u or "mm"], u) for n, u in re.findall(rf"{NUMBER}{UNIT}", m[0])])
        rest = rest.replace(m[0], " ", 1)
    count, lengths = None, []
    for c in chains[:]:
        # "2x2500mm" next to the section: two pieces of that length
        if len(c) == 2 and (len(chains) > 1 or 2 not in needed) and not c[0][1] and c[0][0].is_integer() and c[1][0] >= 100 and count is None:
            count, lengths = int(c[0][0]), [c[1][0]]
            chains.remove(c)
    if len(chains) > 1:
        return None
    section = [n for n, _ in chains[0]] if chains else []
    if not section:
        words = next(w for name, w, _ in BARS if name == form)
        m = re.search(rf"(?:{words})[a-zäöü]* ?(?:ø ?)?{NUMBER}(?: ?mm\b)?", rest)
        if not m:
            return None
        section, rest = [float(m[1])], rest[:m.start()] + " " + rest[m.end():]
    singles = [float(n) * TO_MM[u] for n, u in re.findall(rf"(?<![\d.]){NUMBER}\s*(mm|cm|m)\b", rest)]
    rest = re.sub(rf"(?<![\d.]){NUMBER}\s*(mm|cm|m)\b", " ", rest)
    singles += [float(n) for n in re.findall(r"(?<![\d.])(\d{3,5}(?:\.\d+)?)(?![\d.])", rest)]
    if len(singles) == 2 and form in ("rohr", "winkel") and len(section) == 2 and min(singles) <= 30:
        section.append(min(singles))   # "40x40, 3 mm, 2500 mm"
        singles = [max(singles)]
    lengths += singles
    if not lengths and len(section) - 1 in needed and (len(section) > max(needed) or (section[-1] >= 300 and form in ("rohr", "winkel"))):
        lengths = [section.pop()]      # "40x40x3x2500", "48.3x2.6x2500"
    if len(lengths) > 1 or len(section) not in needed:
        return None
    if form == "vierkant":
        section = section * 2 if len(section) == 1 else section
    if form in ("rohr", "winkel") and min(section) * 2 > sorted(section)[1]:
        return None                    # the wall cannot be that thick
    return sorted(section), lengths[0] if lengths else None, count


def bar_area(form, section):
    """Cross-section in mm², or None for rolled profiles, whose weight is not in the measures."""
    if form == "rohr":
        t = section[0]
        return 2 * t * (section[1] + section[2] - 2 * t) if len(section) == 3 else math.pi * (section[1] - t) * t
    return {"flach": lambda: section[0] * section[1], "vierkant": lambda: section[0] * section[1], "rund": lambda: math.pi * section[0] ** 2 / 4}.get(form, lambda: None)()


def thicknesses(text):
    """Single measures such as "3 mm", outside of a size like 2000x1300."""
    found = [float(n) * TO_MM[u] for n, u in re.findall(rf"(?<![\d.x]){NUMBER}\s*(mm|cm|m)\b", text)]
    if not found:   # "Blech 3" without a unit; not a steel number such as 1.4301
        found = [float(n) for n in re.findall(r"(?:blech|dicke|\b[ts] ?=) ?(\d{1,2}(?:\.\d{1,2})?)(?![\d.]| ?(?:x|stk|stück|tafel|platte|blech))", text)]
    return found


def read_piece(text, kinds):
    """One line of the text: {"text", "art", "form", "masse", "stueck", "kg"} or {"text", "fehler"}. "masse" in mm: thickness, width and length
    of a sheet, or the section of a tube or bar, which has its "laenge" besides."""
    fail = lambda why: {"text": text.strip(), "fehler": why}
    s = plain(text)
    form = shape(s)
    if form is None:
        return fail("Diese Form rechnet die App nicht")
    art = kinds[0] if len(kinds) == 1 else next((k for k, words in KINDS if re.search(words, s)), "")
    if not art:
        return fail("Stahl, CNS oder Alu ist nicht eindeutig angegeben")
    counts = [int(next(filter(None, m.groups()))) for m in COUNT.finditer(s)]
    if len(counts) > 1:
        return fail("Stückzahl nicht eindeutig")
    rest = COUNT.sub(" ", s)
    if form not in ("", "blech"):
        bar = read_bar(form, rest)
        if not bar or (bar[2] and counts):
            return fail("Masse nicht eindeutig, z. B. «Rohr 40x40x3 2500 mm, 2 Stück»")
        section, length, count = bar
        count = count or (counts[0] if counts else None)
        if length is None:
            return fail("Länge fehlt")
        if not (0.5 <= section[0] and section[-1] <= 1000 and 10 <= length <= 20000 and (count is None or 1 <= count <= 10000)):
            return fail("Masse nicht glaubhaft")
        area = bar_area(form, section)
        return {"text": text.strip(), "art": art, "form": form, "masse": section, "laenge": length, "stueck": count,
                "kg": round(area * length * (count or 1) * DENSITY[art] / 1e6, 3) if area else None}
    sizes = list(SIZE.finditer(rest))
    if len(sizes) > 1:
        return fail("mehrere Masse in einer Zeile, bitte jedes Material auf eine eigene Zeile")
    if not sizes:
        return fail("Masse nicht gefunden, z. B. «3 mm 2000 x 1300 mm»")
    size = sizes[0]
    rest = rest[:size.start()] + " " + rest[size.end():]
    values = [(size[i], size[i + 1]) for i in (1, 3, 5) if size[i]]
    last = values[-1][1] or "mm"
    single = thicknesses(rest)
    if len(values) == 3 and single and not counts and not values[0][1] and values[0][0].isdigit():
        counts, values = [int(values[0][0])], values[1:]   # "2 x 2000 x 1300, 3 mm"
    measures = [float(n) * TO_MM[u or last] for n, u in values] + single
    if len(measures) != 3:
        return fail("Dicke fehlt" if len(measures) < 3 else "Masse nicht eindeutig")
    count, (thick, width, length) = counts[0] if counts else None, sorted(measures)
    if not (0.2 <= thick <= 300 and 5 <= width and length <= 20000 and (count is None or 1 <= count <= 10000)):
        return fail("Masse nicht glaubhaft")
    n = count or 1
    return {"text": text.strip(), "art": art, "form": "blech", "masse": [round(x, 3) for x in (thick, width, length)], "stueck": count,
            "kg": round(thick * width * length * n * DENSITY[art] / 1e6, 3)}


def read_pieces(entry, expand=lambda text: text):
    """entry: the material of one station, {"arten", "text"} or plain text of an older order. One piece per line, also after ; or +.
    expand: see expander. "text" stays as typed, "voll" is the text with the abbreviations written out."""
    kinds, text = ([], entry) if isinstance(entry, str) else (entry.get("arten") or [], entry.get("text") or "")
    lines = [line.strip() for line in re.split(r"[\n;+]", text) if line.strip()]
    return [read_piece(expand(line), kinds) | {"text": line} | ({"voll": expand(line)} if expand(line) != line else {}) for line in lines]


def cost(piece, item):
    """Price of a piece with one entry of the price list as (how well it fits, CHF), or None if the entry does not fit."""
    s, bar = plain(item.get("voll", item["bezeichnung"])), "laenge" in piece
    if item["preis"] is None or item["gruppe"] != piece["art"] or shape(s) not in ([piece["form"]] if bar else ["", "blech"]):
        return None
    mine, theirs = (set(re.sub(r"[- ]|(?<=^s\d{3}).*", "", g) for g in re.findall(GRADE, x)) for x in (plain(piece.get("voll", piece["text"])), s))
    if mine and theirs and not mine & theirs:
        return None
    n = piece["stueck"] or 1
    per_kg = {"kg": 1, "100 kg": 0.01, "t": 0.001}.get(item["einheit"])
    if bar:
        read = read_bar(piece["form"], s)
        if not read or len(read[0]) != len(piece["masse"]) or any(abs(a - b) >= 0.01 for a, b in zip(read[0], piece["masse"])):
            return None
        used = piece["laenge"] * n
        if item["einheit"] in ("Stk", "Stange"):
            return 1, round(used / (read[1] or BAR_LENGTH) * item["preis"], 2)
        if item["einheit"] == "m":
            return 1, round(used / 1000 * item["preis"], 2)
        return (1, round(piece["kg"] * item["preis"] * per_kg, 2)) if per_kg and piece["kg"] else None
    size = SIZE.search(s)
    measures = thicknesses(s[:size.start()] + " " + s[size.end():] if size else s)
    if size:
        last = size[6] or (size[4] if not size[5] else None) or "mm"
        measures += [float(size[i]) * TO_MM[size[i + 1] or last] for i in (1, 3, 5) if size[i]]
    # Every measure the entry names must be one of the piece, so "3 mm" fits and "4 mm" does not.
    left = list(piece["masse"])
    for x in measures:
        hit = next((y for y in left if abs(x - y) < 0.01), None)
        if hit is None:
            return None
        left.remove(hit)
    thick = bool(measures) and piece["masse"][0] not in left
    if per_kg:
        chf = piece["kg"] * item["preis"] * per_kg
    elif item["einheit"] == "m²" and thick:
        chf = piece["masse"][1] * piece["masse"][2] / 1e6 * n * item["preis"]
    elif item["einheit"] in ("Tafel", "Stk") and len(measures) == 3:
        chf = n * item["preis"]
    else:
        return None
    return len(measures), round(chf, 2)


def prices(piece, items):
    """The entries of the price list that fit best, each with its cost for this piece."""
    if "fehler" in piece:
        return []
    found = [(fit, item) for item in items for fit in [cost(piece, item)] if fit]
    best = max((fit[0] for fit, _ in found), default=0)
    return [{**{k: item[k] for k in ("id", "bezeichnung", "lieferant", "preis", "einheit", "stand")}, "kosten": fit[1]} for fit, item in found if fit[0] == best]


def describe(piece):
    """What the app understood, e.g. "Blech 3 × 1300 × 2000 mm, 2 Stück, 122.5 kg"."""
    number = lambda x: f"{x:g}"
    form = piece["form"].upper() if len(piece["form"]) == 3 else {"flach": "Flach", "rund": "Rundmaterial"}.get(piece["form"], piece["form"].capitalize())
    return (f"{piece['art']}, {form} " + " × ".join(map(number, piece["masse"][::-1] if "laenge" in piece else piece["masse"])) + (f", Länge {number(piece['laenge'])}" if "laenge" in piece else "") + f" mm, {piece['stueck'] or 1} Stück"
            + (f", {piece['kg']:.1f} kg" if piece["kg"] else ""))

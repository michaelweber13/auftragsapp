"""Reads a price list from an Excel file (.xlsx) or CSV file and compares it with the list of materials in the app.

Finds the headings and columns by itself; what it cannot know (which column is the price, the supplier) is chosen in the app.
Nothing is guessed about prices: a row that is not clear is left out and named. No access to the database here, see server.py.
"""
import csv
import io
import re
import zipfile
from xml.etree import ElementTree

from materialkosten import KINDS, plain

MAX_FILE = 5_000_000      # bytes of the uploaded file
MAX_PART = 40_000_000     # bytes of one unpacked part of it, against files that grow enormously
MAX_ROWS = 20_000
MAX_COLUMNS = 60
FIELDS = ["bezeichnung", "zusatz", "artikelnr", "preis", "menge", "einheit", "gruppe", "lieferant", "bemerkung"]
# Headings by field, the better match first. A column belongs to one field only, in this order.
HEADINGS = [
    ("artikelnr", [r"(artikel|art|material|bestell|produkt)[\s.\-]*(nr|nummer|no\b)"]),
    ("menge", [r"preis\s*(per|pro|je|für)$|preismenge|^pe$"]),
    ("einheit", [r"preiseinheit|^einheit|mengeneinheit|^me$|^eh$"]),
    ("preis", [r"(netto|kunden|ihr).*preis|preis.*netto", r"preis(?! ?(vom|datum|gültig|liste|gruppe))|^(chf|fr|sfr)\b"]),
    ("lieferant", [r"lieferant|händler"]),
    ("bezeichnung", [r"bezeichnung|artikeltext|beschreibung|benennung|kurztext", r"^(artikel|produkt|material|text)$"]),
    ("gruppe", [r"gruppe|kategorie", r"werkstoff"]),
    ("zusatz", [r"abmessung|dimension|^masse|format"]),
    ("bemerkung", [r"bemerkung|notiz|kommentar"]),
]
UNITS = {"kg": "kg kilo kilogramm kgm", "t": "t to ton tonne tonnen tne", "m": "m lfm lm meter laufmeter mtr", "m²": "m² m2 qm mtk",
         "Stk": "stk stück stueck st pce pcs pc", "Tafel": "tafel tafeln taf tfl", "Stange": "stange stangen stg stab", "Liter": "l lt ltr liter"}
UNIT_NAMES = {word: unit for unit, words in UNITS.items() for word in words.split()}
KILOS = {"kg": 1, "100 kg": 100, "t": 1000}


# ---------- reading the file ----------
def read_file(name, data):
    """[(sheet name, {row number: {column: text or number}})]. Raises ValueError with a message for the user."""
    if len(data) > MAX_FILE:
        raise ValueError("Die Datei ist zu gross, höchstens 5 MB.")
    if data[:4] == b"PK\x03\x04":
        try:
            sheets = read_xlsx(data)
        except (zipfile.BadZipFile, ElementTree.ParseError, KeyError, IndexError, RuntimeError, NotImplementedError, EOFError, OSError, zipfile.zlib.error):
            raise ValueError("Diese Excel-Datei lässt sich nicht lesen. Bitte in Excel neu als «.xlsx» speichern.")
    elif data[:4] == b"\xd0\xcf\x11\xe0":
        raise ValueError("Diese Excel-Datei ist im alten Format oder mit einem Passwort geschützt. Bitte in Excel ohne Passwort als «.xlsx» speichern.")
    elif name.lower().endswith((".csv", ".txt")):
        sheets = [("CSV", read_csv(data))]
    else:
        raise ValueError("Bitte eine Excel-Datei (.xlsx) oder eine CSV-Datei wählen.")
    sheets = [(title, rows) for title, rows in sheets if rows]
    if not sheets:
        raise ValueError("Die Datei ist leer.")
    return sheets


def read_csv(data):
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = data.decode("utf-16", "replace")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", "replace")
    start = text[:5000]
    delimiter = max(";\t,", key=start.count)
    rows = {}
    try:
        for number, row in enumerate(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter), 1):
            cells = {i: v.strip() for i, v in enumerate(row[:MAX_COLUMNS]) if v.strip()}
            if cells:
                rows[number] = cells
            if len(rows) > MAX_ROWS:
                raise ValueError(f"Die Datei hat zu viele Zeilen, höchstens {MAX_ROWS}.")
    except csv.Error:
        raise ValueError("Diese CSV-Datei lässt sich nicht lesen.")
    return rows


def read_xlsx(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        def part(path):
            with z.open(path) as f:
                content = f.read(MAX_PART + 1)
            if len(content) > MAX_PART:
                raise ValueError("Die Datei ist zu gross.")
            # Excel never writes a document type; it could blow up the file or point to other files.
            if b"<!DOCTYPE" in content or b"\x00" in content:
                raise ValueError("Diese Excel-Datei lässt sich nicht lesen.")
            return ElementTree.fromstring(content)

        tag = lambda e: e.tag.rsplit("}", 1)[-1]
        children = lambda e, name: [c for c in e if tag(c) == name]
        # Text of a cell; "rPh" holds pronunciation help and is left out.
        words = lambda e: "".join(t.text or "" for c in e for t in ([c] if tag(c) == "t" else children(c, "t") if tag(c) == "r" else []))

        names = set(z.namelist())
        targets = {}
        for r in part("xl/_rels/workbook.xml.rels"):
            target = r.get("Target", "")
            targets[r.get("Id")] = target.lstrip("/") if target.startswith("/") else "xl/" + target
        shared = [words(si) for si in part("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in names else []

        def value(c):
            kind, v = c.get("t", "n"), next(iter(children(c, "v")), None)
            if kind == "inlineStr":
                return "".join(words(i) for i in children(c, "is")).strip()
            if v is None or not v.text or kind == "e":
                return ""
            if kind == "s":
                return shared[int(v.text)].strip()
            if kind in ("str", "b", "d"):
                return v.text.strip()
            try:
                return float(v.text)
            except ValueError:
                return v.text.strip()

        sheets = []
        for sheet in (s for group in children(part("xl/workbook.xml"), "sheets") for s in group):
            path = targets.get(next((v for k, v in sheet.attrib.items() if k.endswith("}id")), ""), "")
            if path not in names or sheet.get("state", "visible") != "visible" or len(sheets) >= 30:
                continue
            rows, last = {}, 0
            for row in (r for group in children(part(path), "sheetData") for r in group):
                last = int(row.get("r") or last + 1)
                cells, column = {}, -1
                for c in row:
                    letters = re.match(r"[A-Z]+", c.get("r", ""))
                    if letters:
                        column = 0
                        for x in letters[0]:
                            column = column * 26 + ord(x) - 64
                        column -= 1
                    else:
                        column += 1
                    if column < MAX_COLUMNS and (v := value(c)) != "":
                        cells[column] = v
                if cells:
                    rows[last] = cells
                if len(rows) > MAX_ROWS:
                    raise ValueError(f"Die Datei hat zu viele Zeilen, höchstens {MAX_ROWS}.")
            sheets.append((sheet.get("name", ""), rows))
        return sheets


# ---------- understanding the content ----------
def text(v):
    if isinstance(v, float):
        return str(int(v)) if v.is_integer() and abs(v) < 1e15 else repr(v)
    return re.sub(r"\s+", " ", v or "").strip()


def name_key(name, expand=lambda s: s):
    """The same for "VKR 40 x 40 × 3" and "Vierkantrohr 40x40x3", if that abbreviation is known."""
    return re.sub(r"(?<=\d) ?x ?(?=\d)", "x", plain(text(expand(text(name))))).casefold()


def number(v):
    """The number of a cell such as 12.5, "CHF 1'250.50", "12,50" or "1.250,50". None when it is not a number."""
    if isinstance(v, float):
        return v
    s = re.sub(r"(?i)^(chf|sfr\.?|fr\.?)|(chf|sfr\.?|fr\.?|\.?[-–—])$", "", re.sub(r"['’`´\s]", "", v or ""))
    if "," in s and "." in s:
        s = s.replace("." if s.rfind(",") > s.rfind(".") else ",", "")
    s = s.replace(",", ".")
    return float(s) if re.fullmatch(r"-?\d{1,12}(\.\d+)?", s) else None


def unit(v):
    """"100 kg" gives (100, "kg"), "Stück" gives (1, "Stk"). None when the unit is unknown."""
    s = re.sub(r"^(chf|sfr|fr)?\.?\s*(/|pro\b|per\b|je\b)?\s*", "", text(v).lower()).rstrip(". ")
    m = re.fullmatch(r"(\d+(?:[.,]\d+)?|%)?\s*([a-zäöü]+[²2]?)", s)
    if not m or m[2] not in UNIT_NAMES:
        return None
    count = 100.0 if m[1] == "%" else float((m[1] or "1").replace(",", "."))
    return (count, UNIT_NAMES[m[2]]) if count > 0 else None


def heading_unit(heading):
    """The unit in a heading such as "Preis CHF/100 kg" or "Preis pro m"."""
    m = re.search(r"(?:/|\bpro\b|\bper\b|\bje\b)\s*((?:\d+\s*)?[a-zäöü]+[²2]?)", heading.lower())
    return unit(m[1]) if m else None


def group(v, groups):
    """The group a word stands for: its own name, or a steel grade such as S235 or 1.4301."""
    s = text(v).lower()
    exact = next((g for g in groups if s == g.lower()), "")
    if exact or not s:
        return exact
    return next((k for k, words in KINDS if re.search(words, s)), "") or \
        ("Schrauben/Normteile" if re.search(r"schraube|mutter\b|normteil|unterlagsscheibe|\bdin ?9\d\d\b", s) else "")


def find_columns(cells):
    """Which field each heading of a row belongs to: {field: column}."""
    found = {}
    heads = {c: text(v).lower() for c, v in cells.items() if isinstance(v, str) and len(v) <= 60}
    for field, patterns in HEADINGS:
        for pattern in patterns:
            hit = next((c for c in sorted(heads) if c not in found.values() and re.search(pattern, heads[c])), None)
            if hit is not None:
                found[field] = hit
                break
    return found


def find_heading(rows):
    """(row number of the headings, {field: column}). Looks for it at the top, below a possible letterhead."""
    top = sorted(rows)[:40]
    found = [(find_columns(rows[r]), r) for r in top]
    columns, row = max(found, key=lambda x: (("preis" in x[0]) + ("bezeichnung" in x[0]), len(x[0]), -x[1]))
    if "preis" in columns and "bezeichnung" in columns:
        return row, columns
    return (row, columns) if len(columns) > 1 else (max(top, key=lambda r: (len(rows[r]), -r)), {})


def choose_sheet(sheets):
    def score(i):
        columns = find_heading(sheets[i][1])[1]
        return ("preis" in columns) + ("bezeichnung" in columns), len(columns), -i
    return max(range(len(sheets)), key=score)


def price_for(price, count, name):
    """Price in one of the units of the app: 145 for 100 kg stays "100 kg", 18 for 100 pieces becomes 0.18 each."""
    if name == "kg" and count in (100, 1000):
        return price, "100 kg" if count == 100 else "t"
    return price / count, name


def compare(rows, existing, heading, columns, groups, supplier="", unit_name="", group_name="", day="", expand=lambda s: s):
    """What taking over the rows would do: {"neu", "geaendert", "gleich", "ausgelassen", "hinweise"}.

    A material is the same when supplier and article number match, otherwise supplier and name. Materials that are missing
    in the file stay as they are, and so does the name of an existing one."""
    out = {"neu": [], "geaendert": [], "gleich": 0, "ausgelassen": [], "hinweise": []}
    head = {f: text(rows.get(heading, {}).get(c, "")) for f, c in columns.items()}
    from_heading = heading_unit(head.get("preis", ""))
    titles = " ".join(text(v) for v in rows.get(heading, {}).values()).lower()
    if re.search(r"€|\beur", head.get("preis", "").lower()):
        out["hinweise"].append("Die Überschrift der Preise nennt Euro. Die App rechnet nichts um und führt alle Preise in CHF.")
    if re.search(r"ink(l|lusive)\b.*(mwst|steuer)|brutto", head.get("preis", "").lower()):
        out["hinweise"].append("Die Preise der Datei scheinen inkl. MWST oder brutto zu sein. Im Materialverzeichnis stehen sie exkl. MWST.")
    if "rabatt" in titles:
        out["hinweise"].append("Die Datei hat eine Spalte mit Rabatt. Die App zieht ihn nicht ab, bitte die Spalte mit dem Nettopreis wählen.")

    key = lambda s: text(s).casefold()
    by_number, by_name = {}, {}
    for m in existing:
        if m["artikelnr"]:
            by_number.setdefault((key(m["lieferant"]), key(m["artikelnr"])), []).append(m)
        by_name.setdefault((key(m["lieferant"]), name_key(m["bezeichnung"], expand)), []).append(m)
    seen, used = {}, set()

    for r in sorted(rows):
        if r <= heading:
            continue
        cell = {f: rows[r].get(c, "") for f, c in columns.items()}
        if not any(text(v) for v in cell.values()):
            continue
        get = lambda f: text(cell.get(f, ""))
        name, extra, article = get("bezeichnung"), get("zusatz"), get("artikelnr")
        grade = get("gruppe") if re.search(r"(?i)\bs[23]\d\d|\b1\.\d{4}|\baw[- ]?\d{4}", get("gruppe")) else ""
        for more in (grade, extra):   # the steel grade belongs to the name, otherwise 1.4301 and 1.4571 look the same
            if name and more and more.lower() not in name.lower():
                name = f"{name} {more}"
        skip = lambda why: out["ausgelassen"].append({"zeile": r, "text": (name or article)[:200], "grund": why})
        if not name:
            skip("keine Bezeichnung")
            continue
        who = get("lieferant") or supplier
        if len(name) > 200 or len(article) > 60 or len(who) > 100:
            skip("ein Text ist zu lang")
            continue
        if not get("preis"):
            skip("kein Preis")
            continue
        price = number(cell["preis"])
        if price is None:
            skip(f"Preis ist keine Zahl: «{get('preis')[:40]}»")
            continue
        if not 0 < price < 1e7:
            skip("Preis ist null oder negativ" if price <= 0 else "Preis ist zu gross")
            continue
        measure = None
        if get("einheit"):
            measure = unit(cell["einheit"])
            if not measure:
                skip(f"Einheit unbekannt: «{get('einheit')[:20]}»")
                continue
        measure = measure or from_heading
        count = number(cell["menge"]) if get("menge") else 1
        if not count or count <= 0:
            skip("«Preis gilt für» ist keine Zahl")
            continue

        # The same material in the list?
        same = by_number.get((key(who), key(article)), []) if article else []
        if not same:
            same = [m for m in by_name.get((key(who), name_key(name, expand)), []) if not article or not m["artikelnr"]]
        if len(same) > 1:
            skip("steht in der App mehrmals, bitte dort von Hand ändern")
            continue
        old = same[0] if same else None
        # Without a unit in the file an existing material keeps its own. The count then stands for that unit.
        if measure:
            price, in_unit = price_for(price, measure[0] * count, measure[1])
        else:
            in_unit = old["einheit"] if old else unit_name
            price /= count
        price = round(price, 4)
        if not price:
            skip("Preis ist kleiner als 0.0001")
            continue
        mark = (price, in_unit)
        ident = ("id", old["id"]) if old else (key(who), key(article) or name_key(name, expand))
        if ident in seen:
            if seen[ident] != mark:
                skip("kommt mehrmals vor mit einem anderen Preis, der erste gilt")
            continue
        seen[ident] = mark

        given = {"gruppe": group(expand(get("gruppe")), groups), "bemerkung": get("bemerkung")[:500]}
        if not old:
            out["neu"].append({"zeile": r, "daten": {"bezeichnung": name, "gruppe": given["gruppe"] or group(expand(name), groups) or group_name, "artikelnr": article,
                               "lieferant": who, "einheit": in_unit, "stand": day, "bemerkung": given["bemerkung"], "preis": price}})
            continue
        new = {k: v for k, v in given.items() if v and v != old[k]}
        if article and not old["artikelnr"]:
            new["artikelnr"] = article
        if (old["preis"], old["einheit"]) != mark:
            new |= {"preis": price, "einheit": in_unit, "stand": day}
        if not new:
            out["gleich"] += 1
            continue
        entry = {"zeile": r, "id": old["id"], "vorher": {k: v for k, v in old.items() if k != "id"}, "nachher": new}
        if "preis" in new and old["preis"]:
            a, b = KILOS.get(old["einheit"]), KILOS.get(in_unit)
            if old["einheit"] != in_unit and not (a and b):
                entry["achtung"] = "andere Einheit"
            else:
                factor = (price / (b or 1)) / (old["preis"] / (a or 1)) if old["einheit"] != in_unit else price / old["preis"]
                if not 1 / 1.5 <= factor <= 1.5:
                    entry["achtung"] = "grosser Unterschied"
        out["geaendert"].append(entry)
    return out

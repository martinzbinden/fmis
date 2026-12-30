"""Futterlager-Bestand je Lagerort und Futterart per Stichtag, ohne Datenbank und FastAPI (test_lager_bestand.py).

Nachbau von `lagerUebersicht` (frontend/src/agff/lib/lager.ts, ernte.ts, lagerUmlagern.ts, weideKontrollen.ts). Ändert der
AGFF-Spiegel dort die Rechnung, muss sie hier nachgeführt werden: `testdaten/lager_inventar.json` wird von beiden Seiten
gerechnet (test_lager_bestand.py und frontend/src/agff/fmis/lagerInventar.test.ts).

  Bestand (kg TS) = eingelagert + umgelagert ein − verfüttert − umgelagert aus, nur Bewegungen NACH `leer_seit`.

Inventur (lager_inventuren, nur FMIS; im Browser agff/fmis/inventur.ts):
  Bestand = letzte Inventur ≤ Stichtag + Bewegungen NACH ihrem Datum. Sie ersetzt alles bis und mit diesem Tag, auch ein
  `leer_seit` am selben Tag oder früher; ein späteres `leer_seit` setzt sie ausser Kraft. Mehrere Zeilen am selben Tag gelten
  zusammen, je Futterart die zuletzt geänderte.

Zusätzlich zum TypeScript (nur hier):
  Stichtag:   Schnitte mit entry_date, Entnahmen mit bis ≤ Stichtag. Ein `leer_seit` nach dem Stichtag gilt nicht.
  Futterart:  Bestand eines Orts im Verhältnis seiner Zugänge auf die drei Arten verteilt. Umgelagertes trägt die Art seiner
              Ursprungsschnitte, ohne diese die Mischung des Quellorts.
  Menge (dt): Dürrfutter lagertrocken, kg TS ÷ 88 % (TS_LAGER), denn der erfasste TS-Gehalt ist der bei der Ernte. Silage wie
              geerntet, kg TS ÷ TS-Gehalt der Zugänge (nach Menge gewichtet), ohne Angabe TS_VORGABE.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Iterable

Zeile = dict[str, Any]

# usage_type → (Art im Export, Bezeichnung in der Buchhaltung); Reihenfolge = Reihenfolge der Positionen
ARTEN: dict[str, tuple[str, str]] = {
    "duerrfutter_bel": ("duerrfutter_belueftet", "Heu und Emd belüftet"),
    "duerrfutter_unbel": ("duerrfutter_unbelueftet", "Heu und Emd unbelüftet"),
    "silage": ("silage", "Rundballen Grassilage"),
}
# wie ERNTE_TYPEN in ernte.ts; «eingrasen» kann eingelagert sein, hat in der Buchhaltung aber keine Art
ERNTE_TYPEN = {"eingrasen", *ARTEN}
TS_VORGABE = {"duerrfutter_bel": 88.0, "duerrfutter_unbel": 88.0, "silage": 40.0}
# TS-Gehalt, mit dem die Menge gerechnet wird; Silage fehlt: dort gilt der TS-Gehalt der Schnitte
TS_LAGER = {"duerrfutter_bel": 88.0, "duerrfutter_unbel": 88.0}
# Art der Inventur (= Art im Export) → usage_type
INVENTUR_ARTEN = {art: typ for typ, (art, _) in ARTEN.items()}
# darunter ist ein Bestand nur Rechenrest
REST_KG = 0.5


def _zahl(v: Any) -> float | None:
    if v is None or isinstance(v, (bool, str)):
        return None
    f = float(v)
    return f if math.isfinite(f) else None


def _pos(v: Any) -> float | None:
    f = _zahl(v)
    return f if f is not None and f > 0 else None


def _json(v: Any) -> Any:
    """JSON-Text wie jsonLesen in abbildung.ts: leer oder unlesbar = None."""
    if not isinstance(v, str):
        return v
    try:
        return json.loads(v)
    except ValueError:
        return None


def _tag(v: Any) -> str:
    return str(v)[:10]


def _zeit(v: Any) -> str:
    """updated_at vergleichbar machen: datetime (Datenbank) oder ISO-Text."""
    return v.isoformat() if hasattr(v, "isoformat") else str(v or "")


def _ernte(u: Zeile) -> Zeile:
    e = _json(u.get("ernte"))
    return e if isinstance(e, dict) else {}


def ernte_kg_ts(u: Zeile) -> float | None:
    """kg TS eines Schnitts (ernteRechnen in ernte.ts); None, wenn Menge, Gewicht oder TS fehlen."""
    e = _ernte(u)
    menge = _pos(u.get("yield_amount"))
    einheit = u.get("yield_unit")
    if menge is None or not einheit:
        return None
    if einheit == "dt_ts":
        return menge * 100
    je = 1.0 if einheit == "kg" else _pos(e.get("kg_je_einheit"))
    ts = _pos(e.get("ts_pct"))
    return None if je is None or ts is None else menge * je * ts / 100


@dataclass
class Zugang:
    typ: str | None  # usage_type; None = unbekannt
    kg_ts: float
    ts_pct: float | None


@dataclass
class OrtBestand:
    id: str
    name: str
    eingelagert: float = 0.0
    inventur_arten: list[Zugang] = field(default_factory=list)
    inventur_datum: str | None = None
    entnommen: float = 0.0
    umgelagert_aus: float = 0.0
    umgelagert_ein: float = 0.0
    ohne_gewicht_schnitte: int = 0
    ohne_gewicht_entnahmen: int = 0
    ohne_gewicht_umlagerungen: int = 0
    zu_viel_schnitte: int = 0
    leer_ignoriert: str | None = None
    zugaenge: list[Zugang] = field(default_factory=list)

    @property
    def inventur(self) -> float:
        return sum(z.kg_ts for z in self.inventur_arten)

    @property
    def bestand(self) -> float:
        return self.inventur + self.eingelagert + self.umgelagert_ein - self.entnommen - self.umgelagert_aus


@dataclass
class _Schnitt:
    id: str
    datum: str
    typ: str
    kg_ts: float | None
    ts_pct: float | None
    zu_viel: bool


@dataclass
class Rechnung:
    orte: list[OrtBestand]
    # Anzahl (und kg TS) der Einträge, die keinem Ort zugerechnet werden konnten
    entnahmen_ohne_ort: int = 0
    entnahmen_ohne_ort_kg: float = 0.0
    umlagerungen_ohne_quelle: int = 0
    unbekannter_ort: int = 0
    schnitte_ohne_ort: int = 0
    schnitte_ohne_ort_kg: float = 0.0
    entnahmen_ueber_stichtag: int = 0


def rechnen(daten: dict[str, Iterable[Zeile]], stichtag: date | None = None) -> Rechnung:
    """Bestand je (nicht gelöschtem) Lagerort. `daten`: Zeilen von lagerorte, usage_entries, stock_entnahmen, futtermittel und
    (freiwillig) lager_inventuren wie in der Datenbank. Ohne Stichtag und Inventur genau `lagerUebersicht`."""
    ende = stichtag.isoformat() if stichtag else None

    def bis_stichtag(d: str) -> bool:
        return ende is None or d <= ende

    orte = sorted(
        (o for o in daten["lagerorte"] if not o.get("deleted_at")),
        key=lambda o: (not o.get("aktiv", True), o.get("sort_order") or 0, o["name"].lower()),
    )
    inventuren: dict[str, list[Zeile]] = defaultdict(list)
    for i in daten.get("lager_inventuren", ()):
        if not i.get("deleted_at") and i.get("art") in INVENTUR_ARTEN and _zahl(i.get("kg_ts")) is not None:
            inventuren[str(i["lagerort_id"])].append(i)

    def beginn(ort: str, bis: str | None) -> tuple[str | None, list[Zugang]]:
        """Ab wann am Ort gezählt wird (Bewegungen nach diesem Tag) und der Anfangsbestand einer Inventur, Stand am Tag `bis`."""
        ab = leer.get(ort)
        ab = ab if ab and (bis is None or ab <= bis) else None
        tag = max((_tag(i["datum"]) for i in inventuren.get(ort, ()) if bis is None or _tag(i["datum"]) <= bis), default=None)
        if tag is None or (ab and ab > tag):
            return ab, []
        je_art = {i["art"]: i for i in sorted(
            (i for i in inventuren[ort] if _tag(i["datum"]) == tag), key=lambda i: (_zeit(i.get("updated_at")), str(i["id"])))}
        return tag, [Zugang(typ, _zahl(je_art[art]["kg_ts"]), _pos(je_art[art].get("ts_pct"))) for art, typ in INVENTUR_ARTEN.items() if art in je_art]

    leer: dict[str, str | None] = {}
    start: dict[str, str | None] = {}
    ergebnis: dict[str, OrtBestand] = {}
    for o in orte:
        oid = str(o["id"])
        b = ergebnis[oid] = OrtBestand(id=oid, name=o["name"])
        ab = _tag(o["leer_seit"]) if o.get("leer_seit") else None
        if ab and not bis_stichtag(ab):
            b.leer_ignoriert, ab = ab, None
        leer[oid] = ab
        start[oid], anfang = beginn(oid, ende)
        if anfang:
            b.inventur_datum, b.inventur_arten = start[oid], anfang
            b.zugaenge += anfang

    def zaehlt(ort: str, d: str) -> bool:
        ab = start[ort]
        return ab is None or d > ab

    # Haben alle Orte eine Inventur, sagt eine ältere Bewegung ohne Ort nichts mehr über den Bestand: nicht melden
    gemessen = [b.inventur_datum for b in ergebnis.values()]
    alle_ab = min(gemessen) if gemessen and all(gemessen) else ""

    r = Rechnung(orte=list(ergebnis.values()))
    jahr = ende[:4] if ende else None

    # geplante und gelöschte Nutzungen kennt der AGFF-Store nicht (vonFmis, Store.rows)
    schnitte = {str(u["id"]): u for u in daten["usage_entries"] if not u.get("deleted_at") and not u.get("is_planned")}
    je_ort: dict[str, list[_Schnitt]] = defaultdict(list)
    for uid, u in schnitte.items():
        datum = _tag(u["entry_date"])
        if u["usage_type"] not in ERNTE_TYPEN or not bis_stichtag(datum):
            continue
        e = _ernte(u)
        kg = ernte_kg_ts(u)
        lager = e.get("lager") or []
        if not lager:
            if u["usage_type"] in ARTEN and jahr and datum[:4] == jahr and datum > alle_ab:
                r.schnitte_ohne_ort += 1
                r.schnitte_ohne_ort_kg += kg or 0
            continue
        ertrag = _pos(u.get("yield_amount"))
        ganz = len(lager) == 1 and lager[0].get("menge") is None
        summe = sum(_pos(a.get("menge")) or 0 for a in lager)
        zu_viel = ertrag is not None and summe > ertrag * (1 + 1e-9)
        # gleicher Ort mehrfach im selben Schnitt: zusammenfassen; ein Teil ohne kg macht den ganzen Ort unbekannt
        teile: dict[str, float | None] = {}
        for a in lager:
            ort, menge = str(a.get("ort")), _pos(a.get("menge"))
            anteil = 1.0 if ganz else (menge / ertrag if menge is not None and ertrag is not None else None)
            teil = anteil * kg if anteil is not None and kg is not None else None
            if ort in teile:
                alt = teile[ort]
                teil = alt + teil if alt is not None and teil is not None else None
            teile[ort] = teil
        for ort, teil in teile.items():
            if ort in ergebnis:
                je_ort[ort].append(_Schnitt(uid, datum, u["usage_type"], teil, _pos(e.get("ts_pct")), zu_viel))
            else:
                r.unbekannter_ort += datum > alle_ab

    for ort, liste in je_ort.items():
        b = ergebnis[ort]
        for s in liste:
            if not zaehlt(ort, s.datum):
                continue
            b.zu_viel_schnitte += s.zu_viel
            if s.kg_ts is None:
                b.ohne_gewicht_schnitte += 1
                continue
            b.eingelagert += s.kg_ts
            b.zugaenge.append(Zugang(s.typ, s.kg_ts, s.ts_pct))

    # auch gelöschte Futtermittel behalten ihren TS-Gehalt (stockTs)
    futter_ts = {str(f["id"]): _zahl(f.get("ts_pct")) for f in daten["futtermittel"]}

    def kg_ts_entnahme(e: Zeile) -> float | None:
        kg = _zahl(e.get("kg"))
        ts = 100.0 if e.get("bezug") == "ts" else _zahl(e.get("ts_pct"))
        if ts is None and e.get("futtermittel_id"):
            ts = futter_ts.get(str(e["futtermittel_id"]))
        return None if kg is None or ts is None else kg * ts / 100

    def umgelagert(e: Zeile) -> tuple[float | None, list[Zeile]]:
        """kg TS einer Umlagerung (eigener TS, sonst der des ersten Ursprungsschnitts) und ihre Ursprungsschnitte."""
        chargen = [schnitte[str(c)] for c in _json(e.get("chargen")) or [] if str(c) in schnitte]
        kg = kg_ts_entnahme(e)
        roh = _zahl(e.get("kg"))
        if kg is None and roh is not None and e.get("bezug") != "ts":
            ts = next((t for t in (_pos(_ernte(c).get("ts_pct")) for c in chargen) if t is not None), None)
            kg = roh * ts / 100 if ts is not None else None
        return kg, chargen

    def herkunft(e: Zeile, kg: float, chargen: list[Zeile], datum: str) -> list[Zugang]:
        eigen = _pos(e.get("ts_pct")) if e.get("bezug") != "ts" else None
        if chargen:
            return [Zugang(c["usage_type"], kg / len(chargen), eigen or _pos(_ernte(c).get("ts_pct"))) for c in chargen]
        quelle = str(e.get("lagerort_id"))
        # wurde der Quellort seither geleert oder gemessen, zählt für die Mischung, was vor dem Umlagern darin lag
        ab, anfang = beginn(quelle, (date.fromisoformat(datum) - timedelta(days=1)).isoformat())
        da = [z for z in anfang if z.kg_ts > 0]
        da += [s for s in je_ort.get(quelle, []) if s.kg_ts and s.datum <= datum and (ab is None or s.datum > ab)]
        summe = sum(s.kg_ts for s in da)
        if not summe:
            return [Zugang(None, kg, eigen)]
        return [Zugang(s.typ, kg * s.kg_ts / summe, eigen or s.ts_pct) for s in da]

    for e in daten["stock_entnahmen"]:
        if e.get("deleted_at"):
            continue
        datum = _tag(e["bis"])
        if not bis_stichtag(datum):
            erster_tag = date.fromisoformat(datum) - timedelta(days=max(1, int(e.get("tage") or 7)) - 1)
            r.entnahmen_ueber_stichtag += erster_tag.isoformat() <= ende
            continue
        von = str(e["lagerort_id"]) if e.get("lagerort_id") else None
        if e.get("art") != "umgelagert":
            kg = kg_ts_entnahme(e)
            if von is None:
                if datum > alle_ab:
                    r.entnahmen_ohne_ort += 1
                    r.entnahmen_ohne_ort_kg += kg or 0
            elif von not in ergebnis:
                r.unbekannter_ort += datum > alle_ab
            elif zaehlt(von, datum):
                if kg is None:
                    ergebnis[von].ohne_gewicht_entnahmen += 1
                else:
                    ergebnis[von].entnommen += kg
            continue
        kg, chargen = umgelagert(e)
        nach = str(e["ziel_lagerort_id"]) if e.get("ziel_lagerort_id") else None
        r.umlagerungen_ohne_quelle += von is None and nach is not None and datum > alle_ab
        if datum > alle_ab:
            r.unbekannter_ort += (von is not None and von not in ergebnis) + (nach is not None and nach not in ergebnis)
        if von in ergebnis and zaehlt(von, datum):
            if kg is None:
                ergebnis[von].ohne_gewicht_umlagerungen += 1
            else:
                ergebnis[von].umgelagert_aus += kg
        if nach in ergebnis and zaehlt(nach, datum):
            if kg is None:
                ergebnis[nach].ohne_gewicht_umlagerungen += 1
            else:
                ergebnis[nach].umgelagert_ein += kg
                ergebnis[nach].zugaenge += herkunft(e, kg, chargen, datum)
    return r


def _kg(v: float) -> str:
    return f"{round(v):,}".replace(",", "'") + " kg TS"


def inventar(daten: dict[str, Iterable[Zeile]], stichtag: date) -> tuple[list[Zeile], list[str]]:
    """(positionen, warnungen) im Format «Bestand per Stichtag» der Buchhaltung. Immer alle drei Arten, auch mit 0: sonst
    bliebe dort die Menge eines inzwischen leeren Lagers stehen."""
    r = rechnen(daten, stichtag)
    warnungen: list[str] = []
    details: dict[str, list[Zeile]] = {t: [] for t in ARTEN}
    hinweise: dict[str, list[str]] = {t: [] for t in ARTEN}

    for o in r.orte:
        if o.leer_ignoriert and o.inventur_datum:
            warnungen.append(
                f"{o.name}: «Lager ist leer» ist auf {o.leer_ignoriert} gesetzt, also nach dem Stichtag. Es gilt hier nicht; gezählt "
                f"ist ab der Inventur vom {o.inventur_datum}."
            )
        elif o.leer_ignoriert:
            warnungen.append(
                f"{o.name}: «Lager ist leer» ist auf {o.leer_ignoriert} gesetzt, also nach dem Stichtag. Es gilt hier nicht; gezählt "
                "sind alle früheren Bewegungen, auch solche vor einer älteren Leerung, die damit überschrieben wurde."
            )
        if o.ohne_gewicht_schnitte:
            warnungen.append(f"{o.name}: {o.ohne_gewicht_schnitte} Schnitt(e) ohne Gewicht oder TS nicht gezählt.")
        if o.ohne_gewicht_entnahmen:
            warnungen.append(f"{o.name}: {o.ohne_gewicht_entnahmen} Entnahme(n) ohne kg oder TS nicht abgezogen.")
        if o.ohne_gewicht_umlagerungen:
            warnungen.append(f"{o.name}: {o.ohne_gewicht_umlagerungen} Umlagerung(en) ohne kg oder TS nicht gezählt.")
        if o.zu_viel_schnitte:
            warnungen.append(f"{o.name}: {o.zu_viel_schnitte} Schnitt(e) mit mehr verteilt, als geerntet wurde.")
        if abs(o.bestand) < REST_KG:
            continue
        if o.bestand < 0:
            warnungen.append(f"{o.name}: Bestand negativ ({_kg(o.bestand)}), mehr entnommen als eingelagert erfasst. Er ist so eingerechnet.")

        je_art: dict[str, list[Zugang]] = {t: [z for z in o.zugaenge if z.typ == t] for t in ARTEN}
        bekannt = sum(z.kg_ts for l in je_art.values() for z in l)
        fremd = sum(z.kg_ts for z in o.zugaenge if z.typ not in ARTEN)
        if bekannt <= 0:
            warnungen.append(f"{o.name}: Bestand {_kg(o.bestand)} keiner Futterart zuzuordnen, in keiner Position enthalten.")
            continue
        if fremd > 0:
            warnungen.append(f"{o.name}: {_kg(fremd)} Zugänge ohne Futterart (z. B. Eingrasen) im Verhältnis der übrigen verteilt.")
        for typ, zugaenge in je_art.items():
            ein = sum(z.kg_ts for z in zugaenge)
            if ein <= 0:
                continue
            if o.inventur_datum:
                gemessen = sum(z.kg_ts for z in o.inventur_arten if z.typ == typ)
                if gemessen:
                    hinweise[typ].append(f"{o.name}: gerechnet ab Inventur vom {o.inventur_datum} ({_kg(gemessen)}).")
            ein_fs = sum(z.kg_ts / ((z.ts_pct or TS_VORGABE[typ]) / 100) for z in zugaenge)
            kg_ts = o.bestand * ein / bekannt
            details[typ].append({"lagerort": o.name, "kg_ts": round(kg_ts, 1), "kg_fs_ernte": round(kg_ts * ein_fs / ein, 1)})
            ohne_ts = sum(1 for z in zugaenge if z.ts_pct is None)
            if ohne_ts and typ not in TS_LAGER:
                hinweise[typ].append(f"{o.name}: {ohne_ts} Zugang/Zugänge ohne TS-Gehalt, Frischsubstanz mit {TS_VORGABE[typ]:.0f} % TS gerechnet.")
        if sum(1 for l in je_art.values() if l) > 1:
            for typ, l in je_art.items():
                if l:
                    hinweise[typ].append(f"{o.name}: mehrere Futterarten im Lager, Bestand im Verhältnis der Zugänge verteilt.")

    if r.entnahmen_ohne_ort:
        warnungen.append(f"{r.entnahmen_ohne_ort} Entnahme(n) ohne Lagerort nicht abgezogen ({_kg(r.entnahmen_ohne_ort_kg)}).")
    if r.umlagerungen_ohne_quelle:
        warnungen.append(f"{r.umlagerungen_ohne_quelle} Umlagerung(en) ohne Quellort: am Zielort gezählt, nirgends abgezogen.")
    if r.unbekannter_ort:
        warnungen.append(f"{r.unbekannter_ort} Zuordnung(en) zu einem gelöschten Lagerort nicht gezählt.")
    if r.schnitte_ohne_ort:
        warnungen.append(f"{r.schnitte_ohne_ort} Schnitt(e) {stichtag.year} ohne Lagerort nicht gezählt ({_kg(r.schnitte_ohne_ort_kg)}).")
    if r.entnahmen_ueber_stichtag:
        warnungen.append(f"{r.entnahmen_ueber_stichtag} Entnahme(n) reichen über den Stichtag hinaus und sind nicht abgezogen.")
    if not r.orte:
        warnungen.append("Keine Lagerorte erfasst.")

    positionen = []
    for typ, (art, bezeichnung) in ARTEN.items():
        kg_ts = sum(d["kg_ts"] for d in details[typ])
        kg_fs = sum(d["kg_fs_ernte"] for d in details[typ])
        ts_lager = TS_LAGER.get(typ)
        kg_menge = kg_ts / (ts_lager / 100) if ts_lager else kg_fs
        positionen.append({
            "schluessel": art, "bezeichnung": bezeichnung, "art": art,
            "menge": round(kg_menge / 100, 2), "einheit": "dt", "preis": None,
            "ts_pct_menge": ts_lager, "kg_ts": round(kg_ts, 1), "kg_fs_ernte": round(kg_fs, 1),
            "details": details[typ], "hinweise": hinweise[typ],
        })
    return positionen, warnungen

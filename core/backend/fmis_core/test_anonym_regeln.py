"""Regeldatei der Anonymisierung (tools/deploy/anonym.toml) deckt das Schema vollständig ab.

    python3 -m unittest core.backend.fmis_core.test_anonym_regeln

Die gemeinsame Testumgebung (Repo riedackerhof-dev-umgebung) kopiert die Prod-Datenbank nur
anonymisiert. Ihr Werkzeug bricht ab, sobald eine Tabelle oder Spalte nicht eingestuft ist. Dieser
Test merkt dasselbe schon hier: Er liest die Migrationen (core/backend/fmis_core/schema und
modules/<modul>/schema[/server] je Eintrag in module_registry.py) ohne Datenbank, wendet sie in
Gedanken in derselben Reihenfolge an wie db.run_migrations() und vergleicht Tabellen und Spalten
mit der Regeldatei. Nur Standardbibliothek, keine Verbindung zum anderen Repo.

Gelesen werden create table, alter table add/drop/rename column, alter table rename to und
drop table. DO-Blöcke werden übersprungen; enthält einer davon solche Befehle, schlägt der Test
fehl (dann diesen Parser erweitern). Zusätzlich: public.schema_migrations aus db.py und die
Spalten synced_at/first_synced_at, die sync_stamps.py jeder Modul-Tabelle mit updated_at gibt.
"""

from __future__ import annotations

import re
import tomllib
import unittest
from pathlib import Path

from core.backend.fmis_core.module_registry import MODULE_SPECS, REPO_ROOT

REGELN = REPO_ROOT / "tools" / "deploy" / "anonym.toml"
CORE_SCHEMA = REPO_ROOT / "core" / "backend" / "fmis_core" / "schema"
# Vom Code angelegt statt per Migration (db.py, sync_stamps.py).
SCHEMA_MIGRATIONS = ["module", "version", "applied_at"]
STEMPEL = ["synced_at", "first_synced_at"]
DDL_IM_DO = re.compile(r"\b(create\s+table|add\s+column|drop\s+column|rename\s+(column\s+)?\w+\s+to|"
                       r"drop\s+table|rename\s+to)\b", re.I)


# --- SQL zerlegen -----------------------------------------------------------------------------
def befehle(sql: str) -> list[str]:
    """Befehle an ';' trennen; Kommentare, Zeichenketten und $$-Blöcke beachten."""
    aus, teil, i, n = [], [], 0, len(sql)
    while i < n:
        c = sql[i]
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j < 0 else j
            continue
        if sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j < 0 else j + 2
            teil.append(" ")
            continue
        if c == "'":
            j = i + 1
            while j < n:
                if sql[j] == "'" and sql.startswith("''", j):
                    j += 2
                    continue
                if sql[j] == "'":
                    break
                j += 1
            teil.append(sql[i:j + 1])
            i = j + 1
            continue
        m = re.match(r"\$[A-Za-z_]*\$", sql[i:]) if c == "$" else None
        if m:
            marke = m.group(0)
            j = sql.find(marke, i + len(marke))
            j = n if j < 0 else j + len(marke)
            teil.append(sql[i:j])
            i = j
            continue
        if c == ";":
            aus.append("".join(teil).strip())
            teil = []
        else:
            teil.append(c)
        i += 1
    aus.append("".join(teil).strip())
    return [b for b in aus if b]


def oben_trennen(text: str) -> list[str]:
    """An Kommas der obersten Klammerebene trennen."""
    teile, tiefe, start = [], 0, 0
    for i, c in enumerate(text):
        if c == "(":
            tiefe += 1
        elif c == ")":
            tiefe -= 1
        elif c == "," and tiefe == 0:
            teile.append(text[start:i])
            start = i + 1
    teile.append(text[start:])
    return [t.strip() for t in teile if t.strip()]


def _name(roh: str) -> str:
    return roh.strip().strip('"')


NAME = r'("[^"]+"|[A-Za-z_][A-Za-z0-9_]*)'
QNAME = rf"{NAME}(?:\.{NAME})?"
KEIN_SPALTENEINTRAG = re.compile(r"^(constraint|primary\s+key|unique|foreign\s+key|check|exclude|like)\b", re.I)


class Schema:
    """Tabellen je Schema mit Spalten in Reihenfolge; nur, was die Regeldatei braucht."""

    def __init__(self) -> None:
        self.tabellen: dict[str, list[str]] = {}

    def _key(self, roh: str, standard: str) -> str:
        m = re.fullmatch(QNAME, roh.strip())
        if not m:
            raise ValueError(f"Tabellenname nicht lesbar: {roh!r}")
        return f"{_name(m.group(1))}.{_name(m.group(2))}" if m.group(2) else f"{standard}.{_name(m.group(1))}"

    def anwenden(self, befehl: str, standard: str, ort: str) -> None:
        b = " ".join(befehl.split())
        klein = b.lower()
        if klein.startswith("do "):
            if DDL_IM_DO.search(befehl):
                raise AssertionError(f"{ort}: DDL in einem DO-Block, den dieser Test nicht liest")
            return
        m = re.match(rf"create\s+(?:unlogged\s+)?table\s+(if\s+not\s+exists\s+)?({QNAME})\s*\((.*)\)\s*$", b, re.I | re.S)
        if m:
            key = self._key(m.group(2), standard)
            if key in self.tabellen:
                if m.group(1):
                    return
                raise AssertionError(f"{ort}: Tabelle {key} gibt es schon")
            spalten = []
            for d in oben_trennen(m.group(5)):
                if KEIN_SPALTENEINTRAG.match(d):
                    continue
                spalten.append(_name(re.match(NAME, d).group(1)))
            self.tabellen[key] = spalten
            return
        if re.match(r"create\s+(?:unlogged\s+)?table\b", b, re.I):
            raise AssertionError(f"{ort}: create table in dieser Form nicht lesbar: {b[:80]}")
        m = re.match(rf"drop\s+table\s+(if\s+exists\s+)?(.*?)(\s+cascade|\s+restrict)?$", b, re.I)
        if m:
            for roh in oben_trennen(m.group(2)):
                key = self._key(roh, standard)
                if key not in self.tabellen and not m.group(1):
                    raise AssertionError(f"{ort}: drop table {key}, die es nicht gibt")
                self.tabellen.pop(key, None)
            return
        m = re.match(rf"alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?({QNAME})\s+(.*)$", b, re.I | re.S)
        if m:
            key = self._key(m.group(1), standard)
            self._aendern(key, m.group(4), ort)

    def _aendern(self, key: str, rest: str, ort: str) -> None:
        m = re.fullmatch(rf"rename\s+to\s+{NAME}", rest, re.I)
        if m:
            neu = f"{key.split('.')[0]}.{_name(m.group(1))}"
            self.tabellen[neu] = self.tabellen.pop(key)
            return
        if key not in self.tabellen:
            raise AssertionError(f"{ort}: alter table {key}, die es nicht gibt")
        spalten = self.tabellen[key]
        for a in oben_trennen(rest):
            m = re.match(rf"add\s+(column\s+)?(if\s+not\s+exists\s+)?{NAME}", a, re.I)
            if m and not (not m.group(1) and KEIN_SPALTENEINTRAG.match(a[3:].strip())):
                sp = _name(m.group(3))
                if sp not in spalten:
                    spalten.append(sp)
                elif not m.group(2):
                    raise AssertionError(f"{ort}: Spalte {key}.{sp} gibt es schon")
                continue
            m = re.match(rf"drop\s+(column\s+)?(if\s+exists\s+)?{NAME}", a, re.I)
            if m and (m.group(1) or not re.match(r"drop\s+constraint\b", a, re.I)):
                sp = _name(m.group(3))
                if sp in spalten:
                    spalten.remove(sp)
                elif not m.group(2):
                    raise AssertionError(f"{ort}: drop column {key}.{sp}, die es nicht gibt")
                continue
            m = re.match(rf"rename\s+(column\s+)?{NAME}\s+to\s+{NAME}", a, re.I)
            if m and _name(m.group(2)).lower() != "constraint":
                alt, neu = _name(m.group(2)), _name(m.group(3))
                spalten[spalten.index(alt)] = neu
                continue
            # alter column, add/drop constraint, set/drop default …: ändert die Spaltenliste nicht


def schema_aus_migrationen() -> dict[str, list[str]]:
    s = Schema()
    s.tabellen["public.schema_migrations"] = list(SCHEMA_MIGRATIONS)
    for datei in sorted(CORE_SCHEMA.glob("*.sql")):
        for b in befehle(datei.read_text(encoding="utf-8")):
            s.anwenden(b, "public", datei.name)
    for spec in MODULE_SPECS:
        dateien = sorted(spec.schema_dir.glob("*.sql"))
        if (spec.schema_dir / "server").is_dir():
            dateien += sorted((spec.schema_dir / "server").glob("*.sql"))
        for datei in dateien:
            for b in befehle(datei.read_text(encoding="utf-8")):
                s.anwenden(b, spec.key, f"{spec.key}/{datei.name}")
        for key, spalten in s.tabellen.items():
            if key.startswith(f"{spec.key}.") and "updated_at" in spalten:
                spalten.extend(sp for sp in STEMPEL if sp not in spalten)
    return s.tabellen


# --- Regeldatei ------------------------------------------------------------------------------
def regeln_laden() -> dict[str, dict]:
    """Tabellen der Regeldatei (Schlüssel schema.tabelle), mit optionen.schema_wie aufgelöst."""
    daten = tomllib.loads(REGELN.read_text(encoding="utf-8"))
    tabellen = {(k if "." in k else f"public.{k}"): v for k, v in (daten.get("tabelle") or {}).items()}
    for ziel, quelle in (daten.get("optionen", {}).get("schema_wie") or {}).items():
        for k, v in list(tabellen.items()):
            if k.startswith(f"{quelle}."):
                tabellen.setdefault(f"{ziel}.{k.split('.', 1)[1]}", v)
    return tabellen


class AnonymRegelnTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.schema = schema_aus_migrationen()
        cls.regeln = regeln_laden()

    def test_jede_tabelle_eingestuft(self) -> None:
        fehlt = sorted(set(self.schema) - set(self.regeln))
        self.assertEqual(fehlt, [], "Tabellen fehlen in tools/deploy/anonym.toml (siehe tools/deploy/README.md)")

    def test_keine_alten_tabellen(self) -> None:
        alt = sorted(set(self.regeln) - set(self.schema))
        self.assertEqual(alt, [], "tools/deploy/anonym.toml nennt Tabellen, die es nicht mehr gibt")

    def test_jede_spalte_eingestuft(self) -> None:
        fehler = []
        for key, spalten in sorted(self.schema.items()):
            r = self.regeln.get(key)
            if r is None:
                continue
            if r.get("leeren") is True:
                fehler += [f"{key}.{sp} (nadeln), gibt es nicht" for sp in r.get("nadeln", {}) if sp not in spalten]
                continue
            geregelt = r.get("spalten", {})
            fehler += [f"{key}.{sp} fehlt" for sp in spalten if sp not in geregelt]
            fehler += [f"{key}.{sp} gibt es nicht mehr" for sp in geregelt if sp not in spalten]
        self.assertEqual(fehler, [], "tools/deploy/anonym.toml passt nicht zu den Migrationen")

    def test_parser_kennt_bekannte_spalten(self) -> None:
        # Stichproben, damit ein kaputter Parser nicht unbemerkt «alles fehlt nirgends» meldet
        self.assertIn("email", self.schema["public.users"])
        self.assertIn("password", self.schema["public.mail_link"])
        self.assertIn("synced_at", self.schema["betrieb.duty_people"])
        self.assertNotIn("betrieb.machines", {k for k in self.schema if k.startswith("wiesenjournal.machines")})
        self.assertNotIn("wiesenjournal.machines", self.schema)
        self.assertIn("dairy_schafe.animals", self.schema)
        self.assertGreater(len(self.schema), 100)

    def test_befehle_trennen(self) -> None:
        sql = "create table a (x text default 'a;b'); -- c;\ndo $$ begin perform 1; end $$; /* ; */ drop table a;"
        self.assertEqual([b.split()[0] for b in befehle(sql)], ["create", "do", "drop"])


if __name__ == "__main__":
    unittest.main()

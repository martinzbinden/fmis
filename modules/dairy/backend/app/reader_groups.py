"""Milchwägung: Lesungen (Gruppen) vom APR600 auswählen und in die Bänke des Tages holen — reine Planung.

Ohne Datenbank und ohne Gerät, damit die Regeln testbar sind (test_reader_groups.py); reader.py führt den Plan aus.

Regeln:
- Gruppen in Gerätereihenfolge, Lesungen in der Reihenfolge des Geräts.
- Schon da (`seen`: in den letzten Stunden schon in eine Bank aufgenommen) und Doppelte innerhalb des Abrufs werden
  übersprungen.
- Die erste Gruppe füllt zuerst die freien Plätze der offenen Bank. Ist eine Bank voll, beginnt die nächste.
- Jede weitere Gruppe (mit etwas Neuem; eine leere Gruppe zählt nicht) beginnt in einer neuen Bank, ausser die gerade
  offene Bank ist leer. So bleibt die Platznummer gleich der Reihenfolge der Lesung, auch wenn eine Bank nur 11 Tiere
  hatte.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class GroupPlan:
    group_id: str
    found: int
    # neue Lesungen in Gerätereihenfolge
    tags: list[str] = field(default_factory=list)
    already_there: int = 0
    # vor der ersten Lesung dieser Gruppe eine neue Bank öffnen (weitere Gruppe, offene Bank nicht leer)
    new_bank: bool = False


@dataclass
class ImportPlan:
    groups: list[GroupPlan]
    # so viele Bänke öffnet der Abruf (neue Bank je Gruppe und Bankwechsel bei voller Bank)
    banks_opened: int


def plan_group_import(groups: list[tuple[str, list[str]]], seen: set[str], open_used: int | None, capacity: int) -> ImportPlan:
    """`groups`: (Kennung, Transponder in Gerätereihenfolge) je gewählte Gruppe, schon in Gerätereihenfolge.
    `open_used`: belegte Plätze der offenen Bank, None ohne offene Bank. `capacity`: Plätze je Bank.

    Die Bankwechsel bilden das Verhalten von reader._record_read nach (neue Bank, wenn keine offen ist oder die offene
    `capacity` Plätze belegt hat)."""
    capacity = max(1, capacity)
    known = set(seen)
    used = open_used  # None = keine offene Bank
    opened = 0
    out: list[GroupPlan] = []
    first = True  # erste Gruppe mit Lesungen (eine leere zählt nicht)
    for group_id, tags in groups:
        plan = GroupPlan(group_id=group_id, found=len(tags))
        for tag in tags:
            if tag in known:
                plan.already_there += 1
                continue
            known.add(tag)
            plan.tags.append(tag)
        if plan.tags:
            if not first and used is not None and used > 0:
                plan.new_bank = True
                used = 0
                opened += 1
            for _ in plan.tags:
                if used is None or used >= capacity:
                    used = 0
                    opened += 1
                used += 1
        if tags:
            first = False
        out.append(plan)
    return ImportPlan(groups=out, banks_opened=opened)

"""Milchwägung: Planung «Lesungen auf dem Gerät auswählen» (reader_groups.plan_group_import)."""

import unittest

from modules.dairy.backend.app.reader_groups import plan_group_import


def tags(prefix: str, n: int) -> list[str]:
    return [f"CH{prefix}{i:04d}" for i in range(1, n + 1)]


class PlanGroupImportTest(unittest.TestCase):
    def test_fills_open_bank_first(self) -> None:
        plan = plan_group_import([("7", tags("00009999", 3))], set(), open_used=9, capacity=12)
        self.assertEqual(plan.groups[0].tags, tags("00009999", 3))
        self.assertFalse(plan.groups[0].new_bank)
        self.assertEqual(plan.banks_opened, 0)

    def test_full_bank_opens_next(self) -> None:
        plan = plan_group_import([("7", tags("00009999", 5))], set(), open_used=10, capacity=12)
        self.assertEqual(len(plan.groups[0].tags), 5)
        self.assertEqual(plan.banks_opened, 1)  # 2 passen noch, 3 in die nächste Bank

    def test_no_open_bank(self) -> None:
        plan = plan_group_import([("7", tags("00009999", 13))], set(), open_used=None, capacity=12)
        self.assertEqual(plan.banks_opened, 2)
        self.assertFalse(plan.groups[0].new_bank)

    def test_each_further_group_starts_new_bank(self) -> None:
        plan = plan_group_import([("1", tags("00009991", 11)), ("2", tags("00009992", 12))], set(), open_used=None, capacity=12)
        self.assertFalse(plan.groups[0].new_bank)
        self.assertTrue(plan.groups[1].new_bank)  # Bank 1 hat nur 11, die zweite Lesung beginnt trotzdem neu
        self.assertEqual(plan.banks_opened, 2)

    def test_further_group_after_full_bank_opens_only_one(self) -> None:
        plan = plan_group_import([("1", tags("00009991", 12)), ("2", tags("00009992", 2))], set(), open_used=0, capacity=12)
        self.assertTrue(plan.groups[1].new_bank)
        self.assertEqual(plan.banks_opened, 1)

    def test_empty_open_bank_is_used(self) -> None:
        plan = plan_group_import([("1", tags("00009991", 3))], set(), open_used=0, capacity=12)
        self.assertFalse(plan.groups[0].new_bank)
        self.assertEqual(plan.banks_opened, 0)

    def test_further_group_into_empty_open_bank(self) -> None:
        # erste Gruppe bringt nichts Neues, die offene Bank ist leer: die zweite beginnt dort
        first = tags("00009991", 2)
        plan = plan_group_import([("1", first), ("2", tags("00009992", 2))], set(first), open_used=0, capacity=12)
        self.assertFalse(plan.groups[1].new_bank)
        self.assertEqual(plan.banks_opened, 0)

    def test_further_group_when_first_added_nothing_but_bank_filled(self) -> None:
        first = tags("00009991", 4)
        plan = plan_group_import([("1", first), ("2", tags("00009992", 2))], set(first), open_used=4, capacity=12)
        self.assertEqual(plan.groups[0].already_there, 4)
        self.assertTrue(plan.groups[1].new_bank)
        self.assertEqual(plan.banks_opened, 1)

    def test_duplicates_within_fetch(self) -> None:
        a, b = "CH000099990001", "CH000099990002"
        plan = plan_group_import([("1", [a, b, a]), ("2", [b, "CH000099990003"])], set(), open_used=None, capacity=12)
        self.assertEqual(plan.groups[0].tags, [a, b])
        self.assertEqual(plan.groups[0].already_there, 1)
        self.assertEqual(plan.groups[1].tags, ["CH000099990003"])
        self.assertEqual(plan.groups[1].already_there, 1)
        self.assertEqual(plan.groups[1].found, 2)

    def test_already_there_skipped(self) -> None:
        all_tags = tags("00009999", 4)
        plan = plan_group_import([("1", all_tags)], {all_tags[0], all_tags[2]}, open_used=None, capacity=12)
        self.assertEqual(plan.groups[0].tags, [all_tags[1], all_tags[3]])
        self.assertEqual(plan.groups[0].already_there, 2)
        self.assertEqual(plan.groups[0].found, 4)

    def test_empty_group(self) -> None:
        plan = plan_group_import([("1", []), ("2", tags("00009992", 1))], set(), open_used=5, capacity=12)
        self.assertEqual(plan.groups[0].found, 0)
        self.assertEqual(plan.groups[0].tags, [])
        self.assertFalse(plan.groups[1].new_bank)  # die leere zählt nicht: die zweite füllt die offene Bank
        self.assertEqual(plan.banks_opened, 0)

    def test_seen_is_not_changed(self) -> None:
        seen = {"CH000099990009"}
        plan_group_import([("1", tags("00009999", 2))], seen, open_used=None, capacity=12)
        self.assertEqual(seen, {"CH000099990009"})


if __name__ == "__main__":
    unittest.main()

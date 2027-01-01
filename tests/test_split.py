"""Run with: python3 -m unittest discover tests"""
import io
import random
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "cli"))
import split


class SplitTests(unittest.TestCase):
    def test_payer_outside_split(self):
        txns, bal = split.minimize_transactions([{"payers": {"A": 300}, "participants": ["B", "C"]}])
        self.assertEqual(bal, {"A": 30000, "B": -15000, "C": -15000})
        self.assertEqual(txns, [("B", 150.0, "A"), ("C", 150.0, "A")])

    def test_parsing(self):
        for raw in ("aman{saloni,ram}, saloni, ram", " aman {saloni , ram},saloni,ram"):
            self.assertEqual(split.parse_members_input(raw),
                             (["aman", "saloni", "ram"], {"aman": ["saloni", "ram"]}))

    def test_names_with_spaces(self):
        self.assertEqual(split.parse_members_input("Clark  Kent{Bruce Wayne}, Bruce Wayne"),
                         (["Clark Kent", "Bruce Wayne"], {"Clark Kent": ["Bruce Wayne"]}))
        self.assertEqual(split.split_names("Clark Kent, Ram "), ["Clark Kent", "Ram"])

    def test_guardian_loops_and_chains(self):
        self.assertEqual(split.validate_guardians(["A", "B"], {"A": ["A"]})[0], {})
        self.assertEqual(split.validate_guardians(["A", "B"], {"A": ["B"], "B": ["A"]})[0], {})
        _, _, bal = split.aggregate_with_guardians({"A": -100, "B": -50, "C": 0, "D": 150},
                                                   {"B": ["C"], "A": ["B"]})
        self.assertEqual(bal, {"A": 0, "B": 0, "C": -150, "D": 150})

    def test_random_groups_settle_exactly(self):
        rng = random.Random(1)
        people = list("ABCDEF")
        for _ in range(3000):
            expenses = [{"payers": {p: rng.randrange(100000) / 100 for p in rng.sample(people, rng.randint(1, 3))},
                         "participants": rng.sample(people, rng.randint(1, 6))} for _ in range(rng.randint(1, 5))]
            txns, bal = split.minimize_transactions(expenses)
            agg_txns, _, agg = split.aggregate_with_guardians(bal, {"A": ["B", "C"], "B": ["D"]})
            for t, b in ((txns, dict(bal)), (agg_txns, agg)):
                self.assertEqual(sum(b.values()), 0)
                for d, amt, c in t:
                    self.assertGreater(amt, 0)
                    b[d] += round(amt * 100)
                    b[c] -= round(amt * 100)
                self.assertFalse(any(b.values()))

    def test_cli_survives_bad_input_and_repeat_payer(self):
        answers = ["A, B", "", "x", "1", "A, Z", "A, B", "2",
                   "Q", "A", "abc", "100", "food", "", "A", "50", "cab", "", "n", "n"]
        out = io.StringIO()
        with patch("builtins.input", side_effect=answers), redirect_stdout(out):
            split.main()
        self.assertIn("B pays ₹75.00 to A", out.getvalue())
        self.assertIn("A paid ₹100.00 → food", out.getvalue())


if __name__ == "__main__":
    unittest.main()

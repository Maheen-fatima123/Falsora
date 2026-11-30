"""Run from decision-engine/:  python -m unittest discover tests

The same vectors are run against core-api's offline copy of the rules.
"""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from modules.trust_engine import (  # noqa: E402
    BAND_HIGH,
    BAND_LOW,
    calculate_rolling_trust,
    calculate_trust_score,
)

VECTORS = json.loads((Path(__file__).parent / "trust_vectors.json").read_text(encoding="utf-8"))


class TrustScore(unittest.TestCase):
    def test_vectors(self):
        for v in VECTORS["trust"]:
            with self.subTest(v["name"]):
                r = calculate_trust_score(**v["input"])
                self.assertEqual(r["trust_score"], v["trust_score"])
                self.assertEqual(r["risk_level"], v["risk_level"])
                self.assertIn(v["rule"], r["rule_trace"]["rules_fired"])
                self.assertEqual(r["rule_trace"]["decision"]["risk_level"], v["risk_level"])

    def test_ai_evidence_always_decides_the_band(self):
        for i in range(101):
            for integrity in (0.0, 0.5, 1.0):
                r = calculate_trust_score(i / 100, integrity_score=integrity)
                if i >= 70:
                    self.assertEqual(r["risk_level"], BAND_HIGH, (i, integrity))
                elif i >= 40:
                    self.assertNotEqual(r["risk_level"], BAND_LOW, (i, integrity))

    def test_more_evidence_never_raises_trust(self):
        for integrity in (0.0, 0.35, 0.95, 1.0):
            scores = [
                calculate_trust_score(i / 100, integrity_score=integrity)["trust_score"]
                for i in range(101)
            ]
            self.assertEqual(scores, sorted(scores, reverse=True))


class RollingTrust(unittest.TestCase):
    def test_vectors(self):
        for v in VECTORS["rolling"]:
            with self.subTest(v["name"]):
                f = v["frames"]
                frames = [f["repeat"]] * f["times"] if isinstance(f, dict) else f
                r = calculate_rolling_trust(frames)
                self.assertEqual(
                    (r["trust_score"], r["risk_level"], r["frames_used"]),
                    (v["trust_score"], v["risk_level"], v["frames_used"]),
                )


if __name__ == "__main__":
    unittest.main()

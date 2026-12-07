"""
Trust Engine — Pure computation, zero DB access (module 6.8).
Called by main.py endpoints. All inputs come from core-api via HTTP request body.

core-api keeps an offline copy in src/services/decisionEngine.ts. Both are tested
against tests/trust_vectors.json; change them together.
"""
from __future__ import annotations

from typing import Any, List, Optional


# Canonical bands aligned with scope §6.8 (Low / Medium / High).
# Legacy aliases kept for older UI copy.
BAND_LOW = "Low"
BAND_MEDIUM = "Medium"
BAND_HIGH = "High"
BAND_INSUFFICIENT = "Insufficient"

LEGACY_ALIAS = {
    BAND_LOW: "Authentic",
    BAND_MEDIUM: "Uncertain",
    BAND_HIGH: "High-Risk",
}

# Thresholds (trust_score is higher = more trustworthy)
THRESH_LOW = 0.70      # >= Low (Authentic)
THRESH_MEDIUM = 0.40   # >= Medium (Uncertain); else High

# Factor weights (must sum to 1.0)
W_FORGERY = 0.60
W_EXIF = 0.25
W_FINGERPRINT = 0.15

# AI evidence levels (forgery_score is higher = more likely manipulated)
FORGERY_HIGH = 0.70
FORGERY_MODERATE = 0.40

# Source-integrity flags: (flag, factor, rule). The worst one present decides.
EXIF_FLAGS = [
    ("software_detected", 0.20, "exif_editing_software_detected"),
    ("timestamp_inconsistent", 0.45, "exif_timestamp_inconsistent"),
    # Social platforms strip EXIF — inconclusive, not evidence of manipulation
    ("missing_exif", 0.70, "exif_missing_inconclusive"),
]
EXIF_UNKNOWN_FLAG_FACTOR = 0.80

# Live sessions (6.16 buffer size and minimum, scope §5.1)
ROLLING_WINDOW = 5
ROLLING_MIN_FRAMES = 3


def _clamp(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def _band_from_trust(trust_score: float) -> str:
    if trust_score >= THRESH_LOW:
        return BAND_LOW
    if trust_score >= THRESH_MEDIUM:
        return BAND_MEDIUM
    return BAND_HIGH


def _exif_factor(flags: List[str], integrity_score: Optional[float]) -> tuple[float, str]:
    """Named flags are specific findings, so they outrank the generic score."""
    for flag, factor, rule in EXIF_FLAGS:
        if flag in flags:
            return factor, rule
    if integrity_score is not None:
        return _clamp(integrity_score), "exif_integrity_score_used"
    if flags:
        return EXIF_UNKNOWN_FLAG_FACTOR, "exif_minor_unknown_flags"
    return 1.0, "exif_clean_no_flags"


def calculate_trust_score(
    forgery_score: float,
    exif_flags: Optional[List[str]] = None,
    fingerprint_match: bool = False,
    integrity_score: Optional[float] = None,
    fingerprint_kind: Optional[str] = None,
) -> dict:
    """
    Compute a composite authenticity / trust score for a media asset.

    Args:
        forgery_score: 0.0 (genuine) → 1.0 (manipulated) from AI (6.6).
        exif_flags: integrity flags e.g. ["software_detected", "missing_exif"].
        fingerprint_match: True if duplicate / near-duplicate evidence exists.
        integrity_score: optional 0–1 source-integrity score from EXIF module.
        fingerprint_kind: "exact" | "near" | None — softens near-dup penalty.

    Returns:
        trust_score, risk_level (Low|Medium|High), legacy_risk_level,
        breakdown, rule_trace
    """
    exif_flags = list(exif_flags or [])
    rules_fired: List[str] = []

    # --- Forgery factor (inverted) ---
    forgery = _clamp(forgery_score)
    forgery_factor = 1.0 - forgery
    if forgery >= FORGERY_HIGH:
        rules_fired.append("forgery_high_probability")
    elif forgery >= FORGERY_MODERATE:
        rules_fired.append("forgery_moderate_probability")
    else:
        rules_fired.append("forgery_low_probability")

    # --- EXIF / source-integrity factor ---
    exif_factor, exif_rule = _exif_factor(exif_flags, integrity_score)
    rules_fired.append(exif_rule)

    # --- Fingerprint / dedup factor ---
    kind = (fingerprint_kind or "").lower() if fingerprint_match else ""
    if not fingerprint_match:
        fingerprint_factor = 1.0
        rules_fired.append("fingerprint_no_prior_match")
    elif kind == "exact":
        fingerprint_factor = 0.45
        rules_fired.append("fingerprint_exact_duplicate")
    elif kind == "near":
        fingerprint_factor = 0.60
        rules_fired.append("fingerprint_near_duplicate")
    else:
        fingerprint_factor = 0.50
        rules_fired.append("fingerprint_duplicate_unspecified")

    # --- Weighted composite ---
    weighted = (
        forgery_factor * W_FORGERY
        + exif_factor * W_EXIF
        + fingerprint_factor * W_FINGERPRINT
    )

    # --- Evidence cap: clean metadata is easy to fake, so it must not cancel
    # out AI evidence of manipulation. Strong evidence always means High risk;
    # moderate evidence never means Low risk.
    trust = weighted
    if forgery >= FORGERY_HIGH:
        trust = min(weighted, 1.0 - forgery)
    elif forgery >= FORGERY_MODERATE:
        trust = min(weighted, max(THRESH_MEDIUM, 1.0 - forgery))
    if trust < weighted:
        rules_fired.append(
            "cap_strong_forgery_evidence"
            if forgery >= FORGERY_HIGH
            else "cap_moderate_forgery_evidence"
        )
    trust_score = round(_clamp(trust), 4)

    risk_level = _band_from_trust(trust_score)
    legacy_risk_level = LEGACY_ALIAS[risk_level]
    rules_fired.append(f"classify_{risk_level.lower()}_risk_band")

    weights = {"forgery": W_FORGERY, "exif": W_EXIF, "fingerprint": W_FINGERPRINT}
    rule_trace: dict[str, Any] = {
        "module": "6.8 Decision Intelligence Engine",
        "weights": weights,
        "thresholds": {
            "low_min_trust": THRESH_LOW,
            "medium_min_trust": THRESH_MEDIUM,
            "forgery_high": FORGERY_HIGH,
            "forgery_moderate": FORGERY_MODERATE,
        },
        "inputs": {
            "forgery_score": round(forgery, 4),
            "exif_flags": exif_flags,
            "integrity_score": integrity_score,
            "fingerprint_match": bool(fingerprint_match),
            "fingerprint_kind": fingerprint_kind,
        },
        "weighted_score": round(_clamp(weighted), 4),
        "rules_fired": rules_fired,
        "decision": {
            "trust_score": trust_score,
            "risk_level": risk_level,
            "legacy_risk_level": legacy_risk_level,
            "recommended_case_status": (
                "Verified" if risk_level == BAND_LOW else "Flagged"
            ),
        },
    }

    return {
        "trust_score": trust_score,
        "risk_level": risk_level,
        "legacy_risk_level": legacy_risk_level,
        "breakdown": {
            "forgery_factor": round(forgery_factor, 4),
            "exif_factor": round(exif_factor, 4),
            "fingerprint_factor": round(fingerprint_factor, 4),
            "weights": weights,
        },
        "rule_trace": rule_trace,
    }


def calculate_rolling_trust(frame_scores: List[float]) -> dict:
    """
    Trust for a live session from its latest frames' forgery scores, oldest
    first. Each frame counts twice as much as the one before it. Too few frames
    gives no verdict rather than a trusting one.
    """
    recent = [_clamp(s) for s in frame_scores[-ROLLING_WINDOW:]]
    if len(recent) < ROLLING_MIN_FRAMES:
        return {
            "trust_score": None,
            "risk_level": BAND_INSUFFICIENT,
            "legacy_risk_level": None,
            "frames_used": len(recent),
        }

    weights = [2 ** i for i in range(len(recent))]
    forgery = sum(s * w for s, w in zip(recent, weights)) / sum(weights)
    trust_score = round(1.0 - forgery, 4)
    risk_level = _band_from_trust(trust_score)
    return {
        "trust_score": trust_score,
        "risk_level": risk_level,
        "legacy_risk_level": LEGACY_ALIAS[risk_level],
        "frames_used": len(recent),
    }

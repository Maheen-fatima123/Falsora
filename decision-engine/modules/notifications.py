"""
Notification templates (module 6.12) — pure formatting, zero DB access.
core-api calls these to generate message text, then persists the
Notification record itself via Prisma.

Every message is written for the person who receives it. core-api keeps a
matching offline copy in src/utils/notificationEvents.ts; change both together.
"""
from __future__ import annotations

from typing import Callable

# (case label, actor, extra) -> message
_Template = Callable[[str, str, str], str]


def _detail(extra: str) -> str:
    return f" ({extra})" if extra else ""


TEMPLATES: dict[str, _Template] = {
    # --- Uploader ---
    "CASE_SUBMITTED": lambda c, a, x: f"Your case {c} was submitted and analysis has started.",
    "ANALYSIS_COMPLETE": lambda c, a, x: f"Analysis of {c} is complete{_detail(x)}.",
    "ANALYSIS_FAILED": lambda c, a, x: f"Analysis of {c} failed and the case was queued for manual review{_detail(x)}.",
    "CASE_FLAGGED": lambda c, a, x: f"Your case {c} was flagged and needs human review{_detail(x)}.",
    "CASE_VERIFIED": lambda c, a, x: f"Your case {c} was reviewed by {a} and verified{_detail(x)}.",
    "REVIEW_FLAGGED": lambda c, a, x: f"Your case {c} was reviewed by {a} and marked as flagged{_detail(x)}.",
    "CASE_REOPENED": lambda c, a, x: f"Case {c} was reopened by {a}{_detail(x)}.",
    "CASE_ARCHIVED": lambda c, a, x: f"Case {c} was archived by {a}.",
    "CASE_DELETED": lambda c, a, x: f"Case {c} was permanently deleted by {a}.",
    # --- Reviewer ---
    "CASE_ASSIGNED": lambda c, a, x: f"Case {c} was assigned to you for review by {a}.",
    "CASE_REASSIGNED": lambda c, a, x: f"Case {c} was reassigned to another reviewer by {a}.",
    # --- Administrator ---
    "HIGH_RISK_CASE": lambda c, a, x: f"High-risk case detected: {c}{_detail(x)}.",
    "PIPELINE_FAILED": lambda c, a, x: f"Verification pipeline failed for {c}{_detail(x)}.",
    # --- Live sessions (6.13 - 6.16) ---
    "LIVE_HIGH_RISK": lambda c, a, x: f"HIGH-RISK ALERT: live session {c} may be manipulated{_detail(x)}. Review it now.",
    "STREAM_QUALITY_POOR": lambda c, a, x: f"Poor stream quality in live session {c}{_detail(x)}. Scores may be less reliable.",
}


def _make_formatter(event: str, template: _Template) -> Callable[[str, str, str, str], dict]:
    def format_event(case_id: str, case_title: str, actor: str = "System", extra: str = "") -> dict:
        label = f"'{case_title}' (#{case_id[:8]})"
        return {"type": event, "message": template(label, actor, extra)}

    return format_event


FORMATTERS = {event: _make_formatter(event, t) for event, t in TEMPLATES.items()}

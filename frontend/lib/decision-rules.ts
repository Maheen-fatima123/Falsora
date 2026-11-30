/** Plain-language text for the rules in a 6.8 decision trace. */
const RULE_TEXT: Record<string, string> = {
  forgery_high_probability: "AI found strong signs of manipulation",
  forgery_moderate_probability: "AI found some signs of manipulation",
  forgery_low_probability: "AI found few signs of manipulation",
  exif_editing_software_detected: "Metadata names an editing program",
  exif_timestamp_inconsistent: "Metadata dates don't agree",
  exif_missing_inconclusive: "No metadata, which proves nothing either way",
  exif_integrity_score_used: "The metadata integrity score was used",
  exif_minor_unknown_flags: "Metadata has a minor unusual finding",
  exif_clean_no_flags: "No metadata problems",
  fingerprint_no_prior_match: "Not seen before in the system",
  fingerprint_exact_duplicate: "Exact copy of earlier evidence",
  fingerprint_near_duplicate: "Looks like earlier evidence",
  fingerprint_duplicate_unspecified: "Matches earlier evidence",
  cap_strong_forgery_evidence: "Strong AI evidence limited the trust score",
  cap_moderate_forgery_evidence: "AI evidence limited the trust score",
  override_prior_evidence_review: "Sent to review because it matches earlier evidence",
  override_ai_unavailable: "Sent to review because the AI gave no result",
  classify_low_risk_band: "Trust score is in the low-risk range",
  classify_medium_risk_band: "Trust score is in the medium-risk range",
  classify_high_risk_band: "Trust score is in the high-risk range",
};

export function ruleText(rule: string): string {
  return RULE_TEXT[rule] ?? rule.replace(/_/g, " ");
}

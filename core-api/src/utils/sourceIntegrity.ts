/**
 * Source Integrity Score computation based on EXIF fields.
 *
 * §6.5 note: social platforms often strip EXIF — treat absence as
 * "Inconclusive", not "Suspicious". Only flag editing software as tampered.
 */
export function analyzeSourceIntegrity(exifData: any) {
  if (!exifData || Object.keys(exifData).length === 0) {
    return {
      integrityScore: 0.50,
      deviceFingerprint: "Unknown — Metadata Not Present",
      softwareFlag: "No EXIF metadata found (inconclusive — common on web/social images)",
      isTampered: false, // absence of EXIF is inconclusive, not evidence of tampering
    };
  }

  const software = (exifData.Software || "").toString().toLowerCase();
  const model = exifData.Model || exifData.Make || "Standard Digital Camera";
  let score = 0.95;
  let softwareFlag = "Original Camera Capture";
  let isTampered = false;

  const editingTools = ["photoshop", "gimp", "canva", "adobe", "lightroom", "paint.net", "snapseed", "facetune"];
  for (const tool of editingTools) {
    if (software.includes(tool)) {
      score = 0.35;
      softwareFlag = `Post-processing Software Detected (${exifData.Software})`;
      isTampered = true;
      break;
    }
  }

  return {
    integrityScore: score,
    deviceFingerprint: model,
    softwareFlag,
    isTampered,
  };
}

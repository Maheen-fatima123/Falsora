import { prisma } from "../db";
import crypto from "node:crypto";

/**
 * Hash of one audit entry. Covers the previous hash, case, user, action and time;
 * metadata is not included.
 */
export function computeAuditHash(entry: {
  previousHash: string | null;
  caseId: string;
  userId: string;
  action: string;
  timestamp: Date;
}): string {
  return crypto
    .createHash("sha256")
    .update(
      `${entry.previousHash ?? ""}${entry.caseId}${entry.userId}${entry.action}${entry.timestamp.toISOString()}`
    )
    .digest("hex");
}

export async function appendAuditLog({
  caseId,
  userId,
  action,
  metadataJson,
}: {
  caseId: string;
  userId: string;
  action: string;
  metadataJson?: any;
}) {
  try {
    // 1. Fetch the most recent audit log to get its hash
    const lastLog = await prisma.auditLog.findFirst({
      orderBy: { timestamp: "desc" },
      select: { hash: true },
    });

    const previousHash = lastLog?.hash || "0000000000000000000000000000000000000000000000000000000000000000"; // Genesis hash
    const timestamp = new Date();

    // 2. Compute the new hash for tamper-evidence
    const newHash = computeAuditHash({ previousHash, caseId, userId, action, timestamp });

    // 3. Insert the new log entry
    const logEntry = await prisma.auditLog.create({
      data: {
        caseId,
        userId,
        action,
        metadataJson: metadataJson || {},
        previousHash,
        hash: newHash,
        timestamp,
      },
    });

    return logEntry;
  } catch (error) {
    console.error("Failed to append audit log:", error);
    // Depending on strictness, we might want to throw here, but for now we just log it
    // so we don't break the main flow if audit logging fails.
    return null;
  }
}

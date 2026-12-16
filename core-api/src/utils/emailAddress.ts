import { promises as dns } from "node:dns";

const RESERVED_TLDS = new Set(["invalid", "test", "example", "localhost", "local"]);

export type EmailCheck =
  | { ok: true }
  | { ok: false; status: number; error: string };

function domainOf(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return null;
  return email.slice(at + 1).toLowerCase();
}

function reservedDomain(domain: string): boolean {
  const labels = domain.split(".");
  const tld = labels[labels.length - 1] || "";
  if (RESERVED_TLDS.has(tld)) return true;
  return domain === "example.com" || domain.endsWith(".example.com");
}

async function hasAddressRecord(domain: string): Promise<boolean> {
  try {
    const v4 = await dns.resolve4(domain);
    if (v4.length > 0) return true;
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code !== "ENODATA" && code !== "ENOTFOUND") throw err;
  }
  try {
    const v6 = await dns.resolve6(domain);
    return v6.length > 0;
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === "ENODATA" || code === "ENOTFOUND") return false;
    throw err;
  }
}

/**
 * Reject addresses whose domain cannot receive mail.
 * A mailbox can still be wrong; this stops domains that do not exist.
 */
export async function checkEmailCanReceiveMail(email: string): Promise<EmailCheck> {
  const domain = domainOf(email);
  if (!domain || domain.includes("..") || domain.startsWith(".") || domain.endsWith(".")) {
    return { ok: false, status: 400, error: "Enter a valid email address" };
  }
  if (reservedDomain(domain)) {
    return {
      ok: false,
      status: 400,
      error: "This email address does not exist. Use an email account that can receive mail.",
    };
  }

  try {
    const mx = await dns.resolveMx(domain);
    if (mx.some((record) => record.exchange)) return { ok: true };
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === "ETIMEOUT" || code === "EAI_AGAIN") {
      return {
        ok: false,
        status: 503,
        error: "Could not verify this email address. Check your connection and try again.",
      };
    }
    if (code !== "ENODATA") {
      return {
        ok: false,
        status: 400,
        error: "This email address does not exist. Use an email account that can receive mail.",
      };
    }
  }

  try {
    if (await hasAddressRecord(domain)) return { ok: true };
  } catch (err: unknown) {
    const code = (err as { code?: string }).code;
    if (code === "ETIMEOUT" || code === "EAI_AGAIN") {
      return {
        ok: false,
        status: 503,
        error: "Could not verify this email address. Check your connection and try again.",
      };
    }
  }

  return {
    ok: false,
    status: 400,
    error: "This email address does not exist. Use an email account that can receive mail.",
  };
}

export function registrationError(error: unknown): { status: number; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (/can't reach database|P1001|ECONNREFUSED|ETIMEDOUT|Connection terminated|timeout expired/i.test(message)) {
    return {
      status: 503,
      error: "The account could not be saved because the database is unreachable. Try again in a moment.",
    };
  }
  if (/Unique constraint|P2002/i.test(message)) {
    return { status: 400, error: "An account with this email already exists" };
  }
  return { status: 500, error: "Failed to create user account. Try again." };
}

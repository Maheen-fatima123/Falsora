import { promises as dns } from "node:dns";

/**
 * Email address checks used at sign-up.
 *
 * 1. Shape: a sensible local part, a real-looking domain and TLD.
 * 2. Gmail rules: Gmail addresses follow Google's own username rules.
 * 3. Disposable inboxes are refused.
 * 4. The domain must publish mail (MX) records, so it can actually receive mail.
 */

export type EmailCheck =
  | { ok: true; email: string }
  | { ok: false; reason: "format" | "gmail" | "disposable" | "domain" | "dns_unavailable" | "not_allowed"; message: string };

/** Lower-case and trim. Every lookup and every stored address uses this form. */
export function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

const LOCAL = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^[a-z]{2,24}$/;

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

/** Common throw-away inbox providers. */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com",
  "10minutemail.com", "10minutemail.net", "tempmail.com", "temp-mail.org", "tempmail.net",
  "yopmail.com", "yopmail.net", "trashmail.com", "getnada.com", "dispostable.com",
  "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com", "mohmal.com",
  "emailondeck.com", "tempr.email", "mailnesia.com", "spamgourmet.com", "moakt.com",
]);

function fail(reason: Exclude<EmailCheck, { ok: true }>["reason"], message: string): EmailCheck {
  return { ok: false, reason, message };
}

/** Format-only checks (no network). */
export function checkEmailFormat(raw: unknown): EmailCheck {
  const email = normalizeEmail(raw);
  if (!email || email.length > 254 || email.split("@").length !== 2) {
    return fail("format", "Enter a valid email address, like name@gmail.com.");
  }
  const [local, domain] = email.split("@") as [string, string];
  if (!LOCAL.test(local) || local.includes("..")) {
    return fail("format", "The part before @ is not a valid email name.");
  }
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l)) || !TLD.test(labels[labels.length - 1]!)) {
    return fail("format", "The email domain (after @) is not valid.");
  }

  if (GMAIL_DOMAINS.has(domain)) {
    // Google usernames: 6-30 letters, numbers and dots; no leading, trailing or double dots.
    const bare = local.split("+")[0]!;
    const letters = bare.replace(/\./g, "");
    if (
      !/^[a-z0-9.]+$/.test(bare) ||
      bare.startsWith(".") ||
      bare.endsWith(".") ||
      letters.length < 6 ||
      letters.length > 30
    ) {
      return fail("gmail", "This is not a valid Gmail address. Gmail names use 6-30 letters, numbers and dots.");
    }
  }

  if (DISPOSABLE.has(domain)) {
    return fail("disposable", "Temporary or disposable email addresses can't be used. Use your real email.");
  }

  const allowed = (process.env.ALLOWED_EMAIL_DOMAINS || "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(domain)) {
    return fail("not_allowed", `Only these email domains can register: ${allowed.join(", ")}.`);
  }

  return { ok: true, email };
}

const DNS_TIMEOUT_MS = 5_000;
const CACHE_MS = 60 * 60 * 1000;
const domainCache = new Map<string, { ok: boolean; at: number }>();

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), DNS_TIMEOUT_MS)),
  ]);
}

/** true: the domain accepts mail. false: it can't. null: DNS could not be reached. */
async function domainReceivesMail(domain: string): Promise<boolean | null> {
  if (GMAIL_DOMAINS.has(domain)) return true;
  const cached = domainCache.get(domain);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.ok;
  try {
    const records = await withTimeout(dns.resolveMx(domain));
    // A "null MX" (exchange ".") means the domain explicitly accepts no mail.
    const ok = records.some((r) => r.exchange && r.exchange !== ".");
    domainCache.set(domain, { ok, at: Date.now() });
    return ok;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ENOTFOUND" || code === "ENODATA" || code === "ESERVFAIL" || code === "NXDOMAIN") {
      domainCache.set(domain, { ok: false, at: Date.now() });
      return false;
    }
    return null;
  }
}

/** Format checks plus a live check that the domain can receive mail. */
export async function checkEmail(raw: unknown): Promise<EmailCheck> {
  const shape = checkEmailFormat(raw);
  if (!shape.ok) return shape;
  const domain = shape.email.split("@")[1]!;
  const receives = await domainReceivesMail(domain);
  if (receives === false) {
    return fail("domain", `"${domain}" can't receive email. Check the address for typos.`);
  }
  if (receives === null) {
    return fail("dns_unavailable", "We couldn't check this email's domain right now. Check your internet and try again.");
  }
  return shape;
}

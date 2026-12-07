import nodemailer, { type Transporter } from "nodemailer";

/**
 * Email delivery for notifications (module 6.12). Stays off until SMTP_HOST
 * is set, so the app runs normally without a mail account.
 */

let transporter: Transporter | null = null;

export function isEmailConfigured(): boolean {
  return !!process.env.SMTP_HOST;
}

function getTransporter(): Transporter {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!,
      port,
      secure: port === 465,
      ...(process.env.SMTP_USER
        ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } }
        : {}),
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
  }
  return transporter;
}

/** Best effort: a mail failure is logged and never breaks the workflow. */
export async function sendNotificationEmail(opts: {
  to: string;
  type: string;
  severity: string;
  message: string;
  caseId: string | null;
}): Promise<void> {
  if (!isEmailConfigured()) return;
  const appUrl = (process.env.FRONTEND_URL || "http://localhost:3000").replace(/\/$/, "");
  const link = opts.caseId
    ? `${appUrl}/dashboard/cases/${opts.caseId}`
    : `${appUrl}/dashboard/alerts`;
  try {
    await getTransporter().sendMail({
      from: process.env.SMTP_FROM || "Falsora <no-reply@falsora.local>",
      to: opts.to,
      subject: `[Falsora] ${opts.severity.toUpperCase()}: ${opts.type.replace(/_/g, " ").toLowerCase()}`,
      text: `${opts.message}\n\nOpen in Falsora: ${link}\n\nYou can change email alerts on the Alerts page.`,
    });
  } catch (err) {
    console.warn("[6.12] Notification email failed:", err instanceof Error ? err.message : err);
  }
}

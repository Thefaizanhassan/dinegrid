import type { EmailOutcome } from '@dinegrid/shared';
import { log } from './log';

/**
 * Transactional email through Cloudflare Email Service (D-227).
 *
 * The Worker sends with the `EMAIL` (`send_email`) binding, configured for staging and
 * production in wrangler.jsonc once the sending domain is onboarded. Where there is no
 * binding (local development and tests, unless a test passes a fake), nothing is sent and
 * the caller is told `not_configured`. Sending never throws into the request: a refusal is
 * logged and reported as `failed`. Logs name the kind of email and the recipient's domain,
 * never the address or the link.
 */

export const DEFAULT_EMAIL_FROM = 'DineGrid <no-reply@dinegrid.in>';

export type EmailKind = 'verify_email' | 'password_reset' | 'staff_invitation';

export type OutgoingEmail = {
  kind: EmailKind;
  to: string;
  subject: string;
  html: string;
  text: string;
};

type EmailEnv = { EMAIL?: SendEmail; EMAIL_FROM?: string };

/** "DineGrid <no-reply@dinegrid.in>" → { name, email }; a bare address is used as it is. */
export function parseSender(from: string): string | { name: string; email: string } {
  const match = /^\s*(.+?)\s*<\s*([^<>\s]+@[^<>\s]+)\s*>\s*$/.exec(from);
  return match?.[1] && match[2] ? { name: match[1], email: match[2] } : from.trim();
}

export async function sendEmail(env: EmailEnv, email: OutgoingEmail): Promise<EmailOutcome> {
  const domain = email.to.split('@')[1] ?? 'unknown';
  if (!env.EMAIL) {
    log('info', 'email_not_configured', { kind: email.kind, domain });
    return 'not_configured';
  }
  try {
    await env.EMAIL.send({
      from: parseSender(env.EMAIL_FROM?.trim() || DEFAULT_EMAIL_FROM),
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
    log('info', 'email_sent', { kind: email.kind, domain });
    return 'sent';
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    log('error', 'email_failed', {
      kind: email.kind,
      domain,
      code: typeof code === 'string' ? code : null,
      error: error instanceof Error ? error.message : String(error),
    });
    return 'failed';
  }
}

// ---------------------------------------------------------------- templates

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

type Layout = {
  heading: string;
  greeting: string;
  paragraphs: string[];
  /** The small label above the button, e.g. "Email verification". */
  label: string;
  button: string;
  url: string;
  /** Small print under the button, e.g. "Secure, one-time verification link". */
  note: string;
  /** Small print at the end, one entry per line. */
  footer: string[];
};

/** One simple, accessible layout for every email: inline styles only (mail clients). */
function render(l: Layout): { html: string; text: string } {
  const e = escapeHtml;
  const p = (t: string) =>
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#3d3a36">${e(t)}</p>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(l.heading)}</title></head>
<body style="margin:0;padding:0;background:#f6f3ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;border:1px solid #e7e1d8">
<tr><td style="padding:28px 32px 8px;font-size:20px;font-weight:700;color:#b4471f;letter-spacing:-0.01em">DineGrid</td></tr>
<tr><td style="padding:8px 32px 0">
<h1 style="margin:0 0 18px;font-size:22px;line-height:1.3;color:#1f1d1a">${e(l.heading)}</h1>
${p(l.greeting)}
${l.paragraphs.map(p).join('\n')}
<p style="margin:24px 0 8px;font-size:12px;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:#7a746c">${e(l.label)}</p>
<a href="${e(l.url)}" style="display:inline-block;background:#b4471f;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px">${e(l.button)}</a>
<p style="margin:10px 0 24px;font-size:13px;color:#7a746c">${e(l.note)}</p>
<p style="margin:0 0 24px;font-size:12px;line-height:1.5;color:#7a746c;word-break:break-all">If the button does not work, copy this address into your browser:<br><a href="${e(l.url)}" style="color:#b4471f">${e(l.url)}</a></p>
</td></tr>
<tr><td style="padding:16px 32px 24px;border-top:1px solid #efe9e0;font-size:12px;color:#9a938a;line-height:1.6">${l.footer.map(e).join('<br>')}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [
    l.heading,
    '',
    l.greeting,
    '',
    ...l.paragraphs.flatMap((t) => [t, '']),
    `${l.label}: ${l.button}`,
    l.url,
    l.note,
    '',
    ...l.footer,
  ].join('\n');
  return { html, text };
}

const FOOTER = 'DineGrid · Restaurant management made simple';

/** The verification email, word for word as the owner asked (D-227). */
export function verificationEmail(name: string, url: string) {
  return {
    subject: 'Verify your email address',
    ...render({
      heading: 'Verify your email address',
      greeting: `Hi ${name},`,
      paragraphs: [
        'Welcome to DineGrid! Please verify your email address to complete your account registration.',
      ],
      label: 'Email verification',
      button: 'Verify your email',
      url,
      note: 'Secure, one-time verification link',
      footer: [
        "This verification link expires in 30 minutes. If you didn't create this account, you can ignore this email.",
        FOOTER,
      ],
    }),
  };
}

export function passwordResetEmail(name: string, url: string, minutes: number) {
  const expiry = minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`;
  return {
    subject: 'Reset your DineGrid password',
    ...render({
      heading: 'Reset your password',
      greeting: `Hi ${name},`,
      paragraphs: [
        'Someone asked to reset the password of your DineGrid account. If it was you, choose a new password with the link below.',
      ],
      label: 'Password reset',
      button: 'Choose a new password',
      url,
      note: 'Secure, one-time link',
      footer: [
        `This link expires in ${expiry}. If you didn't ask for it, you can ignore this email: your password stays as it is.`,
        FOOTER,
      ],
    }),
  };
}

export function invitationEmail(input: {
  name: string;
  restaurantName: string;
  roleLabel: string;
  url: string;
  days: number;
}) {
  return {
    subject: `You're invited to join ${input.restaurantName} on DineGrid`,
    ...render({
      heading: `Join ${input.restaurantName} on DineGrid`,
      greeting: `Hi ${input.name},`,
      paragraphs: [
        `You've been invited to join ${input.restaurantName} on DineGrid as ${/^[aeiou]/i.test(input.roleLabel) ? 'an' : 'a'} ${input.roleLabel}.`,
      ],
      label: 'Staff invitation',
      button: 'Accept your invitation',
      url: input.url,
      note: 'Welcome to the team!',
      footer: [
        `This invitation expires in ${input.days} days. If you weren't expecting it, you can ignore this email.`,
        FOOTER,
      ],
    }),
  };
}

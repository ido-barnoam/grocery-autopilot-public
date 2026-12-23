/** Sends one email through Resend (DESIGN.md 4.5). One attempt, no retries. */

export type Mail = { subject: string; text: string; html: string };

export const FROM = 'Grocery Autopilot <onboarding@resend.dev>';

export async function sendMail(mail: Mail): Promise<void> {
  const key = process.env['RESEND_API_KEY'];
  const to = process.env['MAIL_TO'];
  if (!key || !to) throw new Error('RESEND_API_KEY and MAIL_TO must be set in secrets.env.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject: mail.subject, text: mail.text, html: mail.html }),
  });
  if (!response.ok) {
    throw new Error(`Resend answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
  }
}

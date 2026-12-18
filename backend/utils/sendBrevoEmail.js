const BREVO_EMAIL_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

const sendBrevoEmail = async ({ to, subject, text, html, replyTo, attachments, senderName = 'PaisaFlow' }) => {
  const { BREVO_API_KEY, EMAIL_FROM } = process.env;
  if (!BREVO_API_KEY || !EMAIL_FROM) {
    throw new Error('Brevo email is not configured. Set BREVO_API_KEY and a verified EMAIL_FROM address.');
  }

  const payload = {
    sender: { name: senderName, email: EMAIL_FROM },
    to: (Array.isArray(to) ? to : [to]).map((email) => ({ email })),
    subject,
    ...(text ? { textContent: text } : {}),
    ...(html ? { htmlContent: html } : {}),
    ...(replyTo ? { replyTo: { email: replyTo } } : {}),
    ...(attachments?.length
      ? {
          attachment: attachments.map(({ filename, content }) => ({
            name: filename,
            content: content.toString('base64'),
          })),
        }
      : {}),
  };

  const response = await fetch(BREVO_EMAIL_ENDPOINT, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': BREVO_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    const details = (await response.text()).slice(0, 500);
    const message = response.status === 401
      ? 'Brevo rejected the email request (401). Check that BREVO_API_KEY is active and the backend server outbound IP is allowed in Brevo. A new key alone will not bypass an IP restriction.'
      : `Brevo rejected the email request (${response.status}). Verify the API key and that EMAIL_FROM is an approved sender.`;
    const error = new Error(message);
    error.status = 502;
    error.expose = true;
    error.code = 'BREVO_EMAIL_REJECTED';
    error.providerStatus = response.status;
    error.providerResponse = details;
    throw error;
  }
};

module.exports = sendBrevoEmail;

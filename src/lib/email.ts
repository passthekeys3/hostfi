// Postmark email sending utility

interface EmailOptions {
  to: string;
  subject: string;
  html: string;
  from?: string;
  tag?: string;
  headers?: { Name: string; Value: string }[];
  /** Text attachments, e.g. a CSV. Content is sent base64-encoded. */
  attachments?: { name: string; content: string; contentType: string }[];
}

export async function sendEmail(options: EmailOptions): Promise<boolean> {
  const serverToken = process.env.POSTMARK_SERVER_TOKEN;

  if (!serverToken) {
    console.warn('[Email] No POSTMARK_SERVER_TOKEN — skipping email send');
    return false;
  }

  try {
    const response = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'X-Postmark-Server-Token': serverToken,
      },
      body: JSON.stringify({
        From: options.from ?? 'HostFi <hello@hostfi.ai>',
        To: options.to,
        Subject: options.subject,
        HtmlBody: options.html,
        Tag: options.tag,
        MessageStream: 'outbound',
        ...(options.headers?.length ? { Headers: options.headers } : {}),
        ...(options.attachments?.length
          ? {
              Attachments: options.attachments.map(a => ({
                Name: a.name,
                Content: Buffer.from(a.content, 'utf8').toString('base64'),
                ContentType: a.contentType,
              })),
            }
          : {}),
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error('[Email] Postmark error:', response.status, err);
      return false;
    }

    return true;
  } catch (err) {
    console.error('[Email] Send failed:', err);
    return false;
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearSmtpTransportPoolForTests,
  escapeEmailHtml,
  hashOtpCode,
  isValidEmailAddress,
  maskEmailAddress,
  sendDeveloperReportEmail,
  sendEmailMessage,
  sendPasswordResetEmail,
  sendVerificationEmail,
  verifyHashedOtpCode
} from './emailDispatcher';

test('escapeEmailHtml neutralizes XSS payloads cleanly', () => {
  const dirty = `<script>alert("xss")</script> & 'quoted'`;
  const clean = escapeEmailHtml(dirty);
  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean, '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;');
});

test('isValidEmailAddress rejects malformed emails and CRLF header injection', () => {
  assert.equal(isValidEmailAddress('faculty@school.edu'), true);
  assert.equal(isValidEmailAddress('not-an-email'), false);
  assert.equal(isValidEmailAddress('user@school.edu\r\nBcc: attacker@evil.com'), false);
  assert.equal(isValidEmailAddress('user@school.edu\0'), false);
});

test('maskEmailAddress obscures local part while preserving domain', () => {
  assert.equal(maskEmailAddress('oyalowoprox@gmail.com'), 'oy*****@gmail.com');
  assert.equal(maskEmailAddress('ab@school.edu'), 'a***@school.edu');
});

test('hashOtpCode and verifyHashedOtpCode validate exact 6-digit OTPs securely', () => {
  const secret = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
  const hash = hashOtpCode(secret, 'PWD_RESET', 'Teacher@School.edu', '482910');
  assert.equal(verifyHashedOtpCode(secret, 'PWD_RESET', 'teacher@school.edu', '482910', hash), true);
  assert.equal(verifyHashedOtpCode(secret, 'PWD_RESET', 'teacher@school.edu', '482911', hash), false);
  assert.equal(verifyHashedOtpCode(secret, 'OTHER_SCOPE', 'teacher@school.edu', '482910', hash), false);
});

test('sendEmailMessage blocks CRLF injection in subject and fromName', async () => {
  const res1 = await sendEmailMessage({
    to: 'teacher@school.edu',
    subject: 'Hello\r\nBcc: evil@evil.com',
    html: '<p>Hi</p>',
    text: 'Hi'
  });
  assert.equal(res1.success, false);
  assert.match(res1.error || '', /header/i);

  const res2 = await sendEmailMessage({
    to: 'teacher@school.edu',
    subject: 'Valid Subject',
    fromName: 'Pentric\nEvil',
    html: '<p>Hi</p>',
    text: 'Hi'
  });
  assert.equal(res2.success, false);
});

test('sendEmailMessage retries transient 429 and falls back cleanly across transports', async () => {
  const prevEnv = { ...process.env };
  try {
    process.env.RESEND_API_KEY = 're_test';
    process.env.RESEND_FROM = 'noreply@verifiedschool.edu';
    process.env.BREVO_API_KEY = 'br_test';
    process.env.BREVO_FROM = 'school@gmail.com';
    delete process.env.EMAIL_WEBHOOK_URL;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    let resendCalls = 0;
    let brevoCalls = 0;

    const mockFetch: typeof fetch = (async (url: any) => {
      const target = String(url);
      if (target.includes('resend.com')) {
        resendCalls++;
        if (resendCalls === 1) {
          return new Response(JSON.stringify({ message: 'Rate limit exceeded' }), { status: 429 });
        }
        return new Response(JSON.stringify({ message: 'Resend down' }), { status: 500 });
      }
      if (target.includes('brevo.com')) {
        brevoCalls++;
        if (brevoCalls === 1) {
          return new Response(JSON.stringify({ message: 'Temporary gateway spike' }), { status: 503 });
        }
        return new Response(JSON.stringify({ messageId: 'brevo_ok' }), { status: 201 });
      }
      throw new Error(`Unexpected URL ${target}`);
    }) as any;

    const result = await sendEmailMessage(
      {
        to: 'teacher@school.edu',
        subject: 'Failover Check',
        html: '<p>Test</p>',
        text: 'Test'
      },
      { fetchImpl: mockFetch, retryDelayMs: 1 }
    );

    assert.equal(result.success, true);
    assert.equal(result.transport, 'brevo');
    assert.equal(resendCalls, 2);
    assert.equal(brevoCalls, 2);
  } finally {
    process.env = prevEnv;
    clearSmtpTransportPoolForTests();
  }
});

test('sendPasswordResetEmail escapes HTML in recipientName and embeds 6-digit code', async () => {
  const prevEnv = { ...process.env };
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.EMAIL_WEBHOOK_URL;
    process.env.SMTP_USER = 'sender@school.edu';
    process.env.SMTP_PASS = 'app-pass';

    let capturedPayload: any = null;
    const res = await sendPasswordResetEmail(
      'teacher@school.edu',
      '739204',
      '<img src=x onerror=alert(1)>',
      'ADMIN',
      {
        smtpTransporterOverride: {
          sendMail: async (mail) => {
            capturedPayload = mail;
            return { accepted: ['teacher@school.edu'], rejected: [], messageId: 'm1', response: '250 OK' };
          }
        }
      }
    );

    assert.equal(res.success, true);
    assert.equal(res.transport, 'smtp');
    assert.ok(capturedPayload);
    assert.equal(capturedPayload.subject, 'Pentric Password Reset Code: 739204');
    assert.equal(capturedPayload.html.includes('<img src=x onerror=alert(1)>'), false);
    assert.equal(capturedPayload.html.includes('&lt;img src=x onerror=alert(1)&gt;'), true);
    assert.equal(capturedPayload.text.includes('739204'), true);
  } finally {
    process.env = prevEnv;
    clearSmtpTransportPoolForTests();
  }
});

test('sendVerificationEmail works cleanly through webhook relay', async () => {
  const prevEnv = { ...process.env };
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.EMAIL_WEBHOOK_URL = 'https://relay.local/send';

    let bodyParsed: any = null;
    const mockFetch: typeof fetch = (async (_url: any, init: any) => {
      bodyParsed = JSON.parse(init.body);
      return new Response(JSON.stringify({ success: true, sender: 'relay@school.edu' }), { status: 200 });
    }) as any;

    const res = await sendVerificationEmail('staff@school.edu', '123456', 'Ada Lovelace', {
      fetchImpl: mockFetch,
      retryDelayMs: 1
    });

    assert.equal(res.success, true);
    assert.equal(res.transport, 'webhook');
    assert.equal(res.sender, 'relay@school.edu');
    assert.equal(bodyParsed.to, 'staff@school.edu');
    assert.ok(bodyParsed.html.includes('Ada Lovelace'));
  } finally {
    process.env = prevEnv;
  }
});

test('sendDeveloperReportEmail formats left-aligned structured sections and escapes HTML', async () => {
  const prevEnv = { ...process.env };
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.EMAIL_WEBHOOK_URL = 'https://relay.local/send';

    let bodyParsed: any = null;
    const mockFetch: typeof fetch = (async (_url: any, init: any) => {
      bodyParsed = JSON.parse(init.body);
      return new Response(JSON.stringify({ success: true, sender: 'relay@school.edu' }), { status: 200 });
    }) as any;

    const res = await sendDeveloperReportEmail(
      {
        toEmail: 'oyalowoprox@gmail.com',
        title: 'Stress Report <script>bad</script>',
        subtitle: 'Organized summary',
        kpis: [{ label: 'Total', value: '3689/3689' }],
        sections: [
          {
            heading: 'Subsystems',
            rows: [{ label: 'Manual Builder', value: '1702 checks OK', status: 'PASS' }]
          }
        ],
        notes: ['Press Shift + Alt + Delete to open Developer Console']
      },
      { fetchImpl: mockFetch, retryDelayMs: 1 }
    );

    assert.equal(res.success, true);
    assert.equal(bodyParsed.to, 'oyalowoprox@gmail.com');
    assert.equal(bodyParsed.html.includes('<script>bad</script>'), false);
    assert.equal(bodyParsed.html.includes('text-align: left;'), true);
    assert.equal(bodyParsed.html.includes('Manual Builder'), true);
    assert.equal(bodyParsed.html.includes('3689/3689'), true);
  } finally {
    process.env = prevEnv;
  }
});

test('sendEmailMessage surfaces Brevo error alongside Resend sandbox restriction instead of masking it', async () => {
  const prevEnv = { ...process.env };
  try {
    process.env.RESEND_API_KEY = 're_sandbox_only';
    delete process.env.RESEND_FROM;
    process.env.BREVO_API_KEY = 'br_test';
    process.env.BREVO_FROM = 'unverified@example.com';
    delete process.env.EMAIL_WEBHOOK_URL;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    const mockFetch: typeof fetch = (async (url: any) => {
      const target = String(url);
      if (target.includes('brevo.com')) {
        return new Response(JSON.stringify({ message: 'Sender is not validated in Brevo' }), { status: 400 });
      }
      if (target.includes('resend.com')) {
        return new Response(JSON.stringify({ message: 'You can only send testing emails to your own email address.' }), { status: 403 });
      }
      throw new Error(`Unexpected URL ${target}`);
    }) as any;

    const res = await sendEmailMessage(
      {
        to: 'teacher@school.edu',
        subject: 'Diagnostic',
        html: '<p>Hi</p>',
        text: 'Hi'
      },
      { fetchImpl: mockFetch, retryDelayMs: 1 }
    );

    assert.equal(res.success, false);
    assert.match(res.error || '', /Sender is not validated in Brevo/i);
    assert.match(res.error || '', /testing emails to your own email address/i);
  } finally {
    process.env = prevEnv;
    clearSmtpTransportPoolForTests();
  }
});



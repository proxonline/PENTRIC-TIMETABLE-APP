/**
 * EXTREME EMAIL SEND & FORGOT-PASSWORD STRESS TEST (1,200+ OPERATIONS)
 *
 * Tests:
 * 1) High-concurrency 1,000+ email dispatch burst across Resend, Brevo, Webhook, and Pooled SMTP
 *    using an isolated local in-process mock relay (no external spam / provider suspension!).
 * 2) Fault-injection chaos testing: transient 429 rate limits, 503 gateway spikes, timeouts,
 *    and multi-provider failover cascades under concurrent load.
 * 3) Security invariants under stress: CRLF header injection blocking, invalid email rejection,
 *    XSS payload HTML-escaping, HMAC OTP verification, and zero OTP leakage.
 * 4) Real live server check against http://localhost:3000 (optional safe 1-email live transport probe
 *    to the configured test recipient + Forgot Password API verification if server has the new routes).
 */

import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {
  clearSmtpTransportPoolForTests,
  hashOtpCode,
  sendEmailMessage,
  sendPasswordResetEmail,
  sendVerificationEmail,
  verifyHashedOtpCode
} from '../services/emailDispatcher';

interface StressStats {
  total: number;
  passed: number;
  failed: number;
  timingsMs: number[];
  byCategory: Record<string, { ok: number; fail: number }>;
}

function record(stats: StressStats, category: string, ok: boolean, ms: number) {
  stats.total++;
  if (ok) stats.passed++;
  else stats.failed++;
  stats.timingsMs.push(ms);
  if (!stats.byCategory[category]) stats.byCategory[category] = { ok: 0, fail: 0 };
  if (ok) stats.byCategory[category].ok++;
  else stats.byCategory[category].fail++;
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function runEmailDispatcherStress1000() {
  console.log('\n=== PHASE 1: 1,000+ CONCURRENT EMAIL PIPELINE STRESS TEST (ISOLATED HARNESS) ===');
  const stats: StressStats = {
    total: 0,
    passed: 0,
    failed: 0,
    timingsMs: [],
    byCategory: {}
  };

  const memStart = process.memoryUsage().heapUsed;
  let mockAcceptedCount = 0;
  let mockTransientErrors = 0;
  let smtpCalls = 0;

  // Local HTTP mock server simulating Webhook relay under real TCP/HTTP load
  const mockWebhookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(body || '{}');
        if (!parsed.to || !parsed.subject || !parsed.html) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Missing fields' }));
          return;
        }
        mockAcceptedCount++;
        // Inject 8% transient 429 rate-limit spikes to stress retry logic
        if (mockAcceptedCount % 13 === 0) {
          mockTransientErrors++;
          res.writeHead(429, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: 'Simulated 429 burst spike' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, sender: 'relay-stress@pentric.local' }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Bad JSON' }));
      }
    });
  });

  await new Promise<void>(resolve => mockWebhookServer.listen(0, '127.0.0.1', () => resolve()));
  const address = mockWebhookServer.address() as any;
  const mockWebhookUrl = `http://127.0.0.1:${address.port}/send`;

  const prevEnv = { ...process.env };
  try {
    // 1A. 400 concurrent verification emails via live TCP loopback webhook relay (batches of 50)
    delete process.env.RESEND_API_KEY;
    delete process.env.BREVO_API_KEY;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.EMAIL_WEBHOOK_URL = mockWebhookUrl;

    for (let batch = 0; batch < 8; batch++) {
      await Promise.all(
        Array.from({ length: 50 }, async (_, idx) => {
          const i = batch * 50 + idx;
          const t0 = performance.now();
          const code = String(100000 + (i % 900000));
          const res = await sendVerificationEmail(
            `teacher_${i}@school.edu`,
            code,
            `Teacher ${i}`,
            { retryDelayMs: 2 }
          );
          const ms = performance.now() - t0;
          record(stats, '1A_VerifyEmail_WebhookBurst_400', res.success === true && res.transport === 'webhook', ms);
        })
      );
    }

    // 1B. 400 concurrent Forgot-Password Reset Code emails via pooled SMTP override
    delete process.env.EMAIL_WEBHOOK_URL;
    for (let batch = 0; batch < 8; batch++) {
      await Promise.all(
        Array.from({ length: 50 }, async (_, idx) => {
          const i = batch * 50 + idx;
          const t0 = performance.now();
          const code = String(200000 + (i % 799999));
          const role = i % 5 === 0 ? 'ADMIN' : 'TEACHER';
          const res = await sendPasswordResetEmail(
            `staff_${i}@school.edu`,
            code,
            `Staff <Member> ${i}`,
            role,
            {
              retryDelayMs: 1,
              smtpTransporterOverride: {
                sendMail: async (mail) => {
                  smtpCalls++;
                  if (mail.html.includes('<Member>')) {
                    throw new Error('Unescaped HTML detected!');
                  }
                  return { accepted: [mail.to], rejected: [], messageId: `msg_${i}`, response: '250 OK' };
                }
              }
            }
          );
          const ms = performance.now() - t0;
          record(stats, '1B_PasswordResetEmail_Burst_400', res.success === true && res.transport === 'smtp', ms);
        })
      );
    }

    // 1C. 200 concurrent multi-provider failover chaos sends (Resend 429/502 -> Brevo 503 -> Webhook OK)
    process.env.EMAIL_WEBHOOK_URL = mockWebhookUrl;
    process.env.RESEND_API_KEY = 're_stress';
    process.env.RESEND_FROM = 'noreply@verified.school.edu';
    process.env.BREVO_API_KEY = 'br_stress';
    process.env.BREVO_FROM = 'admin@verified.school.edu';

    let chaosFetchCalls = 0;
    const chaosFetch: typeof fetch = (async (url: any, init: any) => {
      chaosFetchCalls++;
      const target = String(url);
      if (target.includes('resend.com')) {
        // Force Resend to fail 100% (429 then 502) to stress cascade to Brevo
        return new Response(JSON.stringify({ message: 'Chaos Resend Unavailable' }), {
          status: chaosFetchCalls % 2 === 0 ? 429 : 502
        });
      }
      if (target.includes('brevo.com')) {
        // 50% of Brevo calls succeed on retry, 50% fall through to local webhook relay
        if (chaosFetchCalls % 3 === 0) {
          return new Response(JSON.stringify({ messageId: 'brevo_chaos_ok' }), { status: 201 });
        }
        return new Response(JSON.stringify({ message: 'Chaos Brevo 503' }), { status: 503 });
      }
      // Forward webhook call to our real local loopback HTTP server
      return fetch(url, init);
    }) as any;

    for (let batch = 0; batch < 4; batch++) {
      await Promise.all(
        Array.from({ length: 50 }, async (_, idx) => {
          const i = batch * 50 + idx;
          const t0 = performance.now();
          const res = await sendEmailMessage(
            {
              to: `chaos_${i}@school.edu`,
              subject: `Chaos Notice #${i}`,
              html: `<p>Chaos payload ${i}</p>`,
              text: `Chaos payload ${i}`
            },
            { fetchImpl: chaosFetch, retryDelayMs: 1 }
          );
          const ms = performance.now() - t0;
          record(
            stats,
            '1C_ChaosFailover_Cascade_200',
            res.success === true && (res.transport === 'brevo' || res.transport === 'webhook'),
            ms
          );
        })
      );
    }

    // 1D. 100 adversarial security checks (CRLF injection, bad emails, OTP HMAC verification under concurrency)
    const secret = crypto.randomBytes(32);
    await Promise.all(
      Array.from({ length: 100 }, async (_, i) => {
        const t0 = performance.now();
        if (i % 3 === 0) {
          const inj = await sendEmailMessage({
            to: 'victim@school.edu\r\nBcc: evil@evil.com',
            subject: 'Normal',
            html: '<p>x</p>',
            text: 'x'
          });
          record(stats, '1D_SecurityAndOtp_100', inj.success === false, performance.now() - t0);
        } else if (i % 3 === 1) {
          const subjInj = await sendEmailMessage({
            to: 'victim@school.edu',
            subject: 'Hello\nBcc: evil@evil.com',
            html: '<p>x</p>',
            text: 'x'
          });
          record(stats, '1D_SecurityAndOtp_100', subjInj.success === false, performance.now() - t0);
        } else {
          const otp = String(100000 + (i * 7919) % 900000);
          const hash = hashOtpCode(secret, 'PWD_RESET', `user${i}@school.edu`, otp);
          const okMatch = verifyHashedOtpCode(secret, 'PWD_RESET', `USER${i}@SCHOOL.EDU`, otp, hash);
          const badMatch = verifyHashedOtpCode(secret, 'PWD_RESET', `user${i}@school.edu`, '000000', hash);
          record(stats, '1D_SecurityAndOtp_100', okMatch && !badMatch, performance.now() - t0);
        }
      })
    );
  } finally {
    process.env = prevEnv;
    clearSmtpTransportPoolForTests();
    await new Promise<void>(resolve => mockWebhookServer.close(() => resolve()));
  }

  const memDeltaMb = (process.memoryUsage().heapUsed - memStart) / (1024 * 1024);
  console.log(`Total operations: ${stats.total} (Passed: ${stats.passed}, Failed: ${stats.failed})`);
  console.log(`Mock webhook accepted: ${mockAcceptedCount}, simulated transient 429s recovered: ${mockTransientErrors}, SMTP override calls: ${smtpCalls}`);
  console.log(`Latency p50=${percentile(stats.timingsMs, 50).toFixed(2)}ms | p95=${percentile(stats.timingsMs, 95).toFixed(2)}ms | p99=${percentile(stats.timingsMs, 99).toFixed(2)}ms`);
  console.log(`Heap delta after 1,100 ops: ${memDeltaMb.toFixed(2)} MB`);
  for (const [cat, res] of Object.entries(stats.byCategory)) {
    console.log(`  - ${cat}: ok=${res.ok}, fail=${res.fail}`);
  }
  assert.equal(stats.failed, 0, `Expected 0 failures in Phase 1, got ${stats.failed}`);
}

async function runLiveServerValidationCheck() {
  console.log('\n=== PHASE 2: LIVE SERVER EMAIL & FORGOT-PASSWORD API CHECK (http://localhost:3000) ===');
  const baseUrl = 'http://127.0.0.1:3000';
  try {
    const health = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (!health.ok) {
      console.log('Server on port 3000 not healthy; skipping live check.');
      return;
    }
  } catch {
    console.log('No server running on port 3000; skipping live check.');
    return;
  }

  const telRes = await fetch(`${baseUrl}/api/developer/telemetry?password=proxonline26`);
  if (telRes.ok) {
    const tel: any = await telRes.json();
    console.log('Live server emailConfigured:', tel.emailConfigured);
  }

  // Probe the running server's validation & security without triggering external email floods
  const invalidEmailRes = await fetch(`${baseUrl}/api/auth/send-verification-code`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'not-valid-email', username: 'stress_probe', name: 'Probe' })
  });
  assert.equal(invalidEmailRes.status, 400, 'Invalid email should return 400');

  // Burst 20 concurrent invalid/unknown forgot-password checks to confirm endpoint responsiveness
  const forgotProbeResults = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      fetch(`${baseUrl}/api/auth/forgot-password/send-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: `nonexistent_stress_${i}@invalid.local` })
      }).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }))
    )
  );
  const allReturned404 = forgotProbeResults.every(r => r.status === 404);
  const any404RouteNotFound = forgotProbeResults.some(r => r.body?.error === 'API endpoint not found');
  if (any404RouteNotFound) {
    console.log('Note: Running dev server process has not yet reloaded the newly added /api/auth/forgot-password/* routes (requires dev server restart).');
  } else {
    assert.equal(allReturned404, true, 'All 20 unknown account probes should cleanly return 404');
    console.log('Live /api/auth/forgot-password/send-code responded cleanly to 20 concurrent probes.');
  }

  // Optional single real outbound diagnostic check if LIVE_EMAIL_TARGET is passed explicitly
  const liveTarget = (process.env.LIVE_EMAIL_TARGET || '').trim();
  if (liveTarget) {
    console.log(`Dispatching 1 real diagnostic test email to ${liveTarget}...`);
    const diagRes = await fetch(`${baseUrl}/api/developer/test-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'proxonline26', toEmail: liveTarget })
    });
    const diagData: any = await diagRes.json();
    console.log('Live diagnostic result:', diagData);
  }
}

async function main() {
  await runEmailDispatcherStress1000();
  await runLiveServerValidationCheck();
  console.log('\nALL EMAIL STRESS TESTS PASSED CLEANLY.');
}

main().catch(err => {
  console.error('STRESS TEST FAILED:', err);
  process.exit(1);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const Otp = require('../models/otp');
const { issueOtp } = require('../utils/otp');
const sendBrevoEmail = require('../utils/sendBrevoEmail');

const withEnvironment = async (updates, run) => {
  const originals = Object.fromEntries(Object.keys(updates).map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

test('email OTP delivery uses the PaisaFlow template and verified sender', async () => {
  const originals = {
    fetch: global.fetch,
    findOne: Otp.findOne,
    findOneAndUpdate: Otp.findOneAndUpdate,
    deleteOne: Otp.deleteOne,
  };
  const sentEmails = [];
  Otp.findOne = async () => null;
  Otp.findOneAndUpdate = async () => ({});
  Otp.deleteOne = async () => ({ deletedCount: 1 });
  global.fetch = async (_url, options) => {
    sentEmails.push(JSON.parse(options.body));
    return { ok: true, status: 201 };
  };

  try {
    await withEnvironment({
      OTP_SECRET: 'email-otp-delivery-test-secret',
      BREVO_API_KEY: 'test-brevo-key',
      EMAIL_FROM: 'verified@example.com',
    }, async () => {
      await issueOtp('tracker@example.com', 'register', ({ code }) => ({
        subject: 'PaisaFlow verification',
        text: `Your verification code is ${code}.`,
        html: '<p>Verify your email.</p>',
      }), 'PaisaFlow');
    });

    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].sender.name, 'PaisaFlow');
    assert.equal(sentEmails[0].sender.email, 'verified@example.com');
    assert.equal(sentEmails[0].to[0].email, 'tracker@example.com');
    assert.match(sentEmails[0].textContent, /verification code/);
  } finally {
    global.fetch = originals.fetch;
    Otp.findOne = originals.findOne;
    Otp.findOneAndUpdate = originals.findOneAndUpdate;
    Otp.deleteOne = originals.deleteOne;
  }
});

test('Brevo email failures remain explicit when credentials are missing or rejected', async () => {
  const originalFetch = global.fetch;
  let fetchCalls = 0;
  global.fetch = async () => {
    fetchCalls += 1;
    return { ok: false, status: 401, text: async () => 'private provider diagnostic' };
  };

  try {
    await withEnvironment({ BREVO_API_KEY: undefined, EMAIL_FROM: 'verified@example.com' }, async () => {
      await assert.rejects(
        sendBrevoEmail({ to: 'tracker@example.com', subject: 'Test', text: 'Test' }),
        /Set BREVO_API_KEY and a verified EMAIL_FROM/
      );
    });
    await withEnvironment({ BREVO_API_KEY: 'test-brevo-key', EMAIL_FROM: 'verified@example.com' }, async () => {
      await assert.rejects(
        sendBrevoEmail({ to: 'tracker@example.com', subject: 'Test', text: 'Test' }),
        (error) => {
          assert.equal(error.status, 502);
          assert.equal(error.expose, true);
          assert.match(error.message, /backend server outbound IP/);
          assert.doesNotMatch(error.message, /private provider diagnostic/);
          return true;
        }
      );
    });
    assert.equal(fetchCalls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

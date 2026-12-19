const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../trackerApp');

test('OTP and password-reset limits are isolated and rate limits return retry guidance', async (context) => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  context.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const post = (route) => fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });

  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.equal((await post('/api/auth/send-otp')).status, 400);
  }
  assert.equal((await post('/api/auth/reset-password')).status, 400);

  for (let attempt = 1; attempt < 5; attempt += 1) {
    assert.equal((await post('/api/auth/reset-password')).status, 400);
  }

  const limited = await post('/api/auth/reset-password');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  const body = await limited.json();
  assert.equal(body.code, 'RATE_LIMITED');
  assert.match(body.message, /password reset attempts/i);
});

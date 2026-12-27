// test/server.test.js — starts the real server and talks HTTP to it.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { start, shutdown } = require('../tools/server');

let server, base;

before(async () => {
  const siteDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'site-')
  );

  fs.writeFileSync(
    path.join(siteDir, 'hello.html'),
    '<h1>Hello</h1>'
  );

  // port 0: the operating system picks any free port
  server = start({
    port: 0,
    siteDir,
    appEnv: 'test'
  });

  await once(server, 'listening');

  base = `http://localhost:${server.address().port}`;
});

after(async () => {
  shutdown(server, 'test');
  await once(server, 'close');
});

// Existing Test 1
test('/health reports ok and the environment', async () => {
  const res = await fetch(`${base}/health`);

  assert.strictEqual(res.status, 200);

  const body = await res.json();

  assert.strictEqual(body.status, 'ok');
  assert.strictEqual(body.env, 'test');
});

// Existing Test 2
test('a built page is served as HTML', async () => {
  const res = await fetch(`${base}/hello.html`);

  assert.strictEqual(res.status, 200);
  assert.match(
    res.headers.get('content-type'),
    /text\/html/
  );

  assert.match(
    await res.text(),
    /<h1>Hello<\/h1>/
  );
});

// Existing Test 3
test('the home page links to every page', async () => {
  const res = await fetch(`${base}/`);

  assert.match(
    await res.text(),
    /<a href="\/hello.html">/
  );
});

// Existing Test 4
test('a missing page is a 404', async () => {
  const res = await fetch(`${base}/nope.html`);

  assert.strictEqual(res.status, 404);
});

// Existing Test 5
test('only .html files are served', async () => {
  const res = await fetch(`${base}/package.json`);

  assert.strictEqual(res.status, 404);
});

// Lab 10 — New Test 6
test('/visits without a database is a 503', async () => {
  const res = await fetch(`${base}/visits`);

  assert.strictEqual(res.status, 503);
});

// Lab 10 — New Test 7
test('/visits returns the count from the counter', async () => {
  const counter = {
    hit: async () => 5
  };

  const s = start({
    port: 0,
    siteDir: os.tmpdir(),
    appEnv: 'test'
  }, counter);

  await once(s, 'listening');

  try {
    const res = await fetch(
      `http://localhost:${s.address().port}/visits`
    );

    const body = await res.json();

    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.visits, 5);
    assert.strictEqual(body.served_by, os.hostname());
  } finally {
    shutdown(s, 'test');
    await once(s, 'close');
  }
});

// Lab 10 — New Test 8
test('a database error is a 500, not a crash', async () => {
  const counter = {
    hit: async () => {
      throw new Error('gone');
    }
  };

  const s = start({
    port: 0,
    siteDir: os.tmpdir(),
    appEnv: 'test'
  }, counter);

  await once(s, 'listening');

  try {
    const res = await fetch(
      `http://localhost:${s.address().port}/visits`
    );

    assert.strictEqual(res.status, 500);
  } finally {
    shutdown(s, 'test');
    await once(s, 'close');
  }
});

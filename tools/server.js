#!/usr/bin/env node
// tools/server.js — serves the built pages over HTTP, the twelve-factor way:
//   III config from the environment   VII binds the port it is given
//   VI  keeps nothing between requests IX starts fast, stops cleanly
//   XI  logs are one line per event, on standard output
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadConfig } = require('./config');
const { visitCounter } = require('./db');
const { version } = require('../package.json');

function log(fields) {
  console.log(JSON.stringify({
    time: new Date().toISOString(),
    ...fields
  }));
}

function createServer(config, counter) {
  return http.createServer((req, res) => {
    const started = Date.now();

    res.on('finish', () => log({
      method: req.method,
      path: req.url,
      status: res.statusCode,
      ms: Date.now() - started,
    }));

    const { pathname } = new URL(req.url, 'http://localhost');

    // Health endpoint
    if (pathname === '/health') {
      res.writeHead(200, {
        'content-type': 'application/json'
      });

      res.end(JSON.stringify({
        status: 'ok',
        version,
        env: config.appEnv
      }));

      return;
    }

    // Database visit counter
    if (pathname === '/visits') {
      if (!counter) {
        return sendJson(res, 503, {
          error: 'no database configured'
        });
      }

      // served_by identifies which application replica answered.
      counter.hit().then(
        (visits) => sendJson(res, 200, {
          visits,
          served_by: os.hostname()
        }),
        (err) => {
          log({
            msg: 'database error',
            error: err.message
          });

          sendJson(res, 500, {
            error: 'database unavailable'
          });
        }
      );

      return;
    }

    // Home page
    if (pathname === '/') {
      fs.readdir(config.siteDir, (err, names) => {
        const pages = (names || []).filter(
          (n) => n.endsWith('.html')
        );

        const links = pages.map(
          (p) => `<p><a href="/${p}">${p}</a></p>`
        );

        sendHtml(res, links.join('\n'));
      });

      return;
    }

    // basename() prevents access outside siteDir.
    const name = path.basename(pathname);

    fs.readFile(path.join(config.siteDir, name), (err, body) => {
      if (err || !name.endsWith('.html')) {
        res.writeHead(404, {
          'content-type': 'text/plain'
        });

        res.end('not found\n');
        return;
      }

      sendHtml(res, body);
    });
  });
}

function sendHtml(res, body) {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8'
  });

  res.end(body);
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json'
  });

  res.end(JSON.stringify(body));
}

function start(config, counter) {
  const server = createServer(config, counter);

  server.listen(config.port, () => log({
    msg: 'listening',
    port: server.address().port,
    env: config.appEnv,
    startup_ms: Math.round(process.uptime() * 1000),
  }));

  return server;
}

// Graceful shutdown
function shutdown(server, signal, counter) {
  log({
    msg: 'shutting down',
    signal
  });

  server.close(() => {
    log({ msg: 'stopped' });

    if (counter) counter.end();
  });
}

async function boot(env = process.env, {
  exit = (code) => process.exit(code),
  onSignal = (sig, fn) => process.on(sig, fn),

  createCounter = (dbUrl) => {
    const { Pool } = require('pg');

    const pool = new Pool({
      connectionString: dbUrl
    });

    // Lab 11 — Section 2.1:
    // Handle idle database connection errors.
    // Prevent the application from crashing during a database outage.
    pool.on('error', (err) => log({
      msg: 'database connection lost',
      error: err.message
    }));

    return visitCounter(pool);
  },

} = {}) {
  let config;

  try {
    config = loadConfig(env);
  } catch (err) {
    console.error(err.message);
    exit(1);
    return null;
  }

  const counter = config.dbUrl
    ? createCounter(config.dbUrl)
    : null;

  try {
    // Fail fast when the database is unavailable at startup.
    if (counter) await counter.init();
  } catch (err) {
    const why = err.errors
      ? err.errors.map((e) => e.message).join(', ')
      : err.message;

    console.error(`cannot reach the database: ${why}`);
    exit(1);
    return null;
  }

  const server = start(config, counter);

  onSignal('SIGTERM', () =>
    shutdown(server, 'SIGTERM', counter)
  );

  onSignal('SIGINT', () =>
    shutdown(server, 'SIGINT', counter)
  );

  return server;
}

module.exports = {
  createServer,
  start,
  shutdown,
  boot
};

if (require.main === module) {
  void boot();
}
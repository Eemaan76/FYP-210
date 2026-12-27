#!/usr/bin/env node
// tools/server.js — serves the built pages over HTTP, the twelve-factor way:
//   III config from the environment   VII binds the port it is given
//   VI  keeps nothing between requests IX starts fast, stops cleanly
//   XI  logs are one line per event, on standard output

const os = require('os');
const { visitCounter } = require('./db');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadConfig } = require('./config');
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

    // Existing health endpoint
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

    // Lab 10 — Section 2.3.5: Database visit counter
    if (pathname === '/visits') {
      if (!counter) {
        return sendJson(res, 503, {
          error: 'no database configured'
        });
      }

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

    // Existing home page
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

    // basename() keeps only the file name:
    // "/../x" cannot leave siteDir.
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

// Lab 10 — JSON response helper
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

// Lab 10 — Section 2.3.6: Graceful shutdown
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

module.exports = { createServer, start, shutdown };

// Lab 10 — Section 2.3.7: Database initialization
if (require.main === module) {
  let config;

  try {
    config = loadConfig();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  let counter = null;

  if (config.dbUrl) {
    const { Pool } = require('pg');

    counter = visitCounter(
      new Pool({
        connectionString: config.dbUrl
      })
    );
  }

  Promise.resolve(counter && counter.init()).then(() => {
    const server = start(config, counter);

    process.on('SIGTERM', () =>
      shutdown(server, 'SIGTERM', counter));

    process.on('SIGINT', () =>
      shutdown(server, 'SIGINT', counter));

  }, (err) => {
    const why = err.errors
      ? err.errors.map((e) => e.message).join(', ')
      : err.message;

    console.error(`cannot reach the database: ${why}`);

    process.exit(1);
  });
}

#!/usr/bin/env node
'use strict';
require('../src/server.js').main({ open: true }).catch((e) => {
  console.error(e.code === 'EADDRINUSE' ? 'Port already in use. Set PORT to another number.' : e);
  process.exit(1);
});

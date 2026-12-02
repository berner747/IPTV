'use strict';
/**
 * Test fixture builders: tiny PNG pages, CBZ (zip) and CBR (RAR 4.x, "store" method) archives.
 * No external `rar` binary is needed: the RAR4 store format is simple enough to write by hand.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const yazl = require('yazl');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Solid-colour PNG of the given size. */
function png(width = 4, height = 6, rgb = [200, 30, 30]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** files: { "name": Buffer|string } */
function writeZip(dest, files) {
  return new Promise((resolve, reject) => {
    const z = new yazl.ZipFile();
    for (const [name, data] of Object.entries(files)) z.addBuffer(Buffer.from(data), name);
    z.end();
    z.outputStream.pipe(fs.createWriteStream(dest)).on('close', resolve).on('error', reject);
  });
}

function rarHeader(type, flags, body) {
  const size = 7 + body.length;
  const h = Buffer.alloc(7);
  h[2] = type; h.writeUInt16LE(flags, 3); h.writeUInt16LE(size, 5);
  const full = Buffer.concat([h, body]);
  full.writeUInt16LE(crc32(full.slice(2)) & 0xffff, 0);
  return full;
}

function writeRar(dest, files) {
  const parts = [Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])];
  parts.push(rarHeader(0x73, 0, Buffer.alloc(6)));
  for (const [name, data0] of Object.entries(files)) {
    const data = Buffer.from(data0);
    const nameBuf = Buffer.from(name.replace(/\//g, '\\'), 'latin1');
    const body = Buffer.alloc(25);
    body.writeUInt32LE(data.length, 0); // packed
    body.writeUInt32LE(data.length, 4); // unpacked
    body[8] = 2; // host OS: Windows
    body.writeUInt32LE(crc32(data), 9);
    body.writeUInt32LE(0x5a210000, 13); // DOS timestamp
    body[17] = 20; // version needed
    body[18] = 0x30; // method: store
    body.writeUInt16LE(nameBuf.length, 19);
    body.writeUInt32LE(0x20, 21); // attributes
    parts.push(rarHeader(0x74, 0x8000, Buffer.concat([body, nameBuf])), data);
  }
  parts.push(rarHeader(0x7b, 0x4000, Buffer.alloc(0)));
  fs.writeFileSync(dest, Buffer.concat(parts));
}

function comicInfo(fields) {
  const body = Object.entries(fields).map(([k, v]) => `  <${k}>${v}</${k}>`).join('\n');
  return `<?xml version="1.0"?>\n<ComicInfo>\n${body}\n</ComicInfo>\n`;
}

function pages(n, prefix = '') {
  const out = {};
  for (let i = 1; i <= n; i++) out[`${prefix}page${i}.png`] = png(4, 6, [i * 20, 50, 100]);
  return out;
}

module.exports = { png, writeZip, writeRar, comicInfo, pages, crc32, path };

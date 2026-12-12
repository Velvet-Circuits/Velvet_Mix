"use strict";

const zlib = require("node:zlib");

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++)
            crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
}

// 8-bit RGB, no alpha. The key image is a flat colour; the name is a title.
function solidPng(width, height, red, green, blue) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
        row[1 + x * 3] = red;
        row[2 + x * 3] = green;
        row[3 + x * 3] = blue;
    }
    const raw = Buffer.alloc(row.length * height);
    for (let y = 0; y < height; y++)
        row.copy(raw, y * row.length);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", ihdr),
        chunk("IDAT", zlib.deflateSync(raw)),
        chunk("IEND", Buffer.alloc(0)),
    ]);
}

function dataUrl(rgb) {
    return "data:image/png;base64," + solidPng(72, 72, rgb[0], rgb[1], rgb[2]).toString("base64");
}

module.exports = { solidPng, dataUrl };

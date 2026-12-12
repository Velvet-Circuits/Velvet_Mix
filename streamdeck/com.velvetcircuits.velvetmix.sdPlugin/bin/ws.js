"use strict";

const crypto = require("node:crypto");
const net = require("node:net");

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// A text-frame client. Stream Deck and OpenDeck both speak this on localhost.
function connectSocket(url, handlers) {
    const parsed = new URL(url);
    const key = crypto.randomBytes(16).toString("base64");
    const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
    const socket = net.connect(Number(parsed.port), parsed.hostname);
    let buffer = Buffer.alloc(0);
    let open = false;
    let closed = false;
    let fragment = null;

    function fail(error) {
        if (closed)
            return;
        closed = true;
        socket.destroy();
        if (handlers.onClose)
            handlers.onClose(error || new Error("closed"));
    }

    function sendFrame(opcode, payload) {
        if (closed)
            return;
        const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
        const mask = crypto.randomBytes(4);
        let header;
        if (data.length < 126) {
            header = Buffer.alloc(2 + 4);
            header[1] = 0x80 | data.length;
            mask.copy(header, 2);
        } else if (data.length < 65536) {
            header = Buffer.alloc(4 + 4);
            header[1] = 0x80 | 126;
            header.writeUInt16BE(data.length, 2);
            mask.copy(header, 4);
        } else {
            header = Buffer.alloc(10 + 4);
            header[1] = 0x80 | 127;
            header.writeUInt32BE(0, 2);
            header.writeUInt32BE(data.length, 6);
            mask.copy(header, 10);
        }
        header[0] = 0x80 | opcode;
        const masked = Buffer.from(data);
        for (let index = 0; index < masked.length; index++)
            masked[index] ^= mask[index % 4];
        socket.write(Buffer.concat([header, masked]));
    }

    function consume() {
        while (!closed) {
            if (buffer.length < 2)
                return;
            const first = buffer[0];
            const second = buffer[1];
            const opcode = first & 0x0f;
            let length = second & 0x7f;
            let offset = 2;
            if (length === 126) {
                if (buffer.length < 4)
                    return;
                length = buffer.readUInt16BE(2);
                offset = 4;
            } else if (length === 127) {
                if (buffer.length < 10)
                    return;
                length = buffer.readUInt32BE(6);
                offset = 10;
            }
            const masked = (second & 0x80) !== 0;
            const maskLength = masked ? 4 : 0;
            if (buffer.length < offset + maskLength + length)
                return;
            let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
            if (masked) {
                const mask = buffer.subarray(offset, offset + 4);
                payload = Buffer.from(payload);
                for (let index = 0; index < payload.length; index++)
                    payload[index] ^= mask[index % 4];
            }
            buffer = buffer.subarray(offset + maskLength + length);
            if (opcode === 0x8) {
                fail(new Error("closed"));
                return;
            }
            if (opcode === 0x9) {
                sendFrame(0xA, payload);
                continue;
            }
            if (opcode === 0x1 || opcode === 0x0) {
                fragment = opcode === 0x1 ? Buffer.from(payload) : Buffer.concat([fragment || Buffer.alloc(0), payload]);
                if ((first & 0x80) !== 0) {
                    const text = fragment.toString("utf8");
                    fragment = null;
                    if (handlers.onMessage)
                        handlers.onMessage(text);
                }
            }
        }
    }

    socket.on("error", (error) => fail(error));
    socket.on("close", () => fail(new Error("closed")));
    socket.on("connect", () => {
        const path = (parsed.pathname || "/") + (parsed.search || "");
        socket.write([
            "GET " + path + " HTTP/1.1",
            "Host: " + parsed.host,
            "Upgrade: websocket",
            "Connection: Upgrade",
            "Sec-WebSocket-Key: " + key,
            "Sec-WebSocket-Version: 13",
            "",
            "",
        ].join("\r\n"));
    });
    socket.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (!open) {
            const end = buffer.indexOf("\r\n\r\n");
            if (end < 0)
                return;
            const header = buffer.subarray(0, end).toString("utf8");
            buffer = buffer.subarray(end + 4);
            if (!header.startsWith("HTTP/1.1 101") || !header.includes(accept)) {
                fail(new Error("websocket handshake"));
                return;
            }
            open = true;
            if (handlers.onOpen)
                handlers.onOpen();
        }
        consume();
    });

    return {
        send(text) {
            if (open && !closed)
                sendFrame(0x1, text);
        },
        close() {
            fail(new Error("closed"));
        },
    };
}

module.exports = { connectSocket };

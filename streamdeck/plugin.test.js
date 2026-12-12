"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");

const desk = require("./com.velvetcircuits.velvetmix.sdPlugin/bin/desk");
const { request, openEvents } = require("./com.velvetcircuits.velvetmix.sdPlugin/bin/mixer");
const { dataUrl, solidPng } = require("./com.velvetcircuits.velvetmix.sdPlugin/bin/png");
const { connectSocket } = require("./com.velvetcircuits.velvetmix.sdPlugin/bin/ws");

const TALK = desk.TALK_ACTION;
const EXCLUSIVE = desk.EXCLUSIVE_ACTION;
const MACRO = desk.MACRO_ACTION;

function sample() {
    const state = desk.emptyDesk();
    desk.applySnapshot(state, {
        channels: [
            { id: 4, name: "Booth" },
            { id: 9, name: "Anthem" },
        ],
        show: {
            enabled: true,
            elements: [
                { channel: 4, role: "talk", onAir: false, speaking: false },
                { channel: 9, role: "exclusive", onAir: false, speaking: false },
            ],
        },
        macros: [{ id: 3, alias: "anthem", name: "Anthem", running: false }],
    });
    desk.applyMacroColors(state, [{ id: 3, alias: "anthem", name: "Anthem", color: "#2da62b" }]);
    return state;
}

test("a Talk off is red, on is green, and held under an Exclusive is bright red", () => {
    const state = sample();
    assert.deepEqual(desk.lookFor(state, TALK, { channel: 4 }).rgb, desk.TALK_OFF);
    state.elements.get(4).onAir = true;
    const on = desk.lookFor(state, TALK, { channel: 4 });
    assert.deepEqual(on.rgb, desk.TALK_ON);
    assert.equal(on.title, "Booth");
    assert.equal(on.lit, true);
    state.elements.get(9).onAir = true;
    const held = desk.lookFor(state, TALK, { channel: 4 });
    assert.deepEqual(held.rgb, desk.TALK_HELD);
    assert.equal(held.lit, true);
    assert.equal(held.onAir, true);
});

test("a Talk stays green when the show is off, even if an Exclusive switch is on", () => {
    const state = sample();
    state.showEnabled = false;
    state.elements.get(4).onAir = true;
    state.elements.get(9).onAir = true;
    assert.equal(desk.exclusiveIsOnAir(state), false);
    assert.deepEqual(desk.lookFor(state, TALK, { channel: 4 }).rgb, desk.TALK_ON);
});

test("an Exclusive key follows only its own switch", () => {
    const state = sample();
    state.elements.set(10, { channel: 10, role: "exclusive", onAir: true, speaking: false });
    state.channels.set(10, "Spot");
    const idle = desk.lookFor(state, EXCLUSIVE, { channel: 9 });
    const live = desk.lookFor(state, EXCLUSIVE, { channel: 10 });
    assert.deepEqual(idle.rgb, desk.EXCLUSIVE_OFF);
    assert.equal(idle.onAir, false);
    assert.deepEqual(live.rgb, desk.EXCLUSIVE_ON);
    assert.deepEqual(live.rgb, desk.TALK_ON);
    assert.equal(live.onAir, true);
    assert.equal(live.title, "Spot");
});

test("a macro press runs, and the next press stops, without sending the restart mode", () => {
    const state = sample();
    const first = desk.pressFor(state, MACRO, { alias: "anthem" }, "secret");
    assert.equal(first.path, "/api/run/anthem?key=secret");
    first.commit();
    const running = desk.lookFor(state, MACRO, { alias: "anthem" });
    assert.equal(running.running, true);
    assert.deepEqual(running.rgb, [45, 166, 43]);
    const second = desk.pressFor(state, MACRO, { alias: "anthem" }, "secret");
    assert.equal(second.path, "/api/stop/anthem?key=secret");
    second.commit();
    assert.equal(state.macros.get(3).running, false);
    const stopped = desk.lookFor(state, MACRO, { alias: "anthem" });
    assert.equal(stopped.lit, false);
    assert.notDeepEqual(stopped.rgb, running.rgb);
});

test("without a run key the macro call has no query", () => {
    const state = sample();
    assert.equal(desk.pressFor(state, MACRO, { alias: "anthem" }, "").path, "/api/run/anthem");
});

test("All Talk turns every Talk on, then the next press turns them off", () => {
    const state = sample();
    state.elements.set(7, { channel: 7, role: "talk", onAir: true, speaking: false });
    state.channels.set(7, "Guest");
    const partial = desk.lookFor(state, desk.ALL_TALK_ACTION, {});
    assert.equal(partial.title, "1/2");
    assert.deepEqual(partial.rgb, desk.TALK_OFF);
    const take = desk.pressFor(state, desk.ALL_TALK_ACTION, {}, "");
    assert.deepEqual(take.steps.map((step) => step.path), ["/api/show/elements/4/take"]);
    take.commit();
    assert.deepEqual(desk.lookFor(state, desk.ALL_TALK_ACTION, {}).rgb, desk.TALK_ON);
    const release = desk.pressFor(state, desk.ALL_TALK_ACTION, {}, "");
    assert.deepEqual(release.steps.map((step) => step.path).sort(), [
        "/api/show/elements/4/release",
        "/api/show/elements/7/release",
    ]);
    release.commit();
    assert.equal(state.elements.get(4).onAir, false);
    assert.equal(state.elements.get(7).onAir, false);
    state.elements.get(4).onAir = true;
    state.elements.get(7).onAir = true;
    state.elements.get(9).onAir = true;
    assert.deepEqual(desk.lookFor(state, desk.ALL_TALK_ACTION, {}).rgb, desk.TALK_HELD);
});

test("Talk take and release use the switch at the moment of the press", () => {
    const state = sample();
    const take = desk.pressFor(state, TALK, { channel: 4 }, "");
    assert.equal(take.path, "/api/show/elements/4/take");
    take.commit();
    const release = desk.pressFor(state, TALK, { channel: 4 }, "");
    assert.equal(release.path, "/api/show/elements/4/release");
});

test("a partial control keeps the role and the name", () => {
    const state = sample();
    desk.applyControls(state, {
        channels: [{ id: 4, name: "Booth 2" }],
        show: { enabled: true, elements: [{ channel: 4, onAir: true }] },
    });
    const look = desk.lookFor(state, TALK, { channel: 4 });
    assert.equal(look.title, "Booth 2");
    assert.deepEqual(look.rgb, desk.TALK_ON);
    assert.equal(state.elements.get(4).role, "talk");
});

test("the mixer address is loopback by default and refuses a bad port", () => {
    assert.equal(desk.mixerBase({}).origin, "http://127.0.0.1:8765");
    assert.equal(desk.mixerBase({ host: "http://10.0.0.8:9000/console" }).origin, "http://10.0.0.8:9000");
    assert.equal(desk.mixerBase({ host: "studio", port: 8765 }).origin, "http://studio:8765");
    assert.equal(desk.mixerBase({ host: "studio", port: "nope" }), null);
    assert.equal(desk.mixerBase({ host: "bad host" }), null);
});

test("server-sent events ignore the ping and keep the event name", () => {
    assert.equal(desk.parseSse(": ping"), null);
    const parsed = desk.parseSse("event: controls\ndata: {\"show\":{}}\n");
    assert.equal(parsed.event, "controls");
    assert.equal(parsed.data, "{\"show\":{}}");
});

test("a key image is a png data url with no space after the comma", () => {
    const url = dataUrl([255, 0, 0]);
    assert.equal(url.startsWith("data:image/png;base64,"), true);
    assert.equal(url.includes("base64, "), false);
    assert.equal(solidPng(8, 8, 1, 2, 3).subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("the event stream and a macro call reach a local mixer", async () => {
    const events = [];
    const calls = [];
    const server = http.createServer((req, res) => {
        if (req.url === "/api/surface/events") {
            res.writeHead(200, { "Content-Type": "text/event-stream" });
            res.write("event: snapshot\ndata: {\"ok\":true}\n\n");
            return;
        }
        calls.push(req.method + " " + req.url);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{\"status\":\"started\"}");
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    try {
        const stream = openEvents(origin, (message) => events.push(message), () => {});
        await new Promise((resolve) => setTimeout(resolve, 50));
        stream.close();
        const response = await request(origin, "POST", "/api/run/anthem?key=secret", "{}");
        assert.equal(response.status, 200);
        assert.equal(events.length, 1);
        assert.equal(events[0].event, "snapshot");
        assert.deepEqual(calls, ["POST /api/run/anthem?key=secret"]);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test("the websocket client receives one text frame", async () => {
    const crypto = require("node:crypto");
    const net = require("node:net");
    const guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    const server = net.createServer((socket) => {
        let buffer = Buffer.alloc(0);
        socket.on("data", (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            const end = buffer.indexOf("\r\n\r\n");
            if (end < 0)
                return;
            const header = buffer.subarray(0, end).toString("utf8");
            const key = header.match(/Sec-WebSocket-Key: (.+)/)[1].trim();
            const accept = crypto.createHash("sha1").update(key + guid).digest("base64");
            socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
            const payload = Buffer.from("{\"event\":\"willAppear\"}");
            const frame = Buffer.alloc(2 + payload.length);
            frame[0] = 0x81;
            frame[1] = payload.length;
            payload.copy(frame, 2);
            socket.write(frame);
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const received = [];
    try {
        await new Promise((resolve, reject) => {
            const client = connectSocket("ws://127.0.0.1:" + server.address().port, {
                onOpen() {},
                onMessage(text) {
                    received.push(text);
                    client.close();
                    resolve();
                },
                onClose(error) {
                    if (!received.length)
                        reject(error);
                },
            });
        });
        assert.deepEqual(received, ["{\"event\":\"willAppear\"}"]);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

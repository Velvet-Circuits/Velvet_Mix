"use strict";

const http = require("node:http");

const { parseSse } = require("./desk");

function request(origin, method, path, body) {
    return new Promise((resolve) => {
        let url;
        try {
            url = new URL(path, origin);
        } catch (error) {
            resolve({ status: 0, body: "", error: error.message });
            return;
        }
        const payload = body == null ? null : Buffer.from(body);
        const req = http.request({
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            method,
            headers: Object.assign(
                { Accept: "application/json" },
                payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}
            ),
            timeout: 4000,
        }, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") });
            });
        });
        req.on("timeout", () => req.destroy(new Error("timeout")));
        req.on("error", (error) => resolve({ status: 0, body: "", error: error.message }));
        if (payload)
            req.write(payload);
        req.end();
    });
}

// Long-lived GET /api/surface/events. `close` drops the socket.
function openEvents(origin, onEvent, onClose) {
    let url;
    try {
        url = new URL("/api/surface/events", origin);
    } catch (error) {
        onClose(error.message);
        return { close() {} };
    }
    let settled = false;
    function finish(reason) {
        if (settled)
            return;
        settled = true;
        onClose(reason);
    }
    const req = http.request({
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "GET",
        headers: { Accept: "text/event-stream" },
    }, (res) => {
        if (res.statusCode !== 200) {
            res.resume();
            finish(res.statusCode);
            return;
        }
        res.setEncoding("utf8");
        let buffer = "";
        res.on("data", (chunk) => {
            buffer += chunk;
            let split;
            while ((split = buffer.indexOf("\n\n")) >= 0) {
                const block = buffer.slice(0, split);
                buffer = buffer.slice(split + 2);
                const parsed = parseSse(block);
                if (parsed)
                    onEvent(parsed);
            }
        });
        res.on("end", () => finish("end"));
        res.on("error", (error) => finish(error.message));
    });
    req.on("error", (error) => finish(error.message));
    req.end();
    return {
        close() {
            req.destroy();
        },
    };
}

module.exports = { request, openEvents };

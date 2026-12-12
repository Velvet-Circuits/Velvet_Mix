"use strict";

const {
    applyControls,
    applyMacroColors,
    applySnapshot,
    catalog,
    emptyDesk,
    lookFor,
    mixerBase,
    pressFor,
} = require("./desk");
const { request, openEvents } = require("./mixer");
const { dataUrl } = require("./png");
const { connectSocket } = require("./ws");

// One process, every key. The pad's application owns USB. This process only
// calls the mixer over HTTP, on this machine or another.

function readArgs(argv) {
    const out = {};
    for (let index = 2; index < argv.length; index++) {
        const token = argv[index];
        if (!token.startsWith("-"))
            continue;
        out[token.replace(/^-+/, "")] = argv[index + 1];
        index += 1;
    }
    return out;
}

function readConnection(settings) {
    const source = settings || {};
    return {
        host: source.host == null || String(source.host).trim() === "" ? "127.0.0.1" : String(source.host),
        port: source.port == null || String(source.port).trim() === "" ? 8765 : source.port,
        runKey: source.runKey == null ? "" : String(source.runKey),
    };
}

function sameConnection(left, right) {
    return String(left.host) === String(right.host)
        && String(left.port) === String(right.port)
        && String(left.runKey) === String(right.runKey);
}

function start(argv) {
    const args = readArgs(argv);
    const pluginUUID = args.pluginUUID;
    const port = args.port;
    const registerEvent = args.registerEvent || "registerPlugin";
    if (!pluginUUID || !port) {
        console.error("Velvet Mix: Stream Deck did not pass a port and a plugin id");
        process.exit(1);
    }

    const keys = new Map();
    const images = new Map();
    let inspectors = new Set();
    let connection = readConnection(null);
    let desk = emptyDesk();
    let stream = null;
    let streamOrigin = "";
    let generation = 0;
    let retry = null;
    let retryDelay = 500;
    let socket = null;

    function send(message) {
        if (socket)
            socket.send(JSON.stringify(message));
    }

    function imageFor(rgb) {
        const key = rgb.join(",");
        let cached = images.get(key);
        if (!cached) {
            cached = dataUrl(rgb);
            images.set(key, cached);
        }
        return cached;
    }

    function paint(context, key) {
        const look = lookFor(desk, key.action, key.settings);
        const signature = look.title + "|" + look.rgb.join(",");
        if (key.signature === signature)
            return;
        key.signature = signature;
        send({ event: "setTitle", context, payload: { title: look.title, target: 0 } });
        send({ event: "setImage", context, payload: { image: imageFor(look.rgb), target: 0 } });
    }

    function paintAll() {
        for (const [context, key] of keys)
            paint(context, key);
        publishCatalog();
    }

    function publishCatalog() {
        if (!inspectors.size)
            return;
        const payload = catalog(desk);
        const base = mixerBase(connection);
        payload.address = base ? base.origin : "";
        payload.addressOk = !!base;
        for (const context of inspectors)
            send({ event: "sendToPropertyInspector", context, payload });
    }

    function stopStream() {
        generation += 1;
        if (retry) {
            clearTimeout(retry);
            retry = null;
        }
        if (stream) {
            const current = stream;
            stream = null;
            current.close();
        }
        streamOrigin = "";
    }

    function scheduleStream() {
        if (retry)
            return;
        retry = setTimeout(() => {
            retry = null;
            openStream();
        }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 5000);
    }

    async function loadColors(origin) {
        const response = await request(origin, "GET", "/api/macros", null);
        if (response.status !== 200 || streamOrigin !== origin)
            return;
        let document;
        try {
            document = JSON.parse(response.body);
        } catch (error) {
            return;
        }
        applyMacroColors(desk, document.macros || []);
        paintAll();
    }

    function onFeed(origin, message) {
        if (origin !== streamOrigin)
            return;
        let document;
        try {
            document = JSON.parse(message.data);
        } catch (error) {
            return;
        }
        if (message.event === "snapshot") {
            applySnapshot(desk, document);
            desk.connected = true;
            retryDelay = 500;
            paintAll();
            loadColors(origin);
            return;
        }
        if (message.event === "controls") {
            applyControls(desk, document);
            desk.connected = true;
            paintAll();
        }
    }

    function openStream() {
        const base = mixerBase(connection);
        if (base && stream && streamOrigin === base.origin)
            return;
        stopStream();
        const token = generation;
        if (!base) {
            desk.connected = false;
            for (const key of keys.values())
                key.signature = "";
            paintAll();
            return;
        }
        streamOrigin = base.origin;
        stream = openEvents(base.origin, (message) => {
            if (token !== generation)
                return;
            onFeed(base.origin, message);
        }, () => {
            if (token !== generation)
                return;
            stream = null;
            desk.connected = false;
            publishCatalog();
            scheduleStream();
        });
    }

    function useConnection(settings) {
        const next = readConnection(settings);
        const nextBase = mixerBase(next);
        const previousBase = mixerBase(connection);
        const sameOrigin = !!(nextBase && previousBase && nextBase.origin === previousBase.origin);
        connection = next;
        if (sameOrigin && (stream || retry))
            return;
        retryDelay = 500;
        if (!sameOrigin)
            desk = emptyDesk();
        for (const key of keys.values())
            key.signature = "";
        openStream();
    }

    async function onKey(context, key) {
        if (key.busy)
            return;
        const press = pressFor(desk, key.action, key.settings, connection.runKey);
        if (!press) {
            send({ event: "showAlert", context });
            return;
        }
        const base = mixerBase(connection);
        if (!base) {
            send({ event: "showAlert", context });
            return;
        }
        key.busy = true;
        try {
            const steps = press.steps || [{ method: press.method, path: press.path, body: press.body }];
            let ok = true;
            for (const step of steps) {
                const response = await request(base.origin, step.method, step.path, step.body);
                if (response.status !== 200)
                    ok = false;
            }
            if (ok)
                press.commit();
            else
                send({ event: "showAlert", context });
            key.signature = "";
            paint(context, key);
        } finally {
            key.busy = false;
        }
    }

    function onHost(message) {
        const context = message.context;
        const payload = message.payload || {};
        if (message.event === "willAppear") {
            keys.set(context, {
                action: message.action,
                settings: payload.settings || {},
                signature: "",
                busy: false,
            });
            paint(context, keys.get(context));
            return;
        }
        if (message.event === "willDisappear") {
            keys.delete(context);
            inspectors.delete(context);
            return;
        }
        if (message.event === "didReceiveSettings") {
            const key = keys.get(context);
            if (!key)
                return;
            key.settings = payload.settings || payload || {};
            key.signature = "";
            paint(context, key);
            return;
        }
        if (message.event === "didReceiveGlobalSettings") {
            useConnection(payload.settings || {});
            return;
        }
        if (message.event === "propertyInspectorDidAppear") {
            inspectors.add(context);
            publishCatalog();
            return;
        }
        if (message.event === "propertyInspectorDidDisappear") {
            inspectors.delete(context);
            return;
        }
        if (message.event === "sendToPlugin") {
            publishCatalog();
            return;
        }
        if (message.event === "keyDown") {
            const key = keys.get(context);
            if (key) {
                if (payload.settings)
                    key.settings = payload.settings;
                onKey(context, key);
            }
        }
    }

    socket = connectSocket("ws://127.0.0.1:" + port, {
        onOpen() {
            send({ event: registerEvent, uuid: pluginUUID });
            send({ event: "getGlobalSettings", context: pluginUUID });
            openStream();
        },
        onMessage(text) {
            let message;
            try {
                message = JSON.parse(text);
            } catch (error) {
                return;
            }
            onHost(message);
        },
        onClose() {
            stopStream();
            process.exit(0);
        },
    });
}

if (require.main === module)
    start(process.argv);

module.exports = { start, readConnection };

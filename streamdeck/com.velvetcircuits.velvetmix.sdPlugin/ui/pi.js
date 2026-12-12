"use strict";

const TALK = "com.velvetcircuits.velvetmix.talk";
const ALL_TALK = "com.velvetcircuits.velvetmix.talk-all";
const EXCLUSIVE = "com.velvetcircuits.velvetmix.exclusive";
const MACRO = "com.velvetcircuits.velvetmix.macro";

let socket = null;
let uuid = "";
let action = "";
let settings = {};
let filling = false;
let catalog = { connected: false, addressOk: true, talks: [], exclusives: [], macros: [] };
let timer = null;

const host = document.getElementById("host");
const port = document.getElementById("port");
const runKey = document.getElementById("runKey");
const target = document.getElementById("target");
const targetLabel = document.getElementById("target-label");
const targetName = document.getElementById("target-name");
const status = document.getElementById("status");

function send(event, payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN)
        return;
    const message = { event, context: uuid };
    if (payload !== undefined)
        message.payload = payload;
    if (event === "sendToPlugin" || event === "setSettings")
        message.action = action;
    socket.send(JSON.stringify(message));
}

function actionKind() {
    if (action === ALL_TALK)
        return "all";
    if (action === EXCLUSIVE)
        return "exclusive";
    if (action === MACRO)
        return "macro";
    return "talk";
}

function globalSettings() {
    return {
        host: host.value.trim(),
        port: port.value.trim(),
        runKey: runKey.value,
    };
}

function keySettings() {
    if (actionKind() === "macro")
        return { alias: target.value };
    const channel = Number(target.value);
    return { channel: Number.isInteger(channel) && channel > 0 ? channel : 0 };
}

function fillGlobals(source) {
    filling = true;
    host.value = source && source.host ? source.host : "127.0.0.1";
    port.value = source && source.port != null && source.port !== "" ? String(source.port) : "8765";
    runKey.value = source && source.runKey ? source.runKey : "";
    filling = false;
}

function optionsFor(kind) {
    if (kind === "macro")
        return (catalog.macros || []).map((item) => ({ value: item.alias, text: item.name || item.alias }));
    const rows = kind === "exclusive" ? catalog.exclusives : catalog.talks;
    return (rows || []).map((item) => ({ value: String(item.channel), text: item.name }));
}

function selectedValue() {
    if (actionKind() === "macro")
        return settings.alias || "";
    return settings.channel ? String(settings.channel) : "";
}

function fillTarget() {
    const kind = actionKind();
    targetLabel.hidden = kind === "all";
    if (kind === "all")
        return;
    const noun = kind === "macro" ? "Macro" : kind === "exclusive" ? "Exclusive" : "Talk";
    targetName.textContent = noun;
    target.setAttribute("aria-label", noun);
    const current = selectedValue();
    const options = optionsFor(kind);
    filling = true;
    target.replaceChildren();
    const known = options.some((item) => item.value === current);
    if (!current) {
        const empty = document.createElement("option");
        empty.value = "";
        empty.textContent = options.length ? "Choose" : "None in this show";
        target.appendChild(empty);
    } else if (!known) {
        const missing = document.createElement("option");
        missing.value = current;
        missing.textContent = kind === "macro" ? current + " (not in this show)" : "Channel " + current + " (not in this show)";
        target.appendChild(missing);
    }
    for (const item of options) {
        const option = document.createElement("option");
        option.value = item.value;
        option.textContent = item.text;
        target.appendChild(option);
    }
    target.value = current;
    filling = false;
}

function showStatus() {
    if (catalog.addressOk === false) {
        status.dataset.kind = "error";
        status.textContent = "The mixer address is not valid";
        return;
    }
    if (!catalog.connected) {
        status.dataset.kind = "error";
        status.textContent = "The mixer is not reachable";
        return;
    }
    status.dataset.kind = "";
    const kind = actionKind();
    if (kind === "all") {
        const count = (catalog.talks || []).length;
        status.textContent = count
            ? "Connected. One press puts every Talk on air. The next takes them all off."
            : "Connected. No talk in this show.";
        return;
    }
    const rows = kind === "macro" ? catalog.macros : kind === "exclusive" ? catalog.exclusives : catalog.talks;
    if (!rows || !rows.length)
        status.textContent = kind === "macro" ? "Connected. No macro with an alias yet." : "Connected. No " + kind + " in this show.";
    else
        status.textContent = "Connected";
}

function pushGlobals() {
    if (filling)
        return;
    clearTimeout(timer);
    timer = setTimeout(() => send("setGlobalSettings", globalSettings()), 300);
}

function pushKey() {
    if (filling)
        return;
    settings = keySettings();
    send("setSettings", settings);
}

host.addEventListener("input", pushGlobals);
port.addEventListener("input", pushGlobals);
runKey.addEventListener("input", pushGlobals);
target.addEventListener("change", pushKey);

function connectElgatoStreamDeckSocket(inPort, inUUID, inRegisterEvent, inInfo, inActionInfo) {
    uuid = inUUID;
    const info = typeof inActionInfo === "string" ? JSON.parse(inActionInfo) : inActionInfo;
    action = info.action || TALK;
    settings = (info.payload && info.payload.settings) || {};
    fillTarget();
    socket = new WebSocket("ws://127.0.0.1:" + inPort);
    socket.onopen = () => {
        socket.send(JSON.stringify({ event: inRegisterEvent, uuid }));
        send("getGlobalSettings");
        send("getSettings");
        send("sendToPlugin", { request: "catalog" });
    };
    socket.onmessage = (message) => {
        let event;
        try {
            event = JSON.parse(message.data);
        } catch (error) {
            return;
        }
        if (event.event === "didReceiveGlobalSettings")
            fillGlobals(event.payload && event.payload.settings);
        else if (event.event === "didReceiveSettings") {
            settings = (event.payload && event.payload.settings) || {};
            fillTarget();
        } else if (event.event === "sendToPropertyInspector") {
            catalog = event.payload || catalog;
            fillTarget();
            showStatus();
        }
    };
}

window.connectElgatoStreamDeckSocket = connectElgatoStreamDeckSocket;

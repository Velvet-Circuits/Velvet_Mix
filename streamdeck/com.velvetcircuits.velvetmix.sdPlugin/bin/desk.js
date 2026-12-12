"use strict";

// What a key shows, and how a press becomes one mixer call. No USB and no
// Stream Deck protocol here: the same rules run in the plugin and in tests.

const TALK_OFF = [138, 34, 34];
const TALK_ON = [31, 163, 74];
const TALK_HELD = [255, 59, 48];
const EXCLUSIVE_OFF = [38, 38, 38];
const EXCLUSIVE_ON = [31, 163, 74];
const MISSING = [22, 24, 22];
const MACRO_FALLBACK = [45, 166, 43];

const TALK_ACTION = "com.velvetcircuits.velvetmix.talk";
const ALL_TALK_ACTION = "com.velvetcircuits.velvetmix.talk-all";
const EXCLUSIVE_ACTION = "com.velvetcircuits.velvetmix.exclusive";
const MACRO_ACTION = "com.velvetcircuits.velvetmix.macro";

function emptyDesk() {
    return {
        connected: false,
        showEnabled: false,
        channels: new Map(),
        elements: new Map(),
        macros: new Map(),
    };
}

function applySnapshot(desk, snapshot) {
    const colors = new Map();
    for (const macro of desk.macros.values())
        colors.set(macro.id, macro.color);
    desk.showEnabled = !!(snapshot.show && snapshot.show.enabled);
    desk.channels = new Map();
    for (const channel of snapshot.channels || [])
        desk.channels.set(channel.id, channel.name || "");
    desk.elements = new Map();
    for (const element of (snapshot.show && snapshot.show.elements) || []) {
        desk.elements.set(element.channel, {
            channel: element.channel,
            role: element.role,
            onAir: !!element.onAir,
            speaking: !!element.speaking,
        });
    }
    desk.macros = new Map();
    for (const macro of snapshot.macros || []) {
        desk.macros.set(macro.id, {
            id: macro.id,
            alias: macro.alias || "",
            name: macro.name || macro.alias || "",
            running: !!macro.running,
            color: colors.get(macro.id) || "",
        });
    }
}

function applyControls(desk, controls) {
    for (const channel of controls.channels || []) {
        if (channel.name != null)
            desk.channels.set(channel.id, channel.name);
    }
    if (controls.show) {
        if (controls.show.enabled != null)
            desk.showEnabled = !!controls.show.enabled;
        for (const patch of controls.show.elements || []) {
            const current = desk.elements.get(patch.channel) || {
                channel: patch.channel,
                role: patch.role || "talk",
                onAir: false,
                speaking: false,
            };
            if (patch.role != null)
                current.role = patch.role;
            if (patch.onAir != null)
                current.onAir = !!patch.onAir;
            if (patch.speaking != null)
                current.speaking = !!patch.speaking;
            desk.elements.set(patch.channel, current);
        }
    }
    for (const macro of controls.macros || []) {
        const current = desk.macros.get(macro.id) || {
            id: macro.id,
            alias: "",
            name: "",
            running: false,
            color: "",
        };
        current.alias = macro.alias || "";
        current.name = macro.name || macro.alias || "";
        current.running = !!macro.running;
        desk.macros.set(macro.id, current);
    }
}

function applyMacroColors(desk, list) {
    const byId = new Map();
    for (const macro of list || [])
        byId.set(macro.id, macro);
    for (const macro of desk.macros.values()) {
        const source = byId.get(macro.id);
        if (!source)
            continue;
        if (source.color)
            macro.color = source.color;
        if (source.name)
            macro.name = source.name;
        if (source.alias)
            macro.alias = source.alias;
    }
}

function exclusiveIsOnAir(desk) {
    if (!desk.showEnabled)
        return false;
    for (const element of desk.elements.values()) {
        if (element.role === "exclusive" && element.onAir)
            return true;
    }
    return false;
}

function elementName(desk, channel) {
    const name = desk.channels.get(channel);
    if (name && String(name).trim())
        return String(name).trim();
    return "Channel " + channel;
}

function missingLook(title) {
    return { title, rgb: MISSING.slice(), lit: false, present: false };
}

function talkLook(desk, channel) {
    const element = desk.elements.get(Number(channel));
    if (!element || element.role !== "talk")
        return missingLook("Talk");
    const title = elementName(desk, element.channel);
    if (!element.onAir)
        return { title, rgb: TALK_OFF.slice(), lit: false, present: true, onAir: false, held: false };
    if (exclusiveIsOnAir(desk))
        return { title, rgb: TALK_HELD.slice(), lit: true, present: true, onAir: true, held: true };
    return { title, rgb: TALK_ON.slice(), lit: true, present: true, onAir: true, held: false };
}

function exclusiveLook(desk, channel) {
    const element = desk.elements.get(Number(channel));
    if (!element || element.role !== "exclusive")
        return missingLook("Exclusive");
    const title = elementName(desk, element.channel);
    if (!element.onAir)
        return { title, rgb: EXCLUSIVE_OFF.slice(), lit: false, present: true, onAir: false };
    return { title, rgb: EXCLUSIVE_ON.slice(), lit: true, present: true, onAir: true };
}

function findMacro(desk, alias) {
    if (!alias)
        return null;
    for (const macro of desk.macros.values()) {
        if (macro.alias === alias)
            return macro;
    }
    return null;
}

function parseColor(text) {
    const raw = String(text || "").trim();
    const hex = raw.startsWith("#") ? raw.slice(1) : raw;
    if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        return [
            Number.parseInt(hex.slice(0, 2), 16),
            Number.parseInt(hex.slice(2, 4), 16),
            Number.parseInt(hex.slice(4, 6), 16),
        ];
    }
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
        return [
            Number.parseInt(hex[0] + hex[0], 16),
            Number.parseInt(hex[1] + hex[1], 16),
            Number.parseInt(hex[2] + hex[2], 16),
        ];
    }
    return null;
}

function dim(rgb) {
    return rgb.map((channel) => Math.round(channel * 0.35));
}

function macroLook(desk, alias) {
    const macro = findMacro(desk, alias);
    if (!macro)
        return missingLook(alias ? String(alias) : "Macro");
    const color = parseColor(macro.color) || MACRO_FALLBACK.slice();
    const title = macro.name || macro.alias || "Macro";
    if (macro.running)
        return { title, rgb: color, lit: true, present: true, running: true };
    return { title, rgb: dim(color), lit: false, present: true, running: false };
}

function talkElements(desk) {
    const list = [];
    for (const element of desk.elements.values()) {
        if (element.role === "talk")
            list.push(element);
    }
    list.sort((left, right) => left.channel - right.channel);
    return list;
}

function allTalkLook(desk) {
    const list = talkElements(desk);
    if (!list.length)
        return missingLook("All Talk");
    const on = list.filter((element) => element.onAir).length;
    if (on === list.length) {
        if (exclusiveIsOnAir(desk))
            return { title: "All Talk", rgb: TALK_HELD.slice(), lit: true, present: true, onAir: true, held: true };
        return { title: "All Talk", rgb: TALK_ON.slice(), lit: true, present: true, onAir: true, held: false };
    }
    if (on === 0)
        return { title: "All Talk", rgb: TALK_OFF.slice(), lit: false, present: true, onAir: false, held: false };
    return { title: on + "/" + list.length, rgb: TALK_OFF.slice(), lit: false, present: true, onAir: false, held: false };
}

function lookFor(desk, action, settings) {
    const stored = settings || {};
    if (action === TALK_ACTION)
        return talkLook(desk, stored.channel);
    if (action === ALL_TALK_ACTION)
        return allTalkLook(desk);
    if (action === EXCLUSIVE_ACTION)
        return exclusiveLook(desk, stored.channel);
    if (action === MACRO_ACTION)
        return macroLook(desk, stored.alias);
    return missingLook("");
}

function showPress(desk, channel, role) {
    const element = desk.elements.get(Number(channel));
    if (!element || element.role !== role)
        return null;
    const wasOn = element.onAir;
    return {
        method: "POST",
        path: "/api/show/elements/" + element.channel + (wasOn ? "/release" : "/take"),
        body: "{}",
        commit() {
            element.onAir = !wasOn;
        },
    };
}

function macroPress(desk, alias, runKey) {
    const macro = findMacro(desk, alias);
    if (!macro || !macro.alias)
        return null;
    const wasRunning = macro.running;
    let path = "/api/" + (wasRunning ? "stop/" : "run/") + encodeURIComponent(macro.alias);
    if (runKey)
        path += "?key=" + encodeURIComponent(runKey);
    return {
        method: "POST",
        path,
        body: "{}",
        commit() {
            macro.running = !wasRunning;
        },
    };
}

function allTalkPress(desk) {
    const list = talkElements(desk);
    if (!list.length)
        return null;
    const allOn = list.every((element) => element.onAir);
    const targets = list.filter((element) => element.onAir === allOn);
    return {
        steps: targets.map((element) => ({
            method: "POST",
            path: "/api/show/elements/" + element.channel + (allOn ? "/release" : "/take"),
            body: "{}",
        })),
        commit() {
            for (const element of targets)
                element.onAir = !allOn;
        },
    };
}

function pressFor(desk, action, settings, runKey) {
    const stored = settings || {};
    if (action === TALK_ACTION)
        return showPress(desk, stored.channel, "talk");
    if (action === ALL_TALK_ACTION)
        return allTalkPress(desk);
    if (action === EXCLUSIVE_ACTION)
        return showPress(desk, stored.channel, "exclusive");
    if (action === MACRO_ACTION)
        return macroPress(desk, stored.alias, runKey);
    return null;
}

function catalog(desk) {
    const talks = [];
    const exclusives = [];
    for (const element of desk.elements.values()) {
        const row = { channel: element.channel, name: elementName(desk, element.channel) };
        if (element.role === "talk")
            talks.push(row);
        else if (element.role === "exclusive")
            exclusives.push(row);
    }
    const byName = (left, right) => left.name.localeCompare(right.name);
    talks.sort(byName);
    exclusives.sort(byName);
    const macros = [];
    for (const macro of desk.macros.values()) {
        if (!macro.alias)
            continue;
        macros.push({ alias: macro.alias, name: macro.name || macro.alias, color: macro.color || "" });
    }
    macros.sort(byName);
    return { connected: desk.connected, talks, exclusives, macros };
}

function mixerBase(settings) {
    const source = settings || {};
    let host = String(source.host == null || String(source.host).trim() === "" ? "127.0.0.1" : source.host).trim();
    host = host.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    let portText = source.port == null || String(source.port).trim() === "" ? "" : String(source.port).trim();
    if (host.startsWith("[")) {
        const end = host.indexOf("]");
        if (end < 0)
            return null;
        if (host[end + 1] === ":") {
            portText = portText || host.slice(end + 2);
            host = host.slice(0, end + 1);
        }
        if (!/^\[[0-9A-Fa-f:]+\]$/.test(host))
            return null;
    } else {
        const colon = host.lastIndexOf(":");
        if (colon > 0 && /^\d+$/.test(host.slice(colon + 1))) {
            portText = portText || host.slice(colon + 1);
            host = host.slice(0, colon);
        }
        if (!/^[A-Za-z0-9.-]+$/.test(host) || host.startsWith(".") || host.endsWith(".") || host.includes(".."))
            return null;
    }
    if (!portText)
        portText = "8765";
    if (!/^\d+$/.test(portText))
        return null;
    const port = Number(portText);
    if (port < 1 || port > 65535)
        return null;
    return { host, port, origin: "http://" + host + ":" + port };
}

function parseSse(block) {
    let event = "message";
    const data = [];
    for (const line of String(block).split("\n")) {
        if (line.startsWith(":"))
            continue;
        if (line.startsWith("event:"))
            event = line.slice(6).trim();
        else if (line.startsWith("data:"))
            data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length)
        return null;
    return { event, data: data.join("\n") };
}

module.exports = {
    TALK_ACTION,
    ALL_TALK_ACTION,
    EXCLUSIVE_ACTION,
    MACRO_ACTION,
    TALK_OFF,
    TALK_ON,
    TALK_HELD,
    EXCLUSIVE_OFF,
    EXCLUSIVE_ON,
    MISSING,
    emptyDesk,
    applySnapshot,
    applyControls,
    applyMacroColors,
    exclusiveIsOnAir,
    lookFor,
    pressFor,
    catalog,
    mixerBase,
    parseSse,
    parseColor,
};

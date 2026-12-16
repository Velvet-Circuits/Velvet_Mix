# Velvet Mix

Realtime broadcast mixer for Linux. The package and the service keep the name `software-audio-mixer`. It runs as a JACK client (including PipeWire’s JACK layer), follows the JACK clock at 48 kHz, and serves a web console from the same process.

It is not a DAW. There is no timeline, no software master, and no native Dante or AES67 transport. A Dante card or any other interface appears when Linux exposes it as an audio device. NDI audio receive and bus send are available only when the program is built with the NDI SDK.

Open the console at `http://127.0.0.1:8765/` (it listens on all interfaces; override the port with `MIX_HTTP_PORT`). Closing the browser does not stop the audio.

## How it works

The audio engine and the page are independent. The JACK callback does not compile the graph, allocate, log, or touch the network. The control thread owns the desk, publishes one ready routing table, and the callback walks that table. A rejected command leaves the previous table active. The callback never sees a half-built graph.

```text
browser  ──HTTP──►  control thread  ──atomics──►  JACK callback
surface (OSC, MIDI, Stream Deck) ──HTTP──►  the same thread
```

The only accepted clock is 48 kHz. The engine has no resampler. If the rate leaves 48000 Hz the callback writes silence and the JACK client is closed. Buffer size is whatever the server chooses: the mix reads and writes the JACK buffers in place.

A Channel and a Bus are mixer objects, each from 1 to 16 lanes wide. An endpoint port (JACK or NDI) is not a lane. A 64-channel interface or a wide NDI stream stays a list of ports. Those ports are chosen in the patch views. They do not become lanes by themselves. A Channel id and a Bus id are stable. Position on the desk is display order only.

Each buffer follows the same path:

1. Active source ports are summed into Channel lanes through the Input Patch, at unity gain.
2. On the lane: delay (0–100 ms), trim (a negative trim inverts phase), meter, equalizer, noise reduction, gate, compressor.
3. Sends and explicit crosspoints sum Channel lanes into Bus lanes. Channel fader and Channel mute apply here, once per connection, not on the Channel buffer. One Send can be pre-fader while another follows the fader, and a Mute Safe Send stays open when the Channel is muted.
4. On the Bus: fader, mute, meter.
5. The Output Patch copies Bus lanes onto destination ports, again at unity. Several contributions into the same port are summed.

The strip meter reads the Channel after delay and trim, before the equalizer, the gate, the compressor, and the fader. A muted Channel still shows what it is receiving. Channel and Bus faders move over about 10 ms. Trim, mute, and Send gain change on a buffer boundary.

The session autosaves to `~/.config/software-audio-mixer/session`. At startup the desk is read before JACK is activated, then the JACK cables that touch this client are restored. The first start without a license opens audio for five days. A license is one signed line for this computer. The expiry date is included, then audio stays open for seven more days. After that, audio stays closed and the console remains available.

NDI, when the build includes it, does not replace the clock. A finder keeps the source list. Received audio is adapted to 48 kHz and appears as endpoint ports, patched like JACK ports. Bus NDI out is that Bus after its fader. `~/.ndi/ndi-config.v1.json` (discovery server, alias, adapter, multicast) is read when the process starts.

## Routing

Three objects are not interchangeable.

| Object | What it is |
| --- | --- |
| Endpoint port | One mono input or output of JACK or NDI. An endpoint may expose many. |
| Channel | One logical mixer input. Delay, trim, processors, fader, mute, and PFL belong here. 1 to 16 lanes. |
| Bus | One logical destination. Fader, mute, meter, and, when it is a cue, the PFL listen. 1 to 16 lanes. |

The 16-lane limit is the width of one Channel or one Bus. It is not the port count of a device, the size of the matrix, or the number of strips.

Routing has three sparse stages. The callback walks only the active connections.

```text
Input Patch     source port  →  Channel lane     unity, several sources sum
Mix             Channel lane →  Bus lane         Send gain, pan, PRE/POST, Mute Safe
Output Patch    Bus lane     →  destination port unity, several buses sum
```

Input Patch and Output Patch have no gain of their own. Level lives on the trim, the faders, and the Sends.

A Send is one logical connection from a Channel to a Bus: one gain, a PRE or POST choice, and a Mute Safe flag. The compiler expands it into lanes. An explicit crosspoint is a separate lane-to-lane connection. Removing the Send does not remove an explicit crosspoint on the same lanes. When both exist, their contributions sum.

PRE is taken after delay and trim and ignores the Channel fader. POST follows the fader. Mute Safe ignores only that Channel’s mute. It does not bypass Send gain, trim, delay, a POST fader, or the destination Bus fader and mute. A new Send is 0 dB, POST, Mute Safe off.

Pan and balance are compiled into the route gains. They do not change the Channel buffer.

```text
mono   → mono     one crosspoint, pan ignored
mono   → stereo   constant-power pan, centre −3 dB
stereo → stereo   balance, centre unity
stereo → mono     each lane at half, after balance
wider than 2      lane i → lane i, no pan
```

PFL does not rewrite a Bus by itself. While any Channel is in PFL, each Bus marked cue drops its program Sends and plays those Channels at the PFL level. The Monitor Bus is a cue that is always armed. It cannot be deleted, renamed, or resized, and it takes no Sends. What the operator hears when nothing is in PFL is drawn on the Monitor page: each cell is a lane of another Bus, heard after that Bus’s fader and mute, summed onto a Monitor lane. A Channel PFL replaces all of it. PFL level, and the choice of PFL (before the fader, mute ignored) or AFL (after the fader and the mute), apply to every cue and to the Monitor.

The Show is an internal stereo source, not a strip. Its elements are Channels taken before the fader and the mute. Talk goes on air with its own switch and, with auto level, is brought toward the level target while it speaks. Background sits underneath and ducks while a Talk is on air. Exclusive (anthem, jingle, spot) takes itself on air and silences everything else. While the Show is off, its elements and the Sends of the SHOW row stay saved, the row is absent from the Mix Matrix, and nothing is produced. While it is on, the SHOW row routes like a Channel.

A graph that does not fit the tables (the practical cap is 16384 crosspoints per stage) is rejected. The previous topology and the previous levels stay. An unreadable session file does the same.

## The console

One page, one view at a time. The bar on the left changes the view. The address hash survives a reload. The top right shows sample rate, buffer period, and JACK load. Levels on the page are in dB (−60 is silence, 0 is unity, +12 is the ceiling). Double-click a level slider to return to 0 dB, or to the factory value when the control is a frequency, a Q, or a threshold.

Select on a strip opens the Channel panel, beside the desk or in its own window. The sections are Gain, EQ, NR, Gate, Comp, Delay, and Sends. Equalizer, gate, and compressor can be copied from one Channel to another. Shared Select, in Setup, publishes the chosen Channel to every browser on this mixer.

### Mixer

The desk. Strip order is display order: Channels and Buses can be mixed. On a Channel, from the top: trim, a meter per lane, fader, mute, PFL, name. The EQ, NR, Gate, and Comp badges report which processors are on. They are not switches. On a Bus: meter, fader, mute, cue. The Monitor has balance instead of cue, because it is already listening whenever a Channel is in PFL.

![Mixer desk, with Comm and Ambient channels, the PGM OUT bus, and the Monitor](docs/screenshots/mixer.png)

### Input Patch

Chooses which source ports feed which Channel lanes. Rows are lanes. Columns are the open port groups (the JACK interface, an NDI receiver). A closed group does not disappear: the Elsewhere column lights a dot when that Channel still receives something from a group that is closed. The connection is unity. Several ports into the same lane sum.

![Input Patch, channels on the left and the US-16x08 and NDI source groups](docs/screenshots/input-patch.png)

### Mix Matrix

The gain of the mix. Columns are Channel lanes, rows are Bus lanes. An empty cell adds a Send. Ctrl+click removes it. The letters distinguish a Send (R), a Mute Safe Send (RS), and an explicit post or pre crosspoint (P, PS). The Monitor has no row: it takes no Sends. While the Show is on, it appears as the SHOW row.

![Mix Matrix into PGM OUT, with Sends and pre crosspoints](docs/screenshots/mix-matrix.png)

### Output Patch

The mirror of the input. Rows are the open destination ports, columns are the Bus lanes. Gain is unity here too, and Elsewhere remembers a connection into a closed group. The Monitor reaches a physical output from this page, like any other Bus.

![Output Patch of PGM OUT and the Monitor onto the interface](docs/screenshots/output-patch.png)

### Monitor

What the control room hears when no Channel is in PFL. Rows are Monitor lanes, columns are the lanes of the other Buses, already after that Bus’s fader and mute. Several cells on one row sum. PFL level and the PFL / AFL switch sit at the top of the page. A Channel PFL interrupts this grid on every cue and on the Monitor.

![Monitor page, with the PFL level and the grid onto PGM OUT](docs/screenshots/monitor.png)

### Show Builder

Builds the four-lane SHOW source. Lanes 1–2 are the program: Talk, Background, and Exclusive. Lanes 3–4 are clean: Background and Exclusive, with Background at level until an Exclusive is on air. Each element has its own Channel, level, pan, and on-air switch. Attack, release, priority, and the program-pair duck live under Timings & depths. While the Show is off, the page says so: the elements remain, the SHOW row is not on the matrix, and nothing is produced.

Take and Release are `POST /api/show/elements/<id>/take` and `POST /api/show/elements/<id>/release`. The same two paths accept GET. `<id>` is the channel id printed on the strip: `CH 05` is `5`. The Channel must already be an element of the Show.

![Show Builder off, with the Talk, Background, and Exclusive roles](docs/screenshots/show-builder.png)

### Macro Editor and Macro Player

A macro is a list of steps run in order: mute, a fader or Send move with a fade, a Show element take, a wait, or starting and stopping another macro. Build it in the editor and fire it from the player pads, or from outside with `GET /api/run/<alias>`. An alias is lowercase letters, digits, `_`, and `-`. When `MIX_RUN_KEY` is set, that start requires `?key=`.

![Macro Editor, with the macro list and the step to add](docs/screenshots/macro-editor.png)

![Macro Player, the pads that start macros](docs/screenshots/macro-player.png)

### Setup

System selects the main audio interface and, when needed, a second playback-only interface for headphones or speakers. The same page holds the meter scale (EBU −18 or SMPTE −20, a drawing mark only), the license, session save, the JACK port counts, the buffer period, and Remote controls. Port counts apply on the next restart. The period applies live. Remote controls is how many control-surface connections stay open at once: the default is 2 and the maximum is 8. Each extra connection copies faders, buttons, and meters on the control thread, so a busy desk pays for it in CPU and in the chance of a late buffer. NDI In lists discovered sources and connected streams. NDI Settings writes the discovery file, which is read on the next start. Strips creates, renames, resizes, and colours Channels and Buses.

![System setup: the US-16x08 interface, the UACDemo monitor, and JACK status](docs/screenshots/setup.png)

## Velvet Mix Control

The launcher is Velvet Mix Control Surfaces. The program is `mix-surface`, separate from the mixer. It speaks MIDI and Mackie to the surfaces plugged into its own computer, and it drives Velvet Mix over HTTP. OSC and Stream Deck use the same process. The page is `http://127.0.0.1:8766/` on that computer. A browser on another machine cannot open it: the setup server listens on the loopback interface.

The mixer address is the host and port in the bar. The default is `127.0.0.1:8765`. Each surface is MIDI or Mackie. Strips from the mixer are assigned onto the selected surface. MIDI Mapping learns a fader, trim, mute, solo, or select from the next message that surface sends. Save and apply writes the layout. Export and Import save that layout to a file and load it back; Save and apply is still required to use an imported file. Powering a surface on restores each fader and trim from the mixer. A control still at the bottom does not move the channel until it reaches that value. Match mixer order puts the current mixer strips on the slots and leaves the MIDI on each slot. Check for updates replaces the `Velvet_Mix_Surface` package when a newer release is published. The mixer keeps running.

![Velvet Mix Control. The X-TOUCH COMPACT is set to MIDI, with strips assigned and Learn open on Comm 1.](docs/screenshots/control-surfaces.png)

## Install

Version 1.0.37 ships as a Debian package for Ubuntu 26.04 (amd64). The installer brings the dependencies: PipeWire, its JACK layer, WirePlumber, and, in the published package, the NDI runtime `libndi.so.6`. Releases are at <https://github.com/Velvet-Circuits/Velvet_Mix/releases>.

```bash
tar xzf Velvet_Mix-1.0.37-linux-amd64.tar.gz
cd Velvet_Mix-1.0.37-linux-amd64
./install.sh
```

`--linger` starts the mixer at boot, without a graphical login. `--no-autostart` does not start it at login. `--ndi-runtime FILE` replaces the bundled `libndi.so.6`. `./uninstall.sh` removes the mixer and mix-surface, and leaves the session in `~/.config/software-audio-mixer`.

The same installer installs mix-surface. Its page is `http://127.0.0.1:8766/`. A computer that should run the control surfaces without the mixer uses the other archive:

```bash
tar xzf Velvet_Mix_Surface-1.0.37-linux-amd64.tar.gz
cd Velvet_Mix_Surface-1.0.37-linux-amd64
./install-surface.sh
```

Set the mixer address in the application bar. `./uninstall-surface.sh` removes only mix-surface and leaves Velvet Mix installed. Details are in `docs/CONTROL_SURFACES.md`.

Without a desktop, open the console from another computer at `http://<server-address>:8765/`. Open TCP port 8765. The tray and the launcher icon appear only when a graphical session is present.

A source build needs a C++20 toolchain, CMake, and JACK. NDI stays off unless the SDK is passed. Without it, the program reports that discovery is not available.

```bash
cmake -S . -B build -DJUCE_PATH=/path/to/JUCE -DCMAKE_BUILD_TYPE=Release \
  -DMIX_ENABLE_NDI=ON -DMIX_NDI_SDK_PATH="/path/to/NDI SDK for Linux"
cmake --build build --target software-audio-mixer
MIX_NDI_RUNTIME="/path/to/libndi.so.6" pw-jack ./build/software-audio-mixer
```

| Variable | Role |
| --- | --- |
| `MIX_HTTP_PORT` | Console port, default `8765` |
| `MIX_JACK_CLIENT` | Exact JACK client name |
| `MIX_NDI_RUNTIME` | Path to `libndi.so.6` |
| `MIX_RUN_KEY` | Key required by `/api/run` and `/api/stop` |
| `NDI_CONFIG_DIR` | Directory for `ndi-config.v1.json`, default `~/.ndi` |

The installed service is `systemctl --user start|stop software-audio-mixer.service`. Its log is `journalctl --user -u software-audio-mixer`.

OSC, MIDI, Mackie, and Stream Deck are not part of the engine. Velvet Mix Control (`mix-surface`) translates them. The page is described above. Details are in `docs/CONTROL_SURFACES.md`.

Longer design notes: `docs/ARCHITECTURE.md`, `docs/CHANNELS_NDI_ROUTING.md`, `docs/HARDWARE_DEVICE.md`, `docs/UI.md`.

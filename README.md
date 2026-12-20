# 🔥 Open Firenet Installer

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-green.svg)](#downloads--releases)
[![Rust](https://img.shields.io/badge/language-Rust-orange.svg)](https://www.rust-lang.org/)
[![Tauri](https://img.shields.io/badge/built%20with-Tauri%20v2-24C8D8.svg)](https://tauri.app/)

**Open Firenet Installer** is the universal, cross-platform desktop GUI & CLI assistant to discover, flash, configure, and wirelessly update your **Open Firenet** dongle (the open-source ESP32-S3 replacement for the proprietary RIKA Firenet module).

Unlike WebSerial solutions (ESP Web Tools) that **fail completely on Mozilla Firefox and Apple Safari**, Open Firenet Installer runs natively across **Windows**, **macOS** (Apple Silicon & Intel), and **Linux** as a single, self-contained executable with zero external runtime dependencies (no Python or esptool installation needed).

---

## 📸 Screenshots

### 1. Automatic Stove Discovery & Status Dashboard
Instant discovery of your stove on the local network via mDNS (`open-firenet.local`) and subnet probing, displaying live operation state, firmware version, and Wi-Fi signal quality.

![Automatic Stove Discovery](docs/screenshots/dashboard-scan.png)

---

### 2. Over-the-Air Wireless Update (OTA)
Remotely upgrade your dongle straight from your sofa without ever having to unplug it from your stove. Includes real-time progress reporting, automatic reboot detection, and online confirmation.

![Wireless OTA Update](docs/screenshots/ota-update.png)

---

### 3. USB Serial Flasher (First Installation & Update)
Tells you when a dongle is plugged in, reads it, and preselects the right mode: **First installation** for a new ESP32-S3 (writes everything, then takes you to the Wi-Fi setup) or **Update** for one that already runs Open Firenet (keeps the Wi-Fi and the settings).

![USB Serial Flasher](docs/screenshots/usb-flasher.png)

---

### 4. Guided Wi-Fi Configuration
Easily provision your home Wi-Fi SSID and password directly over USB serial without manual AT commands.

![Wi-Fi Configuration](docs/screenshots/wifi-setup.png)

---

### 5. Official GitHub Releases & Cryptographic Verification
Browse official stable releases and pre-releases, download binaries automatically, and verify authenticity via **Minisign** cryptographic signatures and SHA-256 checksums.

![Official GitHub Releases](docs/screenshots/releases.png)

---

### 6. Heating Cycle Recorder
Records what the stove reports during a heating cycle to a file you can attach to an issue. The stove is only read; the file holds neither your Wi-Fi name nor your addresses.

![Heating Cycle Recorder](docs/screenshots/record.png)

---

## ✨ Key Features

- **🔍 Automatic Network Discovery**: Detects your stove in seconds via mDNS and active subnet probing. Retrieves live stove model (*DOMO*, *INDUO*, etc.), operating status, IP address, and signal strength.
- **📡 Pure Rust ArduinoOTA Wireless Flasher**: Built-in, high-speed pure Rust OTA client eliminating Python or external script requirements. Automatically polls for the device to restart and come back online.
- **⚡ USB Serial Flasher with Two Modes, Chosen for You**: the installer reads the dongle you plug in (chip, flash size, partition table) and preselects the right mode.
  - **First installation** (offset `0x0000`): Flashes a complete image onto a new ESP32-S3, or one holding something else, and then takes you to the Wi-Fi setup.
  - **Update** (offset `0x10000`): Updates the firmware while preserving your stored Wi-Fi credentials and configuration.
- **🧠 PSRAM Boards**: when it probes the dongle (over USB, or over Wi-Fi before a wireless update), the installer detects its PSRAM. A board with 8 or 16 MB of octal PSRAM gets the PSRAM build of the firmware, other boards the standard build. Boards with 2 MB of quad PSRAM (such as the ESP32-S3FH4R2) keep the standard build, and the installer says so. When a release has no PSRAM build, the installer says so and uses the standard build.
- **📂 Local Firmware Check**: a `.bin` file chosen on the computer is read before flashing: the installer warns when it is not an ESP32 firmware image, when it needs PSRAM that the board does not have, or when it is a standard build for a PSRAM board.
- **🔒 Cryptographic Integrity & Security**: Official firmware binaries are verified using **Minisign** digital signatures against the official Open Firenet community public key before flashing.
- **📶 Guided USB Wi-Fi Setup**: Provision Wi-Fi credentials over serial with a single click or terminal command. The installer waits for the dongle's confirmation.
- **🔑 Dongle Password** (dongle firmware 4.0 or later): set or remove, over USB, a password that the dongle then asks for at each wireless update and, since firmware 6.0, on its web page and its API (user name `admin`). The installer asks for it when the dongle has one, for an update or a recording.
- **📈 Heating Cycle Recorder**: records what the stove reports during a heating cycle to a file, to attach to an issue. The stove is only read.
- **🆕 Update Notice**: the window tells when a newer installer is available.
- **🧾 Journal for a Report**: the window saves, on request, a file of what the installer did (each step of its exchanges with the dongle, each failure with the system's error code), to attach to a report. The Wi-Fi name and the passwords are masked. On the command line, `--debug` prints it as it goes.
- **📟 Embedded Serial Monitor**: Monitor live stove UART dialogue frames and boot logs directly inside your terminal.
- **🌐 Multilingual**: Built-in support for **English**, **French**, **German**, **Italian** and **Spanish**.
- **🖥️ Dual Mode (GUI & CLI)**: Automatically launches a sleek, modern Tauri graphical interface in desktop environments, or falls back to an interactive menu / command-line tool in headless/SSH setups.

---

## 📥 Downloads & Releases

Pre-compiled standalone binaries and packages are available on the [**GitHub Releases**](https://github.com/openfirenet/open-firenet-installer/releases) page:

| Operating System & Architecture | Binary / Package Name | Description |
|---|---|---|
| **Linux (Universal)** | `open-firenet-installer-linux-x86_64.AppImage` | Universal AppImage (All Linux distros, self-contained) |
| **Linux (Debian / Ubuntu / Mint)** | `open-firenet-installer-linux-amd64.deb` | Native Debian package (Desktop integration & icons) |
| **Linux (CLI / Raw ELF)** | `open-firenet-installer-linux-x86_64` | Standalone ELF 64-bit executable |
| **Windows (x86_64)** | `open-firenet-installer-windows-x86_64.exe` | Standalone `.exe` executable |
| **macOS Apple Silicon (M1/M2/M3/M4)** | `open-firenet-installer-macos-arm64.dmg` | Disk image with the app (recommended) |
| **macOS Intel (x86_64)** | `open-firenet-installer-macos-x86_64.dmg` | Disk image with the app (recommended) |
| **macOS Apple Silicon (M1/M2/M3/M4)** | `open-firenet-installer-macos-arm64` | Standalone Mach-O arm64 |
| **macOS Intel (x86_64)** | `open-firenet-installer-macos-x86_64` | Standalone Mach-O x86_64 |

The Linux builds need glibc 2.35 or later (Ubuntu 22.04, Debian 12, Linux Mint 21 or later).

> [!IMPORTANT]
> **Your computer may warn you at the first start.** The installer is not signed with a paid publisher certificate, so Windows and macOS do not know it. This is expected.
> - **Windows**: on the blue "Windows protected your PC" screen (Microsoft Defender SmartScreen), click **More info**, then **Run anyway**.
> - **macOS**: open the `.dmg` file and drag **Open Firenet Installer** into **Applications**. At the first start, if macOS says it cannot be opened or that its developer cannot be verified, open **System Settings > Privacy & Security** and click **Open Anyway**. The plain programs (without `.dmg`) are still published: make them executable in the Terminal (`chmod +x open-firenet-installer-macos-arm64`) before starting them.
>
> To check that the file is the genuine one, compare its SHA-256 with the `SHA256SUMS` file published with each release.

> [!TIP]
> **Linux users**: Ensure your user belongs to the `dialout` or `uucp` group to access USB serial ports:
> ```bash
> sudo usermod -aG dialout $USER
> # Log out and log back in for changes to take effect
> ```

> [!NOTE]
> **Native USB boards (M5Stamp S3, Seeed Studio XIAO ESP32-S3)**:
> - **Bootloader entry**: If connection to the serial port fails, hold down the physical **BOOT** button while plugging in the USB cable to enter the Espressif ROM download mode.
> - **Post-flash restart**: Boards without a dedicated USB-to-UART chip cannot be reset automatically over USB DTR/RTS. Press the physical **RESET** button on the board once flashing completes to launch Open Firenet.
> - **Wi-Fi alternative**: On boards without a hardware UART bridge, you can also configure Wi-Fi by connecting directly to the fallback access point **`Open-Firenet-Setup`** (`192.168.4.1`).

---

## 🚀 Usage

### Graphical User Interface (GUI - Recommended)

Simply double-click the downloaded executable on Windows, macOS, or Linux (or execute from terminal):

```bash
./open-firenet-installer
```

- **Interactive Dashboard**: View stove connection, temperature status, and firmware version.
- **1-Click Actions**: Launch the web interface, trigger wireless updates, or flash firmware with safety confirmation prompts.

---

### Interactive Terminal Menu (`--cli`)

For SSH remote sessions, headless servers, or terminal enthusiasts:

```bash
./open-firenet-installer --cli
```

The menu follows the system's language; `--lang` (`fr`, `en`, `de`, `it` or `es`) chooses another one, and entry 8 switches it while the menu is open.

```text
╔═══════════════════════════════════════════════════════════════╗
║                 🔥  OPEN-FIRENET INSTALLER  🔥                ║
║       Cross-platform USB flashing and update assistant        ║
╚═══════════════════════════════════════════════════════════════╝

? What would you like to do?
❯ 🔍 1. Scan local network (discover dongle & stove status)
  ⚡ 2. Flash dongle via USB (first flash / reinstall)
  📡 3. Update dongle remotely via Wi-Fi (OTA)
  📶 4. Configure dongle Wi-Fi (via USB Serial)
  📦 5. Browse GitHub versions (releases & pre-releases)
  📟 6. Serial Monitor (view stove logs live)
  🚪 7. Quit
  🌐 8. Switch Language / Changer de langue
```

---

### Direct Scriptable CLI Commands

For automation scripts or advanced users:

```bash
# Scan the local network for Open Firenet dongles
open-firenet-installer scan

# Scan a specific subnet
open-firenet-installer scan --subnet 192.168.1

# Flash a dongle over USB (auto-selects or specify port)
open-firenet-installer flash --port /dev/ttyACM0

# Flash a specific local binary file
open-firenet-installer flash --file ./open-firenet-factory.bin

# Wirelessly update a dongle over Wi-Fi (OTA)
open-firenet-installer ota --ip 192.168.1.93

# Wirelessly update specifying an official GitHub release
open-firenet-installer ota --ip 192.168.1.93 --release v5.4.0

# Wirelessly update a dongle that has an update password (asked for when left out)
open-firenet-installer ota --ip 192.168.1.93 --password <password>

# List the releases published on GitHub
open-firenet-installer list-releases

# Configure Wi-Fi credentials over USB serial
open-firenet-installer wifi-setup --port /dev/ttyACM0

# Set or remove the dongle's password over USB serial (an empty password removes it)
open-firenet-installer ota-password --port /dev/ttyACM0

# Look at the dongle plugged in over USB, without writing to it (chip, flash size, partition table)
open-firenet-installer probe --port /dev/ttyACM0

# Record a heating cycle of the stove to a file (the stove is only read)
open-firenet-installer record --ip 192.168.1.93 --minutes 120

# Launch serial monitor at 115200 baud
open-firenet-installer monitor --port /dev/ttyACM0
```

---

## 🌐 Network Requirements (Discovery & Wireless OTA)

Discovery and wireless updates are designed for a home network where the computer and the dongle are on the **same subnet**. On segmented networks (VLANs, guest Wi-Fi, port security, strict firewalls), they may not work out of the box:

- **Discovery** queries mDNS (`open-firenet.local`) and probes the computer's own subnet (`x.x.x.1`–`x.x.x.254`) over HTTP (port 80). A dongle on another subnet is not found automatically; use its IP address directly (e.g. `ota --ip 192.168.20.15`).
- **Wireless OTA** works in both directions:
  1. the installer sends an invitation to the dongle on **UDP port 3232**;
  2. the dongle then **connects back to the computer over TCP**, on a random port opened by the installer, to download the firmware (it must succeed within 12 seconds).

  The second step is the one usually blocked: the dongle must be allowed to open a connection to the computer, and the computer's firewall must accept incoming connections from the local network.

If an update fails with a timeout, put the computer on the same subnet as the dongle (or allow the traffic above), or update over USB instead.

---

## 🛠️ Building from Source

### Prerequisites

- [**Rust toolchain**](https://rustup.rs/) ($\ge$ 1.85)
- [**Node.js**](https://nodejs.org/) ($\ge$ 20 or 22)
- **Linux build dependencies** (Ubuntu/Debian):
  ```bash
  sudo apt-get install -y libwebkit2gtk-4.1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libudev-dev pkg-config
  ```

### Build Steps

```bash
# 1. Clone repository
git clone https://github.com/openfirenet/open-firenet-installer.git
cd open-firenet-installer

# 2. Install frontend dependencies and build assets
npm install
npm run build

# 3. Build optimized release binary
cargo build --release

# The compiled standalone binary is located at:
./target/release/open-firenet-installer
```

---

## 🔒 Security & Privacy

- **100% Privacy First**: No telemetry, no tracking, and no external analytics.
- **Cryptographic Validation**: All GitHub firmware assets are verified with SHA-256 and Minisign signatures before flashing.
- **Local Network Operations**: Network scans and updates operate strictly within your local Wi-Fi / LAN network.

---

## 📄 License

Distributed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [LICENSE](LICENSE) for full details.

# Changelog

## v1.15.0 (2026-12-21)

### New
- Dongle password: the update password now also protects the dongle's page and API from dongle firmware 6.0 (user name `admin`). The installer finds a protected dongle on the network, and asks for its password for an update or a recording (new field in the Record tab). (openfirenet/open-firenet#183)

### Fixes
- Command line: the help of `--lang` now lists Spanish (`es`), which the installer already accepted.

## v1.14.1 (2026-12-02)

### Fixes
- Linux: the AppImage, the .deb package and the plain program did not start on systems older than a few months, such as Linux Mint 22 or Ubuntu 24.04 ("GLIBC_2.43 not found"). They are now built to run on Ubuntu 22.04, Debian 12, Linux Mint 21 and later. (#163)
- Linux: on computers whose processor is older than about 2013 (no AVX2), the installer crashed with "Illegal instruction" as soon as it connected to GitHub, for example to list the releases. (#163)

## v1.14.0 (2026-11-16)

### New
- macOS: the installer is also published as a disk image (`.dmg`) for Apple Silicon and Intel Macs. Open it and drag the app into Applications: no need for the Terminal anymore. The plain programs are still published. By @openfirenet.

## v1.13.0 (2026-11-15)

### New
- Automatic detection of boards with octal PSRAM (8 or 16 MB) when probing over USB or Wi-Fi, displaying PSRAM status and selecting the matching firmware binary (standard or PSRAM) for installations and updates. If an older release does not contain a PSRAM build, the installer informs the user and falls back to the standard binary. Boards with quad PSRAM (2 MB, such as the ESP32-S3FH4R2 chips) are not supported by the PSRAM build: the installer says so and installs the standard build. By @openfirenet.
- Local firmware inspection: when selecting a local .bin file, the installer inspects its binary content to detect if it was compiled for ESP32-S3 and with PSRAM support, alerting the user if an incompatible binary is selected. By @openfirenet.
- Custom styled dropdown menus matching the application theme for serial ports and release selections. By @openfirenet.
- The installer is available in Spanish, in the window and on the command line. By @guillaumeparis2000. (#40)

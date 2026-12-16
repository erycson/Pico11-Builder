# Changelog

All notable changes to **Pico11 ISO Builder** are documented in this file.

## [v0.1.3] - 2026-12-16

### Changed
- **Generic mode keeps 12 more inbox wired Ethernet drivers** (Realtek, ASIX USB, Killer, Intel 82567, Broadcom, Marvell Yukon, JMicron and RNDIS), about 6 MB.

### Fixed
- Docs no longer say VirtIO is included: it does not ship with Windows.

## [v0.1.2] - 2026-12-15

### Fixed
- **Setup failed with "Windows could not complete the installation":** the build deleted `\Windows\UUS`, which `wuapi.dll` needs; `msoobe.exe` crashed with `0xc0000409` during first-run setup.
- **`RamTrim.exe` error on the Explorer desktop (`VCRUNTIME140.dll` not found):** `RamTrim.exe` and `NoOp.exe` are now linked with a static CRT.

### Added
- **Protected base:** `PROTECTED_PATHS` in `iso-engine.mjs` lists what no cut may delete; the build stops if one tries. `PROTECTED_SERVICES` lists services `SetupComplete.cmd` must never disable.

## [v0.1.1] - 2026-12-07

### Added & Changed
- **Published `RamTrim.exe` &amp; `NoOp.exe` Rust Source Code:** added [`src/bin/ramtrim.rs`](src/bin/ramtrim.rs) and [`src/bin/noop.rs`](src/bin/noop.rs) directly in the repository and removed pre-compiled binaries from Git tracking.
- **Built from Source in CI &amp; Releases:** `.github/workflows/ci.yml` and `.github/workflows/release.yml` now compile `Pico11-Builder.exe`, `RamTrim.exe`, and `NoOp.exe` from Rust source in a single `cargo build --release --bins` step. Running `iso-engine.mjs` directly from source also compiles them with `rustc` on-demand if missing.
- **Optional `RamTrim.exe` Toggle:** added an explicit **Include RamTrim.exe** toggle in the UI and `--ramtrim=true|false` CLI flag in `iso-engine.mjs` so users can build images without `RamTrim.exe` (e.g., relying on `PicoShell`'s built-in `SetProcessWorkingSetSize`).

## [v0.1.0] - 2026-12-06

First official release of **Pico11 ISO Builder (`Pico11-Builder.exe`)**.

### Added
- **Native Fluent Dark Desktop App (`Pico11-Builder.exe`)** built with React + Tailwind CSS v3 on [Ract v0.1.0](https://github.com/erycson/ract/releases/tag/v0.1.0) (`backend-win32-gdi` + in-memory native bridge), complete with embedded multi-resolution Windows `.ico` icon in Explorer, taskbar, and titlebar.
- **Bundled `PicoShell.exe v0.1.0`:** ships synced with the first stable release of Pico11 Shell (official Windows 11 icons &amp; logo, 144 FPS Win32 input engine, dynamic Windows Registry context menus, and trimmed-OS DLL compatibility).
- **Fast `<1s` ISO Detection &amp; Compatibility Check:** inspects official Windows 11 x64 ISOs (`install.wim` / `install.esd`), displays build/arch/language/size, and warns via modal if an ISO is incompatible.
- **Optimization Profile Controls:**
  - Graphical Shell switcher: **PicoShell** (ultra-light native shell) or **Explorer**.
  - Toggleable **Microsoft Edge**, **Windows Defender**, **Dynamic Pagefile (256 MB + RamTrim)**, **All Drivers vs. Generic Drivers only**, and **TPM 2.0 / Secure Boot / RAM bypass + local account**.
- **Windows 11 24H2 Bootable ISO Engine (`iso-engine.mjs`):**
  - Preserves `Winre.wim` for clean Setup extraction, automates local account `Pico11` + OOBE bypass via `autounattend.xml`, trims `WinSxS` and non-generic drivers safely, bundles VC++ runtime DLLs for clean installs, and removes `SystemApps` post-Setup via `SetupComplete.cmd`.
  - Produces UEFI + BIOS bootable LZMS-compressed ISOs (~3.39 GB minimal).
- **PicoShell Auto-Download Hook:** `pico11.config.json` supports pulling the latest `PicoShell.exe` directly from GitHub Releases.
- **Automated GitHub Actions Release Workflow** with SHA-256 checksums.

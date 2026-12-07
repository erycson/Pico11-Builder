<p align="center">
  <img src="assets/pico11-builder-logo.png" alt="Pico11 Builder Logo" width="520" />
</p>

<p align="center">
  <a href="https://erycson.github.io/pico11-builder/">Website</a> |
  <a href="https://erycson.github.io/pico11-builder/docs.html">Documentation</a> |
  <a href="https://erycson.github.io/pico11-shell/">Pico11 Shell</a> |
  <a href="https://github.com/erycson/pico11-builder/releases/tag/v0.1.0">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/erycson/pico11-builder/actions/workflows/release.yml">
    <img src="https://github.com/erycson/pico11-builder/actions/workflows/release.yml/badge.svg" alt="Build Status" />
  </a>
  <a href="https://github.com/erycson/pico11-builder/releases/tag/v0.1.1">
    <img src="https://img.shields.io/badge/release-v0.1.1-22d3ee" alt="Release v0.1.1" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" />
  </a>
  <a href="https://github.com/erycson/ract">
    <img src="https://img.shields.io/badge/powered%20by-Ract%20v0.1.0-orange" alt="Powered by Ract v0.1.0" />
  </a>
</p>

**Native Windows 11 ISO Builder — trims bloatware, WinSxS and non-generic drivers, injects [PicoShell v0.1.0](https://github.com/erycson/pico11-shell) &amp; RamTrim, and builds bootable UEFI + BIOS ISOs (~3.39 GB) from any official Microsoft Windows 11 x64 ISO.**

---

## Screenshot (`v0.1.0`)

<p align="center">
  <img src="assets/builder.png" alt="Pico11 ISO Builder v0.1.0 Native Desktop App" width="760" />
</p>

## What Pico11 ISO Builder Does (`v0.1.0`)

- **Native Fluent Dark Desktop App (`Pico11-Builder.exe`)** built with React + Tailwind CSS v3 on [Ract v0.1.0](https://github.com/erycson/ract) (`backend-win32-gdi`, zero WebView, embedded multi-resolution `.ico`).
- **Fast `<1s` ISO Compatibility Check:** inspects official Windows 11 x64 ISOs (`install.wim` / `install.esd`), displays build/arch/language/size, and blocks incompatible media safely.
- **Full Deterministic Optimization Profile:**
  - **Shell Gráfico:** `PicoShell v0.1.0` (ultra-light native shell) or classic Windows `Explorer`.
  - **Microsoft Edge:** keep or remove.
  - **Windows Defender:** keep (with working signature updates &amp; scans) or remove.
  - **Dynamic Pagefile (256 MB)** and optional **Include RamTrim.exe** (`src/bin/ramtrim.rs`, `--ramtrim=false` to omit): keeps idle Windows 11 RAM around ~154–175 MB or relies solely on PicoShell's built-in `SetProcessWorkingSetSize`.
  - **Built from Source:** `Pico11-Builder.exe`, `RamTrim.exe` (`src/bin/ramtrim.rs`), and `NoOp.exe` (`src/bin/noop.rs`) are all compiled directly from Rust source in CI/Releases.
  - **Drivers:** generic essentials only (~620 non-generic packages removed, ~520 MB saved) or full DriverStore.
  - **Bypass TPM 2.0, Secure Boot &amp; RAM** + automated local account `Pico11` (`autounattend.xml`).
- **Auto-download latest `PicoShell.exe`** from GitHub Releases via `pico11.config.json`.
- **UEFI + Legacy BIOS Bootable Output:** produces LZMS-compressed bootable ISOs (~3.39 GB minimal) ready for Rufus, Ventoy, QEMU, or VMware.

## What Pico11 ISO Builder Does NOT Do (`v0.1.0` Scope)

- **Does not distribute Microsoft Windows binaries or product keys:** you must supply your own official Microsoft Windows 11 x64 ISO and valid license.
- **Does not support Windows 10 or ARM64 ISOs:** targets official Windows 11 23H2/24H2 x64 images only.
- **Does not perform in-place upgrades of an existing OS:** outputs a clean-install bootable ISO (ideal for VMs, low-RAM laptops, and dedicated installs).
- **Generic Driver Mode Caveat:** turning *Incluir Todos os Drivers* **OFF** strips vendor-specific OEM drivers (Wi-Fi/GPU/printer) to save space; keep it **ON** if installing on bare-metal laptops without Ethernet.

---

## Build from Source

```powershell
# 1. Build Tailwind CSS
npm install
npm run build:css

# 2. Build native Win32 GDI executable + RamTrim & NoOp via Ract v0.1.0
$env:RUSTFLAGS = "-C link-arg=/STACK:16777216"
cargo build --release --no-default-features --features backend-win32-gdi --bins
```

## License

MIT © [Erycson](https://github.com/erycson)

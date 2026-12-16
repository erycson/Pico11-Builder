import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = path.join(__dirname, "tools");
const ASSETS = path.join(__dirname, "assets");
const SRC_BIN = path.join(__dirname, "src", "bin");

const SEVEN_ZIP = path.join(TOOLS, "7z.exe");
const WIMLIB = path.join(TOOLS, "wimlib-imagex.exe");
const MKISOFS = path.join(TOOLS, "mkisofs.exe");
const CONFIG_PATH = path.join(__dirname, "pico11.config.json");

export async function inspectIso(isoPath) {
  if (!isoPath || !fs.existsSync(isoPath)) {
    return { compatible: false, reason: "Arquivo ISO nao encontrado.", version: "", sizeGB: "" };
  }
  const sizeGB = (fs.statSync(isoPath).size / (1024 * 1024 * 1024)).toFixed(2);
  try {
    const { stdout } = await runTool(SEVEN_ZIP, [
      "l", isoPath,
      "sources\\install.wim", "sources\\install.esd", "sources\\boot.wim",
      "sources\\lang.ini", "sources\\setuphost.exe", "efi\\boot\\bootx64.efi",
    ]);
    const hasWim = /sources\\install\.wim/i.test(stdout);
    const hasEsd = /sources\\install\.esd/i.test(stdout);
    const hasBoot = /sources\\boot\.wim/i.test(stdout);
    const isX64 = /efi\\boot\\bootx64\.efi/i.test(stdout) || /X64FRE/i.test(stdout);

    if (!hasWim && !hasEsd) {
      return {
        compatible: false,
        version: "ISO nao-Windows",
        sizeGB,
        reason: "Esta ISO nao contem sources\\install.wim nem sources\\install.esd. Selecione uma ISO oficial do Windows 11 x64.",
      };
    }
    if (!hasBoot) {
      return {
        compatible: false,
        version: "ISO incompleta",
        sizeGB,
        reason: "Arquivo sources\\boot.wim nao encontrado na ISO.",
      };
    }
    if (!isX64) {
      return {
        compatible: false,
        version: "Arquitetura nao suportada",
        sizeGB,
        reason: "O Pico11 suporta apenas ISOs do Windows 11 64 bits (x64).",
      };
    }

    // Read language from sources\lang.ini
    let lang = "";
    try {
      const lRes = await runTool(SEVEN_ZIP, ["e", "-so", isoPath, "sources\\lang.ini"]);
      const mLang = lRes.stdout.match(/^\s*([a-z]{2}-[a-z]{2})\s*=/im);
      if (mLang) lang = mLang[1].toUpperCase();
    } catch {}

    // Extract small setuphost.exe (900 KB) to read exact Windows build number (10.0.XXXXX)
    let buildNum = 0;
    let verStr = "";
    const tmpDir = path.join(path.dirname(isoPath), `_pico_probe_${Date.now()}`);
    try {
      fs.mkdirSync(tmpDir, { recursive: true });
      await runTool(SEVEN_ZIP, ["e", "-y", isoPath, "sources\\setuphost.exe", `-o${tmpDir}`]);
      const shPath = path.join(tmpDir, "setuphost.exe");
      if (fs.existsSync(shPath)) {
        const buf = fs.readFileSync(shPath);
        // UTF-16LE ProductVersion pattern: "10.0.26300"
        const u16 = buf.toString("utf16le");
        const mVer = u16.match(/10\.0\.(\d{5})(?:\.(\d+))?/);
        if (mVer) {
          buildNum = parseInt(mVer[1], 10);
          verStr = mVer[0];
        }
      }
    } catch {} finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }

    const fmt = hasWim ? "install.wim" : "install.esd";
    if (buildNum > 0 && buildNum < 22000) {
      return {
        compatible: false,
        version: `Windows 10 (Build ${buildNum})`,
        sizeGB,
        reason: `Detectado Windows 10 (Build ${buildNum}). O Pico11 requer uma ISO do Windows 11 x64 (Build 22000 ou superior).`,
      };
    }

    const buildLabel = buildNum > 0 ? `Build ${buildNum}` : "Windows 11";
    const parts = [`Windows 11 (${buildLabel}`, "x64"];
    if (lang) parts.push(lang);
    const version = parts.join(" \u2022 ") + `) \u2022 ${fmt}`;
    return { compatible: true, version, build: buildNum, lang, format: fmt, sizeGB, reason: "" };
  } catch (err) {
    return {
      compatible: false,
      version: "Arquivo invalido",
      sizeGB,
      reason: `Nao foi possivel ler a ISO selecionada (${err.message}).`,
    };
  }
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch {
    return {
      picoshellRepo: "erycson/pico11-shell",
      picoshellAssetName: "PicoShell.exe",
      picoshellFallbackLocal: true,
    };
  }
}

async function resolvePicoShellExe(onLog) {
  const cfg = loadConfig();
  const repo = (cfg.picoshellRepo || "erycson/pico11-shell").trim();
  const assetName = cfg.picoshellAssetName || cfg.picoshellAsset || "PicoShell.exe";
  const localCached = path.join(ASSETS, assetName);
  const siblingBuilt = path.resolve(__dirname, "..", "picoshell", assetName);

  if (repo && repo.includes("/")) {
    // 1. Direct latest-release download (zero GitHub API rate limit, follows 302 redirect)
    const directUrl = `https://github.com/${repo}/releases/latest/download/${encodeURIComponent(assetName)}`;
    try {
      if (onLog) onLog(`Baixando ultima release do ${assetName} de github.com/${repo}...`);
      const dlRes = await fetch(directUrl, {
        headers: { "User-Agent": "Pico11-ISO-Builder" },
        redirect: "follow",
      });
      if (dlRes.ok) {
        const buf = Buffer.from(await dlRes.arrayBuffer());
        if (buf.length > 100_000 && buf[0] === 0x4d && buf[1] === 0x5a) {
          fs.mkdirSync(ASSETS, { recursive: true });
          fs.writeFileSync(localCached, buf);
          if (onLog) onLog(`${assetName} (latest release) baixado (${(buf.length / (1024 * 1024)).toFixed(2)} MB).`);
          return localCached;
        }
      }
      // 2. Fallback to GitHub Releases API (handles custom/case-insensitive asset naming)
      const apiRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { "User-Agent": "Pico11-ISO-Builder", Accept: "application/vnd.github+json" },
      });
      if (!apiRes.ok) throw new Error(`GitHub HTTP ${apiRes.status}`);
      const rel = await apiRes.json();
      const asset = (rel.assets || []).find((a) => a.name.toLowerCase() === assetName.toLowerCase());
      if (!asset || !asset.browser_download_url) {
        throw new Error(`Asset ${assetName} nao encontrado na release ${rel.tag_name || "latest"}`);
      }
      if (onLog) onLog(`Baixando ${asset.name} (${rel.tag_name})...`);
      const apiDl = await fetch(asset.browser_download_url, {
        headers: { "User-Agent": "Pico11-ISO-Builder" },
        redirect: "follow",
      });
      if (!apiDl.ok) throw new Error(`Download HTTP ${apiDl.status}`);
      const buf = Buffer.from(await apiDl.arrayBuffer());
      fs.mkdirSync(ASSETS, { recursive: true });
      fs.writeFileSync(localCached, buf);
      if (onLog) onLog(`PicoShell ${rel.tag_name} baixado (${(buf.length / (1024 * 1024)).toFixed(2)} MB).`);
      return localCached;
    } catch (err) {
      if (!cfg.picoshellFallbackLocal) throw err;
      if (onLog) onLog(`Aviso GitHub (${err.message}); usando ${assetName} local em cache.`);
    }
  }

  if (fs.existsSync(localCached)) return localCached;
  if (fs.existsSync(siblingBuilt)) return siblingBuilt;
  throw new Error(`PicoShell.exe nao encontrado localmente e download falhou em github.com/${repo}.`);
}

function runTool(exe, args, onLog, cwd, stdinText) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { cwd, windowsHide: true });
    if (stdinText !== undefined && stdinText !== null) {
      child.stdin.write(stdinText);
      child.stdin.end();
    }
    let stdout = "";
    let stderr = "";
    let lastEmit = 0;
    const pushChunk = (chunk, isErr) => {
      const s = chunk.toString("utf8");
      if (isErr) stderr += s;
      else stdout += s;
      if (!onLog) return;
      const parts = s.split(/[\r\n]+/);
      const now = Date.now();
      for (const p of parts) {
        const t = p.trim();
        if (!t) continue;
        // Throttle non-final progress spam so IPC/UI stays featherlight
        const isPct = /\d+%/.test(t);
        if (!isPct || now - lastEmit >= 250) {
          lastEmit = now;
          onLog(t);
        }
      }
    };
    child.stdout.on("data", (d) => pushChunk(d, false));
    child.stderr.on("data", (d) => pushChunk(d, true));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(exe)} falhou (exit ${code}): ${stderr.slice(-400)}`));
    });
  });
}

function parsePercent(line) {
  const m = line.match(/(\d+(?:\.\d+)?)\s*%/);
  return m ? Math.min(100, Math.max(0, parseFloat(m[1]))) : null;
}

async function ensureNativeTool(exeName, rsName, onLog) {
  const outExe = path.join(ASSETS, exeName);
  if (fs.existsSync(outExe)) return outExe;
  const srcRs = path.join(SRC_BIN, rsName);
  if (!fs.existsSync(srcRs)) {
    throw new Error(`Fonte ${rsName} nao encontrada em ${SRC_BIN}`);
  }
  fs.mkdirSync(ASSETS, { recursive: true });
  if (onLog) onLog(`Compilando ${exeName} a partir de src/bin/${rsName}...`);
  await runTool("rustc", ["--edition", "2021", "-C", "opt-level=s", "-C", "strip=symbols", "-C", "target-feature=+crt-static", "-o", outExe, srcRs], onLog);
  return outExe;
}

// Servicos que o SetupComplete nunca pode desativar. E o nucleo de boot, logon,
// hardware e rede do Windows; nao e um minimo provado por eliminacao.
export const PROTECTED_SERVICES = [
  "RpcSs", "RpcEptMapper", "DcomLaunch", "LSM", "SamSs", "ProfSvc", "UserManager",
  "PlugPlay", "Power", "BrokerInfrastructure", "SystemEventsBroker", "CoreMessagingRegistrar",
  "Schedule", "gpsvc", "nsi", "Dhcp",
];
// O Explorer do Windows ainda precisa destes (o PicoShell os dispensa).
export const PROTECTED_SERVICES_EXPLORER = ["StateRepository", "AppXSvc"];

export function buildSetupCompleteCmd({ shell, withBrowser, withDefender, pagefile, withRamTrim }) {
  const disableSvcs = [
    "DiagTrack", "dmwappushservice", "SysMain", "WSearch", "MapsBroker",
    "RetailDemo", "WerSvc", "EventLog", "SENS", "FontCache",
    "TimeBrokerSvc", "DispBrokerDesktopSvc", "Themes",
  ];
  if (!withDefender) {
    disableSvcs.unshift("WinDefend", "Sense", "WdNisSvc", "SecurityHealthService");
  }
  const lines = [
    "@echo off",
    "setlocal",
    "rem === Pico11 SetupComplete (executado como SYSTEM no fim da instalacao) ===",
    "",
    "rem Desabilitar telemetria e servicos pesados",
    `for %%S in (${disableSvcs.join(" ")}) do (`,
    '  reg add "HKLM\\SYSTEM\\CurrentControlSet\\Services\\%%S" /v Start /t REG_DWORD /d 4 /f >nul 2>&1',
    ")",
    'for %%D in (Ndu bam dam GpuEnergyDrv luafv) do (',
    '  reg add "HKLM\\SYSTEM\\CurrentControlSet\\Services\\%%D" /v Start /t REG_DWORD /d 4 /f >nul 2>&1',
    ")",
    'reg add "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection" /v AllowTelemetry /t REG_DWORD /d 0 /f >nul 2>&1',
    'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\FileSystem" /v NtfsDisableLastAccessUpdate /t REG_DWORD /d 1 /f >nul 2>&1',
  ];

  if (!withDefender) {
    lines.push('reg add "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender" /v DisableAntiSpyware /t REG_DWORD /d 1 /f >nul 2>&1');
  } else {
    lines.push(
      'rem Windows Defender mantido ativo (--defender=true)',
      'reg delete "HKLM\\SOFTWARE\\Policies\\Microsoft\\Windows Defender" /v DisableAntiSpyware /f >nul 2>&1'
    );
  }

  lines.push(
    "",
    "rem Desabilitar WMI/ETW AutoLoggers",
    'for /f "delims=" %%K in (\'reg query "HKLM\\SYSTEM\\CurrentControlSet\\Control\\WMI\\Autologger" 2^>nul\') do (',
    '  reg add "%%K" /v Start /t REG_DWORD /d 0 /f >nul 2>&1',
    ")",
    "",
    "rem Neutralizar SearchHost e CrossDeviceResume com NoOp.exe",
    'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\SearchHost.exe" /v Debugger /t REG_SZ /d "C:\\Windows\\System32\\NoOp.exe" /f >nul 2>&1',
    'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\CrossDeviceResume.exe" /v Debugger /t REG_SZ /d "C:\\Windows\\System32\\NoOp.exe" /f >nul 2>&1',
    ""
  );

  if (withRamTrim) {
    lines.push(
      "rem Registrar RamTrim.exe no boot",
      'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run" /v Pico11RamTrim /t REG_SZ /d "C:\\Windows\\RamTrim.exe" /f >nul 2>&1',
      ""
    );
  }

  if (pagefile > 0) {
    lines.push(
      `reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management" /v PagingFiles /t REG_MULTI_SZ /d "C:\\pagefile.sys ${pagefile} 1024" /f >nul 2>&1`,
      'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management" /v SwapfileControl /t REG_DWORD /d 0 /f >nul 2>&1'
    );
  } else {
    lines.push(
      'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management" /v PagingFiles /t REG_MULTI_SZ /d "" /f >nul 2>&1',
      'reg add "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Memory Management" /v SwapfileControl /t REG_DWORD /d 0 /f >nul 2>&1'
    );
  }

  if (shell === "picoshell") {
    lines.push(
      "",
      "rem Configurar PicoShell como shell padrao, desabilitar servicos UWP/AppX e remover SystemApps",
      'for %%S in (StateRepository AppXSvc TextInputManagementService UdkUserSvc) do (',
      '  reg add "HKLM\\SYSTEM\\CurrentControlSet\\Services\\%%S" /v Start /t REG_DWORD /d 4 /f >nul 2>&1',
      ")",
      'reg add "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon" /v Shell /t REG_SZ /d "PicoShell.exe" /f >nul 2>&1',
      'takeown /f "C:\\Windows\\SystemApps" /r /d y >nul 2>&1',
      'icacls "C:\\Windows\\SystemApps" /grant Administrators:F /t /c /q >nul 2>&1',
      'rd /s /q "C:\\Windows\\SystemApps" >nul 2>&1'
    );
  }

  if (!withBrowser) {
    lines.push(
      'del /f /q "C:\\Users\\Public\\Desktop\\Microsoft Edge.lnk" >nul 2>&1'
    );
  }

  lines.push("exit /b 0", "");
  return lines.join("\r\n");
}

function buildAutounattendXml({ bypassChecks }) {
  const bypassBlock = bypassChecks
    ? `      <RunSynchronous>
        <RunSynchronousCommand wcm:action="add">
          <Order>1</Order>
          <Path>reg add HKLM\\SYSTEM\\Setup\\LabConfig /v BypassTPMCheck /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
        <RunSynchronousCommand wcm:action="add">
          <Order>2</Order>
          <Path>reg add HKLM\\SYSTEM\\Setup\\LabConfig /v BypassSecureBootCheck /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
        <RunSynchronousCommand wcm:action="add">
          <Order>3</Order>
          <Path>reg add HKLM\\SYSTEM\\Setup\\LabConfig /v BypassRAMCheck /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
        <RunSynchronousCommand wcm:action="add">
          <Order>4</Order>
          <Path>reg add HKLM\\SYSTEM\\Setup\\LabConfig /v BypassCPUCheck /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
        <RunSynchronousCommand wcm:action="add">
          <Order>5</Order>
          <Path>reg add HKLM\\SYSTEM\\Setup\\LabConfig /v BypassStorageCheck /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
      </RunSynchronous>`
    : "";

  return `<?xml version="1.0" encoding="utf-8"?>
<unattend xmlns="urn:schemas-microsoft-com:unattend" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State">
  <settings pass="windowsPE">
    <component name="Microsoft-Windows-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
${bypassBlock}
      <UserData>
        <AcceptEula>true</AcceptEula>
      </UserData>
    </component>
  </settings>
  <settings pass="specialize">
    <component name="Microsoft-Windows-Deployment" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
      <RunSynchronous>
        <RunSynchronousCommand wcm:action="add">
          <Order>1</Order>
          <Path>reg add HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\OOBE /v BypassNRO /t REG_DWORD /d 1 /f</Path>
        </RunSynchronousCommand>
      </RunSynchronous>
    </component>
  </settings>
  <settings pass="oobeSystem">
    <component name="Microsoft-Windows-Shell-Setup" processorArchitecture="amd64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS">
      <OOBE>
        <HideEULAPage>true</HideEULAPage>
        <HideLocalAccountScreen>true</HideLocalAccountScreen>
        <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
        <HideOnlineAccountScreens>true</HideOnlineAccountScreens>
        <HideWirelessSetupInOOBE>true</HideWirelessSetupInOOBE>
        <ProtectYourPC>3</ProtectYourPC>
        <SkipMachineOOBE>true</SkipMachineOOBE>
        <SkipUserOOBE>true</SkipUserOOBE>
      </OOBE>
      <UserAccounts>
        <LocalAccounts>
          <LocalAccount wcm:action="add">
            <Name>Pico11</Name>
            <DisplayName>Pico11</DisplayName>
            <Group>Administrators</Group>
            <Password>
              <Value></Value>
              <PlainText>true</PlainText>
            </Password>
          </LocalAccount>
        </LocalAccounts>
      </UserAccounts>
      <AutoLogon>
        <Enabled>true</Enabled>
        <Username>Pico11</Username>
        <Password>
          <Value></Value>
          <PlainText>true</PlainText>
        </Password>
      </AutoLogon>
    </component>
  </settings>
</unattend>
`;
}

async function detectProIndex(wimPath, onLog) {
  const { stdout } = await runTool(WIMLIB, ["info", wimPath], null);
  let curIdx = 1;
  let proIdx = null;
  for (const raw of stdout.split(/\r?\n/)) {
    const mIdx = raw.match(/^Index:\s+(\d+)/i);
    if (mIdx) curIdx = parseInt(mIdx[1], 10);
    if (/^Name:.*Windows 11 Pro$/i.test(raw.trim())) {
      proIdx = curIdx;
      break;
    }
  }
  const chosen = proIdx || 1;
  if (onLog) onLog(`Edicao selecionada no WIM: indice ${chosen} (Windows 11 Pro)`);
  return chosen;
}

// Prefixos de nomes de .inf. As pastas do DriverStore\FileRepository se chamam
// "<nome>.inf_amd64_<hash>", entao um nome de .sys (ex.: e1i68x64.sys) nunca
// corresponde: o driver do Intel 82574L fica em net1ic64.inf.
export const GENERIC_DRIVER_PREFIXES = [
  // Boot, chipset, CPU, bus, energia
  "acpi", "battery", "cmbatt", "compositebus", "cpu", "errdev", "hal",
  "machine", "pci", "swenum", "umbus", "vdrvroot", "wmiacpi",
  // Armazenamento (SATA AHCI, NVMe, USB, discos, volumes, CD/DVD)
  "cdrom", "disk", "ehstortcgdrv", "mshdc", "sdbus", "sdstor",
  "stornvme", "storufs", "vhdmp", "volmgr", "volsnap", "volume",
  // Video generico (sempre da imagem em qualquer GPU)
  "basicdisplay", "basicrender", "display", "monitor",
  // USB, HID, teclado, mouse
  "hid", "input", "keyboard", "msmouse", "usb", "winusb",
  // Audio generico
  "hdaudbus", "hdaudio", "ks", "wdmaudio",
  // Rede generica (Ethernet Intel/Realtek/loopback)
  "kdnic", "ndis", "net1ic64", "net2ic68", "nete1e3e", "nete1g3e",
  "netip6", "netloop", "rt640x64", "rtux64w10",
  // Mais Ethernet que ja vem no Windows, ~6 MB no total: Realtek PCIe
  // NetAdapterCx, USB ate 5G e 10/100 antigo; adaptadores USB ASIX;
  // Killer; Intel 82567; Broadcom NetXtreme; Marvell Yukon; JMicron; e
  // RNDIS (celular roteando por USB, a saida quando nenhuma placa sobe)
  "rtcx21x64", "rtucx21x64", "netrtl64", "netax88179_178a", "netax88772",
  "e2xw10x64", "net1yx64", "b57nd60a", "netk57a", "netmyk64", "netjme",
  "netrndis",
  // Convidado Hyper-V: o VMBus e os drivers que dependem dele (rede, disco
  // SCSI, teclado/mouse, video, memoria dinamica, servicos de integracao)
  "wvmbus", "whyperkbd", "wnetvsc", "wstorvsc", "wstorflt", "wdmvsc",
  "wvmic", "wvpci", "wgencounter",
];

export function isGenericDriverFolder(folderName) {
  const low = folderName.toLowerCase();
  return GENERIC_DRIVER_PREFIXES.some((p) => low.startsWith(p));
}

async function listNonGenericDrivers(wimPath) {
  const { stdout } = await runTool(WIMLIB, [
    "dir", wimPath, "1", "--path=\\Windows\\System32\\DriverStore\\FileRepository",
  ]);
  const toDelete = new Set();
  const prefix = "\\Windows\\System32\\DriverStore\\FileRepository\\";
  for (const raw of stdout.split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const rest = ln.slice(prefix.length);
    const slash = rest.indexOf("\\");
    const folder = slash >= 0 ? rest.slice(0, slash) : rest;
    if (folder && !isGenericDriverFolder(folder)) {
      toDelete.add(folder);
    }
  }
  return Array.from(toDelete);
}

// Base minima: nenhum corte pode apagar estes caminhos (nem uma pasta acima deles).
// Entra aqui o que ja se provou necessario numa instalacao real.
export const PROTECTED_PATHS = [
  // Windows Update "undocked": a wuapi.dll carrega daqui. Sem ela o msoobe.exe
  // quebra (0xc0000409) e a instalacao para em "nao pode concluir a instalacao".
  "\\Windows\\UUS",
  // O proprio OOBE e os registros do sistema.
  "\\Windows\\System32\\oobe",
  "\\Windows\\System32\\config",
];

export function findProtectedDeletes(cmds) {
  const within = (a, b) => a === b || a.startsWith(b + "\\");
  return cmds.filter((cmd) => {
    const m = cmd.match(/^delete .*"([^"]+)"$/);
    if (!m) return false;
    const target = m[1].toLowerCase();
    return PROTECTED_PATHS.some((p) => within(target, p.toLowerCase()) || within(p.toLowerCase(), target));
  });
}

async function listRemovableWinSxS(wimPath, { withDefender, allDrivers }) {
  const { stdout } = await runTool(WIMLIB, [
    "dir", wimPath, "1", "--path=\\Windows\\WinSxS",
  ]);
  const keepCore = [
    "manifests", "catalogs", "filemaps", "fusion",
    "common-controls", "c..-controls", "gdiplus", "microsoft.vc",
    "servicingstack", "s..stack",
  ];

  const toDelete = new Set();
  const prefix = "\\Windows\\WinSxS\\";
  for (const raw of stdout.split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln.toLowerCase().startsWith(prefix.toLowerCase())) continue;
    const rest = ln.slice(prefix.length);
    const slash = rest.indexOf("\\");
    const folder = slash >= 0 ? rest.slice(0, slash) : rest;
    if (!folder) continue;
    const low = folder.toLowerCase();

    if (keepCore.some((k) => low.includes(k))) continue;

    // Keep drivers in WinSxS matching selected driver profile
    const mDual = low.match(/^[a-z0-9]+_dual_([a-z0-9\-]+)\.inf_/);
    if (mDual) {
      if (allDrivers || isGenericDriverFolder(mDual[1])) continue;
    }

    // Keep Defender WinSxS payloads when Defender is enabled
    if (withDefender && (low.includes("defender") || low.includes("securityhealth") || low.includes("wdnis"))) {
      continue;
    }

    toDelete.add(folder);
  }
  return Array.from(toDelete);
}

export async function buildPico11Iso(opts, onProgress) {
  const {
    isoPath,
    outDir,
    shell = "picoshell",
    withBrowser = true,
    withDefender = false,
    allDrivers = false,
    pagefile = 256,
    withRamTrim = true,
    bypassChecks = true,
  } = opts;

  const log = (step, progress, msg) => {
    if (onProgress) onProgress({ step, progress, msg });
  };

  if (!fs.existsSync(isoPath)) {
    throw new Error(`ISO de origem nao encontrada: ${isoPath}`);
  }
  fs.mkdirSync(outDir, { recursive: true });

  const workDir = path.join(outDir, `_pico11_work_${Date.now()}`);
  const isoDir = path.join(workDir, "iso");
  fs.mkdirSync(isoDir, { recursive: true });

  try {
    // 1. Extract source ISO with real-time stream progress (-bsp1)
    log("1/5 Extraindo ISO original do Windows 11...", 5, `Extraindo ${path.basename(isoPath)}...`);
    await runTool(SEVEN_ZIP, ["x", "-y", "-bsp1", isoPath, `-o${isoDir}`], (ln) => {
      const pct = parsePercent(ln);
      if (pct !== null) {
        log("1/5 Extraindo ISO original...", Math.round(5 + pct * 0.20), `Extraindo ISO: ${Math.round(pct)}%`);
      } else if (ln.includes("Everything is Ok")) {
        log("1/5 ISO extraida!", 25, ln);
      }
    });

    const srcDir = path.join(isoDir, "sources");
    let origWim = path.join(srcDir, "install.wim");
    if (!fs.existsSync(origWim)) {
      origWim = path.join(srcDir, "install.esd");
    }
    if (!fs.existsSync(origWim)) {
      throw new Error("sources\\install.wim ou install.esd nao encontrado na ISO.");
    }

    // 2. Detect Windows 11 Pro index and export single edition
    log("2/5 Exportando edicao Windows 11 Pro...", 26, "Inspecionando edicoes do install.wim...");
    const proIdx = await detectProIndex(origWim, (m) => log("2/5 Exportando Windows 11 Pro...", 28, m));
    const workWim = path.join(workDir, "install_work.wim");
    await runTool(WIMLIB, ["export", origWim, String(proIdx), workWim, "--compress=none"], (ln) => {
      const pct = parsePercent(ln);
      if (pct !== null) {
        log("2/5 Exportando Windows 11 Pro...", Math.round(28 + pct * 0.20), ln);
      }
    });
    fs.unlinkSync(origWim);

    // 3. Apply Pico11 cuts & inject assets directly into WIM via wimlib-imagex update
    log("3/5 Aplicando cortes do Pico11 e injetando assets...", 50, "Gerando SetupComplete.cmd e lista de cortes...");
    const setupCompletePath = path.join(workDir, "SetupComplete.cmd");
    fs.writeFileSync(setupCompletePath, buildSetupCompleteCmd({ shell, withBrowser, withDefender, pagefile, withRamTrim }), "ascii");

    const cmds = [
      'delete --recursive --force "\\Program Files\\WindowsApps"',
      'delete --recursive --force "\\Windows\\WinSxS\\Backup"',
      'delete --force "\\Windows\\SysWOW64\\OneDriveSetup.exe"',
      'delete --force "\\Windows\\System32\\OneDriveSetup.exe"',
      'delete --recursive --force "\\Windows\\Speech"',
      'delete --recursive --force "\\Windows\\Speech_OneCore"',
      'delete --recursive --force "\\Windows\\IME"',
      'delete --recursive --force "\\Windows\\InputMethod"',
      'delete --recursive --force "\\Windows\\OCR"',
      'delete --recursive --force "\\Windows\\Help"',
      'delete --recursive --force "\\Windows\\Migration"',
      'delete --recursive --force "\\Windows\\DiagTrack"',
      'delete --recursive --force "\\Windows\\servicing\\LCU"',
      'delete --recursive --force "\\Windows\\Web\\Screen"',
      'delete --recursive --force "\\Windows\\Web\\Wallpaper\\Theme1"',
      'delete --recursive --force "\\Windows\\Web\\Wallpaper\\Theme2"',
      'delete --force "\\Windows\\Fonts\\msyh.ttc"',
      'delete --force "\\Windows\\Fonts\\msyhbd.ttc"',
      'delete --force "\\Windows\\Fonts\\msyhl.ttc"',
      'delete --force "\\Windows\\Fonts\\mingliub.ttc"',
      'delete --force "\\Windows\\Fonts\\malgun.ttf"',
      'delete --force "\\Windows\\Fonts\\malgunbd.ttf"',
      'delete --force "\\Windows\\Fonts\\malgunsl.ttf"',
      'delete --force "\\Windows\\Fonts\\meiryo.ttc"',
      'delete --force "\\Windows\\Fonts\\meiryob.ttc"',
      'delete --force "\\Windows\\Fonts\\msgothic.ttc"',
      'delete --force "\\Windows\\Fonts\\YuGothR.ttc"',
      'delete --force "\\Windows\\Fonts\\YuGothB.ttc"',
      'delete --force "\\Windows\\Fonts\\YuGothM.ttc"',
      'delete --force "\\Windows\\Fonts\\YuGothL.ttc"',
      'delete --force "\\Windows\\Fonts\\simsun.ttc"',
      'delete --force "\\Windows\\Fonts\\msjh.ttc"',
      'delete --force "\\Windows\\Fonts\\msjhbd.ttc"',
      `add "${await ensureNativeTool("NoOp.exe", "noop.rs", (m) => log("3/5 Preparando ferramentas nativas...", 50, m))}" "\\Windows\\System32\\NoOp.exe"`,
      `add "${setupCompletePath}" "\\Windows\\Setup\\Scripts\\SetupComplete.cmd"`,
    ];

    if (withRamTrim) {
      const ramTrimExe = await ensureNativeTool("RamTrim.exe", "ramtrim.rs", (m) => log("3/5 Preparando ferramentas nativas...", 50, m));
      cmds.push(`add "${ramTrimExe}" "\\Windows\\RamTrim.exe"`);
    }

    if (!withDefender) {
      cmds.push(
        'delete --recursive --force "\\Program Files\\Windows Defender"',
        'delete --recursive --force "\\Program Files (x86)\\Windows Defender"',
        'delete --recursive --force "\\Program Files\\Windows Defender Advanced Threat Protection"',
        'delete --recursive --force "\\ProgramData\\Microsoft\\Windows Defender"'
      );
    }

    if (shell === "picoshell") {
      const picoExe = await resolvePicoShellExe((m) => log("3/5 Baixando/preparando PicoShell...", 51, m));
      cmds.push(
        `add "${picoExe}" "\\Windows\\PicoShell.exe"`,
        `add "${path.join(TOOLS, "vcruntime140.dll")}" "\\Windows\\System32\\vcruntime140.dll"`,
        `add "${path.join(TOOLS, "vcruntime140_1.dll")}" "\\Windows\\System32\\vcruntime140_1.dll"`,
        `add "${path.join(TOOLS, "msvcp140.dll")}" "\\Windows\\System32\\msvcp140.dll"`
      );
    }

    if (!withBrowser) {
      cmds.push(
        'delete --recursive --force "\\Program Files (x86)\\Microsoft\\Edge"',
        'delete --recursive --force "\\Program Files (x86)\\Microsoft\\EdgeCore"',
        'delete --recursive --force "\\Program Files (x86)\\Microsoft\\EdgeWebView"',
        'delete --recursive --force "\\Program Files (x86)\\Microsoft\\EdgeUpdate"'
      );
    }

    if (!allDrivers) {
      log("3/5 Filtrando drivers (mantendo apenas genericos)...", 52, "Analisando DriverStore\\FileRepository...");
      const dropDrivers = await listNonGenericDrivers(workWim);
      log("3/5 Filtrando drivers...", 53, `Removendo ${dropDrivers.length} pacotes de drivers especificos (mantendo genericos essenciais).`);
      for (const drv of dropDrivers) {
        cmds.push(`delete --recursive --force "\\Windows\\System32\\DriverStore\\FileRepository\\${drv}"`);
      }
    }

    log("3/5 Limpando WinSxS redundante (mantendo nucleo seguro)...", 54, "Analisando WinSxS...");
    const dropSxs = await listRemovableWinSxS(workWim, { withDefender, allDrivers });
    log("3/5 Limpando WinSxS redundante...", 55, `Removendo ${dropSxs.length} pastas redundantes em WinSxS.`);
    for (const sxs of dropSxs) {
      cmds.push(`delete --recursive --force "\\Windows\\WinSxS\\${sxs}"`);
    }

    const forbidden = findProtectedDeletes(cmds);
    if (forbidden.length) {
      throw new Error(`Corte atinge a base protegida:\n${forbidden.join("\n")}`);
    }

    await runTool(WIMLIB, ["update", workWim, "1"], (ln) => {
      log("3/5 Aplicando cortes do Pico11...", 55, ln);
    }, undefined, cmds.join("\r\n") + "\r\n");

    // 4. Recompress trimmed WIM as solid LZMS install.esd (ultra-compact + 100% Windows Setup compatible)
    log("4/5 Recompactando install.esd (LZMS)...", 58, "Compactando imagem otimizada em ESD...");
    const finalEsd = path.join(srcDir, "install.esd");
    await runTool(WIMLIB, ["export", workWim, "1", finalEsd, "--solid", "--compress=LZMS:50"], (ln) => {
      const pct = parsePercent(ln);
      if (pct !== null) {
        log("4/5 Recompactando install.esd (LZMS)...", Math.round(58 + pct * 0.27), ln);
      }
    });
    fs.unlinkSync(workWim);

    // Write autounattend.xml to ISO root
    fs.writeFileSync(path.join(isoDir, "autounattend.xml"), buildAutounattendXml({ bypassChecks }), "utf8");

    // 5. Pack dual UEFI + BIOS bootable ISO with mkisofs
    const suffix = `${shell}${withBrowser ? "-edge" : "-noedge"}${withDefender ? "-defender" : ""}${allDrivers ? "-alldrv" : ""}${pagefile > 0 ? "" : "-nopf"}`;
    const outIso = path.join(outDir, `Pico11-${suffix}.iso`);
    if (fs.existsSync(outIso)) fs.unlinkSync(outIso);

    log("5/5 Empacotando ISO bootavel (UEFI + BIOS)...", 86, `Gerando ${path.basename(outIso)}...`);
    const hasBios = fs.existsSync(path.join(isoDir, "boot", "etfsboot.com"));
    const hasUefi = fs.existsSync(path.join(isoDir, "efi", "microsoft", "boot", "efisys.bin"));

    const mkArgs = [
      "-iso-level", "4",
      "-l", "-R", "-UDF", "-D",
      "-volid", "PICO11",
    ];
    if (hasBios) {
      mkArgs.push("-b", "boot/etfsboot.com", "-no-emul-boot", "-boot-load-size", "8");
    }
    if (hasUefi) {
      if (hasBios) mkArgs.push("-eltorito-alt-boot");
      mkArgs.push("-eltorito-platform", "efi", "-b", "efi/microsoft/boot/efisys.bin", "-no-emul-boot");
    }
    mkArgs.push("-o", outIso, isoDir);

    await runTool(MKISOFS, mkArgs, (ln) => {
      const pct = parsePercent(ln);
      if (pct !== null) {
        log("5/5 Empacotando ISO bootavel...", Math.round(86 + pct * 0.13), ln);
      }
    });

    const szGB = (fs.statSync(outIso).size / (1024 * 1024 * 1024)).toFixed(2);
    log("Concluido!", 100, `ISO gerada com sucesso: ${outIso} (${szGB} GB)`);
    return { outputIso: outIso, outputSizeGB: szGB };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}

// CLI mode: node iso-engine.mjs --iso=... --out=... --shell=picoshell --edge=true --pagefile=256 --bypass=true
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
      const [k, ...rest] = a.replace(/^--/, "").split("=");
      return [k, rest.join("=") || "true"];
    })
  );
  if (!args.iso || !args.out) {
    console.error("Uso: node iso-engine.mjs --iso=<origem.iso> --out=<pasta> [--shell=picoshell|explorer] [--edge=true|false] [--pagefile=256|0] [--ramtrim=true|false] [--bypass=true|false]");
    process.exit(1);
  }
  buildPico11Iso(
    {
      isoPath: args.iso,
      outDir: args.out,
      shell: args.shell || "picoshell",
      withBrowser: args.edge !== "false",
      withDefender: args.defender === "true",
      allDrivers: args.allDrivers === "true",
      pagefile: parseInt(args.pagefile ?? "256", 10),
      withRamTrim: args.ramtrim !== "false",
      bypassChecks: args.bypass !== "false",
    },
    ({ step, progress, msg }) => console.log(`[${progress}%] ${step} ${msg || ""}`)
  ).catch((err) => {
    console.error("ERRO:", err.message);
    process.exit(1);
  });
}

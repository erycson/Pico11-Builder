import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildPico11Iso, inspectIso } from "./iso-engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 41911;

const defaultIso = "";
const defaultOut = path.join(__dirname, "pico11-builds");

let state = {
  running: false,
  progress: 0,
  step: "",
  logs: [],
  outputIso: "",
  outputSizeGB: "",
  error: "",
};

function openFileDialog(isFolder) {
  return new Promise((resolve) => {
    const ps = isFolder
      ? `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Selecione a pasta de destino para a ISO do Pico11'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }`
      : `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Imagens ISO (*.iso)|*.iso|Todos os arquivos (*.*)|*.*'; $d.Title = 'Selecione a ISO original do Windows 11'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.FileName }`;
    execFile("powershell.exe", ["-NoProfile", "-STA", "-Command", ps], { windowsHide: true }, (_err, stdout) => {
      resolve((stdout || "").trim());
    });
  });
}

function sendJson(res, obj, code = 200) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/api/defaults") {
    let isoPath = "";
    let isoInfo = null;
    if (fs.existsSync(defaultIso)) {
      isoPath = defaultIso;
      isoInfo = await inspectIso(defaultIso);
    }
    return sendJson(res, { isoPath, isoInfo, outDir: defaultOut });
  }

  if (req.method === "GET" && req.url === "/api/status") {
    return sendJson(res, state);
  }

  if (req.method === "POST" && req.url === "/api/browse-iso") {
    const p = await openFileDialog(false);
    let isoInfo = null;
    if (p && fs.existsSync(p)) {
      isoInfo = await inspectIso(p);
    }
    return sendJson(res, { path: p, isoInfo });
  }

  if (req.method === "POST" && req.url === "/api/inspect-iso") {
    const body = await readBody(req);
    const isoInfo = await inspectIso(body.isoPath || "");
    return sendJson(res, { isoInfo });
  }

  if (req.method === "POST" && req.url === "/api/browse-dir") {
    const p = await openFileDialog(true);
    return sendJson(res, { path: p });
  }

  if (req.method === "POST" && req.url === "/api/build") {
    if (state.running) {
      return sendJson(res, { error: "Ja existe um build em andamento." }, 409);
    }
    const body = await readBody(req);
    state = {
      running: true,
      progress: 2,
      step: "Preparando ambiente...",
      logs: ["Iniciando build da ISO Pico11..."],
      outputIso: "",
      outputSizeGB: "",
      error: "",
    };
    sendJson(res, { ok: true });

    buildPico11Iso(body, ({ step, progress, msg }) => {
      state.step = step;
      state.progress = progress;
      if (msg) {
        state.logs.push(msg);
        if (state.logs.length > 80) state.logs.shift();
      }
    })
      .then((resIso) => {
        state.running = false;
        state.progress = 100;
        state.step = "Concluido!";
        state.outputIso = resIso.outputIso;
        state.outputSizeGB = resIso.outputSizeGB;
      })
      .catch((err) => {
        state.running = false;
        state.error = err.message || String(err);
        state.logs.push("ERRO: " + state.error);
      });
    return;
  }

  sendJson(res, { error: "Not found" }, 404);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Pico11 ISO Builder API ativa em http://127.0.0.1:${PORT}`);
  if (process.argv.includes("--headless")) return;

  const runner = path.join(__dirname, "tools", "ract-runner.exe");
  const css = path.join(__dirname, "ui", "bundle.css");
  const js = path.join(__dirname, "ui", "bundle.js");
  const ui = spawn(runner, [css, js, "Pico11 ISO Builder"], {
    env: { ...process.env, RACT_PUBLIC_DIR: path.join(__dirname, "ui") },
    stdio: "inherit",
  });
  ui.on("close", () => {
    server.close();
    process.exit(0);
  });
});

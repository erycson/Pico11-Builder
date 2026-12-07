const API_BASE = globalThis.__PICO_API__ || "http://127.0.0.1:41911";
const HAS_NATIVE = typeof Ract !== "undefined" && typeof Ract.invoke === "function";

const STRINGS = {
  en: {
    step1: "1. Official Windows 11 ISO",
    selectIso: "Select an official Windows 11 ISO",
    browse: "Browse",
    browseDots: "Browse...",
    noIso: "No ISO selected",
    incompat: "Incompatible ISO",
    unknown: "Unknown",
    incompatReason: "This ISO is not compatible with Pico11.",
    step2: "2. Optimization Profile",
    shellLbl: "Graphical Shell",
    edgeLbl: "Include Browser (Microsoft Edge)",
    defLbl: "Windows Defender (Antivirus)",
    ramLbl: "Dynamic Pagefile (256 MB)",
    ramTrimLbl: "Include RamTrim.exe",
    drvLbl: "Include All Drivers",
    bypassLbl: "Bypass TPM 2.0, Secure Boot & RAM",
    step3: "3. Output Folder",
    starting: "Starting ISO build...",
    startingLog: "Starting Pico11 ISO Builder engine...",
    done: "Completed",
    buildingBtn: "Building ISO...",
    buildBtn: "Build Pico11 ISO",
    detected: "Detected version: ",
    close: "Close",
    pickAnother: "Choose another ISO",
    errPrefix: "Error: ",
    commErr: "Communication error: ",
    isoCreated: "ISO built: ",
  },
  pt: {
    step1: "1. ISO Original do Windows 11",
    selectIso: "Selecione a ISO oficial do Windows 11",
    browse: "Procurar",
    browseDots: "Procurar...",
    noIso: "Nenhuma ISO selecionada",
    incompat: "ISO Incompat\u00edvel",
    unknown: "Desconhecida",
    incompatReason: "Esta ISO n\u00e3o \u00e9 compat\u00edvel com o Pico11.",
    step2: "2. Perfil de Otimiza\u00e7\u00e3o",
    shellLbl: "Shell Gr\u00e1fico",
    edgeLbl: "Incluir Navegador (Microsoft Edge)",
    defLbl: "Windows Defender (Antiv\u00edrus)",
    ramLbl: "Pagefile Din\u00e2mico (256 MB)",
    ramTrimLbl: "Incluir RamTrim.exe",
    drvLbl: "Incluir Todos os Drivers",
    bypassLbl: "Bypass TPM 2.0, Secure Boot e RAM",
    step3: "3. Pasta de Destino",
    starting: "Iniciando build da ISO...",
    startingLog: "Iniciando motor Pico11 ISO Builder...",
    done: "Conclu\u00eddo",
    buildingBtn: "Gerando ISO...",
    buildBtn: "Gerar Pico11 ISO",
    detected: "Vers\u00e3o detectada: ",
    close: "Fechar",
    pickAnother: "Escolher outra ISO",
    errPrefix: "Erro: ",
    commErr: "Falha na comunica\u00e7\u00e3o: ",
    isoCreated: "ISO gerada: ",
  },
};
const T = STRINGS[globalThis.__PICO_LANG__ === "pt" ? "pt" : "en"];

function callBackend(cmd, endpoint, method, body) {
  if (HAS_NATIVE) {
    return Ract.invoke(cmd, body || null);
  }
  const opts = { method: method || "GET" };
  if (body) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify(body);
  }
  return fetch(API_BASE + endpoint, opts).then((r) => r.json());
}

function Toggle({ value, onToggle }) {
  return React.createElement(
    "div",
    {
      className: value
        ? "w-[48px] h-[24px] rounded-full bg-[#38bdf8] px-[4px] flex flex-row items-center justify-end"
        : "w-[48px] h-[24px] rounded-full bg-[#242b35] border border-[#647080] px-[4px] flex flex-row items-center justify-start",
      onClick: onToggle,
    },
    React.createElement("div", {
      className: value
        ? "w-[14px] h-[14px] rounded-full bg-[#18202c]"
        : "w-[14px] h-[14px] rounded-full bg-[#7b8794]",
    })
  );
}

function PicoLogo() {
  return React.createElement(
    "div",
    { className: "w-[36px] h-[36px] rounded-[4px] border border-[#3b6a94] bg-[#162230] p-[4px] flex flex-col gap-[3px]" },
    React.createElement(
      "div",
      { className: "flex flex-row gap-[3px] flex-1" },
      React.createElement("div", { className: "flex-1 rounded-[2px] border border-[#4ec4f5]" }),
      React.createElement("div", { className: "flex-1 rounded-[2px] border border-[#4ec4f5]" })
    ),
    React.createElement(
      "div",
      { className: "flex flex-row gap-[3px] flex-1" },
      React.createElement("div", { className: "flex-1 rounded-[2px] border border-[#2486e8]" }),
      React.createElement("div", { className: "flex-1 rounded-[2px] border border-[#2486e8]" })
    )
  );
}

function App() {
  const [isoPath, setIsoPath] = React.useState("");
  const [isoInfo, setIsoInfo] = React.useState(null);
  const [modalError, setModalError] = React.useState(null);
  const [outDir, setOutDir] = React.useState("");
  const [shell, setShell] = React.useState("picoshell");
  const [withBrowser, setWithBrowser] = React.useState(true);
  const [withDefender, setWithDefender] = React.useState(false);
  const [allDrivers, setAllDrivers] = React.useState(false);
  const [pagefile, setPagefile] = React.useState(true);
  const [withRamTrim, setWithRamTrim] = React.useState(true);
  const [bypassChecks, setBypassChecks] = React.useState(true);

  const [building, setBuilding] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [stepText, setStepText] = React.useState("");
  const [logs, setLogs] = React.useState([]);
  const [resultMsg, setResultMsg] = React.useState("");
  const [resultKind, setResultKind] = React.useState("idle");

  React.useEffect(() => {
    callBackend("defaults", "/api/defaults", "GET")
      .then((d) => {
        if (d && d.isoPath) setIsoPath(d.isoPath);
        if (d && d.isoInfo) setIsoInfo(d.isoInfo);
        if (d && d.outDir) setOutDir(d.outDir);
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!building) return;
    const id = setInterval(() => {
      callBackend("status", "/api/status", "GET")
        .then((st) => {
          if (!st) return;
          setProgress(st.progress || 0);
          setStepText(st.step || "");
          setLogs(st.logs || []);
          if (!st.running) {
            setBuilding(false);
            if (st.error) {
              setResultKind("err");
              setResultMsg(T.errPrefix + st.error);
            } else if (st.outputIso) {
              setResultKind("ok");
              setResultMsg(T.isoCreated + st.outputIso + " (" + st.outputSizeGB + " GB)");
            }
          }
        })
        .catch(() => {});
    }, 800);
    return () => clearInterval(id);
  }, [building]);

  const estIsoGB = React.useMemo(() => {
    let base = 3.18;
    if (allDrivers) base += 0.52;
    if (shell === "explorer") base += 0.22;
    if (withBrowser) base += 0.42;
    if (withDefender) base += 0.14;
    return base.toFixed(2);
  }, [shell, withBrowser, withDefender, allDrivers]);

  function browseIso() {
    if (building) return;
    callBackend("browse_iso", "/api/browse-iso", "POST")
      .then((d) => {
        if (d && d.path) {
          setIsoPath(d.path);
          setIsoInfo(d.isoInfo || null);
          if (d.isoInfo && !d.isoInfo.compatible) {
            setModalError({
              title: T.incompat,
              version: d.isoInfo.version || T.unknown,
              reason: d.isoInfo.reason || T.incompatReason,
            });
          } else {
            setModalError(null);
          }
        }
      })
      .catch(() => {});
  }

  function browseDir() {
    if (building) return;
    callBackend("browse_dir", "/api/browse-dir", "POST")
      .then((d) => {
        if (d && d.path) setOutDir(d.path);
      })
      .catch(() => {});
  }

  const canBuild = !building && Boolean(isoPath.trim()) && Boolean(outDir.trim()) && (!isoInfo || isoInfo.compatible);

  function startBuild() {
    if (building) return;
    if (!isoPath.trim()) {
      browseIso();
      return;
    }
    if (!canBuild) return;
    setBuilding(true);
    setProgress(2);
    setStepText(T.starting);
    setLogs([T.startingLog]);
    setResultKind("idle");
    setResultMsg("");

    callBackend("start_build", "/api/build", "POST", {
      isoPath: isoPath.trim(),
      outDir: outDir.trim(),
      shell,
      withBrowser,
      withDefender,
      allDrivers,
      pagefile: pagefile ? 256 : 0,
      withRamTrim,
      bypassChecks,
    })
      .then((d) => {
        if (d && d.error) {
          setBuilding(false);
          setResultKind("err");
          setResultMsg(T.errPrefix + d.error);
        }
      })
      .catch((e) => {
        setBuilding(false);
        setResultKind("err");
        setResultMsg(T.commErr + String(e));
      });
  }

  const shortIso = isoPath
    ? isoPath.length > 52
      ? isoPath.slice(0, 14) + "..." + isoPath.slice(-34)
      : isoPath
    : T.noIso;

  return React.createElement(
    "div",
    { className: "w-full h-full bg-[#1e242d] flex flex-col" },

    // Top Header Band (exact 64px height, #191f28)
    React.createElement(
      "div",
      { className: "w-full h-[64px] shrink-0 bg-[#191f28] pl-[30px] flex flex-row items-center border-b border-[#2b333f]" },
      React.createElement(
        "div",
        { className: "w-[860px] flex flex-row items-center gap-3.5" },
        React.createElement(PicoLogo, null),
        React.createElement("div", { className: "text-[26px] text-[#e6edf3]" }, "Pico11 ISO Builder")
      )
    ),

    // Main Content Area (exact 406px height, 860px inner width with 30px symmetrical margins)
    React.createElement(
      "div",
      { className: "w-full h-[406px] shrink-0 pl-[30px] pt-[20px] flex flex-col gap-[18px]" },

      // Top 2 columns (404 + 32 + 424 = 860px, exact 278px height)
      React.createElement(
        "div",
        { className: "w-[860px] h-[278px] shrink-0 flex flex-row gap-[32px]" },

        // Left Column (1. Source Windows 11 ISO)
        React.createElement(
          "div",
          { className: "w-[404px] flex flex-col gap-3" },
          React.createElement("div", { className: "text-[20px] text-[#e6edf3]" }, T.step1),
          React.createElement(
            "div",
            { className: "h-[188px] w-[404px] bg-[#282f3a] border border-dashed border-[#4e5764] rounded-[8px] flex flex-col items-center justify-center gap-3.5" },
            React.createElement(
              "div",
              { className: "w-[34px] h-[42px] border-2 border-[#7b8794] rounded-[5px] flex items-center justify-center text-[#9aa5b1] text-[11px]" },
              "ISO"
            ),
            React.createElement("div", { className: "text-[15px] text-[#a6b0bc]" }, T.selectIso),
            React.createElement(
              "button",
              {
                className: "px-7 py-2 bg-[#363e4a] rounded-[5px] text-[#dce3eb] text-[14px] flex items-center justify-center",
                onClick: browseIso,
              },
              T.browse
            )
          ),
          React.createElement("div", { className: "text-[13px] text-[#c0c9d4]" }, shortIso),
          isoInfo
            ? React.createElement(
                "div",
                { className: isoInfo.compatible ? "text-[12px] text-[#4ade80]" : "text-[12px] text-[#f87171]" },
                isoInfo.compatible
                  ? "\u2713 " + isoInfo.version + " \u2022 " + isoInfo.sizeGB + " GB"
                  : "\u2715 " + (isoInfo.version || T.incompat)
              )
            : null
        ),

        // Right Column (2. Optimization Profile)
        React.createElement(
          "div",
          { className: "w-[424px] flex flex-col" },
          React.createElement("div", { className: "text-[20px] text-[#e6edf3] mb-2" }, T.step2),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-t border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.shellLbl),
            React.createElement(
              "div",
              { className: "flex flex-row bg-[#151a22] border border-[#343e4c] rounded-[6px] p-[2px] gap-[2px]" },
              React.createElement(
                "div",
                {
                  className: shell === "explorer"
                    ? "px-2.5 py-0.5 rounded-[4px] bg-[#38bdf8] text-[#09131c] text-[12px] flex items-center justify-center"
                    : "px-2.5 py-0.5 rounded-[4px] text-[#8b949e] text-[12px] flex items-center justify-center",
                  onClick: () => !building && setShell("explorer"),
                },
                "Explorer"
              ),
              React.createElement(
                "div",
                {
                  className: shell === "picoshell"
                    ? "px-2.5 py-0.5 rounded-[4px] bg-[#38bdf8] text-[#09131c] text-[12px] flex items-center justify-center"
                    : "px-2.5 py-0.5 rounded-[4px] text-[#8b949e] text-[12px] flex items-center justify-center",
                  onClick: () => !building && setShell("picoshell"),
                },
                "PicoShell"
              )
            )
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.edgeLbl),
            React.createElement(Toggle, { value: withBrowser, onToggle: () => !building && setWithBrowser(!withBrowser) })
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.defLbl),
            React.createElement(Toggle, { value: withDefender, onToggle: () => !building && setWithDefender(!withDefender) })
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.ramLbl),
            React.createElement(Toggle, { value: pagefile, onToggle: () => !building && setPagefile(!pagefile) })
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.ramTrimLbl),
            React.createElement(Toggle, { value: withRamTrim, onToggle: () => !building && setWithRamTrim(!withRamTrim) })
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.drvLbl),
            React.createElement(Toggle, { value: allDrivers, onToggle: () => !building && setAllDrivers(!allDrivers) })
          ),

          React.createElement(
            "div",
            { className: "w-[424px] h-[34px] flex flex-row items-center justify-between border-b border-[#2b333f]" },
            React.createElement("div", { className: "text-[13px] text-[#cfd8e3]" }, T.bypassLbl),
            React.createElement(Toggle, { value: bypassChecks, onToggle: () => !building && setBypassChecks(!bypassChecks) })
          )
        )
      ),

      // 3. Output Destination (744 + 12 + 104 = 860px)
      React.createElement(
        "div",
        { className: "w-[860px] flex flex-col gap-2.5" },
        React.createElement("div", { className: "text-[20px] text-[#e6edf3]" }, T.step3),
        React.createElement(
          "div",
          { className: "w-[860px] flex flex-row items-center gap-[12px]" },
          React.createElement("input", {
            id: "out-dir",
            className: "w-[744px] h-[36px] px-3.5 bg-[#272e38] border border-[#444e5c] rounded-[6px] text-[#cdd6e0] text-[14px]",
            value: outDir,
            placeholder: "C:\\Pico11-Builds",
            onChange: (e) => !building && setOutDir(e.target.value),
          }),
          React.createElement(
            "button",
            {
              className: "w-[104px] h-[36px] bg-[#2f3743] border border-[#46505e] rounded-[6px] text-[#dce3eb] text-[14px] flex items-center justify-center",
              onClick: browseDir,
            },
            T.browseDots
          )
        )
      ),

      // Live Progress & Logs (only shown while building or after)
      building || logs.length > 0
        ? React.createElement(
            "div",
            { className: "w-[860px] bg-[#151a22] border border-[#2b3441] rounded-lg px-3.5 py-2 flex flex-col gap-1.5" },
            React.createElement(
              "div",
              { className: "flex flex-row items-center justify-between" },
              React.createElement("div", { className: "text-[12px] text-[#7dd3fc]" }, stepText || T.done),
              React.createElement("div", { className: "text-[12px] text-[#e6edf3]" }, progress + "%")
            ),
            React.createElement(
              "div",
              { className: "w-[830px] h-[6px] bg-[#242c38] rounded-full flex flex-row" },
              React.createElement("div", {
                className: "h-[6px] bg-[#38bdf8] rounded-full",
                style: { width: Math.max(2, progress) + "%" },
              })
            ),
            React.createElement(
              Ract.ScrollView,
              { id: "log-scroll", className: "h-[46px] flex flex-col gap-0.5" },
              logs.slice(-8).map((ln, idx) =>
                React.createElement("div", { key: idx, className: "text-[11px] text-[#8b949e]" }, ln)
              )
            )
          )
        : null
    ),

    // Footer Band (exact 62px height, #191f28, shrink-0, 860px inner width)
    React.createElement(
      "div",
      { className: "w-full h-[62px] shrink-0 bg-[#191f28] pl-[30px] border-t border-[#2b333f] flex flex-row items-center" },
      React.createElement(
        "div",
        { className: "w-[860px] flex flex-row items-center justify-between" },
        React.createElement(
          "div",
          {
            className:
              resultKind === "ok"
                ? "text-[12px] text-[#4ade80]"
                : resultKind === "err"
                ? "text-[12px] text-[#f87171]"
                : "text-[12px] text-[#8b949e]",
          },
          resultMsg || ""
        ),
        React.createElement(
          "div",
          { className: "flex flex-row items-center gap-3" },
          React.createElement(
            "div",
            { className: "h-[36px] px-5 bg-[#1e2633] border border-[#3a638f] rounded-full text-[#dce4ee] text-[13px] flex items-center justify-center" },
            "Est. ISO: ~" + estIsoGB + " GB"
          ),
          React.createElement(
            "button",
            {
              className: building || (isoInfo && !isoInfo.compatible)
                ? "h-[36px] px-6 bg-[#333c48] rounded-[7px] text-[#8b949e] text-[14px] flex items-center justify-center"
                : "h-[36px] px-6 bg-[#38bdf8] rounded-[7px] text-[#0b141e] text-[14px] font-semibold flex items-center justify-center",
              onClick: startBuild,
            },
            building ? T.buildingBtn : T.buildBtn
          )
        )
      )
    ),

    // Modal for incompatible ISO
    modalError
      ? React.createElement(
          "div",
          { className: "absolute top-0 left-0 right-0 bottom-0 bg-[#0b0f15] flex items-center justify-center p-6" },
          React.createElement(
            "div",
            { className: "w-[440px] bg-[#222831] border border-[#7f1d1d] rounded-xl p-5 flex flex-col gap-3" },
            React.createElement("div", { className: "text-[17px] text-[#fca5a5] font-semibold" }, modalError.title),
            React.createElement("div", { className: "text-[13px] text-[#cdd9e5]" }, T.detected + modalError.version),
            React.createElement("div", { className: "text-[13px] text-[#cdd9e5]" }, modalError.reason),
            React.createElement(
              "div",
              { className: "flex flex-row justify-end gap-2.5 pt-1" },
              React.createElement(
                "button",
                {
                  className: "px-4 py-2 bg-[#323944] border border-[#4b5563] rounded-md text-[#e6edf3] text-[13px]",
                  onClick: () => setModalError(null),
                },
                T.close
              ),
              React.createElement(
                "button",
                {
                  className: "px-4 py-2 bg-[#38bdf8] rounded-md text-[#09131c] text-[13px] font-semibold",
                  onClick: () => {
                    setModalError(null);
                    browseIso();
                  },
                },
                T.pickAnother
              )
            )
          )
        )
      : null
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(
  React.createElement(App, null)
);

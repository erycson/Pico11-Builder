#![windows_subsystem = "windows"]

use std::io::{BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use aura_core::{Backdrop, WindowConfig};
use ract_dom::{run_react_tsx_app_with_setup, NativeValue};

const CREATE_NO_WINDOW: u32 = 0x08000000;
const BUNDLE_CSS: &str = include_str!("../ui/bundle.css");
const BUNDLE_JS: &str = include_str!("../ui/bundle.js");

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lpModuleName: *const u16) -> isize;
    fn GetUserDefaultUILanguage() -> u16;
}

#[link(name = "user32")]
extern "system" {
    fn FindWindowW(lpClassName: *const u16, lpWindowName: *const u16) -> isize;
    fn LoadImageW(hInst: isize, name: usize, ty: u32, cx: i32, cy: i32, fuLoad: u32) -> isize;
    fn SendMessageW(hWnd: isize, msg: u32, wParam: usize, lParam: isize) -> isize;
}

fn spawn_window_icon_setter() {
    std::thread::spawn(|| {
        const IMAGE_ICON: u32 = 1;
        const LR_DEFAULTCOLOR: u32 = 0x0000;
        const WM_SETICON: u32 = 0x0080;
        const ICON_SMALL: usize = 0;
        const ICON_BIG: usize = 1;
        let title: Vec<u16> = "Pico11 ISO Builder\0".encode_utf16().collect();
        unsafe {
            let hinst = GetModuleHandleW(std::ptr::null());
            let icon_sm = LoadImageW(hinst, 1, IMAGE_ICON, 16, 16, LR_DEFAULTCOLOR);
            let icon_lg = LoadImageW(hinst, 1, IMAGE_ICON, 32, 32, LR_DEFAULTCOLOR);
            if icon_sm == 0 && icon_lg == 0 {
                return;
            }
            for _ in 0..80 {
                let hwnd = FindWindowW(std::ptr::null(), title.as_ptr());
                if hwnd != 0 {
                    if icon_sm != 0 {
                        SendMessageW(hwnd, WM_SETICON, ICON_SMALL, icon_sm);
                    }
                    if icon_lg != 0 {
                        SendMessageW(hwnd, WM_SETICON, ICON_BIG, icon_lg);
                    }
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        }
    });
}

#[derive(Default)]
struct BuildState {
    running: bool,
    progress: u32,
    step: String,
    logs: Vec<String>,
    output_iso: String,
    output_size_gb: String,
    error: String,
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {}
            c => out.push(c),
        }
    }
    out
}

fn val_to_str(v: NativeValue) -> String {
    match v {
        NativeValue::Json(s) | NativeValue::String(s) => s,
        _ => String::new(),
    }
}

fn json_get_str(body: &str, key: &str) -> String {
    let needle = format!("\"{}\"", key);
    let Some(pos) = body.find(&needle) else { return String::new() };
    let rest = &body[pos + needle.len()..];
    let Some(colon) = rest.find(':') else { return String::new() };
    let rest = rest[colon + 1..].trim_start();
    if !rest.starts_with('"') { return String::new(); }
    let mut out = String::new();
    let mut chars = rest[1..].chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            if let Some(n) = chars.next() {
                match n {
                    'n' => out.push('\n'),
                    'r' => out.push('\r'),
                    't' => out.push('\t'),
                    '\\' => out.push('\\'),
                    '"' => out.push('"'),
                    other => out.push(other),
                }
            }
        } else if c == '"' {
            break;
        } else {
            out.push(c);
        }
    }
    out
}

fn json_get_bool(body: &str, key: &str, def: bool) -> bool {
    let needle = format!("\"{}\"", key);
    let Some(pos) = body.find(&needle) else { return def };
    let rest = &body[pos + needle.len()..];
    let Some(colon) = rest.find(':') else { return def };
    let r = rest[colon + 1..].trim_start();
    if r.starts_with("true") { true } else if r.starts_with("false") { false } else { def }
}

fn json_get_num(body: &str, key: &str, def: i32) -> i32 {
    let needle = format!("\"{}\"", key);
    let Some(pos) = body.find(&needle) else { return def };
    let rest = &body[pos + needle.len()..];
    let Some(colon) = rest.find(':') else { return def };
    let r = rest[colon + 1..].trim_start();
    let num: String = r.chars().take_while(|c| c.is_ascii_digit() || *c == '-').collect();
    num.parse().unwrap_or(def)
}

fn base_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn open_dialog(is_folder: bool) -> String {
    let ps = if is_folder {
        "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Selecione a pasta de destino para a ISO do Pico11'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }"
    } else {
        "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Filter = 'Imagens ISO (*.iso)|*.iso|Todos os arquivos (*.*)|*.*'; $d.Title = 'Selecione a ISO original do Windows 11'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.FileName }"
    };
    let out = Command::new("powershell.exe")
        .args(["-NoProfile", "-STA", "-Command", ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    out.ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

fn inspect_iso_via_node(dir: &Path, iso_path: &str) -> String {
    let script = format!(
        "import('./iso-engine.mjs').then(async m => console.log(JSON.stringify(await m.inspectIso({:?}))))",
        iso_path
    );
    let out = Command::new("node")
        .current_dir(dir)
        .args(["--input-type=module", "-e", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    out.ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| s.starts_with('{'))
        .unwrap_or_else(|| "null".to_string())
}

fn state_to_json(st: &BuildState) -> String {
    let logs_json: Vec<String> = st.logs.iter().map(|l| format!("\"{}\"", json_escape(l))).collect();
    format!(
        "{{\"running\":{},\"progress\":{},\"step\":\"{}\",\"logs\":[{}],\"outputIso\":\"{}\",\"outputSizeGB\":\"{}\",\"error\":\"{}\"}}",
        st.running,
        st.progress,
        json_escape(&st.step),
        logs_json.join(","),
        json_escape(&st.output_iso),
        json_escape(&st.output_size_gb),
        json_escape(&st.error)
    )
}

fn main() {
    spawn_window_icon_setter();
    let dir = base_dir();
    let state = Arc::new(Mutex::new(BuildState::default()));

    let config = WindowConfig {
        title: "Pico11 ISO Builder".to_string(),
        width: 920,
        height: 552,
        dark_titlebar: true,
        backdrop: Backdrop::None,
        ..Default::default()
    };

    let d1 = dir.clone();
    let d2 = dir.clone();
    let d3 = dir.clone();
    let st_status = Arc::clone(&state);
    let st_build = Arc::clone(&state);

    let args: Vec<String> = std::env::args().collect();
    let lang = args
        .iter()
        .find_map(|a| a.strip_prefix("--lang="))
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            let lcid = unsafe { GetUserDefaultUILanguage() };
            if (lcid & 0x03ff) == 0x16 { "pt".to_string() } else { "en".to_string() }
        });
    let js_code = format!("globalThis.__PICO_LANG__ = '{lang}';\n{BUNDLE_JS}");

    let res = run_react_tsx_app_with_setup(
        config,
        BUNDLE_CSS.to_string(),
        js_code,
        "bundle.js",
        move |engine| {
            engine.register_async_command("defaults", move |_| {
                let default_out = d1.join("pico11-builds");
                let out_str = default_out.to_string_lossy().to_string();
                Ok(NativeValue::Json(format!(
                    "{{\"isoPath\":\"\",\"isoInfo\":null,\"outDir\":\"{}\"}}",
                    json_escape(&out_str)
                )))
            });

            engine.register_async_command("browse_iso", move |_| {
                let p = open_dialog(false);
                let info = if !p.is_empty() && Path::new(&p).exists() {
                    inspect_iso_via_node(&d2, &p)
                } else {
                    "null".to_string()
                };
                Ok(NativeValue::Json(format!(
                    "{{\"path\":\"{}\",\"isoInfo\":{}}}",
                    json_escape(&p),
                    info
                )))
            });

            engine.register_async_command("browse_dir", |_| {
                let p = open_dialog(true);
                Ok(NativeValue::Json(format!("{{\"path\":\"{}\"}}", json_escape(&p))))
            });

            engine.register_command("status", move |_| {
                let st = st_status.lock().unwrap();
                Ok(NativeValue::Json(state_to_json(&st)))
            });

            engine.register_command("start_build", move |val| {
                let body = val_to_str(val);
                let iso = json_get_str(&body, "isoPath");
                let out = json_get_str(&body, "outDir");
                let shell = json_get_str(&body, "shell");
                let edge = json_get_bool(&body, "withBrowser", true);
                let defender = json_get_bool(&body, "withDefender", false);
                let all_drv = json_get_bool(&body, "allDrivers", false);
                let pagefile = json_get_num(&body, "pagefile", 256);
                let with_ram_trim = json_get_bool(&body, "withRamTrim", true);
                let bypass = json_get_bool(&body, "bypassChecks", true);

                {
                    let mut st = st_build.lock().unwrap();
                    if st.running {
                        return Ok(NativeValue::Json("{\"error\":\"Ja existe um build em andamento.\"}".to_string()));
                    }
                    *st = BuildState {
                        running: true,
                        progress: 2,
                        step: "Iniciando build da ISO...".to_string(),
                        logs: vec!["Iniciando motor Pico11 ISO Builder...".to_string()],
                        output_iso: String::new(),
                        output_size_gb: String::new(),
                        error: String::new(),
                    };
                }

                let st_bg = Arc::clone(&st_build);
                let work_dir = d3.clone();
                std::thread::spawn(move || {
                    let args = vec![
                        "iso-engine.mjs".to_string(),
                        format!("--iso={}", iso),
                        format!("--out={}", out),
                        format!("--shell={}", if shell.is_empty() { "picoshell" } else { &shell }),
                        format!("--edge={}", edge),
                        format!("--defender={}", defender),
                        format!("--allDrivers={}", all_drv),
                        format!("--pagefile={}", pagefile),
                        format!("--ramtrim={}", with_ram_trim),
                        format!("--bypass={}", bypass),
                    ];
                    let child = Command::new("node")
                        .current_dir(&work_dir)
                        .args(&args)
                        .stdout(Stdio::piped())
                        .stderr(Stdio::piped())
                        .creation_flags(CREATE_NO_WINDOW)
                        .spawn();
                    match child {
                        Ok(mut ch) => {
                            if let Some(stdout) = ch.stdout.take() {
                                for line in BufReader::new(stdout).lines().flatten() {
                                    let mut st = st_bg.lock().unwrap();
                                    if let Some(rest) = line.strip_prefix('[') {
                                        if let Some(pct_end) = rest.find("%]") {
                                            if let Ok(p) = rest[..pct_end].parse::<u32>() {
                                                st.progress = p;
                                            }
                                            let msg = rest[pct_end + 2..].trim().to_string();
                                            if let Some(pos) = msg.find("... ") {
                                                st.step = msg[..pos + 3].to_string();
                                            }
                                            if let Some(pos) = msg.find("ISO gerada com sucesso: ") {
                                                let tail = &msg[pos + "ISO gerada com sucesso: ".len()..];
                                                if let Some(p_open) = tail.rfind(" (") {
                                                    st.output_iso = tail[..p_open].to_string();
                                                    st.output_size_gb = tail[p_open + 2..].trim_end_matches(" GB)").to_string();
                                                }
                                            }
                                            st.logs.push(msg);
                                            if st.logs.len() > 80 { st.logs.remove(0); }
                                            continue;
                                        }
                                    }
                                    st.logs.push(line);
                                    if st.logs.len() > 80 { st.logs.remove(0); }
                                }
                            }
                            let status = ch.wait();
                            let mut st = st_bg.lock().unwrap();
                            st.running = false;
                            match status {
                                Ok(s) if s.success() => {
                                    st.progress = 100;
                                    st.step = "Concluido!".to_string();
                                }
                                Ok(s) => {
                                    st.error = format!("Processo terminou com codigo {:?}", s.code());
                                }
                                Err(e) => st.error = e.to_string(),
                            }
                        }
                        Err(e) => {
                            let mut st = st_bg.lock().unwrap();
                            st.running = false;
                            st.error = format!("Falha ao iniciar Node.js: {e}");
                        }
                    }
                });

                Ok(NativeValue::Json("{\"ok\":true}".to_string()))
            });

            Ok(())
        },
    );

    if let Err(err) = res {
        eprintln!("Pico11 Builder error: {err}");
        std::process::exit(1);
    }
}

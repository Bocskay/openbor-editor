//! Native side of OpenBOR Editor: file access, safe saving and launching the engine.
//!
//! The UI never writes files itself. Every save goes through `write_text`,
//! which keeps the file's original encoding, copies the previous version into
//! `<module>/.openbor-editor/backups/<timestamp>/` and replaces the file
//! atomically.

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Emitter, Manager};

/// Process id of the engine we started, while it runs.
#[derive(Default)]
struct EngineState(Mutex<Option<u32>>);

mod pak;

const EDITOR_DIR: &str = ".openbor-editor";
const SKIP_DIRS: &[&str] = &[EDITOR_DIR, ".git", "node_modules"];

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// The module root is the folder that contains `data/` (any letter case).
#[tauri::command]
fn find_module_root(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if p.file_name().map(|n| n.to_string_lossy().eq_ignore_ascii_case("data")) == Some(true) {
        if let Some(parent) = p.parent() {
            return Ok(parent.to_string_lossy().into_owned());
        }
    }
    for entry in fs::read_dir(&p).map_err(err)? {
        let entry = entry.map_err(err)?;
        if entry.file_type().map_err(err)?.is_dir()
            && entry.file_name().to_string_lossy().eq_ignore_ascii_case("data")
        {
            return Ok(path);
        }
    }
    Err(format!("No data folder found in {path}. Pick the folder that contains data, or the data folder itself."))
}

fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            if !SKIP_DIRS.contains(&name.as_str()) {
                walk(root, &path, out)?;
            }
        } else if let Ok(rel) = path.strip_prefix(root) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
    Ok(())
}

#[derive(Serialize)]
struct Plugin {
    file: String,
    code: String,
}

/// Editor plugins for this module: `<module>/.openbor-editor/plugins/*.js`.
/// The UI only runs them after the user trusts this exact code.
#[tauri::command]
fn list_plugins(root: String) -> Vec<Plugin> {
    let dir = PathBuf::from(root).join(EDITOR_DIR).join("plugins");
    let mut out: Vec<Plugin> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().to_lowercase().ends_with(".js"))
        .filter_map(|e| {
            let code = fs::read_to_string(e.path()).ok()?;
            Some(Plugin { file: e.file_name().to_string_lossy().into_owned(), code })
        })
        .collect();
    out.sort_by_key(|p| p.file.to_lowercase());
    out
}

/// Every file under the module root, as relative paths with forward slashes.
#[tauri::command]
fn list_files(root: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(root);
    let mut out = Vec::new();
    walk(&root, &root, &mut out).map_err(err)?;
    out.sort_by_key(|s| s.to_lowercase());
    Ok(out)
}

#[derive(Serialize)]
struct TextFile {
    text: String,
    /// "utf8", "utf8bom" or "latin1"; passed back to `write_text` so bytes round-trip.
    encoding: String,
}

#[tauri::command]
fn read_text(path: String) -> Result<TextFile, String> {
    let bytes = fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        if let Ok(s) = std::str::from_utf8(&bytes[3..]) {
            return Ok(TextFile { text: s.to_owned(), encoding: "utf8bom".into() });
        }
    }
    match String::from_utf8(bytes) {
        Ok(text) => Ok(TextFile { text, encoding: "utf8".into() }),
        // Not UTF-8: map each byte to one char so saving gives the same bytes back.
        Err(e) => Ok(TextFile {
            text: e.into_bytes().iter().map(|&b| b as char).collect(),
            encoding: "latin1".into(),
        }),
    }
}

fn encode(text: &str, encoding: &str) -> Result<Vec<u8>, String> {
    match encoding {
        "latin1" => text
            .chars()
            .map(|c| {
                u8::try_from(c as u32)
                    .map_err(|_| format!("The character '{c}' can't be saved in this file's encoding."))
            })
            .collect(),
        "utf8bom" => {
            let mut v = vec![0xEF, 0xBB, 0xBF];
            v.extend_from_slice(text.as_bytes());
            Ok(v)
        }
        _ => Ok(text.as_bytes().to_vec()),
    }
}

fn timestamp() -> String {
    chrono::Local::now().format("%Y-%m-%d_%H-%M-%S").to_string()
}

/// Save a file inside the module. Returns the backup path when a previous version existed.
#[tauri::command]
fn write_text(root: String, rel: String, text: String, encoding: String) -> Result<Option<String>, String> {
    let root = PathBuf::from(root);
    let target = root.join(&rel);
    let bytes = encode(&text, &encoding)?;

    let mut backup = None;
    if target.exists() {
        if fs::read(&target).map_err(err)? == bytes {
            return Ok(None);
        }
        let dest = root.join(EDITOR_DIR).join("backups").join(timestamp()).join(&rel);
        fs::create_dir_all(dest.parent().unwrap()).map_err(err)?;
        fs::copy(&target, &dest).map_err(err)?;
        backup = Some(dest.to_string_lossy().into_owned());
    } else if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }

    let tmp = target.with_extension("openbor-editor-tmp");
    {
        let mut f = fs::File::create(&tmp).map_err(err)?;
        f.write_all(&bytes).map_err(err)?;
        f.sync_all().map_err(err)?;
    }
    fs::rename(&tmp, &target).map_err(err)?;
    Ok(backup)
}

/// Save binary data inside the module (e.g. a recoloured palette image), with the same
/// backup and atomic replace as `write_text`.
#[tauri::command]
fn write_bytes(root: String, rel: String, data: Vec<u8>) -> Result<Option<String>, String> {
    let root = PathBuf::from(root);
    let target = root.join(&rel);
    let mut backup = None;
    if target.exists() {
        if fs::read(&target).map_err(err)? == data {
            return Ok(None);
        }
        let dest = root.join(EDITOR_DIR).join("backups").join(timestamp()).join(&rel);
        fs::create_dir_all(dest.parent().unwrap()).map_err(err)?;
        fs::copy(&target, &dest).map_err(err)?;
        backup = Some(dest.to_string_lossy().into_owned());
    } else if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let tmp = target.with_extension("openbor-editor-tmp");
    {
        let mut f = fs::File::create(&tmp).map_err(err)?;
        f.write_all(&data).map_err(err)?;
        f.sync_all().map_err(err)?;
    }
    fs::rename(&tmp, &target).map_err(err)?;
    Ok(backup)
}

/// Raw bytes of a file (sprites), sent to the UI without JSON encoding.
#[tauri::command]
fn read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = fs::read(&path).map_err(|e| format!("{path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Look for OpenBOR.exe next to the module and in its parent folders.
#[tauri::command]
fn guess_engine(root: String) -> Option<String> {
    let names = ["OpenBOR.exe", "OpenBOR"];
    let mut dir = Some(PathBuf::from(root));
    while let Some(d) = dir {
        for n in names {
            let p = d.join(n);
            if p.is_file() {
                return Some(p.to_string_lossy().into_owned());
            }
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    None
}

fn find_exes(dir: &Path, depth: u32, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if depth > 0 {
                find_exes(&p, depth - 1, out);
            }
        } else {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if name.starts_with("openbor") && name.ends_with(".exe") {
                out.push(p.to_string_lossy().into_owned());
            }
        }
    }
}

/// Engine builds near the module: OpenBOR.exe in any parent folder, plus
/// anything under a parent's downloads/engine folder (e.g. a 3.x build for older mods).
#[tauri::command]
fn find_engines(root: String) -> Vec<String> {
    let mut out = Vec::new();
    let mut dir = Some(PathBuf::from(root));
    while let Some(d) = dir {
        let exe = d.join("OpenBOR.exe");
        if exe.is_file() {
            out.push(exe.to_string_lossy().into_owned());
        }
        let engines = d.join("downloads").join("engine");
        if engines.is_dir() {
            find_exes(&engines, 6, &mut out);
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    out.dedup();
    out
}

#[derive(Clone, Serialize)]
struct EngineExit {
    code: Option<i32>,
}

/// Run the engine with the module root as its working folder, so it plays the
/// unpacked data/ folder. The engine writes Logs/, Saves/ and ScreenShots/ there.
#[tauri::command]
fn play(app: AppHandle, root: String, engine: String) -> Result<u32, String> {
    let mut child = Command::new(&engine)
        .current_dir(&root)
        .spawn()
        .map_err(|e| format!("Couldn't start {engine}: {e}"))?;
    let pid = child.id();
    *app.state::<EngineState>().0.lock().unwrap() = Some(pid);
    std::thread::spawn(move || {
        let code = child.wait().ok().and_then(|s| s.code());
        {
            let st = app.state::<EngineState>();
            let mut cur = st.0.lock().unwrap();
            if *cur == Some(pid) {
                *cur = None;
            }
        }
        let _ = app.emit("engine-exited", EngineExit { code });
    });
    Ok(pid)
}

/// Close the engine we started (for restart-on-save). The usual
/// `engine-exited` event follows.
#[tauri::command]
fn stop_engine(state: tauri::State<EngineState>) -> Result<bool, String> {
    let Some(pid) = *state.0.lock().unwrap() else { return Ok(false) };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000) // no console window
            .status()
            .map_err(err)?;
    }
    #[cfg(not(windows))]
    Command::new("kill").arg(pid.to_string()).status().map_err(err)?;
    Ok(true)
}

/// Last-modified times (ms since 1970) of module files; None if missing.
/// The UI polls this to reload files changed by other programs.
#[tauri::command]
fn stat_files(root: String, rels: Vec<String>) -> Vec<Option<f64>> {
    let root = PathBuf::from(root);
    rels.iter()
        .map(|r| {
            fs::metadata(root.join(r))
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as f64)
        })
        .collect()
}

/// Pack the module's data folder into a .pak.
#[tauri::command]
fn pack_module(root: String, out: String) -> Result<pak::PackStats, String> {
    pak::pack(Path::new(&root), Path::new(&out))
}

#[tauri::command]
fn list_pak(path: String) -> Result<Vec<pak::Entry>, String> {
    pak::list(Path::new(&path))
}

/// Extract a .pak into a new or empty folder.
#[tauri::command]
fn unpack_pak(path: String, dest: String) -> Result<usize, String> {
    pak::unpack(Path::new(&path), Path::new(&dest))
}

/// Build a playable release folder: engine, Paks/<name>.pak, Logs, Saves, ScreenShots.
#[tauri::command]
fn export_release(root: String, engine: String, dest: String, name: String) -> Result<pak::Release, String> {
    pak::export_release(Path::new(&root), Path::new(&engine), Path::new(&dest), &name)
}

/// Copy a file inside the module without overwriting (for templates that reuse sprites).
#[tauri::command]
fn copy_file(root: String, from: String, to: String) -> Result<(), String> {
    let root = PathBuf::from(root);
    let (src, dst) = (root.join(&from), root.join(&to));
    if dst.exists() {
        return Err(format!("{to} already exists."));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    fs::copy(&src, &dst).map(|_| ()).map_err(|e| format!("{from}: {e}"))
}

/// "missing", "empty" or "used": whether a folder can take a new game.
#[tauri::command]
fn dir_state(path: String) -> String {
    match fs::read_dir(&path) {
        Err(_) => "missing".into(),
        Ok(mut rd) => if rd.next().is_none() { "empty".into() } else { "used".into() },
    }
}

/// Copy a folder tree for a new game. `skip` holds lower-case paths relative
/// to `from` (forward slashes); a skipped folder skips everything inside it.
/// Never overwrites: an existing file stops the copy.
#[tauri::command]
fn copy_tree(from: String, to: String, skip: Vec<String>) -> Result<usize, String> {
    fn go(src: &Path, dst: &Path, rel: &str, skip: &[String], n: &mut usize) -> Result<(), String> {
        fs::create_dir_all(dst).map_err(err)?;
        for entry in fs::read_dir(src).map_err(err)?.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let r = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            if skip.iter().any(|s| *s == r.to_lowercase()) {
                continue;
            }
            let (s, d) = (entry.path(), dst.join(&name));
            if entry.file_type().map_err(err)?.is_dir() {
                go(&s, &d, &r, skip, n)?;
            } else {
                if d.exists() {
                    return Err(format!("{} already exists.", d.display()));
                }
                fs::copy(&s, &d).map_err(|e| format!("{r}: {e}"))?;
                *n += 1;
            }
        }
        Ok(())
    }
    let mut n = 0;
    go(Path::new(&from), Path::new(&to), "", &skip, &mut n)?;
    Ok(n)
}

/// Starter game templates near the engine: folders named openbor_template_*
/// (holding a data folder) under a parent's downloads/samples.
#[tauri::command]
fn find_templates(start: String) -> Vec<String> {
    fn has_data(p: &Path) -> bool {
        fs::read_dir(p).map(|rd| rd.flatten().any(|e| e.path().is_dir() && e.file_name().to_string_lossy().eq_ignore_ascii_case("data"))).unwrap_or(false)
    }
    fn scan(d: &Path, depth: u32, out: &mut Vec<String>) {
        if has_data(d) {
            out.push(d.to_string_lossy().into_owned());
            return;
        }
        if depth == 0 {
            return;
        }
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                scan(&e.path(), depth - 1, out);
            }
        }
    }
    let mut out = Vec::new();
    let mut dir = Some(PathBuf::from(start));
    while let Some(d) = dir {
        let samples = d.join("downloads").join("samples");
        if samples.is_dir() {
            for e in fs::read_dir(&samples).into_iter().flatten().flatten() {
                if e.file_name().to_string_lossy().to_lowercase().starts_with("openbor_template") && e.path().is_dir() {
                    scan(&e.path(), 2, &mut out);
                }
            }
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    out.sort();
    out.dedup();
    out
}

/// Show a folder in the system file manager.
#[tauri::command]
fn reveal(path: String) -> Result<(), String> {
    #[cfg(windows)]
    let cmd = "explorer";
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    Command::new(cmd).arg(&path).spawn().map(|_| ()).map_err(err)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(EngineState::default())
        .invoke_handler(tauri::generate_handler![
            find_module_root,
            list_files,
            read_text,
            write_text,
            write_bytes,
            read_bytes,
            guess_engine,
            find_engines,
            play,
            stop_engine,
            stat_files,
            list_plugins,
            dir_state,
            copy_tree,
            find_templates,
            pack_module,
            list_pak,
            unpack_pak,
            export_release,
            copy_file,
            reveal
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

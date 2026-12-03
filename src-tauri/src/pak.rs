//! OpenBOR .pak archives (engine/source/gamelib/packfile.c, tools/borpak).
//!
//! Layout: "PACK", a 32-bit format id (0 = PAK32, 1 = PAK64), the file data,
//! a table of entries, then the table's offset as the last 4 (PAK32) or 8
//! (PAK64) bytes. Each entry is record_size (u32), data offset and size (u32
//! or u64), then the name and a trailing NUL. Names are rooted at "data" and
//! use backslashes, which every engine version accepts. We write PAK32, the
//! format every engine reads; we read both.

use serde::Serialize;
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

const MAGIC: &[u8; 4] = b"PACK";
/// Files that are never part of a game.
const JUNK: &[&str] = &["thumbs.db", "desktop.ini", ".ds_store"];

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Entry {
    /// Path inside the pak with forward slashes, e.g. data/chars/hero/hero.txt
    pub name: String,
    pub offset: u64,
    pub size: u64,
}

#[derive(Serialize, Debug)]
pub struct PackStats {
    pub files: usize,
    pub bytes: u64,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// The module's data folder, whatever its letter case.
pub fn data_dir(root: &Path) -> Result<PathBuf, String> {
    for e in fs::read_dir(root).map_err(err)? {
        let e = e.map_err(err)?;
        if e.file_type().map_err(err)?.is_dir() && e.file_name().to_string_lossy().eq_ignore_ascii_case("data") {
            return Ok(e.path());
        }
    }
    Err(format!("No data folder in {}", root.display()))
}

fn collect(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) -> io::Result<()> {
    let mut items: Vec<_> = fs::read_dir(dir)?.collect::<Result<_, _>>()?;
    items.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());
    for e in items {
        let name = e.file_name().to_string_lossy().into_owned();
        let p = e.path();
        if e.file_type()?.is_dir() {
            collect(&p, &format!("{prefix}\\{name}"), out)?;
        } else if !JUNK.contains(&name.to_lowercase().as_str()) && !name.ends_with(".openbor-editor-tmp") {
            out.push((format!("{prefix}\\{name}"), p));
        }
    }
    Ok(())
}

/// Pack `<root>/data` into `out` (PAK32). Writes to a temporary file first.
pub fn pack(root: &Path, out: &Path) -> Result<PackStats, String> {
    let data = data_dir(root)?;
    let mut files = Vec::new();
    collect(&data, "data", &mut files).map_err(err)?;
    if let Some(parent) = out.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let tmp = out.with_extension("pak.tmp");
    let result = (|| -> Result<PackStats, String> {
        let mut w = BufWriter::new(File::create(&tmp).map_err(err)?);
        w.write_all(MAGIC).map_err(err)?;
        w.write_all(&0u32.to_le_bytes()).map_err(err)?;
        let mut pos: u64 = 8;
        let mut table: Vec<(Vec<u8>, u64, u64)> = Vec::with_capacity(files.len());
        for (name, path) in &files {
            let mut f = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
            let size = io::copy(&mut f, &mut w).map_err(err)?;
            table.push((name.as_bytes().to_vec(), pos, size));
            pos += size;
        }
        let table_offset = pos;
        for (name, off, size) in &table {
            let record = 12 + name.len() as u64 + 1;
            if off + size > u32::MAX as u64 || table_offset + record > u32::MAX as u64 {
                return Err("The game is over 4 GB, too big for a .pak that every engine can read.".into());
            }
            w.write_all(&(record as u32).to_le_bytes()).map_err(err)?;
            w.write_all(&(*off as u32).to_le_bytes()).map_err(err)?;
            w.write_all(&(*size as u32).to_le_bytes()).map_err(err)?;
            w.write_all(name).map_err(err)?;
            w.write_all(&[0]).map_err(err)?;
        }
        w.write_all(&(table_offset as u32).to_le_bytes()).map_err(err)?;
        w.flush().map_err(err)?;
        Ok(PackStats { files: table.len(), bytes: table_offset })
    })();
    match result {
        Ok(s) => {
            fs::rename(&tmp, out).map_err(err)?;
            Ok(s)
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

fn read_u32(b: &[u8], at: usize) -> u64 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap()) as u64
}
fn read_u64(b: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(b[at..at + 8].try_into().unwrap())
}

fn decode_name(raw: &[u8]) -> String {
    let s = match std::str::from_utf8(raw) {
        Ok(s) => s.to_owned(),
        // Older packers wrote the Windows code page; map bytes one to one.
        Err(_) => raw.iter().map(|&b| b as char).collect(),
    };
    s.replace('\\', "/")
}

/// List a pak's files.
pub fn list(path: &Path) -> Result<Vec<Entry>, String> {
    let mut f = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let len = f.metadata().map_err(err)?.len();
    let mut head = [0u8; 8];
    if len < 12 || f.read_exact(&mut head).is_err() || &head[0..4] != MAGIC {
        return Err(format!("{} is not an OpenBOR .pak file.", path.display()));
    }
    let wide = match u32::from_le_bytes(head[4..8].try_into().unwrap()) {
        0 => false,
        1 => true,
        n => return Err(format!("Unknown .pak format {n}.")),
    };
    let footer = if wide { 8 } else { 4 };
    f.seek(SeekFrom::End(-(footer as i64))).map_err(err)?;
    let mut fb = vec![0u8; footer];
    f.read_exact(&mut fb).map_err(err)?;
    let table_offset = if wide { read_u64(&fb, 0) } else { read_u32(&fb, 0) };
    let table_end = len - footer as u64;
    if table_offset < 8 || table_offset > table_end {
        return Err("The .pak's file table is damaged.".into());
    }
    f.seek(SeekFrom::Start(table_offset)).map_err(err)?;
    let mut table = vec![0u8; (table_end - table_offset) as usize];
    f.read_exact(&mut table).map_err(err)?;
    let head_len = if wide { 20 } else { 12 };
    let mut out = Vec::new();
    let mut at = 0usize;
    while at + head_len < table.len() {
        let record = read_u32(&table, at) as usize;
        if record <= head_len || at + record > table.len() {
            break;
        }
        let (offset, size) = if wide { (read_u64(&table, at + 4), read_u64(&table, at + 12)) } else { (read_u32(&table, at + 4), read_u32(&table, at + 8)) };
        let raw = &table[at + head_len..at + record];
        let raw = &raw[..raw.iter().position(|&b| b == 0).unwrap_or(raw.len())];
        if offset + size > table_offset {
            return Err(format!("The .pak entry {} points outside the file.", decode_name(raw)));
        }
        out.push(Entry { name: decode_name(raw), offset, size });
        at += record;
    }
    Ok(out)
}

/// A pak name as a safe relative path (no "..", no drive or root).
fn safe_rel(name: &str) -> Option<PathBuf> {
    let p = PathBuf::from(name.trim_start_matches(['/', '\\']));
    if p.components().all(|c| matches!(c, Component::Normal(_))) && p.components().next().is_some() {
        Some(p)
    } else {
        None
    }
}

/// Extract every file into `dest`. Refuses to overwrite anything already there.
pub fn unpack(path: &Path, dest: &Path) -> Result<usize, String> {
    let entries = list(path)?;
    let mut targets = Vec::with_capacity(entries.len());
    for e in &entries {
        let rel = safe_rel(&e.name).ok_or_else(|| format!("Unsafe path in the .pak: {}", e.name))?;
        let t = dest.join(rel);
        if t.exists() {
            return Err(format!("{} already exists. Unpack into an empty folder.", t.display()));
        }
        targets.push(t);
    }
    let mut r = BufReader::new(File::open(path).map_err(err)?);
    for (e, t) in entries.iter().zip(&targets) {
        fs::create_dir_all(t.parent().unwrap()).map_err(err)?;
        r.seek(SeekFrom::Start(e.offset)).map_err(err)?;
        let mut w = BufWriter::new(File::create(t).map_err(|x| format!("{}: {x}", t.display()))?);
        let n = io::copy(&mut (&mut r).take(e.size), &mut w).map_err(err)?;
        if n != e.size {
            return Err(format!("{} is cut short in the .pak.", e.name));
        }
        w.flush().map_err(err)?;
    }
    Ok(entries.len())
}

#[derive(Serialize, Debug)]
pub struct Release {
    pub folder: String,
    pub engine: String,
    pub pak: String,
    pub files: usize,
    pub bytes: u64,
}

/// Lay out a playable game: the engine (plus any DLLs beside it), Paks/<name>.pak
/// and the empty folders the engine writes to. `dest` must be new or empty.
pub fn export_release(root: &Path, engine: &Path, dest: &Path, name: &str) -> Result<Release, String> {
    if dest.exists() && fs::read_dir(dest).map_err(err)?.next().is_some() {
        return Err(format!("{} is not empty. Pick a new or empty folder.", dest.display()));
    }
    let data = data_dir(root)?;
    if dest.starts_with(&data) {
        return Err("The release folder can't be inside the data folder.".into());
    }
    if !engine.is_file() {
        return Err(format!("Engine not found: {}", engine.display()));
    }
    fs::create_dir_all(dest).map_err(err)?;
    let exe_name = engine.file_name().unwrap();
    let exe = dest.join(exe_name);
    fs::copy(engine, &exe).map_err(err)?;
    if let Some(dir) = engine.parent() {
        for e in fs::read_dir(dir).map_err(err)?.flatten() {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if n.ends_with(".dll") {
                fs::copy(e.path(), dest.join(e.file_name())).map_err(err)?;
            }
        }
    }
    for d in ["Paks", "Logs", "Saves", "ScreenShots"] {
        fs::create_dir_all(dest.join(d)).map_err(err)?;
    }
    let pak = dest.join("Paks").join(format!("{name}.pak"));
    let s = pack(root, &pak)?;
    Ok(Release {
        folder: dest.to_string_lossy().into_owned(),
        engine: exe.to_string_lossy().into_owned(),
        pak: pak.to_string_lossy().into_owned(),
        files: s.files,
        bytes: s.bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("obpak-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn round_trip() {
        let root = tmp("rt");
        fs::create_dir_all(root.join("Data/chars/héro")).unwrap();
        fs::write(root.join("Data/models.txt"), b"load hero data/chars/hero/hero.txt\r\n").unwrap();
        fs::write(root.join("Data/chars/héro/a.gif"), vec![7u8; 5000]).unwrap();
        fs::write(root.join("Data/Thumbs.db"), b"x").unwrap();
        let pak = root.join("out/game.pak");
        let s = pack(&root, &pak).unwrap();
        assert_eq!(s.files, 2);
        let bytes = fs::read(&pak).unwrap();
        assert_eq!(&bytes[0..8], b"PACK\0\0\0\0");
        let l = list(&pak).unwrap();
        assert_eq!(l.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), vec!["data/chars/héro/a.gif", "data/models.txt"]);
        // Names are stored with backslashes, like borpak.
        assert!(bytes.windows(15).any(|w| w == b"data\\models.txt"));
        let out = root.join("unpacked");
        assert_eq!(unpack(&pak, &out).unwrap(), 2);
        assert_eq!(fs::read(out.join("data/chars/héro/a.gif")).unwrap(), vec![7u8; 5000]);
        assert!(unpack(&pak, &out).unwrap_err().contains("already exists"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn rejects_unsafe_names() {
        assert!(safe_rel("data/../../x").is_none());
        assert!(safe_rel("C:/x").is_none());
        assert_eq!(safe_rel("\\data\\a.txt"), Some(PathBuf::from("data\\a.txt")));
    }

    /// Packs the sandbox into a release folder for a manual engine check:
    ///   OBPAK_ROOT=... OBPAK_ENGINE=... OBPAK_DEST=... cargo test release_from_env -- --ignored
    #[test]
    #[ignore]
    fn release_from_env() {
        let (Ok(root), Ok(engine), Ok(dest)) = (std::env::var("OBPAK_ROOT"), std::env::var("OBPAK_ENGINE"), std::env::var("OBPAK_DEST")) else {
            return;
        };
        let r = export_release(Path::new(&root), Path::new(&engine), Path::new(&dest), "test").unwrap();
        println!("{r:?}");
    }
}

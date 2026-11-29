//! Native macOS filesystem utilities (move to Trash and Reveal in Finder)
//! backing Aed's sidebar and tab context actions.

use std::path::{Path, PathBuf};

#[cfg(target_os = "macos")]
fn file_url(path: &Path) -> objc2::rc::Retained<objc2_foundation::NSURL> {
    let s = path.to_string_lossy();
    objc2_foundation::NSURL::fileURLWithPath(&objc2_foundation::NSString::from_str(&s))
}

fn symlink_meta(path: &str) -> Result<(PathBuf, std::fs::Metadata), String> {
    if path.is_empty() {
        return Err("Path is empty".to_owned());
    }
    let p = PathBuf::from(path);
    if !p.is_absolute() {
        return Err(format!("Path must be absolute: {path}"));
    }
    let meta = std::fs::symlink_metadata(&p).map_err(|err| format!("Cannot access `{path}`: {err}"))?;
    Ok((p, meta))
}

/// Verify `path` is an existing absolute path (following symlink-self metadata so
/// broken symlinks remain valid targets for Trash).
pub fn validate_existing_path(path: &str) -> Result<PathBuf, String> {
    symlink_meta(path).map(|(p, _)| p)
}

fn default_writable_roots() -> Vec<PathBuf> {
    let mut roots = vec![PathBuf::from("/tmp")];
    if let Some(home) = std::env::var_os("HOME").filter(|h| !h.is_empty()) {
        roots.push(PathBuf::from(home));
    }
    roots
}

/// Enforce `nsh.json` `capabilities.fs.write` (`${homeDir}`, `/tmp`): `path` must
/// sit strictly inside one of the canonicalized writable roots (never a root itself,
/// and canonicalizing `parent` blocks symlinked-directory escapes while still letting
/// broken symlinks inside a workspace be moved to Trash).
pub fn validate_trash_target(path: &str, writable_roots: &[PathBuf]) -> Result<PathBuf, String> {
    let checked = validate_existing_path(path)?;
    let file_name = checked
        .file_name()
        .ok_or_else(|| format!("Refusing to trash root directory: `{path}`"))?;
    let parent = checked
        .parent()
        .ok_or_else(|| format!("Refusing to trash root directory: `{path}`"))?;
    let canon_parent = std::fs::canonicalize(parent)
        .map_err(|err| format!("Cannot resolve parent of `{path}`: {err}"))?;
    let resolved_entry = canon_parent.join(file_name);

    let allowed = writable_roots
        .iter()
        .filter_map(|root| std::fs::canonicalize(root).ok())
        .any(|canon_root| resolved_entry != canon_root && resolved_entry.starts_with(&canon_root));
    if !allowed {
        return Err(format!("Refusing to trash path outside writable workspace roots: `{path}`"));
    }
    Ok(checked)
}

/// Return a stable filesystem identity (`"dev:ino"`) for an existing absolute
/// `path` without following symlinks, or `None` when inaccessible.
pub fn file_id(path: &str) -> Option<String> {
    let (_, meta) = symlink_meta(path).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        None
    }
}

/// Move `path` to the user's macOS Trash (`NSFileManager.trashItemAtURL`).
pub fn trash_path(path: &str) -> Result<(), String> {
    let checked = validate_trash_target(path, &default_writable_roots())?;
    #[cfg(target_os = "macos")]
    {
        let url = file_url(&checked);
        objc2_foundation::NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|err| err.localizedDescription().to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = checked;
        Err("Trash is only supported on macOS".to_owned())
    }
}

/// Highlight `path` in a macOS Finder window (`NSWorkspace.activateFileViewerSelectingURLs`).
pub fn reveal_path(path: &str) -> Result<(), String> {
    let checked = validate_existing_path(path)?;
    #[cfg(target_os = "macos")]
    {
        dispatch2::DispatchQueue::main().exec_async(move || {
            let url = file_url(&checked);
            let urls = objc2_foundation::NSArray::from_retained_slice(&[url]);
            objc2_app_kit::NSWorkspace::sharedWorkspace().activateFileViewerSelectingURLs(&urls);
        });
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = checked;
        Err("Reveal in Finder is only supported on macOS".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::{file_id, reveal_path, trash_path, validate_existing_path, validate_trash_target};

    fn fresh_temp_dir(name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("aed-fsops-{name}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn rejects_empty_relative_and_missing_paths() {
        assert!(validate_existing_path("").is_err());
        assert!(validate_existing_path("relative/file.txt").is_err());

        let missing = fresh_temp_dir("missing").join("does-not-exist.txt");
        let missing_str = missing.to_string_lossy().into_owned();
        assert!(validate_existing_path(&missing_str).is_err());
        assert!(trash_path(&missing_str).is_err());
        assert!(reveal_path(&missing_str).is_err());
        let _ = fs::remove_dir_all(missing.parent().unwrap());
    }

    #[test]
    fn accepts_existing_files_and_broken_symlinks() {
        let dir = fresh_temp_dir("valid");
        let file = dir.join("note.txt");
        fs::write(&file, "hello").expect("write temp file");
        assert_eq!(
            validate_existing_path(&file.to_string_lossy()).unwrap(),
            file
        );

        #[cfg(unix)]
        {
            let broken = dir.join("dangling.link");
            symlink(dir.join("nowhere.txt"), &broken).expect("create broken symlink");
            assert_eq!(
                validate_existing_path(&broken.to_string_lossy()).unwrap(),
                broken
            );
        }

        fs::remove_dir_all(&dir).expect("clean up temp dir");
    }

    #[test]
    fn file_id_tracks_inode_across_rename_and_distinguishes_files() {
        let dir = fresh_temp_dir("file-id");
        let a = dir.join("a.txt");
        let c = dir.join("c.txt");
        fs::write(&a, "alpha").expect("write a");
        fs::write(&c, "charlie").expect("write c");

        let id_a = file_id(&a.to_string_lossy()).expect("file_id(a)");
        let id_c = file_id(&c.to_string_lossy()).expect("file_id(c)");
        assert_ne!(id_a, id_c);

        let b = dir.join("b.txt");
        fs::rename(&a, &b).expect("rename a -> b");
        assert_eq!(file_id(&b.to_string_lossy()).as_deref(), Some(id_a.as_str()));
        assert_eq!(file_id(&a.to_string_lossy()), None);
        assert_eq!(file_id("relative/path.txt"), None);
        assert_eq!(file_id(""), None);

        fs::remove_dir_all(&dir).expect("clean up temp dir");
    }

    #[test]
    fn trash_rejects_paths_outside_writable_roots_and_symlinked_parent_escapes() {
        // /etc/hosts exists on macOS/Unix and sits outside $HOME, /tmp, and temp_dir().
        assert!(trash_path("/etc/hosts").is_err());
        assert!(trash_path("/").is_err());
        if let Some(home) = std::env::var_os("HOME") {
            assert!(trash_path(&home.to_string_lossy()).is_err());
        }
        assert!(trash_path("/tmp").is_err());

        #[cfg(unix)]
        {
            let dir = fresh_temp_dir("escape");
            let link_to_etc = dir.join("etc-link");
            symlink("/etc", &link_to_etc).expect("symlink /etc");
            let escaped = link_to_etc.join("hosts");
            assert!(trash_path(&escaped.to_string_lossy()).is_err());

            let inside = dir.join("inside.txt");
            fs::write(&inside, "ok").expect("write inside");
            assert!(validate_trash_target(&inside.to_string_lossy(), std::slice::from_ref(&dir)).is_ok());
            assert!(validate_trash_target(&dir.to_string_lossy(), std::slice::from_ref(&dir)).is_err());
            assert!(validate_trash_target(&escaped.to_string_lossy(), std::slice::from_ref(&dir)).is_err());
            fs::remove_dir_all(&dir).expect("clean up temp dir");
        }
    }
}

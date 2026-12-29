fn main() {
    // Self-heal a corrupted tauri-codegen asset cache: codegen skips the
    // copy when a cached file exists, so a 0-byte entry left by an
    // interrupted build would be reused forever (HTML served for .js
    // URLs). A 0-byte entry is never valid, so delete it here.
    if let Ok(out_dir) = std::env::var("OUT_DIR") {
        let cache = std::path::Path::new(&out_dir).join("tauri-codegen-assets");
        if let Ok(entries) = std::fs::read_dir(cache) {
            for entry in entries.flatten() {
                let path = entry.path();
                let is_empty = std::fs::metadata(&path)
                    .map(|m| m.len() == 0)
                    .unwrap_or(false);
                if is_empty {
                    println!(
                        "cargo:warning=removed corrupt 0-byte embedded-asset cache entry: {}",
                        path.display()
                    );
                    let _ = std::fs::remove_file(&path);
                }
            }
        }
    }

    tauri_build::build()
}

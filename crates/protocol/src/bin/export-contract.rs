fn main() -> std::io::Result<()> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../shared");
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("protocol.ts"), protocol::typescript())
}

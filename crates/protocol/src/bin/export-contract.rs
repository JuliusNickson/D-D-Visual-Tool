fn main() -> std::io::Result<()> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../shared");
    std::fs::create_dir_all(&dir)?;
    let example = protocol::template::tavern_typescript().map_err(std::io::Error::other)?;
    std::fs::write(dir.join("protocol.ts"), protocol::typescript())?;
    std::fs::write(
        dir.join("profiles.ts"),
        protocol::profile::typescript_examples().map_err(std::io::Error::other)?,
    )?;
    std::fs::write(dir.join("lantern-tavern.ts"), example)
}

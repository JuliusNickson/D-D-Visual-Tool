fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../shared");
    std::fs::create_dir_all(&dir)?;
    let json = serde_json::to_string_pretty(&server::room::demo_snapshot())?;
    std::fs::write(dir.join("demo-snapshot.json"), format!("{json}\n"))?;
    Ok(())
}

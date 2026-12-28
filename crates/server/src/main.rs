use server::{app, AppState};
use std::net::SocketAddr;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let address: SocketAddr = std::env::var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:3001".into())
        .parse()?;
    if !address.ip().is_loopback() {
        return Err("The unauthenticated M1 demo requires a loopback BIND_ADDR".into());
    }
    let editor = match std::env::var("VTT_EDITOR_KEY") {
        Ok(key) if !key.is_empty() => {
            let port = std::env::var("VTT_EDITOR_PORT")
                .unwrap_or_else(|_| "5173".into())
                .parse()?;
            Some(
                server::library::Editor::new(port, &key)
                    .ok_or("Use a random UUID v4 editor key and nonzero Vite port")?,
            )
        }
        _ => None,
    };
    let db = match std::env::var("DATABASE_URL") {
        Ok(url) if !url.is_empty() => {
            let pool = persistence::connect(&url).await?;
            persistence::migrate(&pool).await?;
            Some(pool)
        }
        _ => {
            tracing::info!("No DATABASE_URL set; running local demo without storage");
            None
        }
    };
    let listener = tokio::net::TcpListener::bind(address).await?;
    tracing::info!(address = %listener.local_addr()?, "VTT development API listening");
    let mut router = app(AppState { db: db.clone() });
    if let Some(editor) = editor {
        router = router.merge(server::library::routes(db, editor));
    }
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}

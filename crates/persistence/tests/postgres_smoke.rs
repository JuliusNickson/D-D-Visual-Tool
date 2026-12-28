#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn migration_creates_map_template_table() {
    let url = std::env::var("DATABASE_URL").expect("set a development DATABASE_URL");
    let pool = persistence::connect(&url).await.expect("connect");
    persistence::migrate(&pool).await.expect("migrate");
    let exists: bool = sqlx::query_scalar("SELECT to_regclass('public.map_templates') IS NOT NULL")
        .fetch_one(&pool)
        .await
        .expect("query");
    assert!(exists);
}

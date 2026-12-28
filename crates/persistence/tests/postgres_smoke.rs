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
    let mut tx = pool.begin().await.unwrap();
    let revision: i32 = sqlx::query_scalar(
        "INSERT INTO map_templates(id,name) VALUES (gen_random_uuid(),'smoke') RETURNING revision",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    assert_eq!(revision, 1);
    tx.rollback().await.unwrap();
}

use axum::{
    extract::{Query, State},
    http::{header, HeaderValue, Method},
    routing::get,
    Json, Router,
};
use moviebox_tui::{
    providers::models::{CatalogItem, ProviderKind},
    service::MovieBoxService,
};
use serde::{Deserialize, Serialize};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tokio::time::timeout;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Clone)]
struct AppState {
    service: Arc<MovieBoxService>,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    page: Option<usize>,
}

#[derive(Serialize)]
struct SearchResponse {
    ok: bool,
    query: String,
    results: Vec<CatalogItem>,
    providers_checked: Vec<String>,
    providers_failed: Vec<String>,
}

#[derive(Serialize)]
struct HealthResponse {
    ok: bool,
    service: &'static str,
    upstream: &'static str,
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        ok: true,
        service: "moviebox-web-engine",
        upstream: "MovieBox-Tui Rust library",
    })
}

async fn search(
    State(state): State<AppState>,
    Query(params): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, (axum::http::StatusCode, Json<serde_json::Value>)> {
    let query = params.q.trim().to_string();
    if query.is_empty() {
        return Err((
            axum::http::StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"ok":false,"message":"Enter a title to search."})),
        ));
    }
    if query.chars().count() > 120 {
        return Err((
            axum::http::StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"ok":false,"message":"Search query is too long."})),
        ));
    }
    let page = params.page.unwrap_or(1).clamp(1, 100);
    let providers = ProviderKind::ENABLED;
    let mut tasks = Vec::new();
    for provider in providers {
        let service = state.service.clone();
        let q = query.clone();
        tasks.push(async move {
            let result = timeout(
                Duration::from_secs(18),
                service.search_typed(provider, &q, page),
            )
            .await;
            (provider, result)
        });
    }

    let mut results = Vec::new();
    let mut providers_checked = Vec::new();
    let mut providers_failed = Vec::new();
    for (provider, outcome) in futures_join(tasks).await {
        providers_checked.push(provider.cache_key().to_string());
        match outcome {
            Ok(Ok(items)) => results.extend(items),
            Ok(Err(error)) => {
                tracing::warn!(provider = %provider, error = %error, "Provider search failed");
                providers_failed.push(provider.cache_key().to_string());
            }
            Err(_) => {
                tracing::warn!(provider = %provider, "Provider search timed out");
                providers_failed.push(provider.cache_key().to_string());
            }
        }
    }

    // Keep the same title when multiple providers return it, but retain all
    // provider-specific IDs so the client can offer source fallback later.
    results.sort_by(|a, b| {
        a.title.to_lowercase().cmp(&b.title.to_lowercase())
            .then_with(|| a.year.cmp(&b.year))
    });
    let mut seen = std::collections::HashSet::new();
    results.retain(|item| {
        let key = format!(
            "{}|{}|{}",
            item.title.trim().to_lowercase(),
            item.year.as_deref().unwrap_or(""),
            item.media_type as u8
        );
        seen.insert(key)
    });

    Ok(Json(SearchResponse {
        ok: true,
        query,
        results,
        providers_checked,
        providers_failed,
    }))
}

async fn futures_join<F, T>(futures: Vec<F>) -> Vec<T>
where
    F: std::future::Future<Output = T>,
{
    futures::future::join_all(futures).await
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let origins = std::env::var("CORS_ORIGINS")
        .unwrap_or_else(|_| "https://moviebox-tui-web-chi.vercel.app,http://localhost:5173".into());
    let allowed_origins: Vec<HeaderValue> = origins
        .split(',')
        .filter_map(|origin| HeaderValue::from_str(origin.trim()).ok())
        .collect();
    let cors = CorsLayer::new()
        .allow_origin(allowed_origins)
        .allow_methods([Method::GET, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE]);

    let state = AppState {
        service: Arc::new(MovieBoxService::new()),
    };
    let app = Router::new()
        .route("/health", get(health))
        .route("/api/search", get(search))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let addr: SocketAddr = format!("0.0.0.0:{}", std::env::var("PORT").unwrap_or_else(|_| "8080".into()))
        .parse()
        .expect("valid bind address");
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind API");
    tracing::info!(%addr, "MovieBox web engine listening");
    axum::serve(listener, app).await.expect("serve API");
}

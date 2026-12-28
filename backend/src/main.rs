use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::Response,
    routing::get,
    Json, Router,
};
use moviebox_tui::{
    providers::{
        models::{CatalogItem, MediaDetails, MediaType, PlaybackSource, ProviderError, ProviderKind, ProviderMediaId, Release, ResolutionIntent},
        ReleaseProvider,
    },
    service::MovieBoxService,
};
use serde::{Deserialize, Serialize};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tokio::time::timeout;
use tower_http::{cors::CorsLayer, trace::TraceLayer};

#[derive(Clone)]
struct AppState {
    service: Arc<MovieBoxService>,
    http: reqwest::Client,
}

#[derive(Deserialize)]
struct SearchQuery {
    q: String,
    page: Option<usize>,
    provider: Option<String>,
}

#[derive(Deserialize)]
struct DetailsQuery {
    provider: String,
    id: String,
}

#[derive(Deserialize)]
struct StreamsQuery {
    provider: String,
    id: String,
    season: Option<usize>,
    episode: Option<usize>,
}

#[derive(Deserialize)]
struct PlaybackQuery {
    provider: String,
    id: String,
    index: usize,
    season: Option<usize>,
    episode: Option<usize>,
}

#[derive(Serialize)]
struct SearchResponse {
    ok: bool,
    query: String,
    results: Vec<AggregatedResult>,
    providers_checked: Vec<String>,
    providers_failed: Vec<String>,
}

#[derive(Serialize)]
struct HealthResponse {
    ok: bool,
    service: &'static str,
    upstream: &'static str,
    upstream_version: &'static str,
    providers_available: usize,
    providers_checked: usize,
    providers: Vec<ProviderHealth>,
}

#[derive(Serialize)]
struct ProviderHealth {
    provider: String,
    available: bool,
    result_count: usize,
    error: Option<String>,
}

#[derive(Serialize)]
struct AggregatedResult {
    title: String,
    media_type: MediaType,
    year: Option<String>,
    poster_url: Option<String>,
    season_count: Option<usize>,
    sources: Vec<ProviderMediaId>,
}

#[derive(Serialize)]
struct StreamsResponse {
    ok: bool,
    provider: String,
    id: String,
    season: usize,
    episode: usize,
    streams: Vec<StreamOption>,
}

#[derive(Serialize)]
struct StreamOption {
    index: usize,
    filename: String,
    quality: Option<String>,
    codec: Option<String>,
    language: Option<String>,
    size_bytes: Option<u64>,
    season: Option<usize>,
    episode: Option<usize>,
    sources: Vec<String>,
}

#[derive(Serialize)]
struct PlaybackResponse {
    ok: bool,
    provider: String,
    filename: String,
    source_label: String,
}

fn api_error(status: StatusCode, message: impl Into<String>) -> (StatusCode, Json<serde_json::Value>) {
    (status, Json(serde_json::json!({"ok": false, "message": message.into()})))
}

fn parse_provider(value: &str) -> Result<ProviderKind, (StatusCode, Json<serde_json::Value>)> {
    ProviderKind::parse(value).ok_or_else(|| api_error(StatusCode::BAD_REQUEST, "Unknown provider."))
}

async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    let checks = ProviderKind::ENABLED.into_iter().map(|provider| {
        let service = state.service.clone();
        async move {
            match timeout(Duration::from_secs(10), service.search_typed(provider, "Inception", 1)).await {
                Ok(Ok(items)) => ProviderHealth { provider: provider.cache_key().to_string(), available: true, result_count: items.len(), error: None },
                Ok(Err(error)) => ProviderHealth { provider: provider.cache_key().to_string(), available: false, result_count: 0, error: Some(error.to_string()) },
                Err(_) => ProviderHealth { provider: provider.cache_key().to_string(), available: false, result_count: 0, error: Some("Provider health probe timed out".to_string()) },
            }
        }
    });
    let providers = futures::future::join_all(checks).await;
    let providers_available = providers.iter().filter(|p| p.available).count();
    Json(HealthResponse { ok: providers_available > 0, service: "moviebox-web-engine", upstream: "MovieBox-Tui Rust library", upstream_version: "0.1.32", providers_available, providers_checked: providers.len(), providers })
}

async fn search(
    State(state): State<AppState>,
    Query(params): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, (StatusCode, Json<serde_json::Value>)> {
    let query = params.q.trim().to_string();
    if query.is_empty() {
        return Err(api_error(StatusCode::BAD_REQUEST, "Enter a title to search."));
    }
    if query.chars().count() > 120 {
        return Err(api_error(StatusCode::BAD_REQUEST, "Search query is too long."));
    }

    let page = params.page.unwrap_or(1).clamp(1, 100);
    let selected_provider = match params.provider.as_deref() {
        Some(value) => ProviderKind::parse(value).filter(|provider| ProviderKind::ENABLED.contains(provider)).ok_or_else(|| api_error(StatusCode::BAD_REQUEST, "Select a supported provider."))?,
        None => ProviderKind::MovieBox,
    };
    let mut tasks = Vec::new();
    for provider in [selected_provider] {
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

    let mut raw_results: Vec<CatalogItem> = Vec::new();
    let mut providers_checked = Vec::new();
    let mut providers_failed = Vec::new();

    for (provider, outcome) in futures::future::join_all(tasks).await {
        providers_checked.push(provider.cache_key().to_string());
        match outcome {
            Ok(Ok(items)) => raw_results.extend(items),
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

    let mut merged: Vec<AggregatedResult> = Vec::new();
    for item in raw_results {
        let key_title = item.title.trim().to_lowercase();
        if let Some(existing) = merged.iter_mut().find(|entry| {
            entry.title.trim().to_lowercase() == key_title
                && entry.year == item.year
                && entry.media_type == item.media_type
        }) {
            if !existing.sources.iter().any(|source| source == &item.id) {
                existing.sources.push(item.id);
            }
            if existing.poster_url.is_none() {
                existing.poster_url = item.poster_url;
            }
        } else {
            merged.push(AggregatedResult {
                title: item.title,
                media_type: item.media_type,
                year: item.year,
                poster_url: item.poster_url,
                season_count: item.season_count,
                sources: vec![item.id],
            });
        }
    }
    merged.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));

    Ok(Json(SearchResponse {
        ok: true,
        query,
        results: merged,
        providers_checked,
        providers_failed,
    }))
}

async fn details(
    State(state): State<AppState>,
    Query(params): Query<DetailsQuery>,
) -> Result<Json<MediaDetails>, (StatusCode, Json<serde_json::Value>)> {
    let provider = parse_provider(&params.provider)?;
    let id = params.id.trim();
    if id.is_empty() || id.len() > 512 {
        return Err(api_error(StatusCode::BAD_REQUEST, "A valid media ID is required."));
    }

    match timeout(Duration::from_secs(20), state.service.details_typed(provider, id)).await {
        Ok(Ok(details)) => Ok(Json(details)),
        Ok(Err(error)) => {
            tracing::warn!(%provider, %error, "Media details request failed");
            Err(api_error(StatusCode::BAD_GATEWAY, error.user_message(provider)))
        }
        Err(_) => Err(api_error(StatusCode::GATEWAY_TIMEOUT, "The provider took too long to return details.")),
    }
}

async fn load_releases(
    state: &AppState,
    provider: ProviderKind,
    id: &str,
    season: usize,
    episode: usize,
) -> Result<Vec<Release>, ProviderError> {
    match provider {
        ProviderKind::MovieBox => {
            ReleaseProvider::episode_streams(&state.service.client, id, season, episode).await
        }
        ProviderKind::FourKHdHub => {
            let client = state.service.fourk_client.as_ref().ok_or_else(|| {
                ProviderError::Unavailable("4KHDHub is unavailable".to_string())
            })?;
            ReleaseProvider::episode_streams(client, id, season, episode).await
        }
        ProviderKind::Dramachi => {
            ReleaseProvider::episode_streams(&state.service.dramachi_client, id, season, episode).await
        }
        ProviderKind::BdixCircleFtp => {
            ReleaseProvider::episode_streams(&state.service.circleftp_client, id, season, episode).await
        }
        ProviderKind::BdixDhakaFlix => {
            ReleaseProvider::episode_streams(&state.service.dhakaflix_client, id, season, episode).await
        }
        ProviderKind::Addons => Err(ProviderError::Unavailable(
            "Addon streams require an installed addon configuration.".to_string(),
        )),
    }
}

async fn playback(
    State(state): State<AppState>,
    Query(params): Query<PlaybackQuery>,
) -> Result<Json<PlaybackResponse>, (StatusCode, Json<serde_json::Value>)> {
    let provider = parse_provider(&params.provider)?;
    let id = params.id.trim();
    if id.is_empty() || id.len() > 512 {
        return Err(api_error(StatusCode::BAD_REQUEST, "A valid media ID is required."));
    }
    let season = params.season.unwrap_or(0);
    let episode = params.episode.unwrap_or(0);
    if season > 1000 || episode > 10000 || ((season == 0) != (episode == 0)) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Season and episode must both be zero for movies or positive for episodes."));
    }

    let releases = match timeout(
        Duration::from_secs(30),
        load_releases(&state, provider, id, season, episode),
    ).await {
        Ok(Ok(releases)) => releases,
        Ok(Err(error)) => return Err(api_error(StatusCode::BAD_GATEWAY, error.user_message(provider))),
        Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "Stream discovery timed out.")),
    };
    let release = releases.get(params.index).ok_or_else(|| {
        api_error(StatusCode::NOT_FOUND, "The selected release is no longer available. Refresh releases and try again.")
    })?;
    let max_height = Some(release.resolution_u64()).filter(|height| *height > 0);

    let source: PlaybackSource = if provider == ProviderKind::FourKHdHub {
        let client = state.service.fourk_client.as_ref().ok_or_else(|| {
            api_error(StatusCode::BAD_GATEWAY, "4KHDHub is unavailable.")
        })?;
        match timeout(Duration::from_secs(20), client.resolve_release(release, ResolutionIntent::Playback)).await {
            Ok(Ok(source)) => source,
            Ok(Err(error)) => return Err(api_error(StatusCode::BAD_GATEWAY, error.to_string())),
            Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "Playback source resolution timed out.")),
        }
    } else {
        let mirror = release.mirrors.first().ok_or_else(|| {
            api_error(StatusCode::BAD_GATEWAY, "No playable source was returned for this release.")
        })?;
        PlaybackSource {
            provider,
            url: mirror.resolver_url.clone(),
            headers: mirror.headers.clone(),
            subtitle: None,
            source_label: mirror.label.clone(),
            max_height,
        }
    };

    Ok(Json(PlaybackResponse {
        ok: true,
        provider: source.provider.cache_key().to_string(),
        filename: release.filename.clone(),
        source_label: source.source_label,
    }))
}

async fn stream_proxy(
    State(state): State<AppState>,
    Query(params): Query<PlaybackQuery>,
    request_headers: HeaderMap,
) -> Result<Response, (StatusCode, Json<serde_json::Value>)> {
    let provider = parse_provider(&params.provider)?;
    let id = params.id.trim();
    if id.is_empty() || id.len() > 512 {
        return Err(api_error(StatusCode::BAD_REQUEST, "A valid media ID is required."));
    }
    let season = params.season.unwrap_or(0);
    let episode = params.episode.unwrap_or(0);
    if season > 1000 || episode > 10000 || ((season == 0) != (episode == 0)) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Season and episode must both be zero for movies or positive for episodes."));
    }

    let releases = match timeout(
        Duration::from_secs(30),
        load_releases(&state, provider, id, season, episode),
    ).await {
        Ok(Ok(releases)) => releases,
        Ok(Err(error)) => return Err(api_error(StatusCode::BAD_GATEWAY, error.user_message(provider))),
        Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "Stream discovery timed out.")),
    };
    let release = releases.get(params.index).ok_or_else(|| {
        api_error(StatusCode::NOT_FOUND, "The selected release is no longer available. Refresh releases and try again.")
    })?;
    let max_height = Some(release.resolution_u64()).filter(|height| *height > 0);

    let source: PlaybackSource = if provider == ProviderKind::FourKHdHub {
        let client = state.service.fourk_client.as_ref().ok_or_else(|| {
            api_error(StatusCode::BAD_GATEWAY, "4KHDHub is unavailable.")
        })?;
        match timeout(Duration::from_secs(20), client.resolve_release(release, ResolutionIntent::Playback)).await {
            Ok(Ok(source)) => source,
            Ok(Err(error)) => return Err(api_error(StatusCode::BAD_GATEWAY, error.to_string())),
            Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "Playback source resolution timed out.")),
        }
    } else {
        let mirror = release.mirrors.first().ok_or_else(|| {
            api_error(StatusCode::BAD_GATEWAY, "No playable source was returned for this release.")
        })?;
        PlaybackSource {
            provider,
            url: mirror.resolver_url.clone(),
            headers: mirror.headers.clone(),
            subtitle: None,
            source_label: mirror.label.clone(),
            max_height,
        }
    };

    let parsed_url = reqwest::Url::parse(&source.url)
        .map_err(|_| api_error(StatusCode::BAD_GATEWAY, "The provider returned an invalid stream URL."))?;
    if !matches!(parsed_url.scheme(), "http" | "https") || parsed_url.host_str().is_none()
        || parsed_url.username() != "" || parsed_url.password().is_some()
    {
        return Err(api_error(StatusCode::BAD_GATEWAY, "The provider returned an unsupported stream URL."));
    }

    let mut upstream_request = state.http.get(parsed_url);
    for (name, value) in &source.headers {
        let lower = name.to_ascii_lowercase();
        if matches!(lower.as_str(), "host" | "content-length" | "connection" | "transfer-encoding" | "range" | "if-range") {
            continue;
        }
        if let (Ok(header_name), Ok(header_value)) = (
            reqwest::header::HeaderName::from_bytes(name.as_bytes()),
            reqwest::header::HeaderValue::from_str(value),
        ) {
            upstream_request = upstream_request.header(header_name, header_value);
        }
    }
    for name in [header::RANGE, header::IF_RANGE] {
        if let Some(value) = request_headers.get(&name) {
            if let Ok(value) = reqwest::header::HeaderValue::from_bytes(value.as_bytes()) {
                upstream_request = upstream_request.header(name.as_str(), value);
            }
        }
    }

    let upstream = match timeout(Duration::from_secs(35), upstream_request.send()).await {
        Ok(Ok(response)) => response,
        Ok(Err(error)) => {
            tracing::warn!(%provider, %error, "Upstream stream request failed");
            return Err(api_error(StatusCode::BAD_GATEWAY, "The video source could not be reached."));
        }
        Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "The video source took too long to respond.")),
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let body = Body::from_stream(upstream.bytes_stream());
    let mut response = Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "Accept-Ranges, Content-Range, Content-Length, Content-Type");

    for name in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(value) = upstream_headers.get(&name) {
            response = response.header(name, value);
        }
    }

    response.body(body).map_err(|_| {
        api_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not create the playback response.")
    })
}

async fn streams(
    State(state): State<AppState>,
    Query(params): Query<StreamsQuery>,
) -> Result<Json<StreamsResponse>, (StatusCode, Json<serde_json::Value>)> {
    let provider = parse_provider(&params.provider)?;
    let id = params.id.trim();
    if id.is_empty() || id.len() > 512 {
        return Err(api_error(StatusCode::BAD_REQUEST, "A valid media ID is required."));
    }
    let season = params.season.unwrap_or(0);
    let episode = params.episode.unwrap_or(0);
    if season > 1000 || episode > 10000 || ((season == 0) != (episode == 0)) {
        return Err(api_error(StatusCode::BAD_REQUEST, "Season and episode must both be zero for movies or positive for episodes."));
    }

    let releases = match timeout(
        Duration::from_secs(30),
        load_releases(&state, provider, id, season, episode),
    ).await {
        Ok(Ok(releases)) => releases,
        Ok(Err(error)) => {
            tracing::warn!(%provider, %error, "Stream discovery failed");
            return Err(api_error(StatusCode::BAD_GATEWAY, error.user_message(provider)));
        }
        Err(_) => return Err(api_error(StatusCode::GATEWAY_TIMEOUT, "Stream discovery timed out.")),
    };

    let streams = releases.into_iter().enumerate().map(|(index, release)| StreamOption {
        index,
        filename: release.filename,
        quality: release.quality,
        codec: release.codec,
        language: release.language,
        size_bytes: release.size_bytes,
        season: release.season,
        episode: release.episode,
        sources: release.mirrors.into_iter().map(|mirror| mirror.label).collect(),
    }).collect();

    Ok(Json(StreamsResponse {
        ok: true,
        provider: provider.cache_key().to_string(),
        id: id.to_string(),
        season,
        episode,
        streams,
    }))
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let origins = std::env::var("CORS_ORIGINS").unwrap_or_else(|_| {
        "https://moviebox-tui-web-chi.vercel.app,http://localhost:5173".into()
    });
    let allowed_origins: Vec<HeaderValue> = origins
        .split(',')
        .filter_map(|origin| origin.trim().parse::<HeaderValue>().ok())
        .collect();
    let cors = CorsLayer::new()
        .allow_origin(allowed_origins)
        .allow_methods([Method::GET, Method::OPTIONS])
        .allow_headers([header::CONTENT_TYPE, header::RANGE, header::IF_RANGE])
        .expose_headers([header::ACCEPT_RANGES, header::CONTENT_RANGE, header::CONTENT_LENGTH, header::CONTENT_TYPE]);

    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(10))
        .build()
        .expect("build playback HTTP client");
    let state = AppState {
        service: Arc::new(MovieBoxService::new()),
        http,
    };
    let app = Router::new()
        .route("/health", get(health))
        .route("/api/search", get(search))
        .route("/api/details", get(details))
        .route("/api/streams", get(streams))
        .route("/api/playback", get(playback))
        .route("/api/stream", get(stream_proxy))
        .with_state(state)
        .layer(cors)
        .layer(TraceLayer::new_for_http());

    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());
    let addr: SocketAddr = format!("0.0.0.0:{port}").parse().expect("valid bind address");
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind API");
    tracing::info!(%addr, "MovieBox web engine listening");
    axum::serve(listener, app).await.expect("serve API");
}

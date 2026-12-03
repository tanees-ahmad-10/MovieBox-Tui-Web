FROM rust:1.90-bookworm AS builder
WORKDIR /app
COPY Cargo.toml ./
COPY src ./src
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/moviebox-web-engine /usr/local/bin/moviebox-web-engine
ENV PORT=8080
EXPOSE 8080
CMD ["moviebox-web-engine"]

# Build the SPA and CGO-enabled Go server; runtime does not include build tools.
FROM node:24-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/pnpm-lock.yaml ./
RUN corepack enable && corepack pnpm@10.34.10 install --frozen-lockfile
COPY web/ ./
COPY docs/api/ /src/docs/api/
RUN corepack pnpm@10.34.10 run build

FROM golang:1.26.12-bookworm AS backend
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=1 go build -trimpath -ldflags="-s -w" -o /out/accounting-server ./cmd/accounting-server

FROM debian:bookworm-slim
LABEL org.opencontainers.image.source="https://github.com/Laisky/Accounting"
RUN apt-get update && apt-get install --no-install-recommends -y ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 accounting && useradd --uid 10001 --gid accounting --no-create-home --shell /usr/sbin/nologin accounting
WORKDIR /app
COPY --from=backend /out/accounting-server /app/accounting-server
COPY --from=web /src/web/dist /app/web/dist
ENV ACCOUNTING_ADDR=:8080 \
    ACCOUNTING_WEB_DIST_DIR=/app/web/dist \
    ACCOUNTING_PERSISTENCE_DRIVER=postgres \
    ACCOUNTING_OTEL_ENVIRONMENT=production
EXPOSE 8080
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD curl --fail --silent http://127.0.0.1:8080/readyz >/dev/null
ENTRYPOINT ["/app/accounting-server"]

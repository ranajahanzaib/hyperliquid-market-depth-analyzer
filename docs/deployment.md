# Deployment

Docker Compose builds and runs the API and web application. The API mounts local data read-only, and data acquisition remains a separate CLI operation. By default, Compose publishes both services on loopback (`127.0.0.1`), suitable for a single-host research workspace. The browser-visible API origin can be set with `NEXT_PUBLIC_API_URL` at build time.

The API is read-only and does not require trading credentials. It currently enables permissive CORS and has no authentication or request-rate limiting. Do not expose it directly to an untrusted network. A public deployment requires an explicit access policy, TLS termination, request controls, and an appropriately scoped data volume.

CI runs Rust formatting, Clippy and tests, plus web lint, type checking, unit tests, and a production build. Production data storage, resource limits, authentication, and a public ingestion control plane are not included.

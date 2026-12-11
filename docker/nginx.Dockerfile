# Nginx image = the React build + our load-balancer config (concepts §42).
# Multi-stage: Node is needed only to BUILD the frontend; the final image is just Nginx and
# static files (no Node, no source code, no node_modules).

# ---- Stage 1: build the React app ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Empty API URL = same origin: the browser calls /api and /socket.io on the Nginx address,
# so no CORS is needed.
ENV VITE_API_URL=""
RUN npm run build

# ---- Stage 2: serve it ----
FROM nginx:1.29-alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

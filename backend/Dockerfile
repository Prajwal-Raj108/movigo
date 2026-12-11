# Backend API image (concepts §42). Built once, run as setup + api1 + api2 + api3.
#
# Debian "slim" instead of Alpine: bcrypt ships prebuilt binaries for glibc Linux, not for
# Alpine's musl, so Alpine would need a compiler toolchain inside the image.
FROM node:22-bookworm-slim

WORKDIR /app

# Dependencies first: this layer is reused from cache when only our code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Then the code (no tests, no .env: see .dockerignore).
COPY src ./src

ENV NODE_ENV=production
# Don't run as root: if the app were ever compromised, the attacker gets fewer powers.
USER node
EXPOSE 3000

# Docker asks this every 10 s; the image has no curl, so Node's built-in fetch does it.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]

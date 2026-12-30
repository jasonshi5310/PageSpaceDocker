FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN --mount=type=cache,target=/var/lib/apt/lists \
    apt-get update && apt-get install -y --no-install-recommends libheif-examples fonts-noto-cjk fonts-arphic-ukai

FROM base AS deps
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund
RUN set -e; mkdir fonts; for dir in node_modules/@expo-google-fonts/*; do \
      id=$(basename "$dir"); \
      cp "$dir"/400Regular/*.ttf "fonts/$id.ttf"; \
      if [ -d "$dir/700Bold" ]; then cp "$dir"/700Bold/*.ttf "fonts/$id-bold.ttf"; fi; \
      cp "$dir/LICENSE_FONT" "fonts/$id-LICENSE.txt"; \
    done

FROM deps AS source
COPY web/ ./

FROM source AS test
RUN --mount=type=cache,target=/var/lib/apt/lists \
    apt-get update && apt-get install -y --no-install-recommends poppler-utils
USER node
RUN npx --no-install tsc --noEmit && npm test

FROM source AS build
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM base AS app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/fonts ./fonts
COPY web/package.json ./
COPY web/backend ./backend
COPY web/shared ./shared
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s \
    CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r => process.exit(r.ok ? 0 : 1))"
CMD ["node", "backend/main.ts"]

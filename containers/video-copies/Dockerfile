# The video copies container (workers/video-copies.ts): FFmpeg and a small
# Node server. Built and pushed by `wrangler deploy --config
# wrangler.video-copies.toml` (Docker is on the GitHub-hosted runner).
FROM node:22-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY server.mjs .
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]

# The video copies container (workers/video-copies.ts): FFmpeg and a small
# Node server. Built and pushed by `wrangler deploy --config
# wrangler.video-copies.toml` (Docker is on the GitHub-hosted runner).
# Pinned: node:22-alpine (Alpine 3.24) by its index digest, and FFmpeg to its
# 8.1 series. Alpine keeps only the newest build of a package, so an exact
# version (=8.1.3-r0) stops building the day a patch release replaces it;
# `~8.1` takes 8.1 patch releases (security fixes) and never a new feature
# version. To move to a new series, take both from `docker buildx imagetools
# inspect node:22-alpine` and pkgs.alpinelinux.org (v3.24, community, ffmpeg).
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
RUN apk add --no-cache "ffmpeg~8.1"
WORKDIR /app
COPY server.mjs .
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]

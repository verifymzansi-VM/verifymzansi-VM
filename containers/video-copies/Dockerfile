# The video copies container (workers/video-copies.ts): FFmpeg and a small
# Node server. Built and pushed by `wrangler deploy --config
# wrangler.video-copies.toml` (Docker is on the GitHub-hosted runner).
# Pinned: node:22-alpine (Alpine 3.24) by its index digest, and FFmpeg by its
# Alpine package version. To update, take both from `docker buildx imagetools
# inspect node:22-alpine` and pkgs.alpinelinux.org (v3.24, community, ffmpeg);
# a build fails once Alpine replaces this FFmpeg version, which is the cue.
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a
RUN apk add --no-cache ffmpeg=8.1.3-r0
WORKDIR /app
COPY server.mjs .
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]

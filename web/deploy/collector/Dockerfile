# The collector's runtime on the Dualis server: Node, pnpm, Chrome (news captures) and ffmpeg (card video).
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates chromium ffmpeg && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.16.1
ENV CHROME_PATH=/usr/bin/chromium FFMPEG_PATH=/usr/bin/ffmpeg PNPM_HOME=/pnpm
USER node
WORKDIR /repo/web

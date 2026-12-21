# The collector's runtime on the Dualis server: Node, pnpm, Chrome (news captures) and ffmpeg (card video).
# Desk builds (`pnpm desk`, src/desk/): Python with the libraries Claude uses to fill and check the Excel model and draw
# the report charts, LibreOffice Calc to recalculate the workbook, rsvg-convert (its logo); IBM Plex comes from the repo (`content-visuals/fonts`, Debian bookworm has no fonts-ibm-plex).
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates chromium ffmpeg \
    python3 python3-venv libreoffice-calc-nogui librsvg2-bin && rm -rf /var/lib/apt/lists/*
RUN python3 -m venv /opt/desk && /opt/desk/bin/pip install --no-cache-dir openpyxl matplotlib pypdf python-docx pillow yfinance
RUN npm install -g pnpm@12.16.1
ENV CHROME_PATH=/usr/bin/chromium FFMPEG_PATH=/usr/bin/ffmpeg PNPM_HOME=/pnpm DESK_PYTHON=/opt/desk/bin/python PATH=/opt/desk/bin:$PATH
USER node
WORKDIR /repo/web

FROM mcr.microsoft.com/playwright:v1.64.1-noble
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-por && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && useradd --create-home --uid 10101 agent
COPY server.js browser-lifecycle.js browser-tabs.js demo-aave.js demo-deposit.js demo-refresh.js browser-stream.js browser-input.js ./
USER agent
ENV NODE_ENV=production
ENV HOME=/home/agent
ENV XDG_CONFIG_HOME=/tmp/.chromium
ENV XDG_CACHE_HOME=/tmp/.chromium
EXPOSE 8822
CMD ["xvfb-run", "-a", "node", "server.js"]

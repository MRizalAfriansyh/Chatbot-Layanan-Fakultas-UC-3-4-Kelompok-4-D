# Citra ringan untuk menjalankan chatbot (Node.js 22, tanpa dependensi tambahan).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000 TRUST_PROXY=true
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY src ./src
COPY knowledge ./knowledge
COPY public ./public
RUN mkdir -p data && chown node:node data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://localhost:3000/api/health || exit 1
CMD ["node", "--no-warnings", "src/server.js"]

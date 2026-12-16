# Encaixe Express: imagem para Render, Railway, Fly.io ou qualquer servidor com Docker.
FROM node:22-slim
ENV NODE_ENV=production PORT=3000 DB_FILE=/data/encaixe.db TRUST_PROXY=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server ./server
COPY ui ./ui
COPY assets ./assets
COPY scripts ./scripts
COPY index.html ./
RUN mkdir -p /data && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--no-warnings=ExperimentalWarning", "server/server.js"]

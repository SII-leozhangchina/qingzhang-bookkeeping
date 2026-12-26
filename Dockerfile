FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV QINGZHANG_MODE=cloud
ENV PORT=3000
ENV HOST=0.0.0.0
# Cloud runtime only: routes/adapters/services/storage and shared browser rules.
# No tests, development dependencies, user data, or credentials enter the image.
COPY server.mjs server-auth.mjs server-organizations.mjs server-ledger-validate.mjs ledger-store.mjs localdev.mjs ./
COPY cloud-edge/app.mjs ./cloud-edge/
COPY server/ ./server/
COPY dist/ ./dist/

# 私有本地数据（账本、凭据、备份）绝不进镜像；
# cloud 模式经 Supabase 读写。
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -q -O /dev/null http://127.0.0.1:${PORT}/health || exit 1
CMD ["node", "server.mjs"]

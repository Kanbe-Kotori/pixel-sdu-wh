FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY apps/api ./apps/api
COPY packages/contracts ./packages/contracts
COPY data/generated/scene.json ./data/generated/scene.json
COPY dist/server ./dist/server
RUN mkdir -p /app/local/workstation && chown node:node /app/local/workstation
ENV NODE_ENV=production CAMPUS_API_HOST=0.0.0.0 CAMPUS_API_PORT=4174
EXPOSE 4174
USER node
CMD ["node", "apps/api/main.ts", "--serve-web", "--beta"]

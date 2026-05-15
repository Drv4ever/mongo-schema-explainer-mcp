FROM node:22-alpine AS base

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY . .
RUN npm run mcp:build

ENV NODE_ENV=production

CMD ["node", "dist-mcp/src/index.js"]

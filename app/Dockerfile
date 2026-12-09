# StandardX 应用镜像
# 目标平台：linux/amd64（与 Ubuntu 生产服务器一致，本地 Windows 通过 Docker Desktop 运行）
# 版本固定，不用 latest，避免上线时环境漂移

FROM node:22-alpine AS base
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci

# 开发：源码通过 bind mount 挂载，node_modules 由命名卷接管（避免 Windows 宿主机模块泄漏进容器）
FROM base AS dev
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]

# 构建：编译 TypeScript
FROM base AS build
ENV NODE_ENV=production
COPY . .
RUN npm run build && npm prune --omit=dev

# 运行：生产镜像
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./package.json
COPY migrations ./migrations
# EJS 模板目录：VIEWS_DIR 默认 /app/views，缺失会导致所有页面 500（ADR-022）
COPY views ./views
USER node
EXPOSE 3000
CMD ["node", "dist/index.js"]

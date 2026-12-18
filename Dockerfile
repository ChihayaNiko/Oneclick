FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server ./server
COPY web ./web
ENV HOST=0.0.0.0 PORT=4317
USER node
EXPOSE 4317
CMD ["node","server/main.mts"]

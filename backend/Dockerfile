FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
# Each container overrides CMD: node services/<name>/index.js
CMD ["node", "services/gateway/index.js"]

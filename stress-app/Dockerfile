FROM node:20-alpine
WORKDIR /app
ENV NODE_OPTIONS="--dns-result-order=ipv4first"
COPY package*.json ./
RUN npm install --no-audit --no-fund \
 && npm install --no-save --no-audit --no-fund @next/swc-linux-x64-musl@14.2.15
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["npm", "start"]

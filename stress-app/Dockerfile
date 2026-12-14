FROM node:20-alpine
ARG TARGETARCH
WORKDIR /app
ENV NODE_OPTIONS="--dns-result-order=ipv4first"
COPY package*.json ./
RUN npm install --no-audit --no-fund \
 && case "${TARGETARCH:-amd64}" in \
      arm64) SWC_PKG="@next/swc-linux-arm64-musl@14.2.15" ;; \
      *)     SWC_PKG="@next/swc-linux-x64-musl@14.2.15" ;; \
    esac \
 && npm install --no-save --no-audit --no-fund "$SWC_PKG"
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["npm", "start"]

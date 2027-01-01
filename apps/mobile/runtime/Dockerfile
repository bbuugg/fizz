# syntax=docker/dockerfile:1
# 构建机使用 Docker；手机只运行产物，不需要 Docker / Termux / root。
# Node.js 24.24.0
FROM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS engine-build
WORKDIR /src
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm_config_audit=false npm_config_fund=false
COPY . .
RUN npm ci \
    && npm run build:server \
    && npm prune --omit=dev \
    && mkdir -p apps/server/node_modules \
    && rm -rf apps/server/node_modules/.vite-temp
RUN node -p 'process.version' > /src/engine-node-version

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS system
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash ca-certificates curl git openssh-client python3 python3-pip \
      ripgrep procps less lrzsz bubblewrap \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/fizz /data /workspace /root /tmp /dev/shm /proc /sys /run
# Docker 注入的 resolv.conf 不能带到手机；启动时原生层写入当前网络的 DNS。
RUN rm -f /etc/mtab && ln -s /proc/mounts /etc/mtab

FROM system AS system-archive
# Android 打包工具会自动解开 .gz 资源并剥掉后缀；.tgz 保留 gzip 字节和原文件名。
RUN mkdir /out && tar --format=gnu --hard-dereference -czf /out/system.tgz \
      --exclude=./out --exclude=./dev --exclude=./proc --exclude=./sys \
      --exclude=./etc/hosts --exclude=./etc/hostname --exclude=./etc/resolv.conf \
      -C / .

# PRoot 是 Android/Bionic 程序，不能用上面 Debian 的 Linux proot 替代。
FROM --platform=$BUILDPLATFORM node:24-bookworm@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS launcher
ARG TARGETARCH
WORKDIR /build
COPY apps/mobile/runtime/prepare-launcher.mjs ./
COPY apps/mobile/runtime/launcher-validation.mjs ./
RUN node prepare-launcher.mjs "$TARGETARCH"

# 在目标架构的实际 rootfs 中加载生产依赖，避免在完整构建镜像里误用系统库。
FROM system AS engine-archive
WORKDIR /engine
COPY --from=engine-build /src/node_modules ./node_modules
# 部分生产依赖因与根目录依赖版本冲突而落在 workspace 内（server 的 tar-stream / yauzl）
COPY --from=engine-build /src/apps/server/node_modules ./apps/server/node_modules
COPY --from=engine-build /src/package.json /src/engine-node-version ./
RUN test "$(node -p 'process.version')" = "$(cat engine-node-version)" \
    && node -e "for (const name of ['node-pty', 'ssh2', 'koffi']) require(name)" \
    && rm engine-node-version
COPY --from=engine-build /src/apps/server/dist ./apps/server/dist
RUN node -e "const { createRequire } = require('node:module'); const r = createRequire('/engine/apps/server/dist/index.js'); for (const name of ['tar-stream', 'yauzl']) r(name)"
COPY --from=engine-build /src/plugins ./plugins
COPY --from=engine-build /src/skills ./skills
COPY apps/mobile/runtime/entry.mjs /engine/mobile-entry.mjs
COPY apps/mobile/runtime/mobile-dns.mjs /engine/mobile-dns.mjs
RUN mkdir /out && tar --format=gnu --hard-dereference -czf /out/engine.tgz -C /engine .

FROM scratch AS bundle
COPY --from=system-archive /out/system.tgz /assets/fizz-runtime/system.tgz
COPY --from=engine-archive /out/engine.tgz /assets/fizz-runtime/engine.tgz
COPY --from=launcher /build/jniLibs/ /jniLibs/
COPY --from=launcher /build/notices/ /assets/fizz-runtime/notices/

# 只构建 APK 时不生成 Linux / Node / Fizz 大包；这里只导出必要的 Android 启动器。
FROM scratch AS launcher-bundle
COPY --from=launcher /build/jniLibs/ /jniLibs/
COPY --from=launcher /build/notices/ /assets/fizz-runtime/notices/

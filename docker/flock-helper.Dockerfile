# Reproducible build of src/signer/helpers/flock-linux-x64.
#
# Image: ubuntu 24.04 amd64, digest pinned below.
# Packages: Ubuntu archive snapshot 20261110T000000Z (UBUNTU_SNAPSHOT below).
# Compiler: gcc-13 13.3.0-6ubuntu2~24.04.1 (Ubuntu GCC 13.3).
# Linker: binutils 2.42-4ubuntu2.10.
# Headers: libc6-dev 2.39-0ubuntu8.9, linux-libc-dev 6.8.0-147.147.
# Flags: scripts/build-flock-helper.sh
#   gcc-13 -Os -s -fno-ident -fno-record-gcc-switches
#   -fno-asynchronous-unwind-tables -ffile-prefix-map=/src=.
#   -Wl,--build-id=none
# The binary is dynamically linked against glibc. The recorded symbol
# versions are GLIBC_2.2.5 and GLIBC_2.34, so it runs on glibc 2.41.
# A static link is not used: it exceeds the published tarball limit.
#
# CI rebuilds this image and fails when the sha256 differs from
# LINUX_HELPER_SHA256 in src/signer/flock.ts or from the committed binary.
# Stage 1 only provides a CA bundle so apt can reach snapshot.ubuntu.com over
# HTTPS. Nothing else from it reaches the build stage.
FROM ubuntu:24.04@sha256:f610ab94648195aa356059f5b41d6085c9d4d903c072430cdd1af7bdb646106b AS cacerts
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*

FROM ubuntu:24.04@sha256:f610ab94648195aa356059f5b41d6085c9d4d903c072430cdd1af7bdb646106b
COPY --from=cacerts /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt

ENV DEBIAN_FRONTEND=noninteractive
# Ubuntu drops superseded binutils, libc6 and linux-libc-dev builds from the
# live archive, so the pins below stop resolving. Read the archive as it was
# on 10 Nov 2026 (snapshot.ubuntu.com) so the exact pinned toolchain still
# installs and the helper bytes and digest stay unchanged. apt checks TLS
# with the copied CA bundle and still verifies the Ubuntu archive signatures.
ARG UBUNTU_SNAPSHOT=20261110T000000Z
RUN sed -i -E "s#^URIs: http://(archive|security)\.ubuntu\.com/ubuntu/?#URIs: https://snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/#" \
      /etc/apt/sources.list.d/ubuntu.sources \
 && grep -q "snapshot.ubuntu.com/ubuntu/${UBUNTU_SNAPSHOT}/" /etc/apt/sources.list.d/ubuntu.sources \
 && ! grep -E "^URIs: http://(archive|security)\.ubuntu\.com" /etc/apt/sources.list.d/ubuntu.sources \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      gcc-13=13.3.0-6ubuntu2~24.04.1 \
      cpp-13=13.3.0-6ubuntu2~24.04.1 \
      gcc-13-base=13.3.0-6ubuntu2~24.04.1 \
      libgcc-13-dev=13.3.0-6ubuntu2~24.04.1 \
      binutils=2.42-4ubuntu2.10 \
      binutils-x86-64-linux-gnu=2.42-4ubuntu2.10 \
      libc6=2.39-0ubuntu8.9 \
      libc6-dev=2.39-0ubuntu8.9 \
      libc-dev-bin=2.39-0ubuntu8.9 \
      libcrypt-dev=1:4.4.36-4build1 \
      linux-libc-dev=6.8.0-147.147 \
 && rm -rf /var/lib/apt/lists/*

COPY scripts/build-flock-helper.sh /usr/local/bin/build-flock-helper.sh
COPY src/signer/helpers/flock-helper.c /src/flock-helper.c
RUN chmod 0755 /usr/local/bin/build-flock-helper.sh \
 && /usr/local/bin/build-flock-helper.sh /src/flock-helper.c /flock-linux-x64 \
 && chmod 0755 /flock-linux-x64

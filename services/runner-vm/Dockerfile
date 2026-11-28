# syntax=docker
# Runner-VM image: host side runs QEMU, guest side is a Debian rootfs that
# boots as an initramfs inside the microVM and runs the real harness.
#
# Build from the repository root:
#   docker build -f services/runner-vm/Dockerfile -t lengchuang-runner-vm:vm1 .
# Requires alpine-minirootfs (for the kernel stage) placed in the context.

FROM node:24-bookworm-slim AS guest-rootfs
# e2fsprogs: fsck/mount of the ext4 work disk. kmod: modprobe for virtio.
RUN apt-get update && apt-get install -y --no-install-recommends \
        e2fsprogs kmod util-linux \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/lengchuang/services/harness
COPY services/harness/package.json services/harness/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY shared/web-bundle.mjs shared/job-activity.mjs shared/thread-goal.mjs shared/browser-check.mjs /srv/lengchuang/shared/
COPY services/harness/start.mjs services/harness/profile.mjs \
     services/harness/project.mjs services/harness/source.mjs \
     services/harness/access.mjs services/harness/models.json services/harness/activity.mjs \
     services/harness/check-app.mjs services/harness/source-check.mjs \
     services/harness/local-broker.mjs services/harness/editor-proxy.mjs \
     services/harness/isolated-units.mjs services/harness/unit-entry.mjs ./
# Guest entry: init + mux bridge. start.mjs is imported by vm-guest.mjs.
COPY services/runner-vm/guest/init /init
COPY services/runner-vm/guest/vm-guest.mjs /srv/lengchuang/services/harness/vm-guest.mjs
# Within the packed rootfs the harness lives at /opt/lingchuang (see init).
RUN ln -s /srv/lengchuang/services/harness /opt/lingchuang \
    && chmod 755 /init /opt/lingchuang/vm-guest.mjs \
    && mkdir -p /work /run /dev /proc /sys /tmp \
    && chmod 1777 /tmp
# Tar the rootfs for the pack stage. (docker build cannot tar a stage directly.)
RUN tar --one-file-system --exclude=./rootfs.tar --numeric-owner --format=gnu -cf /rootfs.tar -C / .

# ---- kernel + modules from Alpine linux-virt ------------------------------
FROM scratch AS alpine-minirootfs
ADD alpine-minirootfs-3.22.8-x86_64.tar.gz /

FROM alpine-minirootfs AS kernel-stage
RUN apk add --no-cache linux-virt=6.12.119-r0 kmod zstd=1.6.0-r1 cpio
COPY --from=guest-rootfs /rootfs.tar /build/rootfs.tar
COPY services/runner-vm/pack-guest.sh /build/pack-guest.sh
RUN sh /build/pack-guest.sh

# ---- final: host side (QEMU + mux bridge) ---------------------------------
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
        qemu-system-x86 rsync e2fsprogs \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/lengchuang/services/harness
COPY --from=guest-rootfs /srv/lengchuang/services/harness /srv/lengchuang/services/harness
COPY --from=guest-rootfs /srv/lengchuang/shared /srv/lengchuang/shared
RUN ln -s /srv/lengchuang/services/harness /opt/lingchuang
COPY services/runner-vm/vm-host.mjs /opt/lingchuang-vm/vm-host.mjs
COPY --from=kernel-stage /out/ /opt/lingchuang-vm/
LABEL io.lengchuang.isolation="vm-v1" io.lengchuang.web-apps="v1"
ENV NODE_ENV=production DSH_TELEMETRY_MODE=DISABLED
USER node
CMD ["node", "/opt/lingchuang-vm/vm-host.mjs"]

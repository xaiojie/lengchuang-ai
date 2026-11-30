# HARNESS_BASE may be the deployed Debian runner with exactly this package lock.
# The large immutable npm tree is compressed once. Source changes only rebuild
# the small boot image and broker layer.
ARG HARNESS_BASE=node:24-bookworm-slim

FROM scratch AS alpine
ADD alpine-minirootfs-3.22.8-x86_64.tar.gz /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

FROM alpine AS squash-tools
RUN apk add --no-cache squashfs-tools

FROM ${HARNESS_BASE} AS harness
USER root
WORKDIR /srv/lengchuang/services/harness
COPY services/harness/package.json services/harness/package-lock.json /tmp/runner-manifest/
RUN if [ -d node_modules ]; then \
        cmp package-lock.json /tmp/runner-manifest/package-lock.json && cmp package.json /tmp/runner-manifest/package.json; \
    else \
        cp /tmp/runner-manifest/package*.json ./ && npm ci --omit=dev --no-audit --no-fund && npm cache clean --force; \
    fi && test -f node_modules/@deepseek-ai/dsh/lib/bin.js && test -x /usr/bin/setpriv \
    && rm -rf /tmp/runner-manifest && mkdir -p /Users /opt /dev /proc /sys /run /tmp \
    && { [ "$(readlink /opt/lingchuang)" = "$PWD" ] || ln -s "$PWD" /opt/lingchuang; }

FROM harness AS system-disk
# Run the tiny Alpine compressor against the inherited runner layers in place.
# This avoids an uncompressed rootfs tar or a second unpacked copy on the builder.
COPY --from=squash-tools / /opt/lc-squash-tools/
RUN mkdir /out && /opt/lc-squash-tools/lib/ld-musl-x86_64.so.1 \
        --library-path /opt/lc-squash-tools/usr/lib:/opt/lc-squash-tools/lib \
        /opt/lc-squash-tools/usr/bin/mksquashfs / /out/runner.squashfs \
        -noappend -no-xattrs -comp zstd -processors 1 -mem 64M -no-progress -one-file-system \
        -wildcards -e 'out' 'opt/lc-squash-tools' '.dockerenv' 'dev/*' 'sys/*' 'proc/*' \
        'tmp/*' 'run/*' 'etc/hosts' 'etc/hostname' 'etc/resolv.conf'

FROM alpine AS boot-tree
RUN apk add --no-cache e2fsprogs
COPY shared/inference-failure.mjs shared/web-build.mjs shared/web-bundle.mjs shared/job-activity.mjs shared/thread-goal.mjs shared/browser-check.mjs /code/shared/
COPY services/harness/start.mjs services/harness/profile.mjs services/harness/project.mjs \
     services/harness/lc-agent.mjs services/harness/lc-llm.mjs services/harness/lc-responses.mjs services/harness/lc-tools.mjs services/harness/lc-prompt.mjs \
     services/harness/source.mjs services/harness/access.mjs services/harness/models.json \
     services/harness/activity.mjs services/harness/check-app.mjs services/harness/source-check.mjs \
     services/harness/local-broker.mjs services/harness/editor-proxy.mjs \
     services/harness/isolated-units.mjs services/harness/unit-entry.mjs /code/services/harness/
COPY services/runner-vm/mux.mjs services/runner-vm/guest/vm-guest.mjs services/runner-vm/guest/close-port.mjs /code/services/harness/
COPY services/runner-vm/guest/init /init
RUN chmod 0755 /init && chmod -R a+rX /code \
    && mkdir -p /newroot /deps /code/services/harness/node_modules

FROM alpine AS kernel-kit
RUN apk add --no-cache linux-virt=6.12.119-r0 kmod squashfs-tools zstd cpio
FROM kernel-kit AS boot
COPY --from=boot-tree / /early/
COPY services/runner-vm/pack-guest.sh /build/pack-guest.sh
RUN sh /build/pack-guest.sh

FROM harness
RUN apt-get update -qq && apt-get install -y --no-install-recommends qemu-system-x86 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=boot-tree /code/shared/ /srv/lengchuang/shared/
COPY --from=boot-tree /code/services/harness/ /srv/lengchuang/services/harness/
COPY --from=system-disk /out/runner.squashfs /opt/lingchuang-vm/runner.squashfs
COPY --from=boot /out/ /opt/lingchuang-vm/
COPY services/runner-vm/mux.mjs services/runner-vm/vm-host.mjs /opt/lingchuang-vm/
RUN cd /opt/lingchuang-vm && sha256sum vmlinuz initramfs.zst runner.squashfs > SHA256SUMS \
    && chmod 0444 SHA256SUMS mux.mjs vm-host.mjs
LABEL io.lengchuang.isolation="vm-v1" io.lengchuang.web-apps="v1"
ENV NODE_ENV=production DSH_TELEMETRY_MODE=DISABLED
USER node
CMD ["node", "/opt/lingchuang-vm/vm-host.mjs"]

FROM node:24-bookworm-slim AS browser-os
ARG CHROMIUM_VERSION=156.0.8078.114-1~deb12u1
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    chromium-headless-shell="$CHROMIUM_VERSION" fonts-wqy-zenhei fonts-liberation \
    && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/* \
    && mkdir -p /opt/lc-browser/code /opt/lc-browser/node_modules/playwright-core
COPY playwright-core.tgz /tmp/playwright-core.tgz
RUN tar -xzf /tmp/playwright-core.tgz --strip-components=1 -C /opt/lc-browser/node_modules/playwright-core \
    && rm /tmp/playwright-core.tgz && test -x /usr/bin/chromium-headless-shell

FROM scratch AS alpine
ADD alpine-minirootfs-3.22.8-x86_64.tar.gz /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
FROM alpine AS kit
RUN apk add --no-cache linux-virt=6.12.119-r0 kmod squashfs-tools zstd cpio
FROM kit AS browser-pack
COPY --from=browser-os / /browser/
RUN mkdir /out && mksquashfs /browser /out/browser.squashfs -noappend -no-xattrs -comp zstd -processors 1 -mem 96M -no-progress

FROM kit AS boot
COPY --from=alpine / /early/
COPY init /early/init
COPY driver.mjs guest.mjs lc-app-frame-v1.js /early/code/services/browser-runtime/
COPY browser-check.mjs /early/code/shared/
COPY pack-boot.sh /build/pack-boot.sh
RUN chmod -R a+rX /early/code && sh /build/pack-boot.sh

FROM alpine
RUN apk add --no-cache qemu-system-x86_64=10.0.0-r1 python3=3.12.16-r0
COPY --from=browser-pack /out/browser.squashfs /opt/lc/guest/
COPY --from=boot /out/ /opt/lc/guest/
COPY executor.py protocol.py browser-service.py /opt/lc/
RUN chmod 0644 /opt/lc/*.py && cd /opt/lc/guest && sha256sum vmlinuz initramfs.zst browser.squashfs > SHA256SUMS && chmod 0444 *
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
LABEL io.lengchuang.browser-check="vm-v1"
USER 65532:1000
ENTRYPOINT ["/usr/bin/python3", "-B", "/opt/lc/browser-service.py"]

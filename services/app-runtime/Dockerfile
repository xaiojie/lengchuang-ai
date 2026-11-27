FROM scratch AS alpine
# deploy/app-runtime.sh verifies this Alpine release archive before the build.
ADD alpine-minirootfs-3.22.8-x86_64.tar.gz /
ENV PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

FROM alpine AS guest
RUN apk add --no-cache python3=3.12.16-r0 nodejs=22.23.5-r0
COPY guest/init /init
COPY guest/supervisor.py guest/worker.py guest/worker.mjs /opt/runtime/
COPY protocol.py /opt/runtime/protocol.py
RUN chmod 755 /init /opt/runtime && chmod 644 /opt/runtime/* \
    && mkdir -p /app /run/runtime /dev /proc /sys /tmp \
    && chmod 700 /run/runtime && chmod 1777 /tmp \
    && rm -rf /usr/share/man /usr/share/doc /var/cache/apk /etc/apk /lib/apk

FROM alpine AS pack
RUN apk add --no-cache linux-virt=6.12.119-r0 kmod zstd=1.6.0-r1
COPY --from=guest / /guest/
COPY pack-guest.sh /build/pack-guest.sh
RUN sh /build/pack-guest.sh

FROM alpine AS stage-final
RUN apk add --no-cache qemu-system-x86_64=10.0.0-r1 python3=3.12.16-r0
COPY --from=pack /out/ /opt/lc/guest/
COPY executor.py protocol.py /opt/lc/
RUN chmod 755 /opt/lc /opt/lc/guest && chmod 644 /opt/lc/*.py /opt/lc/guest/SHA256SUMS
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 65532:1000
ENTRYPOINT ["/usr/bin/python3", "-B", "/opt/lc/executor.py"]

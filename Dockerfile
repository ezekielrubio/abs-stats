# Base image pinned by digest (python:3.15-alpine); Dependabot proposes updates.
FROM python:3.15-alpine@sha256:13776e2caf0d34b5e76aedb7cec8682d4912b694e2cfda15ec7391124c1d211b
# The app uses only the standard library, so the packaging tools are removed from the runtime image
# (less to patch, and nothing a scanner flags in tools that never run). The find lists any leftovers in the build log.
RUN python -m pip uninstall -y pip setuptools wheel 2>/dev/null; \
    find / -xdev \( -iname '*setuptools*' -o -iname '*.spdx.json' \) 2>/dev/null; true
# apk upgrade applies Alpine security fixes released after the pinned base image was built.
RUN apk upgrade --no-cache \
 && apk add --no-cache tzdata \
 && adduser -D -H -u 1000 abs-stats \
 && mkdir -p /data && chown 1000:1000 /data
WORKDIR /app
COPY app.py /app/app.py
COPY static /app/static
USER 1000:1000
EXPOSE 8484
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8484/api/status', timeout=4)"
CMD ["python", "-u", "/app/app.py"]

# Application dependencies and all three builds come from the Jenkins agent.
FROM node:22.24.0-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends nginx openssl ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /uploads /opt/pm2 \
 && corepack pnpm@10.6.1 --dir /opt/pm2 add pm2@6.0.8 \
 && ln -s /opt/pm2/node_modules/pm2/bin/pm2-runtime /usr/local/bin/pm2-runtime

WORKDIR /app
ADD node_modules.tar ./
COPY package.json ./
COPY apps ./apps
COPY var/docker/entrypoint.sh ./var/docker/entrypoint.sh
COPY var/docker/ecosystem.config.cjs ./ecosystem.config.cjs
COPY var/docker/nginx.conf /etc/nginx/nginx.conf
RUN chmod +x ./var/docker/entrypoint.sh

EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=5 \
  CMD curl -f http://127.0.0.1:5000/health-check || exit 1
ENTRYPOINT ["/app/var/docker/entrypoint.sh"]
CMD ["sh", "-c", "nginx && exec pm2-runtime ecosystem.config.cjs"]

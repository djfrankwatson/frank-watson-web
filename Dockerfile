# Frank Watson — static site (zero-dependency Node server)
FROM node:20-alpine

WORKDIR /app

# No dependencies to install; copy app files
COPY package.json server.js admin-api.js stats-api.js timezones.json content.default.json ./
COPY admin ./admin
COPY public ./public

# Saved content and posters: mount persistent storage here in Coolify
RUN mkdir -p /data && chown node:node /data

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data

EXPOSE 3000

# Run as the built-in non-root user
USER node

CMD ["node", "server.js"]

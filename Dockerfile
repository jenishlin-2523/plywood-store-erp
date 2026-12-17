FROM node:22-alpine
RUN apk add --no-cache tzdata
WORKDIR /srv
COPY package.json ./
COPY app ./app
COPY server ./server
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 ERP_DATA=/data
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]

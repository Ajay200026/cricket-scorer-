FROM node:22-alpine
WORKDIR /app
COPY public ./public
COPY server ./server
ENV PORT=8080 DATA_DIR=/data
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node", "server/server.js"]

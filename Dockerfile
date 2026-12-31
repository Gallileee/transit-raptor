# The planner with a timetable that keeps itself up to date:
#
#   docker build -t transit-raptor .
#   docker run -p 8080:8080 -v transit-raptor:/data transit-raptor
#
# Prague's by default; -e GTFS_URL=https://... takes another city's GTFS zip.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# Nothing from node_modules: the planner has no dependencies when it runs.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production GTFS_URL=https://data.pid.cz/PID_GTFS.zip PORT=8080
COPY package.json LICENSE ./
COPY --from=build /app/dist ./dist
COPY web ./web
# The feed and its cache. A new volume takes over the owner from here.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=2m CMD wget -q -O /dev/null "http://127.0.0.1:$PORT/api/feed"
CMD ["sh", "-c", "exec node dist/bin.js serve --gtfs /data/feed --download \"$GTFS_URL\" --host 0.0.0.0 --port \"$PORT\""]

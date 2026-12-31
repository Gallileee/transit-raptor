#!/usr/bin/env bash
# The container as someone runs it, on the test feed: it downloads the feed, plans, stops when told
# to, and starts again from its volume when the publisher can't be reached.
#   bash scripts/smoke-container.sh IMAGE
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
image=$1
name=transit-raptor-smoke
cleanup() {
  docker rm -f "$name" "$name-publisher" >/dev/null 2>&1 || true
  docker volume rm "$name" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap 'docker logs "$name" 2>&1 | tail -20 || true; cleanup' EXIT
fail() { echo "FAILED: $1"; exit 1; }
cleanup
docker network create "$name" >/dev/null

# The publisher: the test feed zipped, behind busybox's own web server.
docker create --name "$name-publisher" --network "$name" alpine:3.22 \
  sh -c 'apk add -q zip busybox-extras && cd /mini && zip -q /srv/gtfs.zip *.txt && exec httpd -f -p 80 -h /srv' >/dev/null
docker cp tests/fixtures/mini "$name-publisher:/mini"
docker start "$name-publisher" >/dev/null
for _ in $(seq 60); do
  docker exec "$name-publisher" wget -q -O /dev/null http://127.0.0.1/gtfs.zip 2>/dev/null && break
  sleep 0.5
done

start() {
  docker run -d --name "$name" --network "$name" --read-only --tmpfs /tmp --cap-drop ALL -v "$name:/data" \
    -e "GTFS_URL=http://$name-publisher/gtfs.zip" -e PORT=9000 "$image" >/dev/null
  for _ in $(seq 60); do
    answer=$(docker exec "$name" wget -q -O - 'http://127.0.0.1:9000/api/plan?from=Alpha&to=Delta&date=2026-11-10&time=08:00' 2>/dev/null || true)
    [ -n "$answer" ] && break
    sleep 0.5
  done
  grep -q '"departure":"08:05"' <<<"$answer" || fail "no journey: $answer"
}
stop() {
  local before=$SECONDS
  docker stop -t 8 "$name" >/dev/null
  local code
  code=$(docker inspect -f '{{.State.ExitCode}}' "$name")
  [ "$code" = 0 ] || fail "stopped with exit code $code after $((SECONDS - before)) s, not by itself"
}

start
[ "$(docker exec "$name" id -u)" != 0 ] || fail "runs as root"
docker exec "$name" sh -c "$(docker inspect -f '{{index .Config.Healthcheck.Test 1}}' "$name")" || fail "the health check says no"
stop
docker rm "$name" >/dev/null
docker stop -t 0 "$name-publisher" >/dev/null
start
logs=$(docker logs "$name" 2>&1)
grep -q 'using the feed already in' <<<"$logs" || fail "nothing said about the publisher being away"
stop
echo "OK: downloads, plans, stops by itself, and starts again without the publisher"
trap - EXIT
cleanup

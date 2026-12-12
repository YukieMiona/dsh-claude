#!/usr/bin/env bash
# Restart DSH once no session is running a turn, so the restart does not abort one.
#
#   scripts/restart-dsh-when-idle.sh [max-wait-seconds]
#
# Two sources must both say idle: the activity file dsh-claude keeps (Claude
# turns), and the Host's own session list (every agent, DeepSeek included).
# Only the Claude count was read once, and a restart killed a DeepSeek turn
# (2026-12-04 02:12). A Host list that cannot be read counts as busy.
# After the wait limit it restarts anyway, unless DSH_RESTART_FORCE=0.
# DSH_RESTART_BEFORE: a shell command run once idle, just before the restart.
# DSH_RESTART_AFTER: a shell command run after the restart, once the Host answers.
set -u
unit="${DSH_UNIT:-dsh.service}"
home="${DSH_HOME:-$HOME/.dsh}"
file="$home/plugins/dsh-claude/activity.json"
limit="${1:-1800}"
settle="${DSH_RESTART_SETTLE:-6}"
port="${DSH_PORT:-3080}"
token_file="${DSH_LAUNCH_TOKEN:-$home/secrets/launch-token}"
started=$(date +%s)
idle_since=0
last_state=""

running() {
  # Prints the running turn count, or "stale" when the file cannot be trusted.
  python3 - "$file" <<'PY' 2>/dev/null || echo stale
import json, sys, time
data = json.load(open(sys.argv[1]))
fresh = time.time() * 1000 - data["updatedAt"] < 90_000
print("stale" if not fresh or data.get("stopped") else int(data["running"]))
PY
}

host_running() {
  # Prints how many Host sessions are running, or "unknown".
  python3 - "$port" "$token_file" "$unit" <<'PY' 2>/dev/null || echo unknown
import http.cookiejar, json, re, subprocess, sys, urllib.request
port, token_file, unit = sys.argv[1], sys.argv[2], sys.argv[3]
base = f"http://127.0.0.1:{port}"

def journal_token():
    # The token the running DSH printed at start. A DSH that started before
    # the fixed-token patch was (re)applied uses a random token, so the token
    # file does not log in (seen after the 0.3.0 upgrade, 2026-12-12). The
    # invocation id limits the search to the current run of the unit.
    run = subprocess.run(["systemctl", "show", "-p", "InvocationID", "--value", unit],
                         capture_output=True, text=True, timeout=10).stdout.strip()
    if not run:
        return None
    # Newest matching line only, so a long-running unit costs one line per poll.
    log = subprocess.run(["journalctl", f"_SYSTEMD_INVOCATION_ID={run}", "-o", "cat", "--no-pager",
                          "--grep", "token=", "--reverse", "--lines", "1"],
                         capture_output=True, text=True, timeout=15).stdout
    found = re.findall(rf"http://127\.0\.0\.1:{port}/\?token=([A-Za-z0-9._~-]+)", log)
    return found[-1] if found else None

def login(token):
    jar = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    opener.open(f"{base}/?token={token}", timeout=10).read()
    return opener

try:
    opener = login(open(token_file).read().strip())
except Exception:
    fallback = journal_token()
    if not fallback:
        raise
    opener = login(fallback)
body = json.dumps({"type": "client-request", "rpcId": "restart-when-idle", "method": "session/list", "payload": {"args": {"_request": {}}}}).encode()
request = urllib.request.Request(f"{base}/api/session/list", data=body, headers={"content-type": "application/json"})
answer = json.load(opener.open(request, timeout=20))
items = answer["result"]["value"]["items"]
print(sum(1 for item in items if item.get("running") is True))
PY
}

while :; do
  now=$(date +%s)
  count=$(running)
  host=$(host_running)
  # Say why it waits, once per change: a silent wait looked like a hang
  # (2026-12-12). A Claude turn that started a background command waits for
  # it, so a background "wait for this restart" in that turn never lets it
  # go idle; wait from outside the session (a sentinel) instead.
  if [ "claude: $count, host: $host" != "$last_state" ]; then
    last_state="claude: $count, host: $host"
    echo "waiting state: $last_state"
  fi
  if [ "$count" = "stale" ] && [ "$host" = "0" ]; then
    echo "no activity file to trust and no Host session running; restarting $unit now"
    break
  fi
  if { [ "$count" = "0" ] || [ "$count" = "stale" ]; } && [ "$host" = "0" ]; then
    [ "$idle_since" = 0 ] && idle_since=$now
    # Idle has to hold for a moment: a follow-up turn opens right after one ends.
    if [ $((now - idle_since)) -ge "$settle" ]; then
      echo "no Claude turn and no Host session running; restarting $unit"
      break
    fi
  else
    idle_since=0
  fi
  if [ $((now - started)) -ge "$limit" ]; then
    if [ "${DSH_RESTART_FORCE:-1}" = "0" ]; then
      echo "still busy after ${limit}s (claude: $count, host: $host); not restarting" >&2
      exit 1
    fi
    echo "still busy after ${limit}s (claude: $count, host: $host); restarting $unit anyway"
    break
  fi
  sleep 2
done
# Optional step once DSH is idle, before the restart: install a new build here.
# Copying plugin files while a turn runs made the Host reload the plugin and
# end that turn (2026-12-06), so installs wait for idle too.
if [ -n "${DSH_RESTART_BEFORE:-}" ]; then
  echo "running the pre-restart step"
  sh -c "$DSH_RESTART_BEFORE" || { echo "pre-restart step failed; not restarting" >&2; exit 1; }
fi
systemctl restart "$unit" || exit 1
# Optional step after the restart, once the Host answers: a browser smoke
# check, say. Unit tests passed while the real page crashed its header row
# (2026-12-10), so a restart that installs a build can check the page.
if [ -n "${DSH_RESTART_AFTER:-}" ]; then
  for _ in $(seq 1 90); do curl -s -o /dev/null -m 3 "http://127.0.0.1:$port/" && break; sleep 2; done
  echo "running the post-restart step"
  sh -c "$DSH_RESTART_AFTER" || { echo "post-restart step failed" >&2; exit 1; }
fi

#!/bin/bash
# Ship the fork: full check, then commit (message from $1), push, and queue
# the idle restart with the browser smoke check after it.
#
#   systemd-run --unit=dsh-claude-ship-$(date +%s) --setenv=HOME=/root --setenv=PATH=$PATH \
#     --property=StandardOutput=file:<log> scripts/ship.sh <message-file>
#
# Run it as its own unit: a DSH restart must not end it. It commits only
# src, test and lib; commit anything else by hand first.
set -e
mkdir -p /tmp/claude-0
cd /root/Desktop/Project/active/git/dsh-claude
PCC=/root/Desktop/Project/active/ops/remote-pc/tools/dsh-claude-tests/pc-check.sh
# The full check runs on the PC (owner, 2026-12-10). While the PC is busy, wait
# (up to 45 min); only an offline PC sends the check to this server.
for try in $(seq 1 16); do
  $PCC > /tmp/claude-0/check-ship.log 2>&1 && rc=0 || rc=$?
  [ $rc -eq 3 ] && ! grep -q 'PC offline' /tmp/claude-0/check-ship.log && [ $try -lt 16 ] || break
  sleep 180
done
if [ $rc -eq 3 ] && grep -q 'PC offline' /tmp/claude-0/check-ship.log; then timeout 2400 pnpm run check > /tmp/claude-0/check-ship.log 2>&1 || { echo "CHECK FAILED (server)"; exit 1; }
elif [ $rc -eq 3 ]; then echo "CHECK NOT RUN: PC busy for 45 min"; cat /tmp/claude-0/check-ship.log; exit 1
elif [ $rc -ne 0 ]; then echo "CHECK FAILED (PC)"; cat /tmp/claude-0/check-ship.log; exit 1
else timeout 900 pnpm run build >> /tmp/claude-0/check-ship.log 2>&1 || { echo "BUILD FAILED"; exit 1; }; fi
grep -E 'Tests ' /tmp/claude-0/check-ship.log | tail -1
git add -A src test lib docs scripts
git commit -q -F "$1"
git log --oneline -1
git -c credential.helper= -c credential.helper='!gh auth git-credential' push -q origin master
# One queued restart is enough: it installs the newest build when it runs
# (ExecStartPre sync-fork-build.sh). A second one restarted DSH twice.
if systemctl list-units 'dsh-claude-restart-*' --state=active --no-legend | grep -q .; then echo "restart already queued"; exit 0; fi
systemd-run --unit=dsh-claude-restart-$(date +%s) --setenv=DSH_RESTART_AFTER=/root/Desktop/Project/active/ops/remote-pc/tools/dsh-ui-probe/smoke.sh --setenv=PATH=$PATH --setenv=DSH_RESTART_FORCE=0 --setenv=HOME=/root /root/Desktop/Project/active/git/dsh-claude/scripts/restart-dsh-when-idle.sh 7200

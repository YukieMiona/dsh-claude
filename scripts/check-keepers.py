#!/usr/bin/env python3
"""Report Claude Code keepers that have run for more than a day.

A keeper ends Claude after 10 minutes with nobody attached and no output,
so a keeper this old is attached to a Host that never lets go, or stuck.
Exit 0: none found. Exit 1: at least one found (listed on stdout).

    scripts/check-keepers.py [--root DIR] [--hours N]
"""
import argparse
import json
import os
import sys
import time


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--root', default=os.path.join(os.environ.get('TMPDIR', '/tmp'), 'dshc-keepers'))
    parser.add_argument('--hours', type=float, default=24.0)
    args = parser.parse_args()
    try:
        names = sorted(os.listdir(args.root))
    except FileNotFoundError:
        print(f'no keeper directory at {args.root}')
        return 0
    now = time.time() * 1000
    old = []
    live = 0
    for name in names:
        try:
            with open(os.path.join(args.root, name, 'keeper.json'), encoding='utf-8') as handle:
                info = json.load(handle)
        except (OSError, ValueError):
            continue
        if not isinstance(info.get('pid'), int) or not alive(info['pid']):
            continue
        live += 1
        hours = (now - info.get('startedAt', now)) / 3_600_000
        if hours > args.hours:
            old.append((hours, name, info))
    for hours, name, info in old:
        print(f"{name}: running {hours:.1f} h, keeper pid {info['pid']}, claude pid {info.get('claudePid')}, session {info.get('sessionId')}")
    print(f'{live} live keepers, {len(old)} older than {args.hours:g} h')
    return 1 if old else 0


if __name__ == '__main__':
    sys.exit(main())

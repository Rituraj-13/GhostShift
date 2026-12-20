#!/bin/sh
# A transient service survives closing the terminal. No installation, automatic
# restart, permanent power change or machine-wide service is needed.
set -eu
if [ "$#" != 1 ]; then
    echo 'Use npm run preflight, night:rehearse or night:start without additional arguments.' >&2
    exit 2
fi
mode=$1
case "$mode" in
    start) unit=ghostshift-night; set -- ;;
    check|rehearse) unit=ghostshift-"$mode"; set -- --wait --pipe --quiet ;;
    *) exit 2 ;;
esac
for status in /sys/class/power_supply/*/status; do
    if [ -r "$status" ] && /usr/bin/grep -qx Discharging "$status"; then
        echo 'Power warning · Battery discharging. Connect AC power before the overnight run.' >&2
        break
    fi
done
node_bin=$(node -p 'process.execPath')
/usr/bin/systemd-run --user --collect --same-dir --unit="$unit" --no-ask-password \
    --property=UMask=0077 --property=RuntimeMaxSec=7h --service-type=exec \
    --expand-environment=no "$@" \
    /usr/bin/systemd-inhibit --what=sleep --mode=block --who=GhostShift \
    --why='Keep queue measurements continuous' "$node_bin" src/night.ts "$mode"
if [ "$mode" = start ]; then
    echo 'Service launched. Check preflight and progress with npm run night:status.'
fi

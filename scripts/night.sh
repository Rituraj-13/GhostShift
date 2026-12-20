#!/bin/sh
# A transient service survives closing the terminal. No installation, automatic
# restart, permanent power change or machine-wide service is needed.
set -eu
if [ "$#" != 1 ] && ! { [ "$#" = 2 ] && { [ "$1" = recover ] || [ "$1" = resume-diagnostic ]; }; }; then
    echo 'Only recovery commands accept an argument, the interrupted diagnostic ID.' >&2
    exit 2
fi
mode=$1
id=${2-}
case "$mode" in
    start) unit=ghostshift-night; set -- ;;
    recover) [ -n "$id" ] || exit 2; unit=ghostshift-rehearse; set -- --wait --pipe --quiet ;;
    resume-diagnostic) [ -n "$id" ] || exit 2; unit=ghostshift-diagnose; set -- --wait --pipe --quiet ;;
    check|rehearse|diagnose) unit=ghostshift-"$mode"; set -- --wait --pipe --quiet ;;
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
    --why='Keep queue measurements continuous' "$node_bin" src/night.ts "$mode" ${id:+"$id"}
if [ "$mode" = start ]; then
    echo 'Service launched. Check preflight and progress with npm run night:status.'
fi

#!/usr/bin/env bash

if (( $# == 0 )); then
    echo "Usage: bash run-with-xvfb.sh command [arguments...]" >&2
    exit 2
fi

if ! command -v Xvfb >/dev/null; then
    echo "Xvfb is missing from PATH. Activate the environment containing Xvfb." >&2
    exit 127
fi

coproc XVFB_SERVER { exec Xvfb -displayfd 1 -screen 0 1280x1024x24 -nolisten tcp; }
xvfb_pid=${XVFB_SERVER_PID:-}
xvfb_fd=${XVFB_SERVER[0]:-}

cleanup() {
    if [[ -n $xvfb_pid ]]; then
        kill "$xvfb_pid" 2>/dev/null || true
        wait "$xvfb_pid" 2>/dev/null || true
    fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -z $xvfb_fd ]] || ! read -r -t 30 -u "$xvfb_fd" display_number ||
   [[ ! $display_number =~ ^[0-9]+$ ]]; then
    echo "Xvfb did not provide a usable display number." >&2
    exit 1
fi

DISPLAY=":$display_number" "$@"

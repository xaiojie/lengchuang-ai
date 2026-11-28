#!/usr/bin/env bash
# Exercises real guest reads and writes, both inference gateways and both credentials.
set -euo pipefail
[[ $# == 1 ]] || { echo 'Usage: verify-vm-permissions.sh lengchuang-runner-vm:<tag>' >&2; exit 2; }
exec bash "$(dirname "$0")/verify-vm-isolation.sh" "$1" --permissions

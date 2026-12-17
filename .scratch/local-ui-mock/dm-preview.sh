#!/bin/zsh
set -eu
case "${1:-serve}" in
  serve) exec zsh "${0:A:h}/run.sh" panel ;;
  seed) exec zsh "${0:A:h}/run.sh" dm-seed ;;
  *) echo 'Usage: dm-preview.sh [serve|seed]' >&2; exit 2 ;;
esac

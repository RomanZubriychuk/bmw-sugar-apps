#!/bin/sh
# Rebuilds HUD Turn's network service into native/hud_turn/prebuilt (committed: the Store installs the tool from there
# as it is) and runs its tests.   sh tools/hud_turn/build_native.sh   (Go 1.22+)
set -e
cd "$(dirname "$0")/../.."
( cd native/hud_turn/turnd && go vet ./... && go test -count=1 ./... )
( cd native/hud_turn/turnd && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o ../prebuilt/hud-turn-d . )
sha256sum native/hud_turn/prebuilt/hud-turn-d

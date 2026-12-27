#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"

if [[ "$(uname -s)" != Darwin ]]; then
  printf '%s\n' 'macOS and Xcode are required for Apple builds.' >&2
  exit 1
fi
command -v xcodegen >/dev/null || { printf '%s\n' 'Install XcodeGen before generating the project.' >&2; exit 1; }
xcodegen generate
xcodebuild -project Rusich.xcodeproj -scheme RusichMac -configuration Debug -destination 'generic/platform=macOS' \
  -derivedDataPath build/mac CODE_SIGNING_ALLOWED=NO build
xcodebuild -project Rusich.xcodeproj -scheme RusichPhone -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build/ios-simulator CODE_SIGNING_ALLOWED=NO build

#!/usr/bin/env bash
set -euo pipefail

project="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
export CS2_DIR="$1"
cli="$2"
export ASSETS_DIR="${ASSETS_DIR:-$project/assets}"
shift 2

if [[ ! -f "$CS2_DIR/game/csgo/gameinfo.gi" ]]; then
  printf 'CS2 game files were not found at %s\n' "$CS2_DIR" >&2
  exit 1
fi
if ! command -v flock >/dev/null || ! command -v curl >/dev/null || ! command -v unzip >/dev/null; then
  echo "In Ubuntu, install the export tools once with: sudo apt install curl unzip util-linux" >&2
  exit 1
fi
case "$(uname -m)" in
  x86_64) arch=x64; ffmpeg_digest=bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa; node_digest=d97f6cf3dcda8aac8401ffc168b0e6b6debb387a10816752e40e4bc88de33fa2 ;;
  aarch64) arch=arm64; ffmpeg_digest=754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0; node_digest=2c80687029b236cb3db838be270e061391b6cee0bf32ac9aa303a3f15c405152 ;;
  *) arch="" ;;
esac
if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 || process.platform !== "linux")'; then
  if [[ -z "$arch" ]]; then echo "Install Linux Node.js 22 or newer on this architecture." >&2; exit 1; fi
  node_package="node-v22.24.0-linux-$arch"
  node_dir="$HOME/.local/opt/$node_package"
  if [[ ! -x "$node_dir/bin/node" ]]; then
    download="$(mktemp -d)"
    trap 'rm -rf -- "$download"' EXIT
    printf '[asset-stage] Downloading Linux Node.js\n'
    curl --fail --location --silent --show-error --connect-timeout 15 --max-time 300 --retry 2 -o "$download/node.tar.xz" "https://nodejs.org/dist/v22.24.0/$node_package.tar.xz"
    printf '%s  %s\n' "$node_digest" "$download/node.tar.xz" | sha256sum --check --status
    tar -xJf "$download/node.tar.xz" -C "$download"
    mkdir -p "$HOME/.local/opt"
    mv -T -- "$download/$node_package" "$node_dir"
    rm -rf -- "$download"
    trap - EXIT
  fi
  export PATH="$node_dir/bin:$PATH"
fi
if ! command -v ffmpeg >/dev/null; then
  if [[ -z "$arch" ]]; then echo "Install FFmpeg with libopus on this architecture." >&2; exit 1; fi
  ffmpeg_dir="$HOME/.local/opt/cs2viewer-ffmpeg-6.1.1"
  if [[ ! -x "$ffmpeg_dir/ffmpeg" ]]; then
    download="$(mktemp -d)"
    trap 'rm -rf -- "$download"' EXIT
    printf '[asset-stage] Downloading FFmpeg\n'
    curl --fail --location --silent --show-error --connect-timeout 15 --max-time 300 --retry 2 -o "$download/ffmpeg.gz" \
      "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-linux-$arch.gz"
    printf '%s  %s\n' "$ffmpeg_digest" "$download/ffmpeg.gz" | sha256sum --check --status
    gzip -dc "$download/ffmpeg.gz" > "$download/ffmpeg"
    chmod +x "$download/ffmpeg"
    "$download/ffmpeg" -version
    mkdir -p "$ffmpeg_dir"
    mv -f -- "$download/ffmpeg" "$ffmpeg_dir/ffmpeg"
    rm -rf -- "$download"
    trap - EXIT
  fi
  export PATH="$ffmpeg_dir:$PATH"
fi
export DOTNET_SYSTEM_GLOBALIZATION_INVARIANT="${DOTNET_SYSTEM_GLOBALIZATION_INVARIANT:-1}"
export LC_ALL=C.UTF-8
ulimit -c 0
if [[ "$cli" == "-" ]]; then
  install_dir="$HOME/.local/opt/source2viewer-cli"
  cli="$install_dir/Source2Viewer-CLI"
  if [[ ! -x "$cli" ]]; then
    case "$(uname -m)" in
      x86_64) arch=x64; digest=29d25a6d6b62377fc5386c3e5145b0a2180a401a50041afe9494b3f503deaef5 ;;
      aarch64) arch=arm64; digest=6fae01594f0c54c42a8aad2f3c2c8771b40a18195a907c5c686bcb5a94a67023 ;;
      *) echo "Pass the path to a Source2Viewer CLI for this architecture." >&2; exit 1 ;;
    esac
    command -v curl >/dev/null && command -v unzip >/dev/null || {
      echo "Install curl and unzip to fetch Source2Viewer CLI." >&2
      exit 1
    }
    download="$(mktemp -d)"
    trap 'rm -rf -- "$download"' EXIT
    printf '[asset-stage] Downloading Source2Viewer CLI\n'
    curl --fail --location --silent --show-error --connect-timeout 15 --max-time 300 --retry 2 -o "$download/cli.zip" \
      "https://github.com/ValveResourceFormat/ValveResourceFormat/releases/download/20.1/cli-linux-$arch.zip"
    printf '%s  %s\n' "$digest" "$download/cli.zip" | sha256sum --check --status
    unzip -q "$download/cli.zip" -d "$download/cli"
    chmod +x "$download/cli/Source2Viewer-CLI"
    "$download/cli/Source2Viewer-CLI" --version
    mkdir -p "$install_dir"
    cp -a "$download/cli/." "$install_dir/"
    rm -rf -- "$download"
    trap - EXIT
  fi
fi
if [[ ! -x "$cli" ]]; then
  printf 'Source2Viewer-CLI is missing or not executable at %s\n' "$cli" >&2
  exit 1
fi
export S2V_CLI="$cli"

export CS2VIEWER_LOCAL_EXPORT=1
tools="$project/tools"
cd -- "$project"
dependency_key="$(sha256sum "$tools/package-lock.json" | cut -d ' ' -f 1)-$(node -p 'process.platform + "-" + process.arch + "-" + process.versions.modules')"
(
  flock 7
  if [[ ! -f "$tools/node_modules/.companion-install" ]] ||
     [[ "$(cat "$tools/node_modules/.companion-install")" != "$dependency_key" ]] ||
     ! node -e 'require("./tools/node_modules/sharp")' >/dev/null 2>&1; then
    printf '[asset-stage] Installing export dependencies\n'
    npm --prefix "$tools" ci --omit=dev --no-audit --no-fund
    printf '%s\n' "$dependency_key" > "$tools/node_modules/.companion-install"
  fi
) 7>"$tools/.companion-install.lock"
exec bash "$tools/build-assets.sh" --viewer-only "$@"

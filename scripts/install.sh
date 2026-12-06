#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

case "${1:-}" in
    -h|--help)
        printf '%s\n' 'วิธีใช้: sh scripts/install.sh' \
            'สร้าง LYLA จากซอร์สและติดตั้งลง ~/Applications/LYLA.app บน macOS' \
            'เปลี่ยนโฟลเดอร์ปลายทางได้ด้วย LYLA_INSTALL_DIR'
        exit 0
        ;;
    '') ;;
    *) fail 'ตัวเลือกไม่ถูกต้อง ใช้ sh scripts/install.sh --help' ;;
esac

[ "$(uname -s)" = Darwin ] || fail 'สคริปต์นี้ใช้ติดตั้ง LYLA บน macOS'
xcrun --find clang >/dev/null 2>&1 || fail 'ติดตั้ง Xcode Command Line Tools ด้วย xcode-select --install แล้วรันสคริปต์อีกครั้ง'

root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"

# Homebrew and rustup may be installed before a new terminal picks up their PATH.
export PATH="$PATH:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin"
command -v brew >/dev/null 2>&1 || fail 'ติดตั้ง Homebrew จาก https://brew.sh แล้วรันสคริปต์อีกครั้ง'

brew_install() {
    if ! brew list --versions "$1" >/dev/null 2>&1; then
        brew install "$1"
    fi
}

if ! command -v npm >/dev/null 2>&1 || ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; then
    brew_install node@24
    export PATH="$(brew --prefix node@24)/bin:$PATH"
fi
if ! cargo --version >/dev/null 2>&1 || ! rustc --version >/dev/null 2>&1; then
    brew_install rust
    export PATH="$(brew --prefix rust)/bin:$PATH"
fi

if [ -z "${LYLA_PYTHON:-}" ]; then
    if command -v python3.11 >/dev/null 2>&1; then
        LYLA_PYTHON="$(command -v python3.11)"
    else
        brew_install python@3.11
        LYLA_PYTHON="$(brew --prefix python@3.11)/bin/python3.11"
    fi
fi
export LYLA_PYTHON

ollama_app=""
for candidate in /Applications/Ollama.app "$HOME/Applications/Ollama.app"; do
    if [ -d "$candidate" ]; then
        ollama_app="$candidate"
        break
    fi
done
if command -v ollama >/dev/null 2>&1; then
    ollama_cli="$(command -v ollama)"
elif [ -n "$ollama_app" ] && [ -x "$ollama_app/Contents/Resources/ollama" ]; then
    ollama_cli="$ollama_app/Contents/Resources/ollama"
else
    brew_install ollama
    ollama_cli="$(brew --prefix ollama)/bin/ollama"
fi

ollama_url="http://127.0.0.1:11434"
ollama_ready() {
    curl --noproxy '*' -fsS --max-time 2 "$ollama_url/api/tags" >/dev/null 2>&1
}
if ! ollama_ready; then
    if [ -n "$ollama_app" ]; then
        open "$ollama_app"
    elif brew list --versions ollama >/dev/null 2>&1; then
        brew services start ollama
    else
        fail 'เปิด Ollama หรือรัน ollama serve ในอีกหน้าต่าง Terminal แล้วรันสคริปต์อีกครั้ง'
    fi
    attempts=0
    until ollama_ready; do
        attempts=$((attempts + 1))
        [ "$attempts" -lt 30 ] || fail 'Ollama ยังไม่พร้อมที่พอร์ต 11434 ตรวจว่า Ollama เปิดอยู่แล้วลองใหม่'
        sleep 1
    done
fi

model="llama3.2:latest"
if ! OLLAMA_HOST="$ollama_url" "$ollama_cli" show "$model" >/dev/null 2>&1; then
    printf '%s\n' "ดาวน์โหลดโมเดล $model"
    OLLAMA_HOST="$ollama_url" "$ollama_cli" pull "$model"
fi

printf '%s\n' 'ติดตั้งเสียงอ่านและไมโครโฟนภาษาไทย'
sh "$root/scripts/setup-voice.sh"
sh "$root/scripts/setup-microphone.sh"

printf '%s\n' 'สร้าง LYLA.app'
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/src-tauri/target}"
case "$CARGO_TARGET_DIR" in
    /*) ;;
    *) CARGO_TARGET_DIR="$root/$CARGO_TARGET_DIR" ;;
esac
npm ci
npm run build -- --bundles app
bundle="$CARGO_TARGET_DIR/release/bundle/macos/LYLA.app"
[ -d "$bundle" ] || fail "หาแอปที่สร้างไม่เจอที่ $bundle"

destination_dir="${LYLA_INSTALL_DIR:-$HOME/Applications}"
mkdir -p "$destination_dir"
destination_dir="$(CDPATH= cd -- "$destination_dir" && pwd)"
destination="$destination_dir/LYLA.app"
lock="$destination_dir/.lyla-install.lock"
mkdir "$lock" 2>/dev/null || fail "มีการติดตั้ง LYLA ค้างอยู่ที่ $lock"
stage=""
cleanup() {
    if [ -n "$stage" ]; then
        if [ -e "$stage/previous.app" ] && [ ! -e "$destination" ]; then
            if ! mv "$stage/previous.app" "$destination"; then
                printf '%s\n' "แอปเวอร์ชันก่อนอยู่ที่ $stage/previous.app" >&2
                rmdir "$lock"
                return
            fi
        fi
        rm -rf "$stage"
    fi
    rmdir "$lock"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
stage="$(mktemp -d "$destination_dir/.lyla-install.XXXXXX")"

ditto "$bundle" "$stage/LYLA.app"
if [ -e "$destination" ] || [ -L "$destination" ]; then
    [ ! -L "$destination" ] || fail "ปลายทางเป็นลิงก์: $destination"
    identifier="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$destination/Contents/Info.plist" 2>/dev/null || true)"
    [ "$identifier" = io.github.duckfollow.lyla.desktop ] || fail "ปลายทางมีไฟล์ที่ไม่ใช่ LYLA: $destination"
    mv "$destination" "$stage/previous.app"
fi
mv "$stage/LYLA.app" "$destination"
printf 'ติดตั้งแล้วที่ %s\nเปิด LYLA จาก Finder ได้เลย\n' "$destination"

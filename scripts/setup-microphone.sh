#!/bin/sh
set -eu

if ! command -v whisper-cli >/dev/null 2>&1; then
    brew install whisper.cpp
fi

model_dir="$HOME/Library/Application Support/io.github.duckfollow.lyla.desktop/whisper"
mkdir -p "$model_dir"
model="$model_dir/ggml-small-q5_1.bin"
if [ ! -s "$model" ]; then
    partial="$(mktemp "$model_dir/.whisper-small.XXXXXX")"
    trap 'unlink "$partial" 2>/dev/null || true' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    curl -fsSL --retry 2 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin -o "$partial"
    checksum="$(shasum "$partial")"
    if [ "${checksum%% *}" != "6fe57ddcfdd1c6b07cdcc73aaf620810ce5fc771" ]; then
        printf '%s\n' 'ตรวจสอบไฟล์ Whisper ไม่ผ่าน ลองรันสคริปต์อีกครั้ง' >&2
        exit 1
    fi
    mv "$partial" "$model"
fi

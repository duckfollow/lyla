#!/bin/sh
set -eu

if ! command -v whisper-cli >/dev/null 2>&1; then
    brew install whisper.cpp
fi

model_dir="$HOME/Library/Application Support/io.github.duckfollow.lyla.desktop/whisper"
mkdir -p "$model_dir"
model="$model_dir/ggml-base.bin"
if [ ! -s "$model" ]; then
    curl -fsSL --retry 2 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin -o "$model.part"
    mv "$model.part" "$model"
fi

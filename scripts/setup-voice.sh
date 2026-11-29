#!/bin/sh
set -eu

voice_dir="$HOME/Library/Application Support/io.github.duckfollow.lyla.desktop/vachana"
mkdir -p "$voice_dir/voices"
"${LYLA_PYTHON:-/usr/bin/python3}" -m venv "$voice_dir/venv"
"$voice_dir/venv/bin/python" -m pip install 'vachanatts==0.0.7'

model_repo=https://huggingface.co/VIZINTZOR/VachanaTTS/resolve/main
for model_file in voices/th_f_1.onnx speaker_config.json; do
    target="$voice_dir/voices/${model_file##*/}"
    if [ ! -s "$target" ]; then
        curl -fsSL --retry 2 "$model_repo/$model_file" -o "$target.part"
        mv "$target.part" "$target"
    fi
done

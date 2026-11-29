import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from vachanatts import TTS

with TemporaryDirectory() as directory:
    path = Path(directory) / "speech.wav"
    TTS(sys.stdin.buffer.read().decode("utf-8"), voice="th_f_1", output=str(path))
    sys.stdout.buffer.write(path.read_bytes())

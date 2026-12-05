import re
import sys
import wave
from pathlib import Path
from tempfile import TemporaryDirectory

from vachanatts import TTS

SENTENCE_BREAK = re.compile(r"\r?\n+|(?<=[.!?？…])[^\S\r\n]+|(?<=[!?？…])(?=[ก-ฮเ-ไ])")
QUESTION_MARKS = str.maketrans("?？", "  ")
GENTLE = re.compile(r"เสียใจด้วย|เข้าใจความรู้สึก|ไม่เป็นไร|ค่อย[ ๆ]+|เป็นกำลังใจ|อยู่ข้าง")
CHEERFUL = re.compile(r"ยินดีด้วย|ดีใจด้วย|เยี่ยมเลย|ยอดเยี่ยม|เก่งมาก|สุดยอด|^เย[้่]+")


def voice_delivery(segment):
    # Vachana controls speaking rate. Silence adds phrasing between segments.
    if GENTLE.search(segment):
        return 0.90, 0.42
    if CHEERFUL.search(segment) or segment.endswith(("!", "！")):
        return 1.08, 0.24
    return 1.0, 0.30

text = sys.stdin.buffer.read().decode("utf-8")
segments = [
    segment for part in SENTENCE_BREAK.split(text)
    if (segment := part.translate(QUESTION_MARKS).strip())
    and any(character.isalnum() for character in segment)
]
if not segments and any(mark in text for mark in "?？"):
    segments = ["เครื่องหมายคำถาม"]

with TemporaryDirectory() as directory:
    path = Path(directory) / "speech.wav"
    if len(segments) <= 1:
        segment = segments[0] if segments else text
        speed, _ = voice_delivery(segment)
        TTS(segment, voice="th_f_1", output=str(path), speed=speed)
    else:
        segment_path = Path(directory) / "segment.wav"
        with wave.open(str(path), "wb") as speech:
            for index, segment in enumerate(segments):
                speed, pause_seconds = voice_delivery(segment)
                TTS(segment, voice="th_f_1", output=str(segment_path), speed=speed)
                with wave.open(str(segment_path), "rb") as clip:
                    if index == 0:
                        speech.setparams(clip.getparams())
                        frame_size = clip.getnchannels() * clip.getsampwidth()
                    else:
                        speech.writeframesraw(pause)
                    speech.writeframesraw(clip.readframes(clip.getnframes()))
                    pause = bytes(round(clip.getframerate() * pause_seconds) * frame_size)
    sys.stdout.buffer.write(path.read_bytes())

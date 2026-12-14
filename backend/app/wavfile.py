"""Read PCM and IEEE-float WAV headers, including WAVE_FORMAT_EXTENSIBLE."""
import struct
from math import isfinite
from dataclasses import dataclass
from typing import BinaryIO


@dataclass(frozen=True)
class WaveInfo:
    codec: int
    channels: int
    rate: int
    bits: int
    block_size: int
    offset: int
    length: int

    @property
    def seconds(self):
        return self.length / self.block_size / self.rate


def inspect_wave(stream: BinaryIO):
    size = stream.seek(0, 2)
    stream.seek(0)
    header = stream.read(12)
    if header[:4] != b"RIFF" or header[8:] != b"WAVE":
        raise ValueError("Invalid WAV header")
    end = int.from_bytes(header[4:8], "little") + 8
    if end > size:
        raise ValueError("Incomplete WAV transfer")
    fmt = None
    data = None
    while stream.tell() + 8 <= end:
        name, length = struct.unpack("<4sI", stream.read(8))
        start = stream.tell()
        if start + length > end:
            raise ValueError("Incomplete WAV chunk")
        if name == b"fmt ":
            raw = stream.read(min(length, 40))
            if len(raw) < 16:
                raise ValueError("Missing audio format")
            codec, channels, rate, _, align, bits = struct.unpack_from("<HHIIHH", raw)
            if codec == 65534 and len(raw) >= 40:
                codec = struct.unpack_from("<I", raw, 24)[0]
            if codec not in (1, 3) or not channels or not rate or not align or not bits:
                raise ValueError("Unsupported audio format")
            fmt = (codec, channels, rate, bits, align)
        if name == b"data" and length:
            data = (start, length)
        stream.seek(start + length + length % 2)
    if not fmt or not data or data[1] < fmt[4] or data[1] % fmt[4]:
        raise ValueError("Missing or incomplete audio frames")
    return WaveInfo(*fmt, *data)


def waveform(stream: BinaryIO, count=112):
    """Sample short windows across the recording without loading the entire WAV."""
    info = inspect_wave(stream)
    frames = info.length // info.block_size
    width = info.bits // 8
    peaks = []
    for i in range(count):
        start, end = i * frames // count, (i + 1) * frames // count
        peak = 0.0
        for part in range(4):
            offset = start + (end - start) * part // 4
            stream.seek(info.offset + offset * info.block_size)
            data = stream.read(min(96, end - offset) * info.block_size)
            if info.codec == 3 and width in (4, 8):
                samples = (v for (v,) in struct.iter_unpack("<f" if width == 4 else "<d", data) if isfinite(v))
            elif width == 1:
                samples = (v - 128 for v in data)
            elif width in (2, 3, 4):
                samples = (int.from_bytes(data[k:k + width], "little", signed=True) for k in range(0, len(data), width))
            else:
                continue
            peak = max(peak, max(map(abs, samples), default=0))
        peaks.append(peak)
    maximum = max(peaks) or 1
    return [round(v / maximum, 3) for v in peaks]


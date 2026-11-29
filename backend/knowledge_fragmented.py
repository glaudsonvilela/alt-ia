"""Bounded random access to fragmented MOV using its own TFRA index.

Only headers and the requested interval enter RAM. Original absolute fragment
offsets are rebased for a temporary in-memory FFmpeg input; no media is saved.
"""
import bisect
import json
import math
import struct
import subprocess

from knowledge_video import video_response

LIMIT = 32 * 1024 * 1024


class UnsupportedFragmented(ValueError):
    pass


def boxes(data, start=0, stop=None):
    stop = len(data) if stop is None else stop
    while start < stop:
        if start + 8 > stop:
            raise UnsupportedFragmented('Incomplete box')
        size, kind = struct.unpack_from('>I4s', data, start)
        header = 8
        if size == 1:
            if start + 16 > stop:
                raise UnsupportedFragmented('Incomplete extended box')
            size = struct.unpack_from('>Q', data, start + 8)[0]
            header = 16
        if size == 0:
            size = stop - start
        if size < header or start + size > stop:
            raise UnsupportedFragmented('Invalid box size')
        yield kind, start, start + header, start + size
        start += size


def rebase(data, delta):
    """Rebase explicit tfhd offsets, preserving relative trun offsets."""
    data = bytearray(data)
    def visit(begin, end):
        for kind, _, body, stop in boxes(data, begin, end):
            if kind in (b'moof', b'traf'):
                visit(body, stop)
            elif kind == b'tfhd':
                if body + 8 > stop:
                    raise UnsupportedFragmented('Incomplete track header')
                flags = int.from_bytes(data[body+1:body+4], 'big')
                if flags & 1:
                    if body + 16 > stop:
                        raise UnsupportedFragmented('Incomplete base offset')
                    offset = struct.unpack_from('>Q', data, body+8)[0] + delta
                    if not 0 <= offset < LIMIT:
                        raise UnsupportedFragmented('Fragment offset out of bounds')
                    struct.pack_into('>Q', data, body+8, offset)
    visit(0, len(data))
    return data


def track_info(header):
    tracks = {}
    for kind, _, body, end in boxes(header):
        if kind != b'moov':
            continue
        for kind, _, body, end in boxes(header, body, end):
            if kind != b'trak':
                continue
            track_id = scale = handler = None
            for kind, _, payload, stop in boxes(header, body, end):
                if kind == b'tkhd':
                    at = payload + (20 if header[payload] == 1 else 12)
                    if at + 4 > stop: raise UnsupportedFragmented('Invalid track')
                    track_id = struct.unpack_from('>I', header, at)[0]
                elif kind == b'mdia':
                    for leaf, _, p, e in boxes(header, payload, stop):
                        if leaf == b'mdhd':
                            at = p + (20 if header[p] == 1 else 12)
                            if at + 4 > e: raise UnsupportedFragmented('Invalid timescale')
                            scale = struct.unpack_from('>I', header, at)[0]
                        elif leaf == b'hdlr':
                            handler = header[p+8:p+12]
            if track_id and scale and handler in (b'soun', b'vide'):
                tracks[track_id] = (scale, handler)
    return tracks


def fragment_index(mfra, tracks, size):
    entries = []
    for kind, _, body, end in boxes(mfra):
        if kind != b'mfra': continue
        for kind, _, p, e in boxes(mfra, body, end):
            if kind != b'tfra' or e-p < 16: continue
            version = mfra[p]
            track, lengths, count = struct.unpack_from('>III', mfra, p+4)
            if version not in (0, 1) or count > 100000:
                raise UnsupportedFragmented('Invalid fragment index')
            width = 8 if version else 4
            extra = ((lengths >> 4) & 3) + ((lengths >> 2) & 3) + (lengths & 3) + 3
            cursor = p+16
            if cursor + count*(width*2+extra) > e:
                raise UnsupportedFragmented('Truncated fragment index')
            for _ in range(count):
                stamp = int.from_bytes(mfra[cursor:cursor+width], 'big')
                offset = int.from_bytes(mfra[cursor+width:cursor+2*width], 'big')
                cursor += width*2+extra
                if track in tracks:
                    if not 0 < offset < size: raise UnsupportedFragmented('Invalid fragment offset')
                    entries.append((stamp/tracks[track][0], offset))
    if not entries: raise UnsupportedFragmented('No fragment index')
    # Audio/video TFRA entries often share a moof; retain its earliest timestamp.
    by_offset = {}
    for stamp, offset in entries:
        by_offset[offset] = min(stamp, by_offset.get(offset, stamp))
    result = sorted((stamp, offset) for offset, stamp in by_offset.items())
    if any(a[1] >= b[1] for a, b in zip(result, result[1:])):
        raise UnsupportedFragmented('Non-monotonic fragment index')
    return result


class IndexedFragments:
    def __init__(self, store, metadata):
        self.store, self.metadata = store, metadata
        self.size = int(metadata.get('byte_size', 0))
        if self.size < 32: raise UnsupportedFragmented('Missing size')
        prefix = self.read(0, min(65536, self.size))
        end = 0
        while end + 8 <= len(prefix):
            size, kind = struct.unpack_from('>I4s', prefix, end)
            if kind not in (b'ftyp', b'moov', b'free'): break
            if size < 8 or end + size > len(prefix): raise UnsupportedFragmented('Large header')
            end += size
        self.header = prefix[:end]
        self.tracks = track_info(self.header)
        if not self.tracks: raise UnsupportedFragmented('No tracks')
        footer = self.read(self.size-16, self.size)
        if footer[4:8] != b'mfro': raise UnsupportedFragmented('No fragment footer')
        mfra_size = int.from_bytes(footer[-4:], 'big')
        if not 16 <= mfra_size <= min(LIMIT, self.size): raise UnsupportedFragmented('Invalid index size')
        self.media_end = self.size-mfra_size
        self.index = fragment_index(self.read(self.media_end, self.size), self.tracks, self.size)
        self.times = [x[0] for x in self.index]
        self.offsets = [x[1] for x in self.index]
        if self.offsets[-1] >= self.media_end: raise UnsupportedFragmented('Invalid final fragment')

    def read(self, start, stop):
        if not 0 <= start < stop <= self.size or stop-start > LIMIT:
            raise UnsupportedFragmented('Media window exceeds bound')
        with video_response(self.store, self.metadata, f'bytes={start}-{stop-1}') as response:
            if response.status_code != 206:
                raise UnsupportedFragmented('Range required')
            chunks=[]; length=0
            for chunk in response.iter_bytes(65536):
                length += len(chunk)
                if length > stop-start: raise UnsupportedFragmented('Oversized range')
                chunks.append(chunk)
        if length != stop-start: raise UnsupportedFragmented('Incomplete range')
        return b''.join(chunks)

    def window(self, start, duration):
        first = max(0, bisect.bisect_right(self.times, start)-2)
        last = min(len(self.index), bisect.bisect_right(self.times, start+duration)+1)
        begin = self.offsets[first]
        end = self.offsets[last] if last < len(self.index) else self.media_end
        return self.header + rebase(self.read(begin, end), len(self.header)-begin)

    def probe(self):
        data = self.window(self.times[-1], 1)
        result = subprocess.run(['ffprobe', '-v', 'error', '-show_entries',
            'packet=pts_time,duration_time', '-of', 'json', '-i', 'pipe:0'],
            input=data, capture_output=True, timeout=20, check=True)
        packets = json.loads(result.stdout).get('packets', [])
        duration = max((float(p['pts_time']) + float(p.get('duration_time', 0)) for p in packets), default=0)
        if not math.isfinite(duration) or duration <= self.times[-1]:
            raise UnsupportedFragmented('Final duration unavailable')
        return {'format': {'duration': duration}, 'streams': [
            {'codec_type': 'audio' if handler == b'soun' else 'video'} for _, handler in self.tracks.values()]}

    def pcm(self, start, duration):
        return subprocess.run(['ffmpeg', '-v', 'error', '-threads', '1', '-copyts', '-i', 'pipe:0',
            '-vn', '-af', f'atrim=start={start}:end={start+duration},asetpts=PTS-STARTPTS',
            '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
            input=self.window(start, duration), capture_output=True, timeout=120, check=True).stdout

    def raw_frames(self, start, duration):
        return subprocess.run(['ffmpeg', '-v', 'error', '-threads', '1', '-copyts', '-i', 'pipe:0',
            '-an', '-vf', f'trim=start={start}:end={start+duration},setpts=PTS-STARTPTS,fps=2,scale=320:180',
            '-pix_fmt', 'bgr24', '-f', 'rawvideo', 'pipe:1'], input=self.window(start, duration),
            capture_output=True, timeout=120, check=True).stdout

    def frame(self, at):
        return subprocess.run(['ffmpeg', '-v', 'error', '-threads', '1', '-copyts', '-i', 'pipe:0',
            '-an', '-vf', f'trim=start={at},setpts=PTS-STARTPTS,scale=1280:-2',
            '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
            input=self.window(at, 1), capture_output=True, timeout=90, check=True).stdout

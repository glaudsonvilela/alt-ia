import array
import struct
import subprocess
import unittest
from contextlib import contextmanager
from unittest.mock import patch

from knowledge_fragmented import IndexedFragments, UnsupportedFragmented, boxes, rebase


class FragmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Synthetic media stays in RAM, including the fixture itself.
        cls.media = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
            'color=c=blue:s=32x32:r=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000',
            '-t', '6', '-c:v', 'mpeg4', '-g', '4', '-c:a', 'aac', '-b:a', '32k',
            '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1'],
            capture_output=True, check=True, timeout=20).stdout

    def reader(self):
        media = self.media
        class Response:
            status_code = 206
            def __init__(self, data): self.data = data
            def iter_bytes(self, _=65536): yield self.data
        @contextmanager
        def response(store, metadata, selected):
            start, end = map(int, selected[6:].split('-'))
            yield Response(media[start:end+1])
        mocked = patch('knowledge_fragmented.video_response', side_effect=response)
        mocked.start(); self.addCleanup(mocked.stop)
        return IndexedFragments(None, {'byte_size':len(media)})

    def test_random_audio_matches_the_same_interval_of_the_full_stream(self):
        reader = self.reader()
        self.assertGreater(len(reader.index), 3)
        info = reader.probe()
        self.assertGreaterEqual(info['format']['duration'], 6)
        for start, duration in [(0, 1), (2.25, 1.5), (5.5, .5)]:
            expected = subprocess.run(['ffmpeg', '-v', 'error', '-copyts', '-i', 'pipe:0', '-vn',
                '-af', f'atrim=start={start}:end={start+duration},asetpts=PTS-STARTPTS',
                '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'],
                input=self.media, capture_output=True, check=True, timeout=20).stdout
            actual = reader.pcm(start, duration)
            self.assertEqual(len(actual), int(duration*32000))
            # AAC float decoder state can change final integer rounding by a
            # few LSBs when starting at an earlier fragment instead of byte 0.
            differences = [abs(a-b) for a, b in zip(array.array('h', actual), array.array('h', expected))]
            self.assertEqual(len(actual), len(expected))
            self.assertLessEqual(max(differences), 4)
            self.assertLess(sum(differences)/len(differences), 1)

    def test_visual_sampling_remains_available(self):
        reader = self.reader()
        self.assertEqual(len(reader.raw_frames(2, 1)), 2*320*180*3)
        self.assertTrue(reader.frame(2.5).startswith(b'\xff\xd8'))

    def test_truncated_boxes_and_invalid_absolute_offsets_are_rejected(self):
        with self.assertRaises(UnsupportedFragmented): list(boxes(b'\0\0\0\x20moof'))
        tfhd = struct.pack('>I4sIIQ', 24, b'tfhd', 1, 1, 20)
        with self.assertRaises(UnsupportedFragmented): rebase(tfhd, -100)
        reader = self.reader()
        with self.assertRaises(UnsupportedFragmented): reader.read(0, len(self.media)+1)


if __name__ == '__main__': unittest.main()

import unittest
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import Mock, patch

from knowledge_transcribe import read_video


class BatchTest(unittest.TestCase):
    def test_high_bitrate_video_uses_short_reads_without_skipping_audio(self):
        progress = dict(duration=420, has_audio=True, has_video=False,
                        audio_seconds=300, seconds=0, audio_sections=['saved']*5)
        calls = []
        def process(args, **kwargs):
            start = float(args[args.index('-ss')+1])
            duration = float(args[args.index('-t')+1])
            calls.append((start, duration))
            return SimpleNamespace(stdout=b'\x01\x00'*round(duration*16000))
        with patch('knowledge_transcribe.media_bridge', return_value=nullcontext('local')), \
             patch('knowledge_transcribe.subprocess.run', side_effect=process), \
             patch('knowledge_transcribe.transcribe_pcm', return_value='speech') as speech:
            read_video(None, {'byte_size':840000000}, Mock(), '', progress, lambda s,b:None)
        self.assertEqual(calls, [(300,60),(360,60)])
        self.assertEqual(speech.call_count, 2)

    def test_resumed_batch_preserves_all_minutes_and_fractional_tail(self):
        progress = dict(duration=365.25, has_audio=True, has_video=False,
                        audio_seconds=60, seconds=0, audio_sections=['saved'])
        pcm = b''.join(bytes([i, 0])*960000 for i in range(1, 6))
        pcm += b'\x06\x00'*84000
        calls = []
        snapshots = []
        def process(args, **kwargs):
            self.assertEqual(args[0], 'ffmpeg')
            start = float(args[args.index('-ss')+1])
            duration = float(args[args.index('-t')+1])
            calls.append((start, duration))
            begin = round((start-60)*32000)
            return SimpleNamespace(stdout=pcm[begin:begin+round(duration*32000)])
        received = []
        def transcribe(data, _):
            received.append(data)
            return 'speech'
        with patch('knowledge_transcribe.media_bridge', return_value=nullcontext('local')), \
             patch('knowledge_transcribe.subprocess.run', side_effect=process), \
             patch('knowledge_transcribe.transcribe_pcm', side_effect=transcribe):
            read_video(None, {}, Mock(), '', progress, lambda s,b:snapshots.append(s))
        self.assertEqual(calls, [(60,300),(360,5.25)])
        self.assertEqual(b''.join(received), pcm)
        self.assertEqual([s['audio_seconds'] for s in snapshots[:6]], [120,180,240,300,360,365.25])
        self.assertTrue(snapshots[-1]['audio_complete'])

    def test_truncated_audio_cannot_be_marked_complete(self):
        snapshots = []
        progress = dict(duration=60,has_audio=True,has_video=False,audio_seconds=0,seconds=0)
        with patch('knowledge_transcribe.media_bridge', return_value=nullcontext('local')), \
             patch('knowledge_transcribe.subprocess.run', return_value=SimpleNamespace(stdout=b'\x01\x00'*16000)), \
             patch('knowledge_transcribe.transcribe_pcm') as transcribe:
            with self.assertRaises(ValueError):
                read_video(None, {}, Mock(), '', progress, lambda s,b:snapshots.append(s))
        transcribe.assert_not_called()
        self.assertEqual(snapshots, [])

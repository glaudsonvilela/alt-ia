import tempfile
import os
import unittest
from pathlib import Path
from unittest.mock import patch
import httpx
from knowledge_store import KnowledgeStore
from knowledge_video import api_download_url, signed_destination, range_header, video_response
from basecamp_import import import_video

class VideoTest(unittest.TestCase):
    def setUp(self):
        from knowledge_video import _destinations
        _destinations.clear()

    def test_token_rotation_does_not_wait_for_checkpoint_writer(self):
        import fcntl
        import json
        import threading
        import time
        from knowledge_store import encrypt
        from knowledge_video import access_token
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); key=root/'key'; key.write_bytes(os.urandom(32))
            store=KnowledgeStore(root/'knowledge.enc',key)
            (root/'basecamp-token.enc').write_bytes(encrypt(store.key,json.dumps(
                {'access_token':'expired','expires_at':time.time()-1}).encode()))
            with (root/'sync.lock').open('a') as writer:
                fcntl.flock(writer,fcntl.LOCK_EX)
                released=threading.Event()
                release=threading.Timer(1,lambda:(released.set(),fcntl.flock(writer,fcntl.LOCK_UN)))
                release.start()
                try:
                    with patch('basecamp_import.token_for',return_value='renewed') as rotate:
                        self.assertEqual(access_token(store),'renewed')
                        rotate.assert_called_once()
                        self.assertFalse(released.is_set())
                finally: release.join()

    def test_private_metadata_is_encrypted_revocable_and_never_downloads(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp); key=root/'key'; key.write_bytes(os.urandom(32))
            store=KnowledgeStore(root/'knowledge.enc',key)
            record=dict(key='7:upload:1',account_id='7',project_id='42',project_name='Research',title='DCA.mp4',
                        url='https://3.basecamp.com/7/file',kind='upload',updated_at='today')
            item=dict(filename='DCA.mp4',content_type='video/mp4',byte_size=900000000,
                      download_url='https://storage.3.basecamp.com/7/video')
            self.assertTrue(import_video(item,record,store))
            store.save()
            card=store.documents_for([record['key']])[0]
            self.assertEqual(card['kind'],'video'); self.assertNotIn('download_url',card)
            self.assertNotIn(item['download_url'].encode(),store.path.read_bytes())
            self.assertEqual(store.get_video(card['id'])['byte_size'],900000000)
            self.assertEqual(store.document_context(card['id'])['source_id'],record['key'])
            self.assertEqual(sorted(p.name for p in root.iterdir()),['key','knowledge.enc'])
            store.prune_project('7','42',set()); store.save()
            self.assertIsNone(store.get_video(card['id']))

    def test_urls_and_ranges(self):
        self.assertEqual(api_download_url('https://storage.3.basecamp.com/7/download/video.mp4'),'https://3.basecampapi.com/7/download/video.mp4')
        for value in ['http://3.basecampapi.com/x','https://evil.test/x','https://3.basecampapi.com@evil.test/x','https://127.0.0.1/x']:
            with self.assertRaises(ValueError):api_download_url(value)
        for value in ['https://evil.test/x','http://storage.3.basecamp.com/x','https://bucket.amazonaws.com.evil.test/x']:
            with self.assertRaises(ValueError):signed_destination(value)
        for value in ['bytes=0-65535','bytes=90-','bytes=-100']:
            self.assertEqual(range_header(value),value)
        for value in ['bytes=2-1','bytes=0-10,20-30','bytes=-0','other=1-2']:
            with self.assertRaises(ValueError):range_header(value)

    def test_streaming_preserves_range_and_strips_authorization_on_signed_hop(self):
        requests=[]
        def transport(request):
            requests.append(request)
            if len(requests)==1:
                return httpx.Response(302,headers={'location':'https://bucket.s3.amazonaws.com/video?signature=opaque'})
            return httpx.Response(206,headers={'content-type':'video/mp4','content-length':'4','content-range':'bytes 10-13/100'},content=b'data')
        client=httpx.Client(transport=httpx.MockTransport(transport))
        with patch('knowledge_video.media_client',return_value=client),patch('knowledge_video.access_token',return_value='private-token'):
            with video_response(None,{'download_url':'https://storage.3.basecamp.com/7/file'},'bytes=10-13') as response:
                self.assertEqual(response.status_code,206)
                self.assertEqual(response.headers['content-range'],'bytes 10-13/100')
                self.assertEqual(response.content,b'data')
        self.assertEqual(requests[0].headers['authorization'],'Bearer private-token')
        self.assertNotIn('authorization',requests[1].headers)
        self.assertEqual(requests[1].headers['range'],'bytes=10-13')

    def test_seeking_reuses_signed_destination_and_refreshes_expired_url(self):
        requests=[]
        def transport(request):
            requests.append(request)
            if request.url.host=='3.basecampapi.com':
                return httpx.Response(302,headers={'location':'https://bucket.s3.amazonaws.com/video?signature=opaque'})
            if len(requests)==4:
                return httpx.Response(403)
            return httpx.Response(206,headers={'content-type':'video/mp4'},content=b'data')
        with httpx.Client(transport=httpx.MockTransport(transport)) as client:
            with patch('knowledge_video.media_client',return_value=client),patch('knowledge_video.access_token',return_value='private-token'):
                for requested in ['bytes=0-3','bytes=10-13','bytes=20-23']:
                    with video_response(None,{'download_url':'https://storage.3.basecamp.com/7/file'},requested) as response:
                        self.assertEqual(response.status_code,206)
        self.assertEqual([r.url.host for r in requests].count('3.basecampapi.com'),2)
        self.assertEqual(len(requests),6)
        for request in requests:
            if request.url.host != '3.basecampapi.com':
                self.assertNotIn('authorization',request.headers)

    def test_concurrent_refresh_rotates_only_once_and_ignores_sync_lock(self):
        import fcntl,json,time
        from concurrent.futures import ThreadPoolExecutor
        from types import SimpleNamespace
        from knowledge_store import encrypt
        from basecamp_import import token_for
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);key=os.urandom(32);path=root/'basecamp-token.enc'
            path.write_bytes(encrypt(key,json.dumps({'access_token':'old','refresh_token':'refresh','expires_at':0.1}).encode()))
            discovery=SimpleNamespace(kind='selected',selected_config=lambda:SimpleNamespace(token_endpoint='https://example.test/token'))
            def rotate(*args,**kwargs):
                time.sleep(.05)
                return SimpleNamespace(access_token='new',refresh_token='fresh',expires_at=time.time()+3600,resource=None)
            with (root/'sync.lock').open('a') as writer:
                fcntl.flock(writer,fcntl.LOCK_EX)
                with patch('basecamp_import.discover_from_resource',return_value=discovery),patch('basecamp_import.refresh_token',side_effect=rotate) as refresh:
                    with ThreadPoolExecutor(2) as pool:
                        futures=[pool.submit(token_for,path,key) for _ in range(2)]
                        self.assertEqual([f.result(timeout=2) for f in futures],['new','new'])
                    self.assertEqual(refresh.call_count,1)

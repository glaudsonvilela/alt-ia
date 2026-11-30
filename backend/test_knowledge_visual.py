import io
import json
import unittest
from unittest.mock import Mock, patch
from PIL import Image
from knowledge_extract import VisualReader


class VisualTest(unittest.TestCase):
    def test_truncated_dense_frame_is_split_without_accepting_partial_output(self):
        image=io.BytesIO();Image.new('RGB',(1280,720),'white').save(image,format='PNG')
        def response(content,finish='stop'):
            return io.BytesIO(json.dumps({'choices':[{'message':{'content':content},'finish_reason':finish}]}).encode())
        replies=[response('incomplete','length')]+[response(json.dumps({'sections':[{'label':str(i),'content':'verified'}]})) for i in range(4)]
        cache={}
        with patch('knowledge_extract.urllib.request.urlopen',side_effect=replies) as provider:
            result=VisualReader('fixture',cache.get,lambda k,v:cache.__setitem__(k,v)).read(image.getvalue())
        self.assertEqual(provider.call_count,5)
        self.assertEqual(result.count('verified'),4)
        self.assertNotIn('incomplete',result)
        self.assertEqual(len(cache),6)

    def test_empty_provider_content_is_not_cached_as_success(self):
        image = io.BytesIO()
        Image.new('RGB', (20,20), 'white').save(image, format='PNG')
        response = io.BytesIO(json.dumps({'choices':[{'message':{'content':None},
                                                     'finish_reason':'stop'}]}).encode())
        cache = Mock()
        with patch('knowledge_extract.urllib.request.urlopen', return_value=response):
            with self.assertRaises(ValueError):
                VisualReader('fixture', save_cache=cache).read(image.getvalue())
        cache.assert_not_called()

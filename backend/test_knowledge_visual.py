import io
import json
import unittest
from unittest.mock import Mock, patch
from PIL import Image
from knowledge_extract import VisualReader


class VisualTest(unittest.TestCase):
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

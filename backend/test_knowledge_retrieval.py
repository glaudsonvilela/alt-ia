import io
import json
import unittest
from unittest.mock import MagicMock, patch
from knowledge_retrieval import shortlist


class RetrievalTests(unittest.TestCase):
    def setUp(self):
        self.store = MagicMock()
        self.store.db.execute.return_value.fetchall.return_value = [('a','current'),('b','b1'),('old','new')]
        self.store.search.return_value = [{'key':'b'}, {'key':'a'}]
        self.messages = [{'role':'user','content':'Como proteger a carteira?'}]

    def run_search(self, response):
        with patch('pathlib.Path.read_text', return_value='{"enabled":true}'), patch('urllib.request.urlopen', return_value=io.BytesIO(json.dumps(response).encode())):
            return shortlist(self.store, self.messages, [])

    def test_fuses_semantic_and_lexical_and_filters_stale_sources(self):
        result = self.run_search({'ready':True,'hits':[{'key':'a','digest':'current'}, {'key':'old','digest':'old'}]})
        self.assertEqual(result['keys'],['a','b'])
        self.assertEqual(result['method'],'qdrant+bm25')

    def test_incomplete_index_falls_back_to_original_catalog(self):
        self.assertIsNone(self.run_search({'ready':False,'hits':[]}))

    def test_timeout_falls_back(self):
        with patch('pathlib.Path.read_text', return_value='{"enabled":true}'), patch('urllib.request.urlopen', side_effect=TimeoutError):
            self.assertIsNone(shortlist(self.store,self.messages,[]))

    def test_disabled_does_not_call_service(self):
        with patch('pathlib.Path.read_text', return_value='{"enabled":false}'), patch('urllib.request.urlopen') as request:
            self.assertIsNone(shortlist(self.store,self.messages,[]))
            request.assert_not_called()


if __name__ == '__main__':
    unittest.main()

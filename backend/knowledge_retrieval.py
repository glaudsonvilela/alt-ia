"""Bounded semantic retrieval with lexical fusion and authoritative validation."""
import json
import time
import urllib.request
from pathlib import Path

CONFIG = Path(__file__).with_name('knowledge_retrieval_config.json')


def shortlist(store, messages, previous_keys):
    """Return None to preserve the original search if the index is unavailable.

    Scores fuse source ranks, not raw cosine and BM25 values. Text always comes
    from the current encrypted database, never a stale vector payload.
    """
    try:
        config = json.loads(CONFIG.read_text())
        if not config.get('enabled'):
            return None
        questions = [m['content'][:900] for m in messages[-10:] if m.get('role') == 'user'][-2:]
        query = '\n'.join(questions)
        started = time.monotonic()
        request = urllib.request.Request('http://alt-ia-retrieval:8820/search',
            json.dumps({'query':query}).encode(), {'Content-Type':'application/json'}, method='POST')
        with urllib.request.urlopen(request, timeout=1.5) as response:
            result = json.load(response)
        if not result.get('ready') or not result.get('hits'):
            return None
        with store.lock:
            digests = dict(store.db.execute('SELECT source_key,digest FROM sources').fetchall())
        semantic = [hit['key'] for hit in result['hits']
                    if digests.get(hit.get('key')) == hit.get('digest')]
        if not semantic:
            return None
        ranks = {}
        batches = [semantic] + [[hit['key'] for hit in store.search(q, limit=24)] for q in reversed(questions)]
        for batch in batches:
            for rank, key in enumerate(dict.fromkeys(batch)):
                ranks[key] = ranks.get(key, 0) + 1 / (60 + rank + 1)
        keys = list(dict.fromkeys([*previous_keys, *sorted(ranks, key=ranks.get, reverse=True)]))[:48]
        # Include attachment/parent connections so a matched PDF can still open
        # the video or surrounding discussion associated with the same source.
        parents = {key.rsplit(':attachment:',1)[0] for key in keys if ':attachment:' in key}
        keys = list(dict.fromkeys([*keys, *parents]))
        return {'keys':keys, 'elapsed_ms':round((time.monotonic()-started)*1000), 'method':'qdrant+bm25'}
    except (OSError, ValueError, KeyError, TypeError):
        return None

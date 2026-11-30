"""Private Qdrant index. Documents remain in the encrypted authoritative store.

Qdrant uses tmpfs; only encrypted embedding checkpoints persist across restarts.
No document text or user queries are written to logs or Qdrant payloads.
"""
import hashlib
import json
import os
import sqlite3
import threading
import time
import uuid
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
from fastembed import TextEmbedding
from qdrant_client import QdrantClient, models
from knowledge_store import KnowledgeStore, encrypt, decrypt, private_write

MODEL = 'minishlab/potion-multilingual-128M'
COLLECTION = 'alt_ia_passages_v1'


class Index:
    def __init__(self):
        self.store = KnowledgeStore(os.environ['ALT_IA_KNOWLEDGE_DB'], os.environ['ALT_IA_KNOWLEDGE_KEY_FILE'])
        self.cache_path = Path('/cache/embeddings.sqlite.enc')
        self.cache = sqlite3.connect(':memory:', check_same_thread=False)
        if self.cache_path.exists():
            self.cache.deserialize(decrypt(self.store.key, self.cache_path.read_bytes()))
        self.cache.execute('CREATE TABLE IF NOT EXISTS embeddings (digest TEXT PRIMARY KEY, vector BLOB NOT NULL)')
        self.client = QdrantClient(url='http://alt-ia-qdrant:6333', timeout=4)
        self.model = None
        self.model_lock = threading.Lock()
        self.status = {'ready': False, 'indexed': 0, 'total': 0, 'model': MODEL}
        self.signature = None
        self.indexed_fingerprints = {}

    def sync(self):
        self.store._reload()
        signature = self.store.signature
        if signature == self.signature and self.client.collection_exists(COLLECTION):
            return
        self.status.update(ready=False, error=None)
        with self.store.lock:
            rows = self.store.db.execute('SELECT c.source_key,c.ordinal,c.title,c.body,s.digest FROM chunks c JOIN sources s ON s.source_key=c.source_key ORDER BY c.source_key,c.ordinal').fetchall()
        self.status.update(total=len(rows), indexed=0)
        if not self.client.collection_exists(COLLECTION):
            self.indexed_fingerprints.clear()
            self.client.create_collection(COLLECTION, vectors_config=models.VectorParams(size=256, distance=models.Distance.COSINE))
        current_ids = set()
        for offset in range(0, len(rows), 32):
            original_batch = rows[offset:offset+32]
            batch, fingerprints = [], {}
            for row in original_batch:
                key, ordinal, title, body, digest = row
                point_id = str(uuid.uuid5(uuid.NAMESPACE_URL, key+':'+str(ordinal)))
                current_ids.add(point_id)
                fingerprint = digest + hashlib.sha256((title+'\n'+body).encode()).hexdigest()
                if self.indexed_fingerprints.get(point_id) != fingerprint:
                    batch.append(row)
                    fingerprints[point_id] = fingerprint
            self.status['indexed'] = offset + len(original_batch)
            if not batch:
                continue
            texts = [title[:300] + '\n' + body for _, _, title, body, _ in batch]
            hashes = [hashlib.sha256((MODEL+'\n'+text).encode()).hexdigest() for text in texts]
            vectors = []
            for digest in hashes:
                hit = self.cache.execute('SELECT vector FROM embeddings WHERE digest=?', (digest,)).fetchone()
                vectors.append(np.frombuffer(hit[0], dtype=np.float32).tolist() if hit else None)
            missing = [n for n, vector in enumerate(vectors) if vector is None]
            if missing:
                with self.model_lock:
                    new = list(self.model.embed([texts[n] for n in missing], batch_size=32))
                for n, vector in zip(missing, new):
                    vectors[n] = vector.tolist()
                    self.cache.execute('INSERT OR REPLACE INTO embeddings VALUES (?,?)', (hashes[n], np.asarray(vector, dtype=np.float32).tobytes()))
            points = []
            for row, vector in zip(batch, vectors):
                key, ordinal, _, _, digest = row
                point_id = str(uuid.uuid5(uuid.NAMESPACE_URL, key+':'+str(ordinal)))
                current_ids.add(point_id)
                points.append(models.PointStruct(id=point_id, vector=vector, payload={'key': key, 'digest': digest}))
            self.client.upsert(COLLECTION, points=points, wait=True)
            self.indexed_fingerprints.update(fingerprints)
            if offset % 1024 == 0:
                self.checkpoint()
                print(json.dumps({'event': 'vector_index', 'indexed': self.status['indexed'], 'total': len(rows)}), flush=True)
        # Remove deleted records and obsolete ordinals; stale text never survives a sync.
        cursor = None
        while True:
            records, cursor = self.client.scroll(COLLECTION, limit=256, offset=cursor, with_payload=False, with_vectors=False)
            obsolete = [point.id for point in records if str(point.id) not in current_ids]
            if obsolete:
                self.client.delete(COLLECTION, models.PointIdsList(points=obsolete), wait=True)
                for point_id in obsolete:
                    self.indexed_fingerprints.pop(str(point_id),None)
            if cursor is None:
                break
        self.checkpoint()
        self.signature = signature
        self.status.update(ready=True, updated_at=int(time.time()))
        print(json.dumps({'event': 'vector_ready', 'indexed': len(rows)}), flush=True)

    def checkpoint(self):
        self.cache.commit()
        private_write(self.cache_path, encrypt(self.store.key, self.cache.serialize()))

    @lru_cache(maxsize=128)
    def embed_query(self, query):
        with self.model_lock:
            return next(self.model.query_embed(query)).tolist()

    def search(self, query):
        if not self.status['ready']:
            return {'ready': False, 'hits': []}
        vector = self.embed_query(query)
        hits = self.client.query_points(COLLECTION, query=vector, limit=128, with_payload=True).points
        seen, output = set(), []
        for hit in hits:
            key = hit.payload['key']
            if key not in seen:
                seen.add(key)
                output.append({'key': key, 'digest': hit.payload['digest'], 'score': hit.score})
                if len(output) >= 40:
                    break
        return {'ready': True, 'hits': output}

    def run(self):
        while self.model is None:
            try:
                self.model = TextEmbedding(MODEL, cache_dir='/models')
            except Exception as exc:
                self.status['error'] = type(exc).__name__
                print(json.dumps({'event':'vector_model_error', 'type':type(exc).__name__}), flush=True)
                time.sleep(30)
        while True:
            try:
                self.sync()
            except Exception as exc:
                self.status.update(ready=False, error=type(exc).__name__)
                print(json.dumps({'event':'vector_sync_error', 'type':type(exc).__name__}), flush=True)
            time.sleep(60)


def main():
    index = Index()
    gate = threading.BoundedSemaphore(4)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, status, value):
            body = json.dumps(value).encode()
            self.send_response(status)
            self.send_header('Content-Type','application/json')
            self.send_header('Content-Length',str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_GET(self):
            self.reply(200 if self.path == '/health' else 404, index.status if self.path == '/health' else {})

        def do_POST(self):
            if self.path != '/search':
                return self.reply(404,{})
            if not gate.acquire(blocking=False):
                return self.reply(503,{'ready':False})
            try:
                size = int(self.headers.get('Content-Length',0))
                if not 0 < size <= 16000:
                    return self.reply(400,{})
                query = json.loads(self.rfile.read(size)).get('query')
                if not isinstance(query,str) or not query.strip() or len(query)>4000:
                    return self.reply(400,{})
                self.reply(200, index.search(query))
            except Exception:
                self.reply(503,{'ready':False})
            finally:
                gate.release()
    threading.Thread(target=index.run, daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0',8820),Handler).serve_forever()


if __name__ == '__main__':
    main()

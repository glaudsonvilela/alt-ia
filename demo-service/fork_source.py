"""Pinned, read-only RPC cache included in each encrypted fork checkpoint."""
import json
import gzip
import http.client
import queue
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit


class RpcRateLimited(ValueError):
    pass


class RpcPool:
    """Reuse TLS connections: a cold Aave read needs many individual slots."""
    def __init__(self, url):
        self.url = urlsplit(url)
        self.connections = queue.LifoQueue(maxsize=8)
        self.capacity = threading.BoundedSemaphore(8)

    def _request(self, payload):
        for attempt in range(3):
            try: return self._request_once(payload)
            except RpcRateLimited:
                if attempt==2: raise
                time.sleep(.3 * (2**attempt))

    def _request_once(self, payload):
        with self.capacity:
            try: connection = self.connections.get_nowait()
            except queue.Empty:
                factory = http.client.HTTPSConnection if self.url.scheme == 'https' else http.client.HTTPConnection
                connection = factory(self.url.hostname, self.url.port, timeout=30)
            try:
                path = (self.url.path or '/') + ('?' + self.url.query if self.url.query else '')
                connection.request('POST', path, json.dumps(payload),
                                   {'Content-Type':'application/json','Accept-Encoding':'gzip'})
                response = connection.getresponse()
                body = response.read(16_000_001)
                if response.status == 429:
                    raise RpcRateLimited('A leitura pública atingiu o limite temporário.')
                if response.status != 200 or len(body) > 16_000_000:
                    raise ValueError('Leitura pública indisponível.')
                if response.getheader('Content-Encoding') == 'gzip': body = gzip.decompress(body)
                result = json.loads(body)
                self.connections.put_nowait(connection)
                return result
            except Exception:
                connection.close()
                raise

    def request(self, method, params):
        result=self._request({'jsonrpc':'2.0','id':1,'method':method,'params':params})
        if 'error' in result: raise ValueError('Leitura pública indisponível.')
        return result['result']

    def batch(self, requests):
        result=self._request([{'jsonrpc':'2.0','id':i,'method':method,'params':params}
                              for i,(method,params) in enumerate(requests)])
        if not isinstance(result,list): raise ValueError('Lote de leituras indisponível.')
        return {int(item['id']):item['result'] for item in result if 'result' in item and item['result'] is not None}


class ForkSource:
    BLOCK_ARGUMENT = {'eth_getBalance': 1, 'eth_getCode': 1,
                      'eth_getTransactionCount': 1, 'eth_getStorageAt': 2,
                      'eth_call': 1, 'eth_getBlockByNumber': 0}
    ALLOWED = set(BLOCK_ARGUMENT) | {'eth_chainId', 'net_version',
                                    'eth_getBlockByHash', 'eth_blockNumber'}

    def __init__(self, block, fetch, cached=None, batch=None):
        self.block = block
        self.fetch = fetch
        self.batch = batch
        self.cache = {self.cache_key(*json.loads(key)):value for key,value in (cached or {}).items()}
        self.lock = threading.RLock()
        self.key_locks = {}
        self.server = None
        self.hits = self.misses = self.errors = 0

    @staticmethod
    def cache_key(method, params):
        params=list(params)
        if method in ('eth_getStorageAt','eth_getCode','eth_getBalance','eth_getTransactionCount'):
            params[0]=params[0].lower()
        if method=='eth_getStorageAt': params[1]=hex(int(params[1],16))
        return json.dumps([method,params],sort_keys=True,separators=(',',':'))

    def prefetch_calls(self, calls):
        """Batch immutable state touched by known read-only Aave dashboard calls.

        Access lists are hints from the public snapshot, never replacement call
        results: Anvil still executes every read using this wallet's local state.
        A missing hint or failed batch falls back to normal on-demand reads.
        """
        if not self.batch: return
        block=hex(self.block)
        def access(call):
            try: return self.fetch('eth_createAccessList',[call,block]).get('accessList',[])
            except (OSError,ValueError,KeyError,TypeError): return []
        requests={}
        with ThreadPoolExecutor(max_workers=2) as pool:
            for accesses in pool.map(access,calls[:6]):
                for item in accesses[:1200]:
                    address=str(item.get('address','')).lower()
                    if not re.fullmatch(r'0x[0-9a-f]{40}',address): continue
                    batch=[(method,[address,block]) for method in ('eth_getCode','eth_getBalance','eth_getTransactionCount')]
                    batch += [('eth_getStorageAt',[address,hex(int(slot,16)),block]) for slot in item.get('storageKeys',[])[:5000]
                              if isinstance(slot,str) and re.fullmatch(r'0x[0-9a-fA-F]{64}',slot)]
                    for method,params in batch:
                        key=self.cache_key(method,params)
                        with self.lock: exists=key in self.cache
                        if not exists: requests[key]=(method,params)
                        if len(requests)>=10000: break
                    if len(requests)>=10000: break
        pending=list(requests.items())[:10000]
        def fill(group):
            try: values=self.batch([request for _,request in group])
            except (OSError,ValueError,KeyError,TypeError): return
            with self.lock:
                for index,value in values.items():
                    if 0<=index<len(group) and value is not None:
                        self.cache.setdefault(group[index][0],value)
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(fill,[pending[i:i+8] for i in range(0,len(pending),8)]))

    def request(self, method, params):
        if method not in self.ALLOWED:
            raise ValueError('RPC de origem aceita somente leituras do fork.')
        if method == 'eth_blockNumber':
            return hex(self.block)
        params = list(params)
        index = self.BLOCK_ARGUMENT.get(method)
        if index is not None:
            if len(params) == index:
                params.append(hex(self.block))
            elif params[index] in ('latest', 'pending', 'safe', 'finalized'):
                params[index] = hex(self.block)
        key = self.cache_key(method,params)
        with self.lock:
            if key in self.cache:
                self.hits += 1
                return self.cache[key]
            if len(self.key_locks) >= 100000:
                raise ValueError('Limite do snapshot atingido.')
            pending = self.key_locks.setdefault(key, threading.Lock())
        with pending:
            with self.lock:
                if key in self.cache:
                    return self.cache[key]
            self.misses += 1
            try:
                result = None
                if self.batch and method == 'eth_getStorageAt' and isinstance(params[1],str):
                    # Aave reserve/interest structures occupy adjacent storage slots.
                    # Fetch a small group in one round trip and retain exact block keys.
                    slot=int(params[1],16);base=slot//8*8;width=len(params[1])-2
                    group=[(method,[params[0],'0x'+format(n,'0'+str(width)+'x'),params[2]]) for n in range(base,base+8)]
                    try:
                        values=self.batch(group)
                        with self.lock:
                            for i,value in values.items():
                                if 0<=i<len(group):
                                    self.cache[self.cache_key(*group[i])]=value
                        result=values.get(slot-base)
                    except Exception: pass  # An endpoint may support single reads only.
                if result is None: result = self.fetch(method, params)
            except Exception:
                self.errors += 1
                raise
            # Null/not-yet-available results and failures must never poison a snapshot.
            if result is not None:
                with self.lock:
                    self.cache[key] = result
            return result

    def snapshot(self):
        with self.lock:
            return dict(self.cache)

    def start(self):
        source = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                raw=json.dumps({'cached':len(source.cache),'hits':source.hits,
                                'misses':source.misses,'errors':source.errors}).encode()
                self.send_response(200);self.send_header('Content-Length',str(len(raw)));self.end_headers()
                self.wfile.write(raw)

            def do_POST(self):
                try:
                    length = int(self.headers.get('Content-Length', '0'))
                    if not 2 <= length <= 100000:
                        raise ValueError('Invalid request')
                    body = json.loads(self.rfile.read(length))
                    batch = isinstance(body, list)
                    requests = body if batch else [body]
                    if len(requests) > 100:
                        raise ValueError('Invalid batch')
                    results = []
                    for request in requests:
                        item = {'jsonrpc': '2.0', 'id': request.get('id')}
                        try:
                            item['result'] = source.request(request['method'], request.get('params', []))
                        except Exception:
                            item['error'] = {'code': -32000, 'message': 'Leitura do snapshot indisponível.'}
                        results.append(item)
                    raw = json.dumps(results if batch else results[0]).encode()
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/json')
                    self.send_header('Content-Length', str(len(raw)))
                    self.end_headers()
                    self.wfile.write(raw)
                except (OSError, ValueError, TypeError, KeyError):
                    self.close_connection = True

        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        return 'http://127.0.0.1:' + str(self.server.server_port)

    def close(self):
        if self.server:
            self.server.shutdown()
            self.server.server_close()

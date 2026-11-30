"""Authenticated Basecamp video streaming. No media files or signed URLs are stored."""
import json
import re
import threading
import time
from contextlib import contextmanager
from collections import OrderedDict
from urllib.parse import urlsplit, urlunsplit, urljoin

import httpx
from knowledge_store import decrypt

VIDEO_SLOTS = threading.BoundedSemaphore(8)
REDIRECTS = {301, 302, 303, 307, 308}
_client = None
_client_lock = threading.Lock()
_destinations = OrderedDict()
_destination_lock = threading.Lock()
_resolve_locks = [threading.Lock() for _ in range(32)]


def media_client():
    global _client
    with _client_lock:
        if _client is None or _client.is_closed:
            _client = httpx.Client(timeout=httpx.Timeout(15, read=30), follow_redirects=False,
                limits=httpx.Limits(max_connections=24, max_keepalive_connections=16, keepalive_expiry=30))
        return _client


def cached_destination(key):
    with _destination_lock:
        item = _destinations.get(key)
        if item and item[0] > time.monotonic():
            _destinations.move_to_end(key)
            return item[1]
        _destinations.pop(key, None)
        return None


def remember_destination(key, destination):
    with _destination_lock:
        _destinations[key] = (time.monotonic()+60, destination)
        _destinations.move_to_end(key)
        while len(_destinations)>128:
            _destinations.popitem(last=False)



def api_download_url(value):
    url = urlsplit(value)
    if (url.scheme != "https" or url.hostname not in {"3.basecampapi.com", "storage.3.basecamp.com"}
            or url.port not in (None, 443) or url.username or url.password or not url.path.startswith("/")):
        raise ValueError("Origem de vídeo inválida")
    # Same origin rewrite as the official SDK: only the API receives the token.
    return urlunsplit(("https", "3.basecampapi.com", url.path, url.query, ""))


def signed_destination(value):
    url = urlsplit(value)
    host = url.hostname or ""
    if (url.scheme != "https" or url.port not in (None, 443) or url.username or url.password
            or not any(host == domain or host.endswith("." + domain)
                       for domain in ("basecamp.com", "basecampapi.com", "amazonaws.com", "cloudfront.net"))):
        raise ValueError("Destino de vídeo inválido")
    return value


def range_header(value):
    if not value:
        return None
    if len(value) > 80 or not re.fullmatch(r"bytes=(?:\d+-\d*|-\d+)", value):
        raise ValueError("Intervalo de vídeo inválido")
    first, last = value[6:].split("-")
    if (first and last and int(first) > int(last)) or (not first and int(last) == 0):
        raise ValueError("Intervalo de vídeo inválido")
    return value


def access_token(store):
    path = store.path.parent / "basecamp-token.enc"
    data = json.loads(decrypt(store.key, path.read_bytes()))
    if not data.get("expires_at") or data["expires_at"] > time.time() + 60:
        return data["access_token"]
    # Token rotation has its own cross-process lock, independent of imports.
    from basecamp_import import token_for
    return token_for(path, store.key)


@contextmanager
def video_response(store, metadata, requested_range=None):
    headers = {"User-Agent": "Alt-IA private Basecamp player", "Accept-Encoding": "identity"}
    selected = range_header(requested_range)
    if selected:
        headers["Range"] = selected
    origin = api_download_url(metadata["download_url"])
    response = None
    client = media_client()
    key = (id(store), origin)
    try:
        # Reuse a short-lived signed destination in RAM for range/seek requests.
        # Authentication and source access are still checked by the API each time.
        with _resolve_locks[hash(key)%len(_resolve_locks)]:
            destination = cached_destination(key)
            if destination:
                response = client.send(client.build_request('GET', destination, headers=headers), stream=True)
                if response.status_code in {401,403,404}:
                    response.close()
                    response = None
                    with _destination_lock:
                        _destinations.pop(key, None)
            if response is None:
                response = client.send(client.build_request('GET', origin,
                    headers={**headers, 'Authorization':'Bearer '+access_token(store)}), stream=True)
                target = origin
                for _ in range(4):
                    if response.status_code not in REDIRECTS:
                        break
                    target = signed_destination(urljoin(target, response.headers.get('location','')))
                    response.close()
                    response = client.send(client.build_request('GET', target, headers=headers), stream=True)
                if target != origin and response.status_code in {200,206}:
                    remember_destination(key, target)
        if response.status_code not in {200, 206, 416}:
            raise ValueError('Vídeo temporariamente indisponível no Basecamp')
        if response.status_code != 416:
            mime = response.headers.get('content-type', '').split(';', 1)[0].lower()
            if not (mime.startswith('video/') or mime == metadata.get('mime') == 'application/pdf'
                    or mime in {'application/octet-stream', 'binary/octet-stream'}):
                raise ValueError('O Basecamp não retornou um vídeo')
        yield response
    finally:
        if response is not None:
            response.close()

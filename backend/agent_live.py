"""Authenticated WebSocket relay for screen frames and scoped manual input."""
import base64
import hashlib
import re
import select
import socket
import time
from urllib.parse import urlsplit


def open_live(worker, session_id, token, key):
    if not re.fullmatch(r'[a-f0-9]{48}', session_id or ''):
        raise ValueError('Sessão inválida.')
    try:
        if len(base64.b64decode(key, validate=True)) != 16:
            raise ValueError()
    except (ValueError, TypeError):
        raise ValueError('Conexão inválida.') from None
    target = urlsplit(worker)
    if target.scheme != 'http':
        raise ValueError('Transporte interno inválido.')
    upstream = socket.create_connection((target.hostname, target.port or 80), timeout=5)
    try:
        upstream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        request = (f'GET /sessions/{session_id}/live HTTP/1.1\r\nHost: {target.netloc}\r\n'
                   f'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n'
                   f'Sec-WebSocket-Key: {key}\r\nX-Browser-Token: {token}\r\n\r\n')
        upstream.sendall(request.encode('ascii'))
        # Do not consume the first binary frame along with HTTP headers.
        header = bytearray()
        while not header.endswith(b'\r\n\r\n') and len(header) < 8192:
            byte = upstream.recv(1)
            if not byte:
                raise ValueError('Transmissão indisponível.')
            header.extend(byte)
        expected = base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
        lines = header.decode('ascii').split('\r\n')
        fields = {name.lower(): value.strip() for line in lines[1:] if ':' in line for name, value in [line.split(':', 1)]}
        if not lines[0].startswith('HTTP/1.1 101 ') or fields.get('sec-websocket-accept') != expected:
            raise ValueError('Transmissão indisponível.')
        return upstream, expected
    except Exception:
        upstream.close()
        raise


def relay_live(client, upstream, authorized, lifetime=300):
    """No application queue: the worker bounds unacknowledged frames to 2–6."""
    deadline = time.monotonic() + lifetime
    next_auth = time.monotonic() + 15
    client.settimeout(5)
    if client.family in (socket.AF_INET, socket.AF_INET6):
        client.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    upstream.settimeout(5)
    try:
        while time.monotonic() < deadline:
            if time.monotonic() >= next_auth:
                if not authorized():
                    break
                next_auth = time.monotonic() + 15
            readable, _, _ = select.select([client, upstream], [], [], 1)
            for source in readable:
                data = source.recv(32768)
                if not data:
                    return
                (upstream if source is client else client).sendall(data)
    except (OSError, ValueError):
        pass
    finally:
        upstream.close()

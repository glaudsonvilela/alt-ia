import base64
import hashlib
import socket
import threading
import unittest
from agent_live import open_live, relay_live


class LiveTests(unittest.TestCase):
    def test_validation_before_network(self):
        for sid, key in [('wrong', 'x'), ('a'*48, 'not-base64\r\nX: injected')]:
            with self.assertRaises(ValueError):
                open_live('http://127.0.0.1:1', sid, 'secret', key)

    def test_upgrade_preserves_first_frame_and_relays_ack(self):
        listener = socket.socket()
        listener.bind(('127.0.0.1', 0)); listener.listen(1)
        key = base64.b64encode(b'1234567890123456').decode()
        errors = []
        def serve():
            try:
                with listener.accept()[0] as connection:
                    header = b''
                    while not header.endswith(b'\r\n\r\n'): header += connection.recv(1)
                    self.assertIn(b'X-Browser-Token: secret', header)
                    accept = base64.b64encode(hashlib.sha1((key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest())
                    connection.sendall(b'HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-Accept: '+accept+b'\r\n\r\nFRAME')
                    self.assertEqual(connection.recv(3), b'ACK')
            except Exception as error: errors.append(error)
        worker = threading.Thread(target=serve); worker.start()
        upstream, _ = open_live(f'http://127.0.0.1:{listener.getsockname()[1]}', 'a'*48, 'secret', key)
        client, browser = socket.socketpair()
        relay = threading.Thread(target=relay_live, args=(client, upstream, lambda: True, 2)); relay.start()
        browser.settimeout(2)
        self.assertEqual(browser.recv(5), b'FRAME'); browser.sendall(b'ACK')
        worker.join(3); relay.join(3)
        browser.close(); client.close(); listener.close()
        self.assertFalse(errors)


if __name__ == '__main__': unittest.main()

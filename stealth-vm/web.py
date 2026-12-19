"""Loopback-only SOCKS5 adapter for the VM's web relay."""
import select
import socket
import socketserver
import threading


def exact(sock, length):
    data = bytearray()
    while len(data) < length:
        chunk = sock.recv(length - len(data))
        if not chunk:
            raise EOFError()
        data.extend(chunk)
    return bytes(data)


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        client = self.request
        client.settimeout(15)
        try:
            if exact(client, 1) != b"\x05" or 0 not in exact(client, exact(client, 1)[0]):
                return
            client.sendall(b"\x05\0")
            if exact(client, 4) != b"\x05\x01\0\x03":
                client.sendall(b"\x05\x08" + b"\0\x01" + bytes(6))
                return
            length = exact(client, 1)
            host = exact(client, length[0])
            port = exact(client, 2)
            with socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as relay:
                relay.settimeout(60 if host.lower().endswith(b".onion") else 15)
                relay.connect((socket.VMADDR_CID_HOST, 5043))
                relay.sendall(length + port + host)
                if exact(relay, 1) != b"\x01":
                    return
                client.sendall(b"\x05\0\0\x01" + bytes(6))
                while True:
                    readable, _, _ = select.select([client, relay], [], [], 120)
                    if not readable:
                        return
                    for src in readable:
                        data = src.recv(32768)
                        if not data:
                            return
                        (relay if src is client else client).sendall(data)
        except (OSError, EOFError):
            return


class Server(socketserver.ThreadingTCPServer):
    daemon_threads = True
    request_queue_size = 48
    slots = threading.BoundedSemaphore(48)

    def verify_request(self, request, client_address):
        return self.slots.acquire(blocking=False)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


def start():
    server = Server(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"socks5://127.0.0.1:{server.server_address[1]}"

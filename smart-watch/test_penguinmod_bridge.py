import asyncio
import json
import unittest
from types import SimpleNamespace

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from penguinmod_bridge import NOTIFY, WRITE, handle_socket


class FakeServices:
    def __iter__(self):
        return iter([
            SimpleNamespace(uuid="6e400001-b5a3-f393-e0a9-e50e24dcca9d"),
            SimpleNamespace(uuid="0000180f-0000-1000-8000-00805f9b34fb"),
        ])

    def get_characteristic(self, uuid):
        return uuid


class FakeClient:
    clients = []
    connecting = 0
    max_connecting = 0

    def __init__(self, address, disconnected_callback):
        self.address = address
        self.disconnected_callback = disconnected_callback
        self.is_connected = False
        self.services = FakeServices()
        self.writes = []
        self.clients.append(self)

    async def connect(self):
        FakeClient.connecting += 1
        FakeClient.max_connecting = max(FakeClient.max_connecting, FakeClient.connecting)
        await asyncio.sleep(0.02)
        FakeClient.connecting -= 1
        if self.address == "offline":
            raise RuntimeError("Out of range")
        self.is_connected = True

    async def disconnect(self):
        self.is_connected = False
        self.disconnected_callback(self)

    async def start_notify(self, uuid, callback):
        assert uuid == NOTIFY
        self.callback = callback

    async def read_gatt_char(self, uuid):
        return bytes([72])

    async def write_gatt_char(self, uuid, data, response):
        assert uuid == WRITE and response
        self.writes.append(data)
        self.callback(None, bytes([0xDC, 0, 5, 0x12, 0x0B, 0, len(data), 1]))


class BridgeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        FakeClient.clients = []
        FakeClient.connecting = 0
        FakeClient.max_connecting = 0
        self.server = await serve(
            lambda socket: handle_socket(socket, "test-code", {"Louis": "a", "Andrew": "offline"}, FakeClient),
            "127.0.0.1",
            0,
        )
        self.uri = f"ws://127.0.0.1:{self.server.sockets[0].getsockname()[1]}"

    async def asyncTearDown(self):
        self.server.close()
        await self.server.wait_closed()

    async def test_rejects_bad_code(self):
        async with connect(self.uri) as socket:
            await socket.send(json.dumps({"code": "wrong"}))
            with self.assertRaises(ConnectionClosed):
                await socket.recv()
        self.assertEqual(FakeClient.clients, [])

    async def test_parallel_connect_and_watch_operations(self):
        async with connect(self.uri) as socket:
            await socket.send(json.dumps({"code": "test-code"}))
            ready = json.loads(await socket.recv())
            self.assertEqual(ready, {"event": "ready", "watches": ["Louis", "Andrew"]})
            for request_id, watch in enumerate(("Louis", "Andrew"), 1):
                await socket.send(json.dumps({"id": request_id, "watch": watch, "operation": "connect"}))
            responses = [json.loads(await socket.recv()), json.loads(await socket.recv())]
            by_id = {response["id"]: response for response in responses}
            self.assertTrue(by_id[1]["result"])
            self.assertIn("Out of range", by_id[2]["error"])
            self.assertEqual(FakeClient.max_connecting, 2)

            await socket.send(json.dumps({"id": 3, "watch": "Louis", "operation": "write", "data": [205, 0, 0]}))
            messages = [json.loads(await socket.recv()), json.loads(await socket.recv())]
            self.assertTrue(any(message.get("id") == 3 and message.get("result") for message in messages))
            self.assertTrue(any(message.get("event") == "notification" and message["watch"] == "Louis" for message in messages))
            self.assertEqual(FakeClient.clients[0].writes, [bytes([205, 0, 0])])

            await socket.send(json.dumps({"id": 4, "watch": "Louis", "operation": "read",
                                          "uuid": "00002a19-0000-1000-8000-00805f9b34fb"}))
            self.assertEqual(json.loads(await socket.recv())["result"], [72])
            await socket.send(json.dumps({"id": 5, "watch": "Louis", "operation": "read", "uuid": "unapproved"}))
            self.assertIn("not available", json.loads(await socket.recv())["error"])
        await asyncio.sleep(0)
        self.assertFalse(FakeClient.clients[0].is_connected)


if __name__ == "__main__":
    unittest.main()

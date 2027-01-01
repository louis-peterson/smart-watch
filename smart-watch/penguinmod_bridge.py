import asyncio
import json
import secrets

from bleak import BleakClient
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from watches import WATCHES

HOST = "127.0.0.1"
PORT = 8765
WRITE = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"
NOTIFY = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"
ALLOWED_READS = {
    "00002a19-0000-1000-8000-00805f9b34fb",
    *(f"00002a{number:02x}-0000-1000-8000-00805f9b34fb" for number in range(0x24, 0x2A)),
}


class Bridge:
    def __init__(self, socket, watches, client_factory=BleakClient):
        self.socket = socket
        self.watches = watches
        self.client_factory = client_factory
        self.clients = {}
        self.locks = {name: asyncio.Lock() for name in watches}
        self.tasks = set()

    async def send_event(self, message):
        try:
            await self.socket.send(json.dumps(message))
        except ConnectionClosed:
            pass

    def notify(self, name, data):
        task = asyncio.create_task(self.send_event({"event": "notification", "watch": name, "data": list(data)}))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def disconnected(self, name, client):
        if self.clients.get(name) is client:
            self.clients.pop(name, None)
            task = asyncio.create_task(self.send_event({"event": "disconnected", "watch": name}))
            self.tasks.add(task)
            task.add_done_callback(self.tasks.discard)

    async def operation(self, request):
        name = request.get("watch")
        if not isinstance(name, str) or name not in self.watches:
            raise ValueError("Unknown watch.")
        operation = request.get("operation")
        async with self.locks[name]:
            client = self.clients.get(name)
            if operation == "connect":
                if client and client.is_connected:
                    return True
                client = self.client_factory(
                    self.watches[name],
                    disconnected_callback=lambda disconnected_client: self.disconnected(name, disconnected_client),
                )
                self.clients[name] = client
                try:
                    await client.connect()
                    await client.start_notify(NOTIFY, lambda _sender, data: self.notify(name, data))
                except Exception:
                    self.clients.pop(name, None)
                    if client.is_connected:
                        await client.disconnect()
                    raise
                return True
            if operation == "disconnect":
                if client:
                    self.clients.pop(name, None)
                    await client.disconnect()
                return True
            if not client or not client.is_connected:
                raise RuntimeError(f"{name} is not connected.")
            if operation == "services":
                return [service.uuid.lower() for service in client.services]
            if operation == "characteristic":
                uuid = request.get("uuid")
                if not isinstance(uuid, str) or not client.services.get_characteristic(uuid):
                    raise ValueError("Bluetooth characteristic unavailable.")
                return True
            if operation == "read":
                uuid = request.get("uuid")
                if uuid not in ALLOWED_READS:
                    raise ValueError("That characteristic is not available for reading.")
                return list(await client.read_gatt_char(uuid))
            if operation == "write":
                data = request.get("data")
                if not isinstance(data, list) or not 1 <= len(data) <= 20 or any(
                    not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= 255 for value in data
                ):
                    raise ValueError("Invalid watch packet.")
                await client.write_gatt_char(WRITE, bytes(data), response=True)
                return True
            raise ValueError("Unknown bridge operation.")

    async def handle_request(self, request):
        request_id = request.get("id")
        try:
            result = await self.operation(request)
            response = {"id": request_id, "result": result}
        except Exception as error:
            print(f"Watch bridge error: {error}", flush=True)
            response = {"id": request_id, "error": str(error)}
        await self.send_event(response)

    async def close(self):
        for task in tuple(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        for client in tuple(self.clients.values()):
            if client.is_connected:
                try:
                    await client.disconnect()
                except Exception as error:
                    print(f"Could not disconnect watch: {error}", flush=True)
        self.clients.clear()


async def handle_socket(socket, code, watches, client_factory=BleakClient):
    bridge = Bridge(socket, watches, client_factory)
    operations = set()
    try:
        raw = await asyncio.wait_for(socket.recv(), timeout=10)
        try:
            authentication = json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            await socket.close(code=1008, reason="Invalid authentication")
            return
        supplied = authentication.get("code") if isinstance(authentication, dict) else None
        if not isinstance(supplied, str) or not secrets.compare_digest(supplied.encode("utf-8"), code.encode("utf-8")):
            await socket.close(code=1008, reason="Invalid bridge code")
            return
        await socket.send(json.dumps({"event": "ready", "watches": list(watches)}))
        async for raw in socket:
            try:
                request = json.loads(raw)
            except (json.JSONDecodeError, TypeError):
                await socket.close(code=1008, reason="Invalid request")
                break
            if not isinstance(request, dict) or not isinstance(request.get("id"), int):
                await socket.close(code=1008, reason="Invalid request")
                break
            task = asyncio.create_task(bridge.handle_request(request))
            operations.add(task)
            task.add_done_callback(operations.discard)
    except (ConnectionClosed, asyncio.TimeoutError):
        pass
    finally:
        for task in tuple(operations):
            task.cancel()
        await asyncio.gather(*operations, return_exceptions=True)
        await bridge.close()


async def main():
    code = secrets.token_urlsafe(24)
    watches = {watch["name"]: watch["address"] for watch in WATCHES.values()}
    async with serve(lambda socket: handle_socket(socket, code, watches), HOST, PORT, max_size=8192):
        print("FitPro bridge is running. Keep this window open.", flush=True)
        print(f"Bridge code: {code}", flush=True)
        print("Copy this code into PenguinMod. Do not share it. Press Ctrl+C to stop.", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nFitPro bridge stopped.")

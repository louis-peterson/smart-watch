import asyncio

from bleak import BleakScanner


async def main():
    print("Scanning for nearby Bluetooth devices for 10 seconds...")
    devices = await BleakScanner.discover(timeout=10)

    if not devices:
        print("No Bluetooth devices found. Check that Bluetooth is on and the watch is nearby.")
        return

    for device in devices:
        print(f"Name: {device.name or '(unnamed)'} | Address: {device.address}")


asyncio.run(main())

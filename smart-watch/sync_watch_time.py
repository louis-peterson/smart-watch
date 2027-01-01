import asyncio
from datetime import datetime

from bleak import BleakClient, BleakScanner

WATCH_ADDRESS = "25:20:B3:01:D0:AF"
WRITE_CHARACTERISTIC = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"
NOTIFY_CHARACTERISTIC = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"


def time_command(value):
    if not 2000 <= value.year <= 2063:
        raise ValueError("The watch time protocol supports years 2000 through 2063.")

    packed = (
        ((value.year - 2000) << 26)
        | (value.month << 22)
        | (value.day << 17)
        | (value.hour << 12)
        | (value.minute << 6)
        | value.second
    )
    return bytes.fromhex("cd00091201010004") + packed.to_bytes(4, "big")


async def main():
    print("Looking for your watch...")
    device = await BleakScanner.find_device_by_address(WATCH_ADDRESS, timeout=15)
    if device is None:
        raise RuntimeError("Watch not found. Make sure it is on, nearby, and not connected elsewhere.")

    response_received = asyncio.Event()

    def on_notification(_sender, data):
        if len(data) >= 5 and data[0] == 0xDC and data[3] == 0x12 and data[4] == 0x01:
            response_received.set()

    async with BleakClient(device) as client:
        await client.start_notify(NOTIFY_CHARACTERISTIC, on_notification)
        now = datetime.now().astimezone()
        print(f"Sending computer time: {now:%Y-%m-%d %I:%M:%S %p}")
        await client.write_gatt_char(WRITE_CHARACTERISTIC, time_command(now), response=True)
        try:
            await asyncio.wait_for(response_received.wait(), timeout=5)
        except asyncio.TimeoutError:
            print("No time-setting response received. Check the watch display.")
        else:
            print("The watch responded. Check its display to confirm the time and date.")


if __name__ == "__main__":
    asyncio.run(main())

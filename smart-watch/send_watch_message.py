import argparse
import asyncio

from bleak import BleakClient, BleakScanner

WATCH_ADDRESS = "25:20:B3:01:D0:AF"
WRITE_CHARACTERISTIC = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"
NOTIFY_CHARACTERISTIC = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"
MAX_MESSAGE_BYTES = 180


def message_packet(text):
    encoded = text.encode("utf-8")
    if not text.strip():
        raise ValueError("The message cannot be empty.")
    if len(encoded) > MAX_MESSAGE_BYTES:
        raise ValueError(f"The message must be at most {MAX_MESSAGE_BYTES} UTF-8 bytes.")

    payload = b"\x01\x00\x00" + encoded
    return (
        b"\xcd"
        + (5 + len(payload)).to_bytes(2, "big")
        + b"\x12\x01\x12"
        + len(payload).to_bytes(2, "big")
        + payload
    )


async def send_message(packet):
    print("Looking for your watch...")
    device = await BleakScanner.find_device_by_address(WATCH_ADDRESS, timeout=15)
    if device is None:
        raise RuntimeError("Watch not found. Make sure it is on, nearby, and disconnected from FitPro.")

    response_received = asyncio.Event()

    def on_notification(_, data):
        if len(data) >= 5 and data[0] == 0xDC and data[3] == 0x12 and data[4] == 0x12:
            response_received.set()

    async with BleakClient(device) as client:
        await client.start_notify(NOTIFY_CHARACTERISTIC, on_notification)
        for offset in range(0, len(packet), 20):
            await client.write_gatt_char(WRITE_CHARACTERISTIC, packet[offset:offset + 20], response=True)
            await asyncio.sleep(0.1)
        try:
            await asyncio.wait_for(response_received.wait(), timeout=5)
        except asyncio.TimeoutError:
            print("No message response received. Check the watch's message screen.")
        else:
            print("The watch responded. Check its message screen for the message.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Send a short message to your watch.")
    parser.add_argument("message", nargs="?", help="Message text; prompted if omitted")
    args = parser.parse_args()
    text = args.message if args.message is not None else input("Message for the watch: ")
    try:
        packet = message_packet(text)
    except ValueError as error:
        parser.error(str(error))
    asyncio.run(send_message(packet))

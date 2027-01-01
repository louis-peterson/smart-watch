import argparse
import asyncio
import time
from datetime import datetime
from pathlib import Path

import cv2
from bleak import BleakClient, BleakScanner

from watch_protocol import extract_frames

WATCH_ADDRESS = "25:20:B3:01:D0:AF"
WRITE_CHARACTERISTIC = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"
NOTIFY_CHARACTERISTIC = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"
WINDOW_NAME = "Watch camera - press Q to quit"
PHOTO_DIRECTORY = Path.home().joinpath("Pictures", "Watch Camera")


def camera_event(frame):
    if len(frame) >= 8 and frame[0] == 0xCD and frame[3] == 0x1C:
        return {0x02: "shutter", 0x03: "open", 0x04: "exit"}.get(frame[5])
    return None


class ShutterDebouncer:
    def __init__(self):
        self.last_event = float("-inf")

    def accept(self, now):
        accepted = now - self.last_event >= 1
        self.last_event = now
        return accepted


async def main(camera_index):
    print("Looking for the spare watch...", flush=True)
    device = await BleakScanner.find_device_by_address(WATCH_ADDRESS, timeout=15)
    if device is None:
        raise RuntimeError("Watch not found. Turn it on and disconnect it from the phone.")

    camera = cv2.VideoCapture(camera_index, cv2.CAP_DSHOW)
    if not camera.isOpened():
        camera.release()
        raise RuntimeError(
            f"Could not open camera {camera_index}. Check Windows camera permissions "
            "and close other apps using it."
        )

    queue = asyncio.Queue()
    buffer = bytearray()
    disconnected = asyncio.Event()

    def on_notification(_sender, data):
        buffer.extend(data)
        for frame in extract_frames(buffer):
            queue.put_nowait(frame)

    def on_disconnect(_client):
        disconnected.set()

    try:
        async with BleakClient(device, disconnected_callback=on_disconnect) as client:
            await client.start_notify(NOTIFY_CHARACTERISTIC, on_notification)
            print("Connected. Open Camera on the watch and tap its shutter.", flush=True)
            print(f"Photos will be saved in {PHOTO_DIRECTORY}", flush=True)
            print("Press Q in the camera window to quit.", flush=True)
            shutter = ShutterDebouncer()
            message_until = 0.0

            while not disconnected.is_set():
                ok, image = camera.read()
                if not ok:
                    raise RuntimeError("The camera stopped providing frames.")
                while not queue.empty():
                    frame = queue.get_nowait()
                    if frame[0] == 0xCD:
                        ack = bytes([0xDC, 0, 5, frame[3], 1])
                        ack += len(frame).to_bytes(2, "big") + b"\x01"
                        await client.write_gatt_char(WRITE_CHARACTERISTIC, ack, response=True)
                    event = camera_event(frame)
                    if event == "shutter" and shutter.accept(time.monotonic()):
                        PHOTO_DIRECTORY.mkdir(parents=True, exist_ok=True)
                        name = datetime.now().strftime("watch_%Y%m%d_%H%M%S_%f.jpg")
                        path = PHOTO_DIRECTORY.joinpath(name)
                        if not cv2.imwrite(str(path), image):
                            raise RuntimeError(f"Could not save photo to {path}")
                        message_until = time.monotonic() + 3
                        print(f"Saved photo: {path}", flush=True)
                    elif event in ("open", "exit"):
                        print(f"Watch camera: {event}", flush=True)
                if time.monotonic() < message_until:
                    cv2.putText(image, "Photo saved!", (20, 40), cv2.FONT_HERSHEY_SIMPLEX,
                                1, (0, 255, 0), 2)
                cv2.imshow(WINDOW_NAME, image)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    break
                if cv2.getWindowProperty(WINDOW_NAME, cv2.WND_PROP_VISIBLE) < 1:
                    break
                await asyncio.sleep(0.01)

            if disconnected.is_set():
                raise RuntimeError("The watch disconnected.")
    finally:
        camera.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Use the watch as a PC camera shutter.")
    parser.add_argument("--camera", type=int, default=0, help="Camera index (default: 0)")
    args = parser.parse_args()
    try:
        asyncio.run(main(args.camera))
    except KeyboardInterrupt:
        print("\nStopped.")

import argparse
import asyncio
import queue
import sys
import threading
import time
import tkinter as tk
from pathlib import Path
from tkinter import filedialog

import numpy as np

if sys.platform == "win32":
    from winrt.runtime import ApartmentType, init_apartment

    # PortAudio initializes COM during import; Bleak needs a multithreaded apartment.
    init_apartment(ApartmentType.MULTI_THREADED)

import sounddevice as sd
import soundfile as sf
from bleak import BleakClient, BleakScanner

from watch_protocol import extract_frames
from watches import WATCHES

WRITE = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"
NOTIFY = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"
VOLUME = 0.1


def resample_audio(samples, source_rate, target_rate):
    if source_rate == target_rate:
        return samples
    target_length = max(1, round(len(samples) * target_rate / source_rate))
    source_positions = np.arange(len(samples)) / source_rate
    target_positions = np.arange(target_length) / target_rate
    return np.column_stack([
        np.interp(target_positions, source_positions, samples[:, channel])
        for channel in range(samples.shape[1])
    ]).astype("float32")


def music_event(frame):
    if len(frame) >= 8 and frame[0] == 0xCD and frame[3] == 0x1C:
        return {0x0A: "previous", 0x0B: "play_pause", 0x0C: "next"}.get(frame[5])
    return None


def pro950_output():
    devices = sd.query_devices()
    apis = sd.query_hostapis()
    matches = [
        (index, device)
        for index, device in enumerate(devices)
        if device["max_output_channels"] > 0
        and "pro950 stereo" in device["name"].lower()
    ]
    if not matches:
        raise RuntimeError("Pro950 stereo output not found. Connect it in Windows Bluetooth settings.")
    matches.sort(key=lambda item: "wasapi" not in apis[item[1]["hostapi"]]["name"].lower())
    return matches[0]


class Player:
    def __init__(self, path):
        self.samples, self.sample_rate = sf.read(str(path), dtype="float32", always_2d=True)
        if len(self.samples) == 0:
            raise ValueError("The selected audio file is empty.")
        if self.samples.shape[1] not in (1, 2):
            raise ValueError("The selected audio file must be mono or stereo.")
        self.position = 0
        self.playing = False
        self.lock = threading.Lock()
        self.status = queue.Queue()

    def callback(self, output, frames, _time_info, status):
        if status:
            self.status.put(str(status))
        output.fill(0)
        with self.lock:
            if not self.playing:
                return
            end = min(self.position + frames, len(self.samples))
            count = end - self.position
            output[:count] = self.samples[self.position:end] * VOLUME
            self.position = end
            if self.position >= len(self.samples):
                self.position = 0
                self.playing = False

    def toggle(self):
        with self.lock:
            self.playing = not self.playing
            return self.playing

    def rewind(self):
        with self.lock:
            self.position = 0


def choose_file():
    root = tk.Tk()
    root.withdraw()
    try:
        return filedialog.askopenfilename(
            title="Choose an MP3",
            filetypes=[("MP3 files", "*.mp3"), ("All files", "*.*")],
        )
    finally:
        root.destroy()


async def main(path):
    path = Path(path)
    if not path.is_file():
        raise FileNotFoundError(f"Audio file not found: {path}")
    player = Player(path)
    output_index, output_info = pro950_output()
    output_rate = int(output_info["default_samplerate"])
    sd.check_output_settings(device=output_index, channels=player.samples.shape[1],
                             samplerate=output_rate, dtype="float32")
    player.samples = resample_audio(player.samples, player.sample_rate, output_rate)
    player.sample_rate = output_rate
    address = WATCHES[1]["address"]
    if not address:
        raise RuntimeError("Louis's watch address is unknown.")
    print("Looking for Louis's watch...", flush=True)
    device = await BleakScanner.find_device_by_address(address, timeout=20)
    if device is None:
        raise RuntimeError("Louis's watch was not found. Turn it on and disconnect it from the phone.")

    events = asyncio.Queue()
    buffer = bytearray()
    disconnected = asyncio.Event()

    def notify(_, data):
        buffer.extend(data)
        for frame in extract_frames(buffer):
            events.put_nowait(frame)

    def on_disconnect(_client):
        disconnected.set()

    async with BleakClient(device, timeout=20, disconnected_callback=on_disconnect) as client:
        await client.start_notify(NOTIFY, notify)
        with sd.OutputStream(device=output_index, channels=player.samples.shape[1],
                             samplerate=player.sample_rate, dtype="float32",
                             callback=player.callback):
            print(f"Connected. Audio output: {output_info['name']}", flush=True)
            print(f"Loaded: {path.name}. Volume: 10%.", flush=True)
            print("Open Music on the watch and press play/pause. Ctrl+C stops.", flush=True)
            last_event = {}
            while not disconnected.is_set():
                try:
                    frame = await asyncio.wait_for(events.get(), timeout=0.25)
                except asyncio.TimeoutError:
                    frame = None
                if frame:
                    if frame[0] == 0xCD:
                        ack = bytes([0xDC, 0, 5, frame[3], 1])
                        ack += len(frame).to_bytes(2, "big") + b"\x01"
                        await client.write_gatt_char(WRITE, ack, response=True)
                    event = music_event(frame)
                    if event:
                        now = time.monotonic()
                        previous = last_event.get(event, float("-inf"))
                        last_event[event] = now
                        if now - previous >= 1:
                            if event == "play_pause":
                                print("Playing." if player.toggle() else "Paused.", flush=True)
                            elif event == "previous":
                                player.rewind()
                                print("Rewound to the start.", flush=True)
                            else:
                                print("Only one track is loaded; there is no next track.", flush=True)
                while not player.status.empty():
                    print(f"Audio warning: {player.status.get_nowait()}", flush=True)
            raise RuntimeError("The watch disconnected.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Use Louis's watch to control an MP3 on Pro950 headphones.")
    parser.add_argument("file", nargs="?", help="MP3 file; a file chooser opens if omitted")
    args = parser.parse_args()
    selected_file = args.file or choose_file()
    if not selected_file:
        raise SystemExit("No audio file selected.")
    try:
        asyncio.run(main(selected_file))
    except KeyboardInterrupt:
        print("\nStopped.")

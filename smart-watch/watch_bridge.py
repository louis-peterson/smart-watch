import asyncio
from bleak import BleakClient

WATCH_ADDRESS = "25:20:B3:01:D0:AF"

# Standard Nordic UART (FitPro Data Pipe) Characteristics
UART_RX_CHAR = "6e400002-b5a3-f393-e0a9-e50e24dcca9d"  # Surface Pro -> Watch
UART_TX_CHAR = "6e400003-b5a3-f393-e0a9-e50e24dcca9d"  # Watch -> Surface Pro

def handle_watch_data(sender, data):
    # Prints raw bytes whenever you press a button or trigger an action on the watch
    hex_str = data.hex(" ")
    print(f"[From Watch]: {hex_str}")
    
    # Example: Detect FitPro 'Find Phone' or 'Camera Shutter' packet to trigger a PC action
    if data.startswith(b"\xcd\x00"):
        print("--> Watch button triggered! Ready to run a Surface Pro shortcut.")

async def main():
    print(f"Connecting to 716 ({WATCH_ADDRESS})...")
    async with BleakClient(WATCH_ADDRESS) as client:
        print("Connected! Listening for watch button presses...")
        await client.start_notify(UART_TX_CHAR, handle_watch_data)
        
        # Send a standard FitPro 'Find Band' vibrate command to verify two-way communication
        # Header: CD 00 06 12 01 0B 00 01 01
        vibrate_cmd = bytes.fromhex("cd000612010b000101")
        print("Sending test vibration to watch...")
        await client.write_gatt_char(UART_RX_CHAR, vibrate_cmd)
        
        print("Press buttons on your watch (try Camera or Find Phone). Press Ctrl+C to stop.")
        while True:
            await asyncio.sleep(1)

asyncio.run(main())

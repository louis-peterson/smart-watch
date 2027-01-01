def extract_frames(buffer):
    frames = []
    while len(buffer) >= 3:
        if buffer[0] not in (0xCD, 0xDC):
            del buffer[0]
            continue
        length = int.from_bytes(buffer[1:3], "big") + 3
        if length < 8:
            del buffer[0]
            continue
        if len(buffer) < length:
            break
        frames.append(bytes(buffer[:length]))
        del buffer[:length]
    return frames

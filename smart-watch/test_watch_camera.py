import unittest

from watch_camera import ShutterDebouncer, camera_event, extract_frames


class WatchCameraTests(unittest.TestCase):
    def test_fragmented_and_multiple_packets(self):
        buffer = bytearray.fromhex("cd 00 05 1c")
        self.assertEqual(extract_frames(buffer), [])
        buffer.extend(bytes.fromhex("01 02 00 00 cd 00 05 1c 01 04 00 00"))
        frames = extract_frames(buffer)
        self.assertEqual([camera_event(frame) for frame in frames], ["shutter", "exit"])
        self.assertEqual(buffer, b"")

    def test_non_camera_packets_do_not_trigger_shutter(self):
        self.assertIsNone(camera_event(bytes.fromhex("cd 00 05 15 01 02 00 00")))
        self.assertIsNone(camera_event(bytes.fromhex("dc 00 05 1c 02 00 08 01")))
        self.assertIsNone(camera_event(bytes.fromhex("cd 00")))

    def test_repeated_shutter_events_need_a_quiet_gap(self):
        shutter = ShutterDebouncer()
        self.assertTrue(shutter.accept(0))
        self.assertFalse(shutter.accept(0.5))
        self.assertFalse(shutter.accept(1.2))
        self.assertFalse(shutter.accept(1.9))
        self.assertTrue(shutter.accept(3.0))


if __name__ == "__main__":
    unittest.main()

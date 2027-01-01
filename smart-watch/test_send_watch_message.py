import unittest

from send_watch_message import message_packet


class MessagePacketTests(unittest.TestCase):
    def test_short_message(self):
        self.assertEqual(
            message_packet("Hi"),
            bytes.fromhex("cd 00 0a 12 01 12 00 05 01 00 00 48 69"),
        )

    def test_unicode_message_lengths_are_in_bytes(self):
        packet = message_packet("é")
        self.assertEqual(packet[1:3], b"\x00\x0a")
        self.assertEqual(packet[6:8], b"\x00\x05")
        self.assertEqual(packet[11:], "é".encode("utf-8"))

    def test_empty_and_too_long_messages_are_rejected(self):
        for text in (" ", "é" * 91):
            with self.subTest(text=text):
                with self.assertRaises(ValueError):
                    message_packet(text)


if __name__ == "__main__":
    unittest.main()

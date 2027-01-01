import unittest
from unittest.mock import patch

import numpy as np

from watch_music import Player, music_event, pro950_output, resample_audio


class WatchMusicTests(unittest.TestCase):
    def test_music_events_ignore_other_packets(self):
        self.assertEqual(music_event(bytes.fromhex("cd 00 05 1c 01 0b 00 00")), "play_pause")
        self.assertEqual(music_event(bytes.fromhex("cd 00 05 1c 01 0a 00 00")), "previous")
        self.assertIsNone(music_event(bytes.fromhex("cd 00 05 1c 01 02 00 00")))

    def test_play_pause_rewind_and_end(self):
        samples = np.array([[1.0], [0.5], [-1.0]], dtype="float32")
        with patch("watch_music.sf.read", return_value=(samples, 44100)):
            player = Player("unused.mp3")
        output = np.empty((2, 1), dtype="float32")
        player.callback(output, 2, None, None)
        np.testing.assert_array_equal(output, [[0], [0]])
        self.assertTrue(player.toggle())
        player.callback(output, 2, None, None)
        np.testing.assert_allclose(output, [[0.1], [0.05]])
        player.rewind()
        player.callback(output, 2, None, None)
        np.testing.assert_allclose(output, [[0.1], [0.05]])
        player.callback(output, 2, None, None)
        np.testing.assert_allclose(output, [[-0.1], [0]])
        self.assertFalse(player.playing)

    def test_resampling_and_output_selection(self):
        samples = np.array([[0.0], [1.0], [0.0], [-1.0]], dtype="float32")
        self.assertEqual(resample_audio(samples, 4, 2).shape, (2, 1))
        devices = [
            {"name": "Headphones (Pro950 Stereo)", "max_output_channels": 2, "hostapi": 0},
            {"name": "Headphones (Pro950 Stereo)", "max_output_channels": 2, "hostapi": 1},
        ]
        with patch("watch_music.sd.query_devices", return_value=devices), \
             patch("watch_music.sd.query_hostapis", return_value=[{"name": "MME"}, {"name": "Windows WASAPI"}]):
            self.assertEqual(pro950_output()[0], 1)


if __name__ == "__main__":
    unittest.main()

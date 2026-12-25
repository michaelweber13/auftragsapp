"""Server und Oberfläche gehören zusammen."""
import re, unittest

from tests.helpers import server


class Version(unittest.TestCase):
    def test_same_version(self):
        """In server.py und static/server-client.js steht dieselbe Version."""
        self.assertIn(server.VERSION, re.findall(r'"(\d{4}-\d{2}-\d{2}\.\d+)"', (server.STATIC / "server-client.js").read_text(encoding="utf-8")))

"""Läuft der Server noch mit einem alten Programm? Das erkennt er selber, es gibt keine Versionsnummer zum Nachführen."""
import shutil, tempfile
from pathlib import Path
from unittest import mock

from tests.helpers import AppTest, server


class Version(AppTest):
    def outdated(self):
        return self.ok(self.admin, "GET", "/api/me")["veraltet"]

    def test_running_program(self):
        """Wird eine Programmdatei ausgetauscht, meldet der laufende Server, dass er neu gestartet werden muss."""
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        for file in server.BASE.glob("*.py"):
            shutil.copy(file, folder.name)
        with mock.patch.object(server, "BASE", Path(folder.name)):
            self.assertIs(self.outdated(), False)
            with open(Path(folder.name) / "materialkosten.py", "a", encoding="utf-8") as f:
                f.write("# neu\n")
            self.assertIs(self.outdated(), True)

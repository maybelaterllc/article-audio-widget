import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]


class ReleaseTest(unittest.TestCase):
    def test_artifacts_are_reproducible_and_contain_the_exact_zip_files(self):
        with tempfile.TemporaryDirectory(prefix='widget-package-') as folder:
            first, second = (Path(folder) / name for name in ('first', 'second'))
            for directory in (first, second):
                subprocess.run(['python3', 'tools/build_widget.py', '--output', directory], cwd=ROOT, check=True)
            files = {path.name: path.read_bytes() for path in first.iterdir()}
            self.assertEqual(files, {path.name: path.read_bytes() for path in second.iterdir()})
            checksums = files.pop('SHA256SUMS').decode().splitlines()
            self.assertEqual(checksums, [f'{hashlib.sha256(data).hexdigest()}  {name}' for name, data in sorted(files.items())])
            manifest = json.loads(files['plugin-download.json'])
            version = manifest['version']
            self.assertEqual(manifest['filename'], f'listen-later-publisher-{version}.zip')
            readme = (ROOT / 'README.md').read_text(encoding='utf-8')
            downloads = re.findall(r'\((https://github[.]com/[^)]+/releases/download/[^)]+[.]zip)\)', readme)
            expected = f"https://github.com/maybelaterllc/article-audio-widget/releases/download/v{version}/{manifest['filename']}"
            self.assertEqual(set(downloads), {expected})
            self.assertEqual(manifest['connection_origin'], 'https://publisher.listenlater.net')
            self.assertEqual(manifest['sha256'], hashlib.sha256(files[manifest['filename']]).hexdigest())
            for name, digest in manifest['source'].items():
                self.assertEqual(hashlib.sha256((ROOT / name).read_bytes()).hexdigest(), digest)
            license_text = (ROOT / 'LICENSE').read_bytes()
            icons_license = (ROOT / 'src/player/icons/LICENSE').read_bytes()
            self.assertEqual(files['LICENSE'], license_text)
            for name in ('v1.js', 'v1.css', 'wordpress-v1.js', 'wordpress-v1.css', 'shared-player.js'):
                self.assertIn(license_text, files[name], name)
            for name in ('v1.css', 'wordpress-v1.css'):
                self.assertIn(icons_license.strip(), files[name], name)
            with zipfile.ZipFile(io.BytesIO(files[manifest['filename']])) as archive:
                self.assertEqual(set(archive.namelist()), {'listen-later-publisher/' + name for name in (
                    'listen-later-publisher.php', 'publisher-admin.php', 'publisher-protocol.php', 'publisher-content.php',
                    'publisher-connection.php', 'publisher-editorial.php', 'publisher-editorial.js', 'publisher-admin.css',
                    'publisher-custom-provider.php', 'publisher-drop-in.php', 'player-drop-in.js', 'player-drop-in.css', 'player.js', 'player.css', 'listen-later-mark.png',
                    'player-custom.js', 'player-custom.css', 'LICENSE', 'LICENSES/bootstrap-icons.txt',
                )})
                self.assertEqual(archive.read('listen-later-publisher/LICENSE'), license_text)
                self.assertEqual(archive.read('listen-later-publisher/LICENSES/bootstrap-icons.txt'), icons_license)
                for name in ('player.js', 'player-custom.js', 'player-drop-in.js'):
                    self.assertIn(license_text, archive.read('listen-later-publisher/' + name), name)
                self.assertIn(b' * License: MIT\n', archive.read('listen-later-publisher/listen-later-publisher.php'))
                self.assertEqual(archive.read('listen-later-publisher/player-custom.css'), files['v1.css'])
                self.assertEqual(archive.read('listen-later-publisher/player.css'), files['v1.css'])
                self.assertNotIn(b'Powered by Listen Later', archive.read('listen-later-publisher/player-custom.js'))


if __name__ == '__main__':
    unittest.main()

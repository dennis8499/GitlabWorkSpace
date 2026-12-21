import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("verify_vsix", ROOT / "scripts/verify-vsix.py")
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class WebviewAssetTests(unittest.TestCase):
    def test_shared_resources_are_compared_once_and_unlisted_resources_are_required(self):
        manifest = {
            'dashboard': {'file': 'dashboard.js', 'isEntry': True, 'css': ['dashboard.css'],
                          'dynamicImports': ['panel']},
            'panel': {'file': 'chunks/panel.js', 'css': ['dashboard.css'], 'assets': ['codicon.ttf']},
        }
        assets = {'asset-manifest.json': json.dumps(manifest).encode(),
                  **{name: name.encode() for name in ('dashboard.js', 'dashboard.html', 'dashboard.css',
                                                      'chunks/panel.js', 'codicon.ttf')}}
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            webview = root / 'resources/issue-webview'
            stream = io.BytesIO()
            with ZipFile(stream, 'w') as archive:
                for name, data in assets.items():
                    path = webview / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(data)
                    archive.writestr('extension/resources/issue-webview/' + name, data)

            with ZipFile(stream) as archive, mock.patch.object(verifier, 'ROOT', root):
                with mock.patch.object(archive, 'read', wraps=archive.read) as read:
                    verifier.verify_webview_dependencies(archive)
                self.assertCountEqual(
                    read.call_args_list,
                    [mock.call('extension/resources/issue-webview/' + name) for name in assets],
                )
                (webview / 'dashboard.html').write_bytes(b'different')
                with self.assertRaisesRegex(ValueError, 'dashboard.html'):
                    verifier.verify_webview_dependencies(archive)


if __name__ == '__main__':
    unittest.main()

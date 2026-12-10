import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.request import Request, urlopen
from urllib.error import HTTPError
import reel_extractor as r

class ReelTests(unittest.TestCase):
    def test_urls(self):
        self.assertEqual(r.extract_urls('https://instagram.com/reel/Ab_c-9/?igsh=xyz'), ['https://www.instagram.com/reel/Ab_c-9/'])
        self.assertEqual(r.extract_urls('https://www.instagram.com/p/abcd/ https://instagram.com/p/abcd'), ['https://www.instagram.com/p/abcd/'])
        for bad in ['https://instagram.com.evil/reel/a/', 'https://instagram.com@evil/reel/a/', 'https://evil.com/reel/a/', 'file:///tmp/x', 'https://instagram.com/reel/']:
            self.assertEqual(r.extract_urls(bad), [])

    def test_expired_jobs(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(r, 'ROOT', Path(tmp)), patch.object(r, 'JOBS', {}):
            jid = 'a'*32
            (r.ROOT/jid).mkdir()
            r.JOBS[jid] = dict(state='ready', finished=time.time()-r.TTL-1)
            r.prune()
            self.assertFalse((r.ROOT/jid).exists())
            self.assertNotIn(jid, r.JOBS)

    def test_http_auth_tab_and_download(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(r, 'ROOT', Path(tmp)), patch.object(r, 'JOBS', {}), patch.object(r, 'owner', lambda key:key=='test-owner'):
            jid = 'a'*32
            path = Path(tmp)/'reel_test.mp4'
            path.write_bytes(b'fixture')
            r.JOBS[jid] = dict(token='b'*64, state='ready', file=path, finished=time.time())
            server = r.ThreadingHTTPServer(('127.0.0.1', 0), r.Handler)
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            base = 'http://127.0.0.1:%s/api/reels/jobs/' % server.server_port + jid
            try:
                with self.assertRaises(HTTPError) as ctx:
                    urlopen(base, timeout=3)
                self.assertEqual(ctx.exception.code, 403)
                with self.assertRaises(HTTPError) as ctx:
                    urlopen(Request(base, headers={'x-api-key':'test-owner', 'x-reel-token':'c'*64}), timeout=3)
                self.assertEqual(ctx.exception.code, 404)
                h = {'x-api-key':'test-owner', 'x-reel-token':'b'*64'}
                with urlopen(Request(base, headers=h), timeout=3) as res:
                    self.assertEqual(json.load(res)['state'], 'ready')
                with urlopen(Request(base+'/download', headers=h), timeout=3) as res:
                    self.assertEqual(res.read(), b'fixture')
                    self.assertIn('attachment', res.headers['Content-Disposition'])
            finally:
                server.shutdown()
                server.server_close()
                t.join()

if __name__ == '__main__':
    unittest.main()

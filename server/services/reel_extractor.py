"""Private, owner-only Instagram download sidecar. No public static files."""
import concurrent.futures
import hmac
import json
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

URL_RE = re.compile(r'https?://(?:www\.)?instagram\.com/(reel|p)/([A-Za-z0-9_-]{1,100})(?=[/?#\s<>"\x27.,!)]|$)', re.I)
TOKEN_RE = re.compile(r'[a-f0-9]{64}')
ROOT = Path(os.environ.get('JHQ_REEL_DIR', '/opt/jhq/downloads/reels'))
COOKIES = Path(os.environ.get('JHQ_REEL_COOKIES', '/opt/jhq/secrets/instagram_cookies.txt'))
WHOAMI = os.environ.get('JHQ_REEL_WHOAMI', 'http://127.0.0.1:8788/api/whoami')
ORIGIN = os.environ.get('JHQ_REEL_ORIGIN', 'https://daily-jh.github.io')
YTDLP = os.environ.get('JHQ_REEL_YTDLP', '/usr/local/bin/yt-dlp')
MAX_BYTES = 50 * 1024 * 1024
TTL = 1800
MAX_JOBS = 4
LOCK = threading.RLock()
JOBS = {}
POOL = concurrent.futures.ThreadPoolExecutor(max_workers=1)

def extract_urls(text):
    return list(dict.fromkeys('https://www.instagram.com/%s/%s/' %
                              (m.group(1).lower(), m.group(2))
                              for m in URL_RE.finditer(text)))

def owner(key):
    if not key or len(key) > 512:
        return False
    try:
        req = urllib.request.Request(WHOAMI, headers={'x-api-key': key})
        with urllib.request.urlopen(req, timeout=3) as res:
            data = json.load(res)
        return data.get('role') == 'owner' and data.get('actor') == 'jihun' and data.get('can_write') is not False
    except (OSError, ValueError):
        return False

def prune():
    now = time.time()
    with LOCK:
        for jid, j in list(JOBS.items()):
            if j['state'] in ('ready', 'failed') and not j.get('readers') and now - j['finished'] > TTL:
                shutil.rmtree(ROOT / jid, ignore_errors=True)
                del JOBS[jid]

def extract(jid, url):
    folder = ROOT / jid
    try:
        folder.mkdir(mode=0o700)
        if not COOKIES.is_file() or COOKIES.is_symlink() or stat.S_IMODE(COOKIES.stat().st_mode) & 0o077:
            raise RuntimeError('cookie_missing_or_permissions')
        cookie_copy = folder / 'cookies.txt'
        shutil.copyfile(COOKIES, cookie_copy)
        cookie_copy.chmod(0o600)
        with LOCK:
            JOBS[jid]['state'] = 'running'
        cmd = [YTDLP, '--ignore-config', '--no-cache-dir', '--no-playlist', '--cookies', str(cookie_copy),
               '--socket-timeout', '15', '--retries', '1', '--fragment-retries', '1',
               '--max-filesize', '50M', '--match-filters', 'duration <= 600',
               '--format', 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]',
               '--merge-output-format', 'mp4', '--restrict-filenames',
               '--write-description', '--write-info-json', '--no-progress',
               '-o', str(folder / 'reel_%(timestamp)s_%(id)s.%(ext)s'), '--', url]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=True)
        try:
            rc = proc.wait(timeout=120)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
            raise RuntimeError('timeout')
        finally:
            cookie_copy.unlink(missing_ok=True)
        files = [p for p in folder.glob('reel_*.mp4') if p.is_file() and not p.is_symlink()]
        if rc or len(files) != 1 or not 0 < files[0].stat().st_size <= MAX_BYTES:
            raise RuntimeError('media_unavailable_or_limit')
        # Keep media only; metadata may contain private CDN URLs.
        for p in folder.iterdir():
            if p != files[0]:
                p.unlink(missing_ok=True)
        with LOCK:
            JOBS[jid].update(state='ready', file=files[0], finished=time.time())
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        with LOCK:
            JOBS[jid].update(state='failed', finished=time.time())

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def headers_common(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Vary', 'Origin')
        if self.headers.get('Origin') == ORIGIN:
            self.send_header('Access-Control-Allow-Origin', ORIGIN)
            self.send_header('Access-Control-Expose-Headers', 'Content-Disposition')

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.headers_common()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        if self.headers.get('Origin') != ORIGIN:
            return self.reply(403, {'error': 'origin'})
        self.send_response(204)
        self.headers_common()
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'x-api-key, content-type, x-reel-token')
        self.end_headers()

    def allowed(self):
        if self.headers.get('Origin') not in (None, ORIGIN) or not owner(self.headers.get('x-api-key')):
            self.reply(403, {'error': 'owner_required'})
            return False
        return True

    def do_POST(self):
        if self.path != '/api/reels/jobs':
            return self.reply(404, {'error': 'not_found'})
        if not self.allowed():
            return
        try:
            n = int(self.headers.get('Content-Length', '0'))
            if not 0 < n <= 8192:
                raise ValueError()
            data = json.loads(self.rfile.read(n))
            text = data['text']
            tab = data['token']
            request_id = str(data['message_id'])
            if not isinstance(text, str) or not isinstance(tab, str) or not TOKEN_RE.fullmatch(tab) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', request_id) or data.get('authorized') is not True:
                raise ValueError()
            urls = extract_urls(text)
            if len(urls) != 1:
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            return self.reply(400, {'error': 'one_authorized_instagram_url_required'})
        prune()
        with LOCK:
            for jid, j in JOBS.items():
                if j['message_id'] == request_id:
                    if hmac.compare_digest(j['token'], tab):
                        return self.reply(200, {'id': jid, 'state': j['state']})
                    return self.reply(409, {'error': 'already_requested'})
            if len(JOBS) >= MAX_JOBS:
                return self.reply(429, {'error': 'capacity'})
            if not COOKIES.is_file() or not os.access(YTDLP, os.X_OK) or not shutil.which('ffmpeg'):
                return self.reply(503, {'error': 'extractor_not_configured'})
            jid = secrets.token_hex(16)
            JOBS[jid] = dict(token=tab, message_id=request_id, state='queued')
            POOL.submit(extract, jid, urls[0])
        self.reply(202, {'id': jid, 'state': 'queued'})

    def do_GET(self):
        match = re.fullmatch(r'/api/reels/jobs/([a-f0-9]{32})(/download)?', self.path)
        if not match:
            return self.reply(404, {'error': 'not_found'})
        if not self.allowed():
            return
        prune()
        jid, download = match.groups()
        with LOCK:
            j = JOBS.get(jid)
            token = self.headers.get('x-reel-token', '')
            if not j or not hmac.compare_digest(j['token'], token):
                return self.reply(404, {'error': 'not_found'})
            if not download:
                return self.reply(200, {'state': j['state'], 'name': j['file'].name if j['state'] == 'ready' else None})
            if j['state'] != 'ready':
                return self.reply(409, {'error': 'not_ready'})
            path = j['file']
            j['readers'] = j.get('readers', 0) + 1
        try:
            with path.open('rb') as f:
                self.send_response(200)
                self.headers_common()
                self.send_header('Content-Type', 'video/mp4')
                self.send_header('Content-Disposition', 'attachment; filename="%s"' % path.name)
                self.send_header('Content-Length', str(path.stat().st_size))
                self.end_headers()
                shutil.copyfileobj(f, self.wfile, 65536)
        finally:
            with LOCK:
                j['readers'] -= 1

def main():
    os.umask(0o077)
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    if ROOT.is_symlink() or stat.S_IMODE(ROOT.stat().st_mode) & 0o077:
        raise RuntimeError('private reel directory required')
    # Jobs are intentionally ephemeral; clean orphaned job folders after restart.
    for p in ROOT.iterdir():
        if re.fullmatch(r'[a-f0-9]{32}', p.name) and p.is_dir() and not p.is_symlink():
            shutil.rmtree(p)
    def sweeper():
        while True:
            time.sleep(60)
            prune()
    threading.Thread(target=sweeper, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('JHQ_REEL_PORT', '8794'))), Handler).serve_forever()

if __name__ == '__main__':
    main()

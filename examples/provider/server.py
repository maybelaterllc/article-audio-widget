#!/usr/bin/env python3
"""A local, credential-free provider for the released article widget."""

import argparse
import hashlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
from pathlib import Path
import re
import secrets
import struct
from threading import Lock
from time import monotonic
from urllib.parse import parse_qs, urlsplit
import wave

API = '/widget/v1'
MEDIA = '/recordings/'
SAVE = '/queue/save'
DEMO = '/articles/example'
PLAYER = '/assets/article-player/'


def audio_fixture():
    """Generate an original four-second quiet tone for browser playback."""
    stream = io.BytesIO()
    with wave.open(stream, 'wb') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        audio.writeframes(b''.join(struct.pack('<h', int(1800 * math.sin(i * 2 * math.pi * 220 / 8000)))
                                   for i in range(32000)))
    return stream.getvalue()


class Library:
    def __init__(self, origin, catalog, save):
        self.origin = origin
        self.catalog = catalog
        self.default_save = save
        self.audio = audio_fixture()
        self.lock = Lock()
        self.jobs = {}
        self.intents = {}
        self.saved = set()

    def articles(self):
        if self.catalog is None:
            return {self.origin + DEMO: {'save': self.default_save}}
        return json.loads(self.catalog.read_text(encoding='utf-8'))

    def status(self, article, play):
        with self.lock:
            settings = self.articles().get(article)
            if settings is None:
                return {'state': 'unavailable'}
            if play and article not in self.jobs:
                self.jobs[article] = monotonic() + 0.25
                print('prepared ' + self.recording(article), flush=True)
            ready = self.jobs.get(article)
            if ready is None:
                result = {'state': 'idle'}
            elif ready > monotonic():
                result = {'state': 'preparing', 'retry_after_seconds': 0.25}
            else:
                result = {'state': 'ready', 'audio_url': self.origin + MEDIA + self.recording(article), 'duration_seconds': 4}
            if settings.get('save'):
                result['save'] = {'label': 'Save to the example queue'}
            return result

    @staticmethod
    def recording(article):
        return hashlib.sha256(article.encode()).hexdigest()[:32] + '.wav'

    def save_intent(self, article):
        with self.lock:
            if not self.articles().get(article, {}).get('save'):
                return None
            self.intents = {key: value for key, value in self.intents.items() if value[1] > monotonic()}
            token = secrets.token_urlsafe(24)
            self.intents[token] = (article, monotonic() + 300)
            return self.origin + SAVE + '?intent=' + token

    def saved_article(self, token, confirm=False):
        with self.lock:
            article, expires = self.intents.get(token, ('', 0))
            if expires <= monotonic() or not self.articles().get(article, {}).get('save'):
                return False
            if confirm:
                self.saved.add(article)
            return True

    def permitted_origin(self, origin):
        return origin == self.origin or any(
            article.startswith(origin + '/') for article in self.articles()
        )

    def available_recording(self, name):
        with self.lock:
            return any(self.recording(article) == name and self.jobs.get(article, float('inf')) <= monotonic()
                       for article in self.articles())


class WidgetExample(BaseHTTPRequestHandler):
    def log_message(self, _message, *_args):
        pass

    @property
    def library(self):
        return self.server.library

    def reply(self, body=b'', status=HTTPStatus.OK, kind='text/plain; charset=utf-8', headers=None):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != 'HEAD':
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def cors(self):
        origin = self.headers.get('Origin')
        if origin is None or not self.library.permitted_origin(origin):
            return {}
        return {'Access-Control-Allow-Origin': origin, 'Vary': 'Origin'}

    def json(self, data, status=200):
        self.reply(json.dumps(data).encode(), status, 'application/json', self.cors())

    def do_OPTIONS(self):
        headers = self.cors()
        if urlsplit(self.path).path not in (API+'/status', API+'/play', API+'/save-intent') or not headers:
            return self.reply(status=403)
        headers.update({'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type'})
        self.reply(status=204, headers=headers)

    def body(self):
        try:
            length = int(self.headers.get('Content-Length', 0))
            if 0 < length <= 4096:
                return self.rfile.read(length)
        except ValueError:
            pass
        raise ValueError('Invalid request body')

    def do_POST(self):
        path = urlsplit(self.path).path
        if path == SAVE:
            try:
                token = parse_qs(self.body().decode()).get('intent', [''])[0]
            except ValueError:
                return self.reply(status=400)
            if self.headers.get('Origin') != self.library.origin or not self.library.saved_article(token, confirm=True):
                return self.reply(status=403)
            return self.reply(b'<!doctype html><title>Example queue</title><p>Saved to the example queue.</p>', kind='text/html')
        if path not in (API+'/status', API+'/play', API+'/save-intent'):
            return self.reply(status=404)
        if self.headers.get('Origin') and not self.cors():
            return self.json({'error': 'Unknown publisher origin'}, 403)
        try:
            if self.headers.get_content_type() != 'application/json':
                raise ValueError('Expected JSON')
            body = json.loads(self.body())
            if not isinstance(body, dict) or set(body) != {'article_url'} or not isinstance(body['article_url'], str):
                raise ValueError('Expected article_url')
            article = body['article_url']
        except (ValueError, UnicodeError):
            return self.json({'error': 'Expected an article URL'}, 400)
        if path.endswith('/save-intent'):
            destination = self.library.save_intent(article)
            return self.json({'open_url': destination}) if destination else self.json({'error': 'Save unavailable'}, 403)
        self.json(self.library.status(article, play=path.endswith('/play')))

    def media(self, name):
        if not self.library.available_recording(name):
            return self.reply(status=404)
        data = self.library.audio
        header = self.headers.get('Range')
        if header is None:
            return self.reply(data, kind='audio/wav', headers={'Accept-Ranges': 'bytes'})
        match = re.fullmatch(r'bytes=(\d+)-(\d*)', header)
        if not match:
            return self.reply(status=416, headers={'Content-Range': f'bytes */{len(data)}'})
        first, last = int(match[1]), min(int(match[2]) if match[2] else len(data)-1, len(data)-1)
        if first > last:
            return self.reply(status=416, headers={'Content-Range': f'bytes */{len(data)}'})
        self.reply(data[first:last+1], 206, 'audio/wav',
                   {'Accept-Ranges': 'bytes', 'Content-Range': f'bytes {first}-{last}/{len(data)}'})

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path in (PLAYER + 'v1.js', PLAYER + 'v1.css'):
            name = url.path.rsplit('/',1)[1]
            return self.reply((self.server.assets / name).read_bytes(),
                              kind='application/javascript' if name.endswith('.js') else 'text/css')
        if url.path in ('/', DEMO):
            base = self.library.origin + API
            return self.reply(('<!doctype html><html lang="en"><meta charset="utf-8">'
                               '<title>Example article</title><main><article><h1>Example article</h1>'
                               '<div data-article-player></div><p>This article has an original sample recording.</p>'
                               '</article></main><script defer src="' + PLAYER + 'v1.js" data-provider="'
                               + base + '"></script></html>').encode(), kind='text/html')
        if url.path.startswith(MEDIA):
            return self.media(url.path.removeprefix(MEDIA))
        if url.path == SAVE:
            token = parse_qs(url.query).get('intent', [''])[0]
            if not self.library.saved_article(token):
                return self.reply(status=410)
            return self.reply(('<!doctype html><title>Example queue</title><h1>Example queue</h1>'
                               '<form method="post" action="' + SAVE + '"><input type="hidden" name="intent" value="'
                               + token + '"><button type="submit">Confirm Save</button></form>').encode(), kind='text/html')
        self.reply(status=404)

    do_HEAD = do_GET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8081)
    parser.add_argument('--assets', type=Path, default=Path(__file__).resolve().parents[2] / 'dist')
    parser.add_argument('--catalog', type=Path, help='JSON map of full article URLs to settings')
    parser.add_argument('--save', action='store_true', help='Offer the local queue on the demo article')
    args = parser.parse_args()
    for name in ('v1.js', 'v1.css'):
        if not (args.assets / name).is_file():
            parser.error('Build the widget first, or point --assets at its release directory.')
    with ThreadingHTTPServer(('127.0.0.1', args.port), WidgetExample) as server:
        origin = 'http://127.0.0.1:' + str(server.server_port)
        server.library = Library(origin, args.catalog, args.save)
        server.assets = args.assets
        print(origin, flush=True)
        server.serve_forever()


if __name__ == '__main__':
    main()

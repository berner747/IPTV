"""Test-only mock of an Xtream Codes provider, used by the UI tests. Login: demo / demo."""
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MEDIA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "media")


def channels():
    out = []
    for i in range(1, 41):
        cat = 1 if i <= 15 else 2 if i <= 30 else 3 if i <= 35 else 4
        label = {1: "News", 2: "Sports", 3: "Cinéma", 4: "Arabic"}[cat]
        out.append({"num": i, "name": f"{label} {i}", "stream_id": 100 + i, "stream_icon": "",
                    "epg_channel_id": f"ch{i}.demo", "category_id": str(cat)})
    return out


API = {
    "": {"user_info": {"auth": 1, "status": "Active", "exp_date": "1830000000", "active_cons": "0", "max_connections": "1"}},
    "get_live_categories": [{"category_id": "1", "category_name": "US| NEWS"}, {"category_id": "2", "category_name": "UK| SPORTS"},
                            {"category_id": "3", "category_name": "FR| FILMS"}, {"category_id": "4", "category_name": "ARABIC"}],
    "get_live_streams": channels(),
    "get_vod_categories": [{"category_id": "10", "category_name": "EN - Action"}, {"category_id": "11", "category_name": "|DE| Filme"}],
    "get_vod_streams": [
        {"stream_id": 501, "name": "Test Movie One (2024)", "stream_icon": "", "rating": "7.4", "added": "1700000000", "category_id": "10", "container_extension": "mp4"},
        {"stream_id": 502, "name": "Test Movie Two (2025)", "stream_icon": None, "rating": 6.1, "added": "1710000000", "category_id": 10, "container_extension": "mp4"},
        {"stream_id": 503, "name": "Deutscher Film", "stream_icon": "", "rating": "5", "added": "1", "category_id": "11", "container_extension": "mp4"}],
    "get_vod_info": {"info": {"plot": "A test movie used to check playback.", "genre": "Action", "cast": "Test Actor", "director": "Test Director",
                              "releasedate": "2024-05-01", "duration": "00:00:40", "rating": "7.4", "backdrop_path": []},
                     "movie_data": {"container_extension": "mp4"}},
    "get_series_categories": [{"category_id": "20", "category_name": "EN - Drama"}, {"category_id": "21", "category_name": "TURKISH SERIES"}],
    "get_series": [{"series_id": 701, "name": "Test Show", "cover": "", "plot": "A show with two episodes.", "rating": "8",
                    "releaseDate": "2023-01-01", "genre": "Drama", "last_modified": "1700000000", "category_id": "20"},
                   {"series_id": 702, "name": "Dizi", "cover": "", "category_id": "21"}],
    "get_series_info": {"info": {"plot": "A show with two episodes.", "genre": "Drama", "releaseDate": "2023-01-01", "rating": "8"},
                        "episodes": {"1": [
                            {"id": "901", "episode_num": 1, "title": "Pilot (AAC audio)", "container_extension": "mp4", "info": {"plot": "First episode.", "duration": "00:00:40"}},
                            {"id": "902", "episode_num": 2, "title": "Second (Dolby audio)", "container_extension": "mkv", "info": {"plot": "Second episode, Dolby audio.", "duration": "00:00:40"}}]}},
    "get_short_epg": {"epg_listings": []},
}


def xmltv():
    base = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) - timedelta(hours=2)
    out = ['<?xml version="1.0" encoding="UTF-8"?><tv>']
    out += [f'<channel id="ch{i}.demo"><display-name>Channel {i}</display-name></channel>' for i in range(1, 41)]
    for i in range(1, 41):
        for h in range(30):
            s = base + timedelta(minutes=h * 60 + (i % 4) * 15)
            f = "%Y%m%d%H%M%S +0000"
            out.append(f'<programme channel="ch{i}.demo" start="{s.strftime(f)}" stop="{(s + timedelta(hours=1)).strftime(f)}">'
                       f'<title>Show {h} on {i}</title><desc>Description for show {h}.</desc></programme>')
    return "".join(out) + "</tv>"


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, body, kind):
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def missing(self):
        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        try:
            if url.path == "/player_api.php":
                if (query.get("username"), query.get("password")) != ("demo", "demo"):
                    return self.reply('{"user_info":{"auth":0}}', "application/json")
                return self.reply(json.dumps(API.get(query.get("action", ""), [])), "application/json")
            if url.path == "/xmltv.php":
                return self.reply(xmltv(), "application/xml")
            if url.path.startswith("/live/"):
                # Channel 102 has no MPEG-TS stream, so the app must report the failure.
                return self.missing() if "/102." in url.path or not url.path.endswith(".ts") else self.live()
            if url.path.startswith(("/movie/", "/series/")):
                return self.file("dolby.mkv" if "/902." in url.path else "movie.mp4")
            self.missing()
        except (BrokenPipeError, ConnectionResetError):
            pass

    def live(self):
        self.send_response(200)
        self.send_header("Content-Type", "video/mp2t")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        with open(os.path.join(MEDIA, "live.ts"), "rb") as f:
            data = f.read()
        step = len(data) // 80  # half a second of video
        self.wfile.write(data[:step * 8])
        for i in range(8, 81):
            time.sleep(0.45)
            self.wfile.write(data[i * step:(i + 1) * step])

    def file(self, name):
        path = os.path.join(MEDIA, name)
        size = os.path.getsize(path)
        start, end = 0, size - 1
        m = re.match(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        if m:
            start = int(m[1])
            end = min(size - 1, int(m[2])) if m[2] else size - 1
        self.send_response(206 if m else 200)
        self.send_header("Content-Type", "video/mp4" if name.endswith("mp4") else "video/x-matroska")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if m:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            self.wfile.write(f.read(end - start + 1))


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8790
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()

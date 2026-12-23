#!/usr/bin/env python3
"""
FiveQThoughts — Compact Cross-Platform Viewer & Manager for the 5 Newest TheBrain 15 Quick Thoughts.
Runs on macOS and Windows using only Python's standard library and TheBrain's official REST API (/api/v2/quick-thoughts).
"""

import argparse
import base64
import concurrent.futures
import datetime
import hashlib
import json
import mimetypes
import os
import platform
import re
import shutil
import socket
import subprocess
import struct
import sys
import tempfile
import threading
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser
import zlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Optional

from qrcodegen import QrCode

APP_DIR = Path(__file__).resolve().parent
# When bundled with PyInstaller (Windows installer), resources live in the extracted bundle
# and the install directory is not writable -> keep config in the per-user app data folder.
IS_FROZEN = bool(getattr(sys, "frozen", False))
IS_APP_BUNDLE = ".app/Contents" in str(APP_DIR) or "Contents/Resources" in str(APP_DIR)
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", APP_DIR)) if IS_FROZEN else APP_DIR
STATIC_DIR = RESOURCE_DIR / "static"
VERSION_FILE = RESOURCE_DIR / "VERSION"


def _user_data_dir() -> Path:
    if platform.system() == "Windows":
        base = os.environ.get("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        return Path(base) / "FiveQThoughts"
    if platform.system() == "Darwin":
        return Path.home() / "Library" / "Application Support" / "FiveQThoughts"
    return Path(os.environ.get("XDG_CONFIG_HOME") or (Path.home() / ".config")) / "FiveQThoughts"


CONFIG_DIR = _user_data_dir() if (IS_FROZEN or IS_APP_BUNDLE or not os.access(str(APP_DIR), os.W_OK)) else APP_DIR
DRAFTS_DIR = CONFIG_DIR / "drafts"
DRAFT_TRASH_TTL_SECONDS = 24 * 3600
LOCAL_CONFIG_PATH = CONFIG_DIR / "config.local.json"
DEFAULT_CONFIG_PATH = APP_DIR / "config.json"
USER_CONFIG_PATH = Path.home() / ".fiveqthoughts.json"

# Hide console windows of helper processes (PowerShell clipboard calls) on Windows
SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if platform.system() == "Windows" else 0

DEFAULT_BASE_URL = "http://localhost:11524"
DEFAULT_CLOUD_URL = "https://api.bra.in"
DEFAULT_CARD_COUNT = 5
MAX_CARD_COUNT = 50
DEFAULT_HOTKEY_TOGGLE = "Ctrl+Alt+Q"
DEFAULT_HOTKEY_NEW_NOTE = "Ctrl+Alt+N"


def get_app_version() -> str:
    try:
        if VERSION_FILE.is_file():
            v = VERSION_FILE.read_text(encoding="utf-8").strip()
            if v:
                return v
    except Exception:
        pass
    return "unknown"


APP_VERSION = get_app_version()


def get_app_version_date() -> str:
    """Release date (YYYY-MM-DD): last git commit touching VERSION, else the file's mtime."""
    try:
        out = subprocess.run(
            ["git", "log", "-1", "--format=%cs", "--", "VERSION"],
            cwd=str(RESOURCE_DIR), capture_output=True, text=True, timeout=3,
            creationflags=SUBPROCESS_FLAGS,
        ).stdout.strip()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", out):
            return out
    except Exception:
        pass
    try:
        return datetime.date.fromtimestamp(VERSION_FILE.stat().st_mtime).isoformat()
    except Exception:
        return ""


APP_VERSION_DATE = get_app_version_date()


class AppConfig:
    def __init__(self):
        self.base_url: str = DEFAULT_BASE_URL
        self.api_key: str = ""
        self.cloud_url: str = DEFAULT_CLOUD_URL
        self.cloud_api_key: str = ""
        self.connection_mode: str = "auto"  # "auto" | "local" | "cloud"
        self.card_count: int = DEFAULT_CARD_COUNT
        self.language: str = "auto"
        self.theme: str = "auto"  # "auto" | "light" | "dark"
        self.hotkey_toggle: str = DEFAULT_HOTKEY_TOGGLE
        self.hotkey_new_note: str = DEFAULT_HOTKEY_NEW_NOTE
        self.active_backend: str = "local"  # "local" | "cloud"
        self.load()

    def load(self):
        candidate_paths = [
            DEFAULT_CONFIG_PATH,
            USER_CONFIG_PATH,
            _user_data_dir() / "config.local.json",
            APP_DIR / "config.local.json",
            LOCAL_CONFIG_PATH,
        ]
        seen = set()
        for path in candidate_paths:
            if str(path) in seen:
                continue
            seen.add(str(path))
            if path.is_file():
                try:
                    data = json.loads(path.read_text(encoding="utf-8"))
                    if data.get("baseUrl"):
                        self.base_url = str(data["baseUrl"]).rstrip("/")
                    if data.get("apiKey"):
                        self.api_key = str(data["apiKey"]).strip()
                    if data.get("cloudUrl"):
                        self.cloud_url = str(data["cloudUrl"]).rstrip("/")
                    if data.get("cloudApiKey"):
                        self.cloud_api_key = str(data["cloudApiKey"]).strip()
                    if data.get("connectionMode") in ("auto", "local", "cloud"):
                        self.connection_mode = str(data["connectionMode"]).strip().lower()
                    if data.get("cardCount"):
                        self.card_count = int(data["cardCount"])
                    if data.get("language"):
                        self.language = str(data["language"]).strip().lower()
                    if data.get("theme") in ("auto", "light", "dark"):
                        self.theme = str(data["theme"]).strip().lower()
                    if "hotkeyToggle" in data and isinstance(data["hotkeyToggle"], str):
                        self.hotkey_toggle = data["hotkeyToggle"].strip()
                    if "hotkeyNewNote" in data and isinstance(data["hotkeyNewNote"], str):
                        self.hotkey_new_note = data["hotkeyNewNote"].strip()
                except Exception as exc:
                    print(f"[WARN] Could not read {path}: {exc}", file=sys.stderr)

        env_url = os.environ.get("THEBRAIN_API_URL", "").strip()
        if env_url:
            self.base_url = env_url.rstrip("/")
        env_key = os.environ.get("THEBRAIN_API_KEY", "").strip()
        if env_key:
            self.api_key = env_key
        env_cloud_key = os.environ.get("THEBRAIN_CLOUD_API_KEY", "").strip()
        if env_cloud_key:
            self.cloud_api_key = env_cloud_key

        for suffix in ["/mcp", "/api/v2", "/api", "/v2"]:
            if self.base_url.endswith(suffix):
                self.base_url = self.base_url[: -len(suffix)].rstrip("/")
            if self.cloud_url.endswith(suffix):
                self.cloud_url = self.cloud_url[: -len(suffix)].rstrip("/")

    def save(
        self,
        base_url: str,
        api_key: str,
        card_count: int = DEFAULT_CARD_COUNT,
        language: Optional[str] = None,
        cloud_url: Optional[str] = None,
        cloud_api_key: Optional[str] = None,
        connection_mode: Optional[str] = None,
        theme: Optional[str] = None,
        hotkey_toggle: Optional[str] = None,
        hotkey_new_note: Optional[str] = None,
    ):
        base_url = base_url.strip().rstrip("/")
        for suffix in ["/mcp", "/api/v2", "/api", "/v2"]:
            if base_url.endswith(suffix):
                base_url = base_url[: -len(suffix)].rstrip("/")
        self.base_url = base_url or DEFAULT_BASE_URL
        self.api_key = api_key.strip()
        if cloud_url is not None:
            c_url = cloud_url.strip().rstrip("/")
            for suffix in ["/mcp", "/api/v2", "/api", "/v2"]:
                if c_url.endswith(suffix):
                    c_url = c_url[: -len(suffix)].rstrip("/")
            self.cloud_url = c_url or DEFAULT_CLOUD_URL
        if cloud_api_key is not None:
            self.cloud_api_key = cloud_api_key.strip()
        if connection_mode in ("auto", "local", "cloud"):
            self.connection_mode = connection_mode
        self.card_count = max(1, min(MAX_CARD_COUNT, int(card_count)))
        if language in ("auto", "de", "en"):
            self.language = language
        if theme in ("auto", "light", "dark"):
            self.theme = theme
        if hotkey_toggle is not None:
            self.hotkey_toggle = str(hotkey_toggle).strip()
        if hotkey_new_note is not None:
            self.hotkey_new_note = str(hotkey_new_note).strip()

        payload = {
            "baseUrl": self.base_url,
            "apiKey": self.api_key,
            "cloudUrl": self.cloud_url,
            "cloudApiKey": self.cloud_api_key,
            "connectionMode": self.connection_mode,
            "cardCount": self.card_count,
            "language": self.language,
            "theme": self.theme,
            "hotkeyToggle": self.hotkey_toggle,
            "hotkeyNewNote": self.hotkey_new_note,
        }
        LOCAL_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
        LOCAL_CONFIG_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    @staticmethod
    def _mask(k: str) -> str:
        if not k:
            return ""
        if len(k) <= 8:
            return "*" * len(k)
        return f"{k[:4]}…{k[-4:]}"

    def masked_key(self) -> str:
        return self._mask(self.api_key)

    def masked_cloud_key(self) -> str:
        return self._mask(self.cloud_api_key)


CONFIG = AppConfig()


def generate_qr_png_bytes(text: str) -> bytes:
    qr = QrCode.encode_text(text, QrCode.Ecc.MEDIUM)
    border, scale = 4, 8
    size = qr.get_size()
    width = (size + 2 * border) * scale
    rows = []
    for y in range(-border, size + border):
        row = b"".join(bytes([0 if qr.get_module(x, y) else 255]) * scale
                       for x in range(-border, size + border))
        rows.extend([b"\x00" + row] * scale)

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (struct.pack(">I", len(data)) + kind + data
                + struct.pack(">I", zlib.crc32(kind + data)))

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", width, width, 8, 0, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows)))
            + chunk(b"IEND", b""))


class TheBrainApiError(Exception):
    def __init__(self, status: int, message: str, details=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.details = details


def _build_target_url(target: str, path: str) -> str:
    """
    Build the full URL for either 'local' (http://localhost:11524/api/v2/...)
    or 'cloud' (https://api.bra.in/v2/...).
    """
    if target == "cloud":
        # Cloud API uses /v2/... instead of /api/v2/...
        cloud_path = path[4:] if path.startswith("/api/v2/") else path
        return f"{CONFIG.cloud_url}{cloud_path}"
    return f"{CONFIG.base_url}{path}"


def _single_target_request(
    target: str,
    method: str,
    path: str,
    body: bytes = None,
    content_type: str = None,
    timeout: float = 20.0,
) -> tuple[bytes, str]:
    key = CONFIG.cloud_api_key if target == "cloud" else CONFIG.api_key
    if not key:
        if target == "cloud":
            raise TheBrainApiError(
                401,
                "Kein TheBrain Cloud API Key konfiguriert. Bitte in den Einstellungen einen Cloud-Key (https://app.thebrain.com/api-keys) eintragen.",
            )
        raise TheBrainApiError(
            401,
            "Kein TheBrain Local API Key konfiguriert. Bitte in den Einstellungen den Key aus 'TheBrain -> Settings -> User -> Local API' eintragen.",
        )

    url = _build_target_url(target, path)
    headers = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json, */*",
    }
    if content_type:
        headers["Content-Type"] = content_type

    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp_ct = resp.headers.get("Content-Type", "application/octet-stream")
            CONFIG.active_backend = target
            return resp.read(), resp_ct
    except urllib.error.HTTPError as err:
        raw_body = b""
        try:
            raw_body = err.read()
        except Exception:
            pass
        text_body = raw_body.decode("utf-8", errors="replace").strip()
        details = None
        try:
            details = json.loads(text_body)
            if isinstance(details, dict) and details.get("message"):
                text_body = details["message"]
        except Exception:
            pass
        if not text_body:
            text_body = f"HTTP {err.code}: {err.reason}"
        raise TheBrainApiError(err.code, f"[{target.upper()}] {text_body}", details=details)
    except urllib.error.URLError as err:
        server_label = CONFIG.cloud_url if target == "cloud" else CONFIG.base_url
        raise TheBrainApiError(
            503,
            f"TheBrain ({target}) unter {server_label} nicht erreichbar ({err.reason}).",
        )


def test_connection_target(target: str, base_url: str, key: str, timeout: float = 8.0) -> dict:
    """
    Check candidate settings (not yet saved) against one backend by listing
    Quick Thoughts. Returns {target, ok, status, kind, message} where kind is
    one of: ok, noKey, unauthorized, unreachable, error.
    """
    result = {"target": target, "ok": False, "status": 0, "kind": "error", "message": ""}
    if not key:
        result["kind"] = "noKey"
        return result
    base = (base_url or "").rstrip("/")
    path = "/v2/quick-thoughts" if target == "cloud" else "/api/v2/quick-thoughts"
    req = urllib.request.Request(
        f"{base}{path}",
        method="GET",
        headers={"Authorization": f"Bearer {key}", "Accept": "application/json, */*"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read(1)
            result.update(ok=True, status=resp.status, kind="ok")
    except urllib.error.HTTPError as err:
        text_body = ""
        try:
            text_body = err.read().decode("utf-8", errors="replace").strip()
            details = json.loads(text_body)
            if isinstance(details, dict) and details.get("message"):
                text_body = details["message"]
        except Exception:
            pass
        result["status"] = err.code
        result["kind"] = "unauthorized" if err.code in (401, 403) else "error"
        result["message"] = (text_body or f"HTTP {err.code}: {err.reason}")[:200]
    except (urllib.error.URLError, socket.timeout, TimeoutError, ValueError) as err:
        result["kind"] = "unreachable"
        result["message"] = str(getattr(err, "reason", err))[:200]
    return result


def thebrain_request(
    method: str,
    path: str,
    body: bytes = None,
    content_type: str = None,
    timeout: float = 20.0,
) -> tuple[bytes, str]:
    """
    Perform an HTTP request against TheBrain's REST API.
    Supports 'local', 'cloud', or 'auto' (tries local first with fast timeout; if local is offline, falls back to cloud).
    """
    mode = CONFIG.connection_mode
    if mode == "local":
        return _single_target_request("local", method, path, body=body, content_type=content_type, timeout=timeout)
    if mode == "cloud":
        return _single_target_request("cloud", method, path, body=body, content_type=content_type, timeout=timeout)

    # Auto mode: Try local first if local key is configured
    local_err = None
    if CONFIG.api_key:
        try:
            local_timeout = min(timeout, 2.5) if method == "GET" else timeout
            return _single_target_request(
                "local", method, path, body=body, content_type=content_type, timeout=local_timeout
            )
        except TheBrainApiError as err:
            local_err = err
            # Only fallback to cloud if local server is unreachable (503) or returned 5xx
            if err.status not in (502, 503, 504) and not CONFIG.cloud_api_key:
                raise

    if CONFIG.cloud_api_key:
        return _single_target_request("cloud", method, path, body=body, content_type=content_type, timeout=timeout)

    if local_err:
        raise TheBrainApiError(
            local_err.status,
            f"{local_err.message} (Tipp: Hinterlege in den Einstellungen zusätzlich einen Cloud API Key für automatischen Fallback auf api.bra.in)",
            details=local_err.details,
        )

    raise TheBrainApiError(
        401,
        "Weder ein Local API Key noch ein Cloud API Key ist konfiguriert. Bitte in den Einstellungen eintragen.",
    )


def build_multipart_formdata(files: list[dict]) -> tuple[bytes, str]:
    """
    Build a multipart/form-data body for uploading files to POST /api/v2/quick-thoughts/{id}/files.
    Each item in `files` has {"name": filename, "contentType": mime, "data": bytes}.
    """
    boundary = f"----FiveQThoughtsBoundary{uuid.uuid4().hex}"
    chunks = []
    for idx, f in enumerate(files):
        fname = (f.get("name") or f"attachment-{idx + 1}.png").replace('"', "_")
        ctype = f.get("contentType") or mimetypes.guess_type(fname)[0] or "application/octet-stream"
        data = f.get("data") or b""
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="files"; filename="{fname}"\r\n'.encode("utf-8")
        )
        chunks.append(f"Content-Type: {ctype}\r\n\r\n".encode("utf-8"))
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".tiff", ".heic"}
INLINE_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)")


def is_image_file(name: str, content_type: str) -> bool:
    ct = (content_type or "").lower()
    if ct.startswith("image/"):
        return True
    ext = Path(name or "").suffix.lower()
    return ext in IMAGE_EXTENSIONS


def is_pdf_file(name: str, content_type: str) -> bool:
    ct = (content_type or "").split(";", 1)[0].strip().lower()
    if ct == "application/pdf":
        return True
    return Path(name or "").suffix.lower() == ".pdf"


def resolve_file_content_type(
    name: str,
    hint_ct: str = "",
    upstream_ct: str = "",
    raw: Optional[bytes] = None,
) -> str:
    def _usable(ct: str) -> str:
        clean = (ct or "").strip()
        base = clean.split(";", 1)[0].strip().lower()
        if not base or base in ("application/octet-stream", "binary/octet-stream"):
            return ""
        return clean

    for candidate in (hint_ct, upstream_ct):
        val = _usable(candidate)
        if val:
            return val

    guessed = mimetypes.guess_type(name or "")[0]
    if guessed:
        return guessed

    if raw and raw.startswith(b"%PDF-"):
        return "application/pdf"

    return "application/octet-stream"


def build_content_disposition(disposition: str, filename: str) -> str:
    clean_name = Path(filename or "attachment").name.replace("\r", "").replace("\n", "").strip() or "attachment"
    ascii_fallback = re.sub(r"[^A-Za-z0-9._ -]", "_", clean_name).replace('"', "_") or "attachment"
    utf8_encoded = urllib.parse.quote(clean_name, safe="")
    return f'{disposition}; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_encoded}'


def open_file_in_os(raw_bytes: bytes, file_name: str, unique_prefix: str = "") -> str:
    temp_dir = Path(tempfile.gettempdir()) / "FiveQThoughts-Files"
    temp_dir.mkdir(parents=True, exist_ok=True)
    base_name = Path(file_name or "attachment").name
    safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", base_name).strip() or "attachment"
    if unique_prefix:
        short_id = re.sub(r"[^A-Za-z0-9_-]", "", unique_prefix)[:12]
        if short_id:
            target_dir = temp_dir / short_id
            target_dir.mkdir(parents=True, exist_ok=True)
            dest = target_dir / safe_name
        else:
            dest = temp_dir / safe_name
    else:
        dest = temp_dir / safe_name

    # If file is locked (e.g. already open in a PDF viewer on Windows), write to a sibling name
    try:
        dest.write_bytes(raw_bytes)
    except PermissionError:
        stem = dest.stem
        suffix = dest.suffix
        dest = dest.parent / f"{stem}_{uuid.uuid4().hex[:6]}{suffix}"
        dest.write_bytes(raw_bytes)

    sys_name = platform.system()
    if sys_name == "Windows":
        os.startfile(str(dest))  # type: ignore[attr-defined]
    elif sys_name == "Darwin":
        subprocess.Popen(["open", str(dest)])
    else:
        subprocess.Popen(["xdg-open", str(dest)])
    return str(dest)


def enrich_thought_dto(dto: dict) -> dict:
    """
    Enrich a QuickThoughtDto from GET /api/v2/quick-thoughts/{id} with normalized
    inline images and attached images so the frontend can display, copy, and edit them easily.
    """
    thought_id = dto.get("id", "")
    markdown = dto.get("markdown") or ""

    inline_images = []
    for idx, match in enumerate(INLINE_IMAGE_RE.finditer(markdown)):
        alt_text = match.group(1) or ""
        raw_src = match.group(2).strip()
        if " " in raw_src and not raw_src.startswith("data:"):
            raw_src = raw_src.split(" ", 1)[0].strip()

        if raw_src.startswith("data:image/"):
            proxy_url = raw_src
            source_kind = "data"
            file_name = alt_text or f"inline-{idx + 1}.png"
        elif "/images/" in raw_src:
            file_name = urllib.parse.unquote(raw_src.rsplit("/images/", 1)[-1])
            proxy_url = f"/api/proxy/image?thoughtId={urllib.parse.quote(thought_id)}&fileName={urllib.parse.quote(file_name)}"
            source_kind = "inline"
        elif raw_src.startswith("http://") or raw_src.startswith("https://"):
            file_name = Path(urllib.parse.urlparse(raw_src).path).name or f"image-{idx + 1}.png"
            proxy_url = f"/api/proxy/external?url={urllib.parse.quote(raw_src)}"
            source_kind = "external"
        else:
            file_name = Path(urllib.parse.unquote(raw_src)).name
            proxy_url = f"/api/proxy/image?thoughtId={urllib.parse.quote(thought_id)}&fileName={urllib.parse.quote(file_name)}"
            source_kind = "inline"

        inline_images.append(
            {
                "id": f"inline-{idx}",
                "name": alt_text or file_name,
                "fileName": file_name,
                "rawSrc": match.group(2),
                "proxyUrl": proxy_url,
                "sourceKind": source_kind,
                "origin": "inline",
            }
        )

    attached_images = []
    other_files = []
    for f in dto.get("files") or []:
        f_id = f.get("id", "")
        f_name = f.get("name") or "attachment"
        f_ct = f.get("contentType") or ""
        f_size = f.get("byteLength") or 0
        proxy_url = (
            f"/api/proxy/file?thoughtId={urllib.parse.quote(thought_id)}"
            f"&fileId={urllib.parse.quote(f_id)}"
            f"&contentType={urllib.parse.quote(f_ct)}"
            f"&name={urllib.parse.quote(f_name)}"
        )
        entry = {
            "id": f_id,
            "name": f_name,
            "fileName": f_name,
            "byteLength": f_size,
            "contentType": f_ct,
            "proxyUrl": proxy_url,
            "sourceKind": "attachment",
            "origin": "attachment",
        }
        if is_image_file(f_name, f_ct):
            attached_images.append(entry)
        else:
            entry["isPdf"] = is_pdf_file(f_name, f_ct)
            entry["downloadUrl"] = f"{proxy_url}&download=1"
            other_files.append(entry)

    dto["inlineImages"] = inline_images
    dto["attachedImages"] = attached_images
    dto["allImages"] = inline_images + attached_images
    dto["otherFiles"] = other_files
    return dto


_THOUGHT_CACHE_LOCK = threading.Lock()
_THOUGHT_DETAIL_CACHE: dict[str, tuple[str, dict]] = {}
MAX_DETAIL_CACHE_ENTRIES = 300


def _cache_get_thought(thought_id: str, expected_modified_at: Optional[str]) -> Optional[dict]:
    if not expected_modified_at:
        return None
    with _THOUGHT_CACHE_LOCK:
        entry = _THOUGHT_DETAIL_CACHE.get(thought_id)
        if entry and entry[0] == expected_modified_at:
            return entry[1]
    return None


def _cache_put_thought(dto: dict) -> None:
    tid = dto.get("id")
    mod = dto.get("modifiedAt") or ""
    if not tid or not mod:
        return
    with _THOUGHT_CACHE_LOCK:
        if tid in _THOUGHT_DETAIL_CACHE:
            _THOUGHT_DETAIL_CACHE.pop(tid, None)
        _THOUGHT_DETAIL_CACHE[tid] = (mod, dto)
        while len(_THOUGHT_DETAIL_CACHE) > MAX_DETAIL_CACHE_ENTRIES:
            oldest_key = next(iter(_THOUGHT_DETAIL_CACHE))
            _THOUGHT_DETAIL_CACHE.pop(oldest_key, None)


def invalidate_thought_cache(thought_id: Optional[str] = None) -> None:
    with _THOUGHT_CACHE_LOCK:
        if thought_id is None:
            _THOUGHT_DETAIL_CACHE.clear()
        else:
            _THOUGHT_DETAIL_CACHE.pop(thought_id, None)


def _compute_summaries_signature(summaries: list[dict]) -> str:
    h = hashlib.sha1()
    for s in summaries:
        part = f"{s.get('id')}:{s.get('modifiedAt')}:{s.get('fileCount')}:{s.get('linkCount')}:{s.get('title') or ''}\n"
        h.update(part.encode("utf-8", errors="ignore"))
    return f"{len(summaries)}#{h.hexdigest()}"


def fetch_single_thought(
    thought_id: str,
    expected_modified_at: Optional[str] = None,
    bypass_cache: bool = False,
) -> dict:
    if not bypass_cache:
        cached = _cache_get_thought(thought_id, expected_modified_at)
        if cached is not None:
            return cached
    raw, _ = thebrain_request("GET", f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}")
    dto = enrich_thought_dto(json.loads(raw.decode("utf-8")))
    _cache_put_thought(dto)
    return dto


def fetch_details_for_items(items: list[dict]) -> list[dict]:
    """Fetch full QuickThought details for an ordered list of summary/item dicts, using the detail cache."""
    valid_items = [item for item in items if isinstance(item, dict) and item.get("id")]
    if not valid_items:
        return []

    details_by_id: dict[str, dict] = {}
    to_fetch: list[dict] = []
    for item in valid_items:
        tid = str(item["id"])
        cached = _cache_get_thought(tid, item.get("modifiedAt"))
        if cached is not None:
            details_by_id[tid] = cached
        else:
            to_fetch.append(item)

    if to_fetch:
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(to_fetch))) as pool:
            future_map = {
                pool.submit(fetch_single_thought, str(item["id"]), item.get("modifiedAt"), True): item
                for item in to_fetch
            }
            for fut in concurrent.futures.as_completed(future_map):
                item = future_map[fut]
                tid = str(item["id"])
                try:
                    details_by_id[tid] = fut.result()
                except Exception as exc:
                    details_by_id[tid] = enrich_thought_dto(
                        {
                            "id": tid,
                            "title": item.get("title"),
                            "markdown": item.get("preview") or "",
                            "deviceName": item.get("deviceName"),
                            "capturedAt": item.get("capturedAt"),
                            "createdAt": item.get("createdAt"),
                            "modifiedAt": item.get("modifiedAt"),
                            "links": [],
                            "files": [],
                            "error": str(exc),
                        }
                    )

    return [details_by_id[str(item["id"])] for item in valid_items if str(item["id"]) in details_by_id]


def fetch_summaries_only(limit: int = DEFAULT_CARD_COUNT, offset: int = 0) -> dict:
    """Lightweight poll endpoint to check if any Quick Thoughts changed."""
    raw, _ = thebrain_request("GET", "/api/v2/quick-thoughts")
    summaries = json.loads(raw.decode("utf-8"))
    if not isinstance(summaries, list):
        summaries = []
    safe_offset = max(0, offset)
    safe_limit = max(1, min(MAX_CARD_COUNT, limit))
    page_slice = summaries[safe_offset : safe_offset + safe_limit]
    return {
        "totalCount": len(summaries),
        "offset": safe_offset,
        "limit": safe_limit,
        "signature": _compute_summaries_signature(summaries),
        "topSummaries": page_slice,
        "activeBackend": CONFIG.active_backend,
    }


def fetch_top_thoughts(limit: int = DEFAULT_CARD_COUNT, offset: int = 0) -> dict:
    raw, _ = thebrain_request("GET", "/api/v2/quick-thoughts")
    summaries = json.loads(raw.decode("utf-8"))
    if not isinstance(summaries, list):
        summaries = []

    if limit <= 0:
        return {
            "totalCount": len(summaries),
            "offset": 0,
            "limit": 0,
            "signature": _compute_summaries_signature(summaries),
            "cards": [],
            "allSummaries": summaries,
            "activeBackend": CONFIG.active_backend,
        }

    safe_limit = max(1, min(MAX_CARD_COUNT, limit))
    safe_offset = max(0, offset)
    if safe_offset >= len(summaries) and summaries:
        safe_offset = ((len(summaries) - 1) // safe_limit) * safe_limit

    page_summaries = summaries[safe_offset : safe_offset + safe_limit]
    ordered_cards = fetch_details_for_items(page_summaries)
    return {
        "totalCount": len(summaries),
        "offset": safe_offset,
        "limit": safe_limit,
        "signature": _compute_summaries_signature(summaries),
        "cards": ordered_cards,
        "allSummaries": summaries,
        "activeBackend": CONFIG.active_backend,
    }


def parse_data_uri_files(attachments: list[dict]) -> list[dict]:
    """Convert frontend base64/dataUrl attachment objects into raw bytes for multipart upload."""
    parsed = []
    for idx, att in enumerate(attachments or []):
        data_url = att.get("dataUrl") or ""
        name = att.get("name") or f"Clipboard-{idx + 1}.png"
        content_type = att.get("contentType") or "image/png"
        if data_url.startswith("data:"):
            header, b64_part = data_url.split(",", 1)
            if ";" in header and ":" in header:
                content_type = header.split(":", 1)[1].split(";", 1)[0] or content_type
            raw_bytes = base64.b64decode(b64_part)
        else:
            raw_bytes = base64.b64decode(data_url)
        parsed.append({"name": name, "contentType": content_type, "data": raw_bytes})
    return parsed


def create_quick_thought(markdown: str, links: list, attachments: list) -> dict:
    """Create a new Quick Thought via POST /api/v2/quick-thoughts and upload any attached files."""
    payload = {
        "markdown": markdown or "",
        "links": links or [],
    }
    raw_resp, _ = thebrain_request(
        "POST",
        "/api/v2/quick-thoughts",
        body=json.dumps(payload).encode("utf-8"),
        content_type="application/json",
    )
    dto = json.loads(raw_resp.decode("utf-8"))
    thought_id = dto.get("id")

    files_to_upload = parse_data_uri_files(attachments)
    if thought_id and files_to_upload:
        mp_body, mp_ct = build_multipart_formdata(files_to_upload)
        thebrain_request(
            "POST",
            f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files",
            body=mp_body,
            content_type=mp_ct,
            timeout=60.0,
        )
        dto = fetch_single_thought(thought_id)
        return dto

    return enrich_thought_dto(dto)


def update_quick_thought(
    thought_id: str,
    markdown: str,
    links: list,
    new_attachments: list = None,
    delete_file_ids: list = None,
) -> dict:
    """Update an existing Quick Thought via PATCH /api/v2/quick-thoughts/{id} and manage its files."""
    payload = {"markdown": markdown}
    if links is not None:
        payload["links"] = links

    thebrain_request(
        "PATCH",
        f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}",
        body=json.dumps(payload).encode("utf-8"),
        content_type="application/json",
    )

    for fid in delete_file_ids or []:
        if fid:
            thebrain_request(
                "DELETE",
                f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files/{urllib.parse.quote(fid)}",
            )

    files_to_upload = parse_data_uri_files(new_attachments or [])
    if files_to_upload:
        mp_body, mp_ct = build_multipart_formdata(files_to_upload)
        thebrain_request(
            "POST",
            f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files",
            body=mp_body,
            content_type=mp_ct,
            timeout=60.0,
        )

    return fetch_single_thought(thought_id)


# ---------------------------------------------------------------------------
# Transfer Quick Thought to Brain (Local & Cloud API v2)
# ---------------------------------------------------------------------------


def build_single_file_multipart(
    file_name: str,
    content_type: str,
    data: bytes,
    field_name: str = "file",
) -> tuple[bytes, str]:
    """Build a multipart/form-data body for POST /api/v2/attachments/{brainId}/{thoughtId}/file."""
    boundary = f"----FiveQBrainUpload{uuid.uuid4().hex}"
    fname = (file_name or "attachment.bin").replace('"', "_")
    ctype = content_type or mimetypes.guess_type(fname)[0] or "application/octet-stream"
    chunks = [
        f"--{boundary}\r\n".encode("utf-8"),
        f'Content-Disposition: form-data; name="{field_name}"; filename="{fname}"\r\n'.encode("utf-8"),
        f"Content-Type: {ctype}\r\n\r\n".encode("utf-8"),
        data or b"",
        b"\r\n",
        f"--{boundary}--\r\n".encode("utf-8"),
    ]
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def _thebrain_json(
    method: str,
    path: str,
    payload: Optional[dict] = None,
    timeout: float = 20.0,
):
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    ct = "application/json" if payload is not None else None
    raw, _ = thebrain_request(method, path, body=body, content_type=ct, timeout=timeout)
    if not raw or not raw.strip():
        return None
    return json.loads(raw.decode("utf-8"))


def fetch_brains_and_app_state() -> dict:
    """List accessible Brains and, when Local API is reachable, current desktop AppState."""
    brains = _thebrain_json("GET", "/api/v2/brains", timeout=15.0) or []
    app_state = None
    if CONFIG.connection_mode != "cloud" and CONFIG.api_key:
        try:
            raw, _ = _single_target_request("local", "GET", "/api/app/state", timeout=2.0)
            if raw and raw.strip():
                app_state = json.loads(raw.decode("utf-8"))
        except Exception:
            app_state = None
    return {
        "brains": brains,
        "appState": app_state,
        "activeBackend": CONFIG.active_backend,
        "isLocal": CONFIG.active_backend == "local" or app_state is not None,
    }


def fetch_brain_metadata(brain_id: str, home_thought_id: str = "") -> dict:
    """Fetch pinned thoughts, types, tags, and optional home thought for a Brain."""
    bid = urllib.parse.quote(brain_id, safe="")

    def _safe_get(subpath: str):
        try:
            return _thebrain_json("GET", subpath, timeout=15.0)
        except Exception:
            return None

    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        f_pins = pool.submit(_safe_get, f"/api/v2/thoughts/{bid}/pins")
        f_types = pool.submit(_safe_get, f"/api/v2/thoughts/{bid}/types")
        f_tags = pool.submit(_safe_get, f"/api/v2/thoughts/{bid}/tags")
        f_home = (
            pool.submit(_safe_get, f"/api/v2/thoughts/{bid}/{urllib.parse.quote(home_thought_id, safe='')}")
            if home_thought_id
            else None
        )
        pins = f_pins.result() or []
        types = f_types.result() or []
        tags = f_tags.result() or []
        home_thought = f_home.result() if f_home else None

    return {
        "brainId": brain_id,
        "pins": pins,
        "types": types,
        "tags": tags,
        "homeThought": home_thought,
    }


def search_brain_thoughts(brain_id: str, query_text: str, max_results: int = 15) -> list[dict]:
    """Search thoughts by name in a specific Brain."""
    q = (query_text or "").strip()
    if not q:
        return []
    bid = urllib.parse.quote(brain_id, safe="")
    qs = urllib.parse.urlencode(
        {
            "queryText": q,
            "maxResults": max(1, min(int(max_results), 30)),
            "onlySearchThoughtNames": "true",
        }
    )
    raw = _thebrain_json("GET", f"/api/v2/search/{bid}?{qs}", timeout=15.0) or []
    seen = set()
    results = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        st = item.get("sourceThought") or {}
        tid = st.get("id")
        if not tid or tid in seen:
            continue
        # Only normal/event thoughts (skip system/type/tag if kind present and not 1/3)
        kind = st.get("kind")
        if kind is not None and kind not in (1, 3):
            continue
        seen.add(tid)
        results.append(
            {
                "id": tid,
                "name": st.get("name") or item.get("name") or "",
                "label": st.get("label") or "",
            }
        )
    return results


def activate_thought_locally(brain_id: str, thought_id: str) -> bool:
    """Activate a Thought in TheBrain Desktop via Local API (best-effort)."""
    if CONFIG.connection_mode == "cloud" or not CONFIG.api_key:
        return False
    try:
        bid = urllib.parse.quote(brain_id, safe="")
        tid = urllib.parse.quote(thought_id, safe="")
        _single_target_request("local", "POST", f"/api/app/brain/{bid}/thought/{tid}/activate", timeout=2.5)
        return True
    except Exception:
        return False


def transfer_quick_thought_to_brain(payload: dict) -> dict:
    """Transfer a Quick Thought (title, label, markdown, links, attachments, type, tags) into a Brain."""
    qt_id = str(payload.get("quickThoughtId") or "").strip()
    brain_id = str(payload.get("brainId") or "").strip()
    target_thought_id = str(payload.get("targetThoughtId") or "").strip()
    name = str(payload.get("name") or "").strip()
    label = str(payload.get("label") or "").strip()
    type_id = str(payload.get("typeId") or "").strip() or None
    new_type_name = str(payload.get("newTypeName") or "").strip()
    tag_ids = [str(t).strip() for t in (payload.get("tagIds") or []) if str(t).strip()]
    new_tag_names = [str(t).strip() for t in (payload.get("newTagNames") or []) if str(t).strip()]
    delete_after = bool(payload.get("deleteAfter", True))
    activate_after = bool(payload.get("activateAfter", True))
    try:
        relation = int(payload.get("relation", 1))
    except (TypeError, ValueError):
        relation = 1

    if not qt_id:
        raise TheBrainApiError(400, "quickThoughtId fehlt.")
    if not brain_id:
        raise TheBrainApiError(400, "Kein Ziel-Brain ausgewählt.")
    if not name:
        raise TheBrainApiError(400, "Thought-Name darf nicht leer sein.")
    if relation in (1, 2, 3, 4) and not target_thought_id:
        raise TheBrainApiError(400, "Bitte einen Ziel-Thought auswählen oder 'Unverknüpft' wählen.")

    bid = urllib.parse.quote(brain_id, safe="")
    qt = fetch_single_thought(qt_id)
    warnings = []

    # 1. Resolve or create Thought Type
    effective_type_id = type_id
    if not effective_type_id and new_type_name:
        try:
            existing_types = _thebrain_json("GET", f"/api/v2/thoughts/{bid}/types", timeout=15.0) or []
            match = next(
                (t for t in existing_types if (t.get("name") or "").strip().lower() == new_type_name.lower()),
                None,
            )
            if match:
                effective_type_id = match.get("id")
            else:
                created_type = _thebrain_json(
                    "POST",
                    f"/api/v2/thoughts/{bid}",
                    {"name": new_type_name, "kind": 2, "acType": 0},
                    timeout=15.0,
                )
                effective_type_id = (created_type or {}).get("id")
        except Exception as exc:
            warnings.append(f"Type '{new_type_name}' konnte nicht angelegt werden: {exc}")

    # 2. Resolve or create Tags
    final_tag_ids = list(dict.fromkeys(tag_ids))
    if new_tag_names:
        try:
            existing_tags = _thebrain_json("GET", f"/api/v2/thoughts/{bid}/tags", timeout=15.0) or []
            for raw_tag in new_tag_names:
                match = next(
                    (t for t in existing_tags if (t.get("name") or "").strip().lower() == raw_tag.lower()),
                    None,
                )
                if match and match.get("id"):
                    if match["id"] not in final_tag_ids:
                        final_tag_ids.append(match["id"])
                else:
                    created_tag = _thebrain_json(
                        "POST",
                        f"/api/v2/thoughts/{bid}",
                        {"name": raw_tag, "kind": 4, "acType": 0},
                        timeout=15.0,
                    )
                    if created_tag and created_tag.get("id"):
                        final_tag_ids.append(created_tag["id"])
        except Exception as exc:
            warnings.append(f"Tags konnten nicht vollständig angelegt werden: {exc}")

    # 3. Create Thought in Brain
    create_body = {
        "name": name,
        "label": label if label else None,
        "kind": 1,
        "acType": 0,
        "typeId": effective_type_id,
    }
    if relation in (1, 2, 3, 4) and target_thought_id:
        create_body["sourceThoughtId"] = target_thought_id
        create_body["relation"] = relation

    created = _thebrain_json("POST", f"/api/v2/thoughts/{bid}", create_body, timeout=20.0) or {}
    new_thought_id = created.get("id")
    if not new_thought_id:
        raise TheBrainApiError(500, "TheBrain API hat keine Thought-ID zurückgegeben.")
    ntid = urllib.parse.quote(new_thought_id, safe="")

    # 4. Write Markdown Note (if any)
    markdown = (qt.get("markdown") or "").strip()
    if markdown:
        try:
            _thebrain_json(
                "POST",
                f"/api/v2/notes/{bid}/{ntid}/update",
                {"markdown": qt.get("markdown") or ""},
                timeout=25.0,
            )
        except Exception as exc:
            warnings.append(f"Notiz konnte nicht übertragen werden: {exc}")

    # 5. Attach Links
    for link in qt.get("links") or []:
        url = (link.get("url") or "").strip()
        if not url:
            continue
        link_name = (link.get("title") or "").strip() or url
        params = urllib.parse.urlencode({"url": url, "name": link_name})
        try:
            thebrain_request("POST", f"/api/v2/attachments/{bid}/{ntid}/url?{params}", timeout=20.0)
        except TheBrainApiError as api_err:
            if api_err.status != 409:
                warnings.append(f"Link '{url}' konnte nicht angehängt werden: {api_err.message}")
        except Exception as exc:
            warnings.append(f"Link '{url}' konnte nicht angehängt werden: {exc}")

    # 6. Transfer File Attachments (and non-data-URI inline images)
    uploaded_names = set()
    for f in qt.get("files") or []:
        fid = f.get("id") or ""
        fname = f.get("name") or "attachment.bin"
        if not fid:
            continue
        try:
            raw_bytes, ct = thebrain_request(
                "GET",
                f"/api/v2/quick-thoughts/{urllib.parse.quote(qt_id)}/files/{urllib.parse.quote(fid)}",
                timeout=30.0,
            )
            mp_body, mp_ct = build_single_file_multipart(fname, f.get("contentType") or ct, raw_bytes)
            thebrain_request(
                "POST",
                f"/api/v2/attachments/{bid}/{ntid}/file",
                body=mp_body,
                content_type=mp_ct,
                timeout=60.0,
            )
            uploaded_names.add(fname)
        except Exception as exc:
            warnings.append(f"Anhang '{fname}' konnte nicht übertragen werden: {exc}")

    for img in qt.get("inlineImages") or []:
        if img.get("isDataUri") or img.get("isExternal"):
            continue
        fname = img.get("name") or ""
        if not fname or fname in uploaded_names:
            continue
        try:
            raw_bytes, ct = thebrain_request(
                "GET",
                f"/api/v2/quick-thoughts/{urllib.parse.quote(qt_id)}/images/{urllib.parse.quote(fname)}",
                timeout=30.0,
            )
            mp_body, mp_ct = build_single_file_multipart(fname, ct, raw_bytes)
            thebrain_request(
                "POST",
                f"/api/v2/attachments/{bid}/{ntid}/file",
                body=mp_body,
                content_type=mp_ct,
                timeout=60.0,
            )
            uploaded_names.add(fname)
        except Exception as exc:
            warnings.append(f"Inline-Grafik '{fname}' konnte nicht übertragen werden: {exc}")

    # 7. Link Tags
    for tag_id in final_tag_ids:
        try:
            _thebrain_json(
                "POST",
                f"/api/v2/links/{bid}",
                {"thoughtIdA": tag_id, "thoughtIdB": new_thought_id, "relation": 1},
                timeout=15.0,
            )
        except Exception as exc:
            warnings.append(f"Tag konnte nicht verknüpft werden: {exc}")

    # 8. Optionally delete Quick Thought
    deleted_qt = False
    if delete_after:
        try:
            thebrain_request("DELETE", f"/api/v2/quick-thoughts/{urllib.parse.quote(qt_id)}", timeout=15.0)
            _cache_delete_thought(qt_id)
            deleted_qt = True
        except Exception as exc:
            warnings.append(f"Quick Thought konnte nach Übertragung nicht gelöscht werden: {exc}")

    # 9. Optionally activate in TheBrain Desktop (local API only)
    activated = False
    if activate_after:
        activated = activate_thought_locally(brain_id, new_thought_id)

    return {
        "ok": True,
        "brainId": brain_id,
        "thoughtId": new_thought_id,
        "thoughtName": name,
        "deletedQuickThought": deleted_qt,
        "activated": activated,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Local Autosave Draft Store (with 24h Trash retention)
# ---------------------------------------------------------------------------

_DRAFT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,96}$")


def _utc_now() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc)


def _utc_now_iso() -> str:
    return _utc_now().replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_iso_utc(raw: Optional[str]) -> Optional[datetime.datetime]:
    if not raw or not isinstance(raw, str):
        return None
    try:
        s = raw.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        dt = datetime.datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def _sanitize_draft_id(raw: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "_", (raw or "").strip())
    if not cleaned:
        cleaned = f"draft_{uuid.uuid4().hex[:16]}"
    return cleaned[:96]


class DraftStore:
    """Thread-safe local file-backed draft store with 24h trash retention."""

    def __init__(self, base_dir: Path, trash_ttl_seconds: int = DRAFT_TRASH_TTL_SECONDS):
        self.base_dir = base_dir
        self.trash_ttl_seconds = trash_ttl_seconds
        self._lock = threading.Lock()

    def _ensure_dir(self) -> None:
        self.base_dir.mkdir(parents=True, exist_ok=True)

    def _json_path(self, draft_id: str) -> Path:
        if not _DRAFT_ID_RE.match(draft_id):
            raise ValueError("Invalid draft ID")
        return self.base_dir / f"{draft_id}.json"

    def _files_dir(self, draft_id: str) -> Path:
        if not _DRAFT_ID_RE.match(draft_id):
            raise ValueError("Invalid draft ID")
        return self.base_dir / f"{draft_id}_files"

    def _delete_files_unlocked(self, draft_id: str) -> None:
        jp = self._json_path(draft_id)
        fd = self._files_dir(draft_id)
        try:
            if jp.exists():
                jp.unlink()
        except Exception:
            pass
        try:
            if fd.exists():
                shutil.rmtree(fd, ignore_errors=True)
        except Exception:
            pass

    def _read_raw_unlocked(self, draft_id: str) -> Optional[dict]:
        jp = self._json_path(draft_id)
        if not jp.is_file():
            return None
        try:
            return json.loads(jp.read_text(encoding="utf-8"))
        except Exception:
            return None

    def _write_raw_unlocked(self, draft_id: str, data: dict) -> None:
        self._ensure_dir()
        jp = self._json_path(draft_id)
        tmp = jp.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(str(tmp), str(jp))

    def _is_expired_trash(self, data: dict, now: Optional[datetime.datetime] = None) -> bool:
        if data.get("status") != "deleted":
            return False
        deleted_dt = _parse_iso_utc(data.get("deletedAt"))
        if deleted_dt is None:
            return False
        ref_now = now or _utc_now()
        return (ref_now - deleted_dt).total_seconds() >= self.trash_ttl_seconds

    def purge_expired_unlocked(self) -> int:
        if not self.base_dir.is_dir():
            return 0
        now = _utc_now()
        removed = 0
        for jp in list(self.base_dir.glob("*.json")):
            draft_id = jp.stem
            if not _DRAFT_ID_RE.match(draft_id):
                continue
            data = self._read_raw_unlocked(draft_id)
            if data is None:
                continue
            if self._is_expired_trash(data, now=now):
                self._delete_files_unlocked(draft_id)
                removed += 1
        return removed

    def _public_summary(self, data: dict) -> dict:
        draft_id = data["id"]
        attachments_meta = []
        for att in data.get("stagedAttachments") or []:
            att_id = att.get("id") or ""
            ct = att.get("contentType") or "application/octet-stream"
            attachments_meta.append({
                "id": att_id,
                "name": att.get("name") or "file",
                "contentType": ct,
                "byteLength": att.get("byteLength") or 0,
                "proxyUrl": f"/api/drafts/{urllib.parse.quote(draft_id)}/files/{urllib.parse.quote(att_id)}" if att_id else "",
            })
        expires_at = None
        if data.get("status") == "deleted":
            deleted_dt = _parse_iso_utc(data.get("deletedAt"))
            if deleted_dt is not None:
                exp = deleted_dt + datetime.timedelta(seconds=self.trash_ttl_seconds)
                expires_at = exp.replace(microsecond=0).isoformat().replace("+00:00", "Z")
        return {
            "id": draft_id,
            "kind": data.get("kind") or ("edit" if data.get("thoughtId") else "new"),
            "thoughtId": data.get("thoughtId") or None,
            "status": data.get("status") or "draft",
            "title": data.get("title") or "",
            "markdown": data.get("markdown") or "",
            "links": data.get("links") or [],
            "deletedFileIds": data.get("deletedFileIds") or [],
            "stagedAttachments": attachments_meta,
            "attachmentCount": len(attachments_meta),
            "baseMarkdown": data.get("baseMarkdown") if "baseMarkdown" in data else None,
            "baseModifiedAt": data.get("baseModifiedAt") or None,
            "lastError": data.get("lastError") or None,
            "createdAt": data.get("createdAt") or "",
            "updatedAt": data.get("updatedAt") or "",
            "deletedAt": data.get("deletedAt") or None,
            "expiresAt": expires_at,
        }

    def list_drafts(self) -> dict:
        with self._lock:
            self.purge_expired_unlocked()
            drafts = []
            trashed = []
            if self.base_dir.is_dir():
                for jp in self.base_dir.glob("*.json"):
                    draft_id = jp.stem
                    if not _DRAFT_ID_RE.match(draft_id):
                        continue
                    data = self._read_raw_unlocked(draft_id)
                    if not data or not isinstance(data, dict):
                        continue
                    data.setdefault("id", draft_id)
                    summary = self._public_summary(data)
                    if summary["status"] == "deleted":
                        trashed.append(summary)
                    else:
                        drafts.append(summary)
            drafts.sort(key=lambda d: d.get("updatedAt") or "", reverse=True)
            trashed.sort(key=lambda d: d.get("deletedAt") or d.get("updatedAt") or "", reverse=True)
            return {
                "drafts": drafts,
                "trashed": trashed,
                "trashTtlHours": int(self.trash_ttl_seconds // 3600),
            }

    def get_draft(self, draft_id: str, include_data_urls: bool = True) -> Optional[dict]:
        with self._lock:
            self.purge_expired_unlocked()
            if not _DRAFT_ID_RE.match(draft_id):
                return None
            data = self._read_raw_unlocked(draft_id)
            if not data:
                return None
            data.setdefault("id", draft_id)
            out = self._public_summary(data)
            if include_data_urls:
                fdir = self._files_dir(draft_id)
                enriched_atts = []
                for att in data.get("stagedAttachments") or []:
                    att_id = att.get("id") or ""
                    fname = att.get("fileName") or f"{att_id}.bin"
                    ct = att.get("contentType") or "application/octet-stream"
                    fpath = fdir / fname
                    data_url = ""
                    byte_len = att.get("byteLength") or 0
                    if fpath.is_file():
                        raw = fpath.read_bytes()
                        byte_len = len(raw)
                        b64 = base64.b64encode(raw).decode("ascii")
                        data_url = f"data:{ct};base64,{b64}"
                    enriched_atts.append({
                        "id": att_id,
                        "name": att.get("name") or "file",
                        "contentType": ct,
                        "byteLength": byte_len,
                        "dataUrl": data_url,
                        "proxyUrl": f"/api/drafts/{urllib.parse.quote(draft_id)}/files/{urllib.parse.quote(att_id)}" if att_id else "",
                    })
                out["stagedAttachments"] = enriched_atts
            return out

    def read_attachment_bytes(self, draft_id: str, att_id: str) -> Optional[tuple[bytes, str, str]]:
        with self._lock:
            if not _DRAFT_ID_RE.match(draft_id) or not _DRAFT_ID_RE.match(att_id):
                return None
            data = self._read_raw_unlocked(draft_id)
            if not data:
                return None
            for att in data.get("stagedAttachments") or []:
                if att.get("id") == att_id:
                    fname = att.get("fileName") or f"{att_id}.bin"
                    fpath = self._files_dir(draft_id) / fname
                    if not fpath.is_file():
                        return None
                    return (
                        fpath.read_bytes(),
                        att.get("contentType") or "application/octet-stream",
                        att.get("name") or "file",
                    )
            return None

    def upsert_draft(self, payload: dict) -> dict:
        with self._lock:
            self.purge_expired_unlocked()
            thought_id = (payload.get("thoughtId") or "").strip() or None
            kind = "edit" if thought_id else (payload.get("kind") or "new")
            raw_id = (payload.get("id") or "").strip()
            if not raw_id:
                if thought_id:
                    raw_id = f"edit_{_sanitize_draft_id(thought_id)}"
                else:
                    raw_id = f"new_{uuid.uuid4().hex[:16]}"
            draft_id = _sanitize_draft_id(raw_id)

            existing = self._read_raw_unlocked(draft_id) or {}
            now_iso = _utc_now_iso()

            # Handle staged attachments: persist new dataUrls to disk, keep existing ones
            incoming_atts = payload.get("stagedAttachments")
            if incoming_atts is None:
                persisted_atts = existing.get("stagedAttachments") or []
            else:
                fdir = self._files_dir(draft_id)
                existing_by_id = {a.get("id"): a for a in (existing.get("stagedAttachments") or []) if a.get("id")}
                persisted_atts = []
                kept_files = set()

                for idx, att in enumerate(incoming_atts):
                    if not isinstance(att, dict):
                        continue
                    att_id = _sanitize_draft_id(att.get("id") or f"att_{idx}_{uuid.uuid4().hex[:8]}")
                    name = att.get("name") or "file"
                    ct = att.get("contentType") or "application/octet-stream"
                    data_url = att.get("dataUrl") or ""
                    fname = f"{att_id}.bin"

                    if data_url and "," in data_url:
                        header, b64_part = data_url.split(",", 1)
                        if header.startswith("data:") and ";base64" in header:
                            extracted_ct = header[5:].split(";", 1)[0]
                            if extracted_ct:
                                ct = extracted_ct
                        raw_bytes = base64.b64decode(b64_part)
                        fdir.mkdir(parents=True, exist_ok=True)
                        (fdir / fname).write_bytes(raw_bytes)
                        byte_len = len(raw_bytes)
                        kept_files.add(fname)
                        persisted_atts.append({
                            "id": att_id,
                            "name": name,
                            "contentType": ct,
                            "byteLength": byte_len,
                            "fileName": fname,
                        })
                    elif att_id in existing_by_id:
                        prev = existing_by_id[att_id]
                        prev_fname = prev.get("fileName") or fname
                        if (fdir / prev_fname).is_file():
                            kept_files.add(prev_fname)
                            persisted_atts.append({
                                "id": att_id,
                                "name": name,
                                "contentType": ct or prev.get("contentType") or "application/octet-stream",
                                "byteLength": prev.get("byteLength") or 0,
                                "fileName": prev_fname,
                            })

                # Clean up orphaned attachment files
                if fdir.is_dir():
                    for p in list(fdir.iterdir()):
                        if p.is_file() and p.name not in kept_files:
                            try:
                                p.unlink()
                            except Exception:
                                pass
                    if not kept_files:
                        try:
                            fdir.rmdir()
                        except Exception:
                            pass

            markdown = payload.get("markdown") if "markdown" in payload else (existing.get("markdown") or "")
            links = payload.get("links") if "links" in payload else (existing.get("links") or [])
            deleted_file_ids = (
                payload.get("deletedFileIds")
                if "deletedFileIds" in payload
                else (existing.get("deletedFileIds") or [])
            )
            title = payload.get("title") if "title" in payload else (existing.get("title") or "")
            base_markdown = (
                payload.get("baseMarkdown")
                if "baseMarkdown" in payload
                else existing.get("baseMarkdown")
            )
            base_modified_at = (
                payload.get("baseModifiedAt")
                if "baseModifiedAt" in payload
                else existing.get("baseModifiedAt")
            )
            last_error = (
                payload.get("lastError")
                if "lastError" in payload
                else existing.get("lastError")
            )

            record = {
                "id": draft_id,
                "kind": kind,
                "thoughtId": thought_id,
                "status": "draft",
                "title": title,
                "markdown": markdown,
                "links": links,
                "deletedFileIds": deleted_file_ids,
                "stagedAttachments": persisted_atts,
                "baseMarkdown": base_markdown,
                "baseModifiedAt": base_modified_at,
                "lastError": last_error,
                "createdAt": existing.get("createdAt") or now_iso,
                "updatedAt": now_iso,
                "deletedAt": None,
            }
            self._write_raw_unlocked(draft_id, record)
            return self._public_summary(record)

    def trash_draft(self, draft_id: str) -> Optional[dict]:
        with self._lock:
            self.purge_expired_unlocked()
            if not _DRAFT_ID_RE.match(draft_id):
                return None
            data = self._read_raw_unlocked(draft_id)
            if not data:
                return None
            now_iso = _utc_now_iso()
            data["status"] = "deleted"
            data["deletedAt"] = now_iso
            data["updatedAt"] = now_iso
            self._write_raw_unlocked(draft_id, data)
            return self._public_summary(data)

    def backup_deleted_thought(self, dto: dict, raw_attachments: Optional[list[dict]] = None) -> dict:
        """Save a deleted Quick Thought into the 24h trash so it can be restored."""
        with self._lock:
            self.purge_expired_unlocked()
            thought_id = (dto.get("id") or "").strip() or uuid.uuid4().hex[:12]
            draft_id = _sanitize_draft_id(f"del_{thought_id[:48]}_{uuid.uuid4().hex[:6]}")
            now_iso = _utc_now_iso()

            fdir = self._files_dir(draft_id)
            persisted_atts = []
            for idx, att in enumerate(raw_attachments or []):
                raw_bytes = att.get("bytes")
                if not isinstance(raw_bytes, (bytes, bytearray)):
                    continue
                att_id = _sanitize_draft_id(f"att_{idx}_{uuid.uuid4().hex[:6]}")
                fname = f"{att_id}.bin"
                fdir.mkdir(parents=True, exist_ok=True)
                (fdir / fname).write_bytes(bytes(raw_bytes))
                persisted_atts.append({
                    "id": att_id,
                    "name": att.get("name") or "file",
                    "contentType": att.get("contentType") or "application/octet-stream",
                    "byteLength": len(raw_bytes),
                    "fileName": fname,
                })

            markdown = dto.get("markdown") or dto.get("noteText") or ""
            links = dto.get("links") or []
            title = (dto.get("title") or "").strip()
            if not title and markdown.strip():
                first_line = next((l.strip() for l in markdown.splitlines() if l.strip()), "")
                title = re.sub(r"^#+\s*", "", first_line)[:80]

            record = {
                "id": draft_id,
                "kind": "deleted_thought",
                "thoughtId": thought_id,
                "status": "deleted",
                "title": title,
                "markdown": markdown,
                "links": links,
                "deletedFileIds": [],
                "stagedAttachments": persisted_atts,
                "baseMarkdown": None,
                "baseModifiedAt": dto.get("modifiedAt") or dto.get("capturedAt") or None,
                "lastError": None,
                "createdAt": now_iso,
                "updatedAt": now_iso,
                "deletedAt": now_iso,
            }
            self._write_raw_unlocked(draft_id, record)
            return self._public_summary(record)

    def restore_draft(self, draft_id: str) -> Optional[dict]:
        with self._lock:
            self.purge_expired_unlocked()
            if not _DRAFT_ID_RE.match(draft_id):
                return None
            data = self._read_raw_unlocked(draft_id)
            if not data:
                return None
            now_iso = _utc_now_iso()
            data["status"] = "draft"
            data["deletedAt"] = None
            data["updatedAt"] = now_iso
            self._write_raw_unlocked(draft_id, data)
            return self._public_summary(data)

    def delete_permanent(self, draft_id: str) -> bool:
        with self._lock:
            if not _DRAFT_ID_RE.match(draft_id):
                return False
            existed = self._json_path(draft_id).is_file() or self._files_dir(draft_id).is_dir()
            self._delete_files_unlocked(draft_id)
            return existed

    def empty_trash(self) -> int:
        with self._lock:
            if not self.base_dir.is_dir():
                return 0
            removed = 0
            for jp in list(self.base_dir.glob("*.json")):
                draft_id = jp.stem
                if not _DRAFT_ID_RE.match(draft_id):
                    continue
                data = self._read_raw_unlocked(draft_id)
                if data and data.get("status") == "deleted":
                    self._delete_files_unlocked(draft_id)
                    removed += 1
            return removed


DRAFT_STORE = DraftStore(DRAFTS_DIR)


def copy_text_to_os_clipboard(text: str) -> None:
    """Copy UTF-8 text to the native OS clipboard on macOS, Windows, or Linux."""
    system = platform.system()
    if system == "Darwin":
        env = os.environ.copy()
        env["LANG"] = "en_US.UTF-8"
        proc = subprocess.Popen(["pbcopy"], stdin=subprocess.PIPE, env=env)
        proc.communicate(input=text.encode("utf-8"))
        if proc.returncode != 0:
            raise RuntimeError("pbcopy failed")
    elif system == "Windows":
        ps_cmd = (
            "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; "
            "$inputText = [Console]::In.ReadToEnd(); "
            "Set-Clipboard -Value $inputText"
        )
        proc = subprocess.Popen(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=SUBPROCESS_FLAGS,
        )
        _, err = proc.communicate(input=text.encode("utf-8"))
        if proc.returncode != 0:
            raise RuntimeError(f"PowerShell Set-Clipboard failed: {err.decode('utf-8', 'replace')}")
    else:
        for cmd in [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]]:
            if shutil.which(cmd[0]):
                proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
                proc.communicate(input=text.encode("utf-8"))
                if proc.returncode == 0:
                    return
        raise RuntimeError("No clipboard utility found on this system.")


def copy_image_bytes_to_os_clipboard(image_bytes: bytes, suffix: str = ".png") -> None:
    """Copy raw image bytes as a bitmap/PNG image to the native OS clipboard on macOS or Windows."""
    system = platform.system()
    if not suffix.startswith("."):
        suffix = "." + suffix

    with tempfile.TemporaryDirectory(prefix="fiveqthoughts_") as tmpdir:
        src_path = Path(tmpdir) / f"source{suffix}"
        src_path.write_bytes(image_bytes)

        if system == "Darwin":
            png_path = Path(tmpdir) / "clipboard.png"
            if suffix.lower() == ".png":
                png_path = src_path
            else:
                subprocess.run(
                    ["/usr/bin/sips", "-s", "format", "png", str(src_path), "--out", str(png_path)],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            apple_script = f'set the clipboard to (read (POSIX file "{png_path}") as «class PNGf»)'
            subprocess.run(["osascript", "-e", apple_script], check=True)

        elif system == "Windows":
            escaped_path = str(src_path).replace("'", "''")
            ps_cmd = (
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
                f"$img = [System.Drawing.Image]::FromFile('{escaped_path}'); "
                "try { [System.Windows.Forms.Clipboard]::SetImage($img) } "
                "finally { $img.Dispose() }"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                creationflags=SUBPROCESS_FLAGS,
            )
            if res.returncode != 0:
                raise RuntimeError(f"PowerShell SetImage failed: {res.stderr.strip()}")
        else:
            if shutil.which("wl-copy"):
                proc = subprocess.Popen(["wl-copy", "--type", "image/png"], stdin=subprocess.PIPE)
                proc.communicate(input=image_bytes)
            elif shutil.which("xclip"):
                proc = subprocess.Popen(
                    ["xclip", "-selection", "clipboard", "-t", "image/png", "-i", str(src_path)]
                )
                proc.wait()
            else:
                raise RuntimeError("No image clipboard tool available.")


def read_image_from_os_clipboard() -> tuple[bytes, str]:
    """Read an image from the native macOS or Windows clipboard and return (png_bytes, filename)."""
    system = platform.system()
    timestamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    filename = f"Clipboard-{timestamp}.png"

    with tempfile.TemporaryDirectory(prefix="fiveq_clipread_") as tmpdir:
        png_path = Path(tmpdir) / "clip.png"

        if system == "Darwin":
            script = f"""
            try
                set imgData to the clipboard as «class PNGf»
                set fRef to open for access POSIX file "{png_path}" with write permission
                set eof fRef to 0
                write imgData to fRef
                close access fRef
                return "OK"
            on error errMsg
                try
                    close access POSIX file "{png_path}"
                end try
                return "ERR:" & errMsg
            end try
            """
            res = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
            out = res.stdout.strip()
            if not out.startswith("OK") or not png_path.is_file() or png_path.stat().st_size == 0:
                raise ValueError("Keine Grafik in der System-Zwischenablage gefunden.")
            return png_path.read_bytes(), filename

        elif system == "Windows":
            escaped_path = str(png_path).replace("'", "''")
            ps_cmd = (
                "Add-Type -AssemblyName System.Windows.Forms,System.Drawing; "
                "if ([System.Windows.Forms.Clipboard]::ContainsImage()) { "
                "  $img = [System.Windows.Forms.Clipboard]::GetImage(); "
                f"  try {{ $img.Save('{escaped_path}', [System.Drawing.Imaging.ImageFormat]::Png); Write-Output 'OK' }} "
                "  finally { $img.Dispose() } "
                "} else { Write-Output 'EMPTY' }"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-STA", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                creationflags=SUBPROCESS_FLAGS,
            )
            if "OK" not in res.stdout or not png_path.is_file():
                raise ValueError("Keine Grafik in der Windows-Zwischenablage gefunden.")
            return png_path.read_bytes(), filename

        else:
            raise ValueError("Lesen von Bildern aus der System-Zwischenablage wird auf diesem OS nur über Cmd+V / Ctrl+V unterstützt.")


class FiveQRequestHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        try:
            if path == "/api/share/copy":
                key = CONFIG.cloud_api_key or CONFIG.api_key
                if not key:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Kein API-Schlüssel hinterlegt"})
                    return
                try:
                    if platform.system() == "Darwin":
                        subprocess.run(["pbcopy"], input=key.encode("utf-8"), check=True)
                    self._send_json(HTTPStatus.OK, {"ok": True, "message": "In macOS Zwischenablage kopiert (Handoff aktiv)"})
                except Exception as exc:
                    self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
                return

            if path == "/api/config":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "baseUrl": CONFIG.base_url,
                        "hasApiKey": bool(CONFIG.api_key),
                        "maskedKey": CONFIG.masked_key(),
                        "cloudUrl": CONFIG.cloud_url,
                        "hasCloudApiKey": bool(CONFIG.cloud_api_key),
                        "maskedCloudKey": CONFIG.masked_cloud_key(),
                        "connectionMode": CONFIG.connection_mode,
                        "activeBackend": CONFIG.active_backend,
                        "cardCount": CONFIG.card_count,
                        "language": CONFIG.language,
                        "theme": CONFIG.theme,
                        "hotkeyToggle": CONFIG.hotkey_toggle,
                        "hotkeyNewNote": CONFIG.hotkey_new_note,
                        "platform": platform.system(),
                        "version": APP_VERSION,
                        "versionDate": APP_VERSION_DATE,
                    },
                )
                return

            if path == "/api/thoughts/poll":
                limit = int(qs.get("limit", [CONFIG.card_count])[0])
                offset = int(qs.get("offset", [0])[0])
                data = fetch_summaries_only(limit=limit, offset=offset)
                self._send_json(HTTPStatus.OK, data)
                return

            if path == "/api/thoughts":
                limit = int(qs.get("limit", [CONFIG.card_count])[0])
                offset = int(qs.get("offset", [0])[0])
                data = fetch_top_thoughts(limit=limit, offset=offset)
                self._send_json(HTTPStatus.OK, data)
                return

            if path.startswith("/api/thoughts/"):
                thought_id = urllib.parse.unquote(path.split("/api/thoughts/", 1)[1].strip("/"))
                dto = fetch_single_thought(thought_id, bypass_cache=True)
                self._send_json(HTTPStatus.OK, dto)
                return

            if path == "/api/drafts":
                self._send_json(HTTPStatus.OK, DRAFT_STORE.list_drafts())
                return

            if path.startswith("/api/drafts/"):
                sub = path.split("/api/drafts/", 1)[1].strip("/")
                parts = [urllib.parse.unquote(p) for p in sub.split("/") if p]
                if len(parts) == 3 and parts[1] == "files":
                    res = DRAFT_STORE.read_attachment_bytes(parts[0], parts[2])
                    if not res:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft attachment not found"})
                        return
                    raw_bytes, ct, fname = res
                    content_type = resolve_file_content_type(fname, ct, "", raw_bytes)
                    is_download = qs.get("download", ["0"])[0] in ("1", "true", "yes")
                    disposition = "attachment" if is_download else "inline"
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(raw_bytes)))
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("Content-Disposition", build_content_disposition(disposition, fname))
                    self.end_headers()
                    self.wfile.write(raw_bytes)
                    return
                if len(parts) == 1:
                    draft = DRAFT_STORE.get_draft(parts[0], include_data_urls=True)
                    if not draft:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft not found"})
                        return
                    self._send_json(HTTPStatus.OK, draft)
                    return

            if path == "/api/clipboard/image":
                img_bytes, fname = read_image_from_os_clipboard()
                b64 = base64.b64encode(img_bytes).decode("ascii")
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "name": fname,
                        "contentType": "image/png",
                        "byteLength": len(img_bytes),
                        "dataUrl": f"data:image/png;base64,{b64}",
                    },
                )
                return

            if path == "/api/proxy/file":
                thought_id = qs.get("thoughtId", [""])[0]
                file_id = qs.get("fileId", [""])[0]
                hint_ct = qs.get("contentType", [""])[0]
                name = qs.get("name", ["file"])[0]
                is_download = qs.get("download", ["0"])[0] in ("1", "true", "yes")
                raw, upstream_ct = thebrain_request(
                    "GET",
                    f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files/{urllib.parse.quote(file_id)}",
                    timeout=30.0,
                )
                content_type = resolve_file_content_type(name, hint_ct, upstream_ct, raw)
                disposition = "attachment" if is_download else "inline"
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "private, max-age=300")
                self.send_header("Content-Disposition", build_content_disposition(disposition, name))
                self.end_headers()
                self.wfile.write(raw)
                return

            if path == "/api/proxy/image":
                thought_id = qs.get("thoughtId", [""])[0]
                file_name = qs.get("fileName", [""])[0]
                raw, upstream_ct = thebrain_request(
                    "GET",
                    f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/images/{urllib.parse.quote(file_name)}",
                    timeout=30.0,
                )
                content_type = upstream_ct
                if not content_type or content_type == "application/octet-stream":
                    content_type = mimetypes.guess_type(file_name)[0] or "image/png"
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Cache-Control", "private, max-age=300")
                self.end_headers()
                self.wfile.write(raw)
                return

            if path == "/api/proxy/external":
                ext_url = qs.get("url", [""])[0]
                if not (ext_url.startswith("http://") or ext_url.startswith("https://")):
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid external URL"})
                    return
                req = urllib.request.Request(ext_url, headers={"User-Agent": "FiveQThoughts/1.0"})
                with urllib.request.urlopen(req, timeout=15.0) as resp:
                    raw = resp.read()
                    content_type = resp.headers.get("Content-Type", "image/png")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return

            if path == "/api/brains":
                data = fetch_brains_and_app_state()
                self._send_json(HTTPStatus.OK, data)
                return

            if path.startswith("/api/brains/"):
                sub = path.split("/api/brains/", 1)[1].strip("/")
                parts = [urllib.parse.unquote(p) for p in sub.split("/") if p]
                if len(parts) == 2 and parts[1] == "metadata":
                    home_id = qs.get("homeThoughtId", [""])[0]
                    data = fetch_brain_metadata(parts[0], home_thought_id=home_id)
                    self._send_json(HTTPStatus.OK, data)
                    return
                if len(parts) == 2 and parts[1] == "search":
                    q = qs.get("q", [""])[0]
                    results = search_brain_thoughts(parts[0], q)
                    self._send_json(HTTPStatus.OK, {"results": results})
                    return

            if path == "/api/share/qr":
                key = qs.get("key", [""])[0] or CONFIG.cloud_api_key or CONFIG.api_key
                if not key:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Kein API-Schlüssel hinterlegt"})
                    return
                setup_url = f"fiveq://setup?{urllib.parse.urlencode({'key': key})}"
                png_bytes = generate_qr_png_bytes(setup_url)
                if not png_bytes:
                    self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "QR-Code konnte nicht erzeugt werden"})
                    return
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(png_bytes)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(png_bytes)
                return

            if path == "/api/share/info":
                key = CONFIG.cloud_api_key or CONFIG.api_key
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "hasKey": bool(key),
                        "setupUrl": f"fiveq://setup?{urllib.parse.urlencode({'key': key})}" if key else "",
                        "maskedKey": CONFIG.masked_cloud_key() or CONFIG.masked_key(),
                    },
                )
                return

            if path == "/" or path == "/index.html":
                self._serve_static(STATIC_DIR / "index.html", "text/html; charset=utf-8")
                return
            if path == "/styles.css":
                self._serve_static(STATIC_DIR / "styles.css", "text/css; charset=utf-8")
                return
            if path == "/app.js":
                self._serve_static(STATIC_DIR / "app.js", "application/javascript; charset=utf-8")
                return
            if path in ("/vendor/pdfjs/pdf.min.js", "/vendor/pdfjs/pdf.worker.min.js"):
                pdfjs_file = Path(path).name
                self._serve_static(STATIC_DIR / "vendor" / "pdfjs" / pdfjs_file, "application/javascript; charset=utf-8")
                return
            if path.startswith("/i18n/") and path.endswith(".json"):
                lang_file = Path(path).name
                self._serve_static(STATIC_DIR / "i18n" / lang_file, "application/json; charset=utf-8")
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Not found: {path}"})

        except TheBrainApiError as api_err:
            self._send_json(
                api_err.status,
                {"error": api_err.message, "status": api_err.status, "details": api_err.details},
            )
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()

            if path == "/api/share/copy":
                key = CONFIG.cloud_api_key or CONFIG.api_key
                if not key:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Kein API-Schlüssel hinterlegt"})
                    return
                try:
                    if platform.system() == "Darwin":
                        subprocess.run(["pbcopy"], input=key.encode("utf-8"), check=True)
                    self._send_json(HTTPStatus.OK, {"ok": True, "message": "In macOS Zwischenablage kopiert (Handoff aktiv)"})
                except Exception as exc:
                    self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
                return

            if path == "/api/config/test":
                # Test the values currently entered in the settings dialog
                # without saving them. Empty key fields fall back to the stored keys.
                mode = body.get("connectionMode") or CONFIG.connection_mode
                local_key = (body.get("apiKey") or "").strip() or CONFIG.api_key
                cloud_key = (body.get("cloudApiKey") or "").strip() or CONFIG.cloud_api_key
                jobs = []
                if mode in ("auto", "local"):
                    jobs.append(("local", (body.get("baseUrl") or "").strip() or CONFIG.base_url, local_key))
                if mode in ("auto", "cloud"):
                    jobs.append(("cloud", CONFIG.cloud_url, cloud_key))
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    results = list(pool.map(lambda j: test_connection_target(*j), jobs))
                self._send_json(HTTPStatus.OK, {"connectionMode": mode, "results": results})
                return

            if path == "/api/config":
                base_url = body.get("baseUrl") or CONFIG.base_url
                api_key = body.get("apiKey")
                if api_key is None or api_key == "":
                    api_key = CONFIG.api_key
                cloud_url = body.get("cloudUrl") or CONFIG.cloud_url
                cloud_api_key = body.get("cloudApiKey")
                if cloud_api_key is None or cloud_api_key == "":
                    cloud_api_key = CONFIG.cloud_api_key
                connection_mode = body.get("connectionMode") or CONFIG.connection_mode
                card_count = int(body.get("cardCount") or CONFIG.card_count)
                language = body.get("language") or CONFIG.language
                theme = body.get("theme") or CONFIG.theme
                hotkey_toggle = body["hotkeyToggle"] if "hotkeyToggle" in body else None
                hotkey_new_note = body["hotkeyNewNote"] if "hotkeyNewNote" in body else None
                CONFIG.save(
                    base_url=base_url,
                    api_key=api_key,
                    card_count=card_count,
                    language=language,
                    cloud_url=cloud_url,
                    cloud_api_key=cloud_api_key,
                    connection_mode=connection_mode,
                    theme=theme,
                    hotkey_toggle=hotkey_toggle,
                    hotkey_new_note=hotkey_new_note,
                )
                total_count = 0
                if not body.get("languageOnly") and not body.get("themeOnly"):
                    data = fetch_top_thoughts(limit=CONFIG.card_count)
                    total_count = data["totalCount"]
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "baseUrl": CONFIG.base_url,
                        "hasApiKey": bool(CONFIG.api_key),
                        "maskedKey": CONFIG.masked_key(),
                        "cloudUrl": CONFIG.cloud_url,
                        "hasCloudApiKey": bool(CONFIG.cloud_api_key),
                        "maskedCloudKey": CONFIG.masked_cloud_key(),
                        "connectionMode": CONFIG.connection_mode,
                        "activeBackend": CONFIG.active_backend,
                        "cardCount": CONFIG.card_count,
                        "language": CONFIG.language,
                        "theme": CONFIG.theme,
                        "hotkeyToggle": CONFIG.hotkey_toggle,
                        "hotkeyNewNote": CONFIG.hotkey_new_note,
                        "totalCount": total_count,
                    },
                )
                return

            if path == "/api/thoughts/details":
                raw_items = body.get("items")
                if not isinstance(raw_items, list):
                    raw_ids = body.get("ids") or []
                    raw_items = [{"id": str(i)} for i in raw_ids if i]
                cards = fetch_details_for_items(raw_items[:MAX_CARD_COUNT])
                self._send_json(HTTPStatus.OK, {"cards": cards, "activeBackend": CONFIG.active_backend})
                return

            if path == "/api/thoughts":
                markdown = body.get("markdown") or ""
                links = body.get("links") or []
                attachments = body.get("attachments") or []
                created_dto = create_quick_thought(markdown=markdown, links=links, attachments=attachments)
                _cache_put_thought(created_dto)
                self._send_json(HTTPStatus.OK, created_dto)
                return

            if path == "/api/drafts":
                saved = DRAFT_STORE.upsert_draft(body)
                self._send_json(HTTPStatus.OK, saved)
                return

            if path == "/api/drafts/trash/empty":
                removed = DRAFT_STORE.empty_trash()
                self._send_json(HTTPStatus.OK, {"ok": True, "removed": removed})
                return

            if path.startswith("/api/drafts/"):
                sub = path.split("/api/drafts/", 1)[1].strip("/")
                parts = [urllib.parse.unquote(p) for p in sub.split("/") if p]
                if len(parts) == 2 and parts[1] == "trash":
                    res = DRAFT_STORE.trash_draft(parts[0])
                    if not res:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft not found"})
                        return
                    self._send_json(HTTPStatus.OK, res)
                    return
                if len(parts) == 2 and parts[1] == "restore":
                    full_draft = DRAFT_STORE.get_draft(parts[0], include_data_urls=True)
                    if not full_draft:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft not found"})
                        return
                    if full_draft.get("kind") == "deleted_thought":
                        created_dto = create_quick_thought(
                            markdown=full_draft.get("markdown") or "",
                            links=full_draft.get("links") or [],
                            attachments=full_draft.get("stagedAttachments") or [],
                        )
                        _cache_put_thought(created_dto)
                        DRAFT_STORE.delete_permanent(parts[0])
                        self._send_json(
                            HTTPStatus.OK,
                            {"ok": True, "restoredKind": "deleted_thought", "thought": created_dto},
                        )
                        return
                    res = DRAFT_STORE.restore_draft(parts[0])
                    if not res:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft not found"})
                        return
                    self._send_json(HTTPStatus.OK, res)
                    return

            if path == "/api/brains/transfer":
                result = transfer_quick_thought_to_brain(body)
                self._send_json(HTTPStatus.OK, result)
                return

            if path.startswith("/api/brains/"):
                sub = path.split("/api/brains/", 1)[1].strip("/")
                parts = [urllib.parse.unquote(p) for p in sub.split("/") if p]
                if len(parts) == 3 and parts[1] == "activate":
                    ok = activate_thought_locally(parts[0], parts[2])
                    self._send_json(HTTPStatus.OK, {"ok": ok})
                    return

            if path == "/api/clipboard/text":
                text = body.get("text") or ""
                copy_text_to_os_clipboard(text)
                self._send_json(HTTPStatus.OK, {"ok": True})
                return

            if path == "/api/clipboard/image":
                source_kind = body.get("sourceKind") or "attachment"
                thought_id = body.get("thoughtId") or ""
                file_id = body.get("fileId") or ""
                file_name = body.get("fileName") or "image.png"
                raw_url = body.get("url") or ""

                if source_kind == "attachment":
                    img_bytes, _ = thebrain_request(
                        "GET",
                        f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files/{urllib.parse.quote(file_id)}",
                        timeout=30.0,
                    )
                elif source_kind == "inline":
                    img_bytes, _ = thebrain_request(
                        "GET",
                        f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/images/{urllib.parse.quote(file_name)}",
                        timeout=30.0,
                    )
                elif source_kind == "data" and raw_url.startswith("data:image/"):
                    _, b64_data = raw_url.split(",", 1)
                    img_bytes = base64.b64decode(b64_data)
                elif source_kind == "external" and (raw_url.startswith("http://") or raw_url.startswith("https://")):
                    req = urllib.request.Request(raw_url, headers={"User-Agent": "FiveQThoughts/1.0"})
                    with urllib.request.urlopen(req, timeout=15.0) as resp:
                        img_bytes = resp.read()
                else:
                    raise ValueError(f"Unbekannte Bildquelle: {source_kind}")

                suffix = Path(file_name).suffix or ".png"
                copy_image_bytes_to_os_clipboard(img_bytes, suffix=suffix)
                self._send_json(HTTPStatus.OK, {"ok": True})
                return

            if path == "/api/open-file":
                thought_id = body.get("thoughtId") or ""
                file_id = body.get("fileId") or ""
                draft_id = body.get("draftId") or ""
                attachment_id = body.get("attachmentId") or ""
                file_name = body.get("fileName") or "attachment"

                if draft_id and attachment_id:
                    res = DRAFT_STORE.read_attachment_bytes(draft_id, attachment_id)
                    if not res:
                        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Draft attachment not found"})
                        return
                    raw_bytes, _, stored_name = res
                    dest = open_file_in_os(raw_bytes, stored_name or file_name, unique_prefix=f"{draft_id}_{attachment_id}")
                elif thought_id and file_id:
                    raw_bytes, _ = thebrain_request(
                        "GET",
                        f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files/{urllib.parse.quote(file_id)}",
                        timeout=30.0,
                    )
                    dest = open_file_in_os(raw_bytes, file_name, unique_prefix=file_id)
                else:
                    raise ValueError("Missing thoughtId/fileId or draftId/attachmentId")

                self._send_json(HTTPStatus.OK, {"ok": True, "path": dest})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        except TheBrainApiError as api_err:
            self._send_json(
                api_err.status,
                {"error": api_err.message, "status": api_err.status, "details": api_err.details},
            )
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_PATCH(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            if path.startswith("/api/thoughts/"):
                thought_id = urllib.parse.unquote(path.split("/api/thoughts/", 1)[1].strip("/"))
                body = self._read_json_body()
                markdown = body.get("markdown") if "markdown" in body else ""
                links = body.get("links")
                new_attachments = body.get("newAttachments") or []
                delete_file_ids = body.get("deleteFileIds") or []
                updated_dto = update_quick_thought(
                    thought_id=thought_id,
                    markdown=markdown,
                    links=links,
                    new_attachments=new_attachments,
                    delete_file_ids=delete_file_ids,
                )
                invalidate_thought_cache(thought_id)
                _cache_put_thought(updated_dto)
                # Clean up any local edit draft for this thought after a successful save
                DRAFT_STORE.delete_permanent(f"edit_{_sanitize_draft_id(thought_id)}")
                self._send_json(HTTPStatus.OK, updated_dto)
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        except TheBrainApiError as api_err:
            self._send_json(
                api_err.status,
                {"error": api_err.message, "status": api_err.status, "details": api_err.details},
            )
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            if path.startswith("/api/thoughts/"):
                thought_id = urllib.parse.unquote(path.split("/api/thoughts/", 1)[1].strip("/"))
                trashed_backup = None
                try:
                    dto = fetch_single_thought(thought_id)
                    raw_atts = []
                    for f in dto.get("files") or []:
                        fid = f.get("id")
                        if not fid:
                            continue
                        try:
                            f_bytes, upstream_ct = thebrain_request(
                                "GET",
                                f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}/files/{urllib.parse.quote(fid)}",
                                timeout=20.0,
                            )
                            raw_atts.append({
                                "name": f.get("name") or "file",
                                "contentType": f.get("contentType") or upstream_ct or "application/octet-stream",
                                "bytes": f_bytes,
                            })
                        except Exception:
                            pass
                    trashed_backup = DRAFT_STORE.backup_deleted_thought(dto, raw_atts)
                except Exception:
                    trashed_backup = None

                thebrain_request("DELETE", f"/api/v2/quick-thoughts/{urllib.parse.quote(thought_id)}")
                invalidate_thought_cache(thought_id)
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "deletedId": thought_id,
                        "trashedDraftId": trashed_backup["id"] if trashed_backup else None,
                    },
                )
                return

            if path.startswith("/api/drafts/"):
                draft_id = urllib.parse.unquote(path.split("/api/drafts/", 1)[1].strip("/"))
                DRAFT_STORE.delete_permanent(draft_id)
                self._send_json(HTTPStatus.OK, {"ok": True, "deletedId": draft_id})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Unknown endpoint: {path}"})

        except TheBrainApiError as api_err:
            self._send_json(
                api_err.status,
                {"error": api_err.message, "status": api_err.status, "details": api_err.details},
            )
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def _serve_static(self, file_path: Path, content_type: str):
        if not file_path.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Missing static file: {file_path.name}"})
            return
        data = file_path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


MACOS_SWIFT_SOURCE = APP_DIR / "native" / "macos_host.swift"
MACOS_APP_BUNDLE = APP_DIR / "FiveQThoughts.app"
MACOS_APP_BINARY = MACOS_APP_BUNDLE / "Contents" / "MacOS" / "FiveQThoughts"
MACOS_INFO_PLIST = MACOS_APP_BUNDLE / "Contents" / "Info.plist"

WINDOWS_HOST_DIR = APP_DIR / "native" / "windows"
WINDOWS_HOST_PROJECT = WINDOWS_HOST_DIR / "FiveQThoughts.csproj"
WINDOWS_EXE_BINARY = WINDOWS_HOST_DIR / "bin" / "Release" / "FiveQThoughts.exe"


def get_macos_plist_content() -> str:
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>FiveQThoughts</string>
    <key>CFBundleIdentifier</key>
    <string>com.mbaas.fiveqthoughts</string>
    <key>CFBundleName</key>
    <string>FiveQThoughts</string>
    <key>CFBundleDisplayName</key>
    <string>FiveQThoughts</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>{APP_VERSION}</string>
    <key>CFBundleVersion</key>
    <string>{APP_VERSION}</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>LSMinimumSystemVersion</key>
    <string>12.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>
"""


def find_free_port(preferred: int = 11525) -> int:
    for port in [preferred, 11526, 11527, 0]:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return s.getsockname()[1]
            except OSError:
                continue
    return 11525


def ensure_macos_native_app() -> Optional[Path]:
    """Compile native/macos_host.swift into FiveQThoughts.app if needed and bundle resources."""
    if platform.system() != "Darwin" or not MACOS_SWIFT_SOURCE.is_file():
        return None

    MACOS_APP_BINARY.parent.mkdir(parents=True, exist_ok=True)
    MACOS_INFO_PLIST.write_text(get_macos_plist_content(), encoding="utf-8")

    # Bundle self-contained resources into Contents/Resources
    res_dir = MACOS_APP_BUNDLE / "Contents" / "Resources"
    res_dir.mkdir(parents=True, exist_ok=True)
    for fname in ["app.py", "VERSION", "qrcodegen.py"]:
        src = APP_DIR / fname
        if src.is_file():
            shutil.copy2(src, res_dir / fname)
    if (APP_DIR / "static").is_dir():
        dest_static = res_dir / "static"
        if dest_static.exists():
            shutil.rmtree(dest_static)
        shutil.copytree(APP_DIR / "static", dest_static)
    icon_src = APP_DIR / "packaging" / "AppIcon.icns"
    if icon_src.is_file():
        shutil.copy2(icon_src, res_dir / "AppIcon.icns")

    needs_build = not MACOS_APP_BINARY.is_file()
    if not needs_build:
        try:
            needs_build = MACOS_SWIFT_SOURCE.stat().st_mtime > MACOS_APP_BINARY.stat().st_mtime
        except OSError:
            needs_build = True

    if needs_build:
        swiftc = "/usr/bin/swiftc"
        if not os.path.isfile(swiftc):
            return None
        print(f"Kompiliere native macOS-App (FiveQThoughts.app v{APP_VERSION})...")
        proc = subprocess.run(
            [swiftc, "-O", str(MACOS_SWIFT_SOURCE), "-o", str(MACOS_APP_BINARY)],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            print(f"Warnung: Native macOS-App konnte nicht kompiliert werden: {proc.stderr}")
            return None

    if not MACOS_APP_BINARY.is_file():
        return None

    # Remove any stale stapled notarization ticket and re-sign ad-hoc after
    # updating Info.plist / Resources / binary so an older sealed signature
    # does not trigger macOS Gatekeeper ("app is damaged").
    stale_ticket = MACOS_APP_BUNDLE / "Contents" / "CodeResources"
    if stale_ticket.is_file():
        try:
            stale_ticket.unlink()
        except OSError:
            pass
    codesign = "/usr/bin/codesign"
    if os.path.isfile(codesign):
        sign_proc = subprocess.run(
            [codesign, "--force", "--deep", "--sign", "-", str(MACOS_APP_BUNDLE)],
            capture_output=True,
            text=True,
        )
        if sign_proc.returncode != 0:
            print(f"Warnung: Ad-hoc-Signierung von FiveQThoughts.app fehlgeschlagen: {sign_proc.stderr}")

    return MACOS_APP_BINARY


def ensure_windows_native_app() -> Optional[Path]:
    """
    Build the native Windows host (native/windows: WinForms + WebView2, tray icon, Ctrl+Alt+Q)
    with the .NET SDK (`dotnet build`) if it is missing or outdated.
    The complete installer is built with windows/build.ps1.
    """
    if platform.system() != "Windows" or not WINDOWS_HOST_PROJECT.is_file():
        return None

    sources = [p for p in WINDOWS_HOST_DIR.iterdir() if p.suffix.lower() in (".cs", ".csproj", ".manifest", ".ico")]
    needs_build = not WINDOWS_EXE_BINARY.is_file()
    if not needs_build:
        try:
            exe_mtime = WINDOWS_EXE_BINARY.stat().st_mtime
            needs_build = any(p.stat().st_mtime > exe_mtime for p in sources)
        except OSError:
            needs_build = True

    if needs_build:
        dotnet = shutil.which("dotnet")
        if not dotnet:
            print("Hinweis: .NET SDK (dotnet) nicht gefunden – native Windows-App kann nicht gebaut werden.")
            return WINDOWS_EXE_BINARY if WINDOWS_EXE_BINARY.is_file() else None

        print(f"Baue native Windows-App (FiveQThoughts.exe v{APP_VERSION})...")
        proc = subprocess.run(
            [dotnet, "build", str(WINDOWS_HOST_PROJECT), "-c", "Release", "-nologo", "-v", "q", f"-p:Version={APP_VERSION}"],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            print(f"Warnung: Native Windows-App konnte nicht gebaut werden: {proc.stdout} {proc.stderr}")

    return WINDOWS_EXE_BINARY if WINDOWS_EXE_BINARY.is_file() else None


def start_windows_global_hotkey(url: str):
    """Register global hotkey Ctrl+Alt+Q on Windows to toggle or summon FiveQThoughts."""
    if platform.system() != "Windows":
        return

    def _hotkey_loop():
        try:
            import ctypes
            from ctypes import wintypes

            user32 = ctypes.windll.user32
            MOD_ALT = 0x0001
            MOD_CONTROL = 0x0002
            MOD_NOREPEAT = 0x4000
            VK_Q = 0x51
            WM_HOTKEY = 0x0312
            SW_RESTORE = 9
            SW_MINIMIZE = 6
            HOTKEY_ID = 1

            if not user32.RegisterHotKey(None, HOTKEY_ID, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_Q):
                return

            print("Globaler Shortcut aktiv: Ctrl+Alt+Q (Fenster ein-/ausblenden)")

            def _toggle_or_open():
                matched_hwnd = []

                WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

                def _enum_cb(hwnd, lparam):
                    if user32.IsWindowVisible(hwnd):
                        length = user32.GetWindowTextLengthW(hwnd)
                        if length > 0:
                            buf = ctypes.create_unicode_buffer(length + 1)
                            user32.GetWindowTextW(hwnd, buf, length + 1)
                            if "FiveQThoughts" in buf.value:
                                matched_hwnd.append(hwnd)
                                return False
                    return True

                user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
                if matched_hwnd:
                    hwnd = matched_hwnd[0]
                    fg = user32.GetForegroundWindow()
                    if fg == hwnd and not user32.IsIconic(hwnd):
                        user32.ShowWindow(hwnd, SW_MINIMIZE)
                    else:
                        user32.ShowWindow(hwnd, SW_RESTORE)
                        user32.SetForegroundWindow(hwnd)
                else:
                    open_browser_app_window(url)

            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                    _toggle_or_open()
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        except Exception:
            pass

    t = threading.Thread(target=_hotkey_loop, daemon=True)
    t.start()


def open_browser_app_window(url: str):
    """Fallback: Open the UI in a compact chromeless app window (Edge/Chrome/Brave) or default browser."""
    system = platform.system()
    candidates = []

    if system == "Darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
    elif system == "Windows":
        prog_files = [
            os.environ.get("ProgramFiles", r"C:\Program Files"),
            os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
            os.environ.get("LOCALAPPDATA", ""),
        ]
        for base in prog_files:
            if not base:
                continue
            candidates.extend(
                [
                    os.path.join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
                    os.path.join(base, "Google", "Chrome", "Application", "chrome.exe"),
                    os.path.join(base, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
                ]
            )

    for binary in candidates:
        if os.path.isfile(binary):
            try:
                subprocess.Popen(
                    [binary, f"--app={url}", "--window-size=1180,860"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except Exception:
                pass

    webbrowser.open(url)


def main():
    parser = argparse.ArgumentParser(description="FiveQThoughts — TheBrain 15 Quick Thoughts Viewer")
    parser.add_argument("--base-url", help="TheBrain Local API Base URL (default: http://localhost:11524)")
    parser.add_argument("--api-key", help="TheBrain Local API Bearer Token (from Settings > User > Local API)")
    parser.add_argument("--port", type=int, default=0, help="Local port for FiveQThoughts UI (default: auto)")
    parser.add_argument("--no-browser", action="store_true", help="Do not open window automatically")
    parser.add_argument("--browser-mode", action="store_true", help="Force browser mode instead of native macOS window")
    args = parser.parse_args()

    if args.base_url or args.api_key:
        CONFIG.save(
            base_url=args.base_url or CONFIG.base_url,
            api_key=args.api_key or CONFIG.api_key,
            card_count=CONFIG.card_count,
        )

    port = args.port or find_free_port(11525)
    server = ThreadingHTTPServer(("127.0.0.1", port), FiveQRequestHandler)
    url = f"http://127.0.0.1:{port}"

    print(f"FiveQThoughts v{APP_VERSION} läuft auf {url}")
    print(f"Verbunden mit TheBrain API: {CONFIG.base_url}/api/v2/quick-thoughts")
    if CONFIG.api_key:
        print(f"API Key geladen: {CONFIG.masked_key()}")
    else:
        print("Hinweis: Noch kein API Key hinterlegt. Bitte in der App unter 'Einstellungen' eingeben.")

    # Native macOS standalone app mode (own ⌘+Tab entry, Menu Bar ⚡5Q, global hotkey ⌃⌥Q)
    if not args.no_browser and not args.browser_mode and platform.system() == "Darwin":
        native_bin = ensure_macos_native_app()
        if native_bin:
            server_thread = threading.Thread(target=server.serve_forever, daemon=True)
            server_thread.start()
            print("Starte eigenständige macOS-App FiveQThoughts (Globaler Shortcut: ⌃⌥Q)...")
            native_proc = subprocess.Popen([str(native_bin), "--url", url])
            try:
                native_proc.wait()
            except KeyboardInterrupt:
                native_proc.terminate()
            finally:
                print("\nFiveQThoughts beendet.")
                server.shutdown()
                server.server_close()
            return

    # Native Windows standalone app mode (FiveQThoughts.exe with Tray Icon + global hotkey Ctrl+Alt+Q)
    if not args.no_browser and not args.browser_mode and platform.system() == "Windows":
        win_bin = ensure_windows_native_app()
        if win_bin:
            server_thread = threading.Thread(target=server.serve_forever, daemon=True)
            server_thread.start()
            print("Starte eigenständige Windows-App FiveQThoughts.exe (Globaler Shortcut: Ctrl+Alt+Q)...")
            native_proc = subprocess.Popen([str(win_bin), "--url", url])
            try:
                native_proc.wait()
            except KeyboardInterrupt:
                native_proc.terminate()
            finally:
                print("\nFiveQThoughts beendet.")
                server.shutdown()
                server.server_close()
            return

    if not args.no_browser:
        if platform.system() == "Windows":
            start_windows_global_hotkey(url)
        threading.Timer(0.4, open_browser_app_window, args=(url,)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nFiveQThoughts beendet.")
        server.server_close()


if __name__ == "__main__":
    main()

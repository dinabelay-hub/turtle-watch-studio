"""Stage and verify the approved private deployment bundle before installing it."""

from __future__ import annotations

import json
import os
import shutil
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from verify_artifacts import verify_artifact_file

SERVICE_DIR = Path(__file__).resolve().parent
MAX_BUNDLE_BYTES = 64 * 1024 * 1024


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _deployment_manifest():
    models = json.loads((SERVICE_DIR / "model_checksums.json").read_text(encoding="utf-8"))
    extras = json.loads((SERVICE_DIR / "deployment_artifact_checksums.json").read_text(encoding="utf-8"))
    if len(models) != 8 or len(extras) != 29:
        raise RuntimeError("Incomplete image-pinned deployment manifests")
    return {**models, **extras}


def _verified(root, manifest):
    return all(
        (root / name).resolve().is_relative_to(root)
        and verify_artifact_file(root / name, spec["sha256"], spec["bytes"])["ok"]
        for name, spec in manifest.items()
    )


def _stage_archive(archive, staging, manifest):
    seen = set()
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar:
            name = member.name.removeprefix("./")
            if member.isdir() and name.rstrip("/") in ("", ".", "reference_data"):
                continue
            if not member.isfile() or name in seen or name not in manifest:
                raise RuntimeError("Unexpected or duplicate deployment archive entry")
            if member.size != manifest[name]["bytes"]:
                raise RuntimeError("Unexpected deployment artifact size")
            destination = staging / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as source, destination.open("xb") as output:
                shutil.copyfileobj(source, output)
            seen.add(name)
    if seen != manifest.keys() or not _verified(staging, manifest):
        raise RuntimeError("Private bundle did not match the image-pinned manifests")


def bootstrap_artifacts(artifacts_dir=None, bundle_url=None, auth_token=None):
    target = Path(artifacts_dir or os.environ.get("ML_ARTIFACTS_DIR") or SERVICE_DIR / "artifacts").resolve()
    manifest = _deployment_manifest()
    if _verified(target, manifest):
        print("Private deployment artifacts verified.")
        return True

    url = (bundle_url or os.environ.get("ML_ARTIFACTS_BUNDLE_URL") or "").strip()
    if not url or urlsplit(url).scheme.lower() != "https":
        raise RuntimeError("Configure a direct HTTPS private bundle URL or pre-stage verified artifacts")

    headers = {"Accept": "application/octet-stream"}
    token = (auth_token or os.environ.get("ML_ARTIFACTS_AUTH_TOKEN") or "").strip()
    if token:
        header_name = os.environ.get("ML_ARTIFACTS_AUTH_HEADER", "Authorization")
        headers[header_name] = (
            f"Bearer {token}"
            if header_name.lower() == "authorization" and not token.lower().startswith(("bearer ", "token "))
            else token
        )

    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target) as temporary:
        staging = Path(temporary).resolve()
        archive = staging / "bundle.tar.gz"
        request = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.build_opener(NoRedirects()).open(request, timeout=120) as response, archive.open("wb") as output:
                remaining = MAX_BUNDLE_BYTES
                while chunk := response.read(1024 * 1024):
                    remaining -= len(chunk)
                    if remaining < 0:
                        raise RuntimeError("Private deployment bundle exceeds size limit")
                    output.write(chunk)
        except urllib.error.HTTPError as error:
            raise RuntimeError(f"Private deployment bundle download failed with HTTP {error.code}") from None
        _stage_archive(archive, staging, manifest)
        for name in manifest:
            destination = target / name
            if not destination.resolve().is_relative_to(target):
                raise RuntimeError("Private artifact destination is outside the configured directory")
            destination.parent.mkdir(parents=True, exist_ok=True)
            (staging / name).replace(destination)
    print("Private deployment artifacts verified and installed.")
    return True


if __name__ == "__main__":
    try:
        bootstrap_artifacts()
    except (OSError, RuntimeError, ValueError, tarfile.TarError) as error:
        print(f"Private artifact bootstrap failed ({type(error).__name__}).", file=sys.stderr)
        sys.exit(1)

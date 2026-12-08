"""SHA-256 & byte-size integrity verifier for private fitted Colab .joblib artifacts.

Ensures that all eight exported pipelines match model_checksums.json before loading
and never silently loads corrupted, tampered, or mismatched model files.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, Optional

SERVICE_DIR = Path(__file__).resolve().parent


def compute_sha256(file_path: Path) -> str:
    h = hashlib.sha256()
    with file_path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_artifact_file(
    file_path: Path,
    expected_sha256: str,
    expected_bytes: int,
) -> Dict[str, Any]:
    if not file_path.exists() or not file_path.is_file():
        return {
            "ok": False,
            "status": "missing",
            "error": f"Artifact file missing: {file_path.name}",
        }

    actual_bytes = file_path.stat().st_size
    if actual_bytes != expected_bytes:
        return {
            "ok": False,
            "status": "size_mismatch",
            "expected_bytes": expected_bytes,
            "actual_bytes": actual_bytes,
            "error": f"Size mismatch for {file_path.name}: expected {expected_bytes} bytes, got {actual_bytes}.",
        }

    actual_sha256 = compute_sha256(file_path)
    if actual_sha256.lower() != expected_sha256.lower():
        return {
            "ok": False,
            "status": "checksum_mismatch",
            "expected_sha256": expected_sha256,
            "actual_sha256": actual_sha256,
            "error": f"SHA-256 mismatch for {file_path.name}: expected {expected_sha256}, got {actual_sha256}.",
        }

    return {
        "ok": True,
        "status": "verified",
        "sha256": actual_sha256,
        "bytes": actual_bytes,
    }


def verify_artifacts_manifest(
    artifacts_dir: Optional[Path] = None,
    checksums_path: Optional[Path] = None,
) -> Dict[str, Any]:
    resolved_dir = (
        Path(artifacts_dir).resolve()
        if artifacts_dir is not None
        else Path(os.environ.get("ML_ARTIFACTS_DIR") or (SERVICE_DIR / "artifacts")).resolve()
    )

    manifest_path = (
        Path(checksums_path).resolve()
        if checksums_path is not None
        else (resolved_dir / "model_checksums.json")
    )
    if not manifest_path.exists():
        # Fall back to repo-shipped manifest (contains only hashes/sizes, zero model weights)
        fallback = SERVICE_DIR / "model_checksums.json"
        if fallback.exists():
            manifest_path = fallback
        else:
            return {
                "ok": False,
                "manifest_found": False,
                "artifacts_dir": str(resolved_dir),
                "verified_count": 0,
                "expected_count": 0,
                "results": {},
                "errors": {"manifest": f"model_checksums.json not found in {resolved_dir}"},
            }

    with manifest_path.open("r", encoding="utf-8") as fh:
        manifest: Dict[str, Dict[str, Any]] = json.load(fh)

    results: Dict[str, Dict[str, Any]] = {}
    errors: Dict[str, str] = {}
    verified_count = 0

    for filename, spec in manifest.items():
        if "/" in filename or "\\" in filename or ".." in filename:
            errors[filename] = f"Unsafe filename in checksum manifest: {filename}"
            continue
        file_path = (resolved_dir / filename).resolve()
        if not str(file_path).startswith(str(resolved_dir) + os.sep):
            errors[filename] = f"Path traversal blocked for {filename}"
            continue

        res = verify_artifact_file(
            file_path=file_path,
            expected_sha256=str(spec["sha256"]),
            expected_bytes=int(spec["bytes"]),
        )
        results[filename] = res
        if res["ok"]:
            verified_count += 1
        else:
            errors[filename] = str(res["error"])

    return {
        "ok": len(errors) == 0 and verified_count == len(manifest) and len(manifest) > 0,
        "manifest_found": True,
        "manifest_path": str(manifest_path),
        "artifacts_dir": str(resolved_dir),
        "verified_count": verified_count,
        "expected_count": len(manifest),
        "results": results,
        "errors": errors,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify SHA-256 checksums of fitted Colab .joblib artifacts.")
    parser.add_argument("--artifacts-dir", type=Path, default=None, help="Directory containing .joblib artifacts")
    parser.add_argument("--checksums", type=Path, default=None, help="Path to model_checksums.json")
    args = parser.parse_args()

    summary = verify_artifacts_manifest(args.artifacts_dir, args.checksums)
    print(json.dumps(summary, indent=2))
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())

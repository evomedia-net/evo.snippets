#!/usr/bin/env python3
# evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
# Created by Kelly Michels · kelly@evomedia.net
# Licensed under the MIT License. See LICENSE.

"""Refuse an uploaded image that shows nudity, swimwear, hate symbols and the like.

Sends the image once to Amazon Rekognition DetectModerationLabels and compares
the labels that come back with a block list. Standard library only: the AWS
request is signed here with Signature Version 4, so there is no boto3 to
install. If your app already has boto3, call judge() on its response instead
(see README.md).

Usage:
    python moderate_image.py photo.jpg
    python moderate_image.py a.jpg b.png --min-confidence 60
    python moderate_image.py photo.jpg --block "Explicit,Hate Symbols"
    python moderate_image.py photo.jpg --json
    python moderate_image.py --list-categories
    python moderate_image.py -help

Exit codes: 0 every image allowed, 1 at least one refused, 2 an error
(unreadable file, wrong format, no credentials, AWS refused the call).
An error is never an "allowed": treat exit 2 as a refusal in an upload path.

As a library:
    from moderate_image import check_image
    verdict = check_image(jpeg_bytes)          # raises ModerationError on failure
    if not verdict.allowed:
        refuse(verdict.reason)
"""

from __future__ import annotations

import argparse
import configparser
import datetime as _dt
import hashlib
import hmac
import base64
import json
import os
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

# ---------------------------------------------------------------------------
# What is refused

# Rekognition's moderation taxonomy (version 7): each level-2 label and the
# level-1 category it sits under. Level-3 labels name their level-2 parent in
# the response, so this table is enough to walk any label up to its category.
TAXONOMY: dict[str, str] = {
    "Explicit Nudity": "Explicit",
    "Explicit Sexual Activity": "Explicit",
    "Sex Toys": "Explicit",
    "Non-Explicit Nudity": "Non-Explicit Nudity of Intimate parts and Kissing",
    "Obstructed Intimate Parts": "Non-Explicit Nudity of Intimate parts and Kissing",
    "Kissing on the Lips": "Non-Explicit Nudity of Intimate parts and Kissing",
    "Female Swimwear or Underwear": "Swimwear or Underwear",
    "Male Swimwear or Underwear": "Swimwear or Underwear",
    "Weapons": "Violence",
    "Graphic Violence": "Violence",
    "Death and Emaciation": "Visually Disturbing",
    "Crashes": "Visually Disturbing",
    "Products": "Drugs & Tobacco",
    "Drugs & Tobacco Paraphernalia & Use": "Drugs & Tobacco",
    "Alcohol Use": "Alcohol",
    "Alcoholic Beverages": "Alcohol",
    "Middle Finger": "Rude Gestures",
    "Nazi Party": "Hate Symbols",
    "White Supremacy": "Hate Symbols",
    "Extremist": "Hate Symbols",
}
CATEGORIES: tuple[str, ...] = (
    "Explicit",
    "Non-Explicit Nudity of Intimate parts and Kissing",
    "Swimwear or Underwear",
    "Violence",
    "Visually Disturbing",
    "Drugs & Tobacco",
    "Alcohol",
    "Rude Gestures",
    "Gambling",
    "Hate Symbols",
)

# The default fits a workplace profile picture. Names at any level work: a
# level-1 name refuses everything under it, a level-2 name only that branch.
# Nudity is refused by its two level-2 labels rather than by its level-1
# category, which would also refuse a photo of a kiss.
DEFAULT_BLOCK: tuple[str, ...] = (
    "Explicit",
    "Non-Explicit Nudity",
    "Obstructed Intimate Parts",
    "Swimwear or Underwear",
    "Rude Gestures",
    "Hate Symbols",
    "Violence",
    "Visually Disturbing",
)

DEFAULT_MIN_CONFIDENCE = 50.0      # Rekognition's own default
MAX_BYTES = 5 * 1024 * 1024        # Rekognition's limit for image bytes sent inline
TIMEOUT_SECONDS = 15


class ModerationError(Exception):
    """The image could not be checked. Never treat this as "allowed"."""


@dataclass(frozen=True)
class Label:
    name: str
    parent: str
    level: int
    confidence: float

    def __str__(self) -> str:
        return f"{self.name} {self.confidence:.1f}%"


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    hits: tuple[Label, ...] = ()          # labels that matched the block list
    labels: tuple[Label, ...] = ()        # everything Rekognition returned
    model_version: str = ""
    blocked_as: tuple[str, ...] = field(default=())   # block-list names that matched

    @property
    def reason(self) -> str:
        if self.allowed:
            return ""
        return "This image can't be used: " + ", ".join(self.blocked_as) + "."


# ---------------------------------------------------------------------------
# Judging a response (no network; works on boto3 output too)


def _ancestry(name: str, parents: dict[str, str]) -> list[str]:
    chain, seen = [name], {name}
    while True:
        up = parents.get(chain[-1]) or TAXONOMY.get(chain[-1])
        if not up or up in seen:
            return chain
        chain.append(up)
        seen.add(up)


def judge(moderation_labels: list[dict], block=DEFAULT_BLOCK, model_version: str = "") -> Verdict:
    """Compare Rekognition's ModerationLabels with a block list.

    A label is refused when it, or any category above it, is on the list.
    """
    blocked = {b.strip().casefold(): b.strip() for b in block if b.strip()}
    labels = tuple(
        Label(
            name=str(item.get("Name", "")),
            parent=str(item.get("ParentName", "") or ""),
            level=int(item.get("TaxonomyLevel", 0) or 0),
            confidence=float(item.get("Confidence", 0.0) or 0.0),
        )
        for item in moderation_labels
    )
    parents = {lab.name: lab.parent for lab in labels if lab.parent}
    hits: list[Label] = []
    matched: list[str] = []
    for lab in labels:
        for name in _ancestry(lab.name, parents):
            key = name.casefold()
            if key in blocked:
                hits.append(lab)
                if blocked[key] not in matched:
                    matched.append(blocked[key])
                break
    return Verdict(
        allowed=not hits,
        hits=tuple(hits),
        labels=labels,
        model_version=model_version,
        blocked_as=tuple(matched),
    )


# ---------------------------------------------------------------------------
# Checking the bytes before they leave


def image_kind(data: bytes) -> str:
    """'jpeg', 'png' or '' - the only two formats Rekognition reads."""
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    return ""


def validate(data: bytes) -> None:
    if not data:
        raise ModerationError("the file is empty")
    if not image_kind(data):
        raise ModerationError("not a JPEG or PNG; convert it first (Rekognition reads only those two)")
    if len(data) > MAX_BYTES:
        raise ModerationError(f"{len(data):,} bytes is over Rekognition's 5 MB limit; resize it first")


# ---------------------------------------------------------------------------
# AWS credentials and region, the same places the AWS CLI looks


@dataclass(frozen=True)
class Credentials:
    access_key: str
    secret_key: str
    token: str = ""


def _from_env() -> Credentials | None:
    key, secret = os.environ.get("AWS_ACCESS_KEY_ID"), os.environ.get("AWS_SECRET_ACCESS_KEY")
    if key and secret:
        return Credentials(key, secret, os.environ.get("AWS_SESSION_TOKEN", ""))
    return None


def _from_file() -> Credentials | None:
    path = Path(os.environ.get("AWS_SHARED_CREDENTIALS_FILE") or Path.home() / ".aws" / "credentials")
    profile = os.environ.get("AWS_PROFILE", "default")
    parser = configparser.ConfigParser()
    try:
        parser.read(path, encoding="utf-8")
    except (OSError, configparser.Error):
        return None
    if not parser.has_section(profile):
        return None
    sec = parser[profile]
    key, secret = sec.get("aws_access_key_id"), sec.get("aws_secret_access_key")
    if key and secret:
        return Credentials(key.strip(), secret.strip(), (sec.get("aws_session_token") or "").strip())
    return None


def _from_instance_role() -> Credentials | None:
    """EC2 instance role through IMDSv2. One short try; off an EC2 box it fails fast."""
    base = "http://169.254.169.254/latest"
    try:
        req = urllib.request.Request(base + "/api/token", method="PUT",
                                     headers={"X-aws-ec2-metadata-token-ttl-seconds": "300"})
        token = urllib.request.urlopen(req, timeout=1).read().decode()
        hdr = {"X-aws-ec2-metadata-token": token}
        url = base + "/meta-data/iam/security-credentials/"
        role = urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=1).read().decode().split()[0]
        doc = json.loads(urllib.request.urlopen(urllib.request.Request(url + role, headers=hdr), timeout=1).read())
        return Credentials(doc["AccessKeyId"], doc["SecretAccessKey"], doc.get("Token", ""))
    except (OSError, ValueError, KeyError, IndexError):
        return None


def find_credentials() -> Credentials:
    for source in (_from_env, _from_file, _from_instance_role):
        creds = source()
        if creds:
            return creds
    raise ModerationError(
        "no AWS credentials: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY, "
        "add a profile to ~/.aws/credentials, or run on EC2 with an instance role"
    )


def find_region(explicit: str | None = None) -> str:
    if explicit:
        return explicit
    for var in ("AWS_REGION", "AWS_DEFAULT_REGION"):
        if os.environ.get(var):
            return os.environ[var]
    path = Path(os.environ.get("AWS_CONFIG_FILE") or Path.home() / ".aws" / "config")
    profile = os.environ.get("AWS_PROFILE", "default")
    parser = configparser.ConfigParser()
    try:
        parser.read(path, encoding="utf-8")
        section = profile if profile == "default" else f"profile {profile}"
        if parser.has_option(section, "region"):
            return parser.get(section, "region").strip()
    except (OSError, configparser.Error):
        pass
    return "us-east-1"


# ---------------------------------------------------------------------------
# Signature Version 4, by hand: the whole of what boto3 would do for this call


def _hmac(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def sign_v4(method: str, host: str, path: str, query: str, headers: dict[str, str],
            body: bytes, region: str, service: str, amz_date: str,
            creds: Credentials) -> str:
    """Return the Authorization header value. `headers` must include host and x-amz-date.

    `query` is the canonical query string, already sorted and encoded.
    """
    lower = {k.lower(): " ".join(v.strip().split()) for k, v in headers.items()}
    signed = ";".join(sorted(lower))
    canonical_headers = "".join(f"{k}:{lower[k]}\n" for k in sorted(lower))
    canonical = "\n".join([
        method, path, query, canonical_headers, signed, hashlib.sha256(body).hexdigest(),
    ])
    day = amz_date[:8]
    scope = f"{day}/{region}/{service}/aws4_request"
    to_sign = "\n".join([
        "AWS4-HMAC-SHA256", amz_date, scope, hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
    ])
    key = _hmac(("AWS4" + creds.secret_key).encode("utf-8"), day)
    for part in (region, service, "aws4_request"):
        key = _hmac(key, part)
    signature = hmac.new(key, to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"AWS4-HMAC-SHA256 Credential={creds.access_key}/{scope}, SignedHeaders={signed}, Signature={signature}"


# ---------------------------------------------------------------------------
# The call


def detect(data: bytes, min_confidence: float = DEFAULT_MIN_CONFIDENCE,
           region: str | None = None, creds: Credentials | None = None) -> dict:
    """Call DetectModerationLabels and return its JSON response."""
    validate(data)
    region = find_region(region)
    creds = creds or find_credentials()
    host = f"rekognition.{region}.amazonaws.com"
    body = json.dumps({
        "Image": {"Bytes": base64.b64encode(data).decode("ascii")},
        "MinConfidence": float(min_confidence),
    }).encode("utf-8")
    amz_date = _dt.datetime.now(_dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    headers = {
        "Content-Type": "application/x-amz-json-1.1",
        "Host": host,
        "X-Amz-Date": amz_date,
        "X-Amz-Target": "RekognitionService.DetectModerationLabels",
    }
    if creds.token:
        headers["X-Amz-Security-Token"] = creds.token
    headers["Authorization"] = sign_v4("POST", host, "/", "", headers, body,
                                       region, "rekognition", amz_date, creds)
    req = urllib.request.Request(f"https://{host}/", data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as err:
        try:
            detail = json.loads(err.read())
            kind = str(detail.get("__type", "")).rsplit("#", 1)[-1]
            message = detail.get("Message") or detail.get("message") or ""
        except (ValueError, AttributeError):
            kind, message = "", ""
        raise ModerationError(f"AWS refused the call ({err.code} {kind}): {message}".rstrip(": ")) from None
    except (OSError, ValueError) as err:
        raise ModerationError(f"could not reach Rekognition in {region}: {err}") from None


def check_image(data: bytes, block=DEFAULT_BLOCK, min_confidence: float = DEFAULT_MIN_CONFIDENCE,
                region: str | None = None) -> Verdict:
    """Check one image. Raises ModerationError when it cannot be checked."""
    response = detect(data, min_confidence=min_confidence, region=region)
    return judge(response.get("ModerationLabels", []), block, response.get("ModerationModelVersion", ""))


# ---------------------------------------------------------------------------
# Command line

HELP_FLAGS = {"-help", "--help", "--h", "-h", "-?"}


def _parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="moderate_image.py", add_help=False,
        description="Refuse images that Amazon Rekognition flags as unsafe for a workplace app.",
        epilog="Exit 0 all allowed, 1 any refused, 2 error. See COMMAND.md for every option.",
    )
    p.add_argument("images", nargs="*", help="JPEG or PNG files to check")
    p.add_argument("--block", default=",".join(DEFAULT_BLOCK),
                   help="comma-separated label or category names to refuse (default: workplace profile set)")
    p.add_argument("--min-confidence", type=float, default=DEFAULT_MIN_CONFIDENCE,
                   help="ignore labels below this confidence, 0-100 (default 50)")
    p.add_argument("--region", default=None, help="AWS region (default: AWS_REGION, ~/.aws/config, us-east-1)")
    p.add_argument("--json", action="store_true", help="print one JSON object per image instead of a table")
    p.add_argument("--list-categories", action="store_true", help="print the label taxonomy and the default block list")
    return p


def _list_categories() -> str:
    lines = []
    for cat in CATEGORIES:
        children = [c for c, parent in TAXONOMY.items() if parent == cat]
        if cat in DEFAULT_BLOCK:
            mark = "x"
        elif any(c in DEFAULT_BLOCK for c in children):
            mark = "-"
        else:
            mark = " "
        lines.append(f"[{mark}] {cat}")
        for child, parent in TAXONOMY.items():
            if parent == cat:
                mark = "x" if (child in DEFAULT_BLOCK or cat in DEFAULT_BLOCK) else " "
                lines.append(f"    [{mark}] {child}")
    lines.append("")
    lines.append("[x] = refused by default   [-] = partly refused   [ ] = allowed")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = _parser()
    if any(a in HELP_FLAGS for a in argv):
        parser.print_help()
        return 0
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return 2
    if args.list_categories:
        print(_list_categories())
        return 0
    if not args.images:
        parser.print_usage(sys.stderr)
        print("moderate_image.py: give at least one image", file=sys.stderr)
        return 2
    if not 0 <= args.min_confidence <= 100:
        print("moderate_image.py: --min-confidence must be 0 to 100", file=sys.stderr)
        return 2
    block = [b for b in args.block.split(",") if b.strip()]

    worst = 0
    width = max(len(name) for name in args.images)
    for name in args.images:
        try:
            data = Path(name).read_bytes()
            verdict = check_image(data, block, args.min_confidence, args.region)
        except (OSError, ModerationError) as err:
            worst = 2
            if args.json:
                print(json.dumps({"image": name, "status": "error", "error": str(err)}))
            else:
                print(f"{name:<{width}}  ERROR    {err}")
            continue
        if not verdict.allowed and worst < 1:
            worst = 1
        if args.json:
            print(json.dumps({
                "image": name,
                "status": "allowed" if verdict.allowed else "refused",
                "blocked_as": list(verdict.blocked_as),
                "labels": [lab.__dict__ for lab in verdict.labels],
                "model_version": verdict.model_version,
            }))
        elif verdict.allowed:
            print(f"{name:<{width}}  OK")
        else:
            print(f"{name:<{width}}  REFUSED  " + "; ".join(str(h) for h in verdict.hits))
    return worst


if __name__ == "__main__":
    raise SystemExit(main())

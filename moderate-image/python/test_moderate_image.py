#!/usr/bin/env python3
# evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
# Created by Kelly Michels · kelly@evomedia.net
# Licensed under the MIT License. See LICENSE.

"""Offline tests: no AWS account and no network needed.

    python -m unittest test_moderate_image.py
"""

from __future__ import annotations

import contextlib
import io
import os
import tempfile
import unittest
from unittest import mock

import moderate_image as mi

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200

SWIMWEAR = [
    {"Name": "Swimwear or Underwear", "ParentName": "", "TaxonomyLevel": 1, "Confidence": 97.4},
    {"Name": "Female Swimwear or Underwear", "ParentName": "Swimwear or Underwear", "TaxonomyLevel": 2, "Confidence": 97.4},
]
KISS = [
    {"Name": "Non-Explicit Nudity of Intimate parts and Kissing", "ParentName": "", "TaxonomyLevel": 1, "Confidence": 88.0},
    {"Name": "Kissing on the Lips", "ParentName": "Non-Explicit Nudity of Intimate parts and Kissing", "TaxonomyLevel": 2, "Confidence": 88.0},
]


class SignatureV4(unittest.TestCase):
    def test_matches_the_aws_documented_example(self):
        # AWS's worked SigV4 example: IAM ListUsers, 2015-08-30 12:36:00 UTC,
        # with AWS's published example keys.
        creds = mi.Credentials("AKIDEXAMPLE", "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY")
        headers = {
            "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
            "Host": "iam.amazonaws.com",
            "X-Amz-Date": "20150830T123600Z",
        }
        auth = mi.sign_v4("GET", "iam.amazonaws.com", "/", "Action=ListUsers&Version=2010-05-08",
                          headers, b"", "us-east-1", "iam", "20150830T123600Z", creds)
        self.assertEqual(
            auth,
            "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, "
            "SignedHeaders=content-type;host;x-amz-date, "
            "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
        )


class Judge(unittest.TestCase):
    def test_nothing_returned_is_allowed(self):
        v = mi.judge([])
        self.assertTrue(v.allowed)
        self.assertEqual(v.reason, "")

    def test_swimwear_is_refused_by_default(self):
        v = mi.judge(SWIMWEAR)
        self.assertFalse(v.allowed)
        self.assertEqual(v.blocked_as, ("Swimwear or Underwear",))
        self.assertIn("Swimwear or Underwear", v.reason)

    def test_a_kiss_is_not_refused_by_default(self):
        self.assertTrue(mi.judge(KISS).allowed)

    def test_level_three_walks_up_to_its_category(self):
        labels = [{"Name": "Exposed Female Nipple", "ParentName": "Explicit Nudity", "TaxonomyLevel": 3, "Confidence": 91.0}]
        v = mi.judge(labels)
        self.assertFalse(v.allowed)
        self.assertEqual(v.blocked_as, ("Explicit",))

    def test_alcohol_is_allowed_by_default_and_refused_on_request(self):
        labels = [{"Name": "Alcoholic Beverages", "ParentName": "Alcohol", "TaxonomyLevel": 2, "Confidence": 80.0}]
        self.assertTrue(mi.judge(labels).allowed)
        self.assertFalse(mi.judge(labels, ["alcohol"]).allowed)

    def test_every_default_name_is_in_the_taxonomy(self):
        known = set(mi.CATEGORIES) | set(mi.TAXONOMY)
        for name in mi.DEFAULT_BLOCK:
            self.assertIn(name, known)


class Validate(unittest.TestCase):
    def test_jpeg_and_png_pass(self):
        mi.validate(JPEG)
        mi.validate(PNG)

    def test_other_formats_and_big_files_are_refused(self):
        for data in (b"", b"GIF89a" + b"\x00" * 50, b"RIFF....WEBPVP8 ", JPEG + b"\x00" * mi.MAX_BYTES):
            with self.assertRaises(mi.ModerationError):
                mi.validate(data)


class CommandLine(unittest.TestCase):
    def run_cli(self, argv, response=None, error=None):
        out = io.StringIO()
        def fake(data, min_confidence, region):
            if error:
                raise mi.ModerationError(error)
            return response or {"ModerationLabels": []}
        with mock.patch.object(mi, "detect", lambda data, min_confidence, region: fake(data, min_confidence, region)), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            code = mi.main(argv)
        return code, out.getvalue()

    def image(self, data=JPEG):
        f = tempfile.NamedTemporaryFile(suffix=".jpg", delete=False)
        f.write(data)
        f.close()
        self.addCleanup(os.unlink, f.name)
        return f.name

    def test_exit_codes(self):
        path = self.image()
        self.assertEqual(self.run_cli([path])[0], 0)
        code, text = self.run_cli([path], {"ModerationLabels": SWIMWEAR})
        self.assertEqual(code, 1)
        self.assertIn("REFUSED", text)
        code, text = self.run_cli([path], error="AWS refused the call (400 AccessDeniedException)")
        self.assertEqual(code, 2)
        self.assertIn("ERROR", text)

    def test_every_help_spelling(self):
        for flag in ("-help", "--help", "--h", "-h", "-?"):
            code, text = self.run_cli([flag])
            self.assertEqual(code, 0, flag)
            self.assertIn("--min-confidence", text)

    def test_no_images_is_a_usage_error(self):
        self.assertEqual(self.run_cli([])[0], 2)

    def test_list_categories(self):
        code, text = self.run_cli(["--list-categories"])
        self.assertEqual(code, 0)
        self.assertIn("[x] Swimwear or Underwear", text)
        self.assertIn("[ ] Alcohol", text)


if __name__ == "__main__":
    unittest.main()

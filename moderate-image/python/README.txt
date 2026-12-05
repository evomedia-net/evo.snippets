evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.

moderate-image
==============

Checks an uploaded image with Amazon Rekognition DetectModerationLabels
and refuses it when it shows something that does not belong in a workplace
app: nudity, swimwear or underwear, rude gestures, hate symbols, violence or
disturbing scenes. One call per image, about a tenth of a cent each.

Written for a profile picture upload, where the picture is shown to everyone
the person works with and there is nobody to review it by hand.

Standard library only. The AWS request is signed in the script itself
(Signature Version 4, checked against AWS's published example in the tests),
so there is no boto3 to install. If your app already uses boto3, keep it and
use only judge() from here; see With boto3 (#with-boto3).

INSTALL.md (INSTALL.md) is a step-by-step guide: the AWS user, the one
permission it needs, the AI opt-out, and the upload code. Everything below is
the reference.

Run it
------

    ./run.sh photo.jpg

    .\run.ps1 photo.jpg

    photo.jpg  REFUSED  Swimwear or Underwear 97.4%; Female Swimwear or Underwear 97.4%
    team.png   OK

Exit 0 when every image is allowed, 1 when any is refused, 2 on an error. An
error is never an "allowed": in an upload path, treat exit 2 as a refusal.

Every option: ../COMMAND.md.

In your upload code
-------------------

    from moderate_image import ModerationError, check_image

    def accept_profile_picture(jpeg_bytes: bytes) -> str | None:
        """Return an error message for the person, or None when the picture is fine."""
        try:
            verdict = check_image(jpeg_bytes)
        except ModerationError:
            return "The picture could not be checked right now. Try again in a minute."
        if not verdict.allowed:
            return verdict.reason   # "This image can't be used: Swimwear or Underwear."
        return None

Check the picture after your own resize and re-encode, so the bytes that
are checked are the bytes that are stored and shown. Rekognition reads only
JPEG and PNG, up to 5 MB sent inline and at least 80 pixels on each side, and
the re-encode takes care of all three.

With boto3
----------

    import boto3
    from moderate_image import judge

    resp = boto3.client("rekognition").detect_moderation_labels(
        Image={"Bytes": jpeg_bytes}, MinConfidence=50,
    )
    verdict = judge(resp["ModerationLabels"], model_version=resp.get("ModerationModelVersion", ""))

boto3 does the signing and finds the credentials; judge() does the part
boto3 does not: deciding which labels mean "refuse".

What is refused
---------------

./run.sh --list-categories prints the whole taxonomy with the default
marked:

| Category (level 1) | Default |
| --- | --- |
| Explicit | refused |
| Non-Explicit Nudity of Intimate parts and Kissing | partly: Non-Explicit Nudity and Obstructed Intimate Parts refused, Kissing on the Lips allowed |
| Swimwear or Underwear | refused |
| Violence (Weapons, Graphic Violence) | refused |
| Visually Disturbing | refused |
| Rude Gestures | refused |
| Hate Symbols | refused |
| Drugs & Tobacco | allowed |
| Alcohol | allowed |
| Gambling | allowed |

Pass --block (or block= in code) with your own names. A level-1 name
refuses everything under it, a level-2 name only that branch, and matching
ignores case. Level-3 labels are walked up to their level-1 category, so a
block list of level-1 and level-2 names catches them.

Confidence
----------

Rekognition returns only labels at or above MinConfidence. The default is
50, Rekognition's own. Lower catches more and refuses more good pictures;
higher lets more through. For a profile picture a wrongly refused photo costs
the person ten seconds and a different photo, so the default leans toward
refusing.

Credentials and region
----------------------

Looked for in the same places as the AWS CLI, in this order:

1. AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and optional AWS_SESSION_TOKEN
2. ~/.aws/credentials, profile AWS_PROFILE or default
3. An EC2 instance role, through IMDSv2 (one short try)

Region: --region, then AWS_REGION / AWS_DEFAULT_REGION, then
~/.aws/config, then us-east-1.

The only permission the key needs is rekognition:DetectModerationLabels.

What it sends, and where
------------------------

The image bytes go to rekognition.<region>.amazonaws.com over HTTPS, once,
and nowhere else. Nothing is written to disk. AWS may keep images sent to its
AI services to improve them unless your AWS organization opts out; INSTALL.md
covers the opt-out, and it is worth doing before the first real upload.

Tests
-----

Offline, with no AWS account:

    python -m unittest test_moderate_image.py

They check the request signature against AWS's documented example, the block
list logic, the format and size checks, every help spelling and the exit codes.

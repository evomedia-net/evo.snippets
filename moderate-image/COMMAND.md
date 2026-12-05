<!--
evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.
-->

# moderate-image — command reference

Every option the check takes, what it does, and a command you can paste.

## Running it

[`python/`](python/) ships `run.ps1` and `run.sh`, which pass every argument
straight through. The same command line works on Windows and Linux.

```
./run.sh  photo.jpg
.\run.ps1 photo.jpg
```

Or call the program directly, if Python 3.9+ is on your PATH:

```
python moderate_image.py photo.jpg
```

Exit code 0 when every image is allowed, 1 when any is refused, 2 on an error
(unreadable file, not JPEG or PNG, over 5 MB, no credentials, AWS refused the
call). When one image errors and another is refused, the exit code is 2.

## What to check

| Argument | Default | What it does |
| --- | --- | --- |
| `images` | none | One or more JPEG or PNG files. Each is sent to Rekognition once. |

```
./run.sh photo.jpg
./run.sh a.jpg b.png c.jpg
```

## What is refused

| Option | Default | What it does |
| --- | --- | --- |
| `--block LIST` | the workplace profile set | Comma-separated label or category names to refuse. A level-1 name refuses everything under it, a level-2 name only that branch. Case does not matter. |
| `--min-confidence N` | `50` | Rekognition leaves out labels below this confidence, 0 to 100. Lower refuses more. |
| `--list-categories` | | Print the taxonomy with the default block list marked, then exit 0. |

```
./run.sh photo.jpg --block "Explicit,Hate Symbols"
./run.sh photo.jpg --block "Explicit,Non-Explicit Nudity,Swimwear or Underwear,Alcohol"
./run.sh photo.jpg --min-confidence 70
./run.sh --list-categories
```

## Where it asks

| Option | Default | What it does |
| --- | --- | --- |
| `--region R` | `AWS_REGION`, `AWS_DEFAULT_REGION`, `~/.aws/config`, then `us-east-1` | The AWS region whose Rekognition endpoint is called. |

```
./run.sh photo.jpg --region us-west-2
```

## Output

| Option | Default | What it does |
| --- | --- | --- |
| `--json` | off | One JSON object per image, per line: `image`, `status` (`allowed`, `refused` or `error`), `blocked_as`, `labels`, `model_version`, or `error`. |

```
./run.sh photo.jpg --json
{"image": "photo.jpg", "status": "refused", "blocked_as": ["Swimwear or Underwear"], "labels": [...], "model_version": "..."}
```

## Help

`-help`, `--help`, `--h`, `-h` and `-?` all print the usage and exit 0.

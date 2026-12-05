<!--
evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
Created by Kelly Michels · kelly@evomedia.net
Licensed under the MIT License. See LICENSE.
-->

# moderate-image — setup guide

A step-by-step guide to adding an image check to an upload, from an AWS
account with nothing set up to a refused photo in your app. Plan on about
twenty minutes.

---

## What it is for

A person uploads a profile picture. Everyone they work with will see it next
to their name. You want to refuse nudity, swimwear, rude gestures and hate
symbols before the picture is saved, without a person reviewing every upload.

This sends the picture to Amazon Rekognition once, reads back the labels it
found, and answers allowed or refused.

---

## Step 1 — Check you have Python

```
python --version
```

You want **3.9 or newer**. If the command is not found, try `python3` and
`py`. Nothing else is installed: the script uses only what Python ships with.

## Step 2 — Make an AWS user with one permission

In the AWS console, open **IAM**, then **Policies**, then **Create policy**.
Choose the **JSON** tab and paste:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "rekognition:DetectModerationLabels",
      "Resource": "*"
    }
  ]
}
```

Click **Next**, then set **Policy name** to `image-moderation` and click
**Create policy**.

Then make a user that has only this policy:

1. In IAM, open **Users**, click **Create user**, set **User name** to
   `image-moderation`, and click **Next**.
2. Choose **Attach policies directly**, search for `image-moderation`, tick it,
   click **Next**, then **Create user**.
3. Open the new user, go to the **Security credentials** tab, and click
   **Create access key**.
4. Choose **Application running outside AWS**, click **Next**, then
   **Create access key**.
5. Copy the **Access key** and the **Secret access key** now. The secret is
   shown only once; **Download .csv file** keeps a copy.

The key can check images and do nothing else in your account, so a leaked key
costs at most some image checks.

### On EC2: use the instance role instead of a key

If the app runs on an EC2 instance, give the policy to the instance's role
and skip the user and keys above. The script finds the role by itself.

1. In the **EC2** console, open **Instances** and click the instance. On the
   **Details** tab, look at **IAM Role**.
2. **If it names a role:** click the role name. On the role's page, click
   **Add permissions**, then **Attach policies**, search for
   `image-moderation`, tick it, and click **Add permissions**.
3. **If it shows nothing:** in IAM open **Roles**, click **Create role**,
   choose **AWS service** and use case **EC2**, click **Next**, tick
   `image-moderation`, click **Next**, name it `app-server`, and click
   **Create role**. Back on the instance, choose **Actions**, **Security**,
   **Modify IAM role**, pick `app-server`, and click **Update IAM role**.
4. **If the app runs in Docker on that instance:** choose **Actions**,
   **Instance settings**, **Modify instance metadata options**, set
   **Metadata response hop limit** to `2`, and click **Save**. With the
   default of 1, a container cannot reach the role and the script reports
   "no AWS credentials".

No restart is needed. The role's new permission applies within a minute or so.

## Step 3 — Turn off AI training on your images

By default AWS may store images sent to Rekognition and use them to improve
the service. For pictures of your users' faces, opt out first.

This is an AWS Organizations policy, set from the management account (a
single account can create an organization of one):

1. Open **AWS Organizations**, then **Policies**, then **AI services opt-out policies**.
2. Choose **Enable AI services opt-out policies** if it is off.
3. Choose **Opt out from all services** and confirm.

The policy it attaches is:

```json
{
  "services": {
    "default": {
      "opt_out_policy": {
        "@@assign": "optOut"
      }
    }
  }
}
```

AWS's guide: [Opt out from all supported AWS AI services](https://docs.aws.amazon.com/organizations/latest/userguide/orgs_manage_policies_ai-opt-out_all.html).

## Step 4 — Give the script the key

Either environment variables on the server:

```
AWS_ACCESS_KEY_ID=AKIA...
AWS_SECRET_ACCESS_KEY=...
AWS_REGION=us-east-1
```

or a profile in `~/.aws/credentials`, the same file the AWS CLI uses.

## Step 5 — Try it on one picture

```bash
./run.sh /path/to/photo.jpg
```

```powershell
.\run.ps1 C:\path\to\photo.jpg
```

You get `OK` or `REFUSED` with the labels that caused it. A beach photo is the
quickest way to see a refusal.

If it says `ERROR`, the message names the cause: no credentials, a missing
permission (`AccessDeniedException`), a file that is not JPEG or PNG, or one
over 5 MB.

## Step 6 — Call it from your upload

Copy `moderate_image.py` next to your code and call it after you resize and
re-encode the picture, before you save it:

```python
from moderate_image import ModerationError, check_image

try:
    verdict = check_image(jpeg_bytes)
except ModerationError:
    return refuse("The picture could not be checked right now. Try again in a minute.")
if not verdict.allowed:
    return refuse(verdict.reason)
save(jpeg_bytes)
```

Two rules make it safe:

- **Fail closed.** When the check cannot run (AWS down, key wrong), refuse the
  upload. A check that lets pictures through when it breaks is not a check.
- **Check what you store.** Run it on the final JPEG, not the original file, so
  a crop cannot reveal something the check did not see.

---

## What it costs

DetectModerationLabels is billed per image, about $0.001 each for the first
million a month in US regions, and new AWS accounts get a free monthly
allowance in their first year. A profile picture is checked once when it is
uploaded, so the cost is effectively nothing. Current prices:
[Amazon Rekognition pricing](https://aws.amazon.com/rekognition/pricing/).

## If something did not work

### "no AWS credentials"

None of the three places had a key: environment variables, `~/.aws/credentials`
or an EC2 role. Set the variables in the same shell or service that runs the
script.

### "AccessDeniedException"

The key works but the policy in Step 2 is not attached to it.

### "not a JPEG or PNG"

Rekognition reads only those two. Convert first; your upload code's re-encode
does this anyway.

### A good photo is refused

Look at the label it names. A sleeveless top can read as swimwear at low
confidence. Raise `--min-confidence` to 60 or 70, or drop that name from the
block list, and run the same photo again.

The full reference is in [README.md](README.md); every option is in
[COMMAND.md](../COMMAND.md).

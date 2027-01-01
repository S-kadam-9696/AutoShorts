# AutoShorts

Google Drive → Groq metadata → Google Sheets → YouTube Shorts, run by GitHub Actions.
Based on the original project by [Nilansh Singh](https://github.com/Nilansh7).

## Safety defaults
- Uploads are **private** unless you choose otherwise.
- The daily schedule is **off** until the repository variable `ENABLE_SCHEDULE` is `true`.
- One video per run. A Drive file is never uploaded twice to the same channel tab.
- Only videos up to 3 minutes that are vertical are uploaded (see `ALLOW_LANDSCAPE`).

## Setup

### 1. Google Cloud
1. Enable YouTube Data API v3, Google Drive API and Google Sheets API.
2. OAuth consent screen: user type External, then **Publish app**. In "Testing" the refresh token expires after 7 days.
3. Credentials → Create OAuth client ID → **Desktop app** → download the JSON.

The client must be the same one stored in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. A refresh token only works with the client that created it. Tokens made in OAuth Playground use Playground's own client unless you tick "Use your own OAuth credentials" and enter your client, which is the usual cause of `unauthorized_client`.

### 2. Refresh tokens (on your computer, Node 22)
```bash
git clone https://github.com/S-kadam-9696/AutoShorts.git
cd AutoShorts
npm ci
# put the downloaded JSON here, named oauth_credentials.json
npm run token
```
Open the printed URL in a browser on the same computer and allow all permissions. Use Advanced → Continue on the "unverified app" screen.

- `GOOGLE_REFRESH_TOKEN`: log in with the Google account that owns the Drive folder and the Sheet.
- `YOUTUBE_REFRESH_TOKEN`: run the command again and pick the YouTube channel's account.

### 3. Drive, Sheet, Groq
- Folder ID: the last part of `drive.google.com/drive/folders/<ID>`. **Share the folder with the Drive account**.
- Sheet ID: from `docs.google.com/spreadsheets/d/<ID>/edit`. An empty sheet is fine.
- Groq key: https://console.groq.com/keys
- Name videos meaningfully (`surya-namaskar-for-beginners.mp4`). The AI reads the file name, folder name and Drive description, **not the video itself**.

### 4. GitHub secrets
Repository → **Settings** → **Secrets and variables** → **Actions** → **Secrets**:

| Name | Value |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client |
| `GOOGLE_REFRESH_TOKEN` | Drive and Sheets token |
| `YOUTUBE_REFRESH_TOKEN` | YouTube token (if a different account) |
| `GROQ_API_KEY` | Groq key (`GROQ_API` also accepted) |
| `SHEET_ID`, `DRIVE_FOLDER_ID` | from step 3 |
| `CHANNELS_JSON` | only for several channels |

Repository variables (**Variables** tab, all optional): `ENABLE_SCHEDULE`, `PRIVACY_STATUS`, `UPLOADS_PER_RUN`, `ALLOW_LANDSCAPE`, `CONTENT_NICHE`, `CONTENT_LANGUAGE`, `TOPIC_MODE` (`random` = old health-topic mode), `GROQ_MODEL`, `SHEET_TAB`.

### 5. Check the connection first (no uploads)
The **diagnose** option needs the updated workflow from the pull request (`docs/upload.yml` copied to `.github/workflows/upload.yml`).
1. Actions → **Daily Shorts Upload** → **Run workflow**.
2. Tick **diagnose**, run it. Read the log:
   - `OK` lines: the token works, the client matches, the Drive folder and Sheet are reachable, and the YouTube channel title is shown.
   - `FAIL` lines come with a hint. `unauthorized_client` means the token was made with a different OAuth client than `GOOGLE_CLIENT_ID`.
   - `WARN` for the YouTube channel name means the token lacks `youtube.readonly`. Uploads only need `youtube.upload`.
   The channel title appears in the log. Logs of a public repository can be read by others.

### 6. First dry run
1. Put one vertical video of 3 minutes or less in the Drive folder.
2. Run the workflow with **dry_run** ticked. Nothing is uploaded or written to the sheet.
3. The run summary shows the new video count and one proposed title.
4. When that looks right, run again with dry_run unticked, privacy `private`, count `1`.
5. Check YouTube Studio, the sheet and the `Dashboard` tab.
6. Only then set the variable `ENABLE_SCHEDULE` to `true`. GitHub may start scheduled runs late, and disables schedules in public repositories after 60 days without repository activity.

## Multiple channels
Secret `CHANNELS_JSON`. **Each channel must have its own `refreshToken`**; the run stops with a clear error if one is missing, so a video can never go to the wrong YouTube account.
```json
[
  {"name":"yoga","folderId":"ID1","sheetTab":"yoga","refreshToken":"TOKEN1"},
  {"name":"tech","folderId":"ID2","sheetTab":"tech","refreshToken":"TOKEN2","language":"Marathi"}
]
```
Each channel needs its own sheet tab. Ask for a specific channel with the workflow input `channel`.

## Sheet statuses
| Status | Meaning |
|---|---|
| pending | waiting, or a temporary error: retried next run |
| uploading | outcome unknown: check YouTube Studio; set `pending` only if the video is not there |
| uploaded | done |
| failed | read `error`, fix, set `pending` |
| skipped | longer than 3 minutes, or landscape |
| duplicate | same content as another file |

A row can also say "Uploaded to … but the sheet could not be updated": the video exists, so check it and fill in the row by hand.

Some phone videos are stored sideways and Drive reports them as landscape. Set the repository variable `ALLOW_LANDSCAPE` to `true` and change the row back to `pending`.

## Local commands
`cp .env.example .env` and fill it in. `npm run diagnose` checks the connection read-only. `npm start` runs an upload (`DRY_RUN=true` uploads nothing). `npm test` runs the tests, which use mocks and do **not** call Google or Groq.

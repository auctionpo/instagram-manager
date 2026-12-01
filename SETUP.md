# Setup — Instagram Manager

You only do this once. Plan on about 30–45 minutes, most of it in step 4 (Meta's developer site).

You'll end up with:
- **The editor page** at `https://YOUR-GITHUB-NAME.github.io/instagram-manager/`, which you can open from any browser.
- **The poster**: a GitHub Action that checks the queue every 10 minutes and posts whatever is due. Your computer doesn't need to be on.

> Button and menu names on GitHub and Meta change from time to time. If something is worded a little differently, look for the nearest match.

---

## 1. Make your Instagram a Professional account

Instagram app → **Settings → Account type and tools → Switch to professional account**. Choose **Creator** (or Business). It's free, and you can switch back later.

## 2. Put the files on GitHub

1. Go to github.com → **+** (top right) → **New repository**.
   - Name: `instagram-manager`
   - Select **Public**. Free accounts need a public repo to get GitHub Pages.
   - Leave everything else as it is → **Create repository**.
2. On the new repo page, click **uploading an existing file**, then drag in **everything** from the unzipped folder.
   - ⚠️ The folder contains two hidden items, `.github` and `.nojekyll`, and the poster won't run without `.github`. On a Mac, press **Cmd + Shift + .** in Finder to show hidden files before you drag. Check after uploading that the repo shows a `.github` folder. If drag-and-drop skips it, use **GitHub Desktop** (free) to upload the folder instead.
3. Click **Commit changes**.

## 3. Turn on GitHub Pages

Repo → **Settings → Pages**
- Source: **Deploy from a branch**
- Branch: **main**, folder **/ (root)** → **Save**

After a minute or two, the page shows your link: `https://YOUR-GITHUB-NAME.github.io/instagram-manager/`. That's your editor. Bookmark it.

## 4. Get an Instagram key (Meta developer app)

1. Go to **developers.facebook.com** and log in with Facebook. Accept the developer terms if asked.
2. **My Apps → Create app**.
   - Use case: choose the Instagram one (**"Manage messaging & content on Instagram"**).
   - Name it anything, e.g. "My IG Manager". Create it.
3. In the app's dashboard, open **Instagram → API setup with Instagram login**.
4. Under **Generate access tokens**, click **Add account** and log in to the Instagram account you want to post to. Allow the permissions it asks for, especially content publishing.
5. Click **Generate token** next to that account and **copy the long text**. That's your Instagram key. Keep it handy for step 6.

## 5. Create a GitHub key for the editor page

The editor saves your queue and images into the repo, and stores the Instagram key for you, so it needs permission.

1. GitHub → your profile picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Name: `instagram-manager`. Expiration: whatever you're comfortable with (up to 1 year).
3. Repository access: **Only select repositories** → `instagram-manager`.
4. Permissions (Repository):
   - **Contents: Read and write**: saves the queue and images
   - **Actions: Read and write**: lets PUBLISH NOW start the poster right away
   - **Secrets: Read and write**: lets the ACCOUNT panel store the Instagram key, and lets the key renew itself
5. **Generate token** and copy it.
6. Open your editor page. It shows **CONNECT TO GITHUB**:
   - Repository: `YOUR-GITHUB-NAME/instagram-manager` (usually already filled in)
   - Branch: `main`
   - GitHub key: paste → **CONNECT**

The key stays in that browser only. Do this once per browser or computer you use. To disconnect a browser, use **ACCOUNT → DISCONNECT**.

## 6. Add the Instagram account

1. In the editor, click **ACCOUNT:** (top left).
2. Paste the Instagram key from step 4 into **PASTE THE KEY** and click **SAVE**.
   The editor checks which Instagram account the key belongs to and stores it encrypted in GitHub. It's never visible in the code or to visitors.
3. **Let the key renew itself (recommended):** repo → **Settings → Secrets and variables → Actions → New repository secret**, name it `GH_PAT`, and paste the **same GitHub key from step 5**. A weekly action uses it to keep the Instagram key from expiring.

**Switching to a different Instagram account later:** repeat step 4 for the other account (log in with it at step 4.4), then **ACCOUNT → PASTE THE KEY → SAVE**. The next post goes to the new account.

## 7. Test it

1. Repo → **Actions** tab. If GitHub asks, click **"I understand my workflows, go ahead and enable them"**.
2. Click **Publish to Instagram → Run workflow**. After it finishes (green check), refresh your editor page: **ACCOUNT** shows @yourname and its status is **OK**.
   - Red text under the header means something needs fixing. It tells you what (usually the Instagram key: add a fresh one under ACCOUNT).
3. Make a test post: set it to **HOLD**, COMMIT, then click **PUBLISH NOW** on it. It should appear on Instagram within a couple of minutes, and the card turns **LIVE** with a **PUBLISHED** link.
4. Tomorrow (Instagram only renews keys that are at least a day old): **Actions → Refresh Instagram key → Run workflow**, to check the renewal works.

---

## Good to know

- **Time zone:** posts use New York time. To change it, edit `posts.json` in the repo and replace `"America/New_York"` with another [time zone name](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones).
- **Timing:** GitHub checks the queue every 10 minutes and sometimes starts the check a few minutes late, so a post can land up to about 15 minutes after its target time.
- **If nothing gets posted for 60 days**, GitHub may pause the scheduled poster. It emails you when this happens. Re-enable it under **Actions**.
- **Numbers in the diamonds** count active (QUEUE) posts only, in posting order. Click a post's **STATUS** to switch it between QUEUE and HOLD.
- **Exact-date posts** are placed by their date, so they can't be dragged or moved with ▲▼. Change the date with EDIT instead.
- **Space:** about 1 GB in total. Use **CLEAR PUBLISHED** now and then; it removes the files of published posts (they stay on Instagram).
- **Videos** post as Reels. They must be MP4/MOV, 3 seconds to 15 minutes, and under 100 MB (GitHub's file limit).
- **Public repo:** your queued captions and images can be seen by anyone who digs into the repo before they're posted.
- **Try it without connecting:** add `?demo` to the page address to play with sample posts. Nothing is saved.

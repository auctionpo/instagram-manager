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

Meta changed this in late October 2026: new apps use **"API setup with Unified login"**. (Older guides mention "API setup with Instagram login", which new apps no longer have.) You need a Facebook login for developers.facebook.com; any Facebook account works, even one tied to a different Instagram.

1. **Create the app:** developers.facebook.com → **My Apps → Create App** → name + email → **Next** → use case **Manage messaging & content on Instagram** → **Next** → business portfolio: pick yours or **I don't want to connect a business portfolio yet** → **Create app**.
2. **Permissions:** **Use cases → Customize** (Instagram) → **Permissions and features** → click **Add** next to **instagram_basic** and **instagram_content_publish**. (Skip the `instagram_business_…` ones; they belong to the old setup.)
3. **Business portfolio** (free, no verification): if **API setup with Unified login** is missing from the left menu, click **Business portfolio → Create new account** and fill in a name, your name and an email.
4. **Put your Instagram in the portfolio:** business.facebook.com → choose your portfolio (top left) → **Settings → Business settings → Accounts → Instagram accounts → + Add** → log in with the account you'll post to.
5. **Configuration:** in the app, **API setup with Unified login → 1. Configure your app → Create new configuration** → keep the defaults → **Create from template**.
6. **Tester:** **2. Generate access tokens → Add account → Instagram Tester** → add your account. Accept on instagram.com (desktop browser): **Settings → Website permissions → Apps and websites → Tester invites → Accept**.
7. **Key:** refresh the app page → **Generate token** next to your account → **Continue with Instagram** → select your portfolio and Instagram account (skip ad accounts) → copy the key. **Meta shows it only once**; if you lose it, generate a new one.

This key doesn't expire by default. It stops working only if the app or the Instagram account is removed from the portfolio; then generate a new one and paste it under ACCOUNT.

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
3. **Only for older keys (apps created before late Oct 2026):** those expire after 60 days. To have them renew themselves, add a repository secret named `GH_PAT` (repo → **Settings → Secrets and variables → Actions → New repository secret**) containing the **same GitHub key from step 5**. Keys from new apps never expire, so you can skip this.

**Switching to a different Instagram account later:** add the other account to the portfolio and as a tester (steps 4.4 and 4.6), generate its key (4.7), then **ACCOUNT → PASTE THE KEY → SAVE**. The next post goes to the new account.

## 7. Test it

1. Repo → **Actions** tab. If GitHub asks, click **"I understand my workflows, go ahead and enable them"**.
2. Click **Publish to Instagram → Run workflow**. After it finishes (green check), refresh your editor page: **ACCOUNT** shows @yourname and its status is **OK**.
   - Red text under the header means something needs fixing. It tells you what (usually the Instagram key: add a fresh one under ACCOUNT).
3. Make a test post: set it to **HOLD**, COMMIT, then click **PUBLISH NOW** on it. It should appear on Instagram within a couple of minutes, and the card turns **LIVE** with a **PUBLISHED** link.
4. Optional: **Actions → Refresh Instagram key → Run workflow**. For new keys it simply reports that the key doesn't expire.

---

## Hosting the page on your own site instead (optional)

The editor page can live on any regular web host you upload files to by FTP, while GitHub keeps storing the queue and doing the posting:

1. Do steps 1–5 above (GitHub Pages must stay on: Instagram downloads the images from it).
2. Upload `index.html`, `style.css`, `app.js`, `schedule.js`, `sealedbox.js` and the `fonts` folder to a folder on your site.
3. Open that page. Under **CONNECT TO GITHUB** type the repository as `owner/name` (it can't be guessed outside github.io), branch `main`, and your GitHub key.
4. Click **ACCOUNT:** and paste your Instagram key, if you haven't already.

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

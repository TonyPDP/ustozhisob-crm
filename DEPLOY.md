# УстозХисоб — Production Deployment Guide

## What was wrong (root cause)

The original app stored **all data in `localStorage`** — a browser-only storage that is private to each device. Every user/browser had a completely separate copy of the data. When a Teacher added a student on their laptop, the data was saved into their browser's localStorage only. The Admin, opening the app on a different device, saw their own empty localStorage. There was no backend and no shared database at all.

## What was fixed

A Node.js/Express backend (`server.js`) was added. The HTML file (`index.html`) was updated to:

- Fetch the database from `GET /api/db` on load instead of reading localStorage.
- Save the database to `POST /api/db` (debounced 800 ms) instead of writing localStorage.
- Refresh data from the server every time a page is navigated to (`goToPage` is now async).
- Show a loading spinner while the initial server fetch completes.

`localStorage` is still used only for per-user preferences (language, theme, sidebar state) — things that should stay per-device.

---

## File structure

After setup your project should look like this:

```
your-repo/
  index.html        ← patched frontend (rename from index_patched.html)
  server.js         ← Express backend
  package.json
  railway.json
  .gitignore
  data/             ← auto-created at runtime (local dev only, git-ignored)
```

---

## Step 1 — Rename the HTML file

The patched HTML was saved as `index_patched.html` to avoid overwriting the original. Before deploying, rename it:

```
index_patched.html  →  index.html
```

---

## Step 2 — Local development (no database needed)

```bash
npm install
node server.js
# Open http://localhost:3000
```

Data is stored in `data/db.json`. This file is created automatically and is git-ignored.

---

## Step 3 — Deploy to Railway

### 3a. Push your code to GitHub

```bash
git init
git add .
git commit -m "Add production backend"
git remote add origin https://github.com/YOUR_USER/YOUR_REPO.git
git push -u origin main
```

### 3b. Create a Railway project

1. Go to [railway.app](https://railway.app) and sign in.
2. Click **New Project → Deploy from GitHub repo**.
3. Select your repository.
4. Railway will detect `package.json` and deploy automatically.

### 3c. Add a PostgreSQL database (REQUIRED for persistence)

Without PostgreSQL, Railway restarts will wipe the JSON file and **all data will be lost**.

1. In your Railway project, click **+ New → Database → Add PostgreSQL**.
2. Railway automatically adds the `DATABASE_URL` environment variable to your service.
3. **Redeploy** the service (or it picks it up on the next deploy automatically).

That's it. The server detects `DATABASE_URL` and switches to PostgreSQL automatically.

### 3d. Verify the deployment

Open your Railway URL and check:

```
https://YOUR-APP.railway.app/api/health
```

You should see:

```json
{ "ok": true, "storage": "postgresql", "ts": "2024-..." }
```

---

## How multi-user sync works now

| Action | What happens |
|---|---|
| **Any user opens the app** | `initApp()` fetches `GET /api/db` → server returns the shared database from PostgreSQL |
| **Teacher navigates to Students page** | `goToPage()` calls `refreshDB()` → fetches latest data from server before rendering |
| **Teacher adds a student** | `saveDB()` fires a debounced `POST /api/db` → stored in PostgreSQL |
| **Admin navigates to any page** | `goToPage()` → `refreshDB()` → fetches fresh data including the new student |

The Admin sees the Teacher's new student as soon as they navigate to any page (or reload the app). There is no stale cache.

---

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes (production) | Auto-set by Railway PostgreSQL plugin. Switches storage to PostgreSQL. |
| `PORT` | No | Set automatically by Railway. Defaults to 3000 locally. |
| `DATA_DIR` | No | Override the local JSON file directory. Defaults to `./data`. |
| `PGSSLMODE` | No | Set to `disable` if your PostgreSQL does not require SSL. |

---

## Backend logs to watch

Every DB operation is logged. In Railway's Observability / Logs tab you will see:

```
[DB] ✅ Connected to PostgreSQL
[DB] Table "app_store" ready

[GET /api/db] students=5  teachers=3
[POST /api/db] Saved  students=6  teachers=3
[saveDB] OK  students=6
[refreshDB] ...
```

If you see `[POST /api/db] Error:` check that `DATABASE_URL` is set and the PostgreSQL plugin is running.

---

## Troubleshooting

**Data disappears after Railway restarts**
→ PostgreSQL plugin is not connected. Add it in Railway (Step 3c above).

**"Server returned 500" on page load**
→ Check Railway logs. Usually means `DATABASE_URL` is not set or PostgreSQL is not reachable.

**Teacher adds student but Admin still doesn't see it**
→ Ask the Admin to navigate to any page (this triggers a server refresh). There is no automatic push; the refresh happens on navigation.

**App works locally but not on Railway**
→ Make sure `index.html` (not `index_patched.html`) is in the repo root next to `server.js`.

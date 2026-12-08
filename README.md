# North Pole Exchange — Secret Santa (Supabase + Vercel)

A reusable, Christmas-themed multiplayer Secret Santa web app with falling snow, party codes, host controls, and strict match privacy.

## Features
- **Landing Page**: Join an existing party with **Name + Party Code + 4-digit PIN**, or create a new party with a custom **member limit**, **budget**, and **date/note**.
- **Host Included**: The host is automatically added as Participant #1 and receives a Secret Santa match just like everyone else.
- **Party Lobby**: Live roster showing who has joined, 1-click invite link & code copying, and optional gift wish/hint per player.
- **Host Controls**: **Start & Lock Participants** creates a private random draw. The draw stays hidden until sugesh reviews and publishes it.
- **Private Review**: The party participant named `sugesh` with PIN `7485` can edit the proposed matches before approving publication. Everyone else sees only that review is pending.
- **Strict Privacy**: Direct table reads are blocked by Supabase Row Level Security (RLS). Players can only fetch **their own** assigned recipient after publication; only the designated reviewer can fetch the proposed full draw.

## 1. Set Up Supabase (Free)
1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**, paste the entire contents of `supabase/schema.sql`, and click **Run**. Re-run this updated script to enable private assignment review for an existing project.
3. Go to **Project Settings → API** and copy your:
   - **Project URL**
   - **anon / public key**
4. Paste them into `config.js`:
   ```js
   window.SECRET_SANTA_CONFIG = {
     SUPABASE_URL: "https://your-project-id.supabase.co",
     SUPABASE_ANON_KEY: "your-anon-public-key",
   };
   ```

## 2. Deploy to Vercel (Free)
1. Push the `secret-santa` folder to a GitHub repo (or install the Vercel CLI and run `vercel` inside `secret-santa`).
2. In Vercel, import the repository with **Framework Preset: Other** (no build command needed).
3. Share your live Vercel URL with your friends!

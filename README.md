# North Pole Exchange — Secret Santa (Supabase + Vercel)

A reusable, Christmas-themed multiplayer Secret Santa web app with falling snow, party codes, host controls, and strict match privacy.

## Features
- **Google Sign-In**: Every member signs in with a Google account. Party membership is linked to that account.
- **Host Included**: The host is automatically added as Participant #1 and receives a Secret Santa match just like everyone else.
- **Party Lobby**: Live roster showing who has joined, 1-click invite link & code copying, and optional gift wish/hint per player.
- **Host Controls**: **Start & Lock Participants** creates a private random draw. It stays hidden until the authorized reviewer approves publication.
- **Private Review**: One Google account is authorized to edit the proposed matches. Other members see a neutral finalizing message.
- **Strict Privacy**: Direct table reads are blocked by Supabase Row Level Security (RLS). Players can only fetch **their own** assigned recipient after publication; only the designated reviewer can fetch the proposed full draw.

## 1. Set Up Supabase (Free)
1. Create a project at [supabase.com](https://supabase.com).
2. In **Authentication → Sign In / Providers**, enable **Google**. Create a Google OAuth Web client, add your app URL as an authorized JavaScript origin, and add the callback URL shown by Supabase as an authorized redirect URI. Paste the Google client ID and secret into Supabase, and add your app URL to Supabase's redirect allow list. See the [Supabase Google sign-in guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-google).
3. Open **SQL Editor → New Query**, paste the entire contents of `supabase/schema.sql`, and click **Run**. Re-run this updated script to enable Google-linked memberships and private assignment review for an existing project. Existing participants can link their Google account by joining with the same party name and old 4-digit PIN.
4. Go to **Project Settings → API** and copy your:
   - **Project URL**
   - **anon / public key**
5. Paste them into `config.js`:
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

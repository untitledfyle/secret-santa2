# North Pole Exchange — Secret Santa (Supabase + Vercel)

A reusable, Christmas-themed multiplayer Secret Santa web app with falling snow, party codes, host controls, and strict match privacy.

## Features
- **Google Sign-In**: Every member signs in with a Google account. Party membership is linked to that account.
- **Host Included**: The host is automatically added as Participant #1 and receives a Secret Santa match just like everyone else.
- **Party Lobby**: Live roster showing who has joined, 1-click invite link & code copying, and optional gift wish/hint per player.
- **Host Controls**: **Start & Lock Participants** creates a private random draw. It stays hidden until the authorized reviewer approves publication.
- **Private Review**: One Google account is authorized to edit the proposed matches. Other members see a neutral finalizing message.
- **Strict Privacy**: Direct table reads are blocked by Supabase Row Level Security (RLS). Players can only fetch **their own** assigned recipient after publication; only the designated reviewer can fetch the proposed full draw.

# Veu del Poble

**La informació, a prova de foc.** PWA de descobriment, verificació i investigació de notícies en català.

- `src/` — React 19 + TypeScript + Vite + Tailwind + Motion + MapLibre (PWA instal·lable a l'iPhone).
- `server/index.ts` — API (Hono): Agent i Tallafocs en streaming, veu, adjunts; també serveix el frontend compilat.
- `server/worker.ts` — worker d'indexació (RSS → agrupació → mínim 3 fonts independents) i de verificacions.
- `supabase/migrations/` — esquema, RLS, PostGIS, Storage.
- `/admin` — panell d'administració (cal `profiles.is_admin = true`).

## Desenvolupament

```bash
cp .env.example .env   # omple els valors
npm install
npm run dev            # web :5173 + API :8080
npm run ingest         # un cicle d'indexació
```

## Desplegament (DigitalOcean App Platform)

1. Puja el repositori a GitHub i posa'n el nom a `.do/app.yaml`.
2. Crea l'app a partir de `.do/app.yaml` (servei `web` + `worker`).
3. Al panell de DigitalOcean, omple els secrets `BACKEND_PASSWORD` i `AINA_API_KEY`.
4. DNS (OVH): CNAME `veu` → el domini `*.ondigitalocean.app` de l'app.
5. Supabase → Auth → URL Configuration: Site URL `https://veu.link3rs.com`; activa Google/Apple si es volen.

## Models

Només models AINA (ALIA, Prelude, CatDecide, SalamandraTA, Whisper CA, Matxa) via API. Els identificadors per defecte
són a `server/db.ts` i es poden canviar amb `AINA_MODEL_*`. `/admin → Estat` mostra quins exposa realment l'API.
Sense `AINA_API_KEY` el feed i el mapa funcionen, però no es generen resums, verificacions ni respostes.

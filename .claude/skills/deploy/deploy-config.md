# Cloudflare Pages sozlamalari

- Project name: `orbit-chat`
- Build command: `npm run build`
- Build output directory: `dist`
- Node: 20+
- Git integration: repo'ni Cloudflare Pages'ga ulang, yuqoridagi sozlamalarni kiriting.
- Qo'lda: `npx wrangler pages deploy dist --project-name orbit-chat`
- Kamera/mikrofon faqat HTTPS'da ishlaydi — Pages avtomatik HTTPS beradi.
- KV namespace: `npx wrangler kv namespace create PAIRS`, keyin Pages → Settings → Bindings → KV → variable name `PAIRS` (production va preview). Busiz boshqa qurilmani ulash kodi ishlamaydi.

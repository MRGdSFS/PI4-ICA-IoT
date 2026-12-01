# Push do SIT no Cloudflare

Worker que roda a cada minuto, lê o ThingSpeak, aplica as regras de aviso e envia Web Push. As inscrições e as preferências (as mesmas de **Ajustes**) ficam no KV. Substitui o `push-server/` quando você não quer manter um servidor ligado. A diferença é que os avisos chegam com até 1 min de atraso e "Estação offline" vira "sem leituras há 25 min".

## Publicar

Precisa de uma conta Cloudflare (o plano grátis basta).

```powershell
cd push-worker
npm install
npx wrangler login
npx wrangler kv namespace create SIT_KV
```

Copie o `id` que o último comando mostra para `wrangler.toml` (campo `id` do KV). Ainda no `wrangler.toml`, troque `VAPID_SUBJECT` pelo seu e-mail e `ALLOW_ORIGIN` pelo endereço do app (ex.: `https://sit.pages.dev`).

A chave privada vai como secret, nunca no arquivo. Use a `VAPID_PRIVATE_KEY` do `push-server/.env`:

```powershell
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler deploy
```

O deploy mostra o endereço do Worker (`https://sit-push.<sua-conta>.workers.dev`).

## Ligar ao app

O app é estático. Para publicar no Cloudflare Pages, na pasta `app_pwa`:

```powershell
$env:VITE_PUSH_URL = "https://sit-push.<sua-conta>.workers.dev"
npm run build
npx wrangler pages deploy dist --project-name sit
```

Abra o endereço do Pages no celular, instale o app e ative os avisos em **Ajustes**.

## Testar sem publicar

`npm run dev` sobe o Worker local com KV de teste, sem conta. Para disparar um ciclo: `curl "localhost:8787/__scheduled"`.

## Notas

- O Worker só grava no KV quando algo muda, por causa do limite de 1000 gravações por dia do plano grátis.
- Na primeira execução ele só marca o ponto de partida e não avisa nada antigo.
- Para trocar as chaves VAPID, rode `npm run keys` em `push-server/`. Quem já ativou os avisos precisa ativar de novo.

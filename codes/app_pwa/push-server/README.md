# Servidor de push do SIT

Escuta o MQTT da estação e envia Web Push aos aparelhos que ativaram os avisos em **Ajustes**. O app guarda aqui só a inscrição, as preferências e o horário de “Não incomodar”.

## Rodar

```powershell
cd push-server
npm install
Copy-Item .env.example .env   # depois preencha as chaves
npm run keys                  # gera VAPID_PUBLIC_KEY e VAPID_PRIVATE_KEY
npm start
```

No app, crie `.env.local` com `VITE_PUSH_URL=http://localhost:8787` e rode `npm run build && npm run preview`. O service worker só é registrado no build de produção, então push não funciona em `npm run dev`.

## Avisos

estação offline/de volta, leituras desatualizadas (15 min), reinício, rega, bomba ligada por mais de 30 s, u previsto < 0, DPV > 1,8 kPa, ar > 35 °C, umidade < 40 %, resumo diário (20h) e semanal (segunda, 8h), no fuso de Fortaleza. “Estação offline” ignora o não incomodar.

## Para usar fora do computador

Push exige HTTPS no app. Hospede o servidor (Render, Railway, VPS…) com HTTPS, ponha a origem do app em `ALLOW_ORIGIN` e aponte `VITE_PUSH_URL` para ele. `data.json` guarda as inscrições; em hospedagem sem disco persistente elas se perdem ao reiniciar e o aparelho precisa reativar.

A `.env` e o `data.json` ficam fora do git. Não publique a chave privada.

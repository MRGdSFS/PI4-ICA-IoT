# SIT — aplicativo PWA (shell)

Shell React + TypeScript (Vite) do painel descrito em `docs/app_pwa.md`. Estado atual: usa **dados reais** do canal ThingSpeak 3601200 (histórico de 30 dias, atualizado a cada 5 min) e do MQTT por WebSocket seguro (`wss://broker.hivemq.com:8884/mqtt`, tópicos `sit/ufc-pi4/estacao01/...`). O "Ler agora" publica `read_now` e aguarda a resposta em `leitura/resposta`; o firmware (`sit_estacao.ino`) atende o comando, mas só depois de ser regravado na placa; antes disso o botão expira em 15 s. Para ver os dados de demonstração e os cenários de teste, abra o app com `?demo` na URL. Variáveis opcionais: `VITE_THINGSPEAK_CHANNEL`, `VITE_MQTT_URL`, `VITE_MQTT_TOPIC`, `VITE_LAT`, `VITE_LON`.

## Comandos

```powershell
npm install
npm run dev      # http://localhost:5173
npm run build    # tsc + vite build em dist/
npm run preview  # serve o build (o service worker só roda no build)
```

## Estrutura

- `src/services/readings/`: modelo `Reading`, dados de demonstração, formatação pt-BR (America/Fortaleza), cliente tipado de `read_now`.
- `src/features/`: dashboard, history, events, notifications (Ajustes).
- `src/components/`: gráfico SVG de u, selos de status, estados vazios e skeletons.
- `public/`: manifest, ícone e `sw.js` (cache só do shell estático).

Em Ajustes > "Estados de demonstração" dá para alternar carregando, sem dados, erro da API, MQTT desconectado, estação sem comunicação e app offline.

## Próximos passos

Integrar ThingSpeak, depois MQTT por WSS, depois `read_now` no firmware. Push fora do app depende de um backend que ainda não existe. A aplicação Streamlit (`codes/app/app.py`) continua como fallback.

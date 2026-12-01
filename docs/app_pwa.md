# Planejamento do aplicativo React PWA do SIT

Este documento orienta a criação do aplicativo React instalável que substituirá a interface Streamlit do SIT. O primeiro escopo é monitoramento: histórico do ThingSpeak, dados ao vivo por MQTT e uma ação “Ler agora” que solicita uma medição à estação sem ligar a bomba. A rega automática continua sendo decidida pelo firmware. Notificações push reais exigem um serviço de envio além do aplicativo.

O status é de planejamento. A aplicação React ainda não está implementada, e o comando `read_now` já está implementado em `codes/firmware/sit_estacao/sit_estacao.ino` (ainda sem teste na placa).

## Objetivo e limites

O aplicativo deve permitir que a equipe acompanhe a estação pelo computador ou celular, entenda rapidamente a condição do vaso e consulte o histórico sem abrir o ThingSpeak diretamente. A interface será em português do Brasil, responsiva e instalável como PWA.

O escopo inicial inclui:

- Visão geral da estação, leituras recentes, previsão do modelo e eventos.
- Histórico do ThingSpeak e atualização ao vivo pelo MQTT.
- Solicitação de leitura sob demanda, sem atuação na bomba.
- Instalação PWA, estados de carregamento e experiência offline com o último dado em cache.
- Preferências de notificação e suporte visual a notificações push, condicionado à implantação de um backend.

Ficam fora do escopo inicial:

- Botão para regar, parar a bomba ou enviar duração de acionamento.
- Alterar calibração, limiares, redes Wi-Fi ou parâmetros do firmware pelo navegador.
- Conectar a USB/Serial. Essa capacidade pertence ao painel legado da v1 e não é necessária para o painel remoto.

## Contexto do projeto atual

O SIT usa uma ESP32-S3 com sensor capacitivo de solo, sensor DHT22 e bomba de 5 V. A placa decide localmente quando regar e continua funcionando sem internet. Leituras feitas sem rede ficam na fila local e são enviadas ao ThingSpeak quando a conexão volta.

O modelo executado na placa estima o índice de umidade do solo daqui a uma hora a partir do VPD atual e da média recente de VPD. A decisão automática ocorre a cada 10 minutos; a primeira execução após o boot ocorre cerca de 10 segundos depois. O modo serial “rapido” reduz temporariamente o intervalo para 1 minuto, para demonstração, até reiniciar a placa ou voltar ao modo normal.

O índice u é uma escala relativa do projeto: u = 1 representa o vaso cheio e u = 0 é o limiar de irrigação. A porcentagem do sensor também é relativa, entre a calibração no ar e na água; não deve ser apresentada como umidade volumétrica do solo.

O firmware não limita u nem u_1h ao intervalo de 0 a 1. A interface deve preservar valores negativos ou acima de 1, porque eles podem ocorrer por calibração e fazem parte da decisão do modelo; não cortar a linha de previsão antes do limiar zero.

### Interfaces que já existem

| Parte | Estado atual |
|---|---|
| Aplicação Streamlit em codes/app/app.py | Mostra histórico do ThingSpeak, gráficos, eventos, mensagens MQTT e um botão “Regar agora”. Busca o histórico com cache de 60 segundos; a tela não se atualiza sozinha a cada mensagem MQTT. |
| Firmware em codes/firmware/sit_estacao/sit_estacao.ino | Publica as leituras no MQTT e escuta o tópico de comando. Atualmente aceita “regar”, que solicita uma dose fixa de 1 segundo, sujeita às verificações existentes. |
| Leitura serial “l” | Faz uma leitura e imprime diagnóstico no Serial Monitor. Não publica uma solicitação remota para a aplicação. |
| Dashboard HTML em codes/dashboard/index.html | Interface legada da v1. Seus tópicos e comandos de bomba não são o contrato atual da v3; não reutilizar os comandos da v1 como se fossem compatíveis. |

A nova aplicação não deve oferecer rega manual. O comando “Ler agora” descrito abaixo é uma leitura de sensores, não uma forma alternativa de acionar a bomba.

## Experiência e telas

### Navegação

No desktop, usar uma navegação lateral compacta e uma área principal ampla. No celular, usar navegação inferior com quatro destinos: Visão geral, Histórico, Eventos e Ajustes.

### Visão geral

Priorizar quatro perguntas: a estação está comunicando, quando chegou a última leitura, como está o vaso agora e o que o modelo prevê para a próxima hora.

Mostrar:

- Estado da estação e da conexão MQTT, com “online”, “offline” e “dados desatualizados” distintos.
- Horário da última leitura e origem dos dados: ao vivo ou histórico.
- Umidade relativa do sensor em porcentagem e leitura bruta do ADC em detalhe.
- Índice u atual e previsão u em uma hora, com o limiar de irrigação em zero.
- Temperatura do ar, umidade do ar e VPD em kPa.
- Gráfico principal de u medido e u previsto, com linha de limiar e marcações de rega.
- Resumo dos eventos recentes e estado da ação “Ler agora”.

### Histórico

Permitir selecionar 24 horas, 7 dias ou 30 dias, além de escolher um intervalo quando isso couber no layout. Os gráficos devem ter tooltip acessível com data, valor e unidade. Marcar regas automáticas e eventos sobre a linha temporal. Não ocultar falhas ou lacunas de leitura; indicar os intervalos sem dados.

### Eventos e notificações

Listar inicialização/reinício, queda e retorno de Wi-Fi/MQTT, regas automáticas, leituras manuais solicitadas e decisões do modelo que foram seguradas por uma regra. Diferenciar eventos observados pela estação de situações inferidas pela falta de dados.

### Ajustes

Incluir tema e fuso horário apenas se houver necessidade real. A primeira versão precisa de preferências de notificação, estado de instalação PWA e opção para atualizar o histórico. Não colocar configurações de bomba ou calibração aqui.

### Estados obrigatórios

- Carregamento inicial com skeletons, sem bloquear toda a página por causa do histórico.
- Sem dados no ThingSpeak, com explicação e ação para tentar novamente.
- Erro temporário da API, mantendo o último histórico em cache e mostrando o horário desse cache.
- MQTT conectando, conectado e desconectado.
- Estação sem comunicação recente.
- Solicitação de leitura pendente, concluída, recusada ou expirada.
- PWA offline, com shell e último dado cacheado.
- Permissão de notificações ainda não solicitada, aceita ou negada.

Não usar dados fictícios como se fossem leituras reais. Em protótipo, qualquer dado de amostra precisa estar identificado como “Demonstração”.

## Identidade visual

Direção: tecnologia agrícola profissional, clara e calma, com aparência de instrumento de monitoramento confiável. Evitar estética de SaaS genérico, ilustrações infantis ou excesso de verde e amarelo.

Paleta proposta:

| Uso | Cor |
|---|---|
| Fundo quente | #F7F5ED |
| Verde floresta principal | #1E4D40 |
| Texto escuro | #1E1B16 |
| Tomate, alerta e eventos de rega | #D2452C |
| Amarelo de colheita, acento pequeno | #F5C400 |
| Superfícies | branco quente e verde/cinza muito claro |

Manter contraste suficiente e não usar cor como único indicador de estado. Usar ícones, rótulos e texto para acompanhar online/offline, alerta e eventos. No desktop, projetar primeiro para 1440 px; no celular, para 390 px, com cartões compactos e gráficos legíveis sem rolagem horizontal.

Todo texto visível deve estar em português do Brasil. Usar unidades explícitas, separador decimal local e o fuso IANA America/Fortaleza para apresentação das datas.

## Fontes de dados e contratos

### Histórico no ThingSpeak

O canal público atual é o 3601200. A leitura não precisa de chave de API; a chave de escrita fica somente no firmware e nunca deve ser incluída no bundle React.

Endpoint usado hoje:

~~~text
https://api.thingspeak.com/channels/3601200/feeds.json?days=<dias>&results=8000&status=true
~~~

Mapeamento dos campos:

| Campo ThingSpeak | Nome na aplicação | Significado |
|---|---|---|
| field1 | solo_pct | Porcentagem relativa do sensor |
| field2 | u | Índice de umidade atual |
| field3 | u_1h | Previsão de u em uma hora |
| field4 | temp_c | Temperatura do ar em °C |
| field5 | umid_ar_pct | Umidade do ar em % |
| field6 | vpd_kpa | Déficit de pressão de vapor em kPa |
| field7 | rega_ms | Duração da bomba em milissegundos; zero/vazio significa sem acionamento naquela linha |
| field8 | boot | Contador de inicialização da ESP32 |
| status | evento | Texto com rega, decisão, calibração, conexão, reinício ou observação sobre hora estimada |
| created_at | timestamp | Data/hora registrada pelo ThingSpeak |

Buscar somente o período selecionado, tratar feed vazio e valores nulos, e converter timestamps de UTC para America/Fortaleza. O horário pode ser estimado após uma falta de energia sem rede; quando status contiver “hora estimada”, preservar essa indicação na interface.

### MQTT ao vivo

Broker atual: broker.hivemq.com. O firmware usa MQTT/TLS na porta 8883; navegadores precisam usar MQTT sobre WebSocket, não a porta TCP 8883. A documentação v1 registra WSS em broker.hivemq.com:8884/mqtt e uma alternativa sem TLS em broker.hivemq.com:8000/mqtt. Para uma PWA servida por HTTPS, não depender do fallback ws://, que pode ser bloqueado como conteúdo misto. Confirmar um endpoint WSS acessível no ambiente de implantação ou usar um relay/backend.

A documentação do painel v1 registra que a porta WSS 8884 falhou em uma rede testada, enquanto a porta WS 8000 funcionou. Por isso, testar o endpoint seguro na rede de implantação antes de decidir a topologia de produção; se WSS não estiver acessível, usar um relay com HTTPS/WSS em vez de abrir a conexão insegura no navegador.

Tópicos v3 atuais:

| Tópico | Direção | Contrato |
|---|---|---|
| sit/ufc-pi4/estacao01/leituras | ESP32 → assinantes | Uma linha CSV por leitura ou evento, publicada ao vivo |
| sit/ufc-pi4/estacao01/status | ESP32/broker → assinantes | “online” retido; o Last Will do broker publica “offline” |
| sit/ufc-pi4/estacao01/comando | aplicação → ESP32 | Hoje aceita a mensagem simples “regar”; o firmware não aceita “ler” ainda |

Importante: o payload v3 de leituras não é o JSON usado pelo firmware/dashboard da v1. A ordem atual das 14 colunas CSV é:

~~~text
boot,seg,epoch,confiavel,solo_bruto,solo_pct,temp_c,umid_ar_pct,vpd,vpd_3h,u,u_1h,bomba_ms,evento
~~~

Campos vazios são possíveis, especialmente quando o DHT22 falha ou quando a linha é um evento sem uma leitura associada. O parser deve validar a quantidade e a conversão dos campos, tolerar nulos e não assumir que todos os textos do evento são JSON. O campo epoch igual a zero significa que ainda não há uma hora utilizável para aquela linha.

MQTT serve para mensagens ao vivo e não reproduz mensagens perdidas. O histórico durável vem do ThingSpeak: a estação guarda leituras offline e pode enviá-las mais tarde com o horário original. Ordenar o gráfico pelo horário da medição, não pelo horário de chegada da mensagem atrasada.

Normalizar ThingSpeak e MQTT para um modelo interno único, por exemplo:

~~~text
Reading {
  id, timestamp, timestampEstimated,
  boot, uptimeSeconds,
  soilRaw, soilPercent,
  airTemperatureC, airHumidityPercent,
  vpdKpa, vpd3hKpa,
  u, predictedU1h,
  pumpDurationMs, event, source
}
~~~

Alguns campos só existem no MQTT atual, como solo bruto e VPD médio de 3 h. A interface deve mostrar “—” quando o dado não existe, sem inventar valores. Deduplicar a mesma amostra recebida por caminhos distintos usando boot + epoch; se epoch for zero, usar boot + seg.

Quando epoch for zero ou a hora estiver marcada como estimada, preservar essa qualidade do timestamp. Se a aplicação usar a hora de recebimento como fallback para posicionar uma amostra, identificá-la como horário de recebimento, não como horário de medição.

### Frescor e estado da estação

Uma leitura normal é gerada a cada 10 minutos. Usar 15 minutos como ponto inicial para sinalizar dado desatualizado, consistente com a interface atual, mas não declarar que a estação parou somente porque o histórico do ThingSpeak atrasou.

A estação continua tomando decisões e guardando dados localmente sem internet. Se não houver comunicação na nuvem, mostrar “sem comunicação recente; a estação pode continuar operando localmente e enviará os dados quando a rede voltar”. Separar o último status MQTT do horário do último feed ThingSpeak.

## Ação “Ler agora”

### Comportamento desejado

“Ler agora” solicita uma medição imediata do solo e do ar. A placa calcula u, VPD e previsão, registra o resultado e o devolve ao aplicativo. A operação não liga a bomba, não muda o horário da próxima decisão automática, não altera o intervalo de segurança entre regas nem conta como rega.

Hoje o comando serial “l” apenas imprime diagnóstico na USB. O MQTT v3 aceita “regar”, não uma leitura manual. Portanto, esta ação exige uma mudança coordenada no firmware e na aplicação.

### Protocolo recomendado

1. Habilitar o botão somente quando a estação estiver online pelo MQTT.
2. Publicar no tópico atual /comando uma mensagem JSON sem retenção:

~~~json
{"action":"read_now","request_id":"<uuid>"}
~~~

3. No callback MQTT, validar a ação e copiar o request_id para uma fila/flag curta. Não medir, bloquear ou fazer trabalho demorado dentro do callback.
4. No loop principal, processar a solicitação por uma função separada, por exemplo processarLeituraManual(). Essa função deve chamar medir() e prever(), registrar a linha com evento “leitura manual pelo app” e publicar uma resposta JSON no novo tópico:

~~~text
sit/ufc-pi4/estacao01/leitura/resposta
~~~

Exemplo de resposta:

~~~json
{
  "request_id":"<uuid>",
  "status":"ok",
  "ts":1796071800,
  "hora_confiavel":true,
  "leitura":{
    "solo_bruto":2100,
    "solo_pct":69.2,
    "temp_c":27.4,
    "umid_ar_pct":68.1,
    "vpd_kpa":1.18,
    "vpd_3h":1.10,
    "u":0.42,
    "u_1h":0.37
  }
}
~~~

5. Usar request_id para a interface associar a resposta ao pedido correto. Publicar também a leitura no tópico CSV atual e gravá-la na fila local para o histórico do ThingSpeak, mantendo inalterado o contrato histórico de 14 colunas.
6. A resposta MQTT atualiza a interface imediatamente. O ponto do ThingSpeak pode aparecer depois, quando a fila for enviada; não aguardar o ThingSpeak para encerrar o spinner.

### Regras de segurança e estado

- Não chamar passo() para cumprir uma leitura manual. passo() contém a decisão automática e pode acionar a bomba.
- A leitura manual não deve chamar darDose(), escrever no pino da bomba, alterar ultimaRega, contagem de regas, ultimoPasso ou primeiroPasso.
- Não inserir leituras extras no buffer regular de VPD de 3 horas; ele representa amostras periódicas de 10 minutos. A previsão manual usa o VPD atual e o histórico regular já acumulado.
- Permitir apenas um pedido pendente por estação. Aplicar limite de frequência de pelo menos 30 segundos no firmware e na interface.
- Mostrar “Solicitando leitura…”. Aguardar até 15 segundos por resposta; em timeout, mostrar “Não chegou resposta; tente novamente” e não reenviar automaticamente.
- Respostas de erro devem incluir request_id e um código simples, como busy ou invalid_request.
- A aplicação deve ter um cliente MQTT tipado que só publique a ação read_now. Não criar um campo para texto arbitrário nem reutilizar a ação regar.

O tópico MQTT de comandos é público e o firmware atual ainda aceita “regar”. Remover o botão de rega da nova interface reduz a possibilidade de acionamento pelo app, mas não autentica o broker nem impede terceiros de publicar diretamente. Não apresentar o canal MQTT atual como controle privado ou seguro.

## Arquitetura técnica proposta

### Aplicação web

Recomendação inicial: React + TypeScript, com Vite como ferramenta de build. Manter a nova aplicação em codes/app_pwa/ durante a migração e preservar codes/app/app.py como fallback até a PWA ser aceita. Só depois decidir se a aplicação antiga será removida.

Separar a camada de dados da apresentação:

- Cliente ThingSpeak: busca, cache por período, timeout, tratamento de feed vazio e normalização.
- Cliente MQTT: conexão WebSocket, reconexão, assinatura dos tópicos autorizados e limpeza ao desmontar.
- Parser de payload v3: CSV com validação e testes de linhas incompletas/nulas.
- Repositório de leituras: mescla histórico e dados ao vivo, deduplica e ordena por horário.
- Solicitação de leitura: cria request_id, publica read_now, acompanha resposta e timeout.
- Componentes de tela: cartões, gráficos, eventos, estado da estação e estados da PWA.

As dependências de gráficos, cache e componentes devem ser escolhidas na implementação com suporte atual a React e acessibilidade. Evitar acoplar parsing CSV ou MQTT diretamente aos componentes visuais.

Estrutura sugerida:

~~~text
codes/app_pwa/
  src/
    app/
    components/
    features/dashboard/
    features/history/
    features/events/
    features/notifications/
    services/thingspeak/
    services/mqtt/
    services/readings/
    pwa/
    styles/
~~~

Configurar endereço do canal, broker, URL WebSocket e tópicos por variáveis públicas de build quando fizer sentido. Essas variáveis não são segredos. Não incluir THINGSPEAK_CHAVE, senhas Wi-Fi ou credenciais internas no frontend.

### PWA e uso offline

Incluir Web App Manifest, nome SIT, ícone, cores de tema e modo standalone. Registrar um service worker para cache do shell estático. Guardar o último conjunto de leituras recebido em armazenamento local, preferencialmente IndexedDB, com timestamp da última sincronização. Em offline, abrir o shell e mostrar os dados em cache marcados como antigos; não simular que há conexão MQTT.

O service worker deve atualizar os arquivos estáticos sem apagar os dados locais de histórico. Planejar tratamento de atualização disponível para que o usuário possa recarregar para obter a nova versão.

### Push notifications

Desenhar opt-in explícito e preferências para estação sem comunicação, leituras desatualizadas e rega automática. Não abrir o pedido de permissão no primeiro carregamento.

A PWA sozinha não consegue enviar push quando está fechada. É necessário um backend que guarde subscriptions e envie mensagens pelo serviço de push do navegador, além de uma fonte que observe MQTT/ThingSpeak enquanto o cliente não está aberto. Esse backend não existe hoje no repositório.

Implementação em duas etapas:

1. Primeira versão: centro de eventos dentro do app e preferências visuais, sem prometer push fora do app.
2. Etapa de infraestrutura: decidir domínio HTTPS, armazenamento das subscriptions e serviço contínuo/serverless que detecta eventos e envia push. Só então habilitar o opt-in do navegador.

Eventos candidatos: status offline publicado pelo Last Will, retorno online, leitura automática com bomba_ms maior que zero e ausência de novas leituras além do limite configurado. Evitar notificações repetidas a cada polling; deduplicar pelo evento/estação e oferecer controle de frequência.

## Etapas de implementação

1. Gerar no Stitch uma proposta desktop e mobile com os estados descritos nesta especificação. Revisar gráficos, hierarquia e identidade antes de codificar.
2. Criar o shell React responsivo com design tokens e dados estáticos identificados como demonstração. Implementar loading, vazio, erro e offline.
3. Integrar ThingSpeak e validar o mapeamento dos oito campos, horários, eventos, nulos e período selecionado.
4. Integrar MQTT via WebSocket seguro, assinar leituras/status, decodificar o CSV v3 e exibir dados ao vivo sem depender de recarregar a página.
5. Implementar em conjunto o protocolo read_now no firmware e no PWA, incluindo request_id, timeout, limite de frequência e resposta sem acionamento da bomba.
6. Implementar shell offline/cache e instalação PWA.
7. Escolher e implantar o backend de push. Até isso existir, manter apenas notificações dentro do app.
8. Validar a experiência no computador e no celular, em conexão normal, MQTT indisponível, ThingSpeak sem dados e modo offline. Preservar a aplicação Streamlit até a substituição ser aprovada.

## Critérios de aceite

- Interface em português, responsiva e instalável em HTTPS; layout legível em desktop e celular.
- Histórico e gráficos usam os dados reais do canal 3601200; o app mostra nulos e lacunas sem fabricar valores.
- MQTT se conecta por WebSocket seguro, reconecta e distingue estado MQTT de atraso no histórico ThingSpeak.
- CSV v3 é interpretado corretamente; nenhuma parte presume que leituras atuais são JSON.
- “Ler agora” solicita uma medição correlacionada por request_id e atualiza a tela pela resposta MQTT.
- Uma leitura manual não aciona a bomba, não altera o ciclo automático e entra na fila/histórico sem quebrar o formato ThingSpeak.
- A tela offline mostra cache e horário, sem dizer que a estação está desligada quando só perdeu conectividade.
- Nenhum segredo de escrita ou Wi-Fi aparece no bundle do navegador.
- Push fora do app permanece desabilitado até existir backend e transporte HTTPS de produção.

## Handoff para Claude

Antes de alterar código, ler este plano, README.md, docs/v3/estacao.md, codes/app/app.py e codes/firmware/sit_estacao/sit_estacao.ino. Usar o código atual para confirmar contratos e tratar as seções marcadas como proposta como trabalho novo, não como comportamento já disponível.

Começar pelo brief do Stitch e pelo shell React em codes/app_pwa/. Manter a aplicação Streamlit até o novo painel cumprir os critérios de aceite. Não adicionar botão nem rota que publique “regar”; implementar “Ler agora” como comando independente no firmware. Não declarar push funcional até existir o serviço emissor e armazenamento de subscriptions. Se a implantação não puder alcançar um broker via WSS, documentar e implementar um relay seguro.

## Brief para o Stitch

Use este texto para criar o protótipo inicial. O Stitch pode receber contexto de texto, imagem ou código; anexar capturas da aplicação atual se for útil, mas tratar o painel Streamlit como referência funcional, não como identidade visual a copiar.

~~~text
Design a polished responsive PWA called “SIT — Irrigação Inteligente”, a professional IoT monitoring app for a tomato plant station. The app is primarily read-only. Do not include a pump control, irrigation button, stop-pump action, or editable hardware settings.

Create a high-fidelity desktop dashboard and a mobile dashboard, plus connected screens for Histórico, Eventos, Ajustes, branded Carregando, Sem dados, Offline com leituras em cache, and Preferências de notificações push. Use Brazilian Portuguese for every visible label, date, number, and unit.

The dashboard must answer at a glance: Is the station communicating? When did the last reading arrive? How is the soil now? What does the model predict for one hour ahead?

Show station status, MQTT status, last reading time, relative soil sensor percentage, soil index u, predicted u in one hour, air temperature, air humidity, and VPD. Explain u = 1 as recently watered and u = 0 as the irrigation threshold. Make clear that the soil percentage is a relative sensor scale, not volumetric moisture.

Create a main time-series chart with measured u, predicted u, a zero threshold, and irrigation event markers. Add filters for 24 hours, 7 days, and 30 days. Include clear tooltips, units, recent events, and separate states for loading, stale readings, MQTT disconnected, empty history, and API error.

Add a prominent but non-destructive secondary action labeled “Ler agora”. It requests a fresh sensor reading without watering. Design its pending, success, offline-disabled, and timeout states. Do not show a “Regar agora” action anywhere.

Design an explicit opt-in flow for push notifications. Ask permission only after the user chooses to enable notifications. Include preferences for station offline, stale readings, and automatic irrigation events. Treat push delivery as a future backend capability; do not imply that it already works.

Visual identity: premium agricultural technology, calm, precise, and trustworthy. Warm ivory background, deep forest green primary, dark charcoal text, restrained tomato red for important events, and harvest yellow as a small accent. Use generous spacing, refined cards, strong information hierarchy, accessible contrast, and scientific charts. Avoid generic SaaS purple, cartoon farm illustrations, and excessive green/yellow.

Design for 1440px desktop and 390px mobile. Use a compact desktop sidebar and mobile bottom navigation with Visão geral, Histórico, Eventos, and Ajustes. Keep typography, cards, icons, chart styling, empty states, and loading skeletons consistent across all screens. Use realistic sample values only when clearly labeled “Demonstração”.
~~~

## Arquivos de referência

- README.md: visão geral, situação e comandos do projeto.
- docs/v3/estacao.md: comportamento da ESP32, dados, MQTT, ThingSpeak, calibração e testes.
- codes/app/app.py: aplicação Streamlit atual e mapeamento do ThingSpeak.
- codes/firmware/sit_estacao/sit_estacao.ino: intervalo, modelo, fila, MQTT, comandos seriais e atuação.
- docs/v1/dashboard.md: painel legado e endpoints WebSocket registrados; não tratar os tópicos v1 como contrato atual.

Referências técnicas:

- Google Stitch: https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/
- PWA offline e push: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Offline_and_background_operation
- API histórica atual: https://api.thingspeak.com/channels/3601200/feeds.json

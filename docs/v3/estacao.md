# Estação SIT (v3): rega automática com o modelo

A estação rega o tomateiro sozinha, com ou sem internet. O modelo treinado nos notebooks roda dentro da
ESP32-S3. As leituras ficam guardadas na própria placa e sobem para o ThingSpeak quando a rede aparece. Com
rede, cada leitura também sai na hora por MQTT, e a estação aceita pelo MQTT o comando "regar" e o pedido de
leitura "Ler agora" (`read_now`). A aplicação (`codes/app/app.py`) mostra o histórico e o ao vivo; o aplicativo
novo (PWA) do branch `app-SIT` usa os mesmos dados.

```
sensores ──> modelo (na ESP) ──> decisão ──> bomba
                │
                ├──> MQTT, na hora ──> broker HiveMQ ──> aplicação (ao vivo)
                │      (o botão "Regar" da aplicação volta pelo mesmo caminho)
                │
                └──> fila na memória flash ──(Wi-Fi, quando houver)──> ThingSpeak ──> aplicação
```

O MQTT é o tempo real e o comando; o ThingSpeak é o histórico, porque o MQTT não guarda as mensagens.

## 1. O que acontece a cada 10 minutos

O código está em `codes/firmware/sit_estacao/sit_estacao.ino`, na função `passo()`.

1. **Lê o solo e o ar.** A leitura do solo é a mediana de 5 medidas em 1 segundo (`lerSolo()`), porque na
   terra o valor oscila. O ar vem do AM2302 (temperatura e umidade), lido direto pelo firmware (`lerDht()`).
2. **Calcula o índice de umidade `u`** (notebooks/analise.ipynb, seção 9): `u = (umidade − L) / (P − L)`.
   - `P` é o vaso cheio (`u = 1`), calibrado no vaso com o comando `cheio`.
   - `L` é a hora de regar (`u = 0`). Ele fica **um dia de secagem acima do vaso cheio**: `L = P + 70`.
     No dataset, `P` é a umidade 2 h depois da rega e `L` é a umidade em que a válvula abriu, então o `u` vai de
     1 a 0 em um ciclo de rega (a fazenda regava ~1,6 vez por dia), e o modelo aprendeu esse ritmo. No vaso,
     sem rega, o valor bruto subiu 68 em 01/12 (1524 às 6 h, 1592 às 19 h; à noite ele fica parado).
   - Até 04/12 o `L` ficava a 40% do caminho entre o vaso cheio e a terra seca (FAO-56, `p = 0,40`), com a terra
     seca medida em 2651: `L` = 1954. Neste vaso isso dava uns 5 dias de secagem, e o modelo não regava.
   - O cálculo usa o valor bruto do sensor (quanto mais água, menor o valor), sem cortar em 0–100%.
3. **Calcula o VPD** (o quanto o ar "puxa" água da planta) e a média do VPD nas últimas 3 horas.
4. **Prevê o `u` daqui a 1 hora** com o modelo de `notebooks/modelo_umidade.ipynb`
   (`outputs/modelo/regar_umidade.json`):
   `u_1h = u − 0,0181 − 0,0737·VPD + 0,0444·VPD_3h`.
5. **Decide.** Se `u_1h ≤ 0`, rega com uma dose de 1 s (uns 20 mL), a não ser que uma regra de segurança
   segure. Cada caso fica anotado com o motivo:

   | Regra | Motivo |
   |---|---|
   | Espera de 30 min depois de cada rega | dar tempo para a água se espalhar antes de medir de novo |
   | Espera de 30 min depois de ligar | se a placa reiniciar várias vezes seguidas, ela não rega a cada reinício |
   | No máximo 10 regas a cada 24 h | sensor solto ou estragado não esvazia o reservatório |
   | Leitura impossível ou sensor no ar | não regar às cegas |

6. **Anota a leitura** numa fila na memória flash (`/fila.csv`) e, com rede, publica a mesma linha no MQTT.

O botão BOOT da placa dá uma dose na hora, para testar ou demonstrar.

## 2. Sem internet

- **A rega não depende da rede.** O Wi-Fi fica ligado e tenta conectar sozinho, mas nada espera por ele.
- **Duas redes.** O `secrets.h` tem duas redes (a GTI e o roteador 4G). A estação começa pela primeira e, depois
  de 1 minuto sem rede, tenta a outra, alternando (`cuidarDaRede()`), sem desligar o rádio.
- **A fila só cresce enquanto não há rede.** Quando a rede aparece, a estação manda até 100 linhas por
  vez ao ThingSpeak (`enviarLote()`) e apaga o que já foi enviado. Cabe mais de 3 meses de leituras.
- **Cada linha leva a sua hora:**
  - com rede, a hora vem da internet (NTP);
  - num reinício rápido (travamento, botão RST), a placa continua da hora que tinha;
  - se faltar energia e não houver rede, ela recomeça da última hora salva, e as linhas ficam marcadas como
    **"(hora estimada)"** no ThingSpeak.

  Assim que a internet volta, as leituras do boot atual ganham a hora exata.
- **O MQTT não guarda nada:** o que a estação publica sem ninguém ouvindo (ou sem rede) se perde. Por isso o
  histórico vem da fila e do ThingSpeak.

## 3. MQTT: ao vivo e comando

Broker público `broker.hivemq.com`, porta **8883** (MQTT com TLS; a 1883 é bloqueada na rede GTI). Biblioteca
PubSubClient na ESP e paho-mqtt na aplicação.

| Tópico | Quem publica | Quem assina | O que é |
|---|---|---|---|
| `sit/ufc-pi4/estacao01/leituras` | estação | aplicação | cada linha da fila, na hora em que é anotada (`anotar()`) |
| `sit/ufc-pi4/estacao01/status` | estação (e o broker, pelo testamento) | aplicação | "online" ao conectar; "offline" se a placa sumir. Mensagem retida |
| `sit/ufc-pi4/estacao01/comando` | aplicação (botão "Regar agora") e aplicativo PWA ("Ler agora") | estação | `regar` dá uma dose de 1 s, respeitando o limite de 10 regas por dia; `{"action":"read_now","request_id":"..."}` pede uma leitura na hora, sem ligar a bomba (no máximo uma a cada 30 s) |
| `sit/ufc-pi4/estacao01/leitura/resposta` | estação | aplicativo PWA | a resposta do `read_now`: o mesmo `request_id`, `status` ("ok" ou "busy") e a leitura |

No firmware: `conectarMqtt()` conecta com o testamento, publica "online" e assina o comando; `aoReceberMqtt()`
recebe o "regar" e o `read_now`; o `loop()` chama `mqtt.loop()`, dá a dose pedida e atende a leitura
(`processarLeituraManual()`). Na aplicação: `conectar_mqtt()` assina `sit/ufc-pi4/estacao01/#` e a seção
"Ao vivo (MQTT)" mostra as mensagens e o botão.

O site do HiveMQ (hivemq.com/demos/websocket-client) e o aplicativo PWA (`sit-irrigacao.pages.dev`) usam MQTT por
WebSocket na porta 8884, que a rede GTI bloqueia (testamos também outros brokers públicos, nas portas 443 e 8084:
bloqueados). Por isso o ao vivo e o "Ler agora" do aplicativo só funcionam fora da GTI, por exemplo no celular
com dados móveis ou no roteador 4G. O botão "Atualizar" (ThingSpeak) funciona em qualquer rede.

## 4. Hardware e por que cada peça está lá

| Peça | Para quê |
|---|---|
| Transistor MPSA42 + resistor de 1 kΩ (GPIO6) | a ESP liga a bomba de 5 V sem passar a corrente dela pelo pino |
| Diodo 1N4007 em paralelo com a bomba (listra no 5V) | segura o pico de tensão do motor quando ele desliga |
| Capacitor eletrolítico de 470 µF entre o 5Vin e o GND | fornece o pico de corrente da partida do motor |
| Capacitor cerâmico de 10 nF (103) em paralelo com a bomba | filtra o ruído elétrico do motor |

## 5. Proteções no firmware (e a história de cada uma)

Na bancada, cada acionamento da bomba travava a ESP por 15 s, com a bomba ligada o tempo todo (uns 300 mL
de uma vez, mais da metade do reservatório). Isso já acontecia na v1. A investigação foi feita com o
`codes/firmware/teste_bomba`, que dá pulsos, anota tudo na flash e continua sozinho depois de uma queda.

| Problema encontrado | Correção |
|---|---|
| Diodo com uma ponta no emissor (GND), sem proteger a bomba | ponta sem listra movida para o coletor |
| O pico de corrente da partida derrubava a alimentação | capacitores, partida suave (a força sobe de 25% a 100% em 0,3 s por PWM) |
| Numa queda rápida de tensão, o detector de brownout desligava a memória flash e o rádio, e a placa travava | o detector fica sem reações (primeiro sai a interrupção, depois o resto; zerar tudo de uma vez faz a placa entrar em loop) |
| Travada, a placa só reiniciava depois de 15 s | watchdog de 1 s: reinicia em poucos segundos, e a bomba desliga junto |
| Desligar e religar o Wi-Fi a cada rega causava um erro na pilha de rede (visto no core dump) | o Wi-Fi fica sempre ligado |
| O envio ao ThingSpeak podia esperar até 120 s pela conexão segura | tempo limite de 10 s, mais um vigia que reinicia a placa se o loop parar por 60 s |
| A biblioteca do AM2302 desliga as interrupções durante a leitura e, se o sinal falha no meio, espera demais em cada pulso: o watchdog reiniciou a placa 2 vezes em 04/12 (o core dump parou em `digitalRead`) | o firmware lê o AM2302 sozinho (`lerDht()`): no máximo 200 µs por pulso, desiste no primeiro erro e tenta de novo uma vez |

## 6. Testes

| Teste | Resultado |
|---|---|
| Pulsos de 1 s no carregador, sem Wi-Fi (`teste_bomba`) | 25 de 26 sem queda; a única queda foi um reinício rápido, com a bomba desligada |
| 20 pulsos no carregador, com Wi-Fi ligado e conectado | 20 de 20, sem queda e sem perder a rede |
| 8 regas manuais no carregador, sem rede (rede inexistente) | 8 de 8; as linhas subiram depois com "(hora estimada)" |
| Firmware final conectado | leituras, regas e eventos chegando ao ThingSpeak com a hora certa |
| No tomateiro, 30/11, terra seca, modo rápido | regou sozinho às 08:18 e às 08:23; a partir das 08:25 o `u` previsto passou de 0 e ele parou |
| Roteador desligado das 08:47 às 09:15 (30/11) | a estação seguiu medindo; as leituras chegaram depois, cada uma na hora certa |
| Primeira previsão conferida no vaso | às 08:50 o modelo previu `u` = 0,94 para as 09:50; o real foi 0,91 |
| MQTT na rede GTI (30/11) | "wifi conectou (GTI)", "mqtt conectou"; `regar` pelo MQTT (do PC e do botão da aplicação) deu a dose em menos de 1 s |
| Leitura nova do AM2302 (04/12) | 15 de 15 leituras certas seguidas |
| `read_now` pelo MQTT (04/12) | resposta em `leitura/resposta` em menos de 1 s, com a leitura, sem ligar a bomba |
| `L` novo (04/12) | `L` = 1560, `P` = 1490; com o vaso recém-regado, `u` = 1,03 e previsto 0,94: não rega |

## 7. Calibração do vaso

O sensor muda de terra para terra: uma terra com adubo pode ler "mais molhado" que a água pura. Por isso a
calibração é feita no vaso de verdade, pelo Serial Monitor do Arduino IDE (115200 baud):

1. **Regue bem**, devagar, até escorrer por baixo. Espere a água assentar (o ideal são 2 h; no mínimo 30 min)
   e mande `cheio`. O `L` vem junto (`L = P + 70`).
2. Mande `f` para conferir os valores. Eles ficam guardados na placa, valem na hora e vão para o ThingSpeak
   como "calibracao".

Sem calibrar, a estação usa o valor de partida (1490, da coleta da v1). `padrao` volta a ele.

No tomateiro: o `cheio` é o de partida (1490); depois das regas de 04/12 o sensor leu de 1487 a 1506, perto
dele. `L` = 1560.

O 70 (`SECAGEM_DIA` no firmware) é quanto o valor bruto sobe em um dia sem rega neste vaso. Se a planta crescer
e passar a gastar mais água, ou se o modelo regar demais (mais de ~3 vezes por dia), meça de novo e ajuste.

## 8. Como usar

- **Gravar:** copie `secrets.example.h` para `secrets.h`, preencha as duas redes Wi-Fi (2,4 GHz), o broker MQTT e
  o ThingSpeak, e grave `sit_estacao.ino` pela Arduino IDE (placa ESP32S3 Dev Module, USB CDC On Boot: Enabled;
  biblioteca "PubSubClient"; o AM2302 não precisa de biblioteca).
- **Ligar:** encaixe o cabo segurando a caixa, sem encostar na placa. Com o dedo no botão BOOT, ela liga em
  modo de gravação e não roda o programa. Se isso acontecer, aperte RST.
- **Comandos pelo Serial:** `l` (leitura e previsão), `r` (uma dose), `f` (situação), `e` (enviar agora),
  `cheio`, `padrao` (calibração), `rapido`/`normal` (passo de 1 min para demonstrar) e `apagar` (apaga a fila).
- **Aplicação:** `streamlit run codes/app/app.py`. Ela lê o canal público do ThingSpeak e mostra a situação
  atual, o gráfico do `u` com a linha de rega, as regas e os eventos. Na seção "Ao vivo (MQTT)" aparecem as
  mensagens da estação e o botão "Regar agora".
- **ThingSpeak:** canal público 3601200. Para ver só um período nos gráficos, use o parâmetro `start` no link do
  gráfico (por exemplo `.../charts/2?start=2026-11-30%2008:00:00&timezone=America%2FFortaleza`) ou o campo
  *Results* do gráfico. *Clear Channel* apaga tudo, inclusive os testes que valem como evidência.

## 9. Limitações

- A dose de 1 s equivale a uns 20 mL pela especificação da bomba. Vale medir no vaso e ajustar
  `ML_POR_SEGUNDO` na aplicação.
- O modelo foi treinado com o sensor a 15 cm em Parma, e o nosso fica a 7 cm em Fortaleza. O `L = P + 70`
  põe a secagem do vaso no ritmo do modelo, mas saiu de um dia só de dados (01/12) e precisa ser conferido nos
  próximos dias.
- O "Ler agora" do aplicativo PWA não funciona na rede GTI (porta 8884 bloqueada).
- Depois de falta de energia sem rede, a hora fica estimada (marcada no ThingSpeak).
- A chave de escrita do ThingSpeak e as senhas das redes ficam no `secrets.h`, fora do GitHub.
- O broker MQTT é público: quem souber o tópico de comando pode mandar `regar`. Por isso o comando só dá uma dose
  de 1 s e respeita o limite de 10 regas por dia. Num produto, o broker teria usuário e senha (os campos
  `MQTT_USUARIO` e `MQTT_SENHA` já existem no `secrets.h`).

## 10. Registro de 01/12 a 04/12

- **Sem dados de 01/12 19:29 a 04/12 10:17:** a placa ficou sem energia. Os reinícios desse período têm o motivo
  "energia ou botao RST", sem rede, e nada travou.
- **04/12, 14:06 e 14:26:** dois reinícios pelo watchdog na leitura do AM2302. Corrigido com o `lerDht()` (seção 5).
- **04/12:** entrou o `read_now` do aplicativo (código do José, branch `app-SIT`) e o `L` passou a `P + 70` (seção 1).
- **04/12, 16:02:** uma rega de 3 s ("rega diaria (24 h sem regar)") de um teste de garantia diária, que não
  ficou no firmware: a decisão continua sendo só do modelo.

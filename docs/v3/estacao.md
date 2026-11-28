# Estação SIT (v3): rega automática com o modelo

A estação rega o tomateiro sozinha, com ou sem internet. O modelo treinado nos notebooks roda dentro da
ESP32-S3. As leituras ficam guardadas na própria placa e sobem para o ThingSpeak quando a rede (o roteador)
aparece. A aplicação (`codes/app/app.py`) mostra tudo.

```
sensores ──> modelo (na ESP) ──> decisão ──> bomba
                │
                └──> fila na memória flash ──(Wi-Fi, quando houver)──> ThingSpeak ──> aplicação
```

## 1. O que acontece a cada 10 minutos

O código está em `codes/firmware/sit_estacao/sit_estacao.ino`, na função `passo()`.

1. **Lê o solo e o ar.** A leitura do solo é a mediana de 5 medidas em 1 segundo (`lerSolo()`), porque na
   terra o valor oscila. O ar vem do AM2302 (temperatura e umidade).
2. **Calcula o índice de umidade `u`** (notebooks/analise.ipynb, seção 9): `u = (umidade − L) / (P − L)`.
   - `P` é o vaso cheio (`u = 1`).
   - `L` é a hora de regar (`u = 0`). Ele fica a 40% do caminho entre o vaso cheio e a terra seca, que é
     a fração de água que o tomate pode gastar sem estresse pela FAO-56 (`p = 0,40`).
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

6. **Anota a leitura** numa fila na memória flash (`/fila.csv`).

O botão BOOT da placa dá uma dose na hora, para testar ou demonstrar.

## 2. Sem internet

- **A rega não depende da rede.** O Wi-Fi fica ligado e tenta conectar sozinho, mas nada espera por ele.
- **A fila só cresce enquanto não há rede.** Quando o roteador aparece, a estação manda até 100 linhas por
  vez ao ThingSpeak (`enviarLote()`) e apaga o que já foi enviado. Cabe mais de 3 meses de leituras.
- **Cada linha leva a sua hora:**
  - com rede, a hora vem da internet (NTP);
  - num reinício rápido (travamento, botão RST), a placa continua da hora que tinha;
  - se faltar energia e não houver rede, ela recomeça da última hora salva, e as linhas ficam marcadas como
    **"(hora estimada)"** no ThingSpeak.

  Assim que a internet volta, as leituras do boot atual ganham a hora exata.

## 3. Hardware e por que cada peça está lá

| Peça | Para quê |
|---|---|
| Transistor MPSA42 + resistor de 1 kΩ (GPIO6) | a ESP liga a bomba de 5 V sem passar a corrente dela pelo pino |
| Diodo 1N4007 em paralelo com a bomba (listra no 5V) | segura o pico de tensão do motor quando ele desliga |
| Capacitor eletrolítico de 470 µF entre o 5Vin e o GND | fornece o pico de corrente da partida do motor |
| Capacitor cerâmico de 10 nF (103) em paralelo com a bomba | filtra o ruído elétrico do motor |

## 4. Proteções no firmware (e a história de cada uma)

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

## 5. Testes

| Teste | Resultado |
|---|---|
| Pulsos de 1 s no carregador, sem Wi-Fi (`teste_bomba`) | 25 de 26 sem queda; a única queda foi um reinício rápido, com a bomba desligada |
| 20 pulsos no carregador, com Wi-Fi ligado e conectado | 20 de 20, sem queda e sem perder a rede |
| 8 regas manuais no carregador, sem rede (rede inexistente) | 8 de 8; as linhas subiram depois com "(hora estimada)" |
| Firmware final conectado | leituras, regas e eventos chegando ao ThingSpeak com a hora certa |

## 6. Calibração do vaso

O sensor muda de terra para terra: uma terra com adubo pode ler "mais molhado" que a água pura. Por isso a
calibração é feita no vaso de verdade, pelo Serial Monitor do Arduino IDE (115200 baud):

1. Com a terra do vaso **seca** (se der), mande `seco`.
2. **Regue bem**, devagar, até escorrer por baixo. Espere a água assentar (o ideal são 2 h; no mínimo 30 min)
   e mande `cheio`.
3. Mande `f` para conferir os valores. Eles ficam guardados na placa, valem na hora e vão para o ThingSpeak
   como "calibracao".

Se não der para medir a terra seca, a estação usa o valor de partida (coleta da v1). `padrao` volta aos
valores de partida.

## 7. Como usar

- **Gravar:** copie `secrets.example.h` para `secrets.h`, preencha o Wi-Fi (2,4 GHz) e o ThingSpeak, e grave
  `sit_estacao.ino` pela Arduino IDE (placa ESP32S3 Dev Module, USB CDC On Boot: Enabled; bibliotecas
  "DHT sensor library" e "Adafruit Unified Sensor").
- **Ligar:** encaixe o cabo segurando a caixa, sem encostar na placa. Com o dedo no botão BOOT, ela liga em
  modo de gravação e não roda o programa. Se isso acontecer, aperte RST.
- **Comandos pelo Serial:** `l` (leitura e previsão), `r` (uma dose), `f` (situação), `e` (enviar agora),
  `cheio`, `seco`, `padrao` (calibração) e `apagar` (apaga a fila).
- **Aplicação:** `streamlit run codes/app/app.py`. Ela lê o canal público do ThingSpeak e mostra a situação
  atual, o gráfico do `u` com a linha de rega, as regas e os eventos.
- **ThingSpeak:** canal público 3601200. Antes da apresentação, apague os dados de teste em
  *Channel Settings → Clear Channel*.

## 8. Limitações

- A dose de 1 s equivale a uns 20 mL pela especificação da bomba. Vale medir no vaso e ajustar
  `ML_POR_SEGUNDO` na aplicação.
- O modelo foi treinado com o sensor a 15 cm em Parma, e o nosso fica a 7 cm em Fortaleza. A escala de tempo
  da secagem ainda precisa ser conferida no vaso (notebooks/analise.ipynb, seção 9).
- Depois de falta de energia sem rede, a hora fica estimada (marcada no ThingSpeak).
- A chave de escrita do ThingSpeak fica no `secrets.h`, fora do GitHub.

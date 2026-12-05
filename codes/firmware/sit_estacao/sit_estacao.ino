// SIT - estação de irrigação do tomateiro
// ESP32-S3 + sensor capacitivo de solo v2.0 + AM2302 (DHT22) + bomba 5 V chaveada por transistor NPN
//
// A estação funciona sozinha, com ou sem internet. A cada 10 minutos (o passo do modelo) ela:
//   1. lê a umidade do solo e a temperatura e a umidade do ar;
//   2. calcula o índice de umidade u do vaso (u = 0: hora de regar; u = 1: vaso recém-regado) e o VPD;
//   3. usa o modelo de notebooks/modelo_umidade.ipynb para prever o u daqui a 1 hora;
//   4. se o u previsto chegar a 0, dá uma dose de água (respeitando a espera entre regas e o limite por dia);
//   5. guarda a leitura numa fila na memória flash.
// Quando a rede Wi-Fi (o roteador) aparece, ela manda a fila para o ThingSpeak, com o horário de cada leitura.
// Sem rede, a fila só cresce e nada se perde. O botão BOOT da placa dá uma dose na hora (para testar).
//
// MQTT (broker público HiveMQ): com rede, cada linha também é publicada na hora em
//   sit/ufc-pi4/estacao01/leituras   (a mesma linha que vai para a fila)
//   sit/ufc-pi4/estacao01/status     ("online", ou "offline" quando a placa some)
// e a estação escuta sit/ufc-pi4/estacao01/comando: a mensagem "regar" dá uma dose, e o JSON
//   {"action":"read_now","request_id":"<id>"} pede uma leitura na hora (sem ligar a bomba). A resposta sai em
//   sit/ufc-pi4/estacao01/leitura/resposta
//
// Ligações:
//   Sensor de solo  VCC -> 3V3 | GND -> GND | AOUT -> GPIO4
//   AM2302          VCC -> 3V3 | GND -> GND | DATA -> GPIO5
//   Transistor NPN MPSA42 (E-B-C, lado chato de frente): base <- resistor 1 kΩ <- GPIO6 | emissor -> GND | coletor -> fio preto da bomba
//   Bomba 5 V (JT100): fio vermelho -> 5V | fio preto -> coletor
//   Diodo 1N4007 em paralelo com a bomba: listra (catodo) no 5V, outro lado no coletor
//   Capacitor cerâmico 10 nF (103) em paralelo com a bomba: filtra o ruído do motor
//   Capacitor eletrolítico 470 µF entre 5Vin (+) e GND (−): segura o pico de corrente da partida
//
// Bibliotecas: "PubSubClient". As demais vêm com o ESP32 (o AM2302 é lido direto, sem biblioteca: ver lerDht).
// Credenciais (Wi-Fi e ThingSpeak) no secrets.h: copie o secrets.example.h.
//
// Comandos pelo Serial (USB, 115200):
//   l       leitura agora, com o u, o VPD e a previsão do modelo
//   r       dá uma dose agora
//   N       liga a bomba por N segundos (teste; aceita 0.5; teto BOMBA_MAX_MS)
//   f       situação: fila, rede, relógio e calibração
//   e       tenta enviar a fila agora
//   cheio   calibração: guarda a leitura de agora como vaso cheio (regue bem e espere a água assentar antes);
//           "cheio 1490" guarda o número digitado em vez da leitura. O L acompanha (L = P + SECAGEM_DIA)
//   padrao  calibração: volta ao valor de partida (VASO_CHEIO_BRUTO)
//   rapido  modo de teste/demonstração: decide a cada 1 min e espera 3 min depois de regar (até reiniciar)
//   normal  volta ao passo de 10 min e à espera de 30 min
//   apagar  apaga a fila (cuidado: o que não foi enviado se perde)

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <time.h>
#include <sys/time.h>
#include <esp_sntp.h>
#include <esp_timer.h>
#include <esp_task_wdt.h>
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "secrets.h"

// ================= Configuração =================

// ---------- Pinos ----------
#define PINO_SOLO  4  // ADC1 (o ADC2 não funciona junto com o Wi-Fi)
#define PINO_DHT   5
#define PINO_BOMBA 6  // base do transistor
#define PINO_BOTAO 0  // botão BOOT da placa

// ---------- Sensor de solo: valor bruto do ADC nos dois extremos (medido em 27/11/2026) ----------
#define SOLO_AR   3630  // sensor no ar
#define SOLO_AGUA 1420  // sensor num copo d'água até a linha

// ---------- Vaso: valor bruto do sensor na terra do vaso (quanto mais água, menor o valor) ----------
// Índice u (notebooks/analise.ipynb, seção 9): u = (bruto - L) / (P - L). P é o vaso cheio (u = 1) e L é a hora
// de regar (u = 0). No dataset, P é a umidade 2 h depois da rega e L é a umidade em que a válvula abriu: o u vai
// de 1 a 0 em um ciclo de rega (a fazenda regava ~1,6 vez por dia), e o modelo aprendeu esse ritmo.
// No vaso, P vem da calibração "cheio" e L fica um dia de secagem acima dele: em 01/12, sem rega, o valor bruto
// subiu 68 (1524 às 6 h, 1592 às 19 h). Assim o u do vaso cai ~1 por dia, como o modelo espera.
// (Antes o L ficava a 40% do caminho até a terra seca, pela FAO-56: neste vaso isso dava uns 5 dias sem regar.)
// O valor bruto não é cortado em 0-100%: em terra com adubo o sensor passa do valor da água, e o u continua
// enxergando a diferença.
#define VASO_CHEIO_BRUTO 1490  // partida: depois de uma rega bem dada, quando a água assenta (~2 h)
const float SECAGEM_DIA = 70;  // quanto o valor bruto sobe em um dia sem água neste vaso (medido em 01/12)
float P = VASO_CHEIO_BRUTO;
float L = 0;  // calculado em calcularLimiar()

// ---------- Modelo (outputs/modelo/regar_umidade.json) ----------
// u daqui a 1 h = u + INTERCEPTO + PESO_VPD * vpd + PESO_VPD_3H * vpd_3h. Regar se der <= 0.
const float INTERCEPTO  = -0.018138637;
const float PESO_VPD    = -0.073683508;
const float PESO_VPD_3H =  0.044402632;
const int   N_VPD_3H    = 18;  // 18 passos de 10 min = 3 h

// ---------- Rega ----------
const unsigned long PASSO_MS            = 10UL * 60 * 1000;  // o modelo decide a cada 10 min
const unsigned long DOSE_MS             = 1000;              // cada rega: 1 s de bomba (~20 mL)
const unsigned long ESPERA_APOS_REGA_MS = 30UL * 60 * 1000;  // tempo para a água se espalhar antes de regar de novo
const int           MAX_REGAS_DIA       = 10;                // teto de segurança (~200 mL a cada 24 h)
const unsigned long BOMBA_MAX_MS        = 3UL * 1000;        // teto de qualquer acionamento

// ---------- Wi-Fi: duas redes (secrets.h). Sem rede por 1 min, tenta a outra ----------
const char* REDES[2][2] = { {WIFI_SSID, WIFI_SENHA}, {WIFI2_SSID, WIFI2_SENHA} };
int rede = 0;  // a rede que está sendo usada (0 = primeira, 1 = segunda)

// ---------- Fila e nuvem ----------
const char* FILA = "/fila.csv";         // uma linha por leitura ou evento, ainda não enviada
const int LOTE = 100;                   // leituras por envio (o ThingSpeak aceita até 960)
const unsigned long ENVIO_MS = 20000;   // intervalo mínimo entre envios (o ThingSpeak pede 15 s)
const uint32_t HORA_MINIMA = 1700000000;  // relógio abaixo disso = hora desconhecida

// ---------- MQTT ----------
#define TOPICO "sit/ufc-pi4/estacao01"
const char* TOPICO_LEITURAS = TOPICO "/leituras";  // a estação publica cada linha aqui
const char* TOPICO_STATUS   = TOPICO "/status";    // "online" / "offline"
const char* TOPICO_COMANDO  = TOPICO "/comando";   // a estação escuta aqui ("regar" e read_now)
const char* TOPICO_RESPOSTA = TOPICO "/leitura/resposta";  // resposta do read_now

// ---------- Proteções ----------
const uint32_t WATCHDOG_MS = 1000;           // se o sistema travar, a placa reinicia em poucos segundos
const unsigned long LOOP_TRAVADO_MS = 60000; // o loop parado por mais que isso reinicia a placa

// ================= Estado =================

Preferences prefs;  // memória que sobrevive a reinícios: número do boot, hora, posição da fila

struct Leitura {
  int bruto;
  float pct, temp, umidAr, vpd, vpd3h, u, u1h;
};

uint32_t numeroBoot = 0;
unsigned long passoMs = PASSO_MS;               // o comando "rapido" encurta os dois para testar
unsigned long esperaMs = ESPERA_APOS_REGA_MS;
unsigned long ultimoPasso = 0;
bool primeiroPasso = true;
unsigned long ultimaRega = 0;         // começa no boot: a primeira rega automática só sai depois da espera
unsigned long inicioJanela = 0;       // janela de 24 h do limite de regas
int regasNaJanela = 0;
float historicoVpd[N_VPD_3H];
int nVpd = 0, posVpd = 0;

bool bombaLigada = false;
unsigned long desligarEm = 0;
esp_timer_handle_t timerBomba = nullptr;  // desliga a bomba no fim da dose, mesmo se o loop atrasar
unsigned long ultimoBotao = 0;

bool horaConfiavel = false;     // a hora veio da internet (ou de antes de um reinício rápido)
uint32_t horaNoBoot = 0;        // hora em que este boot começou, quando confiável
volatile bool sincronizou = false;
bool wifiConectado = false;
volatile int motivoQueda = 0;   // código do motivo da última queda do Wi-Fi (esp_wifi_types.h)
unsigned long semRedeDesde = 0;
unsigned long ultimoEnvio = 0;
int semHora = 0;                // linhas descartadas no envio por não ter como saber a hora

WiFiClientSecure clienteMqtt;   // conexão criptografada com o broker (porta 8883)
PubSubClient mqtt(clienteMqtt);
unsigned long ultimaTentativaMqtt = 0;

esp_timer_handle_t timerVigia = nullptr;  // vigia se o loop continua rodando
volatile unsigned long ultimoLoop = 0;
RTC_NOINIT_ATTR uint32_t rtcMarca;        // memória que sobrevive a um reinício rápido (não a falta de energia)
RTC_NOINIT_ATTR uint32_t rtcHora;
RTC_NOINIT_ATTR uint32_t rtcConfiavel;
RTC_NOINIT_ATTR uint32_t rtcLoopTravou;
const uint32_t MARCA = 0x5A17C0DE;

// ================= Bomba =================
// O pino da bomba usa PWM: força 0 = desligada, 255 = ligada no máximo.

void escreverBomba(int forca) {
  ledcWrite(PINO_BOMBA, forca);
}

// Partida suave: sobe a força de 25% a 100% em ~0,3 s, para o motor não puxar o pico de corrente de uma vez
void ligarBomba(unsigned long ms) {
  ms = min(ms, BOMBA_MAX_MS);
  esp_timer_stop(timerBomba);
  for (int forca = 64; forca < 255; forca += 16) {
    escreverBomba(forca);
    delay(25);
  }
  escreverBomba(255);
  esp_timer_start_once(timerBomba, (uint64_t)ms * 1000);
  bombaLigada = true;
  desligarEm = millis() + ms;
}

void desligarBomba() {
  esp_timer_stop(timerBomba);
  escreverBomba(0);
  bombaLigada = false;
}

// ================= Sensores e modelo =================

int lerSoloMedia(int amostras) {
  long soma = 0;
  for (int i = 0; i < amostras; i++) {
    soma += analogRead(PINO_SOLO);
    delay(10);
  }
  return soma / amostras;
}

// Mediana de 5 médias em ~1 s: na terra a leitura oscila, e uma leitura solta não deve decidir a rega
int lerSolo() {
  int v[5];
  for (int i = 0; i < 5; i++) {
    v[i] = lerSoloMedia(10);
    delay(100);
  }
  for (int i = 1; i < 5; i++)  // ordena (são só 5 valores)
    for (int j = i; j > 0 && v[j] < v[j - 1]; j--) {
      int t = v[j]; v[j] = v[j - 1]; v[j - 1] = t;
    }
  return v[2];
}

// L (hora de regar) fica um dia de secagem acima do vaso cheio
void calcularLimiar() {
  L = P + SECAGEM_DIA;
}

// VPD (kPa): o quanto o ar "puxa" água da planta. FAO-56: es = 0,6108·exp(17,27·T/(T+237,3)), VPD = es·(1 − UR/100)
float calcularVpd(float t, float ur) {
  float es = 0.6108 * exp(17.27 * t / (t + 237.3));
  return es * (1 - ur / 100);
}

// ---------- AM2302 (DHT22) lido direto ----------
// A biblioteca da Adafruit desliga as interrupções durante a leitura e, se o sinal falha no meio,
// fica esperando muito tempo em cada pulso. Em 04/12 isso estourou o watchdog duas vezes e reiniciou a placa.
// Aqui cada pulso tem limite de 200 µs e a leitura desiste no primeiro erro (a leitura toda dura uns 5 ms).

// Espera o pino sair do nível "nivel". Devolve quantos µs ficou nele, ou -1 se passou do limite.
int esperarSair(int nivel) {
  uint32_t t0 = micros();
  while (digitalRead(PINO_DHT) == nivel) {
    if (micros() - t0 > 200) return -1;
  }
  return micros() - t0;
}

// Protocolo do AM2302: a ESP segura a linha em 0 por 2 ms e solta; o sensor responde 80 µs em 0 e 80 µs em 1;
// depois vêm 40 bits, cada um com 50 µs em 0 e um pulso em 1 de ~27 µs (bit 0) ou ~70 µs (bit 1).
bool lerDht(float& temp, float& umid) {
  uint8_t d[5] = {0, 0, 0, 0, 0};
  pinMode(PINO_DHT, OUTPUT);
  digitalWrite(PINO_DHT, LOW);
  delay(2);
  noInterrupts();  // só por ~5 ms, para não errar a medida dos pulsos
  pinMode(PINO_DHT, INPUT_PULLUP);
  bool ok = esperarSair(HIGH) >= 0 && esperarSair(LOW) >= 0 && esperarSair(HIGH) >= 0;  // resposta do sensor
  for (int i = 0; ok && i < 40; i++) {
    int alto = (esperarSair(LOW) < 0) ? -1 : esperarSair(HIGH);
    if (alto < 0) ok = false;
    else d[i / 8] = (d[i / 8] << 1) | (alto > 45 ? 1 : 0);  // pulso longo = bit 1
  }
  interrupts();
  if (!ok || ((d[0] + d[1] + d[2] + d[3]) & 0xFF) != d[4]) return false;  // falhou ou soma de verificação errada
  umid = ((d[0] << 8) | d[1]) * 0.1;
  temp = (((d[2] & 0x7F) << 8) | d[3]) * 0.1;
  if (d[2] & 0x80) temp = -temp;  // bit mais alto = temperatura negativa
  return true;
}

Leitura medir() {
  Leitura x;
  x.bruto = lerSolo();
  x.pct = constrain(100.0 * (SOLO_AR - x.bruto) / (SOLO_AR - SOLO_AGUA), 0, 100);
  if (!lerDht(x.temp, x.umidAr)) {
    delay(2100);  // o sensor pede 2 s entre leituras; tenta mais uma vez
    if (!lerDht(x.temp, x.umidAr)) x.temp = x.umidAr = NAN;
  }
  x.vpd = (isnan(x.temp) || isnan(x.umidAr)) ? NAN : calcularVpd(x.temp, x.umidAr);
  x.u = (x.bruto - L) / (P - L);
  return x;
}

void guardarVpd(float v) {
  historicoVpd[posVpd] = v;
  posVpd = (posVpd + 1) % N_VPD_3H;
  if (nVpd < N_VPD_3H) nVpd++;
}

float mediaVpd3h() {
  if (nVpd == 0) return NAN;
  float soma = 0;
  for (int i = 0; i < nVpd; i++) soma += historicoVpd[i];
  return soma / nVpd;
}

// Previsão do modelo. Sem leitura do ar, usa o que tiver (o VPD de agora ou a média das últimas 3 h).
void prever(Leitura& x) {
  x.vpd3h = mediaVpd3h();
  float vpd = isnan(x.vpd) ? x.vpd3h : x.vpd;
  float vpd3h = isnan(x.vpd3h) ? vpd : x.vpd3h;
  x.u1h = x.u + INTERCEPTO;
  if (!isnan(vpd)) x.u1h += PESO_VPD * vpd + PESO_VPD_3H * vpd3h;
}

// ================= Fila (memória flash) =================
// Cada linha: boot,seg,epoch,confiavel,solo_bruto,solo_pct,temp_c,umid_ar_pct,vpd,vpd_3h,u,u_1h,bomba_ms,evento

String num(float v, int casas) {
  return isnan(v) ? String("") : String(v, casas);
}

void anotar(const Leitura* x, unsigned long bombaMs, const String& evento) {
  time_t agora = time(nullptr);
  String linha = String(numeroBoot) + "," + String(millis() / 1000) + "," +
                 String(agora > HORA_MINIMA ? (uint32_t)agora : 0) + "," + String(horaConfiavel ? 1 : 0) + ",";
  if (x) {
    linha += String(x->bruto) + "," + num(x->pct, 1) + "," + num(x->temp, 1) + "," + num(x->umidAr, 1) + "," +
             num(x->vpd, 3) + "," + num(x->vpd3h, 3) + "," + num(x->u, 3) + "," + num(x->u1h, 3);
  } else {
    linha += ",,,,,,,";
  }
  linha += "," + String(bombaMs) + "," + evento;
  Serial.println(linha);
  if (mqtt.connected()) mqtt.publish(TOPICO_LEITURAS, linha.c_str());  // ao vivo, se houver rede

  if (LittleFS.usedBytes() > LittleFS.totalBytes() * 0.95) {
    Serial.println("  (memória cheia: linha não guardada)");
    return;
  }
  File f = LittleFS.open(FILA, FILE_APPEND);
  if (f) {
    f.println(linha);
    f.close();
  }
}

void anotarEvento(const String& evento, unsigned long bombaMs = 0) {
  anotar(nullptr, bombaMs, evento);
}

void limparFila() {
  LittleFS.remove(FILA);
  prefs.putUInt("enviado", 0);
}

// Separa uma linha CSV (sem aspas) em campos
int separar(const String& linha, String campos[], int max) {
  int n = 0, ini = 0;
  while (n < max) {
    int fim = linha.indexOf(',', ini);
    if (fim < 0) {
      campos[n++] = linha.substring(ini);
      break;
    }
    campos[n++] = linha.substring(ini, fim);
    ini = fim + 1;
  }
  return n;
}

// ================= Relógio =================
// A hora vem da internet (NTP) quando há rede. Num reinício rápido (travamento, botão RST) ela continua da
// memória RTC. Depois de ficar sem energia e sem rede, ela recomeça da última hora salva na flash e fica
// marcada como estimada até a internet voltar. As leituras deste boot ganham a hora certa no envio.

void definirHora(uint32_t epoch) {
  struct timeval tv = { (time_t)epoch, 0 };
  settimeofday(&tv, nullptr);
}

void iniciarRelogio() {
  if (rtcMarca == MARCA && rtcHora > HORA_MINIMA) {
    definirHora(rtcHora + 1);
    horaConfiavel = (rtcConfiavel == 1);
  } else {
    uint32_t salva = prefs.getULong("hora", 0);
    if (salva > HORA_MINIMA) definirHora(salva);
    horaConfiavel = false;
  }
  if (horaConfiavel) horaNoBoot = time(nullptr) - millis() / 1000;
}

// Chamado depois de iniciar o Wi-Fi: busca a hora na internet sempre que houver rede
void iniciarNtp() {
  configTzTime("<-03>3", "a.st1.ntp.br", "pool.ntp.org");  // horário de Brasília
  sntp_set_time_sync_notification_cb([](struct timeval*) { sincronizou = true; });
}

// Hora (epoch) de uma linha da fila, ou 0 se não houver como saber
uint32_t horaDaLinha(uint32_t boot, uint32_t seg, uint32_t epoch) {
  if (boot == numeroBoot && horaConfiavel) return horaNoBoot + seg;  // corrige as leituras feitas antes do NTP
  return epoch;
}

// ================= Nuvem (ThingSpeak) =================

void campo(String& json, const char* nome, const String& valor) {
  if (valor.length() > 0) json += ",\"" + String(nome) + "\":" + valor;
}

// Manda até LOTE linhas da fila de uma vez (bulk update). Devolve true se enviou ou se não havia o que enviar.
bool enviarLote() {
  File f = LittleFS.open(FILA, FILE_READ);
  if (!f) return true;
  uint32_t inicio = prefs.getUInt("enviado", 0);
  if (inicio >= f.size()) {
    f.close();
    limparFila();
    return true;
  }
  f.seek(inicio);

  String json = "{\"write_api_key\":\"" THINGSPEAK_CHAVE "\",\"updates\":[";
  int n = 0;
  uint32_t ultimaHora = 0;
  String c[14];
  while (f.available() && n < LOTE) {
    String linha = f.readStringUntil('\n');
    linha.trim();
    if (separar(linha, c, 14) < 14) continue;
    uint32_t hora = horaDaLinha(c[0].toInt(), c[1].toInt(), strtoul(c[2].c_str(), nullptr, 10));
    if (hora < HORA_MINIMA) {
      semHora++;
      continue;
    }
    if (hora <= ultimaHora) hora = ultimaHora + 1;  // o ThingSpeak exige horários diferentes
    ultimaHora = hora;
    bool estimada = (c[3] == "0") && !(c[0].toInt() == (long)numeroBoot && horaConfiavel);

    json += (n > 0 ? ",{" : "{");
    json += "\"created_at\":" + String(hora);
    campo(json, "field1", c[5]);   // umidade do solo (%)
    campo(json, "field2", c[10]);  // índice u
    campo(json, "field3", c[11]);  // u previsto 1 h
    campo(json, "field4", c[6]);   // temperatura
    campo(json, "field5", c[7]);   // umidade do ar
    campo(json, "field6", c[8]);   // VPD
    campo(json, "field7", c[12]);  // rega (ms)
    campo(json, "field8", c[0]);   // boot
    String status = c[13] + (estimada ? " (hora estimada)" : "");
    if (status.length() > 0) json += ",\"status\":\"" + status + "\"";
    json += "}";
    n++;
  }
  uint32_t fim = f.position();
  bool acabou = !f.available();
  f.close();
  json += "]}";

  if (n > 0) {
    WiFiClientSecure cliente;
    cliente.setInsecure();           // criptografa sem validar o certificado
    cliente.setHandshakeTimeout(10); // em segundos; o padrão é 120 s e travava o loop quando a rede estava ruim
    HTTPClient http;
    http.setConnectTimeout(5000);
    http.setTimeout(10000);
    http.begin(cliente, "https://api.thingspeak.com/channels/" THINGSPEAK_CANAL "/bulk_update.json");
    http.addHeader("Content-Type", "application/json");
    int codigo = http.POST(json);
    String resposta = http.getString();
    http.end();
    if (!((codigo == 200 || codigo == 202) && resposta.indexOf("true") >= 0)) {
      Serial.printf("  envio falhou (%d): %s\n", codigo, resposta.c_str());
      return false;
    }
    Serial.printf("  enviadas %d linhas ao ThingSpeak\n", n);
  }
  prefs.putUInt("enviado", fim);
  if (acabou) limparFila();
  return true;
}

// Mantém o Wi-Fi (sempre ligado, nunca desliga e religa) e manda a fila quando dá
void cuidarDaRede() {
  bool agora = (WiFi.status() == WL_CONNECTED);
  if (agora != wifiConectado) {
    wifiConectado = agora;
    anotarEvento(agora ? "wifi conectou (" + WiFi.SSID() + ")" : "wifi caiu (motivo " + String(motivoQueda) + ")");
  }
  // Sem rede por 1 min, tenta a outra rede (sem desligar o rádio). Também cobre a reconexão automática
  // que às vezes desiste.
  if (agora) {
    semRedeDesde = 0;
  } else if (semRedeDesde == 0) {
    semRedeDesde = millis();
  } else if (millis() - semRedeDesde > 60000 && !bombaLigada) {
    rede = 1 - rede;  // troca: 0 vira 1, 1 vira 0
    WiFi.disconnect();
    WiFi.begin(REDES[rede][0], REDES[rede][1]);
    semRedeDesde = millis();
  }
  if (sincronizou) {
    sincronizou = false;
    if (!horaConfiavel) anotarEvento("relogio acertado pela internet");
    horaConfiavel = true;
    horaNoBoot = time(nullptr) - millis() / 1000;
  }
  if (agora && !mqtt.connected() && !bombaLigada && millis() - ultimaTentativaMqtt > 10000) {
    ultimaTentativaMqtt = millis();
    conectarMqtt();
  }
  if (agora && horaConfiavel && !bombaLigada && millis() - ultimoEnvio >= ENVIO_MS && LittleFS.exists(FILA)) {
    ultimoEnvio = millis();
    enviarLote();
  }
}

// ================= MQTT =================

bool pedidoRega = false;  // chegou "regar" pelo MQTT; a dose sai no loop()

// "Ler agora" do aplicativo: mede e responde, sem decidir nem ligar a bomba.
// O callback só guarda o pedido; a medição (que demora ~1 s) acontece no loop().
const unsigned long INTERVALO_LEITURA_MANUAL_MS = 30UL * 1000;  // no máximo um pedido a cada 30 s
String leituraPendente = "";   // request_id do pedido que espera para ser atendido ("" = nenhum)
String leituraOcupada = "";    // request_id de um segundo pedido que chegou com o primeiro ainda pendente
unsigned long ultimaLeituraManual = 0;
bool jaLeuManual = false;

// Tira o valor de "request_id" de um JSON simples. Só aceita letras, números e "-" (até 40 caracteres).
String extrairRequestId(const String& msg) {
  int k = msg.indexOf("\"request_id\"");
  if (k < 0) return "";
  int dp = msg.indexOf(':', k);
  if (dp < 0) return "";
  int a = msg.indexOf('"', dp + 1);
  if (a < 0) return "";
  int b = msg.indexOf('"', a + 1);
  if (b < 0 || b - a - 1 < 1 || b - a - 1 > 40) return "";
  String id = msg.substring(a + 1, b);
  for (unsigned int i = 0; i < id.length(); i++) {
    char c = id[i];
    if (!(isalnum((unsigned char)c) || c == '-')) return "";
  }
  return id;
}

// Chamada quando chega uma mensagem num tópico que a estação assina
void aoReceberMqtt(char* topico, byte* dados, unsigned int tamanho) {
  String msg = String((char*)dados, tamanho);
  if (msg == "regar") {
    pedidoRega = true;
  } else if (msg.length() < 200 && msg.indexOf("\"read_now\"") >= 0) {
    String id = extrairRequestId(msg);
    if (id == "") return;                          // pedido inválido: ignora
    if (leituraPendente == "") leituraPendente = id;
    else if (id != leituraPendente) leituraOcupada = id;
  }
}

void responderLeitura(const String& id, const char* status, const Leitura* x) {
  if (!mqtt.connected()) return;
  time_t agora = time(nullptr);
  char buf[420];
  int n = snprintf(buf, sizeof(buf), "{\"request_id\":\"%s\",\"status\":\"%s\",\"ts\":%lu,\"hora_confiavel\":%s",
                   id.c_str(), status, (unsigned long)(agora > HORA_MINIMA ? agora : 0), horaConfiavel ? "true" : "false");
  if (x) {
    auto campo = [&](const char* nome, float v, int casas) {
      if (n >= (int)sizeof(buf) - 40) return;
      if (isnan(v)) n += snprintf(buf + n, sizeof(buf) - n, ",\"%s\":null", nome);
      else n += snprintf(buf + n, sizeof(buf) - n, ",\"%s\":%.*f", nome, casas, v);
    };
    n += snprintf(buf + n, sizeof(buf) - n, ",\"leitura\":{\"solo_bruto\":%d", x->bruto);
    campo("solo_pct", x->pct, 1);
    campo("temp_c", x->temp, 1);
    campo("umid_ar_pct", x->umidAr, 1);
    campo("vpd_kpa", x->vpd, 3);
    campo("vpd_3h", x->vpd3h, 3);
    campo("u", x->u, 3);
    campo("u_1h", x->u1h, 3);
    n += snprintf(buf + n, sizeof(buf) - n, "}");
  }
  if (n < (int)sizeof(buf) - 2) snprintf(buf + n, sizeof(buf) - n, "}");
  mqtt.publish(TOPICO_RESPOSTA, buf);
}

// Atende o "ler agora". Não chama passo(), não mexe na bomba, nas regas nem no ritmo das decisões, e não
// entra no histórico de VPD de 3 h (que guarda só as amostras regulares de 10 min).
void processarLeituraManual() {
  if (leituraOcupada != "") {
    responderLeitura(leituraOcupada, "busy", nullptr);
    leituraOcupada = "";
  }
  if (leituraPendente == "" || bombaLigada) return;
  String id = leituraPendente;
  leituraPendente = "";
  if (jaLeuManual && millis() - ultimaLeituraManual < INTERVALO_LEITURA_MANUAL_MS) {
    responderLeitura(id, "busy", nullptr);
    return;
  }
  jaLeuManual = true;
  ultimaLeituraManual = millis();
  Leitura x = medir();
  prever(x);
  anotar(&x, 0, "leitura manual pelo app");  // linha da fila (vai ao ThingSpeak) e ao tópico de leituras
  responderLeitura(id, "ok", &x);
}

void conectarMqtt() {
  String id = "sit-" + String((uint32_t)ESP.getEfuseMac(), HEX);  // nome único da placa no broker
  // O último argumento é o "testamento": se a placa sumir, o broker publica "offline" no lugar dela
  if (mqtt.connect(id.c_str(), MQTT_USUARIO, MQTT_SENHA, TOPICO_STATUS, 1, true, "offline")) {
    mqtt.publish(TOPICO_STATUS, "online", true);
    mqtt.subscribe(TOPICO_COMANDO);
    anotarEvento("mqtt conectou");
  }
}

// ================= Rega =================

void darDose(unsigned long ms, const String& evento, const Leitura* x = nullptr) {
  ultimaRega = millis();
  regasNaJanela++;
  anotar(x, ms, evento);
  ligarBomba(ms);
}

// Um passo do modelo: lê, prevê, decide e anota
void passo() {
  Leitura x = medir();
  if (!isnan(x.vpd)) guardarVpd(x.vpd);
  prever(x);

  if (millis() - inicioJanela >= 24UL * 3600 * 1000) {
    inicioJanela = millis();
    regasNaJanela = 0;
  }
  time_t agora = time(nullptr);
  if (agora > HORA_MINIMA) prefs.putULong("hora", (uint32_t)agora);  // para recomeçar daqui se faltar energia

  String motivo = "";
  if (x.u1h <= 0) {
    // fio do sensor solto lê perto de 0 ou de 4095 (terra com adubo pode ler abaixo da água, então isso não serve de limite)
    if (x.bruto < 300 || x.bruto > SOLO_AR + 200) motivo = "nao regou: leitura do solo impossivel (sensor solto?)";
    else if (x.pct < 2) motivo = "nao regou: sensor fora da terra?";
    else if (millis() - ultimaRega < esperaMs) motivo = "nao regou: esperando a ultima rega se espalhar";
    else if (regasNaJanela >= MAX_REGAS_DIA) motivo = "nao regou: limite de regas do dia";
    else {
      darDose(DOSE_MS, "rega automatica", &x);
      return;
    }
  }
  anotar(&x, 0, motivo);
}

// ================= Diagnóstico e comandos =================

const char* motivoReset() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "energia ou botao RST";
    case ESP_RST_SW:       return "software";
    case ESP_RST_PANIC:    return "erro no programa";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "watchdog (travou)";
    case ESP_RST_BROWNOUT: return "queda de tensao";
    case ESP_RST_USB:      return "USB";
    default:               return "outro";
  }
}

void mostrarLeitura() {
  Leitura x = medir();
  prever(x);
  Serial.printf("solo %.1f%% (bruto %d) | u = %.2f | ar %.1f °C, %.1f%% | VPD %.2f kPa (3 h: %.2f) | u previsto em 1 h = %.2f -> %s\n",
                x.pct, x.bruto, x.u, x.temp, x.umidAr, x.vpd, x.vpd3h, x.u1h, x.u1h <= 0 ? "regar" : "nao regar");
}

void mostrarSituacao() {
  uint32_t tamanho = 0;
  if (LittleFS.exists(FILA)) {
    File f = LittleFS.open(FILA, FILE_READ);
    tamanho = f.size();
    f.close();
  }
  time_t agora = time(nullptr);
  char hora[32] = "desconhecida";
  if (agora > HORA_MINIMA) strftime(hora, sizeof(hora), "%d/%m/%Y %H:%M:%S", localtime(&agora));
  Serial.printf("boot %u | fila: %u bytes, %u ja enviados | linhas sem hora descartadas: %d\n",
                numeroBoot, tamanho, prefs.getUInt("enviado", 0), semHora);
  Serial.printf("wifi: %s | hora: %s (%s) | regas nas ultimas 24 h: %d\n",
                wifiConectado ? "conectado" : "sem rede", hora, horaConfiavel ? "confiavel" : "estimada", regasNaJanela);
  Serial.printf("calibracao (valor bruto): L = %.0f (hora de regar) | P = %.0f (vaso cheio)\n", L, P);
}

void lerSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd == "l") mostrarLeitura();
  else if (cmd == "r" && !bombaLigada) darDose(DOSE_MS, "rega manual (serial)");
  else if (cmd == "f") mostrarSituacao();
  else if (cmd == "e") {
    ultimoEnvio = millis();
    enviarLote();
  }
  else if (cmd.startsWith("cheio")) {
    int espaco = cmd.indexOf(' ');
    int bruto = (espaco > 0) ? cmd.substring(espaco + 1).toInt() : lerSolo();  // número digitado ou leitura de agora
    if (bruto < 300 || bruto > SOLO_AR) {  // sensor solto ou número errado
      Serial.printf("calibracao recusada: %d esta fora da faixa do sensor\n", bruto);
      return;
    }
    P = bruto;
    prefs.putFloat("cheio", P);
    calcularLimiar();
    anotarEvento("calibracao: cheio = " + String(bruto) + " | L = " + String(L, 0) + ", P = " + String(P, 0));
  }
  else if (cmd == "rapido" || cmd == "normal") {
    bool rapido = (cmd == "rapido");
    passoMs = rapido ? 60000UL : PASSO_MS;
    esperaMs = rapido ? 180000UL : ESPERA_APOS_REGA_MS;
    anotarEvento(rapido ? "modo rapido: passo de 1 min, espera de 3 min" : "modo normal: passo de 10 min, espera de 30 min");
  }
  else if (cmd == "padrao") {
    prefs.remove("cheio");
    P = VASO_CHEIO_BRUTO;
    calcularLimiar();
    anotarEvento("calibracao: valores de partida | L = " + String(L, 0) + ", P = " + String(P, 0));
  }
  else if (cmd == "apagar") {
    limparFila();
    Serial.println("fila apagada");
  }
  else if (cmd.length() > 0 && isDigit(cmd[0])) {
    float segundos = cmd.toFloat();
    if (segundos <= 0) desligarBomba();
    else if (!bombaLigada) darDose((unsigned long)(min(segundos, 60.0f) * 1000), "bomba manual (serial)");
  }
}

void lerBotao() {
  if (digitalRead(PINO_BOTAO) != LOW || bombaLigada || millis() - ultimoBotao < 2000) return;
  ultimoBotao = millis();
  darDose(DOSE_MS, "rega manual (botao)");
}

// ================= Principal =================

void setup() {
  // A partida da bomba derruba a tensão por um instante. Para a placa seguir funcionando nessas quedas
  // rápidas, o detector de queda de tensão (brownout) deixa de agir: primeiro sai a interrupção, depois
  // as reações dele (reset, reset analógico, desligar o rádio e desligar a memória flash, onde fica o
  // programa). A ordem importa: zerar o registrador inteiro dispara o próprio detector e a placa entra em loop.
  CLEAR_PERI_REG_MASK(RTC_CNTL_INT_ENA_REG, RTC_CNTL_BROWN_OUT_INT_ENA);
  CLEAR_PERI_REG_MASK(RTC_CNTL_BROWN_OUT_REG, RTC_CNTL_BROWN_OUT_RST_ENA | RTC_CNTL_BROWN_OUT_ANA_RST_EN |
                                              RTC_CNTL_BROWN_OUT_PD_RF_ENA | RTC_CNTL_BROWN_OUT_CLOSE_FLASH_ENA);

  ledcAttach(PINO_BOMBA, 5000, 8);  // PWM de 5 kHz, força de 0 a 255
  escreverBomba(0);                 // a bomba começa desligada
  esp_timer_create_args_t args = {};
  args.callback = [](void*) { escreverBomba(0); };  // desliga a bomba no fim da dose
  args.name = "bomba";
  esp_timer_create(&args, &timerBomba);

  // Watchdog: se o sistema travar, a placa reinicia (e a bomba desliga) em poucos segundos
  esp_task_wdt_config_t wdt = { .timeout_ms = WATCHDOG_MS, .idle_core_mask = 1, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);

  // Vigia do loop: o envio para a nuvem pode levar alguns segundos, então o watchdog de 1 s não serve para
  // o loop. Este timer reinicia a placa se o loop ficar parado mais que LOOP_TRAVADO_MS.
  esp_timer_create_args_t vigia = {};
  vigia.callback = [](void*) {
    if (millis() - ultimoLoop > LOOP_TRAVADO_MS) {
      escreverBomba(0);
      rtcLoopTravou = MARCA;
      esp_restart();
    }
  };
  vigia.name = "vigia";
  esp_timer_create(&vigia, &timerVigia);
  esp_timer_start_periodic(timerVigia, 5000000);  // a cada 5 s

  pinMode(PINO_BOTAO, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);  // USB nativa: nunca travar o loop esperando o PC ler o Serial
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  pinMode(PINO_DHT, INPUT_PULLUP);

  prefs.begin("sit", false);
  numeroBoot = prefs.getUInt("boots", 0) + 1;
  prefs.putUInt("boots", numeroBoot);
  P = prefs.getFloat("cheio", VASO_CHEIO_BRUTO);  // calibração do vaso, se já foi feita
  calcularLimiar();
  LittleFS.begin(true);  // formata na primeira vez

  iniciarRelogio();
  String boot = String("boot: ") + motivoReset();
  if (esp_reset_reason() == ESP_RST_SW && rtcLoopTravou == MARCA) boot += " (o loop travou)";
  rtcLoopTravou = 0;
  anotarEvento(boot);
  Serial.printf("SIT iniciada | bruto: L = %.0f (regar), P = %.0f (cheio) | comandos: l r N f e apagar\n", L, P);

  WiFi.onEvent([](WiFiEvent_t, WiFiEventInfo_t info) { motivoQueda = info.wifi_sta_disconnected.reason; },
               ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(REDES[0][0], REDES[0][1]);  // começa pela primeira rede; não espera: funciona com ou sem rede
  iniciarNtp();

  clienteMqtt.setInsecure();           // criptografa sem validar o certificado (como no ThingSpeak)
  clienteMqtt.setHandshakeTimeout(10); // não deixa a conexão segurar o loop por muito tempo
  mqtt.setServer(MQTT_HOST, MQTT_PORTA);
  mqtt.setCallback(aoReceberMqtt);
  mqtt.setBufferSize(512);             // cabe uma linha inteira da fila
  mqtt.setSocketTimeout(5);

  ultimaRega = millis();  // depois de ligar, a primeira rega automática só sai depois da espera
}

void loop() {
  ultimoLoop = millis();
  rtcMarca = MARCA;  // guarda a hora para continuar dela num reinício rápido
  rtcHora = (uint32_t)time(nullptr);
  rtcConfiavel = horaConfiavel ? 1 : 0;

  lerSerial();
  lerBotao();

  if (bombaLigada && (long)(millis() - desligarEm) >= 0) desligarBomba();

  if (!bombaLigada && ((primeiroPasso && millis() > 10000) || (!primeiroPasso && millis() - ultimoPasso >= passoMs))) {
    primeiroPasso = false;
    ultimoPasso = millis();
    passo();
  }

  cuidarDaRede();
  mqtt.loop();  // recebe as mensagens e mantém a conexão com o broker
  processarLeituraManual();
  if (pedidoRega && !bombaLigada) {
    pedidoRega = false;
    if (regasNaJanela < MAX_REGAS_DIA) darDose(DOSE_MS, "rega manual (mqtt)");
  }
}
